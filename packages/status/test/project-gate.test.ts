import { rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { gitLoad } from '../src/git.ts'
import { askProject, newProjectGate, PROJECT_MS, type ProjectLook } from '../src/project-gate.ts'

// What a project's own git answers — its worktrees and its base — may be
// handed back from memory, and what must send the look to git again.
//
// Counted in git processes, the thing the gate exists to save: never in wall
// clock. A real repository every time, because what the gate stats is what
// git writes, and nothing but git can say what that is.

const NOW = Date.parse('2026-12-04T12:00:00Z')

async function cost(look: () => Promise<ProjectLook>) {
  const before = gitLoad().started
  const answer = await look()
  return { answer, spawns: gitLoad().started - before }
}

/** A gate, asked twice so that what the first answer named is in the signature. */
async function settled(root: string) {
  const gate = newProjectGate()
  await gate.look(root, NOW)
  await gate.look(root, NOW)
  return gate
}

describe('a project’s own git answers', () => {
  it('are asked once and handed back while nothing they answer has moved', async () => {
    const r = mkrepo()
    r.addTask('one', { project: 'app' })
    const gate = await settled(r.root)
    const again = await cost(() => gate.look(r.root, NOW + 2_000))
    expect(again.spawns).toBe(0)
    // The same answer git would give, held.
    expect(again.answer).toEqual(await askProject(r.root))
  })

  it('are asked again when the base moves', async () => {
    const r = mkrepo()
    const gate = await settled(r.root)
    const oid = r.commit('more', { 'b.txt': 'b\n' })
    const moved = await cost(() => gate.look(r.root, NOW + 2_000))
    expect(moved.spawns).toBeGreaterThan(0)
    expect(moved.answer.base).toEqual({ ref: 'main', oid })
  })

  it('are asked again when a worktree comes, switches branch or goes', async () => {
    const r = mkrepo()
    const gate = await settled(r.root)
    const tree = r.addTask('two', { project: 'app' })
    const added = await gate.look(r.root, NOW + 1)
    expect('error' in added.list ? [] : added.list.map((one) => one.branch)).toContain('tade/two')

    r.git('-C', tree, 'switch', '-q', '-c', 'tade/renamed')
    const switched = await gate.look(r.root, NOW + 2)
    expect('error' in switched.list ? [] : switched.list.map((one) => one.branch)).toContain(
      'tade/renamed',
    )

    // Settled on the worktree being there, then its folder taken away by hand.
    await gate.look(r.root, NOW + 3)
    rmSync(tree, { recursive: true, force: true })
    const gone = await gate.look(r.root, NOW + 4)
    const entry = 'error' in gone.list ? undefined : gone.list.find((one) => one.path === tree)
    expect(entry?.prunable).toBe(true)
  })

  it('are asked again after the ceiling even when nothing a stat sees has moved', async () => {
    const r = mkrepo()
    const gate = await settled(r.root)
    expect((await cost(() => gate.look(r.root, NOW + PROJECT_MS - 1))).spawns).toBe(0)
    expect((await cost(() => gate.look(r.root, NOW + PROJECT_MS))).spawns).toBeGreaterThan(0)
  })

  it('are held for a project that is itself a linked worktree, and asked again when its own HEAD moves', async () => {
    const r = mkrepo()
    // A project pointed at a worktree: its `.git` is a file naming the folder git keeps it in.
    const tree = r.addTask('linked', { project: 'app' })
    const gate = await settled(tree)
    const again = await cost(() => gate.look(tree, NOW + 1))
    expect(again.spawns).toBe(0)
    expect(again.answer).toEqual(await askProject(tree))
    r.git('-C', tree, 'switch', '-q', '-c', 'tade/linked-moved')
    const moved = await gate.look(tree, NOW + 2)
    const branches = 'error' in moved.list ? [] : moved.list.map((one) => one.branch)
    expect(branches).toContain('tade/linked-moved')
  })

  it('are asked again when a base called neither main nor master moves', async () => {
    const r = mkrepo({ remote: true })
    r.git('branch', '-m', 'main', 'trunk')
    r.git('push', '-q', 'origin', 'trunk')
    r.git('remote', 'set-head', 'origin', 'trunk')
    const gate = await settled(r.root)
    expect((await gate.look(r.root, NOW + 1)).base?.ref).toBe('trunk')
    expect((await cost(() => gate.look(r.root, NOW + 2))).spawns).toBe(0)
    const oid = r.commit('more on trunk', { 'c.txt': 'c\n' })
    const moved = await cost(() => gate.look(r.root, NOW + 3))
    expect(moved.spawns).toBeGreaterThan(0)
    expect(moved.answer.base).toEqual({ ref: 'trunk', oid })
  })

  it('never holds a question git could not answer', async () => {
    const r = mkrepo()
    const gate = await settled(r.root)
    rmSync(r.root, { recursive: true, force: true })
    const first = await gate.look(r.root, NOW + 1)
    expect('error' in first.list).toBe(true)
    const second = await cost(() => gate.look(r.root, NOW + 2))
    expect('error' in second.answer.list).toBe(true)
    expect(second.spawns).toBeGreaterThan(0)
  })
})
