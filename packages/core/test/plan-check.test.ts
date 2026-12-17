import { describe, expect, it } from 'vitest'
import type { EventType, TadeEvent } from '../src/events.ts'
import { planCheckSaid, planCheckScore } from '../src/plan-check.ts'

const T = 1_800_000_000_000
let seq = 0
const line = (
  type: EventType,
  task: string | null,
  detail: Record<string, unknown>,
): TadeEvent => ({
  seq: ++seq,
  ts: new Date(T + seq * 1000).toISOString(),
  type,
  urgency: 'routine',
  task,
  lane: null,
  run: null,
  detail,
})

const checked = (
  read: [string, string][],
  pairs: { first: string; second: string; concerns: Record<string, number> }[],
) => line('plan_checked', null, { project: 'shop', act: 'plan', pairs, read })

describe('what a plan reading turned into', () => {
  it('counts a flag that collided with nobody choosing it apart from one somebody made wait', () => {
    const score = planCheckScore([
      checked(
        [
          ['shop/a', 'shop/b'],
          ['shop/a', 'shop/c'],
          ['shop/b', 'shop/c'],
        ],
        [
          { first: 'shop/a', second: 'shop/b', concerns: { same_files: 0.9 } },
          { first: 'shop/a', second: 'shop/c', concerns: { same_files: 0.8, b_needs_a: 0.7 } },
        ],
      ),
      // a and b later collided: a conflict forecast named both.
      line('conflict_forecast', null, { project: 'shop', tasks: ['shop/b', 'shop/a'], files: [] }),
      // c was made to wait on a: the advice may have caused that, so it is not a hit.
      line('queue_changed', 'shop/c', {
        change: 'after',
        by: 'orchestrator',
        after: [{ task: 'shop/a', why: 'same file' }],
      }),
    ])
    expect(score.readings).toBe(1)
    expect(score.pairs).toBe(3)
    expect(score.questions.same_files).toEqual({ flagged: 2, collided: 1, waited: 1 })
    expect(score.questions.b_needs_a).toEqual({ flagged: 1, collided: 0, waited: 1 })
    expect(score.missed).toBe(0)
  })

  it('counts a pair it read and did not flag that collided anyway as a miss', () => {
    const score = planCheckScore([
      checked([['shop/x', 'shop/y']], []),
      // y was held because the code moved under it while x was at work.
      line('queue_held', 'shop/y', {
        because: 'src/a.ts moved',
        changed: ['src/a.ts'],
        by: ['shop/x'],
      }),
    ])
    expect(score.missed).toBe(1)
    expect(planCheckSaid(score)).toMatch(/1 unflagged pair\(s\) collided anyway/)
  })

  it('ignores what happened to pairs nobody read, and a conflict that has gone', () => {
    const score = planCheckScore([
      checked(
        [['shop/a', 'shop/b']],
        [{ first: 'shop/a', second: 'shop/b', concerns: { same_behaviour: 0.9 } }],
      ),
      line('conflict_forecast', null, { tasks: ['shop/a', 'shop/b'], gone: true }),
      line('conflict_forecast', null, { tasks: ['shop/q', 'shop/r'] }),
    ])
    expect(score.questions.same_behaviour).toEqual({ flagged: 1, collided: 0, waited: 0 })
    expect(score.missed).toBe(0)
  })

  it('says nothing before there is anything to say, and counts rather than rates', () => {
    expect(planCheckSaid(planCheckScore([]))).toBeNull()
    expect(planCheckSaid(planCheckScore([checked([['shop/a', 'shop/b']], [])]))).toBeNull()
    const said = planCheckSaid(
      planCheckScore([
        checked(
          [['shop/a', 'shop/b']],
          [{ first: 'shop/a', second: 'shop/b', concerns: { same_files: 0.9 } }],
        ),
      ]),
    )
    expect(said).toBe('Its record over 1 pair(s) read: same_files flagged 1, 0 later collided.')
    expect(said).not.toMatch(/%/)
  })
})
