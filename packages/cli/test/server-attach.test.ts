import { join } from 'node:path'
import { NO_NODE } from '@tade/core/queue'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { clientOf, keepLinked, listLinked } from '@tade/protocol/linked'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { SCRIPTED_LANE, ScriptedServer } from '@tade/protocol/scripted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { type AttachIo, attachLane, LET_GO, REPRINT } from '../src/server-attach.ts'

// `tade server attach`: this terminal as a lane on a linked server, over the
// protocol's scripted server — what it shows written here, what is typed here
// its keys, the terminal put back however it ends.

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

async function linked(): Promise<{
  server: ScriptedServer
  client: ReturnType<typeof clientOf>
  stopServer: () => Promise<void>
}> {
  const server = new ScriptedServer()
  await server.start()
  let up = true
  const stopServer = async () => {
    if (up) await server.stop()
    up = false
  }
  stops.push(stopServer)
  return { server, ...(await laptopOn(server)), stopServer }
}

/** A laptop linked to `server`, its link up. */
async function laptopOn(server: ScriptedServer): Promise<{ client: ReturnType<typeof clientOf> }> {
  const home = tmp('tade-server-attach-')
  const key = makeDeviceKey()
  const given = await askToLink({
    url: server.url,
    key: key.publicKey,
    label: 'laptop',
    kind: 'local',
  })
  await server.link.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(server.url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const dir = join(home, 'servers')
  await keepLinked(join(dir, 'next'), {
    name: 'next',
    url: server.url,
    ...polled.linked,
    key,
    linked: '2026-12-09T12:00:00.000Z',
  })
  const [one] = await listLinked(dir)
  const client = clientOf(one!)
  stops.push(() => client.close())
  client.connect()
  return { client }
}

/** A terminal that is a test's: what it was shown, how it was set, and keys pressed on it. */
function fakeIo(): AttachIo & {
  shown: string
  rawness: boolean[]
  press(keys: string): void
  resize(): void
} {
  const typers = new Set<(bytes: Uint8Array) => void>()
  const resizers = new Set<() => void>()
  return {
    shown: '',
    rawness: [],
    typed(fn) {
      typers.add(fn)
      return () => typers.delete(fn)
    },
    show(bytes) {
      this.shown += new TextDecoder().decode(bytes)
    },
    size: () => ({ cols: 100, rows: 30 }),
    resized(fn) {
      resizers.add(fn)
      return () => resizers.delete(fn)
    },
    raw(on) {
      this.rawness.push(on)
    },
    press(keys) {
      for (const fn of typers) fn(new TextEncoder().encode(keys))
    },
    resize() {
      for (const fn of resizers) fn()
    },
  }
}

describe('a lane on a linked server, in this terminal', () => {
  // An ipax agent opened in the window showed its last few steps over an empty
  // pane (23 Dec): the node's replay is the newest raw bytes of its live area.
  // Its own view prints its whole conversation again from its record on ctrl+L,
  // so an agent's lane is asked for that once it is sized, and only with `take`.
  it('asks an agent’s view to print its conversation again once attached, and nothing else does', async () => {
    const { server, client } = await linked()
    const io = fakeIo()
    const ended = attachLane(client, SCRIPTED_LANE, 'take', io, { reprint: true })
    await vi.waitFor(() => expect(server.backend.typed).toContain(String.fromCharCode(REPRINT)))
    io.press(String.fromCharCode(LET_GO))
    await ended
    const watched = fakeIo()
    const typedBefore = server.backend.typed
    const watching = attachLane(client, SCRIPTED_LANE, 'watch', watched, { reprint: true })
    await vi.waitFor(() => expect(watched.shown).toContain('watching'))
    watched.press(String.fromCharCode(LET_GO))
    await watching
    // Watching never types into the lane, a reprint included.
    expect(server.backend.typed).toBe(typedBefore)
  })

  it('shows the lane, types into it, and ends when it ends there, the terminal put back', async () => {
    const { server, client } = await linked()
    const io = fakeIo()
    const ended = attachLane(client, SCRIPTED_LANE, 'take', io)
    await vi.waitFor(() => expect(io.shown).toContain(`$ takeing ${SCRIPTED_LANE}`))
    io.press('echo hi\r')
    await vi.waitFor(() => expect(server.backend.typed).toContain('echo hi'))
    io.press('\u0004')
    expect(await ended).toEqual({ why: 'the lane exited', lost: false })
    expect(io.rawness).toEqual([true, false])
  })

  it('lets go on ctrl+], sending what came before it and nothing after', async () => {
    const { server, client } = await linked()
    const io = fakeIo()
    const ended = attachLane(client, SCRIPTED_LANE, 'take', io)
    await vi.waitFor(() => expect(io.shown).toContain('takeing'))
    io.press(`ls${String.fromCharCode(LET_GO)}rm`)
    expect(await ended).toEqual({ why: 'let go', lost: false })
    await vi.waitFor(() => expect(server.backend.typed).toContain('ls'))
    expect(server.backend.typed).not.toContain('rm')
    expect(io.rawness).toEqual([true, false])
  })

  it('only watches with watch: nothing typed reaches the lane', async () => {
    const { server, client } = await linked()
    const io = fakeIo()
    let stop: (why: string) => void = () => {}
    const ended = attachLane(client, SCRIPTED_LANE, 'watch', io, {
      stop: new Promise((resolve) => {
        stop = resolve
      }),
    })
    await vi.waitFor(() => expect(io.shown).toContain(`$ watching ${SCRIPTED_LANE}`))
    io.press('echo nope\r')
    stop('ended by SIGTERM')
    expect(await ended).toEqual({ why: 'ended by SIGTERM', lost: false })
    expect(server.backend.typed).not.toContain('nope')
    expect(io.rawness).toEqual([true, false])
  })

  it('says the link dropped, rather than the lane ending, where it went under it', async () => {
    const { client, stopServer } = await linked()
    const io = fakeIo()
    const ended = attachLane(client, SCRIPTED_LANE, 'take', io)
    await vi.waitFor(() => expect(io.shown).toContain('takeing'))
    await stopServer()
    // The lane there is untouched: only the link went, so it is to be opened again.
    expect(await ended).toEqual({ why: 'the link dropped', lost: true })
    expect(io.rawness).toEqual([true, false])
  })

  // ipax, 25 Dec: both terminals to its agents exited 0 the second it
  // restarted, and were never opened again. Its node had linked before the
  // laptop, so closing it ended the node's socket first, and every lane the
  // node carried was said to have closed just before the laptop's own
  // `bye('closing')`: a lane that ended, not a link that dropped.
  it('ends lost where the server says bye closing under a lane its node carries, and opens again once it is back', async () => {
    const server = new ScriptedServer()
    // Its lanes are its node's, as a Tade Server's agents are.
    server.backend.terminal = async (_asker, lane, mode, bytes, ended) => {
      const [node] = server.backend.nodes.values()
      return node ? node.attach(lane, mode, bytes, ended) : NO_NODE
    }
    await server.start()
    stops.push(() => server.stop())
    const opened: string[] = []
    // How long the node waits to dial again: slower than the laptop after the restart, as on ipax.
    let nodeWait = 50
    const keys = makeDeviceKey()
    const asked = await askToLink({
      url: server.url,
      key: keys.publicKey,
      label: 'node',
      kind: 'node',
    })
    await server.link.claim(asked.user_code)!.finish(true)
    const polled = await pollOnce(server.url, asked.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const node = new LinkClient({
      url: server.url,
      device: polled.linked.device,
      sign: (text) => signWith(keys.privateKey, text),
      backoff: () => nodeWait,
      node: {
        ask: async () => {
          throw new Error('nothing asked here')
        },
        attach: async (lane, _mode, bytes) => {
          opened.push(lane)
          queueMicrotask(() => bytes(new TextEncoder().encode(`box lane ${opened.length}\r\n`)))
          return { write: () => {}, resize: () => {}, close: () => {} }
        },
      },
    })
    stops.push(() => node.close())
    node.connect()
    await vi.waitFor(() => expect(server.backend.nodes.size).toBe(1))
    // The laptop after the node, as it is on a server that has been up a while.
    const { client } = await laptopOn(server)

    const io = fakeIo()
    const ended = attachLane(client, 'pay/fix/agent', 'take', io)
    await vi.waitFor(() => expect(io.shown).toContain('box lane 1'))
    nodeWait = 1_500
    await server.restart()
    expect(await ended).toEqual({ why: 'the node’s link dropped', lost: true })
    expect(io.rawness).toEqual([true, false])

    // Back, and the laptop linked before the node: opened again at once, as the
    // window does, it waits for the node rather than ending refused.
    await client.ready()
    expect(server.backend.nodes.size).toBe(0)
    const again = fakeIo()
    const reopened = attachLane(client, 'pay/fix/agent', 'take', again)
    await vi.waitFor(() => expect(again.shown).toContain('box lane 2'), { timeout: 5_000 })
    expect(opened).toEqual(['pay/fix/agent', 'pay/fix/agent'])
    again.press(String.fromCharCode(LET_GO))
    expect(await reopened).toEqual({ why: 'let go', lost: false })
  })

  // A server says it has no node yet by a code; one older than codes only in
  // its words, which are read as the code then and never where a code is.
  it.each([
    [
      'by its code, whatever its words',
      { why: 'nothing carries lanes here at the moment', code: 'no_node' as const },
    ],
    ['by its words, from a server older than codes', NO_NODE],
  ])('waits for a node the server says it has not got yet, %s', async (_how, refusal) => {
    const { server, client } = await linked()
    const real = server.backend.terminal.bind(server.backend)
    let refusals = 2
    server.backend.terminal = async (...args) => (refusals-- > 0 ? refusal : real(...args))
    const io = fakeIo()
    const ended = attachLane(client, SCRIPTED_LANE, 'take', io)
    await vi.waitFor(() => expect(io.shown).toContain(`$ takeing ${SCRIPTED_LANE}`), {
      timeout: 5_000,
    })
    expect(refusals).toBeLessThan(0)
    io.press(String.fromCharCode(LET_GO))
    expect(await ended).toEqual({ why: 'let go', lost: false })
  })

  it('does not wait where the code says otherwise, though the words are the no-node ones', async () => {
    const { server, client } = await linked()
    let asked = 0
    server.backend.terminal = async () => {
      asked++
      return { why: NO_NODE, code: 'node_dropped' as const }
    }
    await expect(
      attachLane(client, SCRIPTED_LANE, 'take', fakeIo(), { within: 2_000 }),
    ).rejects.toThrow(NO_NODE)
    expect(asked).toBe(1)
  })

  it('throws why where the lane is not there, never putting the terminal in raw mode', async () => {
    const { client } = await linked()
    const io = fakeIo()
    await expect(attachLane(client, 'demo/gone/agent', 'take', io)).rejects.toThrow(
      'there is no lane demo/gone/agent',
    )
    expect(io.rawness).toEqual([])
  })

  it('says the server did not answer, where it does not in time', async () => {
    const { client, stopServer } = await linked()
    await client.ready()
    await stopServer()
    await vi.waitFor(() => expect(client.status).not.toBe('open'))
    await expect(
      attachLane(client, SCRIPTED_LANE, 'take', fakeIo(), { within: 200, server: 'next' }),
    ).rejects.toThrow('next did not answer within 1 s')
  })
})
