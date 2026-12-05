import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { takeRunLock } from '@tade/checks-core'
import { ConfigSchema, recordsDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../test/fixtures/workflow.ts'
import { batchDir, treeAt } from '../src/batch.ts'
import { bringTogether, tasksTouching } from '../src/bring-together.ts'

// Two machines' copies of one branch brought together in a tree of Tade's own:
// real repositories, a real merge and a real check, which fails while a file
// called `broken` is in the tree.

function apart(opts: { gate?: string | null; here?: Files; there?: Files } = {}) {
  const here = mkrepo()
  const gate = opts.gate === undefined ? 'test ! -e broken' : opts.gate
  here.commit('what both begin with', {
    'shared.txt': 'one\n',
    ...(gate === null ? {} : { [CI_WORKFLOW]: ciWorkflow([{ id: 'tests', run: gate }]) }),
  })
  const there = join(tmp('tade-there-'), 'repo')
  runGit(here.root, 'clone', '-q', here.root, there)
  for (const [path, text] of Object.entries(opts.there ?? { 'theirs.txt': 'theirs\n' })) {
    writeFileSync(join(there, path), text)
  }
  runGit(there, 'add', '-A')
  runGit(there, 'commit', '-q', '-m', 'work there\n\nTade-Task: app/there')
  const target = runGit(there, 'rev-parse', 'HEAD').trim()
  const head = here.commit(
    'work here\n\nTade-Task: app/here',
    opts.here ?? { 'mine.txt': 'mine\n' },
  )
  // Its objects and no ref, as a look brings another machine's.
  here.git('fetch', '-q', '--no-write-fetch-head', there, 'main')
  const config = ConfigSchema.parse({
    projects: { app: { root: here.root, push: 'never', checks: { full: 'batched' } } },
  })
  const bring = () =>
    bringTogether({
      config,
      home: here.home,
      userHome: here.home,
      project: 'app',
      root: here.root,
      head,
      target,
      message: "Merge vps's main into main",
    })
  return { here, config, head, target, bring }
}
type Files = Record<string, string>

describe('two copies of a branch brought together', () => {
  it('is merged and checked in a tree of Tade’s own, with everything in the checkout as it was', async () => {
    const { here, head, target, bring } = apart()
    writeFileSync(join(here.root, 'mine.txt'), 'somebody is editing this\n')
    writeFileSync(join(here.root, 'half-written.txt'), 'wip\n')
    const before = { refs: here.git('for-each-ref'), status: here.git('status', '--porcelain') }
    const came = await bring()
    if (came.kind !== 'merged') throw new Error(JSON.stringify(came))
    expect(came.checks).toEqual(['tests'])
    expect(here.git('log', '-1', '--format=%P%n%s', came.sha).trim()).toBe(
      `${head} ${target}\nMerge vps's main into main`,
    )
    // Only its objects reached the repository: no branch moved, no file, no ref.
    expect(here.head()).toBe(head)
    expect({
      refs: here.git('for-each-ref'),
      status: here.git('status', '--porcelain'),
    }).toEqual(before)
    expect(existsSync(join(here.root, '.git', 'FETCH_HEAD'))).toBe(false)
    expect(readFileSync(join(here.root, 'mine.txt'), 'utf8')).toBe('somebody is editing this\n')
  })

  it('names the files git says conflict, keeps nothing, and can be tried again', async () => {
    const { here, head, bring } = apart({
      here: { 'shared.txt': 'mine\n', 'mine.txt': 'mine\n' },
      there: { 'shared.txt': 'theirs\n' },
    })
    expect(await bring()).toEqual({ kind: 'conflict', files: ['shared.txt'] })
    expect(await bring()).toEqual({ kind: 'conflict', files: ['shared.txt'] })
    expect(here.head()).toBe(head)
    expect(here.git('status', '--porcelain')).toBe('')
  })

  it('never takes a resolution somebody’s rerere remembers for a merge with no conflict', async () => {
    const { here, head, target, bring } = apart({
      here: { 'shared.txt': 'mine\n' },
      there: { 'shared.txt': 'theirs\n' },
    })
    const tree = batchDir(here.home, 'app')
    runGit(here.home, 'clone', '-q', '--shared', '--no-checkout', here.root, tree)
    runGit(tree, 'config', 'rerere.enabled', 'true')
    runGit(tree, 'config', 'rerere.autoUpdate', 'true')
    runGit(tree, 'checkout', '-q', '--detach', head)
    expect(() => runGit(tree, 'merge', '-q', target)).toThrow()
    writeFileSync(join(tree, 'shared.txt'), 'remembered\n')
    runGit(tree, 'commit', '-q', '-a', '-m', 'remembered')
    expect(await bring()).toEqual({ kind: 'conflict', files: ['shared.txt'] })
  })

  it('is red where a check fails on the two together, and lands nothing', async () => {
    const { here, head, bring } = apart({ there: { broken: 'x\n' } })
    const came = await bring()
    expect(came).toMatchObject({ kind: 'red', failed: [{ check: 'tests', state: 'failed' }] })
    expect(here.head()).toBe(head)
  })

  it('goes to the full checks when the tests the merge touches stand aside for them', async () => {
    // A related script that stands aside (exit 77, `STANDS_ASIDE`) ran nothing,
    // so the merge is the full checks' to judge, as one too wide for related is.
    const standing = {
      'mine.txt': 'mine\n',
      'package.json': JSON.stringify({ scripts: { 'test:related': 'sh related.sh' } }),
      'related.sh': 'echo "the merge reaches most of the suite: standing aside"\nexit 77\n',
      'pnpm-lock.yaml': '',
    }
    const red = await apart({ here: standing, there: { broken: 'x\n' } }).bring()
    expect(red).toMatchObject({ kind: 'red', failed: [{ check: 'tests', state: 'failed' }] })
    const green = await apart({ here: standing }).bring()
    if (green.kind !== 'merged') throw new Error(JSON.stringify(green))
    expect(green.checks).toEqual(['tests'])
  })

  it('is never called checked where the project says nothing to check it with', async () => {
    expect(await apart({ gate: null }).bring()).toEqual({ kind: 'unchecked' })
  })

  it('waits for whoever has the checkout’s run, and says it is only busy', async () => {
    const { here, bring } = apart()
    const lock = await takeRunLock(recordsDir(here.home, 'app'), 'tests')
    if ('held' in lock) throw new Error('the lock was already held')
    expect(await bring()).toMatchObject({ kind: 'cannot', busy: true })
    await lock.release()
    expect(await bring()).toMatchObject({ kind: 'merged' })
  })

  it('begins again after a Tade that went halfway through a merge, with its lock left behind', async () => {
    const { here, head, target, config, bring } = apart({
      here: { 'shared.txt': 'mine\n' },
      there: { 'shared.txt': 'theirs\n' },
    })
    const tree = await treeAt({
      config,
      home: here.home,
      project: 'app',
      root: here.root,
      commit: head,
    })
    if (!('dir' in tree)) throw new Error(tree.problem)
    expect(() => runGit(tree.dir, 'merge', '-q', target)).toThrow()
    expect(existsSync(join(tree.dir, '.git', 'MERGE_HEAD'))).toBe(true)
    const lock = join(tree.dir, '.git', 'index.lock')
    writeFileSync(lock, '')
    const longAgo = new Date(Date.now() - 3_600_000)
    utimesSync(lock, longAgo, longAgo)
    expect(await bring()).toEqual({ kind: 'conflict', files: ['shared.txt'] })
    expect(existsSync(join(tree.dir, '.git', 'MERGE_HEAD'))).toBe(false)
  })

  it('takes the other side as it is where it already has everything here', async () => {
    const { here, target, config } = apart()
    const fork = here.git('merge-base', 'HEAD', target).trim()
    const came = await bringTogether({
      config,
      home: here.home,
      userHome: here.home,
      project: 'app',
      root: here.root,
      head: fork,
      target,
      message: 'unused',
    })
    expect(came).toMatchObject({ kind: 'merged', sha: target })
  })

  it('reads whose commits touch a file by their trailers, and nobody’s as nobody', async () => {
    const { here, head, target } = apart({ here: { 'a [b].txt': 'x\n' } })
    here.commit('nobody’s', { 'a [b].txt': 'y\n' })
    const fork = here.git('merge-base', head, target).trim()
    expect(await tasksTouching(here.root, `${fork}..HEAD`, ['a [b].txt'])).toEqual(['app/here'])
    expect(await tasksTouching(here.root, `${fork}..HEAD`, ['theirs.txt'])).toEqual([])
    expect(await tasksTouching(here.root, `${fork}..${target}`, ['theirs.txt'])).toEqual([
      'app/there',
    ])
    expect(await tasksTouching(here.root, `${fork}..HEAD`, [])).toEqual([])
  })
})
