import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { isWithin, realPath } from '../src/folders.ts'
import {
  fromGitBash,
  isBelow,
  isFullPath,
  isInside,
  isWholeDisk,
  slashed,
  under,
  withTilde,
} from '../src/paths.ts'

const ROOT = 'C:\\work\\shop'
const win = (path: string, root = ROOT) => isInside(path, root, 'windows')

describe('a path in a folder on Windows', () => {
  it.each([
    'C:\\work\\shop',
    'C:\\work\\shop\\',
    'C:\\work\\shop\\src\\a.ts',
    'c:\\WORK\\Shop\\src',
    'C:/work/shop/src/a.ts',
    'C:\\work\\shop\\..\\shop\\a',
    'C:\\work\\shop\\..foo',
    '\\\\?\\C:\\work\\shop\\a',
  ])('is in it: %s', (path) => expect(win(path)).toBe(true))

  it.each([
    ['a folder beside it', 'C:\\work\\shop-old\\a'],
    ['climbing out', 'C:\\work\\shop\\..\\bank\\a'],
    ['climbing out with /', 'C:/work/shop/../bank'],
    ['the folder above', 'C:\\work'],
    ['another drive', 'D:\\work\\shop\\a'],
    ['where the process stands on a drive', 'C:work\\shop\\a'],
    ['the drive alone', 'C:'],
    ['no drive', '\\work\\shop\\a'],
    ['a share of the same name', '\\\\work\\shop\\a'],
    ['a device', '\\\\.\\C:\\work\\shop\\a'],
    ['another stream of a file', 'C:\\work\\shop\\a:hidden'],
    ['a short name of it', 'C:\\work\\SHOP~1\\a'],
    ['as Git Bash writes it', '/c/work/shop/a'],
    ['nothing', ''],
  ])('is not in it: %s', (_, path) => expect(win(path)).toBe(false))

  it('has a share for a root, a drive for a root, and nothing in no folder', () => {
    expect(win('\\\\box\\code\\shop\\a', '\\\\BOX\\code\\shop')).toBe(true)
    expect(win('\\\\box\\other\\shop\\a', '\\\\box\\code')).toBe(false)
    expect(win('\\\\?\\UNC\\box\\code\\a', '\\\\box\\code')).toBe(true)
    expect(win('C:\\a', 'c:\\')).toBe(true)
    expect(win('D:\\a', 'C:\\')).toBe(false)
    expect(win('C:\\a', '')).toBe(false)
  })

  it('does not take letters that only look alike for the same', () => {
    expect(win('C:\\\u212Aey', 'C:\\key')).toBe(false)
    expect(win('C:\\stra\u00DFe', 'C:\\strasse')).toBe(false)
    expect(win('C:\\\u00C4rger', 'C:\\\u00E4rger')).toBe(true)
  })

  it('says what is left with /, and the dots Windows drops dropped', () => {
    expect(under('C:\\work\\shop\\src\\a.ts', ROOT, 'windows')).toBe('src/a.ts')
    expect(under('C:\\work\\shop\\.env. ', ROOT, 'windows')).toBe('.env')
    expect(isBelow(ROOT, ROOT, 'windows')).toBe(false)
  })
})

describe('a path in a folder on macOS and Linux', () => {
  it('is compared as it is written', () => {
    expect(isInside('/a/b', '/a', 'posix')).toBe(true)
    expect(isInside('/a', '/a', 'posix')).toBe(true)
    expect(isInside('/ab', '/a', 'posix')).toBe(false)
    expect(isInside('/A/b', '/a', 'posix')).toBe(false)
    expect(isInside('/a/b', '/', 'posix')).toBe(true)
    expect(isInside('/a\\b', '/a', 'posix')).toBe(false)
    expect(under('/a/b/c', '/a/', 'posix')).toBe('b/c')
    expect(isInside('/a', '', 'posix')).toBe(false)
  })
})

describe('the other questions about a path', () => {
  it('knows a whole disk and a full path', () => {
    expect(['C:\\', 'c:/', '\\\\box\\code'].map((p) => isWholeDisk(p, 'windows'))).toEqual([
      true,
      true,
      true,
    ])
    expect(isWholeDisk('C:\\a', 'windows')).toBe(false)
    expect(isWholeDisk('/', 'posix')).toBe(true)
    expect(['C:\\a', 'C:a', '/a', 'a'].map((p) => isFullPath(p, 'windows'))).toEqual([
      true,
      false,
      false,
      false,
    ])
  })

  it('shortens the home, and never where the home is a whole disk', () => {
    expect(withTilde('C:\\Users\\Me\\x\\y', 'c:\\users\\me', 'windows')).toBe('~/x/y')
    expect(withTilde('/home/me/x', '/home/me', 'posix')).toBe('~/x')
    expect(withTilde('/home/meg', '/home/me', 'posix')).toBe('/home/meg')
    expect(withTilde('/x', '/', 'posix')).toBe('/x')
  })

  it('puts / in what is said, on Windows alone', () => {
    expect(slashed('.githooks\\pre-commit', 'windows')).toBe('.githooks/pre-commit')
    expect(slashed('odd\\name', 'posix')).toBe('odd\\name')
  })

  it('reads a path as Git Bash writes one', () => {
    expect(fromGitBash('/c/work')).toBe('C:/work')
    expect(fromGitBash('/c')).toBe('C:\\')
    expect(fromGitBash('/cargo/x')).toBe('/cargo/x')
  })
})

describe('on this machine’s disk', () => {
  it('sees through a link out of a folder, and a folder that is not there yet', () => {
    const root = realpathSync.native(tmp('tade-paths-'))
    const [mine, theirs] = [join(root, 'mine'), join(root, 'theirs')]
    for (const dir of [mine, theirs]) mkdirSync(dir)
    // A junction needs no rights on Windows, where a link does.
    symlinkSync(theirs, join(mine, 'out'), 'junction')
    const through = realPath(join(mine, 'out', 'a.ts'))
    expect(isWithin(through, mine)).toBe(false)
    expect(isWithin(through, theirs)).toBe(true)
    expect(isWithin(realPath(join(mine, 'new', 'a.ts')), mine)).toBe(true)
    expect(isWithin(realPath(join(mine, '..', 'theirs')), mine)).toBe(false)
  })

  it.runIf(process.platform === 'win32')('finds a folder by any case', () => {
    const root = realpathSync.native(tmp('tade-paths-'))
    mkdirSync(join(root, 'Mine'))
    expect(isWithin(realPath(join(root.toUpperCase(), 'MINE', 'a')), join(root, 'Mine'))).toBe(true)
  })
})
