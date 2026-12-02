import { describe, expect, it } from 'vitest'
import { queuePaused, type TadeEvent, wholeQueue } from '../src/index.ts'

// Who paused a project's whole queue and when, beside the rule that says
// whether one holds: the two read one line and may never disagree.

let seq = 0
const line = (detail: Record<string, unknown>, over: Partial<TadeEvent> = {}): TadeEvent => ({
  seq: ++seq,
  ts: `2026-12-02T10:00:${String(seq).padStart(2, '0')}.000Z`,
  type: 'queue_changed',
  urgency: 'notable',
  task: null,
  lane: null,
  run: null,
  detail,
  ...over,
})

describe('a project’s whole queue', () => {
  it('says who paused it and when, and nothing once it runs again', () => {
    const events = [line({ change: 'pause', by: 'you', all: true, project: 'app' })]
    expect(wholeQueue(events, 'app')).toEqual({
      paused: { by: 'you', at: events[0]?.ts, everywhere: false },
      changes: 1,
    })
    expect(wholeQueue(events, 'other')).toEqual({ paused: null, changes: 0 })
    events.push(line({ change: 'resume', by: 'device 00aa', all: true, project: 'app' }))
    expect(wholeQueue(events, 'app')).toEqual({ paused: null, changes: 2 })
  })

  it('says a pause of every project is one', () => {
    const events = [line({ change: 'pause', by: 'orchestrator', all: true })]
    expect(wholeQueue(events, 'app').paused).toMatchObject({ by: 'orchestrator', everywhere: true })
  })

  it('reads nothing of one piece’s pause, an order, or another machine’s line', () => {
    const events = [
      line({ change: 'pause', by: 'you' }, { task: 'app/fix' }),
      line({ change: 'order', by: 'you', order: ['app/fix'] }),
      { ...line({ change: 'pause', by: 'you', all: true, project: 'app' }), machine: 'vps' },
    ] as TadeEvent[]
    expect(wholeQueue(events, 'app')).toEqual({ paused: null, changes: 0 })
  })

  it('agrees with the queue’s own rule after every line', () => {
    const events: TadeEvent[] = []
    for (const [change, project] of [
      ['pause', 'app'],
      ['pause', undefined],
      ['resume', 'app'],
      ['pause', 'other'],
      ['resume', undefined],
    ] as const) {
      events.push(line({ change, by: 'you', all: true, ...(project ? { project } : {}) }))
      for (const name of ['app', 'other'])
        expect(wholeQueue(events, name).paused !== null).toBe(queuePaused(events, name))
    }
  })
})
