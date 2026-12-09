import { createServer, type Server } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import type { WorkerSignal } from '@tade/harnesses-core'
import { afterEach, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { STAND_IN, writeStandInModels } from '../../../../test/fixtures/stand-in-model.ts'
import { PiAdapter, runSocket } from '../src/adapter.ts'

// A stop asked the moment something was said — before pi has finished its
// preflight and sent the request — must stop that turn. pi drops an abort that
// arrives while a prompt is still being prepared, and answers it as done, so
// the turn ran on while Tade said it had stopped it. Real: pi, its RPC
// protocol, a model endpoint over HTTP; the model is a stand-in that, asked,
// says its first words and then nothing until the asker goes — a turn that
// only a stop can end.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, check: () => boolean, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** A model that never finishes an answer, and counts how often it was asked. */
async function endless(): Promise<{
  url: string
  asked: () => number
  close: () => Promise<void>
}> {
  let asked = 0
  const server: Server = createServer((req, res) => {
    res.on('error', () => {})
    req.resume()
    req.on('end', () => {
      if (!req.url?.endsWith('/chat/completions')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: STAND_IN.model, object: 'model' }] }))
        return
      }
      asked++
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const delta = { role: 'assistant', content: 'Thinking it over' }
      res.write(
        `data: ${JSON.stringify({ id: 'chatcmpl-endless', object: 'chat.completion.chunk', model: STAND_IN.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1`,
    asked: () => asked,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

it('stops a turn that was asked to stop before pi sent its request', async () => {
  const model = await endless()
  closing.push(() => model.close())
  const piDir = tmp('tade-pi-abort-agent-')
  writeStandInModels(piDir, model.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())

  const adapter = new PiAdapter({ runDir: tmp('tade-pi-abort-'), supervise: false })
  closing.push(() => adapter.shutdown())
  const signals: WorkerSignal[] = []
  adapter.onSignal('orchestrator', (signal) => signals.push(signal))
  await adapter.start({
    run: 'orchestrator',
    task: 'tade/abort',
    cwd: tmp('tade-pi-abort-work-'),
    prompt: '',
    model: { provider: STAND_IN.provider, id: STAND_IN.model },
  })

  // Not awaited: the stop is asked while pi is still preparing the prompt.
  const said = adapter.prompt('orchestrator', 'think it over').catch(() => {})
  await adapter.abort('orchestrator')
  await said

  // The turn ends, aborted — the stand-in never ends one by itself.
  await until('the turn ended', () => signals.some((one) => one.type === 'idle'))
  const done = signals.filter((one) => one.type === 'turn_done')
  expect(done.every((one) => one.type === 'turn_done' && one.status === 'aborted')).toBe(true)
  expect(model.asked()).toBeLessThanOrEqual(1)
}, 60_000)

// An agent in a lane has no protocol to ask over, only its channel; asked over
// the protocol, the stop failed and was taken as done, so the turn ran on while
// Tade said it had stopped it. Real: the adapter's channel socket, dialled as
// the supervision extension dials it (which aborts on `abort`,
// `extension-run.test.ts`).
it('stops a lane agent over its channel, and says so when it cannot reach one', async () => {
  const runDir = tmp('tade-pi-abort-lane-')
  const adapter = new PiAdapter({ runDir })
  closing.push(() => adapter.shutdown())
  const spec = {
    run: 'lane/agent',
    task: 'tade/abort-lane',
    cwd: tmp('tade-pi-abort-lane-work-'),
    prompt: '',
  }
  await adapter.supervise(spec)

  // Nothing has dialled back yet: there is nobody to stop, and that is said.
  await expect(adapter.abort('lane/agent')).rejects.toThrow(/not connected/)

  const extension = connect(runSocket(runDir, 'lane/agent'))
  closing.push(async () => extension.destroy())
  let heard = ''
  extension.on('data', (bytes) => {
    heard += bytes.toString('utf8')
  })
  await new Promise<void>((resolve, reject) => {
    extension.once('connect', () => resolve())
    extension.once('error', reject)
  })
  // Asked until the channel has taken the connection, which it does a moment
  // after the dialler sees it open.
  const end = Date.now() + 10_000
  for (;;) {
    try {
      await adapter.abort('lane/agent')
      break
    } catch (err) {
      if (!/not connected/.test(String(err)) || Date.now() > end) throw err
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
  await until('the extension heard it', () => heard.includes('\n'))
  expect(
    heard
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line)),
  ).toContainEqual({ type: 'abort' })
})
