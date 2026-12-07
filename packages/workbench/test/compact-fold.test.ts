import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JournalPolicy, TadeEvent } from '@tade/core'
import { firedTimes } from '@tade/core/journal'
import { spendFrom } from '@tade/core/spend'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { compactJournal } from '../src/compact.ts'
import { EventIndex } from '../src/event-index.ts'
import { EventLog } from '../src/events.ts'
import { ensureMachine, readMachine } from '../src/machine-file.ts'
import { Workbench } from '../src/workbench.ts'

// What compaction folds: usage lines alike in everything but their counts, and
// the lines a schedule writes every time it comes due with nothing to show for
// it, from before the newest day. On a laptop's 484 MB journal they were
// 278 MB, and every total read out of them is the same answer folded. How a
// copy elsewhere follows a fold is `feeds.test.ts`'s.

/** Small enough that a few hundred made-up lines are over it. */
const FOLDING: JournalPolicy = { maxBytes: 8 * 1024 }

let seq = 0
function event(over: Partial<TadeEvent>): TadeEvent {
  return {
    seq: ++seq,
    ts: '2026-12-01T12:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: {},
    ...over,
  }
}

/** One message an agent was answered with, `minute` minutes past noon on the 1st. */
function usage(task: string, minute: number, tokens: number): TadeEvent {
  return event({
    ts: new Date(Date.UTC(2026, 11, 1, 12, minute, 7)).toISOString(),
    task,
    run: `${task}/agent`,
    detail: {
      model: 'claude-opus-5-5',
      input: 2,
      output: tokens,
      cacheRead: tokens * 10,
      cacheWrite: 5,
      tokens: tokens * 11 + 7,
      usd: tokens / 1000,
      priced: 'exact',
      harness: 'claude-code',
      provider: 'anthropic',
    },
  })
}

/** A watch coming due with nothing to show for it, on the `day`th of December. */
function fired(schedule: string, day: number, minute: number, missed = 0): TadeEvent {
  const at = new Date(Date.UTC(2026, 11, day, 9, minute)).toISOString()
  return event({
    ts: at,
    type: 'schedule_fired',
    detail: { schedule, due: at, missed, ran: true },
  })
}

/** Something said the next morning, which makes the 1st a day before the newest. */
function nextDay(): TadeEvent {
  return event({ ts: '2026-12-02T08:00:00.000Z', type: 'said', detail: { text: 'morning' } })
}

function journal(events: TadeEvent[]): string {
  const path = join(tmp('tade-compact-fold-'), 'events.jsonl')
  writeFileSync(path, events.map((e) => `${JSON.stringify(e)}\n`).join(''))
  return path
}

const read = (path: string): TadeEvent[] =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as TadeEvent)

/** How many times each schedule ran, as everything that counts them counts them. */
function ranBySchedule(events: readonly TadeEvent[]): Record<string, number> {
  const ran: Record<string, number> = {}
  for (const e of events) {
    if (e.type !== 'schedule_fired' || e.detail.ran === false) continue
    const id = String(e.detail.schedule)
    ran[id] = (ran[id] ?? 0) + firedTimes(e)
  }
  return ran
}

/** Every figure of spend, rounded past where adding in another order could move it. */
function spent(events: readonly TadeEvent[]): unknown {
  return JSON.parse(
    JSON.stringify(spendFrom(events), (_, value: unknown) =>
      typeof value === 'number' ? Math.round(value * 1e9) / 1e9 : value,
    ),
  )
}

/** Two agents answered every few seconds for an hour: two hundred lines. */
function anHourOfUsage(): TadeEvent[] {
  const lines: TadeEvent[] = []
  for (let i = 0; i < 100; i++) {
    lines.push(usage('app/refunds', Math.floor(i * 0.6), 100 + i))
    lines.push(usage('app/billing', Math.floor(i * 0.6), 50 + i))
  }
  return lines
}

describe('what compaction folds', () => {
  it('folds usage into a line a quarter hour per run, and every figure of spend is the same', async () => {
    const before = anHourOfUsage()
    const path = journal([...before, nextDay()])
    const done = await compactJournal(path, FOLDING)
    const after = read(path)
    // Sixty minutes is four quarter hours, for each of two runs, and the morning after.
    expect(after).toHaveLength(9)
    expect(done?.folded).toBe(192)
    expect(done?.dropped).toBe(0)
    expect(done?.bytesAfter).toBeLessThan((done?.bytesBefore ?? 0) / 10)
    expect(spent(after)).toEqual(spent(before))
    // Each carries the number and time of the newest line it holds, so it
    // sorts where that one did, and the newest usage line of all is still there.
    expect(after.at(-2)?.seq).toBe(before.at(-1)?.seq)
    expect(done?.merged.map((e) => e.seq)).toEqual(after.slice(0, -1).map((e) => e.seq))
    expect(done?.gone).toHaveLength(192)
  })

  it('keeps apart usage that differs in anything but its counts', async () => {
    const opus = usage('app/refunds', 1, 100)
    const sonnet = usage('app/refunds', 2, 100)
    sonnet.detail.model = 'claude-sonnet-5-5'
    const nothing = usage('app/refunds', 3, 100)
    nothing.detail.usd = 0
    const path = journal([...anHourOfUsage(), opus, sonnet, nothing, nextDay()])
    await compactJournal(path, FOLDING)
    const after = read(path)
    expect(after.length).toBeLessThan(20)
    expect(after.filter((e) => e.detail.model === 'claude-sonnet-5-5')).toHaveLength(1)
    // Money and none is a different answer to how a line is priced.
    expect(after.filter((e) => e.detail.usd === 0)).toHaveLength(1)
  })

  it('folds a schedule’s empty runs into one line a day, and keeps the newest day as it was', async () => {
    const before: TadeEvent[] = []
    for (let day = 1; day <= 3; day++) {
      for (let minute = 0; minute < 50; minute++) {
        before.push(fired('watch-reviews', day, minute, minute === 7 ? 2 : 0))
      }
    }
    const path = journal(before)
    const done = await compactJournal(path, FOLDING)
    const after = read(path)
    // The 1st and the 2nd are a line each; the 3rd, the newest, is fifty.
    expect(after).toHaveLength(52)
    expect(done?.folded).toBe(98)
    expect(after.slice(0, 2).map((e) => [e.detail.times, e.detail.missed])).toEqual([
      [50, 2],
      [50, 2],
    ])
    expect(ranBySchedule(after)).toEqual(ranBySchedule(before))
    // When it last came due is the newest's, which is what a schedule runs on from.
    expect(after.at(-1)?.detail.due).toBe(before.at(-1)?.detail.due)
  })

  it('never folds a run that made a task, which is the record of its making', async () => {
    const made = fired('nightly', 1, 30)
    made.task = 'app/nightly-1'
    const proposed = fired('nightly', 1, 31)
    proposed.detail.proposed = true
    proposed.task = 'app/nightly-2'
    const lines = [...Array.from({ length: 60 }, (_, m) => fired('nightly', 1, m)), made, proposed]
    const path = journal([...lines, fired('nightly', 2, 0)])
    await compactJournal(path, FOLDING)
    const after = read(path)
    expect(after.filter((e) => e.task !== null).map((e) => e.task)).toEqual([
      'app/nightly-1',
      'app/nightly-2',
    ])
    expect(ranBySchedule(after)).toEqual(ranBySchedule([...lines, fired('nightly', 2, 0)]))
  })

  it('keeps every line of the newest day as it was, usage too, and no group spans two days', async () => {
    const before = anHourOfUsage()
    const path = journal(before)
    const text = readFileSync(path, 'utf8')
    // Everything is on the 1st, which is the newest day: nothing to fold.
    expect((await compactJournal(path, FOLDING))?.folded ?? 0).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe(text)
    // A schedule due late on the 1st and run past midnight is two lines, a day each.
    const late = fired('nightly', 1, 0)
    const past = event({
      ts: '2026-12-02T00:03:00.000Z',
      type: 'schedule_fired',
      detail: { schedule: 'nightly', due: '2026-12-01T23:59:00.000Z', missed: 0, ran: true },
    })
    const again = { ...past, seq: ++seq }
    const third = event({ ts: '2026-12-03T08:00:00.000Z', type: 'said' })
    const days = journal([late, fired('nightly', 1, 1), past, again, third])
    await compactJournal(days, { maxBytes: 100 })
    const fold = read(days).filter((e) => e.type === 'schedule_fired')
    expect(fold.map((e) => [e.ts.slice(0, 10), firedTimes(e)])).toEqual([
      ['2026-12-01', 2],
      ['2026-12-02', 2],
    ])
  })

  it('finds the newest day among the lines that travel to other machines', async () => {
    // A tool call stays on this machine, so the 2nd it is written on is not a
    // day a copy elsewhere could find: the 1st is still the newest.
    const stays = event({ ts: '2026-12-02T08:00:00.000Z', type: 'tool_call', detail: {} })
    const path = journal([...anHourOfUsage(), stays])
    expect((await compactJournal(path, FOLDING))?.folded ?? 0).toBe(0)
  })
})

describe('the journal Tade opens, folded', () => {
  it('keeps the index to the file and counts on from where it was', async () => {
    const dir = tmp('tade-compact-fold-index-')
    const path = join(dir, 'events.jsonl')
    const indexPath = join(dir, 'events.jsonl.db')
    const before = anHourOfUsage()
    const lines = [...before, nextDay()]
    writeFileSync(path, lines.map((e) => `${JSON.stringify(e)}\n`).join(''))
    const kept = EventIndex.open(indexPath)
    kept?.insertMany(lines)
    kept?.close()
    const last = seq

    const log = await EventLog.open({ path, indexPath, journal: FOLDING })
    try {
      const lines = readFileSync(path, 'utf8').trim().split('\n').length
      expect(log.index?.count()).toBe(lines)
      // Read through the index, which wrote the merged lines again.
      expect(spent(await log.read({ types: ['usage'] }))).toEqual(spent(before))
      const said = (await log.read({ types: ['journal_compacted'] })).at(-1)
      expect(said?.detail).toMatchObject({ folded: 192, dropped: 0 })
      expect(log.folded).toBe(192)
      expect((await log.append({ type: 'said' })).seq).toBe(last + 2)
    } finally {
      await log.close()
    }
  })

  it('begins a new epoch where it folded, because a copy elsewhere holds the lines as they were', async () => {
    const home = tmp('tade-fold-epoch-')
    writeFileSync(join(home, 'config.yaml'), 'journal:\n  max_mb: 1\n')
    // Who it was before, with its journal begun.
    const before = (await ensureMachine(home, Date.parse('2026-12-01T00:00:00Z'))).file
    // Over a megabyte of the 1st's usage, and the morning after.
    const lines: TadeEvent[] = []
    while (lines.length < 4_000) lines.push(...anHourOfUsage())
    writeFileSync(
      join(home, 'events.jsonl'),
      [...lines, nextDay()].map((e) => `${JSON.stringify(e)}\n`).join(''),
    )
    const first = await Workbench.open({ home })
    const folded = first.machine
    await first.close()
    expect(folded.id).toBe(before.id)
    expect(folded.epoch.id).not.toBe(before.epoch.id)
    expect(await readMachine(home)).toEqual(folded)
    const second = await Workbench.open({ home })
    try {
      // Nothing more to fold, so the life stands.
      expect(second.machine).toEqual(folded)
    } finally {
      await second.close()
    }
  })
})
