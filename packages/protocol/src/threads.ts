import { z } from 'zod'

// Threads and places, as `tade/1` reads them (THREADS.md §7, THREADS-FLOW.md
// §7.3): the places — Pinned, Channels, Sections — the threads in one place,
// and one thread's lines, each made by the machine that holds them out of the
// very fold its window's Threads place draws (`@tade/core`'s `threadArea`),
// cleaned there before anything leaves it.
//
// **Reads, not streams.** A stream is the journal read by cursor; a place's
// threads are a fold of it, and what is unread moves with a look. So a device
// reads `places`, `threads` and `thread` (`place.ts`'s `THREAD_READS`) and
// reads again when a thread's conversation stream (`thread/<key>`) brings a
// line — status is a query, never a memory a device keeps.
//
// **Bounded, and what is left out is counted** (`left`), never dropped without
// a number. Every word somebody said is material: a title, a line, a channel's
// name, drawn as text and never as an instruction.
//
// Asked with `task` `here`, as the machine's own; nothing here is a path.

/** A thread's key: its subject, the same on every surface (`@tade/core`'s `ThreadKey`). */
export const THREAD_KINDS = [
  'task',
  'effort',
  'finding',
  'review',
  'run',
  'asked',
  'topic',
  'general',
] as const

/** Within 240 characters as `thread:<key>`, as a conversation id is. */
export const THREAD_KEY_MOST = 232

// Printable ASCII and no space after the kind: what a key is ever minted with.
const THREAD_KEY_RE = `(?:${THREAD_KINDS.join('|')}):[!-~]{1,${THREAD_KEY_MOST - 8}}`
export const ThreadKey = z
  .string()
  .max(THREAD_KEY_MOST)
  .regex(new RegExp(`^${THREAD_KEY_RE}$`))

/** The pattern, for a conversation id and a stream's name to embed. */
export const THREAD_KEY_PATTERN = THREAD_KEY_RE

/**
 * A place: a channel (Amir, 28 Dec: "Channels only, one default #general").
 * There are no per-project sections; a task's conversation is its agent's.
 */
export const PlaceKey = z.string().regex(/^channel:[a-z0-9][a-z0-9-]{0,47}$/)

/** An ISO date. */
const When = z.string().max(40)

/** The most words of one title, name or line one answer carries. */
export const THREAD_WORDS = 2_000

/** Who said a line, as every surface marks it. */
export const THREAD_BYS = ['you', 'orchestrator', 'agent', 'tade', 'watch', 'device'] as const

/** How a line is drawn (`Said.kind` on a Server). */
export const THREAD_LINE_KINDS = ['said', 'notice', 'card', 'plan', 'summary'] as const

/**
 * A thread's own agent, where it has one (THREADS-FLOW.md §4): `here/<topic>`,
 * an agent with no task, running, stopped after it ran, or gone — its harness
 * keeps its conversation no more. `cwd` is shortened to `~` there.
 */
export const ThreadAgentSaid = z.strictObject({
  id: z.string().min(3).max(240),
  state: z.enum(['running', 'stopped', 'gone']),
  harness: z.string().max(80),
  cwd: z.string().max(400),
  /** When it was first started, where that is known. */
  since: When.nullable(),
})
export type ThreadAgentSaid = z.infer<typeof ThreadAgentSaid>

/** How a thread stands, derived there: something in it waits on you, its agent works, or neither. */
export const THREAD_STATES = ['waiting', 'working', 'open', 'older', 'archived'] as const

/** One thread, as a list draws it. */
export const ThreadSaid = z.strictObject({
  key: ThreadKey,
  kind: z.enum(THREAD_KINDS),
  /** The channel it was started or filed in; null where its home is no channel (a task's own). */
  home: PlaceKey.nullable(),
  /** The channels it shows in beyond its home: linked by hand, or by a channel's follow rule. */
  linkedInto: z.array(PlaceKey).max(32),
  project: z.string().max(100).nullable(),
  title: z.string().max(300),
  task: z.string().max(300).nullable(),
  /** What it is linked to by hand: `pr:…`, `sentry:…`, `linear:…`, `doc:…`. */
  subjects: z.array(z.string().max(300)).max(16),
  /** Its newest line, or null for a thread with none yet. */
  last: z.strictObject({ at: When, by: z.enum(THREAD_BYS), says: z.string().max(300) }).nullable(),
  /**
   * Its first line, as a channel's stream draws a thread (Slack's: the message
   * that began it, its replies under it). Absent where it is no longer kept,
   * and from an older Tade, which a device draws from its title instead.
   */
  opening: z
    .strictObject({ at: When, by: z.enum(THREAD_BYS), says: z.string().max(300) })
    .optional(),
  /** How many lines came after its first: "3 replies". Absent from an older Tade. */
  replies: z.int().nonnegative().optional(),
  unread: z.int().nonnegative(),
  waiting: z.int().nonnegative(),
  state: z.enum(THREAD_STATES),
  pinned: z.boolean(),
  followed: z.boolean(),
  muted: z.boolean(),
  /** A topic's own agent; absent on a thread that never had one. */
  agent: ThreadAgentSaid.optional(),
  /** A chat from before threads (`task:chats/<n>`), drawn marked *chat*. */
  chat: z.literal(true).optional(),
  /**
   * The platform its task was begun on, on a Tade Server (`slack`): drawn
   * marked with it, in `#general` with its project as a filter (THREADS.md §3.6).
   */
  via: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .optional(),
  /**
   * What a `thread` or `threadagent` verb about it echoes as `was`: moves with
   * its home, pins, mutes, follows, archive and agent, never with a new line,
   * so a press is refused only where what it toggles moved.
   */
  rev: z.string().min(1).max(64),
})
export type ThreadSaid = z.infer<typeof ThreadSaid>

/** A channel's follow rule, as told. */
export const FollowSaid = z.strictObject({
  kind: z.enum(['task', 'finding', 'review', 'effort']),
  projects: z.array(z.string().max(100)).max(32),
  match: z.string().max(200).nullable(),
})

/** One channel, as the places list draws it. */
export const PlaceSaid = z.strictObject({
  key: PlaceKey,
  /** Its name as the person wrote it, without the `#`. */
  name: z.string().max(120),
  /** Threads in it with anything unread, muted ones not counted. */
  unread: z.int().nonnegative(),
  /** What waits on the person in its threads: never muted. */
  waiting: z.int().nonnegative(),
  /** How many threads it holds, home or linked. */
  threads: z.int().nonnegative(),
  muted: z.boolean(),
  archived: z.boolean(),
  pinned: z.boolean(),
  follows: z.array(FollowSaid).max(16),
  /** What a `channel` verb about it echoes as `was`: moves with its name, pin, mute, archive and rules. */
  rev: z.string().min(1).max(64),
})
export type PlaceSaid = z.infer<typeof PlaceSaid>

/** The most places one `places` answer carries, every list together. */
export const PLACES_MOST = 200

/** A `places` read's answer: the Threads area, top to bottom — PINNED, then CHANNELS. */
export const PlacesSaid = z.strictObject({
  /** The default channel, always among `channels`: what nobody filed elsewhere lands in. */
  default: PlaceKey,
  /** Pinned threads and channels, from anywhere, in the order pinned. */
  pinned: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('place'), key: PlaceKey }),
        z.strictObject({ kind: z.literal('thread'), key: ThreadKey, title: z.string().max(300) }),
      ]),
    )
    .max(PLACES_MOST),
  /** The channels, the default first. */
  channels: z.array(PlaceSaid).max(PLACES_MOST),
  /** Channels archived: out of the list, still found. */
  archived: z.array(PlaceSaid).max(PLACES_MOST),
  /** How many places did not fit. */
  left: z.int().nonnegative(),
  /** Why there are none — not read yet — or null where the lists are the answer. */
  why: z.string().max(300).nullable(),
})
export type PlacesSaid = z.infer<typeof PlacesSaid>

/** The most threads one `threads` answer carries; the rest are counted. */
export const THREADS_PAGE = 100

/** A schedule that posts into a place or a thread (THREADS.md §3.7). */
export const AutomationSaid = z.strictObject({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  project: z.string().max(100),
  posts: z.strictObject({
    place: z.string().max(200).optional(),
    thread: z.string().max(THREAD_KEY_MOST).optional(),
  }),
})
export type AutomationSaid = z.infer<typeof AutomationSaid>

/** A `threads` read's answer: the threads in one channel, those waiting first, then newest, and what posts there. */
export const ThreadsSaid = z.strictObject({
  channel: PlaceKey,
  threads: z.array(ThreadSaid).max(THREADS_PAGE),
  /** Threads in it that did not fit, or that the words asked for did not match. */
  left: z.int().nonnegative(),
  /** Its Automations: schedules whose `posts` name it. */
  automations: z.array(AutomationSaid).max(50),
  why: z.string().max(300).nullable(),
})
export type ThreadsSaid = z.infer<typeof ThreadsSaid>

/** One line of a thread. */
export const ThreadLineSaid = z.strictObject({
  /** The journal's seq; an agent's own words, which the journal does not hold, are 0. */
  seq: z.int().nonnegative(),
  at: When,
  by: z.enum(THREAD_BYS),
  kind: z.enum(THREAD_LINE_KINDS),
  says: z.string().max(THREAD_WORDS),
  /**
   * The Inbox item a card is, as the Inbox draws it: its `key` and the `rev`
   * an answer echoes, so answering it here settles it everywhere. Absent on a
   * card that waits on nobody now.
   */
  card: z.strictObject({ waiting: z.string().max(400), rev: z.string().max(400) }).optional(),
  /** The question it puts or answers, where it is one. */
  asked: z.string().max(80).optional(),
  /** The task it is about, where that is not the thread's own. */
  task: z.string().max(300).optional(),
})
export type ThreadLineSaid = z.infer<typeof ThreadLineSaid>

/** The most lines one `thread` answer carries: the newest, with how many went before. */
export const THREAD_LINES_PAGE = 120

/** A `thread` read's answer: the thread, and its newest lines oldest first. */
export const ThreadViewSaid = z.strictObject({
  thread: ThreadSaid.nullable(),
  lines: z.array(ThreadLineSaid).max(THREAD_LINES_PAGE),
  /** Lines before the first one here. */
  left: z.int().nonnegative(),
  /** Its agent's words were not read yet: ask again shortly for them. */
  agentWords: z.enum(['read', 'reading', 'none']),
  why: z.string().max(300).nullable(),
})
export type ThreadViewSaid = z.infer<typeof ThreadViewSaid>

/** What a threads read names as its task: the machine answering. */
export const THREADS_READ_TASK = 'here'

/**
 * What a threads read asks, or null where it is not one this machine answers:
 * `places` with nothing in the query; `threads` with `channel=<key>` and
 * optional `q=<words>`; `thread` with `thread=<key>`.
 */
export function threadsAsked(ask: {
  name: string
  task: string
  n: number | null
  query: string
}):
  | { name: 'places' }
  | { name: 'threads'; channel: string; q: string }
  | { name: 'thread'; thread: string }
  | null {
  if (ask.task !== THREADS_READ_TASK || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  const keys = [...query.keys()]
  if (ask.name === 'places') return ask.query === '' ? { name: 'places' } : null
  if (ask.name === 'threads') {
    const channel = query.get('channel') ?? ''
    if (!PlaceKey.safeParse(channel).success) return null
    if (keys.some((key) => key !== 'channel' && key !== 'q')) return null
    return { name: 'threads', channel, q: (query.get('q') ?? '').slice(0, 200) }
  }
  if (ask.name === 'thread') {
    const thread = query.get('thread') ?? ''
    if (!ThreadKey.safeParse(thread).success || keys.some((key) => key !== 'thread')) return null
    return { name: 'thread', thread }
  }
  return null
}

/**
 * The verbs about threads, each `act`ed with `machine: 'here'` and its body
 * read by `@tade/web`'s verb table (`verbs-threads.ts`), as every verb's is:
 * `thread` (start, rename, move, link, unlink, pin, unpin, follow,
 * unfollow, mute, unmute, archive, restore, seen), `channel` (make, rename,
 * archive, restore, pin, unpin, mute, unmute, follow, unfollow) and
 * `threadagent` (start, stop: a topic's own agent, THREADS-FLOW.md §7.3).
 */
export const THREAD_VERBS = ['thread', 'channel', 'threadagent'] as const

/**
 * What the `thread` verb does: `start` a topic in a channel, and the rest
 * about one thread. `start` assumes nothing (`was` is not compared); every
 * other compares the thread's `rev`. Words go in by `say` on the thread's
 * conversation (`thread:<key>`), never by a verb.
 */
export const THREAD_CHANGES = [
  'start',
  'rename',
  'move',
  'link',
  'unlink',
  'pin',
  'unpin',
  'follow',
  'unfollow',
  'mute',
  'unmute',
  'archive',
  'restore',
  'seen',
] as const

/** What the `channel` verb does: `make` assumes nothing, the rest compare the channel's `rev`. */
export const CHANNEL_CHANGES = [
  'make',
  'rename',
  'archive',
  'restore',
  'pin',
  'unpin',
  'mute',
  'unmute',
  'follow',
  'unfollow',
] as const

/**
 * What the `threadagent` verb does (THREADS-FLOW.md §7.3): `start` a topic's
 * own agent — or bring back the one it had, on its conversation — and `stop`
 * it. At the agents scope, as starting and stopping any agent is.
 */
export const THREAD_AGENT_CHANGES = ['start', 'stop'] as const

const Common = {
  machine: z.literal('here'),
  /** The thread's or channel's `rev` as drawn; anything for `start` and `make`, which assume nothing. */
  was: z.string().min(1).max(64),
  key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  rev: z.int().nonnegative(),
}

/**
 * The `thread` verb's body: `thread` is '' only for `start`, which names its
 * channel in `channel` (never `place`, which names a machine on the rail).
 */
export const ThreadActBody = z
  .strictObject({
    ...Common,
    change: z.enum(THREAD_CHANGES),
    thread: z.union([z.literal(''), ThreadKey]),
    /** `start`: where; `move`, `link`, `unlink`: which channel. */
    channel: z.union([z.literal(''), PlaceKey]).default(''),
    /** `start`: what it begins with, or nothing. */
    text: z.string().max(8_000).default(''),
    /** `start`, `rename`: its title. */
    title: z.string().max(300).default(''),
  })
  .refine((body) => (body.change === 'start') === (body.thread === ''))
  .refine((body) => !['start', 'rename'].includes(body.change) || body.title.trim() !== '')
  .refine(
    (body) => ['start', 'move', 'link', 'unlink'].includes(body.change) === (body.channel !== ''),
  )
  .refine((body) => body.change !== 'move' || body.thread.startsWith('topic:'))
export type ThreadActBody = z.infer<typeof ThreadActBody>

/** The `channel` verb's body: `channel` is '' only for `make`, which names it in `name`. */
export const ChannelActBody = z
  .strictObject({
    ...Common,
    change: z.enum(CHANNEL_CHANGES),
    channel: z.union([z.literal(''), PlaceKey]),
    /** `make`, `rename`: its name, without the `#`. */
    name: z.string().max(120).default(''),
    /** `follow`, `unfollow`: the rule. */
    rule: FollowSaid.optional(),
  })
  .refine((body) => (body.change === 'make') === (body.channel === ''))
  .refine((body) => !['make', 'rename'].includes(body.change) || body.name.trim() !== '')
  .refine((body) => ['follow', 'unfollow'].includes(body.change) === (body.rule !== undefined))
export type ChannelActBody = z.infer<typeof ChannelActBody>

/** The `threadagent` verb's body: a topic's key, and for `start` what it is told first (`said`, as `steer`'s). */
export const ThreadAgentActBody = z.strictObject({
  ...Common,
  change: z.enum(THREAD_AGENT_CHANGES),
  thread: ThreadKey.refine((key) => key.startsWith('topic:')),
  said: z.string().max(8_000).default(''),
})
export type ThreadAgentActBody = z.infer<typeof ThreadAgentActBody>
