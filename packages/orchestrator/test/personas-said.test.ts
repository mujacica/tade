import { describe, expect, it } from 'vitest'
import { personasSaid } from '../src/told.ts'
import { personaTools } from '../src/tools-personas.ts'

// What the orchestrator is told about personas at a start: counts and what it
// may do, and nothing at all when no persona's briefs keep being rewritten.

describe('personas in the briefing', () => {
  it('says nothing when there is nothing to say', () => {
    expect(personasSaid([])).toBeNull()
  })

  it('names each with its counts, and that deciding one is its own', () => {
    const said = personasSaid(['follow-up: 30 of its 120 tasks had their prompt retold'])
    expect(said).toContain('- follow-up: 30 of its 120 tasks had their prompt retold')
    expect(said).toContain('tade_persona_propose')
    expect(said).toContain('decide it yourself with tade_persona_decide')
  })

  it('offers three tools, each saying a persona tells and never allows', async () => {
    const asked: [string, Record<string, unknown>][] = []
    const tools = personaTools(async (method, params) => {
      asked.push([method, params])
      return 'ok'
    })
    expect(tools.map((one) => one.name)).toEqual([
      'tade_personas',
      'tade_persona_propose',
      'tade_persona_decide',
    ])
    expect(tools[1]?.description).toMatch(/never what it may do/)
    await tools[2]?.run({ name: 'a', decision: 'use', because: 'b' }, 'call-1', {} as never)
    expect(asked).toEqual([['persona/decide', { name: 'a', decision: 'use', because: 'b' }]])
  })
})
