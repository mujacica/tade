import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll } from 'vitest'
import { isInside } from '../packages/core/src/paths.ts'
import { madeByThisProcess } from './own-tmp.ts'

// A test file ends the agent hosts it started, when it ends.
//
// A durable agent's lane starts its home's agent host (`harnesses/durable/src/host.ts`) detached,
// in its own session, and the host ends itself only once it has held nothing for ten minutes: that
// is what makes closing Tade harmless, and it is the same for a test's home. So every test that
// opened a lane, closed a workbench or reached a host left one running, 7 to 27 per CI shard,
// each a node process holding its memory until the suite's teardown found it naming the root and
// killed it (`stopNaming`). Teaching each of them to call `endDurableHost` is a promise every new
// test has to keep; this is one place none can forget.
//
// Only the hosts whose home this process made (`madeByThisProcess`), because the other workers run
// other files in the same root at the same time, and their hosts are holding their agents.
//
// Loaded by every test file (`setupFiles` in `vitest.config.ts`), after `made-here.ts`.

// This path is only compared against process arguments, never launched or read here.
// Reserve `new URL(…ts, import.meta.url)` for real launches: the related graph
// follows those, turning a change to the host into a change to every test's setup.
export const HOST_PROGRAM = resolve(
  import.meta.dirname,
  '../packages/harnesses/durable/src/host.ts',
)

/** How long a host has to close its agents on SIGTERM before it is killed. */
const CLOSE_MS = 5_000

/** A running agent host: its pid and the folder of the stores it holds. */
export interface RunningHost {
  pid: number
  dir: string
}

/** Every agent host running on this machine, from one `ps`. */
export async function runningHosts(program = HOST_PROGRAM): Promise<RunningHost[]> {
  const { stdout } = await promisify(execFile)('ps', ['-A', '-ww', '-o', 'pid=,command='], {
    maxBuffer: 64 * 1024 * 1024,
  })
  const hosts: RunningHost[] = []
  for (const line of stdout.split('\n')) {
    const at = /^\s*(\d+)\s+(.*)$/.exec(line)
    const command = at?.[2] ?? ''
    const from = command.indexOf(` ${program} `)
    if (!at || from < 0) continue
    const dir = command.slice(from + program.length + 2).split(/\s+/)[0]
    if (dir) hosts.push({ pid: Number(at[1]), dir })
  }
  return hosts
}

/** Whether `dir` is one of `made` or under one, as the path it really is too. */
function inside(dir: string, made: ReadonlySet<string>): boolean {
  let real = dir
  try {
    real = realpathSync(dir)
  } catch {
    // Its folder gone already: only the name it was started with can be compared.
  }
  return [...made].some((one) => [dir, real].some((path) => isInside(path, one)))
}

/**
 * End every agent host holding stores under a folder in `made`, as Tade ends one (SIGTERM: its
 * agents are closed, its socket and lock taken away), and kill one still there past `within`.
 * Answers the pids it ended.
 */
export async function endHostsIn(
  made: ReadonlySet<string>,
  opts: { within?: number; program?: string } = {},
): Promise<number[]> {
  if (made.size === 0) return []
  const ours = (await runningHosts(opts.program)).filter((host) => inside(host.dir, made))
  for (const { pid } of ours) signal(pid, 'SIGTERM')
  const until = Date.now() + (opts.within ?? CLOSE_MS)
  let left = ours.filter(({ pid }) => alive(pid))
  while (left.length > 0 && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    left = left.filter(({ pid }) => alive(pid))
  }
  for (const { pid } of left) signal(pid, 'SIGKILL')
  return ours.map(({ pid }) => pid)
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch {
    // Ended by itself since the listing.
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

afterAll(async () => {
  await endHostsIn(madeByThisProcess())
})
