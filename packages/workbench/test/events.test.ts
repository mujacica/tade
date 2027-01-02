import { appendFileSync, chmodSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { EventType, TadeEvent, Urgency } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventIndex } from '../src/event-index.ts'
import { EventLog, EventLogClosedError, evictLeastUrgent, READ_PAGE } from '../src/events.ts'

function paths() {
  const dir = tmp('tade-events-')
  return { dir, path: join(dir, 'events.jsonl'), indexPath: join(dir, 'events.db') }
}

const event = (urgency: Urgency, seq = 1): TadeEvent => ({
  seq,
  ts: '2026-09-11T09:00:00.000Z',
  type: 'output',
  urgency,
  task: null,
  lane: null,
  run: null,
  detail: {},
})

describe('EventLog', () => {
  it('appends events with sequence numbers and default urgencies', async () => {
    const p = paths()
    const log = await EventLog.open(p)
    const a = await log.append({ type: 'lane_opened', lane: 'a/b/agent' })
    const b = await log.append({ type: 'output', lane: 'a/b/agent', detail: { bytes: 12 } })
    const c = await log.append({
      type: 'permission_request',
      task: 'a/b',
      detail: { tool: 'bash' },
    })
    expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3])
    expect([a.urgency, b.urgency, c.urgency]).toEqual(['notable', 'trace', 'blocking'])
    const lines = readFileSync(p.path, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(3)
    expect(JSON.parse(lines[2]!).detail.tool).toBe('bash')
    await log.close()
  })

  it('continues the sequence after reopening', async () => {
    const p = paths()
    const first = await EventLog.open(p)
    await first.append({ type: 'output' })
    await first.append({ type: 'output' })
    await first.close()

    const second = await EventLog.open(p)
    expect((await second.append({ type: 'output' })).seq).toBe(3)
    await second.close()
  })

  it('filters reads by task, type, urgency, sequence and limit', async () => {
    const p = paths()
    const log = await EventLog.open(p)
    await log.append({ type: 'output', task: 'app/x' })
    await log.append({ type: 'tool_call', task: 'app/x', detail: { tool: 'bash' } })
    await log.append({ type: 'permission_request', task: 'app/y' })
    await log.append({ type: 'turn_done', task: 'app/x' })

    expect((await log.read({ task: 'app/x' })).map((e) => e.seq)).toEqual([1, 2, 4])
    expect((await log.read({ types: ['permission_request'] })).map((e) => e.seq)).toEqual([3])
    expect((await log.read({ minUrgency: 'notable' })).map((e) => e.seq)).toEqual([3, 4])
    expect((await log.read({ since: 2 })).map((e) => e.seq)).toEqual([3, 4])
    expect((await log.read({ limit: 2 })).map((e) => e.seq)).toEqual([3, 4])
    await log.close()
  })

  it('reads a long history a page a turn, and only what was there when it was asked', async () => {
    const p = paths()
    const lines = Array.from({ length: READ_PAGE * 2 + 3 }, (_, at) => event('notable', at + 1))
    writeFileSync(p.path, `${lines.map((one) => JSON.stringify(one)).join('\n')}\n`)
    const log = await EventLog.open(p)
    const asked: number[] = []
    const page = log.index!.page.bind(log.index)
    log.index!.page = (filter, size) => {
      const answer = page(filter, size)
      asked.push(answer.length)
      return answer
    }
    const turns: number[] = []
    let over = false
    const turn = () => {
      turns.push(asked.length)
      if (!over) setImmediate(turn)
    }
    const reading = log.read({ types: ['output'] })
    // Two at once share the turns: never a page each in one.
    const other = log.read({ types: ['output'] })
    setImmediate(turn)
    await log.append({ type: 'output' })
    expect((await reading).map((one) => one.seq)).toEqual(lines.map((one) => one.seq))
    expect(await other).toHaveLength(lines.length)
    over = true
    expect(asked.toSorted((a, b) => b - a)).toEqual([...Array(4).fill(READ_PAGE), 3, 3])
    expect(Math.max(...turns.slice(1).map((at, i) => at - (turns[i] ?? 0)))).toBe(1)
    await log.close()
  })

  it('reads the newest of a long history a page a turn, oldest first', async () => {
    const p = paths()
    const lines = Array.from({ length: READ_PAGE * 3 }, (_, at) => ({
      ...event('notable', at + 1),
      type: at % 2 === 0 ? ('output' as const) : ('tool_call' as const),
    }))
    writeFileSync(p.path, `${lines.map((one) => JSON.stringify(one)).join('\n')}\n`)
    const log = await EventLog.open(p)
    const asked: number[] = []
    const page = log.index!.page.bind(log.index)
    log.index!.page = (filter, size, newest) => {
      const answer = page(filter, size, newest)
      asked.push(answer.length)
      return answer
    }
    const seqs = (events: readonly TadeEvent[]) => events.map((one) => one.seq)
    const both = { types: ['output', 'tool_call'] as EventType[] }
    const most = READ_PAGE * 2 + 50
    expect(seqs(await log.read({ ...both, limit: most }))).toEqual(seqs(lines.slice(-most)))
    expect(asked).toEqual([READ_PAGE, READ_PAGE, 50])
    // More than there are is all of them, and a `before` and a `since` still hold.
    expect(seqs(await log.read({ ...both, limit: READ_PAGE * 9 }))).toEqual(seqs(lines))
    expect(
      seqs(await log.read({ ...both, limit: READ_PAGE * 9, since: 20, before: READ_PAGE * 2 })),
    ).toEqual(seqs(lines.slice(20, READ_PAGE * 2 - 1)))
    await log.close()
  })

  it('finishes a read under way when it is closed', async () => {
    const p = paths()
    const lines = Array.from({ length: READ_PAGE * 3 }, (_, at) => event('notable', at + 1))
    writeFileSync(p.path, `${lines.map((one) => JSON.stringify(one)).join('\n')}\n`)
    const log = await EventLog.open(p)
    const reading = log.read({ types: ['output'] })
    await log.close()
    expect(await reading).toHaveLength(lines.length)
  })

  it('reads the newest before a number, alike with and without the index', async () => {
    const p = paths()
    const indexed = await EventLog.open(p)
    for (let i = 0; i < 8; i++) {
      await indexed.append({ type: i % 2 === 0 ? 'tool_call' : 'output', task: 'app/x' })
    }
    const older = { task: 'app/x', types: ['tool_call'], before: 7, limit: 2 } as const
    const viaIndex = (await indexed.read(older)).map((e) => e.seq)
    expect(viaIndex).toEqual([3, 5])
    expect((await indexed.read({ before: 3 })).map((e) => e.seq)).toEqual([1, 2])
    await indexed.close()

    const scanning = await EventLog.open({ ...p, indexPath: null })
    expect((await scanning.read(older)).map((e) => e.seq)).toEqual(viaIndex)
    await scanning.close()
  })

  it('reads identically with and without the index', async () => {
    const p = paths()
    const indexed = await EventLog.open(p)
    for (const t of ['output', 'tool_call', 'turn_done'] as const) {
      await indexed.append({ type: t, task: 'app/x' })
    }
    const viaIndex = await indexed.read({ task: 'app/x' })
    await indexed.close()

    const scanning = await EventLog.open({ ...p, indexPath: null })
    expect(scanning.index).toBeNull()
    expect(await scanning.read({ task: 'app/x' })).toEqual(viaIndex)
    await scanning.close()
  })

  it('pages what a read answers, oldest first, alike with and without the index', async () => {
    const p = paths()
    const indexed = await EventLog.open(p)
    for (let i = 0; i < 11; i++) {
      await indexed.append({ type: i % 3 === 0 ? 'tool_call' : 'output', task: 'app/x' })
    }
    const seqs = async (log: EventLog) => {
      const pages: number[][] = []
      for await (const page of log.pages({ types: ['output'], limit: 1 }, 3)) {
        pages.push(page.map((one) => one.seq))
      }
      return pages
    }
    const viaIndex = await seqs(indexed)
    const whole = (await indexed.read({ types: ['output'] })).map((one) => one.seq)
    await indexed.close()
    expect(viaIndex.flat()).toEqual(whole)
    expect(viaIndex.map((page) => page.length)).toEqual([3, 3, 1])

    const scanning = await EventLog.open({ ...p, indexPath: null })
    expect(await seqs(scanning)).toEqual(viaIndex)
    await scanning.close()
  })

  it('refuses an append once it is closed, rather than writing to a shut file', async () => {
    // A lane that ends while the window is closing appends from a driver's
    // own callback, with nobody holding the promise — so the file descriptor
    // saying `EBADF` arrived as an unhandled rejection that took the whole
    // run down, naming neither the event nor the journal. A closed journal
    // says so itself, and the file behind it is never written to again.
    const p = paths()
    const log = await EventLog.open(p)
    await log.append({ type: 'lane_exited', lane: 'app/refunds/agent' })
    await log.close()

    await expect(log.append({ type: 'lane_exited', lane: 'app/search/agent' })).rejects.toThrow(
      EventLogClosedError,
    )
    // And the refusal costs no sequence number, so the one event that was
    // written is still the last one there is.
    const lines = readFileSync(p.path, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    const reopened = await EventLog.open({ ...p, indexPath: null })
    const next = await reopened.append({ type: 'lane_exited', lane: 'app/search/agent' })
    expect(next.seq).toBe(2)
    await reopened.close()
  })

  it('finds window events written under the name they had before the rename', async () => {
    // An old journal is still the truth: `wilco_opened` is a window opening,
    // and a read that cannot see one leaves every run of that era open.
    const p = paths()
    const legacy = (seq: number, type: string, ts: string) =>
      `${JSON.stringify({ seq, ts, type, urgency: 'notable', task: null, lane: null, run: null, detail: {} })}\n`
    writeFileSync(
      p.path,
      legacy(1, 'wilco_opened', '2026-09-13T15:08:49.702Z') +
        legacy(2, 'wilco_closing', '2026-09-13T15:17:48.122Z'),
    )

    const log = await EventLog.open(p)
    expect((await log.read({ types: ['tade_opened'] })).map((e) => e.seq)).toEqual([1])
    expect((await log.read({ types: ['tade_opened', 'tade_closing'] })).map((e) => e.seq)).toEqual([
      1, 2,
    ])
    // Asked for by their own old name too, and never for something else.
    expect((await log.read({ types: ['wilco_closing'] })).map((e) => e.seq)).toEqual([2])
    expect(await log.read({ types: ['run_started'] })).toEqual([])
    await log.close()

    // And the same answers scanning the file, with no index in the way.
    const scanning = await EventLog.open({ ...p, indexPath: null })
    expect((await scanning.read({ types: ['tade_opened'] })).map((e) => e.seq)).toEqual([1])
    await scanning.close()
  })

  describe('crash safety', () => {
    it('a torn final line is tolerated and reported, not fatal', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      for (let i = 0; i < 10; i++) await log.append({ type: 'output' })
      await log.close()
      // Simulate SIGKILL mid-write: a half-written line at the end.
      appendFileSync(p.path, '{"seq":11,"ts":"2026-09-11T09:0')

      const reopened = await EventLog.open(p)
      const all = await reopened.read({})
      expect(all.filter((e) => e.type === 'output')).toHaveLength(10)
      const warning = all.find((e) => e.type === 'warning')
      expect(warning?.detail.message).toMatch(/unparseable line/)
      // The next append continues past the torn line.
      expect((await reopened.append({ type: 'output' })).seq).toBe(12)
      await reopened.close()
    })

    it('rebuilds the index from the log when it is missing or stale', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      for (let i = 0; i < 25; i++) await log.append({ type: 'output', task: 'app/x' })
      const count = log.index?.count()
      expect(count).toBe(25)
      await log.close()

      rmSync(p.indexPath, { force: true })
      const rebuilt = await EventLog.open(p)
      expect(rebuilt.index?.count()).toBe(25)
      expect((await rebuilt.read({ task: 'app/x' })).length).toBe(25)
      await rebuilt.close()
    })

    it('reads the file rather than an empty index when the index cannot be built', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      await log.append({ type: 'lane_opened', lane: 'a/b/agent' })
      await log.append({ type: 'turn_done', task: 'a/b' })
      await log.close()
      // A line that parses and that no row can be made of — written by hand,
      // without the urgency every row is indexed by — and the index behind.
      appendFileSync(p.path, '{"seq":3,"ts":"2026-09-11T09:00:00.000Z","type":"said"}\n')
      rmSync(p.indexPath, { force: true })

      const reopened = await EventLog.open(p)
      // An index that was thrown away and never filled answers that nothing
      // ever happened; with none, the file is read, which is slower and right
      // — and said, because a journal that got slow for no reason anybody
      // was told is trouble nobody can act on.
      expect(reopened.index).toBeNull()
      const read = await reopened.read({})
      expect(read.map((e) => e.type)).toEqual(['lane_opened', 'turn_done', 'said', 'warning'])
      expect(String(read.at(-1)?.detail.message)).toContain('could not build the index')
      await reopened.close()
    })

    it('survives a corrupt index database', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      await log.append({ type: 'output' })
      await log.close()

      writeFileSync(p.indexPath, 'this is not a database')
      const reopened = await EventLog.open(p)
      expect((await reopened.read({})).length).toBe(1)
      await reopened.close()
    })
  })

  describe('backpressure', () => {
    it('drops trace before routine, and never drops blocking', () => {
      const queue = [event('trace', 1), event('routine', 2), event('trace', 3)]
      expect(evictLeastUrgent(queue, event('blocking', 4))).toBe('evicted')
      expect(queue.map((e) => e.seq)).toEqual([1, 2]) // the newest trace went first
      expect(evictLeastUrgent(queue, event('blocking', 5))).toBe('evicted')
      expect(queue.map((e) => e.seq)).toEqual([2])
      expect(evictLeastUrgent(queue, event('blocking', 6))).toBe('evicted')

      // A full queue of blocking events grows rather than losing one.
      const blocking = [event('blocking', 1), event('blocking', 2)]
      expect(evictLeastUrgent(blocking, event('blocking', 3))).toBe('overflow')
      expect(evictLeastUrgent(blocking, event('trace', 4))).toBe('rejected')
      expect(evictLeastUrgent(blocking, event('routine', 5))).toBe('rejected')
    })

    it('50 subscribers and 10k events: every blocking event is delivered, in order', async () => {
      const p = paths()
      const log = await EventLog.open({ ...p, subscriberQueue: 10 })
      const seen = Array.from({ length: 50 }, () => [] as TadeEvent[])
      for (const bucket of seen) log.subscribe((e) => bucket.push(e))

      const appends: Array<Promise<unknown>> = []
      let blockingCount = 0
      for (let i = 0; i < 10_000; i++) {
        const blocking = i % 100 === 0
        if (blocking) blockingCount++
        appends.push(
          log.append({ type: blocking ? 'permission_request' : 'output', detail: { i } }),
        )
      }
      await Promise.all(appends)
      await new Promise((r) => setTimeout(r, 50))

      for (const bucket of seen) {
        expect(bucket.filter((e) => e.urgency === 'blocking')).toHaveLength(blockingCount)
        const seqs = bucket.map((e) => e.seq)
        expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
      }
      await log.close()
    }, 30_000)

    it('a subscriber that throws does not break the log', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      log.subscribe(() => {
        throw new Error('bad subscriber')
      })
      const received: TadeEvent[] = []
      log.subscribe((e) => received.push(e))
      await log.append({ type: 'output' })
      await new Promise((r) => setTimeout(r, 10))
      expect(received).toHaveLength(1)
      await log.close()
    })

    it('unsubscribe stops delivery', async () => {
      const p = paths()
      const log = await EventLog.open(p)
      const got: TadeEvent[] = []
      const stop = log.subscribe((e) => got.push(e), { types: ['output'] })
      await log.append({ type: 'output' })
      await log.append({ type: 'tool_call' })
      await new Promise((r) => setTimeout(r, 10))
      stop()
      await log.append({ type: 'output' })
      await new Promise((r) => setTimeout(r, 10))
      expect(got).toHaveLength(1)
      await log.close()
    })
  })
})

describe('EventIndex', () => {
  it('is rebuildable from events with identical query results', () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    const events: TadeEvent[] = Array.from({ length: 100 }, (_, i) => ({
      ...event(i % 10 === 0 ? 'blocking' : 'trace', i + 1),
      task: i % 2 === 0 ? 'app/x' : 'app/y',
    }))
    index.insertMany(events)
    expect(index.count()).toBe(100)
    expect(index.maxSeq()).toBe(100)
    const before = index.query({ task: 'app/x', minUrgency: 'notable' })

    index.clear()
    expect(index.count()).toBe(0)
    index.insertMany(events)
    expect(index.query({ task: 'app/x', minUrgency: 'notable' })).toEqual(before)
    index.close()
  })

  it('pages several types as one list, each line once and in order', () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    const types = ['usage', 'turn_done', 'said'] as const
    index.insertMany(
      Array.from({ length: 40 }, (_, i) => ({
        ...event('routine', i + 1),
        type: types[i % 7 === 0 ? 1 : i % 2 === 0 ? 0 : 2]!,
      })),
    )
    const filter = { types: ['usage', 'turn_done'] as const, before: 38 }
    const paged: TadeEvent[] = []
    for (;;) {
      const page = index.page({ ...filter, types: [...filter.types], since: paged.at(-1)?.seq }, 5)
      paged.push(...page)
      if (page.length < 5) break
    }
    expect(paged).toEqual(index.query({ ...filter, types: [...filter.types] }))
    expect(paged.length).toBeGreaterThan(15)
    index.close()
  })

  it('pages forward from `since`, the oldest first, whatever the filter’s limit says', () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    index.insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        ...event('routine', i + 1),
        task: i % 2 === 0 ? 'app/x' : 'app/y',
      })),
    )
    const seqs = (events: TadeEvent[]) => events.map((one) => one.seq)
    expect(seqs(index.page({ task: 'app/x' }, 4))).toEqual([1, 3, 5, 7])
    expect(seqs(index.page({ task: 'app/x', since: 7, limit: 1 }, 4))).toEqual([9, 11, 13, 15])
    expect(seqs(index.page({ task: 'app/x', since: 27 }, 4))).toEqual([29])
    // A limit still means the newest, oldest first, as it did.
    expect(seqs(index.query({ task: 'app/x', limit: 2 }))).toEqual([27, 29])
    index.close()
  })

  it('builds the indexes after the rows when it is built again, and ends with all three', async () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    const events: TadeEvent[] = Array.from({ length: 200 }, (_, i) => ({
      ...event(i % 7 === 0 ? 'blocking' : 'trace', i + 1),
      task: i % 3 === 0 ? 'app/x' : null,
    }))
    index.insertMany(events.slice(0, 50))
    // What was there before is not what is there after: exactly the events
    // handed over, answering as an index built row by row would.
    await index.rebuild(events.slice(100))
    expect(index.count()).toBe(100)
    // The write-ahead log a build leaves is emptied rather than kept beside
    // the database for as long as the window is open: 88 MB of it, after a
    // rebuild of the journal this was measured on.
    expect(statSync(`${p.indexPath}-wal`).size).toBe(0)
    const rowByRow = EventIndex.open(join(p.dir, 'row-by-row.db'))!
    rowByRow.insertMany(events.slice(100))
    for (const filter of [{ task: 'app/x' }, { minUrgency: 'blocking' as const }, { since: 150 }]) {
      expect(index.query(filter)).toEqual(rowByRow.query(filter))
    }
    rowByRow.close()
    index.close()
    // The indexes are what make a read by task, type or urgency cheap; a
    // rebuild that dropped them and never made them again would still answer
    // every query above, slowly.
    const Database = createRequire(import.meta.url)('better-sqlite3') as new (
      path: string,
    ) => { prepare(sql: string): { all(): Array<{ name: string }> }; close(): void }
    const db = new Database(p.indexPath)
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .all()
      .map((row) => row.name)
    db.close()
    expect(names).toEqual(['events_rank', 'events_task', 'events_type'])
  })

  it('takes each event in as it is read, so a journal it is built from is never held whole', async () => {
    // On 26 Nov the Mac's journal was 762 MB, and an open whose index
    // disagreed read all of it into one array before the first row went in.
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    const seen: number[] = []
    async function* read(): AsyncGenerator<TadeEvent> {
      for (let seq = 1; seq <= 50; seq++) {
        // Every event handed over before this one is already a row.
        seen.push(index.count())
        await Promise.resolve()
        yield event('routine', seq)
      }
    }
    await index.rebuild(read())
    expect(seen).toEqual(Array.from({ length: 50 }, (_, i) => i))
    expect(index.count()).toBe(50)
    expect(index.maxSeq()).toBe(50)
    index.close()
  })

  it('is left as it was when the journal cannot be read to the end', async () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    const before = Array.from({ length: 10 }, (_, i) => event('notable', i + 1))
    index.insertMany(before)
    async function* torn(): AsyncGenerator<TadeEvent> {
      yield event('routine', 100)
      yield event('routine', 101)
      throw new Error('the disk went away')
    }
    await expect(index.rebuild(torn())).rejects.toThrow('the disk went away')
    expect(index.count()).toBe(10)
    expect(index.query({})).toEqual(before)
    // And it still takes a rebuild after: no transaction was left open.
    await index.rebuild(before.slice(0, 3))
    expect(index.count()).toBe(3)
    index.close()
  })

  it('forgets only the rows it is told, by number and by the word each was written as', () => {
    const p = paths()
    const index = EventIndex.open(p.indexPath)!
    index.insertMany(Array.from({ length: 10 }, (_, i) => event('trace', i + 1)))
    const gone = index.forget([
      { seq: 3, type: 'output' },
      // The same number under another word is another line: a hand edit, or
      // a number handed out twice. The row for the line still there stays.
      { seq: 4, type: 'usage' },
      // A line that was never indexed, which is nothing to take out.
      { seq: 99, type: 'output' },
    ])
    expect(gone).toBe(1)
    expect(index.query({}).map((e) => e.seq)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10])
    index.close()
  })
})

// The journal holds what the person said and every note, so other people on
// the machine may not read it — nor its index, which is a copy of it.
describe('who may read the journal', () => {
  const modeOf = (path: string) => statSync(path).mode & 0o777

  it('makes the journal and its index readable by their owner alone', async () => {
    const p = paths()
    const log = await EventLog.open(p)
    await log.append({ type: 'lane_opened', lane: 'a/b/agent' })
    expect(modeOf(p.path)).toBe(0o600)
    for (const one of [p.indexPath, `${p.indexPath}-wal`, `${p.indexPath}-shm`]) {
      if (statSync(one, { throwIfNoEntry: false })) expect(modeOf(one)).toBe(0o600)
    }
    await log.close()
  })

  it('narrows a journal and an index an older Tade left readable by everybody', async () => {
    const p = paths()
    await (await EventLog.open(p)).close()
    const made = [p.path, p.indexPath, `${p.indexPath}-wal`, `${p.indexPath}-shm`].filter(
      (one) => statSync(one, { throwIfNoEntry: false }) !== undefined,
    )
    for (const one of made) chmodSync(one, 0o644)
    const log = await EventLog.open(p)
    for (const one of made) expect(modeOf(one), one).toBe(0o600)
    await log.close()
  })
})
