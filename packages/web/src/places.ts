import type { AgentMark, TaskSize } from '@tade/core'
import type { From, Outcome } from './acting.ts'
import type { HereView } from './viewed.ts'

// The places a person talks to a Tade at, as the machine rail lists them
// (`spike-away-ui` §3.3): this machine, and each linked Tade Server.
//
// **One port and two sources, so the page never knows which it is drawing.**
// A `PlaceSource` says which places there are and carries a verb to one of
// them. `links` (R1, the window's `wire/places.ts`) is the Tade you paired
// with, listing itself and the Tade Servers it is linked to, and acting on one
// over `tade/1` (`wire/server-acts.ts`). `hub` (R2) is the Server listing
// itself and every local Tade linked to it. The rail, the badges, the phone's
// pill and its sheet read `Place`s and nothing else of either.
//
// **The machine that runs an act decides it.** A source *carries* a verb to
// another place, and that place runs it through its own verb table, its own
// `was` check and its own receipts — a source never widens what a verb may
// do, never answers for the place, and never runs one for `HERE`, whose verbs
// are this machine's own path (`acted.ts`).
//
// **A place that stopped answering is drawn from what it last said**, with
// when that was (`asOf`), never as nothing: an empty tile reads as "nothing is
// running there" about a machine whose agents may be working perfectly well.
//
// ## One page for every machine, whoever you came in as
//
// Choosing a place on the rail swaps the **whole** page to it: its project
// tabs, agents, queue, automations, Work, Inbox, notes and chats. It is drawn
// by the very components this machine's own is, from the very shapes, because
// a place is read as a `Snapshot` (`protocol.ts`) and its halves by the same
// routes' answers. So there is no second, poorer view of another machine, and
// none can drift from this one.
//
// A place is three things, the same whoever serves it:
//
// - **its projection** — a `Snapshot`, streamed as snapshot and deltas;
// - **its reads** — an agent, its work and history, a tree, a plain page, by
//   the away view's own routes and answered with their JSON;
// - **its acts** — the away view's verbs, run by that machine's own table,
//   `was` check and receipts, with its own `can`/`cannot` on every row.
//
// Who serves it is the only difference, and it is a difference of door:
//
// - **This machine** serves its own: the window's projection and halves.
// - **A Tade Server reached over a machine link** (`links`, R1) is served by
//   the laptop on its behalf: the projection made here from what its `tade/1`
//   streams, looks, glances and peeks say (`placeSnapshot`), its reads carried
//   by `read` and `view`, its acts by `act` — each over the laptop's device
//   key, the link the person made.
// - **The same Tade Server reached directly**, at its own address, with the
//   person's passkey login, serves the same three from its held Tade: the
//   projection is that Tade's own away view's (`Away.own`), its reads its
//   routes, its acts its acting half. The page is the same page; only the login
//   differs — a machine link from a laptop, a person's passkey on the server.
//
// So a place's page is addressed `?m=<place>` and every read and act names the
// place (`place` on a body, `/api/place/<place>/…` for a read), and the page
// never asks which of the three it is talking to. Choosing a machine never
// clears the one left: each keeps its own selection on this device.
//
// Pure: no `node:` import, so the page's words and the window's fold both
// read it. Every implementation passes `conformance-places.ts`.

/** The place a verb with no `place`, or this one, is about: the Tade the device is talking to. */
export const HERE = 'here'

/**
 * What a place is: the Tade you are on, a Tade Server it is linked to (R1,
 * `links`), or — on a Server's own rail (R2, `hub`) — a local Tade linked to
 * that Server, drawn from what it last reported.
 */
export const PLACE_KINDS = ['this', 'server', 'local'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

/**
 * How a place stands, in the one word its tile is drawn by: answering now,
 * linking or reconnecting with only its last word to go on (`stale`), or not
 * answering at all — down, signed out, refused.
 */
export const PLACE_STATES = ['live', 'stale', 'down'] as const
export type PlaceState = (typeof PLACE_STATES)[number]

/** One agent at another place, as that place said it. */
export interface PlaceAgent {
  /** Its task id there: what an act on it names. */
  task: string
  title: string | null
  /** The mark its newest line says there (`markOf`'s words). */
  mark: AgentMark
  /** Its state as a clause, as the window says what the place said. */
  reason: string
  /** When it last moved, in this machine's clock; null where the place did not say. */
  movedAt: number | null
  /** What an act on it must still find true there (its `was`); null where none was sent. */
  rev: string | null
  /** It is queued work there, waiting to start. */
  queued: boolean
  parked: boolean
  /** The choices for starting on that machine, when it sent them. */
  startSizes?: {
    current: TaskSize
    choices: readonly { size: TaskSize; model: string }[]
  }
  /** The verbs the place may be asked of it now. */
  can: readonly string[]
  /** The ones it may not, each with why, as text. */
  cannot: readonly { verb: string; why: string }[]
  /**
   * What it waits on to be allowed there — the approval an `answer` names, and
   * its command as that place let it out — or null for nothing. Absent where
   * the place did not say.
   */
  approval?: PlaceApproval | null
}

/** What an agent at another place waits on to be allowed, as that place said it. */
export interface PlaceApproval {
  id: string
  tool: string
  /** The command, as that place let it out; null where it showed none. */
  command: string | null
  /** How many of its characters were not sent: a command not shown whole is never allowed from here. */
  notShown: number
}

/** One project at another place, and the agents of it the place listed. */
export interface PlaceProject {
  name: string
  title: string | null
  /** What an act on the whole project must still find true there; null where none was sent. */
  rev: string | null
  can: readonly string[]
  cannot: readonly { verb: string; why: string }[]
  agents: readonly PlaceAgent[]
  /** How many of its agents the place did not send: never drawn as none. Absent where it did not say. */
  agentsMore?: number
}

/** One tile on the rail. */
export interface Place {
  /** `HERE` for the Tade the device talks to; another place's own name for any other. */
  id: string
  /** What it is called where it is drawn. */
  name: string
  kind: PlaceKind
  state: PlaceState
  /** When it was last heard from, in this machine's clock. Null for `HERE`, and before anything. */
  asOf: number | null
  /** Why it is not live, as text. Null while it is. */
  said: string | null
  /**
   * What waits on the person there: the Inbox its own page would draw. Null
   * where the place has not said enough to count, which is never drawn as nought.
   */
  inbox: number | null
  /**
   * How far its stream had got as last heard: the projection revision an act
   * there echoes as `rev`. Null for `HERE` (the device's own snapshot says it)
   * and where nothing was heard.
   */
  rev: number | null
  /** The verbs it may be asked, as it declared them. */
  verbs: readonly string[]
  /**
   * Its projects and the agents it listed, for drawing the place when it is
   * chosen. Empty for `HERE`, which the device's own snapshot draws.
   */
  projects: readonly PlaceProject[]
  /**
   * The newest of the person's conversation with that place's orchestrator,
   * oldest first, as it last said it. Absent where the source carries none,
   * which is never drawn as a conversation with nothing in it.
   */
  talk?: readonly PlaceLine[]
  /** How many lines older than the first of `talk` the place did not send. Absent where it did not say. */
  talkMore?: number
  /** How many of its projects the place did not send. Absent where it did not say. */
  projectsMore?: number
  /**
   * The questions its own orchestrator put with `tade_ask`, waiting on the
   * person there, oldest first: answered there by the `question` verb carried
   * with `place`. Absent where it has not said (an older server), never none.
   */
  asked?: readonly PlaceAsked[]
}

/** One question waiting on the person at another place, as that place's Inbox fold has it. */
export interface PlaceAsked {
  /** Its id there: what a `question` names. */
  id: string
  question: string
  options: readonly string[]
  recommended: number | null
  project: string
  /** Its task's id there, or null for one about nobody's task. */
  task: string | null
  /** When it began waiting, in this machine's clock; null where that place did not say. */
  since: number | null
}

/** One line of the person's conversation with another place's orchestrator: theirs, or its. */
export interface PlaceLine {
  who: 'person' | 'tade'
  text: string
  /** When it was said, in this machine's clock; null where that place did not say. */
  at: number | null
}

/**
 * What came of a verb carried to another place.
 *
 * - `did`: the place ran it and said what came of it, in its own `Outcome`.
 * - `not`: it was not done, and nothing doubts that — the place refused it in
 *   its words, or it was never asked because the place is not live.
 * - `unsure`: it was asked, and what came of it is not known: it may have been
 *   done there. A key that met this is never asked again by itself.
 */
export type PlaceActed =
  | { kind: 'did'; outcome: Outcome }
  | { kind: 'not'; said: string }
  | { kind: 'unsure'; said: string }

/** A source's name and what it can do, with a sentence for each it cannot. */
export interface PlaceSourceCapabilities {
  /** It can carry a verb to a place that is not `HERE`. */
  acts: boolean
  /**
   * It can carry the person's own words to another place's orchestrator
   * (`tell`), said there as theirs. Absent is no.
   */
  tells?: boolean
  /**
   * It can carry a look at one agent of another place there (`view`), and
   * bring back that place's own answer about it. Absent is no.
   */
  views?: boolean
  /**
   * It can carry a read of another place's own halves there (`read`), and
   * bring back the JSON its route answers. Absent is no.
   */
  reads?: boolean
  /**
   * It can look at what a project's checkout at another place holds
   * (`peek`): what changed in it and its files. Absent is no.
   */
  peeks?: boolean
  why: Partial<Record<'acts' | 'tells' | 'views' | 'reads' | 'peeks', string>>
}

/**
 * What a look at one agent of another place came to: that place's own answer
 * about it — its screen and conversation, cleaned there — or why there is
 * none, in words. A read: nothing was done, whichever it is.
 */
export type PlaceViewed = { kind: 'seen'; view: HereView } | { kind: 'not'; said: string }

/**
 * One read of another place's own halves by name (`@tade/protocol`'s
 * `READS`), as its route would be asked: `n` where the read names an event.
 * Said again here because this package does not import the protocol.
 */
export interface PlaceReadAsk {
  name:
    | 'work'
    | 'work text'
    | 'work find'
    | 'documents'
    | 'document piece'
    | 'document tile'
    | 'document small'
    | 'document file'
    | 'document captions'
    | 'document versions'
    | 'document version'
    | 'document files'
    | 'todos'
    | 'commits'
    | 'hunks'
    | 'settings'
    | 'places'
    | 'threads'
    | 'thread'
    | 'thread search'
    | 'recent threads'
    | 'channel'
    | 'mentions'
    | 'unread threads'
    | 'catch up'
    | 'attachment'
    | 'accounts'
    | 'projects'
    | 'file'
    | 'group'
    | 'menu'
    | 'tree'
    | 'usage'
    | 'shells'
    | 'shell lines'
    | 'plain'
    | 'notes'
    | 'skills'
    | 'answer'
    | 'chat find'
    | 'chat page'
    | 'said find'
    | 'lists'
    | 'devices'
    | 'shares'
    | 'roots'
    | 'comments'
    | 'job'
    | 'gate looks'
    | 'gate picture'
    | 'document share'
    | 'document download'
    | 'link address'
  task: string
  n: number | null
  query: string
}

/** What a read of another place came to: the JSON its own route answered, or why none. */
export type PlaceReaded = { kind: 'read'; body: string } | { kind: 'not'; said: string }

/** A look at one checkout of another place: a project's own, or one task's. */
export interface PlacePeekAsk {
  project: string
  task: string | null
  /** The folders to list beside its top one, each under the ones it is in; null lists none at all. */
  open: readonly string[] | null
}

/** What such a look saw. A list that was not read is null, with why in `unread` where it is known. */
export interface PlacePeek {
  /** Null where that place could not say. `worktree` is null in the project's own checkout. */
  where: { branch: string | null; worktree: string | null } | null
  /** What its changes are measured from; null for its last commit. */
  base: string | null
  changes:
    | readonly { path: string; mark: string; added: number | null; removed: number | null }[]
    | null
  /** How many changes, and files, were not sent. */
  changesMore: number
  files: readonly { path: string; name: string; folder: boolean }[] | null
  filesMore: number
  unread: string | null
}

/** What a look at a checkout came to, or why there is none, in words. */
export type PlacePeeked = { kind: 'peeked'; peek: PlacePeek } | { kind: 'not'; said: string }

/** Provenance for a relayed act; only an authenticated owner's device can have `owner`. */
export type PlaceActFrom = From & { owner?: true }

/**
 * Where the rail's places come from. Implementations are registered by name
 * (`PLACE_SOURCES` in the window's `wire/places.ts`); a call site never makes
 * one itself.
 */
export interface PlaceSource {
  /** Its name in the registry: `links`, `hub`. */
  readonly name: string
  readonly capabilities: PlaceSourceCapabilities
  /**
   * Every place, `HERE` first and once, then the others in the order the
   * person set: never two of one id. The same array until something moved,
   * so a beat that changed nothing builds nothing.
   */
  places(): readonly Place[]
  /**
   * One verb carried to another place, its body as the device sent it less
   * `place`: its target, `was`, `rev` and key, which the place checks itself.
   * Rejects for `HERE` and for a place it does not list — neither is carried
   * anywhere — and otherwise answers rather than throwing.
   */
  act(
    place: string,
    verb: string,
    body: Record<string, unknown>,
    from: PlaceActFrom,
  ): Promise<PlaceActed>
  /**
   * The person's own words for another place's orchestrator, carried there as
   * theirs and handed over once per `key`: what it answered. Rejects as `act`
   * does for `HERE` and a place it does not list. Only where
   * `capabilities.tells`.
   */
  tell?(place: string, text: string, key: string, from: From): Promise<PlaceActed>
  /**
   * A look at one agent of another place, carried there for the person and
   * answered by that place out of what it holds: rejects as `act` does for
   * `HERE` and a place it does not list, and otherwise answers rather than
   * throwing. `seen` is the conversation's revision already held. Only where
   * `capabilities.views`.
   */
  view?(place: string, task: string, seen: string | null, from: From): Promise<PlaceViewed>
  /**
   * One read of another place's own halves, carried there for the person and
   * answered by that place's own route: rejects as `act` does for `HERE` and
   * a place it does not list, and otherwise answers rather than throwing.
   * Only where `capabilities.reads`.
   */
  read?(place: string, ask: PlaceReadAsk, from: From): Promise<PlaceReaded>
  /**
   * A look at one checkout of another place, answered by that place: rejects
   * as `act` does for `HERE` and a place it does not list, and otherwise
   * answers rather than throwing. Only where `capabilities.peeks`.
   */
  peek?(place: string, ask: PlacePeekAsk, from: From): Promise<PlacePeeked>
}

/** Thrown by `act` for a place that is not another one it lists. */
export class NoSuchPlace extends Error {
  constructor(place: string) {
    super(
      place === HERE
        ? 'a verb about this place is this machine’s own, never carried'
        : `no place called ${place}`,
    )
    this.name = 'NoSuchPlace'
  }
}

/** The place id a body names, or `HERE` where it names none: the one reading of `place`. */
export function bodyPlace(body: unknown): { place: string; rest: unknown } {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || !('place' in body)) {
    return { place: HERE, rest: body }
  }
  const { place, ...rest } = body as Record<string, unknown>
  return { place: typeof place === 'string' ? place : '', rest }
}

/** A place id a body may name: `HERE`, or a name a link was made under. */
export const PLACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * What waits on the person at a place: the questions its orchestrator put,
 * and of the agents it listed what asks and what failed — the Inbox's rows
 * for another place (`assets/next/inbox.js`'s `thereRows`), so its tile and
 * its rows count the same. Null where it has said nothing.
 */
export function inboxThere(
  heard: boolean,
  projects: readonly PlaceProject[],
  asked: readonly PlaceAsked[] = [],
): number | null {
  if (!heard) return null
  // An agent that asked a question is that question, never a second item
  // beside it (`thereRows`, the window's `waitingItemsThere`).
  const askedOn = new Set(asked.flatMap((one) => (one.task === null ? [] : [one.task])))
  let n = asked.length
  for (const project of projects)
    for (const agent of project.agents) {
      if (agent.mark === 'failed') n++
      else if (agent.mark === 'needs-you' && !askedOn.has(agent.task)) n++
    }
  return n
}
