import { describe, expect, it } from 'vitest'
import { gitToldAt } from '../src/git-places.ts'
import {
  commandShell,
  installLaunch,
  isTerminalShell,
  NO_GIT_BASH,
  type ShellOn,
  shellRun,
  terminalShell,
} from '../src/shells.ts'
import { envNamed, namesFile, resolveCommand } from '../src/which.ts'

const windows = (...files: string[]): ShellOn => {
  const has = (path: string) =>
    files.some((one) => one.toLowerCase() === path.replaceAll('/', '\\').toLowerCase())
  return { platform: 'win32', cwd: 'C:\\here', runs: has, exists: has }
}
const env = { Path: 'C:\\npm;"C:\\Program Files\\x";.;C:\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD;.JS' }

describe('a command on Windows', () => {
  it('takes an .exe from anywhere on PATH before a .cmd', () => {
    const on = windows('C:\\npm\\claude', 'C:\\npm\\claude.cmd', 'C:\\bin\\claude.exe')
    expect(resolveCommand('claude', env, on)).toBe('C:\\bin\\claude.exe')
  })

  it('takes a .cmd where that is all there is, and never a file with no ending or a script', () => {
    expect(resolveCommand('pnpm', env, windows('C:\\npm\\pnpm', 'C:\\npm\\pnpm.cmd'))).toBe(
      'C:\\npm\\pnpm.cmd',
    )
    expect(resolveCommand('x', env, windows('C:\\npm\\x', 'C:\\npm\\x.js'))).toBeNull()
  })

  it('takes one named with its ending, and a quoted folder', () => {
    const on = windows('C:\\Program Files\\x\\git.exe')
    expect(resolveCommand('git.exe', env, on)).toBe('C:\\Program Files\\x\\git.exe')
    expect(resolveCommand('git', env, on)).toBe('C:\\Program Files\\x\\git.exe')
  })

  it('reads a path as a path, whichever way it is written', () => {
    const on = windows('C:\\here\\tools\\a.exe')
    for (const said of ['C:\\here\\tools\\a', 'C:/here/tools/a.exe', 'tools\\a', './tools/a'])
      expect(resolveCommand(said, env, on), said).toBe(
        said.startsWith('C:/') ? 'C:/here/tools/a.exe' : 'C:\\here\\tools\\a.exe',
      )
  })

  it('never takes one from the folder Tade stands in', () => {
    expect(resolveCommand('git', env, windows('C:\\here\\git.exe'))).toBeNull()
  })

  it('works with no PATHEXT and no PATH', () => {
    expect(resolveCommand('a', { PATH: 'C:\\bin' }, windows('C:\\bin\\a.exe'))).toBe(
      'C:\\bin\\a.exe',
    )
    expect(resolveCommand('a', {}, windows('C:\\bin\\a.exe'))).toBeNull()
  })

  it('names a variable in any case there, and as written elsewhere', () => {
    expect(envNamed({ Path: 'x' }, 'PATH', 'win32')).toBe('x')
    expect(envNamed({ Path: 'x' }, 'PATH', 'linux')).toBeUndefined()
    expect(['a\\b', 'C:a', 'a/b', 'a'].map((one) => namesFile(one, 'win32'))).toEqual([
      true,
      true,
      true,
      false,
    ])
    expect(namesFile('a\\b', 'linux')).toBe(false)
  })
})

describe('the shell of an agent’s commands', () => {
  const git = { ProgramFiles: 'C:\\Program Files', Path: 'D:\\Git\\cmd;C:\\Windows\\System32' }
  const wsl = 'C:\\Windows\\System32\\bash.exe'

  it('is Git Bash, where Git is installed or beside the git on PATH', () => {
    const usual = 'C:\\Program Files\\Git\\bin\\bash.exe'
    expect(commandShell({ ...windows(usual, wsl), env: git })).toBe(usual)
    const beside = windows('D:\\Git\\cmd\\git.exe', 'D:\\Git\\bin\\bash.exe', wsl)
    expect(commandShell({ ...beside, env: git })).toBe('D:\\Git\\bin\\bash.exe')
  })

  it('is in the folder Git was installed in since, which no PATH says yet', () => {
    const all = { ...git, LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }
    const mine = 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'
    expect(commandShell({ ...windows(mine, wsl), env: all })).toBe(mine)
    gitToldAt(['E:\\tools\\Git'])
    const chosen = 'E:\\tools\\Git\\bin\\bash.exe'
    expect(commandShell({ ...windows(chosen, wsl), env: all })).toBe(chosen)
    gitToldAt([])
    expect(() => commandShell({ ...windows(chosen, wsl), env: all })).toThrow(NO_GIT_BASH)
  })

  it('is never the bash that starts Linux, and says what to install', () => {
    expect(() => commandShell({ ...windows(wsl), env: git })).toThrow(NO_GIT_BASH)
  })

  it('is bash or sh elsewhere, as before', () => {
    expect(commandShell({ platform: 'linux', exists: () => true })).toBe('/bin/bash')
    expect(commandShell({ platform: 'linux', exists: () => false })).toBe('sh')
    expect(shellRun('ls', '/bin/bash', 'darwin')).toEqual({
      shell: '/bin/bash',
      args: ['-c', 'ls'],
      env: {},
    })
  })

  it('is handed its line by variable on Windows, where a long argument is cut', () => {
    const run = shellRun('echo hi', 'b.exe', 'win32')
    expect(run.args.join(' ')).not.toContain('echo hi')
    expect(Object.values(run.env)).toEqual(['echo hi'])
  })

  it('runs a line on this machine, however long', async () => {
    const { runProgram } = await import('../src/run.ts')
    const run = shellRun(`printf '%s' '${'x'.repeat(20_000)}'; printf '[%s]' "$TADE_COMMAND"`)
    const ran = await runProgram(run.shell, run.args, { env: { ...process.env, ...run.env } })
    expect(ran.stdout).toBe(`${'x'.repeat(20_000)}[]`)
  })
})

describe('a terminal a person opens', () => {
  it('is PowerShell on Windows, the newer one first', () => {
    const old = 'C:\\bin\\powershell.exe'
    expect(terminalShell({ ...windows(old), env })).toEqual({ command: old, args: ['-NoLogo'] })
    expect(terminalShell({ ...windows(old, 'C:\\npm\\pwsh.exe'), env }).command).toBe(
      'C:\\npm\\pwsh.exe',
    )
    expect(terminalShell({ ...windows(), env: {} }).command).toMatch(/powershell\.exe$/)
  })

  it('is their login shell elsewhere', () => {
    const at = { platform: 'darwin' as const, env: { SHELL: '/bin/zsh' } }
    expect(terminalShell(at)).toEqual({ command: '/bin/zsh', args: ['-l'] })
    expect(isTerminalShell(['-l']) && isTerminalShell(['-NoLogo'])).toBe(true)
    expect(isTerminalShell(['-c', 'x']) || isTerminalShell(undefined)).toBe(false)
  })
})

describe('the shell a program install line runs in', () => {
  it('is PowerShell on Windows, with the exact line as one argument', () => {
    const old = 'C:\\bin\\powershell.exe'
    const line = 'irm https://claude.ai/install.ps1 | iex'
    expect(installLaunch(line, { ...windows(old), env })).toEqual({
      command: old,
      args: ['-NoLogo', '-Command', line],
    })
  })

  it('is /bin/sh elsewhere, exactly as before', () => {
    const line = 'curl -fsSL https://claude.ai/install.sh | bash'
    expect(installLaunch(line, { platform: 'darwin' })).toEqual({
      command: '/bin/sh',
      args: ['-c', line],
    })
    expect(installLaunch(line, { platform: 'linux' })).toEqual({
      command: '/bin/sh',
      args: ['-c', line],
    })
  })
})
