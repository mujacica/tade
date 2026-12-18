import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { TaskSpent } from '../src/frame.ts'
import { initialState, withProjects, withTasks } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { NO_POINTER, type Pointer } from '../src/ui.ts'
import { taskRow } from '../src/view/rows.ts'

// An agent down the side: its name, cut to the room it has, and what it cost.
//
// The name used to be cut to whatever the cost left it, so it was cut again
// each time the cost changed width — `$9.99` to `$10.00`, the first figure
// arriving, the pointer bringing the close and the menu in its place — and the
// name stuttered a column back and forth under nobody's hand.

const [pane] = withTasks(withProjects(initialState(), ['checkout']), [
  {
    task: 'checkout/a-name-long-enough-to-be-cut',
    state: 'working',
    lane: 'checkout/a-name-long-enough-to-be-cut/agent',
  },
]).panes
if (pane === undefined) throw new Error('withTasks made no pane')

const WIDTH = 29

const row = (spent: TaskSpent | undefined, pointer: Pointer = NO_POINTER) =>
  stripTerminalSequences(
    taskRow(WIDTH, COLOUR, pointer, { ...pane, focused: false }, spent, 0).rows[0]?.text ?? '',
  )

/** The column the name is cut at. */
const cut = (text: string) => text.indexOf('…')

describe('an agent down the side', () => {
  it('cuts its name at the same column whatever it has cost so far', () => {
    const none = row(undefined)
    expect(cut(none)).toBeGreaterThan(0)
    for (const usd of [0.35, 9.99, 10, 99.99, 100, 1234]) {
      const text = row({ tokens: 1_000, usd })
      expect(cut(text), String(usd)).toBe(cut(none))
      expect(visibleWidth(text)).toBe(WIDTH)
    }
  })

  it('keeps the same column under the pointer, where the close and the menu take the cost’s place', () => {
    const pointed = row(
      { tokens: 1_000, usd: 9.99 },
      { hover: { kind: 'task', task: pane.task }, pressed: null },
    )
    expect(pointed).toContain('×')
    expect(pointed).not.toContain('$9.99')
    expect(cut(pointed)).toBe(cut(row(undefined)))
  })

  it('keeps a token figure’s room for an agent a plan pays for, which never says money', () => {
    const columns = [999, 12_000, 120_000, 1_200_000].map((tokens) => cut(row({ tokens, usd: 0 })))
    expect(new Set(columns).size).toBe(1)
    expect(row({ tokens: 1_200_000, usd: 0 })).toContain('1.2M tok')
  })
})

describe('an agent whose work would collide with another’s', () => {
  it('wears the mark after its name, in the same width', () => {
    const marked = stripTerminalSequences(
      taskRow(
        WIDTH,
        COLOUR,
        NO_POINTER,
        {
          ...pane,
          focused: false,
          conflicts: [{ kind: 'hunks', with: 'checkout/other', files: ['a.ts'] }],
        },
        undefined,
        0,
      ).rows[0]?.text ?? '',
    )
    expect(marked).toContain('… ⇄')
    expect(visibleWidth(marked)).toBe(WIDTH)
    expect(row(undefined)).not.toContain('⇄')
  })

  it('marks money by the kind of claim it is, and draws a plan’s work as tokens', () => {
    // A bill bare, a harness's guess `~`, a published rate `≈` — the marks the
    // Spend page gives the same figures — and a plan's turns, which are no
    // money, in tokens on every row alike.
    expect(row({ tokens: 1_000, usd: 1.36, usdExact: 1.36 })).toContain(' $1.36')
    expect(row({ tokens: 1_000, usd: 2.03, usdEstimated: 2.03 })).toContain('~$2.03')
    expect(row({ tokens: 1_000, usd: 2.18, usdListed: 2.18 })).toContain('≈$2.18')
    expect(row({ tokens: 95_600_000, usd: 0 })).toContain('95.6M tok')
  })
})

describe('an agent told as a persona', () => {
  const as = (task: string, width = WIDTH) => {
    const [one] = withTasks(withProjects(initialState(), ['checkout']), [
      { task, state: 'working', persona: 'follow-up' },
    ]).panes
    if (one === undefined) throw new Error('withTasks made no pane')
    return stripTerminalSequences(
      taskRow(width, COLOUR, NO_POINTER, { ...one, focused: false }, undefined, 0).rows[0]?.text ??
        '',
    )
  }

  it('says which, quietly after its name, where the name fits whole beside it', () => {
    const text = as('checkout/refunds', 36)
    expect(text).toContain('refunds follow-up')
    expect(visibleWidth(text)).toBe(36)
    // Narrower, the name stays whole and the persona is what gives way.
    expect(as('checkout/refunds')).toContain('refunds')
    expect(as('checkout/refunds')).not.toContain('follow-up')
  })

  it('gives the room to the name first: no persona on a name that would have to be cut for it', () => {
    const text = as('checkout/a-name-long-enough-to-be-cut')
    expect(text).not.toContain('follow-up')
    expect(cut(text)).toBe(cut(row(undefined)))
  })
})
