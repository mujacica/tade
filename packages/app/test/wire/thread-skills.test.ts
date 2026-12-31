import type { Invocable, SkillsHere } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import {
  type ThreadSkillsDeps,
  threadSkillFor,
  threadSkills,
} from '../../src/wire/thread-skills.ts'

// Whose skills a line typed in a thread may call (`thread-skills.ts`): those of whoever
// `ThreadTalk.typed` hands it to — a task's agent, a topic's own agent, else its orchestrator.

const one = (word: string): Invocable => ({
  word,
  name: word,
  folder: word,
  about: '',
  path: `/nowhere/${word}/SKILL.md`,
  from: 'project',
  cwd: '/nowhere',
  whose: 'harbor',
  off: null,
})
const here = (word: string): SkillsHere => ({ skills: [one(word)], why: null })

function deps(answers: Readonly<Record<string, string>> = {}) {
  const asked: string[] = []
  const of: ThreadSkillsDeps = {
    agent: async (task) => {
      asked.push(`agent ${task}`)
      return here('agent-skill')
    },
    asks: async () => ['@tade'],
    agentIn: async (thread) => answers[thread] ?? null,
    talk: async (thread) => {
      asked.push(`talk ${thread}`)
      return here('talk-skill')
    },
  }
  return { asked, of }
}

describe('the skills a thread’s line may call', () => {
  it('are the agent’s it is of — a task’s, its own — else its orchestrator’s', async () => {
    const { asked, of } = deps({
      'task:harbor/berths': 'harbor/berths',
      'topic:k7f2': 'here/k7f2',
      'topic:asked': 'harbor/tides',
    })
    await threadSkills('task:harbor/berths', of)
    await threadSkills('topic:k7f2', of)
    await threadSkills('topic:asked', of)
    await threadSkills('topic:quiet', of)
    await threadSkills('channel:general', of)
    expect(asked).toEqual([
      'agent harbor/berths',
      'agent here/k7f2',
      'agent harbor/tides',
      'talk topic:quiet',
      'talk channel:general',
    ])
  })

  it('are looked up again at the act: a line that calls none goes as words, unasked', async () => {
    const { asked, of } = deps()
    expect(await threadSkillFor('topic:quiet', 'just words', of)).toEqual({})
    expect(asked).toEqual([])
    expect(await threadSkillFor('topic:quiet', '/nothing-like-it', of)).toEqual({})
    // A skill whose file is gone is refused in words, and nothing is sent.
    const went = await threadSkillFor('topic:quiet', '/talk-skill now', of)
    expect(went).toEqual({
      refused: '/talk-skill cannot be used: its file could not be read. Nothing was sent.',
    })
  })
})
