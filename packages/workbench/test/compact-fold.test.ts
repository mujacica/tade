import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JournalPolicy, TadeEvent } from '@tade/core'
import { firedTimes } from '@tade/core/journal'
import { spendFrom } from '@tade/core/spend'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { compactJournal, journalGiven } from '../src/compact.ts'
import { EventIndex } from '../src/event-index.ts'
import { EventLog } from '../src/events.ts'

// What compaction folds, where no other machine holds a copy to fork: usage
// lines alike in everything but their counts, and the lines a schedule writes
// every time it comes due with nothing to show for it. On a laptop's 484 MB
// journal they were 278 MB, and every total read out of them is the same
// answer folded.

/** Small enough that a few hundred made-up lines are over it. */
const FOLDING: JournalPolicy = { maxBytes: 8 * 1024, fold: true }
/** The same ceiling, on a journal another machine holds a copy of. */
const GIVEN: JournalPolicy = { maxBytes: 8 * 1024 }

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
    const path = journal(before)
    const done = await compactJournal(path, FOLDING)
    const after = read(path)
    // Sixty minutes is four quarter hours, for each of two runs.
    expect(after).toHaveLength(8)
    expect(done?.folded).toBe(192)
    expect(done?.dropped).toBe(0)
    expect(done?.bytesAfter).toBeLessThan((done?.bytesBefore ?? 0) / 10)
    expect(spent(after)).toEqual(spent(before))
    // Each carries the number and time of the newest line it holds, so it
    // sorts where that one did, and the newest line of all is still there.
    expect(after.at(-1)?.seq).toBe(before.at(-1)?.seq)
    expect(done?.merged.map((e) => e.seq)).toEqual(after.map((e) => e.seq))
    expect(done?.gone).toHaveLength(192)
  })

  it('keeps apart usage that differs in anything but its counts', async () => {
    const opus = usage('app/refunds', 1, 100)
    const sonnet = usage('app/refunds', 2, 100)
    sonnet.detail.model = 'claude-sonnet-5-5'
    const nothing = usage('app/refunds', 3, 100)
    nothing.detail.usd = 0
    const path = journal([...anHourOfUsage(), opus, sonnet, nothing])
    await compactJournal(path, FOLDING)
    const after = read(path)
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

  it('folds nothing in a journal another machine holds a copy of, and says that is why', async () => {
    const before = anHourOfUsage()
    const path = journal(before)
    const text = readFileSync(path, 'utf8')
    const done = await compactJournal(path, GIVEN)
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(done?.folded).toBe(0)
    expect(done?.stillOver).toContain('another machine holds a copy of this journal')
  })

  it('does not take a look made without folding as the answer for one that folds', async () => {
    const path = journal(anHourOfUsage())
    // The first open was of a journal that had travelled, and remembers it.
    await compactJournal(path, GIVEN)
    const done = await compactJournal(path, FOLDING)
    expect(done?.folded).toBe(192)
  })
})

describe('the journal Tade opens, folded', () => {
  it('keeps the index to the file and counts on from where it was', async () => {
    const dir = tmp('tade-compact-fold-index-')
    const path = join(dir, 'events.jsonl')
    const indexPath = join(dir, 'events.jsonl.db')
    const before = anHourOfUsage()
    writeFileSync(path, before.map((e) => `${JSON.stringify(e)}\n`).join(''))
    const kept = EventIndex.open(indexPath)
    kept?.insertMany(before)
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
      expect((await log.append({ type: 'said' })).seq).toBe(last + 2)
    } finally {
      await log.close()
    }
  })
})

describe('whether another machine may hold a copy of a journal', () => {
  it('is no for a home that never exchanged one', async () => {
    const home = tmp('tade-given-')
    expect(await journalGiven(home)).toBe(false)
    // A remote's own folder is kept by its name, and holds no copy of a journal.
    mkdirSync(join(home, 'machines', 'laptop'), { recursive: true })
    expect(await journalGiven(home)).toBe(false)
  })

  it('is yes for a home holding a copy of another machine’s', async () => {
    const home = tmp('tade-given-')
    mkdirSync(join(home, 'machines', '47329b67-eb7a-46a7-a144-b01e34b9e3bb'), { recursive: true })
    expect(await journalGiven(home)).toBe(true)
  })

  it('is yes for a home that has read its own journal for the chain it serves', async () => {
    const home = tmp('tade-given-')
    mkdirSync(join(home, 'copies-read'), { recursive: true })
    writeFileSync(join(home, 'copies-read', 'own.chain'), '')
    expect(await journalGiven(home)).toBe(true)
  })
})
