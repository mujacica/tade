import { PassThrough } from 'node:stream'
import { makeDeviceKey } from '@tade/protocol/keys'
import { clientOf } from '@tade/protocol/linked'
import { Server } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { bridgeMcp } from '../src/server-mcp.ts'

// `tade server mcp`: an MCP client on a linked machine reaches the server's MCP
// server over stdio, as that machine's device — a session signed for with its
// own key, never a token pasted into the client's config.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

/** Run the bridge over these lines, and what it wrote. */
async function bridged(
  link: Parameters<typeof bridgeMcp>[0]['link'],
  lines: unknown[],
  fetcher?: typeof fetch,
): Promise<{ out: unknown[]; trouble: string[] }> {
  const input = new PassThrough()
  const out: unknown[] = []
  const trouble: string[] = []
  const done = bridgeMcp({
    link,
    input,
    write: (line) => {
      expect(line).not.toContain('\n')
      out.push(JSON.parse(line))
    },
    trouble: (message) => trouble.push(message),
    ...(fetcher ? { fetch: fetcher } : {}),
  })
  for (const line of lines)
    input.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`)
  input.end()
  await done
  return { out, trouble }
}

it('carries an MCP client’s lines to the server as this machine, and its answers back', async () => {
  const server = await Server.open({
    home: tmp('tade-server-mcp-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  const url = `http://127.0.0.1:${server.port}`
  const key = makeDeviceKey()
  const device = await server.linked!.enrol('u_1', {
    key: key.publicKey,
    label: 'laptop',
    kind: 'local',
  })
  const client = clientOf({
    name: 'next',
    url,
    device: device.id,
    user: 'u_1',
    key,
    linked: device.linked,
  })
  try {
    const { out } = await bridged({ url, bearer: (fresh) => client.bearer(fresh) }, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      'not json',
    ])
    const byId = new Map(out.map((one) => [(one as { id: unknown }).id, one]))
    expect(byId.get(1)).toMatchObject({ result: { serverInfo: { name: 'tade' } } })
    expect(
      (byId.get(2) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name),
    ).toEqual(['task_create', 'task_status', 'knowledge_ask', 'task_say'])
    expect(byId.get(null)).toMatchObject({ error: { code: -32700 } })
    // The notification was taken and answered with nothing.
    expect(out).toHaveLength(3)

    // Revoked in the desk: the machine's sessions end, and the client is told so in words.
    await server.linked!.revoke(device.id)
    const after = await bridged({ url, bearer: (fresh) => client.bearer(fresh) }, [
      { jsonrpc: '2.0', id: 3, method: 'ping' },
    ])
    expect(after.out).toEqual([
      {
        jsonrpc: '2.0',
        id: 3,
        error: { code: -32603, message: 'the server no longer knows this device' },
      },
    ])
  } finally {
    await client.close()
  }
})

it('signs for a new session where the server refused the last, once', async () => {
  const minted: boolean[] = []
  const seen: string[] = []
  const link = {
    url: 'https://next.tade.example',
    bearer: async (fresh?: boolean) => {
      minted.push(fresh === true)
      return fresh ? 'new-session' : 'old-session'
    },
  }
  const fetcher = (async (_: unknown, init: RequestInit) => {
    const auth = new Headers(init.headers).get('authorization') ?? ''
    seen.push(auth)
    if (auth === 'Bearer old-session') return new Response('{"why":"ended"}', { status: 401 })
    return new Response('{ "jsonrpc": "2.0",\n "id": 7, "result": {} }', { status: 200 })
  }) as typeof fetch
  const { out } = await bridged(link, [{ jsonrpc: '2.0', id: 7, method: 'ping' }], fetcher)
  expect(out).toEqual([{ jsonrpc: '2.0', id: 7, result: {} }])
  expect(minted).toEqual([false, true])
  expect(seen).toEqual(['Bearer old-session', 'Bearer new-session'])

  // A notification the server could not take is said, since nobody waits on an answer to it.
  const down = (async () => new Response('{"why":"no"}', { status: 500 })) as typeof fetch
  const { out: none, trouble } = await bridged(
    link,
    [{ jsonrpc: '2.0', method: 'notifications/initialized' }],
    down,
  )
  expect(none).toEqual([])
  expect(trouble).toEqual(['a notification did not reach the server: the server answered 500: no'])
})
