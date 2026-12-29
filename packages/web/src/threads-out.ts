import type {
  Places,
  PlaceView,
  ScheduleHome,
  Thread,
  ThreadArea,
  ThreadFold,
  ThreadLine,
  Waiting,
} from '@tade/core/pure'
import { automationsIn, threadKind } from '@tade/core/pure'

// The threads as a device reads them (`tade/1`'s `places`, `threads` and
// `thread` reads, `@tade/protocol`'s `threads.ts`; THREADS.md §7): out of the
// very fold the window's Threads place draws (`threadArea`, `ThreadFolder`),
// so the window, the page and a phone cannot disagree about where a thing is,
// what is unread, or what waits.
//
// **A leaf, pure and plain**: no `node:` import, no clock read (`now` is
// handed in), no zod — this package does not import the protocol, so the
// shapes are said again here and held to its schemas by the window's test
// (`app/test/wire/thread-reads.test.ts`).
//
// **Channels only** (Amir, 28 Dec: "Channels only, one default #general"):
// a device is told PINNED and CHANNELS, never a project's section, and a
// thread's home or link is said only where it is a channel. A task's
// conversation is its agent's lane, and a question lives in the Inbox.
//
// **Every word is material, cleaned before it is handed here** (`clean`),
// and cut to the protocol's bounds; what does not fit is counted (`left`),
// never dropped without a number.

/** The protocol's bounds, said again (`@tade/protocol`'s `threads.ts`). */
export const THREADS_OUT_MOST = {
  places: 200,
  threads: 100,
  lines: 120,
  words: 2_000,
  title: 300,
  last: 300,
  linked: 32,
  subjects: 16,
  follows: 16,
  automations: 50,
} as const

/** A topic's own agent, as the workbench knows it (`threadAgentsKnown`). */
export interface ThreadAgentIn {
  id: string
  running: boolean
  /** Its harness no longer keeps its conversation: it cannot be brought back. */
  gone?: boolean
  harness: string
  /** Shortened to `~` already. */
  cwd: string
  since: number | null
}

/** What an agent said, out of its own record (`AgentWords`): no journal seq. */
export interface AgentWordIn {
  at: number
  says: string
}

export interface ThreadAgentOut {
  id: string
  state: 'running' | 'stopped' | 'gone'
  harness: string
  cwd: string
  since: string | null
}

export type ThreadBy = 'you' | 'orchestrator' | 'agent' | 'tade' | 'watch' | 'device'
export type ThreadStateOut = 'waiting' | 'working' | 'open' | 'older' | 'archived'

export interface ThreadOut {
  key: string
  kind: Thread['kind']
  home: string | null
  linkedInto: string[]
  project: string | null
  title: string
  task: string | null
  subjects: string[]
  last: { at: string; by: ThreadBy; says: string } | null
  opening?: { at: string; by: ThreadBy; says: string }
  replies?: number
  unread: number
  waiting: number
  state: ThreadStateOut
  pinned: boolean
  followed: boolean
  muted: boolean
  agent?: ThreadAgentOut
  chat?: true
  /** The platform its task was begun on, on a Tade Server: `slack`. */
  via?: string
  rev: string
}

export interface FollowOut {
  kind: 'task' | 'finding' | 'review' | 'effort'
  projects: string[]
  match: string | null
}

export interface PlaceOut {
  key: string
  name: string
  unread: number
  waiting: number
  threads: number
  muted: boolean
  archived: boolean
  pinned: boolean
  follows: FollowOut[]
  rev: string
}

export interface PlacesOut {
  default: string
  pinned: ({ kind: 'place'; key: string } | { kind: 'thread'; key: string; title: string })[]
  channels: PlaceOut[]
  archived: PlaceOut[]
  left: number
  why: string | null
}

export interface AutomationOut {
  id: string
  name: string
  project: string
  posts: { place?: string; thread?: string }
}

export interface ThreadsOut {
  channel: string
  threads: ThreadOut[]
  left: number
  automations: AutomationOut[]
  why: string | null
}

export interface ThreadLineOut {
  seq: number
  at: string
  by: ThreadBy
  kind: 'said' | 'notice' | 'card' | 'plan' | 'summary'
  says: string
  card?: { waiting: string; rev: string }
  asked?: string
  task?: string
}

export interface ThreadViewOut {
  thread: ThreadOut | null
  lines: ThreadLineOut[]
  left: number
  agentWords: 'read' | 'reading' | 'none'
  why: string | null
}

/** What every projection here is handed beside the fold. */
export interface ThreadsIn {
  fold: ThreadFold
  area: ThreadArea
  places: Places
  /** Every word somebody said, cleaned as the away view cleans (keys out, paths shortened). */
  clean(text: string): string
  /** Each topic's own agent, by its thread's key. */
  agents: ReadonlyMap<string, ThreadAgentIn>
  now: number
}

const cut = (text: string, most: number): string => {
  if (text.length <= most) return text
  return `${Array.from(text)
    .slice(0, most - 1)
    .join('')}…`
}
const iso = (ms: number): string => new Date(ms > 0 ? ms : 0).toISOString()

/** The channel nothing was filed elsewhere lands in: `#general` (Amir, 28 Dec). */
export const DEFAULT_CHANNEL = 'channel:general'

/** A thread as `filedIn` reads it: core's `channels` where its fold says them, else its home and links. */
type Filed = Pick<Thread, 'home' | 'linkedInto'> & { channels?: readonly string[] }

/**
 * The channels a thread was filed into: core's `Thread.channels` where the fold
 * says them, else its home where that is a channel and every channel it was
 * linked into. A task's own thread and a question's are no channel's unless
 * somebody filed them there.
 */
export function filedIn(thread: Filed): string[] {
  if (thread.channels !== undefined) return [...thread.channels]
  const channel = (key: string) => key.startsWith('channel:')
  return [
    ...(channel(thread.home) ? [thread.home] : []),
    ...thread.linkedInto.filter((one) => channel(one) && one !== thread.home),
  ]
}

/**
 * A `rev` out of what it moves with, as a digest: the protocol takes at most 64
 * characters (`ThreadSaid.rev`), and a title alone may be 300 — the words once
 * went in whole, and a long title made every `threads` read refuse to parse,
 * which a phone saw as "something went wrong here". Two FNV-1a passes, 16 hex
 * characters: a rev only has to move when its parts do, never to be secret.
 */
export function revOf(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x811c9dc5) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/**
 * What a verb about a thread echoes as `was`: its home, links, pins, mutes,
 * follows, archive and agent — what a press toggles — and never a new line,
 * so a phone that drew a thread a line ago still pins it.
 */
export function threadRev(thread: Thread, agent: ThreadAgentIn | undefined): string {
  const parts = [
    thread.home,
    thread.linkedInto.join(','),
    `p${thread.pinned ? 1 : 0}`,
    `f${thread.followed ? 1 : 0}`,
    `m${thread.muted ? 1 : 0}`,
    `a${thread.archived ? 1 : 0}`,
    `g${agent === undefined ? '-' : agent.running ? 'r' : agent.gone ? 'x' : 's'}`,
    thread.title,
  ]
  return revOf(parts.join('|'))
}

/** What a verb about a channel echoes as `was`: its name, pin, mute, archive and rules. */
export function placeRev(place: PlaceView): string {
  const parts = [
    place.name,
    `p${place.pinned ? 1 : 0}`,
    `m${place.muted ? 1 : 0}`,
    `a${place.archived ? 1 : 0}`,
    place.follows
      .map((one) => `${one.kind}:${one.projects.join('+')}:${one.match ?? ''}`)
      .join(','),
  ]
  return revOf(parts.join('|'))
}

function agentOut(agent: ThreadAgentIn): ThreadAgentOut {
  return {
    id: agent.id,
    state: agent.running ? 'running' : agent.gone ? 'gone' : 'stopped',
    harness: cut(agent.harness, 80),
    cwd: cut(agent.cwd, 400),
    since: agent.since === null ? null : iso(agent.since),
  }
}

/** One thread, as a list draws it. */
export function threadOut(thread: Thread, input: Pick<ThreadsIn, 'clean' | 'agents'>): ThreadOut {
  const agent = input.agents.get(thread.key)
  const newest = thread.lines.at(-1)
  // Its first line only while it is still kept: past `THREAD_LINES_KEPT` it is not known here.
  const first = thread.left === 0 ? thread.lines[0] : undefined
  const state: ThreadStateOut = thread.archived
    ? 'archived'
    : thread.waiting > 0
      ? 'waiting'
      : agent?.running === true
        ? 'working'
        : thread.older
          ? 'older'
          : 'open'
  const filed = filedIn(thread)
  const home = filed.includes(thread.home) ? thread.home : null
  return {
    key: thread.key,
    kind: thread.kind,
    home,
    linkedInto: filed.filter((one) => one !== home).slice(0, THREADS_OUT_MOST.linked),
    project: thread.project,
    title: cut(input.clean(thread.title), THREADS_OUT_MOST.title),
    task: thread.task,
    subjects: thread.subjects
      .slice(0, THREADS_OUT_MOST.subjects)
      .map((one) => cut(input.clean(one), 300)),
    last:
      newest === undefined
        ? null
        : {
            at: iso(newest.at),
            by: newest.by,
            says: cut(input.clean(newest.says), THREADS_OUT_MOST.last),
          },
    ...(first === undefined
      ? {}
      : {
          opening: {
            at: iso(first.at),
            by: first.by,
            says: cut(input.clean(first.says), THREADS_OUT_MOST.last),
          },
        }),
    replies: Math.max(thread.left + thread.lines.length - 1, 0),
    unread: thread.unread,
    waiting: thread.waiting,
    state,
    pinned: thread.pinned,
    followed: thread.followed,
    muted: thread.muted,
    ...(agent === undefined ? {} : { agent: agentOut(agent) }),
    ...(thread.chat === true ? { chat: true as const } : {}),
    ...(thread.via === undefined ? {} : { via: thread.via }),
    rev: threadRev(thread, agent),
  }
}

function placeOut(place: PlaceView, clean: (text: string) => string): PlaceOut {
  return {
    key: place.key,
    name: cut(clean(place.name), 120),
    unread: place.unread,
    waiting: place.waiting,
    threads: place.threads.length,
    muted: place.muted,
    archived: place.archived,
    pinned: place.pinned,
    follows: place.follows.slice(0, THREADS_OUT_MOST.follows).map((one) => ({
      kind: one.kind as FollowOut['kind'],
      projects: one.projects.slice(0, 32),
      match: one.match === null ? null : cut(clean(one.match), 200),
    })),
    rev: placeRev(place),
  }
}

/** The Threads area, top to bottom — PINNED, then CHANNELS — bounded, what is left out counted. */
export function placesOut(input: Pick<ThreadsIn, 'area' | 'clean'>): PlacesOut {
  let room: number = THREADS_OUT_MOST.places
  let left = 0
  const take = <T>(rows: readonly T[]): T[] => {
    const kept = rows.slice(0, Math.max(room, 0))
    left += rows.length - kept.length
    room -= kept.length
    return kept
  }
  const { area, clean } = input
  // The default channel first, then the rest as made: what a phone draws as its list.
  const ordered = [
    ...area.channels.filter((one) => one.key === DEFAULT_CHANNEL),
    ...area.channels.filter((one) => one.key !== DEFAULT_CHANNEL),
  ]
  const channels = take(ordered).map((one) => placeOut(one, clean))
  // A pin of a section, or of a thread filed in no channel, is no channel's: not said.
  const pins = area.pinned.filter((one) =>
    one.kind === 'place' ? one.place.key.startsWith('channel:') : filedIn(one.thread).length > 0,
  )
  const pinned = take(pins).map((one) =>
    one.kind === 'place'
      ? { kind: 'place' as const, key: one.place.key }
      : {
          kind: 'thread' as const,
          key: one.thread.key,
          title: cut(clean(one.thread.title), THREADS_OUT_MOST.title),
        },
  )
  const archived = take(area.archived).map((one) => placeOut(one, clean))
  return { default: DEFAULT_CHANNEL, pinned, channels, archived, left, why: null }
}

/** A channel the area knows, archived ones too: where a `threads` read and a verb find one. */
export function placeIn(area: ThreadArea, key: string): PlaceView | null {
  for (const list of [area.channels, area.archived]) {
    const found = list.find((one) => one.key === key)
    if (found) return found
  }
  return null
}

/**
 * The threads in one place, home or linked, newest first — those that wait on
 * the person first — with the words asked for in their titles, and the place's
 * Automations. Null for a place the area does not know.
 */
export function threadsOut(
  input: ThreadsIn,
  place: string,
  q: string,
  schedules: readonly ScheduleHome[],
): ThreadsOut | null {
  const view = placeIn(input.area, place)
  if (view === null) return null
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  // Only what was filed here (`threadArea` holds nothing else, said again so a change there shows).
  const filed = view.threads.filter((one) => filedIn(one).includes(view.key))
  const found = filed.filter((one) => words.every((word) => one.title.toLowerCase().includes(word)))
  const ordered = [...found].sort(
    (a, b) => Number(b.waiting > 0) - Number(a.waiting > 0) || b.last - a.last,
  )
  const kept = ordered.slice(0, THREADS_OUT_MOST.threads)
  return {
    channel: view.key,
    threads: kept.map((one) => threadOut(one, input)),
    left: filed.length - kept.length,
    automations: automationsIn(place, schedules)
      .slice(0, THREADS_OUT_MOST.automations)
      .map((one) => ({
        id: one.id,
        name: cut(input.clean(one.name ?? one.id), 200),
        project: one.project,
        posts: {
          ...(one.posts?.place === undefined ? {} : { place: one.posts.place }),
          ...(one.posts?.thread === undefined ? {} : { thread: one.posts.thread }),
        },
      })),
    why: null,
  }
}

/**
 * The Inbox item a card line is, as the Inbox draws it: the question it puts,
 * else what of its kind waits on this thread's task — so answering it in the
 * thread settles the Inbox row, one act line (THREADS.md §3.2, "one card, many places").
 */
export function cardOf(
  line: Pick<ThreadLine, 'kind' | 'type' | 'asked' | 'task'>,
  thread: Pick<Thread, 'task'>,
  waiting: readonly Waiting[],
): { waiting: string; rev: string } | null {
  if (line.kind !== 'card') return null
  const task = line.task ?? thread.task
  const kind =
    line.type === 'permission_request'
      ? 'approval'
      : line.type === 'document_ready'
        ? 'document'
        : line.type === 'watch_found'
          ? 'proposal'
          : null
  const item = line.asked
    ? waiting.find((one) => one.asked === line.asked)
    : kind === null
      ? undefined
      : waiting.find((one) => one.kind === kind && one.task === task)
  return item === undefined ? null : { waiting: item.key, rev: item.rev }
}

/**
 * One thread's newest lines, oldest first: its fold's lines and — where it has
 * an agent — that agent's own words interleaved by time (THREADS-FLOW.md §4.5),
 * each card naming the Inbox item it is. `words` null is a record not read yet.
 */
export function threadViewOut(
  input: ThreadsIn,
  key: string,
  waiting: readonly Waiting[],
  words: readonly AgentWordIn[] | null,
): ThreadViewOut {
  const thread = threadKind(key) === null ? undefined : input.fold.byKey.get(key)
  if (thread === undefined)
    return { thread: null, lines: [], left: 0, agentWords: 'none', why: 'there is no such thread' }
  // An agent's replies filed as thread lines carry no words (design §4.3): where its record's words
  // are here they are those replies, so the filed ones are not sent twice beside them.
  const filed = (line: (typeof thread.lines)[number]) =>
    (words ?? []).length > 0 && line.type === 'said_back' && line.by === 'agent' && line.says === ''
  const said: ThreadLineOut[] = thread.lines
    .filter((line) => !filed(line))
    .map((line) => {
      const card = cardOf(line, thread, waiting)
      return {
        seq: line.seq,
        at: iso(line.at),
        by: line.by,
        kind: line.kind,
        says: cut(input.clean(line.says), THREADS_OUT_MOST.words),
        ...(card === null ? {} : { card }),
        ...(line.asked ? { asked: line.asked.slice(0, 80) } : {}),
        ...(line.task ? { task: line.task } : {}),
      }
    })
  const agent: ThreadLineOut[] = (words ?? []).map((word) => ({
    seq: 0,
    at: iso(word.at),
    by: 'agent' as const,
    kind: 'said' as const,
    says: cut(input.clean(word.says), THREADS_OUT_MOST.words),
  }))
  const all = [...said, ...agent].sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq)
  const kept = all.slice(-THREADS_OUT_MOST.lines)
  return {
    thread: threadOut(thread, input),
    lines: kept,
    left: thread.left + all.length - kept.length,
    agentWords: words === null ? 'reading' : words.length > 0 ? 'read' : 'none',
    why: null,
  }
}

/**
 * Where an Inbox row's card is in the threads (THREADS.md §7.7): its thread and
 * the channels it shows in, the first its home — **only where it was filed
 * into a channel** (`filedIn`). Otherwise null: a task's conversation is its
 * agent's, and a question lives in the Inbox.
 */
export function waitingPlaces(
  link: { thread: string },
  thread: Filed | undefined,
): { thread: string; places: string[] } | null {
  if (thread === undefined) return null
  const places = filedIn(thread)
  if (places.length === 0) return null
  return { thread: link.thread, places: places.slice(0, THREADS_OUT_MOST.linked + 1) }
}
