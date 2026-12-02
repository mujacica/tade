import { request } from 'node:http'
import type { HistoryAsk, HistoryItem, HistoryPage } from '@tade/harnesses-core'
import { AGENT, AgentOutSchema, ChatPageSchema, SnapshotSchema } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { type Entry, emptyTranscript, type Transcript } from '../../src/transcript.ts'
import { runRecordJob } from '../../src/wire/record.ts'
import type { RecordDoor } from '../../src/wire/record-door.ts'
import { COOKIE, closeAll, machine, paired } from './away-harness.ts'

// The conversation with Tade read back to its beginning from away: everything
// said in it can be read on the phone, with nothing only in the window.
//
// **Real listener, real workbench, real device list, the window's own
// scrollback** (`Earlier`); what stands in is the records, because what is
// under test is that a page asking further back than it holds is answered out
// of them, and what of them leaves the machine.

afterEach(closeAll)

/** One `GET`, with everything the guard asks of a read on it. */
function get(port: number, path: string): Promise<{ status: number; body: unknown }> {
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
        res.on('end', () => {
          done({
            status: res.statusCode ?? 0,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
          })
        })
      },
    )
    req.on('error', failed)
    req.end()
  })
}

const AT = Date.parse('2026-10-08T14:00:00.000Z')

/** The newest 150 lines the window holds, with more in the record before them. */
function held(): Transcript {
  const entries: Entry[] = Array.from({ length: 150 }, (_, n) => ({
    kind: 'said',
    text: `held ${n}`,
    streaming: false,
    by: 'orchestrator',
    at: AT + (60 + n) * 1000,
  }))
  return { ...emptyTranscript(), entries, earlier: { cursor: '4096', asking: false } }
}

/** The orchestrator's record before what is held: sixty replies, and its beginning. */
function record(asked: (string | null)[]): (ask: HistoryAsk) => Promise<HistoryPage> {
  return async (ask) => {
    asked.push(ask.before ?? null)
    const items: HistoryItem[] = Array.from({ length: 60 }, (_, n) => ({
      kind: 'reply',
      text: `from the record ${n}`,
      at: AT + n * 1000,
    }))
    return { items, earlier: null }
  }
}

describe('the conversation with Tade, further back than a page holds', () => {
  it('is read out of the record the window reads its own scrollback from, to its first line', async () => {
    const asked: (string | null)[] = []
    const one = await machine({ talking: true, transcript: held(), history: record(asked) })
    await paired(one.home, one.port)
    await one.away.open()

    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    // The newest stretch, and the snapshot says there is more before it.
    expect(snapshot.chat).toHaveLength(120)
    expect(snapshot.you.talk?.earlier).toBe(true)
    expect(snapshot.pages.chat.omitted).toBe(30)

    const oldest = snapshot.chat[0]?.id ?? ''
    const page = ChatPageSchema.parse(
      (await get(one.port, `/api/chat?before=${encodeURIComponent(oldest)}`)).body,
    )
    // The thirty the snapshot left out and the sixty the record held: every
    // line before the oldest one the page had, oldest first.
    expect(page.rows.map((row) => row.text?.words)).toEqual([
      ...Array.from({ length: 60 }, (_, n) => `from the record ${n}`),
      ...Array.from({ length: 30 }, (_, n) => `held ${n}`),
    ])
    expect(page).toMatchObject({ earlier: false, why: null })
    expect(asked).toEqual(['4096'])
    // Read into the window's own conversation, so it is the window's too.
    expect(one.transcript().entries).toHaveLength(210)
    expect(one.transcript().earlier).toBeNull()

    // At the beginning, asking again reads nothing more.
    const first = page.rows[0]?.id ?? ''
    const none = ChatPageSchema.parse(
      (await get(one.port, `/api/chat?before=${encodeURIComponent(first)}`)).body,
    )
    expect(none).toMatchObject({ rows: [], earlier: false, why: null })
    expect(asked).toEqual(['4096'])
  })
})

describe('the conversation with Tade, at a window nobody sees that holds only the newest of it', () => {
  const SECRET = `sk-ant-${'a1B2c3D4'.repeat(6)}`
  /** Five pages of a record of 300 replies, each place in it the first reply that is not on it. */
  const pages = async (ask: HistoryAsk): Promise<HistoryPage> => {
    const end = ask.before === undefined || ask.before === null ? 300 : Number(ask.before)
    const start = end - 60
    const items: HistoryItem[] = Array.from({ length: 60 }, (_, n) => ({
      kind: 'reply',
      text: start + n === 100 ? `reply 100, and ${SECRET}` : `reply ${start + n}`,
      at: AT + (start + n) * 1000,
    }))
    return { items, earlier: start === 0 ? null : String(start) }
  }
  const door = (jobs: string[] = []): RecordDoor => ({
    ask: (job) => {
      jobs.push(job.kind)
      return runRecordJob(job, pages, () => false)
    },
  })
  const opened = async (over: Parameters<typeof machine>[0] = {}) => {
    const one = await machine({
      talking: true,
      transcript: emptyTranscript(),
      history: pages,
      record: door(),
      earlierHeld: 'newest',
      ...over,
    })
    await paired(one.home, one.port)
    await one.away.open()
    return one
  }
  const before = async (port: number, id: string) =>
    ChatPageSchema.parse((await get(port, `/api/chat?before=${encodeURIComponent(id)}`)).body)

  it('is read back to its first line, page by page, and none of it is kept', async () => {
    const one = await opened()
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    // The newest page, as a window opened again shows it, and more before it.
    expect(snapshot.chat).toHaveLength(60)
    expect(snapshot.you.talk?.earlier).toBe(true)
    const said = snapshot.chat.map((row) => row.text?.words ?? '')
    let id = snapshot.chat[0]?.id ?? ''
    let reads = 0
    for (let more = true; more && reads < 20; reads += 1) {
      const page = await before(one.port, id)
      expect(page.why).toBeNull()
      said.unshift(...page.rows.map((row) => row.text?.words ?? ''))
      id = page.rows[0]?.id ?? id
      more = page.earlier
    }
    expect(said.map((words) => Number(/reply (\d+)/.exec(words)?.[1]))).toEqual(
      Array.from({ length: 300 }, (_, n) => n),
    )
    // Cleaned as every other line sent out.
    expect(JSON.stringify(said)).not.toContain('a1B2c3D4')
    // The window still holds only the newest page.
    expect(one.transcript().entries).toHaveLength(60)
  })

  it('reads the page before one it sent from where that one ended', async () => {
    const jobs: string[] = []
    const asked: (string | null)[] = []
    const record: RecordDoor = {
      ask: (job) => {
        jobs.push(job.kind)
        if (job.kind === 'before') asked.push(job.from)
        return runRecordJob(job, pages, () => false)
      },
    }
    const one = await opened({ record })
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    let id = snapshot.chat[0]?.id ?? ''
    for (let n = 0; n < 3; n += 1) id = (await before(one.port, id)).rows[0]?.id ?? id
    expect(asked).toEqual(['240', '180', '120'])
  })

  it('finds a page it was never asked for, as after Tade started again', async () => {
    const one = await opened()
    const page = await before(one.port, `${new Date(AT + 150_000).toISOString()}#0`)
    expect(page.rows.at(-1)?.text?.words).toBe('reply 149')
    expect(page.earlier).toBe(true)
  })

  it('serves none of it where talking is off, and says where it could not be read', async () => {
    const off = await opened({ talking: false })
    expect(await before(off.port, `${new Date(AT).toISOString()}#0`)).toMatchObject({
      rows: [],
      why: 'off',
    })
    const one = await opened({ record: { ask: () => Promise.reject(new Error('gone')) } })
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    expect(await before(one.port, snapshot.chat[0]?.id ?? '')).toMatchObject({
      rows: [],
      earlier: true,
      why: 'unread',
    })
  })

  it('reads nothing back into itself, however often it is asked to', async () => {
    const jobs: string[] = []
    const one = await opened({ record: door(jobs) })
    expect(jobs).toEqual([])
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    for (let n = 0; n < 3; n += 1) await before(one.port, snapshot.chat[0]?.id ?? '')
    expect(one.transcript().entries).toHaveLength(60)
    expect(jobs).toEqual(['before', 'before', 'before'])
  })

  it('is not read that way by a window somebody sees', async () => {
    const jobs: string[] = []
    const one = await opened({ record: door(jobs), earlierHeld: 'all', transcript: held() })
    const snapshot = SnapshotSchema.parse((await get(one.port, '/api/snapshot')).body)
    await before(one.port, snapshot.chat[0]?.id ?? '')
    expect(jobs).toEqual([])
  })
})

describe('an agent’s newest page, which says where the rest is', () => {
  it('carries the cursor its record carries on from', async () => {
    const one = await machine({
      agentHistory: async () => ({
        items: [{ kind: 'reply', text: 'Done.', at: AT + 9000 }],
        earlier: '2048',
      }),
    })
    one.running(one.task)
    await paired(one.home, one.port)
    await one.away.open()
    // Asking is looking: the newest page is read on the beat after.
    await get(one.port, `/api/agent/${one.task}`)
    one.away.beat()
    let answer: Record<string, unknown> = {}
    for (let tries = 0; tries < 50; tries += 1) {
      answer = (await get(one.port, `/api/agent/${one.task}`)).body as Record<string, unknown>
      if ((answer.conversation as { turns?: unknown[] } | null)?.turns?.length) break
      await new Promise((done) => setTimeout(done, 10))
    }
    expect(answer.conversation).toMatchObject({ before: '2048' })
  })

  it('carries its newest stretch of moments, and where the ones before it are', async () => {
    const one = await machine()
    const many = AGENT.activity * 3
    for (let n = 0; n < many; n += 1) {
      await one.client.log.append({ type: 'tool_call', task: one.task, detail: { tool: 'Edit' } })
      await one.client.log.append({
        type: 'tool_call',
        task: 'app/other',
        detail: { tool: 'Read' },
      })
    }
    await one.refresh()
    await paired(one.home, one.port)
    await one.away.open()

    const answer = AgentOutSchema.parse((await get(one.port, `/api/agent/${one.task}`)).body)
    expect(answer.activity).toHaveLength(AGENT.activity)
    expect(answer.earlier).not.toBeNull()
  })
})
