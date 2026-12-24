import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A box's budget was fixed when it started (`BoxStart.budgetUsd`), so the
// "+$10" of design §12.4 had nothing to ask: a running agent that spent its
// budget could only be started again. `budget` hands its node the new one.

const TASK = 'shop/fix'

/** A node holding the task's box, answering `budget` as `budget` says. */
function holding(nodes: Nodes, budget: (body: unknown) => unknown) {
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
      if (verb === 'budget' || verb === 'calls') return budget(body)
      throw new Error(`asked ${verb}, which raising a budget never asks`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  return asked
}

describe('a running box’s budget', () => {
  it('is handed to the node that holds it', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const asked = holding(nodes, (body) => body)
    await nodes.budget(TASK, 20)
    expect(asked.filter((one) => one.verb === 'budget')).toEqual([
      { verb: 'budget', body: { box: boxFor(TASK), budgetUsd: 20 } },
    ])
  })

  it('throws where no node holds the box, or the node will not take it', async () => {
    const none = new Nodes({ append: async () => {} })
    await expect(none.budget(TASK, 20)).rejects.toThrow(
      `no node holds ${TASK}'s box, so its budget cannot be changed`,
    )
    const old = new Nodes({ append: async () => {} })
    holding(old, () => {
      throw new Error('unknown verb budget')
    })
    await expect(old.budget(TASK, 20)).rejects.toThrow('unknown verb budget')
  })
})

describe('a running box’s call cap', () => {
  it('is handed to the node that holds it, and refused where none does', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const asked = holding(nodes, (body) => body)
    await nodes.calls(TASK, 800)
    expect(asked.filter((one) => one.verb === 'calls')).toEqual([
      { verb: 'calls', body: { box: boxFor(TASK), calls: 800 } },
    ])
    await expect(new Nodes({ append: async () => {} }).calls(TASK, 800)).rejects.toThrow(
      `no node holds ${TASK}'s box, so its call cap cannot be changed`,
    )
  })
})
