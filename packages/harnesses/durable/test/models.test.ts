import { describe, expect, it } from 'vitest'
import {
  CLAUDE_CODE,
  FAMILIES,
  fallbackFor,
  fallbackWords,
  type Offered,
  OPENAI_CODEX,
  refOf,
  resolveSaid,
  wanted,
} from '../src/models.ts'

// Which model a durable agent runs on: a family or a model, and where it goes when its sign-in is
// missing — Ultimate's rules, without a model or a sign-in anywhere near.

const OFFERED: Offered[] = [
  { provider: CLAUDE_CODE, id: 'claude-opus-5-5', name: 'Claude Opus 5.5 on a Claude Code plan' },
  { provider: CLAUDE_CODE, id: 'claude-sonnet-5', name: 'Claude Sonnet 5 on a Claude Code plan' },
  { provider: 'anthropic', id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { provider: OPENAI_CODEX, id: 'gpt-6-astra', name: 'GPT-6 Astra on a ChatGPT plan' },
]

describe('a model said the way people say it', () => {
  it('is a family when it names one, whatever its case', () => {
    expect(resolveSaid('Review', OFFERED)).toEqual({ ok: true, provider: 'family', id: 'review' })
    expect(resolveSaid('family/fast', OFFERED)).toEqual({
      ok: true,
      provider: 'family',
      id: 'fast',
    })
  })

  it('is the model it names in full', () => {
    expect(resolveSaid('openai-codex/gpt-6-astra', OFFERED)).toEqual({
      ok: true,
      provider: OPENAI_CODEX,
      id: 'gpt-6-astra',
    })
  })

  it('prefers a plan to a key for the same model', () => {
    expect(resolveSaid('opus 5.5', OFFERED)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
  })

  it('asks which when it could be more than one', () => {
    const found = resolveSaid('claude', OFFERED)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.reason).toContain('which')
  })

  it('says what it runs when it is none of them', () => {
    const found = resolveSaid('surely-not-a-model', OFFERED)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.reason).toContain('family')
  })

  it('refuses a full name nobody offers here, once something is offered', () => {
    expect(resolveSaid('openai-codex/gpt-1', OFFERED).ok).toBe(false)
  })
})

describe('what a launch asks for', () => {
  it('is the default family when nothing was chosen', () => {
    const chosen = wanted(undefined, undefined)
    expect(chosen.family).toBe('default')
    expect(chosen.model).toEqual(refOf(FAMILIES.default?.model))
    expect(chosen.thinking).toBe(FAMILIES.default?.thinking)
  })

  it('is a family’s model, with the thinking that was asked for over the family’s', () => {
    const chosen = wanted({ provider: 'family', id: 'review' }, 'low')
    expect(chosen.model).toEqual(refOf(FAMILIES.review?.model))
    expect(chosen.thinking).toBe('low')
  })

  it('is the model named, outright', () => {
    expect(wanted({ provider: OPENAI_CODEX, id: 'gpt-6-astra' }, undefined)).toEqual({
      model: { provider: OPENAI_CODEX, modelId: 'gpt-6-astra' },
      thinking: null,
      family: null,
    })
  })
})

describe('falling back from a model with no sign-in', () => {
  const opus = { provider: CLAUDE_CODE, modelId: 'claude-opus-5-5' }

  it('stays where it is when its sign-in is there', () => {
    expect(fallbackFor(opus, { models: [opus] })).toBeNull()
  })

  it('says nothing while nothing is known about what is signed in', () => {
    expect(fallbackFor(opus, { models: [] })).toBeNull()
  })

  it('goes to the same model on another plan before anything else', () => {
    const other = { provider: 'another-plan', modelId: 'claude-opus-5-5' }
    const codex = { provider: OPENAI_CODEX, modelId: 'claude-opus-5-5' }
    expect(fallbackFor(opus, { models: [other, codex] })).toMatchObject({
      to: codex,
      reason: 'same',
    })
  })

  it('never moves a plan onto a key that bills per token', () => {
    const key = { provider: 'anthropic', modelId: 'claude-opus-5-5' }
    const fell = fallbackFor(opus, { models: [key] })
    expect(fell).toMatchObject({ to: null, reason: 'none' })
    if (fell) expect(fallbackWords(fell)).toContain('sign in to claude-code')
  })

  it('goes to the default family when the same model is nowhere', () => {
    const codex = { provider: OPENAI_CODEX, modelId: 'gpt-6-astra' }
    const fell = fallbackFor(codex, { models: [opus] })
    expect(fell).toMatchObject({ to: opus, reason: 'default' })
    if (fell) expect(fallbackWords(fell)).toContain('now runs on claude-code/claude-opus-5-5')
  })
})
