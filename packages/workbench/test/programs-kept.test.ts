import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  installedNow,
  keptHere,
  lastUpdates,
  type ProgramLook,
  rememberUpdates,
  UPDATES_FILE,
  type UpdateLook,
} from '../src/programs.ts'

// The last answer about what is current, kept in Tade's home so a window that
// opens knows what the last one found without asking the network again.
//
// What is held is the one rule a cache like this can break quietly: **only an
// answer that asked is kept**, and anything that is not one reads back as
// nobody having asked — never as an empty answer, which the strip would draw
// as everything being current.

const home = () => mkdtempSync(join(tmpdir(), 'tade-kept-'))

const look = (asked: boolean): UpdateLook => ({
  at: 1_000,
  asked,
  tade: {
    version: '0.1.0',
    from: 'checkout',
    where: '/src/tade',
    branch: 'main',
    commit: 'f8d73e1',
    install: null,
    newer: 'origin/main is at 1a2b3c4',
    cannotTell: null,
    update: { command: 'git -C /src/tade pull --ff-only' },
  },
  programs: [],
})

describe('the last answer about what is current', () => {
  it('reads back what was kept', async () => {
    const at = home()
    await rememberUpdates(at, look(true))
    expect(await lastUpdates(at)).toEqual(look(true))
    // Written aside and moved over: nothing half-written is ever left beside it.
    expect(readdirSync(at)).toEqual([UPDATES_FILE])
  })

  it('keeps nothing that never asked', async () => {
    const at = home()
    await rememberUpdates(at, look(false))
    expect(await lastUpdates(at)).toBeNull()
  })

  it('reads nothing, a broken file and an older shape alike as nobody having asked', async () => {
    const at = home()
    expect(await lastUpdates(at)).toBeNull()
    writeFileSync(join(at, UPDATES_FILE), '{"at": 1')
    expect(await lastUpdates(at)).toBeNull()
    writeFileSync(join(at, UPDATES_FILE), JSON.stringify({ at: 1, asked: true, programs: [] }))
    expect(await lastUpdates(at)).toBeNull()
  })
})

// The kept answer is about the Tade that asked. A box moved by `git pull` and
// restarted runs another commit, and the old answer's *newer* is no claim about
// it: read as one, the public listener told the person this Tade was out of
// date while it ran the very commit the remote was on.
describe('the kept answer, only where it is about the Tade running now', () => {
  const checkout = (commit: string) => ({
    version: '0.1.0',
    checkout: { root: '/src/tade', commit },
  })

  it('stands for the commit that asked', () => {
    const kept = look(true)
    expect(keptHere(kept, checkout(`f8d73e1${'0'.repeat(33)}`))).toBe(kept)
  })

  it('is nobody having asked once the checkout runs another commit', () => {
    expect(keptHere(look(true), checkout(`1a2b3c4${'0'.repeat(33)}`))).toBeNull()
  })

  it('stands for nothing when it could not say which commit asked', () => {
    const kept = look(true)
    expect(
      keptHere({ ...kept, tade: { ...kept.tade, commit: null } }, checkout('f8d73e1')),
    ).toBeNull()
    expect(
      keptHere({ ...kept, tade: { ...kept.tade, commit: '' } }, checkout('f8d73e1')),
    ).toBeNull()
  })

  it('is about an install only at the version that asked, and never about a checkout', () => {
    const kept = look(true)
    const installed: UpdateLook = {
      ...kept,
      tade: { ...kept.tade, from: 'install', commit: null, newer: '0.2.0 is out' },
    }
    expect(keptHere(installed, { version: '0.1.0', checkout: null })).toBe(installed)
    expect(keptHere(installed, { version: '0.2.0', checkout: null })).toBeNull()
    expect(keptHere(installed, checkout('f8d73e1'))).toBeNull()
    expect(keptHere(kept, { version: '0.1.0', checkout: null })).toBeNull()
  })

  it('reads nothing kept as nothing', () => {
    expect(keptHere(null, checkout('f8d73e1'))).toBeNull()
  })
})

// How a program got here is read off the machine each time, never out of a
// kept answer: one written before install detection learned that an npm global
// under Homebrew's prefix is npm's had a run type `brew upgrade opencode`, and
// Homebrew said it had no such thing.
describe('a kept answer, with how each program is installed read again', () => {
  const opencode = (over: Partial<ProgramLook>): ProgramLook => ({
    need: {
      command: 'opencode',
      title: 'OpenCode',
      versionArgs: ['--version'],
      optional: true,
      needed: [{ what: 'OpenCode', why: 'it runs agents', inUse: true }],
      inUse: true,
    },
    install: {
      manager: 'homebrew',
      name: 'opencode',
      brew: 'formula',
      where: '/opt/homebrew/bin/opencode',
      said: 'Homebrew',
    },
    version: '1.0.0',
    latest: null,
    cannotTell: 'nobody has been asked what is current',
    update: { command: 'brew upgrade opencode' },
    behind: false,
    ...over,
  })
  const npm = {
    manager: 'npm' as const,
    name: '@opencode/cli',
    where: '/opt/homebrew/lib/node_modules/@opencode/cli/bin/opencode.exe',
    said: 'a global npm package',
  }
  const NPM_LINE = 'npm install --global --prefix=/opt/homebrew @opencode/cli@latest'
  const kept: UpdateLook = {
    ...look(true),
    programs: [
      opencode({ latest: '1.1.0', cannotTell: null, behind: true, caution: 'read it first' }),
    ],
  }
  const here = (program: ProgramLook | null): UpdateLook => ({
    ...look(false),
    at: 2_000,
    tade: { ...look(false).tade, update: { command: 'git -C /src/tade pull --rebase' } },
    programs: program ? [program] : [],
  })

  it('runs the command for how it is installed now, keeping what was asked', () => {
    const now = installedNow(kept, here(opencode({ install: npm, update: { command: NPM_LINE } })))
    const [one] = now.programs
    expect(one?.install).toEqual(npm)
    expect(one?.update).toEqual({ command: NPM_LINE })
    // What asking the world found stands: it is still behind, and still to be read about.
    expect(one).toMatchObject({ latest: '1.1.0', behind: true, caution: 'read it first' })
    expect(now.asked).toBe(true)
    expect(now.at).toBe(1_000)
    expect(now.tade.update).toEqual({ command: 'git -C /src/tade pull --rebase' })
    expect(now.tade.newer).toBe('origin/main is at 1a2b3c4')
  })

  it('is not behind once what is here is the newest, and drops the caution with it', () => {
    const [one] = installedNow(
      kept,
      here(opencode({ install: npm, version: '1.1.0', update: { command: NPM_LINE } })),
    ).programs
    expect(one?.behind).toBe(false)
    expect(one?.caution).toBeUndefined()
  })

  it('has no command for one gone from the machine, or no longer looked at', () => {
    const gone = installedNow(
      kept,
      here(opencode({ install: null, version: null, update: { cannot: 'not on your PATH' } })),
    ).programs[0]
    expect(gone).toMatchObject({ update: { cannot: 'not on your PATH' }, behind: false })
    const unlooked = installedNow(kept, here(null)).programs[0]
    expect(unlooked?.update).toEqual({ cannot: 'Tade no longer looks at `opencode`' })
    expect(unlooked?.behind).toBe(false)
  })
})
