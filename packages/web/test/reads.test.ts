import { describe, expect, it } from 'vitest'
import type { PlaceReadAsk } from '../src/places.ts'
import { fitPage, READ_PIECE, readHere } from '../src/reads.ts'
import { noWork, type WorkOut, type WorkPageOut, type WorkWanted } from '../src/work.ts'
import type { WebWorkFinding } from '../src/work-find.ts'

// A read a Tade Server relays down to this machine: only the names in its
// table, only a query its route would take, and an answer that fits a frame
// by being shorter — never by being wrong.

const signal = new AbortController().signal
const ask = (name: PlaceReadAsk['name'], query: string, n: number | null = null): PlaceReadAsk => ({
  name,
  task: 'shop/fix-cart',
  n,
  query,
})

const note = (n: number, words: string): WorkOut => ({
  n,
  at: null,
  taken: 0,
  kind: 'note',
  about: 'unread',
  text: { words, more: 0, text: 0 },
})

const pageOf = (events: WorkOut[]): WorkPageOut => ({
  ...noWork('off'),
  why: null,
  record: 'r1',
  events,
  earlier: 0,
  next: events.at(-1)?.n ?? 0,
})

/** A work half that answers from what it is given and writes down what it was asked. */
function workOf(answers: { page?: string; piece?: string; find?: string }) {
  const asked: { kind: string; task: string; wanted: unknown }[] = []
  const work = {
    page: async (task, wanted) => {
      asked.push({ kind: 'page', task, wanted })
      return answers.page ?? ''
    },
    piece: async (task, wanted) => {
      asked.push({ kind: 'piece', task, wanted })
      return answers.piece ?? ''
    },
    find: async (task, wanted) => {
      asked.push({ kind: 'find', task, wanted })
      return answers.find ?? ''
    },
    follow: async () => {
      throw new Error('a read never follows')
    },
  } satisfies WebWorkFinding
  return { work, asked }
}

const MOST = 64 * 1024

describe('a work read', () => {
  it("is the work half's page, asked with the route's own parse of the query", async () => {
    const body = JSON.stringify(pageOf([note(1, 'one'), note(2, 'two')]))
    const { work, asked } = workOf({ page: body })
    const got = await readHere(ask('work', 'thread=t1&limit=20'), work, signal, MOST)
    expect(got).toEqual({ body, refused: null })
    expect(asked).toEqual([
      {
        kind: 'page',
        task: 'shop/fix-cart',
        wanted: { thread: 't1', record: null, before: null, after: null, limit: 20 },
      },
    ])
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work', ''), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toMatchObject({ events: [], why: 'off' })
  })

  it('refuses a query its route would refuse, and asks the work half nothing', async () => {
    const { work, asked } = workOf({})
    const got = await readHere(ask('work', 'before=3&after=4'), work, signal, MOST)
    expect(got).toEqual({ body: null, refused: 'that read was not one this machine answers' })
    expect(asked).toEqual([])
  })
})

describe('a work text read', () => {
  it("is one piece of one event's text, as the route parses it", async () => {
    const piece = JSON.stringify({ v: 1, words: 'hello', from: 0, more: 0, why: null })
    const { work, asked } = workOf({ piece })
    const got = await readHere(ask('work text', 'record=r1&text=2&from=5', 7), work, signal, MOST)
    expect(got).toEqual({ body: piece, refused: null })
    expect(asked[0]?.wanted).toEqual({ thread: null, record: 'r1', n: 7, text: 2, from: 5 })
  })

  it('refuses one with no record, or no event number', async () => {
    const { work } = workOf({})
    for (const one of [ask('work text', 'text=0', 7), ask('work text', 'record=r1', null)])
      expect((await readHere(one, work, signal, MOST)).refused).toBe(
        'that read was not one this machine answers',
      )
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work text', 'record=r1', 7), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toEqual({ v: 1, words: '', from: 0, more: 0, why: 'off' })
  })

  it('cuts a piece past what a read carries, and counts the rest in more', async () => {
    const words = 'a'.repeat(READ_PIECE + 100)
    const { work } = workOf({
      piece: JSON.stringify({ v: 1, words, from: 40, more: 9, why: null }),
    })
    const got = await readHere(ask('work text', 'record=r1&from=40', 7), work, signal, MOST)
    const piece = JSON.parse(got.body ?? '')
    expect(piece.words).toBe('a'.repeat(READ_PIECE))
    expect(piece.more).toBe(109)
    expect(piece.from).toBe(40)
  })

  it('never cuts a piece between the two halves of one character', async () => {
    // A high surrogate lands last in the cut: it goes with its low half.
    const words = `${'a'.repeat(READ_PIECE - 1)}😀${'b'.repeat(10)}`
    const { work } = workOf({ piece: JSON.stringify({ v: 1, words, more: 0, why: null }) })
    const got = await readHere(ask('work text', 'record=r1&from=3', 7), work, signal, MOST)
    const piece = JSON.parse(got.body ?? '')
    expect(piece.words).toBe('a'.repeat(READ_PIECE - 1))
    expect(piece.more).toBe(12)
    // A piece that did not say where it began starts where it was asked from.
    expect(piece.from).toBe(3)
  })

  it('hands back a piece that fits, and one that holds no words, as it came', async () => {
    for (const body of [
      JSON.stringify({ v: 1, words: 'short', from: 0, more: 0, why: null }),
      JSON.stringify({ v: 1, why: 'gone' }),
    ]) {
      const { work } = workOf({ piece: body })
      expect(await readHere(ask('work text', 'record=r1', 7), work, signal, MOST)).toEqual({
        body,
        refused: null,
      })
    }
  })
})

describe('a work find read', () => {
  it('is what the work half found, for the words the query says', async () => {
    const found = JSON.stringify({ v: 1, found: [{ n: 3 }], why: null })
    const { work, asked } = workOf({ find: found })
    const got = await readHere(ask('work find', 'q=Cart%20cart%20total'), work, signal, MOST)
    expect(got).toEqual({ body: found, refused: null })
    expect(asked[0]?.wanted).toMatchObject({ words: ['cart', 'total'] })
  })

  it('refuses one that looks for nothing', async () => {
    const got = await readHere(ask('work find', 'q=%20'), workOf({}).work, signal, MOST)
    expect(got.refused).toBe('that read was not one this machine answers')
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work find', 'q=cart'), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toMatchObject({ found: [], why: 'off' })
  })

  it('refuses rather than cuts what was found past a frame, and says how to narrow it', async () => {
    const found = JSON.stringify({ v: 1, found: [{ words: 'x'.repeat(500) }], why: null })
    const got = await readHere(ask('work find', 'q=x'), workOf({ find: found }).work, signal, 200)
    expect(got).toEqual({
      body: null,
      refused: 'what was found is too long to carry; search for more words',
    })
  })
})

it('refuses a name that is not in the table', async () => {
  const strange = { ...ask('work', ''), name: 'files' } as unknown as PlaceReadAsk
  expect(await readHere(strange, workOf({}).work, signal, MOST)).toEqual({
    body: null,
    refused: 'that read was not one this machine answers',
  })
})

describe('a page cut to a frame', () => {
  const wanted = (after: number | null): WorkWanted => ({
    thread: null,
    record: 'r1',
    before: null,
    after,
    limit: 100,
  })
  const events = Array.from({ length: 8 }, (_, i) => note(i + 10, 'w'.repeat(200)))
  const body = JSON.stringify(pageOf(events))
  const most = Math.floor(body.length / 2)

  it('read back, keeps the newest and moves earlier up to the first kept', () => {
    const page = JSON.parse(fitPage(body, wanted(null), most)) as WorkPageOut
    expect(page.events.length).toBeLessThan(8)
    expect(page.events.at(-1)?.n).toBe(17)
    expect(page.earlier).toBe(page.events[0]?.n)
    expect(JSON.stringify(page).length).toBeLessThanOrEqual(most)
  })

  it('read on, keeps the oldest and moves next down to the last kept, with more', () => {
    const page = JSON.parse(fitPage(body, wanted(9), most)) as WorkPageOut
    expect(page.events[0]?.n).toBe(10)
    expect(page.next).toBe(page.events.at(-1)?.n)
    expect(page.more).toBe(true)
  })

  it('drops one event alone past a frame rather than send it, keeping where it was', () => {
    const one = JSON.stringify(pageOf([note(4, 'w'.repeat(2000))]))
    const page = JSON.parse(fitPage(one, wanted(null), 500)) as WorkPageOut
    expect(page.events).toEqual([])
    expect(page.earlier).toBe(0)
  })
})
