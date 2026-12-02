import { appendFileSync, chmodSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  Found,
  isThread,
  LINE_MOST,
  NO_WORK,
  objectIn,
  PER_LINE,
  REACH,
  type WorkAsk,
  type WorkEvent,
  type WorkPage,
  type WorkReader,
  workIn,
} from '../src/index.ts'

// Events out of a record by position: every number a place in it, nothing
// counted, nothing read whole. What one harness's lines hold is each adapter's
// own test; here a line holds as many words as its `say` lists.

const reader: WorkReader = {
  skip: (start) => start.startsWith('{"skip"'),
  read(line) {
    const said = objectIn(line)?.say
    if (said === 'throw') throw new Error('a shape nobody knows')
    if (!Array.isArray(said)) return null
    return said.map((text) => ({
      kind: 'reply' as const,
      at: 0,
      message: null,
      text: String(text),
      part: null,
    }))
  },
}

const say = (...words: string[]) => `${JSON.stringify({ say: words })}\n`
const record = (...lines: string[]) => {
  const file = join(tmp('tade-work-'), 'record.jsonl')
  writeFileSync(file, lines.join(''))
  return file
}
const ask = (file: string | null, over: Partial<WorkAsk> = {}) =>
  workIn(file, { limit: 100, ...over }, reader)
const words = (page: WorkPage) =>
  page.events.map((one) => (one.kind === 'reply' || one.kind === 'note' ? one.text : one.kind))

describe('a record read by position', () => {
  it('is nothing where there is none, and says it went where somebody had read some', async () => {
    expect(await ask(null)).toEqual(NO_WORK)
    expect(await ask(join(tmp('tade-work-'), 'none'))).toEqual(NO_WORK)
    expect(await ask(record(''))).toEqual(NO_WORK)
    expect(await ask(null, { record: 'was', after: 5 })).toEqual({ ...NO_WORK, reset: true })
  })

  it('throws, naming the file, where it is there and cannot be read', async () => {
    const dir = tmp('tade-work-')
    await expect(ask(dir)).rejects.toThrow(dir)
    if (process.getuid?.() === 0) return
    const shut = record(say('a'))
    chmodSync(shut, 0o000)
    await expect(ask(shut)).rejects.toThrow(shut)
  })

  it('says so, in its place, where one line could not be read', async () => {
    const broken = `${JSON.stringify({ say: 'throw' })}\n`
    const page = await ask(record(say('a'), broken, say('b')))
    expect(page.events).toMatchObject([
      { kind: 'reply', text: 'a' },
      {
        kind: 'note',
        about: 'unread',
        text: 'the record has one line that could not be read (Error)',
      },
      { kind: 'reply', text: 'b' },
    ])
  })

  it('numbers an event by the byte its line starts at, and which of the line it is', async () => {
    const first = say('a', 'b')
    const page = await ask(record(first, '\n', 'not json\n', say(), say('c')))
    expect(page.events.map((one) => one.n)).toEqual([0, 1, expect.any(Number)])
    expect((page.events[2] as WorkEvent).n % PER_LINE).toBe(0)
    expect(words(page)).toEqual(['a', 'b', 'c'])
  })

  it('cuts a page between two events of one line, either way', async () => {
    const file = record(say('a'), say('b', 'c', 'd'), say('e'))
    const [a, b, c] = (await ask(file)).events as WorkEvent[]
    expect(words(await ask(file, { after: b?.n ?? 0 }))).toEqual(['c', 'd', 'e'])
    expect(words(await ask(file, { before: c?.n ?? 0 }))).toEqual(['a', 'b'])
    const only = await ask(file, { before: c?.n ?? 0, limit: 1 })
    expect(words(only)).toEqual(['b'])
    expect(words(await ask(file, { before: only.earlier }))).toEqual(['a'])
    expect((await ask(file, { before: a?.n ?? 0 })).earlier).toBeNull()
  })

  it('leaves a line still being written until it is whole, then reads it once', async () => {
    const file = record(say('a'))
    const was = await ask(file)
    const line = say('b')
    appendFileSync(file, line.slice(0, 5))
    expect(await ask(file, { after: was.next, record: was.record })).toMatchObject({
      events: [],
      more: false,
      next: was.next,
    })
    expect(words(await ask(file))).toEqual(['a'])
    appendFileSync(file, line.slice(5))
    expect(words(await ask(file, { after: was.next, record: was.record }))).toEqual(['b'])
  })

  it('carries on past lines that held nothing without reading them again', async () => {
    const file = record(say('a'), ...Array.from({ length: 50 }, () => '{"skip":1}\n'))
    const page = await ask(file, { after: -1, limit: 10 })
    expect(words(page)).toEqual(['a'])
    expect(Math.floor(page.next / PER_LINE)).toBeGreaterThan(400)
    appendFileSync(file, say('b'))
    expect(words(await ask(file, { after: page.next }))).toEqual(['b'])
  })

  it('tells a record written again by its first line, and one cut shorter by its size', async () => {
    const file = record(say('a'), say('b'))
    const was = await ask(file)
    writeFileSync(file, say('other') + say('b'))
    const other = await ask(file, { after: was.next, record: was.record })
    expect(other).toMatchObject({ reset: true, events: [] })
    expect(other.record).not.toBe(was.record)
    // Where it ends now is where to carry on from, and what came before is asked for.
    expect(words(await ask(file, { before: other.next + 1 }))).toEqual(['other', 'b'])
    writeFileSync(file, say('other'))
    expect(await ask(file, { after: other.next, record: other.record })).toMatchObject({
      reset: true,
    })
    rmSync(file)
    expect(await ask(file, { after: 0, record: other.record })).toMatchObject({ reset: true })
  })

  it('refuses a number that is not the start of a line', async () => {
    const file = record(say('a'), say('b'))
    for (const n of [3 * PER_LINE, 1.5, -2, Number.MAX_SAFE_INTEGER, Number.NaN]) {
      expect((await ask(file, { after: n })).reset, String(n)).toBe(true)
      expect((await ask(file, { before: n })).reset, String(n)).toBe(true)
    }
  })

  it('knows no record before its first line is whole', async () => {
    const file = record('{"say":["a"')
    expect(await ask(file)).toEqual(NO_WORK)
    appendFileSync(file, ']}\n')
    // Whoever had read nothing carries on from the beginning, whichever record it is.
    expect(words(await ask(file, { after: -1, record: '' }))).toEqual(['a'])
    // A first line longer than what names a record still names one.
    const long = record(say('x'.repeat(10_000)), say('b'))
    expect((await ask(long)).record).toMatch(/^[\w-]{16}$/)
  })

  it('reads a line of megabytes, across many reads, forwards and back', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024)
    const file = record(say('a'), say(big), say('b'))
    expect((await ask(file)).events).toHaveLength(3)
    const forwards = await ask(file, { after: -1 })
    expect(words(forwards)).toEqual(['a', big, 'b'])
    const back = await ask(file, { limit: 2 })
    expect(words(back)).toEqual([big, 'b'])
  })

  it('says a line too long to hold, and reads on past it', async () => {
    const file = record(say('a'))
    appendFileSync(file, `{"say":["${'x'.repeat(LINE_MOST)}"]}\n${say('b')}`)
    const long = 'the record has 34 MB in one line, which is too much to read'
    // Reading past it is as far as one ask goes; the next one carries on.
    const first = await ask(file, { after: -1 })
    expect(words(first)).toEqual(['a', long])
    expect(words(await ask(file, { after: first.next }))).toEqual(['b'])
    const newest = await ask(file)
    expect(words(newest)).toEqual([long, 'b'])
    expect(words(await ask(file, { before: newest.earlier }))).toEqual(['a'])
  })

  it('says more events than one line can number, and keeps the rest', async () => {
    const many = Array.from({ length: PER_LINE + 5 }, (_, n) => String(n))
    const page = await ask(record(say(...many), say('b')), { limit: 10_000 })
    expect(page.events).toHaveLength(PER_LINE)
    expect(words(page).at(-2)).toBe(
      'the record has 7 more in the same line, which is too much to read',
    )
    expect(new Set(page.events.map((one) => one.n)).size).toBe(PER_LINE)
  })

  it('reads only so far in one ask, and says where to go on', async () => {
    const line = `{"skip":"${'x'.repeat(1024 * 1024 - 12)}"}\n`
    const file = record(say('a'))
    const lines = REACH / line.length + 10
    for (let n = 0; n < lines; n++) appendFileSync(file, line)
    appendFileSync(file, say('b'))
    // Back from the end: the newest and no further, with where it got to.
    const newest = await ask(file, { limit: 5 })
    expect(words(newest)).toEqual(['b'])
    expect(newest.earlier).not.toBeNull()
    expect(words(await ask(file, { limit: 5, before: newest.earlier }))).toEqual(['a'])
    // And forwards.
    const first = await ask(file, { after: -1 })
    expect(words(first)).toEqual(['a'])
    expect(first.more).toBe(true)
    expect(words(await ask(file, { after: first.next }))).toEqual(['b'])
  })

  it('answers with what it has once that is a lot, rather than all that was asked for', async () => {
    const big = 'x'.repeat(1024 * 1024)
    const file = record(...Array.from({ length: 12 }, (_, n) => say(`${n}${big}`)))
    const newest = await ask(file)
    expect(newest.events.length).toBeLessThan(12)
    const oldest = await ask(file, { after: -1 })
    expect(oldest.events.length).toBeLessThan(12)
    expect(oldest.more).toBe(true)
  })
})

describe('a message written down in pieces', () => {
  const pieces: WorkReader = {
    read(line) {
      const one = objectIn(line)
      if (typeof one?.p !== 'string') return reader.read(line)
      const part = { from: null, end: false }
      return [{ kind: 'reply', at: 0, message: String(one.of ?? 'm'), text: one.p, part }]
    },
  }
  const piece = (p: string, of = 'm') => `${JSON.stringify({ p, of })}\n`
  const read = (file: string, over: Partial<WorkAsk> = {}) =>
    workIn(file, { limit: 100, ...over }, pieces)

  it('is one message, numbered by its first piece, however it is read', async () => {
    const file = record(say('a'), piece('se'), piece('cr'), piece('et'), piece('x', 'n'), say('b'))
    const whole = await read(file)
    expect(words(whole)).toEqual(['a', 'secret', 'x', 'b'])
    expect(whole.events.every((one) => one.kind !== 'reply' || one.part === null)).toBe(true)
    expect((await read(file, { after: -1 })).events).toEqual(whole.events)
    for (const [index, one] of whole.events.entries()) {
      expect((await read(file, { after: one.n })).events).toEqual(whole.events.slice(index + 1))
      expect((await read(file, { before: one.n })).events).toEqual(whole.events.slice(0, index))
    }
    // One at a time, from either end: never cut in the middle.
    const back: WorkEvent[] = []
    let before: number | null = null
    do {
      const page: WorkPage = await read(file, { limit: 1, before })
      back.unshift(...page.events)
      before = page.earlier
    } while (before !== null)
    expect(back).toEqual(whole.events)
    const forth: WorkEvent[] = []
    let after = -1
    for (;;) {
      const page = await read(file, { limit: 1, after })
      forth.push(...page.events)
      after = page.next
      if (!page.more) break
    }
    expect(forth).toEqual(whole.events)
  })

  it('waits until something follows it, and is then said once', async () => {
    const file = record(say('a'), piece('se'))
    const newest = await read(file)
    expect(words(newest)).toEqual(['a'])
    appendFileSync(file, piece('cret'))
    const still = await read(file, { after: newest.next, record: newest.record })
    expect(still).toMatchObject({ events: [], more: false })
    appendFileSync(file, say('b'))
    const now = await read(file, { after: still.next, record: newest.record })
    expect(words(now)).toEqual(['secret', 'b'])
    expect((await read(file, { after: now.next, record: newest.record })).events).toEqual([])
  })

  it('is taken as it stands once it has gone on for too long', async () => {
    const big = piece('x'.repeat(1024 * 1024))
    const file = record(say('a'))
    const lines = (2 * REACH) / big.length + 3
    for (let n = 0; n < lines; n++) appendFileSync(file, big)
    appendFileSync(file, say('b'))
    const first = await read(file, { after: -1 })
    expect(first.events).toHaveLength(2)
    expect(first.more).toBe(true)
    expect(words(await read(file, { after: first.next })).at(-1)).toBe('b')
    expect(words(await read(file)).at(-1)).toBe('b')
  })
})

describe('a helper’s name', () => {
  it('is never anything that could be a path', () => {
    expect(isThread('a0b1-C2_d')).toBe(true)
    for (const id of ['', '.', '..', 'a/b', 'a.b', 'a\0', 'x'.repeat(81)]) {
      expect(isThread(id)).toBe(false)
    }
  })
})

describe('where a record was found', () => {
  it('is kept while it is there, and looked for again once it is not', async () => {
    const found = new Found()
    const file = record(say('a'))
    let looks = 0
    const look = async () => {
      looks += 1
      return file
    }
    expect(await found.at('t', look)).toBe(file)
    expect(await found.at('t', look)).toBe(file)
    expect(looks).toBe(1)
    rmSync(file)
    expect(await found.at('t', async () => null)).toBeNull()
    expect(await found.at('t', look)).toBe(file)
    expect(looks).toBe(2)
  })
})
