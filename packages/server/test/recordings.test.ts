import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import { afterAll, describe, expect, it } from 'vitest'
import { Recordings, recordedName, recordingsOf } from '../src/recordings.ts'

// What a task's agent's browser test made in its box, kept with the task:
// taken out by `take` (here a stand-in that hands back what the box "has"),
// written whole or not at all, and told by `recording_kept`.

const home = mkdtempSync(join(tmpdir(), 'tade-recordings-'))
afterAll(() => rmSync(home, { recursive: true, force: true }))

const TASK = 'demo/ui'

function made(inBox: Record<string, Buffer>) {
  const journal: TadeEvent[] = []
  const recordings = new Recordings({
    home,
    take: async (_task, path) => {
      const bytes = inBox[path]
      if (!bytes) throw new Error(`${path} could not be read in the box`)
      return bytes
    },
    append: async (input) => {
      journal.push({
        seq: journal.length + 1,
        ts: '2026-12-13T16:00:00.000Z',
        urgency: 'routine',
        lane: null,
        run: null,
        detail: {},
        ...input,
      } as TadeEvent)
    },
    lines: async () => journal,
  })
  return { journal, recordings }
}

describe('a recording', () => {
  it('keeps what the box made, under the task, and says so once', async () => {
    const video = Buffer.from('a webm, as far as anybody here can tell')
    const { journal, recordings } = made({
      'test-results/checkout/video.webm': video,
      'test-results/checkout/trace.zip': Buffer.from('PK'),
    })
    const kept = await recordings.keep({
      task: TASK,
      paths: ['test-results/checkout/video.webm', 'test-results/checkout/trace.zip'],
      label: 'checkout pays with a card',
      for: 'u_amir',
    })
    expect(kept.files).toEqual([
      { name: 'video.webm', bytes: video.length },
      { name: 'trace.zip', bytes: 2 },
    ])
    expect(journal).toHaveLength(1)
    expect(journal[0]).toMatchObject({ type: 'recording_kept', task: TASK, for: 'u_amir' })
    expect(await recordings.of(TASK)).toEqual([{ ...kept, kept: '2026-12-13T16:00:00.000Z' }])
    const file = await recordings.file(TASK, kept.id, 'video.webm')
    expect(file?.type).toBe('video/webm')
    expect(readFileSync(file?.path as string)).toEqual(video)
    // Only what the journal says was kept, and only of that task.
    expect(await recordings.file(TASK, kept.id, 'other.webm')).toBeNull()
    expect(await recordings.file('demo/other', kept.id, 'video.webm')).toBeNull()
    expect(await recordings.file(TASK, '../x', 'video.webm')).toBeNull()
  })

  it('keeps nothing where one file cannot be taken', async () => {
    const { journal, recordings } = made({ 'a.png': Buffer.from('png') })
    await expect(recordings.keep({ task: TASK, paths: ['a.png', 'gone.png'] })).rejects.toThrow(
      'gone.png could not be read in the box',
    )
    expect(journal).toHaveLength(0)
    const left = readdirSync(join(taskDir(home, TASK), 'recordings'))
    expect(left.some((name) => name.endsWith('.part'))).toBe(false)
  })

  it('is made of a recording’s files and nothing a browser would run', async () => {
    expect(recordedName('test-results/x/video.webm')).toBe('video.webm')
    for (const wrong of ['index.html', 'x.svg', 'script.js', '.hidden.png', 'a b.png', ''])
      expect(() => recordedName(wrong), wrong).toThrow()
    const { recordings } = made({})
    await expect(recordings.keep({ task: TASK, paths: [] })).rejects.toThrow(/name the files/)
    await expect(
      recordings.keep({ task: TASK, paths: ['a/shot.png', 'b/shot.png'] }),
    ).rejects.toThrow(/two of those files are called shot.png/)
  })

  it('is read back off the journal, and a malformed line is passed over', () => {
    const line = (detail: Record<string, unknown>) =>
      ({
        seq: 1,
        ts: 't',
        type: 'recording_kept',
        urgency: 'routine',
        task: TASK,
        lane: null,
        run: null,
        detail,
      }) as TadeEvent
    expect(
      recordingsOf([
        line({ recording: 'r0123456789a', files: [{ name: 'v.webm', bytes: 3 }] }),
        line({ recording: 'nonsense', files: [] }),
        line({ recording: 'r0123456789b' }),
      ]).map((one) => one.id),
    ).toEqual(['r0123456789a'])
    expect(existsSync(home)).toBe(true)
  })
})
