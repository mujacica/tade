import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import type { NodeSession } from '@tade/protocol/serve'
import { Nodes } from '@tade/server/nodes'
import { openReporter, type Reporter } from '@tade/telemetry'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { BOXED_HARNESSES, type BoxedHarness } from '../src/harnesses.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// One trace from the server's start of an agent to its agent's calls out
// (`add-reporter`): the server's `sandbox.create` and the launch inside it,
// the node's making of the box and its launch of the harness, each gone on
// with from what its frame carried, and every call through the box's proxy
// gone on with from its box's trace — no header asked of the harness. A
// reopen is a trace of its own, and the calls after it are in it. The
// reporter is Sentry's own SDK over a sink, so what is read is what Sentry
// would have been sent; the frames go through the node's own schemas; the
// agent is a stand-in and its model the fake Anthropic. Nothing leaves.

const KEY = 'sk-ant-api03-FAKE-node-trace'
const DSN = 'https://abc123@o1.ingest.sentry.io/4507'

/** Claude Code's shape, as far as one call out: its key from its helper, one Messages call, and done. */
const AGENT = `
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
const res = await fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': execSync(settings.apiKeyHelper, { encoding: 'utf8' }) },
  body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: 'say ok' }] }),
})
console.log('answer: ' + (await res.text()).slice(0, 200))
`

const dir = mkdtempSync(join(tmpdir(), 'tade-node-trace-'))
const CLAUDE = join(dir, 'claude')
writeFileSync(`${CLAUDE}.mjs`, AGENT)
writeFileSync(CLAUDE, `#!/bin/sh\nexec node "$0.mjs" "$@"\n`)
chmodSync(CLAUDE, 0o755)
const CLAUDE_CODE = BOXED_HARNESSES['claude-code'] as BoxedHarness
const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  'claude-code': { ...CLAUDE_CODE, adapter: (at) => CLAUDE_CODE.adapter({ ...at, bin: CLAUDE }) },
}

let anthropic: AnthropicFake
beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
})
afterAll(async () => {
  await anthropic.close()
  rmSync(dir, { recursive: true, force: true })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

interface Sent {
  op: string
  name: string
  trace: string
  span: string
  parent: string | undefined
  spans: { op: string; description: string; span: string }[]
}

/** The transactions in what the SDK would have sent, with the spans inside each. */
function transactions(sent: unknown[]): Sent[] {
  return sent.flatMap((envelope) => {
    const [, items] = envelope as [unknown, [{ type: string }, Record<string, unknown>][]]
    return items
      .filter(([header]) => header.type === 'transaction')
      .map(([, payload]) => {
        const at = (payload.contexts as { trace: Record<string, string> }).trace
        return {
          op: String(at.op),
          name: String(payload.transaction),
          trace: String(at.trace_id),
          span: String(at.span_id),
          parent: at.parent_span_id,
          spans: ((payload.spans ?? []) as Record<string, string>[]).map((one) => ({
            op: String(one.op),
            description: String(one.description),
            span: String(one.span_id),
          })),
        }
      })
  })
}

it('is one trace from the server’s start through the node’s box and launch to the agent’s calls out', async () => {
  const sent: unknown[] = []
  const reporter: Reporter = await openReporter(
    {
      driver: 'sentry',
      dsn: DSN,
      errors: true,
      logs: false,
      metrics: false,
      traces: 1,
      agents: false,
      environment: 'test',
    },
    { release: 'tade@9.9.9', home: dir, sink: (envelope) => sent.push(envelope) },
  )
  const node = await NodeAgent.open({
    home: join(dir, 'node'),
    name: 'ipax-trace',
    provider: 'none',
    secret: (name) => (name === 'anthropic' ? KEY : undefined),
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    harnesses: HARNESSES,
    report: reporter,
  })
  // The server's side of the link, as `tade/1` carries it: every frame as JSON, read by the node's schemas.
  const link = nodeHandler(node)
  const nodes = new Nodes({ append: async () => {}, report: reporter })
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: Parameters<typeof link.ask>[0], body: unknown) =>
      link.ask(verb, JSON.parse(JSON.stringify(body)))) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  nodes.join({} as never, session)
  const task = 'shop/refunds-are-slow'
  const ended = () => node.held().every((box) => box.lanes.every((lane) => !lane.alive))
  try {
    await nodes.start({
      task,
      person: null,
      harness: 'claude-code',
      route: 'anthropic',
      prompt: 'say ok',
    })
    await expect.poll(() => anthropic.heard.length, { timeout: 20_000 }).toBe(1)
    await expect.poll(ended, { timeout: 20_000 }).toBe(true)
    await nodes.reopen({ task })
    await expect.poll(() => anthropic.heard.length, { timeout: 20_000 }).toBe(2)
    await expect
      .poll(
        async () => {
          await reporter.flush(500)
          return transactions(sent).filter((one) => one.op === 'http.client').length
        },
        { timeout: 20_000 },
      )
      .toBe(2)

    const all = transactions(sent)
    const one = (op: string, nth = 0): Sent => {
      const found = all.filter((t) => t.op === op)[nth]
      if (!found) throw new Error(`no ${op} transaction #${nth} in ${JSON.stringify(all)}`)
      return found
    }
    const inside = (t: Sent, op: string) => {
      const found = t.spans.find((s) => s.op === op)
      if (!found) throw new Error(`no ${op} span in ${t.name}`)
      return found
    }

    // The start: the server's root, the node's box made under it, its launch under the server's.
    const create = one('sandbox.create')
    expect(create.parent).toBeUndefined()
    const make = one('sandbox.make')
    expect([make.trace, make.parent]).toEqual([create.trace, create.span])
    const launched = one('sandbox.launch', 0)
    expect(launched.name).toBe('launch a harness in its box')
    expect([launched.trace, launched.parent]).toEqual([
      create.trace,
      inside(create, 'sandbox.launch').span,
    ])
    // Its agent's call out, under that launch: the box's trace, with no header from the harness.
    const call = one('http.client', 0)
    expect([call.trace, call.parent]).toEqual([create.trace, launched.span])

    // The reopen: a trace of its own, its launch under it, and the call after it in it.
    const reopen = one('sandbox.reopen')
    expect(reopen.parent).toBeUndefined()
    expect(reopen.trace).not.toBe(create.trace)
    const relaunched = one('sandbox.launch', 1)
    expect([relaunched.trace, relaunched.parent]).toEqual([
      reopen.trace,
      inside(reopen, 'sandbox.launch').span,
    ])
    const again = one('http.client', 1)
    expect([again.trace, again.parent]).toEqual([reopen.trace, relaunched.span])

    // Never the task, whose id is made from somebody's title, and never the key.
    expect(JSON.stringify(sent)).not.toContain('refunds-are-slow')
    expect(JSON.stringify(sent)).not.toContain(KEY)
  } finally {
    await nodes.stop(task).catch(() => {})
    for (const box of node.held()) await node.stop(box.box)
    await node.close()
    await reporter.close()
  }
}, 90_000)
