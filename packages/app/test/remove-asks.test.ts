import { describe, expect, it } from 'vitest'
import {
  confirmRemovePanel,
  REMOVE_KEPT,
  REMOVE_SHARED_KEEPS,
  type RemovalWork,
  removeAsks,
  removeQuestionOf,
} from '../src/panels/small/state.ts'

// One rule for whether removing an agent asks first, read by the window's `×`
// (`Agents.closeAgent`) and by the away view's Remove (`agent-doors.ts` →
// `item.remove.anyway`), so the two never drift: a finished agent with nothing
// to lose goes in one press on both, and anything that would lose work asks.

const UNFINISHED = { said: 'editing src/a.ts', running: true }
const CLEAN: RemovalWork = {
  changes: [],
  unique: false,
  branch: 'tade/a',
  base: 'main',
  problem: null,
}

describe('whether removing an agent asks', () => {
  it('does not for a finished agent in the shared checkout, or a worktree whose content main has', () => {
    const shared = confirmRemovePanel('app/a', null, {
      shared: true,
      work: { ...CLEAN, changes: [{ path: 'everyones.ts', mark: 'M' }], unique: true },
    })
    expect(removeAsks(shared)).toBe(false)
    expect(removeAsks(confirmRemovePanel('app/a', null, { work: CLEAN }))).toBe(false)
    // An unread document is kept when its task goes: said, never the reason to ask.
    expect(removeAsks(confirmRemovePanel('app/a', 'plan.md', { work: CLEAN }))).toBe(false)
  })

  it('does for a real uncommitted change, real unique content, and one nothing said is finished', () => {
    expect(
      removeAsks(
        confirmRemovePanel('app/a', null, {
          work: { ...CLEAN, changes: [{ path: 'a.ts', mark: 'M' }] },
        }),
      ),
    ).toBe(true)
    expect(
      removeAsks(confirmRemovePanel('app/a', null, { work: { ...CLEAN, unique: true } })),
    ).toBe(true)
    expect(
      removeAsks(confirmRemovePanel('app/a', null, { unfinished: UNFINISHED, work: CLEAN })),
    ).toBe(true)
  })

  it('asks rather than calling the work clean when git could not check it', () => {
    const panel = confirmRemovePanel('app/a', null, {
      work: { ...CLEAN, unique: null, problem: 'git timed out' },
    })
    expect(removeAsks(panel)).toBe(true)
    expect(removeQuestionOf(panel).lines.join(' ')).toContain('git timed out')
  })

  it('is what the away view is handed, with the question in one sentence where it asks nothing', () => {
    const shared = removeQuestionOf(confirmRemovePanel('app/a', null, { shared: true }))
    expect(shared).toEqual({
      lines: [REMOVE_SHARED_KEEPS],
      anyway: false,
      resume: false,
      finish: false,
    })
    const unmerged = removeQuestionOf(
      confirmRemovePanel('app/a', null, {
        unfinished: UNFINISHED,
        work: {
          ...CLEAN,
          changes: [
            { path: 'a.ts', mark: 'M' },
            { path: 'b.ts', mark: 'A' },
          ],
          unique: true,
        },
      }),
    )
    expect(unmerged.anyway).toBe(true)
    expect(unmerged.finish).toBe(true)
    expect(unmerged.lines.join(' ')).toContain('2 uncommitted changes')
    expect(unmerged.lines.join(' ')).toContain("main doesn't have")
    expect(unmerged.lines.join(' ')).not.toContain('commit ahead')
    expect(unmerged.lines).toContain(REMOVE_KEPT)
    // Where nothing would be lost, nothing is said of keeping it.
    const clean = removeQuestionOf(confirmRemovePanel('app/a', null, { work: CLEAN }))
    expect(clean.lines.join(' ')).not.toContain('kept')
  })

  it('asks for a shared-checkout agent whose commits local main lacks, and names them', () => {
    const offMain = "local main doesn't have 1a2b3c4d5 (Fix the door)"
    const panel = confirmRemovePanel('app/a', null, { shared: true, offMain })
    expect(removeAsks(panel)).toBe(true)
    expect(removeQuestionOf(panel)).toMatchObject({ anyway: true })
    expect(removeQuestionOf(panel).lines.join(' ')).toContain(offMain)
  })
})
