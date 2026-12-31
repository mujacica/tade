import { ConfigSchema, TADE } from '@tade/core'
import type { SkillsHere } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Thinker, Wiring } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'
import { talkSkills } from '../../src/wire/web-asking.ts'
import { skillFor } from '../../src/wire/web-skills.ts'

// `/` in an orchestrator's box (30 Dec: "it should know all skills from all projects under it"):
// what it may be asked for by name is listed before anything was said to it, and listing it starts
// nothing — a company's runs only from the first thing it is told.

const CONFIG = ConfigSchema.parse({
  projects: {
    shop: { root: '/r/shop', group: 'acme' },
    till: { root: '/r/till', group: 'acme' },
    diary: { root: '/r/diary' },
  },
  groups: { acme: { company: true } },
  orchestrator: { per_company: true },
})

const listed = (word: string): SkillsHere => ({
  skills: [
    {
      name: word,
      folder: word,
      about: '',
      path: `/nowhere/${word}/SKILL.md`,
      from: 'project',
      cwd: '/r/shop',
      off: 'only listed here',
      word,
      whose: 'shop',
    },
  ],
  why: null,
})

function one(id: string, before?: Wiring['opts']['skillsBefore']) {
  let needed = 0
  const wire = {
    opts: {
      config: CONFIG,
      client: { scope: null, recallAll: () => [] },
      ...(before ? { skillsBefore: before } : {}),
    },
    state: initialState(),
    put: () => {},
    now: () => 0,
    draw: () => {},
  } as unknown as Wiring
  const deps = {
    id,
    need: async () => {
      needed++
    },
    anchored: (next: unknown) => next,
  } as unknown as OrchestratorDeps
  return { it: new Orchestrator(wire, deps), needed: () => needed }
}

describe('an orchestrator’s skills', () => {
  it('are listed before it has started, of every project it hears of and no other, starting nothing', async () => {
    const asked: [string, unknown][] = []
    const { it: acme, needed } = one('acme', async (id, projects) => {
      asked.push([id, projects])
      return listed('deploy')
    })
    const here = await talkSkills(acme)
    expect(here.skills.map((each) => each.word)).toEqual(['deploy'])
    expect(asked).toEqual([['acme', { shop: '/r/shop', till: '/r/till' }]])
    expect(needed()).toBe(0)
  })

  it('are its own once it runs, asked of the same projects', async () => {
    const { it: acme } = one('acme', async () => {
      throw new Error('asked of one that is running')
    })
    const asked: unknown[] = []
    acme.attach({
      ask: async () => '',
      skills: async (projects: unknown) => {
        asked.push(projects)
        return listed('deploy')
      },
    } as unknown as Thinker)
    expect((await acme.skills([])).skills).toHaveLength(1)
    expect(asked).toEqual([{ shop: '/r/shop', till: '/r/till' }])
  })

  it('say why there are none in true words, never that it is starting', async () => {
    const why = 'acme’s orchestrator has no account to run on yet'
    const { it: acme } = one('acme', async () => ({ skills: [], why }))
    expect(await acme.skills([])).toEqual({ skills: [], why })
    const { it: bare } = one(TADE)
    expect((await bare.skills([])).why).toBe('the orchestrator is not running')
  })

  it('are looked up for the very first message, so a skill it calls is never sent as plain words', async () => {
    const { it: acme } = one('acme', async () => listed('deploy'))
    expect(await skillFor('/deploy the shop', () => talkSkills(acme))).toEqual({
      refused: '/deploy cannot be used: only listed here. Nothing was sent.',
    })
  })
})
