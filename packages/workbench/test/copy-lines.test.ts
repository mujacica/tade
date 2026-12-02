import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { feedDir } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { CopyLines, copyLines, linesLeft } from '../src/copy-lines.ts'
import { FleetWaits } from '../src/fleet-waits.ts'

// The copies of other machines' journals, read once and then kept up. A hub's
// copy of a busy laptop's is hundreds of megabytes and grows every few seconds:
// on ipax it was read whole four times a minute, 1.5 GB a minute, half of the
// thread that answers everything.

const LAPTOP = '11111111-2222-4333-8444-555555555555'

let seq = 0
const line = (type: string, task: string | null, detail: Record<string, unknown> = {}) =>
  `${JSON.stringify({
    seq: ++seq,
    ts: new Date(Date.parse('2026-12-02T10:00:00Z') + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  })}\n`

function meta(home: string, name = 'laptop', epoch = '0123456789abcdef') {
  const dir = feedDir(home, LAPTOP)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'feed.json'),
    JSON.stringify({
      machine: LAPTOP,
      name,
      epoch: { id: epoch, at: '2026-11-01T00:00:00.000Z' },
      forks: [],
    }),
  )
  return join(dir, 'events.jsonl')
}

/** A copy of several megabytes, as a busy machine's is: mostly what its turns cost. */
function big(home: string): string {
  const path = meta(home)
  const out: string[] = []
  for (let n = 0; n < 12_000; n++) {
    out.push(
      n % 20 === 0
        ? line('task_created', `api/task-${n}`, { prompt: 'p'.repeat(200) })
        : line('usage', `api/task-${n}`, { model: 'm'.repeat(200), usd: 0.1 }),
    )
  }
  writeFileSync(path, out.join(''))
  return path
}

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('the copies of other machines’ journals, kept up', () => {
  it('reads only what a copy grew by: an hour of exchanges reads less than the copy is long', async () => {
    const home = tmp('tade-copies-')
    const path = big(home)
    const waits = new FleetWaits(home)
    const first = await waits.read('hub')
    expect(first.machines[0]?.lines).toHaveLength(600)
    reads = await countReads()
    for (let n = 0; n < 240; n++) {
      appendFileSync(path, line('usage', 'api/task-1', { usd: 0.1 }))
      await waits.read('hub')
      await copyLines(home).all()
    }
    // A line of 150 bytes and two looks at the 256 before it, each time.
    expect(reads.bytes).toBeLessThan(240 * 1024)
    expect((await waits.read('hub')).machines[0]?.lines).toHaveLength(600)
  })

  it('gives the same list until a line it keeps comes, and when the newest of any kind was written', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, line('task_created', 'api/one'))
    const one = new CopyLines(home, (type) => type === 'task_created')
    const [was] = await one.all()
    appendFileSync(path, line('usage', 'api/one'))
    const [again] = await one.all()
    expect(again?.events).toBe(was?.events)
    expect(again?.lastAt).toBeGreaterThan(was?.lastAt ?? 0)
    appendFileSync(path, `${line('task_created', 'api/two')}{"seq":`)
    expect((await one.all())[0]?.events.map((event) => event.task)).toEqual(['api/one', 'api/two'])
    expect((await one.all())[0]?.events[1]?.machine).toBe('laptop')
  })

  it('begins again where the copy was rewritten, is of another life or is called something else', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, line('task_created', 'api/one'))
    const one = new CopyLines(home, () => true)
    const tasks = async () => (await one.all())[0]?.events.map((event) => event.task)
    expect(await tasks()).toEqual(['api/one'])
    writeFileSync(path, `${line('task_created', 'api/two')}${line('task_created', 'api/three')}`)
    expect(await tasks()).toEqual(['api/two', 'api/three'])
    meta(home, 'desk')
    expect((await one.all())[0]?.events.every((event) => event.machine === 'desk')).toBe(true)
    writeFileSync(path, line('task_created', 'api/four'))
    meta(home, 'desk', 'fedcba9876543210')
    expect(await tasks()).toEqual(['api/four'])
    rmSync(path)
    expect(await one.all()).toEqual([])
  })

  it('is one reader for a home, and passes over a line that is none', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, `not a line\n${line('task_done', 'api/one')}{"seq":1,"type":"task_done"\n`)
    expect(copyLines(home)).toBe(copyLines(home))
    const [a, b] = await Promise.all([copyLines(home).all(), copyLines(home).all()])
    expect(a[0]?.events).toHaveLength(1)
    expect(b[0]?.events).toBe(a[0]?.events)
  })

  it('leaves a briefing the lines of tasks still there, and one made again under a name removed', async () => {
    const home = tmp('tade-copies-')
    writeFileSync(
      meta(home),
      [
        line('task_created', 'api/gone'),
        line('state_change', 'api/gone'),
        line('task_removed', 'api/gone'),
        line('run_started', 'api/gone'),
        line('task_created', 'api/again'),
        line('task_removed', 'api/again'),
        line('task_created', 'api/again'),
        line('task_created', 'api/here'),
        line('state_change', null),
      ].join(''),
    )
    const [one] = await copyLines(home).all()
    expect(new Set(linesLeft(one?.events ?? []).map((event) => event.task))).toEqual(
      new Set(['api/again', 'api/here', null]),
    )
  })
})
