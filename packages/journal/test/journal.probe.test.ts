import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { benchJournal } from '../scripts/bench-run.ts'

// The server journal's benchmark (design §6.3), held as a test.
//
// The design's figures were measured on ipax at 10M events, at `nice 19` while
// other agents worked: 63,000 lines a second on the live path, a user's latest
// 100 in 0.41 ms at p99, a rebuild at ~172,000 lines a second, 190 bytes of
// index a line. This runs the same load through the journal itself at 60,000
// events — enough to seal segments and for a read that scans to be slow — and
// holds each figure to a floor one to two orders under ipax's, so it fails for a
// read that scans a file, a writer that syncs each line, a row that carries its
// line, or a rebuild that inserts under its indexes, and not for a busy laptop.
// `node packages/journal/scripts/bench.ts <folder> 10000000` is the full run.
//
// **What it counts is paced by the thing counted**, never by a sleep: lines
// a second over a fixed number of lines, and the latency of a fixed number of
// reads.

const EVENTS = 60_000

it('writes, reads, rebuilds, compacts and fans out as the design measured, within a wide margin', async () => {
  const r = await benchJournal({
    dir: tmp('tade-journal-bench-'),
    events: EVENTS,
    segmentBytes: 8 * 1024 * 1024,
    reads: 300,
  })
  // What was measured, for whoever reads a failure.
  console.info(JSON.stringify(r))

  // The live path: group commit and index rows in one writer. One index batch
  // per commit, so a writer that committed a line at a time shows here first.
  expect(r.live.meanLine).toBeGreaterThan(300)
  expect(r.live.batches).toBeLessThan(EVENTS / 100)
  expect(r.live.perSec).toBeGreaterThan(5_000)

  // Reads are a range on one column and a read of each line it names: never
  // proportional to the journal. ipax: 0.41, 0.47, 0.30, 0.41 and 2.4 ms at p99.
  // Held at the median: a read that scans the journal is slow every time, so
  // its median shows it, while the p99 of 300 reads is three of them, which a
  // loaded laptop stalls — the same five reads alone at load ~22 had medians
  // of 0.3–0.7 and 4.6–5.8 ms and p99s anywhere from 2.7 to 170 and 107 to
  // 350 ms, red in six of 22 runs with no change to the journal.
  expect(r.timelineLatest.p50).toBeLessThan(5)
  expect(r.timelineDeep.p50).toBeLessThan(5)
  expect(r.taskAll.p50).toBeLessThan(5)
  expect(r.projectLatest.p50).toBeLessThan(5)
  expect(r.cursorTail1000.p50).toBeLessThan(50)

  // The index holds positions, not lines: ipax 190 bytes a line against 742
  // with the line in the row. Not timed, so held close.
  expect(r.index.perEvent).toBeLessThan(400)

  // A deleted index is one rebuild: ipax ~172,000 lines a second.
  expect(r.rebuild.perSec).toBeGreaterThan(10_000)

  // Compacting a sealed segment drops its samples (`output`, about a fifth of
  // the mix) and nothing else.
  expect(r.compact).not.toBeNull()
  expect(r.compact!.dropped).toBeGreaterThan(0)
  expect(r.compact!.after).toBeLessThan(r.compact!.before)
  expect(r.compact!.seconds).toBeLessThan(10)

  // A thousand followers, each line matched against every one's filter: ipax
  // 103,000 lines a second for the matching alone.
  expect(r.fanout.deliveries).toBeGreaterThan(r.fanout.events)
  expect(r.fanout.perSec).toBeGreaterThan(1_000)
})
