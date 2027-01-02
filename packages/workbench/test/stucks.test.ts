import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { Stucks } from '../src/stucks.ts'

// Where each agent stands, asked at every look of every task there ever was: worked out again only
// for a task a line was written about.

const line = (seq: number, task: string, type: TadeEvent['type'], detail = {}): TadeEvent => ({
  seq,
  ts: new Date(Date.UTC(2027, 0, 2) + seq * 1_000).toISOString(),
  type,
  urgency: 'routine',
  task,
  lane: null,
  run: null,
  detail,
})

describe('where each agent stands', () => {
  it('is worked out once, and again only for the task a line is about', () => {
    const stucks = new Stucks()
    stucks.take(line(1, 'app/a', 'turn_started'))
    stucks.take(line(2, 'app/b', 'turn_started'))
    const [a, b] = [stucks.of('app/a'), stucks.of('app/b')]
    expect(stucks.of('app/a')).toBe(a)
    stucks.take(line(3, 'app/b', 'turn_done'))
    expect(stucks.of('app/a')).toBe(a)
    expect(stucks.of('app/b')).not.toBe(b)
  })

  it('takes a line once, and one that comes late where it belongs', () => {
    const inOrder = new Stucks()
    const late = new Stucks()
    const lines = [1, 2, 3, 4].map((seq) => line(seq, 'app/a', seq % 2 ? 'turn_started' : 'usage'))
    for (const one of lines) inOrder.take(one)
    for (const at of [0, 2, 3, 1, 1, 3]) late.take(lines[at] as TadeEvent)
    expect(late.of('app/a')).toEqual(inOrder.of('app/a'))
  })
})
