import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { claim, type LockHolder } from '@tade/checks-core'
import { USED_STAMP } from '@tade/core/shared-builds'

// A build in a project's shared build folder, one at a time (`@tade/core`'s
// `shared-builds.ts` has the why). An agent's shell runs a locked tool
// through this, so it waits its turn for the folder rather than two builds
// corrupting one:
//
//   node build-lock.ts <lock> <folder> <who> -- <program> [args...]
//
// The lock is claimed the way the checks claim a checkout (`claim`): a holder
// whose process is gone is nobody, so a crash locks nobody out, and the lock
// goes however this ends. Once it is had the folder is stamped (`USED_STAMP`),
// which is what tells the disk sweep somebody built there and when. The build
// gets this program's streams, and its exit is this program's.

/** How often a held folder is looked at again. */
export const LOOK_MS = 1000

/** Wait for the lock on one build folder, saying once whose build it waits for. */
export async function waitForBuild(
  lock: string,
  who: string,
  say: (line: string) => void,
  every = LOOK_MS,
): Promise<{ release(): Promise<void> }> {
  let told: LockHolder | null = null
  for (;;) {
    const got = await claim(lock, { what: who })
    if (!('held' in got)) return got
    if (told?.pid !== got.held.pid || told.what !== got.held.what) {
      told = got.held
      say(
        `Tade: waiting for ${got.held.what || `process ${got.held.pid}`}'s build in this folder, since ${got.held.at}, to finish.\n`,
      )
    }
    // Held, unlike the checks' pause: waiting for the folder is all this program is doing.
    await new Promise((next) => setTimeout(next, every))
  }
}

/** Take the lock, stamp the folder, run the build; its exit code. */
export async function lockedBuild(argv: readonly string[]): Promise<number> {
  const [lock, folder, who, dashes, program, ...args] = argv
  if (!lock || !folder || who === undefined || dashes !== '--' || !program) {
    process.stderr.write('build-lock: <lock> <folder> <who> -- <program> [args...]\n')
    return 2
  }
  const held = await waitForBuild(lock, who, (line) => process.stderr.write(line))
  try {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, USED_STAMP), `${who}\n`)
    return await new Promise<number>((done) => {
      const child = spawn(program, args, { stdio: 'inherit' })
      // Stopped is stopped: what stops this stops the build, and waits for it.
      for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
        process.on(signal, () => child.kill(signal))
      }
      child.on('error', (err) => {
        process.stderr.write(`build-lock: ${program} could not be started: ${err.message}\n`)
        done(127)
      })
      child.on('exit', (code, signal) => done(code ?? (signal ? 128 + signalNumber(signal) : 1)))
    })
  } finally {
    await held.release()
  }
}

function signalNumber(signal: NodeJS.Signals): number {
  return { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }[signal as string] ?? 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await lockedBuild(process.argv.slice(2))
}
