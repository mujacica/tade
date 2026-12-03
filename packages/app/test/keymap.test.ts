import { describe, expect, it } from 'vitest'
import { keyOutcome } from '../src/keymap.ts'
import { initialState } from '../src/model.ts'

describe('the keymap', () => {
  it('moves the face for what is where it looks, and asks the machine for what it does', () => {
    const state = initialState()
    expect(keyOutcome({ kind: 'lead' }, state, 0)?.state?.leading).toBe(true)
    expect(keyOutcome({ kind: 'approve' }, state, 0)?.does).toEqual({ kind: 'decide', allow: true })
    expect(keyOutcome({ kind: 'run', action: 'settings' }, state, 0)?.does).toEqual({
      kind: 'run',
      action: 'settings',
    })
    expect(keyOutcome({ kind: 'help' }, state, 7)?.state?.notice).toContain('tab switches')
    // What the caller does with its own line and its own way into a lane.
    for (const kind of ['lead-through', 'complete', 'leave-line', 'discard', 'none'] as const) {
      expect(keyOutcome({ kind }, state, 0), kind).toBeNull()
    }
    expect(keyOutcome({ kind: 'search-or-lane', when: 'at-prompt' }, state, 0)).toBeNull()
  })
})
