import { spawn } from 'node:child_process'
import { openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renameSync } from '@tade/core/rename'

// What holds one command a durable agent runs, so the command outlives the agent host.
//
//   node keeper.ts <call folder>
//
// The host (`calls.ts`) writes what to run into the folder (`spec.json`) and starts this detached,
// in its own process group, with nothing of the host's open: so a host that restarts, crashes or
// is upgraded leaves the command running, and the next host finds the folder and reads on. What
// the command prints goes to `out`, both streams in the order they came; how it ended goes to
// `exit.json`, written whole (a rename), so a reader sees it or does not.
//
// The command runs in a group of its own under this one, so stopping it — a deadline, Escape — is
// ending that group, and this still writes down how it ended. A hang-up or ^C meant for a terminal
// is not for it: only the host's SIGTERM stops it.

export interface KeptSpec {
  shell: string
  args: string[]
  cwd: string
  /** When it is stopped for taking too long, as a clock time; null for never. */
  deadline: number | null
}

export interface KeptExit {
  code: number | null
  signal: string | null
  timedOut: boolean
  /** Stopped by the host: Escape, or the agent stopped. */
  stopped: boolean
  /** It never started: why. */
  error?: string
}

const [folder] = process.argv.slice(2)
if (!folder) {
  process.stderr.write('usage: keeper.ts <call folder>\n')
  process.exit(2)
}

function ended(exit: KeptExit): never {
  const tmp = join(folder as string, `.exit-${process.pid}`)
  writeFileSync(tmp, JSON.stringify(exit), { mode: 0o600 })
  renameSync(tmp, join(folder as string, 'exit.json'))
  process.exit(0)
}

// Its pid first, before anything can fail: a host that finds the folder knows somebody holds it.
writeFileSync(join(folder, 'pid'), String(process.pid), { mode: 0o600 })

let spec: KeptSpec
try {
  spec = JSON.parse(readFileSync(join(folder, 'spec.json'), 'utf8')) as KeptSpec
} catch (err) {
  ended({ code: null, signal: null, timedOut: false, stopped: false, error: String(err) })
}

const out = openSync(join(folder, 'out'), 'a', 0o600)
const child = spawn(spec.shell, spec.args, {
  cwd: spec.cwd,
  // The keeper's own environment, which the host gave it: nothing of it is in a file.
  env: process.env,
  stdio: ['ignore', out, out],
  detached: true,
})
let timedOut = false
let stopped = false

/**
 * Whether a command whose group answered EPERM has ended and is only not reaped yet: macOS answers
 * that for a group with nothing left alive in it, as it does for one that is not ours. The command
 * itself tells them apart: one that has ended may be signalled, and one not ours may not. (Ours and
 * alive, it would have taken the group's signal.) Its `exit` is on its way.
 */
function unreaped(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

const kill = () => {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch (err) {
    // The group gone already is what killing it was for; anything else is not.
    const { code } = err as NodeJS.ErrnoException
    if (code !== 'ESRCH' && !(code === 'EPERM' && unreaped(child.pid))) throw err
  }
}

child.on('error', (err) =>
  ended({ code: null, signal: null, timedOut: false, stopped: false, error: err.message }),
)
child.on('exit', (code, signal) => ended({ code, signal, timedOut, stopped }))

if (spec.deadline !== null) {
  const timer = setTimeout(
    () => {
      timedOut = true
      kill()
    },
    Math.max(0, spec.deadline - Date.now()),
  )
  timer.unref()
}
process.on('SIGTERM', () => {
  stopped = true
  kill()
})
for (const signal of ['SIGHUP', 'SIGINT'] as const) process.on(signal, () => {})
