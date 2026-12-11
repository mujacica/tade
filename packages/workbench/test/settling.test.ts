import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { readTaskFile } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'

// The `settled` done rule's half in the workbench (design §8.3): on a server a
// task finishes when the review it opened is merged or closed unless it was
// made with another rule, the tasks waiting on that are what a forge is asked
// about, and what the forge said is written down once. The boxes are scripted.

let client: Workbench | null = null
/** Held by the test, as a server holds it: the workbench leaves a held journal open, so this closes it. */
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  client = null
  await journal?.close()
  journal = null
})

/** A workbench over one project `demo`, its agents in boxes or not. */
async function open(opts: { boxed: boolean; workspace?: 'checkout' | 'worktree' }) {
  const repo = mkrepo()
  const home = tmp('tade-settling-')
  const workspace = opts.workspace ? `    workspace: ${opts.workspace}\n` : ''
  writeFileSync(
    join(home, 'config.yaml'),
    `projects:\n  demo:\n    root: ${repo.root}\n${workspace}`,
  )
  const agents: BoxedAgents = {
    start: async (agent) => ({ node: 'n', box: 'b', lane: `${agent.task}/agent` }),
    stop: async () => true,
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({
    home,
    version: '9.9.9',
    held: { journal, ...(opts.boxed ? { agents } : {}) },
  })
  return { client, home }
}

describe('a task that finishes when its review settles', () => {
  it('is what a task on a server finishes on unless it was made with another rule', async () => {
    const { client, home } = await open({ boxed: true, workspace: 'checkout' })
    expect(client.boxes).toBe(true)
    await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it' })
    await client.createTask({ project: 'demo', slug: 'ask', intent: 'ask', done: 'said' })
    expect((await readTaskFile(home, 'demo/fix'))?.done).toBe('settled')
    expect((await readTaskFile(home, 'demo/ask'))?.done).toBe('said')
    const created = await client.events({ types: ['task_created'], task: 'demo/fix' })
    expect(created[0]?.detail.done).toBe('settled')
  })

  it('is nobody’s default off a server, and refused where agents share a checkout', async () => {
    const { client, home } = await open({ boxed: false, workspace: 'checkout' })
    expect(client.boxes).toBe(false)
    await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it' })
    expect((await readTaskFile(home, 'demo/fix'))?.done).toBeUndefined()
    await expect(
      client.createTask({ project: 'demo', slug: 'other', intent: 'x', done: 'settled' }),
    ).rejects.toThrow(/cannot finish when settled/)
  })

  it('lists the unfinished tasks waiting on their review, and nothing else', async () => {
    const { client } = await open({ boxed: true, workspace: 'checkout' })
    await client.createTask({ project: 'demo', slug: 'one', intent: 'one' })
    await client.createTask({ project: 'demo', slug: 'two', intent: 'two' })
    await client.createTask({ project: 'demo', slug: 'said', intent: 'x', done: 'said' })
    expect(await client.settling('demo')).toEqual(['demo/one', 'demo/two'])
    await client.markDone('demo/one', { by: 'orchestrator', summary: 'opened #12' })
    expect(await client.settling('demo')).toEqual(['demo/two'])
    expect(await client.settling('nowhere')).toEqual([])
  })

  it('writes a review settling down once, and again only when it settled differently', async () => {
    const { client } = await open({ boxed: true })
    await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it' })
    const closed = { state: 'closed' as const, url: 'https://github.com/acme/api/pull/12' }
    expect(await client.reviewSettled('demo/fix', { ...closed, number: 12 })).toBe(true)
    // The next look finds the same closed review: not news.
    expect(await client.reviewSettled('demo/fix', closed)).toBe(false)
    expect(await client.reviewSettled('demo/fix', { ...closed, state: 'merged' })).toBe(true)
    const lines = await client.events({ types: ['review_settled'], task: 'demo/fix' })
    expect(lines.map((one) => one.detail)).toEqual([
      { state: 'closed', url: closed.url, number: 12 },
      { state: 'merged', url: closed.url },
    ])
  })
})
