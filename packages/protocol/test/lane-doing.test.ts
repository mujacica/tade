import { expect, it } from 'vitest'
import { LaneDoing } from '../src/node.ts'

// What a node tells its server a boxed agent is doing carries whether each of
// its turns got anywhere (design §12.6), which the server's Jev counts; a node
// that saw a turn only in part, or is older, says nothing of it.

const DOING = {
  task: 'shop/fix',
  run: 'r-1',
  startedAt: 1,
  turn: 'idle',
  inLane: null,
  did: [],
}

it('carries whether a turn moved, and takes a turn that does not say', () => {
  const told = LaneDoing.parse({
    ...DOING,
    ends: [
      { at: 2, status: 'ok' },
      { at: 3, status: 'ok', moved: false },
      { at: 4, status: 'error', moved: true },
    ],
  })
  expect(told.ends.map((one) => one.moved)).toEqual([undefined, false, true])
  expect(
    LaneDoing.safeParse({ ...DOING, ends: [{ at: 2, status: 'ok', moved: 'yes' }] }).success,
  ).toBe(false)
})
