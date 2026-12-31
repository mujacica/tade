import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedStart } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { reviewingFrom } from '../src/settling.ts'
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
async function open(opts: {
  boxed: boolean
  workspace?: 'checkout' | 'worktree'
  push?: 'never' | 'branch' | 'branch-and-review'
}) {
  const repo = mkrepo()
  const home = tmp('tade-settling-')
  const workspace = opts.workspace ? `    workspace: ${opts.workspace}\n` : ''
  const push = opts.push ? `    push: ${opts.push}\n` : ''
  writeFileSync(
    join(home, 'config.yaml'),
    `projects:\n  demo:\n    root: ${repo.root}\n${workspace}${push}`,
  )
  const started: BoxedStart[] = []
  const agents: BoxedAgents = {
    start: async (agent) => {
      started.push(agent)
      return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
    },
    stop: async () => true,
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({
    home,
    version: '9.9.9',
    held: { journal, ...(opts.boxed ? { agents } : {}) },
  })
  return { client, home, repo, started }
}

describe('a task that finishes when its review settles', () => {
  // ipax, 14 Dec: every task there finished only when its review was merged,
  // and its agent held one of the two slots until then, so two reviews
  // nobody had merged yet stopped the queue. Its agent opens the review and
  // says it is done; a task may still ask to settle.
  it('is nobody’s default on a server, where a task may still ask for it', async () => {
    const { client, home } = await open({ boxed: true, workspace: 'checkout' })
    expect(client.boxes).toBe(true)
    await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it' })
    await client.createTask({ project: 'demo', slug: 'wait', intent: 'wait', done: 'settled' })
    expect((await readTaskFile(home, 'demo/fix'))?.done).toBeUndefined()
    expect((await readTaskFile(home, 'demo/wait'))?.done).toBe('settled')
    const created = await client.events({ types: ['task_created'], task: 'demo/wait' })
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

  // ipax, 13 Dec: its `tade` project said `push: never`, every task there was
  // made `settled` all the same, and one whose agent finished without calling
  // tade_done waited for a review nobody could open — for ever, on a slot.
  it('is nobody’s default on a server whose project opens no review, and refused there', async () => {
    for (const push of ['never', 'branch'] as const) {
      const { client, home } = await open({ boxed: true, workspace: 'checkout', push })
      await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it' })
      expect((await readTaskFile(home, 'demo/fix'))?.done).toBeUndefined()
      await expect(
        client.createTask({ project: 'demo', slug: 'other', intent: 'x', done: 'settled' }),
      ).rejects.toThrow(
        new RegExp(
          `cannot finish when settled: its agents open no review here \\(push is ${push}\\)`,
        ),
      )
      await client.close()
      await journal?.close()
      journal = null
    }
    client = null
  })

  it('is told to its agent only where it can open a review: elsewhere it is told to say it is done', async () => {
    const instructions = async (push: 'never' | 'branch-and-review') => {
      const { client, home, repo, started } = await open({
        boxed: true,
        workspace: 'checkout',
        push,
      })
      await client.createTask({ project: 'demo', slug: 'fix', intent: 'fix it', done: 'said' })
      // As a task made before its project stopped opening reviews keeps its rule.
      const file = join(home, 'projects', 'demo', 'tasks', 'fix', 'task.yaml')
      writeFileSync(file, readFileSync(file, 'utf8').replace('done: said', 'done: settled'))
      await client.startAgent({
        task: 'demo/fix' as never,
        cwd: repo.root,
        prompt: 'go',
        pastLimit: true,
      })
      const told = await started[0]?.told?.(null)
      await client.close()
      await journal?.close()
      journal = null
      return told?.instructions ?? ''
    }
    const reviews = await instructions('branch-and-review')
    expect(reviews).toContain(
      'This task finishes by itself when the review you open for it is merged or closed.',
    )
    const none = await instructions('never')
    expect(none).not.toContain('finishes by itself when the review')
    expect(none).toContain('call tade_done with one line saying what you did')
  })

  it('lists the unfinished tasks waiting on their review, and nothing else', async () => {
    const { client } = await open({ boxed: true, workspace: 'checkout' })
    await client.createTask({ project: 'demo', slug: 'one', intent: 'one', done: 'settled' })
    await client.createTask({ project: 'demo', slug: 'two', intent: 'two', done: 'settled' })
    await client.createTask({ project: 'demo', slug: 'said', intent: 'x' })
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

describe('the tasks whose review a forge is asked about', () => {
  let seq = 0
  const NOW = Date.parse('2026-12-30T12:00:00Z')
  const line = (type: string, task: string | null, detail = {}, minutesAgo = 60) =>
    ({
      seq: ++seq,
      ts: new Date(NOW - minutesAgo * 60_000).toISOString(),
      type,
      task,
      detail,
    }) as never
  const opened = (task: string | null, input = {}, ago = 60) =>
    line('tool_call', task, { tool: 'review_open', input }, ago)
  const made = (task: string, branch: string, workspace = 'worktree') =>
    line('task_created', task, { branch, workspace })
  const of = (...lines: never[]) => reviewingFrom(lines, 'demo', NOW)

  it('is each that opened one, on its own branch, removed since or not, until it settles', () => {
    const lines = [made('demo/fix', 'fix'), opened('demo/fix'), line('task_removed', 'demo/fix')]
    expect(of(...lines)).toEqual([{ task: 'demo/fix', branch: 'fix' }])
    expect(of(...lines, line('review_settled', 'demo/fix', { state: 'merged' }))).toEqual([])
    expect(of(made('demo/no', 'no'), line('tool_call', 'demo/no', { tool: 'checks_run' }))).toEqual(
      [],
    )
    expect(of(made('other/fix', 'fix'), opened('other/fix'))).toEqual([])
  })

  it('reads the branch it named, and never takes a shared checkout’s for a task’s own', () => {
    expect(of(made('demo/a', 'main', 'checkout'), opened('demo/a'))).toEqual([])
    expect(of(made('demo/a', 'main', 'checkout'), opened('demo/a', { branch: 'a' }))).toEqual([
      { task: 'demo/a', branch: 'a' },
    ])
    expect(of(made('demo/b', 'b'), opened(null, { task: 'demo/b' }))).toHaveLength(1)
  })

  it('stops asking about one opened a month ago', () => {
    expect(of(made('demo/a', 'a'), opened('demo/a', {}, 31 * 24 * 60))).toEqual([])
  })
})
