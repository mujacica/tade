import { describe, expect, it } from 'vitest'
import type { EventType, TadeEvent } from '../src/events.ts'
import {
  PERSONA_RECORD_LEAST,
  personaProposalsIn,
  personaRecord,
  personasWorthAnother,
} from '../src/persona-proposals.ts'
import { answeredFrom, PERSONA_KEY, waitingCounts, waitingItems } from '../src/waiting.ts'

// Personas proposed from how past tasks ran: counted from the journal, put in
// the Inbox with Tade, decided by the orchestrator with a sentence, and the
// person asked only when it passes one on.

const T0 = Date.parse('2026-12-16T09:00:00Z')
let seq = 0
function event(
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
  minute = 0,
): TadeEvent {
  seq++
  return {
    seq,
    ts: new Date(T0 + minute * 60_000).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

/** `count` tasks made with a persona, `retold` of them retold, `done` finished. */
function tasks(persona: string, count: number, retold: number, done: number): TadeEvent[] {
  return Array.from({ length: count }, (_, at) => {
    const task = `shop/${persona || 'none'}-${at}`
    return [
      event('task_created', task, persona ? { persona } : {}),
      ...(at < retold
        ? [event('queue_changed', task, { change: 'retell', retold: ['prompt'] })]
        : []),
      ...(at < retold
        ? [event('queue_changed', task, { change: 'retell', retold: ['prompt'] })]
        : []),
      ...(at < done ? [event('task_done', task, { by: 'agent' })] : []),
    ]
  }).flat()
}

describe('how a persona’s tasks went', () => {
  it('counts each task once however often it was retold, and keeps no persona apart', () => {
    const record = personaRecord([...tasks('follow-up', 4, 2, 3), ...tasks('', 2, 1, 2)])
    expect(record.get('follow-up')).toEqual({ tasks: 4, done: 3, retold: 2, leftovers: 0 })
    expect(record.get('')).toEqual({ tasks: 2, done: 2, retold: 1, leftovers: 0 })
  })

  it('reads only tasks made since the month it is asked about', () => {
    const record = personaRecord(tasks('researcher', 3, 0, 3), T0 + 60_000)
    expect(record.get('researcher')).toBeUndefined()
  })

  it('says a persona is worth another look only past enough tasks and enough retells', () => {
    const many = PERSONA_RECORD_LEAST
    const record = personaRecord([
      ...tasks('follow-up', many, Math.ceil(many * 0.2), many),
      ...tasks('implementer', many, 1, many),
      ...tasks('researcher', 5, 5, 0),
    ])
    const worth = personasWorthAnother(record, [])
    expect(worth.map((one) => one.name)).toEqual(['follow-up'])
    expect(worth[0]?.said).toMatch(/4 of its 20 tasks had their prompt retold/)
  })

  it('leaves one alone while a proposal for it waits', () => {
    const record = personaRecord(tasks('follow-up', 20, 10, 20))
    const waiting = personaProposalsIn([
      event('persona_proposed', null, { name: 'follow-up', title: 'Follow-up', why: 'x' }),
    ])
    expect(personasWorthAnother(record, waiting)).toEqual([])
  })
})

describe('a proposed persona in the Inbox', () => {
  const proposed = event('persona_proposed', null, {
    name: 'follow-up',
    title: 'Follow-up',
    why: 'a fifth of its briefs were rewritten',
    replaces: true,
    by: 'orchestrator',
  })

  it('waits with Tade, never on the person, until the orchestrator decides it', () => {
    const items = waitingItems({ tasks: [], personas: personaProposalsIn([proposed]), now: T0 })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      key: `${PERSONA_KEY}follow-up`,
      kind: 'proposal',
      owner: 'orchestrator',
      group: 'tade',
      task: null,
    })
    expect(items[0]?.says).toMatch(/^persona Follow-up: a fifth of its briefs were rewritten/)
    expect(waitingCounts(items).total).toBe(0)
  })

  it('leaves once decided, and the trace says who decided it and why', () => {
    const decided = event(
      'persona_decided',
      null,
      { name: 'follow-up', decision: 'use', because: 'fewer rewrites', by: 'orchestrator' },
      5,
    )
    const lines = [proposed, decided]
    expect(waitingItems({ tasks: [], personas: personaProposalsIn(lines), now: T0 })).toEqual([])
    expect(answeredFrom(lines)[0]).toMatchObject({
      key: `${PERSONA_KEY}follow-up`,
      answer: 'use: fewer rewrites',
      by: 'orchestrator',
    })
  })

  it('is the person’s once the orchestrator passes it on with a question', () => {
    const asked = {
      id: 'q1',
      question: 'Use the new follow-up persona?',
      options: ['Use it', 'Leave'],
      recommended: 0,
      by: 'orchestrator' as const,
      to: 'person' as const,
      about: `${PERSONA_KEY}follow-up`,
      task: null,
      why: null,
      at: T0,
      answered: null,
    }
    const items = waitingItems({
      tasks: [],
      personas: personaProposalsIn([proposed]),
      asked: [asked],
      now: T0,
    })
    expect(items[0]?.owner).toBe('person')
    expect(waitingCounts(items).total).toBe(1)
  })
})
