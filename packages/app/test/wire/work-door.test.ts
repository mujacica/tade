import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import type { WorkBatch } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { WorkJob } from '../../src/wire/work.ts'
import { WorkBusy, workThread } from '../../src/wire/work-door.ts'

// The thread itself: what it answers, when it is ended, and that nothing in a
// record ever holds the window up.

const doors: { close(): void }[] = []
afterEach(() => {
  for (const door of doors.splice(0)) door.close()
})

const SERVE = new URL('../../src/wire/work-serve.ts', import.meta.url).href

/** A thread whose adapters are made by this. */
function doorOf(
  make: string,
  over: { askMs?: number; startMs?: number; idleMs?: number } = {},
  before = '',
) {
  const file = join(tmp('tade-work-thread-'), 'entry.ts')
  writeFileSync(
    file,
    `import { parentPort } from 'node:worker_threads'
import { serveWork } from ${JSON.stringify(SERVE)}
${before}
const NONE = { record: 'R', reset: false, events: [], earlier: null, next: 0, more: false }
globalThis.made = 0
serveWork(parentPort, ${make})
`,
  )
  const door = workThread({ entry: pathToFileURL(file), ...over })
  doors.push(door)
  return door
}
const job = (over: Record<string, unknown> = {}): Extract<WorkJob, { kind: 'page' }> =>
  ({
    source: {
      harness: 'pi',
      task: 'shop/refunds',
      cwd: '/work',
      options: {},
      everyMs: 250,
      can: {},
    },
    cleaning: { known: [], places: { work: null, tade: null, home: null } },
    kind: 'page',
    wanted: { thread: null, record: null, before: null, after: null, limit: 5 },
    ...over,
  }) as unknown as Extract<WorkJob, { kind: 'page' }>
const follow = (waitMs: number) =>
  job({ kind: 'follow', thread: null, cursor: { record: 'R', after: 0 }, waitMs })
const never = new AbortController().signal
const EMPTY = '() => ({ work: async () => NONE, workThreads: async () => [] })'

describe('the thread agents’ records are read on', () => {
  it('answers, says what failed, and answers again', async () => {
    const door = doorOf(
      `(source) => ({ work: async () => { if (source.harness === 'bad') throw new Error('could not read it'); return NONE }, workThreads: async () => [] })`,
    )
    const bad = job({ source: { ...job().source, harness: 'bad' } })
    await expect(door.ask(bad, never)).rejects.toThrow('could not read it')
    expect(JSON.parse((await door.ask(job(), never)) as string)).toMatchObject({ record: 'R' })
  })

  it('keeps one adapter for each harness and account, and not for ever', async () => {
    const door = doorOf(
      `() => { globalThis.made += 1; return { work: async () => ({ ...NONE, record: String(globalThis.made) }), workThreads: async () => [] } }`,
    )
    const made = async (harness: string) =>
      JSON.parse((await door.ask(job({ source: { ...job().source, harness } }), never)) as string)
        .record
    expect(await made('h0')).toBe('1')
    expect(await made('h0')).toBe('1')
    for (let n = 1; n <= 20; n++) await made(`h${n}`)
    expect(await made('h20')).toBe('21')
    expect(await made('h0')).toBe('22')
  })

  it('stops looking when nobody is asking any more', async () => {
    const door = doorOf(
      `() => ({ work: async () => { globalThis.made += 1; return { ...NONE, record: String(globalThis.made) } }, workThreads: async () => [] })`,
    )
    const gone = new AbortController()
    const asked = door.ask(follow(60_000), gone.signal)
    setTimeout(() => gone.abort(), 300)
    await expect(asked).rejects.toThrow('nobody is waiting')
    // Each of these is one look: one more and it had gone on between them.
    const looks = async () =>
      Number(((await door.ask(job({ ...follow(0) }), never)) as WorkBatch).record)
    await looks()
    const was = await looks()
    expect(await looks()).toBe(was + 1)
    await expect(door.ask(job(), gone.signal)).rejects.toThrow('nobody is waiting')
  })

  it('ends one that is stuck, and the next ask starts another', async () => {
    const door = doorOf(
      `(source) => ({ work: async () => { if (source.harness === 'stuck') for (;;) {} return NONE }, workThreads: async () => [] })`,
      // The first ask's limit covers starting the thread too, which took over 3 s on a CI runner
      // where `pictures.test.ts` ran beside this file.
      { askMs: 10_000 },
    )
    await door.ask(job(), never)
    const stuck = door.ask(job({ source: { ...job().source, harness: 'stuck' } }), never)
    const beside = door.ask(job(), never)
    await expect(stuck).rejects.toThrow('longer than 10s')
    await expect(beside).rejects.toThrow()
    expect(await door.ask(job(), never)).toContain('"record":"R"')
  })

  it('counts an ask from when the thread can read it, never its start', async () => {
    // A start that takes longer than an ask may, as on a loaded runner: what
    // was asked meanwhile waited on loading, and is answered.
    const door = doorOf(
      EMPTY,
      { askMs: 200 },
      'const until = Date.now() + 1000; while (Date.now() < until) {}',
    )
    expect(await door.ask(job(), never)).toContain('"record":"R"')
  })

  it('ends one that never gets ready to read, and says so', async () => {
    const door = doorOf(EMPTY, { startMs: 300 }, 'for (;;) {}')
    await expect(door.ask(job(), never)).rejects.toThrow('longer than 0.3s to start')
  })

  it('ends one that breaks, and the next ask starts another', async () => {
    const door = doorOf(
      `(source) => ({ work: async () => { if (source.harness === 'dies') setTimeout(() => { throw new Error('it broke') }); await new Promise((r) => setTimeout(r, source.harness === 'dies' ? 1000 : 0)); if (source.harness === 'leaves') process.exit(3); return NONE }, workThreads: async () => [] })`,
    )
    const as = (harness: string) => job({ source: { ...job().source, harness } })
    await expect(door.ask(as('dies'), never)).rejects.toThrow('it broke')
    await expect(door.ask(as('leaves'), never)).rejects.toThrow('exit 3')
    expect(await door.ask(job(), never)).toContain('"record":"R"')
  })

  it('refuses more than it can answer at once, and ends with the window', async () => {
    const door = doorOf(EMPTY)
    const asked = Array.from({ length: 32 }, () => door.ask(follow(60_000), never))
    await expect(door.ask(job(), never)).rejects.toBeInstanceOf(WorkBusy)
    door.close()
    for (const one of asked) await expect(one).rejects.toThrow('Tade is closing')
  })

  it('is let go of when nobody has asked for a while, and started again when somebody does', async () => {
    const door = doorOf(
      `() => ({ work: async () => { globalThis.made += 1; return { ...NONE, record: String(globalThis.made) } }, workThreads: async () => [] })`,
      { idleMs: 1 },
    )
    const record = async () => JSON.parse((await door.ask(job(), never)) as string).record
    expect(await record()).toBe('1')
    // A new thread counts from one again. Bounded by asks and not by a clock: starting
    // that thread took over 10 s on a loaded CI runner, and its answer was right.
    let last = await record()
    for (let asks = 0; last !== '1' && asks < 50; asks += 1) {
      await new Promise((done) => setTimeout(done, 20))
      last = await record()
    }
    expect(last).toBe('1')
  })

  it('never holds the window up for a line of many megabytes, or ten agents at once', async () => {
    const door = doorOf(
      `() => ({ work: async (task, cwd, ask) => { const text = 'a word and another '.repeat(200_000); const events = Array.from({ length: 20 }, (_, n) => ({ n, at: 0, kind: 'reply', message: null, part: null, text: n === 0 ? text : 'x'.repeat(8000) })); return { ...NONE, events } }, workThreads: async () => [] })`,
    )
    await door.ask(job(), never)
    // The calmest of five. A round is a couple of hundred samples, so its 99th
    // percentile is its second-worst stall: one time the machine set this thread
    // aside (58 ms on a loaded CI runner, where the reading costs ~12) failed it
    // alone. A reading that held the window up would hold up every round.
    const held: number[] = []
    for (let n = 0; n < 5; n += 1) {
      const delay = monitorEventLoopDelay({ resolution: 5 })
      delay.enable()
      const all = await Promise.all(Array.from({ length: 10 }, () => door.ask(job(), never)))
      delay.disable()
      expect(all.every((one) => (one as string).length > 150_000)).toBe(true)
      held.push(delay.percentile(99) / 1e6)
    }
    // 50 ms is the most the window may be held up.
    expect(Math.min(...held)).toBeLessThan(50)
  }, 30_000)
})
