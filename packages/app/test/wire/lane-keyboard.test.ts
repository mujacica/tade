import type { LaneId } from '@tade/core'
import { LaneClosedError, LaneNotFoundError } from '@tade/drivers-core'
import { describe, expect, it } from 'vitest'
import { LaneKeyboard } from '../../src/wire/lane-keyboard.ts'

describe('telling the lanes which of them has the keyboard', () => {
  it('tells a lane when it gains the keyboard and when it loses it, and nothing in between', () => {
    const told: string[] = []
    const keyboard = new LaneKeyboard(
      {
        keyboard: async (lane: LaneId, has: boolean) => {
          told.push(`${lane} ${has ? 'in' : 'out'}`)
        },
      },
      () => {},
    )
    keyboard.now(null)
    keyboard.now('a/agent')
    keyboard.now('a/agent')
    keyboard.now('b/agent')
    keyboard.now(null)
    expect(told).toEqual(['a/agent in', 'a/agent out', 'b/agent in', 'b/agent out'])
  })

  it('says nothing of a lane that went away before it was told, and says any other failure', async () => {
    const said: unknown[] = []
    const failing = (err: Error) =>
      new LaneKeyboard({ keyboard: () => Promise.reject(err) }, (one) => said.push(one))
    failing(new LaneNotFoundError('a/agent (exited)')).now('a/agent')
    failing(new LaneClosedError('a/agent')).now('a/agent')
    failing(new Error('tmux went away')).now('a/agent')
    await new Promise((done) => setImmediate(done))
    expect(said.map((err) => (err as Error).message)).toEqual(['tmux went away'])
  })
})
