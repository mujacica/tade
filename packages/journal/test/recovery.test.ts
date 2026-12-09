import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHAIN_START } from '@tade/core/feeds'
import type { IndexRow } from '@tade/journal-index-core'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { openSqliteIndex } from '@tade/journal-index-sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SegmentGone, SegmentReader, StaleRead } from '../src/files.ts'
import { FeedServer, type Given, HeldFeeds } from '../src/held.ts'
import { Journal, type JournalOptions, readBeside } from '../src/journal.ts'

// What a journal does when what is on the disk is not what it left there: a
// segment gone, an index of some other journal, an index far behind, a
// position that no longer holds its line — and a node's batch that is not one.

const closing: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

async function open(opts: JournalOptions): Promise<Journal> {
  const j = await Journal.open(opts)
  closing.push(() => j.close())
  return j
}

const segments = (dir: string) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()

async function warnings(j: Journal): Promise<string[]> {
  return (await j.read({ types: ['warning'] })).map((e) => String(e.detail.message))
}

describe('a segment gone from the disk', () => {
  it('is said at open, and a read that needs it fails naming it rather than answering short', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const dbPath = join(tmp('tade-index-'), 'journal.db')
    const first = await Journal.open({
      dir,
      index: openSqliteIndex({ path: dbPath }),
      maxSegmentBytes: 4_000,
      batch: { events: 1, ms: 0 },
    })
    // p/early until the first segment is sealed, then p/late, all of it in the segments after.
    while (first.segments.length < 2) {
      await first.append({ type: 'usage', task: 'p/early', detail: { pad: 'x'.repeat(100) } })
    }
    for (let i = 0; i < 30; i++) {
      await first.append({ type: 'usage', task: 'p/late', detail: { pad: 'x'.repeat(100) } })
    }
    await first.close()
    const names = segments(dir)
    expect(names.length).toBeGreaterThanOrEqual(3)
    // The oldest segment, which holds most of p/early, goes.
    rmSync(join(dir, names[0]!))

    const j = await open({ dir, index: openSqliteIndex({ path: dbPath }), maxSegmentBytes: 4_000 })
    expect(await warnings(j)).toContainEqual(
      expect.stringMatching(/segment\(s\) 1 of .* are not on the disk/),
    )
    // What is still there reads as it did.
    expect((await j.range({ where: { task: 'p/late' }, order: 'asc', limit: 100 })).length).toBe(30)
    // What is not is never passed off as nothing.
    await expect(
      j.range({ where: { task: 'p/early' }, order: 'asc', limit: 100 }),
    ).rejects.toBeInstanceOf(SegmentGone)
  })

  it('takes the open segment gone as an empty one, and builds its index again from what is left', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const dbPath = join(tmp('tade-index-'), 'journal.db')
    const first = await Journal.open({
      dir,
      index: openSqliteIndex({ path: dbPath }),
      maxSegmentBytes: 4_000,
      batch: { events: 1, ms: 0 },
    })
    for (let i = 0; i < 40; i++)
      await first.append({ type: 'usage', task: 'p/t', detail: { pad: 'x'.repeat(100) } })
    const openSegment = first.segments.at(-1)!
    await first.close()
    rmSync(join(dir, segments(dir).at(-1)!))

    const j = await open({ dir, index: openSqliteIndex({ path: dbPath }), maxSegmentBytes: 4_000 })
    expect(await warnings(j)).toContainEqual(
      expect.stringMatching(/did not agree with it, so it was built again/),
    )
    const left = await j.range({ where: { task: 'p/t' }, order: 'desc', limit: 100 })
    expect(left.length).toBeGreaterThan(0)
    expect(Math.max(...left.map((e) => e.seq))).toBeLessThan(openSegment.first!)
  })
})

describe('an index that is not this journal’s', () => {
  it('is found out by its newest row and built again from the segments', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const first = await Journal.open({ dir, index: makeScriptedIndex() })
    for (let i = 0; i < 3; i++) await first.append({ type: 'usage', task: 'p/t' })
    await first.close()
    // Another journal's row: its seq is one this journal has, its segment one it never had.
    const index = makeScriptedIndex()
    const stranger: IndexRow = {
      origin: '',
      seq: 1,
      ts: 0,
      type: 'usage',
      rank: 3,
      actor: null,
      for: null,
      project: null,
      task: 'q/other',
      lane: null,
      seg: 99,
      off: 0,
      len: 10,
    }
    await index.append([stranger])
    const j = await open({ dir, index })
    expect(await warnings(j)).toContainEqual(expect.stringMatching(/did not agree with it/))
    expect(await j.range({ where: { task: 'q/other' }, order: 'asc', limit: 5 })).toEqual([])
    expect(
      (await j.range({ where: { task: 'p/t' }, order: 'asc', limit: 5 })).map((e) => e.seq),
    ).toEqual([1, 2, 3])
  })
})

describe('an index far behind', () => {
  it('is caught up from where it stopped, in pages, without being built again', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const behind = makeScriptedIndex()
    const a = await Journal.open({ dir, index: behind })
    await a.append({ type: 'usage', task: 'p/t' })
    await a.close()
    // Written meanwhile through another index, which this one never saw.
    const b = await Journal.open({ dir, index: makeScriptedIndex(), batch: { events: 512, ms: 1 } })
    await Promise.all(
      Array.from({ length: 10_050 }, () => b.append({ type: 'usage', task: 'p/t' })),
    )
    const seq = b.seq
    await b.close()

    behind.calls.length = 0
    const j = await open({ dir, index: behind })
    expect(await warnings(j)).toEqual([])
    expect(behind.calls.some((one) => one.startsWith('rebuild'))).toBe(false)
    expect(await behind.last()).toBe(j.seq)
    expect(j.seq).toBe(seq)
    expect(await behind.count({ task: 'p/t' })).toBe(10_051)
  })
})

describe('a position that no longer holds its line', () => {
  it('is a stale read, said, never a different line handed back as this one', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const index = makeScriptedIndex()
    const j = await open({ dir, index })
    const one = await j.append({ type: 'usage', task: 'p/one' })
    const two = await j.append({ type: 'usage', task: 'p/two' })
    const [rowTwo] = await index.range({ where: { task: 'p/two' }, order: 'asc', limit: 1 })
    const [rowOne] = await index.range({ where: { task: 'p/one' }, order: 'asc', limit: 1 })
    // Line one's row now points at line two's bytes.
    await index.append([{ ...rowOne!, seg: rowTwo!.seg, off: rowTwo!.off, len: rowTwo!.len }])
    await expect(
      j.range({ where: { task: 'p/one' }, order: 'asc', limit: 1 }),
    ).rejects.toBeInstanceOf(StaleRead)
    await expect(
      readBeside({
        index,
        own: new SegmentReader(dir),
        query: { where: { task: 'p/one' }, order: 'asc', limit: 1 },
      }),
    ).rejects.toThrow(`did not hold line ${one.seq}`)
    // A read of what is still right is unaffected.
    expect((await j.range({ where: { task: 'p/two' }, order: 'asc', limit: 1 }))[0]?.seq).toBe(
      two.seq,
    )
  })

  it('reads beside the writer from a node’s copy, and says where none is held', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const index = makeScriptedIndex()
    const j = await open({ dir, index })
    await j.append({ type: 'usage', task: 'p/t' })
    await expect(
      readBeside({
        index,
        own: new SegmentReader(dir),
        query: { where: { origin: 'ipax' }, order: 'asc', limit: 1 },
      }),
    ).rejects.toThrow('no journal is held here for ipax')
    const lines = await readBeside({
      index,
      own: new SegmentReader(dir),
      query: { order: 'asc', limit: 5 },
    })
    expect(lines.map((e) => e.task)).toEqual(['p/t'])
  })
})

describe('compacting what is sealed', () => {
  it('compacts each sealed segment once, drops the samples alone, and leaves every other line readable', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const j = await open({
      dir,
      index: makeScriptedIndex(),
      maxSegmentBytes: 3_000,
      batch: { events: 1, ms: 0 },
    })
    for (let i = 0; i < 30; i++) {
      await j.append({ type: 'usage', task: 'p/t', detail: { pad: 'x'.repeat(80) } })
      await j.append({
        type: 'output',
        task: 'p/t',
        lane: 'p/t/agent',
        urgency: 'trace',
        detail: { bytes: 10 },
      })
    }
    const sealed = j.segments.filter((one) => one.sealed !== null).length
    expect(sealed).toBeGreaterThan(2)
    const done = await j.compactSealed()
    // Its own journal_compacted lines may seal one more segment, which the same pass compacts.
    expect(done.length).toBeGreaterThanOrEqual(sealed)
    expect(j.segments.filter((one) => one.sealed !== null && one.compacted === null)).toEqual([])
    for (const one of done) {
      expect(Object.keys(one.dropped)).toEqual(['output'])
      expect(one.after.bytes).toBeLessThan(one.before.bytes)
    }
    expect(await j.compactSealed()).toEqual([])
    expect(
      await j.range({ where: { task: 'p/t', types: ['usage'] }, order: 'asc', limit: 100 }),
    ).toHaveLength(30)
  })
})

describe('a follower', () => {
  it('stops, keeping why, when what it delivers to throws', async () => {
    const j = await open({ dir: join(tmp('tade-journal-'), 'journal'), index: makeScriptedIndex() })
    const f = j.follow({
      after: 0,
      deliver: () => {
        throw new Error('the device went away')
      },
    })
    await j.append({ type: 'usage', task: 'p/t' })
    await f.done
    expect(f.failure).toEqual(new Error('the device went away'))
  })
})

describe('a node’s batch that is not one', () => {
  async function pair() {
    const node = await open({ dir: join(tmp('tade-node-'), 'journal'), index: makeScriptedIndex() })
    const home = tmp('tade-master-')
    const feeds = new HeldFeeds({ root: join(home, 'machines'), index: makeScriptedIndex() })
    closing.push(() => feeds.close())
    await node.append({ type: 'run_started', task: 'p/t' })
    await node.append({ type: 'usage', task: 'p/t' })
    const epoch = { id: '0123456789abcdef', at: '2027-01-01T00:00:00.000Z' }
    const given = (await new FeedServer(node).give({
      node: 'ipax',
      epoch,
      after: 0,
      h: CHAIN_START,
    })) as Given
    return { feeds, given, home }
  }

  it('is refused whole for a line that is not an event, out of order, or a sample, and nothing is held', async () => {
    const { feeds, given } = await pair()
    const [a, b] = given.lines as [string, string]
    const sample = JSON.stringify({ ...JSON.parse(b), type: 'output' })
    for (const [lines, why] of [
      [[a, 'not json'], /not an event/],
      [[b, a], /out of order/],
      [[a, sample], /is a sample, which never travels/],
    ] as const) {
      const taken = await feeds.take({ ...given, lines: [...lines] })
      expect(taken).toMatchObject({ refused: expect.stringMatching(why) })
      expect(await feeds.summary('ipax')).toBeNull()
    }
    expect(await feeds.take(given)).toMatchObject({ took: 2 })
  })

  it('will not read a copy whose cursor will not read as one never heard from', async () => {
    const { feeds, given, home } = await pair()
    await feeds.take(given)
    await feeds.close()
    writeFileSync(join(home, 'machines', 'ipax', 'feed.json'), '{ torn')
    const again = new HeldFeeds({ root: join(home, 'machines'), index: makeScriptedIndex() })
    closing.push(() => again.close())
    await expect(again.summary('ipax')).rejects.toThrow(
      /does not say how far ipax's journal is held/,
    )
    await expect(again.list()).rejects.toThrow(/Move .* aside/)
  })
})
