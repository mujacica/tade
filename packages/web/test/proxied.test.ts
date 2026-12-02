import type { Server } from 'node:http'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HEADER_MS, peerOf, readsProxyHeaders } from '../src/proxied.ts'
import { serverFor } from '../src/request.ts'

// Reading a PROXY header off the front of a connection, on a real server and
// real sockets. Which bytes are a header is `proxy-protocol.test.ts`'s, and
// that the public listener reads them is `public.test.ts`'s — over a Unix
// socket in a setgid folder, which not every machine allows (`setgid.ts`). The
// reading is the same on any socket, so it is held wherever the suite runs.

const servers: Server[] = []
const sockets: Socket[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const socket of sockets.splice(0)) socket.destroy()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
})

/** A server that reads headers, whose answer is the address it was told and what it was sent. */
async function up(): Promise<{ port: number; said: string[]; server: Server }> {
  const said: string[] = []
  const server = serverFor('public', async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    res.end(`${peerOf(req.socket) ?? 'nobody'} ${req.method} ${req.url} ${body}`)
  })
  readsProxyHeaders(server, (words) => said.push(words))
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { port: (server.address() as AddressInfo).port, said, server }
}

/** Caddy's own version 2 header, for an IPv4 client. */
function header(from: string): Buffer {
  const head = Buffer.from('0d0a0d0a000d0a515549540a2111000c', 'hex')
  const body = Buffer.alloc(12)
  for (const [at, part] of from.split('.').entries()) body[at] = Number(part)
  return Buffer.concat([head, body])
}

const post = (body: string, connection = 'close') =>
  Buffer.from(
    `POST /x HTTP/1.1\r\nHost: a\r\nConnection: ${connection}\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
  )

async function dial(port: number): Promise<{ socket: Socket; heard: Promise<string> }> {
  const socket = connect(port, '127.0.0.1')
  sockets.push(socket)
  const heard = new Promise<string>((done) => {
    let got = ''
    socket.on('data', (chunk) => (got += chunk))
    socket.on('error', () => {})
    socket.on('close', () => done(got))
  })
  await new Promise<void>((done) => socket.once('connect', done))
  return { socket, heard }
}

/** Write this in order, each part a write of its own once the one before has gone. */
async function write(socket: Socket, ...parts: Buffer[]): Promise<void> {
  for (const part of parts) {
    await new Promise<void>((done) => socket.write(part, () => done()))
    await new Promise<void>((done) => setImmediate(done))
  }
}

describe('a connection that begins with a header', () => {
  it('is the client’s the header names, with the request after it whole', async () => {
    const { port, said } = await up()
    const { socket, heard } = await dial(port)
    await write(socket, Buffer.concat([header('203.0.113.7'), post('hello')]))
    expect(await heard).toContain('203.0.113.7 POST /x hello')
    expect(said).toEqual([])
  })

  it('is read however it arrives: a byte at a time, and the request apart from it', async () => {
    const { port } = await up()
    const { socket, heard } = await dial(port)
    const bytes = [...header('198.51.100.9')].map((byte) => Buffer.from([byte]))
    await write(socket, ...bytes, post('later'))
    expect(await heard).toContain('198.51.100.9 POST /x later')
  })

  it('is that client’s for every request on it, and no other connection’s', async () => {
    const { port } = await up()
    const first = await dial(port)
    await write(first.socket, header('203.0.113.7'), post('one', 'keep-alive'), post('two'))
    const heard = await first.heard
    expect(heard).toContain('203.0.113.7 POST /x one')
    expect(heard).toContain('203.0.113.7 POST /x two')
    const second = await dial(port)
    await write(second.socket, Buffer.concat([header('198.51.100.9'), post('three')]))
    expect(await second.heard).toContain('198.51.100.9 POST /x three')
  })
})

describe('a connection with none', () => {
  it('is answered as nobody’s, and said once however many there are', async () => {
    const { port, said } = await up()
    for (let n = 0; n < 3; n++) {
      const { socket, heard } = await dial(port)
      await write(socket, post('plain'))
      expect(await heard).toContain('nobody POST /x plain')
    }
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('not sending the PROXY header')
  })
})

describe('a connection that never becomes a request', () => {
  it('is closed unanswered where its header is not one, and said once', async () => {
    const { port, said } = await up()
    for (let n = 0; n < 2; n++) {
      const { socket, heard } = await dial(port)
      await write(socket, Buffer.concat([Buffer.from('PROXY TCP4 nonsense\r\n'), post('x')]))
      expect(await heard).toBe('')
    }
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('closed a connection whose PROXY header was')
  })

  it('is closed where it ends part of the way through one', async () => {
    const { port, said } = await up()
    const { socket, heard } = await dial(port)
    socket.end(header('203.0.113.7').subarray(0, 10))
    expect(await heard).toBe('')
    expect(said).toEqual([])
  })

  it('is closed once it has taken as long as it may, and not before', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { port, server } = await up()
    const met = new Promise<Socket>((done) => server.once('connection', done))
    const { socket, heard } = await dial(port)
    const there = await met
    await write(socket, header('203.0.113.7').subarray(0, 10))
    vi.advanceTimersByTime(HEADER_MS - 1)
    expect(there.destroyed).toBe(false)
    vi.advanceTimersByTime(1)
    expect(there.destroyed).toBe(true)
    expect(await heard).toBe('')
  })

  it('is closed with everything else, though it is not the HTTP server’s yet', async () => {
    const { port, server } = await up()
    const met = new Promise<Socket>((done) => server.once('connection', done))
    const { socket, heard } = await dial(port)
    const there = await met
    await write(socket, header('203.0.113.7').subarray(0, 10))
    server.closeAllConnections()
    expect(there.destroyed).toBe(true)
    expect(await heard).toBe('')
  })
})
