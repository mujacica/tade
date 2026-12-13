import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { budgetOf, raiseBudget } from '../src/box-budget.ts'
import type { BoxedAgents } from '../src/boxed.ts'
import { taskFilePath } from '../src/tasks.ts'

// A person's "+$10" (design §12.4): a task's budget raised, handed to the box
// its running agent is in, and kept in its task file for every box after.
// Nothing called the node's `budget` before this, so a running agent that
// spent its budget could only be started again.

const TASK = 'shop/fix'

async function homeWith(file: Record<string, unknown>): Promise<string> {
  const home = await mkdtemp(`${tmpdir()}/tade-budget-`)
  const path = taskFilePath(home, TASK)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(
    path,
    `${Object.entries({
      project: 'shop',
      intent_spoken: 'fix it',
      created: '2026-12-13T00:00:00Z',
      ...file,
    })
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join('\n')}\n`,
  )
  return home
}

/** What holds the boxes: holding the task's or not, and every budget it was handed. */
function boxes(holds: boolean, budget?: (usd: number) => Promise<void>) {
  const handed: Array<[string, number]> = []
  const boxed = {
    start: async () => ({ node: 'n', box: 'b', lane: `${TASK}/agent` }),
    stop: async () => true,
    holds: async (task: string) => holds && task === TASK,
    budget: async (task: string, usd: number) => {
      handed.push([task, usd])
      await budget?.(usd)
    },
  } satisfies BoxedAgents
  return { boxed, handed }
}

const written = async (home: string) =>
  (parse(await readFile(taskFilePath(home, TASK), 'utf8')) as { budget?: number }).budget

describe('a task’s budget, raised by a person', () => {
  it('is handed to its running agent’s box and kept in its task file', async () => {
    const home = await homeWith({ kind: 'research' })
    const { boxed, handed } = boxes(true)
    expect(await budgetOf(home, boxed, TASK)).toBe(1.5)
    expect(await raiseBudget(home, boxed, TASK, 10)).toEqual({ budgetUsd: 11.5, running: true })
    expect(handed).toEqual([[TASK, 11.5]])
    expect(await written(home)).toBe(11.5)
    expect(await budgetOf(home, boxed, TASK)).toBe(11.5)
  })

  it('is kept for the next box where none holds it now', async () => {
    const home = await homeWith({ budget: 20 })
    const { boxed, handed } = boxes(false)
    expect(await raiseBudget(home, boxed, TASK, 10)).toEqual({ budgetUsd: 30, running: false })
    expect(handed).toEqual([])
    expect(await written(home)).toBe(30)
  })

  it('leaves the file as it was where the box refused it', async () => {
    const home = await homeWith({})
    const { boxed } = boxes(true, async () => {
      throw new Error('unknown verb budget')
    })
    await expect(raiseBudget(home, boxed, TASK, 10)).rejects.toThrow('unknown verb budget')
    expect(await written(home)).toBeUndefined()
  })

  it('is not there to raise where no box holds an agent to one, nor past what a file may say', async () => {
    const home = await homeWith({ budget: 995 })
    expect(await budgetOf(home, null, TASK)).toBeNull()
    await expect(raiseBudget(home, null, TASK, 10)).rejects.toThrow("only a server's boxes")
    const { boxed, handed } = boxes(true)
    await expect(raiseBudget(home, boxed, TASK, 10)).rejects.toThrow('at most $1000')
    await expect(raiseBudget(home, boxed, 'shop/nobody', 10)).rejects.toThrow(
      'there is no task shop/nobody',
    )
    expect(handed).toEqual([])
    expect(await written(home)).toBe(995)
  })
})
