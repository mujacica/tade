import { describe, expect, it } from 'vitest'
import { lookedSaid } from '../src/assets/next/over.js'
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
        { key: 'shop/refunds:7', name: 'shop/refunds', group: 'Said', looked: 'the token' },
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

// A look at agents that could not be had is said, never drawn as nothing found: the fake answers
// as the page's `ask` (`ask.js`) does — status 0 for a network failure, a refusal's status with
// its error body, and a 200 whose `why` says the records could not be read or were busy.
describe('Find saying what agents said could not be read', () => {
  const DONE = { going: false, done: true, failed: false, to: null }
  const unread = { ...FOUND, found: [], why: 'unread' }
  for (const [what, failed] of [
    ['the network fails', { status: 0, body: null }],
    ['the machine refuses', { status: 500, body: { error: 'internal', said: 'broke' } }],
    ['agents are unread', { status: 200, body: unread }],
    ['agents are busy', { status: 200, body: { ...unread, why: 'busy' } }],
  ] as const)
    it(`says so where ${what}, and Try again asks again`, async () => {
      const answers: { status: number; body: unknown }[] = [failed, { status: 200, body: FOUND }]
      const asked: string[] = []
      const heard: Record<string, unknown>[] = []
      const inner: string[] = []
      let told: (said: unknown) => void = () => {}
      const look = withAgents(
        async (_method, path) => {
          asked.push(path)
          return answers[asked.length - 1] ?? { status: 0, body: null }
        },
        (_typed, tell) => {
          told = tell
          return { more: () => inner.push('more'), stop: () => inner.push('stop') }
        },
      )('token', (said) => heard.push(said as Record<string, unknown>))
      // Still looking while agents are asked, even once Tade's conversation is looked through.
      told({ rows: [], ...DONE })
      expect(heard.at(-1)).toMatchObject({ going: true, done: false })
      await new Promise((done) => setTimeout(done, 0))
      expect(heard.at(-1)).toMatchObject({ failed: true, agents: true, done: false, rows: [] })
      expect(lookedSaid(heard.at(-1) as never)).toBe('What agents said could not be read just now.')
      look.more()
      await new Promise((done) => setTimeout(done, 0))
      expect(asked).toHaveLength(2)
      expect(inner).toEqual(['more'])
      expect(heard.at(-1)).toMatchObject({
        failed: false,
        done: true,
        rows: [{ key: 'shop/refunds:7' }],
      })
    })

  it('keeps two agents’ lines apart whose task and number would run together', async () => {
    const line = FOUND.found[0]
    const two = {
      ...FOUND,
      found: [
        { ...line, task: 'p/a', n: 12 },
        { ...line, task: 'p/a1', n: 2 },
      ],
    }
    const it = looking({ status: 200, body: two })
    it.deep('the token', (said) => it.heard.push(said))
    await Promise.resolve()
    await Promise.resolve()
    const keys = (it.heard.at(-1)?.rows ?? []).map((row) => row.key)
    expect(new Set(keys).size).toBe(2)
  })
})
