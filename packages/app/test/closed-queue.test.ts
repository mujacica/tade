import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { closedQueued } from '../src/closed-queue.ts'

// Queued work in a project that is not open here: counted out of the task
// files under Tade's own home, by the queue's rule, so the closed project's
// row can say how many wait for it to be opened.

/** A task file as Tade writes one, in its project's folder. */
function taskIn(home: string, id: string, over: string): void {
  const [project, name] = id.split('/') as [string, string]
  const dir = join(home, 'projects', project, 'tasks', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${id}\nproject: ${project}\nintent_spoken: do it\ncreated: 2026-12-06T10:00:00.000Z\n${over}`,
  )
}

const QUEUED = 'start:\n  after: []\n'

describe('the queued work of closed projects', () => {
  it('counts each closed project’s tasks that wait to start, and none of an open one’s', async () => {
    const home = tmp()
    taskIn(home, 'vrolta/one', QUEUED)
    taskIn(home, 'vrolta/two', `${QUEUED}parked: true\n`)
    taskIn(home, 'vrolta/plain', '')
    taskIn(home, 'vrolta/began', QUEUED)
    taskIn(home, 'riftwright/one', QUEUED)
    taskIn(home, 'tade/open', QUEUED)
    const warned: string[] = []
    const got = await closedQueued(home, new Set(['tade']), new Set(['vrolta/began']), (why) =>
      warned.push(why),
    )
    // Set aside or not, it waits in the queue; one with no start never did, one started no longer does.
    expect([...got].sort()).toEqual([
      ['riftwright', 1],
      ['vrolta', 2],
    ])
    expect(warned).toEqual([])
  })

  it('is nothing where Tade has no projects folder yet, and says nothing about it', async () => {
    const warned: string[] = []
    expect(await closedQueued(tmp(), new Set(), new Set(), (why) => warned.push(why))).toEqual(
      new Map(),
    )
    expect(warned).toEqual([])
  })

  it('leaves out a project whose tasks could not be listed, and says why, rather than counting nought', async () => {
    const home = tmp()
    taskIn(home, 'vrolta/one', QUEUED)
    taskIn(home, 'riftwright/one', QUEUED)
    const locked = join(home, 'projects', 'riftwright', 'tasks')
    chmodSync(locked, 0o000)
    const warned: string[] = []
    try {
      const got = await closedQueued(home, new Set(), new Set(), (why) => warned.push(why))
      // Root reads through a locked folder, so the count is only checked where the lock held.
      if (warned.length > 0) {
        expect(got.has('riftwright')).toBe(false)
        expect(warned[0]).toContain('the queued work of closed projects could not be read')
      }
      expect(got.get('vrolta')).toBe(1)
    } finally {
      chmodSync(locked, 0o755)
    }
  })
})
