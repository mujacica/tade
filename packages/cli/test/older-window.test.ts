import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { lockHome } from '@tade/workbench/lock'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { olderWindow } from '../src/older-window.ts'

// A window keeps the code it opened with; a command in a shell runs what is
// checked out now (TADE-Y). The checkout here is a real repository of two
// commits, so "older" is git's answer and not one this test hands in — and not
// the Tade checkout's own history, which a shallow clone on CI does not have.

const released: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const release of released.splice(0)) await release()
})

/** A home with a window holding it, whose `tade_opened` names this commit. */
async function windowAt(commit: string | null): Promise<string> {
  const home = tmp('tade-older-window-')
  writeFileSync(
    join(home, 'events.jsonl'),
    `${JSON.stringify({
      seq: 1,
      ts: '2026-11-28T00:00:00.000Z',
      type: 'tade_opened',
      urgency: 'notable',
      task: null,
      lane: null,
      run: null,
      detail: { pid: process.pid, lanes: 0, version: '0.2.3', commit },
    })}\n`,
  )
  const held = await lockHome(home)
  released.push(() => held.release())
  return home
}

describe('a window older than the command', () => {
  it('is said, with both commits and what to press, where git places its commit before this one', async () => {
    const repo = mkrepo()
    const old = repo.commit('the window opened on this', { 'a.txt': 'a\n' })
    const now = repo.commit('the shell runs this', { 'a.txt': 'b\n' })
    const said = await olderWindow(await windowAt(old), { root: repo.root, commit: now })
    expect(said).toBe(
      `the window open on this home runs ${old.slice(0, 9)}, older than this ${now.slice(0, 9)}: reload it (its strip says \`reload Tade\`) before what this just wrote takes effect`,
    )
  })

  it('is not said for the same commit, a newer window, an install, or none open', async () => {
    const repo = mkrepo()
    const old = repo.commit('older', { 'a.txt': 'a\n' })
    const now = repo.commit('newer', { 'a.txt': 'b\n' })
    // The same code: nothing to say.
    expect(await olderWindow(await windowAt(now), { root: repo.root, commit: now })).toBeNull()
    // The window is ahead of the shell: older is the one claim made.
    expect(await olderWindow(await windowAt(now), { root: repo.root, commit: old })).toBeNull()
    // A window from an install wrote no commit, and a commit git here has not got is not placed.
    expect(await olderWindow(await windowAt(null), { root: repo.root, commit: now })).toBeNull()
    expect(
      await olderWindow(await windowAt('f'.repeat(40)), { root: repo.root, commit: now }),
    ).toBeNull()
    // No window holds the home, or this process runs from no checkout.
    expect(
      await olderWindow(tmp('tade-older-window-'), { root: repo.root, commit: now }),
    ).toBeNull()
    expect(await olderWindow(await windowAt(old), null)).toBeNull()
  })
})
