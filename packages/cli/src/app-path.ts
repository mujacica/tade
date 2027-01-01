import { homedir, userInfo } from 'node:os'
import { posix, win32 } from 'node:path'
import { type GitOn, installedGit, resolveCommand, runProgram } from '@tade/core'

// The PATH a Tade started by an app has.
//
// An app opened from the Finder or the Dock is given the system's bare one —
// `/usr/bin:/bin:/usr/sbin:/sbin` — which has neither Homebrew nor
// `~/.local/bin`, so a Tade it started would call git old and Claude Code
// missing on a machine that has both. The person's own shell knows where their
// programs are, so it is asked once, as their terminal asks it.

/** Printed before the PATH, so nothing a login says is read as one. */
const MARK = '__tade_path__'

/** How long a login shell may take: one that waits for an answer never gives one. */
const SHELL_MS = 5_000

/** Where programs are put on a Mac, for a shell that could not be asked. */
const USUAL = ['/opt/homebrew/bin', '/usr/local/bin']

/**
 * The PATH the person's login shell has; null for one that cannot be asked
 * that way, failed, or did not answer in time.
 */
export async function loginPath(
  opts: { shell?: string; env?: NodeJS.ProcessEnv; home?: string; timeoutMs?: number } = {},
): Promise<string | null> {
  const env = opts.env ?? process.env
  const home = opts.home ?? homedir()
  const shell = opts.shell ?? env.SHELL ?? userInfo().shell ?? ''
  if (!['zsh', 'bash', 'sh', 'dash', 'ksh', 'fish'].includes(shell.split('/').at(-1) ?? ''))
    return null
  const ran = await runProgram(shell, ['-l', '-i', '-c', `printf '\\n${MARK}%s\\n' "$PATH"`], {
    env: { ...env, TERM: 'dumb' },
    cwd: home,
    timeoutMs: opts.timeoutMs ?? SHELL_MS,
  })
  if (ran.missing || ran.timedOut) return null
  const line = ran.stdout.split('\n').find((one) => one.startsWith(MARK))
  return line?.slice(MARK.length).trim() || null
}

/**
 * The PATH everything Tade starts will have: the shell's order kept, then what
 * this process had, then where programs usually are. **Tade's own Node last**:
 * an agent in a project that wants the person's Node must find that one, and a
 * harness written for `node` still finds one where there is no other. On Windows
 * a PATH is split by `;`, and an app is given the person's own.
 */
export function appPath(
  login: string | null,
  had: string,
  node: string,
  home: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const { delimiter, dirname, isAbsolute, join } = platform === 'win32' ? win32 : posix
  const all = [login ?? '', had].flatMap((one) => one.split(delimiter))
  const usual = platform === 'win32' ? [] : USUAL
  return [...new Set([...all, join(home, '.local', 'bin'), ...usual, dirname(node)])]
    .filter((one) => isAbsolute(one))
    .join(delimiter)
}

/**
 * That PATH with an installed Git for Windows last, where no `git` is on it: one
 * installed since this process started is on no PATH it was given.
 */
export function pathWithGit(path: string, on: GitOn = {}): string {
  const git = installedGit(on)
  if (git === null || resolveCommand('git', { PATH: path }, { ...on, platform: 'win32' }))
    return path
  return [path, win32.dirname(git)].filter((one) => one !== '').join(win32.delimiter)
}
