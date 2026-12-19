// GENERATED from @tade/core's tade-mark.ts by packages/web/scripts/tade-mark.ts:
// change that file and run the script, never this one. The blanks are where
// its types were, taken off so a browser can import it.
// The Tade mark, and the empty pane drawn round it: one drawing for every
// surface that shows it.
//
// The mark is the away view's favicon and tade-web's: two squares on a
// diagonal, upper right and lower left (`▞`). A cell is about twice as tall as
// it is wide, so half a cell is a square pixel, and the mark is drawn in those:
// a square of side `side` is `side` columns by half as many rows. At side 1 it
// is `▄▀`, which is the window's own corner (`MARK` in its skin, held to this
// by a test).
//
// It turns about its centre, clockwise, half a turn at a time — after which it
// is the mark again, the two squares having swapped corners — and rests
// between turns. Every pose is a function of a moment (`turnedAt`), never of
// how many times a timer fired, so a late tick jumps to where the mark should
// be rather than slowing it down, and two surfaces asked about the same moment
// draw the same pose.
//
// Who draws it:
// - the splash `tade` shows while the window opens (`cli/src/splash.ts`), at
//   `OPENING_PACE`;
// - the window's empty pane (`app/src/view/empty.ts`), at `QUIET_PACE`, with
//   `EMPTY_PANE`'s words and presses under it;
// - the away view's empty pane, which can take the same poses (`markFrames`)
//   and the same words.
//
// No import of any kind, Node's or ours: the splash reaches this before the
// check that says this Node can run Tade (`cli/src/bin.ts`), and the window's
// drawing and a browser's both may.

/** Upper half, lower half, both: a cell's two pixels, by which of them are lit. */
const HALVES = [' ', '▀', '▄', '█']         

/**
 * Each pixel is looked at in a 4 × 4 grid of points and lit where at least half
 * of them are in a square: a square at an angle is a staircase either way, and
 * this is the staircase nearest to it.
 */
const SAMPLES = 4

/**
 * The mark turned by `angle` (radians, clockwise) about the centre of a box
 * `box` pixels each way — `box` columns by `box / 2` rows.
 */
function drawn(side        , angle        , box        )           {
  const middle = box / 2
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // A point is in the mark when, turned back by `angle`, it is in one of the
  // two squares at rest: upper right and lower left of the centre.
  const inMark = (x        , y        )          => {
    const u = (x - middle) * cos + (y - middle) * sin
    const v = (y - middle) * cos - (x - middle) * sin
    return (
      (u >= 0 && u < side && v >= -side && v < 0) || (u >= -side && u < 0 && v >= 0 && v < side)
    )
  }
  const lit = (x        , y        )          => {
    let inside = 0
    for (let i = 0; i < SAMPLES; i++)
      for (let j = 0; j < SAMPLES; j++)
        if (inMark(x + (i + 0.5) / SAMPLES, y + (j + 0.5) / SAMPLES)) inside++
    return inside * 2 >= SAMPLES * SAMPLES
  }
  const rows           = []
  for (let row = 0; row < box / 2; row++) {
    let cells = ''
    for (let x = 0; x < box; x++)
      cells += HALVES[(lit(x, 2 * row) ? 1 : 0) | (lit(x, 2 * row + 1) ? 2 : 0)]
    rows.push(cells)
  }
  return rows
}

/**
 * The mark at rest and nothing round it: `2 × side` columns by `side` rows.
 * At side 1 it is one row, `▄▀`, which is how the window's corner draws it.
 */
export function restingMark(side        )           {
  return drawn(side, 0, 2 * side)
}

/**
 * The room the mark needs to turn in, in pixels each way. Its outer corners
 * are `side × √2` from the centre and point every way in a turn, and the
 * centre sits on a boundary between two rows, so that at rest the squares are
 * whole cells: whole rows either side of it, which is a multiple of four.
 */
export function turningRoom(side        )         {
  return 4 * Math.ceil((side * Math.SQRT2) / 2)
}

/**
 * The mark `turned` half-turns round from rest, in the room it turns in:
 * `turningRoom(side)` columns by half as many rows. 0 is the mark and so is 1:
 * the squares have swapped corners, and nobody can tell them apart.
 */
export function markRows(side        , turned = 0)           {
  return drawn(side, turned * Math.PI, turningRoom(side))
}

/** How the mark moves: how long it sits still, then how long half a turn takes. */
                           
                
                
 

/** While the window opens: it is there to say something is happening, so it keeps moving. */
export const OPENING_PACE           = { restMs: 600, turnMs: 800 }

/**
 * On an empty pane: nothing is happening, and the mark is the only thing that
 * moves, so it mostly rests and turns slowly — something alive in the room,
 * never something asking to be looked at.
 */
export const QUIET_PACE           = { restMs: 5_200, turnMs: 1_400 }

/** Slow at both ends: a turn that starts and settles, rather than one that jerks. */
const eased = (t        )         => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

/**
 * How many half-turns round the mark is `ms` after it was first drawn: at rest
 * (0), then turning towards 1, which is at rest again.
 */
export function turnedAt(ms        , pace          )         {
  const into = Math.max(0, ms) % (pace.restMs + pace.turnMs)
  return into < pace.restMs ? 0 : eased((into - pace.restMs) / pace.turnMs)
}

/**
 * How long after `ms` the mark next starts a turn, or 0 while it is turning:
 * what a clock that draws it waits, so a mark at rest costs no frames.
 */
export function untilMarkTurns(ms        , pace          )         {
  const into = Math.max(0, ms) % (pace.restMs + pace.turnMs)
  return into < pace.restMs ? pace.restMs - into : 0
}

/** One pose of the mark, and how long it is shown for. */
                            
            
                
 

/**
 * One whole cycle of the mark at `pace`, sampled every `stepMs`, with poses
 * that look the same run together: what a surface with no clock of the
 * window's — a page's own timer, a sprite — plays in a loop to draw exactly
 * the window's mark. The first is the long rest.
 */
export function markFrames(side        , pace          , stepMs = 100)              {
  const frames              = []
  const cycle = pace.restMs + pace.turnMs
  for (let at = 0; at < cycle; at += stepMs) {
    const rows = markRows(side, turnedAt(at, pace))
    const ms = Math.min(stepMs, cycle - at)
    const last = frames.at(-1)
    if (last?.rows.every((row, i) => row === rows[i])) last.ms += ms
    else frames.push({ ms, rows })
  }
  return frames
}

/**
 * What a pane with nothing open says, and what its two presses do: the mark,
 * turning, and under it `+ New agent` and `Open project`, and the project a new
 * agent would start in. The window's empty pane and the away view's draw these
 * words and no others, so a person sees one empty state wherever they are.
 */
export const EMPTY_PANE = {
  /** What the mark is, to somebody who cannot see it. */
  label: 'Tade: nothing is open',
  /** Starts an agent in the project below: the window's `new-agent-where`. */
  start: { label: '+ New agent', action: 'new-agent-where' },
  /** Opens a project: the window's `open-project`. */
  open: { label: 'Open project', action: 'open-project' },
  /** Said instead of the project while nothing has been looked at yet. */
  looking: 'looking…',
}         

/** The line under the presses: which project `+ New agent` starts in. */
export function emptyPaneIn(project        )         {
  return `in ${project}`
}
