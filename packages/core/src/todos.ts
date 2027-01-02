import type { TadeEvent } from './events.ts'
import { GATE_READS } from './gate.ts'
import { type KeptWork, keptOf } from './kept.ts'
import { foldOf } from './lines-index.ts'
import { taskOrigin } from './model.ts'
import { AGENT_STARTS, agentStarted } from './queue.ts'
import { THEIR_WORDS_TYPES, theirWords } from './reach.ts'
import { HELD_ON } from './stopped.ts'
import { TADE } from './tade-id.ts'

// The to-do list: one item for every instruction of the person's that started work, what came
// of each, and what they put on it for themselves.
//
// Somebody asks for something important, then ten more things, and an hour
// later cannot say what the important one was or whether it ever finished.
// This answers that, and it is **a fold over the journal, never a list kept
// beside it**: a task says the words it was asked in (`task_created`), the
// person's own lines say when they said them (`theirWords`), and every stage
// after is a line Tade already writes.
//
// **One item is one instruction, never one agent.** An instruction is one
// message plus the words taken out of it: four agents started from one sentence
// are one item, two requests in one message are two, and the same words said on
// another day are another message, so they are never merged. A task says which
// item it is for as it is made (`task_created`'s `todo`); one from before that
// is matched to the message it came from, and where none is found only the same
// words in the same `effort` are taken for one instruction.
//
// **Work an agent started is not the person's instruction.** It is followed
// back through `by: agent:<task>` to the one it came from and folded under it
// (`followUps`), uncounted; one that leads back to nothing they said is an item
// of its own, of kind `agents`.
//
// **The person's tick is the one thing that completes an item**
// (`todo_confirmed`): nothing Tade sees can say the work is what they wanted, so
// nothing here infers it — not a merge, not a green check, not an agent saying it
// finished. Finished work started again, or another agent started for it, takes
// the tick back; one that was still working when they ticked does not.
//
// **Work taken away before anything came of it is still asked for.** It stays
// open, said as removed and not built, until it is ticked — but a task that went
// before its agent ever ran keeps nothing open once another of the item's was built.
//
// What they add for themselves needs no agent (`todo_added`, `todo_changed`), and
// anything on the list may be left until a time (`until`).
//
// Pure: events in, items out.

/** Every kind of line the list is folded from: read these, or the answer is short. */
export const TODO_READS = [
  'task_created',
  ...AGENT_STARTS,
  // Whether one opened again is at work again, or was only opened.
  'turn_started',
  'run_exited',
  // An agent nobody was there to see end: its project is closed, or it was closed by itself.
  'lane_exited',
  'agent_closed',
  'task_done',
  'task_removed',
  'kept_work',
  'check_ran',
  'review_settled',
  'todo_confirmed',
  'todo_added',
  'todo_changed',
  // A finish a gate holds is no finish yet (`afterGates`, which the callers hand these through).
  ...GATE_READS.filter((type) => type.startsWith('gate_')),
  ...THEIR_WORDS_TYPES,
] as const

/** What says which instruction a task is for (`todoFor`), without what became of any of them. */
export const TODO_MATCH_READS = ['task_created', 'todo_added', ...THEIR_WORDS_TYPES] as const

/** What the Inbox needs to say what came back (`remindersIn`). */
export const REMINDER_READS = ['todo_added', 'todo_changed', 'todo_confirmed'] as const

/** What the person added themselves is named with this; every other item by its first task. */
export const OWN_TODO = 'todo:'
/** The most one of their own may say. */
export const TODO_MOST = 4_000

/** Records of something done on the spot (`TaskKind`): no agent works on one, so nobody reviews it. */
const NO_AGENT: ReadonlySet<unknown> = new Set(['operate', 'answer'])

/**
 * How far a piece of work has got, by what Tade saw. Confirmation is beside it, never one of
 * these. `stopped` is an agent that ended without saying it was done, and nothing merged.
 */
export type TodoStage = 'asked' | 'working' | 'stopped' | 'finished' | 'removed'

/** One task's share of an item. */
export interface TodoWork {
  /** The task it is: `<project>/<name>`. */
  task: string
  project: string
  /** What was asked, verbatim; empty where the line said nothing. */
  asked: string
  /** Who asked: `you`, `orchestrator`, `agent:<task>`, `extension:<name>`… as `task_created` said. */
  by: string
  /** When it was asked (ISO). */
  at: string
  stage: TodoStage
  /**
   * When it last finished, who said so and what they said, as `task_done` has it; null before.
   * Kept while its agent works again: `stage` says whether it is finished now.
   */
  finished: { at: string; by: string; summary: string } | null
  /**
   * What its checks say, by each check's latest run: `failed` where any is red,
   * `passed` where every one passed, null where none has run — never passed.
   */
  tested: 'passed' | 'failed' | null
  /** Its review, as its forge said: merged or closed, and where; null where none settled. */
  reviewed: { state: string; url: string } | null
  /** What removing it kept because main did not have it, until it is brought back or main has it. */
  kept?: KeptWork
  /** Something came of it: it was once finished, or its review merged. Never taken back. */
  built: boolean
  /** No agent ever started on it. */
  neverRan?: true
}

export interface Todo {
  /** What a tick names: the first task made for it, or `todo:<id>` for what they added. */
  id: string
  /** `asked` is their instruction, `yours` what they added, `agents` what nobody asked for. */
  kind: 'asked' | 'yours' | 'agents'
  /** The instruction, verbatim, with whatever they wrote under its first line; empty where nothing said it. */
  asked: string
  by: string
  /** When it was said, or added (ISO). */
  at: string
  /** The whole message it was taken from, where the journal has it. */
  said: { at: string; words: string } | null
  /** Its project, or empty for one of theirs about none. */
  project: string
  /** Every project its work is in. */
  projects: string[]
  /** Whose list one about no project is on, where there are several orchestrators. */
  with?: string
  work: TodoWork[]
  /** What agents started out of it, which nobody asked for. */
  followUps: TodoWork[]
  /** Left until then (ms): out of the way before it, at the top after. */
  until: number | null
  /** The person's tick, and when; null where they have not, or it was taken back. */
  confirmed: { at: string; by: string } | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const plain = (words: string): string => words.toLowerCase().replace(/\s+/g, ' ').trim()

/** An instruction while it is put together: what its tasks and ticks are filed under. */
interface Group extends Todo {
  /** Their tick on the whole of it, and the tasks still at work when they gave it. */
  carried: Set<string>
}

/** Each instruction, by every name it goes by: its own id and each task made for it. */
function groupsIn(events: readonly TadeEvent[]): {
  groups: Set<Group>
  of: Map<string, Group>
  birth: Map<string, TadeEvent>
} {
  const groups = new Set<Group>()
  const of = new Map<string, Group>()
  const birth = new Map<string, TadeEvent>()
  const messages: { seq: number; at: string; words: string; plain: string }[] = []
  /** The untold: an instruction by its message, or its effort, and its words. */
  const same = new Map<string, Group>()
  const started = new Set(
    events.filter((one) => one.type === 'run_started').map((one) => one.task ?? ''),
  )
  const make = (over: Pick<Group, 'id' | 'kind' | 'asked' | 'by' | 'at'> & Partial<Group>) => {
    const group: Group = {
      said: null,
      project: '',
      projects: [],
      work: [],
      followUps: [],
      until: null,
      confirmed: null,
      carried: new Set(),
      ...over,
    }
    groups.add(group)
    of.set(group.id, group)
    return group
  }
  const followed: TadeEvent[] = []
  for (const event of events) {
    const { detail } = event
    if (event.type === 'todo_added') {
      const id = text(detail.todo)
      if (!id || of.has(id)) continue
      make({
        id,
        kind: 'yours',
        asked: text(detail.words),
        by: text(detail.by) || 'you',
        at: event.ts,
        project: text(detail.project),
        until: untilOf(detail.until),
        ...(text(detail.with) ? { with: text(detail.with) } : {}),
      })
      continue
    }
    if (event.type !== 'task_created') {
      const { said, pressed } = theirWords([event])
      for (const words of [...said, ...pressed])
        messages.push({ seq: event.seq, at: event.ts, words, plain: plain(words) })
      continue
    }
    const task = event.task
    if (!task || NO_AGENT.has(detail.kind)) continue
    // A proposal (`proposed`) is work a schedule or a watch *would* start: an item once it runs.
    if (detail.proposed === true && !started.has(task)) continue
    birth.set(task, event)
    const by = text(detail.by) || 'you'
    const origin = taskOrigin(by)
    if (origin.kind !== 'you' && origin.kind !== 'orchestrator') {
      followed.push(event)
      continue
    }
    const asked = text(detail.intent_spoken)
    const words = plain(asked)
    const told = text(detail.todo)
    const from =
      words === '' ? undefined : messages.findLast((message) => message.plain.includes(words))
    const effort = text(detail.effort)
    const key =
      words === ''
        ? null
        : from !== undefined
          ? `m${from.seq} ${words}`
          : effort && origin.kind === 'orchestrator'
            ? `e${effort} ${words}`
            : null
    const named = aboutTodo(asked) ?? aboutTodo(from?.words ?? '')
    const group =
      (told ? of.get(told) : undefined) ??
      (named === null ? undefined : of.get(named)) ??
      (key === null ? undefined : same.get(key)) ??
      make({
        id: told || task,
        kind: 'asked',
        asked,
        by,
        at: from?.at ?? event.ts,
        said: from === undefined ? null : { at: from.at, words: from.words },
      })
    if (key !== null && !same.has(key)) same.set(key, group)
    of.set(task, group)
  }
  // What an agent started, followed back to the instruction it came out of.
  for (const event of followed) {
    const task = event.task ?? ''
    const seen = new Set([task])
    let up = text(event.detail.by)
    let root: Group | undefined
    for (;;) {
      const origin = taskOrigin(up)
      if (origin.kind !== 'agent' || seen.has(origin.name)) break
      seen.add(origin.name)
      root = of.get(origin.name)
      if (root !== undefined) break
      up = text(birth.get(origin.name)?.detail.by)
    }
    if (root === undefined)
      make({
        id: task,
        kind: 'agents',
        asked: text(event.detail.intent_spoken),
        by: text(event.detail.by),
        at: event.ts,
      })
    else of.set(task, root)
  }
  return { groups, of, birth }
}

/**
 * How a message says which item it is about, where it was begun from one (Ask for a change, Give
 * it to Tade): the work it starts is for that item, rather than for one of its own.
 */
export const todoNamed = (id: string): string => `(to-do ${id})`
const aboutTodo = (words: string): string | null => /\(to-do ([^\s()]+)\)/.exec(words)?.[1] ?? null

const untilOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/**
 * The item a task about to be made is for, as `task_created`'s `todo` keeps it: the one its
 * words were already taken for, or itself. Null for work nobody instructed.
 */
export function todoFor(
  events: readonly TadeEvent[],
  made: { task: string; intent: string; by?: string; effort?: string; at: string },
): string | null {
  const origin = taskOrigin(made.by)
  if (origin.kind !== 'you' && origin.kind !== 'orchestrator') return null
  const line = {
    seq: Number.MAX_SAFE_INTEGER,
    ts: made.at,
    type: 'task_created',
    task: made.task,
    detail: {
      intent_spoken: made.intent,
      ...(made.by ? { by: made.by } : {}),
      ...(made.effort ? { effort: made.effort } : {}),
    },
  } as unknown as TadeEvent
  return groupsIn([...events, line]).of.get(made.task)?.id ?? null
}

/** Whether every project a to-do is about is closed. One about no project is never out of the way. */
export function todoOutOfWay(
  item: Pick<Todo, 'projects'>,
  openProjects: ReadonlySet<string>,
): boolean {
  return item.projects.length > 0 && item.projects.every((project) => !openProjects.has(project))
}

/**
 * The open-project set a reader has, or null where it has no such list. An older embedder that
 * hands only a non-empty config is taken to have that open list; an empty config without existence
 * metadata is unknown, not a statement that every project closed.
 */
export function openProjectsOf(
  projects: Readonly<Record<string, unknown>>,
  exists?: boolean,
): ReadonlySet<string> | null {
  if (exists === false || (exists === undefined && Object.keys(projects).length === 0)) return null
  return new Set(Object.keys(projects))
}

/**
 * The items an aggregate list shows. `null` or `undefined` means the reader has no list of open
 * projects, and keeps the old answer; an empty set is a real list, with every project closed.
 */
export function todosVisible<T extends Pick<Todo, 'projects'>>(
  items: readonly T[],
  openProjects?: ReadonlySet<string> | null,
): T[] {
  return openProjects == null
    ? [...items]
    : items.filter((item) => !todoOutOfWay(item, openProjects))
}

/** The few plain words a list says where closed-project items were left out; never a nought. */
export function todosLeftOutSaid(leftOut: number): string {
  return leftOut > 0
    ? `${leftOut} to-do${leftOut === 1 ? '' : 's'} left out in closed projects`
    : ''
}

/** The to-do list, newest first, less what every one of whose projects is closed. */
export function todosFrom(
  events: readonly TadeEvent[],
  openProjects?: ReadonlySet<string> | null,
): Todo[] {
  const { groups, of, birth } = groupsIn(events)
  const works = new Map<string, TodoWork>()
  /** Ticks from when every task was a row of its own: an item is ticked by them once all are. */
  const rows = new Map<string, { at: string; by: string }>()
  const checks = new Map<string, Map<string, string>>()
  /** Finished, and its agent opened again with nothing said to it: at work once a turn begins. */
  const opened = new Set<string>()
  for (const event of events) {
    // A check an agent ran in a shared checkout is written with no task, and
    // says whose it was in `by` (as `evaluationsFrom` reads it).
    const by = text(event.detail.by)
    const task = event.task ?? (event.type === 'check_ran' && by.includes('/') ? by : null)
    if (event.type === 'todo_changed' || event.type === 'todo_confirmed') {
      const told = text(event.detail.todo)
      const group = of.get(told || (task ?? ''))
      if (group === undefined) continue
      if (event.type === 'todo_changed') {
        if (group.kind === 'yours' && text(event.detail.words))
          group.asked = text(event.detail.words)
        if (event.detail.until !== undefined) group.until = untilOf(event.detail.until)
        continue
      }
      const tick = event.detail.confirmed === false ? null : { at: event.ts, by: by || 'you' }
      if (!told) {
        // One row's, from before an item was an instruction.
        if (tick) rows.set(task ?? '', tick)
        else rows.delete(task ?? '')
        continue
      }
      group.confirmed = tick
      if (tick === null) for (const work of group.work) rows.delete(work.task)
      else group.until = null
      group.carried = new Set(
        group.work.filter((work) => work.stage === 'working').map((work) => work.task),
      )
      continue
    }
    if (!task) continue
    const group = of.get(task)
    if (event.type === 'task_created') {
      // A name is never used twice, so a second creation is a journal from
      // before that rule: the newer one is the work.
      if (group === undefined || birth.get(task) !== event) continue
      const origin = taskOrigin(by)
      const work: TodoWork = {
        task,
        project: task.split('/')[0] ?? task,
        asked: text(event.detail.intent_spoken),
        by: by || 'you',
        at: event.ts,
        stage: 'asked',
        finished: null,
        tested: null,
        reviewed: null,
        built: false,
        neverRan: true,
      }
      works.set(task, work)
      const theirs = origin.kind === 'you' || origin.kind === 'orchestrator'
      if (theirs || group.id === task) {
        group.work.push(work)
        // More was started for it, so what was ticked is not all there is.
        group.confirmed = null
      } else group.followUps.push(work)
      continue
    }
    const work = works.get(task)
    if (!work || !group) continue
    if (agentStarted(event)) delete work.neverRan
    switch (event.type) {
      case 'run_started':
      case 'turn_started':
        // A turn says something only of one that was opened again, or read as stopped: it is live.
        if (event.type === 'turn_started' && !opened.has(task) && work.stage !== 'stopped') break
        // What was confirmed is not what is there any more — but one still at
        // work as they ticked was known to be, and carries on.
        rows.delete(task)
        if (group.work.includes(work) && !group.carried.has(task)) group.confirmed = null
        if (
          event.type === 'run_started' &&
          event.detail.told !== true &&
          work.stage === 'finished' &&
          work.finished !== null
        ) {
          opened.add(task)
          break
        }
        opened.delete(task)
        if (work.stage !== 'removed') work.stage = 'working'
        break
      case 'lane_exited':
        // Only its agent's lane, found gone as a window opened. One a window saw end says no
        // `reason`, and may be a view alone: where its agent ended too, `run_exited` says so.
        if (event.lane !== `${task}/agent` || !text(event.detail.reason)) break
        if (event.detail.reason === HELD_ON) break
        ended(work)
        break
      case 'agent_closed':
      case 'run_exited':
        ended(work)
        break
      case 'task_done':
        if (work.stage !== 'removed') work.stage = 'finished'
        work.finished = { at: event.ts, by: by || 'unknown', summary: text(event.detail.summary) }
        work.built = true
        opened.delete(task)
        group.carried.delete(task)
        break
      case 'task_removed':
        work.stage = 'removed'
        keep(work, event)
        break
      case 'kept_work':
        keep(work, event)
        break
      case 'check_ran': {
        const runs = checks.get(task) ?? new Map<string, string>()
        checks.set(task, runs)
        runs.set(text(event.detail.check) || 'unknown', text(event.detail.state))
        work.tested = testedOf(runs)
        break
      }
      case 'review_settled':
        work.reviewed = { state: text(event.detail.state), url: text(event.detail.url) }
        // Merged is landed, whether or not its agent ever said so.
        if (merged(work)) {
          work.built = true
          if (work.stage !== 'removed') work.stage = 'finished'
        }
        break
      default:
        break
    }
  }
  const items = [...groups]
    .map(({ carried: _, ...todo }): Todo => {
      const projects = [
        ...new Set([todo.project, ...todo.work.map((work) => work.project)].filter(Boolean)),
      ]
      const ticks = todo.work.map((work) => rows.get(work.task))
      const last = ticks.reduce((a, b) => (a && b && a.at > b.at ? a : b), ticks[0])
      const every = ticks.length > 0 && ticks.every((tick) => tick !== undefined)
      return {
        ...todo,
        project: projects[0] ?? '',
        projects,
        confirmed: todo.confirmed ?? (every && last ? last : null),
      }
    })
    .filter((todo) => todo.kind === 'yours' || todo.work.length > 0)
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  return todosVisible(items, openProjects)
}

/** What a line says is kept of a removed piece of work now: something, or nothing any more. */
function keep(work: TodoWork, event: TadeEvent): void {
  const kept = keptOf(event.detail)
  if (kept === null) delete work.kept
  else work.kept = kept
}

/** The pieces of it whose removal kept work that can be brought back, the latest first. */
export const todoKept = (item: Todo): TodoWork[] =>
  [...item.work, ...item.followUps].filter((work) => work.kept !== undefined).reverse()

const merged = (work: TodoWork): boolean => work.reviewed?.state === 'merged'

/** Its agent ended. One woken after its review merged left the work where it was. */
function ended(work: TodoWork): void {
  if (work.stage === 'working') work.stage = merged(work) ? 'finished' : 'stopped'
}

/** What a task's checks say by each one's latest run. */
function testedOf(runs: ReadonlyMap<string, string>): TodoWork['tested'] {
  const states = [...runs.values()]
  if (states.some((state) => state === 'failed' || state === 'timed out')) return 'failed'
  return states.some((state) => state === 'passed') ? 'passed' : null
}

/** Its agent is actually at work. One only asked for is waiting to start, not Working. */
export const todoWorking = (work: TodoWork): boolean => work.stage === 'working'

/** The agents at work on what was asked for: what a tick now would be ahead of. */
export const todoAtWork = (item: Todo): TodoWork[] =>
  item.work.filter((work) => work.stage === 'working')

/**
 * Still somebody's to look at: not ticked, their own, and not all taken away once something had
 * come of it. One taken away before it ever ran is no reason where another of them was built.
 */
export function todoOpen(item: Todo): boolean {
  if (item.confirmed !== null || item.kind === 'agents') return false
  const built = item.work.some((work) => work.built)
  return (
    item.work.length === 0 ||
    item.work.some((work) => work.stage !== 'removed' || !(work.built || (built && work.neverRan)))
  )
}

/** The parts of the list, in the order they are read down. */
export const TODO_PARTS = [
  { id: 'look', label: 'For you to look at' },
  { id: 'working', label: 'Working' },
  { id: 'yours', label: 'Yours' },
  { id: 'later', label: 'Later' },
  { id: 'agents', label: 'Started by agents' },
  { id: 'done', label: 'Done' },
] as const
export type TodoPart = (typeof TODO_PARTS)[number]['id']

/** Its time came: at the top of the list, and in the Inbox. */
export const todoDue = (item: Todo, now: number): boolean =>
  todoOpen(item) && item.until !== null && item.until <= now

/** Which part of the list it is in now. */
export function todoPart(item: Todo, now: number): TodoPart {
  if (item.kind === 'agents') return item.confirmed === null ? 'agents' : 'done'
  if (!todoOpen(item)) return 'done'
  if (item.until !== null) return item.until <= now ? 'look' : 'later'
  if (item.work.length === 0) return 'yours'
  return item.work.some(todoWorking) ? 'working' : 'look'
}

/** The list as it is read down: part by part, what came due first, each otherwise as it was. */
export function todosInOrder(items: readonly Todo[], now: number): Todo[] {
  const rank = (item: Todo) =>
    TODO_PARTS.findIndex((part) => part.id === todoPart(item, now)) * 2 +
    (todoDue(item, now) ? 0 : 1)
  return [...items].sort((a, b) => rank(a) - rank(b))
}

/**
 * The items with work in these projects; every item where `projects` is null. One about no
 * project is on `whose` list alone, which is Tade's where the item names nobody.
 */
export function todosIn(
  items: readonly Todo[],
  projects: ReadonlySet<string> | null,
  whose?: string,
): Todo[] {
  if (projects === null) return [...items]
  return items.filter((item) =>
    item.projects.length === 0
      ? whose !== undefined && (item.with ?? TADE) === whose
      : item.projects.some((project) => projects.has(project)),
  )
}

/** What it is in one line: the first line of what was asked, or its task's name. */
export function todoTitle(item: Pick<Todo, 'asked' | 'id'>): string {
  const first = item.asked.split('\n').find((line) => line.trim() !== '')
  return first?.trim() || item.id.split('/').slice(1).join('/') || item.id
}

/** Who asked, in a word: `you`, `orchestrator`, or the kind and name that made it. */
export function todoAskedBy(item: Pick<Todo, 'by'>): string {
  const origin = taskOrigin(item.by)
  return origin.kind === 'you' || origin.kind === 'orchestrator'
    ? origin.kind
    : `${origin.kind} ${origin.name}`
}

/**
 * Where one piece of work stands, as words in order: how far it got, then what its checks and
 * its review said. Only what is so is said — nothing is a stage it has not reached.
 */
export function workMarks(work: TodoWork): string[] {
  const marks: string[] = [work.stage === 'asked' ? 'waiting to start' : work.stage]
  if (work.stage === 'removed' && !work.built) marks.push('not built')
  if (work.kept) marks.push('work kept')
  if (work.tested) marks.push(work.tested === 'passed' ? 'tested' : 'checks red')
  if (work.reviewed) marks.push(work.reviewed.state === 'merged' ? 'merged' : 'review closed')
  return marks
}

/** Where an item stands, in words: its one task's own, or how many of several finished. */
export function todoMarks(item: Todo): string[] {
  const [only] = item.work
  const marks: string[] = []
  if (only === undefined) marks.push(item.until === null ? 'yours' : 'reminder')
  else if (item.work.length === 1) marks.push(...workMarks(only))
  else {
    const done = item.work.filter((work) => work.stage === 'finished' || work.built).length
    marks.push(`${done} of ${item.work.length} finished`)
    const stopped = item.work.filter((work) => work.stage === 'stopped').length
    if (stopped > 0) marks.push(`${stopped} stopped`)
    const waiting = item.work.filter((work) => work.stage === 'asked').length
    if (waiting > 0) marks.push(`${waiting} waiting to start`)
    if (item.work.some((work) => work.tested === 'failed')) marks.push('checks red')
    if (item.work.some((work) => work.kept)) marks.push('work kept')
  }
  // The person's own line, and none of it kept: worth saying, never worth guessing about.
  if (item.kind === 'asked' && item.said === null && taskOrigin(item.by).kind === 'orchestrator')
    marks.push('message not found')
  if (item.confirmed) marks.push('confirmed')
  return marks
}

/** Something left until a time, as the Inbox reads it. */
export interface Reminder {
  /** The item it is (`Todo.id`). */
  id: string
  words: string
  project: string
  until: number
  with?: string
}

/**
 * Everything left until a time and not ticked, out of the lines that say so alone
 * (`REMINDER_READS`): each carries its item's words, so nothing else has to be read.
 */
export function remindersIn(events: readonly TadeEvent[]): Reminder[] {
  return [...remindersHeld(events).values()].flatMap((one) =>
    one.until === null ? [] : [{ ...one, until: one.until }],
  )
}

const remindersHeld = foldOf(
  () => new Map<string, Omit<Reminder, 'until'> & { until: number | null }>(),
  (out, event) => {
    if (
      event.type !== 'todo_added' &&
      event.type !== 'todo_changed' &&
      event.type !== 'todo_confirmed'
    )
      return
    const { detail } = event
    const id = text(detail.todo)
    if (!id) return
    const was = out.get(id)
    if (event.type === 'todo_confirmed') {
      if (was && detail.confirmed !== false) out.set(id, { ...was, until: null })
      return
    }
    const whose = text(detail.with) || was?.with
    out.set(id, {
      id,
      words: text(detail.words) || was?.words || id,
      project: text(detail.project) || was?.project || '',
      until: detail.until === undefined ? (was?.until ?? null) : untilOf(detail.until),
      ...(whose ? { with: whose } : {}),
    })
  },
)
