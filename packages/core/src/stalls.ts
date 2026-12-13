import type { EventInput } from './event-input.ts'
import type { TadeEvent } from './events.ts'
import { linesTyped, ownOf } from './lines-index.ts'
import type { DoneRule } from './model.ts'
import type { PushMode } from './project.ts'
import { joined, type Queued, type QueueFacts, queueStanding } from './queue.ts'

// Work that has stopped moving, and nobody was told.
//
// A Tade Server sat sixteen hours with nothing started: two agents at their
// prompts holding both of a project's slots — one had asked a question, one
// was done by every measure but its rule, `settled`, which a project that
// never pushes can never meet — twelve queued tasks waiting on a parked one,
// and some thirty-five commits of finished work on branches no remote had.
// Every one of those was a fact Tade held, and none of them was said.
//
// So this looks for the four shapes of it, as a query: facts and `now` in,
// findings out, each with the tasks it is about and a sentence somebody can
// act on. Pure, like `deriveState`: no I/O, no clock, no async. The window
// gathers the facts (`app/src/wire/stalls.ts`), writes each finding once as a
// `stall_found` line, and the line is what tells the orchestrator — here, and
// on the person's own machine where this is a server they link to.
//
// **Said once per occurrence, out of the journal** (`stallsToTell`), the way a
// conflict forecast is: a finding is told when it is first found, not again
// while it stands, and written down as gone when it stops — so the next time
// it appears it is news again. A finding nobody could look for is neither
// told nor said to have gone (`Stalls.unlooked`, `Stalls.unread`).

/** The kinds of stall, each its own question. */
export const STALL_KINDS = [
  /** Queued work, and nothing in its project started or finished for `QUIET_QUEUE_MS`. */
  'queue_stalled',
  /** Every slot `max_parallel` allows held by agents off their turn for `SLOTS_IDLE_MS`, with work ready. */
  'slots_held_idle',
  /** Queued work waiting, directly or through others, on a task that can never finish where it is. */
  'waits_never_end',
  /** A finished task's branch with commits on no remote, `UNPUSHED_MS` after it finished. */
  'work_unpushed',
] as const
export type StallKind = (typeof STALL_KINDS)[number]

const HOUR = 3_600_000

/**
 * How long a project's queue may go with nothing started or finished before
 * it is said. Four hours: longer than any one agent's turn has run here, so a
 * queue waiting on a long turn is not called stuck, and short enough that an
 * evening's stall is found the same evening rather than the next morning.
 */
export const QUIET_QUEUE_MS = 4 * HOUR

/**
 * How long every slot may be held by agents off their turn, with work ready,
 * before it is said. An hour: an agent that asked a question is answered in
 * minutes when somebody is there, and in an hour nobody has been.
 */
export const SLOTS_IDLE_MS = HOUR

/**
 * How long finished work may sit on a branch no remote has before it is said.
 * A day: a person who pushes at the end of a day is never told, and work that
 * exists only on one disk for longer than that is a disk away from gone.
 */
export const UNPUSHED_MS = 24 * HOUR

/** The most tasks named in one sentence; the rest are counted. */
const NAMED = 6

/** One finding: what kind, where, which tasks, and what somebody can do about it. */
export interface Stall {
  kind: StallKind
  /** What makes it the same finding from one look to the next: never its words, which carry a count. */
  key: string
  project: string
  /** The tasks it is about, the one it is written on first. */
  tasks: readonly string[]
  /** The sentence a person can act on. */
  says: string
}

/** A finished task's branch, as git answered for it (`git rev-list --count <branch> --not --remotes`). */
export interface UnpushedBranch {
  project: string
  branch: string
  /** Commits on it no remote has; null where git could not say, which is not none. */
  commits: number | null
  /** The finished tasks whose work is on it. */
  tasks: readonly string[]
  /** The project's push mode, as `pushFor` resolves it: said, so the person sees why. */
  push: PushMode
}

/** Everything the four questions read. */
export interface StallFacts {
  /** Queued work, as the queue holds it. */
  queued: readonly Queued[]
  /** What the queue's rules read: each task's state, what finished, the journal. */
  queue: QueueFacts
  /** Each project's `max_parallel`, where it says one. */
  limits: ReadonlyMap<string, number>
  /** The tasks whose agents count against `max_parallel` now (`atOnceIn` reads the same list). */
  running: readonly string[]
  /** Each task's turn as the journal last said, and when it last went quiet (`CloseFacts`). */
  turns: ReadonlyMap<string, { turn: string; quietSince: number }>
  /** Each task's done rule, and whether where it runs never pushes (`pushFor`). */
  rules: ReadonlyMap<string, { done: DoneRule; push: PushMode }>
  /** When each task was made, in ms. */
  created: ReadonlyMap<string, number>
  /** The finished tasks' branches as git last answered; absent where nobody has looked. */
  unpushed?: readonly UnpushedBranch[]
}

/** What one look found, and what it could not look at. */
export interface Stalls {
  found: Stall[]
  /** Kinds nobody could look for this time: none of them is said to have gone. */
  unlooked: StallKind[]
  /** Findings git could not answer for, by key: neither found nor gone. */
  unread: string[]
}

/** What counts as something happening in a project's queue: a start, or a finish. */
const MOVES = ['queue_started', 'run_started', 'box_started', 'box_reopened'] as const

const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

/** Tasks named, the first few and then how many more. */
function named(tasks: readonly string[]): string {
  if (tasks.length <= NAMED) return joined([...tasks])
  return `${tasks.slice(0, NAMED).join(', ')} and ${tasks.length - NAMED} more`
}

/** A stretch of time, in the words a person says it in. */
export function stallFor(ms: number): string {
  const hours = Math.floor(ms / HOUR)
  if (hours >= 48) return `${Math.floor(hours / 24)} days`
  if (hours >= 2) return `${hours} hours`
  if (hours === 1) return 'an hour'
  return `${Math.max(1, Math.floor(ms / 60_000))} minutes`
}

/** Every stall the facts show now. */
export function stallsOf(facts: StallFacts, now: number): Stalls {
  const queue: QueueFacts = { ...facts.queue, now }
  const states = new Map(facts.queued.map((item) => [item.task, queueStanding(item, queue)]))
  const found = [
    ...queueStalled(facts, queue, states, now),
    ...slotsHeldIdle(facts, states, now),
    ...waitsNeverEnd(facts, queue, states),
  ]
  const unread: string[] = []
  for (const branch of facts.unpushed ?? []) {
    const stall = workUnpushed(branch, queue, now)
    if (stall === 'unread') unread.push(unpushedKey(branch))
    else if (stall) found.push(stall)
  }
  return { found, unlooked: facts.unpushed ? [] : ['work_unpushed'], unread }
}

type Standing = ReadonlyMap<string, ReturnType<typeof queueStanding>>

/** Queued work in each project, and nothing started or finished there for `QUIET_QUEUE_MS`. */
function queueStalled(
  facts: StallFacts,
  queue: QueueFacts,
  states: Standing,
  now: number,
): Stall[] {
  const last = new Map<string, number>()
  const moved = (task: string | null, at: number) => {
    if (!task || !Number.isFinite(at)) return
    const project = projectOf(task)
    last.set(project, Math.max(last.get(project) ?? Number.NEGATIVE_INFINITY, at))
  }
  const events = ownOf(queue.events)
  for (const type of MOVES)
    for (const line of linesTyped(events, type)) moved(line.task, Date.parse(line.ts))
  for (const [task, done] of queue.finished) moved(task, Date.parse(done.at))
  // A turn ending is an agent at work: a queue behind agents still taking
  // turns is waiting on them, not stuck.
  for (const [task, turn] of facts.turns) moved(task, turn.quietSince || Number.NaN)
  const waiting = new Map<string, Queued[]>()
  for (const item of facts.queued) {
    const kind = states.get(item.task)?.kind
    if (kind !== 'ready' && kind !== 'waiting') continue
    waiting.set(item.project, [...(waiting.get(item.project) ?? []), item])
  }
  const out: Stall[] = []
  for (const [project, items] of waiting) {
    // Quiet since the last thing that moved, or since the oldest of this work
    // was made — work queued an hour ago has not waited four.
    const made = items
      .map((item) => facts.created.get(item.task) ?? Number.NaN)
      .filter(Number.isFinite)
    const oldest = made.length > 0 ? Math.min(...made) : Number.NEGATIVE_INFINITY
    const since = Math.max(last.get(project) ?? Number.NEGATIVE_INFINITY, oldest)
    // Nothing to measure from is not a queue quiet for ever: it is unknown.
    if (!Number.isFinite(since) || now - since <= QUIET_QUEUE_MS) continue
    const each = items.map((item) => {
      const state = states.get(item.task)
      return state?.kind === 'waiting'
        ? `${item.task} waits on ${joined(state.on)}`
        : `${item.task} is ready to start`
    })
    const tasks = items.map((item) => item.task)
    const shown =
      each.length <= NAMED
        ? joined(each)
        : `${each.slice(0, NAMED).join('; ')} and ${each.length - NAMED} more`
    out.push({
      kind: 'queue_stalled',
      key: `queue_stalled:${project}`,
      project,
      tasks,
      says: `Nothing has started or finished in ${project} for ${stallFor(now - since)}, and ${tasks.length} queued task${tasks.length === 1 ? '' : 's'} still wait${tasks.length === 1 ? 's' : ''}: ${shown}. Look at what holds them (tade_queue) and tell the person what would move them.`,
    })
  }
  return out
}

/** Every slot `max_parallel` allows held by agents off their turn, while work is ready. */
function slotsHeldIdle(facts: StallFacts, states: Standing, now: number): Stall[] {
  const out: Stall[] = []
  for (const [project, limit] of facts.limits) {
    if (limit <= 0) continue
    const holding = [...new Set(facts.running)].filter(
      (task) => projectOf(task) === project && !facts.queue.finished.has(task),
    )
    if (holding.length < limit) continue
    // Off its turn — it ended one and has not begun another — for long enough.
    // A turn the journal cannot place is not idle: unknown is never nought.
    const idle = holding.filter((task) => {
      const turn = facts.turns.get(task)
      return turn?.turn === 'idle' && now - turn.quietSince > SLOTS_IDLE_MS
    })
    if (idle.length < holding.length) continue
    const ready = facts.queued
      .filter((item) => item.project === project && states.get(item.task)?.kind === 'ready')
      .map((item) => item.task)
    if (ready.length === 0) continue
    const quiet = Math.min(...idle.map((task) => facts.turns.get(task)?.quietSince ?? now))
    out.push({
      kind: 'slots_held_idle',
      key: `slots_held_idle:${project}`,
      project,
      tasks: [...idle.sort(), ...ready],
      says: `Every one of ${project}'s ${limit} slot${limit === 1 ? '' : 's'} (max_parallel ${limit}) is held by an agent that ended its turn and is waiting on somebody — ${named(idle)}, the longest for ${stallFor(now - quiet)} — while ${named(ready)} ${ready.length === 1 ? 'is' : 'are'} ready to start. An agent counts until it is marked done or stopped: answer what it asked, mark it done if it is (tade_done), or stop one to free its slot.`,
    })
  }
  return out
}

/** Why a task can never finish where it is, or null where it can. */
function neverEnds(task: string, facts: StallFacts, queue: QueueFacts): string | null {
  if (queue.finished.has(task)) return null
  const parked =
    queue.tasks.get(task)?.state === 'parked' ||
    facts.queued.some((item) => item.task === task && item.parked)
  if (parked) return 'which is parked'
  const rule = facts.rules.get(task)
  if (rule?.done === 'settled' && rule.push === 'never') {
    return `which finishes only when its review is merged or closed (done: settled), but ${projectOf(task)} never pushes (push: never), so no review can be opened and its rule can never be met`
  }
  return null
}

/**
 * Queued work waiting, directly or through other queued work, on a task that
 * can never finish — less what the queue already holds on that task. A piece
 * waiting directly on a parked one is held (`troubleWith`), and its
 * `queue_held` is the word for it, one per piece with an answer each; counting
 * it here too told ipax of the same seventeen pieces twice at once. What is
 * left is what no hold names: work waiting through others, a wait somebody
 * chose to keep before the task was parked, and a rule that can never be met.
 */
function waitsNeverEnd(facts: StallFacts, queue: QueueFacts, states: Standing): Stall[] {
  const byTask = new Map(facts.queued.map((item) => [item.task, item]))
  const behind = new Map<string, { why: string; tasks: Set<string> }>()
  for (const item of facts.queued) {
    // Set aside is somebody's choice about this one, not a wait that went wrong.
    if (item.parked) continue
    const seen = new Set<string>([item.task])
    const walk = (task: string) => {
      for (const dep of byTask.get(task)?.start.after ?? []) {
        if (seen.has(dep.task)) continue
        seen.add(dep.task)
        const why = neverEnds(dep.task, facts, queue)
        if (why) {
          const state = states.get(item.task)
          if (task === item.task && state?.kind === 'held' && state.on === dep.task) continue
          const one = behind.get(dep.task) ?? { why, tasks: new Set<string>() }
          one.tasks.add(item.task)
          behind.set(dep.task, one)
          continue
        }
        // Through other queued work: what it waits on, this waits on too.
        if (byTask.has(dep.task)) walk(dep.task)
      }
    }
    walk(item.task)
  }
  const out: Stall[] = []
  for (const [blocker, { why, tasks }] of [...behind].sort(([a], [b]) => a.localeCompare(b))) {
    const waiting = [...tasks].sort()
    out.push({
      kind: 'waits_never_end',
      key: `waits_never_end:${blocker}`,
      project: projectOf(blocker),
      tasks: [blocker, ...waiting],
      says: `${waiting.length} queued task${waiting.length === 1 ? '' : 's'} wait${waiting.length === 1 ? 's' : ''}, directly or through others, on ${blocker}, ${why} — so ${waiting.length === 1 ? 'it' : 'none of them'} can start: ${named(waiting)}. ${why === 'which is parked' ? `Pick ${blocker} up again` : `Mark ${blocker} done once its work is in`}, or change what they wait on (tade_queue_change with after), and tell the person which.`,
    })
  }
  return out
}

const unpushedKey = (branch: UnpushedBranch) => `work_unpushed:${branch.project}:${branch.branch}`

/** A finished task's branch with commits on no remote, a day after it finished. */
function workUnpushed(
  branch: UnpushedBranch,
  queue: QueueFacts,
  now: number,
): Stall | 'unread' | null {
  if (branch.commits === null) return 'unread'
  if (branch.commits === 0) return null
  const finished = branch.tasks
    .map((task) => Date.parse(queue.finished.get(task)?.at ?? ''))
    .filter(Number.isFinite)
  if (finished.length === 0) return null
  const oldest = Math.min(...finished)
  if (now - oldest <= UNPUSHED_MS) return null
  const tasks = [...branch.tasks].sort()
  const n = branch.commits
  return {
    kind: 'work_unpushed',
    key: unpushedKey(branch),
    project: branch.project,
    tasks,
    says: `${branch.branch} in ${branch.project} has ${n} commit${n === 1 ? '' : 's'} no remote has, from finished work (${named(tasks)}) the oldest of which finished ${stallFor(now - oldest)} ago: it exists only on this machine's disk. ${branch.project} pushes: ${branch.push}. Tell the person, and push it or say where it should go.`,
  }
}

/** What the last `stall_found` line said of each finding, by key: the finding, or null where it went. */
function toldOf(events: readonly TadeEvent[]): Map<string, Stall | null> {
  const told = new Map<string, Stall | null>()
  for (const line of linesTyped(ownOf(events), 'stall_found')) {
    const stall = stallOfLine(line)
    if (stall) told.set(stall.key, line.detail.gone === true ? null : stall)
  }
  return told
}

/** A `stall_found` line read back as the finding it wrote, or null where it is not one. */
export function stallOfLine(line: { detail: Record<string, unknown> }): Stall | null {
  const { kind, key, project, tasks, says } = line.detail
  const known = STALL_KINDS.find((one) => one === kind)
  if (!known || typeof key !== 'string' || typeof project !== 'string') return null
  return {
    kind: known,
    key,
    project,
    tasks: Array.isArray(tasks) ? tasks.map(String) : [],
    says: typeof says === 'string' ? says : '',
  }
}

/**
 * What to say of a look, given what was already said: each finding told once,
 * when it is first found, and one that was told and is no longer there written
 * down as gone, so the next time it appears it is news again. Nothing is said
 * gone that nobody could look for.
 */
export function stallsToTell(
  look: Stalls,
  events: readonly TadeEvent[],
): { tell: Stall[]; gone: Stall[] } {
  const told = toldOf(events)
  const tell = look.found.filter((stall) => !told.get(stall.key))
  const now = new Set(look.found.map((stall) => stall.key))
  const unread = new Set(look.unread)
  const gone = [...told.values()].filter(
    (was): was is Stall =>
      was !== null &&
      !now.has(was.key) &&
      !unread.has(was.key) &&
      !look.unlooked.includes(was.kind),
  )
  return { tell, gone }
}

/** The line a finding is written down as, found or gone. */
export function stallLine(stall: Stall, gone = false): EventInput {
  return {
    type: 'stall_found',
    task: stall.tasks[0] ?? null,
    project: stall.project,
    detail: {
      kind: stall.kind,
      key: stall.key,
      project: stall.project,
      tasks: [...stall.tasks],
      ...(gone ? { gone: true } : { says: stall.says }),
    },
  }
}

/**
 * The findings a run of journal lines leaves standing, by key: the newest line
 * of each, or null where it said the finding went. Folded a line at a time, so
 * a reader of another machine's lines (`wire/servers.ts`) reads each once.
 */
export function stallStep(
  standing: Map<string, { seq: number; stall: Stall } | null>,
  line: { seq: number; type: string; detail: Record<string, unknown> },
): void {
  if (line.type !== 'stall_found') return
  const stall = stallOfLine(line)
  if (!stall) return
  standing.set(stall.key, line.detail.gone === true ? null : { seq: line.seq, stall })
}
