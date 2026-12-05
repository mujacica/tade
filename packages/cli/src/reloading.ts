// A reload is this process starting again, never a second one beside it.
//
// It used to start a new `tade` detached and end: the new one was in a session
// of its own, the shell took the terminal back the moment the old one ended,
// and two programs read one keyboard. Whatever the shell read never reached the
// window, the half of a mouse report or a reply the window read instead was
// typed into the line as numbers and punctuation, and ctrl+c went to the shell.
// A child that is not detached is no better: the shell waits for the process
// it started, not for its children, and takes the terminal back all the same.
//
// The terminal is the process's, so the process is what stays: `execve` puts
// the new window in this one, with its pid, its place in the foreground and
// its standard streams, and the shell never sees anything end. The same pid is
// also why agents still running find the reloaded window: their way back
// (`TADE_SOCKET`) is named after it.
//
// What exiting does is done first, since `execve` does none of it: everything
// listening for `exit` is told (what `runProgram` started, the locks this
// process holds), because a pid that never ends can never be found gone.
//
// Which Node is the one the command named, looked up again, never
// `process.execPath`: that is the file the name led to when this process
// started, and a package manager moves on under a running Tade. Homebrew's
// `/opt/homebrew/bin/node` leads to `Cellar/node/<version>/bin/node`, and an
// upgrade deletes the old version's folder, so a reload after one asked for a
// file that was gone (TADE-11). Looking the name up as the shell did reloads
// into the Node that `tade` would start on now.

import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'

/** What starting again needs of the process, which a test may stand in for. */
export interface Again {
  execPath: string
  /** What the command named Node as: `node` from a shebang or `pnpm tade`. */
  argv0: string
  execArgv: readonly string[]
  argv: readonly string[]
  env: NodeJS.ProcessEnv
  /** Absent where Node has none: Windows. */
  execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => never
  emit(event: 'exit', code: number): unknown
  stderr: { write(text: string): unknown }
  exit(code: number): never
}

/**
 * Run this command again in place of this process, with the arguments and the
 * Node flags it was started with. Call it last: once the window has given the
 * terminal back and everything has closed.
 */
export function startAgain(proc: Again = process as unknown as Again): never {
  if (!proc.execve) {
    proc.stderr.write('Tade cannot start itself again here: run `tade` again.\n')
    return proc.exit(0)
  }
  // What exiting would have run, run here, once: nothing after `execve` is
  // this program.
  proc.emit('exit', 0)
  const node = nodeNamed(proc)
  return proc.execve(node, [node, ...proc.execArgv, ...proc.argv.slice(1)], { ...proc.env })
}

/**
 * The Node the command named, found the way the shell found it: a path as
 * written, a bare name on `PATH`. `execve` searches nothing, so it needs the
 * file. Where the name leads nowhere runnable, the file this process started
 * from is all there is.
 */
export function nodeNamed(proc: Pick<Again, 'argv0' | 'execPath' | 'env'>): string {
  const name = proc.argv0
  if (!name) return proc.execPath
  const candidates = name.includes('/')
    ? [isAbsolute(name) ? name : resolve(name)]
    : (proc.env.PATH ?? '')
        .split(delimiter)
        .filter((dir) => dir !== '')
        .map((dir) => join(dir, name))
  return candidates.find(runnable) ?? proc.execPath
}

/** What `access` answers for a file that is not a Node to start: none there, or not ours to run. */
const NOT_RUNNABLE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'])

function runnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch (err) {
    if (NOT_RUNNABLE.has((err as NodeJS.ErrnoException).code ?? '')) return false
    throw err
  }
}
