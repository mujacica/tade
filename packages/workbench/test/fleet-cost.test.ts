import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { feedDir, queuedThere, type TadeEvent, waitsThere } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { copyLines } from '../src/copy-lines.ts'
import { FleetWaits } from '../src/fleet-waits.ts'

// What a look at another machine's queued work costs, from the copy of its
// journal to the answer. A hub keeps 58,000 such lines of a busy laptop, and
// every look at the queue went through all of them.
//
// **Processor time, and against the cost of the whole in the same run**
// (`feeds.test.ts`): a busy machine takes longer over the same work, and no
// ceiling has to guess at how fast it is.

const LAPTOP = '11111111-2222-4333-8444-555555555555'
const LINES = 58_000
const LOOKS = 40

let seq = 0
const line = (type: string, task: string, detail: Record<string, unknown> = {}) =>
  `${JSON.stringify({
    seq: ++seq,
    ts: '2026-12-02T10:00:00.000Z',
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  })}\n`

/** A copy of a laptop's journal under a home, and the file it is. */
function copy(home: string, text: string): string {
  const dir = feedDir(home, LAPTOP)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'feed.json'),
    JSON.stringify({
      machine: LAPTOP,
      name: 'laptop',
      epoch: { id: '0123456789abcdef', at: '2026-11-01T00:00:00.000Z' },
      forks: [],
    }),
  )
  const path = join(dir, 'events.jsonl')
  writeFileSync(path, text)
  return path
}

/** Work made, started and finished there many times over, with a hundred pieces of it still queued. */
function busy(): string {
  const out: string[] = []
  for (let n = 0; out.length < LINES; n++) {
    out.push(line('task_created', `api/t${n}`, { after: n > 0 ? [`api/t${n - 1}`] : [] }))
    if (n % 145 === 0) continue
    out.push(line('queue_started', `api/t${n}`))
    out.push(line('task_done', `api/t${n}`))
    out.push(line('task_removed', `api/t${n}`))
  }
  return out.join('')
}

/** What `work` costs, in milliseconds of this process's processor time. */
async function cpu(work: () => Promise<unknown>): Promise<number> {
  const from = process.cpuUsage()
  await work()
  const used = process.cpuUsage(from)
  return (used.user + used.system) / 1_000
}

describe('what a look at another machine’s queued work costs', () => {
  it(`goes by the lines that arrived: ${LOOKS} looks, a new line before each, cost less than reading ${LINES} once`, async () => {
    const home = tmp('tade-fleet-cost-')
    const path = copy(home, busy())
    const waits = new FleetWaits(home)
    const look = async () => queuedThere(await waits.read('hub'), Date.now())
    let queued = 0
    const whole = await cpu(async () => {
      queued = (await look()).length
    })
    expect(queued).toBeGreaterThan(90)
    const grown = await cpu(async () => {
      for (let n = 0; n < LOOKS; n++) {
        appendFileSync(path, line('task_created', `api/new${n}`, { after: [] }))
        queued = (await look()).length - queued === 1 ? queued + 1 : Number.NaN
      }
    })
    expect(queued).not.toBeNaN()
    expect(grown).toBeLessThan(whole)
  })

  it('goes through no more than the new lines where nothing is read from a disk', async () => {
    const lines = busy()
      .trimEnd()
      .split('\n')
      .map((one) => JSON.parse(one) as TadeEvent)
    const fleet = { self: 'hub', machines: [{ name: 'laptop', heardAt: 1, lines }] }
    // Twenty looks at the whole is what it costs to go through it each time.
    const scan = await cpu(async () => {
      for (let n = 0; n < 20; n++) queuedThere(whole(fleet), 2)
    })
    queuedThere(fleet, 2)
    const looks = await cpu(async () => {
      for (let n = 0; n < 20; n++) {
        lines.push(JSON.parse(line('task_created', `api/more${n}`, { after: [] })) as TadeEvent)
        queuedThere(fleet, 2)
      }
    })
    expect(looks).toBeLessThan(scan / 4)
  })

  it('answers as the whole read again does, whatever comes next', async () => {
    const home = tmp('tade-fleet-cost-')
    const path = copy(home, line('task_created', 'api/a', { after: [] }))
    const waits = new FleetWaits(home)
    // No luck in it: a fixed run of every kind of line over a few tasks.
    const kinds = [
      () => ['task_created', { after: ['api/b'] }] as const,
      () => ['queue_started', {}] as const,
      () => ['task_created', { after: [] }] as const,
      () => ['queue_changed', { change: 'after', after: ['api/c', 'mac:api/d'] }] as const,
      () => ['state_change', { state: 'parked', by: 'you' }] as const,
      () => ['usage', { usd: 1 }] as const,
      () => ['state_change', { state: 'resumed', by: 'you' }] as const,
      () => ['task_moved', { to: 'mac', as: 'api/z' }] as const,
      () => ['task_taken', { from: 'mac', was: 'api/z', after: ['api/a'] }] as const,
      () => ['task_done', {}] as const,
      () => ['task_removed', {}] as const,
    ]
    let n = 7
    for (let step = 0; step < 300; step++) {
      n = (n * 48_271) % 2_147_483_647
      const [type, detail] = (kinds[n % kinds.length] as (typeof kinds)[number])()
      appendFileSync(path, line(type, `api/${'abcdef'[n % 6]}`, detail))
      const fleet = await waits.read('hub')
      const again = whole(fleet)
      expect(queuedThere(fleet, 2)).toEqual(queuedThere(again, 2))
      for (const task of ['api/a', 'api/b', 'api/c']) {
        const at = (from: typeof fleet) => waitsThere(from.machines[0] as never, task)
        expect(at(fleet)).toEqual(at(again))
      }
    }
  })

  it('reads the copy from its start again where it was rewritten, with nothing of the old one left', async () => {
    const home = tmp('tade-fleet-cost-')
    const path = copy(home, line('task_created', 'api/a', { after: [] }))
    const waits = new FleetWaits(home)
    const tasks = async () =>
      queuedThere(await waits.read('hub'), Date.now()).map((one) => one.task)
    expect(await tasks()).toEqual(['api/a'])
    writeFileSync(
      path,
      `${line('task_created', 'api/b', { after: [] })}${line('task_created', 'api/c', { after: [] })}`,
    )
    expect(await tasks()).toEqual(['api/b', 'api/c'])
  })

  it('gives a second reader of the same copy every line once', async () => {
    const home = tmp('tade-fleet-cost-')
    const path = copy(home, line('task_created', 'api/a', { after: [] }))
    const [one, two] = [new FleetWaits(home), new FleetWaits(home)]
    for (let n = 0; n < 3; n++) {
      appendFileSync(path, line('task_created', `api/n${n}`, { after: [] }))
      await Promise.all([one.read('hub'), copyLines(home).all()])
    }
    const lines = async (of: FleetWaits) =>
      (await of.read('hub')).machines[0]?.lines.map((at) => at.task)
    const all = ['api/a', 'api/n0', 'api/n1', 'api/n2']
    expect(await lines(one)).toEqual(all)
    expect(await lines(two)).toEqual(all)
  })
})

/** The same lines in lists nothing was kept of. */
function whole<M extends { lines: readonly TadeEvent[] }>(fleet: {
  self: string
  machines: readonly M[]
}) {
  return {
    ...fleet,
    machines: fleet.machines.map((one) => ({ ...one, lines: [...one.lines] })),
  } as never
}
