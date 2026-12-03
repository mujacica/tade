import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logsDir, recordsPath, writeRun } from '@tade/checks-core'
import { recordsDir, type TadeEvent } from '@tade/core'
import {
  checksRev,
  TREE_PAGES,
  TREE_PIECE,
  type TreeKind,
  type TreePiece,
  treeWanted,
} from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo } from '../../../../test/fixtures/mkrepo.ts'
import { RunsAsked } from '../../src/wire/runs-asked.ts'
import { placesOnly, type TreesHeld, treesFor, wasIn } from '../../src/wire/web-trees.ts'
import { configOf, held as nothingHeld } from './trees-held.ts'

// What a page reads of a project's work, out of a real repository: what changed
// and its diff, its commits, its checks and their whole logs, and its files —
// each in pieces, with keys out, and never a byte from outside its tree.

const KEY = 's3cret-key-value-1234'
let repo: Repo
let held: TreesHeld
let troubles: string[]
let worktrees: Map<string, { root: string; base: string | null }>
let calls: TadeEvent[]
let overrides: TadeEvent[]

beforeEach(() => {
  repo = mkrepo()
  troubles = []
  worktrees = new Map()
  calls = []
  overrides = []
  held = nothingHeld(repo.home, {
    config: () => configOf(repo.root),
    live: () => ({
      worktreeOf: (task) => worktrees.get(task)?.root ?? null,
      baseOf: (task) => worktrees.get(task ?? '')?.base ?? null,
      overrideLines: overrides,
    }),
    known: () => [KEY],
    places: () => ({ work: null, tade: repo.home, home: '/home/somebody' }),
    now: () => Date.parse('2026-12-03T10:00:00Z'),
    calls: async () => calls,
    asked: new RunsAsked(() => 0),
    trouble: (err) => void troubles.push(err.message),
  })
})

/** One read, asked the way a request asks for it. */
async function read<K extends TreeKind>(kind: K, query: Record<string, string> = {}) {
  const wanted = treeWanted(kind, new URLSearchParams({ project: 'app', ...query }))
  if (wanted === null) throw new Error(`${kind} was not an ask`)
  return treesFor(held).read(kind, wanted)
}

/** The whole of something, piece after piece, as a page reads it. */
async function whole(kind: 'diff' | 'file' | 'log', query: Record<string, string>) {
  let words = ''
  let mark = ''
  let pieces = 0
  for (let from: number | null = 0; from !== null; pieces += 1) {
    const got: TreePiece = await read(kind, { ...query, from: String(from), mark })
    expect(got.why).toBeNull()
    words += got.words
    mark = got.mark
    from = got.next
  }
  return { words, pieces }
}

const lines = (n: number, of = 'line') =>
  Array.from({ length: n }, (_, at) => `${of} ${at} of the file`).join('\n')

describe('what changed', () => {
  it('is every file that is not committed in a checkout, new ones too', async () => {
    repo.commit('start', { 'a.ts': 'one\ntwo\n', 'b.ts': 'b\n', 'old.ts': lines(30) })
    repo.git('mv', 'old.ts', 'renamed.ts')
    rmSync(join(repo.root, 'b.ts'))
    repo.write({ 'a.ts': 'one\n2\nthree\n', 'fresh.ts': 'new\n' })
    const got = await read('changes')
    expect(got.why).toBeNull()
    expect(got.tree).toMatchObject({ project: 'app', task: '', branch: 'main', base: '' })
    const by = Object.fromEntries(got.files.map((one) => [one.path, one]))
    expect(by['a.ts']).toMatchObject({ what: 'changed', added: 2, removed: 1, was: '' })
    expect(by['b.ts']).toMatchObject({ what: 'removed', removed: 1 })
    expect(by['renamed.ts']).toMatchObject({ what: 'renamed', was: 'old.ts' })
    // Nobody counted it, and that is not nought.
    expect(by['fresh.ts']).toMatchObject({ what: 'new', added: null })
    expect(got.all).toBe(4)
    expect(got.added).toBe(2)
  })

  it('is measured from where a task’s own branch began', async () => {
    const at = repo.addTask('mine', { project: 'app' })
    worktrees.set('app/mine', { root: at, base: 'main' })
    repo.commit('mine', { 'mine.ts': 'mine\n' }, at)
    repo.commit('main moved', { 'theirs.ts': 'theirs\n' })
    const got = await read('changes', { task: 'app/mine' })
    expect(got.tree).toMatchObject({ shared: false, branch: 'tade/mine', base: 'main' })
    expect(got.files.map((one) => one.path)).toEqual(['mine.ts'])
  })

  it('is nobody’s in a checkout several work in: a task there has only its commits', async () => {
    worktrees.set('app/one', { root: repo.root, base: 'main' })
    repo.write({ 'loose.ts': 'whose\n' })
    repo.commit('one: first\n\nTade-Task: app/one', { 'one.ts': '1\n' })
    repo.commit('two: other\n\nTade-Task: app/two', { 'two.ts': '2\n' })
    repo.commit('quotes it\n\nsays Tade-Task: app/one in its words\n\nTade-Task: app/two', {
      'three.ts': '3\n',
    })
    const got = await read('changes', { task: 'app/one' })
    expect(got.tree?.shared).toBe(true)
    expect(got.files).toEqual([])
    const log = await read('commits', { task: 'app/one' })
    expect(log.commits.map((one) => one.subject)).toEqual(['one: first'])
    expect((await read('diff', { task: 'app/one', path: 'loose.ts' })).why).toBe('none')
  })

  it('comes in pages', async () => {
    const many = Object.fromEntries(
      Array.from({ length: TREE_PAGES.files + 5 }, (_, n) => [
        `f${String(n).padStart(4, '0')}.ts`,
        'x\n',
      ]),
    )
    repo.write(many)
    const first = await read('changes')
    expect(first.files).toHaveLength(TREE_PAGES.files)
    const rest = await read('changes', { from: String(TREE_PAGES.files) })
    expect(rest.files).toHaveLength(5)
    expect(rest.all).toBe(TREE_PAGES.files + 5)
  })

  it('names the renamed, and only them', () => {
    expect([...wasIn('R100\0a\0b\0M\0c\0C75\0d\0e\0')]).toEqual([['b', 'a']])
  })
})

describe('one file’s diff', () => {
  it('is read whole, piece after piece, and a piece of another writing is never joined', async () => {
    repo.commit('start', { 'big.ts': `${lines(6_000)}\n` })
    repo.write({ 'big.ts': `${lines(6_000, 'other')}\n` })
    const { words, pieces } = await whole('diff', { path: 'big.ts' })
    expect(pieces).toBeGreaterThan(4)
    expect(words).toContain('-line 0 of the file')
    expect(words).toContain('-line 5999 of the file')
    expect(words).toContain('+other 5999 of the file')
    expect(words.split('\n').filter((one) => one.startsWith('+other'))).toHaveLength(6_000)
    const first = await read('diff', { path: 'big.ts' })
    repo.write({ 'big.ts': 'short\n' })
    const next = { path: 'big.ts', from: String(first.next), mark: first.mark }
    expect((await read('diff', next)).why).toBe('moved')
  })

  it('shows a new file as all new, a removed one as gone, and a renamed one as renamed', async () => {
    repo.commit('start', { 'gone.ts': 'bye\n', 'old.ts': lines(30) })
    rmSync(join(repo.root, 'gone.ts'))
    repo.git('mv', 'old.ts', 'renamed.ts')
    repo.write({ 'fresh.ts': 'hello\n' })
    expect((await whole('diff', { path: 'fresh.ts' })).words).toContain('+hello')
    expect((await whole('diff', { path: 'gone.ts' })).words).toContain('-bye')
    const moved = await whole('diff', { path: 'renamed.ts', was: 'old.ts' })
    expect(moved.words).toContain('rename from old.ts')
  })

  it('of a commit is what it brought, its first one and a merge included', async () => {
    const first = repo.git('rev-list', '--max-parents=0', 'HEAD').trim()
    expect((await whole('diff', { sha: first, path: 'README.md' })).words).toContain('+# fixture')
    repo.git('checkout', '-q', '-b', 'side')
    repo.commit('side', { 'side.ts': 'side\n' })
    repo.git('checkout', '-q', 'main')
    repo.commit('main', { 'main.ts': 'main\n' })
    repo.git('merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    const sha = repo.head()
    const got = await read('commit', { sha })
    expect(got.commit).toMatchObject({ sha, subject: 'merge side' })
    expect(got.files.map((one) => one.path)).toEqual(['side.ts'])
    expect((await whole('diff', { sha, path: 'side.ts' })).words).toContain('+side')
  })

  it('takes a key out, where a piece ends in the middle of it too', async () => {
    // A private key's block across the edge of a piece.
    const block = [
      '-----BEGIN PRIVATE KEY-----',
      ...Array.from(
        { length: 40 },
        (_, n) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${String(n).padStart(8, 'A')}`,
      ),
      '-----END PRIVATE KEY-----',
    ].join('\n')
    const lead = `${'x'.repeat(59)}\n`.repeat(Math.floor(TREE_PIECE / 61) - 8)
    repo.write({ 'k.ts': `${lead}${block}\nuse ${KEY}\nend\n` })
    const { words, pieces } = await whole('diff', { path: 'k.ts' })
    expect(pieces).toBeGreaterThan(1)
    expect(words).not.toContain('MIIEvQ')
    expect(words).not.toContain(KEY)
    expect(words).toContain('+end')
  })

  it('never shows what a link leads to, and runs nothing the checkout names', async () => {
    const outside = join(repo.home, 'outside.txt')
    writeFileSync(outside, 'not in the tree\n')
    symlinkSync(outside, join(repo.root, 'link.ts'))
    const got = await read('diff', { path: 'link.ts' })
    expect(got.words).not.toContain('not in the tree')
    repo.commit('start', { 'a.ts': 'one\n', '.gitattributes': '*.ts diff=evil\n' })
    const ran = join(repo.home, 'ran')
    repo.git('config', 'diff.evil.command', `touch ${ran}; true`)
    repo.git('config', 'diff.evil.textconv', `touch ${ran}; cat`)
    repo.write({ 'a.ts': 'two\n' })
    expect((await whole('diff', { path: 'a.ts' })).words).toContain('+two')
    expect((await read('folder')).entries.map((one) => one.name)).toContain('a.ts')
    const { existsSync } = await import('node:fs')
    expect(existsSync(ran)).toBe(false)
  })

  it('says a line is too long rather than cutting it', async () => {
    repo.write({ 'min.js': `${'x'.repeat(700_000)}\nend\n` })
    const first = await read('diff', { path: 'min.js' })
    expect(first.why).toBeNull()
    const got = await read('diff', { path: 'min.js', from: String(first.next), mark: first.mark })
    expect(got).toMatchObject({ why: 'long line', words: '' })
    // One longer than a piece is read whole.
    repo.write({ 'wide.js': `${'y'.repeat(90_000)}\nend\n` })
    expect((await whole('diff', { path: 'wide.js' })).words).toContain(`+${'y'.repeat(90_000)}\n`)
  })
})

describe('the commits', () => {
  it('come in pages, newest first, each with whose it says it is', async () => {
    for (let n = 0; n < TREE_PAGES.commits + 3; n += 1) {
      repo.commit(`number ${n}${n % 2 ? '\n\nTade-Task: app/odd' : ''}`, { 'n.txt': `${n}\n` })
    }
    const first = await read('commits')
    expect(first.commits).toHaveLength(TREE_PAGES.commits)
    expect(first.commits[0]).toMatchObject({ subject: 'number 42', task: '', added: 1, removed: 1 })
    expect(first.commits[1]?.task).toBe('app/odd')
    const rest = await read('commits', { from: String(first.next) })
    expect(rest.commits).toHaveLength(4)
    expect(rest.next).toBeNull()
  })

  it('are none in a repository with none, and one nobody has is not there', async () => {
    repo.git('checkout', '-q', '--orphan', 'empty')
    expect(await read('commits')).toMatchObject({ commits: [], why: null })
    expect((await read('commit', { sha: 'a'.repeat(40) })).why).toBe('none')
  })
})

describe('the checks', () => {
  const at = (n: number) => new Date(Date.parse('2026-12-03T09:00:00Z') + n * 1_000).toISOString()
  const run = (over: Record<string, unknown> = {}) => ({
    id: `x:tests:here:${Math.random()}`,
    check: 'tests',
    commit: repo.head(),
    state: 'failed' as const,
    where: { kind: 'here' as const, runner: 'local', host: 'here' },
    required: true,
    startedAt: at(0),
    finishedAt: at(65),
    code: 1,
    summary: '3 failed',
    by: 'app/mine',
    tail: 'the end of it\n',
    failing: { files: ['a.test.ts', `${KEY}.test.ts`], more: 2 },
    ...over,
  })
  const records = () => recordsDir(repo.home, 'app')
  const logged = (name: string, words: string) => {
    const path = join(logsDir(records()), name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, words)
  }

  it('are unknown where nobody ran them, and red where one is, with what failed', async () => {
    const before = await read('checks')
    expect(before).toMatchObject({ state: 'unknown', overruled: null, running: null })
    expect(before.checks).toMatchObject([{ id: 'tests', state: 'not run', seconds: null, at: '' }])
    await writeRun(records(), run())
    const got = await read('checks')
    expect(got.state).toBe('fail')
    expect(got.checks[0]).toMatchObject({
      state: 'failed',
      summary: '3 failed',
      seconds: 65,
      more: 2,
      tail: true,
      log: '',
    })
    expect(got.checks[0]?.failing[0]).toBe('a.test.ts')
    expect(got.checks[0]?.failing[1]).not.toContain(KEY)
    // What an act on them assumes moved with it.
    expect(got.rev).not.toBe(before.rev)
    const moved = { head: repo.head(), state: 'fail', running: false, newest: Date.parse(at(65)) }
    expect(got.rev).toBe(checksRev(moved as Parameters<typeof checksRev>[0]))
  })

  it('say where the record of earlier runs could not be read, with any key taken out', async () => {
    const line = (over: Record<string, unknown>) => {
      const path = recordsPath(records())
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, `${JSON.stringify(run(over))}\n`)
    }
    const recordTrouble = `the record of earlier runs could not be read (EACCES ${KEY})`
    line({ recordTrouble })
    const alone = (await read('checks')).checks[0]?.summary ?? ''
    expect(alone).toMatch(/^3 failed · the record of earlier runs could not be read \(EACCES /)
    expect(alone).not.toContain(KEY)
    // Beside what could not be kept of its log, and neither in the other's place.
    line({ logTrouble: 'its whole log could not be kept: the disk is full', recordTrouble })
    const both = (await read('checks')).checks[0]?.summary ?? ''
    expect(both).toContain('its whole log could not be kept: the disk is full')
    expect(both).toContain('the record of earlier runs could not be read')
    expect(both).not.toContain(KEY)
    // A run with neither says neither.
    line({})
    expect((await read('checks')).checks[0]?.summary).toBe('3 failed')
  })

  it('say what was overruled and by whom, until it is spent', async () => {
    await writeRun(records(), run())
    const over = (detail: Record<string, unknown>, task: string | null) =>
      overrides.push({
        seq: 1,
        ts: at(100),
        type: 'tool_call',
        task,
        detail: { tool: 'checks_override', by: 'you', input: detail },
      } as unknown as TadeEvent)
    over({ scope: 'this project', project: 'app', reason: `flaky ${KEY}`, hours: 2 }, null)
    const got = (await read('checks')).overruled
    expect(got).toMatchObject({ by: 'you', scope: 'this project', until: at(100 + 7_200) })
    expect(got?.reason).not.toContain(KEY)
    // For one push, a push after it spends it: which the journal's own calls say.
    overrides.length = 0
    worktrees.set('app/mine', { root: repo.root, base: null })
    over({ scope: 'next push', task: 'app/mine', project: 'app', reason: 'not mine' }, 'app/mine')
    expect((await read('checks', { task: 'app/mine' })).overruled).toMatchObject({ until: '' })
    calls.push({
      seq: 2,
      ts: at(200),
      type: 'tool_call',
      task: 'app/mine',
      detail: { tool: 'bash', command: 'git push' },
    } as unknown as TadeEvent)
    expect((await read('checks', { task: 'app/mine' })).overruled).toBeNull()
  })

  it('say what a run asked for here waits for, and why one did not happen', async () => {
    held.asked.waits(records(), 'waiting for the machine')
    expect(await read('checks')).toMatchObject({ waiting: 'waiting for the machine', trouble: '' })
    held.asked.ended(records(), 'busy')
    expect(await read('checks')).toMatchObject({ waiting: '', trouble: 'busy' })
  })

  it('keep a whole log that is read from its start, and from its end', async () => {
    const name = 'abc123-0011aabb.log'
    const words = `${lines(5_000)}\nuse ${KEY}\n\u001b[31mred\u001b[0m at ${repo.root}/a.ts /usr/lib/x\n`
    logged(name, words)
    await writeRun(records(), run({ log: name }))
    expect((await read('checks')).checks[0]?.log).toBe(name)
    const got = await whole('log', { check: 'tests', log: name })
    expect(got.pieces).toBeGreaterThan(1)
    expect(got.words.startsWith('line 0 of the file\n')).toBe(true)
    expect(got.words).not.toContain(KEY)
    // Its colours go, this machine's own places are shortened, and nothing else is.
    expect(got.words.endsWith('red at ./a.ts /usr/lib/x\n')).toBe(true)
    const last = await read('log', { check: 'tests', log: name, end: '0' })
    expect(last.next).toBeNull()
    expect(last.words.endsWith('/usr/lib/x\n')).toBe(true)
    const before = await read('log', {
      check: 'tests',
      log: name,
      end: String(last.before),
      mark: last.mark,
    })
    // Back to the start, the two joined are the whole of it, with nothing twice.
    let all = before.words + last.words
    for (let end = before.before; end !== null; ) {
      const one = await read('log', { check: 'tests', log: name, end: String(end) })
      all = one.words + all
      end = one.before
    }
    expect(all).toBe(got.words)
  })

  it('say only its end was kept, or that it printed nothing, and never read another file', async () => {
    await writeRun(records(), run())
    expect(await read('log', { check: 'tests' })).toMatchObject({
      why: 'not kept',
      words: 'the end of it\n',
    })
    await writeRun(records(), run({ log: 'abc123-00000000.log', tail: '', finishedAt: at(70) }))
    const none = await read('log', { check: 'tests', log: 'abc123-00000000.log' })
    expect(none).toMatchObject({ why: 'nothing', words: '' })
    logged('abc123-99999999.log', 'no run names this\n')
    expect((await read('log', { check: 'tests', log: 'abc123-99999999.log' })).why).toBe('none')
    expect((await read('log', { check: 'other' })).why).toBe('none')
  })

  it('read the log of a check that is still running', async () => {
    const { writeRunning } = await import('@tade/checks-core')
    const name = 'abc123-5555eeee.log'
    const going = {
      pid: process.pid,
      commit: repo.head(),
      by: 'you',
      at: at(0),
      checks: [
        {
          check: 'tests',
          state: 'running' as const,
          startedAt: at(1),
          finishedAt: null,
          log: name,
        },
      ],
    }
    await writeRunning(records(), going)
    expect(await read('log', { check: 'tests', log: name })).toMatchObject({
      going: true,
      words: '',
    })
    logged(name, 'so far\n')
    expect(await read('log', { check: 'tests', log: name })).toMatchObject({
      going: true,
      words: 'so far\n',
    })
    expect(await read('checks')).toMatchObject({
      running: { done: 0, total: 1 },
      checks: [{ state: 'running', since: at(1), log: name, seconds: null }],
    })
  })
})

describe('the files', () => {
  it('are a folder at a time, folders first, and never git’s own', async () => {
    repo.write({ 'b.ts': 'b\n', 'src/a.ts': 'a\n', 'src/deep/c.ts': 'c\n' })
    const top = await read('folder')
    expect(top.entries.map((one) => [one.name, one.what])).toEqual([
      ['src', 'folder'],
      ['b.ts', 'file'],
      ['README.md', 'file'],
    ])
    const src = await read('folder', { path: 'src' })
    expect(src.entries.map((one) => one.name)).toEqual(['deep', 'a.ts'])
    expect(src.entries[1]?.size).toBe(2)
    expect((await read('folder', { path: 'nowhere' })).why).toBe('none')
    expect((await read('folder', { path: 'b.ts' })).why).toBe('gone')
  })

  it('are read whole in pieces, and say it when one changed', async () => {
    repo.write({ 'big.md': `${lines(9_000)}\n${KEY}\n` })
    const { words, pieces } = await whole('file', { path: 'big.md' })
    expect(pieces).toBeGreaterThan(3)
    expect(words).toContain('line 8999 of the file')
    expect(words).not.toContain(KEY)
    const first = await read('file', { path: 'big.md' })
    repo.write({ 'big.md': 'again\n' })
    expect((await read('file', { path: 'big.md', mark: first.mark })).why).toBe('moved')
  })

  it('say what is not text, and what is a folder', async () => {
    writeFileSync(join(repo.root, 'x.bin'), Buffer.from([0, 1, 2, 3]))
    expect((await read('file', { path: 'x.bin' })).why).toBe('binary')
    repo.write({ 'src/a.ts': 'a\n' })
    expect((await read('file', { path: 'src' })).why).toBe('gone')
    repo.write({ empty: '' })
    expect(await read('file', { path: 'empty' })).toMatchObject({
      words: '',
      next: null,
      why: null,
    })
  })

  it('are never outside the tree, whatever a link says', async () => {
    const outside = join(repo.home, 'secrets')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'a.txt'), 'out\n')
    symlinkSync(outside, join(repo.root, 'way-out'))
    symlinkSync(join(outside, 'a.txt'), join(repo.root, 'one.txt'))
    symlinkSync(join(repo.root, '.git'), join(repo.root, 'git-too'))
    for (const path of ['way-out/a.txt', 'one.txt', 'git-too/config']) {
      expect(await read('file', { path }), path).toMatchObject({ why: 'none', words: '' })
    }
    expect((await read('folder', { path: 'way-out' })).why).toBe('none')
    expect((await read('folder', { path: 'git-too' })).why).toBe('none')
    const links = (await read('folder')).entries.filter((one) => one.what === 'link')
    expect(links).toHaveLength(3)
  })
})

describe('what is not there', () => {
  it('is said, for a project and a task nobody has', async () => {
    for (const kind of ['changes', 'commits', 'checks', 'folder'] as const) {
      expect((await read(kind, { project: 'nobody' })).why, kind).toBe('none')
      expect((await read(kind, { task: 'app/nobody' })).why, kind).toBe('none')
    }
    const more = {
      diff: { path: 'a' },
      log: { check: 'tests' },
      file: { path: 'a' },
      commit: { sha: 'a'.repeat(40) },
    }
    for (const [kind, query] of Object.entries(more)) {
      const got = await read(
        kind as 'diff',
        { project: 'nobody', ...query } as Record<string, string>,
      )
      expect(got.why, kind).toBe('none')
    }
    worktrees.set('app/gone', { root: join(repo.home, 'not-there'), base: null })
    expect((await read('changes', { task: 'app/gone' })).why).toBe('none')
  })

  it('is said where the disk would not answer, and at the machine too', async () => {
    held.config = () => {
      throw new Error('the disk said no')
    }
    expect((await read('changes')).why).toBe('unread')
    expect(troubles).toEqual(['the disk said no'])
  })

  it('is said where too much is read at once', async () => {
    const trees = treesFor(held)
    const wanted = treeWanted('checks', new URLSearchParams({ project: 'app' }))
    if (wanted === null) throw new Error('not an ask')
    const all = await Promise.all(Array.from({ length: 14 }, () => trees.read('checks', wanted)))
    expect(all.filter((one) => one.why === 'busy')).toHaveLength(2)
  })
})

describe('places', () => {
  it('are shortened where they are this machine’s own, and code is left as it is', () => {
    const places = { work: null, tade: '/home/a/.tade', home: '/home/a' }
    expect(placesOnly("cd /w/app && cat /home/a/.tade/x '/api/tree/:kind'", '/w/app', places)).toBe(
      "cd . && cat ~/.tade/x '/api/tree/:kind'",
    )
  })
})
