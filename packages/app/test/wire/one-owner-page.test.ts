import { request } from 'node:http'
import { appendDevice, type ChatRow, digestOf, type Part, type Snapshot } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { ORCHESTRATOR_RUN } from '../../../orchestrator/src/orchestrator.ts'
import { ask, COOKIE, DEVICE, freePort, SECRET } from './away-harness.ts'
import { until, windowUnderTest } from './harness.ts'
import { Pair } from './two-owners.ts'

// The page at /next where the hub owns the conversation (`machine.orchestrator`):
// two real Tades, a phone paired to each, and what the page reads and sends.

describe('the Talk page where the hub owns the conversation', { timeout: 120_000 }, () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  let pair: Pair
  afterEach(async () => {
    await pair?.macClosed().catch(() => {})
    await pair?.vpsApp?.stop().catch(() => {})
    await pair?.hub.stop().catch(() => {})
    for (const close of closing.splice(0).reverse()) await close().catch(() => {})
  })

  async function up(macMore: Pair['macMore'] = {}): Promise<{ here: number; there: number }> {
    pair = new Pair(mac, vps, closing)
    const here = await freePort()
    pair.macPort = here
    pair.macMore = macMore
    await pair.wire()
    await paired(mac.home, here)
    await paired(vps.home, pair.port)
    await pair.hubUp()
    await pair.macUp(true)
    await pair.linked()
    return { here, there: pair.port }
  }

  const paired = (home: string, port: number) =>
    appendDevice(home, {
      kind: 'paired',
      device: DEVICE,
      at: new Date().toISOString(),
      label: 'iPhone',
      digest: digestOf(SECRET),
      host: `127.0.0.1:${port}`,
      csrf: 'x'.repeat(43),
      until: new Date(Date.now() + 86_400_000).toISOString(),
      from: '127.0.0.1',
    })

  /** One reading, as it arrives. */
  function reading(port: number, path: string): { got: () => string; over: Promise<string> } {
    let got = ''
    const over = new Promise<string>((done, failed) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          headers: {
            host: `127.0.0.1:${port}`,
            cookie: COOKIE,
            'sec-fetch-site': 'same-origin',
          },
        },
        (res) => {
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            got += chunk
          })
          res.on('end', () => done(got))
          res.on('error', () => done(got))
        },
      )
      req.on('error', failed)
      req.end()
      closing.push(async () => void req.destroy())
    })
    over.catch(() => {})
    return { got: () => got, over }
  }

  const lines = async (port: number): Promise<readonly ChatRow[]> =>
    (JSON.parse(await reading(port, '/api/snapshot').over) as Snapshot).chat

  let pressed = 0
  const say = async (port: number, said: string) => {
    pressed += 1
    const key = `page-key-${String(pressed).padStart(4, '0')}`
    const answer = await ask(port, 'ask', { was: 'b0', key, rev: 0, said })
    expect(answer).toMatchObject({ status: 200, body: { did: true } })
    return key
  }

  /** The person's own lines on a page, as it draws them. */
  const yours = async (port: number) =>
    (await lines(port)).flatMap((line) =>
      line.kind === 'asked' ? [{ said: line.text?.words, waits: line.waits === true }] : [],
    )

  /** The page says this of the person's own lines, once it has beaten. */
  const shows = (port: number, want: { said: string; waits: boolean }[]) =>
    expect.poll(() => yours(port), { timeout: 20_000, interval: 100 }).toEqual(want)
  const told = (said: string, waits = false) => ({ said, waits })

  it('says a message typed on either page once, and no line of it moves as the hub sends more', async () => {
    const { here, there } = await up()
    await say(here, 'one')
    await pair.answered('one')
    await say(there, 'two')
    await pair.answered('two')
    await shows(here, [told('one'), told('two')])
    const before = (await lines(here)).map((line) => line.id)
    // Its next word is a while on its way, and so is measured as another clock.
    pair.cable.stall(700)
    await say(there, 'three')
    await pair.answered('three')
    for (const port of [here, there]) {
      await shows(port, [told('one'), told('two'), told('three')])
    }
    const after = (await lines(here)).map((line) => line.id)
    expect(before.filter((id) => !after.includes(id))).toEqual([])
    expect(pair.hub.prompts).toHaveLength(3)
  })

  it('sends a page here the hub’s answer as it is written, before the next beat', async () => {
    const { here } = await up({ beatMs: 20_000 })
    const page = reading(here, '/api/stream?parts=1')
    await until('the page open', () => page.got().includes('event: snapshot'))
    pair.hub.hangs = true
    await say(here, 'write it')
    await until('the turn', () => pair.hub.prompts.length === 1)
    pair.hub.adapter?.emit(ORCHESTRATOR_RUN, {
      type: 'message_delta',
      text: '\n\nThe first half of it.\n\nAnd',
    })
    const parts = () =>
      [...page.got().matchAll(/event: part\ndata: (.*)\n/g)].flatMap(
        (found) => JSON.parse(found[1] ?? '[]') as Part[],
      )
    await until(
      'the words sent between two beats',
      () => JSON.stringify(parts()).includes('The first half'),
      10_000,
    )
  })

  it('shows what is typed while the hub is away as waiting, and sends it once', async () => {
    const { here } = await up()
    await say(here, 'zero')
    await pair.answered('zero')
    pair.cable.cut()
    await say(here, 'kept one')
    await say(here, 'kept two')
    await shows(here, [told('zero'), told('kept one', true), told('kept two', true)])
    pair.cable.join()
    await pair.answered('kept one', 'kept two')
    await shows(here, [told('zero'), told('kept one'), told('kept two')])
    expect(pair.hub.prompts).toHaveLength(3)
  })

  it('shows one behind another turn on the hub as waiting, and stops that turn from here', async () => {
    const { here } = await up()
    pair.hub.hangs = true
    await say(here, 'never ends')
    await until('the turn', () => pair.hub.prompts.length === 1)
    const second = await say(here, 'behind it')
    const held = () => pair.drawn().find((one) => 'key' in one.entry && one.entry.key === second)
    await until('taken by the hub', () => held()?.entry.there !== undefined, 20_000)
    await shows(here, [told('never ends'), told('behind it', true)])
    pair.hub.hangs = false
    const stopped = await ask(here, 'stop', { was: 'b1', key: 'stop-key-0001', rev: 0 })
    expect(stopped).toMatchObject({ status: 200, body: { did: true } })
    await pair.answered('behind it')
    expect(pair.hub.aborted).toBe(1)
    await shows(here, [told('never ends'), told('behind it')])
  })
})
