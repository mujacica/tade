import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { KnowledgeRepo } from '../src/repo.ts'

describe('knowledge.git', () => {
  it('makes one commit per regeneration, as Tade, and none where nothing changed', async () => {
    const repo = await KnowledgeRepo.open(`${tmp()}/knowledge.git`)
    expect(await repo.head()).toBeNull()
    expect(await repo.commit([], 'nothing', 1)).toBeNull()
    const first = await repo.commit(
      [{ path: 'knowledge/p/a.md', content: 'one\n' }],
      'write a',
      1_000,
    )
    expect(first).toMatch(/^[0-9a-f]{40}$/)
    expect(
      await repo.commit([{ path: 'knowledge/p/a.md', content: 'one\n' }], 'again', 2_000),
    ).toBeNull()
    const second = await repo.commit(
      [
        { path: 'knowledge/p/a.md', content: 'two\n' },
        { path: 'knowledge/p/b.md', content: 'b\n' },
      ],
      'rewrite',
      3_000,
    )
    expect(await repo.read('knowledge/p/a.md')).toBe('two\n')
    expect(await repo.read('knowledge/p/a.md', first as string)).toBe('one\n')
    expect(await repo.read('knowledge/p/gone.md')).toBeNull()
    const log = await repo.log()
    expect(log.map((e) => e.sha)).toEqual([second, first])
    expect(log[0]).toMatchObject({
      authorName: 'Tade',
      authorEmail: 'tade@tade.invalid',
      subject: 'rewrite',
    })
    expect((await repo.log('knowledge/p/b.md')).map((e) => e.sha)).toEqual([second])
    expect([...(await repo.files('main', 'knowledge')).keys()].sort()).toEqual([
      'knowledge/p/a.md',
      'knowledge/p/b.md',
    ])
  })

  it('deletes a file, refuses a path that walks out, and loses to a writer that was first', async () => {
    const repo = await KnowledgeRepo.open(`${tmp()}/k.git`)
    const first = (await repo.commit([{ path: 'a.md', content: 'a' }], 'a', 1)) as string
    await repo.commit([{ path: 'a.md', content: null }], 'delete', 2)
    expect(await repo.read('a.md')).toBeNull()
    await expect(repo.commit([{ path: '../x', content: 'x' }], 'x', 3)).rejects.toThrow(
      /not a path/,
    )
    await expect(repo.read('/etc/passwd')).rejects.toThrow(/not a path/)
    // A commit built on a head that has since moved does not take `main`.
    const tree = await repo.treeWith(first, [{ path: 'b.md', content: 'b' }])
    const late = await repo.commitTree(tree, [first], 'late', 4)
    await expect(repo.advance(late, first)).rejects.toThrow()
  })
})
