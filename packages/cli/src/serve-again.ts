import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunOptions, RunResult } from '@tade/core'
import { type Again, nodeNamed } from './reloading.ts'

// `tade serve` starting itself again where no service keeps it, and what
// happens when the Tade it starts does not come up.
//
// A window that fails to come back has somebody at the screen reading why. A
// `tade serve` may have nobody but a phone, and the phone is reached through
// the very thing that failed. So there are two answers, one either side of the
// moment the old Tade is gone:
//
// - **Before**, the new code is started far enough to load everything and read
//   the config (`tade serve --starts`), while this one goes on answering
//   (`readyToStart`). One that would not start is refused, and said in the
//   conversation, where the phone shows it.
// - **After**, a start that ends before it is up is tried again
//   (`retryUntilUp`), each wait twice the last. The process is handed to `sh`
//   for the wait and back, by `execve` both times, so it keeps its pid and its
//   place in the terminal (`reloading.ts`) and ctrl+c ends the wait too. `sh`
//   asks `--starts` before each try, since code that will not even parse has
//   nothing of ours running to try again.
//
// Only a start that was a reload is retried: one somebody has just typed ends
// with its reason, as it always did.
//
// Loaded by `bin.ts` before anything else on such a start, so nothing here
// imports more than Node's own modules and types.

/** What a reloaded start is told of the tries before it. Taken out of the environment at once. */
export const TRY = 'TADE_SERVE_TRY'

/** The first wait after a start that failed, in seconds, and the longest. */
export const FIRST_WAIT_S = 5
export const LONGEST_WAIT_S = 300

/** How long a start may take before it is given up on: what the service's unit gives one. */
const UP_BY_MS = 300_000

/** How long loading everything, and installing, may take. */
const STARTS_MS = 120_000
const INSTALL_MS = 600_000

/** How many starts failed before this one, and what the last said. */
export interface Tried {
  failed: number
  why: string
}

export function triedFrom(text: string | undefined): Tried | null {
  if (!text) return null
  const [count = '', ...why] = text.split(' ')
  const failed = Number.parseInt(count, 10)
  return Number.isInteger(failed) && failed >= 0 ? { failed, why: why.join(' ') } : null
}

/** Seconds waited after the `failed`th start in a row that failed, counting from 1. */
export function waitAfter(failed: number): number {
  return Math.min(LONGEST_WAIT_S, FIRST_WAIT_S * 2 ** Math.min(failed - 1, 10))
}

/**
 * Wait, ask the new code whether it starts, and become it; the wait doubles
 * each time it does not. What is waited on runs beside `sh`, as a signal is
 * only acted on between commands, and is ended with it. The code asked is not
 * told it is a try, or it would try itself again.
 */
export const WAITING = `wait=$1; longest=$2; shift 2
trap 'kill $! 2>/dev/null; exit 130' INT TERM HUP
while :; do
  echo "tade serve did not start: trying again in $wait seconds, ctrl+c stops it." >&2
  sleep "$wait" & wait $!
  (unset TADE_SERVE_TRY; exec "$@" --starts) & wait $! && exec "$@"
  TADE_SERVE_TRY="$((\${TADE_SERVE_TRY%% *} + 1)) \${TADE_SERVE_TRY#* }"
  wait=$((wait * 2)); [ "$wait" -gt "$longest" ] && wait=$longest
done`

/** This process, as far as trying again needs it. */
export type Trying = Again & {
  on(event: 'exit', listener: (code: number) => void): unknown
  on(event: 'uncaughtExceptionMonitor', listener: (err: unknown) => void): unknown
  removeListener(event: 'exit', listener: (code: number) => void): unknown
}

/** A reloaded start under way: told why it failed, or that it is up. */
export interface Starting {
  tried: Tried
  failed(why: string): void
  /** It is up, or must not be tried again: from here on an end is an end. */
  settled(): void
}

let starting: Starting | null = null

/** The reloaded start this process is, or null for one somebody typed. */
export function reloadedStart(): Starting | null {
  return starting
}

/** Try this start again if the process ends before `settled`. Null where it is not a reload's. */
export function retryUntilUp(
  proc: Trying = process as unknown as Trying,
  upByMs: number = UP_BY_MS,
): Starting | null {
  const tried = triedFrom(proc.env[TRY])
  delete proc.env[TRY]
  // As it was handed over, before what is only this process's is taken out (`takeNotifySocket`).
  const env = { ...proc.env }
  if (tried === null || !proc.execve) return null
  let why = ''
  const late = setTimeout(() => {
    why ||= `it was not up after ${Math.round(upByMs / 1000)} seconds`
    proc.exit(1)
  }, upByMs)
  late.unref()
  const ended = (code: number) => {
    clearTimeout(late)
    proc.removeListener('exit', ended)
    // Everybody else listening for the end first: `execve` ends this program
    // in the middle of telling them, and the home's lock is one of them.
    proc.emit('exit', code)
    const failed = tried.failed + 1
    const said = why || `it exited ${code}`
    const node = nodeNamed(proc)
    proc.execve?.(
      '/bin/sh',
      [
        '/bin/sh',
        '-c',
        WAITING,
        'tade',
        String(waitAfter(failed)),
        String(LONGEST_WAIT_S),
        node,
        ...proc.execArgv,
        ...proc.argv.slice(1),
      ],
      { ...env, [TRY]: `${failed} ${oneLine(said)}` },
    )
  }
  proc.on('exit', ended)
  proc.on('uncaughtExceptionMonitor', (err) => {
    why = err instanceof Error ? err.message : String(err)
  })
  starting = {
    tried,
    failed: (said) => {
      why = said
    },
    settled: () => {
      clearTimeout(late)
      proc.removeListener('exit', ended)
      starting = null
    },
  }
  return starting
}

/** What the conversation says once a reload that failed is up after all; null where none failed. */
export function triedSays(tried: Tried | null): string | null {
  if (tried === null || tried.failed === 0) return null
  return `Tade is back, but ${tried.failed === 1 ? 'its first start' : `${tried.failed} starts`} after the reload failed. The last said: ${tried.why}`
}

type Run = (command: string, args: readonly string[], options: RunOptions) => Promise<RunResult>

/** What the lockfile holds, as a hash; null where there is none. */
export async function lockfileOf(checkout: string): Promise<string | null> {
  try {
    const text = await readFile(join(checkout, 'pnpm-lock.yaml'))
    return createHash('sha256').update(text).digest('hex')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/**
 * Everything the next Tade needs before this one may end: its dependencies
 * installed, where the lockfile of the checkout it runs from is not the one
 * this started on, and its code loading. Throws, in words, what stands in the
 * way — this Tade then goes on as it was.
 */
export function readyToStart(from: {
  /** The checkout it runs from; null for an installed Tade, which installs nothing. */
  checkout: string | null
  /** The lockfile it started on (`lockfileOf`). */
  lockfile: string | null
  run: Run
  proc?: Pick<Again, 'argv0' | 'execPath' | 'execArgv' | 'argv' | 'env'>
}): () => Promise<void> {
  const proc = from.proc ?? process
  let installed = from.lockfile
  const ready = async () => {
    if (from.checkout !== null) {
      const now = await lockfileOf(from.checkout)
      if (now !== null && now !== installed) {
        const ran = await from.run('pnpm', ['install', '--frozen-lockfile'], {
          cwd: from.checkout,
          // Nobody is there to answer what it might ask.
          env: { ...proc.env, CI: 'true' },
          timeoutMs: INSTALL_MS,
        })
        if (ran.code !== 0)
          throw new Error(
            `the lockfile changed and \`pnpm install\` failed, so this Tade goes on as it was: ${whyOf(ran)}`,
          )
        installed = now
      }
    }
    const ran = await from.run(
      nodeNamed(proc),
      [...proc.execArgv, ...proc.argv.slice(1), '--starts'],
      { timeoutMs: STARTS_MS },
    )
    // A Tade from before `--starts` loaded its command to say it has no such option.
    if (ran.code !== 0 && !ran.stderr.includes("unknown option '--starts'"))
      throw new Error(`the new Tade would not start, so this one goes on: ${whyOf(ran)}`)
  }
  // Asked from a phone while a commit is being made ready: one install, answered to both.
  let going: Promise<void> | null = null
  return () => {
    going ??= ready().finally(() => {
      going = null
    })
    return going
  }
}

/** Why a program failed, in a line: the error it named and where, or the first of what it said. */
export function whyOf(ran: RunResult): string {
  if (ran.missing) return 'it is not on PATH'
  if (ran.timedOut) return 'it did not finish in time'
  const lines = `${ran.stderr}\n${ran.stdout}`
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const error = lines.find((line) => /^\w*(?:Error|ERR_\w+)\b/.test(line))
  // A file that does not parse is named on the first line, above the error.
  const where = lines[0]?.startsWith('file://') ? ` (${lines[0]})` : ''
  return (
    oneLine(error ? `${error}${where}` : lines.slice(0, 3).join(' ')) || `it exited ${ran.code}`
  )
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 500)
}
