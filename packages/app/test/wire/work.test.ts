import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { objectIn, textOf, type WorkReader, type WorkThread, workIn } from '@tade/harnesses-core'
import {
  type WorkBatch,
  WorkKept,
  type WorkOut,
  type WorkPageOut,
  type WorkPieceOut,
} from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AgentsWork, FOLLOW_MS, workFor } from '../../src/wire/web-work.ts'
import { runWorkJob, type WorkJob, type WorkReading } from '../../src/wire/work.ts'
import { WorkBusy } from '../../src/wire/work-door.ts'

// What the thread makes of an agent's record, and what the window asks it: the
// thread itself is `work-door.test.ts`.

const KEY = 'zz-secret-value-4411'
const SOURCE: WorkSource = {
  harness: 'pi',
  task: 'shop/refunds',
  cwd: '/work/shop',
  options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
  everyMs: 500,
  can: { messages: null } as WorkSource['can'],
}
const cleaning = {
  known: [KEY],
  places: { work: null, tade: null, home: null },
  roots: new Set(['users', 'home', 'tmp', 'srv2']),
}

const READER: WorkReader = {
  read(line) {
    const text = textOf(objectIn(line)?.text)
    if (text === null) return null
    return [{ kind: 'reply', at: 0, message: null, text, part: null }]
  },
}
const say = (text: string) => `${JSON.stringify({ text })}\n`

/** A record in a file, and a reading of it whose waits are counted and pass at once. */
function record(...lines: string[]) {
  const file = join(tmp('tade-work-'), 'record.jsonl')
  writeFileSync(file, lines.join(''))
  let now = 0
  const waits: number[] = []
  const threads: WorkThread[] = [
    { id: 'a1', call: 't1', name: `Explore ${KEY}`, about: null, done: null, at: 1 },
    { id: 'a2', call: null, name: null, about: 'look', done: true, at: 0 },
  ]
  let reads = 0
  const reading: WorkReading & { onWait?: () => void } = {
    adapter: () => ({
      work: async (_task, _cwd, ask) => {
        reads += 1
        return workIn(ask.thread ? null : file, ask, READER)
      },
      workThreads: async () => threads,
    }),
    wait: async (ms) => {
      waits.push(ms)
      now += ms
      reading.onWait?.()
    },
    now: () => now,
    text: null,
    kept: new WorkKept(),
  }
  const run = (job: Record<string, unknown>, stopped = () => false) =>
    runWorkJob({ source: SOURCE, cleaning, ...job } as unknown as WorkJob, reading, stopped)
  const none = { thread: null, record: null, before: null, after: null, limit: 100 }
  return {
    file,
    reading,
    waits,
    run,
    reads: () => reads,
    page: async (wanted: object = {}) =>
      JSON.parse(
        (await run({ kind: 'page', wanted: { ...none, ...wanted } })) as string,
      ) as WorkPageOut,
    piece: async (wanted: object) =>
      JSON.parse(
        (await run({
          kind: 'piece',
          wanted: { thread: null, text: 0, from: 0, ...wanted },
        })) as string,
      ) as WorkPieceOut,
    follow: async (cursor: unknown, over: object = {}, stopped = () => false) =>
      (await run(
        { kind: 'follow', thread: null, cursor, waitMs: 10_000, ...over },
        stopped,
      )) as WorkBatch,
  }
}
const words = (events: readonly WorkOut[]) =>
  events.map((one) => (one.kind === 'reply' ? one.text.words : one.kind))
const eventsIn = (batch: WorkBatch) => words(JSON.parse(batch.json ?? '{"events":[]}').events)

describe('a page of an agent’s work', () => {
  it('is its newest events, cleaned, with what its harness can give and its helpers', async () => {
    const one = record(say('a'), say(`key ${KEY}`))
    const page = await one.page()
    expect(words(page.events)).toEqual(['a', 'key …'])
    expect(page).toMatchObject({
      v: 1,
      harness: 'pi',
      can: { messages: null },
      reset: false,
      earlier: null,
      more: false,
      why: null,
      threads: [
        { id: 'a1', name: 'Explore …', about: null, done: null, at: '1970-01-01T00:00:00.001Z' },
        { id: 'a2', name: null, about: 'look', done: true, at: null },
      ],
    })
    // Only on the page a screen opens with: the rest are asked for again and again.
    expect((await one.page({ before: page.events[1]?.n })).threads).toBeNull()
    expect((await one.page({ after: -1 })).threads).toBeNull()
    expect(await one.page({ thread: 'a1' })).toMatchObject({ threads: null, record: '' })
  })

  it('cleans a page read in a box without reading the master’s record or helpers', async () => {
    const boxed = record(say('a'), say(`key ${KEY}`))
    const read = await workIn(
      boxed.file,
      { thread: null, record: null, before: null, after: null, limit: 100 },
      READER,
    )
    let adapters = 0
    const reading: WorkReading = {
      ...boxed.reading,
      adapter: () => {
        adapters += 1
        throw new Error('the master record was read')
      },
    }
    const page = JSON.parse(
      (await runWorkJob(
        {
          source: { harness: SOURCE.harness, task: 'shop/boxed', can: SOURCE.can },
          cleaning,
          kind: 'page',
          wanted: { thread: null, record: null, before: null, after: null, limit: 100 },
          read,
        },
        reading,
        () => false,
      )) as string,
    ) as WorkPageOut
    expect(words(page.events)).toEqual(['a', 'key …'])
    expect(page).toMatchObject({ harness: 'pi', why: null, threads: null })
    expect(adapters).toBe(0)
  })

  it('reaches every event of a long record once, from either end, however few fit in one', async () => {
    // Forty events of thirty thousand characters each are more than one page holds.
    const said = Array.from({ length: 200 }, (_, n) => `${n} ${'word '.repeat(6_000)}`)
    const one = record(...said.map(say))
    const back: number[] = []
    let before: number | null = null
    let pages = 0
    for (;;) {
      const page = await one.page(before === null ? {} : { before })
      back.unshift(...page.events.map((event) => event.n))
      pages += 1
      if (page.earlier === null) break
      before = page.earlier
    }
    expect(back).toHaveLength(200)
    expect(new Set(back).size).toBe(200)
    expect(pages).toBeGreaterThan(2)
    const forth: number[] = []
    let after = -1
    for (;;) {
      const page = await one.page({ after })
      forth.push(...page.events.map((event) => event.n))
      after = page.next
      if (!page.more) break
    }
    expect(forth).toEqual(back)
  })
})

describe('one long text of an event', () => {
  it('is read whole in pieces, and made ready once', async () => {
    const long = `${'line of words\n'.repeat(60_000)}the end`
    const one = record(say('a'), say(long), say('b'))
    const page = await one.page()
    const event = page.events[1]
    if (event?.kind !== 'reply') throw new Error('it is one')
    expect(event.text.more).toBeGreaterThan(0)
    const before = one.reads()
    let read = ''
    for (;;) {
      const piece = await one.piece({ record: page.record, n: event.n, from: read.length })
      read += piece.words
      if (piece.more === 0) break
    }
    expect(read).toBe(long)
    expect(one.reads()).toBe(before + 1)
  })

  it('is said to be gone where there is no such event, text or record', async () => {
    const one = record(say('a'), say('b'))
    const { record: id, events } = await one.page()
    const n = events[0]?.n
    expect(await one.piece({ record: id, n })).toMatchObject({ words: 'a', why: null })
    expect(await one.piece({ record: id, n, text: 1 })).toMatchObject({ why: 'gone' })
    expect(await one.piece({ record: id, n: (n ?? 0) + 1 })).toMatchObject({ why: 'gone' })
    expect(await one.piece({ record: 'another', n })).toMatchObject({ why: 'gone' })
  })
})

describe('following an agent’s work', () => {
  it('starts at the end, and hands over what comes after it as soon as it is there', async () => {
    const one = record(say('a'))
    const start = await one.follow(null)
    expect(start).toMatchObject({ json: null, reset: false, why: null })
    one.reading.onWait = () => {
      if (one.waits.length === 3) appendFileSync(one.file, say(`b ${KEY}`) + say('c'))
    }
    const got = await one.follow({ record: start.record, after: start.next })
    expect(eventsIn(got)).toEqual(['b …', 'c'])
    expect(one.waits).toEqual([500, 500, 500])
    // And together with what was there before, it is all there is.
    const page = await one.page({ before: start.next + 1, record: start.record })
    expect(words(page.events)).toEqual(['a'])
  })

  it('answers with nothing after a while, or once nobody is asking', async () => {
    const one = record(say('a'))
    const { record: id, next } = await one.follow(null)
    expect(await one.follow({ record: id, after: next })).toMatchObject({ json: null, next })
    expect(one.waits).toHaveLength(20)
    one.waits.length = 0
    await one.follow({ record: id, after: next }, {}, () => true)
    expect(one.waits).toEqual([])
  })

  it('says it starts again where the record was written again, and from where', async () => {
    const one = record(say('a'))
    const { record: id, next } = await one.follow(null)
    writeFileSync(one.file, say('another') + say('b'))
    const got = await one.follow({ record: id, after: next })
    expect(got).toMatchObject({ json: null, reset: true })
    expect(got.record).not.toBe(id)
    appendFileSync(one.file, say('c'))
    expect(eventsIn(await one.follow({ record: got.record, after: got.next }))).toEqual(['c'])
  })

  it('hands over a record that was not there yet from its beginning', async () => {
    const one = record()
    const start = await one.follow(null)
    expect(start).toMatchObject({ record: '', next: -1 })
    appendFileSync(one.file, say('a') + say('b'))
    const got = await one.follow({ record: '', after: -1 })
    expect(eventsIn(got)).toEqual(['a', 'b'])
    expect(got.record).not.toBe('')
  })

  it('carries on past what is nothing without waiting, and past what fits in one frame', async () => {
    const nothing = `${JSON.stringify({ else: 'x'.repeat(1024 * 1024) })}\n`
    const one = record(say('a'), ...Array.from({ length: 40 }, () => nothing), say('b'))
    const { record: id } = await one.page()
    const first = await one.follow({ record: id, after: -1 })
    expect(eventsIn(first)).toEqual(['a'])
    const second = await one.follow({ record: id, after: first.next })
    expect(eventsIn(second)).toEqual(['b'])
    expect(one.waits.every((ms) => ms === 0)).toBe(true)

    const many = record(
      ...Array.from({ length: 150 }, (_, n) => say(`${n} ${'word '.repeat(2_000)}`)),
    )
    const { record: other } = await many.page()
    const seen: string[] = []
    let after = -1
    while (seen.length < 150) {
      const got = await many.follow({ record: other, after })
      expect(got.json?.length ?? 0).toBeLessThan(600 * 1024)
      seen.push(...eventsIn(got))
      after = got.next
    }
    expect(new Set(seen).size).toBe(150)
  })
})

describe('the window’s half', () => {
  const asking = (over: Partial<AgentsWork> = {}) => {
    const jobs: WorkJob[] = []
    const troubles: string[] = []
    const work = workFor({
      door: {
        ask: async (job) => {
          jobs.push(job)
          return job.kind === 'follow'
            ? { json: null, reset: false, record: 'R', next: 1, why: null }
            : '{"made":"there"}'
        },
      },
      source: async () => SOURCE,
      known: () => [KEY],
      places: () => cleaning.places,
      roots: cleaning.roots,
      trouble: (task, err) => troubles.push(`${task}: ${err.message}`),
      ...over,
    })
    return { work, jobs, troubles }
  }
  const never = new AbortController().signal
  const wanted = { thread: null, record: null, before: null, after: null, limit: 5 }
  const text = { thread: null, record: 'R', n: 1, text: 0, from: 0 }

  it('passes on what the thread made, for the record and the keys there are now', async () => {
    const { work, jobs } = asking()
    expect(await work.page('shop/refunds', wanted, never)).toBe('{"made":"there"}')
    expect(await work.piece('shop/refunds', text, never)).toBe('{"made":"there"}')
    const cursor = { record: 'R', after: 0 }
    expect(await work.follow('shop/refunds', 'a1', cursor, never)).toMatchObject({ next: 1 })
    expect(jobs).toEqual([
      { source: SOURCE, cleaning, kind: 'page', wanted },
      { source: SOURCE, cleaning, kind: 'piece', wanted: text },
      { source: SOURCE, cleaning, kind: 'follow', thread: 'a1', cursor, waitMs: FOLLOW_MS },
    ])
    // It is all data, so it crosses to a thread as it is.
    expect(structuredClone(jobs)).toEqual(jobs)
  })

  it('uses the source a boxed page came with, and its cleaning', async () => {
    const source = { harness: SOURCE.harness, task: 'shop/boxed', can: SOURCE.can }
    const read = { record: 'R', reset: false, events: [], earlier: null, next: -1, more: false }
    const { work, jobs, troubles } = asking({
      source: async () => {
        throw new Error('the local source was asked')
      },
      boxed: async () => ({ read, source }),
    })
    expect(await work.page('shop/boxed', wanted, never)).toBe('{"made":"there"}')
    expect(jobs).toEqual([{ source, cleaning, kind: 'page', wanted, read }])
    expect(troubles).toEqual([])
  })

  it('falls back to the local source when no box holds the task', async () => {
    const { work, jobs } = asking({ boxed: async () => null })
    expect(await work.page('shop/refunds', wanted, never)).toBe('{"made":"there"}')
    expect(jobs).toEqual([{ source: SOURCE, cleaning, kind: 'page', wanted }])
  })

  it('says why there is nothing, and what went wrong at the machine', async () => {
    const all = async (over: Partial<AgentsWork>, signal = never) => {
      const { work, troubles } = asking(over)
      const whys = [
        JSON.parse(await work.page('shop/refunds', wanted, signal)).why,
        JSON.parse(await work.piece('shop/refunds', text, signal)).why,
        (await work.follow('shop/refunds', null, null, signal)).why,
      ]
      expect(new Set(whys).size).toBe(1)
      return { why: whys[0], troubles }
    }
    const fails = (err: unknown) => ({ ask: () => Promise.reject(err) })
    expect(await all({ source: async () => null })).toEqual({ why: 'none', troubles: [] })
    expect(await all({ door: fails(new WorkBusy('full')) })).toEqual({ why: 'busy', troubles: [] })
    const broken = await all({ door: fails('could not read it') })
    expect(broken.why).toBe('unread')
    expect(broken.troubles).toEqual(Array(3).fill('shop/refunds: could not read it'))
    const unasked = await all({ source: () => Promise.reject(new Error('no lane')) })
    expect(unasked.troubles[0]).toBe('shop/refunds: no lane')
    // Somebody who stopped asking is nobody's trouble.
    const gone = new AbortController()
    gone.abort()
    const left = await all({ door: fails(new Error('nobody is waiting')) }, gone.signal)
    expect(left).toEqual({ why: 'unread', troubles: [] })
  })
})
