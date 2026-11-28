// How big the full view draws the window on this screen (§10 T4 of the Duo
// plan): the type size, and the columns and rows that come of it. The window
// lays itself out for whatever terminal it is given, so what is decided here is
// only how big a cell is — and from that, how many there are.
//
// **One cell width sideways, on every phone.** The plan asks for about 130
// columns on the Duo's large screen sideways (951 CSS px) and about 80 on its
// small one (594 px once the camera column is taken): both are a cell of about
// 7.35 px, which is the type at about 12 px in a monospace face. So the cell is
// that width wherever the screen is a terminal's shape, and a slab phone
// sideways (750–930 px) gets 100–125 columns of the same type rather than type
// scaled to some count. Upright the window wants more than the width allows, so
// the type comes down to fit at least `UPRIGHT_COLUMNS`, never below `SMALLEST`.
//
// **The fold, with no API.** On the large screen sideways the fold is the
// centre line, wherever the phone is folded — the Duo's inner screen folds at
// 475.5 of 951 — and the browser cannot tell book pose from flat until WebKit
// turns Viewport Segments on (the plan's §2). So on that screen the sidebar's
// edge is put on the centre column always, which is right in either pose:
// `book` is a touch screen sideways, at least `BOOK_WIDTH` wide and no wider
// than `BOOK_ASPECT` times its height — the Duo's inner screen (951 × 669,
// 1.42), and never a slab phone sideways (932 × 430, 2.2). **Never a desk**: a
// laptop's browser at 1280 × 800 is that shape too, and its sidebar was put
// on the centre column, half the window, with no way to make it narrower.
//
// **Narrow** is a window of fewer than `NARROW_COLUMNS`: a phone held upright,
// or the Duo's small screen. There the list and the agent are not both
// readable side by side, so the sidebar starts put away behind a press in the
// header (`full-side.js`), as a phone's own apps keep a drawer.
//
// Pure: numbers in, numbers out, so the table in `test/full-fit.test.ts` is the
// whole of it. The page measures what one character of its face is at 1 px of
// type (`ratio`, about 0.6) and how tall a line is (`lead`) and hands both in.

/** The width of a cell wherever the screen is sideways: about 12 px type. */
export const CELL = 7.35

/** The fewest columns the window is drawn in upright, where the type comes down to fit. */
export const UPRIGHT_COLUMNS = 64

/** The smallest type, in px, however narrow the screen. */
export const SMALLEST = 9

/** The type the window's fewest rows may bring it down to, and no further, with the keyboard up. */
export const TINY = 6

/** The largest type, in px, however wide. */
export const LARGEST = 16

/** A screen at least this wide sideways, and no wider than `BOOK_ASPECT` times its height, folds. */
export const BOOK_WIDTH = 800
export const BOOK_ASPECT = 1.6

/** Fewer columns than this and the sidebar starts put away. */
export const NARROW_COLUMNS = 90

/** The fewest columns and rows the window can be laid out in (`layout.ts`'s minimum and its door's). */
const LEAST = { columns: 33, rows: 9 }

/**
 * The type, the columns and the rows for a room of `width` × `height` CSS px,
 * and where the sidebar's edge goes: `sidebar` is a column count on the large
 * screen sideways, and null everywhere else, where the window's own is kept.
 *
 * `screen` is the whole of the glass, which says how the phone is held and
 * whether it folds; the room is what is left of it for the window, under the
 * header and above the keys — and above the keyboard, which leaves an upright
 * phone a room wider than it is tall without turning it sideways. `touch` is
 * whether the screen is one a finger is the pointer of: only one can fold.
 */
export function fitOf({
  width,
  height,
  screen = { width, height },
  ratio = 0.6,
  lead = 1.2,
  touch = true,
}) {
  const sideways = screen.width > screen.height
  const cell = sideways ? CELL : Math.min(CELL, width / UPRIGHT_COLUMNS)
  // To the hundredth of a pixel, as the grid is given it, so the columns are counted in that.
  let font = Math.round(clamp(cell / ratio, SMALLEST, LARGEST) * 100) / 100
  // A room too short for the window's fewest rows — the keyboard up on a phone
  // held sideways — brings the type down until they fit, rather than drawing
  // the window's foot under the keys.
  if (height / (font * lead) < LEAST.rows) {
    font = Math.max(TINY, Math.floor((height / (LEAST.rows * lead)) * 100) / 100)
  }
  const across = font * ratio
  const tall = font * lead
  const columns = Math.max(LEAST.columns, Math.floor(width / across))
  const rows = Math.max(LEAST.rows, Math.floor(height / tall))
  const book =
    touch && sideways && screen.width >= BOOK_WIDTH && screen.width / screen.height <= BOOK_ASPECT
  return {
    font,
    columns,
    rows,
    book,
    narrow: columns < NARROW_COLUMNS,
    sidebar: book ? foldAt(columns) : null,
  }
}

/**
 * The column under the centre of the glass, for a grid whose first column is
 * `left` CSS px from the glass's edge and whose cells are `cell` wide: where
 * the sidebar's edge goes in book pose. Not always the centre column of the
 * grid, which sits beside the panel's handle rather than in the middle.
 */
export function foldUnder({ glass, left, cell, columns }) {
  if (!(cell > 0)) return foldAt(columns)
  const at = Math.floor((glass / 2 - left) / cell)
  return Math.max(0, Math.min(columns - 1, at))
}

/**
 * The sidebar's width that puts its edge on the centre column. The window
 * draws `sidebar` columns, the edge, then the pane: so the edge is at column
 * `sidebar`, counted from nought, and the centre of `columns` is half of it.
 */
export function foldAt(columns) {
  return Math.floor(columns / 2)
}

function clamp(n, least, most) {
  return Math.min(most, Math.max(least, n))
}
