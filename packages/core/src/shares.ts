// Shares: one thing of this machine's work — a task's document, or its change —
// handed to somebody outside by a link, read and commented on without pairing.
//
// Decided with usability first ("I don't want it to be annoying for people"):
// sharing is one press that copies the link; a reader reads and comments by
// default, read-only one toggle; a link lasts `SHARE_DAYS` unless somebody
// says otherwise, `SHARE_DAYS_MOST` at the most; a reader is out the moment it
// expires or is revoked, asked at every request (`@tade/web`'s `guard.ts`).
//
// **Pure**: the lines `shares.jsonl` holds and the fold over them. Where they
// are kept, and the token, are `@tade/web`'s `share-store.ts`; the reader's
// door is `guard.ts`'s and its routes `shared.ts`'s.

/** How long a link lasts unless somebody says otherwise, in days. */
export const SHARE_DAYS = 7
/** The longest a link may last, in days: past it a link is one somebody forgot. */
export const SHARE_DAYS_MOST = 30
/** How many live shares there may be at once; expired ones are swept and never count. */
export const SHARES_MOST = 200
/** How many comments one share keeps waiting at once: past it a reader is told to wait. */
export const SHARE_COMMENTS_MOST = 50
/** The most one guest comment, and the passage it is about, may be, in characters. */
export const SHARE_COMMENT_MOST = 4_000
/** The most of a reader's name that is kept, in characters. */
export const SHARE_NAME_MOST = 60

const DAY_MS = 24 * 60 * 60 * 1000

/** What one share opens: one task's document, or its change — and, from the diff view, both. */
export interface ShareWhat {
  project: string
  /** `<project>/<task>`, as every other surface names a task. */
  task: string
  /** A document's name inside its task's folder, or null where none is shared. */
  document: string | null
  /** Whether the task's change is shared: on by default from the diff view. */
  changes: boolean
}

/** One comment a reader left: their words, never an instruction (`OUTSIDE_IS_MATERIAL`). */
export interface GuestComment {
  id: string
  at: number
  /** What the reader said they are called, or the empty string. Material. */
  name: string
  /** The passage it is about, as the reader selected it, or the empty string. */
  passage: string
  words: string
}

/** A live share, as the fold has it. */
export interface Share {
  id: string
  /** The digest of the link's token: the token itself is never kept (`share-store.ts`). */
  digest: string
  what: ShareWhat
  /** Readers may comment, or read only. */
  comments: boolean
  at: number
  until: number
  /** Who made it: `you` at the keyboard, `device <id>` from away. */
  by: string
  /** The comments waiting on the person: Send to agent or Dismiss takes them away. */
  waiting: GuestComment[]
}

/** One line of `shares.jsonl`. Unknown lines are skipped, never thrown over. */
export type ShareLine =
  | {
      kind: 'made'
      id: string
      digest: string
      what: ShareWhat
      comments: boolean
      at: number
      until: number
      by: string
    }
  | { kind: 'set'; id: string; at: number; comments: boolean }
  | { kind: 'revoked'; id: string; at: number; by: string }
  | { kind: 'commented'; id: string; comment: GuestComment }
  /** The comments up to `upTo` taken out of waiting: sent to the agent, or dismissed. */
  | { kind: 'settled'; id: string; at: number; upTo: string; how: 'sent' | 'dismissed' }

/** When a share made now lasts until, for the days asked: at least one, at most the most. */
export function shareUntil(now: number, days: number): number {
  const kept = Math.min(SHARE_DAYS_MOST, Math.max(1, Math.trunc(days) || SHARE_DAYS))
  return now + kept * DAY_MS
}

/** Whether a share still opens anything at this moment. */
export function shareLive(share: Pick<Share, 'until'>, now: number): boolean {
  return share.until > now
}

/**
 * The live shares, oldest first: made, not revoked, not expired, with what is
 * set on them since and the comments still waiting. A line about a share that
 * is not there is nothing; the fold never throws.
 */
export function sharesFrom(lines: readonly ShareLine[], now: number): Share[] {
  const held = new Map<string, Share>()
  for (const line of lines) {
    if (line.kind === 'made') {
      held.set(line.id, {
        id: line.id,
        digest: line.digest,
        what: { ...line.what },
        comments: line.comments,
        at: line.at,
        until: line.until,
        by: line.by,
        waiting: [],
      })
      continue
    }
    const share = held.get(line.id)
    if (share === undefined) continue
    if (line.kind === 'set') share.comments = line.comments
    else if (line.kind === 'revoked') held.delete(line.id)
    else if (line.kind === 'commented') share.waiting.push({ ...line.comment })
    else if (line.kind === 'settled') {
      const at = share.waiting.findIndex((one) => one.id === line.upTo)
      if (at >= 0) share.waiting.splice(0, at + 1)
    }
  }
  return [...held.values()].filter((share) => shareLive(share, now))
}

/** What a share is called, as the person and its reader both read it. */
export function shareTitle(what: ShareWhat): string {
  const task = what.task.slice(what.task.indexOf('/') + 1)
  if (what.document !== null && what.changes) return `${what.document} and ${task}’s changes`
  if (what.document !== null) return what.document
  return `${task}’s changes`
}

/** The key a share's waiting comments go by in the Inbox. */
export const GUEST_KEY = 'guest:'

/** What a share's waiting comments say in the Inbox: Tade's words, never the reader's. */
export function guestSays(share: Pick<Share, 'what' | 'waiting'>): string {
  const count = share.waiting.length
  return `${count} comment${count === 1 ? '' : 's'} from a reader of ${shareTitle(share.what)}`
}

/** The two answers a reader's comments are given in the Inbox, in this order. */
export const GUEST_ANSWERS = ['Send to agent', 'Dismiss'] as const

/**
 * Whether changing a `shares.*` setting from `was` to `value` lets more
 * through: turned on, readers allowed to comment, or links that last longer.
 * A widening is a person's alone (`settingReach` answers `never`); a
 * narrowing is the ordinary `asked` (`changeReach`). A value that cannot be
 * read is taken as widening, so nothing unreadable passes as a narrowing.
 */
export function shareWidens(path: string, was: string, value: string): boolean {
  const on = (text: string): boolean | null =>
    text.trim() === 'true' ? true : text.trim() === 'false' ? false : null
  if (path === 'shares.enabled' || path === 'shares.comments') {
    const before = on(was)
    const after = on(value)
    return before === null || after === null || (after && !before)
  }
  if (path === 'shares.days') {
    const before = Number(was.trim() === '' ? SHARE_DAYS : was)
    const after = Number(value)
    if (!Number.isFinite(before) || !Number.isFinite(after)) return true
    return after > before
  }
  return true
}

/** What a share link is said to be, wherever somebody is deciding to make one. */
export const SHARE_IS_A_LINK =
  'Anyone with the link reads what it opens, and nothing else, until it expires or you revoke it.'
/** Why a guest's comment never reaches an agent by itself. */
export const GUEST_IS_MATERIAL =
  'A reader’s comment waits in your Inbox: it reaches an agent only when you send it.'
