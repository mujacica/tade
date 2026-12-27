import {
  EMPTY_PANE,
  emptyPaneIn,
  markRows,
  QUIET_PACE,
  turnedAt,
  turningRoom,
} from '@tade/core/tade-mark'
import type { Frame } from '../frame.ts'
import type { Hit } from '../hits.ts'
import { type AppState, shownProject } from '../model.ts'
import { MARK, type Skin } from '../skin.ts'
import { blank, type Drawn, fit, type Pointer, Row, stack } from '../ui.ts'

// The screen with no agent in front of you: the Tade mark, turning now and
// then, and under it the two things there are to press.
//
// A project you closed the last agent in is a place, not a gap — the window
// stays in it — so this is what that place looks like, and it is the first
// thing anybody sees on a machine where nothing has been started yet.
//
// **The mark, not the wordmark.** The block letters are the product's name and
// stay where the name is the point (setup, `screen.ts`); here the pane is
// waiting for work, and the mark is the same two squares the corner, the
// splash and the away view's empty pane draw — one drawing, `@tade/core`'s
// `tade-mark.ts`, with the words and presses under it (`EMPTY_PANE`).
//
// **It moves only when it turns.** It rests most of the time (`QUIET_PACE`),
// and a mark at rest asks for no frames: the window's clock sleeps until the
// next turn (`untilMoves`, `turning.ts`). Held still when the person asked for
// less motion (`Frame.reduceMotion`).
//
// **The line you type on is not here.** It is the orchestrator's, it lives in
// the orchestrator's own pane at the foot, and it stays there on every screen
// including this one: a prompt that moves is a prompt you have to look for.
// Typing here still reaches it — a printable key with no agent focused opens
// the line (`wire/keyboard.ts`) — and enter, ctrl+space and ctrl+k mean what
// they mean everywhere else. What this screen offers is the other reading,
// the one a mouse can take: `+ New agent` makes `agent-N` and opens it.

/**
 * Whether the pane shows this screen: no agent in front of you, and no plan,
 * schedule or decision in its place. `renderMain` asks it, and so does the
 * window's clock, which keeps the mark turning only while it is on screen.
 */
export function emptyShown(state: AppState, frame: Pick<Frame, 'waiting' | 'schedules'>): boolean {
  // The Inbox has the pane: its card, what is ticked, or the mark alone (`renderMain`).
  if (state.side === 'decisions') {
    if (state.ticked.length > 1) return false
    return !frame.waiting?.some((one) => one.key === state.decision)
  }
  // The Threads place draws its own pane, a thread or what to do with none.
  if (state.side === 'threads') return false
  if (state.panes.some((p) => p.task === state.focused)) return false
  if (state.showingPlan || state.plans !== null) return false
  return !frame.schedules?.some((one) => one.id === state.schedule)
}

/** What is drawn, richest first. */
interface Shown {
  /** The side the mark is drawn at (`markRows`), 1 for the corner's own `▄▀`, 0 for none. */
  side: 6 | 4 | 2 | 1 | 0
  /** Where `in <project>` goes: a row of its own under the presses, or beside them. */
  where: 'below' | 'beside'
  /** The two things to press. */
  buttons: boolean
}

/**
 * How the screen gives ground, richest first.
 *
 * The same shape the top strip's `LADDER` has, and for the same reason: what
 * fits is decided by trying, and a drawing that clips instead of stepping down
 * shows half a mark. The mark gives ground first because it is the one thing
 * here that is only decoration, down to the corner's own `▄▀`.
 *
 * The buttons give ground last, and are in every step but the empty one. They
 * are the only thing on this screen that *does* anything, and the only way off
 * it for somebody using the mouse — a keyboard reaches the line at the foot,
 * which this screen never takes away.
 */
const LADDER: readonly Shown[] = [
  { side: 6, where: 'below', buttons: true },
  { side: 4, where: 'below', buttons: true },
  { side: 2, where: 'below', buttons: true },
  { side: 2, where: 'beside', buttons: true },
  { side: 1, where: 'beside', buttons: true },
  { side: 0, where: 'beside', buttons: true },
]

/** The last step, for a pane with no rows to give at all. */
const LAST: Shown = { side: 0, where: 'beside', buttons: false }

/** Rows the mark takes at a side: the room it turns in, which is never cut. */
const markHeight = (side: Shown['side']): number =>
  side === 0 ? 0 : side === 1 ? 1 : turningRoom(side) / 2

/**
 * Rows a step takes. The mark brings the clear row under itself, and so does
 * the row of presses when the project goes under it. Counted rather than
 * sliced off at the bottom: a step that does not fit gives up a part, where
 * cutting takes the buttons off a screen that still says it has them.
 */
function rowsFor(shown: Shown, width: number): number {
  const mark = shown.side === 0 ? 0 : markHeight(shown.side) + 1
  if (!shown.buttons) return 0
  return mark + (stacks(width) ? 2 : 1) + (shown.where === 'below' ? 2 : 0)
}

/** Columns the two presses take side by side: each label and its four columns of block, and two between. */
const PRESSES = EMPTY_PANE.start.label.length + EMPTY_PANE.open.label.length + 4 + 4 + 2

/** A pane too narrow for the presses side by side has them one above the other, each whole. */
const stacks = (width: number): boolean => width < PRESSES

/** Whether a step has the columns it needs: only the mark asks, with a cell either side. */
function fitsWidth(shown: Shown, width: number): boolean {
  const columns = shown.side === 0 ? 0 : shown.side === 1 ? 2 : turningRoom(shown.side)
  return columns + 2 <= width
}

/** A row of text placed in the middle of the pane, and its hits moved with it. */
function centred(built: { text: string; hits: Hit[] }, used: number, width: number) {
  const left = Math.max(0, Math.floor((width - used) / 2))
  return {
    text: fit(`${' '.repeat(left)}${built.text}`, width),
    hits: built.hits.map((hit) => ({ ...hit, from: hit.from + left, to: hit.to + left })),
  }
}

/**
 * The mark's rows at a side: at rest under reduced motion, else where it is in
 * its turn at the frame's moment. The moment is read only here, so a pane too
 * small to turn the mark in, or held still, is a region the window can keep.
 */
function markAt(side: Shown['side'], frame: Pick<Frame, 'now' | 'reduceMotion'>): string[] {
  if (side === 0) return []
  if (side === 1) return [MARK]
  return markRows(side, frame.reduceMotion === true ? 0 : turnedAt(frame.now ?? 0, QUIET_PACE))
}

export function renderEmpty(
  state: AppState,
  frame: Pick<Frame, 'now' | 'reduceMotion' | 'looking'>,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  /**
   * The mark and nothing under it: the Inbox's pane with nothing chosen, where
   * there is nothing to start or open and no agent to show.
   */
  bare = false,
): Drawn {
  const project = state.project
  if (bare) return markAlone(frame, width, height, skin)
  const fits =
    LADDER.find((shown) => fitsWidth(shown, width) && rowsFor(shown, width) <= height) ?? LAST

  const rows: { text: string; hits: Hit[] }[] = []
  if (fits.buttons && fits.side !== 0) {
    for (const line of markAt(fits.side, frame)) {
      const row = new Row(width, skin).text(line, skin.brand)
      rows.push(centred(row.build(), row.used, width))
    }
    rows.push(blank(width))
  }

  // No look at status yet: what is in this project is unknown, so it says so.
  const where =
    frame.looking === true
      ? EMPTY_PANE.looking
      : project
        ? emptyPaneIn(shownProject(state, project))
        : null
  if (fits.buttons) {
    const start = (row: Row): Row =>
      row.button(
        EMPTY_PANE.start.label,
        { kind: 'action', name: EMPTY_PANE.start.action },
        project ? 'primary' : 'off',
      )
    const open = (row: Row): Row =>
      row.button(
        EMPTY_PANE.open.label,
        { kind: 'action', name: EMPTY_PANE.open.action },
        project ? 'rest' : 'primary',
      )
    const presses = stacks(width)
      ? [start(new Row(width, skin, pointer)), open(new Row(width, skin, pointer))]
      : [open(start(new Row(width, skin, pointer)).space(2))]
    const last = presses.at(-1)
    // Beside the presses only where it fits whole: half a project's name is a
    // different project's.
    if (last && where !== null && fits.where === 'beside' && last.used + 3 + where.length <= width)
      last.space(3).text(where, skin.hint)
    for (const row of presses) rows.push(centred(row.build(), row.used, width))
    if (fits.where === 'below') {
      rows.push(blank(width))
      const under = new Row(width, skin).text(where ?? '', skin.hint)
      rows.push(centred(under.build(), under.used, width))
    }
  }

  // A picture sits a little above the middle of what it is in: dead centre in
  // a tall window reads as low, because the eye takes the top of the pane as
  // the top of the page.
  const above = Math.max(0, Math.floor((height - rowsFor(fits, width)) * 0.42))
  const drawn = stack([...Array.from({ length: above }, () => blank(width)), ...rows])
  const room = drawn.rows.slice(0, height)
  return {
    rows: [
      ...room,
      ...Array.from({ length: Math.max(0, height - room.length) }, () => ' '.repeat(width)),
    ],
    hits: drawn.hits.filter((hit) => hit.row < height),
  }
}

/** The mark alone, the largest that fits, a little above the middle: the Inbox with nothing chosen. */
function markAlone(
  frame: Pick<Frame, 'now' | 'reduceMotion'>,
  width: number,
  height: number,
  skin: Skin,
): Drawn {
  const side =
    LADDER.find(
      (shown) => shown.side !== 0 && fitsWidth(shown, width) && markHeight(shown.side) <= height,
    )?.side ?? 0
  const rows = markAt(side, frame).map((line) => {
    const row = new Row(width, skin).text(line, skin.brand)
    return centred(row.build(), row.used, width)
  })
  const above = Math.max(0, Math.floor((height - rows.length) * 0.42))
  const out = [
    ...Array.from({ length: above }, () => ' '.repeat(width)),
    ...rows.map((r) => r.text),
  ]
  return {
    rows: [
      ...out.slice(0, height),
      ...Array.from({ length: Math.max(0, height - out.length) }, () => ' '.repeat(width)),
    ],
    hits: [],
  }
}
