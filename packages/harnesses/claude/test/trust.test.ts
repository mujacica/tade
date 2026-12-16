import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { defaultConfigDir } from '../src/transcript.ts'
import { stateFileFor, trustFolder } from '../src/trust.ts'

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))

describe('trusting a folder for Claude Code', () => {
  it('keeps the answer beside the default account, and inside any other', () => {
    const home = '/Users/someone'
    expect(stateFileFor(defaultConfigDir(home), home)).toBe('/Users/someone/.claude.json')
    expect(stateFileFor('/elsewhere/work', home)).toBe('/elsewhere/work/.claude.json')
  })

  it('says yes for the folder, by its real path, and leaves everything else as it was', async () => {
    const account = tmp('tade-claude-account-')
    const folder = tmp('tade-claude-work-')
    const file = join(account, '.claude.json')
    writeFileSync(
      file,
      JSON.stringify({ oauthAccount: { email: 'x' }, projects: { '/a': { n: 1 } } }),
      {
        mode: 0o600,
      },
    )
    expect(await trustFolder(folder, account)).toBe(true)
    const state = read(file)
    expect(state.projects[folder]).toEqual({ hasTrustDialogAccepted: true })
    expect(state.projects['/a']).toEqual({ n: 1 })
    expect(state.oauthAccount).toEqual({ email: 'x' })
    // Its sign-in lives there: never made readable to anybody else.
    expect(statSync(file).mode & 0o777).toBe(0o600)
    // Asked again, nothing to do.
    expect(await trustFolder(folder, account)).toBe(false)
  })

  it('writes one for an account that has none yet, and marks first-run done when asked', async () => {
    const account = tmp('tade-claude-account-')
    const folder = tmp('tade-claude-work-')
    await trustFolder(folder, account, { firstRun: true })
    expect(read(join(account, '.claude.json'))).toMatchObject({
      hasCompletedOnboarding: true,
      projects: { [folder]: { hasTrustDialogAccepted: true } },
    })
  })

  it('names a folder that is not on this machine as it is given: a box’s, which the Claude Code inside names so', async () => {
    const account = tmp('tade-claude-account-')
    const inBox = join(tmp('tade-claude-elsewhere-'), 'not-here', 'work')
    expect(await trustFolder(inBox, account, { firstRun: true })).toBe(true)
    expect(read(join(account, '.claude.json'))).toMatchObject({
      hasCompletedOnboarding: true,
      projects: { [inBox]: { hasTrustDialogAccepted: true } },
    })
    // A path with nothing to be the same path as is not one to guess at.
    await expect(trustFolder('work', account)).rejects.toThrow(/ENOENT/)
  })

  it('waits for Claude Code’s own lock, and takes over one long abandoned', async () => {
    const account = tmp('tade-claude-account-')
    const folder = tmp('tade-claude-work-')
    const lock = join(account, '.claude.json.lock')
    mkdirSync(lock)
    const old = new Date(Date.now() - 60_000)
    utimesSync(lock, old, old)
    expect(await trustFolder(folder, account)).toBe(true)
    // Given back.
    expect(() => statSync(lock)).toThrow()
  })

  it('waits out a lock abandoned a moment ago until it is old enough to take over', async () => {
    // A Claude Code killed while saving leaves its lock; six seconds old, it is
    // not stale for another four — longer than Tade used to wait (TADE-1C).
    const account = tmp('tade-claude-account-')
    const folder = tmp('tade-claude-work-')
    const lock = join(account, '.claude.json.lock')
    mkdirSync(lock)
    const recent = new Date(Date.now() - 6_000)
    utimesSync(lock, recent, recent)
    expect(await trustFolder(folder, account)).toBe(true)
    expect(read(join(account, '.claude.json')).projects[folder]).toEqual({
      hasTrustDialogAccepted: true,
    })
    expect(() => statSync(lock)).toThrow()
  }, 15_000)

  it('gives up on a lock someone is holding rather than writing under them', async () => {
    // Held is refreshed, as proper-lockfile refreshes the lock it holds.
    const account = tmp('tade-claude-account-')
    const lock = join(account, '.claude.json.lock')
    mkdirSync(lock)
    const holding = setInterval(() => {
      const now = new Date()
      utimesSync(lock, now, now)
    }, 500)
    try {
      await expect(trustFolder(tmp('tade-claude-work-'), account)).rejects.toThrow(/held/)
    } finally {
      clearInterval(holding)
    }
    expect(statSync(lock).isDirectory()).toBe(true)
  }, 20_000)
})
