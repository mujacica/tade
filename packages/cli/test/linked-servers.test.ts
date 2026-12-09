import { join } from 'node:path'
import { serverMachine } from '@tade/app/servers'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { ScriptedServer } from '@tade/protocol/scripted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { linkedServers } from '../src/linked-servers.ts'

// The window's linked servers, read over `tade/1` from the protocol's scripted
// server: live, then from the copy kept here once the server has gone.

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

async function linkedTo(server: ScriptedServer, home: string, name: string): Promise<void> {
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
  await keepLinked(join(home, 'servers', name), {
    name,
    url: server.url,
    ...polled.linked,
    key,
    linked: '2026-12-09T12:00:00.000Z',
  })
}

describe('the linked servers the window reads', () => {
  it('reads each one’s tasks live, then shows the copy kept here once it has gone', async () => {
    const server = new ScriptedServer()
    await server.start()
    let up = true
    stops.push(async () => {
      if (up) await server.stop()
    })
    const home = tmp('tade-linked-servers-')
    await linkedTo(server, home, 'next')

    const source = linkedServers(home)
    stops.push(() => source.close())
    let told = 0
    source.open(() => told++)
    await vi.waitFor(() => {
      const [one] = source.held()
      expect(one?.link).toBe('live')
      expect(one?.lines.map((line) => line.task)).toEqual(['demo/one', 'demo/two'])
    })
    expect(told).toBeGreaterThan(0)
    const first = source.held()
    expect(source.held()).toBe(first)

    server.backend.happen('demo/two')
    await vi.waitFor(() => expect(source.held()[0]?.lines).toHaveLength(3))
    const machine = serverMachine(source.held()[0]!)
    expect(machine.projects.map((one) => one.agents.map((agent) => agent.id))).toEqual([
      ['demo/one', 'demo/two'],
    ])

    await source.close()
    await server.stop()
    up = false

    // Offline: what was read is drawn from the copy, and the link says it is not up.
    const again = linkedServers(home)
    stops.push(() => again.close())
    again.open(() => {})
    await vi.waitFor(() => expect(again.held()[0]?.lines).toHaveLength(3))
    await vi.waitFor(() => expect(again.held()[0]?.link).not.toBe('live'))
  })

  it('says it where the servers it is linked to cannot be read, rather than drawing none', async () => {
    const source = linkedServers(tmp('tade-linked-servers-'), {
      list: async () => {
        throw new Error('device.json does not say which server and device this is')
      },
    })
    stops.push(() => source.close())
    source.open(() => {})
    await vi.waitFor(() =>
      expect(source.held()[0]?.said).toContain('device.json does not say which server'),
    )
  })
})
