import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { IDLE_REASON } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import type { TaskSpent } from '../src/frame.ts'
import { initialState, withProjects, withTasks } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { NO_POINTER, type Pointer } from '../src/ui.ts'
import { taskRow } from '../src/view/rows.ts'

// An agent down the side: its name and total tokens on the first line, what it
// is doing, its worked time and any key-paid money on the second.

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
const wideSecond = (spent: TaskSpent | undefined, now = 0) =>
  stripTerminalSequences(
    taskRow(50, COLOUR, NO_POINTER, { ...pane, focused: false }, spent, now).rows[1]?.text ?? '',
  )

/** The column the name is cut at. */
const cut = (text: string) => text.indexOf('…')

describe('an agent down the side', () => {
  it('puts every token at the right of the first line, with no plan label or money', () => {
    const columns = [0.35, 9.99, 10, 99.99, 100, 1234].map((usd) => {
      const text = row({ tokens: 1_000, usd })
      expect(visibleWidth(text)).toBe(WIDTH)
      expect(text.trimEnd().endsWith('1k tok')).toBe(true)
      expect(text).not.toMatch(/plan|\$/)
      return cut(text)
    })
    expect(new Set(columns).size).toBe(1)
    const planned = row({ tokens: 95_600_000, tokensOnPlan: 95_600_000, usd: 0 })
    expect(planned.trimEnd().endsWith('95.6M tok')).toBe(true)
    expect(planned).not.toContain('plan')
  })

  it('reserves the right end only for the close and menu under the pointer', () => {
    const pointed = row(
      { tokens: 1_000, usd: 9.99 },
      { hover: { kind: 'task', task: pane.task }, pressed: null },
    )
    expect(pointed).toContain('×')
    expect(pointed).toContain('≡')
    expect(pointed).not.toContain('$9.99')
    expect(pointed).not.toContain('1k tok')
    expect(visibleWidth(pointed)).toBe(WIDTH)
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
})

describe('the figures on an agent’s two lines', () => {
  it('marks money by the kind of claim it is, beside time and never beside tokens', () => {
    // A bill bare, a harness's guess `~`, a published rate `≈` — the marks the
    // Spend page gives the same figures.
    const billed = wideSecond({ tokens: 1_000, usd: 1.36, usdExact: 1.36 })
    expect(billed).toContain('$1.36')
    expect(billed).not.toContain('1k tok')
    expect(wideSecond({ tokens: 1_000, usd: 2.03, usdEstimated: 2.03 })).toContain('~$2.03')
    expect(wideSecond({ tokens: 1_000, usd: 2.18, usdListed: 2.18 })).toContain('≈$2.18')
  })

  it('counts every token on the first line and no dollars on a plan-only second line', () => {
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
      expect(rows).toHaveLength(2)
      expect(rows[0], String(width)).toContain('4.3M tok')
      expect(rows[0], String(width)).not.toMatch(/plan|\$/)
      expect(rows[1], String(width)).toContain('$0.05')
      expect(rows[1], String(width)).not.toContain('4.3M tok')
      for (const one of rows) expect(visibleWidth(one), String(width)).toBe(width)
    }
    const plan = taskRow(
      50,
      COLOUR,
      NO_POINTER,
      { ...pane, focused: false },
      { tokens: 95_600_000, tokensOnPlan: 95_600_000, usd: 0 },
      0,
    ).rows.map((one) => stripTerminalSequences(one.text))
    expect(plan[0]).toContain('95.6M tok')
    expect(plan[1]).not.toContain('$')
    expect(plan.join(' ')).not.toContain('plan')
  })
})

describe('the worked time on an agent’s second line', () => {
  it('adds the turn under way to the turns that ended, right-aligned opposite working', () => {
    const spent = {
      tokens: 3_500_000,
      usd: 0.05,
      usdExact: 0.05,
      worked: { ms: 60_000, unknown: false, since: 1_000 },
    }
    const first = second(spent, 253_000)
    expect(first).toContain('working')
    expect(first).toContain('5m12s·$0.05')
    expect(first.indexOf('5m12s')).toBeGreaterThan(first.indexOf('working'))
    expect(first.indexOf('$0.05')).toBeGreaterThan(first.indexOf('5m12s'))
    expect(second(spent, 254_000)).toContain('5m13s')
    expect(visibleWidth(first)).toBe(WIDTH)
    const wide = taskRow(43, COLOUR, NO_POINTER, { ...pane, focused: false }, spent, 253_000).rows
    expect(stripTerminalSequences(wide[0]?.text ?? '')).toContain('3.5M tok')
    expect(stripTerminalSequences(wide[1]?.text ?? '')).toContain('5m 12s · $0.05')
    expect(stripTerminalSequences(wide[1]?.text ?? '')).not.toContain('3.5M tok')
  })

  it('shortens what the agent is doing so time and money stay on a narrow second line', () => {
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
        worked: { ms: 0, unknown: false, since: 1_000 },
      },
      253_000,
    ).rows.map((one) => stripTerminalSequences(one.text))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('4.3M tok')
    expect(rows[0]).not.toContain('plan')
    expect(rows[1]).toContain('…')
    expect(rows[1]).toContain('4m12s')
    expect(rows[1]).toContain('$0.05')
    expect(rows[1]).not.toContain('4.3M tok')
    for (const one of rows) expect(visibleWidth(one)).toBe(23)
  })

  it('keeps a finished agent’s real worked time after its live session is gone', () => {
    const finished = taskRow(
      50,
      COLOUR,
      NO_POINTER,
      { ...pane, state: 'review', finished: { by: 'agent', summary: '' }, focused: false },
      {
        tokens: 28_683_834,
        tokensOnPlan: 282_850,
        usd: 0.396,
        usdEstimated: 0.396,
        worked: { ms: 2_004_000, unknown: false, since: null },
        // The latest run is empty; it must not replace the earlier turn's work.
        run: { since: 998_000, until: 999_000, stateSince: 999_000 },
      },
      999_000,
    ).rows.map((row) => stripTerminalSequences(row.text))
    expect(finished[0]).toContain('28.7M tok')
    expect(finished[0]).not.toMatch(/plan|\$/)
    expect(finished[1]).toContain('33m 24s')
    expect(finished[1]).not.toContain('28.7M tok')
    expect(finished[1]).toContain('~$0.40')
    expect(finished[1]).not.toContain('0s ·')
  })

  it('freezes between turns and marks a recorded floor, never an unknown nought', () => {
    const idle = { ...pane, state: 'blocked' as const, reason: IDLE_REASON }
    const idleRows = taskRow(
      50,
      COLOUR,
      NO_POINTER,
      { ...idle, focused: false },
      { tokens: 1_000, usd: 0, worked: { ms: 160_000, unknown: false, since: null } },
      999_000,
    ).rows.map((row) => stripTerminalSequences(row.text))
    expect(idleRows[0]).toContain('1k tok')
    expect(idleRows[1]).toContain('2m 40s')
    expect(idleRows[1]).not.toContain('$')
    expect(
      wideSecond({ tokens: 1_000, usd: 0, worked: { ms: 60_000, unknown: true, since: null } }),
    ).toContain('≥1m 00s')
    expect(
      second({ tokens: 1_000, usd: 0, worked: { ms: 0, unknown: true, since: null } }, 999_000),
    ).not.toContain('0s')
  })

  it('leaves room for what the agent is doing beside the figures', () => {
    const editing = taskRow(
      31,
      COLOUR,
      NO_POINTER,
      { ...pane, focused: false, reason: 'editing' },
      { tokens: 460_000, usd: 0.62, usdExact: 0.62 },
      0,
    ).rows.map((row) => stripTerminalSequences(row.text))
    expect(editing[0]).toContain('460k tok')
    expect(editing[1]).toContain('working · editing')
    expect(editing[1]).toContain('$0.62')
    expect(editing[1]).not.toContain('460k tok')
  })

  it('says nothing for an agent that never ran', () => {
    expect(row(undefined)).not.toContain('tok')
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
    expect(as('checkout/refunds', 23)).toContain('refunds')
    expect(as('checkout/refunds', 23)).not.toContain('follow-up')
  })

  it('gives the room to the name first: no persona on a name that would have to be cut for it', () => {
    const text = as('checkout/a-name-long-enough-to-be-cut')
    expect(text).not.toContain('follow-up')
    expect(cut(text)).toBe(cut(row(undefined)))
  })
})

describe('an agent a gate holds', () => {
  it('says what holds it, never that it is idle', () => {
    const said = (reason: string, state: 'review' | 'blocked') =>
      taskRow(90, COLOUR, NO_POINTER, { ...pane, state, reason, focused: false }, undefined, 0)
        .rows.map((one) => stripTerminalSequences(one.text))
        .join('\n')
    const held = said('held · done-gate: 1 looks wrong · Tade decides', 'review')
    expect(held).toContain('held · done-gate')
    expect(held).not.toContain('idle')
    expect(said(IDLE_REASON, 'blocked')).toContain('idle')
  })
})

describe('an agent a gate is checking', () => {
  const gate = ['done-gate · taking pictures', 'taking pictures']
  const on = (width: number, over: object, spent?: Parameters<typeof taskRow>[4]) =>
    stripTerminalSequences(
      taskRow(width, COLOUR, NO_POINTER, { ...pane, focused: false, ...over }, spent, 0).rows[1]
        ?.text ?? '',
    )

  it('says the longest of its words that fits whole, and never a piece of them', () => {
    const reason = 'checking · done-gate: it checks the finished work'
    expect(on(50, { gate, reason })).toContain('done-gate · taking pictures')
    // Its tab's ends, the indent and a column of air leave its fifteen columns from 23 on.
    for (let width = 23; width <= 50; width++)
      expect(on(width, { gate, reason }), String(width)).toContain('taking pictures')
    for (let width = 12; width < 23; width++)
      expect(on(width, { gate, reason }).trim(), String(width)).toBe('')
    expect(on(50, {})).not.toContain('done-gate')
  })

  it('stands in the figures’ place where it fits only without them', () => {
    const spent = { tokens: 1_000, usd: 0, worked: { ms: 160_000, unknown: false, since: null } }
    for (let width = 23; width <= 50; width++) {
      const said = on(width, { gate }, spent)
      expect(said, String(width)).toContain('taking pictures')
      expect(said, String(width)).not.toContain('…')
    }
    expect(on(50, { gate }, spent)).toContain('2m')
    expect(on(23, { gate }, spent)).not.toContain('2m')
  })
})
