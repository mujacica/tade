import { afterEach, describe, expect, it } from 'vitest'
import {
  checksRev,
  isTreeKind,
  NOTHING,
  pieceFrom,
  pieceUpTo,
  reviewRev,
  type Stretch,
  TREE_ASIDE,
  TREE_LINE,
  TREE_PIECE,
  type TreeKind,
  treeWanted,
} from '../src/trees.ts'
import { TreesThere } from '../src/trees-there.ts'
import { type WebWorkThere, WORK_THERE_WHYS } from '../src/work-there.ts'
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

describe('another machine’s', () => {
  const gone = () => new AbortController().signal

  /** A machine that answers this, and what it was asked. */
  function cellar(answer: unknown, status = 200) {
    const asked: string[] = []
    const there: WebWorkThere = {
      read: async (machine, path) => {
        asked.push(`${machine} ${path}`)
        return typeof answer === 'string' ? (answer as 'down') : { status, body: answer }
      },
    }
    const read = async (kind: string, query: string, machine = 'cellar') => {
      const got = await new TreesThere().read(
        kind,
        machine,
        new URLSearchParams(query),
        there,
        gone(),
      )
      return got === null ? null : JSON.parse(got)
    }
    return { asked, read }
  }

  it('passes on every kind as that machine answers it', async () => {
    const world = treesWorld()
    for (const kind of KINDS) {
      const answer = await world.read(kind, wanted(kind, ASKS[kind]) as never)
      const one = cellar(answer)
      expect(await one.read(kind, ASKS[kind]), kind).toEqual(JSON.parse(JSON.stringify(answer)))
      expect(one.asked).toHaveLength(1)
      const [path = '', query = ''] = (one.asked[0] ?? '').split('?')
      expect(path).toBe(`cellar /api/tree/${kind}`)
      // Asked there in the same words, so it is read there by the same rules.
      expect(wanted(kind, query)).toEqual(wanted(kind, ASKS[kind]))
    }
  })

  it('asks nothing for an ask that is not one, or a machine that is no name', async () => {
    const one = cellar(NOTHING.changes(null))
    expect(await one.read('merge', 'project=shop')).toBeNull()
    expect(await one.read('changes', 'project=shop&task=other/a')).toBeNull()
    expect(await one.read('changes', 'project=shop', '../x')).toBeNull()
    expect(one.asked).toEqual([])
  })

  it('says why where there is nothing', async () => {
    const why = async (answer: unknown, status = 200) =>
      (await cellar(answer, status).read('checks', 'project=shop'))?.why
    expect(await why('not linked')).toBe(WORK_THERE_WHYS['not linked'])
    expect(await why('down')).toBe(WORK_THERE_WHYS.down)
    expect(await why({}, 404)).toBe(WORK_THERE_WHYS.older)
    expect(await why({}, 500)).toBe('unread')
    const none = await new TreesThere().read(
      'checks',
      'cellar',
      new URLSearchParams('project=shop'),
      undefined,
      gone(),
    )
    expect(JSON.parse(none ?? '').why).toBe(WORK_THERE_WHYS['not linked'])
  })

  it('reads so many at once and no more', async () => {
    const stuck = new TreesThere()
    const held: (() => void)[] = []
    const there: WebWorkThere = {
      read: () => new Promise((done) => held.push(() => done('down'))),
    }
    const one = () =>
      stuck.read('checks', 'cellar', new URLSearchParams('project=shop'), there, gone())
    const going = Array.from({ length: 8 }, one)
    expect(JSON.parse((await one()) ?? '').why).toBe('busy')
    for (const done of held) done()
    await Promise.all(going)
    const after = one()
    held.at(-1)?.()
    expect(JSON.parse((await after) ?? '').why).toBe(WORK_THERE_WHYS.down)
  })

  it('reads a review of a machine whose Tade is older, and says nobody looked', async () => {
    const { remarks: _r, older: _o, saying: _s, ...before } = NOTHING.review(null)
    const got = await cellar(before).read('review', ASKS.review)
    expect(got).toMatchObject({ why: null, remarks: null, older: false, saying: { as: '' } })
    const now = { ...NOTHING.review(null), remarks: null }
    expect(await cellar(now).read('review', ASKS.review)).toMatchObject({ why: null })
  })

  it('passes on nothing with another shape', async () => {
    const checks = NOTHING.checks(null)
    const review = NOTHING.review(null)
    const bad: [TreeKind, unknown][] = [
      ['checks', null],
      ['checks', ['words']],
      ['checks', { ...checks, why: 4 }],
      ['checks', { ...checks, state: 4 }],
      ['checks', { ...checks, running: 'yes' }],
      ['checks', { ...checks, unread: [4] }],
      ['checks', { ...checks, checks: 'none' }],
      ['checks', { ...checks, checks: [{ state: 'passed' }] }],
      ['checks', { ...checks, checks: [null] }],
      ['checks', { ...checks, rev: null }],
      ['changes', { ...NOTHING.changes(null), tree: 'a' }],
      ['changes', { ...NOTHING.changes(null), all: -1 }],
      ['changes', { ...NOTHING.changes(null), files: [{ path: 4 }] }],
      ['review', { ...review, threads: [{ id: 'a', path: '', comments: [{ body: 4 }] }] }],
      ['review', { ...review, threads: [{ id: 'a', path: '', comments: 4 }] }],
      ['review', { ...review, remarks: 'none' }],
      ['review', { ...review, remarks: [{ id: 'a', by: 'sam', at: '', body: 4 }] }],
      ['review', { ...review, older: 'yes' }],
      ['file', { ...NOTHING.file(null), next: 'later' }],
      ['file', { ...NOTHING.file(null), words: 'x'.repeat(4 * 1024 * 1024) }],
      ['file', { words: 'x' }],
      ['reviews', { ...NOTHING.reviews(null), reviews: [{ title: 'a', url: '', state: 'open' }] }],
    ]
    for (const [kind, body] of bad) {
      const got = await cellar(body).read(kind, ASKS[kind])
      expect(got?.why, `${kind} ${JSON.stringify(body)?.slice(0, 80)}`).toBe('unread')
    }
  })
})

describe('the routes', () => {
  it('are a paired device’s reads, here and there', async () => {
    const world = treesWorld()
    const asked: string[] = []
    const made = await start(
      {},
      {
        trees: { read: (kind, what) => world.read(kind, what) },
        workThere: {
          read: async (machine, path) => {
            asked.push(`${machine} ${path}`)
            return { status: 200, body: NOTHING.checks(null) }
          },
        },
      },
    )
    const phone = await pair(made)
    const get = (path: string, cookie = phone.cookie) => ask(made, path, { headers: { cookie } })
    const here = await get('/api/tree/checks?project=shop')
    expect(here.status).toBe(200)
    expect(JSON.parse(here.text).checks.length).toBeGreaterThan(0)
    expect((await get('/api/tree/merge?project=shop')).status).toBe(404)
    expect((await get('/api/tree/file?project=shop&path=../x')).status).toBe(400)
    expect((await get('/api/tree/checks?project=shop', '')).status).toBe(401)
    const there = '/api/there/tree/cellar/checks'
    expect((await get(`${there}?project=shop`)).status).toBe(200)
    expect((await get(`${there}?project=shop&from=1`)).status).toBe(400)
    expect((await get(`${there}?project=shop`, '')).status).toBe(401)
    expect(asked).toEqual(['cellar /api/tree/checks?project=shop'])
    // None of it can be posted to.
    const post = await ask(made, '/api/tree/checks?project=shop', {
      method: 'POST',
      headers: { cookie: phone.cookie, origin: made.origin },
    })
    expect(post.status).toBeGreaterThanOrEqual(400)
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
