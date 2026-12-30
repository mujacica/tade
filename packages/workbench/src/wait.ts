import { randomUUID } from 'node:crypto'
import {
  type EventInput,
  isChatTask,
  WAIT_DEFAULT_MINUTES,
  WAIT_KINDS,
  WAIT_MOST_MINUTES,
  type WaitKind,
} from '@tade/core'
import { readSchedules } from './schedules.ts'
import { readTaskFile } from './tasks.ts'

// An agent's `tade_wait`: it ends its turn naming what it waits for, and is
// woken with what happened instead of looking again and again (`core/src/waits.ts`
// has the why). This writes the wait down as an `agent_waiting` line; the
// window folds those lines with what the watches and checks write, and says
// the wake to the agent (`app/src/wire/waits.ts`).
//
// Refused — thrown, so the agent reads why — where nothing could ever wake it:
// a chat (a person is already in it), a task it waits on that is not there — or
// is another project's, which an agent is told in the same words — a deadline
// past a day, or CI in a project where nobody looks at it: the watch that hears
// a forge (`review.ci-waits`) can be removed or paused, and an agent told it
// would be woken then slept to its deadline, an hour, with CI long finished.

/** The tool's name, as every harness's own side registers it. */
export const WAIT = 'tade_wait'

/** The watch that hears CI finish on a forge, by the name schedules know it. */
const CI_WATCH = 'review.ci-waits'

/** Whether anything looks at this project's CI, so a wait on it can be woken. */
function ciIsWatched(home: string, project: string): boolean {
  return readSchedules(home).some(
    (one) =>
      one.project === project &&
      !one.paused &&
      one.does.kind === 'watch' &&
      one.does.watch === CI_WATCH,
  )
}

/** How long what it waits for may be said in. */
const WHAT_LONGEST = 300

/** One agent's call, as the supervisor hands it on. */
export interface WaitCall {
  run: string
  task: string
  input: Record<string, unknown>
}

/** Write the wait down, and say back what happens next. */
export async function agentWaits(
  deps: { home: string; log: { append(input: EventInput): Promise<unknown> } },
  call: WaitCall,
  now: number = Date.now(),
  id: () => string = () => randomUUID().slice(0, 8),
): Promise<string> {
  if (isChatTask(call.task)) {
    throw new Error('this is a conversation with the person: they are here, so ask them instead')
  }
  const kind = call.input.for
  if (typeof kind !== 'string' || !(WAIT_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`say what you wait for: one of ${WAIT_KINDS.join(', ')}`)
  }
  if (kind === 'ci' && !ciIsWatched(deps.home, call.task.split('/')[0] ?? '')) {
    throw new Error(
      'nothing here watches CI in this project, so you would not be woken when it finishes. Do not end your turn: run one command that returns when CI does (on GitHub, `gh pr checks <number> --watch`), and carry on from its answer',
    )
  }
  const branch =
    kind === 'ci' && typeof call.input.branch === 'string'
      ? call.input.branch.trim().replace(/^(?:refs\/heads|origin)\//, '')
      : ''
  // What a shared checkout is on is nobody's in particular: an agent that pushed
  // from a worktree of its own was told CI passed on somebody else's commit.
  if (kind === 'ci' && !branch) {
    const file = await readTaskFile(deps.home, call.task)
    if (file?.workspace === 'checkout') {
      throw new Error(
        'say which branch you pushed (branch): the checkout you share may be on another, whose CI is not yours',
      )
    }
  }
  const what =
    typeof call.input.what === 'string' ? call.input.what.trim().slice(0, WHAT_LONGEST) : ''
  const minutesAsked = Number(call.input.minutes)
  const minutes =
    Number.isFinite(minutesAsked) && minutesAsked > 0
      ? minutesAsked
      : kind === 'time'
        ? Number.NaN
        : WAIT_DEFAULT_MINUTES[kind as Exclude<WaitKind, 'time'>]
  if (!Number.isFinite(minutes)) {
    throw new Error('say in minutes when to be woken: minutes is how long from now')
  }
  if (minutes > WAIT_MOST_MINUTES) {
    throw new Error(
      `a wait is a day at most (${WAIT_MOST_MINUTES} minutes): wait for less, and wait again when it ends`,
    )
  }
  let on: string | null = null
  if (kind === 'task') {
    const named = typeof call.input.task === 'string' ? call.input.task.trim() : ''
    if (!named) throw new Error('say which task of your project you wait on, by its name')
    // A name alone is a task of this one's project, and no other project's is waited on.
    const own = `${call.task.split('/')[0]}/`
    on = named.includes('/') ? named : `${own}${named}`
    if (on === call.task) throw new Error('a task cannot wait on itself')
    if (!on.startsWith(own) || !(await readTaskFile(deps.home, on))) {
      throw new Error(`there is no task ${on} here to wait on`)
    }
  }
  const until = now + Math.round(minutes * 60_000)
  const waited = id()
  await deps.log.append({
    type: 'agent_waiting',
    task: call.task,
    run: call.run,
    detail: {
      id: waited,
      for: kind,
      ...(on ? { on } : {}),
      ...(branch ? { branch } : {}),
      ...(what ? { what } : {}),
      until,
    },
  })
  const by = new Date(until).toISOString().slice(11, 16)
  return `Tade has it: end your turn now and do not look again yourself. You are woken with what happened when ${kind === 'time' ? 'the time comes' : 'it does'}, or at ${by} UTC at the latest.`
}
