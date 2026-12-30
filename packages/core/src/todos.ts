import type { TadeEvent } from './events.ts'
import { taskOrigin } from './model.ts'

// The to-do list: one item for every piece of work that was asked for, and how
// far each has got.
//
// Somebody asks for something important, then ten more things, and an hour
// later cannot say what the important one was or whether it ever finished.
// This answers that, and it is **a fold over the journal, never a list kept
// beside it**: every task's `task_created` is an item, carrying the words it
// was asked in (`intent_spoken`, verbatim), and every stage after it is a line
// Tade already writes — a run starting, `task_done`, a check passing, its
// review merging. Nothing here can drift from what happened, and a journal from
// before this existed has a to-do list already.
//
// **The one thing Tade is told rather than works out is the person's tick**
// (`todo_confirmed`): that they looked at the work and it is what they wanted.
// Nothing Tade sees can say that, so nothing here infers it — not a merge, not
// a green check, not an agent saying it finished — and it is taken back by the
// work being started again, because what was confirmed is not what is there.
//
// **Work taken away before anything came of it is still asked for.** The list is
// there so a request is not lost, and removing its task is the commonest way to
// lose one: it stays open, said as removed and not built, until it is ticked.
//
// A proposal (`proposed`) is work a schedule or a watch *would* start, put to
// the orchestrator; nobody asked for it, so it is an item only once it runs.
//
// Pure: events in, items out.

/** Every kind of line the list is folded from: read these, or the answer is short. */
export const TODO_READS = [
  'task_created',
  'run_started',
  'run_exited',
  'task_done',
  'task_removed',
  'check_ran',
  'review_settled',
  'todo_confirmed',
] as const

/**
 * How far a piece of work has got, by what Tade saw. Confirmation is beside it, never one of
 * these. `stopped` is an agent that ended without saying it was done, and nothing merged.
 */
export type TodoStage = 'asked' | 'working' | 'stopped' | 'finished' | 'removed'

export interface Todo {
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
  /** When it finished, who said so and what they said, as `task_done` has it; null before. */
  finished: { at: string; by: string; summary: string } | null
  /**
   * What its checks say, by each check's latest run: `failed` where any is red,
   * `passed` where every one passed, null where none has run — never passed.
   */
  tested: 'passed' | 'failed' | null
  /** Its review, as its forge said: merged or closed, and where; null where none settled. */
  reviewed: { state: string; url: string } | null
  /** Something came of it: it was once finished, or its review merged. Never taken back. */
  built: boolean
  /** The person's tick, and when; null where they have not, or the work started again since. */
  confirmed: { at: string; by: string } | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** The to-do list, newest first. */
export function todosFrom(events: readonly TadeEvent[]): Todo[] {
  const items = new Map<string, Todo>()
  const proposed = new Set<string>()
  const checks = new Map<string, Map<string, string>>()
  for (const event of events) {
    // A check an agent ran in a shared checkout is written with no task, and
    // says whose it was in `by` (as `evaluationsFrom` reads it).
    const by = text(event.detail.by)
    const task = event.task ?? (event.type === 'check_ran' && by.includes('/') ? by : null)
    if (!task) continue
    if (event.type === 'task_created') {
      // A name is never used twice, so a second creation is a journal from
      // before that rule: the newer one is the item.
      checks.delete(task)
      if (event.detail.proposed === true) proposed.add(task)
      else proposed.delete(task)
      items.set(task, {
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
        confirmed: null,
      })
      continue
    }
    const item = items.get(task)
    if (!item) continue
    switch (event.type) {
      case 'run_started':
        proposed.delete(task)
        if (item.stage !== 'removed') item.stage = 'working'
        item.finished = null
        // What was confirmed is not what is there any more.
        item.confirmed = null
        break
      case 'run_exited':
        // One woken after its review merged and stopped again left the work where it was.
        if (item.stage === 'working') item.stage = merged(item) ? 'finished' : 'stopped'
        break
      case 'task_done':
        if (item.stage !== 'removed') item.stage = 'finished'
        item.finished = {
          at: event.ts,
          by: by || 'unknown',
          summary: text(event.detail.summary),
        }
        item.built = true
        break
      case 'task_removed':
        item.stage = 'removed'
        break
      case 'check_ran': {
        const runs = checks.get(task) ?? new Map<string, string>()
        checks.set(task, runs)
        runs.set(text(event.detail.check) || 'unknown', text(event.detail.state))
        item.tested = testedOf(runs)
        break
      }
      case 'review_settled':
        item.reviewed = { state: text(event.detail.state), url: text(event.detail.url) }
        // Merged is landed, whether or not its agent ever said so.
        if (merged(item)) {
          item.built = true
          if (item.stage !== 'removed') item.stage = 'finished'
        }
        break
      case 'todo_confirmed':
        item.confirmed = event.detail.confirmed === false ? null : { at: event.ts, by: by || 'you' }
        break
      default:
        break
    }
  }
  return [...items.values()]
    .filter((item) => !proposed.has(item.task))
    .sort((a, b) => b.at.localeCompare(a.at) || a.task.localeCompare(b.task))
}

const merged = (item: Todo): boolean => item.reviewed?.state === 'merged'

/** What a task's checks say by each one's latest run. */
function testedOf(runs: ReadonlyMap<string, string>): Todo['tested'] {
  const states = [...runs.values()]
  if (states.some((state) => state === 'failed' || state === 'timed out')) return 'failed'
  return states.some((state) => state === 'passed') ? 'passed' : null
}

/** Still somebody's to look at: not ticked, and not taken away once something had come of it. */
export function todoOpen(item: Todo): boolean {
  return item.confirmed === null && (item.stage !== 'removed' || !item.built)
}

/** The list as it is read down: what is open first, each half in the order it was in. */
export function todosOpenFirst(items: readonly Todo[]): Todo[] {
  return [...items.filter(todoOpen), ...items.filter((item) => !todoOpen(item))]
}

/** The items in these projects; every item where `projects` is null. */
export function todosIn(items: readonly Todo[], projects: ReadonlySet<string> | null): Todo[] {
  return projects === null ? [...items] : items.filter((item) => projects.has(item.project))
}

/** What it is in one line: the first line of what was asked, or its task's name. */
export function todoTitle(item: Todo): string {
  const first = item.asked.split('\n').find((line) => line.trim() !== '')
  return first?.trim() || item.task.split('/').slice(1).join('/') || item.task
}

/** Who asked, in a word: `you`, `orchestrator`, or the kind and name that made it. */
export function todoAskedBy(item: Todo): string {
  const origin = taskOrigin(item.by)
  return origin.kind === 'you' || origin.kind === 'orchestrator'
    ? origin.kind
    : `${origin.kind} ${origin.name}`
}

/**
 * Where it stands, as words in order: how far it got, then what its checks,
 * its review and the person said. Only what is so is said — nothing is a
 * stage it has not reached.
 */
export function todoMarks(item: Todo): string[] {
  const marks: string[] = [item.stage]
  if (item.stage === 'removed' && !item.built) marks.push('not built')
  if (item.tested) marks.push(item.tested === 'passed' ? 'tested' : 'checks red')
  if (item.reviewed) marks.push(item.reviewed.state === 'merged' ? 'merged' : 'review closed')
  if (item.confirmed) marks.push('confirmed')
  return marks
}
