import { describe, expect, it } from 'vitest'
import { ALWAYS_PATH, alwaysAllowChange, setChangeSays } from '../src/inbox-sets.ts'

// An approval's Always allow is the one standing yes a machine keeps,
// `approvals.auto_allow`: offered only where it means something, as the exact
// change it makes, never as a rule the machine does not keep.

const policy = (auto_allow: string[] = []) => ({ mode: 'policy', auto_allow })

describe('Always allow on an approval', () => {
  it('is the list of tools that never ask with this one added, said as its row says it', () => {
    const got = alwaysAllowChange({ tool: 'bash', tier: 'soft' }, policy(['read']))
    expect(got).toEqual({
      tool: 'bash',
      change: {
        path: ALWAYS_PATH,
        was: 'read',
        value: 'read bash',
        title: 'Tools that never ask',
        reach: 'every bash call runs without asking you, whatever it runs',
      },
    })
    expect(setChangeSays(got!.change)).toBe('Tools that never ask: read → read bash')
  })

  it('is not offered under bypass, on a hard approval, or for a tool already listed', () => {
    expect(
      alwaysAllowChange({ tool: 'bash', tier: 'soft' }, { mode: 'bypass', auto_allow: [] }),
    ).toBeNull()
    // A hard one must have its command read back: a standing yes for its tool would skip that.
    expect(alwaysAllowChange({ tool: 'bash', tier: 'hard' }, policy())).toBeNull()
    expect(alwaysAllowChange({ tool: 'bash', tier: 'soft' }, policy(['bash']))).toBeNull()
    expect(alwaysAllowChange({ tool: 'a tool; rm', tier: 'soft' }, policy())).toBeNull()
  })
})
