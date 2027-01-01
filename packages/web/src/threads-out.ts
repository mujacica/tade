import type {
  LiveIn,
  Places,
  PlaceView,
  ReactionState,
  ScheduleHome,
  TalkIn,
  Thread,
  ThreadArea,
  ThreadAsk,
  ThreadFold,
  ThreadLine,
  ThreadMilestone,
  Waiting,
} from '@tade/core/pure'
import { automationsIn, threadKind } from '@tade/core/pure'
import { firstNewAt, type NewsOut, newsOut, unreadOut, unseenOut } from './catch-up-out.ts'
import {
  type AskOut,
  answersOut,
  asksOut,
  type JobIn,
  type JobOut,
  jobsOut,
  lineMoreOut,
  newestIn,
  type WithOut,
} from './channel-out.ts'
import { lineUpdateOut } from './thread-updates-out.ts'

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
  /** One message in a thread's view, whole (`THREAD_LINE_WORDS`): `words` is a preview's. */
  line: 12_000,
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
  /** Its lane is alive: it can be told something, and stopped. Never that it is doing anything. */
  running: boolean
  /** It is in the middle of a turn now, as its harness last said: what `working` is said of. */
  turning: boolean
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

/** What a thread's agent runs on, resolved by the window (`threadModelOf`): the protocol's `ThreadModelSaid`. */
export interface ThreadModelOut {
  asked: string | null
  model: string | null
  label: string
  account: string | null
  thinking: string | null
  from: 'thread' | 'channel' | 'threads' | 'default'
  pending: boolean
}

/** A line as a list draws it. */
export interface LineOut {
  at: string
  by: ThreadBy
  who?: string
  says: string
}

/** A file said with a line, by its id: the protocol's `AttachmentFile`. */
export interface FileOut {
  id: string
  name: string
  picture: boolean
}
export type ThreadStateOut = 'waiting' | 'working' | 'open' | 'older' | 'archived'

export interface ThreadOut extends NewsOut {
  key: string
  kind: Thread['kind']
  home: string | null
  linkedInto: string[]
  project: string | null
  title: string
  owner?: string
  task: string | null
  subjects: string[]
  last: LineOut | null
  opening?: LineOut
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
  model?: ThreadModelOut
  messages?: number
  automations?: number
  titled?: 'person' | 'tade' | 'first-words'
  notify?: 'all' | 'asks' | 'none'
  doing?: string
  sort?: { active: string; created: string; title: string }
  autoArchived?: true
  with?: WithOut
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
  model?: ThreadModelOut
  notify?: 'all' | 'asks' | 'none'
  owner?: string
  answers?: WithOut & { from: 'channel' | 'threads' | 'default' }
  unreadFollowed?: number
  newest?: LineOut | null
  rev: string
}

/** One orchestrator a channel may belong to: the protocol's `OwnerSaid`. */
export interface OwnerOut {
  id: string
  name: string
  gone?: true
  accounts: string[]
}

export interface PlacesOut {
  default: string
  pinned: ({ kind: 'place'; key: string } | { kind: 'thread'; key: string; title: string })[]
  channels: PlaceOut[]
  archived: PlaceOut[]
  left: number
  why: string | null
  models?: ModelChoiceOut[]
  accounts?: string[]
  model?: ThreadModelOut
  owners?: OwnerOut[]
  /** What is new across every channel; absent where nothing is. */
  unreadThreads?: { followed?: number; unread: number }
}

/** One thing a model chip may offer: the protocol's `ModelChoiceSaid`. */
export interface ModelChoiceOut {
  value: string
  label: string
  size: 'small' | 'medium' | 'large' | null
  thinking: string[]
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
  archived?: ThreadOut[]
  archivedLeft?: number
}

/** The most archived threads one channel's read carries: `ARCHIVED_PAGE`, said again. */
export const ARCHIVED_MOST = 50

export interface ThreadLineOut {
  seq: number
  at: string
  by: ThreadBy
  kind: 'said' | 'notice' | 'card' | 'plan' | 'summary'
  says: string
  card?: { waiting: string; rev: string }
  asked?: string
  task?: string
  owner?: string
  files?: FileOut[]
  /** How long an agent waited for what this line settles, in ms (`ThreadLine.waited`): a wait on CI. */
  waited?: number
  from?: string
  who?: string
  to?: string[]
  answers?: number
  job?: string
  mark?: ReactionState
  milestone?: ThreadMilestone
  url?: string
  firstNew?: true
}

export interface ThreadViewOut {
  thread: ThreadOut | null
  lines: ThreadLineOut[]
  left: number
  agentWords: 'read' | 'reading' | 'none'
  why: string | null
  knows?: ThreadKnowsOut
  agents?: ThreadCalledOut[]
  asks?: AskOut[]
  jobs?: JobOut[]
  unseen?: { from: number; upTo: number }
}

/** How an agent called from a thread stands: the protocol's `THREAD_CALLED`. */
export type ThreadCalledState =
  'working' | 'idle' | 'needs-you' | 'failed' | 'done' | 'stopped' | 'parked' | 'gone' | 'unknown'

/** One agent a thread called: the protocol's `ThreadCalledSaid`. */
export interface ThreadCalledOut {
  task: string
  state: ThreadCalledState
}

/** The most agents one thread read names: `THREAD_CALLED_MOST`, said again. */
export const CALLED_MOST = 20

/**
 * The agents a thread called (`Thread.agents`), each with how it stands as `stateOf` says —
 * `unknown` where it cannot tell, never a guess — and at most `CALLED_MOST`.
 */
export function calledOut(
  thread: Pick<Thread, 'agents'>,
  stateOf: (task: string) => ThreadCalledState,
): ThreadCalledOut[] {
  return thread.agents
    .filter((task) => task.length >= 3 && task.length <= 240)
    .slice(0, CALLED_MOST)
    .map((task) => ({ task, state: stateOf(task) }))
}

/** What a topic's own agent knows: the protocol's `ThreadKnowsSaid` (design §9.2). */
export interface ThreadKnowsOut {
  conversation: {
    harness: string
    kept: boolean
    told: boolean
    turns: number | null
    since: string | null
  } | null
  notes: { text: string; from: string | null }[]
  notesLeft: number
  summaries: { thread: string; title: string; summary: string }[]
  summary: { says: string; at: string } | null
  fresh: string | null
}

/** The most notes and summaries one `knows` carries: `KNOWS_NOTES_MOST`, `KNOWS_SUMMARIES_MOST`, said again. */
export const KNOWS_NOTES = 30
export const KNOWS_SUMMARIES = 5

/** What `knows` is made of, as the window found it: every word still to be cleaned. */
export interface ThreadKnowsIn {
  conversation: {
    harness: string
    kept: boolean
    told: boolean
    turns: number | null
    since: number | null
  } | null
  notes: readonly { text: string; from: string | null }[]
  summaries: readonly { thread: string; title: string; summary: string }[]
  summary: { says: string; at: number } | null
  fresh: string | null
}

/** What a topic's agent knows, said: every word cleaned, each list bounded and what was cut counted. */
export function knowsOut(knows: ThreadKnowsIn, clean: (text: string) => string): ThreadKnowsOut {
  const notes = knows.notes.slice(0, KNOWS_NOTES)
  return {
    conversation:
      knows.conversation === null
        ? null
        : {
            harness: cut(knows.conversation.harness, 80),
            kept: knows.conversation.kept,
            told: knows.conversation.told,
            turns: knows.conversation.turns,
            since: knows.conversation.since === null ? null : isoOf(knows.conversation.since),
          },
    notes: notes.map((one) => ({
      text: cut(clean(one.text), THREADS_OUT_MOST.words),
      from: one.from === null ? null : cut(clean(one.from), 80),
    })),
    notesLeft: knows.notes.length - notes.length,
    summaries: knows.summaries.slice(0, KNOWS_SUMMARIES).map((one) => ({
      thread: one.thread,
      title: cut(clean(one.title), THREADS_OUT_MOST.title),
      summary: cut(clean(one.summary), THREADS_OUT_MOST.words),
    })),
    summary:
      knows.summary === null
        ? null
        : {
            says: cut(clean(knows.summary.says), THREADS_OUT_MOST.words),
            at: isoOf(knows.summary.at),
          },
    fresh: knows.fresh === null ? null : cut(knows.fresh, 300),
  }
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
  /**
   * The second shape's facts, where the window gives them (`threadModels`):
   * absent, a thread says today's shape. The window resolves them; this file
   * only says them.
   */
  more?: ThreadsMore
}

/** What the window resolves for the second shape (design §5.4): read from the config and the threads' files. */
export interface ThreadsMore {
  /** What a topic's agent runs on (`threadModelOf`), and a change waiting for its turn's end. */
  modelOf(thread: Thread): ThreadModelOut | null
  /** What a channel's new threads run on. */
  channelModel(channel: string): ThreadModelOut
  /** When a thread tells the person it replied, resolved (`threadNotifyOf`). */
  notifyOf(thread: Thread): 'all' | 'asks' | 'none'
  channelNotify(channel: string): 'all' | 'asks' | 'none'
  /** Whose each channel and thread is, where there are several orchestrators (`channelOwners`). */
  owners?: {
    /** The orchestrator that answers in a thread, by its id. */
    ofThread(thread: string): string
    /** Whose a channel is, by its id: Tade's own where nothing was told. */
    ofPlace(place: PlaceView): string
    name(id: string): string
  }
  /** What the automation that made a thread is called, by its id; null where it is gone. */
  automationOf?(id: string): { name?: string; project: string } | null
  /** Its own agent's state word, where one runs (`threadDoingOf`); null where none does. */
  doingOf?(thread: Thread): string | null
  /**
   * A line's words where the journal keeps only its number (`said_back`, a
   * summary): read from the thread's own file; `''` where they could not be read.
   */
  wordsAt(thread: string, n: number): string | null
  /** How an agent a thread called stands now (`Thread.agents`); absent, the view names none. */
  calledState?(task: string): ThreadCalledState
  /** How many a question waits behind, by whom it asked and its line (`ThreadTalk.ahead`). */
  ahead?(to: string, line: number): number
  /** The orchestrator on a thread now, and what it does there; null for none. */
  talkIn?(thread: string): TalkIn | null
  /** What is known of an agent for its card in the thread that made it. */
  jobOf?(task: string): JobIn
  /** What is known now of work made in a thread (`liveOf`); absent, no live message and no mark is said. */
  liveIn?(task: string): LiveIn
  /** Whether whoever a question went to is on it now. */
  answering?(ask: ThreadAsk): boolean
}

const cut = (text: string, most: number): string => {
  if (text.length <= most) return text
  return `${Array.from(text)
    .slice(0, most - 1)
    .join('')}…`
}
/** A moment as a device reads one. */
export const isoOf = (ms: number): string => new Date(ms > 0 ? ms : 0).toISOString()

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
    `n${thread.notify ?? ''}`,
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
    ...(place.owner === undefined ? [] : [`o${place.owner}`]),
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
    since: agent.since === null ? null : isoOf(agent.since),
  }
}

/** Who said a line, as a row names them: never left to a device to guess from `by`. */
export function whoSaid(
  line: Pick<ThreadLine, 'by' | 'task' | 'owner' | 'from'>,
  thread: Pick<Thread, 'task'>,
  owners?: ThreadsMore['owners'],
): string {
  switch (line.by) {
    case 'you':
    case 'device':
      return 'You'
    case 'orchestrator':
      return line.owner === undefined ? 'Tade' : (owners?.name(line.owner) ?? 'Tade').slice(0, 120)
    case 'tade':
      return 'Tade'
    case 'watch':
      return 'Automation'
    case 'agent': {
      if (line.from?.startsWith('here/')) return 'Agent'
      const task = line.from ?? line.task ?? thread.task
      return task ? (task.split('/').at(-1) ?? task).slice(0, 120) : 'Agent'
    }
  }
}

/** A line's words: its own, else — a reply that keeps only its number — its thread file's, where given. */
export function wordsOfLine(
  line: Pick<ThreadLine, 'says' | 'n'>,
  thread: string,
  more: ThreadsMore | undefined,
): string {
  if (line.says !== '' || line.n === undefined || more === undefined) return line.says
  return more.wordsAt(thread, line.n) ?? ''
}

/**
 * The line a row says as its last: its newest message — somebody's words —
 * passing over notices and cards after it, where it has one kept; else its
 * newest line. Only in the second shape: today's says the newest line.
 */
function lastOf(thread: Thread, more: boolean): ThreadLine | undefined {
  if (!more) return thread.lines.at(-1)
  return thread.lines.findLast((one) => one.kind === 'said') ?? thread.lines.at(-1)
}

/** A line as a row says it: when, by whom, who that is, and its words on one line's worth. */
export function lineOut(
  line: ThreadLine,
  thread: Thread,
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): LineOut {
  return {
    at: isoOf(line.at),
    by: line.by,
    ...(input.more
      ? { who: input.clean(whoSaid(line, thread, input.more.owners)).slice(0, 120) }
      : {}),
    says: cut(input.clean(wordsOfLine(line, thread.key, input.more)), THREADS_OUT_MOST.last),
  }
}

/** A title folded for comparing: lower case, marks and spacing taken out. */
export function sortTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, THREADS_OUT_MOST.title)
}

/** One thread, as a list draws it. */
export function threadOut(
  thread: Thread,
  input: Pick<ThreadsIn, 'clean' | 'agents' | 'more'>,
): ThreadOut {
  const agent = input.agents.get(thread.key)
  const more = input.more
  const newest = lastOf(thread, more !== undefined)
  // Its first line only while it is still kept: past `THREAD_LINES_KEPT` it is not known here.
  const first = thread.left === 0 ? thread.lines[0] : undefined
  const model = more?.modelOf(thread) ?? null
  const state: ThreadStateOut = thread.archived
    ? 'archived'
    : thread.waiting > 0
      ? 'waiting'
      : agent?.running === true && agent.turning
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
    ...(more?.owners ? { owner: more.owners.ofThread(thread.key) } : {}),
    task: thread.task,
    subjects: thread.subjects
      .slice(0, THREADS_OUT_MOST.subjects)
      .map((one) => cut(input.clean(one), 300)),
    last: newest === undefined ? null : lineOut(newest, thread, input),
    ...(first === undefined ? {} : { opening: lineOut(first, thread, input) }),
    replies: Math.max(thread.left + thread.lines.length - 1, 0),
    unread: thread.unread,
    waiting: thread.waiting,
    state,
    pinned: thread.pinned,
    followed: thread.followed,
    muted: thread.muted,
    ...newsOut(thread, input),
    ...(agent === undefined ? {} : { agent: agentOut(agent) }),
    ...(thread.chat === true ? { chat: true as const } : {}),
    ...(thread.via === undefined ? {} : { via: thread.via }),
    ...(more === undefined
      ? {}
      : {
          ...(model === null ? {} : { model }),
          ...(thread.messages === null ? {} : { messages: thread.messages }),
          automations: thread.automations,
          titled: thread.titled,
          notify: more.notifyOf(thread),
          ...doingSaid(more.doingOf?.(thread) ?? null, input.clean),
          sort: {
            active: isoOf(thread.last),
            created: isoOf(thread.first),
            title: sortTitle(input.clean(thread.title)),
          },
          ...(thread.autoArchived ? { autoArchived: true as const } : {}),
          with: answersOut(more.owners?.ofThread(thread.key) ?? '', more),
        }),
    rev: threadRev(thread, agent),
  }
}

/** A state word as a row carries it: cleaned, on one line, and absent where there is none. */
function doingSaid(word: string | null, clean: (text: string) => string): { doing?: string } {
  const said = word === null ? '' : clean(word).replace(/\s+/g, ' ').trim()
  return said === '' ? {} : { doing: cut(said, 120) }
}

function placeOut(place: PlaceView, clean: (text: string) => string, more?: ThreadsMore): PlaceOut {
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
    ...(more === undefined
      ? {}
      : {
          model: more.channelModel(place.key),
          notify: more.channelNotify(place.key),
          ...(more.owners ? { owner: more.owners.ofPlace(place) } : {}),
          answers: { ...answersOut(more.owners?.ofPlace(place) ?? '', more), from: 'default' },
          unreadFollowed: place.unreadFollowed,
          newest: newestIn(place.threads, { clean, more }),
        }),
    rev: placeRev(place),
  }
}

/** The Threads area, top to bottom — PINNED, then CHANNELS — bounded, what is left out counted. */
export function placesOut(input: Pick<ThreadsIn, 'area' | 'clean' | 'more'>): PlacesOut {
  let room: number = THREADS_OUT_MOST.places
  let left = 0
  const take = <T>(rows: readonly T[]): T[] => {
    const kept = rows.slice(0, Math.max(room, 0))
    left += rows.length - kept.length
    room -= kept.length
    return kept
  }
  const { area, clean, more } = input
  // The default channel first, then the rest as made: what a phone draws as its list.
  const ordered = [
    ...area.channels.filter((one) => one.key === DEFAULT_CHANNEL),
    ...area.channels.filter((one) => one.key !== DEFAULT_CHANNEL),
  ]
  const channels = take(ordered).map((one) => placeOut(one, clean, more))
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
  const archived = take(area.archived).map((one) => placeOut(one, clean, more))
  const news = unreadOut(area)
  return {
    default: DEFAULT_CHANNEL,
    pinned,
    channels,
    archived,
    left,
    why: null,
    ...(news === undefined ? {} : { unreadThreads: news }),
  }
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
    ...(input.more === undefined ? {} : archivedIn(input, view.key, words)),
  }
}

/**
 * A channel's archived threads, newest first, with the words asked for in
 * their titles: what its Archived section draws. Out of the fold, since the
 * area holds only what is not archived; bounded, what does not fit counted.
 */
function archivedIn(
  input: ThreadsIn,
  channel: string,
  words: readonly string[],
): { archived: ThreadOut[]; archivedLeft: number } {
  const all = input.fold.threads
    .filter((one) => one.archived && filedIn(one).includes(channel))
    .filter((one) => words.every((word) => one.title.toLowerCase().includes(word)))
    .sort((a, b) => b.last - a.last)
  const kept = all.slice(0, ARCHIVED_MOST)
  return {
    archived: kept.map((one) => threadOut(one, input)),
    archivedLeft: all.length - kept.length,
  }
}

/**
 * The Inbox item a card line is, as the Inbox draws it: the question it puts,
 * else what of its kind waits on the task whose agent it is from — so answering it in the
 * thread settles the Inbox row, one act line (THREADS.md §3.2, "one card, many places").
 */
export function cardOf(
  line: Pick<ThreadLine, 'kind' | 'type' | 'asked' | 'task' | 'from'>,
  thread: Pick<Thread, 'task'>,
  waiting: readonly Waiting[],
): { waiting: string; rev: string } | null {
  if (line.kind !== 'card') return null
  const task = line.from ?? line.task ?? thread.task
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

/** One line of a thread, as its view and a card of Catch up say it. */
export function threadLineOut(
  line: ThreadLine,
  thread: Thread,
  waiting: readonly Waiting[],
  input: ThreadsIn,
): ThreadLineOut {
  const card = cardOf(line, thread, waiting)
  return {
    seq: line.seq,
    at: isoOf(line.at),
    by: line.by,
    kind: line.kind,
    says: cut(input.clean(wordsOfLine(line, thread.key, input.more)), THREADS_OUT_MOST.line),
    ...(card === null ? {} : { card }),
    ...(line.asked ? { asked: line.asked.slice(0, 80) } : {}),
    ...(line.task ? { task: line.task } : {}),
    ...(line.waited === undefined ? {} : { waited: line.waited }),
    ...(input.more === undefined ? {} : lineMoreOut(line, thread, input)),
    ...lineUpdateOut(thread, line, input),
    ...(line.owner && input.more?.owners ? { owner: line.owner } : {}),
    ...(line.files && line.files.length > 0
      ? {
          files: line.files.slice(0, 10).map((one) => ({
            id: one.id,
            name: cut(input.clean(one.name), 200),
            picture: one.picture,
          })),
        }
      : {}),
  }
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
  const said = thread.lines
    .filter((line) => !filed(line))
    .map((line) => ({ line: threadLineOut(line, thread, waiting, input), of: line as unknown }))
  const agent = (words ?? []).map((word) => ({
    line: {
      seq: 0,
      at: isoOf(word.at),
      by: 'agent' as const,
      kind: 'said' as const,
      says: cut(input.clean(word.says), THREADS_OUT_MOST.line),
    },
    of: null,
  }))
  const order = ({ line: a }: { line: ThreadLineOut }, { line: b }: { line: ThreadLineOut }) =>
    a.at.localeCompare(b.at) || a.seq - b.seq
  const sorted = [...said, ...agent].sort(order)
  const fresh = firstNewAt(
    thread,
    sorted.map(({ line, of }) => ({ at: line.at, of })),
    isoOf,
  )
  const all = sorted.map(
    ({ line }, at): ThreadLineOut => (at === fresh ? { ...line, firstNew: true } : line),
  )
  const kept = all.slice(-THREADS_OUT_MOST.lines)
  const stateOf = input.more?.calledState
  return {
    thread: threadOut(thread, input),
    lines: kept,
    left: thread.left + all.length - kept.length,
    agentWords: words === null ? 'reading' : words.length > 0 ? 'read' : 'none',
    why: null,
    ...unseenOut(thread),
    ...(stateOf === undefined ? {} : { agents: calledOut(thread, stateOf) }),
    ...(input.more?.ahead ? { asks: asksOut(thread, input, input.more.ahead) } : {}),
    ...(input.more?.jobOf ? { jobs: jobsOut(thread, input, input.more.jobOf) } : {}),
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

/** The protocol's `ThreadHitSaid`, said again. */
export interface ThreadHitOut {
  thread: string
  title: string
  channel: string | null
  archived: boolean
  in: 'title' | 'line'
  n: number | null
  at: string
  by: ThreadBy | null
  who: string | null
  snippet: string
  span: { from: number; length: number }
}

export interface ThreadSearchOut {
  q: string
  channel: string | null
  hits: ThreadHitOut[]
  left: number
  unread: number
  why: string | null
}

/** One line of a thread's own file, as the search reads it (`ThreadWord`). */
export interface ThreadWordIn {
  n: number
  at: string
  author: string
  text: string
}

/** The most hits one search answers, and how much of a line goes around what was found. */
export const SEARCH_MOST = 50
const AROUND = 160

/** The words to look for: each of two letters or more, lower case, at most eight. */
export function searchWords(q: string): string[] {
  return [
    ...new Set(
      q
        .toLowerCase()
        .split(/\s+/)
        .filter((one) => one.length >= 2),
    ),
  ].slice(0, 8)
}

/**
 * A piece of `text` on one line around the first of `words`, and where that
 * word is in it — or null where not every word is in the text.
 */
export function snippetOf(
  text: string,
  words: readonly string[],
): { snippet: string; span: { from: number; length: number } } | null {
  const flat = text.replace(/\s+/g, ' ').trim()
  const lower = flat.toLowerCase()
  if (words.length === 0 || !words.every((word) => lower.includes(word))) return null
  const first = words[0] ?? ''
  const at = lower.indexOf(first)
  if (flat.length <= AROUND) return { snippet: flat, span: { from: at, length: first.length } }
  const start = Math.max(0, at - Math.floor(AROUND / 3))
  const lead = start > 0 ? '…' : ''
  const piece = flat.slice(start, start + AROUND)
  const tail = start + AROUND < flat.length ? '…' : ''
  return {
    snippet: `${lead}${piece}${tail}`,
    span: { from: at - start + lead.length, length: first.length },
  }
}

const byOfAuthor = (author: string): ThreadBy =>
  author === 'you'
    ? 'you'
    : author.startsWith('device ')
      ? 'device'
      : author === 'agent'
        ? 'agent'
        : author === 'tade'
          ? 'orchestrator'
          : 'tade'

const ownerOfLine = (thread: Thread, n: number): { owner?: string } => {
  const owner = thread.lines.find((one) => one.n === n)?.owner
  return owner === undefined ? {} : { owner }
}

/**
 * What was said in the threads (design addendum): every thread whose title or
 * whose words have every one of `q`'s words, archived ones too, in one channel
 * or all — the words read from each thread's own file where `wordsOf` holds it
 * (null: not readable now, searched by title and its fold's lines alone) and
 * from its fold's lines otherwise. Newest first; what does not fit is counted.
 */
export function threadSearchOut(
  input: Pick<ThreadsIn, 'fold' | 'clean' | 'more'>,
  q: string,
  channel: string | null,
  wordsOf: (thread: string) => readonly ThreadWordIn[] | null | undefined,
): ThreadSearchOut {
  const words = searchWords(q)
  const hits: ThreadHitOut[] = []
  let unread = 0
  for (const thread of input.fold.threads) {
    const filed = filedIn(thread)
    if (channel !== null ? !filed.includes(channel) : filed.length === 0) continue
    const home = filed.includes(thread.home) ? thread.home : (filed[0] ?? null)
    const title = cut(input.clean(thread.title), THREADS_OUT_MOST.title)
    const base = { thread: thread.key, title, channel: home, archived: thread.archived }
    const titled = snippetOf(title, words)
    if (titled)
      hits.push({
        ...base,
        in: 'title',
        n: null,
        at: isoOf(thread.last),
        by: null,
        who: null,
        ...titled,
      })
    const file = wordsOf(thread.key)
    if (file === null) unread++
    const lines: { n: number | null; at: string; by: ThreadBy; who: string; text: string }[] = file
      ? file.map((one) => ({
          n: one.n,
          at: one.at,
          by: byOfAuthor(one.author),
          who: whoSaid(
            // Its file says an orchestrator answered, and its line in the journal which.
            { by: byOfAuthor(one.author), ...ownerOfLine(thread, one.n) },
            thread,
            input.more?.owners,
          ),
          text: one.text,
        }))
      : thread.lines
          .filter((one) => one.kind === 'said' || one.kind === 'summary')
          .map((one) => ({
            n: one.n ?? null,
            at: isoOf(one.at),
            by: one.by,
            who: whoSaid(one, thread, input.more?.owners),
            text: one.says,
          }))
    for (const line of lines) {
      const found = snippetOf(input.clean(line.text), words)
      if (!found) continue
      hits.push({
        ...base,
        in: 'line',
        n: line.n,
        at: line.at,
        by: line.by,
        who: line.who,
        ...found,
      })
    }
  }
  hits.sort((a, b) => b.at.localeCompare(a.at) || (b.n ?? 0) - (a.n ?? 0))
  return {
    q: q.slice(0, 200),
    channel,
    hits: hits.slice(0, SEARCH_MOST),
    left: Math.max(hits.length - SEARCH_MOST, 0),
    unread,
    why: words.length === 0 ? 'say words of two letters or more' : null,
  }
}

/** The protocol's `RecentThreadsSaid`, said again. */
export interface RecentThreadsOut {
  threads: { thread: ThreadOut; at: string; how: 'wrote' | 'opened' }[]
  why: string | null
}

/** The most threads `recent threads` answers. */
export const RECENT_MOST = 20

/**
 * The threads the person was last active in, newest first (design addendum):
 * where they last wrote — a line of theirs in its fold — or opened it, as
 * `seen` says (`thread_seen`, ms), whichever is newer. Filed into a channel only.
 */
export function recentThreadsOut(
  input: ThreadsIn,
  seen: (thread: string) => number,
): RecentThreadsOut {
  const rows: { thread: Thread; at: number; how: 'wrote' | 'opened' }[] = []
  for (const thread of input.fold.threads) {
    if (filedIn(thread).length === 0) continue
    const wrote = thread.lines.findLast((one) => one.by === 'you' || one.by === 'device')?.at ?? 0
    const opened = seen(thread.key)
    if (wrote === 0 && opened === 0) continue
    rows.push(
      wrote >= opened ? { thread, at: wrote, how: 'wrote' } : { thread, at: opened, how: 'opened' },
    )
  }
  rows.sort((a, b) => b.at - a.at)
  return {
    threads: rows
      .slice(0, RECENT_MOST)
      .map((one) => ({ thread: threadOut(one.thread, input), at: isoOf(one.at), how: one.how })),
    why: null,
  }
}
