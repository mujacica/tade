import { z } from 'zod'
import { AttachmentFiles, FILES_MOST } from './attachments.ts'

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

/**
 * The most words of one message in a thread's view (`ThreadLineSaid.says`): a whole reply, never
 * a preview. At `THREAD_WORDS` an agent's long answer ended "His main …" with nothing to open the
 * rest (Kenan, 30 Dec). A view past a frame drops its oldest lines, never a line's end.
 */
export const THREAD_LINE_WORDS = 12_000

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

/** Where a thread's model came from: its own choice, its channel's, every thread's, or the `medium` default. */
export const THREAD_MODEL_FROM = ['thread', 'channel', 'threads', 'default'] as const

/** Where a thread's title came from: somebody chose it, Tade named it, or it is its first words. */
export const THREAD_TITLED = ['person', 'tade', 'first-words'] as const

/** When a thread tells the person a reply came: every reply, only when it asks, or never. */
export const THREAD_NOTIFY = ['all', 'asks', 'none'] as const

/**
 * What a thread's own agent runs on, resolved there (`@tade/core`'s
 * `threadModelOf`, design §5.1): the thread's own choice, its channel's, every
 * thread's, else the `medium` size. Only to a device whose hello says
 * `threadModels`.
 */
export const ThreadModelSaid = z.strictObject({
  /** What was asked for, as written: `medium`, a route, a model id; null where nothing was. */
  asked: z.string().max(120).nullable(),
  /** What it resolves to now: the model id a new turn starts on; null where the harness decides. */
  model: z.string().max(120).nullable(),
  /** Short, for a chip: `Opus 5.5`. */
  label: z.string().max(40),
  /** The account it runs as by name; null for the harness's own sign-in. */
  account: z.string().max(80).nullable(),
  /** How hard it thinks; null where the harness decides. */
  thinking: z.string().max(40).nullable(),
  /** Where `asked` came from. */
  from: z.enum(THREAD_MODEL_FROM),
  /** A change told while its agent's turn ran: it applies once that turn ends. */
  pending: z.boolean(),
})
export type ThreadModelSaid = z.infer<typeof ThreadModelSaid>

/** The most of a thread agent's state word (`ThreadSaid.doing`). */
export const THREAD_DOING_MOST = 120

/** A line as a list draws it: when, by whom, who that is in words, and its words. */
const LineSaid = z.strictObject({
  at: When,
  by: z.enum(THREAD_BYS),
  /**
   * Who said it, as a row names them — `You`, `Tade`, `Agent`, a task's name —
   * so no device guesses it from `by`. Only to a device whose hello says `threadModels`.
   */
  who: z.string().max(120).optional(),
  /** Its words: read from the thread's own file where the journal keeps only a line number; `''` where they could not be read. */
  says: z.string().max(300),
})

/** Who said something, asked it or answers, by id: an orchestrator's (`@tade`, a company), or an agent's (`tade/fix`, `here/k7f2`). */
const Somebody = z.string().min(1).max(240)

/** Somebody by id, and what they are called on screen. */
export const FaceSaid = z.strictObject({ id: Somebody, name: z.string().max(120) })
export type FaceSaid = z.infer<typeof FaceSaid>

/** Who answered a new thread that mentions nobody, as a channel was told it. */
export const CHANNEL_ANSWERS = ['orchestrator', 'agent', 'nobody'] as const

/**
 * Who answers in a thread where a message mentions nobody (`channelStream`). Always `orchestrator`,
 * the one whose the channel is; an older Tade says `nobody`, notes; `agent`, its own; or one task's
 * agent, by its id. What `with` takes.
 */
export const Answerer = z.union([
  z.enum(CHANNEL_ANSWERS),
  z
    .string()
    .max(240)
    .regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/),
])

/** The most one message asks, and so the most ids its `to` names. */
export const ASKED_MOST = 4

/**
 * Whom a message asks, by the ids `mentions` gave: exactly these. **Empty, it mentions nobody, and
 * asks the orchestrator whose the channel is** — an older device's note too. Left out, the `@names`
 * in its words say, `@tade` and `@orch` being that orchestrator. Checked again where the words arrive.
 */
export const AskedTo = z.array(Somebody).max(ASKED_MOST)

/**
 * How a thread stands, derived there: something in it waits on you, its agent works, or neither.
 * `working` is an agent in a turn now; one alive between turns is `open`, its `agent` `running`.
 */
export const THREAD_STATES = ['waiting', 'working', 'open', 'older', 'archived'] as const

/** An orchestrator's id: `tade`, or a company's group. */
const Owner = z.string().min(1).max(64)

/** The most orchestrators one `places` answer names. */
export const OWNERS_MOST = 64

/** One orchestrator a channel may belong to, as a device lists them (`PlacesSaid.owners`). */
export const OwnerSaid = z.strictObject({
  id: Owner,
  name: z.string().max(120),
  /** There is none any more: a channel is still its, and nobody answers there until the person says whose it is. */
  gone: z.literal(true).optional(),
  /** The accounts a thread of its may run as, by name. */
  accounts: z.array(z.string().max(80)).max(16),
})
export type OwnerSaid = z.infer<typeof OwnerSaid>

/** The automation that made a thread, for its tag and where that leads (`catchUp`). */
const MadeBySaid = z.strictObject({
  /** Its schedule's id, as `AutomationSaid.id`. */
  id: z.string().min(1).max(200),
  /** What it is called and the project it is in; both absent where it was removed since. */
  name: z.string().max(200).optional(),
  project: z.string().max(100).optional(),
})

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
  /** The orchestrator that answers in it (`PlacesSaid.owners`): only to a device whose hello says `threadOwners`. */
  owner: Owner.optional(),
  task: z.string().max(300).nullable(),
  /** What it is linked to by hand: `pr:…`, `sentry:…`, `linear:…`, `doc:…`. */
  subjects: z.array(z.string().max(300)).max(16),
  /**
   * Its newest message — somebody's words, never a notice or a card where it
   * has any — or null for a thread with none yet.
   */
  last: LineSaid.nullable(),
  /**
   * Its first line, as a channel's stream draws a thread (Slack's: the message
   * that began it, its replies under it). Absent where it is no longer kept,
   * and from an older Tade, which a device draws from its title instead.
   */
  opening: LineSaid.optional(),
  /** How many lines came after its first: "3 replies". Absent from an older Tade. */
  replies: z.int().nonnegative().optional(),
  unread: z.int().nonnegative(),
  waiting: z.int().nonnegative(),
  state: z.enum(THREAD_STATES),
  pinned: z.boolean(),
  followed: z.boolean(),
  muted: z.boolean(),
  /**
   * Replies in it the person has not seen, for `N new`; absent where there are none. This and
   * `automation` only to a device whose hello says `catchUp`.
   */
  newReplies: z.int().positive().optional(),
  /** The automation that made it: absent on a thread a person or Tade made. */
  automation: MadeBySaid.optional(),
  /** A topic's own agent; absent on a thread that never had one. */
  agent: ThreadAgentSaid.optional(),
  /**
   * A chat from before threads (`task:chats/<n>`). No longer drawn as a word
   * (design §4.1); still sent to a device that does not say `threadModels`.
   */
  chat: z.literal(true).optional(),
  /**
   * What its own agent runs on (design §5.4): on a topic, which has an agent of
   * its own or would start one; absent elsewhere. This and the three after it
   * only to a device whose hello says `threadModels`.
   */
  model: ThreadModelSaid.optional(),
  /** Its messages, every one: the person's, Tade's and its agent's words, never a tool's output, a notice or a card. */
  messages: z.int().nonnegative().optional(),
  /** Schedules posting into it, or the one it is a run or finding of. */
  automations: z.int().nonnegative().optional(),
  /** Where its title came from. */
  titled: z.enum(THREAD_TITLED).optional(),
  /** When it tells the person a reply came, resolved: muted is `none`. */
  notify: z.enum(THREAD_NOTIFY).optional(),
  /**
   * What its own agent is doing now, in the words the agent rows use (design
   * §4.4): `Thinking`, `Running the tests`, `Reading app.ts`, `Waits for you`.
   * Absent where it has no agent running. Never a command.
   */
  doing: z.string().max(THREAD_DOING_MOST).optional(),
  /**
   * What the surfaces sort by (design addendum), so none works it out: its
   * last activity and when it began (ISO), and its title folded for
   * comparing. Unread is `unread`. Only to a device whose hello says `threadModels`.
   */
  sort: z.strictObject({ active: When, created: When, title: z.string().max(300) }).optional(),
  /**
   * Who answers in it where a message mentions nobody, and what the box calls them: `To Tade`.
   * Only to a device whose hello says `channelStream`.
   */
  with: z.strictObject({ who: Answerer, name: z.string().max(120) }).optional(),
  /** Archived by Tade for going quiet (`threads.archive_after_days`), not by a person: any new line brings it back. */
  autoArchived: z.literal(true).optional(),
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
  /** What a new thread in it runs on (`channels.<id>.*`, else every thread's): only to a device whose hello says `threadModels`. */
  model: ThreadModelSaid.optional(),
  /** When its threads tell the person a reply came, as its row says or every thread's: likewise. */
  notify: z.enum(THREAD_NOTIFY).optional(),
  /** Whose it is (`PlacesSaid.owners`), where there are several orchestrators: only to a device whose hello says `threadOwners`. */
  owner: Owner.optional(),
  /**
   * Who answers a new thread in it where a message mentions nobody: `orchestrator`, but from an
   * older Tade, which says where it was told (`channel`, `threads`, or `default`). This and the two after it only to a device whose hello says `channelStream`.
   */
  answers: z
    .strictObject({
      who: z.enum(CHANNEL_ANSWERS),
      name: z.string().max(120),
      from: z.enum(['channel', 'threads', 'default']),
    })
    .optional(),
  /**
   * Threads in it the person follows with something new: the number it wears, never drawn as a 0.
   * `unread` above it with none here is a bold name and no number.
   */
  unreadFollowed: z.int().nonnegative().optional(),
  /** The newest thing said in any of its threads, for a phone's row; null where nothing was. */
  newest: LineSaid.nullable().optional(),
  /** What a `channel` verb about it echoes as `was`: moves with its name, pin, mute, archive and rules. */
  rev: z.string().min(1).max(64),
})
export type PlaceSaid = z.infer<typeof PlaceSaid>

/** The most places one `places` answer carries, every list together. */
export const PLACES_MOST = 200

/** The most choices a model chip is offered, and accounts. */
export const MODEL_CHOICES_MOST = 40
export const ACCOUNT_CHOICES_MOST = 16

/**
 * One thing a model chip may offer (design §5.3): a size, a route, or a
 * model, as the `model` change takes it in `model`, with what it resolves to.
 */
export const ModelChoiceSaid = z.strictObject({
  /** What the `model` change is sent: `medium`, a route's name, a model id. */
  value: z.string().max(120),
  /** As a menu says it: `Medium · Opus 5.5`. */
  label: z.string().max(60),
  size: z.enum(['small', 'medium', 'large']).nullable(),
  /** The thinking levels it takes, where they are known; none where its harness decides. */
  thinking: z.array(z.string().max(40)).max(8),
})
export type ModelChoiceSaid = z.infer<typeof ModelChoiceSaid>

/**
 * A `places` read's answer: the Threads area as every surface draws it, Slack's shape (Amir,
 * 31 Dec): the channels down the side and nothing else — no Recent section, no thread listed
 * under its channel there. A channel opened lists its threads (`threads`) as one list, the
 * pinned first; `pinned` is what is pinned, for that order and for Find, never a section of its own.
 */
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
  /**
   * What is new across every channel: `followed`, the number the `Threads` row wears, absent
   * where no followed thread has anything new; `unread`, every thread with something new. Absent
   * where nothing is new, and to a device whose hello does not say `catchUp`.
   */
  unreadThreads: z
    .strictObject({
      followed: z.int().positive().optional(),
      unread: z.int().positive(),
    })
    .optional(),
  /**
   * What a model chip may offer, bounded, so a device draws the picker without
   * knowing the config; and every thread's own default. Only to a device whose
   * hello says `threadModels`.
   */
  models: z.array(ModelChoiceSaid).max(MODEL_CHOICES_MOST).optional(),
  /** The accounts a thread may run as, by name. */
  accounts: z.array(z.string().max(80)).max(ACCOUNT_CHOICES_MOST).optional(),
  /** What a thread runs on where neither it nor its channel says (`threads.*`, else medium). */
  model: ThreadModelSaid.optional(),
  /**
   * The orchestrators a channel may belong to, Tade's own first, then each company's, then any
   * a channel still names that is gone. Absent where there is only one, and to a device whose
   * hello does not say `threadOwners`.
   */
  owners: z.array(OwnerSaid).max(OWNERS_MOST).optional(),
})
export type PlacesSaid = z.infer<typeof PlacesSaid>

/** The most threads one `threads` answer carries; the rest are counted. */
export const THREADS_PAGE = 100

/** The most archived threads one `threads` answer carries; the rest are counted. */
export const ARCHIVED_PAGE = 50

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
  /**
   * Its archived threads, newest first, for its Archived section: still found,
   * never deleted. Only to a device whose hello says `threadModels`.
   */
  archived: z.array(ThreadSaid).max(ARCHIVED_PAGE).optional(),
  /** Archived threads that did not fit. */
  archivedLeft: z.int().nonnegative().optional(),
})
export type ThreadsSaid = z.infer<typeof ThreadsSaid>

/** The most hits one `thread search` answers; the rest are counted. */
export const THREAD_HITS_MOST = 50

/** One place words were found: a thread's title, or one of its lines, with where in the snippet they are. */
export const ThreadHitSaid = z.strictObject({
  thread: ThreadKey,
  /** Its title as now; its channel, null where it is in none. */
  title: z.string().max(300),
  channel: PlaceKey.nullable(),
  archived: z.boolean(),
  /** `title` where the title has the words, `line` where a line does. */
  in: z.enum(['title', 'line']),
  /** The line's place in its thread's file, where `in` is `line`; null for the title. */
  n: z.int().nonnegative().nullable(),
  at: When,
  by: z.enum(THREAD_BYS).nullable(),
  who: z.string().max(120).nullable(),
  /** A short piece of the words around what was found, on one line. */
  snippet: z.string().max(300),
  /** Where the first word found is in `snippet`: from, and how long, in UTF-16 units. */
  span: z.strictObject({ from: z.int().nonnegative(), length: z.int().nonnegative() }),
})
export type ThreadHitSaid = z.infer<typeof ThreadHitSaid>

/** A `thread search` read's answer: the hits, newest first, and what could not be read. */
export const ThreadSearchSaid = z.strictObject({
  q: z.string().max(200),
  channel: PlaceKey.nullable(),
  hits: z.array(ThreadHitSaid).max(THREAD_HITS_MOST),
  /** Hits that did not fit. */
  left: z.int().nonnegative(),
  /** Threads whose words could not be read now: searched by title alone. */
  unread: z.int().nonnegative(),
  why: z.string().max(300).nullable(),
})
export type ThreadSearchSaid = z.infer<typeof ThreadSearchSaid>

/** The most threads `recent threads` answers. */
export const RECENT_MOST = 20

/**
 * A `recent threads` read's answer: the threads the person last wrote in or opened, newest first.
 * For Find (⌘K) to offer first — never drawn as a section down the side, where it only repeated
 * threads already in their channel.
 */
export const RecentThreadsSaid = z.strictObject({
  threads: z
    .array(z.strictObject({ thread: ThreadSaid, at: When, how: z.enum(['wrote', 'opened']) }))
    .max(RECENT_MOST),
  why: z.string().max(300).nullable(),
})
export type RecentThreadsSaid = z.infer<typeof RecentThreadsSaid>

/** How what a message asked for stands, one at a time (`@tade/core`'s `REACTION_STATES`): drawn with its word. */
export const THREAD_MARKS = ['seen', 'working', 'needs_you', 'done', 'failed', 'declined'] as const

/** What a line of its own says of work made in a thread (`@tade/core`'s `THREAD_MILESTONES`). */
export const THREAD_MILESTONES = [
  'asks',
  'review',
  'checks-passed',
  'checks-failed',
  'finished',
  'failed',
  'stopped',
] as const

/** How a piece of work's live message stands (`@tade/core`'s `THREAD_LIVE_STATES`). */
export const THREAD_LIVES = [
  'queued',
  'working',
  'needs-you',
  'idle',
  'parked',
  'done',
  'failed',
  'stopped',
  'declined',
  'unknown',
] as const

/** The most of an agent's own steps a live message lists. */
export const THREAD_STEPS_MOST = 12

/** One line of a thread. */
export const ThreadLineSaid = z.strictObject({
  /** The journal's seq; an agent's own words, which the journal does not hold, are 0. */
  seq: z.int().nonnegative(),
  at: When,
  by: z.enum(THREAD_BYS),
  kind: z.enum(THREAD_LINE_KINDS),
  says: z.string().max(THREAD_LINE_WORDS),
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
  /** Which orchestrator said it, where it is not Tade's own: only to a device whose hello says `threadOwners`. */
  owner: Owner.optional(),
  /**
   * The pictures and files said with it, each asked for by its id with the
   * `attachment` read (`attachments.ts`, task `here`): the shape a
   * conversation's `Message.files` has. Only to a device whose hello says
   * `attachments`, and absent where none went.
   */
  files: AttachmentFiles.optional(),
  /**
   * How long an agent waited for what this line settles, in ms: on a `CI passed` or `CI failed`
   * notice, from the wait it answers to this line (#109). Absent where the wait was not read —
   * never a wait of nothing. Only to a device whose hello says `threadModels`.
   */
  waited: z.int().nonnegative().optional(),
  /**
   * Who said it, by id and by name, whom it asked, and the line (`seq`) it answers. These four and
   * `job` only to a device whose hello says `channelStream`.
   */
  from: Somebody.optional(),
  who: z.string().max(120).optional(),
  to: z.array(Somebody).max(ASKED_MOST).optional(),
  answers: z.int().nonnegative().optional(),
  /** The task made here at this line: drawn as its card (`ThreadViewSaid.jobs`), not as a notice. */
  job: z.string().max(300).optional(),
  /**
   * The mark under a person's message: how what it asked for stands (`THREAD_MARKS`); absent, none.
   * This and the two after it only to a device whose hello says `threadUpdates`.
   */
  mark: z.enum(THREAD_MARKS).optional(),
  /** What this line says of work made in the thread, where it is one of those (`THREAD_MILESTONES`). */
  milestone: z.enum(THREAD_MILESTONES).optional(),
  /** Where it is to be read: the review a `review` milestone opened. */
  url: z
    .string()
    .max(500)
    .regex(/^https?:\/\//)
    .optional(),
  /** The first line here the person has not seen: NEW is drawn over it. Only to a device whose hello says `catchUp`. */
  firstNew: z.literal(true).optional(),
})
export type ThreadLineSaid = z.infer<typeof ThreadLineSaid>

/** The most notes, and channel summaries, one `knows` carries. */
export const KNOWS_NOTES_MOST = 30
export const KNOWS_SUMMARIES_MOST = 5

/**
 * What a thread's own agent was told and remembers (design §9.2, the sheet
 * *What it knows*): its conversation as its harness keeps it, the notes about
 * everything it is told, its channel's other threads' summaries, and its own.
 * Only to a device whose hello says `threadModels`, on a topic's `thread` read.
 */
export const ThreadKnowsSaid = z.strictObject({
  /**
   * Its conversation: null where it never had an agent. `kept` where its
   * harness keeps conversations to come back to (Pi Durable); `told` where
   * this one began told the thread so far (started fresh); `turns` it has
   * ended since it began, null where that could not be counted; `since` when
   * it began.
   */
  conversation: z
    .strictObject({
      harness: z.string().max(80),
      kept: z.boolean(),
      told: z.boolean(),
      turns: z.int().nonnegative().nullable(),
      since: When.nullable(),
    })
    .nullable(),
  /** The notes about everything it is told at its start, newest first, word for word; `from` another machine's name. */
  notes: z
    .array(
      z.strictObject({ text: z.string().max(THREAD_WORDS), from: z.string().max(80).nullable() }),
    )
    .max(KNOWS_NOTES_MOST),
  /** Notes it is told that did not fit. */
  notesLeft: z.int().nonnegative(),
  /** Its channel's other threads it is told of, by their summaries, newest first. */
  summaries: z
    .array(
      z.strictObject({
        thread: ThreadKey,
        title: z.string().max(300),
        summary: z.string().max(THREAD_WORDS),
      }),
    )
    .max(KNOWS_SUMMARIES_MOST),
  /** Its own summary, where one was written beside its words. */
  summary: z.strictObject({ says: z.string().max(THREAD_WORDS), at: When }).nullable(),
  /** Why `threadagent` `fresh` is not offered, or null where it is. */
  fresh: z.string().max(300).nullable(),
})
export type ThreadKnowsSaid = z.infer<typeof ThreadKnowsSaid>

/**
 * How an agent called from a thread stands, in the words its row says: the agent marks
 * (`AGENT_MARKS`), `gone` where nothing here knows it any more, `unknown` where it could not be told.
 */
export const THREAD_CALLED = [
  'working',
  'idle',
  'needs-you',
  'failed',
  'done',
  'stopped',
  'parked',
  'gone',
  'unknown',
] as const

/** The most agents one `thread` answer names. */
export const THREAD_CALLED_MOST = 20

/** One agent a thread called (`ThreadViewSaid.agents`): its task, and how it stands. */
export const ThreadCalledSaid = z.strictObject({
  task: z.string().min(3).max(240),
  state: z.enum(THREAD_CALLED),
})
export type ThreadCalledSaid = z.infer<typeof ThreadCalledSaid>

/** The most work one `thread` answer names, and what waits for an answer. */
export const THREAD_JOBS_MOST = 20
export const THREAD_ASKS_MOST = 20

/**
 * One piece of work's live message (`threadUpdates`): one for each job, changed in place and never
 * a line of the thread. A time is a total and when the turn began, so the reader counts the seconds.
 */
export const ThreadLiveSaid = z.strictObject({
  is: z.enum(THREAD_LIVES),
  /** What it does now while it works, else its state in words. Never empty. */
  says: z.string().min(1).max(120),
  /** `ms` in ended turns, `since` when the turn under way began; `atLeast` where some could not be read. */
  worked: z
    .strictObject({ ms: z.number().nonnegative(), since: When.nullable(), atLeast: z.boolean() })
    .nullable(),
  /** Its own to-do steps: how many of how many, and at most `THREAD_STEPS_MOST` around the one it is on. */
  steps: z
    .strictObject({
      done: z.int().nonnegative(),
      of: z.int().positive(),
      list: z
        .array(
          z.strictObject({
            text: z.string().max(200),
            state: z.enum(['waiting', 'doing', 'done']),
          }),
        )
        .max(THREAD_STEPS_MOST),
    })
    .nullable(),
  /** When it ended; null while it has not, or where that was not written down. */
  ended: When.nullable(),
})
export type ThreadLiveSaid = z.infer<typeof ThreadLiveSaid>

/** Work made in a thread, as its card says it: one card however much it does (`channelStream`). */
export const ThreadJobSaid = z.strictObject({
  task: z.string().min(3).max(240),
  title: z.string().max(300),
  state: z.enum(THREAD_CALLED),
  /** What it is doing, in the words the agent rows use; absent where it is not working. */
  doing: z.string().max(THREAD_DOING_MOST).optional(),
  /** What it runs on, short; absent where that is not known yet. */
  model: z.string().max(40).optional(),
  /** When it was made here. */
  at: When,
  /** Its live message: only to a device whose hello says `threadUpdates`. */
  live: ThreadLiveSaid.optional(),
})
export type ThreadJobSaid = z.infer<typeof ThreadJobSaid>

/** Something asked in a thread and not answered yet (`channelStream`): `Tade is thinking`, or why not. */
export const ThreadAskSaid = z.strictObject({
  /** The line that asked, by its `seq`: what `retry` names in `answers`. */
  line: z.int().nonnegative(),
  to: Somebody,
  name: z.string().max(120),
  at: When,
  /** How many it waits behind, where whoever is asked is on something else; absent where its turn has come. */
  ahead: z.int().positive().optional(),
  /** Why nobody answered: it waits for `retry`, not for them. */
  failed: z.string().max(400).optional(),
  /** It in words, for the thread's foot: only to a device whose hello says `threadUpdates`. */
  says: z.string().max(300).optional(),
})
export type ThreadAskSaid = z.infer<typeof ThreadAskSaid>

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
  /** What its own agent knows (`ThreadKnowsSaid`): a topic's, to a device whose hello says `threadModels`. */
  knows: ThreadKnowsSaid.optional(),
  /**
   * Who is in it: the agents its lines came from or went to — its own, a task made or filed in
   * it, one steered from it — first seen first, each with how it stands now (`THREAD_CALLED`).
   * Whose it is, is `thread.owner`. Only to a device whose hello says `threadModels`.
   */
  agents: z.array(ThreadCalledSaid).max(THREAD_CALLED_MOST).optional(),
  /** What was asked in it and is not answered yet, oldest first. This and `jobs` only to a device whose hello says `channelStream`. */
  asks: z.array(ThreadAskSaid).max(THREAD_ASKS_MOST).optional(),
  /** The work made in it, first made first: each drawn at the line whose `job` names it. */
  jobs: z.array(ThreadJobSaid).max(THREAD_JOBS_MOST).optional(),
  /**
   * What is new in it: the first new line and the newest there is, which the `catchup` verb's
   * `keep` and `read` take as `line`. Absent where nothing is. Where no line here is `firstNew`,
   * the first new one is among those `left`, and everything here is new. Only to a device whose
   * hello says `catchUp`.
   */
  unseen: z.strictObject({ from: z.int().nonnegative(), upTo: z.int().nonnegative() }).optional(),
})
export type ThreadViewSaid = z.infer<typeof ThreadViewSaid>

/** The most messages one `channel` answer carries. */
export const CHANNEL_PAGE = 50

/** What is happening in a thread, for the end of its message's line: a question to the person, an answer that failed, somebody asked, an agent at work. */
export const ROOT_STATES = ['asks', 'failed', 'thinking', 'working'] as const

/** One message of a channel: the line a thread hangs from, and what hangs from it. */
export const RootSaid = z.strictObject({
  thread: ThreadKey,
  /** What its thread is called, for that thread's own head: a channel draws the words. */
  title: z.string().max(300),
  /** Who said it: `by` marks it, `who` names them, `from` is their id where they have one. */
  by: z.enum(THREAD_BYS),
  who: z.string().max(120),
  from: Somebody.optional(),
  at: When,
  says: z.string().max(THREAD_WORDS),
  /** The pictures and files said with it: only to a device whose hello says `attachments`. */
  files: AttachmentFiles.optional(),
  /** Who answers in it where a message mentions nobody. */
  with: z.strictObject({ who: Answerer, name: z.string().max(120) }),
  /** Who answered, the latest last. */
  faces: z.array(FaceSaid).max(3),
  /** Messages under it; null where they were never counted (a chat from before threads). Drawn only above 0. */
  replies: z.int().nonnegative().nullable(),
  /** When the last of them was said; null where there is none. */
  replied: When.nullable(),
  /** What is happening in it, and who it is about; null where nothing is. */
  state: z
    .strictObject({
      is: z.enum(ROOT_STATES),
      who: z.string().max(120).nullable(),
      /** It in words. This and `mark` only to a device whose hello says `threadUpdates`. */
      says: z.string().max(300).optional(),
    })
    .nullable(),
  /** The mark under it, as on its line in the thread (`ThreadLineSaid.mark`). */
  mark: z.enum(THREAD_MARKS).optional(),
  /** Words in it the person has not seen: a dot, and `newReplies` its number. */
  unread: z.boolean(),
  /**
   * Replies in it the person has not seen, for `N new`; absent where there are none. This and
   * `automation` only to a device whose hello says `catchUp`.
   */
  newReplies: z.int().positive().optional(),
  /** The automation that made it: absent on a thread a person or Tade made. */
  automation: MadeBySaid.optional(),
  followed: z.boolean(),
  muted: z.boolean(),
  pinned: z.boolean(),
  /** What a `thread` verb about it echoes as `was` (`ThreadSaid.rev`). */
  rev: z.string().min(1).max(64),
})
export type RootSaid = z.infer<typeof RootSaid>

/** A `channel` read's answer: its newest messages, oldest first, or those before a cursor. */
export const ChannelSaid = z.strictObject({
  channel: PlaceKey,
  roots: z.array(RootSaid).max(CHANNEL_PAGE),
  /** How many messages came before these. */
  left: z.int().nonnegative(),
  /** What asks for those before these (`before=`); null where none did. */
  before: z.string().max(40).nullable(),
  why: z.string().max(300).nullable(),
})
export type ChannelSaid = z.infer<typeof ChannelSaid>

/** The most people one `mentions` answer lists; the rest are counted. */
export const MENTIONS_PAGE = 50

/** Somebody who can be mentioned in a channel or a thread, or why not. */
export const MentionSaid = z.strictObject({
  /** What a say's or a start's `to` names. */
  id: Somebody,
  kind: z.enum(['orchestrator', 'agent']),
  name: z.string().max(120),
  /** What is typed after the `@`: the name, or the whole id where two share it. */
  says: z.string().max(240),
  project: z.string().max(100).nullable(),
  state: z.enum(THREAD_CALLED).nullable(),
  /** It answered in this thread, or was called from it. */
  inThread: z.boolean(),
  /** Why it cannot be asked here; null where it can. Listed all the same. */
  why: z.string().max(300).nullable(),
})
export type MentionSaid = z.infer<typeof MentionSaid>

/** A `mentions` read's answer, in the order a picker draws it. */
export const MentionsSaid = z.strictObject({
  who: z.array(MentionSaid).max(MENTIONS_PAGE),
  left: z.int().nonnegative(),
  why: z.string().max(300).nullable(),
})
export type MentionsSaid = z.infer<typeof MentionsSaid>

/** The most rows one `unread threads` answer carries; the rest are counted. */
export const UNREAD_THREADS_PAGE = 60

/** The most threads its order for Catch up names: past them, ask again once those are answered. */
export const CATCH_UP_ORDER_MOST = 100

/** The most lines one card of Catch up carries; the rest are the next card of the same thread. */
export const CATCH_UP_CARD_LINES = 60

/** Why a thread is where it is in Catch up (`@tade/core`'s `CatchUpGroup`): it asks the person, they follow it, or neither. */
export const CATCH_UP_GROUPS = ['asks', 'followed', 'rest'] as const

/** The channel a thread is said under. */
const UnderSaid = z.strictObject({ key: PlaceKey, name: z.string().max(120) })

/**
 * An `unread threads` read's answer (`catchUp`): one list across every channel, unread first and
 * the newest activity at the top, then the followed threads with nothing new; and the order Catch
 * up goes in. Who answered last and how it begins is `thread.last`, `N new` is `thread.newReplies`.
 */
export const UnreadThreadsSaid = z.strictObject({
  threads: z
    .array(z.strictObject({ thread: ThreadSaid, channel: UnderSaid }))
    .max(UNREAD_THREADS_PAGE),
  /** Rows after these: asked for with `after=` the last one's key. */
  left: z.int().nonnegative(),
  /** As `PlacesSaid.unreadThreads`; here nought is said, and never drawn. */
  followed: z.int().nonnegative(),
  unread: z.int().nonnegative(),
  /** Each unread thread in the order Catch up goes: questions first, then followed, then the rest by channel. */
  catchUp: z
    .array(z.strictObject({ thread: ThreadKey, group: z.enum(CATCH_UP_GROUPS) }))
    .max(CATCH_UP_ORDER_MOST),
  /** The newest line there is: what *Mark all as read* names as `line`, so what comes after stays new. */
  upTo: z.int().nonnegative(),
  why: z.string().max(300).nullable(),
})
export type UnreadThreadsSaid = z.infer<typeof UnreadThreadsSaid>

/**
 * A `catch up` read's answer (`catchUp`): one thread's card, with everything new in it in full.
 * `thread` is null, and `why` says it, where nothing in it is new any more — read on another device —
 * or there is no such thread: the next card is drawn instead.
 */
export const CatchUpSaid = z.strictObject({
  thread: ThreadSaid.nullable(),
  channel: UnderSaid.nullable(),
  /** What is new, oldest first, with the person's own words among it. */
  lines: z.array(ThreadLineSaid).max(CATCH_UP_CARD_LINES),
  /** The first new line: what Keep unread, and Undo of a Mark as read, name as `line`. */
  from: z.int().nonnegative().nullable(),
  /** The last line this card shows: what Mark as read names as `line`. */
  upTo: z.int().nonnegative().nullable(),
  /** New lines past `upTo` that did not fit: still new once this card is read. */
  left: z.int().nonnegative(),
  why: z.string().max(300).nullable(),
})
export type CatchUpSaid = z.infer<typeof CatchUpSaid>

/** What a threads read names as its task: the machine answering. */
export const THREADS_READ_TASK = 'here'

/**
 * What a threads read asks, or null where it is not one this machine answers:
 * `places` with nothing in the query; `threads` with `channel=<key>` and
 * optional `q=<words>`; `thread` with `thread=<key>`; `thread search` with
 * `q=<words>` and optional `channel=<key>`; `recent threads` with nothing;
 * `channel` with `channel=<key>` and optional `before=<cursor>`; `mentions`
 * with `channel=<key>` or `thread=<key>`, and optional `q=<words>`; `unread
 * threads` with optional `after=<key>`, the last row shown; `catch up` with `thread=<key>`.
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
  | { name: 'thread search'; q: string; channel: string | null }
  | { name: 'recent threads' }
  | { name: 'channel'; channel: string; before: string | null }
  | { name: 'mentions'; channel: string | null; thread: string | null; q: string }
  | { name: 'unread threads'; after: string | null }
  | { name: 'catch up'; thread: string }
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
  if (ask.name === 'unread threads') {
    const after = query.get('after')
    if (keys.length > (after === null ? 0 : 1)) return null
    if (after !== null && !ThreadKey.safeParse(after).success) return null
    return { name: 'unread threads', after }
  }
  if (ask.name === 'thread' || ask.name === 'catch up') {
    const thread = query.get('thread') ?? ''
    if (!ThreadKey.safeParse(thread).success || keys.some((key) => key !== 'thread')) return null
    return { name: ask.name, thread }
  }
  if (ask.name === 'thread search') {
    const q = (query.get('q') ?? '').trim()
    const channel = query.get('channel')
    if (q === '' || q.length > 200 || keys.some((key) => key !== 'q' && key !== 'channel'))
      return null
    if (keys.some((key) => query.getAll(key).length > 1)) return null
    if (channel !== null && !PlaceKey.safeParse(channel).success) return null
    return { name: 'thread search', q, channel }
  }
  if (keys.some((key) => query.getAll(key).length > 1)) return null
  if (ask.name === 'channel') {
    const channel = query.get('channel') ?? ''
    const before = query.get('before')
    if (!PlaceKey.safeParse(channel).success) return null
    if (keys.some((key) => key !== 'channel' && key !== 'before')) return null
    if (before !== null && !/^\d{15}~\d{12,16}$/.test(before)) return null
    return { name: 'channel', channel, before }
  }
  if (ask.name === 'mentions') {
    const channel = query.get('channel')
    const thread = query.get('thread')
    if ((channel === null) === (thread === null)) return null
    if (channel !== null && !PlaceKey.safeParse(channel).success) return null
    if (thread !== null && !ThreadKey.safeParse(thread).success) return null
    if (keys.some((key) => !['channel', 'thread', 'q'].includes(key))) return null
    return { name: 'mentions', channel, thread, q: (query.get('q') ?? '').slice(0, 100) }
  }
  if (ask.name === 'recent threads') return ask.query === '' ? { name: 'recent threads' } : null
  return null
}

/**
 * The verbs about threads, each `act`ed with `machine: 'here'` and its body
 * read by `@tade/web`'s verb table (`verbs-threads.ts`), as every verb's is:
 * `thread` (start, rename, move, link, unlink, pin, unpin, follow,
 * unfollow, mute, unmute, archive, restore, seen, model, notify), `channel` (make, rename,
 * archive, restore, pin, unpin, mute, unmute, follow, unfollow) and
 * `threadagent` (start, stop, fresh: a topic's own agent, THREADS-FLOW.md §7.3) and
 * `channelmodel` (what a new thread in a channel runs on: three settings) and
 * `channelanswers` (who answers one: a setting, `channelStream`) and
 * `catchup` (what is new marked read or kept unread, `catchUp`).
 */
export const THREAD_VERBS = [
  'thread',
  'channel',
  'threadagent',
  'channelmodel',
  'channelanswers',
  'catchup',
] as const

/**
 * What the `catchup` verb does, each from a line it was told and never from what has come since:
 * `read` a thread up to `line` (a card's or a view's `upTo`); `keep` it unread from `line` (its
 * `from`), which is also Undo of its `read`; `all`, every thread up to `line`, under an `id` the
 * device makes; `undo`, that `all` taken back by its `id`.
 */
export const CATCH_UP_CHANGES = ['read', 'keep', 'all', 'undo'] as const

/**
 * What the `thread` verb does: `start` a topic in a channel — with its own
 * agent told the words, in one act, where they are asked of it — and the rest
 * about one thread. `model` tells what its agent runs on (`''` as its
 * channel); a running agent switches once its turn ends. `notify` tells when
 * it tells the person a reply came (`thread_notify`): `all`, `asks`, `none`
 * (which mutes it too) or `''` as its channel. `start` assumes
 * nothing (`was` is not compared); every other compares the thread's `rev`.
 * `with` says who answers in it from now on, and `retry` asks again what
 * nobody could answer (both `channelStream`).
 * Words go in by `say` on the thread's conversation (`thread:<key>`), never
 * by a verb.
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
  'model',
  'notify',
  'with',
  'retry',
] as const

/**
 * What the `channel` verb does: `make` assumes nothing, the rest compare the
 * channel's `rev`. Its default model is a setting (`channels.<id>.*`), so it is
 * the `channelmodel` verb's, at the scope a setting needs.
 */
export const CHANNEL_CHANGES = [
  'make',
  'rename',
  'owner',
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
 * own agent — or bring back the one it had, on its conversation — `stop` it,
 * and `fresh`: its conversation set aside whole (never deleted) and a new one
 * started told only the thread so far (design §9.2), its words in the thread
 * kept. At the agents scope, as starting and stopping any agent is.
 */
export const THREAD_AGENT_CHANGES = ['start', 'stop', 'fresh'] as const

/** A file a device handed over for words (`/api/ask/file`), by the id it was given. */
const FileId = z.string().regex(/^[0-9a-f]{24}$/)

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
    /** `start`, `rename`: its title — for `start`, its first words where none is given. */
    title: z.string().max(300).default(''),
    /** An older device's, and read by nobody now: whom `text` asks is in `to`, or its words. */
    agent: z.boolean().default(true),
    /** `start`, `model`: a size, a route's name or a model id; `''` as its channel. */
    model: z.string().max(120).default(''),
    /** `start`, `model`: an account's name; `''` as its channel. */
    account: z.string().max(80).default(''),
    /** `start`, `model`: a thinking level; `''` as its channel. */
    thinking: z.string().max(40).default(''),
    /** `start`: what went with its words, by the ids `/api/ask/file` gave (24 hex each). */
    files: z.array(FileId).min(1).max(FILES_MOST).optional(),
    /** `notify`: every reply, only when it asks, never (muted), or `''` as its channel. */
    notify: z.union([z.literal(''), z.enum(THREAD_NOTIFY)]).optional(),
    /** An older device's: who was to answer in it. Read as a plain message, or refused in words where it names an agent `to` does not. */
    with: Answerer.optional(),
    /** `start`: whom its words ask. */
    to: AskedTo.optional(),
    /** `retry`: the line that asked, by its `seq`; left out, every one that failed. */
    answers: z.int().nonnegative().optional(),
  })
  .refine((body) =>
    body.change === 'with'
      ? body.with !== undefined
      : body.with === undefined || (body.change === 'start' && !body.with.includes('/')),
  )
  .refine((body) => body.change === 'start' || body.to === undefined)
  .refine((body) => body.change === 'retry' || body.answers === undefined)
  .refine((body) => (body.change === 'start') === (body.thread === ''))
  .refine((body) => body.change !== 'rename' || body.title.trim() !== '')
  .refine((body) => body.change !== 'start' || body.title.trim() !== '' || body.text.trim() !== '')
  .refine((body) => body.change === 'start' || body.files === undefined)
  .refine(
    (body) =>
      ['start', 'model'].includes(body.change) ||
      (body.model === '' && body.account === '' && body.thinking === ''),
  )
  .refine(
    (body) => ['start', 'move', 'link', 'unlink'].includes(body.change) === (body.channel !== ''),
  )
  .refine((body) => body.change !== 'move' || body.thread.startsWith('topic:'))
  .refine((body) => (body.change === 'notify') === (body.notify !== undefined))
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
    /** `make`, `owner`: whose it is, as `PlacesSaid.owners` names one. Left out of a `make`, Tade's. */
    owner: Owner.optional(),
  })
  .refine((body) => (body.change === 'make') === (body.channel === ''))
  .refine((body) => !['make', 'rename'].includes(body.change) || body.name.trim() !== '')
  .refine((body) => ['follow', 'unfollow'].includes(body.change) === (body.rule !== undefined))
  .refine((body) =>
    body.change === 'owner'
      ? body.owner !== undefined
      : body.change === 'make' || body.owner === undefined,
  )
export type ChannelActBody = z.infer<typeof ChannelActBody>

/** The `threadagent` verb's body: a topic's key, and for `start` what it is told first (`said`, as `steer`'s). */
export const ThreadAgentActBody = z.strictObject({
  ...Common,
  change: z.enum(THREAD_AGENT_CHANGES),
  thread: ThreadKey.refine((key) => key.startsWith('topic:')),
  said: z.string().max(8_000).default(''),
})
export type ThreadAgentActBody = z.infer<typeof ThreadAgentActBody>

/**
 * The `channelmodel` verb's body: what a new thread in a channel runs on,
 * written as `channels.<id>.model`, `.account` and `.thinking` through the one
 * path settings are written by — so at the `projects` scope the `set` verb
 * has, never a thread's `steer`. `''` is as every thread. `was` is the
 * channel's `rev`.
 */
export const ChannelModelActBody = z.strictObject({
  ...Common,
  channel: PlaceKey,
  model: z.string().max(120),
  account: z.string().max(80),
  thinking: z.string().max(40),
})
export type ChannelModelActBody = z.infer<typeof ChannelModelActBody>

/**
 * The `channelanswers` verb's body: who answers a new thread in a channel that mentions nobody,
 * written as `channels.<id>.answers` at the scope `channelmodel` has; `''` is as every thread.
 */
export const ChannelAnswersActBody = z.strictObject({
  ...Common,
  channel: PlaceKey,
  answers: z.union([z.literal(''), z.enum(CHANNEL_ANSWERS)]),
})
export type ChannelAnswersActBody = z.infer<typeof ChannelAnswersActBody>

/**
 * The `catchup` verb's body. `was` is not compared, since the line is what it answers: send `-`.
 * Its outcome's `said` is what to show, and `did` is false where it was so already.
 */
export const CatchUpActBody = z
  .strictObject({
    ...Common,
    change: z.enum(CATCH_UP_CHANGES),
    thread: z.union([z.literal(''), ThreadKey]).default(''),
    line: z.int().nonnegative().optional(),
    id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/)
      .optional(),
  })
  .refine((body) => ['read', 'keep'].includes(body.change) === (body.thread !== ''))
  .refine((body) => (body.change === 'undo') === (body.line === undefined))
  .refine((body) => ['all', 'undo'].includes(body.change) === (body.id !== undefined))
export type CatchUpActBody = z.infer<typeof CatchUpActBody>

/** A record without one of its fields; anything else as it is. */
const without = (one: unknown, field: string): unknown => {
  if (one === null || typeof one !== 'object') return one
  const { [field]: _gone, ...rest } = one as Record<string, unknown>
  return rest
}

/** The fields of a thread only a device whose hello says `threadModels` is sent. */
const THREAD_V2 = [
  'model',
  'messages',
  'automations',
  'titled',
  'notify',
  'doing',
  'sort',
  'autoArchived',
] as const

/** The fields of a thread and of a channel's message only a device whose hello says `catchUp` is sent. */
const NEWS = ['newReplies', 'automation'] as const

/**
 * A threads read's answer as one device is told it: the second shape's fields
 * (`threadModels`), whose a channel is (`threadOwners`), who answers and what waits
 * (`channelStream`), how its work goes (`threadUpdates`), what is new (`catchUp`) and a line's `files`
 * (`attachments`) only where its hello reads them, since an older one reads a field it does not know as malformed.
 * An answer that does not parse as JSON is handed on as it is: the schema
 * already held it there.
 */
export function threadsToldTo(
  name: string,
  body: string,
  reads: {
    threadModels: boolean
    threadOwners: boolean
    attachments: boolean
    channelStream: boolean
    threadUpdates: boolean
    catchUp: boolean
  },
): string {
  if (Object.values(reads).every(Boolean)) return body
  let said: Record<string, unknown>
  try {
    said = JSON.parse(body) as Record<string, unknown>
  } catch (cause) {
    // Only a body that is not JSON is handed on as it is; anything else JSON.parse threw is not ours to keep.
    if (cause instanceof SyntaxError) return body
    throw cause
  }
  const thread = (one: unknown): unknown => {
    if (one === null || typeof one !== 'object') return one
    const out = { ...(one as Record<string, unknown>) }
    if (!reads.threadOwners) delete out.owner
    if (!reads.channelStream) delete out.with
    if (!reads.catchUp) for (const field of NEWS) delete out[field]
    if (reads.threadModels) return out
    for (const field of THREAD_V2) delete out[field]
    for (const end of ['last', 'opening'] as const) {
      const line = out[end]
      if (line !== null && typeof line === 'object') {
        const { who: _who, ...rest } = line as Record<string, unknown>
        out[end] = rest
      }
    }
    return out
  }
  const place = (one: unknown): unknown => {
    if (one === null || typeof one !== 'object') return one
    const out = { ...(one as Record<string, unknown>) }
    if (!reads.threadOwners) delete out.owner
    if (!reads.threadModels) for (const field of ['model', 'notify']) delete out[field]
    if (!reads.channelStream)
      for (const field of ['answers', 'unreadFollowed', 'newest']) delete out[field]
    return out
  }
  const list = (value: unknown, each: (one: unknown) => unknown) =>
    Array.isArray(value) ? value.map(each) : value
  if (name === 'places') {
    const { models: _m, accounts: _a, model: _d, ...first } = said
    const { owners: _o, unreadThreads: _u, ...rest } = reads.threadModels ? said : first
    return JSON.stringify({
      ...rest,
      ...(reads.threadOwners && said.owners !== undefined ? { owners: said.owners } : {}),
      ...(reads.catchUp && said.unreadThreads !== undefined
        ? { unreadThreads: said.unreadThreads }
        : {}),
      channels: list(said.channels, place),
      archived: list(said.archived, place),
    })
  }
  if (name === 'threads') {
    const { archived, archivedLeft: _left, ...rest } = said
    return JSON.stringify({
      ...(reads.threadModels ? said : rest),
      threads: list(said.threads, thread),
      ...(reads.threadModels && archived !== undefined ? { archived: list(archived, thread) } : {}),
    })
  }
  const line = (one: unknown): unknown => {
    if (one === null || typeof one !== 'object') return one
    const out = { ...(one as Record<string, unknown>) }
    if (!reads.attachments) delete out.files
    if (!reads.threadOwners) delete out.owner
    if (!reads.threadModels) delete out.waited
    if (!reads.channelStream)
      for (const field of ['from', 'who', 'to', 'answers', 'job']) delete out[field]
    if (!reads.threadUpdates) for (const field of ['mark', 'milestone', 'url']) delete out[field]
    if (!reads.catchUp) delete out.firstNew
    return out
  }
  if (name === 'thread') {
    const { knows, agents, asks, jobs, unseen, ...view } = said
    return JSON.stringify({
      ...view,
      ...(reads.threadModels ? { knows, agents } : {}),
      ...(reads.channelStream
        ? reads.threadUpdates
          ? { asks, jobs }
          : {
              asks: list(asks, (one) => without(one, 'says')),
              jobs: list(jobs, (one) => without(one, 'live')),
            }
        : {}),
      ...(reads.catchUp && unseen !== undefined ? { unseen } : {}),
      thread: thread(said.thread),
      lines: list(said.lines, line),
    })
  }
  // Only a device whose hello says `catchUp` is answered these at all (`serve.ts`).
  if (name === 'unread threads')
    return JSON.stringify({
      ...said,
      threads: list(said.threads, (one) =>
        one !== null && typeof one === 'object' && 'thread' in one
          ? { ...one, thread: thread(one.thread) }
          : one,
      ),
    })
  if (name === 'catch up')
    return JSON.stringify({
      ...said,
      thread: thread(said.thread),
      lines: list(said.lines, line),
    })
  if (name === 'channel')
    return JSON.stringify({
      ...said,
      roots: list(said.roots, (one) => {
        if (one === null || typeof one !== 'object') return one
        const out = { ...(one as Record<string, unknown>) }
        if (!reads.attachments) delete out.files
        if (!reads.catchUp) for (const field of NEWS) delete out[field]
        if (!reads.threadUpdates) {
          delete out.mark
          out.state = without(out.state, 'says')
        }
        return out
      }),
    })
  if (name === 'recent threads')
    return JSON.stringify({
      ...said,
      threads: list(said.threads, (one) =>
        one !== null && typeof one === 'object' && 'thread' in one
          ? { ...one, thread: thread(one.thread) }
          : one,
      ),
    })
  return body
}
