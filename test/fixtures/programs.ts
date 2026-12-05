import { ChildProcess } from 'node:child_process'
import { basename } from 'node:path'

// What a test's process starts, counted as programs: every asynchronous form —
// `runProgram`'s `spawn`, a `fork`, an `execFile` — ends at
// `ChildProcess.prototype.spawn`, which is patched rather than a module's
// exports for the reason `test/no-gui.ts` gives. The synchronous forms do not
// pass through it, and `test/spawns.test.ts` keeps them out of the window.

export interface Started {
  /** The program's own name, as `ps` would say it. */
  program: string
  args: readonly string[]
}

export interface Programs {
  /** Started since the last `from()`, in the order they were. */
  readonly started: readonly Started[]
  /** Started and not yet ended, whenever they were started. */
  readonly running: number
  /** Count from nought again. */
  from(): void
  stop(): void
}

type Spawn = (this: ChildProcess, options: { file?: string; args?: string[] }) => unknown

/** Every program started from now until `stop`. */
export function countPrograms(): Programs {
  const proto = ChildProcess.prototype as unknown as { spawn: Spawn }
  const real = proto.spawn
  let started: Started[] = []
  let running = 0
  proto.spawn = function (this: ChildProcess, options) {
    const answer = real.call(this, options)
    // `args` begins with the program's own name, as `argv` does.
    started.push({ program: basename(options.file ?? '?'), args: (options.args ?? []).slice(1) })
    running++
    // One that could not start says so with `error` and never exits.
    let ended = false
    const end = () => {
      if (!ended) running--
      ended = true
    }
    this.once('exit', end)
    this.once('error', end)
    return answer
  }
  return {
    get started() {
      return started
    },
    get running() {
      return running
    },
    from() {
      started = []
    },
    stop() {
      proto.spawn = real
    },
  }
}
