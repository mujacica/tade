import {
  ARRIVAL_MS as CORE_ARRIVAL,
  PULSE_BEAT_MS as CORE_BEAT,
  INBOX_ATTENTION as CORE_LEVELS,
  REMIND_MS as CORE_REMIND,
  REMINDER_MS as CORE_REMINDER,
  inboxPulseAt as corePulse,
  inboxAttention as coreStep,
  type InboxAttention,
  type InboxAttentionLevel,
  type InboxAttentionStep,
  type Waiting,
} from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import {
  ARRIVAL_MS,
  INBOX_ATTENTION,
  inboxAttention,
  inboxPulseAt,
  PULSE_BEAT_MS,
  REMIND_MS,
  REMINDER_MS,
} from '../src/assets/inbox-attention.js'

// The browser's copy of `@tade/core`'s `inboxAttention` (no `.ts` may be an
// asset) answers every step as the original does, so the window, the away
// view and the Server desk call for the eye at the same moments.

const item = (key: string, over: Partial<Waiting> = {}): Waiting => ({
  key,
  rev: 'r',
  kind: 'asked',
  group: 'asks',
  owner: 'person',
  project: 'p',
  task: 'p/x',
  since: 0,
  says: 'which?',
  options: [],
  recommended: null,
  asked: null,
  seen: false,
  ...over,
})

type Step = { at: number; items: Waiting[]; looking?: boolean; level?: InboxAttentionLevel }

const SEQUENCES: Step[][] = [
  [
    { at: 0, items: [] },
    { at: 1_000, items: [item('a')] },
    { at: 1_000 + PULSE_BEAT_MS, items: [item('a')] },
    { at: 1_000 + CORE_REMIND, items: [item('a')] },
    { at: 2_000 + CORE_REMIND, items: [item('a', { rev: 'r2' }), item('b')] },
    { at: 3_000 + CORE_REMIND, items: [item('a', { rev: 'r2' }), item('b')], looking: true },
    { at: 4_000 + 2 * CORE_REMIND, items: [item('a', { seen: true })] },
  ],
  [
    { at: 0, items: [item('a')], level: 'quiet' },
    { at: 10, items: [item('a'), item('o', { owner: 'orchestrator' })], level: 'quiet' },
    { at: 20, items: [item('a'), item('b')], level: 'quiet' },
    { at: 30, items: [item('a'), item('b'), item('c')], level: 'off' },
    { at: CORE_REMIND + 30, items: [item('a')], level: 'full' },
  ],
]

describe('the browser’s copy of the attention step', () => {
  it('has the same levels and timings', () => {
    expect(INBOX_ATTENTION).toEqual([...CORE_LEVELS])
    expect([ARRIVAL_MS, REMINDER_MS, REMIND_MS, PULSE_BEAT_MS]).toEqual([
      CORE_ARRIVAL,
      CORE_REMINDER,
      CORE_REMIND,
      CORE_BEAT,
    ])
  })

  it('answers every step as core does', () => {
    for (const steps of SEQUENCES) {
      let core: InboxAttention | null = null
      let copy: InboxAttention | null = null
      for (const one of steps) {
        const input = {
          items: one.items,
          now: one.at,
          looking: one.looking ?? false,
          level: one.level ?? ('full' as const),
        }
        const a: InboxAttentionStep = coreStep(core, input)
        const b: InboxAttentionStep = inboxAttention(copy, input)
        expect(b).toEqual(a)
        core = a.next
        copy = b.next
        for (const later of [0, PULSE_BEAT_MS, CORE_REMINDER, CORE_ARRIVAL])
          expect(inboxPulseAt(copy, one.at + later)).toEqual(corePulse(core, one.at + later))
      }
    }
  })
})
