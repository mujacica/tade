import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { countEveryRead, type EveryRead } from '../../../../test/fixtures/reads.ts'
import type { CheckLog } from '../src/port.ts'

// A record of runs met by a process that started after it was last read:
// `KeptLines` keeps what it read in memory only, so every window and every
// status process read the record whole (2 MB on 4 December) to answer what the
// last one had. Each "process" here is the module loaded afresh, which is all
// a new one has.

type Records = typeof import('../src/records.ts')

/** The records module as a process just started has it: nothing read, nothing kept. */
async function fresh(): Promise<Records> {
  vi.resetModules()
  return import('../src/records.ts')
}

const run = (id: string, over: Partial<CheckLog> = {}): CheckLog => ({
  id,
  check: 'tests',
  commit: 'a1b2c3d',
  state: 'passed',
  where: { kind: 'here', runner: 'local', host: 'mbp' },
  required: true,
  startedAt: '2026-12-03T05:11:02.114Z',
  finishedAt: '2026-12-03T05:12:06.802Z',
  code: 0,
  summary: null,
  by: 'demo/task',
  tail: 'x'.repeat(2_000),
  ...over,
})

const DAY_AGO = () => new Date(Date.now() - 24 * 60 * 60_000)

/** Every file in the folder as it is the morning after: past the racy window. */
function aged(dir: string): void {
  for (const name of readdirSync(dir)) utimesSync(join(dir, name), DAY_AGO(), DAY_AGO())
}

const ids = (runs: readonly { id: string }[]) => runs.map((one) => one.id)

describe('the runs of a record, less their tails', () => {
  let reads: EveryRead | null = null
  afterEach(() => {
    reads?.stop()
    reads = null
  })

  async function recorded(n: number): Promise<{ dir: string; written: string[] }> {
    const dir = tmp('tade-standing-')
    const records = await fresh()
    const written = Array.from({ length: n }, (_, i) => `run-${i}`)
    for (const id of written) await records.writeRun(dir, run(id))
    aged(dir)
    return { dir, written }
  }

  it('answers what the whole record does, every field but the tail', async () => {
    const dir = tmp('tade-standing-')
    const records = await fresh()
    await records.writeRun(
      dir,
      run('red', {
        state: 'failed',
        failing: { files: ['a.test.ts'], more: 1 },
        covered: {
          tree: 'abc',
          dirty: [{ path: 'a.ts', oid: 'def', mode: '100644' }],
          untracked: [],
        },
        ran: 'pnpm test',
      }),
    )
    await records.writeRun(dir, run('green'))
    aged(dir)
    const whole = await records.readRuns(dir)
    const short = await (await fresh()).readRunsWithoutTails(dir)
    expect(short).toEqual(whole.map(({ tail: _, ...one }) => one))
    // And read back from what was kept, the same again.
    expect(await (await fresh()).readRunsWithoutTails(dir)).toEqual(short)
  })

  it('is not read whole by a process started after, while the record is unchanged', async () => {
    const { dir, written } = await recorded(3)
    const first = await fresh()
    expect(ids(await first.readRunsWithoutTails(dir))).toEqual(written)
    // Nor by the process that kept it, which does not read back even what it wrote.
    reads = countEveryRead()
    expect(ids(await first.readRunsWithoutTails(dir))).toEqual(written)
    expect(reads.bytes).toBe(0)

    // What was kept, as the morning after; the record not touched, since a touch is a change.
    const kept = first.standingPath(dir)
    utimesSync(kept, DAY_AGO(), DAY_AGO())
    const next = await fresh()
    reads.from()
    const back = await next.readRunsWithoutTails(dir)
    expect(ids(back)).toEqual(written)
    expect(back.every((one) => !('tail' in one))).toBe(true)
    expect(reads.byPath().get(next.recordsPath(dir)) ?? 0).toBe(0)
    // And what was kept, read once, is kept against its file like any other.
    reads.from()
    await next.readRunsWithoutTails(dir)
    expect(reads.bytes).toBe(0)
  })

  it('is read again once a run is added, and kept again', async () => {
    const { dir, written } = await recorded(2)
    await (await fresh()).readRunsWithoutTails(dir)

    await (await fresh()).writeRun(dir, run('run-new'))
    aged(dir)
    expect(ids(await (await fresh()).readRunsWithoutTails(dir))).toEqual([...written, 'run-new'])

    utimesSync((await fresh()).standingPath(dir), DAY_AGO(), DAY_AGO())
    const records = await fresh()
    reads = countEveryRead()
    expect(ids(await records.readRunsWithoutTails(dir))).toEqual([...written, 'run-new'])
    expect(reads.byPath().get(records.recordsPath(dir)) ?? 0).toBe(0)
  })

  it('answers the runs kept beside the record too', async () => {
    const { dir, written } = await recorded(2)
    await (await fresh()).readRunsWithoutTails(dir)

    const records = await fresh()
    writeFileSync(records.besidePath(dir), `${JSON.stringify(run('beside'))}\n`)
    utimesSync(records.besidePath(dir), DAY_AGO(), DAY_AGO())
    expect(ids(await records.readRunsWithoutTails(dir))).toEqual([...written, 'beside'])
  })

  it('keeps nothing of a record read within a tick of its last change', async () => {
    const dir = tmp('tade-standing-')
    const records = await fresh()
    await records.writeRun(dir, run('run-0'))
    // A write in the same clock tick as the read leaves every mark the same,
    // so marks taken now could stand for bytes that are not these.
    expect(ids(await records.readRunsWithoutTails(dir))).toEqual(['run-0'])
    expect(existsSync(records.standingPath(dir))).toBe(false)
  })

  it('reads the record whole where what was kept cannot be read', async () => {
    const { dir, written } = await recorded(2)
    const records = await fresh()
    await records.readRunsWithoutTails(dir)
    for (const garbled of ['not json\n', '{"marks":{},"runs":[]}\n', '{"runs":[{"id":1}]}\n']) {
      writeFileSync(records.standingPath(dir), garbled)
      utimesSync(records.standingPath(dir), DAY_AGO(), DAY_AGO())
      expect(ids(await (await fresh()).readRunsWithoutTails(dir))).toEqual(written)
    }
  })

  it('never keeps a record it could not read as no runs', async () => {
    const dir = tmp('tade-standing-')
    const records = await fresh()
    writeFileSync(records.recordsPath(dir), 'not one run\n')
    aged(dir)
    expect(await records.readRunsWithoutTails(dir)).toEqual([])
    expect(existsSync(records.standingPath(dir))).toBe(false)
  })

  it('answers no runs, and keeps nothing, where there is no record', async () => {
    const dir = tmp('tade-standing-')
    const records = await fresh()
    expect(await records.readRunsWithoutTails(dir)).toEqual([])
    expect(existsSync(records.standingPath(dir))).toBe(false)
  })
})
