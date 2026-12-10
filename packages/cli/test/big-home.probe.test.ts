import { appendFileSync, createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { runProgram } from '@tade/core/run'
import { SpendRead } from '@tade/harnesses-claude/transcript'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// What the window's one thread is held for on a home as big as a hub's:
// agents' transcripts of tens of megabytes, and several programs to start at once. On a hub's real home (2.3 GB, seven agents,
// 2026-12-03) these held it for 359 ms, 93 times over 50 ms in two minutes.
//
// **A turn of the event loop is what is timed**, from one `setImmediate` to the
// next, by this process's processor time so that another program's work is not
// in it, and the best of three goes, so one the machine took its time over is
// not either.

const HELD_MS = 50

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
