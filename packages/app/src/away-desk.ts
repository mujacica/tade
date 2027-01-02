import {
  atOnceIn,
  type Document,
  type Finished,
  noSpend,
  type Project,
  type Spend,
  startOfToday,
  type TadeEvent,
  waitingDocuments,
  wholeQueue,
} from '@tade/core'
import type { ClockIn, DeskBranchIn, DeskIn, DocumentIn } from '@tade/web'
import type { ScheduleView } from './model.ts'
import type { QueuedWithRoute } from './queued-route.ts'
import { plannedSizeLabel } from './start-size.ts'

// What the Desk draws of each project past its tasks, out of what the window
// already holds: its last look's git, the journal's folds, the kept spend.
//
// **Pure, and it starts nothing**: the branch is read off work in the checkout
// that the last look already ran git in, so a project nothing works in has
// none — `unknown`, never a look started for a page.

/** What the window holds that a project's facts are made from. */
export interface DeskHeld {
  projects: readonly Project[]
  /** How many agents may run at once in each, where it says (`max_parallel`). */
  limits: ReadonlyMap<string, number>
  /** The tasks an agent is running on, and the ones that have finished (`atOnceIn`). */
  running: readonly string[]
  finished: ReadonlyMap<string, Finished>
  /** What each project cost today and over seven days; null where not folded yet. */
  today: Readonly<Record<string, Spend>> | null
  week: Readonly<Record<string, Spend>> | null
  /** The whole journal's queue lines. */
  events: readonly TadeEvent[]
  queued?: readonly QueuedWithRoute[]
  clocks: readonly (ScheduleView & {
    turned?: { by: string; at: string; times: number }
    /** `timer`'s `was` (`timerRev`), made where the window's own rules are. */
    timer?: string
    /** The thread it last posted in (`standing-said.ts`' `threadOf`): where its Open goes. */
    thread?: string
  })[]
  /** Every document the journal says its work produced, and one as its row says it. */
  documents: readonly Document[]
  documentIn(one: Document): DocumentIn
  now: number
}

/** Each project's facts, by name. */
export function desksIn(held: DeskHeld): Map<string, DeskIn> {
  const since = startOfToday(held.now)
  const documents = waitingIn(held)
  const done = new Map<string, { task: string; at: number; by: string }[]>()
  // Out of the whole journal, so nearly all of it is another day's: told by its
  // words, with a day to spare for a time zone, before a date is read from any.
  const before = new Date(since - 86_400_000).toISOString()
  for (const [task, one] of held.finished) {
    if (one.at < before) continue
    const at = Date.parse(one.at)
    if (!(at >= since)) continue
    const project = task.slice(0, Math.max(0, task.indexOf('/')))
    const list = done.get(project) ?? []
    list.push({ task, at, by: doneBy(one.by) })
    done.set(project, list)
  }
  const planned = new Map<string, { task: string; route: string }[]>()
  for (const one of held.queued ?? []) {
    if (!one.planned) continue
    const list = planned.get(one.project) ?? []
    list.push({ task: one.task, route: one.planned })
    planned.set(one.project, list)
  }
  const out = new Map<string, DeskIn>()
  for (const { name, tasks } of held.projects) {
    const whole = wholeQueue(held.events, name)
    out.set(name, {
      branch: branchIn(tasks),
      limit: held.limits.get(name) ?? null,
      running: atOnceIn(name, held.running, held.finished),
      today: held.today === null ? null : (held.today[name] ?? noSpend()),
      week: held.week === null ? null : (held.week[name] ?? noSpend()),
      finished: (done.get(name) ?? []).sort((a, b) => b.at - a.at || (a.task < b.task ? -1 : 1)),
      queue: {
        paused:
          whole.paused === null
            ? null
            : {
                by: bySaid(whole.paused.by),
                at: Date.parse(whole.paused.at),
                everywhere: whole.paused.everywhere,
              },
        changes: whole.changes,
        planned: planned.get(name) ?? [],
      },
      clocks: held.clocks.filter((one) => one.project === name).map(clockIn),
      documents: documents.get(name) ?? [],
    })
  }
  return out
}

/** The documents nobody has decided about, newest first, by project. */
function waitingIn(held: DeskHeld): Map<string, DocumentIn[]> {
  const out = new Map<string, DocumentIn[]>()
  const waiting = waitingDocuments(held.documents, held.now)
  for (const one of waiting.sort((a, b) => b.at.localeCompare(a.at))) {
    const project = one.task.slice(0, Math.max(0, one.task.indexOf('/')))
    const list = out.get(project) ?? []
    list.push(held.documentIn(one))
    out.set(project, list)
  }
  return out
}

/** The checkout's branch, off the last look's work in it that git answered for. */
function branchIn(tasks: Project['tasks']): DeskBranchIn | null {
  for (const { workspace, git } of tasks) {
    if (workspace !== 'checkout' || !git?.branch) continue
    return {
      name: git.branch,
      head: git.head?.slice(0, 7) ?? null,
      dirty: git.dirty.length,
      ahead: git.ahead,
      base: git.baseRef,
    }
  }
  return null
}

function clockIn(one: DeskHeld['clocks'][number]): ClockIn {
  const look = one.watch?.looks[0]
  const ran = one.runs.find((run) => run.ran)
  return {
    id: one.id,
    name: one.name,
    kind: one.kind === 'watch' ? 'watch' : 'schedule',
    when: one.when,
    does: one.does,
    ...(one.size === undefined
      ? {}
      : {
          planned: [plannedSizeLabel(one.size), one.model].filter(Boolean).join(' · '),
        }),
    paused: one.paused,
    turned: one.turned ? { by: bySaid(one.turned.by), at: Date.parse(one.turned.at) } : null,
    times: one.turned?.times ?? 0,
    ...(one.timer === undefined ? {} : { timer: one.timer }),
    ...(one.thread === undefined ? {} : { thread: one.thread }),
    next: one.next[0] ?? null,
    last: look
      ? { at: look.at, failed: look.problem !== null }
      : ran
        ? { at: ran.due, failed: false }
        : null,
  }
}

/** Who did something to a queue or a schedule, in words: never a device's id. */
export function bySaid(by: string): string {
  if (by === 'you') return 'you'
  if (by === 'orchestrator') return 'Tade'
  if (by.startsWith('device ')) return 'you, from another device'
  if (by === '') return 'somebody'
  if (by === 'batch') return 'the full run of a batch'
  // An agent, by the task it works on: `agent:<task>`, or a check run's bare task id.
  const task = by.startsWith('agent:') ? by.slice('agent:'.length) : by.includes('/') ? by : ''
  if (task !== '') return `the agent on ${task.slice(task.indexOf('/') + 1)}`
  if (by.startsWith('schedule') || by.startsWith('watch')) return 'a schedule'
  return 'Tade itself'
}

/** Who said a task is finished: `Finished.by`'s four words, for a reader. */
function doneBy(by: string): string {
  if (by === 'agent') return 'its agent'
  if (by === 'rule') return 'its own rule'
  return bySaid(by)
}
