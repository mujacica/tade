import { NODE_BODIES, type NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes } from '../src/nodes.ts'

// A line run in a task's box (`Nodes.run`), stopped from the server: what is
// asked of the node, and what is said where the node cannot be asked to stop
// it. The stop itself, over a real link into a real box, is the node's
// `link.test.ts`.

/** A node holding shop/fix's box, whose `run` answers only once it is stopped, and whose `run-stop` does as told. */
function node(stop: 'answers' | 'fails') {
  const asked: { verb: string; body: Record<string, unknown> }[] = []
  let ended: (() => void) | null = null
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: NodeVerb, body: Record<string, unknown>) => {
      const read = NODE_BODIES[verb].safeParse(body)
      if (!read.success) throw new Error(`that is not a ${verb}: ${read.error.issues[0]?.message}`)
      asked.push({ verb, body })
      if (verb === 'boxes') {
        return {
          boxes: [{ box: boxFor('shop/fix'), task: 'shop/fix', state: 'running', lanes: [] }],
        }
      }
      if (verb === 'run') {
        await new Promise<void>((done) => {
          ended = done
        })
        return { box: body.box, code: null, timedOut: false, output: '', cut: 0 }
      }
      if (verb === 'run-stop') {
        if (stop === 'fails') throw new Error('the node went away')
        ended?.()
        return { box: body.box, id: body.id, running: true }
      }
      throw new Error(`not asked here: ${verb}`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  return { session, asked }
}

describe('a line run in a box, stopped from the server', () => {
  it('names the line, and asks the node holding it to stop it by that name', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const held = node('answers')
    nodes.join({} as never, held.session)
    const stopping = new AbortController()
    const ran = nodes.run('shop/fix', { line: 'pnpm test', ms: 60_000 }, stopping.signal)
    // Paced by the node having been asked, never by a sleep.
    while (!held.asked.some(({ verb }) => verb === 'run')) await Promise.resolve()
    stopping.abort()
    expect(await ran).toMatchObject({ code: null, timedOut: false })
    const run = held.asked.find(({ verb }) => verb === 'run')?.body
    const stop = held.asked.find(({ verb }) => verb === 'run-stop')?.body
    expect(run?.id).toMatch(/^[0-9a-f]{16}$/)
    expect(stop).toEqual({ box: boxFor('shop/fix'), id: run?.id })
  })

  it('fails, saying the line runs on, where the node cannot be asked to stop it', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const held = node('fails')
    nodes.join({} as never, held.session)
    const stopping = new AbortController()
    const ran = nodes.run('shop/fix', { line: 'pnpm test', ms: 60_000 }, stopping.signal)
    while (!held.asked.some(({ verb }) => verb === 'run')) await Promise.resolve()
    stopping.abort()
    await expect(ran).rejects.toThrow(
      /could not be stopped, and runs on there until its own limit: the node went away/,
    )
  })
})
