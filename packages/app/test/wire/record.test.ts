import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type HistoryItem, historyIn } from '@tade/harnesses-core'
import { type ChatIn, ChatPlaceSchema, FoundPageSchema } from '@tade/web'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { passageOf, type RecordJob, runRecordJob, spotOf } from '../../src/wire/record.ts'
import { batchesOf } from '../../src/wire/web-finding.ts'

// What the record's thread does with one job, over a real file read by the same
// reader the harnesses read theirs with.

const AT = Date.parse('2026-01-01T00:00:00.000Z')
const SECRET = `sk-ant-${'a1B2c3D4'.repeat(6)}`

/** A question and an answer in turn, a minute apart, written to a file. */
async function record(turns: number, over: (n: number) => HistoryItem[] | null = () => null) {
  const file = join(tmp('tade-record-'), 'record.jsonl')
  const lines: string[] = []
  for (let n = 0; n < turns; n += 1) {
    const at = AT + n * 60_000
    const items = over(n) ?? [
      { kind: 'sent', text: `question ${n} about apples`, images: [], at },
      { kind: 'reply', text: `answer ${n}`, at: at + 1_000 },
    ]
    lines.push(JSON.stringify({ items, results: [], opens: true }))
  }
  await writeFile(file, `${lines.join('\n')}\n`)
  const asked: (string | null)[] = []
  const read = (ask: { limit: number; before?: string | null }) => {
    asked.push(ask.before ?? null)
    return historyIn(file, ask, (line) => JSON.parse(line))
  }
  return { read, asked }
}

const ON = {
  first: null,
  theirs: [],
  known: [],
  places: { work: null, tade: '/home/ada/.tade', home: '/home/ada' },
}
type Read = Awaited<ReturnType<typeof record>>['read']
const find = async (
  read: Read,
  words: string[],
  over: Partial<Extract<RecordJob, { kind: 'find' }>> = {},
  stopped = () => false,
) =>
  FoundPageSchema.parse(
    await runRecordJob({ kind: 'find', words, from: 'end', ...ON, ...over }, read, stopped),
  )
const place = async (
  read: Read,
  page: string,
  around: string | null = null,
  over: Partial<typeof ON> = {},
) =>
  ChatPlaceSchema.parse(
    await runRecordJob({ kind: 'place', page, around, ...ON, ...over }, read, () => false),
  )

describe('finding something in the record', () => {
  it('is everything that has the words, newest first, in pages, each once', async () => {
    const { read } = await record(400)
    const found: string[] = []
    let from: string | null = 'end'
    let asks = 0
    while (from !== null) {
      const got: Awaited<ReturnType<typeof find>> = await find(read, ['answer'], { from })
      expect(got.found.length).toBeLessThanOrEqual(20)
      found.push(...got.found.map((one) => one.said))
      from = got.next
      asks += 1
    }
    expect(asks).toBeGreaterThan(19)
    expect(found).toEqual(Array.from({ length: 400 }, (_, n) => `answer ${399 - n}`))
  })

  it('reads one page after another and stops when nobody is waiting', async () => {
    const { read, asked } = await record(400)
    const got = await find(read, ['nowhere'], {}, () => true)
    expect(asked).toHaveLength(1)
    // What was read is said, so an ask that carries on starts where this ended.
    expect(got.next).not.toBeNull()
    expect(got.pages).toEqual(['end'])
  })

  it('says there is more where its time ran out, and finds it when asked on', async () => {
    const { read, asked } = await record(400, (n) =>
      n === 0 ? [{ kind: 'reply', text: 'the oldest', at: AT }] : null,
    )
    vi.useFakeTimers({ toFake: ['Date'], now: AT })
    try {
      // A page that takes the whole of an ask's time, as a huge line does.
      const slow: Read = async (ask) => {
        const page = await read(ask)
        vi.setSystemTime(Date.now() + 60_000)
        return page
      }
      const got = await find(slow, ['oldest'])
      expect(asked).toHaveLength(1)
      // Nothing in what it read is not nothing there: only a null `next` says that.
      expect(got).toMatchObject({ found: [], why: null, next: expect.any(String) })
      let from = got.next
      const found: string[] = []
      while (from !== null) {
        const more: Awaited<ReturnType<typeof find>> = await find(slow, ['oldest'], { from })
        found.push(...more.found.map((one) => one.said))
        from = more.next
      }
      expect(found).toEqual(['the oldest'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('says it is done where there is no more', async () => {
    const { read } = await record(100)
    expect(await find(read, ['nowhere'])).toMatchObject({
      found: [],
      next: null,
      to: '2026-01-01T00:01:00.000Z'.replace('01:00', '00:00'),
    })
  })

  it('leaves what the window holds to the window', async () => {
    const { read } = await record(100)
    const got = await find(read, ['answer'], { first: AT + 50 * 60_000 })
    expect(got.found[0]?.said).toBe('answer 49')
  })

  it('finds every word, in any case, in a step as well', async () => {
    const { read } = await record(5, (n) =>
      n === 2
        ? [
            {
              kind: 'tool',
              id: 'call_1',
              tool: 'tade_status',
              input: { command: 'git log --oneline /home/ada/.tade/NAMES.md' },
              ok: true,
              result: 'done',
              at: AT + 5,
            },
          ]
        : null,
    )
    const got = await find(read, ['status', '~/.tade/names.md'])
    expect(got.found).toMatchObject([{ kind: 'tool', tool: 'tade_status', outcome: 'ok' }])
    expect(await find(read, ['status', 'nowhere'])).toMatchObject({ found: [] })
  })

  it('never finds or shows what cleaning takes out', async () => {
    const { read } = await record(3, (n) =>
      n === 1
        ? [{ kind: 'reply', text: `the key is ${SECRET} in /srv/deep/vault/file`, at: AT }]
        : null,
    )
    for (const words of [['a1b2c3d4a1b2'], [SECRET.toLowerCase()], ['/srv/deep']]) {
      expect((await find(read, words)).found, words.join(' ')).toEqual([])
    }
    const got = await find(read, ['key'])
    expect(got.found).toHaveLength(1)
    expect(JSON.stringify(got)).not.toContain('a1B2c3D4')
    const known = await find(read, ['answer'], { known: ['answer 2'] })
    expect(known.found.map((one) => one.said)).toEqual(['answer 0'])
  })

  it('tells what the person said from what Tade told', async () => {
    const { read } = await record(1)
    const mine = await find(read, ['apples'], { theirs: ['question 0 about apples'] })
    expect(mine.found[0]?.kind).toBe('asked')
    expect((await find(read, ['apples'])).found[0]?.kind).toBe('tade')
  })

  it('fails where the record could not be read, and is never empty', async () => {
    await expect(find(() => Promise.reject(new Error('could not read it')), ['x'])).rejects.toThrow(
      'could not read it',
    )
  })
})

describe('a place in the record', () => {
  it('is the lines around the one that was found', async () => {
    const { read } = await record(400)
    const hit = (await find(read, ['answer', '200'])).found[0]
    const got = await place(read, hit?.page ?? '', hit?.id)
    expect(got.rows.map((row) => row.id)).toContain(hit?.id)
    expect(got.older).not.toBeNull()
  })

  it('reads the whole record from there, both ways, none lost and none twice', async () => {
    const { read } = await record(300)
    const got = await find(read, ['answer', '150'])
    const hit = got.found[0]
    const start = await place(read, hit?.page ?? '', hit?.id)
    const rows = [...start.rows]
    for (let older = start.older; older !== null; ) {
      const next = await place(read, older)
      rows.unshift(...next.rows)
      older = next.older
    }
    const trail = got.pages.slice(0, got.pages.indexOf(hit?.page ?? ''))
    let newer = start.newer
    for (;;) {
      const at = newer ?? (trail.length > 0 ? `${trail.pop()}^` : null)
      if (at === null) break
      const next = await place(read, at)
      rows.push(...next.rows)
      newer = next.newer
    }
    expect(rows).toHaveLength(600)
    expect(rows.map((row) => row.id)).toEqual([...new Set(rows.map((row) => row.id))].sort())
  })

  it('is never more than a page of the conversation, and carries on inside one long turn', async () => {
    const { read } = await record(1, () =>
      Array.from({ length: 700 }, (_, n) => ({
        kind: 'reply' as const,
        text: `step ${n}`,
        at: AT + n,
      })),
    )
    const all: string[] = []
    let older: string | null = 'end'
    while (older !== null) {
      const got: Awaited<ReturnType<typeof place>> = await place(read, older)
      expect(got.rows.length).toBeLessThanOrEqual(120)
      all.unshift(...got.rows.map((row) => row.text?.words ?? ''))
      older = got.older
    }
    expect(all).toEqual(Array.from({ length: 700 }, (_, n) => `step ${n}`))
  })

  it('is cleaned as every other line sent out, and names a file without drawing it', async () => {
    const { read } = await record(1, () => [
      { kind: 'sent', text: `my key ${SECRET}`, images: ['/home/ada/.tade/a/shot.png'], at: AT },
    ])
    const got = await place(read, 'end', null, {
      theirs: [`my key ${SECRET}`] as never,
    })
    expect(JSON.stringify(got)).not.toContain('a1B2c3D4')
    expect(JSON.stringify(got)).not.toContain('/home/ada')
    expect(got.rows[0]?.files).toMatchObject([{ name: 'shot.png', picture: false }])
  })

  it('is nothing where the line is not there', async () => {
    const { read } = await record(3)
    expect(await place(read, 'end', 'gone#0')).toMatchObject({ rows: [], older: null })
  })
})

describe('the lines before one', () => {
  const before = async (read: Read, id: string, from = 'end', over: Partial<typeof ON> = {}) =>
    ChatPlaceSchema.parse(
      await runRecordJob({ kind: 'before', before: id, from, ...ON, ...over }, read, () => false),
    )

  it('are a page of them, looked for from a place back, and the place carries on to the first', async () => {
    const { read } = await record(300)
    const said: string[] = []
    let id = 'z'
    let from: string | null = 'end'
    while (from !== null) {
      const got: Awaited<ReturnType<typeof before>> = await before(read, id, from)
      expect(got.rows.length).toBeLessThanOrEqual(120)
      said.unshift(...got.rows.map((row) => row.text?.words ?? ''))
      id = got.rows[0]?.id ?? ''
      from = got.older
    }
    expect(said).toHaveLength(600)
    expect(new Set(said).size).toBe(600)
    expect(said.at(-1)).toBe('answer 299')
  })

  it('are found however far back, with no place to start from', async () => {
    const { read, asked } = await record(400)
    const id = `${new Date(AT + 60_000).toISOString()}#0`
    const got = await before(read, id)
    expect(got.rows.map((row) => row.text?.words)).toEqual([
      'told the orchestrator: question 0 about apples',
      'answer 0',
    ])
    expect(got.older).toBeNull()
    expect(asked.length).toBeGreaterThan(5)
  })

  it('say how far back it got where nobody is waiting', async () => {
    const { read } = await record(400)
    const id = `${new Date(AT + 60_000).toISOString()}#0`
    const got = ChatPlaceSchema.parse(
      await runRecordJob({ kind: 'before', before: id, from: 'end', ...ON }, read, () => true),
    )
    expect(got.rows).toEqual([])
    expect(got.older).not.toBeNull()
  })

  it('are none before the first, and never what the window holds', async () => {
    const { read } = await record(50)
    expect(await before(read, `${new Date(AT).toISOString()}#0`)).toMatchObject({
      rows: [],
      older: null,
    })
    const got = await before(read, 'z', 'end', { first: (AT + 10 * 60_000) as never })
    expect(got.rows.at(-1)?.text?.words).toBe('answer 9')
  })
})

describe('what the window holds', () => {
  const line = (n: number, over: Partial<ChatIn> = {}): ChatIn => ({
    id: `${new Date(AT + n).toISOString()}#0`,
    at: AT + n,
    kind: 'reply',
    from: '',
    text: `held ${n}`,
    tool: '',
    outcome: '',
    streaming: false,
    call: null,
    ...over,
  })

  it('is handed over in batches, newest first, without what a call answered', () => {
    const lines = Array.from({ length: 450 }, (_, n) =>
      line(n, n === 0 ? { call: { input: { a: [1, 'x'] }, result: 'long' } } : {}),
    )
    const batches = batchesOf(lines)
    expect(batches.map((one) => one.length)).toEqual([200, 200, 50])
    expect(batches[0]?.at(-1)?.text).toBe('held 449')
    expect(batches[2]?.[0]?.call?.result).toBeNull()
    expect(batchesOf([])).toEqual([])
    const big = 'x'.repeat(1_500_000)
    expect(batchesOf([line(1, { text: big }), line(2, { text: big })])).toHaveLength(2)
  })

  it('is found a page at a time too', async () => {
    const lines = Array.from({ length: 50 }, (_, n) => line(n))
    const got = FoundPageSchema.parse(
      await runRecordJob(
        { kind: 'held', lines, words: ['held'], known: [], places: ON.places },
        () => Promise.reject(new Error('not read')),
        () => false,
      ),
    )
    expect(got.found).toHaveLength(20)
    expect(got.found[0]).toMatchObject({ said: 'held 49', page: null })
    expect(spotOf(got.next ?? '')).toEqual({ page: 'held', side: '~', id: lines[30]?.id })
  })
})

describe('the passage a result shows', () => {
  it('is whole words around what was found, on one line', () => {
    expect(passageOf('a\n b', ['b'])).toBe('a b')
    const long = `${'before '.repeat(60)}needle${' after'.repeat(60)}`
    const got = passageOf(long, ['needle'])
    expect(got).toContain('needle')
    expect(got.length).toBeLessThan(200)
    expect(passageOf('x'.repeat(5_000), ['x']).length).toBeLessThanOrEqual(320)
  })
})
