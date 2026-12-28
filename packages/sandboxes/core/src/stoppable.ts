import type { ExecOptions, Executed, Sandbox } from './port.ts'

// A program run to its end in a box that can also be stopped before then —
// built on `exec` alone, so it is the same on every provider. Ending the
// process out here that reaches the box does not end what it started in
// there (a gVisor box's `runsc exec`), so the stop is made inside: the program
// is started with a mark in its environment (`LINE_MARK`), which everything
// it starts inherits, and stopping it is a second `exec` that finds every
// process in the box carrying that mark and kills it — what it left running
// in the background included, which a process group would not hold.
//
// Where the box has no `/proc` (a none box on macOS) a process's environment
// is read with `ps -E`, which macOS leaves empty for its own signed programs —
// `sh`, `sleep` — so the mark is also in the arguments of a shell the program
// runs under (`RUN_MARKED`), which `ps` always shows, and what that shell
// started, and its process group, are stopped with it.
//
// **A program that runs past its deadline is stopped the same way.** A box's
// `exec` keeps its deadline inside the box with `timeout -s KILL`, and the
// `timeout` a box has is not always GNU's: uutils' (0.10, in the gVisor boxes
// agents work in) kills only the program it started with `-s KILL`. A related
// run past its forty minutes was written down `timed out` while its `vitest`
// and every worker went on in the box for hours, and what they held open kept
// the `exec` from answering until its own outer limit. So a deadline that
// ended it is followed by the same stop, and one it has not answered a moment
// after (`LATE_MS`) is stopped then; either way it answers once that is done.

/** The variable a stoppable program, and everything it starts, carries. */
export const LINE_MARK = 'TADE_LINE'

/**
 * The shell a stoppable program runs under, as `sh -c RUN_MARKED <mark> argv…`:
 * the mark is its `$0`, so in its arguments. It waits on the program rather
 * than becoming it, which a lone command would let `sh` do.
 */
const RUN_MARKED = '"$@"; exit $?'

/**
 * Where there is no `/proc`, as `awk`: the pids to stop, space-separated. What
 * it looks for is in the environment (`STOP_ENV`, `STOP_ARGS`), never in the
 * stop's arguments, where `ps` would find it and take the stop for the run. A
 * process is the run's if its arguments are the marked shell's, its
 * environment as `ps -E` prints it after the arguments holds the mark, it is
 * in the process group the marked shell leads, or its parent is the run's.
 * Exits 2 where `ps` listed nothing — not even this.
 */
const MARKED_BY_PS = `BEGIN {
  c = "ps -x -ww -o pid=,ppid=,pgid=,stat=,command="
  while ((c | getline l) > 0) {
    seen = 1
    split(l, f, " ")
    p = f[1]
    if (f[4] ~ /^Z/) continue
    cmd = l
    sub(/^ *[0-9]+ +[0-9]+ +[0-9]+ +[^ ]+ /, "", cmd)
    parent[p] = f[2]; group[p] = f[3]; bare[p] = cmd
    if (index(" " cmd " ", " -c " ENVIRON["TADE_STOP_ARGS"] " ")) root[p] = 1
  }
  close(c)
  if (!seen) exit 2
  c = "ps -x -wwE -o pid=,command="
  while ((c | getline l) > 0) {
    p = l
    sub(/^ */, "", p); sub(/ .*/, "", p)
    if (!(p in bare)) continue
    rest = l
    sub(/^ *[0-9]+ /, "", rest)
    # Another process under the same pid since the first look.
    if (substr(rest, 1, length(bare[p])) != bare[p]) continue
    if (index(" " substr(rest, length(bare[p]) + 1) " ", " " ENVIRON["TADE_STOP_ENV"] " ")) hit[p] = 1
  }
  close(c)
  for (p in root) hit[p] = 1
  for (p in group) if (group[p] in root) hit[p] = 1
  do {
    more = 0
    for (p in parent) if (!(p in hit) && (parent[p] in hit)) { hit[p] = 1; more = 1 }
  } while (more)
  for (p in hit) printf "%s ", p
}`

/**
 * Inside the box, as `sh -c`: every process carrying the mark — `STOP_ENV` in
 * its environment, or, without `/proc`, `STOP_ARGS` as its arguments
 * (`MARKED_BY_PS`) — is stopped, then killed, until none is left. Stopped
 * first so none of them starts another between the look and the kill; looked
 * at again because one may have started another before it was stopped. GNU
 * grep reads `/proc/<pid>/environ` as NUL-ended lines (`-z`); a process that
 * ended meanwhile is a file that cannot be read, and is passed over. Exits 1
 * where some are still there after five passes, 2 where it could not look.
 */
const STOP_MARKED = `n=0
marked() {
  if [ -r /proc/self/environ ]; then
    for f in $(grep -lzxF -e "$TADE_STOP_ENV" /proc/[0-9]*/environ 2>/dev/null); do
      p=\${f#/proc/}; printf '%s ' "\${p%/environ}"
    done
  else
    awk '${MARKED_BY_PS}'
  fi
}
while [ "$n" -lt 5 ]; do
  found=$(marked) || {
    echo "there is no /proc here, and ps could not list what is running" >&2
    exit 2
  }
  [ -z "$found" ] && exit 0
  kill -STOP $found 2>/dev/null
  kill -KILL $found 2>/dev/null
  n=$((n + 1))
done
exit 1`

/** What the stop looks for: the mark as `NAME=value`, and the marked shell's arguments after `-c`. */
const STOP_ENV = 'TADE_STOP_ENV'
const STOP_ARGS = 'TADE_STOP_ARGS'

/** How long a stop is given to find and kill what carries the mark. */
const STOP_MS = 30_000

/**
 * How long past its deadline a program's own `exec` is given to answer before
 * what carries its mark is stopped: the box's deadline goes first, so that it
 * is what says it timed out, and this only ends what that left behind.
 */
const LATE_MS = 2_000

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
 * everything it started there — when `signal` is aborted, or when it runs past
 * `timeoutMs`. Rejects where the stop itself could not be made, rather than
 * waiting on a program that runs on until its own limit.
 */
export function execStoppable(
  box: Pick<Sandbox, 'info' | 'exec' | 'stopMarked'>,
  argv: readonly string[],
  options: StoppableOptions,
): Promise<ExecutedStoppable> {
  const { mark, signal, ...exec } = options
  const marked = `${LINE_MARK}=${mark}`
  let stopped = false
  /**
   * Every process carrying the mark killed; rejects where that could not be
   * done. By the provider's own means where it has them (`Sandbox.stopMarked`),
   * for the deadline and the signal alike; otherwise from inside the box.
   */
  const stopMarked = (): Promise<void> =>
    box.stopMarked
      ? box.stopMarked(mark).catch((cause: Error) => {
          throw new Error(
            `what was running in ${box.info.id} could not all be stopped: ${cause.message}`,
          )
        })
      : stopFromInside()
  const stopFromInside = () =>
    box
      .exec(['sh', '-c', STOP_MARKED, 'stop'], {
        timeoutMs: STOP_MS,
        cwd: '/',
        env: { [STOP_ENV]: marked, [STOP_ARGS]: `${RUN_MARKED} ${marked}` },
      })
      .then(
        (ran) => {
          if (ran.code !== 0) {
            throw new Error(
              `what was running in ${box.info.id} could not all be stopped: ${said(ran)}`,
            )
          }
        },
        (cause: Error) => {
          throw new Error(
            `what was running in ${box.info.id} could not be stopped: ${cause.message}`,
          )
        },
      )
  return new Promise<ExecutedStoppable>((resolve, reject) => {
    const stop = () => {
      stopped = true
      stopMarked().catch(reject)
    }
    signal?.addEventListener('abort', stop, { once: true })
    // Past its deadline and a moment, and still not answered: what it started
    // is holding the box's output open, so it is stopped here (the top of this
    // file), and it is the deadline's, never a failure of its own.
    let late = false
    const deadline = exec.timeoutMs
    const lateTimer =
      deadline === undefined
        ? null
        : setTimeout(() => {
            if (stopped) return
            late = true
            stopMarked().catch(reject)
          }, deadline + LATE_MS)
    lateTimer?.unref?.()
    box
      .exec(['sh', '-c', RUN_MARKED, marked, ...argv], {
        ...exec,
        env: { ...exec.env, [LINE_MARK]: mark },
      })
      .then(async (ran) => {
        if (lateTimer) clearTimeout(lateTimer)
        signal?.removeEventListener('abort', stop)
        const timedOut = ran.timedOut || late
        // Ended by its deadline with nothing holding the output, what it left
        // in the background may still run: stopped before it is answered,
        // unless a stop already made did it.
        if (timedOut && !stopped && !late) await stopMarked()
        return { ...ran, code: timedOut ? null : ran.code, timedOut, stopped }
      })
      .then(resolve, reject)
      .finally(() => {
        if (lateTimer) clearTimeout(lateTimer)
        signal?.removeEventListener('abort', stop)
      })
    if (signal?.aborted) stop()
  })
}

/** What a stop that failed said, or that it said nothing. */
function said(ran: Executed): string {
  const words = `${ran.stderr}${ran.stdout}`.trim()
  if (ran.timedOut) return 'it ran out of time looking'
  return words || 'some were still there after five tries'
}
