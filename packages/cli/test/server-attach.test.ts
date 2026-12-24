import { join } from 'node:path'
import { makeDeviceKey } from '@tade/protocol/keys'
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
  return { server, client, stopServer }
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
