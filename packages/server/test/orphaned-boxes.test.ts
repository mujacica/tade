import type { EventInput } from '@tade/core'
import { NODE_BODIES, type NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { describe, expect, it } from 'vitest'
import { boxFor, Nodes, ORPHAN_GRACE_MS } from '../src/nodes.ts'

// A box no task claims any more — its task removed while its node was away,
// or a stop that never reached it — is stopped by the server once its grace
// is over (`Nodes.sweep`), and only then: never while somebody's Tade says it
// is theirs or nobody's can say, never while an agent works in it. Its node sets
// aside whatever in its checkout nobody committed (`recover.test.ts`).

interface Box {
  task: string
  alive?: boolean
}

/** A node holding `boxes`, which stops one when asked, or refuses to where `refuse` says. */
function node(boxes: Box[], refuse = false) {
  const stopped: string[] = []
  let held = [...boxes]
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: NodeVerb, body: Record<string, unknown>) => {
      const read = NODE_BODIES[verb].safeParse(body)
      if (!read.success) throw new Error(`that is not a ${verb}: ${read.error.issues[0]?.message}`)
      if (verb === 'boxes') {
        return {
          boxes: held.map((one) => ({
            box: boxFor(one.task),
            task: one.task,
            state: 'running',
            lanes: [{ lane: `${one.task}/agent`, alive: one.alive === true }],
          })),
        }
      }
      if (verb === 'stop') {
        if (refuse) throw new Error('the node could not take it down')
        stopped.push(String(body.box))
        held = held.filter((one) => boxFor(one.task) !== body.box)
        return { box: body.box }
      }
      throw new Error(`not asked here: ${verb}`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  return { session, stopped }
}

function nodes() {
  const lines: EventInput[] = []
  const all = new Nodes({
    append: async (line) => {
      lines.push(line)
    },
  })
  return { all, lines }
}

describe('boxes no task claims', () => {
  it('are stopped once their grace is over, and said as stopped', async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/gone' }, { task: 'shop/kept' }])
    all.join({} as never, held.session)
    all.claim((task) => task === 'shop/kept')
    expect(await all.sweep(1_000)).toEqual([])
    expect(await all.sweep(1_000 + ORPHAN_GRACE_MS - 1)).toEqual([])
    expect(await all.sweep(1_000 + ORPHAN_GRACE_MS)).toEqual([boxFor('shop/gone')])
    expect(held.stopped).toEqual([boxFor('shop/gone')])
    expect(lines).toMatchObject([
      { type: 'box_stopped', task: 'shop/gone', detail: { why: 'its task is gone' } },
    ])
  })

  it("are said as stopped to whoever's Tade said their task is gone, and only to them", async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/gone' }])
    all.join({} as never, held.session)
    // A person's box_started names them (`for`), and they read only lines that do.
    all.claim(() => false, 'u_ana')
    await all.sweep(0)
    expect(await all.sweep(ORPHAN_GRACE_MS)).toEqual([boxFor('shop/gone')])
    expect(lines).toEqual([expect.objectContaining({ type: 'box_stopped', for: 'u_ana' })])
  })

  it("are said as stopped once for each person whose Tade said so, the owner's naming nobody", async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/gone' }])
    all.join({} as never, held.session)
    all.claim(() => false)
    all.claim(() => false, 'u_ana')
    all.claim(() => false, 'u_ana')
    await all.sweep(0)
    await all.sweep(ORPHAN_GRACE_MS)
    expect(lines.map((line) => line.for ?? null)).toEqual([null, 'u_ana'])
    expect(held.stopped).toEqual([boxFor('shop/gone')])
  })

  it("are stopped where one Tade says their task is gone and another's does not have the project", async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/gone' }])
    all.join({} as never, held.session)
    all.claim(() => false, 'u_ana')
    // Bo's Tade has no project called shop: nothing it can say, either way.
    all.claim(() => null, 'u_bo')
    await all.sweep(0)
    expect(await all.sweep(ORPHAN_GRACE_MS)).toEqual([boxFor('shop/gone')])
    expect(held.stopped).toEqual([boxFor('shop/gone')])
    expect(lines).toEqual([expect.objectContaining({ type: 'box_stopped', for: 'u_ana' })])
  })

  it('are left alone where anybody says theirs, nobody can say, or an agent works in them', async () => {
    const { all } = nodes()
    const held = node([
      { task: 'shop/theirs' },
      { task: 'other/unknown' },
      { task: 'shop/working', alive: true },
    ])
    all.join({} as never, held.session)
    // One person's Tade says the task is gone, another's that it is theirs.
    all.claim((task) => (task.startsWith('shop/') ? false : null))
    all.claim((task) => (task === 'shop/theirs' ? true : null))
    await all.sweep(0)
    expect(await all.sweep(ORPHAN_GRACE_MS * 2)).toEqual([])
    expect(held.stopped).toEqual([])
  })

  it('are never stopped where nobody has said anything at all', async () => {
    const { all } = nodes()
    const held = node([{ task: 'shop/gone' }])
    all.join({} as never, held.session)
    await all.sweep(0)
    expect(await all.sweep(ORPHAN_GRACE_MS * 2)).toEqual([])
    expect(held.stopped).toEqual([])
  })

  it('start their grace again once claimed again', async () => {
    const { all } = nodes()
    const held = node([{ task: 'shop/back' }])
    all.join({} as never, held.session)
    let gone = true
    all.claim(() => !gone)
    await all.sweep(0)
    gone = false
    await all.sweep(ORPHAN_GRACE_MS / 2)
    gone = true
    expect(await all.sweep(ORPHAN_GRACE_MS + 1)).toEqual([])
    expect(await all.sweep(ORPHAN_GRACE_MS * 2)).toEqual([])
    expect(await all.sweep(ORPHAN_GRACE_MS / 2 + ORPHAN_GRACE_MS * 2)).toEqual([
      boxFor('shop/back'),
    ])
  })

  it('say in one sentence which box would not stop, and try again next time', async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/gone' }], true)
    all.join({} as never, held.session)
    all.claim(() => false)
    await all.sweep(0)
    expect(await all.sweep(ORPHAN_GRACE_MS)).toEqual([])
    expect(lines).toMatchObject([
      {
        type: 'warning',
        detail: {
          message: `${boxFor('shop/gone')} on d_node belongs to no task any more, and could not be stopped: the node could not take it down`,
        },
      },
    ])
  })
})

describe('a box stopped', () => {
  it("is said as its person's, as its start was, so they read it as stopped", async () => {
    const { all, lines } = nodes()
    const held = node([{ task: 'shop/theirs' }, { task: 'shop/owners' }])
    all.join({} as never, held.session)
    expect(await all.stop('shop/theirs', 'u_ana')).toBe(true)
    expect(await all.stop('shop/owners')).toBe(true)
    expect(lines).toEqual([
      expect.objectContaining({ type: 'box_stopped', task: 'shop/theirs', for: 'u_ana' }),
      expect.not.objectContaining({ for: expect.anything() }),
    ])
    expect(lines[1]).toMatchObject({ type: 'box_stopped', task: 'shop/owners' })
    expect(held.stopped).toEqual([boxFor('shop/theirs'), boxFor('shop/owners')])
  })

  it('writes nothing where no node holds it', async () => {
    const { all, lines } = nodes()
    all.join({} as never, node([]).session)
    expect(await all.stop('shop/nowhere', 'u_ana')).toBe(false)
    expect(lines).toEqual([])
  })
})
