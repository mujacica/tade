import { BoxStart } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { type Attributes, noReporter, type Reporter, type Span, type Work } from '@tade/telemetry'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Nodes } from '../src/nodes.ts'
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
        return verb === 'launch' ? { lane: 'shop/fix/agent' } : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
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
})

describe('a box’s start, carrying the server’s trace to its node', () => {
  const CARRIED = { trace: TRACE, baggage: 'sentry-trace_id=aaaa' }
  const agent = { task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' as const }

  /** A node that answers every verb, keeping the start bodies it was asked with, read by its own schema. */
  function nodeReading(schema: {
    safeParse(body: unknown): { success: boolean; error?: unknown }
  }) {
    const starts: Record<string, unknown>[] = []
    const refused: string[] = []
    const session: NodeSession = {
      device: 'd_node',
      ask: (async (verb: string, body: Record<string, unknown>) => {
        if (verb === 'start') {
          const read = schema.safeParse(body)
          if (!read.success) {
            // Said as a node's link says it (`@tade/node`'s `nodeHandler`).
            const issues = (read.error as { issues: { message: string }[] }).issues
            refused.push(issues[0]?.message ?? '')
            throw new Error(`that is not a start: ${issues[0]?.message ?? 'its body is wrong'}`)
          }
          starts.push(body)
          return { box: body.box, provider: 'none', boundary: 'none' }
        }
        return verb === 'launch' ? { lane: 'shop/fix/agent' } : {}
      }) as NodeSession['ask'],
      attach: async () => 'not here',
    }
    return { session, starts, refused }
  }

  it('hands the node the trace its start is timed in, so the node goes on with it', async () => {
    const { reporter } = recording()
    const traced: Reporter = {
      ...reporter,
      doing: (work) => ({ ...reporter.doing(work), carry: () => CARRIED }),
    }
    const nodes = new Nodes({ append: async () => {}, report: traced })
    const node = nodeReading(BoxStart)
    nodes.join({} as never, node.session)
    await nodes.start(agent)
    expect(node.starts).toHaveLength(1)
    expect(node.starts[0]?.trace).toEqual(CARRIED)
  })

  it('sends none where nothing is timed', async () => {
    const nodes = new Nodes({ append: async () => {} })
    const node = nodeReading(BoxStart)
    nodes.join({} as never, node.session)
    await nodes.start(agent)
    expect(node.starts[0]).not.toHaveProperty('trace')
  })

  it('starts the box on a node from before the field, which refuses it, and sends that node none again', async () => {
    const { reporter } = recording()
    const traced: Reporter = {
      ...reporter,
      doing: (work) => ({ ...reporter.doing(work), carry: () => CARRIED }),
    }
    const nodes = new Nodes({ append: async () => {}, report: traced })
    // An older node's schema: the same start, strict, with no `trace` in it.
    const older = nodeReading(BoxStart.omit({ trace: true }))
    nodes.join({} as never, older.session)
    await nodes.start(agent)
    await nodes.start({ ...agent, task: 'shop/other' })
    expect(older.starts).toHaveLength(2)
    expect(older.starts.map((one) => 'trace' in one)).toEqual([false, false])
    // Asked with it once, and refused for that key alone.
    expect(older.refused).toEqual(['Unrecognized key: "trace"'])
  })

  it('still fails a start a node refuses for anything else', async () => {
    const { reporter } = recording()
    const traced: Reporter = {
      ...reporter,
      doing: (work) => ({ ...reporter.doing(work), carry: () => CARRIED }),
    }
    const nodes = new Nodes({ append: async () => {}, report: traced })
    nodes.join({} as never, {
      device: 'd_node',
      ask: (async () => {
        throw new Error('this node holds no key for the anthropic route')
      }) as NodeSession['ask'],
      attach: async () => 'not here',
    })
    await expect(nodes.start(agent)).rejects.toThrow('no key for the anthropic route')
  })
})
