import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { recording } from '../../../test/fixtures/recording-reporter.ts'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// A node times its own work where it happens (`add-reporter`): a box made, as
// the server's start of it goes on where the start carried its trace, and each
// call out of a box through its proxy — named by harness, route and provider,
// never the task. A start that carries no trace — a server that times
// nothing — still makes its box. The whole trace, through a launch, is
// `trace.test.ts`'s. The reporter is a
// recording one; nothing reaches a network but the fake Anthropic.

const KEY = 'sk-ant-api03-FAKE-node-telemetry'
const TRACE = `${'c'.repeat(32)}-${'d'.repeat(16)}-1`
const dir = mkdtempSync(join(tmpdir(), 'tade-node-telemetry-'))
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

const CALL = `fetch(process.env.ANTHROPIC_BASE_URL+'/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':process.env.ANTHROPIC_API_KEY},body:JSON.stringify({model:'claude-sonnet-5-5',max_tokens:8,messages:[{role:'user',content:'say ok'}]})}).then(r=>r.text()).then(t=>console.log(t),e=>{console.log('failed: '+e.message);process.exit(1)})`

it('makes a box as part of the server’s trace, times its calls out, and starts one that carries none', async () => {
  const { reporter, timed } = recording()
  const home = join(dir, 'node')
  const node = await NodeAgent.open({
    home,
    name: 'ipax-telemetry',
    provider: 'none',
    secret: (name) => (name === 'anthropic' ? KEY : undefined),
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    report: reporter,
  })
  const link = nodeHandler(node, () => undefined)
  const start = {
    task: 'shop/refunds-are-slow',
    person: null,
    harness: 'claude-code',
    route: 'anthropic',
  }
  try {
    // As the master asks it over `tade/1`: one start with its trace, one without.
    await link.ask('start', { ...start, box: 'box-traced', trace: { trace: TRACE } })
    await link.ask('start', { ...start, box: 'box-plain' })
    expect(node.held().map((one) => one.box)).toEqual(['box-traced', 'box-plain'])

    const made = timed.filter((one) => one.work.op === 'sandbox.make')
    expect(made.map((one) => one.work)).toEqual([
      {
        name: 'make a box',
        op: 'sandbox.make',
        attributes: {
          'app.harness': 'claude-code',
          'app.route.kind': 'anthropic',
          'app.provider': 'none',
        },
        from: { trace: TRACE },
      },
      {
        name: 'make a box',
        op: 'sandbox.make',
        attributes: {
          'app.harness': 'claude-code',
          'app.route.kind': 'anthropic',
          'app.provider': 'none',
        },
      },
    ])
    expect(made.map((one) => [one.ended, one.inside.map((inner) => inner.work.op)])).toEqual([
      [true, ['sandbox.provider']],
      [true, ['sandbox.provider']],
    ])

    // A call out of the box, through its proxy, timed by its route and its answer.
    const reopened = await node.provider.reopen('box-plain')
    if (!reopened) throw new Error('the box just made could not be found again')
    const ran = await reopened.exec(['node', '-e', CALL], { timeoutMs: 20_000 })
    expect(ran.stdout).toContain('ok from the fake')
    await expect
      .poll(() => timed.filter((one) => one.work.op === 'http.client' && one.ended).length)
      .toBe(1)
    const call = timed.find((one) => one.work.op === 'http.client')
    expect(call?.work).toEqual({
      name: 'POST /anthropic',
      op: 'http.client',
      attributes: {
        'http.request.method': 'POST',
        'app.egress.route': 'anthropic',
        'app.egress.kind': 'model',
        'app.harness': 'claude-code',
      },
    })
    expect(call?.about).toEqual({ 'http.response.status_code': 200 })

    // Never the task, whose id is made from somebody's title, and never the key.
    expect(JSON.stringify(timed)).not.toContain('refunds-are-slow')
    expect(JSON.stringify(timed)).not.toContain(KEY)
    // And the trace is the start's, never kept with the box.
    for (const file of readdirSync(join(home, 'started')))
      expect(readFileSync(join(home, 'started', file), 'utf8')).not.toContain(TRACE)
  } finally {
    for (const one of node.held()) await node.stop(one.box)
    await node.close()
  }
}, 60_000)
