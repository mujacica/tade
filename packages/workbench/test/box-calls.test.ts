import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { GIVE_UP } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { callsOf, RAISE_CALLS, raiseCalls } from '../src/box-calls.ts'
import type { BoxedAgents } from '../src/boxed.ts'
import { taskFilePath } from '../src/tasks.ts'

// A task's model-call cap raised by a person: what lets a task its box stopped at the give-up cap
// go on (ipax, 24 Dec: `tade/roam-search` at 400 calls, refused at once ever after).

const TASK = 'tade/roam-search'

async function homeWith(file: Record<string, unknown> = {}): Promise<string> {
  const home = await mkdtemp(`${tmpdir()}/tade-calls-`)
  const path = taskFilePath(home, TASK)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(
    path,
    `${Object.entries({
      project: 'tade',
      intent_spoken: 'search',
      created: '2026-12-23T00:00:00Z',
      ...file,
    })
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join('\n')}\n`,
  )
  return home
}

function boxes(holds: boolean, refuse = false) {
  const handed: Array<[string, number]> = []
  const boxed = {
    start: async () => ({ node: 'n', box: 'b', lane: `${TASK}/agent` }),
    stop: async () => true,
    holds: async (task: string) => holds && task === TASK,
    calls: async (task: string, calls: number) => {
      if (refuse) throw new Error('the node refused calls')
      handed.push([task, calls])
    },
  } satisfies BoxedAgents
  return { boxed, handed }
}

const written = async (home: string) =>
  (parse(await readFile(taskFilePath(home, TASK), 'utf8')) as { calls?: number }).calls

describe('a task’s call cap, raised by a person', () => {
  it('lets the next call through: handed to its running box, and kept for every box after', async () => {
    const home = await homeWith()
    const { boxed, handed } = boxes(true)
    expect(await callsOf(home, boxed, TASK)).toBe(GIVE_UP.calls)
    const raised = await raiseCalls(home, boxed, TASK)
    expect(raised).toEqual({ calls: GIVE_UP.calls + RAISE_CALLS, running: true })
    expect(handed).toEqual([[TASK, GIVE_UP.calls + RAISE_CALLS]])
    expect(await written(home)).toBe(GIVE_UP.calls + RAISE_CALLS)
    // Raised again, from what it says now.
    expect((await raiseCalls(home, boxed, TASK)).calls).toBe(GIVE_UP.calls + 2 * RAISE_CALLS)
  })

  it('is kept for its next box where none holds it now', async () => {
    const home = await homeWith()
    const { boxed, handed } = boxes(false)
    expect(await raiseCalls(home, boxed, TASK)).toMatchObject({ running: false })
    expect(handed).toEqual([])
    expect(await written(home)).toBe(GIVE_UP.calls + RAISE_CALLS)
  })

  it('leaves the file alone where its box refused, so the two never disagree', async () => {
    const home = await homeWith()
    await expect(raiseCalls(home, boxes(true, true).boxed, TASK)).rejects.toThrow('refused')
    expect(await written(home)).toBeUndefined()
  })

  it('is refused where nothing holds an agent to a cap, and for no such task', async () => {
    const home = await homeWith()
    await expect(raiseCalls(home, null, TASK)).rejects.toThrow('only a server')
    await expect(raiseCalls(home, boxes(true).boxed, 'tade/nope')).rejects.toThrow('no task')
  })
})
