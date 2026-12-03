import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { objectIn, textOf, type WorkReader, workIn } from '@tade/harnesses-core'
import { WORK_FOUND, type WorkFoundOut, WorkKept } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { workFor } from '../../src/wire/web-work.ts'
import { runWorkJob, type WorkJob, type WorkReading } from '../../src/wire/work.ts'
import { WorkBusy } from '../../src/wire/work-door.ts'

// Looking through one agent's whole record, as the thread does it: back from
// the newest, a bounded piece an ask, and carried on from where it got to.

const SOURCE = { harness: 'pi', task: 'shop/refunds', cwd: '/work/shop', everyMs: 500 }
const cleaning = { known: ['zz-key-9912'], places: { work: null, tade: null, home: null } }
const READER: WorkReader = {
  read(line) {
    const text = textOf(objectIn(line)?.text)
    if (text === null) return null
    return [{ kind: 'thought', at: 1_795_000_000_000, message: null, text, part: null }]
  },
}

/** A record of this many lines, every tenth with the word in it. `step` is how long a look at one takes. */
function record(lines: number, step = 0, every = 10) {
  const file = join(tmp('tade-find-'), 'record.jsonl')
  const texts = Array.from({ length: lines }, (_, at) =>
    JSON.stringify({ text: at % every === 0 ? `the lighthouse ${at}` : `zz-key-9912 ${at}` }),
  )
  writeFileSync(file, `${texts.join('\n')}\n`)
  let now = 0
  let waits = 0
  const reading: WorkReading = {
    adapter: () => ({
      work: async (_task, _cwd, ask) => workIn(file, ask, READER),
      workThreads: async () => [],
    }),
    wait: async () => {
      waits += 1
    },
    now: () => {
      now += step
      return now
    },
    text: null,
    kept: new WorkKept(),
  }
  const find = async (over: object = {}, stopped = () => false) => {
    const wanted = { thread: null, record: null, before: null, words: ['lighthouse'], ...over }
    const job = { source: SOURCE, cleaning, kind: 'find', wanted } as unknown as WorkJob
    return JSON.parse((await runWorkJob(job, reading, stopped)) as string) as WorkFoundOut
  }
  return { find, waits: () => waits }
}

/** Every answer until it says that was all of it. */
async function whole(find: ReturnType<typeof record>['find'], over: object = {}) {
  const all: WorkFoundOut[] = []
  let before: number | null = null
  let of: string | null = null
  do {
    const got: WorkFoundOut = await find({ ...over, before, record: of })
    all.push(got)
    before = got.next
    of = got.record
  } while (before !== null && all.length < 500)
  return all
}

describe('looking for something in an agent’s record', () => {
  it('finds all of it, newest first, and says when that was all', async () => {
    const one = record(1_000)
    const all = await whole(one.find)
    expect(all.every((got) => got.found.length <= WORK_FOUND)).toBe(true)
    const said = all.flatMap((got) => got.found.map((hit) => hit.said))
    expect(said).toEqual(Array.from({ length: 100 }, (_, at) => `the lighthouse ${990 - at * 10}`))
    expect(all.at(-1)).toMatchObject({ next: null, to: '2026-11-18T11:06:40.000Z', why: null })
    const none = await whole(one.find, { words: ['harbour'] })
    expect(none.flatMap((got) => got.found)).toEqual([])
    // Nothing cleaning takes out is ever found.
    expect((await whole(one.find, { words: ['zz-key'] })).flatMap((got) => got.found)).toEqual([])
  })

  it('stops after a while and is carried on, with nothing lost', async () => {
    const one = record(300, 20)
    const all = await whole(one.find)
    expect(all.length).toBeGreaterThan(3)
    expect(all.flatMap((got) => got.found)).toHaveLength(30)
  })

  it('lets the other asks have a turn, and stops where nobody waits', async () => {
    const one = record(1_000, 0, 1_001)
    await one.find()
    expect(one.waits()).toBeGreaterThan(2)
    const stopped = await one.find({}, () => true)
    expect(stopped.next).not.toBeNull()
  })

  it('looks at nothing where the number was of another record', async () => {
    const one = record(20)
    expect(await one.find({ record: 'another', before: 9 })).toMatchObject({
      reset: true,
      found: [],
    })
  })
})

describe('the window’s half', () => {
  const half = (ask: () => Promise<string>, trouble: string[] = []) =>
    workFor({
      door: { ask },
      source: async () => SOURCE as unknown as WorkSource,
      known: () => [],
      places: () => cleaning.places,
      trouble: (task, err) => trouble.push(`${task}: ${err.message}`),
    })
  const wanted = { thread: null, record: null, before: null, words: ['a'] }
  const signal = new AbortController().signal

  it('passes on what the thread found, and says what went wrong', async () => {
    expect(await half(async () => '{"found":[]}').find('t', wanted, signal)).toBe('{"found":[]}')
    const busy = half(() => Promise.reject(new WorkBusy('x')))
    expect(JSON.parse(await busy.find('t', wanted, signal))).toMatchObject({ why: 'busy' })
    const trouble: string[] = []
    const broken = half(() => Promise.reject(new Error('it broke')), trouble)
    expect(JSON.parse(await broken.find('t', wanted, signal))).toMatchObject({ why: 'unread' })
    expect(trouble).toEqual(['t: it broke'])
  })
})
