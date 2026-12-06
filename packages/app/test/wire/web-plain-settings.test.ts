import { describe, expect, it } from 'vitest'
import { meantBy } from '../../src/wire/web-plain-settings.ts'

describe('a setting’s value, as the Desk says it', () => {
  it('is what the option means, in the words the setting already says it in', () => {
    const where = {
      means: 'checkout: all in the project’s own checkout at once; worktree: one each',
    }
    expect(meantBy(where, 'checkout')).toBe('All in the project’s own checkout at once')
    expect(meantBy(where, 'worktree')).toBe('One each')
    const gate = { means: 'bypass never interrupts; policy holds risky commands until you answer' }
    expect(meantBy(gate, 'bypass')).toBe('Never interrupts')
    expect(meantBy(gate, 'policy')).toBe('Holds risky commands until you answer')
  })

  it('takes one sentence, and never the start of a longer word', () => {
    const push = {
      means:
        'never: nothing leaves the machine; branch: the branch they are on; branch-and-review: their own branch, with a review opened on it. Unset follows where agents work',
    }
    expect(meantBy(push, 'branch')).toBe('The branch they are on')
    expect(meantBy(push, 'branch-and-review')).toBe('Their own branch, with a review opened on it')
  })

  it('is the option itself where nothing says what it means', () => {
    expect(meantBy({ means: 'how loud it is' }, 'loud')).toBe('loud')
    expect(meantBy({ means: 'a: b' }, '')).toBe('')
  })
})
