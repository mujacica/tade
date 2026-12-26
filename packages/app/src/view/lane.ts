import { sliceByColumn, stripTerminalSequences } from '@earendil-works/pi-tui/dist/utils.js'
import type { CursorStyle } from '@tade/drivers-core'
import { compositeTuiLine } from '@tade/input'
import type { Frame, LaneView } from '../frame.ts'
import type { Hit } from '../hits.ts'
import { linkedRow } from '../links.ts'
import type { AgentPane, AppState } from '../model.ts'
import { cutAt, type HeldLines } from '../scroll.ts'
import type { Region, Regions } from '../selection.ts'
import type { Skin } from '../skin.ts'
import { blank, fit, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { cardRows } from './approval.ts'

// A lane's screen, wherever it is drawn.
//
// The middle of the window draws an agent's screen and the panel along the
// bottom draws a terminal's, and they are the same thing: a capture of what a
// program painted, with the cursor laid under a cell of it, a bar saying how
// far back it is scrolled, and the window's own answer to where what you type
// goes. Both regions reach for these, so they are neither's to keep.

/**
 * The cursor, as a terminal draws it: one cell laid under what is on it, so
 * you can see where typing will land and what it will land on.
 *
 * Put in place after the rows are drawn rather than while they are, because it
 * belongs to the lane's own screen and the rows are what a capture says that
 * screen held — and off the rows it is simply not drawn, which is what a
 * screen scrolled back from the cursor should look like.
 */
export function blockAt(
  rows: { text: string; hits: Hit[] }[],
  row: number,
  column: number,
  width: number,
  skin: Skin,
  drawn: CursorDrawn = SOLID,
): void {
  const on = rows[row]
  if (!drawn.style.shown || !on || row < 0 || column < 0 || column >= width) return
  const under = stripTerminalSequences(sliceByColumn(on.text, column, 1, true))
  // A cell holding half of a wide character is not a cell a block fits in.
  if (widthOf(under) > 1) return
  const cell = under === '' ? ' ' : under
  rows[row] = {
    ...on,
    text: compositeTuiLine(
      on.text,
      skin.laneCursor(cell, drawn.style.shape, drawn.style.blinks, drawn.focused),
      column,
      1,
      width,
    ),
  }
}

/**
 * How a lane's cursor is drawn: as its program asked (`LaneView.cursorStyle`),
 * and whether the keys go there — a cursor where they do not is hollow, and
 * never blinks.
 */
export interface CursorDrawn {
  style: CursorStyle
  focused: boolean
}

/** Every terminal's cursor before its program says otherwise: a steady block, shown. */
export const STEADY_BLOCK: CursorStyle = { shown: true, shape: 'block', blinks: false }

const SOLID: CursorDrawn = { style: STEADY_BLOCK, focused: true }

/** How the cursor of a lane read as `view` is drawn, the keys there or not. */
export function cursorDrawn(view: LaneView | null | undefined, focused: boolean): CursorDrawn {
  return { style: view?.cursorStyle ?? STEADY_BLOCK, focused }
}

/**
 * Where what you type goes. The orchestrator's line takes it the moment it is
 * open, and a panel while one is up; otherwise it is the pane or the terminal,
 * whichever was last clicked into.
 */
export function typingIn(state: AppState): 'pane' | 'terminal' | null {
  if (state.panel || state.dictation !== null || state.listening) return null
  return state.keyboard
}

/** The last row of a screen scrolled back: how far, and the way to the newest line. */
export function scrolledBar(
  lines: number,
  action: string,
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] } {
  return new Row(width, skin, pointer)
    .text(`── ↑ ${lines} line${lines === 1 ? '' : 's'} back `, skin.chrome)
    .right((r) => r.button('↓ newest', { kind: 'action', name: action }).space())
    .build()
}

/**
 * How many rows of a lane's screen a pane actually shows.
 *
 * Not the pane's height, which is what everything used to count: an approval
 * card sits at the bottom of the agent's own screen and takes its rows off
 * it (`card`, from `carded`: five for a command of one line, and as many more
 * as the command it shows is long), and a screen drawn in twenty-five rows was
 * being measured against
 * thirty. Everything downstream is that number — the bar says how much is in
 * view, the wheel reads the end off the bar, and the look clamps how far back
 * it may read — so all three were out by the height of the card, in the same
 * direction. A screen with twenty-eight lines in it reported twenty-eight of
 * thirty shown and answered the wheel with nothing at all, which is what
 * "scrolling sometimes works and sometimes doesn't" was: the card is only
 * there while the agent is waiting on you.
 *
 * `back` is a screen scrolled away from its newest line, whose last row says
 * so and takes you back there — a row of the pane that is not a line of the
 * lane, and so one fewer in view. Left out, the bar said the end was a row
 * further than the look would allow, so the top of a scrollback answered every
 * notch by springing back a row.
 *
 * One function, because two readings of one layout drift — and this one is
 * read in two files, the drawing and the look.
 */
export function rowsRead(body: number, card: number, back = false): number {
  return Math.max(1, body - card - (back ? 1 : 0))
}

/**
 * How many rows of an agent's screen `width` wide and `body` tall an approval
 * card takes off it, or none where there is no card over it.
 *
 * One reading, because the drawing and the look both need it and a second one
 * would drift: the card belongs to an agent's own lane, never to a shell
 * opened beside it, it is there only while the agent is waiting on you, and it
 * is as tall as the command it shows (`cardRows`).
 */
export function carded(
  pane: AgentPane | undefined,
  lane: string | null,
  width: number,
  body: number,
): number {
  if (!pane?.approval) return 0
  if (pane.lanes.find((one) => one.id === lane)?.kind !== 'agent') return 0
  return cardRows(pane.approval, width, body)
}

/**
 * Whether what the pointer does inside a lane's screen is the lane's.
 *
 * Two things have to be true, and they are two different facts about the
 * lane. It has to have **taken the whole screen** (`scrolling`), because only
 * then are the rows the window drew the rows the program thinks it has —
 * anything else is a conversation drawn bottom-anchored into a region that is
 * not its screen, and a report about the wrong row is worse than none. And it
 * has to have **asked for the mouse** (`pointing`), because bytes a program
 * did not ask for it reads as somebody typing.
 *
 * The third is the window's own: it has to have the keyboard. An unfocused
 * pane answers a click the way it always has — by taking the keyboard — so
 * one click always lands in Tade, whatever the program in the lane thinks,
 * and nobody can be shut out of their own window. `typing` is that, passed in
 * rather than worked out here, so the block where typing lands and the cell a
 * press goes to can never disagree about which lane is in front.
 */
export function pointedIn(view: LaneView | null | undefined, typing: boolean): boolean {
  if (!view || !typing) return false
  return view.scrolling === 'lane' && view.pointing !== undefined && view.pointing !== 'nobody'
}

/**
 * Where a region's rows are in the program's own screen: the row the first of
 * them is, and how many of them hold a row of it at all.
 *
 * A lane is made the size of the pane and then read back in however many rows
 * are left for it — an approval card takes five or more — so what is on show
 * is the *bottom* of its screen and the top of it is behind the card. A report is
 * about the program's screen, so the rows are counted there: drawn row 0
 * under a card is row five of the lane, and a click told otherwise lands five
 * rows above what was pressed.
 *
 * `lines` is how far down the lane's screen the last row with anything on it
 * is, which is what the driver reports and the last row a capture returns. So
 * both of the two ways a region and a screen can be out of step are the one
 * subtraction: a screen taller than the room for it hides its top rows, and
 * one shorter leaves rows of the region holding no row of it.
 *
 * Which of the region's rows those are is the drawing's own to say and not
 * this: a pane anchors an agent's screen to its bottom and the panel along
 * the bottom anchors a terminal's to its top, so one counts back from the end
 * and the other forward from the start — of the same `rows` rows, at the same
 * `from`.
 */
export function screenRows(lines: number, shown: number): { from: number; rows: number } {
  const rows = Math.max(0, Math.min(Math.trunc(lines), Math.trunc(shown)))
  return { from: Math.max(0, Math.trunc(lines) - rows), rows }
}

/**
 * The region behind a lane's screen: the lines the window holds of it, and
 * which of them the first drawn row is — so a selection dragged over the screen
 * is anchored in the lane's own scrollback rather than in rows that are about
 * to scroll away.
 *
 * Which lines the screen is, is `cutAt`, the very arithmetic it was cut with,
 * rather than a second reading of the same sums. What each region does with
 * them afterwards is its own: a pane anchors an agent's screen to its bottom
 * and drops the blank lines under it, the panel along the bottom anchors a
 * terminal's to its top and drops the ones above — so `dropped` and `shown` are
 * the drawing's to say and never this.
 *
 * `top` is the first line actually drawn, and it is checked: where the screen on
 * show was not cut from these lines — the driver answered a capture nothing
 * held could reach — a selection anchored in them would copy the wrong words,
 * and no region at all is the honest answer.
 */
export function laneRegion(opts: {
  held: HeldLines | undefined
  /** How many lines the screen was cut to. */
  screen: number
  /** How many of those were dropped off the front, and how many were drawn. */
  dropped: number
  shown: number
  top: string
  /** Where the drawn rows start in this drawing. */
  row: number
  /** How far back the region is scrolled, and how deep the lane is now. */
  back: number
  at: number
}): Region | null {
  const { held } = opts
  if (!held || opts.shown <= 0) return null
  const cut = cutAt(held, opts.screen, opts.back, opts.at)
  if (cut === null) return null
  const first = held.at - held.lines.length
  const offset = first + cut + opts.dropped
  if (held.lines[offset - first] !== opts.top) return null
  return { lines: held.lines, first, offset, row: opts.row, rows: opts.shown }
}

/**
 * The agent's screen as a region a selection can be anchored in, or nothing
 * where it is not one: a split's halves, whose lines the window does not hold.
 */
export function paneRegion(
  state: AppState,
  frame: Frame,
  at: { screen: number; dropped: number; shown: number; top: string; row: number },
): Regions {
  const held = frame.held?.get('pane')
  const region = laneRegion({
    held,
    ...at,
    back: state.paneScroll,
    // How deep the lane is now, as the look reads it: what the driver last
    // said, or — before it has said anything — how deep it was when these
    // lines were read.
    at: frame.paneScreen?.lines ?? held?.at ?? 0,
  })
  return region ? { pane: region } : {}
}

/**
 * A lane's screen as rows, bottom-anchored for an agent. pi draws from the top
 * of a terminal and stops where its prompt is, which in a tall pane leaves the
 * prompt stranded half way down, so an agent's screen is read from the bottom,
 * like a conversation; a shell is left where it draws, because full-screen
 * programs count rows.
 */
export function laneLines(
  screen: string,
  kind: string,
  width: number,
  rows: number,
  skin: Skin,
  pointer: Pointer,
  /**
   * What to read the lane's text for, or `null` to read it for nothing at
   * all — which is what a lane that answers the pointer itself gets, because
   * Tade's own recognition of a path in it is not something it may then take
   * the click for. `[]` is not that: the paths and the URLs are found whether
   * or not an extension adds a way of reading one.
   */
  linkers: Frame['linkers'] | null,
  cursor: LaneView['cursor'] | null = null,
  drawn: CursorDrawn = SOLID,
): {
  rows: { text: string; hits: Hit[] }[]
  /** Blank rows above the first line drawn, which an agent's screen is pushed down by. */
  pad: number
  /** The lines actually drawn, and how many were dropped off the front to fit. */
  seen: readonly string[]
  dropped: number
} {
  const lines = screen.split('\n')
  const out: { text: string; hits: Hit[] }[] = []
  if (kind === 'agent') {
    while (lines.length > 0 && stripTerminalSequences(lines.at(-1) ?? '').trim() === '') lines.pop()
    for (let gap = rows - lines.length; gap > 0; gap--) out.push(blank(width))
  }
  // Where the lines themselves landed, which is not the region: an agent's
  // screen is pushed down by the blanks above it, and a shell's top lines are
  // dropped off the front when there are more of them than there is room.
  const pad = out.length
  const seen = lines.slice(-rows)
  // Which row the last line captured ended on: what the cursor is counted
  // back from, and the one thing the two anchorings above disagree about.
  const last = kind === 'agent' ? rows - 1 : Math.min(lines.length, rows) - 1
  for (const line of seen) {
    out.push(
      linkers === null
        ? { text: fit(line, width), hits: [] }
        : linkedRow(line, width, skin, pointer, linkers),
    )
  }
  while (out.length < rows) out.push(blank(width))
  if (cursor) blockAt(out, last - cursor.back, cursor.column, width, skin, drawn)
  return { rows: out, pad, seen, dropped: lines.length - seen.length }
}
