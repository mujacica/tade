import { appendFileSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { feedDir, mergesKnown, type TadeEvent } from '@tade/core'
import { runProgram } from '@tade/core/run'
import { SpendRead } from '@tade/harnesses-claude/transcript'
import { FleetWaits } from '@tade/workbench/fleet-waits'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// What the window's one thread is held for on a home as big as a hub's: a copy
// of a busy laptop's journal, agents' transcripts of tens of megabytes, and
// several programs to start at once. On a hub's real home (2.3 GB, seven agents,
// 2026-12-03) these held it for 359 ms, 93 times over 50 ms in two minutes.
//
// **A turn of the event loop is what is timed**, from one `setImmediate` to the
// next, by this process's processor time so that another program's work is not
// in it, and the best of three goes, so one the machine took its time over is
// not either.

const HELD_MS = 50
const LAPTOP = '11111111-2222-4333-8444-555555555555'

let seq = 0
const event = (type: string, task: string | null, detail: Record<string, unknown> = {}) => ({
  seq: ++seq,
  ts: '2026-12-02T10:00:00.000Z',
  type,
  urgency: 'routine',
  task,
  lane: null,
  run: null,
  detail,
})

const OF = {
  project: 'tade',
  repository: 'github.com/acme/tade',
  branch: 'main',
  stems: ['merge-main', 'merge-ipax-main'],
}

/** A copy of a laptop's journal: 85,000 lines a wait reads, and as many it does not. */
async function copyOf(home: string): Promise<string> {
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
  const file = createWriteStream(path)
  const put = (one: unknown) =>
    file.write(`${JSON.stringify(one)}\n`) || new Promise((done) => file.once('drain', done))
  for (let n = 0; n < 21_000; n++) {
    const task = n % 200 === 0 ? `tade/merge-main-${n}` : `tade/t${n}`
    await put(event('task_created', task, { branch: 'tade/x' }))
    await put(event('usage', task, { tokens: 1_000, words: 'x'.repeat(200) }))
    await put(event('queue_started', task))
    await put(event(n % 3 === 0 ? 'task_done' : 'task_removed', task))
    await put(event('state_change', task, { state: 'merged' }))
    await put(event('turn_done', task, { status: 'ok' }))
    if (task.startsWith('tade/merge')) {
      await put(
        event('project_sync_held', null, {
          project: 'tade',
          branch: 'main',
          held: 'diverged',
          proposal: task,
          target: 'a'.repeat(40),
          fork: String(n).padStart(40, '0'),
          repository: OF.repository,
        }),
      )
    }
  }
  await new Promise<void>((done) => file.end(done))
  return path
}

/** An agent's transcript of about 40 MB. */
async function transcriptIn(dir: string): Promise<string> {
  const path = join(dir, 'agent.jsonl')
  const file = createWriteStream(path)
  const body = 'word '.repeat(2_000)
  for (let n = 0; n < 4_000; n++) {
    const more = file.write(`${reply(n, body)}\n`)
    if (!more) await new Promise((done) => file.once('drain', done))
  }
  await new Promise<void>((done) => file.end(done))
  return path
}

const reply = (n: number, text: string) =>
  JSON.stringify({
    type: 'assistant',
    uuid: `u${n}`,
    message: {
      id: `m${n}`,
      model: 'm',
      content: [{ type: 'text', text }],
      usage: { input_tokens: 1, output_tokens: 2 },
    },
  })

/** The longest turn of the event loop while `work` went on, in this process's processor time. */
async function longestTurn(work: () => Promise<unknown>): Promise<number> {
  let longest = 0
  let going = true
  let last = process.cpuUsage()
  const turn = () => {
    const used = process.cpuUsage(last)
    longest = Math.max(longest, (used.user + used.system) / 1_000)
    last = process.cpuUsage()
    if (going) setImmediate(turn)
  }
  setImmediate(turn)
  await work()
  // The turn the work ended in is counted too.
  await new Promise((done) => setImmediate(done))
  going = false
  return longest
}

/** The best of three goes. */
async function best(work: () => Promise<unknown>): Promise<number> {
  const turns: number[] = []
  for (let n = 0; n < 3; n++) turns.push(await longestTurn(work))
  return Math.min(...turns)
}

describe('how long a home as big as a hub’s holds the thread', () => {
  it(`is under ${HELD_MS} ms for the merges proposed, as the copy grows`, async () => {
    const home = tmp('tade-big-home-')
    const path = await copyOf(home)
    const waits = new FleetWaits(home)
    const look = async () => mergesKnown([], (await waits.read('hub')).machines, OF)
    expect(await look()).toHaveLength(105)
    let n = 0
    const held = await best(async () => {
      for (let at = 0; at < 5; at++) {
        appendFileSync(
          path,
          `${JSON.stringify(event('task_created', `tade/merge-main-x${n++}`))}\n`,
        )
        await look()
      }
    })
    expect(await look()).toHaveLength(105 + n)
    expect(held).toBeLessThan(HELD_MS)
  })

  it('is far under going through a copy’s lines each time', async () => {
    const lines: TadeEvent[] = []
    for (let at = 0; at < 85_000; at++) {
      const task = at % 1_000 === 0 ? `tade/merge-main-${at}` : `tade/t${at}`
      lines.push(event(at % 4 === 0 ? 'task_created' : 'queue_started', task) as TadeEvent)
    }
    const machine = (given: readonly TadeEvent[]) => [{ name: 'laptop', heardAt: 1, lines: given }]
    const spent = (work: () => void) => {
      const from = process.cpuUsage()
      work()
      const used = process.cpuUsage(from)
      return used.user + used.system
    }
    // A list nobody has asked about yet is gone through whole, once.
    const whole = spent(() => {
      for (let n = 0; n < 10; n++) mergesKnown([], machine([...lines]), OF)
    })
    mergesKnown([], machine(lines), OF)
    const again = spent(() => {
      for (let n = 0; n < 10; n++) {
        lines.push(event('task_created', `tade/merge-main-y${n}`) as TadeEvent)
        mergesKnown([], machine(lines), OF)
      }
    })
    expect(again).toBeLessThan(whole / 2)
  })

  it(`is under ${HELD_MS} ms for what a 40 MB transcript spent: the first look, and a turn’s end`, async () => {
    const path = await transcriptIn(tmp('tade-big-home-'))
    const first = await best(async () => {
      expect(await new SpendRead(path).look()).toMatchObject({ messages: 4_000 })
    })
    expect(first).toBeLessThan(HELD_MS)
    const reading = new SpendRead(path)
    await reading.look()
    let n = 4_000
    const end = await best(async () => {
      appendFileSync(path, `${reply(n++, 'done')}\n`)
      expect((await reading.look()).messages).toBe(n)
    })
    expect(end).toBeLessThan(HELD_MS)
  })

  it(`is under ${HELD_MS} ms while twenty programs are asked for at once`, async () => {
    const held = await best(() =>
      Promise.all(Array.from({ length: 20 }, () => runProgram('true', []))),
    )
    expect(held).toBeLessThan(HELD_MS)
  })
})
