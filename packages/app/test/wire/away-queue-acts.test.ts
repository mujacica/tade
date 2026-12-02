import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inWrittenOrder, queuePaused, type ReadableEventType, taskDir } from '@tade/core'
import type { ProjectRow } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  act,
  closeAll,
  DEVICE,
  KEY,
  type Machine,
  machine,
  paired,
  parkedIn,
  projectionOf,
  revOf,
  rowOf,
} from './away-harness.ts'

// What the Desk's project screen and Queue press, each all the way through a
// real listener: work put in a queue and moved in it, a whole queue paused, a
// schedule paused.
//
// **Read off what is the truth**, never off the answer: the task files, the
// journal, `schedules.jsonl`. And each is pressed again — with its receipt and
// without one — because a phone on a bad connection sends a press twice.

afterEach(closeAll)

async function ready(over: Parameters<typeof machine>[0] = {}): Promise<Machine> {
  const one = await machine(over)
  await paired(one.home, one.port)
  await one.away.open()
  await one.refresh()
  return one
}

function projectRow(one: Machine, name = 'app'): ProjectRow {
  const row = projectionOf(one, DEVICE).projects.find((each) => each.name === name)
  if (row === undefined) throw new Error(`no row for ${name}`)
  return row
}

/** Queued work, in the workbench, in the window's queue and in the world. */
async function queue(one: Machine, ...slugs: string[]): Promise<string[]> {
  const ids: string[] = []
  for (const slug of slugs) {
    const { id } = await one.client.createTask({
      project: 'app',
      slug,
      intent: slug,
      start: { after: [], prompt: slug, touches: [] },
    })
    one.watch(id)
    one.queued(id)
    ids.push(id)
  }
  await one.refresh()
  return ids
}

let n = 0
/** A fresh key, as a page makes one for each press. */
const key = () => `press${String(++n).padStart(11, '0')}`

const lines = (one: Machine, type: ReadableEventType) => one.client.events({ types: [type] })

function fileOf(home: string, task: string) {
  return parse(readFileSync(join(taskDir(home, task), 'task.yaml'), 'utf8')) as {
    start?: { prompt: string; after: unknown[] }
  }
}

describe('putting work in a project’s queue', () => {
  const body = (one: Machine, over: Record<string, unknown> = {}) => ({
    project: 'app',
    was: projectRow(one).rev,
    key: KEY,
    rev: 0,
    words: 'Look at the parser.\n\n  And keep the old tests.',
    ...over,
  })

  it('makes queued work in the person’s own words, as the device, and starts nothing', async () => {
    const one = await ready()
    const did = await act(one.port, 'add', body(one))
    expect(did.status).toBe(200)
    expect(did.body).toMatchObject({
      did: true,
      said: 'is in the queue, as app/look-at-the-parser',
    })
    const words = 'Look at the parser.\n\n  And keep the old tests.'
    expect(fileOf(one.home, 'app/look-at-the-parser').start).toMatchObject({
      prompt: words,
      after: [],
    })
    expect(parkedIn(one.home, 'app/look-at-the-parser')).toBe(false)
    const [line] = (await lines(one, 'task_created')).filter(
      (each) => each.task === 'app/look-at-the-parser',
    )
    expect(line?.detail).toMatchObject({ by: `device ${DEVICE}`, asked: KEY })
    expect(await lines(one, 'run_started')).toEqual([])
    // What the journal says of the act is Tade's words, never the person's.
    const acts = await lines(one, 'web_did')
    expect(JSON.stringify(acts)).not.toContain('parser.')
  })

  it('makes one, however often the same press arrives, its receipt gone or not', async () => {
    const one = await ready()
    const pressed = body(one)
    const first = await act(one.port, 'add', pressed)
    const again = await act(one.port, 'add', pressed)
    expect(again.body).toEqual(first.body)
    // The receipts are gone, as they are once they age out: the journal answers.
    const { rmSync } = await import('node:fs')
    await one.away.stop()
    rmSync(join(one.home, 'web-acts.jsonl'), { force: true })
    await one.away.open()
    await one.refresh()
    const late = await act(one.port, 'add', pressed)
    expect(late.body).toMatchObject({
      did: false,
      said: 'is in the queue already, as app/look-at-the-parser',
    })
    expect(existsSync(taskDir(one.home, 'app/look-at-the-parser-2'))).toBe(false)
  })

  it('gives a second piece with the same words a name nothing has used', async () => {
    const one = await ready()
    await act(one.port, 'add', body(one))
    const two = await act(one.port, 'add', body(one, { key: key() }))
    expect(two.body).toMatchObject({
      did: true,
      said: 'is in the queue, as app/look-at-the-parser-2',
    })
  })

  it('refuses a screen of another project, one that closed, and words past the bound', async () => {
    const one = await ready()
    const stale = await act(one.port, 'add', body(one, { was: 'o1.c99' }))
    expect(stale.status).toBe(409)
    const nowhere = await act(one.port, 'add', body(one, { key: key(), project: 'other' }))
    expect(nowhere.status).toBe(404)
    const long = await act(one.port, 'add', body(one, { key: key(), words: 'x'.repeat(8_001) }))
    expect(long.status).toBe(400)
    expect(await lines(one, 'task_created')).toHaveLength(1)
  })

  it('is no route at all with acting off', async () => {
    const one = await ready({ acting: false })
    for (const verb of ['add', 'place', 'queues', 'clock']) {
      const did = await act(one.port, verb, { project: 'app', was: 'x', key: KEY, rev: 0 })
      expect(did.status, verb).toBe(404)
    }
  })
})

describe('moving work in a queue', () => {
  const move = (one: Machine, task: string, from: number, before: string, over = {}) =>
    act(one.port, 'place', {
      task,
      was: revOf(one, task),
      key: key(),
      rev: 0,
      from,
      before,
      ...over,
    })

  /** The queue as the window starts it, after the journal says what it says. */
  async function order(one: Machine, ids: string[]): Promise<string[]> {
    const events = await one.client.events({})
    const items = ids.map((task) => ({ task, project: 'app' }))
    return inWrittenOrder(items as never, events).map((each) => each.task)
  }

  it('writes the order the keyboard’s own writes, and the rows say it back', async () => {
    const one = await ready()
    const [a, b, c] = (await queue(one, 'first', 'second', 'third')) as [string, string, string]
    const places = () =>
      projectionOf(one, DEVICE)
        .queue.sort((x, y) => (x.place ?? 0) - (y.place ?? 0))
        .map((row) => row.task)
    expect(places()).toEqual([a, b, c])

    const did = await move(one, c, 2, a)
    expect(did.body).toMatchObject({ did: true, said: 'is number 1 in app’s queue' })
    expect(await order(one, [a, b, c])).toEqual([c, a, b])
    await one.refresh()
    expect(places()).toEqual([c, a, b])
    const [line] = await lines(one, 'queue_changed')
    expect(line?.detail).toMatchObject({ change: 'order', by: `device ${DEVICE}` })

    // To the end, and to where it is already.
    expect((await move(one, c, 0, '')).body).toMatchObject({ did: true })
    await one.refresh()
    expect(places()).toEqual([a, b, c])
    expect((await move(one, b, 1, c)).body).toMatchObject({ did: false })
  })

  it('refuses a piece that moved since, or one to go before that left', async () => {
    const one = await ready()
    const [a, b] = (await queue(one, 'first', 'second')) as [string, string]
    expect((await move(one, b, 0, a)).status).toBe(409)
    expect((await move(one, b, 1, 'app/gone')).status).toBe(409)
    // Replayed after the move it asked for: it is not at that place any more.
    const was = revOf(one, b)
    expect((await move(one, b, 1, a)).status).toBe(200)
    await one.refresh()
    expect((await move(one, b, 1, a, { was })).status).toBe(409)
    expect(await lines(one, 'queue_changed')).toHaveLength(1)
  })

  it('moves nothing that is not queued work, and says so on the row', async () => {
    const one = await ready()
    expect(rowOf(one, one.task).cannot).toContainEqual({
      verb: 'place',
      why: 'it is not queued work',
    })
    expect((await move(one, one.task, 0, '')).status).toBe(404)
    const [a] = (await queue(one, 'first')) as [string]
    const other = await act(one.port, 'place', {
      task: a,
      was: revOf(one, a),
      key: key(),
      rev: 0,
      from: 0,
      before: 'shop/other',
    })
    expect(other.status).toBe(400)
  })
})

describe('pausing a whole queue', () => {
  const turn = (one: Machine, change: string, over: Record<string, unknown> = {}) =>
    act(one.port, 'queues', {
      project: 'app',
      was: projectRow(one).desk?.queue.rev,
      key: key(),
      rev: 0,
      change,
      ...over,
    })

  it('pauses and resumes by the window’s own line, and the row says who and when', async () => {
    const one = await ready()
    expect(projectRow(one).desk?.queue.paused).toBeNull()
    const did = await turn(one, 'pause')
    expect(did.status).toBe(200)
    expect(queuePaused(await one.client.events({}), 'app')).toBe(true)
    expect(queuePaused(await one.client.events({}), 'other')).toBe(false)
    await one.refresh()
    const paused = projectRow(one).desk?.queue.paused
    // Words for who, and never the device's id.
    expect(paused).toMatchObject({ by: 'you, from another device', everywhere: false })
    expect(JSON.stringify(projectRow(one))).not.toContain(DEVICE)

    expect((await turn(one, 'pause')).body).toMatchObject({ did: false })
    expect((await turn(one, 'resume')).body).toMatchObject({ did: true })
    expect(queuePaused(await one.client.events({}), 'app')).toBe(false)
  })

  it('refuses a replayed pause after somebody resumed it', async () => {
    const one = await ready()
    const was = projectRow(one).desk?.queue.rev
    expect((await turn(one, 'pause')).status).toBe(200)
    await one.client.changeQueued({ project: 'app', change: 'resume', by: 'you' })
    await one.refresh()
    const replayed = await turn(one, 'pause', { was })
    expect(replayed.status).toBe(409)
    expect(queuePaused(await one.client.events({}), 'app')).toBe(false)
  })

  it('carries out one of two pressed at once', async () => {
    const one = await ready()
    const was = projectRow(one).desk?.queue.rev
    const both = await Promise.all([turn(one, 'pause', { was }), turn(one, 'pause', { was })])
    expect(both.map((each) => each.status).sort()).toEqual([200, 409])
    expect(await lines(one, 'queue_changed')).toHaveLength(1)
  })

  it('answers for no project but one this machine has', async () => {
    const one = await ready()
    expect((await turn(one, 'pause', { project: 'other' })).status).toBe(404)
  })
})

describe('pausing a schedule', () => {
  async function scheduled(project = 'app'): Promise<Machine> {
    const one = await ready()
    await one.client.setSchedule(
      {
        id: 'nightly',
        name: 'Nightly',
        project,
        said: 'every night',
        when: { at: undefined, every: '1d' } as never,
        does: { kind: 'ask', prompt: 'how did the day go' } as never,
        missed: 'skip',
        by: 'you',
        created: new Date().toISOString(),
      } as never,
      'you',
    )
    await one.refresh()
    return one
  }
  const turn = (one: Machine, change: string, over: Record<string, unknown> = {}) =>
    act(one.port, 'clock', {
      project: 'app',
      was: projectRow(one).desk?.clocks[0]?.rev,
      key: key(),
      rev: 0,
      clock: 'nightly',
      change,
      ...over,
    })

  it('pauses it and turns it back on, removing nothing', async () => {
    const one = await scheduled()
    expect(projectRow(one).desk?.clocks).toMatchObject([
      { id: 'nightly', name: { words: 'Nightly' }, kind: 'schedule', paused: false, turned: null },
    ])
    expect((await turn(one, 'pause')).body).toMatchObject({ did: true, said: 'is paused' })
    expect(one.client.schedules()).toMatchObject([{ id: 'nightly', paused: true }])
    await one.refresh()
    expect(projectRow(one).desk?.clocks[0]?.turned?.by).toBe('you, from another device')
    expect((await turn(one, 'resume')).body).toMatchObject({ did: true, said: 'is back on' })
    expect(one.client.schedules()).toMatchObject([{ id: 'nightly', paused: false }])
    const said = await lines(one, 'schedule_changed')
    expect(said.slice(-2).map((each) => each.detail.by)).toEqual([
      `device ${DEVICE}`,
      `device ${DEVICE}`,
    ])
  })

  it('refuses a replayed pause, and one of another project or of none', async () => {
    const one = await scheduled()
    const was = projectRow(one).desk?.clocks[0]?.rev
    expect((await turn(one, 'pause')).status).toBe(200)
    await one.client.changeSchedule({ id: 'nightly', change: 'resume', by: 'you' })
    await one.refresh()
    expect((await turn(one, 'pause', { was })).status).toBe(409)
    expect((await turn(one, 'pause', { clock: 'other' })).status).toBe(404)
    expect(one.client.schedules()[0]?.paused).toBe(false)
  })
})
