import type { IncomingMessage } from 'node:http'
import {
  type GuestComment,
  SHARE_COMMENT_MOST,
  SHARE_NAME_MOST,
  SHARES_MOST,
  type Share,
  type ShareWhat,
  shareTitle,
} from '@tade/core/pure'
import { z } from 'zod'
import type { WebDocuments } from './documents.ts'
import { type Refusal, refuse } from './errors.ts'
import { readBody } from './request.ts'
import type { Route } from './routes.ts'
import type { ShareStore } from './share-store.ts'
import type { Surface } from './surface.ts'
import { TREE_PAGES, TreePath, type WebTrees } from './trees.ts'

// **The reader's door**: one thing shared by a link, read — and commented on,
// unless the link is read-only — by somebody who never paired.
//
// The link is `/s#<token>`. The token is in the **fragment**, which a browser
// never sends to anybody, so it is in no server's log and no `Referer`; the
// page (`next/share.js`) hands it over in `SHARE_HEADER`, a header a form
// cannot set, on every request it makes. The guard (`guard.ts`'s `reading`)
// asks what it asks of every fetch — the `Host`, `Sec-Fetch-Site`, and for the
// comment an exact `Origin` and JSON — and in place of a session, a live share
// for that token, looked up at **every** request: expired or revoked, the
// reader is out at their next one.
//
// **It opens one thing and nothing else.** These routes take nothing that
// names what to read: the task, the document and whether its change is shared
// are the share's, never the request's, and a diff is read only for a path the
// task's own change lists. A reader is no device — no session, no verb, no
// stream, no agent, no terminal (`test/shared.test.ts`) — and a comment waits
// in the person's Inbox, reaching an agent only when they send it
// (`GUEST_IS_MATERIAL`).

export { SHARE_HEADER } from './request.ts'

/** Where a link opens: the reader's page, with the token after the `#`. */
export const SHARE_PATH = '/s'

/**
 * What a link is put in front of: the public name, where there is one, since a
 * link is for anybody; else nothing, and the page that asked puts its own
 * origin in front (`next/share-press.js`).
 */
export function shareBase(surface: Pick<Surface, 'publicName'>): string {
  return surface.publicName === null ? '' : `https://${surface.publicName}`
}

const read = (path: string, name: string): Route => ({
  method: 'GET',
  path,
  name,
  needs: 'read',
  mutates: false,
  shares: true,
})

/**
 * The reader's routes, built only where shares are on (`routesFor`). The page
 * is public and carries no data, as the Desk's is; everything with data is a
 * `shares` route, which the guard lets through for a live share alone.
 */
export const SHARED: readonly Route[] = [
  {
    method: 'GET',
    path: SHARE_PATH,
    name: 'share page',
    needs: 'read',
    mutates: false,
    public: true,
    page: 'next/share.html',
  },
  read('/api/shared', 'shared'),
  read('/api/shared/document', 'shared document'),
  read('/api/shared/changes', 'shared changes'),
  read('/api/shared/diff', 'shared diff'),
  {
    method: 'POST',
    path: '/api/shared/comment',
    name: 'shared comment',
    needs: 'read',
    mutates: true,
    shares: true,
  },
]

/** What a reader is told the share is: its title and what it opens, never where it lives. */
export interface SharedOut {
  title: string
  /** The task's own name, without its project. */
  task: string
  document: string | null
  changes: boolean
  comments: boolean
  until: string
}

export function sharedOut(share: Share): SharedOut {
  return {
    title: shareTitle(share.what),
    task: share.what.task.slice(share.what.task.indexOf('/') + 1),
    document: share.what.document,
    changes: share.what.changes,
    comments: share.comments,
    until: new Date(share.until).toISOString(),
  }
}

const Whole = z.string().regex(/^\d{1,12}$/)
const DocumentWanted = z.strictObject({
  from: Whole.default('0'),
  file: z.string().max(64).default(''),
})
const ChangesWanted = z.strictObject({ from: Whole.default('0') })
const DiffWanted = z.strictObject({
  path: TreePath,
  was: z.union([z.literal(''), TreePath]).default(''),
  from: Whole.default('0'),
  mark: z.string().max(80).default(''),
})

// No control character but a tab and a line's end: none can be seen on a screen.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const seen = (text: string) => !/[\0-\x08\x0b-\x1f\x7f]/.test(text)
// A name is one line: no control character at all.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const oneLine = (text: string) => !/[\0-\x1f\x7f]/.test(text)
export const GuestCommentBody = z.strictObject({
  name: z.string().max(SHARE_NAME_MOST).refine(oneLine).default(''),
  passage: z.string().max(SHARE_COMMENT_MOST).refine(seen).default(''),
  words: z.string().trim().min(1).max(SHARE_COMMENT_MOST).refine(seen),
})

/** What the server hands a reader's route: the share the guard found live, and the halves it reads with. */
export interface SharedAt {
  share: Share
  store: ShareStore
  documents: WebDocuments | undefined
  trees: WebTrees | undefined
  query: URLSearchParams
  /** The request, which only a comment reads a body from; none for a read relayed from a server. */
  req?: IncomingMessage
  /** A reader commented: said to the window, which draws its Inbox again. */
  commented: (share: Share, comment: GuestComment) => void
}

/** One reader's route, answered: a body, or why not. Never throws for a file that is not there. */
export async function carryShared(
  name: string,
  at: SharedAt,
): Promise<{ body: object } | { refusal: Refusal }> {
  const { share, query } = at
  const given = Object.fromEntries(query)
  switch (name) {
    case 'shared':
      return { body: sharedOut(share) }
    case 'shared document': {
      const wanted = DocumentWanted.safeParse(given)
      if (!wanted.success) return { refusal: refuse('malformed') }
      if (share.what.document === null || at.documents === undefined) {
        return { refusal: refuse('no_such') }
      }
      const piece = await at.documents.piece({
        task: share.what.task,
        name: share.what.document,
        from: Number(wanted.data.from),
        file: wanted.data.file,
      })
      // The words alone: never the row, whose question, summary and decision are the person's.
      const { words, from, next, bytes, file, why, house } = piece
      return { body: { words, from, next, bytes, file, why, ...(house ? { house } : {}) } }
    }
    case 'shared changes': {
      const wanted = ChangesWanted.safeParse(given)
      if (!wanted.success) return { refusal: refuse('malformed') }
      if (!share.what.changes || at.trees === undefined) return { refusal: refuse('no_such') }
      const page = await at.trees.read('changes', {
        project: share.what.project,
        task: share.what.task,
        from: Number(wanted.data.from),
      })
      // Never the tree's head: which branch and commit, and where it works, are not the reader's.
      const { files, all, added, removed, from, why } = page
      return { body: { files, all, added, removed, from, why } }
    }
    case 'shared diff': {
      const wanted = DiffWanted.safeParse(given)
      if (!wanted.success) return { refusal: refuse('malformed') }
      if (!share.what.changes || at.trees === undefined) return { refusal: refuse('no_such') }
      const { path, was } = wanted.data
      if (!(await changed(at.trees, share.what, path, was))) return { refusal: refuse('no_such') }
      const piece = await at.trees.read('diff', {
        project: share.what.project,
        task: share.what.task,
        sha: '',
        path,
        was,
        from: Number(wanted.data.from),
        mark: wanted.data.mark,
      })
      return { body: piece }
    }
    case 'shared comment': {
      if (!share.comments) return { refusal: refuse('locked') }
      if (at.req === undefined) return { refusal: refuse('malformed') }
      const got = await readBody(at.req)
      if (!got.read) return { refusal: got.refusal }
      return keepComment(share, got.body, at)
    }
    default:
      return { refusal: refuse('no_such') }
  }
}

/** A reader's comment, kept for the person: their words as material, or why not. */
async function keepComment(
  share: Share,
  given: unknown,
  at: Pick<SharedAt, 'store' | 'commented'>,
): Promise<{ body: object } | { refusal: Refusal }> {
  if (!share.comments) return { refusal: refuse('locked') }
  const body = GuestCommentBody.safeParse(given)
  if (!body.success) return { refusal: refuse('malformed') }
  const comment = await at.store.comment(share.id, body.data)
  if (comment === null) return { refusal: refuse('slow_down', { after: 60 }) }
  at.commented(share, comment)
  return { body: { kept: true } }
}

/**
 * What a Tade Server asks of one of this machine's shares for a reader there
 * (`@tade/protocol`'s `ShareAsk`, the server half of shares): which share by
 * its id, one of the reader's door's own routes by name, its query, and what
 * a reader said where it is a comment.
 */
export interface SharedThereAsk {
  share: string
  name: 'shared document' | 'shared changes' | 'shared diff' | 'shared comment'
  query: string
  comment: { name: string; passage: string; words: string } | null
}

/**
 * One live share as this machine puts it on a linked Tade Server
 * (`@tade/protocol`'s `PlaceShare`): what it opens, whether its readers may
 * comment, how long it lasts and its token's digest — never the token, which
 * never leaves this machine — and nothing of who made it or what waits.
 */
export interface SharePut {
  id: string
  digest: string
  task: string
  document: string | null
  changes: boolean
  comments: boolean
  at: string
  until: string
}

/** The live shares as a linked server is told them, oldest first; none with shares off. */
export function sharesPut(sharing: Pick<WebSharing, 'store' | 'standing'>): SharePut[] {
  if (!sharing.standing().enabled) return []
  return sharing.store.live().map((share) => ({
    id: share.id,
    digest: share.digest,
    task: share.what.task,
    document: share.what.document,
    changes: share.what.changes,
    comments: share.comments,
    at: new Date(share.at).toISOString(),
    until: new Date(share.until).toISOString(),
  }))
}

/** What a reader at a server is answered: the reader's door's JSON, or its refusal's word. */
export interface SharedThere {
  body: string | null
  /** `no_such`, `locked`, `slow_down` or `malformed` where the door refused; words where it could not answer. */
  refused: string | null
}

/**
 * A reader's read of one share relayed down by a linked Tade Server,
 * answered by **this same door, for that share alone**: the share is looked
 * up here by its id and must be live with shares on, exactly as a token is at
 * this machine's own door — the server's copy is never believed — and the
 * read is one of the door's own routes, so nothing it reaches names a task, a
 * document or a path the share does not. Cut to `most` bytes, or refused.
 */
export async function carrySharedThere(
  ask: SharedThereAsk,
  at: Omit<SharedAt, 'share' | 'query' | 'req'> & { enabled: boolean },
  most: number,
): Promise<SharedThere> {
  await at.store.open()
  const share = at.enabled ? at.store.byId(ask.share) : null
  if (share === null) return { body: null, refused: 'no_such' }
  const answered =
    ask.name === 'shared comment'
      ? await keepComment(share, ask.comment, at)
      : await carryShared(ask.name, {
          ...at,
          share,
          query: new URLSearchParams(ask.query),
        })
  if ('refusal' in answered) return { body: null, refused: answered.refusal.error }
  const body = JSON.stringify(answered.body)
  if (new TextEncoder().encode(JSON.stringify(body)).length > most)
    return { body: null, refused: 'that answer is too long to carry; ask for less of it' }
  return { body, refused: null }
}

/** Whether a path is one the shared task's own change lists, as it is now. */
async function changed(trees: WebTrees, what: ShareWhat, path: string, was: string) {
  // A change is read a page at a time; a task's is seldom one, and never more than ten.
  for (let from = 0, pages = 1; ; pages++) {
    const page = await trees.read('changes', { project: what.project, task: what.task, from })
    if (page.files.some((one) => one.path === path && (was === '' || one.was === was))) return true
    from += page.files.length
    if (pages >= 10 || page.files.length < TREE_PAGES.files || from >= page.all) return false
  }
}

// ── The person's half: making, listing and revoking, and a reader's comments ──

const Id = z.string().regex(/^[0-9a-f]{16}$/)
const Project = z
  .string()
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*$/)
const Task = z
  .string()
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/)
const DocName = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (name) =>
      !/[\\\0]/.test(name) &&
      name.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
  )

/** What may be asked of `/api/shares`: a look, or one press. Strict, so no other shape arrives. */
export const SharesAskSchema = z.union([
  z.strictObject({}),
  z
    .strictObject({
      press: z.literal('make'),
      project: Project,
      task: Task,
      document: DocName.nullable(),
      changes: z.boolean(),
      /** Read-only from the start: absent is the setting's default. */
      comments: z.boolean().optional(),
    })
    .refine((ask) => ask.task.startsWith(`${ask.project}/`))
    .refine((ask) => ask.document !== null || ask.changes),
  z.strictObject({ press: z.literal('set'), id: Id, comments: z.boolean() }),
  z.strictObject({ press: z.literal('revoke'), id: Id }),
  // The linked Tade Server's people for a share (`to` null), or one of them picked for it.
  z.strictObject({
    press: z.literal('people'),
    id: Id,
    to: z
      .string()
      .regex(/^u_[a-z0-9]{1,32}$/)
      .nullable(),
  }),
  // A reader's comments up to the last one the person was shown: sent to the
  // task's agent as one message, or put away. A comment that came after is left.
  z.strictObject({ press: z.enum(['send', 'dismiss']), id: Id, upTo: z.string().max(40) }),
])
export type SharesAsk = z.infer<typeof SharesAskSchema>

/** One live share as the person's own devices list it, with its readers' comments. */
export interface ShareRow {
  id: string
  title: string
  project: string
  task: string
  document: string | null
  changes: boolean
  comments: boolean
  at: string
  until: string
  by: string
  waiting: GuestComment[]
}

export interface SharesAnswer {
  enabled: boolean
  /** What a new link is made with. */
  days: number
  comments: boolean
  most: number
  shares: ShareRow[]
  /** The link a press just made, its fragment and all; on that answer alone. */
  made: { id: string; link: string } | null
  /** The linked Tade Server whose people a share may be handed to, or null: links alone. */
  picks: string | null
  /** That server's people for one share, on a `people` press's answer alone. */
  there: SharePeople | null
  /** Why the press did nothing, in Tade's words, or null. */
  cannot: string | null
}

/** The window's half: what is set now, what may be shared, and a reader's comments sent on. */
export interface WebSharing {
  store: ShareStore
  /** Read at every press and every reader's request: off is now. */
  standing(): { enabled: boolean; days: number; comments: boolean }
  /** Why this cannot be shared now — no such task, no such document — or null. */
  shareable(what: ShareWhat): Promise<string | null>
  /** These comments sent to the task's agent as one message; why not, or null once said. */
  send(share: Share, comments: readonly GuestComment[], device: string): Promise<string | null>
  /**
   * Where a new link opens when a linked Tade Server keeps this machine's
   * shares (the server half): that server's address, so the link opens from
   * anywhere while this machine is linked; null, or absent, where none does.
   */
  at?(): string | null
  /**
   * The linked Tade Server whose people a share here may be handed to (its
   * welcome said `picks`), or null, or absent: the Share sheet offers links alone.
   */
  picksAt?(): string | null
  /**
   * That server's people for share `id` — whom it is handed to and who it may
   * be — or `to` picked for it, as a pick on its desk is made. Rejects with
   * why in words.
   */
  people?(id: string, to: string | null): Promise<Omit<SharePeople, 'server'>>
}

/**
 * A linked Tade Server's people for one share here, as the Share sheet draws
 * them (`@tade/protocol`'s `PlacePeople`): everybody using it but you, the
 * first of them and how many more, whom the share is handed to and until
 * when, and what a pick came to in the server's words.
 */
export interface SharePeople {
  server: string
  people: readonly { id: string; name: string }[]
  more: number
  given: readonly { to: string; name: string; until: string }[]
  said: string | null
}

const CANNOT = {
  off: 'Share links are turned off in Settings › Shares.',
  full: `There are ${SHARES_MOST} live links already: revoke one in Settings › Shares first.`,
  gone: 'That link has expired or was revoked.',
  moved: 'Those comments were already sent or dismissed.',
  nobody: 'No Tade Server that hands shares to its people is linked.',
} as const

export function shareRow(share: Share): ShareRow {
  return {
    id: share.id,
    title: shareTitle(share.what),
    project: share.what.project,
    task: share.what.task,
    document: share.what.document,
    changes: share.what.changes,
    comments: share.comments,
    at: new Date(share.at).toISOString(),
    until: new Date(share.until).toISOString(),
    by: share.by,
    waiting: share.waiting.map((one) => ({ ...one })),
  }
}

/** What a device is told of one document's links (`tade/1`'s `document share`): never a link itself. */
export async function documentShares(
  what: { task: string; document: string },
  sharing: WebSharing,
): Promise<{
  cannot: string | null
  days: number
  comments: boolean
  shares: ShareRow[]
  picks: string | null
}> {
  await sharing.store.open()
  const { enabled, days, comments } = sharing.standing()
  const project = what.task.slice(0, Math.max(0, what.task.indexOf('/')))
  const cannot = enabled
    ? await sharing.shareable({ ...what, project, changes: false })
    : CANNOT.off
  const its = (one: Share) => one.what.task === what.task && one.what.document === what.document
  return {
    cannot,
    days,
    comments,
    shares: sharing.store.live().filter(its).map(shareRow),
    picks: sharing.picksAt?.() ?? null,
  }
}

/**
 * The route: a look, or a press. `sharing` absent is a window that did not wire
 * it, the `404` of a path nobody built. `base` is where a link opens — the
 * public name where there is one; empty, the page puts its own origin in front.
 */
export async function sharesHere(
  req: IncomingMessage,
  device: string,
  sharing: WebSharing | undefined,
  base: string,
): Promise<{ body: SharesAnswer } | { refusal: Refusal }> {
  if (sharing === undefined) return { refusal: refuse('no_such') }
  const got = await readBody(req)
  if (!got.read) return { refusal: got.refusal }
  const asked = SharesAskSchema.safeParse(got.body)
  if (!asked.success) return { refusal: refuse('malformed') }
  return { body: await sharesAnswer(asked.data, device, sharing, base) }
}

/** A look or a press, answered. What the window's own Inbox and keys call too. */
export async function sharesAnswer(
  ask: SharesAsk,
  device: string,
  sharing: WebSharing,
  base: string,
): Promise<SharesAnswer> {
  const store = sharing.store
  await store.open()
  const standing = sharing.standing()
  const by = device === '' ? 'you' : `device ${device}`
  let made: SharesAnswer['made'] = null
  let there: SharePeople | null = null
  let cannot: string | null = null
  const picks = sharing.picksAt?.() ?? null
  if ('press' in ask) {
    if (ask.press === 'make') {
      const what = {
        project: ask.project,
        task: ask.task,
        document: ask.document,
        changes: ask.changes,
      }
      const why = standing.enabled ? await sharing.shareable(what) : CANNOT.off
      if (why !== null) cannot = why
      else {
        const done = await store.make({
          what,
          comments: ask.comments ?? standing.comments,
          days: standing.days,
          by,
        })
        if (done.made) made = { id: done.share.id, link: `${base}${SHARE_PATH}#${done.token}` }
        else cannot = CANNOT[done.why]
      }
    } else if (ask.press === 'set') {
      if (!(await store.set(ask.id, ask.comments))) cannot = CANNOT.gone
    } else if (ask.press === 'revoke') {
      if (!(await store.revoke(ask.id, by))) cannot = CANNOT.gone
    } else if (ask.press === 'people') {
      if (store.byId(ask.id) === null) cannot = CANNOT.gone
      else if (picks === null || sharing.people === undefined) cannot = CANNOT.nobody
      else
        try {
          there = { server: picks, ...(await sharing.people(ask.id, ask.to)) }
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error)
          cannot = `${picks} did not answer: ${why}`.slice(0, 300)
        }
    } else {
      const share = store.byId(ask.id)
      const upTo = share?.waiting.findIndex((one) => one.id === ask.upTo) ?? -1
      if (share === null) cannot = CANNOT.gone
      else if (upTo < 0) cannot = CANNOT.moved
      else {
        const comments = share.waiting.slice(0, upTo + 1)
        const why = ask.press === 'send' ? await sharing.send(share, comments, device) : null
        if (why !== null) cannot = why
        else await store.settle(share.id, ask.upTo, ask.press === 'send' ? 'sent' : 'dismissed')
      }
    }
  }
  return {
    ...standing,
    most: SHARES_MOST,
    shares: store.live().map(shareRow),
    made,
    picks,
    there,
    cannot,
  }
}
