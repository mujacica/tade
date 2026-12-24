import { SaidPageSchema } from '@tade/web'
import type { SaidAnswer, SaidAsk } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { SaidReading } from '../../src/wire/said.ts'
import { saidFor } from '../../src/wire/web-said.ts'

// A page's Find looking through what agents said: the window's search over every project's
// agents, handed back as the page reads it, and only ever something said.

const never = new AbortController().signal

function reading(answer: SaidAnswer | Error) {
  const asked: SaidAsk[] = []
  const one: SaidReading = {
    search: async (ask) => {
      asked.push(ask)
      if (answer instanceof Error) throw answer
      return answer
    },
    around: async () => ({ events: [], at: null }),
  }
  return { asked, one }
}

const FOUND = {
  task: 'shop/refunds',
  n: 9,
  at: '2026-12-15T10:20:00.000Z',
  kind: 'reply',
  tool: null,
  said: 'the refresh token expires hourly',
}

describe('finding what agents said, for a page', () => {
  it('searches every project for the words that mean something, and answers as a page reads it', async () => {
    const { asked, one } = reading({
      found: [FOUND, { ...FOUND, n: 3, kind: 'call', tool: 'Bash', said: 'echo token' }],
      unread: [],
      searched: 2,
      behind: ['shop/cart'],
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
      behind: 1,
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
    const busy = reading(new Error('agents’ records are busy: ask again in a moment')).one
    expect(await saidFor({ reading: () => busy, trouble }).find(['x1'], never)).toMatchObject({
      why: 'busy',
    })
    expect(troubles).toEqual([])
    const broken = reading(new Error('the thread ended')).one
    expect(await saidFor({ reading: () => broken, trouble }).find(['x1'], never)).toMatchObject({
      why: 'unread',
    })
    expect(troubles.map((err) => err.message)).toEqual([
      'what agents said could not be searched: the thread ended',
    ])
  })
})
