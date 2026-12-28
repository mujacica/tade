import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type LinesTree, LiveLines, linesFrom } from '../../src/wire/live-lines.ts'

// The lines a followed agent's Live Activity says it changed (`+212 −38`):
// counted only for what is followed, only once its tree moved, one at a time.

/** A numstat that says what it is told and counts how often it was asked. */
function scripted() {
  const asked: string[] = []
  const pending: ((said: string | null) => void)[] = []
  const numstat = (root: string) =>
    new Promise<string | null>((resolve) => {
      asked.push(root)
      pending.push(resolve)
    })
  /** Answer the oldest count still running, and let it land. */
  const answer = async (said: string | null) => {
    pending.shift()?.(said)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { asked, numstat, answer, running: () => pending.length }
}

const notes: unknown[] = []
const noted = (err: unknown) => notes.push(err)

const tree = (root: string, over: Partial<LinesTree> = {}): LinesTree => ({
  root,
  head: 'aaa',
  xy: { 'a.ts': '.M' },
  ...over,
})

describe('a followed agent’s lines', () => {
  it('sums what numstat said, a binary file counting nothing and a rename once', () => {
    expect(linesFrom('200\t30\ta.ts\x0012\t8\tb.ts\x00-\t-\tlogo.png\x00')).toEqual({
      added: 212,
      removed: 38,
    })
    expect(linesFrom('3\t1\t\x00old.ts\x00new.ts\x00')).toEqual({ added: 3, removed: 1 })
    expect(linesFrom('')).toEqual({ added: 0, removed: 0 })
  })

  it('counts a tree once, and again only when its dirty set or HEAD moved', async () => {
    const git = scripted()
    const lines = new LiveLines(noted, git.numstat)
    const followed = new Map([['shop/refunds', tree('/w/refunds')]])
    expect(lines.beat(followed).size).toBe(0)
    await git.answer('212\t38\ta.ts\x00')
    expect(lines.beat(followed).get('shop/refunds')).toEqual({ added: 212, removed: 38 })
    lines.beat(followed)
    expect(git.asked).toHaveLength(1)
    // A file more in the dirty set: counted again, the last count standing meanwhile.
    const dirtier = new Map([
      ['shop/refunds', tree('/w/refunds', { xy: { 'a.ts': '.M', 'b.ts': '.M' } })],
    ])
    expect(lines.beat(dirtier).get('shop/refunds')).toEqual({ added: 212, removed: 38 })
    expect(git.asked).toHaveLength(2)
    await git.answer('215\t38\ta.ts\x00')
    expect(lines.beat(dirtier).get('shop/refunds')).toEqual({ added: 215, removed: 38 })
    // A commit moves HEAD.
    lines.beat(new Map([['shop/refunds', tree('/w/refunds', { head: 'bbb', xy: {} })]]))
    expect(git.asked).toHaveLength(3)
  })

  it('runs one count at a time, and never one for a task nobody follows', async () => {
    const git = scripted()
    const lines = new LiveLines(noted, git.numstat)
    const two = new Map([
      ['shop/a', tree('/w/a')],
      ['shop/b', tree('/w/b')],
    ])
    lines.beat(two)
    lines.beat(two)
    expect(git.asked).toEqual(['/w/a'])
    await git.answer('1\t0\tx\x00')
    lines.beat(two)
    expect(git.asked).toEqual(['/w/a', '/w/b'])
    await git.answer(null)
    // One git could not count says nothing, and is not asked again until it moves.
    expect(lines.beat(two).has('shop/b')).toBe(false)
    lines.beat(new Map())
    expect(git.asked).toHaveLength(2)
  })

  it('counts a real tree against its HEAD', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tade-lines-'))
    roots.push(root)
    const run = (...args: string[]) => execFileSync('git', ['-C', root, ...args])
    run('init', '-q')
    await writeFile(join(root, 'a.txt'), 'one\ntwo\nthree\n')
    run('add', '.')
    run('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one')
    await writeFile(join(root, 'a.txt'), 'one\n2\nthree\nfour\n')
    const lines = new LiveLines(noted)
    const followed = new Map([['p/t', tree(root)]])
    lines.beat(followed)
    await expect
      .poll(() => lines.beat(followed).get('p/t'), { timeout: 5_000 })
      .toEqual({ added: 2, removed: 1 })
  })
})

const roots: string[] = []
afterEach(async () => {
  notes.splice(0)
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
