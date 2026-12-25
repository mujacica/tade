import { SaidPageSchema } from '@tade/web'
import type { SaidAnswer, SaidAsk } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { SaidReading } from '../../src/wire/said.ts'
import { SAID_BUSY_MS, SAID_READING_MS, saidFor } from '../../src/wire/web-said.ts'

// A page's Find looking through what agents said: the window's search over every project's
// agents, handed back as the page reads it, and only ever something said. A page asks once, so
// agents not all read in, and records that are busy, are asked again here, within a bound.

const never = new AbortController().signal

/** Answers in turn, the last one again once they run out. */
function reading(...answers: (SaidAnswer | Error)[]) {
  const asked: SaidAsk[] = []
  const one: SaidReading = {
    search: async (ask) => {
      asked.push(ask)
      const answer = answers[Math.min(asked.length, answers.length) - 1] as SaidAnswer | Error
      if (answer instanceof Error) throw answer
      return answer
    },
    around: async () => ({ events: [], at: null }),
  }
  return { asked, one }
}

/** A clock each search moves on by `each`, and each wait by what it waited, waited for nothing. */
function clock(each = 0) {
  let at = 0
  const waits: number[] = []
  return {
    waits,
    now: () => at,
    wait: async (ms: number) => {
      waits.push(ms)
      at += ms
    },
    tick: () => {
      at += each
    },
  }
}

const FOUND = {
  task: 'shop/refunds',
  n: 9,
  at: '2026-12-15T10:20:00.000Z',
  kind: 'reply',
  tool: null,
  said: 'the refresh token expires hourly',
}

/** Each search takes `each` of the clock's time, as reading agents in does. */
function ticking(one: SaidReading, time: { tick(): void }) {
  const search = one.search
  one.search = async (ask) => {
    time.tick()
    return await search(ask)
  }
}

describe('finding what agents said, for a page', () => {
  it('searches every project for the words that mean something, and answers as a page reads it', async () => {
    const { asked, one } = reading({
      found: [FOUND, { ...FOUND, n: 3, kind: 'call', tool: 'Bash', said: 'echo token' }],
      unread: [],
      searched: 2,
    })
    const troubles: Error[] = []
    const page = await saidFor({ reading: () => one, trouble: (err) => troubles.push(err) }).find(
      ['refresh', 'a', 'token'],
      never,
    )
    expect(SaidPageSchema.parse(page)).toEqual({
      v: page.v,
      found: [
        {
          task: 'shop/refunds',
          n: 9,
          at: '2026-12-15T10:20:00.000Z',
          kind: 'reply',
          said: 'the refresh token expires hourly',
        },
      ],
      behind: 0,
      why: null,
    })
    expect(asked).toEqual([{ words: ['refresh', 'token'], project: null, limit: 40 }])
    expect(troubles).toEqual([])
  })

  it('is off with no search, asks nothing for no word that means something, and says why it found nothing', async () => {
    const troubles: Error[] = []
    const trouble = (err: Error) => troubles.push(err)
    expect(await saidFor({ reading: () => null, trouble }).find(['x1'], never)).toMatchObject({
      why: 'off',
    })
    const { asked, one } = reading({ found: [], unread: [], searched: 0 })
    expect(await saidFor({ reading: () => one, trouble }).find(['a'], never)).toMatchObject({
      why: null,
    })
    expect(asked).toEqual([])
    const time = clock()
    const busy = reading(new Error('agents’ records are busy: ask again in a moment')).one
    expect(
      await saidFor({ reading: () => busy, trouble, now: time.now, wait: time.wait }).find(
        ['x1'],
        never,
      ),
    ).toMatchObject({ why: 'busy' })
    // Asked again a second later for as long as one ask may read, and then said busy.
    expect(time.waits.length).toBe(SAID_READING_MS / SAID_BUSY_MS - 1)
    expect(troubles).toEqual([])
    const broken = reading(new Error('the thread ended')).one
    expect(await saidFor({ reading: () => broken, trouble }).find(['x1'], never)).toMatchObject({
      why: 'unread',
    })
    expect(troubles.map((err) => err.message)).toEqual([
      'what agents said could not be searched: the thread ended',
    ])
  })

  it('asks again while agents are not all read in, until they are', async () => {
    const time = clock(4_000)
    const behind = { found: [], unread: [], searched: 2, behind: ['shop/cart', 'shop/refunds'] }
    const { asked, one } = reading(
      behind,
      { ...behind, behind: ['shop/cart'] },
      {
        found: [FOUND],
        unread: [],
        searched: 2,
      },
    )
    ticking(one, time)
    const page = await saidFor({ reading: () => one, trouble: () => {}, ...time }).find(
      ['token'],
      never,
    )
    expect(asked).toHaveLength(3)
    expect(page).toMatchObject({ found: [{ n: 9 }], behind: 0, why: null })
  })

  it('answers with what it found and who is behind once one ask has read for long enough, and when the page stopped asking', async () => {
    const time = clock(4_000)
    const behind = { found: [FOUND], unread: [], searched: 2, behind: ['shop/cart'] }
    const { asked, one } = reading(behind)
    ticking(one, time)
    const page = await saidFor({ reading: () => one, trouble: () => {}, ...time }).find(
      ['token'],
      never,
    )
    expect(asked).toHaveLength(SAID_READING_MS / 4_000)
    expect(page).toMatchObject({ found: [{ n: 9 }], behind: 1, why: null })

    const gone = new AbortController()
    gone.abort()
    const stopped = reading(behind)
    await saidFor({ reading: () => stopped.one, trouble: () => {}, ...time }).find(
      ['token'],
      gone.signal,
    )
    expect(stopped.asked).toHaveLength(1)
  })

  it('reads agents in again after busy records, inside the same ask', async () => {
    const time = clock()
    const { asked, one } = reading(new Error('agents’ records are busy: ask again in a moment'), {
      found: [FOUND],
      unread: [],
      searched: 1,
    })
    const page = await saidFor({ reading: () => one, trouble: () => {}, ...time }).find(
      ['token'],
      never,
    )
    expect(asked).toHaveLength(2)
    expect(time.waits).toEqual([SAID_BUSY_MS])
    expect(page).toMatchObject({ found: [{ n: 9 }], why: null })
  })
})
