import { boxStep } from '@tade/core'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A box the journal still calls up (`box_started`, nothing since) but no node
// holds any more was taken up by every Tade opening on the server
// (`Agents.reopenBoxes`), said missing, and left up — so said missing again on
// the next restart, and every one after, since nothing wrote it stopped.

const TASK = 'shop/fix'

/** A node that answers `boxes` with what `boxes` says, and refuses anything else. */
function node(boxes: () => Promise<unknown>): NodeSession {
  return {
    device: 'd_node',
    ask: (async (verb: string) => {
      if (verb === 'boxes') return boxes()
      throw new Error(`asked ${verb}`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
}

describe('coming back to a box no node holds', () => {
  it('writes it stopped as the person’s, so the next Tade to open does not take it up again', async () => {
    const lines: Array<{ type: string; task?: string; for?: string; detail?: unknown }> = []
    const nodes = new Nodes({ append: async (input) => lines.push(input as never) })
    nodes.join(
      {} as never,
      node(async () => ({ boxes: [] })),
    )
    await expect(nodes.reopen({ task: TASK, person: 'ann' })).rejects.toThrow(
      `no node holds ${TASK}'s box`,
    )
    expect(lines).toEqual([
      {
        type: 'box_stopped',
        task: TASK,
        actor: 'system',
        for: 'ann',
        detail: { box: boxFor(TASK), why: 'no node holds its box' },
      },
    ])
    const up = new Set([TASK])
    boxStep(up, { ...lines[0], seq: 2, ts: '2026-12-13T00:00:00Z' } as never)
    expect(up.has(TASK)).toBe(false)
  })

  it('writes nothing where no node is linked to look', async () => {
    const lines: unknown[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    await expect(nodes.reopen({ task: TASK })).rejects.toThrow(`no node holds ${TASK}'s box`)
    expect(lines).toEqual([])
  })

  it('writes nothing where a node could not say what it holds', async () => {
    const lines: unknown[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    nodes.join(
      {} as never,
      node(async () => {
        throw new Error('timed out')
      }),
    )
    await expect(nodes.reopen({ task: TASK })).rejects.toThrow('timed out')
    expect(lines).toEqual([])
  })
})
