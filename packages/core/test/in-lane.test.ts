import { describe, expect, it } from 'vitest'
import { inLaneReason } from '../src/in-lane.ts'

describe('what is up in a lane', () => {
  it('makes a question asked of you, and a yes/no a permission', () => {
    expect(inLaneReason({ kind: 'question', says: 'Which colour?' })).toBe(
      'asks you: Which colour?',
    )
    expect(inLaneReason({ kind: 'permission', says: 'Bash: ls' })).toBe(
      'wants permission: Bash: ls',
    )
  })
})
