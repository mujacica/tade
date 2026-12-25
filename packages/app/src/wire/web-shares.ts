import { type Config, type ShareWhat, shareTitle, type TadeEvent } from '@tade/core'
import { type SharePeople, ShareStore, sharesAnswer, type WebSharing } from '@tade/web'
import type { Steering } from '../away.ts'
import { forGuests } from '../comments.ts'
import type { SharesShown } from '../panels/context.ts'
import { notToldSays } from './comments.ts'
import { documentName, documentsHeld } from './web-documents.ts'
import type { AgentDoors } from './web-lifecycle.ts'

// The window's end of shares (`@tade/web`'s `shared.ts`): what is set now,
// whether a task or its document may be shared, and a reader's comments sent
// to the task's agent once the person pressed Send to agent.
//
// **One store, the window's** (`ShareStore`, `<home>/shares.jsonl`): the away
// view's reader's door reads it, the Desk's and the window's presses write it,
// and a line written tells whoever draws the Inbox and the Shares list
// (`onChange`), so nothing is read again on a timer.
//
// **A reader's words reach an agent only by the person's press**, said by
// `comments.ts`'s `forGuests` — quoted, every word, as material — through
// the door the owner's own Send goes through (`Agents.tellReopening`): told
// while it runs and its harness takes a message, and where it has stopped,
// opened again where it left off — only one told something before, and only
// where Send all could (`sendRefused`). Otherwise
// nothing goes and the comments stay in the Inbox. A reader's door has no
// `send` (`shared.ts`), so what a reader wrote opens nothing by itself.

export interface SharesDeps {
  home: string
  config: () => Config
  /** The journal as the window holds it; null before it has read one. */
  events: () => readonly TadeEvent[] | null
  /** Whether this window has the task among its rows now. */
  known: (task: string) => boolean
  steering: (task: string) => Steering
  /** Whether the task has a run now: one whose harness takes no message is not opened, and nothing goes. */
  running: (task: string) => boolean
  /** The owner's own Send's door: told while it runs, a stopped one opened again first. */
  tellReopening: AgentDoors['tellReopening']
  /** Why the owner's Send may not go to its agent, as Send all is drawn (`sendRefused`), or null. */
  refused: (task: string, verb: 'review' | 'annotate') => string | null
  /** Where a new link opens while a linked Tade Server keeps the shares (`shareAtOf`); null for none. */
  at?: () => string | null
  /** The linked Tade Server whose people a share may be handed to (`pickAtOf`); null for none. */
  picksAt?: () => string | null
  /** That server's people for one share here, or one of them picked for it (`Servers.serverPeople`). */
  people?: (
    server: string,
    ask: { share: string; to: string | null },
  ) => Promise<Omit<SharePeople, 'server'>>
  now?: () => number
  warn?: (message: string) => void
}

export function shareStoreFor(deps: Pick<SharesDeps, 'home' | 'now' | 'warn'>): ShareStore {
  return new ShareStore({
    home: deps.home,
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.warn === undefined ? {} : { warn: deps.warn }),
  })
}

export function sharingFor(store: ShareStore, deps: SharesDeps): WebSharing {
  return {
    store,
    standing: () => {
      const shares = deps.config().shares
      return { enabled: shares.enabled, days: shares.days, comments: shares.comments }
    },
    shareable: async (what) => shareable(deps, what),
    ...(deps.at === undefined ? {} : { at: deps.at }),
    ...peopleOf(deps),
    // Reached only by the owner's press: the window's (`device` empty) or a paired device's.
    send: async (share, comments, device) => {
      const task = share.what.task
      const how = deps.steering(task)
      if (how.how === null && deps.running(task)) return `Nothing was sent: ${how.why}.`
      const refused = deps.refused(task, share.what.document === null ? 'review' : 'annotate')
      if (refused !== null) return `Nothing was sent: ${refused}.`
      const by = device === '' ? null : `device ${device}`
      try {
        const came = await deps.tellReopening(task, forGuests(comments, shareTitle(share.what)), by)
        if (came !== 'told' && came !== 'reopened') return `Nothing was sent: ${notToldSays(came)}.`
      } catch (err) {
        return `Nothing was sent: ${err instanceof Error ? err.message : String(err)}`
      }
      return null
    },
  }
}

/** Who a share may be handed to on the linked Tade Server that keeps it, where one is wired. */
function peopleOf(deps: SharesDeps): Pick<WebSharing, 'picksAt' | 'people'> {
  const { picksAt, people } = deps
  if (picksAt === undefined || people === undefined) return {}
  return {
    picksAt,
    people: async (share, to) => {
      // Asked again at the press: the server it was drawn for may have gone.
      const server = picksAt()
      if (server === null)
        throw new Error('no Tade Server that hands shares to its people is linked')
      return people(server, { share, to })
    },
  }
}

/** Why one task's document or change cannot be shared now, or null. */
function shareable(deps: SharesDeps, what: ShareWhat): string | null {
  if (!deps.known(what.task)) return `${what.task} is not one of this machine’s tasks now.`
  if (what.document === null) return null
  const events = deps.events()
  if (events === null) return 'Tade has not read its documents yet: try again in a moment.'
  const one = documentsHeld(events).findLast(
    (doc) => doc.task === what.task && documentName(deps.home, doc) === what.document,
  )
  if (one === undefined) return `${what.task} has no document called ${what.document}.`
  if (one.state !== 'written') return `${what.document} has no file to share.`
  return null
}

/** The live links as Settings › Shares lists them (`sharesLines`). */
export function sharesShown(sharing: WebSharing, now: number): SharesShown[] {
  return sharing.store.live().map((one) => ({
    id: one.id,
    title: shareTitle(one.what),
    daysLeft: Math.floor((one.until - now) / DAY_MS),
    comments: one.comments,
    waiting: one.waiting.length,
  }))
}

/** A Revoke pressed in the window: why not, or null once it opens nothing. */
export async function revokeShare(sharing: WebSharing, id: string): Promise<string | null> {
  return (await sharesAnswer({ press: 'revoke', id }, '', sharing, '')).cannot
}

/**
 * Share pressed in the window: a link made at the linked Tade Server that
 * keeps this machine's shares, else at this machine's away view, and handed
 * back with how long it lasts, or why there is none. `at` is where the away
 * view answers — a reader needs somewhere to open it.
 */
export async function shareHere(
  sharing: WebSharing,
  what: { task: string; document: string | null; changes: boolean },
  at: string | null,
): Promise<{ id: string; link: string; said: string } | { cannot: string }> {
  // A linked Tade Server that keeps the shares opens the link from anywhere; else the away view.
  const there = sharing.at?.() ?? null
  if (there === null && at === null) {
    return {
      cannot:
        'A reader opens a link through the away view, which is off: turn it on in Settings › Away, or link a Tade Server, then Share again.',
    }
  }
  const base = there ?? new URL(at as string).origin
  const project = what.task.slice(0, what.task.indexOf('/'))
  const done = await sharesAnswer({ press: 'make', project, ...what }, '', sharing, base)
  if (done.made === null) return { cannot: done.cannot ?? 'No link was made.' }
  const row = done.shares.find((one) => one.id === done.made?.id)
  const how = row?.comments === false ? 'read only' : 'read and comment'
  return { id: done.made.id, link: done.made.link, said: `${done.days} days, ${how}` }
}

const DAY_MS = 24 * 60 * 60 * 1000
