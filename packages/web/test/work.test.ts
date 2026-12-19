import { describe, expect, it } from 'vitest'
import {
  noPiece,
  noWork,
  shortLine,
  WORK_EVENTS,
  WORK_INLINE,
  WORK_PAGE,
  WORK_PIECE,
  WORK_WHYS,
  type WorkCleaning,
  type WorkIn,
  WorkKept,
  type WorkOut,
  workCursor,
  workFitting,
  workId,
  workOut,
  workPiece,
  workText,
  workTextWanted,
  workWanted,
} from '../src/work.ts'

// One agent's own words and work as they cross: cleaned, whole before any cut,
// and nothing cut that cannot be read.

const KEY = 'zz-secret-value-4411'
const cleaning: WorkCleaning = {
  known: [KEY],
  places: { work: '/work/shop', tade: '/home/who/.tade', home: '/home/who' },
}
const said = (text: string, n = 0): WorkIn => ({
  n,
  at: 1_795_000_000_000,
  kind: 'reply',
  message: 'msg_1/0',
  text,
  part: null,
})
const text = (words: string, at: number) => ({ words, more: 0, text: at })

/** One of every kind, with a key in every text of it. */
const EVERY: WorkIn[] = [
  { n: 0, at: 0, kind: 'sent', text: `go ${KEY}`, images: ['/work/shop/a.png', `${KEY}.png`] },
  { ...said(`said ${KEY}`, 1), part: { from: 4, end: false } } as WorkIn,
  { n: 2, at: 1, kind: 'thought', message: null, text: `thought ${KEY}`, part: null },
  {
    n: 3,
    at: 1,
    kind: 'call',
    call: 'call|1',
    tool: `my\n${KEY} tool`,
    input: { command: `curl -H ${KEY}`, file: '/work/shop/src/a.ts', deep: { key: KEY } },
  },
  { n: 4, at: 1, kind: 'result', call: 't1', ok: null, text: `out ${KEY}` },
  { n: 5, at: 1, kind: 'progress', call: null, text: `half ${KEY}`, done: 1, of: 2 },
  {
    n: 6,
    at: 1,
    kind: 'helper',
    thread: 'a1',
    call: 't2',
    name: `Explore ${KEY}`,
    about: `find ${KEY}`,
    state: 'working',
    text: null,
  },
  {
    n: 7,
    at: 1,
    kind: 'todo',
    whole: true,
    items: [
      { id: '1', text: `do ${KEY}`, state: 'doing' },
      { id: '2', text: null, state: null },
    ],
  },
  {
    n: 8,
    at: 1,
    kind: 'question',
    call: 't3',
    asks: [
      {
        ask: `which ${KEY}`,
        short: `S ${KEY}`,
        many: false,
        options: [
          { label: `a ${KEY}`, about: `b ${KEY}` },
          { label: 'c', about: null },
        ],
      },
    ],
    plan: `plan ${KEY}`,
  },
  {
    n: 9,
    at: 1,
    kind: 'answered',
    call: 't3',
    ok: true,
    answers: [{ ask: `which ${KEY}`, answer: `a ${KEY}` }],
    text: `yes ${KEY}`,
  },
  { n: 10, at: 1, kind: 'turn', state: 'failed', text: `why ${KEY}` },
  { n: 11, at: 1, kind: 'note', about: 'trouble', text: `trouble ${KEY}` },
]

describe('an event of an agent’s work, as it crosses', () => {
  it('has every key taken out of every text of every kind, and says how many', () => {
    for (const one of EVERY) {
      const out = workOut(one, cleaning)
      expect(JSON.stringify(out), one.kind).not.toContain(KEY)
      expect(out.kind).toBe(one.kind)
      expect(out.n).toBe(one.n)
      expect(out.taken, one.kind).toBeGreaterThan(0)
    }
  })

  it('keeps its shape, and nothing that is not known becomes something', () => {
    const out = EVERY.map((one) => workOut(one, cleaning))
    expect(out[0]).toMatchObject({ at: null, text: text('go …', 0), images: ['./a.png', '….png'] })
    expect(out[1]).toMatchObject({ message: '~bXNnXzEvMA', part: { from: 4, end: false } })
    expect(out[2]).toMatchObject({ message: null, part: null, at: '1970-01-01T00:00:00.001Z' })
    expect(out[3]).toMatchObject({ call: '~Y2FsbHwx', tool: 'my … tool' })
    const call = out[3] as Extract<WorkOut, { kind: 'call' }>
    expect(call.brief).toContain('./src/a.ts')
    expect(call.input.words).toContain('command: curl -H …')
    // Said as its lane says it, and the key no more in those words than in the rest.
    expect(call.words).toMatchObject({ kind: 'fetch', did: 'Fetched a page' })
    expect(JSON.stringify(call.words)).not.toContain(KEY)
    const read = workOut(
      {
        n: 9,
        at: 1,
        kind: 'call',
        call: 'r',
        tool: 'read',
        input: { path: '/work/shop/src/a.ts' },
      },
      cleaning,
    ) as Extract<WorkOut, { kind: 'call' }>
    expect(read.words).toEqual({
      name: 'Read',
      did: 'Read src/a.ts',
      doing: 'Reading src/a.ts',
      kind: 'read',
      arg: 'src/a.ts',
    })
    expect(out[4]).toMatchObject({ call: 't1', ok: null })
    expect(out[5]).toMatchObject({ call: null, done: 1, of: 2 })
    expect(out[6]).toMatchObject({ thread: 'a1', name: 'Explore …', text: null })
    expect(out[7]).toMatchObject({
      whole: true,
      items: [
        { id: '1', text: text('do …', 0), state: 'doing' },
        { id: '2', text: null, state: null },
      ],
    })
    expect(out[8]).toMatchObject({
      asks: [
        {
          ask: text('which …', 0),
          short: 'S …',
          options: [
            { label: text('a …', 1), about: text('b …', 2) },
            { label: text('c', 3), about: null },
          ],
        },
      ],
      plan: text('plan …', 4),
    })
    expect(out[9]).toMatchObject({ ok: true, text: text('yes …', 2) })
    expect(out[10]).toMatchObject({ state: 'failed', text: text('why …', 0) })
    expect(workOut({ ...(EVERY[10] as WorkIn), text: null } as WorkIn, cleaning)).toMatchObject({
      text: null,
    })
    const bare = { n: 0, at: 0, kind: 'call', call: '', tool: '', input: null } as const
    expect(workOut(bare, cleaning)).toMatchObject({ call: null, tool: 'a tool', brief: null })
  })

  it('carries nothing a field was not named for', () => {
    const odd = { ...said('x'), secret: 'raw', part: { from: 1, end: true, raw: 'raw' } } as never
    expect(JSON.stringify(workOut(odd, cleaning))).not.toContain('raw')
  })

  it('shortens a long text after it is cleaned, so no part of a key is let through', () => {
    const before = 'x'.repeat(WORK_INLINE - 8)
    const out = workOut(said(`${before} ${KEY} and the rest`), cleaning)
    const words = out.kind === 'reply' ? out.text : null
    expect(words?.words).not.toContain('zz-')
    expect(words?.more).toBeGreaterThan(0)
    // What is there and what is not add up to all of it.
    const whole = workText(said(`${before} ${KEY} and the rest`), 0, cleaning) ?? ''
    expect((words?.words.length ?? 0) + (words?.more ?? 0)).toBe(whole.length)
    expect(whole.startsWith(words?.words ?? '-')).toBe(true)
  })

  it('never cuts a character in two', () => {
    const out = workOut(said(`${'x'.repeat(WORK_INLINE - 1)}😀😀`), cleaning)
    const words = out.kind === 'reply' ? out.text : null
    expect(words).toMatchObject({ more: 4 })
    expect(words?.words.endsWith('x')).toBe(true)
  })

  it('shortens a name and a call’s line, which are never opened', () => {
    expect(shortLine(`a\n ${KEY} ${'b'.repeat(900)}`, cleaning.known)).toMatch(/^a … b{300,}…$/)
    expect(shortLine(null, [])).toBeNull()
    expect(shortLine('  ', [])).toBeNull()
  })
})

describe('a long text, read in pieces', () => {
  it('is every character of it once, whichever text of its event it is', () => {
    const long = `${'line of words\n'.repeat(50_000)}😀 the end`
    const asked: WorkIn = {
      n: 0,
      at: 0,
      kind: 'question',
      call: 'c',
      asks: [{ ask: 'a', short: null, many: false, options: [{ label: 'b', about: long }] }],
      plan: 'p',
    }
    const whole = workText(asked, 2, cleaning) ?? ''
    expect(whole).toBe(long)
    let read = ''
    for (;;) {
      const piece = workPiece(whole, read.length)
      expect(piece.words.length).toBeLessThanOrEqual(WORK_PIECE)
      read += piece.words
      if (piece.more === 0) break
    }
    expect(read).toBe(long)
    expect(workText(asked, 3, cleaning)).toBe('p')
    expect(workText(asked, 4, cleaning)).toBeNull()
    expect(workPiece('abc', 99)).toMatchObject({ words: '', from: 3, more: 0 })
    const split = `${'x'.repeat(WORK_PIECE - 1)}😀`
    expect(workPiece(split, 0).words).toHaveLength(WORK_PIECE - 1)
  })
})

describe('what fits in one page', () => {
  it('is all of it, or as many as there is room for from the end that is wanted', () => {
    const few = [said('a', 1), said('b', 2)]
    expect(workFitting(few, cleaning, 'newest').kept).toEqual(few)
    expect(workFitting(few, cleaning, 'oldest').json.map((one) => JSON.parse(one).n)).toEqual([
      1, 2,
    ])
    const many = Array.from({ length: 200 }, (_, n) => said('word '.repeat(2000), n))
    const newest = workFitting(many, cleaning, 'newest')
    expect(newest.kept.at(-1)?.n).toBe(199)
    expect(newest.json.join('').length).toBeLessThanOrEqual(WORK_PAGE)
    expect(newest.json.map((one) => JSON.parse(one).n)).toEqual(newest.kept.map((one) => one.n))
    const oldest = workFitting(many, cleaning, 'oldest')
    expect(oldest.kept[0]?.n).toBe(0)
    expect(oldest.kept.length).toBeGreaterThan(10)
    expect(workFitting([], cleaning, 'newest')).toEqual({ json: [], kept: [] })
  })

  it('cleans a long one once, for as long as it is cleaned of the same', () => {
    const long = [said(`${'word '.repeat(20_000)}${KEY}`, 1)]
    const kept = new WorkKept()
    const was = workFitting(long, cleaning, 'newest', kept, 'R').json
    const other = [said('another', 1)]
    expect(workFitting(other, cleaning, 'newest', kept, 'R').json).toEqual(was)
    expect(workFitting(other, cleaning, 'newest', kept, 'S').json).not.toEqual(was)
    // A short one is never kept, and no more than a few hundred are.
    expect(workFitting(other, cleaning, 'newest', kept, 'S').json[0]).toContain('another')
    for (let n = 0; n < 300; n++) kept.set(`T ${n}`, 'x')
    expect(kept.get('R 1')).toBeUndefined()
    expect(kept.get('T 299')).toBe('x')
  })

  it('says a list too long to send, with its number, rather than sending it', () => {
    const items = Array.from({ length: 20_000 }, (_, n) => ({
      id: String(n),
      text: 'a thing to do',
      state: 'waiting' as const,
    }))
    const { json, kept } = workFitting(
      [{ n: 7, at: 0, kind: 'todo', whole: true, items }],
      cleaning,
      'newest',
    )
    expect(kept).toHaveLength(1)
    expect(JSON.parse(json[0] ?? '')).toMatchObject({
      n: 7,
      kind: 'note',
      about: 'unread',
      text: { words: 'there is more in this todo than can be shown' },
    })
  })
})

describe('what is asked for', () => {
  const wanted = (query: string) => workWanted(new URLSearchParams(query))

  it('is a page before a number, after one, or the newest', () => {
    const none = { thread: null, record: null, before: null, after: null, limit: WORK_EVENTS.usual }
    expect(wanted('')).toEqual(none)
    expect(wanted('thread=a1&record=R-1&before=4096&limit=5')).toEqual({
      thread: 'a1',
      record: 'R-1',
      before: 4096,
      after: null,
      limit: 5,
    })
    expect(wanted('record=&after=-1')).toMatchObject({ record: '', after: -1 })
    expect(wanted('limit=100000')?.limit).toBe(WORK_EVENTS.most)
  })

  it('is nothing for anything else', () => {
    for (const query of [
      'thread=../x',
      'thread=',
      'record=a/b',
      `record=${'x'.repeat(65)}`,
      'before=x',
      'before=1.5',
      'after=-2',
      'after=99999999999999999',
      'after=9999999999999999',
      'before=1&after=1',
      'limit=0',
      'limit=-1',
    ]) {
      expect(wanted(query), query).toBeNull()
    }
  })

  it('is one text of one event, from a place in it', () => {
    const text = (n: string, query: string) => workTextWanted(n, new URLSearchParams(query))
    expect(text('4096', 'record=R&text=2&from=10&thread=a')).toEqual({
      thread: 'a',
      record: 'R',
      n: 4096,
      text: 2,
      from: 10,
    })
    expect(text('0', 'record=R')).toMatchObject({ thread: null, text: 0, from: 0 })
    for (const [n, query] of [
      ['-1', 'record=R'],
      ['x', 'record=R'],
      ['1', ''],
      ['1', 'record=a/b'],
      ['1', 'record=R&thread=a/b'],
      ['1', 'record=R&text=-1'],
      ['1', 'record=R&from=x'],
    ]) {
      expect(text(n ?? '', query ?? ''), `${n} ${query}`).toBeNull()
    }
  })

  it('is a cursor that is read back as it was written, and nothing else', () => {
    for (const one of [
      { record: 'R_a-1', after: 8191 },
      { record: '', after: -1 },
    ]) {
      expect(workCursor(workId(one))).toEqual(one)
    }
    for (const id of [
      null,
      undefined,
      '',
      'R',
      'R:',
      'R:x',
      'a b:1',
      'R:-5',
      `${'x'.repeat(65)}:1`,
    ])
      expect(workCursor(id)).toBeNull()
  })

  it('says in words why there is nothing', () => {
    for (const why of ['none', 'off', 'busy', 'unread'] as const) {
      expect(noWork(why)).toMatchObject({ events: [], record: '', next: -1, why })
      expect(noPiece(why)).toMatchObject({ words: '', why })
      expect(WORK_WHYS[why]).toMatch(/\w+ \w+/)
    }
  })
})
