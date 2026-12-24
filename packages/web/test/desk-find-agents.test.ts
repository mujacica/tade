import { describe, expect, it } from 'vitest'
import { withAgents } from '../src/assets/next/talk-find.js'

// Find's look through the conversations: beside the conversation with Tade, what every agent said,
// asked of the machine once (`/api/said`), each agent's line carrying what was typed to open its
// agent's own search with.

const FOUND = {
  v: 1,
  found: [
    {
      task: 'shop/refunds',
      n: 7,
      at: '2026-12-15T09:30:00.000Z',
      kind: 'reply',
      said: 'the token',
    },
  ],
  behind: 0,
  why: null,
}

function looking(answer: { status: number; body: unknown }) {
  const asked: string[] = []
  const heard: { rows: { key: string; name?: string; looked?: string }[]; done: boolean }[] = []
  let told: (said: unknown) => void = () => {}
  const stops: string[] = []
  const deep = withAgents(
    async (_method, path) => {
      asked.push(path)
      return answer
    },
    (_typed, tell) => {
      told = tell
      return { more: () => stops.push('more'), stop: () => stops.push('stop') }
    },
  )
  return { asked, heard, stops, deep, tell: (said: unknown) => told(said) }
}

describe('Find looking through what agents said', () => {
  it('puts what agents said before what was said to Tade, each carrying the words', async () => {
    const it = looking({ status: 200, body: FOUND })
    const look = it.deep('the token', (said) => it.heard.push(said))
    await Promise.resolve()
    await Promise.resolve()
    it.tell({
      rows: [{ key: 'said:a', name: 'You' }],
      going: false,
      done: true,
      failed: false,
      to: null,
    })
    expect(it.asked).toEqual(['/api/said?q=the%20token'])
    expect(it.heard.at(-1)).toMatchObject({
      done: true,
      rows: [
        { key: 'shop/refunds7', name: 'shop/refunds', group: 'Said', looked: 'the token' },
        { key: 'said:a', name: 'You' },
      ],
    })
    look.more()
    look.stop()
    expect(it.stops).toEqual(['more', 'stop'])
  })

  it('still looks through the conversation with Tade where agents cannot be searched, and says nothing once stopped', async () => {
    const it = looking({ status: 404, body: null })
    const look = it.deep('token', (said) => it.heard.push(said))
    await Promise.resolve()
    await Promise.resolve()
    expect(it.heard.at(-1)?.rows).toEqual([])
    look.stop()
    it.tell({ rows: [{ key: 'said:b' }], going: false, done: true, failed: false, to: null })
    expect(it.heard.at(-1)?.rows).toEqual([])
  })
})
