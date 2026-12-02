import { request } from 'node:http'
import type { HistoryAsk, HistoryItem, HistoryPage } from '@tade/harnesses-core'
import { ChatPlaceSchema, FoundPageSchema, SnapshotSchema } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { type Entry, emptyTranscript, type Transcript } from '../../src/transcript.ts'
import { runRecordJob } from '../../src/wire/record.ts'
import { RecordBusy, type RecordDoor } from '../../src/wire/record-door.ts'
import { COOKIE, closeAll, DEVICE, machine, paired } from './away-harness.ts'

// Finding something in the whole conversation with Tade from away: a real
// listener, a real device list and the window's own halves. The record stands
// in, and its thread runs here (`record-door.test.ts` is the thread).

afterEach(closeAll)

function get(port: number, path: string, cookie: string | null = COOKIE) {
  return new Promise<{ status: number; body: unknown }>((done, failed) => {
    const headers = {
      host: `127.0.0.1:${port}`,
      'sec-fetch-site': 'same-origin',
      ...(cookie === null ? {} : { cookie }),
    }
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
        done({ status: res.statusCode ?? 0, body })
      })
    })
    req.on('error', failed)
    req.end()
  })
}

const AT = Date.parse('2026-10-08T14:00:00.000Z')
const held = (n: number): Entry => ({
  kind: 'said',
  text: `held ${n} about pears`,
  streaming: false,
  by: 'orchestrator',
  at: AT + (1_000 + n) * 1000,
})
const transcript = (over: Partial<Transcript> = {}): Transcript => ({
  ...emptyTranscript(),
  entries: Array.from({ length: 150 }, (_, n) => held(n)),
  earlier: { cursor: '4096', asking: false },
  ...over,
})

/** Two pages of a record: `4096`, and `2048` before it. */
async function record(ask: HistoryAsk): Promise<HistoryPage> {
  const first = ask.before === '2048' ? 0 : 60
  const items: HistoryItem[] = Array.from({ length: 60 }, (_, n) => ({
    kind: 'reply',
    text: `record ${first + n} about pears`,
    at: AT + (first + n) * 1000,
  }))
  return { items, earlier: first === 0 ? null : '2048' }
}
const door: RecordDoor = { ask: (job) => runRecordJob(job, record, () => false) }

const query = (words: string, before: string, from: string | null = null) =>
  `/api/chat/find?${new URLSearchParams({ q: words, before, ...(from === null ? {} : { from }) })}`

async function opened(over: Parameters<typeof machine>[0] = {}) {
  const one = await machine({
    talking: true,
    transcript: transcript(),
    history: record,
    record: door,
    ...over,
  })
  await paired(one.home, one.port)
  await one.away.open()
  return one
}

describe('finding something in the conversation from away', () => {
  it('looks through what the window holds and then its record, newest first, and opens there', async () => {
    const one = await opened()
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    const oldest = snapshot.chat[0]?.id ?? ''
    const said: string[] = []
    const places: (string | null)[] = []
    let from: string | null = null
    let last = { id: '', page: '' }
    for (let n = 0; n < 40; n += 1) {
      const body = (await get(one.port, query('pears', oldest, from))).body
      const got = FoundPageSchema.parse(body)
      said.push(...got.found.map((row) => row.said))
      places.push(...got.found.map((row) => row.page))
      const end = got.found.at(-1)
      if (end) last = { id: end.id, page: end.page ?? '' }
      from = got.next
      if (from === null) break
    }
    // The thirty the page was not sent, and then all of the record.
    expect(said).toEqual([
      ...Array.from({ length: 30 }, (_, n) => `held ${29 - n} about pears`),
      ...Array.from({ length: 120 }, (_, n) => `record ${119 - n} about pears`),
    ])
    expect(new Set(places.slice(0, 30))).toEqual(new Set([null]))
    expect(new Set(places.slice(30))).toEqual(new Set(['4096', '2048']))
    const path = `/api/chat/page?${new URLSearchParams({ page: last.page, around: last.id })}`
    const place = ChatPlaceSchema.parse((await get(one.port, path)).body)
    expect(place.rows.map((row) => row.id)).toContain(last.id)
    // None of it is held by the window afterwards.
    expect(one.transcript().entries).toHaveLength(150)
  })

  it('is asked nothing of a record the window has read to its beginning', async () => {
    const one = await opened({ transcript: transcript({ earlier: null }) })
    const body = (await get(one.port, query('record', 'z'))).body
    expect(FoundPageSchema.parse(body)).toMatchObject({ found: [], next: null })
  })

  it('reads from the end of the record where no place in it joins up', async () => {
    for (const over of [
      { transcript: transcript({ earlier: { cursor: '', asking: false } }) },
      // A window with no screen reads nothing back itself.
      { transcript: transcript({ earlier: null }), history: undefined },
    ]) {
      const one = await opened(over)
      const body = (await get(one.port, query('record', 'z'))).body
      expect(FoundPageSchema.parse(body).next).toBe('end')
    }
  })

  it('is only for a paired device, and only where talking is on', async () => {
    const one = await opened()
    for (const path of [query('pears', 'z'), '/api/chat/page?page=4096']) {
      expect((await get(one.port, path, null)).status).toBe(401)
    }
    const off = await opened({ talking: false })
    for (const path of [query('pears', 'z'), '/api/chat/page?page=4096']) {
      expect((await get(off.port, path)).body).toMatchObject({ why: 'off' })
    }
  })

  it('says the record could not be read, or is busy, and never that nothing was found', async () => {
    const broken = await opened({ record: { ask: () => Promise.reject(new Error('gone')) } })
    expect((await get(broken.port, query('pears', 'z'))).body).toMatchObject({ why: 'unread' })
    expect((await get(broken.port, '/api/chat/page?page=4096')).body).toMatchObject({
      why: 'unread',
    })
    const busy = await opened({ record: { ask: () => Promise.reject(new RecordBusy('full')) } })
    expect((await get(busy.port, query('pears', 'z'))).body).toMatchObject({ why: 'busy' })
  })
})

describe('who said a line', () => {
  it('is the name the person gave the device, and nothing more about it', async () => {
    const line = (from: string, n: number): Entry => ({
      kind: 'you',
      text: `hello ${n}`,
      images: [],
      at: AT + n,
      from,
    })
    const one = await opened({
      transcript: {
        ...emptyTranscript(),
        entries: [line(`device ${DEVICE}`, 1), line('device ffffffffffffffff', 2), line('you', 3)],
      },
    })
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    const names = snapshot.chat.map((row) => row.device)
    expect(names).toEqual(['iPhone', undefined, undefined])
  })
})
