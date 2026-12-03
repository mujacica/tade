import { describe, expect, it } from 'vitest'
import { RunsAsked } from '../../src/wire/runs-asked.ts'

describe('a run asked for from a page', () => {
  it('says what it waits for, then nothing once it has a record of its own', () => {
    const asked = new RunsAsked(() => 0)
    expect(asked.at('r')).toEqual({ waiting: '', trouble: '' })
    asked.waits('r', 'waiting for the machine')
    expect(asked.going('r')).toBe(true)
    expect(asked.going('other')).toBe(false)
    asked.ended('r')
    expect(asked.going('r')).toBe(false)
    expect(asked.at('r')).toEqual({ waiting: '', trouble: '' })
  })

  it('says why one did not happen for a while, and not for ever', () => {
    let now = 0
    const asked = new RunsAsked(() => now)
    asked.waits('r', 'starting')
    asked.ended('r', 'busy')
    expect(asked.at('r')).toEqual({ waiting: '', trouble: 'busy' })
    now = 31 * 60_000
    expect(asked.at('r').trouble).toBe('')
  })
})
