import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { openKnowledgeDb } from '../src/db.ts'
import { Mirror } from '../src/mirror.ts'
import { indexRepoDocs, isRepoDoc, REPO_DOC_MAX_BYTES, repoDocKey } from '../src/repo-docs.ts'
import { search } from '../src/search.ts'

// A repository's own docs (design §5.2): READMEs, `docs/` and ADRs, put in the
// full-text index at the commit indexed, cited there, and taken out with the file.

const open: Array<{ close(): void }> = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

function world() {
  const repo = mkrepo()
  repo.commit('docs', {
    'docs/guide.md': '# Guide\nThe ledger settles refunds nightly.\n',
    'architecture/decisions/0001-queue.md':
      '# Use a queue\nRefunds travel over the settlement queue.\n',
    'src/server.ts': 'export const settlement = 1\n',
    'docs/logo.png': 'not read: not a doc',
  })
  const db = openKnowledgeDb(':memory:')
  open.push(db)
  return { repo, db, root: tmp('tade-mirrors-') }
}

describe("a repository's docs", () => {
  it('reads READMEs, docs/ and ADRs, and nothing else', () => {
    expect(isRepoDoc('README.md')).toBe(true)
    expect(isRepoDoc('packages/api/readme')).toBe(true)
    expect(isRepoDoc('docs/setup/install.rst')).toBe(true)
    expect(isRepoDoc('doc/notes.txt')).toBe(true)
    expect(isRepoDoc('docs/adr/0002-db.md')).toBe(true)
    expect(isRepoDoc('architecture/decisions/0001.md')).toBe(true)
    expect(isRepoDoc('src/adrs/0003.adoc')).toBe(true)
    expect(isRepoDoc('docs/logo.png')).toBe(false)
    expect(isRepoDoc('src/server.ts')).toBe(false)
    expect(isRepoDoc('CHANGELOG.md')).toBe(false)
    expect(isRepoDoc('packages/docs/x.md')).toBe(false)
  })

  it('puts them in the index as documents cited at the commit, and follows the tree', async () => {
    const w = world()
    const mirror = await Mirror.ensure(w.root, 'acme/ledger', w.repo.root)
    const first = w.repo.head()
    expect(await indexRepoDocs(w.db, mirror, first, 1)).toEqual({
      put: 3,
      kept: 0,
      removed: 0,
      skipped: 0,
    })
    const hits = search(w.db, 'refunds', { kinds: ['document'] })
    expect(hits.map((hit) => [hit.key, hit.source]).sort()).toEqual([
      [
        repoDocKey('acme/ledger', 'architecture/decisions/0001-queue.md'),
        `acme/ledger@${first}:architecture/decisions/0001-queue.md`,
      ],
      [repoDocKey('acme/ledger', 'docs/guide.md'), `acme/ledger@${first}:docs/guide.md`],
    ])
    expect(search(w.db, 'settlement', { kinds: ['document'] })).toHaveLength(1)

    w.repo.git('rm', '-q', 'docs/guide.md')
    w.repo.commit('more', { 'README.md': '# Ledger\nWhere refunds are written.\n' })
    await mirror.fetch()
    const second = w.repo.head()
    // The README changed, the ADR did not and moves its citation, the guide is gone.
    expect(await indexRepoDocs(w.db, mirror, second, 2)).toEqual({
      put: 1,
      kept: 1,
      removed: 1,
      skipped: 0,
    })
    const after = search(w.db, 'refunds', { kinds: ['document'] })
    expect(after.map((hit) => hit.source).sort()).toEqual([
      `acme/ledger@${second}:README.md`,
      `acme/ledger@${second}:architecture/decisions/0001-queue.md`,
    ])
  })

  it('leaves out, and counts, what is too big or not text', async () => {
    const w = world()
    w.repo.commit('big', {
      'docs/huge.md': 'x'.repeat(REPO_DOC_MAX_BYTES + 1),
      'docs/binary.md': 'a\u0000b',
    })
    const mirror = await Mirror.ensure(w.root, 'acme/ledger', w.repo.root)
    const report = await indexRepoDocs(w.db, mirror, w.repo.head(), 1)
    expect(report).toMatchObject({ put: 3, skipped: 2 })
  })
})
