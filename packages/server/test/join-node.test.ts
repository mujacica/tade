import { makeDeviceKey } from '@tade/protocol/keys'
import { joinWithToken } from '@tade/protocol/linking'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { socketPath } from '../src/home.ts'
import { Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'

// A node set up by a script (design §11): the owner asks the server's own
// socket for a one-time token (`tade server node-token`), the node joins with
// it (`tade node join <url> --token`), and the server lists its nodes and
// drains one by name (`tade server nodes`, `tade server drain`).

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

describe('a node joined with a token', () => {
  it('is enrolled once for a token asked of the socket, and what is not linked cannot be drained', async () => {
    const home = tmp('tade-server-join-')
    const server = await Server.open({
      home,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port as number}`
    const socket = socketPath(home)

    const minted = await ask(socket, { op: 'join-token' })
    expect(String(minted.token)).toMatch(/^tj_/)
    const joined = await joinWithToken({
      url,
      token: String(minted.token),
      key: makeDeviceKey().publicKey,
      label: 'far',
    })
    expect(server.linked?.devicesOf(joined.user).map((one) => one.id)).toContain(joined.device)
    await expect(
      joinWithToken({
        url,
        token: String(minted.token),
        key: makeDeviceKey().publicKey,
        label: 'again',
      }),
    ).rejects.toThrow(/410/)

    // Enrolled is not linked: it has said nothing over tade/1 yet.
    expect((await ask(socket, { op: 'nodes' })).nodes).toEqual([])
    await expect(ask(socket, { op: 'drain', node: 'far', draining: true })).rejects.toThrow(
      'no node called far is linked to this server now',
    )
  })

  it('is called node-2 where a node called node is linked already, joined or through the socket', async () => {
    const home = tmp('tade-server-join-names-')
    const server = await Server.open({
      home,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port as number}`
    const socket = socketPath(home)

    const enrolled = await ask(socket, {
      op: 'enrol',
      ask: { key: makeDeviceKey().publicKey, label: 'node', kind: 'node' },
    })
    expect(enrolled.label).toBe('node')
    const joined = await joinWithToken({
      url,
      token: String((await ask(socket, { op: 'join-token' })).token),
      key: makeDeviceKey().publicKey,
      label: 'node',
    })
    expect(joined.label).toBe('node-2')
    const again = await ask(socket, {
      op: 'enrol',
      ask: { key: makeDeviceKey().publicKey, label: 'node', kind: 'node' },
    })
    expect(again.label).toBe('node-3')
    expect(
      server.linked
        ?.devicesOf(server.owner)
        .filter((one) => one.kind === 'node')
        .map((one) => one.label)
        .sort(),
    ).toEqual(['node', 'node-2', 'node-3'])
  })
})
