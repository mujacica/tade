import { createServer, type RequestListener, type Server } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { callOver } from '../src/call.ts'
import type { Remote } from '../src/index.ts'

// One call over a real socket to a real listener: what is said of it depends
// on how the two ends close, which nothing pretended shows.

const REMOTE: Remote = {
  name: 'vps',
  address: 'vps',
  tade: 'tade',
  session: { device: 'd', cookie: 'd.c', csrf: 'x', host: 'localhost:1' },
}

/** Far more than a socket holds, so most of it is unsent when it is refused. */
const HUGE = { words: 'a'.repeat(5_000_000) }

let far: Server | null = null
const open: Duplex[] = []

afterEach(async () => {
  far?.closeAllConnections()
  await new Promise<void>((done) => (far === null ? done() : far.close(() => done())))
  far = null
  open.length = 0
})

/** A far end answering with `handle`, how many requests reached it, and how to reach it. */
async function farEnd(handle: RequestListener) {
  const at = { reached: 0 }
  far = createServer((req, res) => {
    at.reached += 1
    handle(req, res)
  })
  await new Promise<void>((done) => far?.listen(0, '127.0.0.1', done))
  const port = (far.address() as AddressInfo).port
  const dial = () =>
    new Promise<Duplex>((done, failed) => {
      const socket = connect({ host: '127.0.0.1', port })
      open.push(socket)
      socket.once('connect', () => done(socket))
      socket.once('error', failed)
    })
  return { at, dial }
}

describe('a call to another machine', () => {
  it('reads why a body was refused unread, every time, and sends it once', async () => {
    const { at, dial } = await farEnd((_req, res) => {
      res.writeHead(413, { 'content-type': 'application/json' })
      res.end('{"error":"too_big"}')
    })
    const tries = 40
    for (let n = 0; n < tries; n++) {
      const answer = await callOver(dial, REMOTE, '/api/act', HUGE)
      expect(answer).toEqual({ status: 413, body: { error: 'too_big' } })
    }
    expect(at.reached).toBe(tries)
    // Nothing is left open by it.
    expect(open.map((socket) => socket.destroyed)).toEqual(Array(tries).fill(true))
  })

  it.each([
    ['before its body was read', HUGE, (req: { destroy(): void }) => req.destroy()],
    ['once it was read', { words: 'go' }, null],
  ])('says a connection dropped %s, and asks once', async (_, body, drop) => {
    const { at, dial } = await farEnd((req, res) => {
      if (drop) drop(req)
      else req.resume().on('end', () => res.destroy())
    })
    await expect(callOver(dial, REMOTE, '/api/act', body)).rejects.toMatchObject({
      problem: 'failed',
      message: expect.stringContaining('the connection to vps dropped before it answered'),
      sent: true,
    })
    expect(at.reached).toBe(1)
  })

  it('is over with a stream that says its own end is an error, answered or too late', async () => {
    const { dial } = await farEnd((_req, res) => res.end('{}'))
    // As `ssh -W`'s is: two halves of one, ended while both are open.
    const halves = async () => {
      const socket = (await dial()) as never
      return Duplex.from({ readable: socket, writable: socket } as never)
    }
    const ended = (stream: Duplex) => new Promise((done) => stream.once('close', done))
    const answered = await halves()
    const over = ended(answered)
    await callOver(async () => answered, REMOTE, '/api/state', undefined)
    await over
    expect(() => answered.emit('error', new Error('late'))).not.toThrow()

    let open: (stream: Duplex) => void = () => {}
    const opening = new Promise<Duplex>((done) => {
      open = done
    })
    await expect(callOver(() => opening, REMOTE, '/api/state', undefined, 1)).rejects.toThrow(
      /did not answer within/,
    )
    const late = await halves()
    const gone = ended(late)
    open(late)
    await gone
    expect(() => late.emit('error', new Error('late'))).not.toThrow()
  })

  it('says a connection dropped part way through its answer', async () => {
    const { at, dial } = await farEnd((req, res) => {
      req.resume().on('end', () => {
        res.writeHead(200, { 'content-length': '100' })
        res.write('{"did":', () => res.destroy())
      })
    })
    await expect(callOver(dial, REMOTE, '/api/act', { words: 'go' })).rejects.toThrow(
      /the connection to vps dropped/,
    )
    expect(at.reached).toBe(1)
  })
})
