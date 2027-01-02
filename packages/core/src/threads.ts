import {
  CHATS,
  chatName,
  chatNumberOf,
  HERE,
  isChatTask,
  threadAgentOf,
  topicOfAgent,
} from './chat.ts'
import type { TadeEvent } from './events.ts'
import { THEIR_WORDS } from './origin.ts'
import {
  channelOf,
  DEFAULT_PLACE,
  globMatches,
  isNewTo,
  NEW_THREAD,
  type PlaceKey,
  type Places,
  placeKey,
  projectOfPlace,
  type ReadMark,
  readMarks,
  sectionOf,
  startedNamed,
  type ThreadModelTold,
  type ThreadNotify,
  type ThreadTitled,
  type ThreadTold,
  toldOf,
} from './places.ts'
import { proposalDecidedSays, withReason } from './proposals.ts'
import type { SchedulePosts } from './schedule.ts'
import { STOPPED_READS, type Stops, stopStep } from './stopped.ts'
import { TADE } from './tade-id.ts'
import {
  crashed,
  milestoneOf,
  THREAD_JOBS_KEPT,
  type ThreadJob,
  type ThreadMilestone,
} from './thread-updates.ts'
import type { Waiting } from './waiting.ts'

// Threads: one conversation about one subject, with one home, linked — never
// copied — into other places (THREADS.md §3).
//
// **A thread is a fold, not a store.** Its lines are the journal lines whose
// subject is its key: an agent's question on its task, a watch's finding by its
// key, the person's words said in it. Where it is drawn is the fold of the
// place lines (`places.ts`). Nothing about a thread is kept anywhere but the
// journal, so "status is a query, not a memory" holds here too, and every
// surface — the window, the away view, a phone — draws the same threads.
//
// **Where a line lands is `threadOf`, and only it decides.** It reads the line,
// what was told about places, and what earlier lines already said (which
// question is in which thread, which task was made in a topic); it decides
// nothing a person has not said. No passive classifier: nothing reads a thread
// and decides to answer it, and nothing guesses a home from words.
//
// **Channels only** (Amir, 28 Dec 2026: "Channels only, one default #general").
// There is no section per project. `#general` holds what is nobody's project —
// thread agents, chats, one-off requests, the orchestrator's conversation —
// and every other channel is one the person made. A project is a filter on a
// channel's list (`Thread.project`), never a place.
//
// **Not every line is a thread.** Lines are routed to their subject as before,
// but a thread is *shown* only where it has a channel (`homeOf` at the finish):
// a topic somebody started, a task or finding filed into a channel by hand or
// by a channel's follow rule, a schedule's run or finding where its schedule
// posts. A project's own task, its findings and its checks make no thread: a
// task's conversation is its agent's lane. A question to the person is the
// Inbox's and never makes a thread (no `asked:` thread is shown): where its
// task is filed it is one card in that thread, pointing at the Inbox.
//
// **Unread counts words**: a thread is unread where somebody other than the
// person *said* something in it, or its work asks, finished or failed
// (`countsUnread`), after they last looked (`thread_seen`) — never any other
// notice, a tool's output or a quiet watch, and a place counts threads, not lines.
//
// Pure: no I/O, no clock reads (take `now`), no async.

/** What a thread is about, by the first word of its key. */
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
export type ThreadKind = (typeof THREAD_KINDS)[number]

/**
 * A thread's key: its subject, and the same on every surface — `task:<project>/<name>`,
 * `effort:<id>`, `finding:<schedule>:<key>`, `review:<project>/<n>`,
 * `run:<schedule>:<date>`, `asked:<id>`, `topic:<id>`, `general:<project>`.
 */
export type ThreadKey = `${ThreadKind}:${string}`

/** Bounded as a `tade/1` conversation id is (`thread:<key>` within 240 characters). */
export const THREAD_KEY_MOST = 232

/** The kind of a thread's key, or null where it is not one. */
export function threadKind(key: string): ThreadKind | null {
  const colon = key.indexOf(':')
  if (colon <= 0 || colon === key.length - 1 || key.length > THREAD_KEY_MOST) return null
  const kind = key.slice(0, colon)
  return THREAD_KINDS.find((one) => one === kind) ?? null
}

/** What follows a key's kind: `tade/fix` of `task:tade/fix`. */
export const threadName = (key: string): string => key.slice(key.indexOf(':') + 1)

/** A task's own thread. */
export const taskThread = (task: string): ThreadKey => `task:${task}`
/** A project's default thread, from before channels: in `#general` now, its project a filter. */
export const generalThread = (project: string): ThreadKey => `general:${project}`
/** What the orchestrator's conversation was keyed as when it was a thread: no thread now, ever. */
const ORCHESTRATORS = `general:${HERE}`

/**
 * A watch's finding's thread, by the schedule that found it and the finding's key — held to
 * `THREAD_KEY_MOST` and printable ASCII, as every surface's schema takes a key. A dependency
 * watch's key names every package it would move, and one past the bound was a thread no device
 * could be told ("2 threads could not be said here"): its far end becomes a digest of the whole,
 * so the same finding is the same thread every time and two long ones stay apart.
 */
export function findingThread(schedule: string, key: string): ThreadKey {
  const whole = `finding:${schedule}:${key}`.replace(/[^!-~]/g, '_')
  if (whole.length <= THREAD_KEY_MOST) return whole as ThreadKey
  const digest = `~${keyDigest(whole)}`
  return `${whole.slice(0, THREAD_KEY_MOST - digest.length)}${digest}` as ThreadKey
}

/** Two FNV-1a passes, 16 hex characters: a long key's tail, only ever compared, never secret. */
function keyDigest(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x811c9dc5) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/** Who said a line in a thread, as every surface marks it. */
export type ThreadBy = 'you' | 'orchestrator' | 'agent' | 'tade' | 'watch' | 'device'

/**
 * How a line is drawn: words somebody said; a notice that tells and asks
 * nothing; a card, which is an Inbox item answered in place; or a summary
 * beside the words.
 */
export type ThreadLineKind = 'said' | 'notice' | 'card' | 'summary'

/** The milestones that make a thread unread: what the person would come back for. */
const NEWS: ReadonlySet<ThreadMilestone> = new Set(['asks', 'finished', 'failed'])

/**
 * Whether a line makes its thread unread: words somebody other than the person said — an agent's,
 * the orchestrator's — and its work asking, finishing or failing. Never any other notice (a review
 * opened, checks, a stop), a tool's output, a quiet watch's finding, or the person's own act from
 * any surface.
 */
export function countsUnread(line: Pick<ThreadLine, 'kind' | 'by' | 'milestone'>): boolean {
  if (line.by === 'you' || line.by === 'device') return false
  if (line.milestone !== undefined && NEWS.has(line.milestone)) return true
  return line.kind === 'said' && (line.by === 'agent' || line.by === 'orchestrator')
}

/** One line of a thread. `says` is somebody's words or Tade's, as material: drawn through `printable`. */
export interface ThreadLine {
  seq: number
  at: number
  type: string
  by: ThreadBy
  kind: ThreadLineKind
  says: string
  /** The question it puts or answers (`question_asked`'s id), where it is one. */
  asked?: string
  /** The task it is about, where that is not the thread's own (a line in an effort or a topic). */
  task?: string | null
  /** Which orchestrator said it (`detail.with`), where it is a company's and not Tade's own. */
  owner?: string
  /**
   * The pictures and files said with it, by the id each was handed over as
   * (`/api/ask/file`, 24 hex) — never a path. Absent where none went.
   */
  files?: ThreadFile[]
  /**
   * Its line in the thread's own file (`thread.jsonl`), where the journal keeps
   * only that: a reply's words are read from there (`said_back`, `thread_summary`).
   */
  n?: number
  /**
   * How long an agent waited for what this line settles, in ms: on a `ci_settled`
   * line, from the `agent_waiting` for `ci` it answers (`detail.wait`, its `id`) to
   * this line. Absent where the wait was not read — never a wait of nothing.
   */
  waited?: number
  /** Who said it, by id, where somebody answered or an agent reported: an orchestrator's, or an agent's (`tade/fix`). */
  from?: string
  /** Whom it asked, by id; empty where it asked nobody. Absent on a line from before that was written. */
  to?: string[]
  /** The line it answers, by its seq. */
  answers?: number
  /** Whom it answered in place of, by id, where they could not (a thread's own agent that did not start). */
  instead?: string
  /** What this line says of work made in its thread, where it is one of `THREAD_MILESTONES`. */
  milestone?: ThreadMilestone
  /** Where it is to be read: a review's address. */
  url?: string
}

/** A question put in a thread and not answered yet: worked out from its lines, never remembered. */
export interface ThreadAsk {
  /** The line that asked it. */
  seq: number
  /** Whom it asked, by id. */
  to: string
  /** When it was asked, or asked again (ms). */
  at: number
  /** Why nobody answered it, in words, where that was said: it waits for Try again, not for them. */
  failed?: string
}

/** A file said with a line of a thread: its id, its own name, and whether a device may draw it. */
export interface ThreadFile {
  id: string
  name: string
  picture: boolean
}

/** The most files one line carries: the away view's `FILES_BOUND`. */
export const THREAD_FILES_MOST = 10

const FILE_ID = /^[0-9a-f]{24}$/

/** What a line's `files` says, as a thread keeps it: only well-formed ones, at most `THREAD_FILES_MOST`. */
export function threadFilesOf(said: unknown): ThreadFile[] {
  if (!Array.isArray(said)) return []
  const out: ThreadFile[] = []
  for (const one of said) {
    if (out.length >= THREAD_FILES_MOST) break
    if (one === null || typeof one !== 'object') continue
    const { id, name, picture } = one as Record<string, unknown>
    if (typeof id !== 'string' || !FILE_ID.test(id) || typeof name !== 'string' || name === '')
      continue
    out.push({ id, name: name.slice(0, 200), picture: picture === true })
  }
  return out
}

/** Where a line lands: its thread, the thread's home, and what is known of it from the line. */
export interface Routed {
  thread: ThreadKey
  home: PlaceKey
  project: string | null
  /** What the line itself says the thread is called, where it says (a finding's title, a topic's). */
  title?: string
  /** The platform a task's conversation was begun on (`conversation_attached`, not `tade`): `slack`. */
  via?: string
  /** The person's own line handed on to an agent (`message_sent`): that agent was called, and no line is drawn. */
  relay?: true
}

/** A schedule as routing needs it: the project it works in. */
export interface ScheduleHome {
  id: string
  project: string
  name?: string
  /** What a run does (`Schedule.does.kind`): a run that asks the orchestrator lands in the project's default thread. */
  does?: string
  /** Where its runs and findings land (`Schedule.posts`); omitted, where they always did. */
  posts?: SchedulePosts | undefined
}

/** A run's own thread, `run:<schedule>:<when it came due>`, to the second: one per run. */
export const runThread = (schedule: string, due: number): ThreadKey =>
  `run:${schedule}:${new Date(due).toISOString().slice(0, 19)}Z`

/** Where a schedule's run or finding lands, as the runner writes it on the line itself. */
export interface Landing {
  thread: ThreadKey
  /** Its home, read where the thread's key cannot say one: a run's or a finding's. */
  home: PlaceKey
}

const saysWhere = (posts: SchedulePosts | undefined): posts is SchedulePosts =>
  posts !== undefined && (posts.place !== undefined || posts.thread !== undefined)

/**
 * Where one run of a schedule lands (THREADS.md §3.7), or null where it says
 * nothing and lands where it always did (`threadOf`). `thread: 'new'` is a
 * thread of its own each run; a thread's key is that thread every run; a place
 * alone is a section's default thread, or — a channel having none — the
 * schedule's own thread there, `run:<schedule>`. Written on the run's line by
 * the runner, so changing `posts` later never moves a run that already ran.
 */
export function runLanding(
  schedule: Pick<ScheduleHome, 'id' | 'project' | 'posts'>,
  due: number,
): Landing | null {
  // Nobody's schedule (`project: 'here'`) has no default thread to fall back
  // on: saying nothing, it posts in #general, in a thread of its own there.
  const posts =
    schedule.project === HERE && !saysWhere(schedule.posts)
      ? { place: DEFAULT_PLACE }
      : schedule.posts
  if (!saysWhere(posts)) return null
  const named = posts.place ? placeKey(posts.place) : null
  const place = named === null ? null : channelOf(named)
  const home = place ?? homeOfProject(schedule.project)
  if (posts.thread === 'new') return { thread: runThread(schedule.id, due), home }
  if (posts.thread && threadKind(posts.thread) !== null)
    return { thread: posts.thread as ThreadKey, home }
  // A place and no thread: the schedule's own thread there (a channel has no default thread).
  return { thread: `run:${schedule.id}`, home }
}

/**
 * Where something a schedule's watch found lands, or null where it says
 * nothing: its own finding thread, homed in the place the schedule names — or,
 * where it names a thread, that thread ("tell me here when its checks fail").
 * A finding is already a thread of its own, so `thread: 'new'` asks nothing more.
 */
export function findingLanding(
  schedule: Pick<ScheduleHome, 'id' | 'project' | 'posts'>,
  key: string,
): Landing | null {
  const posts = schedule.posts
  if (!saysWhere(posts)) return null
  const named = posts.place ? placeKey(posts.place) : null
  const home = (named === null ? null : channelOf(named)) ?? homeOfProject(schedule.project)
  if (posts.thread && posts.thread !== 'new' && threadKind(posts.thread) !== null)
    return { thread: posts.thread as ThreadKey, home }
  return { thread: findingThread(schedule.id, key), home }
}

/**
 * A run's thread's title: what the runner wrote on its line, else its
 * schedule's name — with the day it came due where each run has a thread of its
 * own, so a channel's list of them can be told apart.
 */
function runTitle(
  thread: ThreadKey,
  detail: Record<string, unknown>,
  schedules: ReadonlyMap<string, ScheduleHome>,
): string | undefined {
  const name = text(detail.title) || schedules.get(text(detail.schedule))?.name || ''
  if (name === '') return undefined
  const perRun = threadName(thread).includes(':')
  const day = text(detail.due).slice(0, 10)
  return perRun && day ? `${name} · ${day}` : name
}

/** The landing a line carries (`runLanding`, `findingLanding`), or null where it carries none. */
function landingOf(detail: Record<string, unknown>): Landing | null {
  const thread = text(detail.thread)
  const home = placeKey(detail.home)
  if (threadKind(thread) === null || home === null) return null
  // A run told into a project's section, before there were only channels, is homed as its project's.
  return { thread: thread as ThreadKey, home: home.startsWith('project:') ? home : channelOf(home) }
}

/**
 * The schedules a channel or a thread shows under Automations (THREADS.md
 * §3.7): a channel's those whose runs land in it — `#general`'s every nobody's
 * schedule, and any told into a section before there were only channels; a
 * thread's those posting into it, and the schedule a run or finding came from.
 */
export function automationsIn<T extends Pick<ScheduleHome, 'id' | 'project' | 'posts'>>(
  where: string,
  schedules: readonly T[],
): T[] {
  const named = placeKey(where)
  if (named !== null) {
    // A channel's: every schedule whose runs land in it, as told or by default.
    const place = channelOf(named)
    return schedules.filter((one) => runLanding(one, 0)?.home === place)
  }
  const kind = threadKind(where)
  if (kind === null) return []
  const from = kind === 'run' || kind === 'finding' ? threadName(where).split(':')[0] : null
  return schedules.filter((one) => {
    if (one.id === from || one.posts?.thread === where) return true
    // A place and no thread lands in that place's default thread, or its own there.
    return one.posts?.thread === undefined && runLanding(one, 0)?.thread === where
  })
}

/**
 * What earlier lines said that later ones are routed by, carried through the
 * fold: the thread each question went to, the thread a task's lines go to
 * where it is not its own, the efforts tasks are in, and the thread the person
 * last wrote in.
 */
export interface RouteMemory {
  asked: Map<string, ThreadKey>
  /** A task whose lines go to another thread: a topic it was made in, a finding that proposed it. */
  taskHome: Map<string, ThreadKey>
  /** The effort a task is in, as its `task_created` said. */
  effortOf: Map<string, string>
  /** The projects each effort spans, as its `effort_named` said. */
  effortProjects: Map<string, string[]>
  /** Where the person last wrote, for a question the orchestrator put about nothing. */
  lastWrote: ThreadKey | null
  /** When each wait began (`agent_waiting`), by its id: what a `ci_settled` says it waited from. */
  waitedFrom: Map<string, number>
  /**
   * The person's newest words in each thread (`said`, a topic begun with them), until the agent
   * they were handed to is told them: its `message_sent` is that copy, never a line of Tade's.
   */
  handed: Map<string, { words: string; to: Set<string> }>
  /** The checks that last failed, by task and check: one says so once, and once more when it passes. */
  red: Set<string>
}

/** An empty memory, for routing from the start of a journal. */
export function routeMemory(places?: Places): RouteMemory {
  return {
    asked: new Map(),
    taskHome: new Map(
      [...(places?.attached ?? [])].filter(
        (pair): pair is [string, ThreadKey] => threadKind(pair[1]) !== null,
      ),
    ),
    effortOf: new Map(),
    effortProjects: new Map(),
    lastWrote: null,
    red: new Set(),
    waitedFrom: new Map(),
    handed: new Map(),
  }
}

/** Words as compared for being the same said twice: a mention off the front, spacing folded. */
const handedWords = (words: string): string =>
  words
    .replace(/^(?:\s*@[\w./-]+[.,:;]*\s+)+/, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Whether Tade's words to an agent (`message_sent`) are the person's own, handed on: the same
 * words, with at most where their pictures are kept added after them (`ThreadTalk.typed`).
 */
function handedOn(person: string, words: string): boolean {
  // Told in a thread of somebody else's, they are under their heading, with the thread above it.
  const at = words.lastIndexOf(`${THEIR_WORDS}\n`)
  const told = at < 0 ? words : words.slice(at + THEIR_WORDS.length + 1)
  const said = handedWords(person)
  const sent = handedWords(told)
  return said !== '' && (sent === said || sent.startsWith(`${said} (`))
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const timeOf = (ts: string): number => {
  const at = Date.parse(ts)
  return Number.isNaN(at) ? 0 : at
}
const projectOfTask = (task: string): string => {
  const slash = task.indexOf('/')
  return slash < 0 ? task : task.slice(0, slash)
}
/** An integration's name, as a line may name one (`slack`, `linear`): anything else is no platform. */
const PLATFORM = /^[a-z][a-z0-9-]{0,31}$/

/** Where a thread is that no channel holds and no project owns: no place the area draws. */
const UNFILED: PlaceKey = 'project:-'

/** Chats and thread agents are nobody's project: their threads are `#general`'s. */
const nobodys = (project: string): boolean => project === CHATS || project === HERE

/**
 * Where a thread is when nothing filed it: `#general` for what is nobody's
 * project, and for a project's own its `project:` key — which is no place
 * the area draws (`threadArea` lists channels only), so the thread is shown
 * only where it is linked into a channel, by hand or by a follow rule.
 */
function homeOfProject(project: string | null): PlaceKey {
  return project === null || project === '' || nobodys(project) ? DEFAULT_PLACE : sectionOf(project)
}

/** The home and project of a thread from its key alone, where its key says. */
export function homeOfKey(
  key: string,
  places: Places,
  schedules: ReadonlyMap<string, ScheduleHome> = new Map(),
  memory?: Pick<RouteMemory, 'effortProjects'>,
): { home: PlaceKey; project: string | null } {
  const told = places.threads.get(key)
  if (told?.movedTo) return { home: channelOf(told.movedTo), project: projectOfPlace(told.movedTo) }
  const kind = threadKind(key)
  const name = threadName(key)
  if (kind === 'task' || kind === 'review') {
    const project = projectOfTask(name)
    return { home: homeOfProject(project), project: nobodys(project) ? null : project }
  }
  // A project's default thread from before channels: `#general`'s now, its project a filter.
  if (kind === 'general') return { home: DEFAULT_PLACE, project: nobodys(name) ? null : name }
  if (kind === 'topic' && told?.started) {
    return { home: channelOf(told.started.home), project: projectOfPlace(told.started.home) }
  }
  if (kind === 'finding' || kind === 'run') {
    const schedule = schedules.get(
      name.slice(0, name.indexOf(':') < 0 ? undefined : name.indexOf(':')),
    )
    // Nobody's schedule posts in `#general`; any other's finding — a schedule gone or unread
    // included — is in no channel until filed, never all of them in `#general`.
    const project = schedule?.project ?? null
    if (project !== null && nobodys(project)) return { home: DEFAULT_PLACE, project: null }
    return { home: project === null ? UNFILED : sectionOf(project), project }
  }
  if (kind === 'effort') {
    const project = memory?.effortProjects.get(name)?.[0] ?? null
    return { home: project === null ? UNFILED : sectionOf(project), project }
  }
  return { home: DEFAULT_PLACE, project: null }
}

/**
 * A task's thread as earlier lines left it: a topic or finding it belongs to,
 * else its own. A thread agent's is its topic, read off its id (`here/k7f2` →
 * `topic:k7f2`), so its approvals and whatever else routes by task land there
 * with nothing remembered; a legacy chat's stays `task:chats/<n>`.
 */
function threadOfTask(task: string, memory: RouteMemory): ThreadKey {
  return topicOfAgent(task) ?? memory.taskHome.get(task) ?? taskThread(task)
}

/**
 * The thread a Tade Server's conversation is (`tade/1`'s `ConversationId`),
 * as its `said` and `said_back` lines name it: a task's agent or a task's
 * thread its task's thread (`thread:<task>`, as a Server has always said
 * it, or `thread:task:<task>`), any other thread's key itself, and a person's
 * orchestrator — or nothing named — '' for the orchestrator's own.
 */
function threadOfConversation(conversation: string, memory: RouteMemory): string {
  const colon = conversation.indexOf(':')
  if (colon <= 0) return ''
  const kind = conversation.slice(0, colon)
  const rest = conversation.slice(colon + 1)
  if (kind === 'agent') return rest.includes('/') ? threadOfTask(rest, memory) : ''
  if (kind !== 'thread') return ''
  if (threadKind(rest) === 'task') return threadOfTask(threadName(rest), memory)
  if (threadKind(rest) !== null) return rest
  return /^[^/:]+\/[^/:]+$/.test(rest) ? threadOfTask(rest, memory) : ''
}

/**
 * The thread an Inbox item's `about` names: a document's or a proposal's task,
 * a question's own thread, or null where it names nothing routing knows.
 */
function aboutThread(about: string, memory: RouteMemory): ThreadKey | null {
  const doc = /^(?:doc|document):([^:]+)(?::.*)?$/.exec(about)
  if (doc?.[1]) return threadOfTask(doc[1], memory)
  for (const prefix of ['proposal:', 'approval:', 'held:', 'blocked:', 'stuck:', 'red:']) {
    if (!about.startsWith(prefix)) continue
    const rest = about.slice(prefix.length)
    // An approval's key carries its request after the task: `approval:<task>:<id>`.
    const task = prefix === 'approval:' ? rest.slice(0, rest.lastIndexOf(':')) || rest : rest
    if (task.includes('/')) return threadOfTask(task, memory)
  }
  if (about.startsWith('asked:')) return memory.asked.get(about.slice('asked:'.length)) ?? null
  return null
}

/**
 * Where one journal line lands (THREADS.md §3.2), or null for a line that is
 * no thread's — a lane's bytes, a look that found nothing, a run of a schedule
 * that proposed nothing. `memory` is what earlier lines said, and is moved on
 * by this line: route a journal in order, one memory throughout.
 */
export function threadOf(
  event: TadeEvent,
  places: Places,
  memory: RouteMemory,
  schedules: ReadonlyMap<string, ScheduleHome> = new Map(),
): Routed | null {
  const detail = event.detail
  const routed = (thread: ThreadKey, title?: string): Routed => ({
    thread,
    ...homeOfKey(thread, places, schedules, memory),
    ...(title ? { title } : {}),
  })
  const onTask = (): Routed | null => (event.task ? routed(threadOfTask(event.task, memory)) : null)
  // A run's or a finding's thread is homed where the line says: its key names only the schedule.
  const landedAt = (thread: ThreadKey, landed: Landing | null, title?: string): Routed => {
    const own = homeOfKey(thread, places, schedules, memory)
    const kind = threadKind(thread)
    const home = landed !== null && (kind === 'run' || kind === 'finding') ? landed.home : own.home
    return {
      thread,
      home,
      project: own.project ?? projectOfPlace(home),
      ...(title ? { title } : {}),
    }
  }
  switch (event.type) {
    case 'task_created': {
      if (!event.task) return null
      const effort = text(detail.effort)
      if (effort) memory.effortOf.set(event.task, effort)
      return onTask()
    }
    case 'effort_named': {
      const effort = text(detail.effort)
      if (!effort) return null
      const projects = Array.isArray(detail.projects)
        ? detail.projects.map(text).filter((one) => one !== '')
        : []
      memory.effortProjects.set(effort, projects)
      return routed(`effort:${effort}`, effort)
    }
    case 'question_asked': {
      const id = text(detail.id)
      // The same item saying how it stands now is not another card.
      if (!id || detail.updated === true) return null
      // Asked again under the same id is the orchestrator passing it on: the same thread.
      const was = memory.asked.get(id)
      if (was) return routed(was)
      const about = text(detail.about)
      const fromAbout = about ? aboutThread(about, memory) : null
      // A question is the Inbox's (THREADS.md §4). It is a card in a thread
      // only where its subject is one — an agent's in its task's thread, one
      // about an item in that item's — and that thread is shown only where it
      // was filed in a channel. One the orchestrator put about nothing is in
      // no thread at all: never one of its own, never wherever the person
      // last wrote.
      const thread = fromAbout ?? (event.task ? threadOfTask(event.task, memory) : null)
      if (thread === null) return null
      memory.asked.set(id, thread)
      return routed(thread)
    }
    case 'question_answered':
    case 'question_withdrawn': {
      const thread = memory.asked.get(text(detail.id))
      return thread ? routed(thread) : null
    }
    case 'watch_found': {
      const schedule = text(detail.schedule)
      const key = text(detail.key)
      if (!schedule || !key) return null
      // Where its schedule said, as the runner wrote it on the line; else its own thread.
      const landed = landingOf(detail)
      const thread = landed?.thread ?? findingThread(schedule, key)
      // The work it proposed is the finding's: its task's lines are this thread's.
      if (event.task && detail.proposed === true) memory.taskHome.set(event.task, thread)
      // A finding's own thread is named for it; a thread it was told into keeps its name.
      return landedAt(
        thread,
        landed,
        threadKind(thread) === 'finding' ? text(detail.title) : undefined,
      )
    }
    case 'schedule_fired': {
      // A run whose schedule says where it posts lands there, and the work it
      // made talks there too: one conversation, as a topic's task is.
      const landed = landingOf(detail)
      if (landed !== null && detail.ran === true) {
        // Never a project's default thread, though: an agent's whole conversation is not general.
        if (event.task && threadKind(landed.thread) !== 'general')
          memory.taskHome.set(event.task, landed.thread)
        // Only a run's own thread is named for its schedule: never a default thread or a topic.
        const title =
          threadKind(landed.thread) === 'run'
            ? runTitle(landed.thread, detail, schedules)
            : undefined
        return landedAt(landed.thread, landed, title)
      }
      // A run that made work is its task's; one that asked Tade is its project's
      // default thread's; a watch's look, and a run that did nothing, say nothing.
      // A run that says nowhere is no channel's: its work's thread, filed or not.
      return onTask()
    }
    case 'schedule_changed': {
      // A watch paused past its hourly cap, or resumed from one, says so where
      // it posts (`capThread`); any other change to a schedule is no thread's.
      // A project's default thread is no more: a pause landing there is the Inbox's alone.
      const landed = landingOf(detail)
      return landed === null || threadKind(landed.thread) === 'general'
        ? null
        : landedAt(landed.thread, landed)
    }
    case 'leftovers_reported':
    case 'leftovers_decided':
      return onTask()
    case 'check_ran': {
      // A red check is the thread of the task whose run found it, said once however often it is run
      // again; the run it passes in is said too. Any other green one tells nobody.
      if (detail.state !== 'failed' && detail.state !== 'passed') return null
      // Whose run it was: a task, or a gate's look at one (`done-gate:<task>`).
      const by = text(detail.by).replace(/^[a-z-]+:(?=[^/:]+\/)/, '')
      if (!/^[^/:]+\/[^/]+$/.test(by)) return null
      const check = `${by}\n${text(detail.check)}`
      const was = memory.red.has(check)
      if (was === (detail.state === 'failed')) return null
      if (was) memory.red.delete(check)
      else memory.red.add(check)
      return routed(threadOfTask(by, memory))
    }
    case 'said':
    case 'said_back': {
      // Said with no thread open is the orchestrator's conversation, which has its own place
      // (the strip, the away view's Tade, a phone's orchestrator) and is no thread: a 'Tade'
      // thread in `#general` was that conversation again, as "replied (line N)" rows (Amir, 28 Dec).
      const said = text(detail.thread) || threadOfConversation(text(detail.conversation), memory)
      if (threadKind(said) === null || said === ORCHESTRATORS) return null
      if (event.type === 'said') {
        memory.lastWrote = said as ThreadKey
        memory.handed.set(said, { words: text(detail.text), to: new Set() })
      }
      return routed(said as ThreadKey)
    }
    case 'thread_started': {
      const thread = text(detail.thread)
      if (!thread.startsWith('topic:') || threadKind(thread) === null) return null
      // The words it was begun with are handed to its agent as its opening prompt.
      if (text(detail.said) !== '')
        memory.handed.set(thread, { words: text(detail.said), to: new Set() })
      return routed(thread as ThreadKey, plainAsk(event, text(detail.title)))
    }
    case 'message_sent': {
      // The person's words handed to the agent they were typed to (`ThreadTalk.typed`): the same
      // words again, as Tade's — Kenan's "duplicated as if the orchestrator asked it" (30 Dec).
      // The person's line is the one line of it; the copy the agent was told is never a second.
      // Routed still, marked `relay`, so the agent it went to is named as called from the thread
      // it was typed in — its own, or the one last written in where it was named with `@`.
      if (!event.task) return null
      const own = threadOfTask(event.task, memory)
      for (const thread of [own, memory.lastWrote]) {
        const person = thread === null ? undefined : memory.handed.get(thread)
        if (thread === null || person === undefined) continue
        // Once each: a message may ask several, and the same words told one again are Tade's own.
        if (person.to.has(event.task) || !handedOn(person.words, text(detail.said))) continue
        person.to.add(event.task)
        return { ...routed(thread), relay: true }
      }
      // What Tade tells a task's agent is that agent's conversation. In the thread its task was
      // made in, only its card, its questions and its answers are said.
      const at = onTask()
      return at?.thread.startsWith('topic:') && own !== topicOfAgent(event.task)
        ? { ...at, relay: true }
        : at
    }
    case 'conversation_attached': {
      const thread = text(detail.thread)
      // Begun on a platform (a Slack thread, on a Server): the task's own
      // thread, homed where its project's section was — `#general` now, its
      // project a filter — and marked with the platform (THREADS.md §3.6).
      const via = text(detail.integration)
      if (via !== 'tade' && PLATFORM.test(via) && event.task && !nobodys(projectOfTask(event.task)))
        return { ...routed(threadOfTask(event.task, memory)), home: DEFAULT_PLACE, via }
      if (detail.integration !== 'tade' || !event.task || threadKind(thread) === null) return null
      memory.taskHome.set(event.task, thread as ThreadKey)
      return routed(thread as ThreadKey)
    }
    case 'thread_retried':
    case 'thread_trouble':
    case 'thread_summary': {
      const thread = text(detail.thread)
      return threadKind(thread) === null ? null : routed(thread as ThreadKey)
    }
    // No line of its own: when the wait began, so the line that settles it says how long it was.
    case 'agent_waiting': {
      const id = text(detail.id)
      if (id && detail.for === 'ci') memory.waitedFrom.set(id, timeOf(event.ts))
      return null
    }
    case 'task_done':
    case 'document_ready':
    case 'document_triaged':
    case 'document_answered':
    case 'person_answered':
    case 'permission_request':
    case 'permission_granted':
    case 'permission_denied':
    case 'proposal_decided':
    case 'review_opened':
    case 'review_settled':
    case 'ci_settled':
    case 'failed':
    case 'thread_message':
      return onTask()
    default:
      return null
  }
}

/** Every kind of line `threadOf` may place: what a surface reads from the whole journal for threads. */
export const THREAD_READS = [
  'task_created',
  'effort_named',
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'watch_found',
  'schedule_fired',
  'schedule_changed',
  'leftovers_reported',
  'leftovers_decided',
  'check_ran',
  'said',
  'said_back',
  'thread_started',
  'conversation_attached',
  'thread_summary',
  'task_done',
  'document_ready',
  'document_triaged',
  'document_answered',
  'person_answered',
  'permission_request',
  'permission_granted',
  'permission_denied',
  'proposal_decided',
  'review_opened',
  'review_settled',
  'ci_settled',
  'message_sent',
  'failed',
  'thread_message',
  'thread_trouble',
  'thread_retried',
  // Placed nowhere: when a wait on CI began, which its `ci_settled` line says it waited from.
  'agent_waiting',
] as const

/** How many lines of one thread are kept in the fold: the newest, with how many went before. */
export const THREAD_LINES_KEPT = 200

/** One thread, as every surface draws it. */
export interface Thread {
  key: ThreadKey
  kind: ThreadKind
  home: PlaceKey
  /** The places it is shown in beyond its home: linked by hand, or by a channel's follow rule. */
  linkedInto: PlaceKey[]
  /** The project it is of, or null for a thread that is nobody's. */
  project: string | null
  /** What it is called: told by the person, else what its subject says. Material: drawn through `printable`. */
  title: string
  /** The task it is about, where it is one task's (a task's, or a topic or finding with a task made from it). */
  task: string | null
  /** The newest lines, oldest first, at most `THREAD_LINES_KEPT`. */
  lines: ThreadLine[]
  /** How many lines went before the ones kept. */
  left: number
  /** When it began and when anything last happened in it (ms). */
  first: number
  last: number
  /** Words an agent or the orchestrator said here since the person last looked (`countsUnread`): how many `fresh` holds. */
  unread: number
  /** The lines that count unread, oldest first: NEW is drawn over the first of them. */
  fresh: readonly ThreadLine[]
  /** How far the person has read it: what `fresh` is counted after. */
  read: ReadMark
  /** Whether it holds work the person asked Tade for, as the line that made it says (`their_words`). */
  theirs: boolean
  /** The schedule that made it, by id (`automationOf`): a thread a person or Tade made has none. */
  automation?: string
  /** Inbox items whose thread this is and that wait on the person. */
  waiting: number
  /** What it is linked to by hand: `pr:…`, `sentry:…`, a document. */
  subjects: readonly string[]
  pinned: boolean
  followed: boolean
  muted: boolean
  archived: boolean
  /** Quiet past `QUIET_MS`, pinned nowhere and waiting on nobody: drawn under Older. */
  older: boolean
  /** The channels it is drawn in — its home where that is one, and every channel it is linked into. None: no thread row. */
  channels: PlaceKey[]
  /** A chat from before threads (`task:chats/<n>`): drawn marked *chat* (THREADS-FLOW.md §4.8). */
  chat?: true
  /** Archived by Tade for going quiet (`threads.archive_after_days`), not by a person; any new line undoes it. */
  autoArchived?: true
  /** The platform its task was begun on (a Slack thread, on a Server): drawn marked with it. */
  via?: string
  /**
   * Messages in it, every one and not only the lines kept: the person's, Tade's
   * and its agent's words (`countsMessage`) — never a tool's output, a notice or a card.
   * Null where an old chat's record did not survive, so its count is unknown.
   */
  messages: number | null
  /** Schedules posting into it, or the one it is a run or finding of (`automationsIn`). */
  automations: number
  /**
   * Where its title came from: `person` where somebody chose it (a rename, a
   * title the orchestrator gave the topic it started); `tade` where Tade named
   * it — its small model, or its subject (a task's name, a finding's title);
   * `first-words` where it is only the words it began with, which the small
   * model may still name.
   */
  titled: ThreadTitled
  /** What its own agent was told to run on, for this thread alone; absent where as its channel (`threadModelOf`). */
  model?: ThreadModelTold
  /** When it tells the person a reply came, as told for it; absent where as its channel (`threadNotifyOf`). */
  notify?: ThreadNotify
  /**
   * The agents whose lines are in it, first seen first, at most `THREAD_AGENTS_MOST`: its own
   * agent (`here/<topic>`), a task made or filed in it, one steered from it — whoever was started
   * or called from here, as the journal says. What state each is in is asked where it is drawn.
   */
  agents: string[]
  /**
   * The message it hangs from, kept however long the thread grows: what its channel shows. Null
   * for one told and never said in.
   */
  root: ThreadLine | null
  /** Messages under its root (`countsMessage`): never the root itself, never a notice. Null unknown. */
  replies: number | null
  /** When the last of those was said (ms), or null where there is none. */
  replied: number | null
  /** Who answered in it, by id, the latest last, at most `THREAD_AGENTS_MOST`. */
  answered: string[]
  /** What was asked in it and is not answered yet, oldest first. */
  asks: ThreadAsk[]
  /** The work made in it, oldest first, at most `THREAD_JOBS_KEPT`: what its live messages are about. */
  jobs: ThreadJob[]
  /** The person began it or wrote in it, from any device: what follows it by itself. */
  wrote: boolean
}

/** The most agents a thread names (`Thread.agents`): the first seen, as it began. */
export const THREAD_AGENTS_MOST = 20

/**
 * Whether a line is a message in its thread (design §4.3): somebody's words —
 * the person's, Tade's, its agent's, or a platform's — or the words a topic
 * was begun with. Counted over every line, so a thread past its kept lines
 * still says how many there were.
 */
export function countsMessage(event: Pick<TadeEvent, 'type' | 'detail'>): boolean {
  if (event.type === 'thread_started') {
    // The orchestrator's `start` writes its title as `said`: an echo, not words anybody said.
    const said = text(event.detail.said)
    return (
      said !== '' &&
      !(text(event.detail.by) === 'orchestrator' && said === text(event.detail.title))
    )
  }
  return event.type === 'said' || event.type === 'said_back' || event.type === 'thread_message'
}

/**
 * A chat from before threads, as the journal remembers it (`oldChats`): its
 * thread is `task:chats/<n>` in `#general`, titled by the first thing said in
 * it where anything kept that, and it folds under Older like a quiet section's.
 */
export interface OldChatThread {
  /** Its task, `chats/5`. */
  task: string
  /** The first line said in it, or empty where nothing kept one. */
  title: string
  /** When it was first opened, and when anything last happened in it (ms). */
  first: number
  last: number
  /** Messages its surviving harness record kept; absent where none survived, so unknown. */
  messages?: number
}

/** How long a thread in a section may be quiet before it folds under Older (THREADS.md §9 Q6). */
export const QUIET_MS = 14 * 24 * 60 * 60_000

/** Who a line is by, as its journal line says. */
function byOf(event: TadeEvent): ThreadBy {
  const by = text(event.detail.by)
  if (event.type === 'said') return 'you'
  // A thread agent's reply, filed as a thread line on its turn's end (design §4.3): its own words.
  if (event.type === 'said_back')
    return text(event.detail.author) === 'agent' ? 'agent' : 'orchestrator'
  if (event.type === 'watch_found') return 'watch'
  if (by.startsWith('device ')) return 'device'
  if (by === 'agent') return 'agent'
  if (by === 'orchestrator') return 'orchestrator'
  if (by === 'you' || by === 'person') return 'you'
  return 'tade'
}

/**
 * The lines a task's own agent writes about its work: said by that agent, never by the thread's
 * first task — a thread of four agents drew one's report under another's name (31 Dec).
 */
const ITS_AGENTS: ReadonlySet<string> = new Set([
  'question_asked',
  'question_withdrawn',
  'leftovers_reported',
  'task_done',
  'document_ready',
  'permission_request',
  'review_opened',
])

/** A line's words as a thread draws them: somebody's own where it carries them, else Tade's. */
function lineOf(event: TadeEvent): Omit<ThreadLine, 'seq' | 'at' | 'type'> {
  const words = wordsOf(event)
  const { n, with: whose } = event.detail
  const line: Omit<ThreadLine, 'seq' | 'at' | 'type'> = {
    ...words,
    ...(typeof n === 'number' && Number.isInteger(n) && n > 0 && 'thread' in event.detail
      ? { n }
      : {}),
    ...(words.by === 'orchestrator' && typeof whose === 'string' && whose !== ''
      ? { owner: whose }
      : {}),
  }
  if (event.type === 'said_back') {
    const { answers, instead } = event.detail
    return {
      ...line,
      from: answeredBy(event),
      ...(typeof answers === 'number' ? { answers } : {}),
      ...(typeof instead === 'string' ? { instead } : {}),
    }
  }
  if (words.by === 'agent' && event.task && ITS_AGENTS.has(event.type)) line.from = event.task
  // What went with the person's words, by id (`said`, a topic begun with them).
  if (event.type !== 'said' && event.type !== 'thread_started') return line
  const to = askedOf(event)
  if (to !== null) line.to = to
  const files = threadFilesOf(event.detail.files)
  return files.length === 0 ? line : { ...line, files }
}

/** Whom a line asked, by id, or null where it does not say (every line from before that was written). */
function askedOf(event: Pick<TadeEvent, 'detail'>): string[] | null {
  const { to } = event.detail
  return Array.isArray(to) ? to.filter((one): one is string => typeof one === 'string') : null
}

/**
 * Who a reply is from, by id: as it says, else a topic's own agent for an agent's, else the
 * orchestrator it was said with.
 */
function answeredBy(event: Pick<TadeEvent, 'detail'>): string {
  const { from, thread, with: whose, author } = event.detail
  if (typeof from === 'string' && from !== '') return from
  if (author === 'agent') return threadAgentOf(text(thread)) ?? 'agent'
  return text(whose) || TADE
}

/** A line's words and kind, without what went with them. */
function wordsOf(event: TadeEvent): Omit<ThreadLine, 'seq' | 'at' | 'type'> {
  const d = event.detail
  const by = byOf(event)
  const of = (kind: ThreadLineKind, says: string, more: Partial<ThreadLine> = {}) => ({
    by,
    kind,
    says,
    ...more,
  })
  switch (event.type) {
    case 'task_created':
      return of('notice', text(d.intent_spoken) || 'started', { by: 'tade', task: event.task })
    case 'effort_named':
      return of('said', text(d.intent_spoken) || text(d.effort), { by: 'you' })
    case 'question_asked': {
      const passing = text(d.passing)
      return of('card', passing && !text(d.question) ? `passed on: ${passing}` : text(d.question), {
        asked: text(d.id),
      })
    }
    case 'question_answered':
      return of('said', text(d.answer), { asked: text(d.id), by: byOf(event) })
    case 'question_withdrawn':
      return of('notice', withReason('withdrawn', text(d.withdrawing)), { asked: text(d.id) })
    case 'watch_found':
      return of(d.proposed === true ? 'card' : 'notice', text(d.title))
    case 'schedule_fired':
      return of('notice', text(d.title) || `${text(d.schedule)} ran`, { by: 'watch' })
    case 'schedule_changed':
      return of('notice', text(d.says) || `${text(d.schedule)} ${text(d.change)}d`)
    case 'leftovers_reported': {
      const items = Array.isArray(d.items) ? d.items.length : 0
      return of('notice', `reported ${items} thing${items === 1 ? '' : 's'} it did not fix`, {
        by: 'agent',
      })
    }
    case 'leftovers_decided': {
      const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)
      const ways = [
        [count(d.start), 'started'],
        [count(d.fold), 'given to another agent'],
        [count(d.leave), 'declined'],
      ].filter(([n]) => (n as number) > 0)
      const what = ways.map(([n, way]) => `${n} ${way}`).join(', ') || 'decided'
      return of('notice', `its leftovers: ${what}${text(d.because) ? ` — ${text(d.because)}` : ''}`)
    }
    case 'check_ran':
      return of(
        'notice',
        `${text(d.check) || 'a check'} ${d.state === 'passed' ? 'passes now' : 'failed'}`,
        { by: 'tade' },
      )
    case 'said':
      return of('said', text(d.text))
    case 'said_back':
      // No words on the line: they are line `n` of the thread's file, read where it is drawn,
      // and never "replied (line N)" in their place (design §4.3).
      return of('said', text(d.text))
    case 'thread_started':
      return of('said', plainAsk(event, text(d.said) || text(d.title)), { by: byOf(event) })
    case 'conversation_attached':
      if (text(d.integration) !== 'tade')
        return of('notice', `${event.task ?? 'a task'} was begun on ${text(d.integration)}`, {
          by: 'tade',
          task: event.task,
        })
      return of('notice', `${event.task ?? 'a task'} was made here`, {
        by: 'tade',
        task: event.task,
      })
    case 'thread_summary':
      return of('summary', text(d.text) || `summary up to line ${String(d.n ?? '?')}`)
    case 'task_done':
      return of('notice', text(d.summary) || 'finished', { by: by === 'tade' ? 'agent' : by })
    case 'document_ready':
      return of('card', text(d.asked) || text(d.documentSummary) || 'handed over its document', {
        by: 'agent',
      })
    case 'document_triaged':
      return of('said', text(d.decided) || 'decided', {
        by: text(d.by) === 'person' ? 'you' : byOf(event),
      })
    case 'document_answered':
      return of('said', text(d.words), { by: 'you' })
    case 'person_answered':
      return of('said', text(d.words), { by: 'you' })
    case 'permission_request':
      return of('card', text(d.summary) || text(d.asked) || 'asks to go on', { by: 'agent' })
    case 'permission_granted':
      return of('notice', `allowed: ${text(d.tool) || text(d.summary).split('\n')[0]}`)
    case 'permission_denied':
      return of('notice', `denied: ${text(d.tool) || text(d.summary).split('\n')[0]}`)
    case 'proposal_decided':
      return of('notice', proposalDecidedSays(event))
    case 'review_opened': {
      const name = typeof d.number === 'number' ? `#${d.number}` : 'a review'
      const url = text(d.url)
      return of('notice', `opened ${name}${text(d.title) ? `: ${text(d.title)}` : ''}`, {
        by: 'agent',
        ...(/^https?:\/\//.test(url) ? { url } : {}),
      })
    }
    case 'review_settled':
      return of('notice', `its review was ${text(d.state) || 'settled'}`)
    case 'ci_settled':
      return of('notice', d.state === 'passed' ? 'CI passed' : 'CI failed', { by: 'tade' })
    case 'message_sent':
      return of('said', text(d.said), { by: 'tade' })
    case 'thread_retried':
      return of('notice', 'asked again', { by: 'tade' })
    case 'thread_trouble':
      return of('notice', text(d.says) || text(d.why) || 'nobody could answer', { by: 'tade' })
    case 'failed':
      return of('notice', text(d.reason) || text(d.error) || 'failed', { by: 'tade' })
    case 'thread_message':
      // The platform, never its ids: `slack:T…/C…/…` is `slack`.
      return of(
        'notice',
        `${text(d.author) || 'somebody'} wrote on ${text(d.surface).split(':')[0] || 'a platform'}`,
      )
    default:
      return of('notice', event.type.replace(/_/g, ' '))
  }
}

/** The names a follow rule's `match` is tried against, for a thread of each kind. */
function namesOf(
  thread: Pick<Thread, 'key' | 'kind'>,
  watchOf: (key: string) => string | null,
): string[] {
  const name = threadName(thread.key)
  if (thread.kind === 'task') return [name, name.slice(name.indexOf('/') + 1)]
  if (thread.kind === 'finding') {
    const watch = watchOf(thread.key)
    const rest = name.slice(name.indexOf(':') + 1)
    return watch ? [name, `${watch}:${rest}`] : [name]
  }
  return [name]
}

/** What the fold needs besides the journal. */
export interface ThreadInput {
  places: Places
  /** The projects open here. Read by nothing since channels only; kept so callers need not change at once. */
  projects?: readonly string[]
  /** The schedules, so a finding or a run is homed in its schedule's project. */
  schedules?: readonly ScheduleHome[]
  /** What waits (`waitingItems`), so each thread counts what in it waits on the person. */
  waiting?: readonly Waiting[]
  /** The chats from before threads: each is a thread in `#general` (THREADS-FLOW.md §4.8). */
  chats?: readonly OldChatThread[]
  now: number
}

/** Every thread, and how to find one an item or a task is in. */
export interface ThreadFold {
  threads: Thread[]
  byKey: ReadonlyMap<string, Thread>
  /** The thread a task's lines go to: a topic or finding it was made from, else its own. */
  threadOfTask(task: string): ThreadKey
  /** The thread a question was put in. */
  threadOfAsked(id: string): ThreadKey | null
}

/** What a finish works every thread out by, and the threads it came to, newest first. */
interface SettledBy {
  places: Places
  waitingIn: ReadonlyMap<string, number>
  pins: ReadonlySet<string>
  marked: ReturnType<typeof readMarks>
  /** The channels with a follow rule. */
  live: Places['channels']
  now: number
  threads: readonly Thread[]
}

const lastSeq = (thread: Thread): number => thread.lines.at(-1)?.seq ?? 0

/**
 * Newest first; two threads whose last lines share a millisecond (a schedule
 * catching up missed runs) by their last line's seq, newest first, and by key
 * only where even that ties (threads with no line).
 */
const newestFirst = (a: Thread, b: Thread): number =>
  b.last - a.last || lastSeq(b) - lastSeq(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

const olderAt = (thread: Thread, now: number): boolean =>
  !thread.pinned && thread.waiting === 0 && now - thread.last > QUIET_MS

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((one, at) => one === b[at])

/** Each channel that follows, and its rules: all of one that says what is linked into it. */
const followedBy = (by: SettledBy): unknown[] => by.live.flatMap((one) => [one.key, one.follows])

/** Where the threads last said in before `at` begin, in a list newest first. */
function firstBefore(threads: readonly Thread[], at: number): number {
  let low = 0
  let high = threads.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((threads[middle] as Thread).last < at) high = middle
    else low = middle + 1
  }
  return low
}

/** Two lists newest first, as one. */
function merged(rest: readonly Thread[], moved: readonly Thread[]): Thread[] {
  const out: Thread[] = []
  let at = 0
  for (const one of moved) {
    while (at < rest.length && newestFirst(rest[at] as Thread, one) < 0)
      out.push(rest[at++] as Thread)
    out.push(one)
  }
  while (at < rest.length) out.push(rest[at++] as Thread)
  return out
}

/**
 * The fold kept as lines arrive: routed and added one at a time, and finished
 * — homed, linked, counted, titled — only when somebody looks (`finish`). A
 * window holds one over the whole journal's thread lines and adds what the
 * beat brings, so a new line costs a route and a push rather than the whole
 * journal again: 103k thread lines took 73 ms to add and 15 ms to finish on
 * 27 Dec, against 114 ms folded from nothing every time.
 *
 * What was told about places is handed in as it stands (`tell`, and again to
 * `finish`): a thread's home, its links, pins and unread are worked out from
 * it at the finish, so a person pinning or looking at a thread never means
 * routing the journal again. The one told thing routing reads — a task made
 * in a topic — is its own journal line (`conversation_attached`), routed here.
 */
export class ThreadFolder {
  /** Which of the work made in threads was stopped on purpose (`stopStep`). */
  private readonly stops: Stops = new Map()
  private places: Places
  private readonly schedules: ReadonlyMap<string, ScheduleHome>
  private readonly homes: readonly ScheduleHome[]
  private readonly memory: RouteMemory
  private readonly all = new Map<string, Thread>()
  private readonly watches = new Map<string, string>()
  /** The threads to work out again at the next finish: made, or given a line. */
  private readonly touched = new Set<string>()
  private readonly efforts = new Set<string>()
  /** Whether a thread was folded into another since the last finish. */
  private dropped = false
  /** What the last finish was worked out by, so the next works out only what moved since. */
  private settled: { by: SettledBy } | null = null
  /** How many threads the last finish worked out. */
  worked = 0
  /** The newest line added, by its seq: what a caller adds after. */
  seq = 0

  constructor(places: Places, schedules: readonly ScheduleHome[] = []) {
    this.places = places
    this.schedules = new Map(schedules.map((one) => [one.id, one]))
    this.homes = [...this.schedules.values()]
    this.memory = routeMemory(places)
  }

  /** What was told about places now: what the next lines are homed by until the finish. */
  tell(places: Places): void {
    this.places = places
  }

  private make(key: ThreadKey, routed: Omit<Routed, 'thread'>, at: number): Thread {
    const kind = threadKind(key) ?? 'topic'
    const thread: Thread = {
      key,
      kind,
      home: routed.home,
      linkedInto: [],
      project: routed.project,
      title: routed.title ?? '',
      task: kind === 'task' ? threadName(key) : null,
      lines: [],
      left: 0,
      first: at,
      last: at,
      unread: 0,
      fresh: [],
      read: { line: 0, upTo: 0 },
      theirs: false,
      waiting: 0,
      subjects: [],
      pinned: false,
      followed: false,
      muted: false,
      archived: false,
      older: false,
      channels: [],
      messages: 0,
      automations: automationsIn(key, this.homes).length,
      titled: 'first-words',
      agents: [],
      root: null,
      replies: 0,
      replied: null,
      answered: [],
      asks: [],
      jobs: [],
      wrote: false,
    }
    this.all.set(key, thread)
    this.touched.add(key)
    if (kind === 'effort') this.efforts.add(key)
    return thread
  }

  /** One line, routed and added, or passed over where it is no thread's. Lines are added in seq order. */
  add(event: TadeEvent): void {
    if (event.seq <= this.seq) return
    this.seq = event.seq
    const memory = this.memory
    if (RUNS.has(event.type)) {
      this.ran(event)
      return
    }
    const routed = threadOf(event, this.places, memory, this.schedules)
    // The orchestrator's conversation is never a thread, whichever line names it (`ORCHESTRATORS`).
    if (routed === null || routed.thread === ORCHESTRATORS) return
    const at = timeOf(event.ts)
    const all = this.all
    const thread = all.get(routed.thread) ?? this.make(routed.thread, routed, at)
    this.touched.add(thread.key)
    // A task found to be a topic's or a finding's after its own lines began
    // (`conversation_attached`, a proposal's `watch_found`): its own thread so
    // far is folded into that one, so it is one conversation and not two.
    const own = event.task ? all.get(taskThread(event.task)) : undefined
    if (own && own !== thread && event.task && memory.taskHome.get(event.task) === thread.key) {
      thread.lines = [...own.lines, ...thread.lines].sort((a, b) => a.seq - b.seq)
      thread.left += own.left
      thread.messages =
        thread.messages === null || own.messages === null ? null : thread.messages + own.messages
      thread.first = Math.min(own.first || at, thread.first || at)
      for (const one of own.agents) noteAgent(thread, one)
      for (const one of own.answered) noteAnswered(thread, one)
      thread.asks = [...own.asks, ...thread.asks]
      thread.jobs = [...own.jobs, ...thread.jobs]
      thread.wrote ||= own.wrote
      thread.theirs ||= own.theirs
      if (thread.replies !== null)
        thread.replies = own.replies === null ? null : thread.replies + own.replies
      thread.replied = Math.max(own.replied ?? 0, thread.replied ?? 0) || null
      all.delete(own.key)
      this.dropped = true
    }
    if (event.task) noteAgent(thread, event.task)
    // A topic's own agent replying names it, though its reply's line names no task.
    const itsAgent = thread.kind === 'topic' ? threadAgentOf(thread.key) : null
    if (itsAgent !== null && event.type === 'said_back' && text(event.detail.author) === 'agent')
      noteAgent(thread, itsAgent)
    // Called, and already drawn as the person's own line: nothing more to draw.
    if (routed.relay) return
    if (!thread.title && routed.title) thread.title = routed.title
    // Begun on a platform: homed in `#general` from now on, whatever its first lines said.
    if (routed.via !== undefined) {
      thread.via = routed.via
      thread.home = routed.home
    }
    if (event.type === 'watch_found' && text(event.detail.watch))
      this.watches.set(routed.thread, text(event.detail.watch))
    // A task made in a topic or proposed by a finding is that thread's task;
    // a thread agent answering in its topic is no task at all.
    if (
      thread.task === null &&
      event.task &&
      !isChatTask(event.task) &&
      thread.kind !== 'effort' &&
      thread.kind !== 'general'
    )
      thread.task = event.task
    thread.first = thread.first === 0 ? at : Math.min(thread.first, at)
    thread.last = Math.max(thread.last, at)
    // Work made here is one card (`conversation_attached`), never that and a notice it was asked for.
    // One begun on another platform is said by its notices, as before.
    const made = `${event.task ?? 'a task'} was made here`
    const carded = (line: ThreadLine) => line.type === 'conversation_attached' && line.says === made
    if (event.type === 'task_created' && thread.lines.some(carded)) return
    if (event.type === 'conversation_attached' && text(event.detail.integration) === 'tade')
      thread.lines = thread.lines.filter(
        (line) => line.type !== 'task_created' || line.task !== event.task,
      )
    const message = countsMessage(event)
    if (message && thread.messages !== null) thread.messages++
    const line: ThreadLine = { seq: event.seq, at, type: event.type, ...lineOf(event) }
    if (event.type === 'ci_settled') {
      const from = memory.waitedFrom.get(text(event.detail.wait))
      if (from !== undefined && at >= from) line.waited = at - from
    }
    if (line.by === 'you' || line.by === 'device') thread.wrote = true
    if (MAKES.has(event.type)) {
      // `theirs` on a line from 1 Jan 2027; elsewhere that is the person's alone (`mayRead`).
      if (event.detail.their_words === true || event.detail.theirs === true) thread.theirs = true
      const maker = text(event.detail.by)
      if (event.type === 'task_created' && thread.kind === 'task' && maker.startsWith('schedule:'))
        thread.automation = maker.slice('schedule:'.length)
    }
    if (rootless(thread, line, message)) thread.root = line
    else if (message) {
      if (thread.replies !== null) thread.replies++
      thread.replied = at
    }
    asksMoved(thread, event, line)
    jobsMoved(thread, event, line)
    // Only of work asked for here: a task's own thread is unread, and told, as it always was.
    const milestone = milestoneOf(event)
    if (milestone !== null && event.task && thread.jobs.some((one) => one.task === event.task)) {
      line.milestone = milestone
      line.task ??= event.task
    }
    this.push(thread, line)
  }

  private push(thread: Thread, line: ThreadLine): void {
    thread.lines.push(line)
    if (thread.lines.length > THREAD_LINES_KEPT) {
      thread.lines.shift()
      thread.left++
    }
  }

  /** Whether a task was made in a thread: the only ones whose runs are read (`ran`). */
  madeHere(task: string): boolean {
    return this.jobOf(task) !== null
  }

  private jobOf(task: string): { thread: Thread; job: ThreadJob } | null {
    const home = this.memory.taskHome.get(task)
    const thread = home === undefined ? undefined : this.all.get(home)
    const job = thread?.jobs.findLast((one) => one.task === task)
    return thread === undefined || job === undefined ? null : { thread, job }
  }

  /**
   * A run of work made in a thread began or ended: a stop (`stopStep`) or a crash is a line there,
   * once, and not for work that had finished. An agent swapped for another is stopped and started
   * again within a second, so a stop its next run follows at once is taken back.
   */
  private ran(event: TadeEvent): void {
    const found = event.task ? this.jobOf(event.task) : null
    if (found === null || !event.task) return
    const { thread, job } = found
    this.touched.add(thread.key)
    const at = timeOf(event.ts)
    stopStep(this.stops, event)
    if (event.type === 'run_started') {
      if (job.ended?.how === 'stopped' && at - job.ended.at <= AGAIN_MS)
        thread.lines = thread.lines.filter(
          (line) =>
            line.milestone !== 'stopped' || line.task !== job.task || line.at !== job.ended?.at,
        )
      if (job.ended?.how !== 'done') job.ended = null
      return
    }
    const how =
      this.stops.get(event.task) === 'stopped'
        ? 'stopped'
        : event.type === 'run_exited' && crashed(event.detail)
          ? 'failed'
          : null
    if (how === null || job.ended !== null) return
    job.ended = { how, at }
    thread.last = Math.max(thread.last, at)
    this.push(thread, {
      seq: event.seq,
      at,
      type: event.type,
      by: 'tade',
      kind: 'notice',
      says: how === 'stopped' ? 'stopped' : 'its agent ended before it finished',
      task: job.task,
      milestone: how,
    })
  }

  /** The thread a task's lines go to: a topic or finding it was made from, else its own. */
  threadOfTask(task: string): ThreadKey {
    return threadOfTask(task, this.memory)
  }

  /**
   * Every thread as of the lines added: each open project's default thread,
   * topics told and never said in, what is linked where, what is unread and
   * what waits. Asked at every line and every minute over tens of thousands of
   * threads, so only those something moved since the last time are worked out
   * again, each from its lines; the rest stand as they came out.
   */
  finish(input: Omit<ThreadInput, 'schedules' | 'places'> & { places?: Places }): ThreadFold {
    if (input.places) this.places = input.places
    const { places, memory, all } = this
    // A chat from before threads is a thread whether or not a line of it is a
    // thread line: none of a chat's own lines was, so its title and its times
    // are what the journal kept of it (`oldChats`), never a copy of its words.
    // Its message count comes from its surviving harness record, not nought.
    for (const chat of input.chats ?? []) {
      if (chatNumberOf(chat.task) === null) continue
      const key = taskThread(chat.task)
      const thread =
        all.get(key) ?? this.make(key, homeOfKey(key, places, this.schedules, memory), chat.first)
      const fresh = thread.chat !== true
      if (fresh || chat.last > thread.last || (!thread.title && chat.title)) this.touched.add(key)
      thread.chat = true
      // `finish` runs again as lines arrive: add the old record once, not per finish.
      if (fresh) {
        if (chat.messages === undefined) thread.messages = null
        else if (thread.messages !== null) thread.messages += chat.messages
      }
      if (!thread.title && chat.title) thread.title = chat.title
      thread.first = thread.first === 0 ? chat.first : Math.min(thread.first, chat.first)
      thread.last = Math.max(thread.last, chat.last)
    }
    // Topics told and never said in, and threads linked by hand with no line yet, are threads too.
    const again = this.dropped || this.settled?.by.places !== places
    for (const [key, told] of again ? places.threads : []) {
      if (all.has(key) || threadKind(key) === null) continue
      if (!told.started && told.linked.length === 0) continue
      this.make(
        key as ThreadKey,
        homeOfKey(key, places, this.schedules, memory),
        told.started?.at ?? 0,
      )
    }
    const ofTask = (task: string): ThreadKey => threadOfTask(task, memory)
    const ofAsked = (id: string): ThreadKey | null => memory.asked.get(id) ?? null
    const waitingIn = this.waitingIn(input.waiting ?? [])
    const settled = this.settled
    const by: SettledBy = {
      places,
      waitingIn,
      pins: new Set(places.pinned),
      marked: readMarks(places),
      live: places.channels.filter((one) => one.follows.length > 0),
      now: input.now,
      threads: [],
    }
    const whole =
      settled === null ||
      !sameList(followedBy(settled.by), followedBy(by)) ||
      !sameList(settled.by.places.seenAll, places.seenAll)
    if (!whole) this.moved(settled.by, by)
    const redo = whole
      ? [...all.values()]
      : [...this.touched].flatMap((key) => {
          const thread = all.get(key)
          return thread ? [thread] : []
        })
    for (const thread of redo) this.settle(thread, by)
    this.worked = redo.length
    redo.sort(newestFirst)
    if (whole) by.threads = redo
    else {
      const rest = settled.by.threads.filter(
        (one) => !this.touched.has(one.key) && all.get(one.key) === one,
      )
      // What nothing was said about still turns old with the clock: those last said between the two.
      const [from, to] = [settled.by.now - QUIET_MS, by.now - QUIET_MS].sort((a, b) => a - b)
      for (let i = firstBefore(rest, to ?? 0); i < rest.length; i++) {
        const one = rest[i] as Thread
        if (one.last < (from ?? 0)) break
        one.older = olderAt(one, by.now)
      }
      by.threads = merged(rest, redo)
    }
    this.settled = { by }
    this.touched.clear()
    this.dropped = false
    return {
      // Its own list each time: a page may be drawing the last one.
      threads: [...by.threads],
      byKey: all,
      threadOfTask: ofTask,
      threadOfAsked: ofAsked,
    }
  }

  /** How many of these wait on the person in each thread, by its key. */
  waitingIn(items: readonly Waiting[]): Map<string, number> {
    const { memory } = this
    const out = new Map<string, number>()
    for (const item of items) {
      if (item.owner !== 'person') continue
      const key = waitingThread(
        item,
        (task) => threadOfTask(task, memory),
        (id) => memory.asked.get(id) ?? null,
      )
      if (key !== null) out.set(key, (out.get(key) ?? 0) + 1)
    }
    return out
  }

  /** Every thread something outside its own lines moved since the last finish: told, pinned, waiting. */
  private moved(was: SettledBy, by: SettledBy): void {
    const { touched } = this
    // An effort spans what any line of its tasks said: there are few, so each is worked out again.
    for (const key of this.efforts) touched.add(key)
    for (const key of was.waitingIn.keys())
      if (was.waitingIn.get(key) !== by.waitingIn.get(key)) touched.add(key)
    for (const key of by.waitingIn.keys()) if (!was.waitingIn.has(key)) touched.add(key)
    if (was.places === by.places) return
    for (const key of was.pins) if (!by.pins.has(key)) touched.add(key)
    for (const key of by.pins) if (!was.pins.has(key)) touched.add(key)
    const before = was.places.threads
    const after = by.places.threads
    for (const [key, told] of after) if (before.get(key) !== told) touched.add(key)
    for (const key of before.keys()) if (!after.has(key)) touched.add(key)
  }

  /** What one thread comes to, out of its own lines and what was told. */
  private settle(thread: Thread, by: SettledBy): void {
    const { places } = by
    const { memory } = this
    const told: ThreadTold = toldOf(places, thread.key)
    // Homed again from what is told now: a topic moved since its first line is where it was moved.
    if (thread.kind === 'topic' || told.movedTo) {
      const homed = homeOfKey(thread.key, places, this.schedules, memory)
      thread.home = homed.home
      thread.project = homed.project
    }
    thread.title = told.title ?? (thread.title || defaultTitle(thread))
    thread.titled = titledOf(thread, told)
    if (told.model) thread.model = told.model
    else delete thread.model
    if (told.notify) thread.notify = told.notify
    else delete thread.notify
    const linked: PlaceKey[] = []
    const link = (place: PlaceKey) => {
      if (place !== thread.home && !linked.includes(place)) linked.push(place)
    }
    // An effort is linked into every project it spans, automatically.
    if (thread.kind === 'effort')
      for (const project of memory.effortProjects.get(threadName(thread.key)) ?? [])
        link(homeOfProject(project))
    for (const into of told.linked) link(into)
    if (by.live.length > 0) {
      const names = namesOf(thread, (key) => this.watches.get(key) ?? null)
      for (const channel of by.live) {
        if (linked.includes(channel.key) || channel.key === thread.home) continue
        const follows = channel.follows.some(
          (rule) =>
            rule.kind === thread.kind &&
            (rule.projects.length === 0 ||
              (thread.project !== null && rule.projects.includes(thread.project))) &&
            (rule.match === null || names.some((name) => globMatches(rule.match ?? '', name))),
        )
        if (follows) link(channel.key)
      }
    }
    thread.linkedInto = linked
    thread.channels = [
      ...(thread.home.startsWith('channel:') ? [thread.home] : []),
      ...linked.filter((one) => one.startsWith('channel:')),
    ]
    thread.subjects = told.subjects
    thread.pinned = by.pins.has(thread.key)
    const automation = automationOf(thread.key, told)
    if (automation !== null) thread.automation = automation
    thread.waiting = by.waitingIn.get(thread.key) ?? 0
    // Unfollowed by hand wins over all of it, until it is followed again. An automation's is
    // followed by itself only while it asks the person something, and once they answered (`wrote`).
    // Work they asked for is followed where a channel shows it: a task's own has its agent's lane.
    thread.followed =
      told.followed ||
      (told.unfollowed !== true &&
        (thread.wrote ||
          (thread.theirs && thread.channels.length > 0) ||
          (thread.automation !== undefined && thread.waiting > 0)))
    thread.muted = told.muted
    // Archived by Tade for going quiet, and spoken in since: back, by any line (design addendum).
    const quietSince = told.autoArchivedAt
    const woke = quietSince !== undefined && thread.last > quietSince
    thread.archived = told.archived && !woke
    if (thread.archived && quietSince !== undefined) thread.autoArchived = true
    else delete thread.autoArchived
    // A question waiting on the person is new until it was seen, whoever's thread it is in.
    const asks = (line: ThreadLine) => thread.waiting > 0 && line.type === 'question_asked'
    const mark = by.marked(told)
    thread.read = mark
    thread.fresh = thread.lines.filter(
      (line) => isNewTo(mark, line) && (countsUnread(line) || asks(line)),
    )
    thread.unread = thread.fresh.length
    thread.older = olderAt(thread, by.now)
  }
}

/**
 * Whether a thread's next line is its root: it has none, or the one it has says nothing — a thread
 * opened empty, called `New thread` until somebody speaks in it. **What a thread was opened with is
 * its root whoever opened it**: an orchestrator's or a helper's title is the question, and giving
 * it up made the answer the thread's own message, with no reply under it (1 Jan). An agent's words
 * answer something, so they never become the root of a thread opened empty either.
 */
function rootless(
  thread: Pick<Thread, 'root' | 'replies'>,
  next: Pick<ThreadLine, 'by'>,
  message: boolean,
): boolean {
  const { root } = thread
  if (root === null) return true
  if (root.type !== 'thread_started' || thread.replies !== 0) return false
  return (root.says === '' || root.says === NEW_THREAD) && message && next.by !== 'agent'
}

/**
 * What a thread was opened with, without the `Background: ` a helper's was titled with until
 * 1 Jan 2027. An orchestrator's alone: a person's words are never touched.
 */
const plainAsk = (event: Pick<TadeEvent, 'detail'>, words: string): string =>
  text(event.detail.by) === 'orchestrator' ? words.replace(/^Background: (?=\S)/, '') : words

/**
 * The agent a thread is of, by its id: a task's own, or the one a topic has had of its own. Null
 * where it has none, and its orchestrator's skills are the ones `/` lists there.
 */
export function agentOfThread(key: string, agents: readonly string[] = []): string | null {
  if (key.startsWith('task:')) return key.slice('task:'.length)
  const own = threadAgentOf(key)
  return own !== null && agents.includes(own) ? own : null
}

/** The lines that make a thread or a task, which say whether the person asked for it. */
const MAKES: ReadonlySet<string> = new Set(['thread_started', 'task_created'])

/**
 * The schedule that made a thread, by id, or null: a run's and a finding's is in its key, and a
 * topic one began says so (`by: 'schedule:<id>'`). Its runs posting into a thread somebody else
 * made do not make it the schedule's.
 */
export function automationOf(key: string, told: Pick<ThreadTold, 'started'>): string | null {
  const kind = threadKind(key)
  if (kind === 'run' || kind === 'finding') return threadName(key).split(':')[0] || null
  const by = told.started?.by ?? ''
  return by.startsWith('schedule:') ? by.slice('schedule:'.length) || null : null
}

/** The lines that say a run began or ended: read for work made in a thread alone. */
const RUNS: ReadonlySet<string> = new Set(STOPPED_READS)

/** How soon after a stop a run that begins is the same work going on, swapped rather than stopped. */
const AGAIN_MS = 10_000

/** What a line does to the work made in its thread: made, finished, failed, declined or taken up. */
function jobsMoved(thread: Thread, event: TadeEvent, line: ThreadLine): void {
  const { task } = event
  if (!task) return
  if (event.type === 'conversation_attached') {
    if (text(event.detail.integration) !== 'tade' || thread.jobs.some((one) => one.task === task))
      return
    const { answers } = event.detail
    // One that names no message is the last one's that asked somebody; a task a person filed in a
    // thread was made for no message of it.
    const theirs = line.by === 'you' || text(event.detail.by).startsWith('device ')
    const asked =
      typeof answers === 'number'
        ? answers
        : theirs || text(event.detail.by) === 'you'
          ? null
          : (thread.lines.findLast(
              (one) => (one.by === 'you' || one.by === 'device') && (one.to ?? []).length > 0,
            )?.seq ?? null)
    thread.jobs.push({ task, seq: line.seq, at: line.at, for: asked, ended: null })
    if (thread.jobs.length > THREAD_JOBS_KEPT) thread.jobs.shift()
    return
  }
  const job = thread.jobs.find((one) => one.task === task)
  if (job === undefined) return
  if (event.type === 'task_done') job.ended = { how: 'done', at: line.at }
  else if (event.type === 'failed') job.ended = { how: 'failed', at: line.at }
  else if (event.type === 'proposal_decided')
    job.ended = event.detail.decision === 'leave' ? { how: 'declined', at: line.at } : null
}

/** What a line does to what waits for an answer in its thread: asks, answers, says why not, or asks again. */
function asksMoved(thread: Thread, event: TadeEvent, line: ThreadLine): void {
  const { answers } = event.detail
  if (event.type === 'said' || event.type === 'thread_started') {
    for (const to of line.to ?? []) thread.asks.push({ seq: line.seq, to, at: line.at })
    return
  }
  if (event.type === 'said_back' && line.from !== undefined) {
    noteAnswered(thread, line.from)
    // One that names no line answers everything that one was asked here: an agent's last words.
    const also = Array.isArray(event.detail.also) ? event.detail.also : []
    thread.asks = thread.asks.filter(
      (one) =>
        (one.to !== line.from && one.to !== line.instead) ||
        (typeof answers === 'number' && answers !== one.seq && !also.includes(one.seq)),
    )
    return
  }
  if (event.type === 'thread_trouble' && typeof answers === 'number') {
    const from = text(event.detail.from)
    thread.asks = thread.asks.map((one) =>
      one.seq === answers && (from === '' || one.to === from) ? { ...one, failed: line.says } : one,
    )
    return
  }
  if (event.type === 'thread_retried' && typeof answers === 'number') {
    const to = askedOf(event)
    thread.asks = thread.asks.map((one) =>
      one.seq === answers && (to === null || to.includes(one.to))
        ? { seq: one.seq, to: one.to, at: line.at }
        : one,
    )
  }
}

/** Somebody who answered in a thread, moved to the end: the latest last. */
function noteAnswered(thread: Pick<Thread, 'answered'>, who: string): void {
  thread.answered = [...thread.answered.filter((one) => one !== who), who].slice(
    -THREAD_AGENTS_MOST,
  )
}

/** An agent whose line landed in a thread, named once, first seen first. */
function noteAgent(thread: Thread, task: string): void {
  if (thread.agents.length >= THREAD_AGENTS_MOST || thread.agents.includes(task)) return
  // A chat from before threads is the thread itself, never an agent called from it.
  if (chatNumberOf(task) !== null) return
  thread.agents.push(task)
}

/**
 * Every thread, folded out of the journal's lines in order. Each project open
 * here has its default thread, whether or not anything was said there; a
 * thread with no line and nothing told is not one.
 */
export function threadsFrom(events: readonly TadeEvent[], input: ThreadInput): ThreadFold {
  const folder = new ThreadFolder(input.places, input.schedules)
  for (const event of events) folder.add(event)
  return folder.finish(input)
}

/**
 * Where a thread's title came from (`Thread.titled`): as last renamed; else a
 * topic's by how it was begun — a title that is its first words, or `New
 * thread`, is nobody's choice — and a chat's from before threads its first
 * line; else Tade's, out of its subject.
 */
function titledOf(thread: Pick<Thread, 'kind' | 'chat'>, told: ThreadTold): ThreadTitled {
  if (told.titled) return told.titled
  if (thread.chat) return 'first-words'
  if (thread.kind !== 'topic') return 'tade'
  return told.started && startedNamed(told.started) ? 'person' : 'first-words'
}

/** What a thread is called where nobody named it and its subject said nothing. */
function defaultTitle(thread: Pick<Thread, 'key' | 'kind'>): string {
  const name = threadName(thread.key)
  if (thread.kind === 'task' && chatNumberOf(name) !== null) return chatName(name, '')
  if (thread.kind === 'task') return name.slice(name.indexOf('/') + 1)
  if (thread.kind === 'general') return nobodys(name) ? 'Tade' : name
  return name
}

/**
 * The thread an Inbox item is in (THREADS.md §4): a task's item its task's
 * thread — or the topic or finding the task belongs to — and a question the
 * thread its subject is in. A question about nothing is in no thread: it is the
 * Inbox's alone.
 */
export function waitingThread(
  item: Pick<Waiting, 'key' | 'kind' | 'task' | 'project' | 'asked'>,
  ofTask: (task: string) => ThreadKey,
  ofAsked: (id: string) => ThreadKey | null,
): ThreadKey | null {
  if (item.kind === 'asked' && item.asked)
    return ofAsked(item.asked) ?? (item.task ? ofTask(item.task) : null)
  if (item.task) return ofTask(item.task)
  return null
}

/** An Inbox item with the thread it links to, its home, and the places it is linked into. */
export interface WaitingInThread {
  thread: ThreadKey
  home: PlaceKey
  linkedInto: readonly PlaceKey[]
}

/**
 * Where each Inbox item's card is in the threads, by its key: what the Inbox
 * row's `↳` link says and where *Open in thread* lands. An item in no thread
 * the fold holds (a persona, another machine's) is not in the map.
 */
export function waitingThreads(
  items: readonly Waiting[],
  fold: ThreadFold,
): Map<string, WaitingInThread> {
  const out = new Map<string, WaitingInThread>()
  for (const item of items) {
    const key = waitingThread(item, fold.threadOfTask, fold.threadOfAsked)
    const thread = key ? fold.byKey.get(key) : undefined
    // Only a thread a channel shows: a task nobody filed has its agent's lane, not a thread.
    if (key === null || thread === undefined || thread.channels.length === 0) continue
    out.set(item.key, { thread: key, home: thread.home, linkedInto: thread.linkedInto })
  }
  return out
}

/** One place as the Threads area lists it: a channel, with what is in it. */
export interface PlaceView {
  key: PlaceKey
  /** A channel's name. Material where a person named it. */
  name: string
  /** Always a channel now (channels only); `section` is kept for what an older Server still says. */
  kind: 'section' | 'channel'
  /** The threads shown in it, home or linked, newest first. */
  threads: readonly Thread[]
  /** How many of its threads have words unread: threads, never lines. */
  unread: number
  /** Of those, the ones the person follows: the number a channel wears. The rest only make it bold. */
  unreadFollowed: number
  /** What in it waits on the person: counted by the Inbox, never drawn here as a second count. */
  waiting: number
  muted: boolean
  archived: boolean
  pinned: boolean
  /** The group it belongs to (`PlaceChannel.owner`); absent for Tade's own. */
  owner?: string
  /** A channel's follow rules, as told. */
  follows: readonly { kind: string; projects: readonly string[]; match: string | null }[]
  /** The projects its threads are of, in the order first met: what its list can be filtered by. */
  projects: readonly string[]
}

/** The Threads area, top to bottom: PINNED, then CHANNELS (`#general` first), then Archived. */
export interface ThreadArea {
  /** Pinned threads and channels, from anywhere, in the order pinned. */
  pinned: readonly ({ kind: 'thread'; thread: Thread } | { kind: 'place'; place: PlaceView })[]
  /** The channels, `#general` first; archived ones under `archived`. */
  channels: readonly PlaceView[]
  archived: readonly PlaceView[]
}

/**
 * The area the Threads place draws, out of the fold and the places: channels
 * only, each holding the threads filed into it (`Thread.channels`). A thread
 * no channel holds — a project's own task, finding or check — is not drawn.
 * A muted thread or channel counts nothing unread.
 */
export function threadArea(fold: ThreadFold, places: Places): ThreadArea {
  const byPlace = new Map<string, Thread[]>()
  for (const thread of fold.threads) {
    if (thread.archived) continue
    for (const place of thread.channels) {
      const list = byPlace.get(place) ?? []
      list.push(thread)
      byPlace.set(place, list)
    }
  }
  const pins = new Set(places.pinned)
  const channels = places.channels.map((one): PlaceView => {
    const threads = byPlace.get(one.key) ?? []
    const projects: string[] = []
    for (const thread of threads)
      if (thread.project !== null && !projects.includes(thread.project))
        projects.push(thread.project)
    return {
      key: one.key,
      name: one.name,
      kind: 'channel',
      threads,
      unread: one.muted ? 0 : threads.filter((t) => !t.muted && t.unread > 0).length,
      unreadFollowed: one.muted
        ? 0
        : threads.filter((t) => !t.muted && t.followed && t.unread > 0).length,
      waiting: threads.reduce((sum, t) => sum + t.waiting, 0),
      muted: one.muted,
      archived: one.archived,
      pinned: pins.has(one.key),
      ...(one.owner === null ? {} : { owner: one.owner }),
      follows: one.follows,
      projects,
    }
  })
  const byKey = new Map(channels.map((one) => [one.key, one]))
  const pinned: ThreadArea['pinned'][number][] = []
  for (const key of places.pinned) {
    const place = byKey.get(key as PlaceKey)
    if (place) pinned.push({ kind: 'place', place })
    const thread = fold.byKey.get(key)
    if (thread && !thread.archived) pinned.push({ kind: 'thread', thread })
  }
  return {
    pinned,
    channels: channels.filter((one) => !one.archived),
    archived: channels.filter((one) => one.archived),
  }
}
