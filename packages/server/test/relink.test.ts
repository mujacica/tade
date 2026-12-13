import type { NodeSession } from '@tade/protocol/serve'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { boxFor, Nodes, RELINK_MS } from '../src/nodes.ts'

// TADE-1B: a reopen asked the node to launch its agent on the socket it had
// found the box on, after `told` had taken its time assembling what the agent
// is lent — and the node had redialled in between, as it does whenever its
// link drops and every hour to renew its session. The old socket refused the
// launch as a dropped link while the node sat linked again beside it. A
// session is one socket, never the node: what is asked after a wait is asked
// of the link the node is on now.

const TASK = 'shop/fix'

/** One socket of node `d_node`: answers like a node holding the task's box until it is dropped. */
function socket(nodes: Nodes, holding: boolean) {
  const asked: string[] = []
  let ended = false
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: string, body: { box?: string }) => {
      // As serve.ts's session does once its socket has closed.
      if (ended) throw new Error('the node’s link dropped')
      asked.push(verb)
      if (verb === 'boxes')
        return {
          boxes: holding
            ? [{ box: boxFor(TASK), task: TASK, state: 'running', lanes: [], workdir: '/w' }]
            : [],
        }
      if (verb === 'start') return { box: body.box, provider: 'none', boundary: 'none' }
      return verb === 'launch' ? { lane: `${TASK}/agent` } : {}
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  let leave = () => {}
  return {
    asked,
    link: () => {
      leave = nodes.join({} as never, session)
    },
    drop: () => {
      ended = true
      leave()
    },
  }
}

const told = async () => ({ instructions: 'you work in a box' })

describe('a node that redials part-way through a reopen or a start', () => {
  it('launches a reopened agent over the link the node is on now', async () => {
    const lines: { type: string }[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    const first = socket(nodes, true)
    const second = socket(nodes, true)
    first.link()
    const where = await nodes.reopen({
      task: TASK,
      // While what the agent is lent is assembled, the node's socket closes and it links again.
      told: async () => {
        first.drop()
        second.link()
        return told()
      },
    })
    expect(where).toEqual({ node: 'd_node', box: boxFor(TASK), lane: `${TASK}/agent` })
    // Its box handed boxes.allow as it reads now, before what it is lent is assembled.
    expect(first.asked).toEqual(['boxes', 'allow'])
    expect(second.asked).toEqual(['launch'])
    expect(lines.map((line) => line.type)).toEqual(['box_reopened'])
  })

  it('waits for a node between sockets, and launches a started agent when it is back', async () => {
    const lines: { type: string }[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    const first = socket(nodes, false)
    const second = socket(nodes, false)
    first.link()
    const where = await nodes.start({
      task: TASK,
      person: null,
      harness: 'pi',
      route: 'anthropic',
      // Dropped, and linked again only after `told` is done.
      told: async () => {
        first.drop()
        setTimeout(() => second.link(), 20)
        return told()
      },
    })
    expect(where.lane).toBe(`${TASK}/agent`)
    expect(first.asked).toEqual(['boxes', 'start'])
    expect(second.asked).toEqual(['launch'])
    expect(lines.map((line) => line.type)).toEqual(['box_started'])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('says so, in words, where the node does not link again', async () => {
    vi.useFakeTimers()
    const nodes = new Nodes({ append: async () => {} })
    const first = socket(nodes, true)
    first.link()
    const reopened = nodes.reopen({
      task: TASK,
      told: async () => {
        first.drop()
        return told()
      },
    })
    const said = expect(reopened).rejects.toThrow(
      `the link to node d_node dropped and it did not link again within ${RELINK_MS / 1000}s`,
    )
    await vi.advanceTimersByTimeAsync(RELINK_MS)
    await said
    expect(first.asked).toEqual(['boxes', 'allow'])
  })
})
