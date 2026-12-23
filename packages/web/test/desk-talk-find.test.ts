import { describe, expect, it } from 'vitest'
import { finderOf } from '../src/assets/next/talk-find.js'

// Find's look through the conversations: beside the conversation with Tade, what every agent said,
// asked of the machine once (`/api/said`), one list newest first, each agent's line opening its
// agent with what was typed.

interface Row {
  key: string
  name: string
  said: string
  at: string
  task?: string
  looked?: string
}

function finder(answers: Record<string, unknown>) {
  const asked: string[] = []
  const ask = async (_method: string, path: string) => {
    asked.push(path)
    const body = answers[path.split('?')[0] ?? '']
    return body === undefined ? { status: 404, body: null } : { status: 200, body }
  }
  const made = finderOf({
    ask,
    lines: { from: () => '2026-12-15T10:00:00.000Z#0', has: () => false },
    good: (got: { status: number; body: { why: string | null } | null }) =>
      got.status === 200 && got.body?.why === null,
    draw: () => {},
    reveal: () => {},
    readOlder: async () => false,
    reading: async () => {},
    unfail: () => {},
    said: () => {},
  })
  return { asked, made }
}

const heardAll = (made: ReturnType<typeof finderOf>, typed: string) =>
  new Promise<{ rows: Row[]; done: boolean }>((done) => {
    let last: { rows: Row[]; done: boolean } = { rows: [], done: false }
    made.search(typed, (heard: { rows: Row[]; done: boolean }) => {
      last = heard
    })
    setTimeout(() => done(last), 20)
  })

describe('looking through the conversations', () => {
  it('adds what agents said to what was said to Tade, one list newest first', async () => {
    const { asked, made } = finder({
      '/api/chat/find': {
        v: 1,
        found: [
          {
            id: 'a',
            at: '2026-12-15T09:00:00.000Z',
            kind: 'asked',
            said: 'the token, again',
            tool: null,
            outcome: null,
            page: null,
          },
        ],
        pages: [],
        next: null,
        to: null,
        why: null,
      },
      '/api/said': {
        v: 1,
        found: [
          {
            task: 'shop/refunds',
            n: 7,
            at: '2026-12-15T09:30:00.000Z',
            kind: 'reply',
            said: 'the token expires',
          },
          {
            task: 'shop/cart',
            n: 2,
            at: '2026-12-15T08:00:00.000Z',
            kind: 'sent',
            said: 'look at the token',
          },
        ],
        behind: 0,
        why: null,
      },
    })
    const heard = await heardAll(made, 'token')
    expect(heard.rows.map((row) => [row.name, row.said])).toEqual([
      ['refunds', 'the token expires'],
      ['You', 'the token, again'],
      ['cart', 'look at the token'],
    ])
    expect(heard.rows[0]).toMatchObject({ task: 'shop/refunds', looked: 'token' })
    expect(asked.filter((path) => path.startsWith('/api/said'))).toEqual(['/api/said?q=token'])
  })

  it('still looks through the conversation with Tade where agents cannot be searched', async () => {
    const { made } = finder({
      '/api/chat/find': { v: 1, found: [], pages: [], next: null, to: null, why: null },
    })
    const heard = await heardAll(made, 'token')
    expect(heard).toMatchObject({ rows: [], done: true })
  })
})
