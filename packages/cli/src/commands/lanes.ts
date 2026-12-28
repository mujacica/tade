import { join } from 'node:path'
import {
  defaultConfigPath,
  type EventFilter,
  type LaneId,
  type LaneKind,
  loadConfig,
  printable,
  type TadeEvent,
  type TaskId,
  tadeHome,
} from '@tade/core'
import { serverHomeSays } from '@tade/status/server-home'
import type { Workbench } from '@tade/workbench'
import { weighJournal } from '@tade/workbench/compact'
import { readJournal } from '@tade/workbench/events'
import type { LaneRecord } from '@tade/workbench/registry'
import type { Command } from 'commander'
import { attachToLane } from '../attach.ts'
import { Exit, type Io } from '../io.ts'
import { withWorkbench } from '../with-workbench.ts'

/**
 * Open a lane again onto an agent its harness still holds. An agent is its agent host's and a lane
 * only a view of it, which under `pty` ended with the window that opened it: attaching from
 * another process is opening a new view, saying nothing to the agent (`reopenAgent`). Anything
 * else — a live lane, a shell, an agent nobody holds — is left for `attachToLane` to answer.
 */
async function viewHeldAgent(client: Workbench, lane: LaneId): Promise<void> {
  const record = client.lane(lane)
  if (!record || record.alive || record.kind !== 'agent') return
  const { lanes } = await client.workingAgents()
  if (!lanes.some((one) => one.id === lane)) return
  await client.reopenAgent({ task: record.task as TaskId, cwd: record.spec.cwd, pastLimit: true })
}

export function registerLanes(program: Command, io: Io, setExit: (code: number) => void): void {
  const withClient = (fn: (client: Workbench) => Promise<void>) => withWorkbench(io, setExit, fn)

  program
    .command('spawn')
    .argument('<lane>', 'lane id: <project>/<task>/<lane>, or <project>/<task>')
    .description('Start a process in a new lane')
    .requiredOption('--cmd <command...>', 'command and arguments to run')
    .option('--cwd <path>', 'working directory', process.cwd())
    .option('--kind <kind>', 'agent | server | tests | shell', 'shell')
    .option('--title <title>', 'lane title')
    .option('--json', 'machine-readable output')
    .action(
      async (
        lane: string,
        opts: { cmd: string[]; cwd: string; kind: string; title?: string; json?: boolean },
      ) => {
        const id = normaliseLaneId(lane, opts.kind)
        if (!id) {
          io.err(`invalid lane id: ${lane} (want <project>/<task>/<lane>)`)
          setExit(Exit.invalidInput)
          return
        }
        await withClient(async (client) => {
          const [command, ...args] = opts.cmd
          const record = await client.spawn({
            id: id as LaneId,
            task: id.split('/').slice(0, 2).join('/'),
            kind: opts.kind as LaneKind,
            cwd: opts.cwd,
            command: command!,
            args,
            ...(opts.title ? { title: opts.title } : {}),
          })
          if (opts.json) io.out(JSON.stringify(record, null, 2))
          else io.out(`${record.id}  pid ${record.pid}  attach: tade attach ${record.id}`)
        })
      },
    )

  program
    .command('lanes')
    .description('List lanes')
    .option('--task <task>', 'only lanes of this task')
    .option('--json', 'machine-readable output')
    .action(async (opts: { task?: string; json?: boolean }) => {
      await withClient(async (client) => {
        const lanes = await client.lanes(opts.task)
        if (opts.json) {
          io.out(JSON.stringify(lanes, null, 2))
          return
        }
        if (lanes.length === 0) {
          io.out('no lanes')
          return
        }
        const width = Math.max(...lanes.map((l) => l.id.length))
        for (const lane of lanes) io.out(formatLane(lane, width))
      })
    })

  program
    .command('kill')
    .argument('<lane>')
    .description('Stop a lane')
    .action(async (lane: string) => {
      await withClient(async (client) => {
        await client.closeLane(lane as LaneId)
        io.out(`${lane} closed`)
      })
    })

  program
    .command('attach')
    .argument('<lane>')
    .description('Attach your terminal to a lane (detach with Ctrl-\\ twice)')
    .action(async (lane: string) => {
      await withClient(async (client) => {
        await viewHeldAgent(client, lane as LaneId)
        const code = await attachToLane(client, lane as LaneId, io)
        if (code !== Exit.ok) setExit(code)
      })
    })

  program
    .command('logs')
    .description('Read the event log')
    .option('-f, --follow', 'stream new events')
    .option('--size', 'what the journal weighs, and which part of it is worth keeping')
    .option('--task <task>')
    .option('--lane <lane>')
    .option('--type <type...>', 'event types to include')
    .option('--min-urgency <urgency>', 'blocking | notable | routine | trace')
    .option('-n, --limit <n>', 'how many past events to show', '20')
    .option('--json', 'machine-readable output')
    .action(
      async (opts: {
        follow?: boolean
        size?: boolean
        task?: string
        lane?: string
        type?: string[]
        minUrgency?: string
        limit: string
        json?: boolean
      }) => {
        // A server's `events.jsonl` is one nobody writes, and its journal is in
        // segments this does not read (`server-home.ts`): `tade server log`.
        const server = await serverHomeSays(tadeHome(), 'tade logs')
        if (server !== null) {
          io.err(server)
          setExit(Exit.error)
          return
        }
        if (opts.size) return sayWhatItWeighs(io, opts.json === true)
        const filter: EventFilter = {
          ...(opts.task ? { task: opts.task } : {}),
          ...(opts.lane ? { lane: opts.lane } : {}),
          ...(opts.type ? { types: opts.type as EventFilter['types'] } : {}),
          ...(opts.minUrgency ? { minUrgency: opts.minUrgency as EventFilter['minUrgency'] } : {}),
          limit: Number(opts.limit),
        }
        const show = (e: TadeEvent) => io.out(opts.json ? JSON.stringify(e) : formatEvent(e))
        // Read the file rather than take the workbench: what happened is a
        // question, and you must be able to ask it with a window open.
        const home = tadeHome()
        let seen = 0
        for (const e of await readJournal(home, filter)) {
          show(e)
          seen = Math.max(seen, e.seq)
        }
        if (!opts.follow) return

        const { limit: _limit, ...live } = filter
        await new Promise<void>((resolve) => {
          const stop = () => {
            clearInterval(timer)
            resolve()
          }
          const timer = setInterval(async () => {
            for (const e of await readJournal(home, live).catch(() => [])) {
              if (e.seq <= seen) continue
              seen = e.seq
              show(e)
            }
          }, 250)
          process.once('SIGINT', stop)
          process.once('SIGTERM', stop)
        })
      },
    )
}

/**
 * What the journal costs, for somebody who came looking because a folder got
 * big — which is the moment the one fact nothing anywhere said is worth
 * saying: the index is derived and deleting it is always safe.
 */
async function sayWhatItWeighs(io: Io, json: boolean): Promise<void> {
  const home = tadeHome()
  const loaded = await loadConfig(defaultConfigPath())
  const maxMb = loaded.ok ? loaded.config.journal.max_mb : 16
  const weight = await weighJournal(join(home, 'events.jsonl'), { maxBytes: maxMb * 1_048_576 })
  if (json) {
    io.out(JSON.stringify({ ...weight, max_mb: maxMb }))
    return
  }
  const record = weight.lines - weight.sampled
  io.out(`${weight.path}  ${mb(weight.bytes)}  ${count(weight.lines)} lines`)
  io.out(
    `  ${count(weight.sampled)} (${mb(weight.sampledBytes)}) are sampled trace lines: lane byte` +
      ' counts, whose bytes live in scrollback, and panel opens, whose usage figures become lower' +
      ' bounds once old samples go.',
  )
  io.out(
    `  ${count(record)} (${mb(weight.bytes - weight.sampledBytes)}) are the only record there is` +
      ' of themselves — a commit, a check, a turn and what it cost, something you said — and' +
      ' none of those is ever dropped.',
  )
  io.out(
    weight.droppable > 0
      ? `  It may be ${maxMb} MB, so ${count(weight.droppable)} of the sampled lines` +
          ` (${mb(weight.droppableBytes)}) go the next time a window opens.`
      : `  It may be ${maxMb} MB, so nothing goes the next time a window opens.`,
  )
  io.out('')
  io.out(`${weight.indexPath}  ${mb(weight.indexBytes)}`)
  io.out(
    '  Derived from events.jsonl and rebuilt whenever the two disagree. Deleting it is always' +
      ' safe: it costs one rebuild the next time Tade opens, and nothing else.',
  )
}

function mb(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

function count(n: number): string {
  return n.toLocaleString('en-US')
}

/** `project/task` gets the lane name appended; `project/task/lane` passes through. */
export function normaliseLaneId(input: string, kind: string): string | null {
  const parts = input.split('/').filter(Boolean)
  if (parts.length === 3) return parts.join('/')
  if (parts.length === 2) return `${parts.join('/')}/${kind}`
  return null
}

function formatLane(lane: LaneRecord, width: number): string {
  const state = lane.alive
    ? 'running'
    : `exited${lane.exitCode === null ? '' : ` ${lane.exitCode}`}`
  const age = lane.startedAt ? ` ${duration(Date.now() - lane.startedAt)}` : ''
  return `${lane.id.padEnd(width)}  ${lane.kind.padEnd(6)}  ${state.padEnd(9)}${age}`
}

/**
 * One event as a line. Its detail is whatever was written down — a request's
 * id and who asked, a command an agent wanted, a Sentry title, a reviewer's
 * error — so the line is printed as text (`printable`).
 */
function formatEvent(e: TadeEvent): string {
  const where = e.lane ?? e.task ?? '-'
  const detail = Object.entries(e.detail)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ')
  return printable(
    `${e.ts}  ${e.urgency.padEnd(8)}  ${e.type.padEnd(18)}  ${where}  ${detail}`,
  ).trimEnd()
}

function duration(ms: number): string {
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}
