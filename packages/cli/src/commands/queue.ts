import { existsSync } from 'node:fs'
import { joined, type QueueChange, type StartCondition, tadeHome } from '@tade/core'
import type { Queued } from '@tade/server/socket'
import { type HomeBusyError, readTaskFile, type Workbench } from '@tade/workbench'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { withWorkbench } from '../with-workbench.ts'

// Changing queued work from the command line: the choice the window's SMART
// QUEUE and the orchestrator's `tade_queue_change` make, written down through
// the one operation all three call (`changeQueued`), as yours — what it waits
// on and what it is told included.
//
// **It writes, so it needs the home**, like every command that writes. With a
// window open it is refused and says to ask there: the window is what starts
// queued work, and there is no server for a second process to reach it
// through. With none open the choice is written down, and the next window
// reads it on its first look at the tasks — the rule is the queue's, never
// this command's, so nothing starts here.
//
// **A Tade Server holding the home is asked instead**, over its own socket
// (`run/server.sock`, the server's Unix user's alone): its owner's Tade there
// writes the change as theirs through `changeAsYou`, as this command would, so
// its owner changes queued work from the shell without a passkey or a restart.
//
// Removing queued work is not here: it takes the worktree and the branch with
// it, which is `tade task remove`.

/** What `changeQueued` was asked, said back the way the window says it. */
const DONE: Record<Exclude<QueueChange, 'order' | 'after' | 'retell'>, string> = {
  start: 'starts now, whatever it waits on and past its project’s max_parallel',
  wait: 'waits again, past what held it',
  pause: 'is paused',
  resume: 'is back on',
}

const LATER = 'A window acts on it the next time it looks at the tasks.'
const ON_THE_SERVER = 'Your Tade on the server acts on it the next time it looks at the tasks.'

/** Where to go instead while a window holds the home: it is what starts queued work. */
const THERE = 'Change it there — in its queue, or by asking the orchestrator (tade_queue_change)'

/** Work that is queued: a task file that says how to start it, and no agent started yet. */
async function queued(tade: Workbench, task: string): Promise<void> {
  const file = await readTaskFile(tade.home, task)
  if (!file?.start) throw new Error(`there is no queued work called ${task}`)
  const started = await tade.events({ types: ['run_started'], task })
  if (started.length > 0) throw new Error(`${task} has started, so it is not queued any more`)
}

/** The changes a press at the CLI says it came from there (`door`), as the window says its own. */
const PRESSED: ReadonlySet<QueueChange> = new Set(['start', 'wait', 'pause', 'resume'])

/**
 * A change to queued work, checked and written down as yours from the CLI —
 * here, or by your Tade on a server asked over its socket. What it waits on and
 * is told, for `after` and `retell`; nothing for the rest.
 */
export async function changeAsYou(tade: Workbench, ask: Queued): Promise<StartCondition | null> {
  if (ask.change === 'order') for (const task of ask.order ?? []) await queued(tade, task)
  else if (ask.task && ask.change !== 'after' && ask.change !== 'retell')
    await queued(tade, ask.task)
  else if (!ask.task && ask.project !== undefined && !tade.config.projects[ask.project])
    throw new Error(`there is no project called ${ask.project}`)
  return tade.changeQueued({
    ...ask,
    by: 'you',
    ...(PRESSED.has(ask.change) ? { door: 'cli' as const } : {}),
  })
}

/**
 * Where the home is held: a Tade Server's own Tade is asked over its socket,
 * and anything else — a window, or a server that is not answering — is said.
 */
async function onTheServer(ask: Queued): Promise<{ start: StartCondition | null } | null> {
  const { socketPath } = await import('@tade/server/home')
  const { ask: askServer, NotRunning } = await import('@tade/server/socket')
  const path = socketPath(tadeHome())
  if (!existsSync(path)) return null
  try {
    // Every wait is checked against every task there is, so it is given time.
    const answered = await askServer(path, { op: 'queue', ask }, 30_000)
    return { start: (answered.start ?? null) as StartCondition | null }
  } catch (err) {
    if (err instanceof NotRunning) return null
    throw err
  }
}

export function registerQueue(program: Command, io: Io, setExit: (code: number) => void): void {
  const queue = program
    .command('queue')
    .description(
      'Change work waiting to start — the same choices as the window’s queue, written down as yours',
    )
  /** Write one change, here or on the server holding the home, and say back what it did. */
  const writing = (ask: Queued, said: (start: StartCondition | null, later: string) => string) =>
    withWorkbench(
      io,
      setExit,
      async (tade) => io.out(said(await changeAsYou(tade, ask), LATER)),
      async (busy: HomeBusyError) => {
        const there = await onTheServer(ask)
        if (!there) throw new Error(`${busy.message}. ${THERE}, or close it first.`)
        io.out(said(there.start, ON_THE_SERVER))
      },
    )

  const one = (change: 'start' | 'wait', description: string) =>
    queue
      .command(`${change} <task>`)
      .description(description)
      .action((task: string) =>
        writing({ task, change }, (_, later) => `${task} ${DONE[change]}. ${later}`),
      )
  one('start', 'Start queued work now, whatever it waits on')
  one('wait', 'Let held work wait again, past what held it')

  const either = (change: 'pause' | 'resume', description: string) =>
    queue
      .command(`${change} [task]`)
      .description(description)
      .option('--project <name>', 'every piece of one project’s queue at once')
      .action(async (task: string | undefined, opts: { project?: string }) => {
        if (Boolean(task) === Boolean(opts.project)) {
          io.err(
            `${change} is for one piece of queued work or, with --project, a whole project: name one`,
          )
          setExit(Exit.invalidInput)
          return
        }
        await writing(
          { ...(task ? { task } : { project: opts.project ?? '' }), change },
          (_, later) => `${task ?? `${opts.project}'s queue`} ${DONE[change]}. ${later}`,
        )
      })
  either('pause', 'Pause queued work so it does not start, one piece or a whole project')
  either('resume', 'Let paused queued work start again by its rule')

  queue
    .command('order <tasks...>')
    .description(
      'Say what goes first among queued work that is ready: never jumps a wait, unholds or starts anything',
    )
    .action((tasks: string[]) =>
      writing(
        { change: 'order', order: tasks },
        (_, later) => `${joined(tasks)}, in that order, as each becomes ready. ${later}`,
      ),
    )

  // A plan is changed by writing on the work it made, never by removing it and
  // planning it again: a removed task's name is never used twice, and what
  // waited on it is held. Both are checked by the workbench, so a wait on a
  // task there is not, or one that closes a loop, is refused here as anywhere.
  queue
    .command('after <task> [waits...]')
    .description(
      'Make queued work wait on other tasks as well — or, with --replace, instead; a bare name is in its own project',
    )
    .option('--why <reason>', 'why it has to wait, kept with each wait', '')
    .option('--replace', 'instead of what it waits on now; with no tasks, it waits on nothing')
    .action((task: string, waits: string[], opts: { why: string; replace?: boolean }) =>
      writing(
        {
          task,
          change: 'after',
          after: waits.map((one) => ({ task: one, why: opts.why })),
          replace: opts.replace === true,
        },
        (start, later) => {
          const on = (start?.after ?? []).map((dep) => dep.task)
          return `${task} ${on.length > 0 ? `waits on ${joined(on)}` : 'waits on nothing'}. ${later}`
        },
      ),
    )

  queue
    .command('retell <task>')
    .description('Change what queued work is told when it starts, or what it says it will change')
    .option('--prompt <text>', 'what its agent is told, instead of what it was')
    .option('--touches <paths...>', 'the files it will change, instead of what it said')
    .action((task: string, opts: { prompt?: string; touches?: string[] }) =>
      writing(
        {
          task,
          change: 'retell',
          ...(opts.prompt !== undefined ? { prompt: opts.prompt } : {}),
          ...(opts.touches ? { touches: opts.touches } : {}),
        },
        (start, later) => {
          const said = [
            ...(opts.prompt !== undefined ? ['is told something else when it starts'] : []),
            ...(opts.touches ? [`says it will change ${joined(start?.touches ?? [])}`] : []),
          ]
          return `${task} ${said.join(', and ')}. ${later}`
        },
      ),
    )
}
