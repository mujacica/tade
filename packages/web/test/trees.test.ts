import { afterEach, describe, expect, it } from 'vitest'
import { forbidden, keysIn } from '../src/fields.ts'
import {
  blobOf,
  checksRev,
  isTreeKind,
  lineEndsOf,
  NOTHING,
  pieceFrom,
  pieceUpTo,
  reviewRev,
  SOURCE_MOST,
  type Stretch,
  sourceOf,
  TREE_ASIDE,
  TREE_LINE,
  TREE_PIECE,
  type TreeKind,
  treeWanted,
} from '../src/trees.ts'
import { treesWorld } from './desk-trees-world.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// What a project's work has come to: what may be asked of it, how a piece of a
// big text is cut, and what is passed on from another machine.

afterEach(closeAll)

const KINDS = Object.keys(NOTHING) as TreeKind[]
const SHA = 'a'.repeat(40)
/** An ask of each kind that is one. */
const ASKS: Record<TreeKind, string> = {
  changes: 'project=shop&task=shop/refunds&from=4',
  commits: 'project=shop',
  commit: `project=shop&sha=${SHA}`,
  diff: `project=shop&path=src/a b.ts&was=src/old.ts&sha=${SHA}&from=9&mark=m`,
  checks: 'project=shop&task=shop/refunds',
  log: 'project=shop&check=ci / tests&log=0a-1.log&end=0',
  findings: 'project=shop&task=shop/refunds&from=40',
  reviews: 'project=shop',
  review: 'project=shop&number=12',
  patch: 'project=shop&number=12&path=a.ts',
  folder: 'project=shop',
  file: 'project=shop&path=.github/workflows/ci.yml',
  source: 'project=shop&task=shop/refunds&path=src/a b.ts',
}
const wanted = (kind: TreeKind, query: string) => treeWanted(kind, new URLSearchParams(query))

describe('what may be asked', () => {
  it('reads an ask of every kind, its counts as numbers', () => {
    for (const kind of KINDS) {
      expect(isTreeKind(kind)).toBe(true)
      expect(wanted(kind, ASKS[kind]), kind).not.toBeNull()
    }
    expect(wanted('changes', ASKS.changes)).toEqual({
      project: 'shop',
      task: 'shop/refunds',
      from: 4,
    })
    expect(wanted('log', ASKS.log)).toMatchObject({ end: 0, from: 0 })
    expect(wanted('log', 'project=shop&check=a')).toMatchObject({ end: null, log: '' })
    expect(wanted('review', ASKS.review)).toMatchObject({ number: 12 })
    for (const name of ['toString', '__proto__', 'merge', '']) expect(isTreeKind(name)).toBe(false)
  })

  it('reads no way out of the tree, and nothing of git’s own', () => {
    for (const path of [
      '../x',
      'a/../../x',
      '/etc/passwd',
      'a//b',
      './a',
      'a/',
      '.git/config',
      '.GIT/config',
      '.git',
      'a\0b',
      'x'.repeat(2_001),
      '',
    ]) {
      const query = `project=shop&path=${encodeURIComponent(path)}`
      expect(wanted('file', query), path).toBeNull()
      expect(wanted('source', query), path).toBeNull()
      expect(wanted('diff', query), path).toBeNull()
      expect(wanted('patch', `${query}&number=1`), path).toBeNull()
      if (path !== '') expect(wanted('folder', query), path).toBeNull()
      if (path !== '')
        expect(wanted('diff', `project=shop&path=a&was=${encodeURIComponent(path)}`)).toBeNull()
    }
    // A name that only looks like git's is a file.
    expect(wanted('file', 'project=shop&path=.gitignore')).not.toBeNull()
  })

  it('reads nothing it does not know, and no task of another project', () => {
    for (const [kind, query] of [
      ['changes', 'project=shop&task=other/refunds'],
      ['changes', 'project=..'],
      ['changes', 'project=shop&from=-1'],
      ['changes', 'project=shop&path=a'],
      ['commit', 'project=shop&sha=HEAD'],
      ['diff', 'project=shop&path=a&sha=--output'],
      ['log', 'project=shop&check=a&log=../x'],
      ['log', 'project=shop&check=a&log=a/b'],
      ['reviews', 'project=shop&task=shop/a'],
      ['review', 'project=shop&number=x'],
      ['checks', ''],
    ] as const)
      expect(wanted(kind, query), `${kind} ${query}`).toBeNull()
  })
})

describe('what an act assumes', () => {
  it('moves with the commit, how it stood and what last ran', () => {
    const facts = { head: SHA, state: 'fail' as const, running: false, newest: 5 }
    const revs = [
      facts,
      { ...facts, head: 'b'.repeat(40) },
      { ...facts, state: 'pass' as const },
      { ...facts, running: true },
      { ...facts, newest: 6 },
    ].map(checksRev)
    expect(new Set(revs).size).toBe(revs.length)
    expect(checksRev({ ...facts, newest: -1 })).toBe(checksRev({ ...facts, newest: 0 }))
    const review = { head: SHA, state: 'open', decision: 'approved' }
    expect(reviewRev(review)).not.toBe(reviewRev({ ...review, decision: 'pending' }))
    expect(reviewRev({ head: '', state: '', decision: '' })).toBe('m.')
  })
})

describe('a file to be edited', () => {
  const text = (words: string) => Buffer.from(words)
  const kept = () => true

  it('is named by its blob, as git names one, so a file that moved is told apart', () => {
    // `git hash-object` of nothing, and of `hello\n`.
    expect(blobOf(text(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
    expect(blobOf(text('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })

  it('says how its lines end, and that more than one way is neither', () => {
    expect(lineEndsOf('a\nb\n')).toBe('lf')
    expect(lineEndsOf('one line')).toBe('lf')
    expect(lineEndsOf('a\r\nb\r\n')).toBe('crlf')
    expect(lineEndsOf('a\r\nb\n')).toBe('mixed')
    expect(lineEndsOf('a\rb')).toBe('mixed')
  })

  it('is all of it, its blob and how its lines end, with the mark at its start kept', () => {
    expect(sourceOf('a.ts', text('const a = 1\n'), kept)).toEqual({
      path: 'a.ts',
      text: 'const a = 1\n',
      blob: blobOf(text('const a = 1\n')),
      crlf: false,
      bytes: 12,
      why: null,
    })
    const windows = sourceOf('a.bat', text('\uFEFFecho\r\nexit\r\n'), kept)
    expect(windows).toMatchObject({ text: '\uFEFFecho\nexit\n', crlf: true, why: null })
    expect(windows.blob).toBe(blobOf(text('\uFEFFecho\r\nexit\r\n')))
    expect(sourceOf('empty', text(''), kept)).toMatchObject({ text: '', why: null })
  })

  it('is nothing, and says why, where it is not text, too big, of two line ends or holds a key', () => {
    const why = (bytes: Buffer, keeps = kept) => sourceOf('x', bytes, keeps).why
    expect(why(Buffer.from([0x61, 0, 0x62]))).toBe('binary')
    expect(why(Buffer.from([0xc3, 0x28]))).toBe('binary')
    expect(why(Buffer.alloc(SOURCE_MOST + 1, 0x61))).toBe('too big')
    expect(why(Buffer.alloc(SOURCE_MOST, 0x61))).toBeNull()
    expect(why(text('a\r\nb\n'))).toBe('line ends')
    expect(why(text('KEY=sk-live\n'), () => false)).toBe('kept here')
    // Nothing of it crosses where it may not be edited.
    const no = sourceOf('x', text('KEY=sk-live\n'), () => false)
    expect(no).toMatchObject({ text: '', blob: '', path: 'x', bytes: 12 })
  })
})

describe('a piece of a big text', () => {
  /** A text as a stretch, and the most that was read of it at once. */
  function of(text: string | Buffer) {
    const bytes = Buffer.from(text)
    const made = { most: 0 }
    const stretch: Stretch & { bytes: number } = {
      bytes: bytes.length,
      read: async (from, length) => {
        made.most = Math.max(made.most, length)
        return bytes.subarray(from, from + length)
      },
    }
    return { bytes, stretch, made }
  }
  const LINES = Array.from({ length: 9_000 }, (_, n) => `line ${n} — ein Wort\n`).join('')

  it('is joined to the next with no line cut, forwards and backwards', async () => {
    const { stretch, made } = of(LINES)
    let words = ''
    for (let from: number | null = 0; from !== null; ) {
      const cut = await pieceFrom(stretch, from)
      if (typeof cut === 'string') throw new Error(cut)
      expect(cut.piece.endsWith('\n')).toBe(true)
      words += cut.piece
      from = cut.next
    }
    expect(words).toBe(LINES)
    let back = ''
    let at = stretch.bytes
    while (at > 0) {
      const cut = await pieceUpTo(stretch, at)
      if (typeof cut === 'string') throw new Error(cut)
      expect(cut.next).toBe(at === stretch.bytes ? null : at)
      back = cut.piece + back
      at = cut.from
    }
    expect(back).toBe(LINES)
    // Never more read at once than a piece and what stands on either side of it.
    expect(made.most).toBeLessThanOrEqual(TREE_PIECE + TREE_ASIDE * 2)
  })

  it('has what stands on either side, so a key across the cut is still seen', async () => {
    const { stretch } = of(LINES)
    const first = await pieceFrom(stretch, 0)
    if (typeof first === 'string' || first.next === null) throw new Error('one piece')
    expect(first.before).toBe('')
    expect(first.after).not.toBe('')
    const second = await pieceFrom(stretch, first.next)
    if (typeof second === 'string') throw new Error(second)
    expect(first.piece.endsWith(second.before.slice(-200))).toBe(true)
    const end = await pieceUpTo(stretch, first.next)
    if (typeof end === 'string') throw new Error(end)
    expect(second.piece.startsWith(end.after.slice(0, 200))).toBe(true)
  })

  it('reads a long line whole, and says so of one that is too long', async () => {
    const long = `${'x'.repeat(TREE_PIECE * 2)}\nnext\n`
    const cut = await pieceFrom(of(long).stretch, 0)
    if (typeof cut === 'string') throw new Error(cut)
    expect(cut.piece).toBe(`${'x'.repeat(TREE_PIECE * 2)}\n`)
    const last = await pieceFrom(of('x'.repeat(TREE_PIECE * 2)).stretch, 0)
    expect(last).toMatchObject({ next: null })
    const far = of('x'.repeat(TREE_LINE + TREE_PIECE))
    expect(await pieceFrom(far.stretch, 0)).toBe('long line')
    expect(await pieceUpTo(far.stretch, far.bytes.length)).toBe('long line')
    expect(await pieceFrom(of('').stretch, 0)).toMatchObject({ piece: '', next: null })
  })

  it('draws nothing that is not text', async () => {
    const one = of(Buffer.from([0x89, 0x50, 0, 0x47, 0x0a]))
    expect(await pieceFrom(one.stretch, 0)).toBe('binary')
    expect(await pieceUpTo(one.stretch, 5)).toBe('binary')
  })
})

describe('the routes', () => {
  it('are a paired device’s reads, and another machine’s are not here', async () => {
    const world = treesWorld()
    const made = await start({}, { trees: { read: (kind, what) => world.read(kind, what) } })
    const phone = await pair(made)
    const get = (path: string, cookie = phone.cookie) => ask(made, path, { headers: { cookie } })
    const here = await get('/api/tree/checks?project=shop')
    expect(here.status).toBe(200)
    expect(JSON.parse(here.text).checks.length).toBeGreaterThan(0)
    expect((await get('/api/tree/merge?project=shop')).status).toBe(404)
    expect((await get('/api/tree/file?project=shop&path=../x')).status).toBe(400)
    expect((await get('/api/tree/checks?project=shop', '')).status).toBe(401)
    expect((await get('/api/there/tree/cellar/checks?project=shop')).status).toBe(404)
    // None of it can be posted to.
    const post = await ask(made, '/api/tree/checks?project=shop', {
      method: 'POST',
      headers: { cookie: phone.cookie, origin: made.origin },
    })
    expect(post.status).toBeGreaterThanOrEqual(400)
  })

  it('answer a task’s change only when it is asked for, and never to be kept', async () => {
    // The review's reading: what changed and each file's diff are their own
    // answers, asked when the screen opens, `no-store`, and on no row.
    const world = treesWorld()
    const made = await start({}, { trees: { read: (kind, what) => world.read(kind, what) } })
    const phone = await pair(made)
    const get = (path: string) => ask(made, path, { headers: { cookie: phone.cookie } })
    const task = encodeURIComponent('tally-billing/refund-emails')
    const changes = await get(`/api/tree/changes?project=tally-billing&task=${task}`)
    expect(changes.status).toBe(200)
    const path = JSON.parse(changes.text).files[0]?.path
    expect(typeof path).toBe('string')
    const diff = await get(
      `/api/tree/diff?project=tally-billing&task=${task}&path=${encodeURIComponent(path)}`,
    )
    expect(diff.status).toBe(200)
    expect(JSON.parse(diff.text).words).not.toBe('')
    for (const one of [changes, diff]) expect(one.headers['cache-control']).toBe('no-store')
    // And a snapshot carries none of it, under any name.
    const snapshot = await get('/api/snapshot')
    expect(snapshot.text).not.toContain(JSON.parse(diff.text).words.slice(0, 40))
    expect(forbidden(keysIn(JSON.parse(snapshot.text)))).toEqual([])
  })

  it('say it is not read, where this Tade reads none', async () => {
    const made = await start()
    const phone = await pair(made)
    const got = await ask(made, '/api/tree/changes?project=shop', {
      headers: { cookie: phone.cookie },
    })
    expect(JSON.parse(got.text)).toEqual(NOTHING.changes('off'))
  })
})
