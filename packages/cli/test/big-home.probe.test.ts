import { runProgram } from '@tade/core/run'
import { describe, expect, it } from 'vitest'

// What the window's one thread is held for on a home as big as a hub's:
// several programs to start at once. (A Claude Code transcript of tens of megabytes was the other
// half; that harness is gone, and a durable agent's record is a store read beside its writer.) On a hub's real home (2.3 GB, seven agents,
// 2026-12-03) these held it for 359 ms, 93 times over 50 ms in two minutes.
//
// **A turn of the event loop is what is timed**, from one `setImmediate` to the
// next, by this process's processor time so that another program's work is not
// in it, and the best of three goes, so one the machine took its time over is
// not either.

const HELD_MS = 50

/** The longest turn of the event loop while `work` went on, in this process's processor time. */
async function longestTurn(work: () => Promise<unknown>): Promise<number> {
  let longest = 0
  let going = true
  let last = process.cpuUsage()
  const turn = () => {
    const used = process.cpuUsage(last)
    longest = Math.max(longest, (used.user + used.system) / 1_000)
    last = process.cpuUsage()
    if (going) setImmediate(turn)
  }
  setImmediate(turn)
  await work()
  // The turn the work ended in is counted too.
  await new Promise((done) => setImmediate(done))
  going = false
  return longest
}

/** The best of three goes. */
async function best(work: () => Promise<unknown>): Promise<number> {
  const turns: number[] = []
  for (let n = 0; n < 3; n++) turns.push(await longestTurn(work))
  return Math.min(...turns)
}

describe('how long a home as big as a hub’s holds the thread', () => {
  it(`is under ${HELD_MS} ms while twenty programs are asked for at once`, async () => {
    const held = await best(() =>
      Promise.all(Array.from({ length: 20 }, () => runProgram('true', []))),
    )
    expect(held).toBeLessThan(HELD_MS)
  })
})
