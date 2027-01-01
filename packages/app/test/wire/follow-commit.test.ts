import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import {
  AGAIN_MS,
  FollowCommit,
  type FollowDeps,
  LOOK_EVERY_MS,
  SETTLED_MS,
} from '../../src/wire/follow-commit.ts'

// A `tade serve` run from its repository reloading onto a new commit. Real git.

const CODE = 'packages/app/src/a.ts'

function world(over: Partial<FollowDeps> = {}) {
  const repo = mkrepo()
  repo.commit('first', { [CODE]: 'export const a = 1\n', 'docs.md': 'words\n' })
  const started = repo.head()
  const did: string[] = []
  const follow = new FollowCommit({
    root: repo.root,
    startedOn: () => started,
    on: () => true,
    busy: () => false,
    cost: () => '',
    ready: async () => void did.push('ready'),
    go: async () => void did.push('go'),
    say: (text) => did.push(`said ${text}`),
    trouble: (err) => did.push(`trouble ${(err as Error).message}`),
    ...over,
  })
  const at = async (now: number) => {
    follow.beat(now)
    await follow.settled()
  }
  /** Looked at, stood still, and `beats` more beats. */
  const settle = async (from: number, beats = 3) => {
    await at(from)
    for (let i = 0; i <= beats; i++) await at(from + SETTLED_MS + i)
  }
  return { repo, did, at, settle }
}

describe('reloading onto a commit of Tade’s own', () => {
  it('starts the new code first, then reloads, once', async () => {
    const { repo, did, at, settle } = world()
    await at(0)
    repo.commit('code', { [CODE]: 'export const a = 2\n' })
    await at(LOOK_EVERY_MS - 1)
    expect(did).toEqual([])
    await settle(LOOK_EVERY_MS, 6)
    expect(did).toEqual([
      'ready',
      `said Tade's checkout moved to ${repo.head().slice(0, 9)}: reloading onto it.`,
      'go',
    ])
  })

  it('reloads for a commit of the away page alone, which no browser gets otherwise', async () => {
    const { repo, did, settle } = world()
    repo.commit('page', { 'packages/web/src/assets/next/team.css': '.a {}\n' })
    await settle(0)
    expect(did.at(-1)).toBe('go')
  })

  it('does nothing for a saved file, a commit of docs, or a commit taken back', async () => {
    const { repo, did, settle } = world()
    repo.write({ [CODE]: 'export const a = 3\n' })
    await settle(0)
    repo.write({ [CODE]: 'export const a = 1\n' })
    repo.commit('docs', { 'docs.md': 'more\n' })
    await settle(LOOK_EVERY_MS * 2)
    expect(did).toEqual([])
  })

  it('does nothing while the setting is off', async () => {
    const { repo, did, settle } = world({ on: () => false })
    repo.commit('code', { [CODE]: 'export const a = 2\n' })
    await settle(0)
    expect(did).toEqual([])
  })

  it('waits until HEAD stands still, as a rebase moves it once a commit', async () => {
    const { repo, did, at } = world()
    repo.commit('one', { [CODE]: 'export const a = 2\n' })
    await at(0)
    repo.commit('two', { [CODE]: 'export const a = 3\n' })
    await at(SETTLED_MS)
    await at(SETTLED_MS + 1)
    expect(did).toEqual([])
    for (const more of [0, 1, 2]) await at(2 * SETTLED_MS + more)
    expect(did.at(-1)).toBe('go')
  })

  it('lets a turn end first, one that began while it was made ready included', async () => {
    let busy = true
    const { repo, did, at, settle } = world({ busy: () => busy })
    repo.commit('code', { [CODE]: 'export const a = 2\n' })
    await settle(0)
    expect(did).toEqual([])
    busy = false
    await at(SETTLED_MS + 10)
    busy = true
    await at(SETTLED_MS + 11)
    expect(did).toEqual(['ready'])
    busy = false
    await at(SETTLED_MS + 12)
    expect(did.at(-1)).toBe('go')
  })

  it('says once what a reload would close, and waits for it', async () => {
    let cost = '1 terminal is open here and would close'
    const { repo, did, at, settle } = world({ cost: () => cost })
    repo.commit('code', { [CODE]: 'export const a = 2\n' })
    await settle(0)
    expect(did).toHaveLength(1)
    expect(did[0]).toContain(cost)
    cost = ''
    await at(SETTLED_MS + 10)
    await at(SETTLED_MS + 11)
    expect(did.at(-1)).toBe('go')
  })

  it('goes on where the commit will not start, says so once, and tries it again later', async () => {
    let asked = 0
    const { repo, did, at, settle } = world({
      ready: async () => {
        asked++
        throw new Error('no such file')
      },
    })
    repo.commit('broken', { [CODE]: 'export const\n' })
    await settle(0)
    expect(asked).toBe(1)
    expect(did).toEqual([
      `trouble Tade did not reload onto ${repo.head().slice(0, 9)}: no such file`,
    ])
    await at(AGAIN_MS + SETTLED_MS * 2) // a look
    await at(AGAIN_MS + SETTLED_MS * 2 + 1)
    expect(asked).toBe(2)
    expect(did).toHaveLength(1)
  })
})
