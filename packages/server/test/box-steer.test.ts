import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A steer to be read now reached a boxed agent's node as a plain one: `now`
// was dropped on the way to `tade/1`'s `steer`.

const TASK = 'shop/fix'

function holding(nodes: Nodes) {
  const asked: Array<{ verb: string; body: unknown }> = []
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: string, body: unknown) => {
      asked.push({ verb, body })
      if (verb === 'boxes')
        return {
          boxes: [
            {
              box: boxFor(TASK),
              task: TASK,
              state: 'running',
              lanes: [{ lane: `${TASK}/agent`, alive: true }],
              workdir: '/w',
            },
          ],
        }
      if (verb === 'steer' || verb === 'hurry') return { lane: `${TASK}/agent` }
      throw new Error(`asked ${verb}, which a steer never asks`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  return asked
}

describe('a boxed agent’s steer', () => {
  it('carries `now` to the node that holds it, and a plain steer without it', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const asked = holding(nodes)
    await nodes.steer(TASK, 'stop that', { now: true })
    await nodes.steer(TASK, 'and then this')
    expect(asked.filter((one) => one.verb === 'steer')).toEqual([
      { verb: 'steer', body: { lane: `${TASK}/agent`, message: 'stop that', now: true } },
      { verb: 'steer', body: { lane: `${TASK}/agent`, message: 'and then this' } },
    ])
  })

  it('carries a hurry to the node that holds it', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const asked = holding(nodes)
    await nodes.hurry(TASK)
    expect(asked.filter((one) => one.verb === 'hurry')).toEqual([
      { verb: 'hurry', body: { lane: `${TASK}/agent` } },
    ])
  })
})
