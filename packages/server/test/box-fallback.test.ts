import { Launch } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A route's fallback model, carried to a node's launch as the model is — and
// only where one was handed, so a node older than the field reads its launch
// strictly and is asked nothing it would refuse.

/** A node that holds nothing and launches whatever it is asked to, keeping each launch's body. */
function node(nodes: Nodes, held: string[] = []) {
  const launches: Record<string, unknown>[] = []
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: string, body: Record<string, unknown>) => {
      if (verb === 'boxes')
        return {
          boxes: held.map((task) => ({
            box: boxFor(task),
            task,
            state: 'running',
            workdir: '/work',
            lanes: [],
          })),
        }
      if (verb === 'start') return { box: body.box, provider: 'none', boundary: 'none' }
      if (verb === 'launch') {
        launches.push(body)
        return { lane: `${String(body.lane)}` }
      }
      return {}
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  return launches
}

const told = async () => ({ instructions: 'you work in a box' })

describe('the fallback a boxed launch carries', () => {
  it('goes with the start’s launch where one was handed, and not at all where none was', async () => {
    const nodes = new Nodes({ append: async () => undefined })
    const launches = node(nodes)
    const base = { person: null, harness: 'durable', route: 'anthropic', told } as const
    await nodes.start({ ...base, task: 'shop/one', model: 'faux/opus', fallback: 'faux/haiku' })
    await nodes.start({ ...base, task: 'shop/two', model: 'faux/opus' })
    expect(launches.map((launch) => launch.fallback)).toEqual(['faux/haiku', undefined])
    expect('fallback' in (launches[1] ?? {})).toBe(false)
    // Each is a launch a node reads as one.
    for (const launch of launches) expect(Launch.safeParse(launch).success).toBe(true)
  })

  it('goes with a reopen’s launch the same way', async () => {
    const nodes = new Nodes({ append: async () => undefined })
    const launches = node(nodes, ['shop/one', 'shop/two'])
    await nodes.reopen({
      task: 'shop/one',
      person: null,
      model: 'faux/opus',
      fallback: 'faux/haiku',
    })
    await nodes.reopen({ task: 'shop/two', person: null, model: 'faux/opus' })
    expect(launches.map((launch) => launch.fallback)).toEqual(['faux/haiku', undefined])
    expect('fallback' in (launches[1] ?? {})).toBe(false)
    for (const launch of launches) expect(Launch.safeParse(launch).success).toBe(true)
  })
})
