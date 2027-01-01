import { describe, expect, it } from 'vitest'
import {
  BACKLOG_SCAN,
  type Back,
  backlogFrom,
  type Counted,
  fitPage,
  followingFrom,
  openingOf,
  pageBack,
  startOf,
} from '../src/backlog.ts'
import { BACKLOG_BYTES } from '../src/frames.ts'

// Where a bounded backlog begins: by lines, by bytes, by what the stream keeps,
// and never before the cursor it was given.

/** Lines `from`..`to`, newest first, as a backend reads them back. */
function lines(from: number, to: number, kept = (_seq: number) => true, bytes = 100): Counted[] {
  const out: Counted[] = []
  for (let seq = to; seq >= from; seq--) out.push({ seq, kept: kept(seq), bytes })
  return out
}

describe('where a bounded backlog begins', () => {
  it('is the cursor where everything after it fits', () => {
    expect(startOf(0, 10, lines(1, 8), false)).toBe(0)
    expect(startOf(4, 10, lines(5, 8), false)).toBe(4)
  })

  it('leaves out all but the newest lines the stream keeps', () => {
    expect(startOf(0, 10, lines(1, 100), false)).toBe(90)
    // Every other line is the stream’s: the ten newest are 82 to 100.
    expect(
      startOf(
        0,
        10,
        lines(1, 100, (seq) => seq % 2 === 0),
        false,
      ),
    ).toBe(80)
  })

  it('holds long lines to about a megabyte, and hands the newest over whatever its size', () => {
    const big = Math.floor(BACKLOG_BYTES / 4)
    expect(
      startOf(
        0,
        500,
        lines(1, 100, () => true, big),
        false,
      ),
    ).toBe(96)
    expect(
      startOf(
        0,
        500,
        lines(1, 3, () => true, BACKLOG_BYTES * 2),
        false,
      ),
    ).toBe(2)
  })

  it('never begins further back than it read, nor before the cursor', () => {
    // Read 50 and found only five kept, with more unread: what it read, and nothing older.
    expect(
      startOf(
        0,
        10,
        lines(51, 100, (seq) => seq % 10 === 0),
        true,
      ),
    ).toBe(50)
    expect(
      startOf(
        70,
        10,
        lines(51, 100, () => false),
        true,
      ),
    ).toBe(70)
  })

  it('reads the newest lines once, at most a bounded number', async () => {
    const asked: number[] = []
    const start = await backlogFrom(0, 10, async (limit) => {
      asked.push(limit)
      return lines(1, 30)
    })
    expect(start).toBe(20)
    expect(asked).toHaveLength(1)
  })
})

describe('a following that begins once its start is known', () => {
  it('follows from the start, or never where it was closed first or the start failed', async () => {
    const began: number[] = []
    const closed: number[] = []
    const follow = (after: number) => {
      began.push(after)
      return { close: () => closed.push(after) }
    }
    const one = followingFrom(Promise.resolve(7), follow, () => {})
    await Promise.resolve()
    expect(began).toEqual([7])
    one.close()
    expect(closed).toEqual([7])

    const early = followingFrom(Promise.resolve(9), follow, () => {})
    early.close()
    await Promise.resolve()
    expect(began).toEqual([7])

    const failures: unknown[] = []
    followingFrom(Promise.reject(new Error('no index')), follow, (cause) => failures.push(cause))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(failures).toHaveLength(1)
    expect(began).toEqual([7])
  })
})

describe('a conversation opened on its newest lines, and read back', () => {
  /** A journal of lines 1..`to`, read back as an index reads it, and how many were handed over. */
  function journal(to: number, kept: (seq: number) => boolean, busy?: (seq: number) => boolean) {
    const handed = { lines: 0 }
    const read = async (range: { after: number; before?: number; limit: number }) => {
      const out: Back[] = []
      const top = Math.min(to, (range.before ?? Number.POSITIVE_INFINITY) - 1)
      for (let seq = top; seq > range.after && out.length < range.limit; seq--)
        out.push({ seq, kept: kept(seq), bytes: 100, ...(busy?.(seq) ? { busy: true } : {}) })
      handed.lines += out.length
      return out
    }
    return { read, handed }
  }

  it('finds its own newest lines however many another conversation’s came after them', async () => {
    const { read } = journal(20_000, (seq) => seq <= 30)
    expect(await openingOf(0, 10, read)).toEqual({ from: 20, opened: { earlier: 21, turn: null } })
  })

  it('reads a long journal’s newest lines and not the rest of it', async () => {
    const { read, handed } = journal(1_000_000, () => true)
    expect((await openingOf(0, 50, read)).from).toBe(999_950)
    expect(handed.lines).toBeLessThanOrEqual(2 * BACKLOG_SCAN)
  })

  it('pages back to the start, and the page that reaches it says so', async () => {
    const { read } = journal(9, (seq) => seq % 2 === 1)
    const one = await pageBack(9, 2, read)
    expect(one.lines.map((line) => line.seq)).toEqual([5, 7])
    expect(one.earlier).toBe(5)
    const two = await pageBack(5, 2, read)
    expect(two.lines.map((line) => line.seq)).toEqual([1, 3])
    expect(two.earlier).toBeNull()
  })

  it('says the turn in flight only where its line is before the newest', async () => {
    const began = (seq: number) => seq === 5
    const { read } = journal(40, () => true, began)
    expect((await openingOf(0, 10, read)).opened?.turn).toBe(5)
    expect((await openingOf(0, 38, read)).opened?.turn).toBeNull()
  })

  it('keeps a page’s newest lines where they do not all fit, and one too long alone', () => {
    const items = [1, 2, 3].map((seq) => ({ seq, words: 'x'.repeat(40) }))
    expect(fitPage({ items, earlier: null }, 150)).toEqual({ items: items.slice(1), earlier: 2 })
    expect(fitPage({ items, earlier: null }, 10)).toEqual({ items: items.slice(2), earlier: 3 })
    expect(fitPage({ items, earlier: 1 })).toEqual({ items, earlier: 1 })
  })
})
