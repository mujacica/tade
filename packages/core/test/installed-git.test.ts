import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { gitPlaces, gitToldAt, installedGit } from '../src/git-places.ts'
import { askForGit, located, type RunResult, runProgram } from '../src/run.ts'
import { commandShell, shellRun } from '../src/shells.ts'

// Git for Windows, found where it is installed while the PATH says nothing of it: what a Tade that
// was running when somebody installed it has to do.

afterEach(() => gitToldAt([]))

const env = {
  Path: 'C:\\Windows\\System32',
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
}
const on = (...files: string[]) => ({
  platform: 'win32' as const,
  env,
  exists: (path: string) => files.includes(path),
})
const answering = (code: number, stdout: string): typeof runProgram =>
  (async (): Promise<RunResult> => ({
    code,
    stdout,
    stderr: '',
    timedOut: false,
    missing: false,
  })) as typeof runProgram
const base64 = (text: string) => `${Buffer.from(text).toString('base64')}\r\n`

describe('an installed Git for Windows', () => {
  it('is found for everybody, and for one person', () => {
    const all = 'C:\\Program Files\\Git\\cmd\\git.exe'
    const mine = 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\cmd\\git.exe'
    expect(installedGit(on(mine))).toBe(mine)
    expect(installedGit(on(mine, all))).toBe(all)
    expect(installedGit(on())).toBeNull()
    expect(installedGit({ ...on(all), platform: 'darwin' })).toBeNull()
  })

  it('is found in a folder somebody chose, once the registry has been asked', async () => {
    const chosen = 'D:\\Añadidos\\Git\\cmd\\git.exe'
    expect(installedGit(on(chosen))).toBeNull()
    const said = answering(0, base64('\nD:\\Añadidos\\Git\n'))
    expect(await askForGit(env, said, 'win32')).toEqual(['D:\\Añadidos\\Git'])
    expect(installedGit(on(chosen))).toBe(chosen)
    // An answer that failed takes nothing away, and nothing relative is ever looked in.
    expect(await askForGit(env, answering(1, ''), 'win32')).toEqual([])
    expect(installedGit(on(chosen))).toBe(chosen)
    expect(await askForGit(env, answering(0, base64('Git')), 'win32')).toEqual([])
    expect(gitPlaces(env)).not.toContain('Git')
  })

  it('is asked for nowhere but on Windows', async () => {
    const never = (() => {
      throw new Error('asked')
    }) as unknown as typeof runProgram
    expect(await askForGit(env, never, 'linux')).toEqual([])
  })
})

// The runner has the real one, installed by its makers' installer for everybody.
describe.runIf(process.platform === 'win32')('the real one, with no git on the PATH', () => {
  const windows = process.env.SystemRoot ?? 'C:\\Windows'
  const bare = {
    SystemRoot: windows,
    PATH: `${win32.join(windows, 'System32')};${windows}`,
    TEMP: process.env.TEMP,
  }
  const standard = { ...bare, ProgramFiles: process.env.ProgramFiles ?? 'C:\\Program Files' }
  const at = join(standard.ProgramFiles, 'Git', 'cmd', 'git.exe')

  it('runs from the standard folder, and in Git Bash', async () => {
    expect(located('git', standard).toLowerCase()).toBe(at.toLowerCase())
    const git = await runProgram('git', ['--version'], { env: standard })
    expect(git.stdout).toContain('git version')
    const run = shellRun('git --version && echo done | tr a-z A-Z', commandShell({ env: standard }))
    const bash = await runProgram(run.shell, run.args, { env: { ...standard, ...run.env } })
    expect(bash.stdout).toMatch(/git version[\s\S]*DONE/)
  })

  it('is named by the registry, and runs from there alone', async () => {
    const folders = await askForGit()
    expect(folders.some((one) => existsSync(join(one, 'cmd', 'git.exe')))).toBe(true)
    const git = await runProgram('git', ['--version'], { env: bare })
    expect(git.stdout).toContain('git version')
    expect(existsSync(commandShell({ env: bare }))).toBe(true)
  })
})
