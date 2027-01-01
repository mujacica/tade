import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { rename, renameSync } from '../src/rename.ts'

const refused = (code: string) => Object.assign(new Error(code), { code })

/** A rename refused so many times before it goes through. */
function held(times: number, code = 'EPERM') {
  let tried = 0
  return {
    tried: () => tried,
    move: () => {
      tried += 1
      if (tried <= times) throw refused(code)
    },
  }
}

describe('the one rename', () => {
  it('puts one file in place of another', async () => {
    const dir = tmp('tade-rename-')
    const [from, to] = [join(dir, 'new'), join(dir, 'f')]
    writeFileSync(to, 'old')
    writeFileSync(from, 'async')
    await rename(from, to)
    expect(readFileSync(to, 'utf8')).toBe('async')
    writeFileSync(from, 'sync')
    renameSync(from, to)
    expect(readFileSync(to, 'utf8')).toBe('sync')
    expect(existsSync(from)).toBe(false)
  })

  it('tries again on Windows while somebody holds the file', async () => {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      const [one, other] = [held(2, code), held(2, code)]
      await rename('a', 'b', { platform: 'win32', move: async () => one.move() })
      renameSync('a', 'b', { platform: 'win32', move: other.move })
      expect([one.tried(), other.tried()]).toEqual([3, 3])
    }
  })

  it('gives up with what Windows said, once it has been held too long', async () => {
    const [one, other] = [held(Infinity), held(Infinity)]
    await expect(
      rename('a', 'b', { platform: 'win32', move: async () => one.move() }),
    ).rejects.toThrow('EPERM')
    expect(() => renameSync('a', 'b', { platform: 'win32', move: other.move })).toThrow('EPERM')
    expect([one.tried(), other.tried()]).toEqual([8, 6])
  })

  it('tries once for anything else, and once everywhere else', async () => {
    for (const [platform, code] of [
      ['win32', 'ENOENT'],
      ['win32', 'EXDEV'],
      ['darwin', 'EPERM'],
      ['linux', 'EACCES'],
    ] as const) {
      const [one, other] = [held(1, code), held(1, code)]
      await expect(rename('a', 'b', { platform, move: async () => one.move() })).rejects.toThrow(
        code,
      )
      expect(() => renameSync('a', 'b', { platform, move: other.move })).toThrow(code)
      expect([one.tried(), other.tried()]).toEqual([1, 1])
    }
  })
})
