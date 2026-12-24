import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents } from '../src/boxed.ts'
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
