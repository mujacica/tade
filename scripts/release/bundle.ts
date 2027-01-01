import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fetched, TAR } from './archive.ts'
import { ROOT, rootManifest } from './repo.ts'
import { stage } from './stage.ts'
import { launcher, windowsParts } from './windows.ts'

// Tade in one folder: Node, the staged package and everything it needs for
// one platform, run with nothing else installed. It is what the Mac app and
// the Windows app carry inside them.
//
//   pnpm run bundle --platform darwin-arm64
//   pnpm run bundle --platform darwin-x64
//   pnpm run bundle --platform win32-x64 --without-source
//                                            with Git and ripgrep (`windows.ts`), to try: a release
//                                            has Git's source beside it (`git-source.ts`)
//
//   <out>/bin/node      Node, as its makers publish it; `node.exe` on Windows
//   <out>/bin/tade      the one command: `bin/tade serve --parent`; `tade.cmd` on Windows
//   <out>/tade/         the staged `tade-sh`, its `node_modules` beside it
//   <out>/licenses/     Node's licence, and the notices for everything else
//   <out>/bundle.json   what is in it and how it is started (`Bundle`)
//
// Nothing is compiled and no install script runs: every native module Tade
// uses publishes its binaries, and the platform is a parameter of the install
// rather than the machine this runs on. So any Mac builds all of them, as
// Windows does, and a platform is added by its row in `PLATFORMS`. The one
// thing built elsewhere is Tade's own program for Windows, which GitHub makes.
//
// **The versions are the lockfile's**: the repository's own, narrowed to what
// the staged package declares, and installed frozen. Node is pinned here by
// its checksum. Nothing is signed: that is `sign.ts`, after the folder is
// where it will ship from.

/** The Node in the folder: the newest long-term release of the line CI is closest to. */
export const NODE_VERSION = '24.24.0'

export interface Platform {
  os: string
  cpu: string
  /** Node's archive for it, and the SHA-256 in that release's `SHASUMS256.txt`. */
  archive: string
  sha256: string
  /** Where Node is in that archive, past the folder everything in it is under. */
  node: string
  /** What Node must be allowed to do under a Mac's hardened runtime (`sign.ts`). */
  entitlements: string[]
}

const JIT = 'com.apple.security.cs.allow-jit'
const UNSIGNED_MEMORY = 'com.apple.security.cs.allow-unsigned-executable-memory'

export const PLATFORMS: Readonly<Record<string, Platform>> = {
  'darwin-arm64': {
    os: 'darwin',
    cpu: 'arm64',
    archive: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`,
    node: 'bin/node',
    sha256: 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
    entitlements: [JIT],
  },
  'darwin-x64': {
    os: 'darwin',
    cpu: 'x64',
    archive: `node-v${NODE_VERSION}-darwin-x64.tar.gz`,
    node: 'bin/node',
    sha256: '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
    // V8 on Intel asks for the memory it writes code into without saying it is
    // for that: with `allow-jit` alone it dies before the first line runs.
    entitlements: [JIT, UNSIGNED_MEMORY],
  },
  'win32-x64': {
    os: 'win32',
    cpu: 'x64',
    archive: `node-v${NODE_VERSION}-win-x64.zip`,
    node: 'node.exe',
    sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    entitlements: [],
  },
}

/** `bundle.json`: read by the app to start what is in the folder. Paths are from the folder. */
export interface Bundle {
  tade: string
  node: string
  platform: string
  /** The program, and what comes before a `tade` command's own arguments. */
  command: string
  args: string[]
  /** Every binary in the folder, each of which is signed on its own; on Windows, all but Git's. */
  binaries: string[]
  /** The entitlements of the one binary that needs any, by its path. */
  entitlements: Record<string, string[]>
}

/**
 * What Node is started with. `--disable-sigusr1`: without it any program of
 * the same user opens a debugger in Tade by a signal, and a debugger reads the
 * pipe an app is let in by (`packages/cli/src/parent.ts`).
 */
export const NODE_ARGS = ['--disable-sigusr1']
const ENTRY = 'tade/packages/cli/src/bin.js'

/**
 * Packages the install brings and nothing in the folder ever imports: Sentry's
 * plugins for build tools, which pull in a parser's binary and Sentry's own
 * CLI — the one thing in the tree whose licence (FSL-1.1) is not an open one.
 */
export const UNUSED = ['@sentry/bundler-plugins', 'sentry', 'oxc-parser', '@oxc-parser']

/**
 * Parts of packages that are for reading or building them. pi's examples also
 * hold a build of Doom, which is GPL.
 */
const UNUSED_PARTS = [
  '@earendil-works/pi-coding-agent/examples',
  'openai/src',
  '@anthropic-ai/sdk/src',
]

/** Files that only a compiler or a debugger reads. */
export function unread(name: string): boolean {
  return /\.(map|d\.[cm]?ts|tsbuildinfo|pdb)$/.test(name)
}

/**
 * Whether a prebuilt binary is for another platform: in `prebuilds/`, a folder
 * or a file named by one. What names no platform is kept.
 */
export function otherPlatform(name: string, platform: Platform): boolean {
  const named = /^(darwin|linux|linuxmusl|win32|freebsd|android)-([a-z0-9]+)/.exec(name)
  if (named === null) return false
  return named[1] !== platform.os || (named[2] !== platform.cpu && named[2] !== 'universal')
}

/** The lockfile for the staged package alone: its own dependencies, at the versions here. */
export function lockFor(lock: string, dependencies: Readonly<Record<string, string>>): string {
  // Two documents where pnpm also keeps its own tools' versions: the last is the workspace's.
  const own = lock.split('\n---\n').at(-1) ?? ''
  const from = own.indexOf('\nimporters:\n')
  const to = own.indexOf('\npackages:\n')
  if (from === -1 || to === -1)
    throw new Error('pnpm-lock.yaml has no importers and packages where they are looked for')
  const at = new Map<string, { specifier: string; version: string }>()
  for (const one of own
    .slice(from, to)
    .matchAll(/^ {6}'?([^'\n]+?)'?:\n {8}specifier: (.+)\n {8}version: (.+)$/gm))
    at.set(one[1] as string, { specifier: one[2] as string, version: one[3] as string })
  const lines = ['', 'importers:', '', '  .:', '    dependencies:']
  for (const name of Object.keys(dependencies).sort()) {
    const locked = at.get(name)
    if (locked === undefined) throw new Error(`${name} is not in pnpm-lock.yaml`)
    lines.push(
      `      '${name}':`,
      `        specifier: ${locked.specifier}`,
      `        version: ${locked.version}`,
    )
  }
  return `${own.slice(0, from)}${lines.join('\n')}\n${own.slice(to)}`
}

/** Every file under `dir`, and every link, from `dir`. */
function under(dir: string, at = ''): string[] {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((one) => {
    const path = posix.join(at, one.name)
    return one.isDirectory() ? under(dir, path) : [path]
  })
}

/** Whether a file is a Mac binary, by its first bytes: thin of either kind, or fat. */
export function isMachO(head: Buffer): boolean {
  if (head.length < 8) return false
  const magic = head.readUInt32BE(0)
  if (magic === 0xcffaedfe || magic === 0xcefaedfe) return true
  // A Java class file starts the same; its next word is a version, far past any count of slices.
  return magic === 0xcafebabe && head.readUInt32BE(4) < 20
}

/** Whether a file is a Windows binary, by its first bytes: a program, a DLL or a `.node`. */
export function isPE(head: Buffer): boolean {
  if (head.length < 64 || head.toString('latin1', 0, 2) !== 'MZ') return false
  const at = head.readUInt32LE(60)
  return head.toString('latin1', at, at + 4) === 'PE\0\0'
}

/** The binaries under `dir`, from `dir`: a Mac's unless asked for others. */
export function binariesIn(dir: string, is: (head: Buffer) => boolean = isMachO): string[] {
  return under(dir)
    .filter((path) => lstatSync(join(dir, path)).isFile() && is(readFileSync(join(dir, path))))
    .sort()
}

/** Take out of `node_modules` what the folder never uses. */
function trim(modules: string, platform: Platform): void {
  for (const one of [...UNUSED, ...UNUSED_PARTS, '.pnpm', '.modules.yaml'])
    rmSync(join(modules, one), { recursive: true, force: true })
  rmSync(join(modules, '.pnpm-workspace-state-v1.json'), { force: true })
  const walk = (dir: string): void => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, one.name)
      if (
        one.name === '.bin' ||
        unread(one.name) ||
        (dir.endsWith('prebuilds') && otherPlatform(one.name, platform))
      )
        rmSync(path, { recursive: true, force: true })
      else if (one.isDirectory()) walk(path)
    }
  }
  walk(modules)
}

const LAUNCHER = `#!/bin/sh
# Tade, with the Node beside it. Found through a link, so it can be linked onto a PATH.
at="$0"
while [ -L "$at" ]; do
  to=$(readlink "$at")
  case "$to" in /*) at="$to" ;; *) at=$(dirname "$at")/"$to" ;; esac
done
here=$(CDPATH= cd -P "$(dirname "$at")/.." && pwd) || exit 1
exec "$here/bin/node" ${NODE_ARGS.join(' ')} "$here/${ENTRY}" "$@"
`

export async function bundle(opts: {
  platform: string
  out?: string
  version?: string
  /** Tade's own Windows program, where it is not in this checkout. */
  helper?: string
}): Promise<Bundle & { out: string }> {
  const platform = PLATFORMS[opts.platform]
  if (platform === undefined)
    throw new Error(
      `${opts.platform} is not one of the platforms here: ${Object.keys(PLATFORMS).join(', ')}`,
    )
  const version = opts.version ?? rootManifest().version
  const out = resolve(ROOT, opts.out ?? `dist/bundle/${opts.platform}`)
  if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, 'bundle.json')))
    throw new Error(`${out} has something in it that is not a bundle: it is left as it is`)
  const windows = platform.os === 'win32'
  const archive = await fetched({
    url: `https://nodejs.org/dist/v${NODE_VERSION}/${platform.archive}`,
    sha256: platform.sha256,
  })
  rmSync(out, { recursive: true, force: true })

  const tade = join(out, 'tade')
  const staged = stage({ out: tade, version })
  writeFileSync(
    join(tade, 'pnpm-lock.yaml'),
    lockFor(readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8'), staged.dependencies),
  )
  writeFileSync(
    join(tade, 'pnpm-workspace.yaml'),
    readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8').replace(
      /^packages:\n(?: +- .*\n)+/m,
      'packages: []\n',
    ),
  )
  execFileSync(
    'pnpm',
    [
      'install',
      '--frozen-lockfile',
      '--prod',
      '--ignore-scripts',
      // Plain files, not links into this machine's store: the folder is moved and signed.
      '--node-linker=hoisted',
      '--package-import-method=copy',
      '--os',
      platform.os,
      '--cpu',
      platform.cpu,
    ],
    // On Windows pnpm may be a `.cmd`, which only a shell starts.
    { cwd: tade, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' },
  )
  rmSync(join(tade, 'pnpm-lock.yaml'))
  rmSync(join(tade, 'pnpm-workspace.yaml'))
  trim(join(tade, 'node_modules'), platform)

  const node = windows ? 'bin/node.exe' : 'bin/node'
  const scratch = mkdtempSync(join(tmpdir(), 'tade-node-'))
  try {
    const inside = platform.archive.replace(/\.(tar\.gz|zip)$/, '')
    const wanted = [platform.node, 'LICENSE'].map((one) => `${inside}/${one}`)
    execFileSync(TAR, ['-xf', archive, '-C', scratch, ...wanted])
    const licence = readFileSync(join(scratch, inside, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n')
    if (licence !== readFileSync(join(ROOT, 'scripts/licences/node.txt'), 'utf8'))
      throw new Error(
        'Node’s licence is not the one in the notices: keep it as scripts/licences/node.txt, then `pnpm notices`',
      )
    mkdirSync(join(out, 'bin'))
    mkdirSync(join(out, 'licenses'))
    copyFileSync(join(scratch, inside, platform.node), join(out, node))
    copyFileSync(join(scratch, inside, 'LICENSE'), join(out, 'licenses/node.txt'))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  chmodSync(join(out, node), 0o755)
  copyFileSync(join(tade, 'THIRD_PARTY_NOTICES.md'), join(out, 'licenses/THIRD_PARTY_NOTICES.md'))
  if (windows) {
    writeFileSync(join(out, 'bin/tade.cmd'), launcher(NODE_ARGS, ENTRY))
    await windowsParts(out, opts.helper)
  } else writeFileSync(join(out, 'bin/tade'), LAUNCHER, { mode: 0o755 })

  const made: Bundle = {
    tade: version,
    node: NODE_VERSION,
    platform: opts.platform,
    command: node,
    args: [...NODE_ARGS, ENTRY],
    binaries: windows
      ? binariesIn(out, isPE).filter((path) => !path.startsWith('git/'))
      : binariesIn(out),
    entitlements: windows ? {} : { [node]: platform.entitlements },
  }
  const links = under(out).filter((path) => lstatSync(join(out, path)).isSymbolicLink())
  if (links.length > 0) throw new Error(`links in the folder, which may not survive: ${links}`)
  writeFileSync(join(out, 'bundle.json'), `${JSON.stringify(made, null, 2)}\n`)
  return { ...made, out }
}

/** What a folder weighs, in bytes. */
export function weight(dir: string): number {
  return under(dir).reduce((sum, path) => sum + lstatSync(join(dir, path)).size, 0)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const given = (name: string): string | undefined => {
    const at = args.indexOf(name)
    return at === -1 ? undefined : args[at + 1]
  }
  const out = given('--out')
  const version = given('--version')
  const helper = given('--helper')
  const platform = given('--platform') ?? `${process.platform}-${process.arch}`
  if (PLATFORMS[platform]?.os === 'win32' && !args.includes('--without-source'))
    throw new Error(
      'a Windows release has the source of its Git beside it: `pnpm run windows-release` makes both. `--without-source` makes the folder alone, to try and never to give to anybody',
    )
  const made = await bundle({
    platform,
    ...(out === undefined ? {} : { out }),
    ...(version === undefined ? {} : { version }),
    ...(helper === undefined ? {} : { helper: resolve(helper) }),
  })
  process.stdout.write(
    `Tade ${made.tade} on Node ${made.node} for ${made.platform}: ` +
      `${Math.round(weight(made.out) / 1e6)} MB in ${relative(ROOT, made.out) || made.out}\n` +
      made.binaries.map((one) => `  ${one}\n`).join(''),
  )
}
