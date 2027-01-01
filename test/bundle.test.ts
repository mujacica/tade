import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  bundle,
  isMachO,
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

// The folder the Mac app carries. Making one downloads Node and installs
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

  it('is never made over a folder that is something else', async () => {
    const out = join(scratch, 'mine')
    mkdirSync(out)
    writeFileSync(join(out, 'thesis.txt'), 'years')
    await expect(bundle({ platform: 'darwin-arm64', out })).rejects.toThrow('not a bundle')
    expect(existsSync(join(out, 'thesis.txt'))).toBe(true)
    await expect(bundle({ platform: 'plan9-mips' })).rejects.toThrow('darwin-arm64')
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
    for (const one of Object.values(PLATFORMS)) {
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
