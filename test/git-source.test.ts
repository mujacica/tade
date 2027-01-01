import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { nameOf, TAR } from '../scripts/release/archive.ts'
import {
  archivesOf,
  gathered,
  LIMIT,
  lacking,
  type Package,
  packagesIn,
  packed,
  pinsIn,
  SOURCE_FILE,
  unmatched,
  WITHOUT,
  windowsRelease,
} from '../scripts/release/git-source.ts'
import { ROOT } from '../scripts/release/repo.ts'
import { NOT_KEPT } from '../scripts/release/windows.ts'

// The source of the Git in the Windows app, which a release has beside it. The
// archives are 0.9 GB, so none is downloaded here: what is held is that the
// list and the checksums are of the same packages, and everything that stops a
// release being made without them.

const scratch = mkdtempSync(join(tmpdir(), 'tade-git-source-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const licence = readFileSync(join(ROOT, 'scripts/licences/git-for-windows.txt'), 'utf8')
const pins = pinsIn(readFileSync(join(ROOT, 'scripts/release/git-source.sha256'), 'utf8'))
const packages = packagesIn(licence)
/** `etc/package-versions.txt` of the Git that is listed. */
const versions = [
  ...packages.map((one) => `${one.name} ${one.version}`),
  ...NOT_KEPT.map((one) => `${one} 1-1`),
].join('\r\n')

const one: Package = { name: 'which', version: '2.25-1', url: 'https://x.test/which.src.tar.gz' }

/** An archive as MSYS2 makes them, with these files in its one folder. */
function archive(name: string, folder: string, files: Record<string, string>): string {
  const at = mkdtempSync(join(scratch, 'made-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, folder, path)), { recursive: true })
    writeFileSync(join(at, folder, path), text)
  }
  execFileSync(TAR, ['-czf', join(at, name), '-C', at, folder])
  return join(at, name)
}

const inside = (tar: string): string[] =>
  execFileSync(TAR, ['-tf', tar], { encoding: 'utf8' }).split(/\r?\n/)

describe('the list of Git’s source', () => {
  it('has a checksum for the archive of every package, and for no other', () => {
    const archives = archivesOf(packages, pins)
    expect(archives.length).toBe(pins.size)
    expect(new Set(archives.map((each) => each.url))).toEqual(
      new Set(packages.map((each) => each.url)),
    )
    expect(new Set(pins.values()).size).toBe(pins.size)
  })

  it('is refused with a checksum missing, left over, or written wrongly', () => {
    const pin = ['which.src.tar.gz', 'a'.repeat(64)] as const
    expect(archivesOf([one, one], new Map([pin]))).toEqual([{ url: one.url, sha256: pin[1] }])
    expect(() => archivesOf([one], new Map())).toThrow('which.src.tar.gz has no checksum')
    expect(() => archivesOf([], new Map([pin]))).toThrow('which.src.tar.gz is of no package')
    expect(() => pinsIn('abc  which.src.tar.gz\n')).toThrow('not a checksum')
    const other = { ...one, url: 'https://y.test/which.src.tar.gz' }
    expect(() => archivesOf([one, other], new Map([pin]))).toThrow('one name')
  })

  it('is refused where a package has no source', () => {
    const said = '\nPACKAGES\n\nwhich 2.25-1\n  Licence: GPL\n\nLICENCE TEXTS\n'
    expect(() => packagesIn(said)).toThrow('which 2.25-1')
  })

  it('is of the packages Git says it has, but those nothing is kept of', () => {
    expect(unmatched(packages, versions)).toEqual([])
    expect(unmatched([one], 'which 2.25-1\ntig 2.6.1-1\n')).toEqual([])
    expect(unmatched([one], 'which 2.26-1\n')).toEqual([
      'which 2.26-1 is in Git and not in the list',
      'which 2.25-1 is not in this Git',
    ])
    const listed = packages.map((each) => each.name)
    expect(NOT_KEPT.filter((each) => listed.includes(each))).toEqual([])
  })

  it('is what the folder’s licences say is beside the app', () => {
    expect(licence).toContain(`\`${SOURCE_FILE}\``)
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(scripts['windows-release']).toBe('node scripts/release/git-source.ts')
  })

  // Their archives have no source of the libraries built into them, which is
  // only right while none of those asks for it. That was read in these versions:
  // one that moved is read again before its version is changed in the text.
  it('says which programs have libraries whose source is not there, and that none asks', () => {
    const said = licence.slice(0, licence.indexOf('\nPACKAGES\n'))
    expect(said).not.toContain('complete source')
    const copyleft = /General Public License|Mozilla Public License|\b[AL]?GPL|\bMPL\b/
    const asking = ['git-credential-manager', 'git-lfs'].map((name) => {
      const full = `mingw-w64-ucrt-x86_64-${name}`
      const version = packages.find((each) => each.name === full)?.version
      expect(said).toContain(`${name} ${version}`)
      const entry = licence.slice(licence.indexOf(`\n${full} `)).split('\n\n')[0] as string
      const texts = new Set([...entry.matchAll(/\[(\d+)\]/g)].map((each) => each[1] as string))
      expect(texts.size).toBeGreaterThan(5)
      return [...texts].filter((each) => {
        const at = licence.indexOf(`\n[${each}]\n`)
        expect(at).toBeGreaterThan(0)
        const next = licence.indexOf(`\n[${Number(each) + 1}]\n`, at)
        return copyleft.test(licence.slice(at, next === -1 ? undefined : next))
      })
    })
    // Skia's, for more than is in the DLLs: the text says what of it is not.
    expect(asking).toEqual([['85'], []])
    expect(said).toContain('[85]')
  })
})

describe('what is in a source archive', () => {
  const files = ['which/', 'which/PKGBUILD', 'which/which-2.25.tar.gz', 'which/repo/HEAD']
  const info = [
    'pkgbase = which',
    '\tpkgver = 2.25',
    '\tpkgrel = 1',
    '\tsource = https://x.test/which-2.25.tar.gz',
    '\tsource = git+https://x.test/repo.git#tag=v1',
    'pkgname = which',
  ].join('\n')

  it('is the script that builds it, each source that names, and the version here', () => {
    expect(lacking(files, info, [one])).toEqual([])
    expect(lacking(files.slice(2), info, [one])).toEqual(['the script that builds it'])
    expect(lacking(files.slice(0, 2), info, [one])).toEqual(['which-2.25.tar.gz', 'repo'])
    expect(lacking(files, info.replaceAll(/^\tsource.*$/gm, ''), [one])).toEqual(['any source'])
    expect(lacking(files, info, [{ ...one, version: '2.24-1' }])).toHaveLength(1)
    expect(lacking(files, info, [{ ...one, name: 'whence' }])).toHaveLength(1)
  })

  it('may be renamed by its script, and its version may have an epoch', () => {
    const renamed = info.replace('source = https', 'source = w.tar.gz::https')
    expect(lacking(files, renamed, [one])).toEqual(['w.tar.gz'])
    const epoch = `${info}\n\tepoch = 1`
    expect(lacking(files, epoch, [{ ...one, version: '1~2.25-1' }])).toEqual([])
  })
})

describe('the file a release uploads', () => {
  const list = join(scratch, 'list.txt')
  writeFileSync(list, 'the list')

  it('has every archive as it was published, with the list', () => {
    const which = archive('which-2.25-1.src.tar.gz', 'which', { PKGBUILD: 'build' })
    const out = join(scratch, 'whole/source.tar')
    packed([which], list, out)
    expect(inside(out).filter((each) => each !== '')).toEqual([
      'list.txt',
      'which-2.25-1.src.tar.gz',
    ])
    const got = execFileSync(TAR, ['-xOf', out, 'which-2.25-1.src.tar.gz'])
    expect(got.equals(readFileSync(which))).toBe(true)
  })

  it('has no file that may not be passed on, and is refused where that has moved', () => {
    const folder = 'mingw-w64-git-credential-manager'
    expect(Object.keys(WITHOUT)).toEqual([folder])
    const files = { PKGBUILD: 'build', 'v1.zip': 'source' }
    const name = `${folder}-1-1.src.tar.gz`
    const out = join(scratch, 'less/source.tar')
    packed([archive(name, folder, { ...files, 'gcm-win-x64-1.zip': 'built' })], list, out)
    expect(inside(out)).toContain(`${folder}/v1.zip`)
    expect(inside(out).join('\n')).not.toMatch(/gcm-win|\.src\.tar\.gz/)
    expect(() => packed([archive(name, folder, files)], list, out)).toThrow('has no gcm-win-x64')
  })

  it('is refused, and not kept, at GitHub’s limit for one file', () => {
    const out = join(scratch, 'big/source.tar')
    expect(LIMIT).toBe(2_147_483_648)
    expect(() => packed([], list, out, 100)).toThrow('a release takes under 100')
    expect(existsSync(out)).toBe(false)
  })
})

describe('a Windows release', () => {
  const which = archive('which-2.25-1.src.tar.gz', 'which', { PKGBUILD: 'build' })
  const made = (said: string) => async (opts: { out?: string }) => {
    const etc = join(opts.out as string, 'git/etc')
    mkdirSync(etc, { recursive: true })
    writeFileSync(join(etc, 'package-versions.txt'), said)
    writeFileSync(join(opts.out as string, 'bundle.json'), '{}')
  }
  const left = (out: string) => ['Tade', 'upload'].filter((each) => existsSync(join(out, each)))

  it('is the folder and the source, and may be made again over itself', async () => {
    const out = join(scratch, 'release')
    const by = { gathered: async () => [which], bundle: made(versions) }
    await windowsRelease({ out }, by)
    const { folder, source } = await windowsRelease({ out }, by)
    expect(existsSync(join(folder, 'bundle.json'))).toBe(true)
    expect(source).toBe(join(out, 'upload', SOURCE_FILE))
    expect(inside(source)).toContain('git-for-windows.txt')
  })

  it('is not made where an archive is another than the one pinned', async () => {
    const out = join(scratch, 'changed')
    const url = 'data:text/plain,hello'
    const dir = join(scratch, 'archives')
    const sha256 = createHash('sha256').update('other').digest('hex')
    const by = { gathered: () => gathered([{ url, sha256 }], dir), bundle: made(versions) }
    await expect(windowsRelease({ out }, by)).rejects.toThrow('not the one pinned')
    expect(left(out)).toEqual([])
    expect(existsSync(join(dir, nameOf(url)))).toBe(false)
  })

  it('leaves neither where the folder fails half made, or has another Git', async () => {
    const out = join(scratch, 'failed')
    const half = async (opts: { out?: string }) => {
      mkdirSync(opts.out as string, { recursive: true })
      throw new Error('half made')
    }
    const sources = async () => [which]
    await expect(windowsRelease({ out }, { gathered: sources, bundle: half })).rejects.toThrow(
      'half made',
    )
    expect(left(out)).toEqual([])
    const other = { gathered: sources, bundle: made('which 9-1') }
    await expect(windowsRelease({ out }, other)).rejects.toThrow('which 9-1 is in Git')
    expect(left(out)).toEqual([])
  })

  it('leaves alone a folder that is somebody’s own', async () => {
    const by = { gathered: async () => [which], bundle: made(versions) }
    for (const part of ['Tade', 'upload']) {
      const out = join(scratch, `mine-${part}`)
      mkdirSync(join(out, part), { recursive: true })
      writeFileSync(join(out, part, 'thesis.txt'), 'years')
      await expect(windowsRelease({ out }, by)).rejects.toThrow('left as it is')
      expect(existsSync(join(out, part, 'thesis.txt'))).toBe(true)
    }
  })

  it('is not what making the folder alone gives, which has to be asked for', () => {
    const script = join(ROOT, 'scripts/release/bundle.ts')
    const alone = () =>
      execFileSync(process.execPath, [script, '--platform', 'win32-x64'], { stdio: 'pipe' })
    expect(alone).toThrow('windows-release')
  })
})
