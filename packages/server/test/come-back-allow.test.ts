import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A start is what hands a box the server's `boxes.allow`, and a server that
// restarted while its agents worked takes each one up as it is, with no start:
// on ipax five boxes kept the list of their first start (none) through every
// restart since, and a host the person listed was refused in all of them.
// Coming back to a box hands it the list as it reads now, and a node that
// will not take it (one older than the verb) leaves the agent working and the
// box with what it had, and that is said.

const TASK = 'shop/fix'

/** A node holding the task's box, its agent working, answering `allow` as `allow` says. */
function holding(nodes: Nodes, allow: (body: unknown) => unknown) {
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
      if (verb === 'allow') return allow(body)
      throw new Error(`asked ${verb}, which a box whose agent works on is never asked`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  return asked
}

describe('a box come back to while its agent works on', () => {
  it('is handed boxes.allow as it reads now, on a start and on a reopen alike', async () => {
    const lines: Array<{ type: string }> = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    const asked = holding(nodes, (body) => ({ box: (body as { box: string }).box }))
    const where = await nodes.start({
      task: TASK,
      person: null,
      harness: 'pi',
      route: 'anthropic',
      allow: ['github.com:443'],
    })
    expect(where).toEqual({ node: 'd_node', box: boxFor(TASK), lane: `${TASK}/agent` })
    await nodes.reopen({ task: TASK })
    expect(asked.filter((one) => one.verb === 'allow')).toEqual([
      { verb: 'allow', body: { box: boxFor(TASK), allow: ['github.com:443'] } },
      // None said is none allowed, as a start with no list hands a box: a host taken off is taken off.
      { verb: 'allow', body: { box: boxFor(TASK), allow: [] } },
    ])
    expect(lines.map((line) => line.type)).toEqual(['box_reopened', 'box_reopened'])
  })

  it('works on with the list it had where its node will not take one, and says so', async () => {
    const lines: Array<{ type: string; detail?: Record<string, unknown> }> = []
    const nodes = new Nodes({ append: async (input) => lines.push(input) })
    holding(nodes, () => {
      throw new Error('that is not a allow: its body is wrong')
    })
    const where = await nodes.reopen({ task: TASK, allow: ['github.com:443'] })
    expect(where.lane).toBe(`${TASK}/agent`)
    expect(lines.map((line) => line.type)).toEqual(['warning', 'box_reopened'])
    expect(lines[0]?.detail?.message).toBe(
      `${boxFor(TASK)} on d_node could not be handed boxes.allow as it reads now, and keeps the list it had: that is not a allow: its body is wrong`,
    )
  })
})
