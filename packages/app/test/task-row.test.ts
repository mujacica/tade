import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { IDLE_REASON } from '@tade/core/pure'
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

const rows = (spent: TaskSpent | undefined, now = 0, pointer: Pointer = NO_POINTER) =>
  taskRow(WIDTH, COLOUR, pointer, { ...pane, focused: false }, spent, now).rows.map((row) =>
    stripTerminalSequences(row.text),
  )
const row = (spent: TaskSpent | undefined, pointer: Pointer = NO_POINTER) =>
  rows(spent, 0, pointer)[0] ?? ''
const second = (spent: TaskSpent | undefined, now: number) => rows(spent, now)[1] ?? ''

/** The column the name is cut at. */
const cut = (text: string) => text.indexOf('…')

describe('an agent down the side', () => {
  it('cuts its name at the same column whatever money it has cost so far', () => {
    const columns = [0.35, 9.99, 10, 99.99, 100, 1234].map((usd) => {
      const text = row({ tokens: 1_000, usd })
      expect(visibleWidth(text)).toBe(WIDTH)
      return cut(text)
    })
    expect(new Set(columns).size).toBe(1)
  })

  it('keeps the same column under the pointer, where the close and the menu take the cost’s place', () => {
    const pointed = row(
      { tokens: 1_000, usd: 9.99 },
      { hover: { kind: 'task', task: pane.task }, pressed: null },
    )
    expect(pointed).toContain('×')
    expect(pointed).not.toContain('$9.99')
    expect(cut(pointed)).toBe(cut(row({ tokens: 1_000, usd: 9.99 })))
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
    expect(second({ tokens: 1_000, usd: 1.36, usdExact: 1.36 }, 0)).toContain('1k tok · $1.36')
    expect(second({ tokens: 1_000, usd: 2.03, usdEstimated: 2.03 }, 0)).toContain('~$2.03')
    expect(second({ tokens: 1_000, usd: 2.18, usdListed: 2.18 }, 0)).toContain('≈$2.18')
    expect(row({ tokens: 95_600_000, usd: 0 })).toContain('95.6M tok')
  })

  it('shows live key-paid tokens beside dollars, and names the plan share of a mixed session', () => {
    expect(second({ tokens: 3_500_000, usd: 0.05, usdExact: 0.05 }, 0)).toContain(
      '3.5M tok · $0.05',
    )
    const spent = { tokens: 4_277_419, tokensOnPlan: 777_419, usd: 0.05, usdExact: 0.05 }
    for (const width of [23, 26, 29, 43]) {
      const rows = taskRow(
        width,
        COLOUR,
        NO_POINTER,
        { ...pane, focused: false },
        spent,
        0,
      ).rows.map((one) => stripTerminalSequences(one.text))
      expect(rows[0], String(width)).toContain('777k plan')
      expect(rows[1], String(width)).toContain('$0.05')
      expect(rows[1], String(width)).not.toContain('4.3M tok')
      for (const one of rows) expect(visibleWidth(one), String(width)).toBe(width)
    }
  })
})

describe('the run time on an agent’s second line', () => {
  it('ticks the current run from run_started, right-aligned opposite working', () => {
    const spent = {
      tokens: 3_500_000,
      usd: 0.05,
      usdExact: 0.05,
      run: { since: 1_000, until: null, stateSince: 1_000 },
    }
    const first = second(spent, 253_000)
    expect(first).toContain('working')
    expect(first).toContain('4m12s·3.5M/$0.05')
    expect(first.indexOf('4m12s')).toBeGreaterThan(first.indexOf('working'))
    expect(first.indexOf('3.5M')).toBeGreaterThan(first.indexOf('4m12s'))
    expect(first.indexOf('$0.05')).toBeGreaterThan(first.indexOf('3.5M'))
    expect(second(spent, 254_000)).toContain('4m13s')
    expect(visibleWidth(first)).toBe(WIDTH)
    const wide = taskRow(43, COLOUR, NO_POINTER, { ...pane, focused: false }, spent, 253_000)
      .rows[1]
    expect(stripTerminalSequences(wide?.text ?? '')).toContain('4m 12s · 3.5M tok · $0.05')
  })

  it('keeps a mixed session’s plan share beside its live runtime on a narrow row', () => {
    const rows = taskRow(
      23,
      COLOUR,
      NO_POINTER,
      { ...pane, focused: false },
      {
        tokens: 4_277_419,
        tokensOnPlan: 777_419,
        usd: 0.05,
        usdExact: 0.05,
        run: { since: 1_000, until: null, stateSince: 1_000 },
      },
      253_000,
    ).rows.map((one) => stripTerminalSequences(one.text))
    expect(rows[0]).toContain('777k plan')
    expect(rows[1]).toContain('$0.05')
    expect(rows[1]).toContain('4m12s')
    for (const one of rows) expect(visibleWidth(one)).toBe(23)
  })

  it('freezes an idle row at its state and a finished row at its run’s end', () => {
    const idle = { ...pane, state: 'blocked' as const, reason: IDLE_REASON }
    const idleRows = taskRow(
      WIDTH,
      COLOUR,
      NO_POINTER,
      { ...idle, focused: false },
      { tokens: 1_000, usd: 0, run: { since: 1_000, until: null, stateSince: 161_000 } },
      999_000,
    ).rows.map((row) => stripTerminalSequences(row.text))
    expect(idleRows[1]).toContain('2m 40s')
    const finished = taskRow(
      WIDTH,
      COLOUR,
      NO_POINTER,
      { ...pane, state: 'review', finished: { by: 'agent', summary: '' }, focused: false },
      { tokens: 1_000, usd: 0, run: { since: 1_000, until: 5_000, stateSince: 5_000 } },
      999_000,
    ).rows.map((row) => stripTerminalSequences(row.text))[1]
    expect(finished).toContain('4s')
    expect(finished).not.toContain('16m')
  })

  it('says nothing for an agent that never ran', () => {
    expect(second(undefined, 999_000)).not.toMatch(/\d+m \d+s/)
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
