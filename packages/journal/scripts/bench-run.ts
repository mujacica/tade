import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { EventType } from '@tade/core/events'
import type { IndexRow, JournalIndex } from '@tade/journal-index-core'
import { openSqliteIndex } from '@tade/journal-index-sqlite'
import { type Held, Ring } from '../src/follow.ts'
import { Journal } from '../src/journal.ts'
import { rowOf } from '../src/segments.ts'

// The journal benchmark of the server design (§6.3, *Journal performance*),
// run against the journal itself rather than a sketch of it. The design's
// numbers were measured on ipax at 10M events with `journal-bench.mjs`, beside
// the design in Tade's documents; this is the same synthetic load — today's
// type mix and line sizes, padded to a laptop journal's ~500-byte mean, with
// `actor`, `for` and `project`, 20 users and 15 projects — through `Journal`,
// the SQLite index and the follower.
//
// `journal.probe.test.ts` runs it small and holds each figure to a floor far
// under what ipax measured, so what it catches is a read that scans, a writer
// that syncs a line at a time, or a row that holds its line — not a slow
// machine. `bench.ts` runs it at any size and prints what it measured.

/** The type mix and mean line size of ipax's journal, per type. */
const MIX: ReadonlyArray<readonly [EventType, number, number]> = [
  ['usage', 8541, 383],
  ['output', 8131, 219],
  ['remote_synced', 3468, 326],
  ['machine_seen', 1751, 201],
  ['watch_checked', 1439, 354],
  ['schedule_fired', 1285, 224],
  ['tool_call', 973, 518],
  ['person_present', 766, 165],
  ['check_ran', 766, 302],
  ['turn_started', 668, 214],
  ['turn_done', 655, 224],
  ['plan_said', 620, 377],
  ['commit_seen', 555, 306],
  ['state_change', 494, 230],
  ['task_removed', 424, 250],
  ['task_created', 423, 900],
  ['proposal_decided', 387, 412],
  ['lane_adopted', 385, 263],
  ['said', 300, 420],
  ['task_done', 156, 529],
]

export const USERS = 20
export const PROJECTS = 15

/** A deterministic stream of events in today's shape, as `journal-bench.mjs` made them. */
export function synthetic(): { next(): EventInput; names: string[] } {
  let s = 0x9e3779b9
  const rnd = () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }
  const total = MIX.reduce((sum, one) => sum + one[1], 0)
  const cumulative: number[] = []
  let c = 0
  for (const one of MIX) {
    c += one[1]
    cumulative.push(c / total)
  }
  const pick = () => {
    const r = rnd()
    for (let i = 0; i < cumulative.length; i++) if (r < cumulative[i]!) return MIX[i]!
    return MIX[0]!
  }
  const filler = 'abcdefghijklmnopqrstuvwxyz0123456789 '.repeat(200)
  const scale = 520 / 318
  let task = 0
  let left = 0
  let owner = 'u_1'
  let project = 'p_1'
  const names: string[] = []
  return {
    names,
    next(): EventInput {
      if (left-- <= 0) {
        task++
        left = 20 + Math.floor(rnd() * 60)
        owner = `u_${Math.floor(rnd() ** 2 * USERS) + 1}`
        project = `p_${Math.floor(rnd() * PROJECTS) + 1}`
        names.push(`${project}/t_${task}`)
      }
      const [type, , size] = pick()
      const name = `${project}/t_${task}`
      const r = rnd()
      const actor =
        r < 0.15
          ? owner
          : r < 0.35
            ? `orchestrator:${owner}`
            : r < 0.9
              ? `agent:${name}`
              : 'integration:slack'
      const want = Math.round(size * scale * (0.6 + rnd() * 0.8))
      return {
        type,
        urgency: type === 'output' ? 'trace' : 'routine',
        task: name,
        lane: `${name}/agent`,
        actor,
        for: owner,
        detail: { text: filler.slice(0, Math.max(0, want - 200)) },
      } as EventInput
    },
  }
}

/** An index that counts the batches it is handed: one call per group commit. */
export function counting(index: JournalIndex): JournalIndex & { appends: number } {
  const counted = Object.create(index) as JournalIndex & { appends: number }
  counted.appends = 0
  counted.append = (rows: readonly IndexRow[]) => {
    counted.appends++
    return index.append(rows)
  }
  return counted
}

const ms = (from: number) => performance.now() - from

/** p50, p99 and max of a list of milliseconds. */
export function quantiles(lat: number[]): { p50: number; p99: number; max: number } {
  const sorted = [...lat].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!
  return { p50: at(0.5), p99: at(0.99), max: sorted.at(-1)! }
}

export interface BenchOptions {
  dir: string
  events: number
  /** Segments are sealed past this, so a run small enough for a test still has sealed ones. */
  segmentBytes?: number
  /** How many reads each query is timed over. */
  reads?: number
}

export interface BenchResult {
  live: { events: number; perSec: number; batches: number; bytes: number; meanLine: number }
  timelineLatest: ReturnType<typeof quantiles>
  timelineDeep: ReturnType<typeof quantiles>
  taskAll: ReturnType<typeof quantiles>
  projectLatest: ReturnType<typeof quantiles>
  cursorTail1000: ReturnType<typeof quantiles>
  rebuild: { events: number; seconds: number; perSec: number }
  index: { bytes: number; perEvent: number }
  compact: {
    segment: number
    before: number
    after: number
    dropped: number
    seconds: number
  } | null
  fanout: { events: number; subscribers: number; deliveries: number; perSec: number }
}

/** Run the design's measurements against the journal, in a folder of its own. */
export async function benchJournal(opts: BenchOptions): Promise<BenchResult> {
  const dir = join(opts.dir, 'journal')
  const dbPath = join(opts.dir, 'journal.db')
  const reads = opts.reads ?? 2_000
  const make = synthetic()
  const index = counting(openSqliteIndex({ path: dbPath }))
  let journal = await Journal.open({
    dir,
    index,
    ...(opts.segmentBytes ? { maxSegmentBytes: opts.segmentBytes } : {}),
    ring: 1_024,
  })

  // 1. The live path: group commit and the index rows, in the one writer. As
  // a busy master sees it: many appends in flight, each answered once durable.
  const started = performance.now()
  const inFlight = 4_096
  for (let done = 0; done < opts.events; ) {
    const wave = Math.min(inFlight, opts.events - done)
    await Promise.all(Array.from({ length: wave }, () => journal.append(make.next())))
    done += wave
  }
  const liveMs = ms(started)
  const bytes = journal.segments.reduce((sum, one) => sum + one.bytes, 0)
  const live = {
    events: opts.events,
    perSec: Math.round(opts.events / (liveMs / 1_000)),
    batches: index.appends,
    bytes,
    meanLine: Math.round(bytes / opts.events),
  }

  // 2. Reads, each a range on one column and a read of the lines it names.
  let s = 7
  const rnd = () => {
    s = (s * 1_103_515_245 + 12_345) & 0x7fffffff
    return s / 0x7fffffff
  }
  const maxSeq = journal.seq
  const time = async (fn: () => Promise<unknown>, k: number) => {
    const lat: number[] = []
    for (let i = 0; i < k; i++) {
      const at = performance.now()
      await fn()
      lat.push(ms(at))
    }
    return quantiles(lat)
  }
  const user = () => `u_${1 + Math.floor(rnd() * USERS)}`
  const timelineLatest = await time(
    () => journal.range({ where: { for: user() }, order: 'desc', limit: 100 }),
    reads,
  )
  const timelineDeep = await time(
    () =>
      journal.range({
        where: { for: user() },
        order: 'desc',
        before: 1 + Math.floor(rnd() * maxSeq),
        limit: 100,
      }),
    reads,
  )
  const taskAll = await time(
    () =>
      journal.range({
        where: { task: make.names[Math.floor(rnd() * make.names.length)]! },
        order: 'asc',
        limit: 1_000,
      }),
    reads,
  )
  const projectLatest = await time(
    () =>
      journal.range({
        where: { project: `p_${1 + Math.floor(rnd() * PROJECTS)}` },
        order: 'desc',
        limit: 100,
      }),
    reads,
  )
  const cursorTail1000 = await time(
    () => journal.range({ order: 'asc', after: Math.max(0, maxSeq - 5_000), limit: 1_000 }),
    Math.max(10, Math.floor(reads / 4)),
  )

  // 3. The index is derived: deleted, it costs one rebuild at the next open.
  await journal.close()
  await index.close()
  const indexBytes = statSync(dbPath).size
  for (const one of ['', '-wal', '-shm']) rmSync(`${dbPath}${one}`, { force: true })
  const rebuilt = openSqliteIndex({ path: dbPath })
  const rebuildAt = performance.now()
  journal = await Journal.open({
    dir,
    index: rebuilt,
    ...(opts.segmentBytes ? { maxSegmentBytes: opts.segmentBytes } : {}),
  })
  const rebuildSeconds = ms(rebuildAt) / 1_000

  // 4. Compacting one sealed segment: the samples dropped, rewritten, its rows rebuilt.
  const sealed = journal.segments.find((one) => one.sealed !== null && one.compacted === null)
  let compact: BenchResult['compact'] = null
  if (sealed) {
    const at = performance.now()
    const done = await journal.compact(sealed.n)
    // A compaction that did not happen is never reported as one that dropped nothing.
    if (done === null)
      throw new Error(
        `segment ${sealed.n} is sealed and uncompacted, yet compacting it did nothing`,
      )
    compact = {
      segment: sealed.n,
      before: done.before.bytes,
      after: done.after.bytes,
      dropped: Object.values(done.dropped).reduce((sum, k) => sum + k, 0),
      seconds: ms(at) / 1_000,
    }
  }
  await journal.close()
  await rebuilt.close()

  // 5. Fan-out: every line offered to a thousand followers, each with what its device may see.
  const { Follower } = await import('../src/follow.ts')
  const fanEvents = Math.min(20_000, opts.events)
  const ring = new Ring(1, 0)
  const followers = Array.from({ length: 1_000 }, (_, i) => {
    const where = i % 2 ? { for: `u_${1 + (i % USERS)}` } : { project: `p_${1 + (i % PROJECTS)}` }
    let delivered = 0
    const follower = new Follower(
      { after: 0, where, deliver: () => void delivered++ },
      { after: async () => [] },
    )
    return { follower, count: () => delivered }
  })
  const feed = synthetic()
  const held: Held[] = []
  for (let i = 1; i <= fanEvents; i++) {
    const input = feed.next()
    const event = {
      seq: i,
      ts: new Date(Date.UTC(2027, 0, 1) + i * 1_000).toISOString(),
      type: input.type,
      urgency: input.urgency ?? 'routine',
      task: input.task ?? null,
      lane: input.lane ?? null,
      run: null,
      actor: input.actor ?? null,
      for: input.for ?? null,
      detail: input.detail ?? {},
    }
    held.push({
      event,
      line: JSON.stringify(event),
      row: rowOf(event, '', { seg: 1, off: 0, len: 0 }),
    })
  }
  await new Promise((r) => setTimeout(r, 0))
  const fanAt = performance.now()
  for (const one of held) {
    ring.push(one)
    for (const { follower } of followers) follower.offer(one)
    // Let the followers drain as a live server does between batches.
    if (one.event.seq % 512 === 0) await new Promise((r) => setImmediate(r))
  }
  await new Promise((r) => setImmediate(r))
  const fanSeconds = ms(fanAt) / 1_000
  const deliveries = followers.reduce((sum, one) => sum + one.count(), 0)
  for (const { follower } of followers) follower.close()

  return {
    live,
    timelineLatest,
    timelineDeep,
    taskAll,
    projectLatest,
    cursorTail1000,
    rebuild: {
      events: opts.events,
      seconds: rebuildSeconds,
      perSec: Math.round(opts.events / rebuildSeconds),
    },
    index: { bytes: indexBytes, perEvent: Math.round(indexBytes / opts.events) },
    compact,
    fanout: {
      events: fanEvents,
      subscribers: followers.length,
      deliveries,
      perSec: Math.round(fanEvents / fanSeconds),
    },
  }
}
