// What the terminal shows while the window opens: the Tade mark, turning, over
// the name as the window writes it.
//
// The mark is the away view's favicon, the window's corner at its smallest and
// its empty pane larger: it turns half a turn at a time and rests between.
// Every pose is a function of how long the splash has been up (`turnedAt`),
// never of how many times a timer fired: opening loads Tade's code on this
// same thread, so a tick lands late, and a late tick jumps to where the mark
// should be rather than slowing it down.
//
// The drawing itself is `@tade/core/tade-mark`'s, which the window's empty pane
// and the away view draw too; this is where it goes and how it is painted.
//
// Pure, and no dependency but `tade-mark.ts`, which has none: `bin.ts` reaches
// it before the check that says this Node can run Tade. The clock and the
// terminal are `opening.ts`'s.

import {
  markRows,
  OPENING_PACE,
  restingMark,
  turnedAt as turnedAtPace,
  turningRoom,
} from '@tade/core/tade-mark'

export { markRows, restingMark, turningRoom }

/** How a terminal can paint: not at all, its sixteen colours, or the 256 the window uses. */
export type Palette = 'none' | '16' | '256'

/** The name as the window's corner spells it (`markLabel`): letters apart, two columns of ground each side. */
export const WORD = '  T A D E  '

/**
 * The sides the mark is drawn at, largest first. Even, so that at rest each
 * square is whole cells and only a square part of the way round is in halves.
 */
const SIDES = [6, 4, 2] as const

/** How long the mark sits still between turns, and how long half a turn takes. */
export const REST_MS = OPENING_PACE.restMs
export const TURN_MS = OPENING_PACE.turnMs

/** How many half-turns round the mark is `ms` after it was first drawn: at rest, then turning. */
export const turnedAt = (ms: number): number => turnedAtPace(ms, OPENING_PACE)

/** The room the terminal has, in cells. */
export interface Room {
  columns: number
  rows: number
}

/** Where the mark turns and where the word goes in a room, 0-based. */
export interface Placed {
  side: number
  /** The top left of the room the mark turns in (`turningRoom`). */
  top: number
  left: number
  wordRow: number
  wordLeft: number
}

/**
 * The largest mark that fits, with room to turn, the word under it and a cell
 * of margin all round, centred; null where none does, and a line is said
 * instead. A terminal that reports no size at all — a container's, say — is a
 * room nothing fits in.
 *
 * The word sits right under the room the mark turns in, which at rest leaves
 * the mark two rows above it: the room it needs for its corners as they go
 * past straight down.
 */
export function placed(room: Room): Placed | null {
  for (const side of SIDES) {
    const box = turningRoom(side)
    const tall = box / 2 + 1
    if (room.columns < Math.max(box, WORD.length) + 2 || room.rows < tall + 2) continue
    const top = Math.floor((room.rows - tall) / 2)
    return {
      side,
      top,
      left: Math.floor((room.columns - box) / 2),
      wordRow: top + box / 2,
      wordLeft: Math.floor((room.columns - WORD.length) / 2),
    }
  }
  return null
}

/**
 * How this terminal can paint. `reported` is what Node read out of `TERM` and
 * `COLORTERM` (`getColorDepth`: 1, 4, 8 or 24 bits), and `NO_COLOR` is read the
 * way the window's skin reads it. Nothing here is ever painted in more than 256
 * colours, because the window's amber is one of the 256 — `#ffaf00` exactly.
 */
export function paletteOf(env: NodeJS.ProcessEnv, reported: number | undefined): Palette {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return 'none'
  const depth = reported ?? 8
  return depth >= 8 ? '256' : depth >= 4 ? '16' : 'none'
}

const RESET = '\x1b[0m'

/** The window's amber (214), or the nearest of sixteen. */
const AMBER: Record<Palette, string> = { '256': '\x1b[38;5;214m', '16': '\x1b[33m', none: '' }

/**
 * The word on its block: what `COLOUR.mark('TADE')` draws, byte for byte —
 * amber ground, the window's dark ink (233), bold. Sixteen colours have no
 * dark ink but black, and bold black is grey on some of them, so it is plain.
 */
const BLOCK: Record<Palette, string> = {
  '256': '\x1b[48;5;214m\x1b[38;5;233m\x1b[1m',
  '16': '\x1b[43m\x1b[30m',
  none: '',
}

const painted = (code: string, text: string): string =>
  code === '' ? text : `${code}${text}${RESET}`

/** Move to a cell, 0-based. */
const to = (row: number, column: number): string => `\x1b[${row + 1};${column + 1}H`

/**
 * The mark at a pose, each of its rows written over the one before at its full
 * width, so nothing is cleared between two frames and nothing flickers.
 *
 * Never wrapped in a synchronized update (`?2026`), as pi-tui's frames are:
 * `pnpm bench open` takes the end of the first one as the window's first frame.
 */
export function markBytes(at: Placed, rows: readonly string[], palette: Palette): string {
  return rows.map((row, i) => `${to(at.top + i, at.left)}${painted(AMBER[palette], row)}`).join('')
}

/** The whole of it: the screen cleared, the word under where the mark goes, and the mark. */
export function splashBytes(at: Placed, rows: readonly string[], palette: Palette): string {
  return `\x1b[2J${to(at.wordRow, at.wordLeft)}${painted(BLOCK[palette], WORD)}${markBytes(at, rows, palette)}`
}
