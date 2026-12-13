import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import {
  createServer,
  type Server as HttpServer,
  type IncomingHttpHeaders,
  request,
} from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { makeDeviceKey } from '@tade/protocol/keys'
import type { NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { boxFor } from '../src/nodes.ts'
import { Server } from '../src/server.ts'

// A preview through a whole server: `boxes.previews` read from its config,
// the preview's host taken before any route of the desk's, the task's page
// listing it, entered with the desk's session, and carried into the box by
// the node holding it — here a stand-in whose `reach` dials a dev server on
// this machine, as the node's dialer does inside a box.

const TASK = 'pay/ui'
/** What the box's test recorded: more than one piece of `take`. */
const VIDEO = Buffer.alloc(70_000, 9)
let dev: HttpServer
let devPort: number
let server: Server
let token: string

beforeAll(async () => {
  dev = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end(`dev server: ${req.url} as ${req.headers.host}`)
  })
  await new Promise<void>((resolve) => dev.listen(0, '127.0.0.1', resolve))
  devPort = (dev.address() as AddressInfo).port

  const home = tmp('tade-server-previews-')
  writeFileSync(join(home, 'config.yaml'), 'boxes:\n  previews: preview.test\n')
  const dir = taskDir(home, TASK)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${TASK}\nproject: pay\nintent_spoken: make the checkout\ntitle: UI\ncreated: 2026-12-13T08:00:00.000Z\nparked: false\n`,
  )
  server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  const device = await server.linked!.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: 'the desk',
    kind: 'local',
  })
  token = server.linked!.sessionFor(device.id).token
  const session: NodeSession = {
    device: 'd_node',
    ask: (async (verb: NodeVerb, body: unknown) => {
      if (verb === 'boxes')
        return { boxes: [{ box: boxFor(TASK), task: TASK, state: 'running', lanes: [] }] }
      if (verb === 'take') {
        const { path, offset } = body as { path: string; offset: number }
        if (path !== 'test-results/checkout/video.webm')
          throw new Error(`${path} could not be read`)
        return {
          size: VIDEO.length,
          sha: createHash('sha256').update(VIDEO).digest('hex'),
          offset,
          base64: VIDEO.subarray(offset, offset + 30_000).toString('base64'),
        }
      }
      throw new Error(`not asked here: ${verb}`)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async (box, port, bytes, ended) => {
      if (box !== boxFor(TASK)) return `there is no box ${box} on this node`
      return new Promise((resolve) => {
        const socket = connect(port, '127.0.0.1')
        socket.once('connect', () =>
          resolve({ write: (d) => socket.write(d), resize: () => {}, close: () => socket.end() }),
        )
        socket.once('error', () => resolve(`nothing listens on port ${port} in the box`))
        socket.on('data', (data: Buffer) => bytes(new Uint8Array(data)))
        socket.on('close', () => ended('the connection closed'))
      })
    },
  }
  server.nodes.join({} as never, session)
})

afterAll(async () => {
  await server.close()
  dev.closeAllConnections()
  await new Promise((resolve) => dev.close(resolve))
})

function get(
  host: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: server.port, path, headers: { host, ...headers } },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

it('serves a task’s preview at its own host, entered from the desk, and nothing of the desk’s there', async () => {
  const one = await server.previews.offer({ task: TASK, port: devPort, label: 'checkout' })
  expect(one.url).toBe(`http://${one.host}:${server.port}/`)
  const desk = `http://127.0.0.1:${server.port}`
  const bearer = { authorization: `Bearer ${token}` }

  // The task's page lists it, for whoever may read the task — and nobody else.
  const shown = (await (
    await fetch(`${desk}/v1/shown?task=${TASK}`, { headers: bearer })
  ).json()) as {
    previews: { id: string; url: string }[]
  }
  expect(shown.previews.map((p) => p.id)).toEqual([one.id])
  expect((await fetch(`${desk}/v1/shown?task=${TASK}`)).status).toBe(401)

  // Entered with the desk's session: a code, spent at the preview's host for its cookie.
  const entered = await fetch(`${desk}/v1/previews/enter`, {
    method: 'POST',
    headers: { ...bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ preview: one.id }),
  })
  const at = new URL(((await entered.json()) as { at: string }).at)
  expect(at.host).toBe(`${one.host}:${server.port}`)
  const spent = await get(at.host, `${at.pathname}${at.search}`)
  expect(spent.status).toBe(303)
  const cookie = String(spent.headers['set-cookie']).split(';')[0] as string

  const page = await get(at.host, '/index.html', { cookie })
  expect(page.body).toBe(`dev server: /index.html as localhost:${devPort}`)
  // A desk route asked at the preview's host is the box's to answer, never the desk's.
  expect((await get(at.host, '/v1/me', { cookie })).body).toBe(
    `dev server: /v1/me as localhost:${devPort}`,
  )
  expect((await get(at.host, '/v1/me')).status).toBe(401)

  // Its box stopped, it is gone with it.
  await server.append({
    type: 'box_stopped',
    task: TASK,
    detail: { node: 'd_node', box: boxFor(TASK) },
  })
  await expect
    .poll(async () => (await get(at.host, '/', { cookie })).status, { timeout: 5_000 })
    .toBe(404)
})

it('keeps what the box’s test recorded and plays it to whoever may read the task', async () => {
  const kept = await server.recordings.keep({
    task: TASK,
    paths: ['test-results/checkout/video.webm'],
    label: 'checkout',
  })
  expect(server.recordingOnDesk(TASK, kept.id)).toBe(
    `http://127.0.0.1:${server.port}/desk/tasks/pay/ui#recording-${kept.id}`,
  )
  const desk = `http://127.0.0.1:${server.port}`
  const bearer = { authorization: `Bearer ${token}` }
  const shown = (await (
    await fetch(`${desk}/v1/shown?task=${TASK}`, { headers: bearer })
  ).json()) as {
    recordings: { id: string; files: { name: string; bytes: number }[] }[]
  }
  expect(shown.recordings).toEqual([
    expect.objectContaining({ id: kept.id, files: [{ name: 'video.webm', bytes: VIDEO.length }] }),
  ])
  const file = `${desk}/v1/recordings/${kept.id}/video.webm?task=${TASK}`
  const played = await fetch(file, { headers: bearer })
  expect(played.headers.get('content-type')).toBe('video/webm')
  expect(played.headers.get('content-security-policy')).toContain('sandbox')
  expect(Buffer.from(await played.arrayBuffer())).toEqual(VIDEO)
  expect((await fetch(file)).status).toBe(401)
  expect(
    (await fetch(`${desk}/v1/recordings/${kept.id}/other.webm?task=${TASK}`, { headers: bearer }))
      .status,
  ).toBe(404)
  // Nothing of a task this person may not read: it has nothing shown, and nothing plays.
  expect(
    await (await fetch(`${desk}/v1/shown?task=pay/someone-elses`, { headers: bearer })).json(),
  ).toEqual({ previews: [], recordings: [] })
})
