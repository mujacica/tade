import { afterEach, describe, expect, it } from 'vitest'
import { IndexClosedError, type IndexRow, type JournalIndex, OWN } from './port.ts'

// The index of what was said has its suite as a part beside this one, so it stays out of the
// package with it (`scripts/release/stage.ts`'s `notShipped`).
export * from './conformance-said.ts'

// The shared suite every JournalIndex must pass, written before either
// implementation. It asserts the contract a server's journal reads through:
// rows found again by each column in `seq` order, a cursor that pages through
// everything with no gap and no repeat, origins kept apart, a segment rebuilt
// without touching its neighbours, a row handed twice held once, and a closed
// index that says so rather than answering that nothing happened.

export interface JournalIndexConformanceOptions {
  /**
   * The same index opened again, for an implementation that says it is
   * `durable`: what was appended before must still be there.
   */
  reopen?: (index: JournalIndex) => Promise<JournalIndex>
}

/** A row with every column, for a test to override. */
export function row(seq: number, over: Partial<IndexRow> = {}): IndexRow {
  return {
    origin: OWN,
    seq,
    ts: Date.UTC(2027, 0, 1) + seq * 1000,
    type: 'usage',
    rank: 2,
    actor: null,
    for: null,
    project: null,
    task: null,
    lane: null,
    seg: 1,
    off: seq * 100,
    len: 99,
    ...over,
  }
}

const seqs = (rows: readonly IndexRow[]) => rows.map((one) => one.seq)

/** Users, projects and tasks spread over 300 rows, so each column has something to find. */
function spread(): IndexRow[] {
  return Array.from({ length: 300 }, (_, i) => {
    const seq = i + 1
    const user = `u_${(i % 3) + 1}`
    return row(seq, {
      for: user,
      actor: i % 5 === 0 ? `orchestrator:${user}` : `agent:p${i % 4}/t${i % 7}`,
      project: `p${i % 4}`,
      task: `p${i % 4}/t${i % 7}`,
      lane: `p${i % 4}/t${i % 7}/agent`,
      type: i % 10 === 0 ? 'said' : i % 2 ? 'usage' : 'turn_done',
      rank: i % 10 === 0 ? 1 : 2,
      seg: 1 + Math.floor(i / 100),
    })
  })
}

export function journalIndexConformance(
  name: string,
  make: () => Promise<JournalIndex>,
  opts: JournalIndexConformanceOptions = {},
): void {
  describe(`JournalIndex conformance: ${name}`, () => {
    const open: JournalIndex[] = []
    const fresh = async () => {
      const index = await make()
      open.push(index)
      return index
    }
    afterEach(async () => {
      for (const index of open.splice(0)) await index.close()
    })

    it('declares its name and capabilities, with a reason for each it lacks', async () => {
      const index = await fresh()
      expect(index.name).toBe(name)
      for (const capability of ['durable', 'shared'] as const) {
        if (!index.capabilities[capability]) {
          expect(index.capabilities.why[capability], capability).toMatch(/\w+ \w+/)
        }
      }
    })

    it('holds nothing at first, and says so with nought', async () => {
      const index = await fresh()
      expect(await index.last()).toBe(0)
      expect(await index.count()).toBe(0)
      expect(await index.range({ order: 'desc', limit: 10 })).toEqual([])
    })

    it('gives back every column it was given, and where the line is', async () => {
      const index = await fresh()
      const one = row(7, {
        actor: 'agent:pay/fix',
        for: 'u_1',
        project: 'pay',
        task: 'pay/fix',
        lane: 'pay/fix/agent',
        type: 'check_ran',
        rank: 1,
        seg: 3,
        off: 12_345,
        len: 678,
      })
      await index.append([one])
      expect(await index.range({ order: 'asc', limit: 5 })).toEqual([one])
      expect(await index.last()).toBe(7)
    })

    it("finds one user's timeline newest first, a page at a time before a cursor", async () => {
      const index = await fresh()
      const all = spread()
      await index.append(all)
      const mine = all.filter((one) => one.for === 'u_2').map((one) => one.seq)
      const first = await index.range({ where: { for: 'u_2' }, order: 'desc', limit: 10 })
      expect(seqs(first)).toEqual(mine.slice(-10).reverse())
      const next = await index.range({
        where: { for: 'u_2' },
        order: 'desc',
        before: first.at(-1)!.seq,
        limit: 10,
      })
      expect(seqs(next)).toEqual(mine.slice(-20, -10).reverse())
    })

    it('finds by task, project, actor, lane, type and urgency, each in seq order', async () => {
      const index = await fresh()
      const all = spread()
      await index.append(all)
      const cases: Array<
        [Parameters<JournalIndex['range']>[0]['where'], (r: IndexRow) => boolean]
      > = [
        [{ task: 'p1/t3' }, (r) => r.task === 'p1/t3'],
        [{ project: 'p2' }, (r) => r.project === 'p2'],
        [{ actor: 'orchestrator:u_1' }, (r) => r.actor === 'orchestrator:u_1'],
        [{ lane: 'p3/t1/agent' }, (r) => r.lane === 'p3/t1/agent'],
        [{ types: ['said', 'turn_done'] }, (r) => r.type !== 'usage'],
        [{ maxRank: 1 }, (r) => r.rank <= 1],
        [{ for: 'u_3', project: 'p0' }, (r) => r.for === 'u_3' && r.project === 'p0'],
      ]
      for (const [where, holds] of cases) {
        const want = all.filter(holds).map((one) => one.seq)
        expect(want.length, JSON.stringify(where)).toBeGreaterThan(0)
        const got = await index.range({ where, order: 'asc', limit: 1_000 })
        expect(seqs(got), JSON.stringify(where)).toEqual(want)
        expect(await index.count(where), JSON.stringify(where)).toBe(want.length)
      }
    })

    it('a cursor pages through everything with no gap and no repeat', async () => {
      const index = await fresh()
      await index.append(spread())
      const seen: number[] = []
      let after = 0
      for (;;) {
        const page = await index.byCursor(after, 37)
        if (page.length === 0) break
        expect(page.length).toBeLessThanOrEqual(37)
        seen.push(...seqs(page))
        after = page.at(-1)!.seq
      }
      expect(seen).toEqual(Array.from({ length: 300 }, (_, i) => i + 1))
      const filtered = await index.byCursor(250, 100, { for: 'u_1' })
      expect(seqs(filtered)).toEqual(
        spread()
          .filter((one) => one.seq > 250 && one.for === 'u_1')
          .map((one) => one.seq),
      )
    })

    it('reads between two cursors, both ways', async () => {
      const index = await fresh()
      await index.append(spread())
      const asc = await index.range({ order: 'asc', after: 10, before: 16, limit: 100 })
      expect(seqs(asc)).toEqual([11, 12, 13, 14, 15])
      const desc = await index.range({ order: 'desc', after: 10, before: 16, limit: 3 })
      expect(seqs(desc)).toEqual([15, 14, 13])
    })

    it('keeps origins apart: the same seq in two journals is two rows, and a read is inside one', async () => {
      const index = await fresh()
      await index.append([row(1, { for: 'u_1' }), row(2, { for: 'u_1' })])
      await index.append([row(1, { origin: 'node-2', for: 'u_1', off: 9 })])
      expect(seqs(await index.range({ where: { for: 'u_1' }, order: 'asc', limit: 9 }))).toEqual([
        1, 2,
      ])
      const there = await index.range({
        where: { origin: 'node-2', for: 'u_1' },
        order: 'asc',
        limit: 9,
      })
      expect(there).toEqual([row(1, { origin: 'node-2', for: 'u_1', off: 9 })])
      expect(await index.last()).toBe(2)
      expect(await index.last('node-2')).toBe(1)
      expect(await index.last('node-3')).toBe(0)
    })

    it('a row handed twice is held once, as it was handed the second time', async () => {
      const index = await fresh()
      await index.append([row(1), row(2)])
      await index.append([row(2, { off: 5_000 }), row(3)])
      const all = await index.range({ order: 'asc', limit: 10 })
      expect(seqs(all)).toEqual([1, 2, 3])
      expect(all[1]?.off).toBe(5_000)
    })

    it('rebuilds one segment and leaves its neighbours and other origins alone', async () => {
      const index = await fresh()
      const all = spread()
      await index.append(all)
      await index.append([row(150, { origin: 'node-2' })])
      // Segment 2 holds 101–200: compaction dropped every `usage` and moved the rest.
      const kept = all
        .filter((one) => one.seg === 2 && one.type !== 'usage')
        .map((one, i) => ({ ...one, off: i * 10 }))
      await index.rebuild({ origin: OWN, seg: 2, first: 101, last: 200 }, kept)
      const now = await index.range({ order: 'asc', limit: 1_000 })
      const want = [
        ...all.filter((one) => one.seg === 1),
        ...kept,
        ...all.filter((one) => one.seg === 3),
      ]
      expect(now).toEqual(want)
      expect(await index.last('node-2')).toBe(150)
    })

    it('rebuilds from an async stream as well as from a list', async () => {
      const index = await fresh()
      await index.append([row(1), row(2), row(3)])
      async function* stream() {
        yield row(2, { off: 1 })
        yield row(3, { off: 2 })
      }
      await index.rebuild({ origin: OWN, seg: 1, first: 1, last: 3 }, stream())
      expect(await index.range({ order: 'asc', limit: 9 })).toEqual([
        row(2, { off: 1 }),
        row(3, { off: 2 }),
      ])
    })

    it('sets one origin aside whole, and can be emptied and filled again whole', async () => {
      const index = await fresh()
      await index.append([
        row(1),
        row(2),
        row(1, { origin: 'node-2' }),
        row(2, { origin: 'node-2' }),
      ])
      await index.rebuild({ origin: 'node-2' }, [])
      expect(await index.last('node-2')).toBe(0)
      expect(await index.last()).toBe(2)
      await index.rebuild('everything', [row(9, { origin: 'node-3' })])
      expect(await index.last()).toBe(0)
      expect(await index.last('node-3')).toBe(9)
    })

    it('a column the line does not have matches no value asked for', async () => {
      const index = await fresh()
      await index.append([row(1), row(2, { for: 'u_1' })])
      expect(seqs(await index.range({ where: { for: 'u_1' }, order: 'asc', limit: 9 }))).toEqual([
        2,
      ])
    })

    it('refuses a page with no bound', async () => {
      const index = await fresh()
      await expect(index.range({ order: 'asc', limit: 0 })).rejects.toThrow(/whole number/)
      await expect(index.byCursor(0, Number.POSITIVE_INFINITY)).rejects.toThrow(/whole number/)
    })

    it('says it is closed, rather than answering that nothing happened', async () => {
      const index = await make()
      await index.append([row(1)])
      await index.close()
      await expect(index.range({ order: 'asc', limit: 1 })).rejects.toBeInstanceOf(IndexClosedError)
      await expect(index.append([row(2)])).rejects.toBeInstanceOf(IndexClosedError)
      await expect(index.last()).rejects.toBeInstanceOf(IndexClosedError)
      await index.close()
    })

    if (opts.reopen) {
      const reopen = opts.reopen
      it('a durable index still holds its rows once opened again', async () => {
        const index = await make()
        expect(index.capabilities.durable).toBe(true)
        await index.append(spread())
        const again = await reopen(index)
        open.push(again)
        expect(await again.last()).toBe(300)
        expect(await again.count({ for: 'u_1' })).toBe(100)
      })
    }
  })
}
