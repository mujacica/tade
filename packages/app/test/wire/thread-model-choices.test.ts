import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { modelChoices } from '../../src/wire/thread-more.ts'

// What a thread's model chip offers: the three sizes and the routes, then every
// model the account says it has — not only the three — each with the levels it
// can be told to think at.

const config = ConfigSchema.parse({
  workers: { sizes: { medium: { model: 'claude-code/claude-sonnet-5' } } },
})
const offered = [
  { id: 'claude-code/claude-opus-5-5', name: 'Opus 5.5', thinkingLevels: ['low', 'high'] as const },
  { id: 'claude-code/claude-haiku-5', name: 'Haiku 5' },
  { id: 'claude-code/claude-opus-5-5', name: 'Opus 5.5 again' },
]

describe('a thread’s model chip', () => {
  it('offers every model of the account after the sizes, each once', () => {
    const choices = modelChoices(config, () => ['off', 'medium'], undefined, offered)
    expect(choices.map((one) => one.value)).toEqual([
      'small',
      'medium',
      'large',
      'claude-code/claude-opus-5-5',
      'claude-code/claude-haiku-5',
    ])
    const opus = choices.find((one) => one.value === 'claude-code/claude-opus-5-5')
    expect(opus).toMatchObject({ label: 'Opus 5.5', size: null })
    // The levels the account says that model takes, else what its harness can be told.
    expect(opus?.thinking).toEqual(['low', 'high'])
    expect(choices.find((one) => one.value.endsWith('haiku-5'))?.thinking).toEqual([
      'off',
      'medium',
    ])
  })

  it('is the sizes and routes alone where the account’s list was never read', () => {
    expect(modelChoices(config, () => []).map((one) => one.value)).toEqual([
      'small',
      'medium',
      'large',
    ])
  })

  it('stays within what a device is sent', () => {
    const many = Array.from({ length: 60 }, (_, at) => ({ id: `p/m-${at}`, name: `M ${at}` }))
    expect(modelChoices(config, () => [], undefined, many)).toHaveLength(40)
  })
})
