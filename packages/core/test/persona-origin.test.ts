import { describe, expect, it } from 'vitest'
import { composeAgentPrompt } from '../src/compose.ts'
import { personaByOrigin, personaSnapshot } from '../src/persona-origin.ts'
import { PERSONA_RULE, parsePersona } from '../src/personas.ts'
import { BUILT_IN_PERSONAS } from '../src/templates-builtin.ts'

// Where a task came from picks how its agent is told to work: by rule, and
// only where the origin says something a persona could add.

describe('a persona by where the work came from', () => {
  it('follows up another agent’s leftover, researches anything that ends in a document', () => {
    expect(personaByOrigin({ by: 'agent:shop/refunds' })?.name).toBe('follow-up')
    expect(personaByOrigin({ by: 'orchestrator', produces: 'audit.md' })?.name).toBe('researcher')
    expect(personaByOrigin({ by: 'orchestrator', kind: 'research' })?.name).toBe('researcher')
    expect(personaByOrigin({ by: 'orchestrator', kind: 'investigate' })?.name).toBe('researcher')
    // A leftover that ends in a document is research first.
    expect(personaByOrigin({ by: 'agent:shop/a', produces: 'why.md' })?.name).toBe('researcher')
  })

  it('implements what a schedule, a watch or an outside request found', () => {
    for (const by of ['schedule:new-sentry-errors', 'extension:checks', 'intake:github']) {
      expect(personaByOrigin({ by })?.name, by).toBe('implementer')
    }
  })

  it('leaves the orchestrator’s own one-off change and your own task as they were', () => {
    expect(personaByOrigin({ by: 'orchestrator' })).toBeNull()
    expect(personaByOrigin({ by: 'orchestrator', kind: 'change' })).toBeNull()
    expect(personaByOrigin({})).toBeNull()
    expect(personaByOrigin({ by: 'you' })).toBeNull()
  })

  it('only ever names a persona Tade ships, so a task is never made with a name nobody has', () => {
    const names = new Set(Object.keys(BUILT_IN_PERSONAS))
    for (const origin of [{ by: 'agent:x/y' }, { produces: 'a.md' }, { by: 'schedule:s' }]) {
      const chosen = personaByOrigin(origin)
      expect(chosen && names.has(chosen.name), JSON.stringify(origin)).toBe(true)
    }
  })

  it('keeps the words as they were and why, and nothing that changes how the task finishes', () => {
    const read = parsePersona('follow-up', BUILT_IN_PERSONAS['follow-up'] ?? '')
    if (!read.ok) throw new Error(read.problems.join('; '))
    const kept = personaSnapshot(read.persona, 'another agent reported it and did not fix it')
    expect(Object.keys(kept).sort()).toEqual(['name', 'prompt', 'title', 'why'])
    expect(kept.prompt).toMatch(/First find out whether it is real/)
  })
})

describe('what an agent told as a persona hears', () => {
  const base = {
    task: 'shop/refunds',
    project: 'shop',
    worktree: '/src/shop',
    root: '/src/shop',
    intent: 'retry refunds once',
    branch: 'main',
    context: null,
  }

  it('is the persona’s words and why it was chosen, before the person’s own rules', () => {
    const told = composeAgentPrompt({
      ...base,
      instructions: 'Commit only.',
      persona: {
        title: 'Follow-up',
        prompt: 'First find out whether it is real.',
        why: 'another agent reported it and did not fix it',
      },
    })
    expect(told).toContain(
      'You work as Follow-up here, because another agent reported it and did not fix it:\nFirst find out whether it is real.',
    )
    expect(told.indexOf('You work as Follow-up')).toBeLessThan(
      told.indexOf('The person’s own rules for every agent'),
    )
  })

  it('says nothing of a persona where there is none', () => {
    expect(composeAgentPrompt(base)).not.toContain('You work as')
  })

  it('tells and never allows: the rule is the same sentence', () => {
    expect(PERSONA_RULE).toMatch(/never say what an agent is allowed/)
  })
})
