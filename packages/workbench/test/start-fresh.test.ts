import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedStart } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'

// "Start fresh" on a server: its box stopped — taking the conversation it kept — and started
// again told why, what the task is for and what is on its branch; written down with who asked.
// And a cap raised by a person, written down with who. The boxes are scripted.

let client: Workbench | null = null
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  await journal?.close()
  client = null
  journal = null
})

async function open() {
  const repo = mkrepo()
  const home = tmp('tade-fresh-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  const starts: BoxedStart[] = []
  const stopped: string[] = []
  const raised: Array<[string, number]> = []
  const agents: BoxedAgents = {
    start: async (agent) => {
      starts.push(agent)
      return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
    },
    stop: async (task) => {
      stopped.push(task)
      return true
    },
    holds: async () => true,
    calls: async (task, calls) => void raised.push([task, calls]),
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
  const made = await client.createTask({
    project: 'demo',
    slug: 'search',
    intent: 'add search to Away',
    workspace: 'checkout',
  })
  return { client, repo, made, starts, stopped, raised }
}

describe('starting an agent fresh', () => {
  it('stops it, starts it told why and what it is for, and writes down who asked', async () => {
    const { client, made, starts, stopped } = await open()
    await client.startAgent({ task: made.id as never, cwd: made.worktree, prompt: 'go' })
    await client.startFresh({
      task: made.id,
      cwd: made.worktree,
      why: "its saved conversation can't be resumed (model_error: boom)",
      by: 'tade',
    })
    expect(stopped).toEqual([made.id])
    const told = starts.at(-1)?.prompt ?? ''
    expect(told).toContain("its saved conversation can't be resumed (model_error: boom)")
    expect(told).toContain('add search to Away')
    expect(told).toContain('Do not start the task over.')
    const [line] = await client.events({ types: ['conversation_unresumable'], task: made.id })
    expect(line?.detail).toMatchObject({ fresh: 'offered', by: 'tade' })
  })

  it('tells it what is committed on its branch past its base', async () => {
    const { client, repo, made, starts } = await open()
    writeFileSync(join(made.worktree, 'search.ts'), 'export {}\n')
    runGit(repo.root, 'add', 'search.ts')
    runGit(repo.root, 'commit', '-m', 'Away search page')
    await client.startFresh({ task: made.id, cwd: made.worktree, why: 'x', by: 'you' }, 'started')
    expect(starts.at(-1)?.prompt).toMatch(/- [0-9a-f]+ Away search page/)
  })
})

describe('raising a task’s call cap', () => {
  it('hands its box the new cap and writes down who asked', async () => {
    const { client, made, raised } = await open()
    const answer = await client.raiseCalls(made.id, 'you')
    expect(answer).toEqual({ calls: 800, running: true })
    expect(raised).toEqual([[made.id, 800]])
    const [line] = await client.events({ types: ['calls_raised'], task: made.id })
    expect(line?.detail).toEqual({ calls: 800, by: 'you', running: true })
  })
})
