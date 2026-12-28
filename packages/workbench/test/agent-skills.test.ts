import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type SkillSaid, WorkerRefusedError, type WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// The skills a task's agent may be asked for by name, and one going to it with the words.

const SKILL: SkillSaid = { name: 'deploy', path: '/s/deploy/SKILL.md', text: 'Run it.' }

/** A harness that finds one skill in whatever folder it is asked about, in a lane that stays up. */
class SkilledAdapter extends FakeAdapter {
  readonly asked: (readonly string[])[] = []
  readonly carried: (SkillSaid | undefined)[] = []
  override launchSpec(spec: WorkerSpec) {
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }
  async skills(_run: string, cwds: readonly string[]) {
    this.asked.push(cwds)
    return cwds.map((cwd) => ({
      name: 'deploy',
      folder: 'deploy',
      about: 'Does it.',
      path: join(cwd, '.claude/skills/deploy/SKILL.md'),
      from: 'project' as const,
      cwd,
      off: null,
    }))
  }
  override async steer(run: string, message: string, opts?: { now?: boolean; skill?: SkillSaid }) {
    this.carried.push(opts?.skill)
    await super.steer(run, message, opts)
  }
}

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const one of closing.splice(0).reverse()) await one()
})

describe('an agent’s skills', () => {
  it('are asked for the folder it works in alone, and go to it beside the words', async () => {
    const [repo, other] = [mkrepo(), mkrepo()]
    const home = tmp('tade-agent-skills-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  harbor:\n    root: ${repo.root}\n  tides:\n    root: ${other.root}\n`,
    )
    const adapter = new SkilledAdapter()
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-agent-skills-own-'),
      harnesses: { durable: () => adapter },
    })
    closing.push(() => client.close())
    const task = await client.createTask({ project: 'harbor', slug: 'berths', intent: 'do it' })
    expect(await client.agentSkills(task.id)).toEqual({
      skills: [],
      why: 'no agent has worked on this yet',
    })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'do it' })
    closing.push(() => client.stopAgent(task.id).catch(() => {}))
    const { skills } = await client.agentSkills(task.id)
    expect(adapter.asked).toEqual([[task.worktree]])
    expect(skills).toMatchObject([{ word: 'deploy', whose: 'harbor', off: null }])
    await client.steerAgent(task.id, '/deploy it', { skill: SKILL })
    expect(adapter.carried).toEqual([SKILL])
    // Written down as it was said, never with the file.
    const lines = await client.events({ types: ['message_sent'], task: task.id })
    expect(lines.at(-1)?.detail.said).toBe('/deploy it')
  })

  it('are not offered in a box, and one is refused rather than dropped', async () => {
    const home = tmp('tade-agent-skills-boxed-')
    writeFileSync(join(home, 'config.yaml'), 'projects: {}\n')
    const steered: string[] = []
    const agents: BoxedAgents = {
      start: async (agent) => ({ node: 'n', box: 'b', lane: `${agent.task}/agent` }),
      stop: async () => true,
      steer: async (_task, words) => void steered.push(words),
    }
    const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    closing.push(() => journal.close())
    const client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
    closing.push(() => client.close())
    const { skills, why } = await client.agentSkills('harbor/berths')
    expect(skills).toEqual([])
    expect(why).toContain('works in a box')
    await expect(
      client.steerAgent('harbor/berths', '/deploy', { skill: SKILL }),
    ).rejects.toBeInstanceOf(WorkerRefusedError)
    expect(steered).toEqual([])
  })
})
