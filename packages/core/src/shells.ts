import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { type GitOn, gitPlaces, windowsPowerShell } from './git-places.ts'
import { askForGit } from './run.ts'
import { envNamed, resolveCommand } from './which.ts'

// Which shell runs what. An agent's commands, and Tade's own Unix lines, run
// in Git Bash on Windows. A program's install line is the exception: its
// declaration may name PowerShell, so setup runs it in PowerShell there. A
// terminal somebody opens is theirs: their login shell, and PowerShell on
// Windows.

/** A machine to choose a shell on: this one, unless a test says another. */
export type ShellOn = GitOn

export const NO_GIT_BASH =
  'there is no Git Bash on this machine, which agents run their commands in: install Git for Windows (https://git-scm.com/downloads/win)'

/** `bash.exe` in a folder of Windows' own starts Linux (WSL), which has none of this machine's programs. */
const startsLinux = (path: string): boolean =>
  /\\(?:system32|sysnative|windowsapps)\\/i.test(win32.normalize(path))

/**
 * Git Bash: where Git is installed by default, then beside the `git` on `PATH`, then on `PATH`
 * itself, then wherever else its installer puts it, which a `PATH` older than it does not say.
 */
export function gitBash(on: ShellOn): string | null {
  const env = on.env ?? process.env
  const exists = on.exists ?? existsSync
  const roots = ['ProgramFiles', 'ProgramFiles(x86)'].flatMap((name) => {
    const at = envNamed(env, name, 'win32')
    return at ? [win32.join(at, 'Git')] : []
  })
  const git = resolveCommand('git.exe', env, { ...on, platform: 'win32' })
  // `<Git>\cmd\git.exe`, `<Git>\bin\git.exe` or `<Git>\mingw64\bin\git.exe`.
  if (git) roots.push(win32.join(git, '..', '..'), win32.join(git, '..', '..', '..'))
  for (const root of roots) {
    const bash = win32.join(root, 'bin', 'bash.exe')
    if (exists(bash)) return bash
  }
  const found = resolveCommand('bash.exe', env, { ...on, platform: 'win32' })
  if (found && !startsLinux(found)) return found
  const all = gitPlaces(env).map((root) => win32.join(root, 'bin', 'bash.exe'))
  return all.find((one) => exists(one)) ?? null
}

/** The shell a command line is run in, by path. Throws in words on a Windows with no Git Bash. */
export function commandShell(on: ShellOn = {}): string {
  if ((on.platform ?? process.platform) !== 'win32')
    return (on.exists ?? existsSync)('/bin/bash') ? '/bin/bash' : 'sh'
  const bash = gitBash(on)
  if (bash === null) throw new Error(NO_GIT_BASH)
  return bash
}

/** The same for an agent's command, which can wait for the registry to be asked (`askForGit`). */
export async function agentShell(): Promise<string> {
  if (process.platform === 'win32' && gitBash({}) === null) {
    const { failed } = await askForGit()
    if (failed !== null)
      throw new Error(
        `${NO_GIT_BASH}. Or it is in a folder Windows could not be asked for: ${failed}`,
      )
  }
  return commandShell()
}

/** `/bin/sh`, and Git Bash on Windows: for a script Tade wrote, with arguments of its own. */
export const scriptShell = (on: ShellOn = {}): string =>
  (on.platform ?? process.platform) === 'win32' ? commandShell(on) : '/bin/sh'

export interface ShellRun {
  shell: string
  args: string[]
  /** What goes in its environment besides. */
  env: Record<string, string>
}

const COMMAND_ENV = 'TADE_COMMAND'
const FROM_ENV = `eval -- "unset ${COMMAND_ENV}; $${COMMAND_ENV}"`

/**
 * How `shell` runs a command line. Git Bash silently cuts an argument past
 * about 8 KB, so there the line goes in a variable, which the command it runs
 * does not inherit: Pi Durable does the same (`env/node.js`).
 */
export function shellRun(
  line: string,
  shell: string = commandShell(),
  platform: NodeJS.Platform = process.platform,
): ShellRun {
  return platform === 'win32'
    ? { shell, args: ['-c', FROM_ENV], env: { [COMMAND_ENV]: line } }
    : { shell, args: ['-c', line], env: {} }
}

/** What a terminal a person opens runs. */
export function terminalShell(on: ShellOn = {}): { command: string; args: string[] } {
  const env = on.env ?? process.env
  if ((on.platform ?? process.platform) !== 'win32')
    return { command: env.SHELL ?? '/bin/sh', args: ['-l'] }
  const found =
    resolveCommand('pwsh.exe', env, { ...on, platform: 'win32' }) ??
    resolveCommand('powershell.exe', env, { ...on, platform: 'win32' })
  return { command: found ?? windowsPowerShell(env), args: ['-NoLogo'] }
}

/** How setup runs a program's install line: PowerShell on Windows, `/bin/sh` elsewhere. */
export function installLaunch(line: string, on: ShellOn = {}): { command: string; args: string[] } {
  if ((on.platform ?? process.platform) === 'win32') {
    const shell = terminalShell(on)
    return { command: shell.command, args: [...shell.args, '-Command', line] }
  }
  return { command: scriptShell(on), args: ['-c', line] }
}

/** Whether a lane was started as `terminalShell` starts one: by its arguments, on any machine. */
export const isTerminalShell = (args: readonly string[] | undefined): boolean =>
  args?.length === 1 && (args[0] === '-l' || args[0] === '-NoLogo')
