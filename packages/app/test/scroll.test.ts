import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { waitingCounts } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { toCells } from '../scripts/terminal.ts'
import type { Hit } from '../src/hits.ts'
import { railShown, resolveLayout } from '../src/layout.ts'
import { type AppState, scrollBy } from '../src/model.ts'
import {
  AxisLock,
  asking,
  cutFrom,
  DRAG_MS,
  endOf,
  HELD_LINES,
  hovered,
  NOTCH,
  notchedIn,
  RUN_MS,
  reachOf,
  scrollable,
  sidewaysNotch,
  TURNED_AFTER,
  Wheel,
  wheelRows,
} from '../src/scroll.ts'
import { rowsRead } from '../src/view/lane.ts'
import { draw } from '../src/view.ts'
import { SCENARIOS } from './screens/scenarios.ts'

// What the wheel means. One rule for every region, because three of them used
// to have three, and the ends of each disagreed.

describe('how far a notch goes', () => {
  it('moves a few rows when it arrives on its own', () => {
    expect(wheelRows(1, 4_000)).toBe(NOTCH)
    expect(wheelRows(-1, RUN_MS)).toBe(-NOTCH)
  })

  it('moves a row when the notches arrive as fast as a finger does', () => {
    // A finger on a trackpad reports a notch a line, a hundred times a second,
    // and giving each of those a detent's worth is how a flick crossed the
    // screen three times over.
    expect(wheelRows(1, 0)).toBe(1)
    expect(wheelRows(1, DRAG_MS)).toBe(1)
    expect(wheelRows(-1, 8)).toBe(-1)
  })

  it('ramps between the two rather than stepping, because a hand is neither', () => {
    // The step was the jank. It put the line at `RUN_MS` — a fifth of a second
    // — so an ordinary mouse wheel, whose detents arrive fifty to a hundred
    // milliseconds apart, was read as a finger and moved one row a detent,
    // while the same wheel turned slowly moved three. Either side of the line,
    // one report's jitter changed the step threefold.
    const at = (since: number) => wheelRows(1, since)
    expect(at(RUN_MS - 1)).toBeGreaterThan(at(DRAG_MS + 1))
    expect(at(RUN_MS - 1)).toBeCloseTo(NOTCH, 1)
    // Never backwards: later is always at least as far as sooner.
    let last = 0
    for (let since = 0; since <= RUN_MS + 40; since += 4) {
      expect(at(since)).toBeGreaterThanOrEqual(last)
      last = at(since)
    }
    // And a wheel's own pace lands between the two, rather than at one end.
    expect(at(60)).toBeGreaterThan(1.5)
    expect(at(60)).toBeLessThan(NOTCH)
  })

  it('keeps what the terminal said about how big a notch was', () => {
    // Alt is a page on a terminal that offers one, and a terminal set to
    // scroll five lines a notch means five.
    expect(wheelRows(5, 0)).toBe(5)
    expect(wheelRows(5, 4_000)).toBe(5 * NOTCH)
  })

  it('never turns a notch into nothing', () => {
    const wheel = new Wheel()
    for (const since of [0, 50, 5_000]) expect(Math.abs(wheelRows(1, since))).toBeGreaterThan(0)
    // Nor after rounding: whatever the arithmetic comes to, a notch that
    // arrived moves at least the row it asked for, either way.
    for (let i = 0; i < 40; i++) expect(wheel.rows('sidebar', 1, i * 7)).toBeGreaterThan(0)
    for (let i = 0; i < 40; i++) expect(wheel.rows('sidebar', -1, 500 + i * 7)).toBeLessThan(0)
  })
})

describe('a wheel', () => {
  it('counts the first notch as one on its own, and the rest as a run', () => {
    const wheel = new Wheel()
    expect(wheel.rows('pane', 1, 1_000)).toBe(NOTCH)
    expect(wheel.rows('pane', 1, 1_010)).toBe(1)
    expect(wheel.rows('pane', 1, 1_020)).toBe(1)
    // A hand that stopped and started again is a new movement.
    expect(wheel.rows('pane', 1, 1_020 + RUN_MS)).toBe(NOTCH)
  })

  it('carries what a notch could not spend, so a run of them is even', () => {
    // A wheel turned evenly at its own pace: every notch the same distance
    // apart, so every one of them has to be worth the same. Deciding each on
    // its own would give all 1s or all 2s; carried, they alternate and add up
    // to exactly what the hand asked for.
    const wheel = new Wheel()
    const each: number[] = []
    for (let i = 1; i <= 12; i++) each.push(wheel.rows('sidebar', 1, 1_000 + i * 60))
    const want = wheelRows(1, 60) * 11 + NOTCH
    expect(each.reduce((all, one) => all + one, 0)).toBeCloseTo(want, 0)
    // None of them is a jump: a run of one step size, give or take the cell
    // the grid rounds to.
    for (const one of each.slice(1)) expect(Math.abs(one - 2)).toBeLessThanOrEqual(1)
  })

  it('drops what it was carrying when the hand turns back the other way', () => {
    // Momentum has a direction: rows owed downward are not rows owed upward,
    // and a turn back that spent them would overshoot by however far the last
    // run happened to stop short.
    const turnedBack = new Wheel()
    for (let i = 1; i <= 3; i++) turnedBack.rows('sidebar', 1, 1_000 + i * 50)
    const straight = new Wheel()
    straight.rows('sidebar', -1, 1_000)
    const back: number[] = []
    const same: number[] = []
    for (let i = 1; i <= 6; i++) {
      back.push(turnedBack.rows('sidebar', -1, 1_150 + i * 50))
      same.push(straight.rows('sidebar', -1, 1_000 + i * 50))
    }
    expect(back).toEqual(same)
  })

  it('starts again when the pointer moves to another region', () => {
    // Crossing from an agent's screen to the conversation is a new movement of
    // the hand, not the continuation of the last one.
    const wheel = new Wheel()
    expect(wheel.rows('pane', 1, 100)).toBe(NOTCH)
    expect(wheel.rows('transcript', 1, 105)).toBe(NOTCH)
    expect(wheel.rows('transcript', 1, 110)).toBe(1)
  })
})

describe('which way the hand is going', () => {
  /** Which of a run of notches eight milliseconds apart, as a trackpad sends them, are answered. */
  const answered = (ways: string, from = 0) => {
    const lock = new AxisLock()
    return [...ways].filter((way, i) => lock.holds(way === '>', from + i * 8)).join('')
  }

  it('drops a notch sideways on its own in a swipe up or down', () => {
    // The shape of a real swipe on Ghostty: `|` up or down, `>` sideways.
    const swipe = '||>||||>|||>|>||'
    expect(answered(swipe)).toBe(swipe.replaceAll('>', ''))
  })

  it('drops a notch up or down on its own in a swipe sideways', () => {
    const swipe = '>>>>|>>>>>>|>>>>'
    expect(answered(swipe)).toBe(swipe.replaceAll('|', ''))
  })

  it('turns with the hand once the other way comes more than once in a row', () => {
    expect(TURNED_AFTER).toBe(2)
    expect(answered('|||>>>>')).toBe('|||>>>')
    expect(answered('>>||||')).toBe('>>|||')
  })

  it('starts again after a pause, so a wheel tilted once still goes sideways', () => {
    const lock = new AxisLock()
    expect(lock.holds(false, 0)).toBe(true)
    expect(lock.holds(true, 8)).toBe(false)
    expect(lock.holds(true, 8 + RUN_MS)).toBe(true)
    expect(lock.holds(false, 16 + RUN_MS)).toBe(false)
  })
})

describe('a notch sideways', () => {
  // Read off the terminals themselves, with the modes pi-tui turns on: what
  // Ghostty 1.3.1 sent for a swipe on a trackpad (up and down with a notch
  // sideways every few), a left click and a right click, and what Terminal
  // sends for the same — the wheel up and down, and nothing sideways at all.
  const GHOSTTY = {
    up: '\x1b[<64;80;29M',
    down: '\x1b[<65;80;29M',
    left: '\x1b[<66;80;29M',
    right: '\x1b[<67;80;29M',
    press: '\x1b[<0;80;29M',
    release: '\x1b[<0;80;29m',
    rightPress: '\x1b[<2;110;30M',
    rightRelease: '\x1b[<2;110;30m',
    moved: '\x1b[<35;133;57M',
  }

  it('goes on as the wheel, never as the right button pi-tui read it as', () => {
    // Left as up and right as down, where it is: the window is told which way
    // it really went, and pi-tui reads only these two as the wheel.
    expect(sidewaysNotch(GHOSTTY.left)).toBe(GHOSTTY.up)
    expect(sidewaysNotch(GHOSTTY.right)).toBe(GHOSTTY.down)
    expect(sidewaysNotch('\x1b[<66;1;100m')).toBe('\x1b[<64;1;100m')
  })

  it('keeps the keys that were held, and reads the three-byte encoding too', () => {
    // Shift, alt and control are 4, 8 and 16 on top; X10 adds 32 to it all.
    for (const held of [4, 8, 16, 28]) {
      expect(sidewaysNotch(`\x1b[<${66 + held};80;29M`)).toBe(`\x1b[<${64 + held};80;29M`)
      expect(sidewaysNotch(`\x1b[<${67 + held};80;29M`)).toBe(`\x1b[<${65 + held};80;29M`)
    }
    const x10 = (button: number) => `\x1b[M${String.fromCharCode(button + 32)}!!`
    expect(sidewaysNotch(x10(66))).toBe(x10(64))
    expect(sidewaysNotch(x10(67))).toBe(x10(65))
  })

  it('leaves the wheel up and down, a click, a drag and a move as they came', () => {
    for (const report of [
      GHOSTTY.up,
      GHOSTTY.down,
      GHOSTTY.press,
      GHOSTTY.release,
      GHOSTTY.rightPress,
      GHOSTTY.rightRelease,
      GHOSTTY.moved,
      '\x1b[<68;80;29M',
      '\x1b[<32;80;29M',
      `\x1b[M${String.fromCharCode(64 + 32)}!!`,
      `\x1b[M${String.fromCharCode(2 + 32)}!!`,
    ]) {
      expect(sidewaysNotch(report), JSON.stringify(report)).toBeNull()
    }
  })

  it("leaves a mouse's back and forward buttons, which are past the wheel's", () => {
    expect(sidewaysNotch('\x1b[<130;80;29M')).toBeNull()
    expect(sidewaysNotch('\x1b[<131;80;29M')).toBeNull()
  })

  it('leaves a key, and two reports read at once, which pi-tui splits first', () => {
    expect(sidewaysNotch('b')).toBeNull()
    expect(sidewaysNotch('\x1b[A')).toBeNull()
    expect(sidewaysNotch(`${GHOSTTY.left}${GHOSTTY.left}`)).toBeNull()
  })

  it('reads the pointer passing over as no press, with keys held or not, and nothing else as one', () => {
    expect(hovered(GHOSTTY.moved)).toBe(true)
    for (const held of [4, 8, 16, 28]) expect(hovered(`\x1b[<${35 + held};80;29M`)).toBe(true)
    // A press, a release, a drag with the left button held, the wheel, and a key.
    for (const report of [
      GHOSTTY.press,
      GHOSTTY.release,
      GHOSTTY.rightPress,
      '\x1b[<32;80;29M',
      GHOSTTY.up,
      GHOSTTY.left,
      '\x1b[<35;80;29m',
      'b',
    ]) {
      expect(hovered(report), JSON.stringify(report)).toBe(false)
    }
  })
})

describe('how far a region reaches', () => {
  const bar = (area: 'pane' | 'sidebar', total: number, shown: number, across?: true): Hit => ({
    row: 0,
    from: 9,
    to: 9,
    target: { kind: 'scrollbar', area, total, shown, ...(across ? { across } : {}) },
  })

  it('is read off the bar the last frame drew, not laid out again', () => {
    const hits = [bar('sidebar', 90, 20), bar('pane', 400, 30)]
    expect(reachOf(hits, 'pane')).toEqual({ total: 400, shown: 30 })
    expect(endOf(reachOf(hits, 'pane'))).toBe(370)
    expect(reachOf(hits, 'sidebar')).toEqual({ total: 90, shown: 20 })
  })

  it('tells the bar down the side from the one lying along the bottom', () => {
    const hits = [bar('sidebar', 90, 20), bar('sidebar', 60, 20, true)]
    expect(reachOf(hits, 'sidebar')).toEqual({ total: 90, shown: 20 })
    expect(reachOf(hits, 'sidebar', true)).toEqual({ total: 60, shown: 20 })
  })

  it('says nowhere for a region with no bar, rather than guessing', () => {
    // A bar along the bottom is drawn only where there is somewhere to go, so
    // its absence is the answer: the wheel is handed back and scrolls down
    // instead of being swallowed.
    expect(reachOf([bar('sidebar', 90, 20)], 'sidebar', true)).toEqual({ total: 0, shown: 0 })
    expect(scrollable(reachOf([], 'terminal'))).toBe(false)
    expect(scrollable({ total: 20, shown: 20 })).toBe(false)
    expect(scrollable({ total: 21, shown: 20 })).toBe(true)
  })
})

describe('cutting a screen out of the lines already held', () => {
  // A lane of 100 lines, 60 of them read back: lines 40 to 99.
  const held = {
    lane: 'app/agent',
    lines: Array.from({ length: 60 }, (_, i) => `line ${i + 40}`),
    at: 100,
    asked: 60,
  }

  it('gives the newest rows when nothing is scrolled back', () => {
    expect(cutFrom(held, 4, 0, 100)).toBe(['line 96', 'line 97', 'line 98', 'line 99'].join('\n'))
  })

  it('gives the rows scrolled back to, without asking the driver', () => {
    expect(cutFrom(held, 3, 10, 100)).toBe(['line 87', 'line 88', 'line 89'].join('\n'))
    expect(cutFrom(held, 2, 55, 100)).toBe(['line 43', 'line 44'].join('\n'))
  })

  it('says nothing when the wheel has gone above the oldest line held', () => {
    // 60 lines held, so 57 back is the furthest a screen of three reaches.
    expect(cutFrom(held, 3, 57, 100)).not.toBeNull()
    expect(cutFrom(held, 3, 58, 100)).toBeNull()
  })

  it('reaches to the top of the scrollback when that is all there is', () => {
    // Fewer lines came back than were asked for: there is nothing above them,
    // so scrolling past them stops rather than sending for more.
    const top = { ...held, asked: 500 }
    expect(cutFrom(top, 3, 80, 100)).toBe(['line 40', 'line 41', 'line 42'].join('\n'))
  })

  it('follows the bottom as the agent prints, which is what `back` counts from', () => {
    // Three lines arrived since the read. The same distance back from the
    // newest line is three lines further down the ones held — the view slides
    // with the output, as it did when every frame read the lane again.
    expect(cutFrom(held, 2, 10, 103)).toBe(['line 91', 'line 92'].join('\n'))
    // And once it wants a line that arrived after the read, it has to ask.
    expect(cutFrom(held, 2, 0, 103)).toBeNull()
  })
})

// How many lines a lane is read back for. A driver that keeps a frame ready
// keeps the one it was asked for, so a count that moved with every notch was a
// frame made, and waited for, on every notch up the first screenful.
describe('how far back a lane is read', () => {
  it('reads the screen alone at the newest line, which is what a look costs there', () => {
    expect(asking(40, 0)).toBe(40)
  })

  it('asks one count for a run of notches up the first screenful', () => {
    const counts = new Set(Array.from({ length: 40 }, (_, back) => asking(40, back + 1)))
    expect([...counts]).toEqual([2 * HELD_LINES])
  })

  it('always holds the way back down and room to move above it', () => {
    for (const rows of [1, 24, 40, 199, 200, 201]) {
      for (const back of [1, 39, 160, 161, 1_000, 9_999]) {
        const asked = asking(rows, back)
        expect(asked % HELD_LINES).toBe(0)
        expect(asked).toBeGreaterThanOrEqual(rows + back + HELD_LINES)
        expect(asked).toBeLessThan(rows + back + 2 * HELD_LINES)
      }
    }
  })
})

// How far a region goes is read off its bar, so the bar has to be measured
// against the rows the region actually drew. A pane is the one place those two
// differ: an approval card sits at the bottom of the agent's own screen and
// takes five rows off it, more for a longer command, and the bar was being
// drawn from the pane's height — so a screen with more lines in it than fit
// said everything was in view and the wheel over it did nothing at all. It is
// only wrong while the agent is waiting on you, which is what made it look
// intermittent.
describe('a pane with an approval card over it', () => {
  const carded = SCENARIOS.find((one) => one.name === 'watching-an-agent')
  if (!carded) throw new Error('the scenario is gone')
  /** The same window with the card taken away, which is the only difference. */
  const uncarded = {
    ...carded.state,
    panes: carded.state.panes.map((pane) =>
      pane.task === carded.state.focused ? { ...pane, approval: null } : pane,
    ),
  }
  const at = (state: AppState, lines: number) => {
    const frame = { ...carded.frame, paneScreen: { lines, cursor: { back: 0, column: 0 } } }
    const hits = draw(state, frame).hits
    const rows = hits.filter(
      (hit) => hit.target.kind === 'scroll' && hit.target.area === 'pane',
    ).length
    return { reach: reachOf(hits, 'pane'), rows }
  }

  it('says how much of the screen the card leaves in view, not how tall the pane is', () => {
    const withCard = at(carded.state, 1_000)
    const without = at(uncarded, 1_000)
    // The bar counts exactly the rows the screen was drawn in — which is what
    // the wheel lands on, and is five fewer than the pane has to give.
    expect(withCard.reach.shown).toBe(withCard.rows)
    expect(without.reach.shown).toBe(without.rows)
    // A card with a command of one line: its border, that line, its buttons
    // and the row under it.
    expect(withCard.reach.shown).toBe(rowsRead(without.reach.shown, 5))
    expect(withCard.reach.shown).toBeLessThan(without.reach.shown)
  })

  it('takes a row more off the screen for each row more of the command it shows', () => {
    const long = {
      ...carded.state,
      panes: carded.state.panes.map((pane) =>
        pane.task === carded.state.focused && pane.approval
          ? {
              ...pane,
              approval: { ...pane.approval, summary: 'cd /tmp\nnpm ci\nnpm test\nrm -rf x' },
            }
          : pane,
      ),
    }
    const withLong = at(long, 1_000)
    const withCard = at(carded.state, 1_000)
    expect(withLong.reach.shown).toBe(withLong.rows)
    expect(withLong.reach.shown).toBe(withCard.reach.shown - 3)
  })

  it('counts the row that says how far back it is as a row of the pane', () => {
    // Scrolled away from its newest line, the last row of the screen says so
    // and takes you back there. It is a row of the pane and not a line of the
    // lane, so one fewer line is in view — and left out of the count, the bar
    // said the end was a row further than the look would allow, so the top of
    // a scrollback answered every notch by springing back a row.
    const atNewest = at(carded.state, 1_000)
    const scrolled = at({ ...carded.state, paneScroll: 5 }, 1_000)
    expect(scrolled.reach.shown).toBe(atNewest.reach.shown - 1)
    expect(endOf(scrolled.reach)).toBe(1_000 - scrolled.reach.shown)
  })

  it('scrolls when there is more of the screen than the card leaves room for', () => {
    const shown = at(carded.state, 1_000).reach.shown
    // Exactly what fits: nothing to scroll, and the wheel is honest about it.
    expect(scrollable(at(carded.state, shown).reach)).toBe(false)
    // One line more than fits, and every line up to a whole pane's worth —
    // which is the band the card's own height used to swallow, so a screen
    // with plenty to read said there was nothing and the wheel did nothing.
    for (const lines of [shown + 1, shown + 3, shown + 5, shown + 20]) {
      expect(scrollable(at(carded.state, lines).reach), `${lines} lines`).toBe(true)
      expect(endOf(at(carded.state, lines).reach)).toBe(lines - shown)
    }
  })
})

// A program that took the whole screen keeps no scrollback for anybody else,
// and asked for the mouse so it can answer the wheel itself. So the window has
// none of the three numbers a bar is drawn from — how much there is, how much
// is in view, where in it you are — and what it drew instead was an empty
// track, which is indistinguishable from a bar that is broken. That is what
// was reported: the Claude pane scrolls, and the wheel on the side of it says
// nothing at all.
describe('a pane whose program scrolls itself', () => {
  const scenario = SCENARIOS.find((one) => one.name === 'watching-an-agent')
  if (!scenario) throw new Error('the scenario is gone')
  /** The same window, differing only in what the driver says about the lane. */
  const shown = (scrolling: 'window' | 'lane' | 'nobody' | undefined, lines = 1_000) => {
    const paneScreen = {
      lines,
      cursor: { back: 0, column: 0 },
      ...(scrolling ? { scrolling } : {}),
    }
    const drawn = draw(scenario.state, { ...scenario.frame, paneScreen })
    const on = (kind: 'scrollbar' | 'scroll') =>
      drawn.hits.filter((hit) => hit.target.kind === kind && hit.target.area === 'pane')
    return {
      bars: on('scrollbar'),
      wheels: on('scroll'),
      reach: reachOf(drawn.hits, 'pane'),
      /** The last column of the rows the pane's own column is drawn on. */
      gutter: (rows: readonly number[]) =>
        rows.map((row) => stripTerminalSequences(drawn.rows[row] ?? '').slice(-1)).join(''),
    }
  }
  // Where the column is: the rows the bar is drawn on when it is a bar. The
  // pane is laid out the same way whoever is scrolling — only the column in
  // it differs — so this is where to read all three.
  const column = shown('window').bars.map((hit) => hit.row)

  it('draws a mark rather than a bar, and never a thumb', () => {
    expect(shown('lane').gutter(column)).toBe('┆'.repeat(column.length))
    // Which is what the bar it replaces was doing with these numbers: `lines`
    // is the height of the screen and the card takes five rows off what is in
    // view, so the two differed and a thumb appeared — true about the capture,
    // and nothing to do with where the program is in its own conversation.
    expect(shown('window').gutter(column)).toMatch(/█/)
  })

  it('is not a handle: nothing to light, nothing to drag, nothing a key can move', () => {
    const lane = shown('lane')
    expect(lane.bars).toEqual([])
    // `reachOf` is what every key and every drag asks how far a region goes,
    // and it reads the bar. No bar, nowhere to go — so nothing anywhere else
    // has to know about this.
    expect(scrollable(lane.reach)).toBe(false)
    expect(scrollBy(scenario.state, 'pane', 5, lane.reach)).toBe(scenario.state)
  })

  it('still takes the wheel, because the lane is the one that answers it', () => {
    // The column is the window's and the notch is the lane's: every row of the
    // screen still says the wheel over it belongs to the pane, which is what
    // hands it to the program.
    expect(shown('lane').wheels.length).toBeGreaterThan(0)
    expect(shown('lane').wheels.length).toBe(shown('window').wheels.length)
  })

  it('says nothing scrolls where the program wants no mouse either', () => {
    const none = shown('nobody')
    // The plain track every region that does not scroll already draws — not
    // the lane's mark, which would promise scrolling that cannot happen.
    expect(none.gutter(column)).toBe('▕'.repeat(column.length))
    expect(none.bars).toEqual([])
  })

  it('is the bar it always was until a driver says otherwise', () => {
    // Unknown reads as the window's, as it does everywhere else: that is what
    // a lane is until the program in it does something about its screen.
    expect(shown(undefined).gutter(column)).toBe(shown('window').gutter(column))
    expect(shown(undefined).bars).toEqual(shown('window').bars)
  })
})

// The side and the agent's screen share a row — the window is regions beside
// each other, not one flow of text — and the renderer diffs whole rows. So a
// notch over the side rewrites every row of the body, the agent's half
// included, which is the erase and repaint that reads as the harness rows
// blinking. Nothing can be done about the rewrite from here; what can be held
// is that it is only ever a rewrite of the same cells, never a change to them.
describe('scrolling the side', () => {
  it('never changes a single cell of what is drawn beside it', () => {
    for (const scenario of SCENARIOS) {
      const before = draw(scenario.state, scenario.frame)
      const reach = reachOf(before.hits, 'sidebar')
      const moved = scrollBy(scenario.state, 'sidebar', NOTCH, reach)
      if (moved === scenario.state) continue
      const after = draw(moved, scenario.frame)
      // Laid out as `draw` lays it out, rail and all: a window with anything
      // waiting draws the rail down the left, and the side starts past it.
      const rail = railShown(
        scenario.frame.machines?.remotes.length ?? 0,
        waitingCounts(scenario.frame.waiting ?? []).total,
        scenario.state.side === 'decisions',
      )
      const { railWidth, sidebarWidth, mainWidth } = resolveLayout(
        {
          ...scenario.frame.layout,
          ...scenario.state.sizes,
          bottom: scenario.state.bottomMode,
          rail,
        },
        scenario.frame,
      )
      const from = (railWidth > 0 ? railWidth + 1 : 0) + sidebarWidth + 1
      // In cells, not in bytes: a slice of a row carries in whatever paint
      // was live at the column it starts on, which is the side's, and that
      // says nothing about what the cell after it ends up looking like.
      const beside = (rows: readonly string[], row: number) =>
        toCells(rows[row] ?? '')
          .slice(from, from + mainWidth)
          .map((cell) => `${cell.ch}|${cell.fg}|${cell.bg}|${cell.bold}`)
          .join(' ')
      for (let row = 0; row < before.rows.length; row++) {
        expect(beside(after.rows, row), `${scenario.name}, row ${row}`).toBe(
          beside(before.rows, row),
        )
      }
    }
  })
})

// A notch is answered between two frames, so what one costs is held to a
// number the same way a frame is. The thing this replaced laid the region out
// again to find out how far it could go — two milliseconds a notch on a
// conversation of any length, and a flick is twenty of them.
// Under the two milliseconds the old layout-again cost, with room for a
// runner: that gap is the whole of what this test is for, so it is the one
// ceiling here that may not simply be raised until everything fits.
const A_NOTCH_MS = 1.5

describe('what a notch costs', () => {
  it('answers one in the same time however big the screen behind it is', () => {
    for (const scenario of SCENARIOS) {
      const hits = draw(scenario.state, scenario.frame).hits
      const areas = [
        ...new Set(hits.flatMap((hit) => (hit.target.kind === 'scroll' ? [hit.target.area] : []))),
      ]
      if (areas.length === 0) continue
      const notch = () => {
        for (const area of areas) scrollBy(scenario.state, area, -NOTCH, reachOf(hits, area))
      }
      notch()
      const rounds = 200
      // Best of three, not the mean of one. What is being caught is laying
      // the region out again — two milliseconds a notch, which is what this
      // replaced — so the ceiling has to stay well under that and cannot
      // simply be loosened until a loaded runner fits beneath it. The best
      // round is the one where the process got the machine; noise only ever
      // adds time, and the mean of a starved go measured 0.68 against a
      // ceiling of 0.5 for reasons that were nothing to do with scrolling.
      let each = Number.POSITIVE_INFINITY
      for (let go = 0; go < 3; go++) {
        const started = performance.now()
        for (let round = 0; round < rounds; round++) notch()
        each = Math.min(each, (performance.now() - started) / (rounds * areas.length))
      }
      expect(each, `${scenario.name}: ${areas.join(', ')} at ${each.toFixed(3)}ms`).toBeLessThan(
        A_NOTCH_MS,
      )
    }
  })
})

// The project picker was the last region in the window scrolling its own way,
// and its own way was nothing at all: it kept no offset, drew no bar, and the
// wheel over it fell through to the branch that presses the down key — so a
// notch moved what was *chosen*, wrapping from the last row back to the first.
describe('the project picker', () => {
  const listed = SCENARIOS.find((one) => one.name === 'open-project-a-long-list')
  if (!listed) throw new Error('the scenario is gone')
  const hits = draw(listed.state, listed.frame).hits
  const reach = reachOf(hits, 'panel')

  it('says how far it goes on the bar beside it, like every other region', () => {
    expect(scrollable(reach)).toBe(true)
    // What the bar says is in view is exactly the rows the list drew — one
    // cell of bar beside each of them — and never the room the panel took.
    const cells = hits.filter(
      (hit) => hit.target.kind === 'scrollbar' && hit.target.area === 'panel',
    ).length
    expect(reach.shown).toBe(cells)
    expect(reach.total).toBeGreaterThan(reach.shown)
  })

  it('answers a notch by moving what is in view, never what is chosen', () => {
    const top = { ...listed.state, panel: { ...listed.state.panel, scroll: 0 } } as AppState
    const moved = scrollBy(top, 'panel', NOTCH, reach)
    expect(moved.panel).toMatchObject({ kind: 'open-project', index: 14, scroll: NOTCH })
  })

  it('stops at both ends rather than counting on past them', () => {
    const end = scrollBy(listed.state, 'panel', 999, reach)
    expect(end.panel && 'scroll' in end.panel ? end.panel.scroll : null).toBe(endOf(reach))
    const top = scrollBy(end, 'panel', -999, reach)
    expect(top.panel && 'scroll' in top.panel ? top.panel.scroll : null).toBe(0)
  })
})

// Every panel is the same thing underneath, and this is the half of it that
// was reported: over Settings the wheel used to be answered by pressing the
// panel's own down key, so a notch moved *what is chosen* rather than what is
// shown — a setting at a time, jumping over the ones between — and there was
// no bar beside it, because nothing knew how long the form was. Both were one
// bug. So: over every panel there is, a notch moves the body and touches
// nothing else.
describe('a notch over the picture of a chain', () => {
  // The picture is drawn on a page: each of its rows carries the page's
  // scroll hit and, over it, the picture's own, which only moves sideways.
  const over = (area: 'page' | 'plan'): Hit => ({
    row: 4,
    from: 0,
    to: 79,
    target: { kind: 'scroll', area },
  })
  const pageBar: Hit = {
    row: 0,
    from: 79,
    to: 79,
    target: { kind: 'scrollbar', area: 'page', total: 60, shown: 20 },
  }

  it('moves the page up and down, wherever the page has somewhere to go', () => {
    // Otherwise a page stopped scrolling wherever the pointer crossed a box,
    // and a page with its chain at the top could not be read to its end.
    expect(notchedIn([over('page'), over('plan'), pageBar], 10, 4, false)).toBe('page')
  })

  it('is the picture’s turned sideways, and where the page fits', () => {
    expect(notchedIn([over('page'), over('plan'), pageBar], 10, 4, true)).toBe('plan')
    // A page that fits has no bar, and then the picture slides for a notch
    // up or down too, as it always did.
    expect(notchedIn([over('page'), over('plan')], 10, 4, false)).toBe('plan')
  })

  it('is whatever is drawn on top anywhere else', () => {
    expect(notchedIn([over('page'), pageBar], 10, 4, false)).toBe('page')
    expect(notchedIn([over('page'), over('plan'), pageBar], 10, 5, false)).toBe(null)
    const side: Hit = { row: 4, from: 0, to: 79, target: { kind: 'scroll', area: 'sidebar' } }
    expect(notchedIn([side, pageBar], 10, 4, false)).toBe('sidebar')
  })

  it('reaches the page through a queued agent’s picture, as the window draws it', () => {
    const scenario = SCENARIOS.find((one) => one.name === 'waiting-in-the-queue')
    expect(scenario).toBeDefined()
    if (!scenario) return
    const drawn = draw(scenario.state, scenario.frame)
    expect(scrollable(reachOf(drawn.hits, 'page'))).toBe(true)
    const box = drawn.hits.find((hit) => hit.target.kind === 'scroll' && hit.target.area === 'plan')
    expect(box).toBeDefined()
    if (!box) return
    expect(notchedIn(drawn.hits, box.from + 4, box.row, false)).toBe('page')
    expect(notchedIn(drawn.hits, box.from + 4, box.row, true)).toBe('plan')
  })
})

describe('a notch over a panel', () => {
  /**
   * Everything a panel holds except where it is scrolled to, which is exactly
   * what a notch may change. Read off the panel rather than named field by
   * field, so a panel that grows a selection tomorrow is covered today.
   */
  const apartFromScroll = (panel: object): string =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(panel).filter(
          ([key]) => !['scroll', 'listScroll', 'following'].includes(key),
        ),
      ),
    )

  const open = SCENARIOS.filter((scenario) => scenario.state.panel !== null)

  for (const scenario of open) {
    const panel = scenario.state.panel
    if (!panel) continue
    const drawn = draw(scenario.state, scenario.frame)
    const reach = reachOf(drawn.hits, 'panel')

    it(`moves what ${scenario.name} shows, and nothing it has chosen`, () => {
      const before = apartFromScroll(panel)
      const down = scrollBy(scenario.state, 'panel', NOTCH, reach)
      const up = scrollBy(scenario.state, 'panel', -NOTCH, reach)
      // The one thing a notch may never do: choose something else.
      for (const moved of [down, up]) {
        expect(moved.panel, scenario.name).not.toBeNull()
        expect(apartFromScroll(moved.panel as object), scenario.name).toBe(before)
      }
      // And where there is somewhere to go, it goes there — one way or the
      // other, since a body already at its end only moves back.
      if (scrollable(reach)) {
        expect(down !== scenario.state || up !== scenario.state, scenario.name).toBe(true)
      }
    })
  }

  it('is over panels that have a bar to read it off', () => {
    // A panel whose state has a `scroll` is one whose body scrolls, and a body
    // that scrolls draws the bar the notch is clamped by. Without it `reachOf`
    // finds nothing, `scrollBy` has no end to stop at, and the notch is a
    // press with nowhere to land — which is what it was.
    const scrolls = open.filter(
      (scenario) => scenario.state.panel! && 'scroll' in scenario.state.panel!,
    )
    expect(scrolls.length).toBeGreaterThan(6)
    for (const scenario of scrolls) {
      const drawn = draw(scenario.state, scenario.frame)
      const bars = drawn.hits.filter(
        (hit) => hit.target.kind === 'scrollbar' && hit.target.area === 'panel',
      )
      expect(bars.length, scenario.name).toBeGreaterThan(0)
    }
  })
})
