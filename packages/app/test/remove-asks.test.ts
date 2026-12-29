import { describe, expect, it } from 'vitest'
import {
  confirmRemovePanel,
  REMOVE_SHARED_KEEPS,
  removeAsks,
  removeQuestionOf,
  unmergedIn,
} from '../src/panels/small/state.ts'

// One rule for whether removing an agent asks first, read by the window's `×`
// (`Agents.closeAgent`) and by the away view's Remove (`agent-doors.ts` →
// `item.remove.anyway`), so the two never drift: a finished agent with nothing
// to lose goes in one press on both, and anything that would lose work asks.

const UNFINISHED = { said: 'editing src/a.ts', running: true }

describe('whether removing an agent asks', () => {
  it('does not for a finished agent in the shared checkout, or a worktree with nothing unmerged', () => {
    const finished = confirmRemovePanel('app/a', null, { shared: true })
    expect(removeAsks(finished, unmergedIn('checkout', 3, 2))).toBe(false)
    expect(removeAsks(finished, unmergedIn('worktree', 0, 0))).toBe(false)
    // An unread document is kept when its task goes: said, never the reason to ask.
    expect(removeAsks(confirmRemovePanel('app/a', 'plan.md'), false)).toBe(false)
  })

  it('does for unmerged work in a worktree of its own, and for one nothing said is finished', () => {
    const finished = confirmRemovePanel('app/a')
    expect(removeAsks(finished, unmergedIn('worktree', 1, 0))).toBe(true)
    expect(removeAsks(finished, unmergedIn('worktree', 0, 1))).toBe(true)
    expect(removeAsks(confirmRemovePanel('app/a', null, { unfinished: UNFINISHED }), false)).toBe(
      true,
    )
  })

  it('is what the away view is handed, with the question in one sentence where it asks nothing', () => {
    const shared = removeQuestionOf(
      confirmRemovePanel('app/a', null, { shared: true }),
      'checkout',
      0,
      0,
    )
    expect(shared).toEqual({
      lines: [REMOVE_SHARED_KEEPS],
      anyway: false,
      resume: false,
      finish: false,
    })
    const unmerged = removeQuestionOf(
      confirmRemovePanel('app/a', null, { unfinished: UNFINISHED }),
      'worktree',
      2,
      1,
    )
    expect(unmerged.anyway).toBe(true)
    expect(unmerged.finish).toBe(true)
    expect(unmerged.lines.join(' ')).toContain('2 changed files, 1 commit ahead.')
  })
})
