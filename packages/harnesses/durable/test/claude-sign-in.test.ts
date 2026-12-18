import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeSignIn, signedInUntil } from '../src/claude-sign-in.ts'

// The Claude Code sign-in a durable agent on Claude runs on: how long it has left, who it is, how
// one is made ready, and how it is signed in to on a machine with or without a screen. Carried
// over from the Claude Code harness when it went, because the sign-in is still Claude Code's.

const DAY = 86_400_000

/** A Claude Code folder holding a sign-in that runs out when it is told to. */
function folder(oauth: Record<string, unknown> | string): string {
  const dir = tmp('tade-claude-login-')
  const text = typeof oauth === 'string' ? oauth : JSON.stringify({ claudeAiOauth: oauth })
  writeFileSync(join(dir, '.credentials.json'), text)
  return dir
}

/** A `claude` that answers `auth status --json` with what it is told. */
function claudeSaying(said: Record<string, unknown>): string {
  const bin = join(tmp('tade-claude-bin-'), 'claude')
  writeFileSync(bin, `#!/bin/sh\necho '${JSON.stringify(said)}'\n`)
  chmodSync(bin, 0o755)
  return bin
}

describe('how long a sign-in has left', () => {
  const now = Date.now()

  it('is the refresh token’s end, which is what Claude Code counts its warning down from', async () => {
    const dir = folder({
      accessToken: 'a',
      expiresAt: now + 8 * 3_600_000,
      refreshTokenExpiresAt: now + 30 * DAY,
    })
    expect(await signedInUntil(dir, 'linux')).toBe(now + 30 * DAY)
  })

  it('is the access token’s end where that outlasts the refresh token', async () => {
    const dir = folder({ expiresAt: now + 365 * DAY, refreshTokenExpiresAt: now + DAY })
    expect(await signedInUntil(dir, 'linux')).toBe(now + 365 * DAY)
  })

  it('cannot tell where nothing was written down, or what was is not a sign-in', async () => {
    expect(await signedInUntil(tmp('tade-claude-none-'), 'linux')).toBeNull()
    expect(await signedInUntil(folder({ scopes: [] }), 'linux')).toBeNull()
    expect(await signedInUntil(folder('{not json'), 'linux')).toBeNull()
  })

  it('never opens the Keychain, which is where a Mac keeps it — even with a file left over', async () => {
    const dir = folder({ refreshTokenExpiresAt: now + 30 * DAY })
    expect(await signedInUntil(dir, 'darwin')).toBeNull()
  })

  it('is what the account says, beside who it is signed in as', async () => {
    const dir = folder({ refreshTokenExpiresAt: now + 12 * DAY })
    const bin = claudeSaying({
      loggedIn: true,
      authMethod: 'claude.ai',
      email: 'you@example.com',
      subscriptionType: 'max',
    })
    expect(await new ClaudeSignIn({ configDir: dir, bin }).status()).toMatchObject({
      signedIn: true,
      who: 'you@example.com',
      plan: 'max',
      until: process.platform === 'darwin' ? null : now + 12 * DAY,
    })
  })

  it('says signed out as signed out, and a program that is not there as not installed', async () => {
    const out = claudeSaying({ loggedIn: false })
    expect(await new ClaudeSignIn({ bin: out }).status()).toMatchObject({
      signedIn: false,
      problem: 'not signed in yet',
    })
    const gone = join(tmp('tade-claude-gone-'), 'claude')
    expect(await new ClaudeSignIn({ bin: gone }).status()).toMatchObject({
      signedIn: false,
      problem: 'Claude Code is not installed',
    })
  })
})

describe('signing in', () => {
  it('runs the same command with or without a screen, and says where the code goes', () => {
    const sign = new ClaudeSignIn()
    const here = sign.signIn({ browser: true })
    const server = sign.signIn({ browser: false })
    expect(server?.launch).toEqual(here?.launch)
    expect(here?.how).toContain('opens your browser')
    expect(server?.how).toContain('open it on any device')
    expect(server?.how).toContain('paste the code it gives you back here')
  })

  it('signs an added account in with Claude Code’s own sign-in, pointed at its folder', () => {
    const dir = '/accounts/work'
    const work = new ClaudeSignIn({ account: { name: 'work', dir, kind: 'subscription' } })
    expect(work.signIn()?.launch).toEqual({
      command: 'claude',
      args: ['auth', 'login', '--claudeai'],
      env: { CLAUDE_CONFIG_DIR: dir },
    })
  })

  it('has nothing to sign in to for an API key, and is signed in once it has one', async () => {
    const keyed = new ClaudeSignIn({
      account: { name: 'ci', dir: tmp('tade-acct-'), kind: 'api-key', key: "print-key 'ci'" },
    })
    expect(keyed.signIn()).toBeNull()
    expect(await keyed.status()).toMatchObject({ signedIn: true, method: 'api-key' })
  })

  it('makes a second account ready: its own folder, your settings linked in, first run done', async () => {
    const home = tmp('tade-claude-home-')
    mkdirSync(join(home, '.claude', 'skills'), { recursive: true })
    writeFileSync(join(home, '.claude', 'settings.json'), '{"theme":"dark"}')
    const dir = join(tmp('tade-accounts-'), 'work')
    const work = new ClaudeSignIn({ home, account: { name: 'work', dir, kind: 'subscription' } })
    await work.prepareAccount(true)
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
    expect(lstatSync(join(dir, 'skills')).isSymbolicLink()).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8'))).toEqual({
      hasCompletedOnboarding: true,
    })
    // Never its sign-in: that is what makes it a second account.
    expect(existsSync(join(dir, '.credentials.json'))).toBe(false)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })
})
