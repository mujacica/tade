import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ARCHIVES, type Archive, downloaded, fetched, nameOf, sha256Of, TAR } from './archive.ts'
import { bundle } from './bundle.ts'
import { ROOT } from './repo.ts'
import { GIT_VERSION, NOT_KEPT, named } from './windows.ts'

// The Windows app has Git in it, and the licences of Git and much of what comes
// with it ask whoever passes them on for their source. So a release has it
// beside the app, and this is the one command that makes what a release is made
// of: the folder and the source together, or neither.
//
//   pnpm run windows-release --helper <tade-windows.exe> [--out <dir>] [--version <x.y.z>]
//   pnpm run windows-release --pin       after moving Git: look in each new archive, and pin it
//
//   <out>/Tade/      the folder (`bundle.ts`), for the app to carry
//   <out>/upload/    what the release uploads beside the app, every file of it
//
// Every package is in it, not only the ones whose licence asks: the rest add
// little, and nobody has to judge which those are. `git-for-windows.txt` is the
// list, and `git-source.sha256` what each archive must be.

const LICENCE = join(ROOT, 'scripts/licences/git-for-windows.txt')
const PINS = join(ROOT, 'scripts/release/git-source.sha256')

/** What a release uploads, as `git-for-windows.txt` names it. */
export const SOURCE_FILE = `git-source-${GIT_VERSION}.tar`

/** GitHub takes a file for a release only under this. */
export const LIMIT = 2 * 1024 ** 3

/**
 * What an archive's makers put in it that is not source and may not be passed
 * on, by the folder in the archive: the built credential manager has the
 * `msalruntime.dll` that `LEFT_OUT` names.
 */
export const WITHOUT: Readonly<Record<string, string>> = {
  'mingw-w64-git-credential-manager': 'gcm-win-x64-*.zip',
}

export interface Package {
  name: string
  version: string
  /** The address of its source. */
  url: string
}

/** Every package `git-for-windows.txt` names. One it says no source for is an error. */
export function packagesIn(licence: string): Package[] {
  const part = licence.slice(
    licence.indexOf('\nPACKAGES\n') + 10,
    licence.indexOf('\nLICENCE TEXTS\n'),
  )
  return part
    .trim()
    .split('\n\n')
    .map((one) => {
      const [, name, version] = one.match(/^(\S+) (\S+)\n/) ?? []
      const url = one.match(/\n {2}Source: (https:\/\/\S+)/)?.[1]
      if (name === undefined || version === undefined || url === undefined)
        throw new Error(`a package with no name, version or source: ${one.split('\n')[0]}`)
      return { name, version, url }
    })
}

/** Checksums by file name, as `shasum` writes them. */
export function pinsIn(text: string): Map<string, string> {
  return new Map(
    text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => {
        const [, sha256, name] = line.match(/^([0-9a-f]{64}) {2}(\S+)$/) ?? []
        if (sha256 === undefined || name === undefined) throw new Error(`not a checksum: ${line}`)
        return [name, sha256]
      }),
  )
}

/** The archives of these packages, each once, with its checksum. One without, or one too many, is an error. */
export function archivesOf(
  packages: readonly Package[],
  pins: ReadonlyMap<string, string>,
): Archive[] {
  const urls = [...new Set(packages.map((one) => one.url))]
  const names = new Set(urls.map(nameOf))
  if (names.size !== urls.length) throw new Error('two source archives have one name')
  const wrong = [
    ...[...names].filter((one) => !pins.has(one)).map((one) => `${one} has no checksum`),
    ...[...pins.keys()].filter((one) => !names.has(one)).map((one) => `${one} is of no package`),
  ]
  if (wrong.length > 0)
    throw new Error(
      `git-source.sha256 is not for these packages (\`--pin\` writes it):\n${wrong.join('\n')}`,
    )
  return urls.map((url) => ({ url, sha256: pins.get(nameOf(url)) as string }))
}

/** What is wrong between the packages listed and those a Git says it has (`etc/package-versions.txt`). */
export function unmatched(packages: readonly Package[], versions: string): string[] {
  const listed = new Set(packages.map((one) => `${one.name} ${one.version}`))
  const has = new Set(
    versions
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  )
  const kept = [...has].filter((one) => !NOT_KEPT.includes(one.split(' ')[0] as string))
  return [
    ...kept.filter((one) => !listed.has(one)).map((one) => `${one} is in Git and not in the list`),
    ...[...listed].filter((one) => !kept.includes(one)).map((one) => `${one} is not in this Git`),
  ]
}

/** `work` for each, a few at a time. The first to fail is the answer. */
async function each<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  let next = 0
  const one = async (): Promise<void> => {
    while (next < all.length) {
      const at = next++
      done[at] = await work(all[at] as T)
    }
  }
  await Promise.all(Array.from({ length: 6 }, one))
  return done
}

/** All of them on this machine, each the one pinned. */
export const gathered = (archives: readonly Archive[], dir = ARCHIVES): Promise<string[]> =>
  each(archives, (one) => fetched(one, dir))

/** One file of them all, with the list of what they are, as their makers publish them but for `WITHOUT`. */
export function packed(paths: readonly string[], list: string, out: string, limit = LIMIT): void {
  const scratch = mkdtempSync(join(tmpdir(), 'tade-source-'))
  try {
    copyFileSync(list, join(scratch, basename(list)))
    const whole: string[] = []
    const less = new Set<string>()
    for (const path of paths) {
      const folder = Object.keys(WITHOUT).find((one) => basename(path).startsWith(`${one}-`))
      if (folder === undefined) {
        whole.push('-C', dirname(path), basename(path))
        continue
      }
      execFileSync(TAR, ['-xf', path, '-C', scratch])
      const at = join(scratch, folder)
      const found = named(at, WITHOUT[folder] as string)
      if (found.length === 0)
        throw new Error(`${basename(path)} has no ${WITHOUT[folder]}: WITHOUT is for another one`)
      for (const one of found) rmSync(join(at, one))
      less.add(folder)
    }
    mkdirSync(dirname(out), { recursive: true })
    execFileSync(TAR, ['-cf', out, '-C', scratch, basename(list), ...less, ...whole], {
      stdio: ['ignore', 'ignore', 'inherit'],
      // Or a Mac adds a `._` file beside each.
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    })
    const { size } = statSync(out)
    if (size >= limit) {
      rmSync(out)
      throw new Error(`${basename(out)} is ${size} bytes, and a release takes under ${limit}`)
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** What is missing from a source archive, out of its file list and its `.SRCINFO`. */
export function lacking(files: readonly string[], info: string, packages: readonly Package[]) {
  const all = (key: string) =>
    [...info.matchAll(new RegExp(`^\\s*${key} = (.*)$`, 'gm'))].map((one) => one[1] as string)
  const top = new Set(files.map((one) => one.split('/')[1]))
  const epoch = all('epoch')[0]
  const version = `${epoch === undefined ? '' : `${epoch}~`}${all('pkgver')[0]}-${all('pkgrel')[0]}`
  // The credential manager's says the older of the two Windows runtimes in its name.
  const plain = (name: string) => name.replace(/^mingw-w64-(ucrt-)?x86_64-/, 'mingw-w64-')
  const builds = all('pkgname').map(plain)
  const sources = all('source(?:_x86_64)?').map((one) => {
    const [name, address] = one.includes('::') ? one.split('::') : [undefined, one]
    if (name !== undefined) return name
    const last = basename((address as string).replace(/[#?].*$/, ''))
    return /^git(\+|:)/.test(one) ? last.replace(/\.git$/, '') : last
  })
  return [
    ...(top.has('PKGBUILD') ? [] : ['the script that builds it']),
    ...(sources.length > 0 ? [] : ['any source']),
    ...sources.filter((one) => !top.has(one)),
    ...packages
      .filter((one) => one.version !== version || !builds.includes(plain(one.name)))
      .map((one) => `${one.name} ${one.version}: it is for ${version}`),
  ]
}

/** Look in every archive that has no checksum yet, and write down what it is. */
async function pin(): Promise<void> {
  const packages = packagesIn(readFileSync(LICENCE, 'utf8'))
  const old = existsSync(PINS) ? pinsIn(readFileSync(PINS, 'utf8')) : new Map<string, string>()
  const urls = [...new Set(packages.map((one) => one.url))]
  const read = (args: string[]) =>
    execFileSync(TAR, args, { encoding: 'utf8', maxBuffer: 256 * 1024 ** 2 })
  const wrong: string[] = []
  const lines = await each(urls, async (url) => {
    const name = nameOf(url)
    const known = old.get(name)
    if (known !== undefined) return `${known}  ${name}`
    rmSync(join(ARCHIVES, name), { force: true })
    const path = await downloaded(url)
    const files = read(['-tf', path]).split('\n')
    const info = files.find((one) => /^[^/]+\/\.SRCINFO$/.test(one))
    const not =
      info === undefined
        ? ['.SRCINFO']
        : lacking(
            files,
            read(['-xOf', path, info]),
            packages.filter((one) => one.url === url),
          )
    wrong.push(...not.map((one) => `${name} has not got ${one}`))
    return `${sha256Of(path)}  ${name}`
  })
  if (wrong.length > 0) throw new Error(wrong.join('\n'))
  const byName = (line: string) => line.slice(66)
  lines.sort((a, b) => (byName(a) < byName(b) ? -1 : 1))
  writeFileSync(PINS, `${lines.join('\n')}\n`)
  process.stdout.write(`${lines.length} archives in ${relative(ROOT, PINS)}\n`)
}

/** The folder and the source of the Git in it, or an error and neither. `by` is how each is made. */
export async function windowsRelease(
  opts: { out?: string; helper?: string; version?: string },
  by: {
    gathered: (archives: readonly Archive[]) => Promise<string[]>
    bundle: (opts: Parameters<typeof bundle>[0]) => Promise<unknown>
  } = { gathered, bundle },
): Promise<{ folder: string; source: string }> {
  const out = resolve(ROOT, opts.out ?? 'dist/windows-release')
  const [folder, upload] = [join(out, 'Tade'), join(out, 'upload')]
  if (existsSync(upload) && readdirSync(upload).some((one) => !one.startsWith('git-source-')))
    throw new Error(`${upload} has something else in it: it is left as it is`)
  if (
    existsSync(folder) &&
    readdirSync(folder).length > 0 &&
    !existsSync(join(folder, 'bundle.json'))
  )
    throw new Error(`${folder} has something in it that is not a bundle: it is left as it is`)
  rmSync(upload, { recursive: true, force: true })
  const packages = packagesIn(readFileSync(LICENCE, 'utf8'))
  let made = false
  try {
    const paths = await by.gathered(archivesOf(packages, pinsIn(readFileSync(PINS, 'utf8'))))
    await by.bundle({
      platform: 'win32-x64',
      out: folder,
      ...(opts.helper === undefined ? {} : { helper: opts.helper }),
      ...(opts.version === undefined ? {} : { version: opts.version }),
    })
    const wrong = unmatched(
      packages,
      readFileSync(join(folder, 'git/etc/package-versions.txt'), 'utf8'),
    )
    if (wrong.length > 0)
      throw new Error(`git-for-windows.txt is not for this Git:\n${wrong.join('\n')}`)
    const source = join(upload, SOURCE_FILE)
    packed(paths, LICENCE, source)
    made = true
    return { folder, source }
  } finally {
    // A folder left here, its source missing, could still be released.
    if (!made) for (const one of [upload, folder]) rmSync(one, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const given = (name: string): string | undefined => {
    const at = args.indexOf(name)
    return at === -1 ? undefined : args[at + 1]
  }
  if (args.includes('--pin')) await pin()
  else {
    const [out, helper, version] = [given('--out'), given('--helper'), given('--version')]
    const made = await windowsRelease({
      ...(out === undefined ? {} : { out }),
      ...(helper === undefined ? {} : { helper: resolve(helper) }),
      ...(version === undefined ? {} : { version }),
    })
    process.stdout.write(
      `${made.folder}\n${made.source}: ${Math.round(statSync(made.source).size / 1e6)} MB, to upload beside the app\n`,
    )
  }
}
