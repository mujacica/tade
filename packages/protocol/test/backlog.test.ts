import { describe, expect, it } from 'vitest'
import { backlogFrom, type Counted, followingFrom, startOf } from '../src/backlog.ts'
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
