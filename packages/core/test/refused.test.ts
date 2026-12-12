import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { REFUSAL_ENDS, refusalOf, refusedFrom, refusedReason } from '../src/refused.ts'

let seq = 0
function line(
  type: TadeEvent['type'],
  at: string,
  detail: Record<string, unknown> = {},
  task = 'tade/x',
): TadeEvent {
  return {
    seq: ++seq,
    ts: `2026-12-12T${at}:00.000Z`,
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

const WANTED = {
  why: 'no credential',
  what: '/anthropic',
  says: 'the anthropic route has no key on this node',
  fix: 'give this node a key for the anthropic route',
}

describe('a credential refused', () => {
  it('is a refusal of a credential only, in its own words, and knows a retry from news', () => {
    expect(refusalOf(line('egress_refused', '01:00', WANTED))).toEqual({
      says: 'the anthropic route has no key on this node',
      fix: 'give this node a key for the anthropic route',
      again: false,
    })
    expect(refusalOf(line('egress_refused', '01:00', { ...WANTED, again: true }))?.again).toBe(true)
    expect(refusalOf(line('egress_refused', '01:00', { ...WANTED, times: 4 }))?.again).toBe(true)
    // A refused tunnel, a push or a spent budget is something a box asked for, not a credential.
    expect(refusalOf(line('egress_refused', '01:00', { why: 'not on the allow-list' }))).toBeNull()
    expect(refusalOf(line('egress_refused', '01:00', { why: 'budget task' }))).toBeNull()
    expect(refusalOf(line('warning', '01:00', WANTED))).toBeNull()
    // An older line with no words still says which route.
    expect(
      refusalOf(
        line('egress_refused', '01:00', { why: 'subscription unusable', what: '/chatgpt' }),
      ),
    ).toMatchObject({
      says: 'its way out had no credential for /chatgpt',
      fix: null,
    })
    expect(refusedReason({ says: 'x', fix: null, again: false })).toBe('model calls refused: x')
  })

  it('stands until a later call goes through, a launch, a stop or the task ends — by time, never by position', () => {
    for (const end of REFUSAL_ENDS) {
      expect(refusedFrom([line('egress_refused', '01:00', WANTED), line(end, '01:05')]).size).toBe(
        0,
      )
      // A node's lines and its server's are two journals: an end read first is still earlier.
      expect(
        refusedFrom([line(end, '00:55'), line('egress_refused', '01:00', WANTED)]).get('tade/x')
          ?.says,
      ).toBe(WANTED.says)
    }
    const now = refusedFrom([
      line('box_reopened', '00:50'),
      line('egress_refused', '01:00', WANTED),
      line(
        'egress_refused',
        '01:02',
        { ...WANTED, says: 'the openai route has no key on this node' },
        'tade/y',
      ),
      line('egress_refused', '01:01', { why: 'plain http' }, 'tade/z'),
    ])
    expect([...now.keys()].sort()).toEqual(['tade/x', 'tade/y'])
    expect(now.get('tade/y')?.says).toBe('the openai route has no key on this node')
  })
})
