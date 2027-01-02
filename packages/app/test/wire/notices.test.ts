import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { EventFilter, TadeEvent } from '@tade/core'
import type { Telling } from '@tade/core/telling'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { Thinker, Wiring } from '../../src/wire/context.ts'
import { Notices } from '../../src/wire/notices.ts'

// What Tade has to tell the orchestrator while it is on a turn: held, looked at against the
// journal as it is sent, and sent as one message. The conversation here holds as the real one does.

function world(home = tmp('tade-notices-')) {
  let now = Date.parse('2027-01-01T18:20:00.000Z')
  let busy = true
  const told: string[] = []
  const noted: unknown[] = []
  const journal: TadeEvent[] = []
  const written: { type: string; detail: Record<string, unknown> }[] = []
  const asked: EventFilter[] = []
  let look = async (): Promise<TadeEvent[]> => journal
  let refuses = false
  const wire = {
    opts: {
      home,
      config: { orchestrator: {} },
      client: {
        eventsAway: (filter: EventFilter) => {
          asked.push(filter)
          return look()
        },
        log: { append: async (line: (typeof written)[number]) => void written.push(line) },
      },
    },
    live: null,
    now: () => now,
    note: (err: unknown) => noted.push(err),
  } as unknown as Wiring
  const held: Telling[] = []
  const send = async () => {
    for (const one of held.splice(0)) {
      await one.ready()
      const text = one.take()
      if (text !== null) told.push(text)
      one.settled(true)
    }
  }
  const thinker = {
    busy: () => busy,
    tellWhenFree: async (one: Telling) => {
      if (refuses) throw new Error('events is not iterable')
      if (!held.includes(one)) held.push(one)
      if (!busy) await send()
    },
  } as unknown as Thinker
  const notices = new Notices(wire, {
    id: 'tade',
    may: () => true,
    says: (text, alone) => (alone ? `theirs: ${text}` : text),
    sent: () => {},
  })
  notices.attached(thinker)
  return {
    home,
    notices,
    told,
    noted,
    written,
    asked,
    tell: (text: string, facts = {}) => notices.tell(thinker, text, facts),
    happened: (type: string, task: string, detail = {}) =>
      journal.push({
        type,
        task,
        detail,
        ts: new Date(now).toISOString(),
      } as unknown as TadeEvent),
    later: (ms: number) => {
      now += ms
    },
    breaks: () => {
      look = async () => {
        throw new Error('the journal cannot be read')
      }
    },
    refuses: (on: boolean) => {
      refuses = on
    },
    idle: async () => {
      busy = false
      await send()
    },
  }
}

const parked = (task: string) => ({ about: [{ kind: 'parked' as const, task }] })

describe('what Tade has to tell, held until it can be read', () => {
  it('sends what still holds as one message, and writes down what it dropped and why', async () => {
    const t = world()
    await t.tell('decide app/fix', parked('app/fix'))
    await t.tell('decide app/other', parked('app/other'))
    await t.tell('the disk is low')
    t.later(20 * 60_000)
    t.happened('proposal_decided', 'app/fix', { decision: 'leave' })
    await t.idle()
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('decide app/other')
    expect(t.told[0]).toContain('the disk is low')
    expect(t.told[0]).not.toContain('decide app/fix')
    expect(t.written).toMatchObject([
      {
        type: 'orchestrator_untold',
        detail: {
          why: 'app/fix was decided: leave',
          about: ['parked app/fix'],
          said: 'decide app/fix',
          waited_ms: 20 * 60_000,
        },
      },
    ])
  })

  it('tells all of it where the journal cannot be looked at, and says so', async () => {
    const t = world()
    await t.tell('decide app/fix', parked('app/fix'))
    t.later(20 * 60_000)
    t.happened('proposal_decided', 'app/fix', { decision: 'leave' })
    t.breaks()
    await t.idle()
    expect(t.told.join()).toContain('decide app/fix')
    expect(t.written).toEqual([])
    expect(String(t.noted[0])).toContain('the journal cannot be read')
  })

  it('says the person’s own answer first, in a message with nothing of Tade’s', async () => {
    const t = world()
    await t.tell('the disk is low')
    await t.tell('The person answered: "ship it"', { theirs: true, ...parked('app/fix') })
    t.later(60_000)
    t.happened('proposal_decided', 'app/fix', { decision: 'leave' })
    await t.idle()
    await vi.waitFor(() => expect(t.told).toHaveLength(2))
    expect(t.told).toEqual(['theirs: The person answered: "ship it"', 'the disk is low'])
  })

  it('keeps what could not be told, says so once, and tells it by itself when it can', async () => {
    const t = world()
    t.refuses(true)
    await t.tell('decide app/fix', parked('app/fix'))
    for (let minute = 0; minute < 3; minute++) {
      t.later(60_000)
      await t.idle()
      t.notices.beat()
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect(t.told).toEqual([])
    expect(t.noted).toHaveLength(1)
    expect(String(t.noted[0])).toContain('kept and tried again every minute')
    // Nobody says a word: the clock is what tells it.
    t.refuses(false)
    t.later(60_000)
    t.notices.beat()
    await vi.waitFor(() => expect(t.told.join()).toContain('decide app/fix'))
    expect(t.told).toHaveLength(1)
  })

  it('keeps what waits for the next window, and forgets it once it is told', async () => {
    const before = world()
    await before.tell('decide app/fix', parked('app/fix'))
    // Closed with it still waiting: another window on the same home has it.
    const after = world(before.home)
    await after.idle()
    await vi.waitFor(() => expect(after.told.join()).toContain('decide app/fix'))
    const file = join(before.home, 'orchestrator', 'to-tell-tade.json')
    await vi.waitFor(() => expect(existsSync(file)).toBe(false))
  })
})
