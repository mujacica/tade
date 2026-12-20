import { describe, expect, it } from 'vitest'
import { keyVariables } from '../src/pi-models.ts'

// Which variable pays for a provider, by name: what the model list says beside
// a key read from the environment. Never the value.

describe('the variables keys are read from', () => {
  it('names the variable that is set, and nothing of what it holds', () => {
    const named = keyVariables({
      MISTRAL_API_KEY: 'sk-secret',
      ANTHROPIC_API_KEY: 'sk-other',
      OPENROUTER_API_KEY: '',
    })
    expect(named).toEqual({ mistral: 'MISTRAL_API_KEY', anthropic: 'ANTHROPIC_API_KEY' })
    expect(JSON.stringify(named)).not.toContain('sk-')
  })

  it('names the first a provider is read from, where more than one is set', () => {
    expect(keyVariables({ ANTHROPIC_OAUTH_TOKEN: 't', ANTHROPIC_API_KEY: 'k' }).anthropic).toBe(
      'ANTHROPIC_OAUTH_TOKEN',
    )
  })
})
