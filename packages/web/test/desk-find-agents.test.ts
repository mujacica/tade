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

/** The page's own `good` (`talk.js`): a 200 in this version that read what it was asked. */
const good = (got: { status: number; body: unknown }) => {
  const body = got.body as { v?: number; why?: string } | null
  return got.status === 200 && body?.v === 1 && body.why !== 'unread' && body.why !== 'busy'
}

type Heard = {
  rows: { key: string; name?: string; looked?: string }[]
  done: boolean
  failed?: boolean
  going?: boolean
  to?: string | null
}

function looking(...answers: { status: number; body: unknown }[]) {
  const asked: string[] = []
  const heard: Heard[] = []
  let told: (said: unknown) => void = () => {}
  const stops: string[] = []
  const deep = withAgents(
    async (_method, path) => {
      asked.push(path)
      return answers.length > 1 ? (answers.shift() as (typeof answers)[number]) : answers[0]
    },
    (_typed, tell) => {
      told = tell
      return { more: () => stops.push('more'), stop: () => stops.push('stop') }
    },
    good,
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

describe('Find when what agents said could not be searched', () => {
  const ALL_READ = { rows: [], going: false, done: true, failed: false, to: null }

  for (const [why, answer] of [
    ['no answer at all', { status: 0, body: null }],
    ['an error', { status: 500, body: { error: 'broke' } }],
    ['records unread', { status: 200, body: { ...FOUND, found: [], why: 'unread' } }],
    ['records busy', { status: 200, body: { ...FOUND, found: [], why: 'busy' } }],
  ] as const) {
    it(`says it could not be read, never nothing found, for ${why}, and Try again asks again`, async () => {
      const it = looking(answer, { status: 200, body: FOUND })
      const look = it.deep('the token', (said) => it.heard.push(said as Heard))
      it.tell(ALL_READ)
      await Promise.resolve()
      await Promise.resolve()
      const far = it.heard.at(-1) as Heard
      expect(far).toMatchObject({ rows: [], done: false, failed: true })
      expect(lookedSaid({ to: null, going: false, failed: false, ...far })).toBe(
        'The conversation could not be read further back.',
      )
      // Try again: agents are asked again, and the conversation with Tade too.
      look.more()
      expect(it.asked).toEqual(['/api/said?q=the%20token', '/api/said?q=the%20token'])
      expect(it.stops).toEqual(['more'])
      await Promise.resolve()
      await Promise.resolve()
      expect(it.heard.at(-1)).toMatchObject({
        done: true,
        failed: false,
        rows: [{ key: 'shop/refunds:7' }],
      })
    })
  }

  it('asks nothing again where agents answered', async () => {
    const it = looking({ status: 200, body: FOUND })
    const look = it.deep('the token', (said) => it.heard.push(said as Heard))
    await Promise.resolve()
    await Promise.resolve()
    look.more()
    expect(it.asked).toHaveLength(1)
  })

  it('keeps two agents’ lines apart whose task and number would run together', async () => {
    const line = FOUND.found[0]
    const it = looking({
      status: 200,
      body: {
        ...FOUND,
        found: [
          { ...line, task: 'p/a', n: 12 },
          { ...line, task: 'p/a1', n: 2 },
        ],
      },
    })
    it.deep('the token', (said) => it.heard.push(said as Heard))
    await Promise.resolve()
    await Promise.resolve()
    const keys = (it.heard.at(-1) as Heard).rows.map((row) => row.key)
    expect(new Set(keys).size).toBe(2)
  })
})
