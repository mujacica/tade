import { spawn } from 'node:child_process'
import type { Executed } from './port.ts'

/**
 * A program on this machine run to its end, its output kept, its standard
 * input fed and closed, and killed — with everything it started — past its
 * deadline. What a provider's `exec` is built on: the work is inside the box,
 * the program that reaches it is here.
 *
 * It never throws for the program failing, only for it never starting.
 */
export function collect(
  argv: readonly string[],
  options: {
    cwd?: string
    env: NodeJS.ProcessEnv
    stdin?: Uint8Array | string
    timeoutMs?: number
  },
): Promise<Executed> {
  const [file, ...args] = argv
  if (!file) return Promise.reject(new Error('there is no program to run'))
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so a deadline ends what it started too.
      detached: true,
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let timedOut = false
    const timer =
      options.timeoutMs === undefined
        ? null
        : setTimeout(() => {
            timedOut = true
            try {
              process.kill(-(child.pid as number), 'SIGKILL')
            } catch (cause) {
              // Already gone between the deadline and the kill is what was wanted;
              // anything else is a kill that did not happen.
              if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') throw cause
            }
          }, options.timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', (cause) => {
      if (timer) clearTimeout(timer)
      reject(cause)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      resolve({
        code: timedOut ? null : code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timedOut,
      })
    })
    // A program that never reads its input closes the pipe first; that is not a failure of the run.
    child.stdin.on('error', () => {})
    child.stdin.end(options.stdin ?? '')
  })
}

/** The environment every box's process starts from, beneath what its spec names. */
export function baseEnv(over: {
  home: string
  user: string
  provider: string
  path?: string
}): Record<string, string> {
  return {
    PATH: over.path ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: over.home,
    USER: over.user,
    LOGNAME: over.user,
    LANG: 'C.UTF-8',
    // How a program in a box knows it is in one, and which: told, never sniffed.
    TADE_SANDBOX: over.provider,
  }
}

/**
 * Whether a file operation failed because the thing is not there (or, with
 * `denied`, is not this user's to touch) — the one answer a look may turn into
 * "no". Anything else is a look that failed, and is thrown.
 */
export function isMissing(cause: unknown, denied = false): boolean {
  const code = (cause as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return true
  return denied && (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
}
