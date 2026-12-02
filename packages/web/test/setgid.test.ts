import { describe, expect, it } from 'vitest'
import { skipFor } from './setgid.ts'

describe('a test that needs a setgid folder', () => {
  it('is skipped where the machine refuses one, with the reason it gave', () => {
    expect(skipFor('refused', undefined)).toBe('refused')
    // What the checks here set, where nothing set it (`checks/local`).
    expect(skipFor('refused', '')).toBe('refused')
  })

  it('runs where the machine allows one', () => {
    expect(skipFor(null, undefined)).toBeNull()
  })

  it('is never skipped in CI, so one that is refused there fails', () => {
    expect(skipFor('refused', 'true')).toBeNull()
  })
})
