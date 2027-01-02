import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  type BoxedAgents,
  type BoxedStart,
  PICTURES_NOT_SEEN,
  STARTED_WITHOUT_PICTURES,
} from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'

// A steer to be read now (`steerAgent`'s `now`) reached a boxed agent as a
// plain one: the workbench handed its boxes the words and dropped `now`.

let client: Workbench | null = null
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  client = null
  await journal?.close()
  journal = null
})

describe('a boxed agent’s steer', () => {
  it('hands its boxes `now`, and a plain steer without it', async () => {
    const home = tmp('tade-boxed-steer-')
    writeFileSync(join(home, 'config.yaml'), 'projects: {}\n')
    const steered: unknown[][] = []
    const agents: BoxedAgents = {
      start: async (agent) => ({ node: 'n', box: 'b', lane: `${agent.task}/agent` }),
      stop: async () => true,
      steer: async (...args) => {
        steered.push(args)
      },
    }
    journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
    await client.steerAgent('demo/fix', 'stop that', { now: true })
    await client.steerAgent('demo/fix', 'and then this')
    expect(steered).toEqual([
      ['demo/fix', 'stop that', { now: true }],
      ['demo/fix', 'and then this', {}],
    ])
  })
})

// Steering one with a picture is refused in words; starting one dropped it and said nothing.
describe('a boxed agent started with pictures', () => {
  it('starts, and says to it and to whoever started it that it cannot see them', async () => {
    const repo = mkrepo()
    const home = tmp('tade-boxed-pictures-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
    const starts: BoxedStart[] = []
    const agents: BoxedAgents = {
      start: async (agent) => {
        starts.push(agent)
        return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
      },
      stop: async () => true,
    }
    journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
    const start = async (slug: string, images?: { data: string; mimeType: string }[]) => {
      const made = await client?.createTask({
        project: 'demo',
        slug,
        intent: 'fix the header',
        workspace: 'checkout',
      })
      if (!made) throw new Error('no task was made')
      return client?.startAgent({
        task: made.id as never,
        cwd: made.worktree,
        prompt: 'look at this',
        ...(images ? { images } : {}),
      })
    }
    const shown = await start('shown', [{ data: 'iVBORw0K', mimeType: 'image/png' }])
    expect(starts[0]?.prompt).toBe(`look at this\n\n${PICTURES_NOT_SEEN}`)
    expect(shown?.pictures).toBe(STARTED_WITHOUT_PICTURES)
    const plain = await start('plain')
    expect(starts[1]?.prompt).toBe('look at this')
    expect(plain).not.toHaveProperty('pictures')
  })
})
