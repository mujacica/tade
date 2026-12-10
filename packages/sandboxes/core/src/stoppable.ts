import type { ExecOptions, Executed, Sandbox } from './port.ts'

// A program run to its end in a box that can also be stopped before then —
// built on `exec` alone, so it is the same on every provider. Ending the
// process out here that reaches the box does not end what it started in
// there (a gVisor box's `runsc exec`), so the stop is made inside: the program
// is started with a mark in its environment (`LINE_MARK`), which everything
// it starts inherits, and stopping it is a second `exec` that finds every
// process in the box carrying that mark and kills it — what it left running
// in the background included, which a process group would not hold.

/** The variable a stoppable program, and everything it starts, carries. */
export const LINE_MARK = 'TADE_LINE'

/**
 * Inside the box, as `sh -c`: every process whose environment holds the mark
 * (`$1`, as `NAME=value`) is stopped, then killed, until none is left. Stopped
 * first so none of them starts another between the look and the kill; looked
 * at again because one may have started another before it was stopped. GNU
 * grep reads `/proc/<pid>/environ` as NUL-ended lines (`-z`); a process that
 * ended meanwhile is a file that cannot be read, and is passed over. Exits 1
 * where some are still there after five passes.
 */
const STOP_MARKED = `m=$1; n=0
while [ "$n" -lt 5 ]; do
  ps=
  for f in $(grep -lzxF -e "$m" /proc/[0-9]*/environ 2>/dev/null); do
    p=\${f#/proc/}; ps="$ps \${p%/environ}"
  done
  [ -z "$ps" ] && exit 0
  kill -STOP $ps 2>/dev/null
  kill -KILL $ps 2>/dev/null
  n=$((n + 1))
done
exit 1`

/** How long a stop is given to find and kill what carries the mark. */
const STOP_MS = 30_000

export interface StoppableOptions extends ExecOptions {
  /** What this run is marked with: unique among what runs in the box. */
  mark: string
  /** Aborted, everything the program started in the box is killed. */
  signal?: AbortSignal
}

/** How a stoppable program ended: `stopped` where it was ended by its signal rather than on its own. */
export interface ExecutedStoppable extends Executed {
  stopped: boolean
}

/**
 * `argv` run to its end in `box`, as `exec` runs it, and killed — with
 * everything it started there — when `signal` is aborted. Rejects where the
 * stop itself could not be made, rather than waiting on a program that runs
 * on until its own limit.
 */
export function execStoppable(
  box: Sandbox,
  argv: readonly string[],
  options: StoppableOptions,
): Promise<ExecutedStoppable> {
  const { mark, signal, ...exec } = options
  const marked = `${LINE_MARK}=${mark}`
  let stopped = false
  return new Promise<ExecutedStoppable>((resolve, reject) => {
    const stop = () => {
      stopped = true
      box.exec(['sh', '-c', STOP_MARKED, 'stop', marked], { timeoutMs: STOP_MS, cwd: '/' }).then(
        (ran) => {
          if (ran.code !== 0) {
            reject(
              new Error(
                `what was running in ${box.info.id} could not all be stopped: ${said(ran)}`,
              ),
            )
          }
        },
        (cause: Error) =>
          reject(
            new Error(`what was running in ${box.info.id} could not be stopped: ${cause.message}`),
          ),
      )
    }
    signal?.addEventListener('abort', stop, { once: true })
    box
      .exec(argv, { ...exec, env: { ...exec.env, [LINE_MARK]: mark } })
      .then((ran) => resolve({ ...ran, stopped }), reject)
      .finally(() => signal?.removeEventListener('abort', stop))
    if (signal?.aborted) stop()
  })
}

/** What a stop that failed said, or that it said nothing. */
function said(ran: Executed): string {
  const words = `${ran.stderr}${ran.stdout}`.trim()
  if (ran.timedOut) return 'it ran out of time looking'
  return words || 'some were still there after five tries'
}
