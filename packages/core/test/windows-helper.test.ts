import { win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inJob, WINDOWS_HELPER } from '../src/windows-helper.ts'

const git = 'C:\\Program Files\\Git\\cmd\\git.exe'
const windows = (...there: string[]) => ({
  platform: 'win32' as const,
  exists: (path: string) => there.includes(path),
  env: {},
})

describe('a program that ends with everything it started', () => {
  it('is run as it is where there are process groups', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const on = { platform, exists: () => true }
      expect(inJob('/usr/bin/git', ['status'], on)).toEqual({
        file: '/usr/bin/git',
        args: ['status'],
      })
    }
  })

  it('is run under Tade’s own program on Windows', () => {
    expect(win32.isAbsolute(git)).toBe(true)
    expect(inJob(git, ['log', 'a b'], windows(git, WINDOWS_HELPER))).toEqual({
      file: WINDOWS_HELPER,
      args: ['run', git, 'log', 'a b'],
    })
  })

  it('is left to fail in Node’s words where that program could not start it', () => {
    const script = 'C:\\tools\\pnpm.cmd'
    for (const [file, on] of [
      [git, windows(git)],
      [git, windows(WINDOWS_HELPER)],
      [script, windows(script, WINDOWS_HELPER)],
      ['no-such-program', windows(WINDOWS_HELPER)],
    ] as const)
      expect(inJob(file, ['x'], on)).toEqual({ file, args: ['x'] })
  })
})
