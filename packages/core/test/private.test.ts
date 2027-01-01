import { chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { narrow, narrowSync, ownersAlone } from '../src/private.ts'

const here = process.platform === 'win32'

function file(mode = 0o644): string {
  const path = join(tmp('tade-private-'), 'f')
  writeFileSync(path, 'x')
  chmodSync(path, mode)
  return path
}

describe('a file that is its owner’s alone', () => {
  it.skipIf(here)('is one whose mode says so, and narrowing makes it one', async () => {
    const [one, other] = [file(), file()]
    expect(ownersAlone(one)).toBe(false)
    await narrow(one)
    narrowSync(other)
    for (const path of [one, other]) {
      expect(ownersAlone(path)).toBe(true)
      expect(statSync(path).mode & 0o777).toBe(0o600)
    }
    const folder = join(tmp('tade-private-'), 'd')
    mkdirSync(folder, { mode: 0o755 })
    await narrow(folder, 0o700)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
  })

  it('is, on Windows, one in the person’s profile', () => {
    const on = {
      platform: 'win32',
      profile: 'C:\\Users\\amir',
      real: (path: string) => path,
    } as const
    expect(ownersAlone('C:\\Users\\amir\\.tade\\runs', on)).toBe(true)
    expect(ownersAlone('c:\\users\\AMIR\\.tade', on)).toBe(true)
    expect(ownersAlone('C:\\Users\\amir2\\.tade', on)).toBe(false)
    expect(ownersAlone('C:\\Users\\amir\\..\\Public', on)).toBe(false)
    expect(ownersAlone('D:\\Users\\amir\\.tade', on)).toBe(false)
    expect(ownersAlone('C:\\ProgramData\\tade', on)).toBe(false)
  })

  it('is asked about where its links lead', () => {
    const real = (path: string) => path.replace('C:\\Users\\amir\\out', 'D:\\shared')
    const on = { platform: 'win32', profile: 'C:\\Users\\amir', real } as const
    expect(ownersAlone('C:\\Users\\amir\\out\\f', on)).toBe(false)
  })

  it.skipIf(here)('is left as it is by narrowing on Windows, which has no modes', async () => {
    const path = file(0o644)
    await narrow(path, 0o600, { platform: 'win32' })
    narrowSync(path, 0o600, { platform: 'win32' })
    expect(statSync(path).mode & 0o777).toBe(0o644)
  })

  it.runIf(here)('is found in the real profile, and not in the system’s folder', () => {
    expect(ownersAlone(file())).toBe(true)
    expect(ownersAlone(process.env.SystemRoot ?? 'C:\\Windows')).toBe(false)
  })
})
