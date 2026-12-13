import { BoxStart } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { Nodes } from '../src/nodes.ts'

// `boxes.allow`, as the master sends it: what every box on the server may
// tunnel to beside its route's own, carried in the start — and only where the
// list has something in it, because a node older than the field reads its
// start strictly and would refuse one that carried it.

/** A node that holds nothing and starts whatever it is asked to, keeping each start's body. */
function node(nodes: Nodes) {
  const starts: Record<string, unknown>[] = []
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: string, body: Record<string, unknown>) => {
      if (verb === 'boxes') return { boxes: [] }
      if (verb === 'start') {
        starts.push(body)
        return { box: body.box, provider: 'none', boundary: 'none' }
      }
      return verb === 'launch' ? { lane: `${String(body.lane)}` } : {}
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  return starts
}

const told = async () => ({ instructions: 'you work in a box' })

describe('what a box may reach beside its route', () => {
  it('goes with its start where the server lists something, and not at all where it lists nothing', async () => {
    const nodes = new Nodes({ append: async () => undefined })
    const starts = node(nodes)
    const base = { person: null, harness: 'claude-code', route: 'subscription', told } as const
    await nodes.start({
      ...base,
      task: 'shop/listed',
      allow: ['github.com:443', 'registry.npmjs.org:443'],
    })
    await nodes.start({ ...base, task: 'shop/empty', allow: [] })
    await nodes.start({ ...base, task: 'shop/unsaid' })
    expect(starts.map((start) => start.allow)).toEqual([
      ['github.com:443', 'registry.npmjs.org:443'],
      undefined,
      undefined,
    ])
    expect(starts.slice(1).every((start) => !('allow' in start))).toBe(true)
    // Each is a start a node reads as one.
    for (const start of starts) expect(BoxStart.safeParse(start).success).toBe(true)
  })

  it('is read at the node as a host name and a port, and nothing a proxy could take for more', () => {
    const start = { box: 'b-1', task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' }
    expect(BoxStart.safeParse({ ...start, allow: ['github.com:443'] }).success).toBe(true)
    for (const wrong of ['github.com', '*.github.com:443', 'GitHub.com:443', '10.0.0.1:443'])
      expect(BoxStart.safeParse({ ...start, allow: [wrong] }).success, wrong).toBe(false)
  })
})
