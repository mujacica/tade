import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { type AddressInfo, createServer as createTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import type { NodeTerminal } from '@tade/protocol/client'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NodeAgent } from '../src/node.ts'
import { reachIn } from '../src/reach.ts'

// A port inside a box, reached the way a preview reaches it: a dialer run in
// the box by `program`, carrying one connection over its stdio. A box that
// contains nothing (`none`) shares this machine's loopback, so a server
// listening here is a server listening "in the box".

const dir = mkdtempSync(join(tmpdir(), 'tade-reach-'))
let web: Server
let port: number

beforeAll(async () => {
  web = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end(`the dev server, asked ${req.method} ${req.url}`)
  })
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
  port = (web.address() as AddressInfo).port
})
afterAll(async () => {
  await new Promise((resolve) => web.close(resolve))
  rmSync(dir, { recursive: true, force: true })
})

/** A port nothing listens on. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createTcp()
    s.listen(0, '127.0.0.1', () => {
      const { port: got } = s.address() as AddressInfo
      s.close(() => resolve(got))
    })
  })
}

async function aBox(id: string) {
  const provider = new NoneProvider({ root: join(dir, 'boxes') })
  return provider.create({ id, task: 'demo/preview', env: {}, egress: null })
}

describe('reaching a port inside a box', () => {
  it('carries a request in and its answer out, and says when the connection closed', async () => {
    const box = await aBox('reach-1')
    let back = ''
    let ended: string | null = null
    const side = await reachIn(
      box,
      port,
      (data) => (back += new TextDecoder().decode(data)),
      (why) => (ended = why),
    )
    if (typeof side === 'string') throw new Error(side)
    side.write(
      new TextEncoder().encode('GET /hello HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'),
    )
    await expect.poll(() => ended, { timeout: 10_000 }).toBe('the connection closed')
    expect(back).toMatch(/^HTTP\/1\.1 200 OK/)
    expect(back).toContain('the dev server, asked GET /hello')
  })

  it('ends the connection inside when the far end lets go', async () => {
    const box = await aBox('reach-2')
    let ended: string | null = null
    const side = (await reachIn(
      box,
      port,
      () => {},
      (why) => (ended = why),
    )) as NodeTerminal
    expect(typeof side).toBe('object')
    side.close()
    await expect.poll(() => ended, { timeout: 10_000 }).toBe('the connection closed')
  })

  it('holds back what the port sends while paused, and carries all of it once resumed', async () => {
    const total = 32 * 1024 * 1024
    let blocked = false
    let finished = false
    const big = createServer((_req, res) => {
      res.on('finish', () => (finished = true))
      res.writeHead(200, { 'content-length': String(total) })
      const chunk = Buffer.alloc(1024 * 1024, 7)
      let written = 0
      const more = () => {
        while (written < total) {
          written += chunk.length
          if (!res.write(chunk)) {
            blocked = true
            return void res.once('drain', more)
          }
        }
        res.end()
      }
      more()
    })
    await new Promise<void>((resolve) => big.listen(0, '127.0.0.1', resolve))
    try {
      const box = await aBox('reach-5')
      let back = 0
      let ended: string | null = null
      const side = (await reachIn(
        box,
        (big.address() as AddressInfo).port,
        (data) => (back += data.length),
        (why) => (ended = why),
      )) as NodeTerminal
      side.pause?.()
      side.write(new TextEncoder().encode('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'))
      // The dev server is made to wait, with most of its answer not yet carried.
      await expect.poll(() => blocked, { timeout: 10_000 }).toBe(true)
      // Nothing more is carried while paused: not a byte across a whole other
      // connection into the box made and answered, which takes long enough to
      // carry megabytes of the rest were it not held back.
      const roundTrip = async () => {
        let other: string | null = null
        const asked = (await reachIn(
          box,
          port,
          () => {},
          (why) => (other = why),
        )) as NodeTerminal
        asked.write(
          new TextEncoder().encode('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'),
        )
        await expect.poll(() => other, { timeout: 10_000 }).toBe('the connection closed')
      }
      await roundTrip()
      const carried = back
      await roundTrip()
      expect(back).toBe(carried)
      expect(finished).toBe(false)
      expect(back).toBeLessThan(total)
      side.resume?.()
      await expect.poll(() => ended, { timeout: 30_000 }).toBe('the connection closed')
      expect(back).toBeGreaterThan(total)
    } finally {
      big.closeAllConnections()
      await new Promise((resolve) => big.close(resolve))
    }
  })

  it('says what was written has gone on only once a port that stopped reading takes it', async () => {
    const total = 32 * 1024 * 1024
    let taken = 0
    let reading: (() => void) | null = null
    const slow = createTcp((socket) => {
      // Reads nothing until told to: what is written in fills every buffer on the way.
      socket.pause()
      socket.on('data', (data) => (taken += data.length))
      reading = () => socket.resume()
    })
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve))
    try {
      const box = await aBox('reach-6')
      const side = (await reachIn(
        box,
        (slow.address() as AddressInfo).port,
        () => {},
        () => {},
      )) as NodeTerminal
      let gone = false
      side.write(new Uint8Array(total))
      side.sent?.(() => (gone = true))
      await expect.poll(() => reading !== null, { timeout: 10_000 }).toBe(true)
      // Not gone on across a whole other connection into the box made and
      // answered: the port has taken none of it, so the dialer cannot either.
      let other: string | null = null
      const asked = (await reachIn(
        box,
        port,
        () => {},
        (why) => (other = why),
      )) as NodeTerminal
      asked.write(
        new TextEncoder().encode('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'),
      )
      await expect.poll(() => other, { timeout: 10_000 }).toBe('the connection closed')
      expect(gone).toBe(false)
      expect(taken).toBe(0)
      ;(reading as unknown as () => void)()
      await expect.poll(() => gone, { timeout: 30_000 }).toBe(true)
      // And at once where nothing is waiting to be taken.
      let again = false
      side.sent?.(() => (again = true))
      expect(again).toBe(true)
      side.close()
    } finally {
      await new Promise((resolve) => slow.close(resolve))
    }
  })

  it('says nothing listens, in words, rather than opening', async () => {
    const box = await aBox('reach-3')
    const nothing = await freePort()
    expect(
      await reachIn(
        box,
        nothing,
        () => {},
        () => {},
      ),
    ).toBe(`nothing listens on port ${nothing} in the box`)
    expect(
      await reachIn(
        box,
        0,
        () => {},
        () => {},
      ),
    ).toBe('0 is not a port')
  })
})

describe('a node reaching into its boxes', () => {
  it('reaches a box it holds, never its relay, and no box it does not', async () => {
    const relayPort = await freePort()
    const node = await NodeAgent.open({
      home: join(dir, 'node'),
      name: 'reach-test',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? 'sk-ant-api03-FAKE-reach' : undefined),
      routes: ROUTES,
      makeIndex: makeScriptedIndex,
      relayPort,
    })
    try {
      const box = await node.start({
        id: 'box-r',
        task: 'demo/preview',
        person: 'u_amir',
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      expect(
        await node.reach(
          'box-r',
          relayPort,
          () => {},
          () => {},
        ),
      ).toBe(`port ${relayPort} is box-r's way out, which nothing outside it may reach`)
      expect(
        await node.reach(
          'box-gone',
          port,
          () => {},
          () => {},
        ),
      ).toBe('there is no box box-gone on this node')
      let back = ''
      const side = await node.reach(
        'box-r',
        port,
        (data) => (back += new TextDecoder().decode(data)),
        () => {},
      )
      if (typeof side === 'string') throw new Error(side)
      side.write(new TextEncoder().encode('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'))
      await expect.poll(() => back, { timeout: 10_000 }).toContain('the dev server, asked GET /')

      // A file a test made in it, taken out a piece at a time and whole.
      const video = Buffer.alloc(100_000, 7)
      await box.write(`${box.info.workdir}/test-results/video.webm`, video)
      const pieces: Buffer[] = []
      let offset = 0
      let size = -1
      while (size < 0 || offset < size) {
        const piece = await node.take({ box: 'box-r', path: 'test-results/video.webm', offset })
        size = piece.size
        pieces.push(Buffer.from(piece.base64, 'base64'))
        offset += pieces.at(-1)?.length ?? 0
      }
      expect(pieces.length).toBeGreaterThan(1)
      expect(Buffer.concat(pieces)).toEqual(video)
      await expect(node.take({ box: 'box-r', path: 'nothing.webm', offset: 0 })).rejects.toThrow(
        /nothing.webm could not be read in box-r/,
      )
      await expect(
        node.take({ box: 'box-r', path: 'test-results/video.webm', offset: 30_000 }),
      ).rejects.toThrow(/was not begun/)
      await expect(node.take({ box: 'box-gone', path: 'x', offset: 0 })).rejects.toThrow(
        'there is no box box-gone on this node',
      )
    } finally {
      // close() lets go of a box without ending it, so its relay would outlive the test.
      await node.stop('box-r')
      await node.close()
    }
  })
})
