import { describe, expect, it } from 'vitest'
import { lookedSaid, withAgents } from '../src/assets/next/over.js'

// Find's look through the conversations: beside the conversation with Tade, what every agent said,
// asked of the machine (`/api/said`), each agent's line carrying what was typed to open its
// agent's own search with. The machine keeps reading agents in for one ask (`web-said.ts`); what
// still could not be read, or is not all read in, is said, and Try again asks again.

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

type Answer = { status: number; body: unknown }
type Heard = {
  rows: { key: string; name?: string; looked?: string }[]
  going: boolean
  done: boolean
  failed: boolean
  agents: boolean
  to: string | null
}

const TOLD_DONE = { going: false, done: true, failed: false, to: null }

/** Answers in turn, the last one again once they run out. */
function looking(...answers: Answer[]) {
  const asked: string[] = []
  const heard: Heard[] = []
  let told: (said: unknown) => void = () => {}
  const stops: string[] = []
  const deep = withAgents(
    async (_method, path) => {
      asked.push(path)
      return answers[Math.min(asked.length, answers.length) - 1]
    },
    (_typed, tell) => {
      told = tell
      return { more: () => stops.push('more'), stop: () => stops.push('stop') }
    },
  )
  return { asked, heard, stops, deep, tell: (said: unknown) => told(said) }
}

/** Until the asks made so far have come back. */
const settled = () => new Promise((done) => setTimeout(done, 0))

describe('Find looking through what agents said', () => {
  it('puts what agents said before what was said to Tade, each carrying the words', async () => {
    const it = looking({ status: 200, body: FOUND })
    const look = it.deep('the token', (said) => it.heard.push(said as Heard))
    await settled()
    it.tell({ rows: [{ key: 'said:a', name: 'You' }], ...TOLD_DONE })
    expect(it.asked).toEqual(['/api/said?q=the%20token'])
    expect(it.heard.at(-1)).toMatchObject({
      done: true,
      failed: false,
      rows: [
        { key: 'shop/refunds#7', name: 'shop/refunds', group: 'Said', looked: 'the token' },
        { key: 'said:a', name: 'You' },
      ],
    })
    look.more()
    look.stop()
    expect(it.stops).toEqual(['more', 'stop'])
    expect(it.asked).toHaveLength(1)
  })

  it('is still looking, and never the whole conversation, until agents have answered', () => {
    const it = looking({ status: 200, body: FOUND })
    it.deep('token', (said) => it.heard.push(said as Heard))
    expect(it.heard.at(-1)).toMatchObject({ going: true, done: false, failed: false, to: null })
    it.tell({ rows: [], ...TOLD_DONE })
    expect(it.heard.at(-1)).toMatchObject({ going: true, done: false })
    expect(lookedSaid(it.heard.at(-1) ?? null)).toBe('Looking through the conversation…')
  })

  for (const [what, answer] of [
    ['does not answer', { status: 0, body: null }],
    ['refuses', { status: 500, body: { error: 'internal' } }],
    ['could not read them', { status: 200, body: { ...FOUND, found: [], why: 'unread' } }],
    ['is busy', { status: 200, body: { ...FOUND, found: [], why: 'busy' } }],
  ] as const)
    it(`says what agents said could not be read where the machine ${what}, and asks again on Try again`, async () => {
      const it = looking(answer, { status: 200, body: FOUND })
      const look = it.deep('token', (said) => it.heard.push(said as Heard))
      it.tell({ rows: [], ...TOLD_DONE })
      await settled()
      expect(it.heard.at(-1)).toMatchObject({
        failed: true,
        agents: true,
        done: false,
        going: false,
        rows: [],
      })
      expect(lookedSaid(it.heard.at(-1) ?? null)).toBe(
        'What agents said could not be read just now.',
      )
      look.more()
      expect(it.heard.at(-1)).toMatchObject({ going: true, failed: false })
      await settled()
      expect(it.asked).toHaveLength(2)
      expect(it.stops).toEqual(['more'])
      expect(it.heard.at(-1)).toMatchObject({
        done: true,
        failed: false,
        rows: [{ key: 'shop/refunds#7' }],
      })
    })

  it('keeps what it found where agents are not all read in, and asks for the rest when told', async () => {
    const it = looking({ status: 200, body: { ...FOUND, behind: 2 } }, { status: 200, body: FOUND })
    const look = it.deep('token', (said) => it.heard.push(said as Heard))
    it.tell({ rows: [], ...TOLD_DONE })
    await settled()
    expect(it.heard.at(-1)).toMatchObject({ done: false, failed: false, going: false })
    expect(lookedSaid(it.heard.at(-1) ?? null)).toBe('There is more of the conversation.')
    expect(it.heard.at(-1)?.rows).toHaveLength(1)
    look.more()
    await settled()
    expect(it.asked).toHaveLength(2)
    expect(it.heard.at(-1)).toMatchObject({ done: true })
  })

  it('looks through the conversation with Tade alone where agents cannot be searched here', async () => {
    const it = looking({ status: 200, body: { ...FOUND, found: [], why: 'off' } })
    it.deep('token', (said) => it.heard.push(said as Heard))
    it.tell({ rows: [{ key: 'said:b' }], ...TOLD_DONE })
    await settled()
    expect(it.heard.at(-1)).toMatchObject({ rows: [{ key: 'said:b' }], done: true, failed: false })
  })

  it('says nothing once stopped', async () => {
    const it = looking({ status: 200, body: FOUND })
    const look = it.deep('token', (said) => it.heard.push(said as Heard))
    const before = it.heard.length
    look.stop()
    await settled()
    it.tell({ rows: [{ key: 'said:b' }], ...TOLD_DONE })
    expect(it.heard).toHaveLength(before)
  })
})
