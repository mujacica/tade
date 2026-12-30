import { ConfigSchema, TADE, type TaskId } from '@tade/core'
import { reportLeftovers, type Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { App } from '../../src/app.ts'
import type { AppState } from '../../src/model.ts'
import { talkingWith, talkOf } from '../../src/talks.ts'
import type { Agents } from '../../src/wire/agents.ts'
import { Batches } from '../../src/wire/batches.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { type Repo, SPAWNING_MS, until, windowUnderTest } from './harness.ts'

// A line Tade says about a company's work is in that company's conversation, whichever is in
// front: through the whole window, with Tade's in front and the work Northwind's.

const T = 'app/refunds'

describe('a line about a company’s work, with Tade’s conversation in front', () => {
  let client: Workbench
  let repo: Repo
  const { start } = windowUnderTest((wired) => {
    client = wired.client
    repo = wired.repo
  })

  const opened = async (agents: object = {}) => {
    const window = await start({
      config: ConfigSchema.parse({
        agents,
        orchestrator: { per_company: true },
        groups: { northwind: { title: 'Northwind', company: true } },
        projects: { app: { root: repo.root, group: 'northwind' } },
      }),
    })
    const { wire } = window as unknown as { wire: Wiring }
    wire.put({ ...talkingWith(wire.state, TADE), focused: 'app/search' } as AppState)
    const said = (id: string) => JSON.stringify(talkOf(wire.state, id).transcript.entries)
    /** In Northwind's, and nowhere in Tade's. */
    const theirs = async (line: string) => {
      await until(`"${line}" in Northwind's`, () => said('northwind').includes(line), SPAWNING_MS)
      expect(wire.state.talking).toBe(TADE)
      expect(said(TADE)).not.toContain(line)
    }
    return { window, wire, theirs }
  }

  const agentsOf = (window: App) => (window as unknown as { agents: Agents }).agents

  const working = async () => {
    const cwd = `${repo.root}/../worktrees/app-refunds`
    await client.startAgent({ task: T as TaskId, cwd, prompt: '' })
    await until(
      'its lane',
      () => client.lanes().some((lane) => String(lane.id) === `${T}/agent` && lane.alive),
      SPAWNING_MS,
    )
  }

  it('is there for what was decided about its leftovers', async () => {
    const { window, theirs } = await opened()
    const item = { title: 'rounds down', where: 'a.ts:1', why: 'not asked', sure: 'certain' }
    await reportLeftovers(client, { run: 'r1', task: T, input: { items: [item] } })
    await window.queueTools().leftovers({ task: T, because: 'the quokka can wait' })
    await theirs('decided — the quokka can wait')
  })

  it('is there for an agent stopped and removed from a device', async () => {
    const { window, theirs } = await opened()
    await working()
    await agentsOf(window).stopExactly(T, 'device abc')
    await theirs(`${T} stopped by device abc`)
    await agentsOf(window).removeExactly(T, 'device abc')
    await theirs(`device abc removed ${T}`)
  })

  it('is there for one that closed by itself when done', async () => {
    const { window, theirs } = await opened({ close_when_done: true })
    window.attachThinker({ ask: async () => 'ok', tell: async () => {} }, 'northwind')
    await working()
    await client.log.append({ type: 'turn_started', task: T, detail: {} })
    await client.log.append({ type: 'task_done', task: T, detail: { by: 'agent', summary: 'ok' } })
    await client.log.append({ type: 'turn_done', task: T, detail: { status: 'ok' } })
    await theirs(`Closed the agent on ${T}`)
  })

  it('is there for proposed work, decided', async () => {
    const { window, theirs } = await opened()
    const soon = new Date(Date.now() + 500).toISOString()
    await window.queueTools().schedule({
      name: 'Release notes',
      project: 'app',
      said: 'draft the release notes in a moment',
      when: { at: soon },
      agent: 'Draft them.',
    })
    const fired = async () => (await client.events({ types: ['schedule_fired'] }))[0]?.task
    await until('it ran', async () => Boolean(await fired()), SPAWNING_MS)
    const task = (await fired()) ?? ''
    // Nobody runs Northwind's here, so that it waits is trouble said in its own conversation.
    await theirs(`${task} waits parked`)
    await window.queueTools().decide({ task, decision: 'leave', because: 'the axolotl is asleep' })
    await theirs('the axolotl is asleep')
  })

  it('is there for a schedule that came due and could not be told', async () => {
    const { window, theirs } = await opened()
    window.attachThinker(
      {
        ask: async () => 'ok',
        tell: async () => {
          throw new Error('the wombat is out')
        },
      },
      'northwind',
    )
    await window.queueTools().schedule({
      name: 'Weekly look',
      project: 'app',
      said: 'look at the refunds in a moment',
      when: { at: new Date(Date.now() + 500).toISOString() },
      ask: 'Look at the refunds.',
    })
    await theirs('came due (the wombat is out)')
  })

  it('is there for a batch that could not run', async () => {
    const { wire, theirs } = await opened()
    const batches = new Batches(wire, () => {
      throw new Error('nobody is told')
    })
    ;(batches as unknown as { sayOnce(project: string, why: string): void }).sayOnce(
      'app',
      'no pangolin installed',
    )
    await theirs('no pangolin installed')
  })
})
