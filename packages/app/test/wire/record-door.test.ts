import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { RecordJob } from '../../src/wire/record.ts'
import { RecordBusy, type RecordDoor, recordThread } from '../../src/wire/record-door.ts'

// The thread itself: what it answers, when it is ended, and that a record with a
// line of many megabytes never holds the window up.

const doors: { close(): void }[] = []
afterEach(() => {
  for (const door of doors.splice(0)) door.close()
})

const SRC = new URL('../../src/wire/', import.meta.url)

/** A thread that answers with this. */
async function entry(read: string): Promise<URL> {
  const file = join(tmp('tade-record-thread-'), 'entry.ts')
  await writeFile(
    file,
    `import { parentPort, workerData } from 'node:worker_threads'
import { historyIn } from ${JSON.stringify(new URL('../../../harnesses/core/src/history.ts', import.meta.url).href)}
import { serveRecord } from ${JSON.stringify(new URL('record-serve.ts', SRC).href)}
serveRecord(parentPort, () => ${read})
`,
  )
  return pathToFileURL(file)
}
async function doorOf(read: string, over: { askMs?: number; data?: unknown } = {}) {
  const door = recordThread({ entry: await entry(read), data: null, ...over })
  doors.push(door)
  return door
}
const JOB: Extract<RecordJob, { kind: 'find' }> = {
  kind: 'find',
  words: ['needle'],
  from: 'end',
  first: null,
  theirs: [],
  known: [],
  places: { work: null, tade: null, home: null },
}
const never = new AbortController().signal
/** Everything found, asked on as the page does: one ask ends when its time is up, and says where. */
async function everything(door: RecordDoor): Promise<string[]> {
  const found: string[] = []
  let from: string | null = 'end'
  while (from !== null) {
    const got = await door.ask({ ...JOB, from }, never)
    if (!('found' in got)) throw new Error('that was no search')
    found.push(...got.found.map((one) => one.said))
    from = got.next
  }
  return found
}
const EMPTY = `async () => ({ items: [], earlier: null })`

describe('the thread the record is searched on', () => {
  it('answers, says what failed, and answers again', async () => {
    const door = await doorOf(
      `async (ask) => { if (ask.before === 'bad') throw new Error('could not read it'); return { items: [], earlier: null } }`,
    )
    await expect(door.ask({ ...JOB, from: 'bad' }, never)).rejects.toThrow('could not read it')
    expect(await door.ask(JOB, never)).toMatchObject({ found: [], next: null })
  })

  it('stops reading when the page stops asking', async () => {
    const door = await doorOf(
      `async (ask) => { const n = Number(ask.before ?? 0) + 1; globalThis.read = n; await new Promise((r) => setTimeout(r, 5)); return { items: ask.before === 'count' ? [{ kind: 'reply', text: 'needle ' + globalThis.last, at: 1 }] : [], earlier: ask.before === 'count' ? null : String(globalThis.last = n) } }`,
    )
    const gone = new AbortController()
    const asked = door.ask(JOB, gone.signal)
    setTimeout(() => gone.abort(), 100)
    await expect(asked).rejects.toThrow('nobody is waiting')
    const count = async () => {
      const got = await door.ask({ ...JOB, from: 'count' }, never)
      return 'found' in got ? got.found[0]?.said : ''
    }
    // The same number twice: nothing was read between.
    await count()
    expect(await count()).toBe(await count())
    const before = new AbortController()
    before.abort()
    await expect(door.ask(JOB, before.signal)).rejects.toThrow('nobody is waiting')
  })

  it('ends one that is stuck, and the next search starts another', async () => {
    const door = await doorOf(
      `async (ask) => { if (ask.before === 'stuck') for (;;) {} ; return { items: [], earlier: null } }`,
      { askMs: 3_000 },
    )
    await expect(door.ask({ ...JOB, from: 'stuck' }, never)).rejects.toThrow('longer than')
    expect(await door.ask(JOB, never)).toMatchObject({ next: null })
  })

  it('says it ended, where it ended or could not start', async () => {
    const died = await doorOf(`async () => process.exit(3)`)
    await expect(died.ask(JOB, never)).rejects.toThrow('exit 3')
    const none = recordThread({ entry: new URL('file:///nowhere/at-all.ts'), data: null })
    doors.push(none)
    await expect(none.ask(JOB, never)).rejects.toThrow()
  })

  it('takes only a few at once', async () => {
    const door = await doorOf(`() => new Promise(() => {})`, { askMs: 30_000 })
    const asked = Array.from({ length: 6 }, () => door.ask(JOB, never))
    await expect(door.ask(JOB, never)).rejects.toThrow(RecordBusy)
    const ended = asked.map((one) => expect(one).rejects.toThrow('closing'))
    door.close()
    await Promise.all(ended)
  })

  it('never holds the window up, with a line of 24 MB in the record', async () => {
    const file = join(tmp('tade-record-big-'), 'record.jsonl')
    const line = (text: string) =>
      `${JSON.stringify({ items: [{ kind: 'reply', text, at: 1 }], results: [], opens: true })}\n`
    await writeFile(
      file,
      `${line('a needle first')}${line('word "quoted" é '.repeat(1_500_000))}${line('last')}`,
    )
    const door = await doorOf(`(ask) => historyIn(workerData, ask, (text) => JSON.parse(text))`, {
      data: file,
    })
    // The thread is up before it is measured: starting one is not reading.
    await door.ask({ ...JOB, words: ['warm'], first: 0 }, never)
    // The calmest of five: reading it here would hold up every one of them.
    const held: number[] = []
    for (let n = 0; n < 5; n += 1) {
      const delay = monitorEventLoopDelay({ resolution: 1 })
      delay.enable()
      const found = await everything(door)
      delay.disable()
      expect(found).toEqual(['a needle first'])
      held.push(delay.max / 1e6)
    }
    expect(Math.min(...held)).toBeLessThan(50)
  }, 30_000)

  it('is ended when nobody has searched for a while', async () => {
    const door = recordThread({ entry: await entry(EMPTY), data: null, idleMs: 1 })
    doors.push(door)
    expect(await door.ask(JOB, never)).toMatchObject({ next: null })
    expect(await door.ask(JOB, never)).toMatchObject({ next: null })
  })
})
