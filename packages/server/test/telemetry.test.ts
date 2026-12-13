import { NODE_BODIES, NodeRefused, type NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import {
  type Attributes,
  type Carried,
  noReporter,
  type Reporter,
  type Span,
  type Work,
} from '@tade/telemetry'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { boxFor, NO_NODE, Nodes } from '../src/nodes.ts'
import { Server } from '../src/server.ts'

// The server times its own work where it happens (`add-reporter`): a doorbell
// rung is the ingress of whatever it wakes, gone on with as part of a trace the
// sender began and said so, and an agent's box started is a span of its own,
// the harness launched inside it. The reporter is a recording one: what was
// timed, with what, and that every span that started ended.

interface Timed {
  work: Work
  about: Attributes
  inside: Timed[]
  wrong: unknown[]
  ended: boolean
}

function recording(): { reporter: Reporter; timed: Timed[] } {
  const timed: Timed[] = []
  const spanOf = (work: Work, into: Timed[]): Span => {
    const one: Timed = { work, about: {}, inside: [], wrong: [], ended: false }
    into.push(one)
    return {
      about: (attributes) => Object.assign(one.about, attributes),
      inside: (what) => spanOf(what, one.inside),
      wrong: (error) => one.wrong.push(error),
      end: () => {
        one.ended = true
      },
      carry: () => null,
    }
  }
  return {
    reporter: { ...noReporter(), id: 'recording', on: true, doing: (work) => spanOf(work, timed) },
    timed,
  }
}

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

const TRACE = `${'a'.repeat(32)}-${'b'.repeat(16)}-1`

describe('the server’s own work, timed', () => {
  it('times a doorbell rung, going on with the trace its sender carried', async () => {
    const { reporter, timed } = recording()
    const server = await Server.open({
      home: tmp('tade-server-telemetry-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      report: reporter,
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}/hooks/sentry`
    const rung = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sentry-trace': TRACE, baggage: 'sentry-a=b' },
      body: '{}',
    })
    // Nobody holds the doorbells, so it is a path nobody built — and still timed.
    expect(rung.status).toBe(404)
    // One the sender made up is no trace at all: the work starts its own.
    await fetch(url, { method: 'POST', headers: { 'sentry-trace': '../../etc' }, body: '{}' })

    expect(timed.map((one) => one.work)).toEqual([
      {
        name: 'POST /hooks/sentry',
        op: 'http.server',
        attributes: { 'http.request.method': 'POST', 'app.hook.source': 'sentry' },
        from: { trace: TRACE, baggage: 'sentry-a=b' },
      },
      {
        name: 'POST /hooks/sentry',
        op: 'http.server',
        attributes: { 'http.request.method': 'POST', 'app.hook.source': 'sentry' },
      },
    ])
    expect(timed.map((one) => [one.about, one.ended])).toEqual([
      [{ 'http.response.status_code': 404 }, true],
      [{ 'http.response.status_code': 404 }, true],
    ])
  })

  it('times an agent started in a box, the launch inside it, and says when it went wrong', async () => {
    const { reporter, timed } = recording()
    const lines: unknown[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input), report: reporter })
    let launches = 0
    const node: NodeSession = {
      device: 'd_node',
      ask: (async (verb: string) => {
        if (verb === 'launch' && ++launches > 1) throw new Error('the harness would not launch')
        if (verb === 'boxes') return { boxes: [] }
        return verb === 'launch' ? { lane: 'shop/fix/agent' } : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    }
    nodes.join({} as never, node)

    const agent = {
      task: 'shop/fix',
      person: null,
      harness: 'claude-code',
      route: 'subscription' as const,
    }
    await nodes.start(agent)
    await expect(nodes.start(agent)).rejects.toThrow('the harness would not launch')

    const work = {
      name: 'start an agent in a box',
      op: 'sandbox.create',
      attributes: { 'app.harness': 'claude-code', 'app.route.kind': 'subscription' },
    }
    expect(timed.map((one) => one.work)).toEqual([work, work])
    // Never the task: its id is made from somebody's title.
    expect(JSON.stringify(timed)).not.toContain('shop/fix')
    expect(timed.map((one) => one.ended)).toEqual([true, true])
    expect(timed.map((one) => one.inside.map((inner) => [inner.work.op, inner.ended]))).toEqual([
      [['sandbox.launch', true]],
      [['sandbox.launch', true]],
    ])
    expect(timed[0]?.wrong).toEqual([])
    expect(String(timed[1]?.wrong[0])).toContain('the harness would not launch')
    expect(lines).toHaveLength(1)
  })

  it('refuses a start with no node linked in words, and reports nothing', async () => {
    const { reporter, timed } = recording()
    const troubles: unknown[] = []
    const lines: unknown[] = []
    const nodes = new Nodes({
      append: async (input) => lines.push(input),
      report: { ...reporter, trouble: (one) => troubles.push(one) },
    })

    // A person's Start on a server no node has linked to yet: told why, and
    // never Tade's own trouble — no span that went wrong, nothing sent.
    await expect(
      nodes.start({
        task: 'shop/fix',
        person: null,
        harness: 'claude-code',
        route: 'subscription',
      }),
    ).rejects.toThrow(NO_NODE)
    expect(timed).toEqual([])
    expect(troubles).toEqual([])
    expect(lines).toEqual([])
  })
})

describe('a start for a box a node already holds', () => {
  /** A node holding shop/fix's box, its agent `alive` or not, keeping every verb it was asked. */
  function holding(alive: boolean, launch: () => unknown = () => ({ lane: 'shop/fix/agent' })) {
    const asked: string[] = []
    const session: NodeSession = {
      device: 'd_node',
      ask: (async (verb: string) => {
        asked.push(verb)
        if (verb === 'boxes') {
          const lanes = [{ lane: 'shop/fix/agent', alive }]
          return { boxes: [{ box: boxFor('shop/fix'), task: 'shop/fix', state: 'running', lanes }] }
        }
        if (verb === 'start') return { box: boxFor('shop/fix'), provider: 'none', boundary: 'none' }
        return verb === 'launch' ? launch() : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    }
    return { session, asked }
  }
  const agent = { task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' as const }

  it('takes up its agent working still, rather than launching a second', async () => {
    const lines: { type: string }[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input), report: noReporter() })
    const node = holding(true)
    nodes.join({} as never, node.session)
    expect(await nodes.start(agent)).toEqual({
      node: 'd_node',
      box: boxFor('shop/fix'),
      lane: 'shop/fix/agent',
    })
    // Asked nothing that would start or launch it: only handed boxes.allow as it reads now.
    expect(node.asked).toEqual(['boxes', 'allow'])
    expect(lines.map((line) => line.type)).toEqual(['box_reopened'])
    expect(await nodes.holds('shop/fix')).toBe(true)
  })

  it('leaves the box and its work standing when its harness would not launch', async () => {
    const nodes = new Nodes({ append: async () => {}, report: noReporter() })
    const node = holding(false, () => {
      throw new Error('the harness would not launch')
    })
    nodes.join({} as never, node.session)
    await expect(nodes.start(agent)).rejects.toThrow('the harness would not launch')
    expect(node.asked).toEqual(['boxes', 'start', 'launch'])
  })
})

describe('a start a node refuses', () => {
  // TADE-17: the node's refusal of a start reached Sentry from the server's
  // span, six times in a minute after ipax restarted. A node reports its own
  // trouble; what it refuses is said where the start goes on, in its words.
  it('is thrown in the node’s words, and reported by nobody here', async () => {
    const { reporter, timed } = recording()
    const lines: unknown[] = []
    const nodes = new Nodes({ append: async (input) => lines.push(input), report: reporter })
    const node: NodeSession = {
      device: 'd_node',
      ask: (async (verb: string) => {
        if (verb === 'start') throw new NodeRefused('there is no room for another box')
        return verb === 'boxes' ? { boxes: [] } : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    }
    nodes.join({} as never, node)
    await expect(
      nodes.start({ task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' }),
    ).rejects.toThrow('there is no room for another box')
    expect(timed.map((one) => [one.ended, one.wrong])).toEqual([[true, []]])
    expect(lines).toEqual([])
  })
})

describe('a box’s start and reopen, carrying the server’s trace to its node', () => {
  const CARRIED = { trace: TRACE, baggage: 'sentry-trace_id=aaaa' }
  const LAUNCHED = { trace: `${'a'.repeat(32)}-${'c'.repeat(16)}-1` }
  const agent = { task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' as const }

  /** A reporter whose spans carry `CARRIED`, and whose launches inside them carry `LAUNCHED`. */
  function traced() {
    const { reporter, timed } = recording()
    const carrying = (span: Span, carried: Carried): Span => ({
      ...span,
      inside: (work) => carrying(span.inside(work), LAUNCHED),
      carry: () => carried,
    })
    return {
      timed,
      reporter: { ...reporter, doing: (work: Work) => carrying(reporter.doing(work), CARRIED) },
    }
  }

  /** A node that answers every verb, keeping each body it was asked with, read by the node's own schemas. */
  function nodeReading() {
    const asked: { verb: string; body: Record<string, unknown> }[] = []
    const session: NodeSession = {
      device: 'd_node',
      ask: (async (verb: NodeVerb, body: Record<string, unknown>) => {
        const read = NODE_BODIES[verb].safeParse(body)
        if (!read.success)
          throw new Error(`that is not a ${verb}: ${read.error.issues[0]?.message}`)
        asked.push({ verb, body })
        if (verb === 'start') return { box: body.box, provider: 'none', boundary: 'none' }
        if (verb === 'boxes')
          return {
            boxes: [{ box: boxFor('shop/fix'), task: 'shop/fix', state: 'running', lanes: [] }],
          }
        return verb === 'launch' ? { lane: 'shop/fix/agent' } : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    }
    return { session, asked }
  }

  it('hands the node the start’s trace, and the launch’s inside it, so the node goes on with each', async () => {
    const { reporter } = traced()
    const nodes = new Nodes({ append: async () => {}, report: reporter })
    const node = nodeReading()
    nodes.join({} as never, node.session)
    await nodes.start(agent)
    // Where its box is held first, which carries nothing: a start goes to it.
    expect(node.asked.map(({ verb, body }) => [verb, body.trace])).toEqual([
      ['boxes', undefined],
      ['start', CARRIED],
      ['launch', LAUNCHED],
    ])
  })

  it('times a reopen, and hands its launch the trace it is timed in', async () => {
    const { reporter, timed } = traced()
    const nodes = new Nodes({ append: async () => {}, report: reporter })
    const node = nodeReading()
    nodes.join({} as never, node.session)
    await nodes.reopen({ task: 'shop/fix' })
    expect(
      node.asked.filter(({ verb }) => verb === 'launch').map(({ body }) => body.trace),
    ).toEqual([LAUNCHED])
    expect(timed.map((one) => [one.work, one.ended])).toEqual([
      [{ name: 'reopen an agent in its box', op: 'sandbox.reopen' }, true],
    ])
    expect(timed[0]?.inside.map((one) => [one.work.op, one.ended])).toEqual([
      ['sandbox.launch', true],
    ])
    // Never the task: its id is made from somebody's title.
    expect(JSON.stringify(timed)).not.toContain('shop/fix')
  })

  it('says a reopen that found no box went wrong', async () => {
    const { reporter, timed } = recording()
    const nodes = new Nodes({ append: async () => {}, report: reporter })
    nodes.join({} as never, {
      device: 'd_node',
      ask: (async () => ({ boxes: [] })) as NodeSession['ask'],
      attach: async () => 'not here',
      reach: async () => 'not here',
    })
    await expect(nodes.reopen({ task: 'shop/fix' })).rejects.toThrow('no node holds shop/fix')
    expect(timed.map((one) => [one.ended, one.wrong.length])).toEqual([[true, 1]])
  })

  it('sends none where nothing is timed', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const node = nodeReading()
    nodes.join({} as never, node.session)
    await nodes.start(agent)
    await nodes.reopen({ task: 'shop/fix' })
    for (const { body } of node.asked) expect(body).not.toHaveProperty('trace')
  })
})
