import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { threadId } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventIndex } from '../src/event-index.ts'
import { EventLog } from '../src/events.ts'
import { readAway } from '../src/journal-away.ts'

// A journal read that must not hold the window's thread. The same answer out
// of the index and out of the file, because the journal is the truth and the
// index only a faster way of asking it.

function paths() {
  const dir = tmp('tade-journal-away-')
  return { dir, path: join(dir, 'events.jsonl'), indexPath: join(dir, 'events.db') }
}

const THREAD = new URL('./fixtures/away-thread.ts', import.meta.url)

it('reads the same events through the index on another thread', async () => {
  const p = paths()
  const log = await EventLog.open(p)
  await log.append({ type: 'output', task: 'app/x', detail: { bytes: 12 } })
  await log.append({ type: 'tool_call', task: 'app/y', detail: { tool: 'bash' } })
  await log.append({ type: 'turn_done', task: 'app/x' })
  const filter = { task: 'app/x', types: ['output', 'turn_done'] as const }
  const expected = await log.read(filter)

  expect(await log.readAway(filter)).toEqual(expected)
  expect(EventIndex.queryReadonly(p.indexPath, filter)).toEqual(expected)
  await log.close()
})

it('reads the same events through the file where there is no index', async () => {
  const p = paths()
  const log = await EventLog.open({ ...p, indexPath: null })
  await log.append({ type: 'output', task: 'app/x', detail: { bytes: 12 } })
  await log.append({ type: 'tool_call', task: 'app/y', detail: { tool: 'bash' } })
  const filter = { types: ['output'] as const }

  expect(log.index).toBeNull()
  expect(await log.readAway(filter)).toEqual(await log.read(filter))
  await log.close()
})

it('answers from a worker rather than the calling thread', async () => {
  const events = await readAway({ path: 'unused', index: null }, {}, { entry: THREAD })
  const detail = events[0]?.detail as { threadId?: number }

  expect(detail.threadId).toEqual(expect.any(Number))
  expect(detail.threadId).not.toBe(threadId)
})

it('throws, naming the read, where the thread could not read', async () => {
  const p = paths()
  await expect(readAway({ path: p.path, index: p.indexPath }, {})).rejects.toThrow(
    /reading the journal failed/,
  )
})

it('throws where what came back is no list of lines, rather than handing it on', async () => {
  // How the thread answered before its pieces had a shape: a window of one half, a thread of the other.
  const entry = new URL(
    `data:text/javascript,${encodeURIComponent(
      "import { parentPort } from 'node:worker_threads'; parentPort.postMessage([])",
    )}`,
  )
  await expect(readAway({ path: 'unused', index: null }, {}, { entry })).rejects.toThrow(
    'answered with no list of lines',
  )
})

it('ends a thread that does not answer rather than waiting forever', async () => {
  await expect(
    readAway({ path: 'unused', index: null }, { task: 'stuck' }, { entry: THREAD, ms: 5 }),
  ).rejects.toThrow(/reading the journal took longer/)
})

it('hands over every line of an answer longer than one piece, in order', async () => {
  const p = paths()
  const line = (seq: number) =>
    `${JSON.stringify({ seq, ts: '2026-09-11T09:00:00.000Z', type: 'output', urgency: 'trace', task: 'app/x', lane: null, run: null, detail: {} })}\n`
  writeFileSync(p.path, Array.from({ length: 4_500 }, (_, at) => line(at + 1)).join(''))

  const read = await readAway({ path: p.path, index: null }, { types: ['output'] })
  expect(read.map((one) => one.seq)).toEqual(Array.from({ length: 4_500 }, (_, at) => at + 1))
})
