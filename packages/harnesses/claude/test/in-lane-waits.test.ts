import { InLane } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { formInLane, permissionInLane, YES_NO_WAITS_MS } from '../src/in-lane.ts'

describe('how long Claude Code leaves what is up in its lane', () => {
  it('says its own yes/no gives up after about two minutes, from when it went up', () => {
    const up = permissionInLane('prompt-1', 'Bash: ls', 'Bash', 1_000)
    expect(up).toMatchObject({ since: 1_000, waits: YES_NO_WAITS_MS })
    expect(YES_NO_WAITS_MS).toBe(120_000)
    // It is the port's shape, so a page reads it the same from any harness.
    expect(InLane.parse(up)).toMatchObject({ since: 1_000, waits: 120_000 })
  })

  it('says nothing of a form, which waits as long as it takes', () => {
    const input = { questions: [{ question: 'Which?', options: [{ label: 'a' }, { label: 'b' }] }] }
    const form = formInLane('q1', 'AskUserQuestion', input, 'Which?')
    expect(form?.waits ?? null).toBeNull()
  })
})
