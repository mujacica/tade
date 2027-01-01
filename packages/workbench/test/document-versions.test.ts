import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  compactedSays,
  type EventInput,
  producesPath,
  type TadeEvent,
  taskDocumentsDir,
} from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { handedOver, keepVersion, versionsOf } from '../src/document-versions.ts'
import { cleanupDocuments, deleteDocument } from '../src/documents.ts'
import { taskFilePath } from '../src/tasks.ts'

// A document's versions, on a real disk: one for each handoff, none that leads
// out of its folder, and none left behind once the document is deleted.

const TASK = 'app/plan'
const ALL = { versions: true, keep_versions: 0 }
const DAY = 86_400_000

let home: string
let path: string
let lines: TadeEvent[]
let now: number

const append = async (input: EventInput): Promise<TadeEvent> => {
  const line = {
    seq: lines.length + 1,
    ts: new Date(now).toISOString(),
    urgency: 'notable',
    lane: null,
    run: null,
    ...input,
    task: input.task ?? null,
    detail: input.detail ?? {},
  } as TadeEvent
  lines.push(line)
  return line
}
const deps = () => ({
  home,
  log: { read: async () => [...lines], append },
  now: () => new Date(now),
})
const kept = () => versionsOf(home, TASK, path)
const hands = (words: string, limit = ALL) => {
  writeFileSync(path, words)
  return keepVersion(home, TASK, path, limit, now++)
}

beforeEach(() => {
  home = tmp('tade-versions-')
  path = producesPath(home, TASK, 'notes/plan.md')
  mkdirSync(dirname(path), { recursive: true })
  lines = []
  now = Date.UTC(2026, 11, 1, 9)
})

describe('a version of a document', () => {
  it('is kept at each handoff, numbered, and each reads as it was', async () => {
    await hands('one')
    await hands('two')
    const all = await kept()
    expect(all.map((one) => [one.n, readFileSync(one.path, 'utf8')])).toEqual([
      [2, 'two'],
      [1, 'one'],
    ])
    expect(readFileSync(path, 'utf8')).toBe('two')
  })

  it('is the same one where nothing was written between two handoffs', async () => {
    const first = await hands('one')
    expect(await hands('one')).toBe(first)
    expect(await kept()).toHaveLength(1)
    // Put back to what it said two handoffs ago, it is a new one: that is what happened.
    await hands('two')
    await hands('one')
    expect((await kept()).map((one) => one.n)).toEqual([3, 2, 1])
  })

  it('is kept no more than asked for, the newest staying and keeping its number', async () => {
    for (const words of ['one', 'two', 'three', 'four'])
      await hands(words, { ...ALL, keep_versions: 2 })
    expect((await kept()).map((one) => one.n)).toEqual([4, 3])
  })

  it('is not made where it is turned off, or where a link stands in the document’s place', async () => {
    expect(await hands('one', { ...ALL, versions: false })).toBeNull()
    rmSync(path)
    writeFileSync(join(home, 'secret'), 'not yours')
    symlinkSync(join(home, 'secret'), path)
    expect(await keepVersion(home, TASK, path, ALL)).toBeNull()
    expect(await kept()).toEqual([])
  })

  it('is never written or read through a link out of the documents folder', async () => {
    writeFileSync(path, 'one')
    const out = tmp('tade-versions-out-')
    symlinkSync(out, join(taskDocumentsDir(home, TASK), '.versions'))
    await expect(keepVersion(home, TASK, path, ALL)).rejects.toThrow('leads out')
    expect(await kept()).toEqual([])
  })

  it('that cannot be made is said, and the document is handed over all the same', async () => {
    const file = taskFilePath(home, TASK)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(
      file,
      'project: app\nintent_spoken: plan it\ncreated: 2026-10-16T09:00:00.000Z\nproduces: notes/plan.md\n',
    )
    writeFileSync(path, 'one')
    writeFileSync(join(taskDocumentsDir(home, TASK), '.versions'), 'in the way')
    const made = await handedOver(deps(), TASK)
    expect(made).toMatchObject({ produces: path, bytes: 3 })
    expect(made.version).toBeUndefined()
    expect(lines.at(-1)).toMatchObject({ type: 'warning', task: TASK })
  })
})

describe('deleting a document', () => {
  const done = () =>
    append({ type: 'task_done', task: TASK, detail: { by: 'agent', produces: path, bytes: 3 } })

  it('deletes every version of it, and writes down how many', async () => {
    await hands('one')
    await hands('two')
    await done()
    await deleteDocument(deps(), { task: TASK, path, by: 'person', why: 'not needed' })
    expect(await kept()).toEqual([])
    expect(existsSync(taskDocumentsDir(home, TASK))).toBe(false)
    expect(lines.at(-1)?.detail.versions).toEqual({ count: 2, bytes: 6 })
  })

  it('by the cleanup says the versions that go with each, before and after', async () => {
    await hands('one')
    await hands('two')
    await done()
    await append({
      type: 'document_triaged',
      task: TASK,
      detail: { path, by: 'person', decided: 'Go' },
    })
    now += 40 * DAY
    const would = await cleanupDocuments(deps(), { keepDays: 30, apply: false, by: 'cleanup' })
    expect(would[0]?.versions).toEqual({ count: 2, bytes: 6 })
    expect(compactedSays(would, false)).toContain('2 kept versions of it')
    expect(await kept()).toHaveLength(2)
    await cleanupDocuments(deps(), { keepDays: 30, apply: true, by: 'cleanup' })
    expect(await kept()).toEqual([])
  })
})
