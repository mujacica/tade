import { describe, expect, it } from 'vitest'
import {
  ARRIVAL_MS,
  type InboxAttention,
  type InboxAttentionLevel,
  inboxAttention,
  inboxPulseAt,
  PULSE_BEAT_MS,
  REMIND_MS,
  REMINDER_MS,
} from '../src/inbox-attention.ts'
import type { Waiting } from '../src/waiting.ts'

// When the Inbox asks for your eye: a pulse when something starts waiting on
// you, a softer one while it goes unseen, a ring only for an arrival — and
// nothing for the orchestrator's, for what you have seen, or while you look.

const item = (key: string, over: Partial<Waiting> = {}): Waiting => ({
  key,
  rev: 'r',
  kind: 'asked',
  group: 'asks',
  owner: 'person',
  project: 'checkout',
  task: 'checkout/x',
  since: 0,
  says: 'which?',
  options: [],
  recommended: null,
  asked: null,
  seen: false,
  ...over,
})

/** Steps one after another from a first look, at the times given. */
function run(
  steps: { at: number; items: Waiting[]; looking?: boolean; level?: InboxAttentionLevel }[],
) {
  let state: InboxAttention | null = null
  return steps.map((one) => {
    const step = inboxAttention(state, {
      items: one.items,
      now: one.at,
      looking: one.looking ?? false,
      level: one.level ?? 'full',
    })
    state = step.next
    return { ...step, pulse: inboxPulseAt(state, one.at) }
  })
}

describe('an arrival', () => {
  it('is never the first look: opening a surface learns what is already there', () => {
    const [first] = run([{ at: 1_000, items: [item('a')] }])
    expect(first?.ring).toEqual([])
    expect(first?.pulse).toBeNull()
  })

  it('pulses and rings once when something starts waiting on you, then settles', () => {
    const a = item('a')
    const [, arrived, later, settled] = run([
      { at: 0, items: [] },
      { at: 1_000, items: [a] },
      { at: 1_000 + PULSE_BEAT_MS, items: [a] },
      { at: 1_000 + ARRIVAL_MS, items: [a] },
    ])
    expect(arrived?.ring).toEqual([a])
    expect(arrived?.pulse).toEqual({ kind: 'arrival', bright: true })
    // The same item at the next step is not news again.
    expect(later?.ring).toEqual([])
    expect(later?.pulse).toEqual({ kind: 'arrival', bright: false })
    expect(settled?.pulse).toBeNull()
  })

  it('is an item changed under the same key too: a new revision is unseen again', () => {
    const [, again] = run([
      { at: 0, items: [item('a', { rev: '1' })] },
      { at: 500, items: [item('a', { rev: '2' })] },
    ])
    expect(again?.ring.map((one) => one.rev)).toEqual(['2'])
  })

  it('is nothing for what waits on the orchestrator, or what you have seen', () => {
    const [, tades, seen] = run([
      { at: 0, items: [] },
      { at: 500, items: [item('a', { owner: 'orchestrator', group: 'tade' })] },
      { at: 1_000, items: [item('b', { seen: true })] },
    ])
    expect(tades?.ring).toEqual([])
    expect(tades?.pulse).toBeNull()
    expect(seen?.ring).toEqual([])
    expect(seen?.pulse).toBeNull()
  })

  it('is said once it is the orchestrator passing it on to you', () => {
    const [, , passed] = run([
      { at: 0, items: [] },
      { at: 500, items: [item('a', { owner: 'orchestrator', group: 'tade' })] },
      { at: 1_000, items: [item('a', { rev: 'r:person' })] },
    ])
    expect(passed?.ring.map((one) => one.key)).toEqual(['a'])
  })
})

describe('the levels', () => {
  it('quiet pulses and never rings; off does neither', () => {
    const a = item('a')
    const [, quiet] = run([
      { at: 0, items: [], level: 'quiet' },
      { at: 500, items: [a], level: 'quiet' },
    ])
    expect(quiet?.ring).toEqual([])
    expect(quiet?.pulse?.kind).toBe('arrival')
    const [, off] = run([
      { at: 0, items: [], level: 'off' },
      { at: 500, items: [a], level: 'off' },
    ])
    expect(off?.ring).toEqual([])
    expect(off?.pulse).toBeNull()
  })
})

describe('looking at the Inbox', () => {
  it('neither pulses nor rings, and what arrived while you looked is not news after', () => {
    const a = item('a')
    const [, looked, after] = run([
      { at: 0, items: [] },
      { at: 500, items: [a], looking: true },
      { at: 1_000, items: [a] },
    ])
    expect(looked?.ring).toEqual([])
    expect(looked?.pulse).toBeNull()
    expect(after?.ring).toEqual([])
    expect(after?.pulse).toBeNull()
  })

  it('stops a pulse going on', () => {
    const a = item('a')
    const [, arrived, looked] = run([
      { at: 0, items: [] },
      { at: 500, items: [a] },
      { at: 1_000, items: [a], looking: true },
    ])
    expect(arrived?.pulse).not.toBeNull()
    expect(looked?.pulse).toBeNull()
  })
})

describe('a reminder', () => {
  it('pulses softly every few minutes something waits unseen, and never rings', () => {
    const a = item('a')
    const steps = run([
      { at: 0, items: [] },
      { at: 1_000, items: [a] },
      { at: 1_000 + REMIND_MS - 1, items: [a] },
      { at: 1_000 + REMIND_MS, items: [a] },
      { at: 1_000 + REMIND_MS + REMINDER_MS, items: [a] },
      { at: 1_000 + 2 * REMIND_MS, items: [a] },
    ])
    expect(steps[2]?.pulse).toBeNull()
    expect(steps[3]?.pulse).toEqual({ kind: 'reminder', bright: true })
    expect(steps[3]?.ring).toEqual([])
    expect(steps[4]?.pulse).toBeNull()
    expect(steps[5]?.pulse?.kind).toBe('reminder')
  })

  it('is owed for what the first look found unseen', () => {
    const a = item('a')
    const [, quiet, reminded] = run([
      { at: 0, items: [a] },
      { at: REMIND_MS - 1, items: [a] },
      { at: REMIND_MS, items: [a] },
    ])
    expect(quiet?.pulse).toBeNull()
    expect(reminded?.pulse?.kind).toBe('reminder')
  })

  it('starts its clock again once you have looked, and stops once it is seen', () => {
    const a = item('a')
    const steps = run([
      { at: 0, items: [a] },
      { at: REMIND_MS - 10, items: [a], looking: true },
      { at: REMIND_MS, items: [a] },
      { at: 2 * REMIND_MS, items: [item('a', { seen: true })] },
    ])
    expect(steps[2]?.pulse).toBeNull()
    expect(steps[3]?.pulse).toBeNull()
  })
})

describe('the pulse', () => {
  it('beats bright then dim and is gone once run its course', () => {
    const state: InboxAttention = { known: [], since: 0, pulse: { kind: 'arrival', at: 100 } }
    expect(inboxPulseAt(state, 99)).toBeNull()
    expect(inboxPulseAt(state, 100)?.bright).toBe(true)
    expect(inboxPulseAt(state, 100 + PULSE_BEAT_MS)?.bright).toBe(false)
    expect(inboxPulseAt(state, 100 + ARRIVAL_MS)).toBeNull()
    expect(inboxPulseAt(null, 100)).toBeNull()
  })
})
