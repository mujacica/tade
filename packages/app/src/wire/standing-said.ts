import {
  agentStarted,
  type Config,
  findingLanding,
  findingThread,
  type QueueState,
  runLanding,
  type TadeEvent,
  taskThread,
  wholeQueue,
} from '@tade/core'
import { MAX_FRAME } from '@tade/protocol/frames'
import {
  BECAUSE_MOST,
  fitStanding,
  type ProjectStanding,
  type QueuedState,
  SCHEDULE_TOLD_MOST,
  START_MODEL_MOST,
  START_SIZE_TASKS_MOST,
  type TaskStartSizes,
  TOLD_MOST,
} from '@tade/protocol/standing'
import { cleanText } from '@tade/web'
import { clockRev, queueRev } from '@tade/web/desk'
import type { TaskRow } from '@tade/web/protocol'
import { type ChecksPage, TREE_WHYS } from '@tade/web/trees'
import type { ScheduleView } from '../model.ts'
import { queuedRev } from '../queued-rev.ts'
import { sizesForTask } from './start-size.ts'
import type { StandingDoors } from './web.ts'
import { timerRev } from './web-plain-work.ts'
import { schedulesRev } from './web-presses.ts'

// Where one project stands past its tasks, as a Tade says it over `tade/1` —
// a Tade Server's own Tade, and a laptop's Away (`away-link.ts`) — (`look`,
// `@tade/protocol`'s `standing.ts`): its queued work,
// its schedules and its own checkout's checks, each with the very revision the
// away view's verbs compare `was` against — `queuedRev` for `retell`,
// `clockRev` for `clock`, `timerRev` for `timer`, the checks page's `rev` for
// `check` — so a press from another machine's window is refused where the
// screen it was drawn from has moved, exactly as one from a phone is. Read
// out of the window's own doors (`Away.standingDoors`), never a second copy.

/** What a frame may carry of one standing: room left for the frame's own words. */
const ROOM = MAX_FRAME - 1024

/** Why a look about a project this Tade does not have is not answered. */
export const noProject = (project: string): string =>
  `there is no project called ${project} in this Tade`

export async function standingOf(
  doors: StandingDoors,
  project: string,
  sizesOf?: () => Promise<TaskStartSizes[]>,
): Promise<ProjectStanding | string> {
  if (!doors.projects().includes(project)) return noProject(project)
  const views = new Map(doors.views().map((one) => [one.id, one]))
  const states = doors.queueStates()
  const [page, startSizes] = await Promise.all([
    doors.checks(project).catch((err: unknown) => err),
    sizesOf?.(),
  ])
  const checks = page instanceof Error || typeof page !== 'object' ? null : (page as ChecksPage)
  // The whole queue as its desk folds it, and the revisions `queues` and `schedule` compare there.
  const whole = wholeQueue(doors.queueEvents(), project)
  const standing: ProjectStanding = {
    project,
    queued: doors
      .queued()
      .filter((one) => one.project === project)
      .map((one) => {
        const told = one.start.prompt.slice(0, TOLD_MOST)
        // When it may start, where it was given a time: what a row there says
        // in place of a wait, as it does here.
        const at = one.start.at ? Date.parse(one.start.at) : Number.NaN
        return {
          task: one.task,
          told,
          cut: one.start.prompt.length - told.length,
          after: one.start.after
            .slice(0, 16)
            .map((wait) => ({ task: wait.task, why: wait.why.slice(0, 300) })),
          parked: one.parked,
          ...(Number.isFinite(at) ? { at: new Date(at).toISOString() } : {}),
          // How it stands now, by this Tade's own rule: a device draws this
          // machine's reason for a hold, never one guessed from `after`.
          ...stateOn(states.get(one.task)),
          rev: queuedRev(one.start),
        }
      }),
    queuedMore: 0,
    schedules: doors
      .schedules()
      .filter((one) => one.project === project)
      .map((one) => {
        const view = views.get(one.id)
        const next = view?.next[0]
        return {
          id: one.id,
          name: one.name.slice(0, 120),
          kind: view?.kind ?? 'agent',
          when: (view?.when ?? '').slice(0, 200),
          paused: one.paused,
          next: next === undefined ? null : new Date(next).toISOString(),
          clock: clockRev({ paused: one.paused, times: one.turned?.times ?? 0 }),
          timer: timerRev(one),
          // What it runs, so a row there says what it is for without opening it.
          ...(view === undefined ? {} : { prompt: view.prompt.slice(0, SCHEDULE_TOLD_MOST) }),
          // A watch says how loud it is, so another machine can offer the other.
          ...(view?.watch === undefined ? {} : { loud: view.watch.loud === true }),
          // Where it last posted, so another machine's Open goes there (`sides`).
          ...threadOf(one, view),
        }
      }),
    schedulesMore: 0,
    checks:
      checks === null || checks.why !== null
        ? null
        : {
            state: checks.state,
            running: checks.running !== null,
            checks: checks.checks.slice(0, 32).map((one) => ({
              id: one.id.slice(0, 120),
              required: one.required,
              state: one.state.slice(0, 20),
              at: one.at === '' ? null : one.at,
            })),
            rev: checks.rev,
          },
    checksSaid: checksSaid(page),
    ...(startSizes?.length ? { startSizes } : {}),
    queue: {
      paused: whole.paused !== null,
      rev: queueRev({ paused: whole.paused !== null, changes: whole.changes }),
    },
    schedulesRev: schedulesRev(doors.views(), project),
  }
  return fitStanding(standing, ROOM)
}

/**
 * The thread a schedule last posted in, as its Open goes there in the TUI: a
 * watch's newest finding where it says (`findingLanding`), else its own
 * finding thread; else its newest run that ran — where it says it posts
 * (`runLanding`), else its agent's own thread. Nothing where it has posted
 * nowhere yet.
 */
export function threadOf(
  one: Parameters<typeof runLanding>[0],
  view: Pick<ScheduleView, 'runs' | 'watch'> | undefined,
): { thread?: string } {
  const found = view?.watch?.findings[0]
  if (found !== undefined) {
    const landed = findingLanding(one, found.key)?.thread ?? findingThread(one.id, found.key)
    return { thread: landed.slice(0, 300) }
  }
  const ran = view?.runs.find((run) => run.ran)
  if (ran === undefined) return {}
  const landed = runLanding(one, ran.due)?.thread ?? (ran.task ? taskThread(ran.task) : null)
  return landed === null ? {} : { thread: landed.slice(0, 300) }
}

/** First starts only: reopening keeps the conversation and model it already has. */
export async function startSizesOf(
  project: string,
  tasks: readonly TaskRow[],
  events: readonly TadeEvent[],
  home: string,
  config: Config,
): Promise<TaskStartSizes[]> {
  const started = new Set(events.filter(agentStarted).map((one) => one.task))
  const eligible = tasks
    .filter(
      (one) =>
        one.project === project && !one.finished && one.lane === 'none' && !started.has(one.id),
    )
    .slice(0, START_SIZE_TASKS_MOST)
  return Promise.all(
    eligible.map(async ({ id: task }) => {
      const { current, choices } = await sizesForTask(home, config, task)
      return {
        task,
        current,
        choices: choices.map(({ size, model }) => ({
          size,
          model: cleanText(model, []).text.slice(0, START_MODEL_MOST),
        })),
      }
    }),
  )
}

/** Why there are no checks to draw, in words; null where there are. */
function checksSaid(page: unknown): string | null {
  if (page instanceof Error) return page.message.slice(0, 300) || 'its checks could not be read'
  const why = (page as ChecksPage).why
  if (why === null) return null
  const words = (TREE_WHYS as Readonly<Record<string, string>>)[why] ?? why
  return words.slice(0, 300) || 'its checks could not be read'
}

/** A queued piece's state as `look` carries it, bounded: nothing where none was derived. */
function stateOn(state: QueueState | undefined): { state?: QueuedState } {
  switch (state?.kind) {
    case undefined:
      return {}
    case 'held':
      return {
        state: {
          kind: 'held',
          on: state.on === null ? null : state.on.slice(0, 300),
          because: state.because.slice(0, BECAUSE_MOST),
        },
      }
    case 'waiting':
      return {
        state: { kind: 'waiting', on: state.on.slice(0, 16).map((task) => task.slice(0, 300)) },
      }
    case 'scheduled':
      return { state: { kind: 'scheduled' } }
    case 'paused':
      return { state: { kind: 'paused', all: state.all } }
    case 'ready':
      return { state: { kind: 'ready' } }
  }
}
