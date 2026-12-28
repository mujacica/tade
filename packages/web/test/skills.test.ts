import { describe, expect, it } from 'vitest'
import type { WebAsking } from '../src/asking.ts'
import { reachFor } from '../src/reach.ts'
import type { WebReading } from '../src/reading.ts'
import { type SkillsOut, skillsHere, threadSkillsHere, type WebSkills } from '../src/skills.ts'

// What a page is answered when it asks what a message may call by name.

const reach = reachFor('00112233445566aa')
const asking = {} as WebAsking
const reading = (here: boolean) => () => ({ agent: () => ({ here }) }) as unknown as WebReading
const listed = (name: string): SkillsOut => ({
  skills: [{ word: name, name, about: '', from: 'harbor', off: null }],
  commands: [],
  why: null,
})

function skills() {
  const asked: (string | null)[] = []
  const half: WebSkills = {
    agent: async (task) => {
      asked.push(task)
      return listed('agent-skill')
    },
    talk: async (whose) => {
      asked.push(whose ?? null)
      return listed(whose ? `${whose}-skill` : 'talk-skill')
    },
  }
  return { asked, half }
}

describe('the skills a page is listed', () => {
  it('are the asked conversation’s own', async () => {
    const { asked, half } = skills()
    const opts = { readingFor: reading(true), skills: half, asking }
    expect((await skillsHere('harbor/berths', reach, opts)).skills[0]?.word).toBe('agent-skill')
    expect((await skillsHere(null, reach, opts)).skills[0]?.word).toBe('talk-skill')
    expect(asked).toEqual(['harbor/berths', null])
  })

  it('are the chosen orchestrator’s where there are several', async () => {
    const { asked, half } = skills()
    const opts = { readingFor: reading(true), skills: half, asking }
    const got = await skillsHere(null, { ...reach, talk: 'northwind' }, opts)
    expect(got.skills[0]?.word).toBe('northwind-skill')
    expect(asked).toEqual(['northwind'])
  })

  it('are none for a task this device does not read, and the window is not asked', async () => {
    const { asked, half } = skills()
    const got = await skillsHere('harbor/other', reach, {
      readingFor: reading(false),
      skills: half,
    })
    expect(got).toEqual({ skills: [], commands: [], why: null })
    expect(asked).toEqual([])
  })

  it('say why there are none where Tade cannot be talked to, or the window lists none', async () => {
    const { asked, half } = skills()
    const off = await skillsHere(null, reach, { readingFor: reading(true), skills: half })
    expect(off.why).toContain('lists no skills')
    expect(asked).toEqual([])
    const none = await skillsHere('harbor/berths', reach, { readingFor: reading(true) })
    expect(none.why).toContain('lists no skills')
  })
})

describe('the skills listed in a thread', () => {
  it('are whoever its lines go to, asked of the window by the thread', async () => {
    const asked: string[] = []
    const half: WebSkills = {
      ...skills().half,
      thread: async (thread) => {
        asked.push(thread)
        return listed('thread-skill')
      },
    }
    const got = await threadSkillsHere('topic:k7f2', { skills: half })
    expect(got.skills[0]?.word).toBe('thread-skill')
    expect(asked).toEqual(['topic:k7f2'])
  })

  it('are none for what is no thread, and say why where the window lists none in one', async () => {
    const { half } = skills()
    expect(await threadSkillsHere(null, { skills: half })).toEqual({
      skills: [],
      commands: [],
      why: null,
    })
    expect((await threadSkillsHere('nonsense', { skills: half })).skills).toEqual([])
    expect((await threadSkillsHere('topic:k7f2', { skills: half })).why).toContain(
      'no skills in a thread',
    )
  })
})
