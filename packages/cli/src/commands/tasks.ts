import { homedir } from 'node:os'
import { resolve } from 'node:path'
import {
  configRefused,
  defaultConfigPath,
  keptSaid,
  type LaneId,
  loadConfig,
  pastLimitSays,
  printable,
  printableLines,
  type TaskId,
  tadeHome,
} from '@tade/core'
import type { RunId } from '@tade/harnesses-core'
import { collectStatus } from '@tade/status'
import type { TaskWorktree } from '@tade/workbench'
import {
  awaitTask,
  requestTask,
  type TaskRequest,
  taskCreated,
} from '@tade/workbench/task-requests'
import type { Command } from 'commander'
import { approve, typed } from '../approve.ts'
import { parkAsYou } from '../change-queued.ts'
import { configExit, Exit, type Io } from '../io.ts'
import { withWorkbench } from '../with-workbench.ts'
import { askTheServer } from './queue.ts'

// Tasks and the agents working on them. Thin over the workbench: parse, call,
// format.

/** What `--start` made of it, said after where it lives. */
const QUEUED = 'is queued, ready now: a window starts it by the queue’s rule.'

export function registerTasks(program: Command, io: Io, setExit: (code: number) => void): void {
  const task = program.command('task').description('Create, park and remove tasks')

  task
    .command('create')
    .argument('<id>', 'task id: <project>/<name>')
    .description(
      'Create a task: a branch, a worktree, and your intent recorded verbatim. With a window or `tade serve` open on this home, it is made there',
    )
    .requiredOption('--intent <text>', 'what you are trying to do, in your own words')
    .option('--root <path>', 'repository root (defaults to the project in config.yaml)')
    .option('--start', 'make it queued work, ready now: a window starts it by the queue’s rule')
    .option('--json', 'machine-readable output')
    .action(
      async (
        id: string,
        opts: { intent: string; root?: string; start?: boolean; json?: boolean },
      ) => {
        const [project, slug, ...rest] = id.split('/')
        if (!project || !slug || rest.length > 0) {
          io.err(`invalid task id: ${id} (want <project>/<name>)`)
          setExit(Exit.invalidInput)
          return
        }
        const request: TaskRequest = {
          project,
          slug,
          intent: opts.intent,
          // Whole, because a window that makes it was not started in this directory.
          ...(opts.root ? { root: resolve(opts.root) } : {}),
          ...(opts.start ? { start: true } : {}),
          // An agent's own shell: a thread it is answering in holds what it makes.
          ...(process.env.TADE_TASK_ID ? { agent: process.env.TADE_TASK_ID } : {}),
        }
        const made = (created: TaskWorktree) => {
          if (opts.json) io.out(JSON.stringify(created, null, 2))
          else io.out(`${created.id}  ${created.branch}  ${created.worktree}`)
          if (opts.start && !opts.json) io.out(`${created.id} ${QUEUED}`)
        }
        await withWorkbench(
          io,
          setExit,
          async (client) => made(await client.createTask(taskCreated(request))),
          // A window holds the journal, so it makes the task (`task-requests.ts`).
          async (busy) => {
            const home = tadeHome()
            const answer = await awaitTask(home, await requestTask(home, request))
            if (answer === 'untaken') {
              throw new Error(
                `${busy.message}, and it did not take the request in time, so nothing was made. Ask it there, or close it first.`,
              )
            }
            if (answer === 'making') {
              io.out(`${id} is being made there; \`tade status\` shows it once it is.`)
              return
            }
            if (!answer.ok) throw new Error(answer.error)
            const { ok: _, ...created } = answer
            made(created)
          },
        )
      },
    )

  // Parking from the shell: the one park door (`parkTask`), as yours, on any
  // task — a started one included, which no `tade queue` change reaches
  // because it is not queued any more. With a window open it is refused and
  // says to ask there; a Tade Server holding the home is asked over its socket,
  // as `tade queue` asks it.
  for (const [verb, parked, description, done, already] of [
    [
      'park',
      true,
      'Set a task aside: nothing is lost, nothing starts it, and `tade task unpark` picks it back up',
      'is parked',
      'was parked already',
    ],
    [
      'unpark',
      false,
      'Pick a parked task back up, so it counts as work again and queued work can start by its rule',
      'is picked back up',
      'was not parked',
    ],
  ] as const) {
    task
      .command(`${verb} <task>`)
      .description(description)
      .action((id: string) => {
        const said = (was: boolean, where: string) =>
          io.out(`${id} ${was === parked ? already : done}${where}.`)
        return withWorkbench(
          io,
          setExit,
          async (client) => said((await parkAsYou(client, { task: id, parked })).was, ''),
          async (busy) => {
            const there = await askTheServer({ op: 'park', ask: { task: id, parked } })
            if (!there)
              throw new Error(
                `${busy.message}. ${verb === 'park' ? 'Park' : 'Pick up'} it there — in the window, or by asking the orchestrator (${verb === 'park' ? 'tade_park' : 'tade_resume'}) — or close it first.`,
              )
            said(there.was === true, ' by your Tade on the server')
          },
        )
      })
  }

  task
    .command('remove')
    .argument('<id>', 'task id')
    .description('Remove a task worktree; refuses to destroy unmerged or uncommitted work')
    .option('--force', 'remove anyway')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (id: string, opts: { force?: boolean; config: string }) => {
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      // Where the task lives is a question for status, which derives it from git.
      const workspace = await collectStatus({
        config: cfg.config,
        now: Date.now(),
        home: homedir(),
        tadeHome: tadeHome(),
        cwd: process.cwd(),
        pr: false,
      })
      const project = workspace.projects.find((p) => p.tasks.some((t) => t.id === id))
      const found = project?.tasks.find((t) => t.id === id)
      if (!project || !found) {
        io.err(`no such task: ${id}`)
        setExit(Exit.invalidInput)
        return
      }
      await withWorkbench(io, setExit, async (client) => {
        const result = await client.removeTask({
          root: project.root,
          worktree: found.worktree,
          branch: found.branch,
          task: id,
          ...(opts.force ? { force: true } : {}),
          by: 'cli',
          why: 'tade task remove',
        })
        if (result.removed) {
          io.out(`${id} removed${result.kept ? ` — ${keptSaid(result.kept)}` : ''}`)
          return
        }
        io.err(`${id} kept: ${result.reason}`)
        io.err('pass --force to remove it anyway')
        setExit(Exit.error)
      })
    })

  const run = program.command('run').description('Start and steer agents working on a task')

  run
    .command('start')
    .argument('<task>', 'task id')
    .description('Start an agent in the task worktree')
    .option('--prompt <text>', 'what to tell it first', '')
    .option('--model <model>', 'model to use, e.g. anthropic/claude-opus-5')
    .option('--provider <name>', 'provider to use')
    .option('--cwd <path>', 'working directory (defaults to the task worktree)')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .option('--json', 'machine-readable output')
    .action(
      async (
        taskId: string,
        opts: {
          prompt: string
          model?: string
          provider?: string
          cwd?: string
          config: string
          json?: boolean
        },
      ) => {
        const cwd = opts.cwd ?? (await worktreeOf(taskId, opts.config))
        if (!cwd) {
          io.err(`no such task: ${taskId} (create it with \`tade task create\`)`)
          setExit(Exit.invalidInput)
          return
        }
        await withWorkbench(io, setExit, async (client) => {
          // Yours, so past the project's max_parallel, and said when it is.
          const lane = await client.startAgent({
            task: taskId as TaskId,
            cwd,
            prompt: opts.prompt,
            pastLimit: true,
            ...(opts.model
              ? { model: { id: opts.model, ...(opts.provider ? { provider: opts.provider } : {}) } }
              : {}),
          })
          if (opts.json) io.out(JSON.stringify(lane, null, 2))
          else io.out(`${lane.id}  started  ${client.attachCommand(lane.id as LaneId)}`)
          if (lane.passed && !opts.json) io.out(lane.passed)
          if (lane.over && !opts.json) {
            io.out(pastLimitSays(taskId.split('/')[0] ?? '', lane.over))
          }
        })
      },
    )

  run
    .command('list')
    .description('List running agents')
    .option('--json', 'machine-readable output')
    .action(async (opts: { json?: boolean }) => {
      await withWorkbench(io, setExit, async (client) => {
        // An agent is its harness's, and a lane only a view of it: one started
        // here keeps working after this command's lane has gone, so its
        // harness is asked, never a second list of running things kept here.
        const { lanes: agents, warnings } = await client.workingAgents()
        for (const warning of warnings) io.err(warning)
        if (opts.json) {
          io.out(JSON.stringify(agents, null, 2))
          return
        }
        if (agents.length === 0) {
          io.out('no agents running')
          return
        }
        for (const a of agents) io.out(`${a.id}  ${a.task}  ${age(a.startedAt)}`)
      })
    })

  run
    .command('steer')
    .argument('<task>')
    .argument('<message...>')
    .description('Tell a running agent something without stopping it')
    .action(async (taskId: string, message: string[]) => {
      await withWorkbench(io, setExit, async (client) => {
        await client.steerAgent(taskId, message.join(' '))
        io.out(`told ${taskId}`)
      })
    })

  run
    .command('stop')
    .argument('<task>')
    .description('Stop an agent. The task and its worktree stay.')
    .action(async (taskId: string) => {
      await withWorkbench(io, setExit, async (client) => {
        // The agent, not only its lane: the lane that started it may be long gone.
        await client.stopAgent(taskId)
        io.out(`${taskId} stopped`)
      })
    })

  program
    .command('approvals')
    .description('Commands agents are waiting to run')
    .option('--task <task>', 'only this task')
    .option('--json', 'machine-readable output')
    .action(async (opts: { task?: string; json?: boolean }) => {
      await withWorkbench(io, setExit, async (client) => {
        const pending = await client.pendingApprovals(opts.task)
        if (opts.json) {
          io.out(JSON.stringify(pending, null, 2))
          return
        }
        if (pending.length === 0) {
          io.out('nothing waiting')
          return
        }
        for (const p of pending) {
          // The whole command, as an approval card draws it: every character
          // that is not text a mark (`printable`'s `'whole'`), and each of its
          // own lines a line, under the first — this is what is approved.
          const head = `${p.run}  ${printable(p.requestId)}  ${p.tier.padEnd(4)}  `
          const [first = '', ...more] = printableLines(p.summary, 'whole').split('\n')
          io.out(`${head}${first}`)
          for (const line of more) io.out(`${' '.repeat(head.length)}${line}`)
        }
      })
    })

  program
    .command('approve')
    .argument('<run>')
    .argument('<request>')
    .description(
      'Let a waiting command run. A dangerous one asks for its phrase at a terminal, and an agent’s lane is refused',
    )
    .action(async (runId: string, request: string) => {
      await withWorkbench(io, setExit, async (client) => {
        await approve(client, runId, request, typed(), process.env)
        io.out(`approved ${request}`)
      })
    })

  program
    .command('deny')
    .argument('<run>')
    .argument('<request>')
    .description('Refuse a waiting command')
    .option('--reason <text>', 'what to tell the agent instead')
    .action(async (runId: string, request: string, opts: { reason?: string }) => {
      await withWorkbench(io, setExit, async (client) => {
        await client.decideApproval(runId as RunId, request, {
          allow: false,
          ...(opts.reason ? { reason: opts.reason } : {}),
        })
        io.out(`denied ${request}`)
      })
    })
}

/** Find a task's worktree the same way status does: from git. */
async function worktreeOf(taskId: string, configPath: string): Promise<string | null> {
  const cfg = await loadConfig(configPath)
  if (!cfg.ok) return null
  const workspace = await collectStatus({
    config: cfg.config,
    now: Date.now(),
    home: homedir(),
    tadeHome: tadeHome(),
    cwd: process.cwd(),
    pr: false,
  })
  for (const project of workspace.projects) {
    const task = project.tasks.find((t) => t.id === taskId)
    if (task) return task.worktree
  }
  return null
}

function age(startedAt: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h`
}
