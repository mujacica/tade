import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { runtimeFrom } from '@tade/core/runtime'
import { spendFrom } from '@tade/core/spend'
import { statsFrom } from '@tade/core/stats'
import { Journal, openIndex } from '@tade/journal'
import { EventLog, type EventStore } from '@tade/workbench/events'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The seam between local Tade's `events.jsonl` and a server's segmented
// journal (`EventStore`): one journal replayed into both, and every fold — and
// every read the folds are fed by — answers the same over either. What a
// server line has besides (`actor`, `for`, `project`) is left out of the
// comparison, because it is what the server adds and local Tade has none of.

const dirs: string[] = []
const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const close of closing.splice(0).reverse()) await close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tade-seam-'))
  dirs.push(dir)
  return dir
}

const START = Date.parse('2026-12-01T09:00:00.000Z')
const MINUTE = 60_000

/** Three tasks' worth of work: runs, turns, models, spend, commits and checks, a minute apart. */
function journal(): EventInput[] {
  const out: EventInput[] = []
  for (const [i, task] of ['shop/refunds', 'shop/ledger', 'api/limits'].entries()) {
    const run = `r${i + 1}`
    out.push(
      { type: 'task_created', task, detail: { project: task.split('/')[0], intent: 'fix it' } },
      {
        type: 'run_started',
        task,
        run,
        detail: { harness: i === 2 ? 'claude-code' : 'pi', model: 'claude-sonnet-5-5' },
      },
      {
        type: 'run_model',
        task,
        run,
        detail: { model: 'claude-sonnet-5-5', provider: 'anthropic' },
      },
      { type: 'turn_started', task, run, detail: {} },
      {
        type: 'usage',
        task,
        run,
        detail: {
          model: 'claude-sonnet-5-5',
          provider: 'anthropic',
          input: 1_000 * (i + 1),
          output: 200,
          tokens: 1_000 * (i + 1) + 200,
          usd: 0.05 * (i + 1),
        },
      },
      { type: 'turn_done', task, run, detail: {} },
      {
        type: 'commit_seen',
        task,
        detail: {
          project: task.split('/')[0],
          sha: `${i}`.repeat(40),
          attributed: i !== 1,
          added: 10 * (i + 1),
          removed: 2,
          files: 1,
        },
      },
      {
        type: 'check_ran',
        task,
        detail: { check: 'tests', state: i === 1 ? 'failed' : 'passed', ms: 1_000 * (i + 1) },
      },
      { type: 'run_exited', task, run, detail: { code: 0 } },
      { type: 'task_done', task, detail: {} },
    )
  }
  out.push({ type: 'warning', detail: { message: 'nothing in particular' } })
  return out
}

/** A line as local Tade has it: what a server adds taken off. */
const local = ({ actor: _a, for: _f, project: _p, ...rest }: TadeEvent & Record<string, unknown>) =>
  rest

async function both(): Promise<{ log: EventStore; segmented: EventStore }> {
  let now = START
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const log = await EventLog.open({ path: join(tmp(), 'events.jsonl') })
  closing.push(() => log.close())
  const home = tmp()
  const index = openIndex('sqlite', { path: join(home, 'journal.db') })
  closing.push(async () => index.close())
  const segmented = await Journal.open({
    dir: join(home, 'journal'),
    index,
    clock: () => now,
    // Small, so the replay crosses segments: a read that forgot one would show.
    maxSegmentBytes: 2_000,
  })
  closing.push(() => segmented.close())
  for (const input of journal()) {
    vi.setSystemTime(now)
    await log.append(input)
    await segmented.append(input)
    now += MINUTE
  }
  vi.setSystemTime(now)
  return { log, segmented }
}

describe('the journal seam', () => {
  it('reads back the same lines from events.jsonl and from sealed segments', async () => {
    const { log, segmented } = await both()
    expect((segmented as Journal).segments.length).toBeGreaterThan(1)
    const filters = [
      {},
      { types: ['usage', 'run_started'] as const },
      { task: 'shop/ledger' },
      { since: 7 },
      { limit: 5 },
      { types: ['check_ran'] as const, limit: 2 },
      { minUrgency: 'notable' as const },
    ]
    for (const filter of filters) {
      const a = (await log.read(filter)).map(local)
      const b = (await segmented.read(filter)).map(local)
      expect(b, JSON.stringify(filter)).toEqual(a)
    }
    const paged = async (store: EventStore) => {
      const out: unknown[][] = []
      for await (const page of store.pages({ types: ['usage', 'turn_started', 'turn_done'] }, 2))
        out.push(page.map(local))
      return out
    }
    expect(await paged(segmented)).toEqual(await paged(log))
  })

  it('folds runtime, spend and statistics to the same answers over both', async () => {
    const { log, segmented } = await both()
    const a = await log.read()
    const b = await segmented.read()
    const now = START + 60 * MINUTE
    const spend = spendFrom(a)
    expect(spend.total.usd).toBeGreaterThan(0)
    expect(spendFrom(b)).toEqual(spend)
    expect(spendFrom(b, { since: START + 15 * MINUTE })).toEqual(
      spendFrom(a, { since: START + 15 * MINUTE }),
    )
    const runtime = runtimeFrom(a, { now })
    expect(runtimeFrom(b, { now })).toEqual(runtime)
    const stats = statsFrom(a)
    expect(stats.produced.commits).toBe(3)
    expect(statsFrom(b)).toEqual(stats)
  })

  it('tells a subscriber the same lines, in the same order', async () => {
    const { log, segmented } = await both()
    const heard: Record<'a' | 'b', string[]> = { a: [], b: [] }
    const stops = [
      log.subscribe((e) => heard.a.push(`${e.seq}:${e.type}`), { types: ['warning'] }),
      segmented.subscribe((e) => heard.b.push(`${e.seq}:${e.type}`), { types: ['warning'] }),
    ]
    for (const store of [log, segmented]) {
      await store.append({ type: 'usage', task: 'x/y', detail: { usd: 0 } })
      await store.append({ type: 'warning', detail: { message: 'one' } })
      await store.append({ type: 'warning', detail: { message: 'two' } })
    }
    await vi.waitFor(() => expect(heard.b).toHaveLength(2))
    await vi.waitFor(() => expect(heard.a).toHaveLength(2))
    expect(heard.b).toEqual(heard.a)
    for (const stop of stops) stop()
  })
})
