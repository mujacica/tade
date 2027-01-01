import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fetched } from '../scripts/release/archive.ts'
import {
  bundle,
  isMachO,
  isPE,
  lockFor,
  NODE_ARGS,
  NODE_VERSION,
  otherPlatform,
  PLATFORMS,
  type Platform,
  UNUSED,
  unread,
} from '../scripts/release/bundle.ts'
import { ROOT, rootManifest } from '../scripts/release/repo.ts'
import { developerIds, missing, plistOf, signArgs } from '../scripts/release/sign.ts'
import {
  GIT_VERSION,
  LEFT_OUT,
  launcher,
  named,
  RIPGREP_VERSION,
  windowsParts,
} from '../scripts/release/windows.ts'

// The folder the Mac app and the Windows app carry. Making one downloads Node and installs
// everything Tade needs, so it is not made here: what is held is each rule
// that decides what is in it, and how it is signed.

const scratch = mkdtempSync(join(tmpdir(), 'tade-bundle-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
const arm = PLATFORMS['darwin-arm64'] as Platform

describe('what is in the folder', () => {
  it('is installed at the versions the lockfile has, and nothing that is not in it', () => {
    const lock = readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8')
    const own = lockFor(lock, { commander: '*', '@lydell/node-pty': '*' })
    expect(own.match(/^ {2}\S+:$/gm)?.filter((one) => one === '  .:')).toHaveLength(1)
    expect(own).toContain("      '@lydell/node-pty':\n        specifier:")
    expect(own).not.toContain('packages/cli')
    expect(own).toContain('\npackages:\n')
    expect(() => lockFor(lock, { 'not-a-package': '1' })).toThrow('not in pnpm-lock.yaml')
  })

  it('keeps the binaries of its own platform and no other', () => {
    const kept = ['darwin-arm64', 'darwin-arm64.node', 'darwin-universal', 'README.md']
    const gone = ['darwin-x64', 'darwin-x64.node', 'linux-arm64.node', 'win32-x64', 'linuxmusl-x64']
    expect(kept.filter((one) => otherPlatform(one, arm))).toEqual([])
    expect(gone.filter((one) => !otherPlatform(one, arm))).toEqual([])
  })

  it('has nothing only a compiler or a debugger reads, and every script', () => {
    expect(['a.js.map', 'a.d.ts', 'a.d.mts', 'a.d.cts'].every(unread)).toBe(true)
    expect(['a.js', 'a.ts', 'map', 'd.json', 'a.wasm'].some(unread)).toBe(false)
  })

  it('runs a Node new enough for Tade, whose debugger no other program can open', () => {
    const floor = rootManifest().engines?.node?.match(/(\d+)\.(\d+)/)
    const [major = 0, minor = 0] = NODE_VERSION.split('.').map(Number)
    const [want = 0, least = 0] = [Number(floor?.[1]), Number(floor?.[2])]
    expect(major > want || (major === want && minor >= least)).toBe(true)
    expect(NODE_ARGS).toContain('--disable-sigusr1')
  })

  it('has its licences in the notices: Node’s, at this version, and no Sentry CLI', () => {
    const notices = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8')
    expect(notices).toContain(`[Node.js](https://nodejs.org) ${NODE_VERSION}`)
    expect(notices).toContain('OpenSSL, located at deps/openssl')
    expect(UNUSED).toContain('sentry')
  })

  it('takes a download only where it is the one pinned, and keeps no other', async () => {
    const dir = join(scratch, 'archives')
    const url = 'data:text/plain,hello'
    const sha256 = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    const path = await fetched({ url, sha256 }, dir)
    expect(readFileSync(path, 'utf8')).toBe('hello')
    // One changed since is found out the next time it is asked for.
    writeFileSync(path, 'other')
    await expect(fetched({ url, sha256 }, dir)).rejects.toThrow('not the one pinned')
    expect(existsSync(path)).toBe(false)
  })

  it('is never made over a folder that is something else', async () => {
    const out = join(scratch, 'mine')
    mkdirSync(out)
    writeFileSync(join(out, 'thesis.txt'), 'years')
    await expect(bundle({ platform: 'darwin-arm64', out })).rejects.toThrow('not a bundle')
    expect(existsSync(join(out, 'thesis.txt'))).toBe(true)
    await expect(bundle({ platform: 'plan9-mips' })).rejects.toThrow('darwin-arm64')
  })
})

describe('what is in it on Windows', () => {
  const windows = PLATFORMS['win32-x64'] as Platform

  it('keeps Windows’ own binaries, and nothing only a debugger reads', () => {
    expect(otherPlatform('win32-x64.node', windows)).toBe(false)
    expect(['win32-arm64', 'darwin-x64'].every((one) => otherPlatform(one, windows))).toBe(true)
    expect(unread('conpty.pdb')).toBe(true)
  })

  it('knows a Windows binary from anything else that starts the same', () => {
    const program = Buffer.alloc(128)
    program.write('MZ')
    program.writeUInt32LE(64, 60)
    expect(isPE(program)).toBe(false)
    program.write('PE\0\0', 64, 'latin1')
    expect(isPE(program)).toBe(true)
    expect(isPE(Buffer.from('MZ'))).toBe(false)
  })

  it('leaves out what a pattern names, and nothing beside it', () => {
    const at = join(scratch, 'git')
    for (const path of ['bin/tk86.dll', 'bin/tkXdll', 'bin/gtk.dll', 'bin/tk/deep.dll', 'vim']) {
      mkdirSync(dirname(join(at, path)), { recursive: true })
      writeFileSync(join(at, path), '')
    }
    expect(named(at, 'bin/tk*').sort()).toEqual(['bin/tk', 'bin/tk86.dll', 'bin/tkXdll'])
    expect(named(at, 'bin/tk*.dll')).toEqual(['bin/tk86.dll'])
    expect(named(at, 'vim')).toEqual(['vim'])
    expect(named(at, 'not/there')).toEqual([])
  })

  it('has no file whose terms let nobody pass it on', () => {
    expect(LEFT_OUT).toContain('ucrt64/bin/msalruntime.dll')
  })

  it('has Git’s licences with an address for the source of every package, and ripgrep’s', () => {
    const licence = (name: string) => readFileSync(join(ROOT, 'scripts/licences', name), 'utf8')
    const git = licence('git-for-windows.txt')
    expect(git).toContain(`Git for Windows ${GIT_VERSION}`)
    expect(git).toContain('is published beside the app,\nin the same release')
    expect(git.slice(0, git.indexOf('\nPACKAGES\n'))).not.toMatch(/years|anybody who asks/)
    const packages = git.slice(git.indexOf('\nPACKAGES\n'), git.indexOf('\nLICENCE TEXTS\n'))
    const each = packages.trim().split('\n\n').slice(1)
    expect(each.length).toBeGreaterThan(100)
    expect(each.filter((one) => !/\n {2}Source: https:\/\/\S+/.test(one))).toEqual([])
    expect(each.filter((one) => !/\n {2}Licence: [A-Za-z0-9]/.test(one))).toEqual([])
    for (const said of packages.matchAll(/\[(\d+)\]/g)) expect(git).toContain(`\n[${said[1]}]\n`)
    const notices = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8')
    expect(notices).toContain(`(https://gitforwindows.org) ${GIT_VERSION}`)
    expect(notices).toContain(`BurntSushi/ripgrep) ${RIPGREP_VERSION}`)
    expect(licence('ripgrep.txt')).toContain(`ripgrep ${RIPGREP_VERSION}`)
  })

  it('starts Tade from a command prompt, the machine’s own programs first', () => {
    const said = launcher(NODE_ARGS, 'tade/a/bin.js')
    expect(said).toContain('PATH=%PATH%;%~dp0;%~dp0..\\git\\cmd')
    expect(said).toContain('"%~dp0node.exe" --disable-sigusr1 "%~dp0..\\tade\\a\\bin.js" %*\r\n')
  })

  it('is not made without Tade’s own program, and says where that is from', async () => {
    await expect(windowsParts(scratch, join(scratch, 'none.exe'))).rejects.toThrow('tade-windows')
  })
})

describe('signing it', () => {
  it('knows a Mac binary, and a Java class from a fat one', () => {
    const head = (...words: number[]) =>
      Buffer.from(words.flatMap((w) => [w >>> 24, (w >> 16) & 255, (w >> 8) & 255, w & 255]))
    expect(isMachO(head(0xcffaedfe, 0))).toBe(true)
    expect(isMachO(head(0xcafebabe, 2))).toBe(true)
    expect(isMachO(head(0xcafebabe, 52))).toBe(false)
    expect(isMachO(Buffer.from('#!/bin/sh\n'))).toBe(false)
    expect(isMachO(Buffer.alloc(2))).toBe(false)
  })

  it('gives Node what it needs to run code, and never what lets others attach', () => {
    for (const one of Object.values(PLATFORMS).filter(({ os }) => os === 'darwin')) {
      expect(one.entitlements).toContain('com.apple.security.cs.allow-jit')
      expect(plistOf(one.entitlements)).not.toContain('get-task-allow')
      expect(plistOf(one.entitlements)).not.toContain('disable-library-validation')
    }
  })

  it('is always with the hardened runtime, and a stamp from Apple’s clock where it is real', () => {
    const real = signArgs('Developer ID Application: A (T)', '/x', 'none')
    expect(real.join(' ')).toContain('--options runtime --timestamp --sign')
    expect(signArgs('-', '/x', 'none')).toContain('--timestamp=none')
    expect(signArgs('-', '/x', 'keep')).toContain('--preserve-metadata=entitlements')
  })

  it('says everything that is missing at once, and what puts each right', () => {
    const has = {
      mac: true,
      tools: true,
      identities: [] as string[],
      identity: null,
      notary: false,
      profile: 'p',
    }
    const all = missing(has)
    expect(all).toHaveLength(2)
    expect(all[0]).toContain('Developer ID Application')
    expect(all[1]).toContain('notarytool store-credentials p')
    expect(missing({ ...has, identities: ['a'], notary: true })).toEqual([])
    expect(missing({ ...has, identities: ['a', 'b'], notary: null })[0]).toContain('a, b')
    expect(missing({ ...has, mac: false })).toHaveLength(1)
  })

  it('takes only a certificate that signs for a download', () => {
    const said = `  1) AA "Apple Development: a@b.c (X)"\n  2) BB "Developer ID Application: A B (T)"\n  3) BB "Developer ID Application: A B (T)"\n`
    expect(developerIds(said)).toEqual(['Developer ID Application: A B (T)'])
  })
})
