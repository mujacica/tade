import { appendFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { CHAIN_START } from '@tade/core/feeds'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { openSqliteIndex } from '@tade/journal-index-sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { MANIFEST } from '../src/files.ts'
import { Journal, JournalClosedError, type JournalOptions } from '../src/journal.ts'
import { DEFAULT_INDEX, DEFAULT_SAID_INDEX, openIndex, openSaidIndex } from '../src/registry.ts'

const opened: Journal[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close().catch(() => {})
})

async function journal(over: Partial<JournalOptions> = {}): Promise<Journal> {
  const one = await Journal.open({
    dir: join(tmp('tade-journal-'), 'journal'),
    index: makeScriptedIndex(),
    ...over,
  })
  opened.push(one)
  return one
}

const segmentFiles = (dir: string) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
const linesOf = (path: string) => readFileSync(path, 'utf8').split('\n').filter(Boolean)

describe('writing', () => {
  it('answers an append once its line is in the file, with actor, for and project where given', async () => {
    const j = await journal()
    const e = await j.append({
      type: 'task_created',
      task: 'pay/fix-refund',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      detail: { title: 'fix the refund webhook' },
    })
    expect(e.seq).toBe(1)
    const [line] = linesOf(join(j.dir, '000001.jsonl'))
    expect(JSON.parse(line!)).toMatchObject({
      seq: 1,
      type: 'task_created',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      task: 'pay/fix-refund',
    })
    // A line nobody gave an actor reads exactly as local Tade writes one.
    await j.append({ type: 'warning', detail: { message: 'hello' } })
    const second = JSON.parse(linesOf(join(j.dir, '000001.jsonl'))[1]!)
    expect(Object.keys(second)).toEqual([
      'seq',
      'ts',
      'type',
      'urgency',
      'task',
      'lane',
      'run',
      'detail',
    ])
  })

  it('writes what arrives together as one batch, with one index call for it', async () => {
    const index = makeScriptedIndex()
    const j = await journal({ index, batch: { events: 512, ms: 50 } })
    const before = index.calls.filter((one) => one === 'append').length
    const all = await Promise.all(
      Array.from({ length: 1_000 }, (_, i) => j.append({ type: 'usage', task: `p/t${i % 7}` })),
    )
    expect(all.map((one) => one.seq)).toEqual(Array.from({ length: 1_000 }, (_, i) => i + 1))
    const batches = index.calls.filter((one) => one === 'append').length - before
    // 1,000 lines in batches of at least 512 where they can be: never one call a line.
    expect(batches).toBeGreaterThanOrEqual(1)
    expect(batches).toBeLessThanOrEqual(3)
    expect(linesOf(join(j.dir, '000001.jsonl'))).toHaveLength(1_000)
  })

  it('hands out seq in the order append was called, whatever the disk does', async () => {
    const j = await journal({ batch: { events: 3, ms: 1 } })
    const order: number[] = []
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        j
          .append({ type: 'usage', detail: { i } })
          .then((e) => order.push(e.detail.i as number) && e),
      ),
    )
    const written = linesOf(join(j.dir, '000001.jsonl')).map((line) => JSON.parse(line))
    expect(written.map((e) => e.detail.i)).toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(written.map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  })

  it('refuses an append once closed, by name, after answering everything handed to it before', async () => {
    const j = await journal({ batch: { events: 1_000, ms: 1_000 } })
    const pending = j.append({ type: 'usage' })
    await j.close()
    await expect(pending).resolves.toMatchObject({ seq: 1 })
    await expect(j.append({ type: 'usage' })).rejects.toBeInstanceOf(JournalClosedError)
  })

  it('goes on writing when the index refuses a batch, says so once in words, and catches the index up with the next', async () => {
    const index = makeScriptedIndex()
    const said: string[] = []
    const j = await journal({ index, trouble: (message) => said.push(message) })
    index.failNextAppend(new Error('the index is full'))
    await j.append({ type: 'usage', task: 'p/a' })
    expect(j.indexBehind).toBe('the index is full')
    expect(said).toEqual([
      expect.stringMatching(/index would not take its rows \(the index is full\)/),
    ])
    expect(await index.last()).toBe(0)
    await j.append({ type: 'usage', task: 'p/a' })
    expect(j.indexBehind).toBeNull()
    expect(await index.last()).toBe(2)
  })
})

describe('segments', () => {
  it('seals a segment past its size, with the chain where it ended, and reads across them', async () => {
    const j = await journal({ maxSegmentBytes: 4_000, batch: { events: 1, ms: 0 } })
    for (let i = 0; i < 60; i++)
      await j.append({ type: 'usage', task: 'p/t', detail: { pad: 'x'.repeat(100) } })
    const names = segmentFiles(j.dir)
    expect(names.length).toBeGreaterThan(2)
    const manifest = JSON.parse(readFileSync(join(j.dir, MANIFEST), 'utf8'))
    const sealed = manifest.segments.filter((one: { sealed: string | null }) => one.sealed !== null)
    expect(sealed.length).toBe(names.length - 1)
    for (const [i, one] of sealed.entries()) {
      expect(one.bytes).toBeLessThanOrEqual(4_000)
      // Each begins where the one before it ended.
      expect(manifest.segments[i + 1].chainIn).toBe(one.chainOut)
      // The open one's range is measured, and written down when it is sealed.
      expect(j.segments[i + 1]!.first).toBe(one.last + 1)
    }
    const all = await j.read({ task: 'p/t' })
    expect(all.map((e) => e.seq)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1))
  })

  it('seals at the end of the month, so a segment holds one month', async () => {
    let now = Date.parse('2027-01-31T23:59:59.000Z')
    const j = await journal({ clock: () => now, batch: { events: 1, ms: 0 } })
    await j.append({ type: 'usage' })
    now = Date.parse('2027-02-01T00:00:01.000Z')
    await j.append({ type: 'usage' })
    expect(segmentFiles(j.dir)).toEqual(['000001.jsonl', '000002.jsonl'])
    expect(j.segments.map((one) => one.month)).toEqual(['2027-01', '2027-02'])
  })
})

describe('carrying another journal in', () => {
  const old = (seq: number, ts: string, over: Partial<TadeEvent> = {}): TadeEvent => ({
    seq,
    ts,
    type: 'usage',
    urgency: 'routine',
    task: 'tade/fix',
    lane: null,
    run: null,
    detail: { usd: seq },
    ...over,
  })

  it('keeps when each line happened and numbers it as its own, a month each segment', async () => {
    let now = Date.parse('2026-12-10T09:00:00.000Z')
    const j = await journal({ clock: () => now })
    await j.append({ type: 'tade_opened', actor: 'system' })
    const carried = await j.carry([
      old(901, '2026-11-24T15:35:46.363Z'),
      old(902, '2026-11-30T23:59:59.000Z', { type: 'task_done', urgency: 'notable' }),
      old(903, '2026-12-09T08:00:00.000Z', { for: 'u_1' }),
    ])
    expect(carried.map((one) => one.seq)).toEqual([2, 3, 4])
    expect(carried.map((one) => one.ts)).toEqual([
      '2026-11-24T15:35:46.363Z',
      '2026-11-30T23:59:59.000Z',
      '2026-12-09T08:00:00.000Z',
    ])
    now += 1_000
    const after = await j.append({ type: 'warning', detail: { message: 'carried' } })
    expect(after.seq).toBe(5)
    // December, then November coming round again, then December once more.
    expect(j.segments.map((one) => one.month)).toEqual(['2026-12', '2026-11', '2026-12'])
    const read = await j.read({ task: 'tade/fix' })
    expect(read.map((one) => [one.seq, one.type, one.detail.usd])).toEqual([
      [2, 'usage', 901],
      [3, 'task_done', 902],
      [4, 'usage', 903],
    ])
    // Whose a line is, where it said, is kept; where it said nobody, nobody is added.
    expect(read[2]!.for).toBe('u_1')
    expect(read[0]!.for).toBeUndefined()
  })

  it('refuses a line with no time it happened at, before anything is written', async () => {
    const j = await journal()
    await expect(
      j.carry([old(1, '2026-11-24T15:35:46.363Z'), old(2, 'yesterday')]),
    ).rejects.toThrow(/no time it happened at/)
    expect(j.seq).toBe(0)
  })
})

describe('opening again', () => {
  it('carries on numbering, and catches a fresh index up from the segments', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const first = await Journal.open({ dir, index: makeScriptedIndex() })
    for (let i = 0; i < 5; i++) await first.append({ type: 'usage', for: 'u_1' })
    await first.close()
    const index = makeScriptedIndex()
    const again = await Journal.open({ dir, index })
    opened.push(again)
    expect(again.seq).toBe(5)
    expect(await index.last()).toBe(5)
    expect((await again.append({ type: 'usage' })).seq).toBe(6)
    expect(
      (await again.range({ where: { for: 'u_1' }, order: 'asc', limit: 10 })).map((e) => e.seq),
    ).toEqual([1, 2, 3, 4, 5])
  })

  it('takes a line cut short by a crash off the end, keeps a line that is not an event, and says both', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const first = await Journal.open({ dir, index: makeScriptedIndex() })
    await first.append({ type: 'usage' })
    await first.close()
    appendFileSync(
      join(dir, '000001.jsonl'),
      'not json at all\n{"seq":2,"ts":"2027-01-01T00:00:00Z","type":"usa',
    )
    const again = await Journal.open({ dir, index: makeScriptedIndex() })
    opened.push(again)
    const warnings = (await again.read({ types: ['warning'] })).map((e) => String(e.detail.message))
    expect(warnings.some((one) => /cut short by a crash/.test(one))).toBe(true)
    expect(warnings.some((one) => /1 line\(s\) .* are not events/.test(one))).toBe(true)
    const lines = readFileSync(join(dir, '000001.jsonl'), 'utf8')
    expect(lines).toContain('not json at all\n')
    expect(lines).not.toContain('"type":"usa"')
    expect(lines.endsWith('\n')).toBe(true)
  })

  it('rebuilds an index that disagrees with the files, and says so', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const index = makeScriptedIndex()
    const first = await Journal.open({ dir, index })
    for (let i = 0; i < 3; i++) await first.append({ type: 'usage' })
    await first.close()
    // An index from somewhere else: it names a line this journal does not have where it says.
    await index.append([
      {
        origin: '',
        seq: 3,
        ts: 0,
        type: 'task_done',
        rank: 1,
        actor: null,
        for: null,
        project: null,
        task: null,
        lane: null,
        seg: 1,
        off: 0,
        len: 10,
      },
    ])
    const again = await Journal.open({ dir, index })
    opened.push(again)
    expect(again.indexAtOpen.rebuilt).toBe(true)
    expect((await again.read({ types: ['warning'] })).at(-1)?.detail.message).toMatch(/built again/)
    expect((await again.read({ types: ['usage'] })).map((e) => e.seq)).toEqual([1, 2, 3])
  })

  it('makes the manifest again from the segments when it is gone, chain and all', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const first = await Journal.open({
      dir,
      index: makeScriptedIndex(),
      maxSegmentBytes: 1_000,
      batch: { events: 1, ms: 0 },
    })
    for (let i = 0; i < 20; i++)
      await first.append({ type: 'usage', detail: { pad: 'y'.repeat(80) } })
    const chain = first.chain
    await first.close()
    rmSync(join(dir, MANIFEST))
    const again = await Journal.open({ dir, index: makeScriptedIndex(), maxSegmentBytes: 1_000 })
    opened.push(again)
    expect(again.seq).toBeGreaterThanOrEqual(20)
    const said = (await again.read({ types: ['warning'] })).map((e) => String(e.detail.message))
    expect(said.some((one) => /manifest was missing/.test(one))).toBe(true)
    // The chain is the same chain: the warning just written is the only line after it.
    const before = await again.files.chainBefore(21)
    expect(before).toBe(chain)
  })

  it('a manifest that will not read is made again too, and said', async () => {
    const dir = join(tmp('tade-journal-'), 'journal')
    const first = await Journal.open({ dir, index: makeScriptedIndex() })
    await first.append({ type: 'usage' })
    await first.close()
    writeFileSync(join(dir, MANIFEST), '{"shape": 7}')
    const again = await Journal.open({ dir, index: makeScriptedIndex() })
    opened.push(again)
    const said = (await again.read({ types: ['warning'] })).map((e) => String(e.detail.message))
    expect(said.some((one) => /manifest would not read/.test(one))).toBe(true)
  })
})

describe('reading', () => {
  async function filled(): Promise<Journal> {
    const j = await journal({
      index: openSqliteIndex({ path: join(tmp('tade-journal-'), 'journal.db') }),
    })
    for (let i = 0; i < 200; i++) {
      const user = `u_${(i % 4) + 1}`
      void j.append({
        type: i % 9 === 0 ? 'said' : 'usage',
        task: `p${i % 3}/t${i % 5}`,
        lane: `p${i % 3}/t${i % 5}/agent`,
        actor: i % 2 ? `agent:p${i % 3}/t${i % 5}` : `orchestrator:${user}`,
        for: user,
        detail: { i },
      })
    }
    await j.append({ type: 'usage' })
    return j
  }

  it("reads a user's timeline, a task, a project and an actor, each through the index", async () => {
    const j = await filled()
    const timeline = await j.range({ where: { for: 'u_2' }, order: 'desc', limit: 10 })
    expect(timeline.every((e) => e.for === 'u_2')).toBe(true)
    expect(timeline.map((e) => e.seq)).toEqual([198, 194, 190, 186, 182, 178, 174, 170, 166, 162])
    const page = await j.range({ where: { for: 'u_2' }, order: 'desc', before: 162, limit: 2 })
    expect(page.map((e) => e.seq)).toEqual([158, 154])
    // The project is the task's own, where the line says no other.
    const project = await j.range({ where: { project: 'p1' }, order: 'asc', limit: 1_000 })
    expect(project.length).toBeGreaterThan(60)
    expect(project.every((e) => e.task?.startsWith('p1/'))).toBe(true)
    const actor = await j.range({
      where: { actor: 'orchestrator:u_1' },
      order: 'asc',
      limit: 1_000,
    })
    expect(actor.every((e) => e.actor === 'orchestrator:u_1')).toBe(true)
    expect((await j.read({ task: 'p2/t4', limit: 3 })).map((e) => e.seq)).toEqual([165, 180, 195])
  })

  it('answers local Tade’s filters: types by any name, urgency, since and limit', async () => {
    const j = await filled()
    expect((await j.read({ types: ['said'] })).length).toBe(23)
    expect((await j.read({ since: 195 })).map((e) => e.seq)).toEqual([196, 197, 198, 199, 200, 201])
    const pages: number[] = []
    for await (const page of j.pages({ task: 'p0/t0' }, 4)) pages.push(page.length)
    expect(pages.reduce((a, b) => a + b, 0)).toBe(14)
    expect(Math.max(...pages)).toBeLessThanOrEqual(4)
  })
})

describe('following', () => {
  it('serves the backlog, then what is written while it reads, each once and in order', async () => {
    const j = await journal({ ring: 10, batch: { events: 7, ms: 1 } })
    for (let i = 0; i < 100; i++) await j.append({ type: 'usage', for: i % 2 ? 'u_1' : 'u_2' })
    const got: number[] = []
    const f = j.follow({
      after: 3,
      where: { for: 'u_1' },
      page: 5,
      deliver: async (e) => {
        got.push(e.seq)
        await new Promise((r) => setImmediate(r))
      },
    })
    // Written while it is still catching up.
    const more = Array.from({ length: 100 }, (_, i) =>
      j.append({ type: 'usage', for: i % 2 ? 'u_1' : 'u_2' }),
    )
    await Promise.all(more)
    while (got.at(-1) !== 200) await new Promise((r) => setTimeout(r, 5))
    f.close()
    const want = Array.from({ length: 200 }, (_, i) => i + 1).filter(
      (seq) => seq > 3 && seq % 2 === 0,
    )
    expect(got).toEqual(want)
  })

  it('drops trace lines first when it is behind, never a blocking one, and reads the rest back from the index', async () => {
    const j = await journal({ batch: { events: 50, ms: 1 } })
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const got: TadeEvent[] = []
    const f = j.follow({
      after: 0,
      queue: 5,
      deliver: async (e) => {
        await gate
        got.push(e)
      },
    })
    const all = []
    for (let i = 0; i < 40; i++) {
      all.push(
        j.append({
          type: i % 2 ? 'output' : 'permission_request',
          urgency: i % 2 ? 'trace' : 'blocking',
        }),
      )
    }
    await Promise.all(all)
    release()
    while (got.filter((e) => e.urgency === 'blocking').length < 20)
      await new Promise((r) => setTimeout(r, 5))
    // What it let go of is counted where whoever reports on the journal reads it.
    expect(j.dropped).toBeGreaterThan(0)
    f.close()
    const seqs = got.map((e) => e.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    expect(new Set(seqs).size).toBe(seqs.length)
    expect(got.filter((e) => e.urgency === 'blocking')).toHaveLength(20)
  })

  it('subscribes as local Tade’s journal does: only what is written from now on', async () => {
    const j = await journal()
    await j.append({ type: 'usage', task: 'p/a' })
    const heard: number[] = []
    const stop = j.subscribe((e) => heard.push(e.seq), { task: 'p/a' })
    await j.append({ type: 'usage', task: 'p/b' })
    await j.append({ type: 'usage', task: 'p/a' })
    while (heard.length < 1) await new Promise((r) => setTimeout(r, 2))
    stop()
    await j.append({ type: 'usage', task: 'p/a' })
    await new Promise((r) => setTimeout(r, 10))
    expect(heard).toEqual([3])
  })
})

describe('compaction', () => {
  it('drops the samples of a sealed segment and nothing else, and seq, the chain and reads all hold', async () => {
    const index = openSqliteIndex({ path: join(tmp('tade-journal-'), 'journal.db') })
    const j = await journal({ index, maxSegmentBytes: 3_000, batch: { events: 1, ms: 0 } })
    for (let i = 0; i < 30; i++) {
      await j.append({ type: i % 3 === 0 ? 'usage' : 'output', task: 'p/t', detail: { bytes: i } })
    }
    const sealed = j.segments.find((one) => one.sealed !== null)!
    const chainOut = sealed.chainOut
    const before = await j.read({ types: ['usage'] })
    const done = await j.compact(sealed.n)
    expect(done).not.toBeNull()
    expect(Object.keys(done!.dropped)).toEqual(['output'])
    expect(done!.before.sha256).not.toBe(done!.after.sha256)
    // Nothing that is not a sample went, nothing was renumbered, and the chain did not move.
    expect(await j.read({ types: ['usage'] })).toEqual(before)
    expect(j.segments.find((one) => one.n === sealed.n)!.chainOut).toBe(chainOut)
    const kept = linesOf(join(j.dir, `00000${sealed.n}.jsonl`)).map((line) => JSON.parse(line))
    expect(kept.every((e) => e.type !== 'output')).toBe(true)
    const record = (await j.read({ types: ['journal_compacted'] })).at(-1)!
    expect(record.detail).toMatchObject({
      segment: sealed.n,
      before_sha256: done!.before.sha256,
      after_sha256: done!.after.sha256,
    })
    // Looked at once: a second pass finds nothing to do there.
    expect((await j.compactSealed()).map((one) => one.segment)).not.toContain(sealed.n)
    await j.close()
    await index.close()
  })

  it('refuses to rewrite the segment being written', async () => {
    const j = await journal()
    await j.append({ type: 'output' })
    await expect(j.compact(1)).rejects.toThrow(/not sealed/)
  })
})

describe('redaction', () => {
  it('blanks one person’s words in every segment, the open one too, and seq, reads, the chain and the live side follow', async () => {
    const index = openSqliteIndex({ path: join(tmp('tade-journal-'), 'journal.db') })
    const j = await journal({ index, maxSegmentBytes: 2_000, batch: { events: 1, ms: 0 } })
    for (let i = 0; i < 24; i++) {
      await j.append({
        type: 'said',
        actor: i % 2 === 0 ? 'u_7' : 'u_1',
        for: i % 2 === 0 ? 'u_7' : 'u_1',
        detail: { text: `secret words ${i}`, conversation: 'orchestrator:u_7' },
      })
    }
    const chainBefore = j.chain
    const seqBefore = j.seq
    const blank = (event: TadeEvent): TadeEvent | null =>
      event.type === 'said' && event.actor === 'u_7' && event.detail.text !== ''
        ? { ...event, detail: { ...event.detail, text: '' } }
        : null
    const done = await j.redact(blank)
    expect(done.segments.reduce((sum, one) => sum + one.edited, 0)).toBe(12)
    for (const one of done.segments) expect(one.before).not.toBe(one.after)
    expect(done.chain).toEqual({ before: chainBefore, after: j.chain })
    expect(j.chain).not.toBe(chainBefore)
    expect(j.seq).toBe(seqBefore)
    // Every segment is sealed now, and none of them holds the words.
    for (const name of segmentFiles(j.dir))
      expect(readFileSync(join(j.dir, name), 'utf8')).not.toMatch(/"secret words (0|2|4|10|22)"/)
    const read = await j.read({ types: ['said'] })
    expect(read.map((e) => e.seq)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1))
    expect(read.filter((e) => e.actor === 'u_7').every((e) => e.detail.text === '')).toBe(true)
    expect(read.filter((e) => e.actor === 'u_1').every((e) => e.detail.text !== '')).toBe(true)
    // A follower caught up from the ring hears the blanked line, never the words.
    const heard: TadeEvent[] = []
    const follower = j.follow({
      after: 0,
      where: {},
      deliver: (event) => {
        heard.push(event)
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    follower.close()
    expect(heard.filter((e) => e.actor === 'u_7').every((e) => e.detail.text === '')).toBe(true)
    // The chain each manifest entry says is the one the lines walk to, reopened.
    await j.close()
    const again = await Journal.open({ dir: j.dir, index, maxSegmentBytes: 2_000 })
    opened.push(again)
    expect(again.chain).toBe(done.chain!.after)
    expect(again.indexAtOpen.rebuilt).toBe(false)
    // Nothing left to blank is no rewrite.
    expect((await again.redact(blank)).segments).toEqual([])
    await again.close()
    await index.close()
  })
})

describe('the registry', () => {
  it('opens an index by name, and names the ones there are for one it does not know', async () => {
    const index = openIndex(DEFAULT_INDEX, { path: join(tmp('tade-journal-'), 'journal.db') })
    expect(index.name).toBe('sqlite')
    await index.close()
    expect(() => openIndex('postgres', { path: 'x' })).toThrow(/there is sqlite/)
  })

  it('opens an index of what was said by name, and names the ones there are for one it does not know', async () => {
    const said = openSaidIndex(DEFAULT_SAID_INDEX, { path: join(tmp('tade-journal-'), 'said.db') })
    expect(said.name).toBe('sqlite')
    await said.close()
    expect(() => openSaidIndex('postgres', { path: 'x' })).toThrow(/there is sqlite/)
  })

  it('a fresh chain starts where every chain does', async () => {
    const j = await journal()
    expect(j.chain).toBe(CHAIN_START)
  })
})
