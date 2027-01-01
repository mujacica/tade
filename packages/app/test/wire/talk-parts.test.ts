import { request } from 'node:http'
import { performance } from 'node:perf_hooks'
import { PARTS_EVERY_MS, type Part } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyTranscript, fromThinker, type Transcript, youSaid } from '../../src/transcript.ts'
import { COOKIE, closeAll, type Machine, machine, paired } from './away-harness.ts'

// Tade's words on a page as they are written: what moved in the conversation
// goes to a page that asked, gathered into five frames a second, and costs a
// look at the streams where no page did.

const open: { destroy(): void }[] = []
afterEach(async () => {
  for (const one of open.splice(0)) one.destroy()
  await closeAll()
})

async function listening(
  path: string,
): Promise<{ one: Machine; parts: () => Part[]; frames: () => number }> {
  const one = await machine({ talking: true })
  await paired(one.home, one.port)
  await one.away.open()
  let got = ''
  await new Promise<void>((done) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: one.port,
        path,
        headers: { host: `127.0.0.1:${one.port}`, cookie: COOKIE, 'sec-fetch-site': 'same-origin' },
      },
      (res) => {
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          got += chunk
          if (got.includes('event: snapshot')) done()
        })
      },
    )
    req.on('error', () => {})
    req.end()
    open.push(req)
  })
  const sent = () => [...got.matchAll(/event: part\ndata: (.*)\n/g)]
  return {
    one,
    frames: () => sent().length,
    parts: () => sent().flatMap((found) => JSON.parse(found[1] ?? '[]') as Part[]),
  }
}

const AT = Date.parse('2026-12-01T10:00:00.000Z')
const delta = (transcript: Transcript, text: string) =>
  fromThinker(transcript, { type: 'delta', text }, AT + 1)

describe('the conversation, as it is written', () => {
  it('reaches a page that asked in pieces, in order, before any beat', async () => {
    const { one, parts } = await listening('/api/stream?parts=1')
    let talk = youSaid(emptyTranscript(), 'what is going on?', AT, [])
    one.moved(talk)
    await vi.waitFor(() => expect(parts()).toHaveLength(1))
    for (const word of ['Two ', 'agents ', 'are ', 'working. ']) {
      talk = delta(talk, word)
      one.moved(talk)
      await new Promise((resolve) => setTimeout(resolve, PARTS_EVERY_MS / 4))
    }
    await vi.waitFor(() => {
      const words = parts()
        .filter((each) => 'id' in each)
        .filter((each) => each.id.startsWith('2026-12-01T10:00:00.001'))
        .map((each) => ('row' in each ? (each.row.text?.words ?? '') : each.words))
      expect(words.join('')).toBe('Two agents are working. ')
    })
    const pieces = parts().filter((each) => 'was' in each)
    for (const each of pieces) expect(each).toMatchObject({ in: 'chat', was: expect.any(Number) })
  })

  it('gathers a reply of a thousand pieces into a few frames', async () => {
    const { one, frames, parts } = await listening('/api/stream?parts=1')
    let talk = youSaid(emptyTranscript(), 'go', AT, [])
    for (let at = 0; at < 1_000; at += 1) {
      talk = delta(talk, 'word ')
      one.moved(talk)
    }
    await vi.waitFor(() => expect(parts().length).toBeGreaterThan(0))
    expect(frames()).toBeLessThanOrEqual(2)
  })

  it('goes to no page that did not ask, and costs next to nothing then', async () => {
    const { one, frames } = await listening('/api/stream')
    let talk = youSaid(emptyTranscript(), 'go', AT, [])
    for (let at = 0; at < 290; at += 1) talk = youSaid(talk, `line ${at}`, AT + 10 + at, [])
    const began = performance.now()
    for (let at = 0; at < 5_000; at += 1) one.moved(talk)
    expect(performance.now() - began).toBeLessThan(250)
    await new Promise((resolve) => setTimeout(resolve, PARTS_EVERY_MS * 2))
    expect(frames()).toBe(0)
  })

  it('sends nothing once the listener is closed, or talking is turned off', async () => {
    const { one, frames } = await listening('/api/stream?parts=1')
    one.moved(youSaid(emptyTranscript(), 'go', AT, []))
    await one.away.stop()
    await new Promise((resolve) => setTimeout(resolve, PARTS_EVERY_MS * 2))
    expect(frames()).toBe(0)
    one.moved(emptyTranscript())
  })
})
