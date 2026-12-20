import { describe, expect, it } from 'vitest'
import { providerName } from '../src/providers.ts'

// One name for a provider wherever it is drawn, and an unknown id unchanged.

describe('a provider as a person calls it', () => {
  it('uses the same display name beside models, spend and a node’s keys', () => {
    expect(providerName('anthropic')).toBe('Anthropic')
    expect(providerName('openrouter')).toBe('OpenRouter')
    expect(providerName('claude-code')).toBe('Claude')
    expect(providerName('openai-codex')).toBe('ChatGPT')
  })

  it('leaves a provider it does not know as it is named', () => {
    expect(providerName('another-plan')).toBe('another-plan')
  })
})
