import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkAsk, WorkEvent, WorkPage } from '@tade/harnesses-core'
import type { SaidIndex } from '@tade/journal-index-core'
import { makeScriptedSaidIndex } from '@tade/journal-index-scripted'
import { WorkKept } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { runWorkJob, type WorkAdapter, type WorkReading } from '../../src/wire/work.ts'
import { readInto, saidIndexed } from '../../src/wire/work-said.ts'
import { keptSaid } from '../../src/wire/work-serve.ts'

// Reading agents' records into the index of what was said, and searching it, on the thread
// agents' records are read on: from where each was last read to, a record written again read
// again, a bounded look that says whose record is not all in, and never a call or its output.

const KEY = 'zz-secret-value-5150'
const cleaning = { known: [KEY], places: { work: null, tade: null, home: null } }
const source = (task: string): WorkSource => ({
  harness: 'pi',
  task,
  cwd: '/work',
  options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
  everyMs: 500,
  can: {} as WorkSource['can'],
})

const reply = (n: number, text: string): WorkEvent => ({
  n,
  at: 1_800_000_000_000 + n,
  kind: 'reply',
  message: null,
  text,
  part: null,
})
const call = (n: number): WorkEvent => ({
  n,
  at: 0,
  kind: 'call',
  call: `c${n}`,
  tool: 'Bash',
  input: { command: 'echo lighthouse' },
})
const result = (n: number): WorkEvent => ({
  n,
  at: 0,
  kind: 'result',
  call: `c${n - 1}`,
  ok: true,
  text: 'lighthouse printed',
})

/** A record the adapter reads in pages of `size`, as `record` (changed to write it again). */
function records(size = 2) {
  const held = new Map<string, { record: string; events: WorkEvent[] }>()
  const asks: { task: string; ask: WorkAsk }[] = []
  const adapter: WorkAdapter = {
    async work(task, _cwd, ask): Promise<WorkPage> {
      asks.push({ task, ask })
      const one = held.get(task)
      if (one === undefined) throw new Error(`no store for ${task}`)
      if (ask.record && ask.record !== one.record) {
        const next = one.events.at(-1)?.n ?? -1
        return { record: one.record, reset: true, events: [], earlier: null, next, more: false }
      }
      const after = ask.after ?? -1
      const rest = one.events.filter((e) => e.n > after)
      const events = rest.slice(0, Math.min(size, ask.limit))
      const next = events.at(-1)?.n ?? after
      return {
        record: one.record,
        reset: false,
        events,
        earlier: null,
        next,
        more: rest.length > events.length,
      }
    },
    workThreads: async () => [],
  }
  let now = 0
  const reading: WorkReading = {
    adapter: () => adapter,
    wait: async () => {
      now += 1_000
    },
    now: () => now,
    text: null,
    kept: new WorkKept(),
  }
  return { held, asks, adapter, reading }
}

const on = (task: string) => ({ source: source(task), cleaning })
const search = (index: SaidIndex, words: string[]) =>
  index.search({ words, limit: 20 }).then((hits) => hits.map((one) => [one.task, one.n]))

describe('reading an agent’s record into the index of what was said', () => {
  it('reads it a page at a time, only what was said and cleaned, then only what is new', async () => {
    const it = records()
    const index = makeScriptedSaidIndex()
    it.held.set('shop/a', {
      record: 'r1',
      events: [reply(0, `the lighthouse ${KEY}`), call(1), result(2), reply(3, 'later words')],
    })
    expect(await readInto(index, on('shop/a'), it.adapter, it.reading, 1e9, () => false)).toBe(true)
    expect(await search(index, ['lighthouse'])).toEqual([['shop/a', 0]])
    expect(await search(index, ['secret'])).toEqual([])
    expect(await index.read('agent:shop/a')).toEqual({ record: 'r1', through: 3 })
    it.held.get('shop/a')?.events.push(reply(4, 'a lighthouse again'))
    it.asks.length = 0
    await readInto(index, on('shop/a'), it.adapter, it.reading, 1e9, () => false)
    expect(it.asks.map((one) => one.ask.after)).toEqual([3])
    expect(await search(index, ['lighthouse'])).toEqual([
      ['shop/a', 4],
      ['shop/a', 0],
    ])
  })

  it('reads a record written again from its first event, forgetting the old one', async () => {
    const it = records(10)
    const index = makeScriptedSaidIndex()
    it.held.set('shop/a', { record: 'r1', events: [reply(0, 'old harbour')] })
    await readInto(index, on('shop/a'), it.adapter, it.reading, 1e9, () => false)
    it.held.set('shop/a', { record: 'r2', events: [reply(0, 'new harbour')] })
    await readInto(index, on('shop/a'), it.adapter, it.reading, 1e9, () => false)
    expect(await search(index, ['old'])).toEqual([])
    expect(await search(index, ['new'])).toEqual([['shop/a', 0]])
  })

  it('remembers nothing of an agent with no record yet', async () => {
    const it = records()
    const index = makeScriptedSaidIndex()
    it.held.set('shop/a', { record: '', events: [] })
    expect(await readInto(index, on('shop/a'), it.adapter, it.reading, 1e9, () => false)).toBe(true)
    expect(await index.read('agent:shop/a')).toBeNull()
  })

  it('reads for as long as one ask may, says whose is not all in, and carries on at the next', async () => {
    const it = records(1)
    const index = makeScriptedSaidIndex()
    const many = Array.from({ length: 10 }, (_, n) => reply(n, `word ${n}`))
    it.held.set('shop/a', { record: 'r1', events: many })
    it.held.set('shop/b', { record: 'r1', events: [reply(0, 'word b')] })
    const job = { sources: [on('shop/a'), on('shop/b')], words: ['word'], limit: 50 }
    const first = await saidIndexed(index, job, it.reading, () => false)
    // Four pages a second's wait apart fill the four seconds, and shop/b is not looked at.
    expect(first.behind).toEqual(['shop/a', 'shop/b'])
    expect(first.found.map((one) => one.n)).toEqual([4, 3, 2, 1, 0])
    expect(first.found[0]).toMatchObject({
      task: 'shop/a',
      kind: 'reply',
      tool: null,
      said: 'word 4',
      at: new Date(1_800_000_000_004).toISOString(),
    })
    let later = first
    for (let tries = 0; tries < 5 && later.behind.length > 0; tries++)
      later = await saidIndexed(index, job, it.reading, () => false)
    expect(later.behind).toEqual([])
    expect(later.found).toHaveLength(11)
  })

  it('never answers with a key Tade came to know after the line was held', async () => {
    const it = records()
    const index = makeScriptedSaidIndex()
    const late = 'lanternquiet4471'
    it.held.set('shop/a', { record: 'r1', events: [reply(0, `the lantern key is ${late} now`)] })
    const before = { source: source('shop/a'), cleaning }
    await readInto(index, before, it.adapter, it.reading, 1e9, () => false)
    expect(await search(index, [late])).toEqual([['shop/a', 0]])
    const knowing = { source: source('shop/a'), cleaning: { ...cleaning, known: [KEY, late] } }
    const out = await saidIndexed(
      index,
      { sources: [knowing], words: ['lantern'], limit: 5 },
      it.reading,
      () => false,
    )
    expect(out.found.map((one) => one.said)).toEqual(['the lantern key is … now'])
  })

  it('says an agent whose record could not be read, and still finds the others', async () => {
    const it = records()
    const index = makeScriptedSaidIndex()
    it.held.set('shop/b', { record: 'r1', events: [reply(0, 'word b')] })
    const job = { sources: [on('shop/gone'), on('shop/b')], words: ['word'], limit: 5 }
    const out = await saidIndexed(index, job, it.reading, () => false)
    expect(out.unread).toEqual([{ task: 'shop/gone', why: 'no store for shop/gone' }])
    expect(out.found.map((one) => one.task)).toEqual(['shop/b'])
  })

  it('goes through the index when the thread has one, and searches each record whole when not', async () => {
    const it = records(10)
    it.held.set('shop/a', { record: 'r1', events: [reply(0, 'lighthouse'), call(1)] })
    const index = makeScriptedSaidIndex()
    const job = {
      kind: 'said' as const,
      sources: [on('shop/a')],
      words: ['lighthouse'],
      limit: 5,
      index: 'said.db' as string | null,
    }
    const scanning = { ...it.adapter, findWork: async () => [reply(0, 'lighthouse'), call(1)] }
    const whole = { ...it.reading, adapter: () => scanning }
    const kinds = async (reading: WorkReading, asked = job) =>
      (
        JSON.parse((await runWorkJob(asked, reading, () => false)) as string) as {
          found: { kind: string }[]
        }
      ).found.map((one) => one.kind)
    expect(await kinds({ ...whole, said: () => index })).toEqual(['reply'])
    expect(index.calls).toContain('search')
    const broken = { ...whole, said: () => new Error('no sqlite here') }
    expect(await kinds(broken)).toEqual(['reply', 'call'])
    const out = JSON.parse((await runWorkJob(job, broken, () => false)) as string)
    expect(out.trouble).toBe('no sqlite here')
    expect(await kinds(whole, { ...job, index: null })).toEqual(['reply', 'call'])
  })
})

describe('the index of what was said, as the thread keeps it', () => {
  it('opens one once, makes again one that will not open, and says why of one that still will not', () => {
    const dir = tmp('tade-kept-said-')
    const path = join(dir, 'said.db')
    writeFileSync(path, 'not a database')
    const made = makeScriptedSaidIndex()
    let opens = 0
    const kept = keptSaid((at) => {
      opens += 1
      if (existsSync(at)) throw new Error('file is not a database')
      return made
    })
    expect(kept(path)).toBe(made)
    expect(kept(path)).toBe(made)
    expect(opens).toBe(2)
    expect(existsSync(path)).toBe(false)
    const never = keptSaid(() => {
      throw new Error('no sqlite here')
    })
    const why = never(path)
    expect(why).toBeInstanceOf(Error)
    expect(String(why)).toContain('no sqlite here')
    expect(never(path)).toBe(why)
  })
})
