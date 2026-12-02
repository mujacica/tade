import { request } from 'node:http'
import { ChatPageSchema, OFF_THREAD_FROM, SnapshotSchema } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { type Entry, emptyTranscript, type Transcript } from '../../src/transcript.ts'
import { COOKIE, closeAll, machine, paired } from './away-harness.ts'

// A large tool call in the conversation with Tade, as a phone is sent it: a
// real window's listener, real requests, and the real cleaning thread.

afterEach(closeAll)

function get(port: number, path: string): Promise<string> {
  return new Promise((done, failed) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, cookie: COOKIE, 'sec-fetch-site': 'same-origin' },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
      },
    )
    req.on('error', failed)
    req.end()
  })
}

const AT = Date.parse('2026-12-02T10:00:00.000Z')
const SECRET = 'sk-madeup0123456789abcdef'

/** A call handed four times what is cleaned off the thread, then `after` replies. */
function conversation(after: number): Transcript {
  const entries: Entry[] = [
    {
      kind: 'tool',
      id: 'toolu_large',
      tool: 'Write',
      input: { content: `key ${SECRET}\n`.repeat(OFF_THREAD_FROM / 8) },
      state: 'ok',
      result: 'ok',
      at: AT,
    } as Entry,
    ...Array.from(
      { length: after },
      (_, n): Entry => ({
        kind: 'said',
        text: `held ${n}`,
        streaming: false,
        by: 'orchestrator',
        at: AT + (n + 1) * 1000,
      }),
    ),
  ]
  return { ...emptyTranscript(), entries }
}

describe('a large tool call in the conversation with Tade', () => {
  it('crosses as a row at once, with its call, cleaned, on a beat after', async () => {
    const one = await machine({ talking: true, transcript: conversation(1) })
    await paired(one.home, one.port)
    await one.away.open()

    const first = await get(one.port, '/api/snapshot')
    expect(first).not.toContain(SECRET)
    const row = SnapshotSchema.parse(JSON.parse(first)).chat[0]
    expect(row).toMatchObject({ kind: 'tool', outcome: 'ok', call: null })

    await expect
      .poll(
        async () => {
          one.away.beat()
          const body = await get(one.port, '/api/snapshot')
          expect(body).not.toContain(SECRET)
          return SnapshotSchema.parse(JSON.parse(body)).chat[0]?.call?.input?.words.length ?? 0
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBeGreaterThan(OFF_THREAD_FROM / 2)
  }, 40_000)

  it('is in the answer to a page that reads back to it, which is asked for once', async () => {
    const one = await machine({ talking: true, transcript: conversation(150) })
    await paired(one.home, one.port)
    await one.away.open()
    const snapshot = SnapshotSchema.parse(JSON.parse(await get(one.port, '/api/snapshot')))
    const oldest = snapshot.chat[0]?.id ?? ''
    const body = await get(one.port, `/api/chat?before=${encodeURIComponent(oldest)}`)
    expect(body).not.toContain(SECRET)
    const row = ChatPageSchema.parse(JSON.parse(body)).rows[0]
    expect(row?.call?.input?.words.length).toBeGreaterThan(OFF_THREAD_FROM / 2)
  }, 40_000)
})
