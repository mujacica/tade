import { describe, expect, it } from 'vitest'
import { nodeHandler } from '../src/link.ts'
import type { NodeAgent } from '../src/node.ts'

// A steer to be read now reached a boxed agent as a plain one: `tade/1`'s
// `steer` carried no `now`, so the node steered it at the turn's next boundary.

describe('a steer asked of a node', () => {
  it('carries `now` to the lane’s agent, and a plain steer without it', async () => {
    const steered: unknown[][] = []
    const node = {
      steer: async (...args: unknown[]) => {
        steered.push(args)
      },
    } as unknown as NodeAgent
    const ask = nodeHandler(node).ask
    await ask('steer', { lane: 'a/b/agent', message: 'stop that', now: true })
    await ask('steer', { lane: 'a/b/agent', message: 'and then this' })
    expect(steered).toEqual([
      ['a/b/agent', 'stop that', { now: true }],
      ['a/b/agent', 'and then this', {}],
    ])
    await expect(ask('steer', { lane: 'a/b/agent', message: 'x', now: false })).rejects.toThrow(
      /that is not a steer/,
    )
  })

  it('carries a pause to the lane’s agent', async () => {
    const paused: string[] = []
    const node = {
      pause: async (lane: string) => void paused.push(lane),
    } as unknown as NodeAgent
    const ask = nodeHandler(node).ask
    expect(await ask('pause', { lane: 'a/b/agent' })).toEqual({ lane: 'a/b/agent' })
    expect(paused).toEqual(['a/b/agent'])
  })

  it('carries a hurry to the lane’s agent, and refuses one with words in it', async () => {
    const hurried: unknown[][] = []
    const node = {
      hurry: async (...args: unknown[]) => {
        hurried.push(args)
      },
    } as unknown as NodeAgent
    const ask = nodeHandler(node).ask
    expect(await ask('hurry', { lane: 'a/b/agent' })).toEqual({ lane: 'a/b/agent' })
    expect(hurried).toEqual([['a/b/agent']])
    await expect(ask('hurry', { lane: 'a/b/agent', message: 'x' })).rejects.toThrow()
  })
})
