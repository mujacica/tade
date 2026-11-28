// The full view's sidebar, as this device keeps it: how wide it was dragged,
// and whether it is put away, for each way up the screen is held. The window
// on the machine keeps its own; this is the phone's copy of the window
// (`FarFace.holdSidebar`, `hideSidebar`), and never sent.
//
// **Unchosen, a narrow window starts with the list put away** (`narrow` in
// `full-fit.js`: a phone upright, the Duo's small screen) and a wide one with
// it shown, its edge where the window or the fold puts it. A press on the
// panel's List (`full-panel.js`), or a drag of the edge, is a choice and is kept here; a
// double tap or double click on the edge gives the width back.
//
// **The third thing this page keeps in `localStorage`**, beside the modes
// (`mode.js`), and like those only words and numbers the page wrote itself —
// `upright=hidden;sideways=shown:34` — read back through `sideFrom`, which
// knows nothing else, so nothing rides in on the key. Every read and write is
// in a `try`: a browser that lends no store gets the defaults, and the page is
// told why (`trouble`), which it says — a width that will not be kept is not
// one somebody should think was.
//
// Pure but for `keptSide` and `keepSide`, so a test reads the rules as a table.

import { ORIENTATIONS } from './mode.js'

/** The key the choices are kept under. */
const SIDE_KEY = 'tade.side'

/** The widest a kept width is read as, in columns: the window's own `SIDEBAR_MOST`. */
export const SIDE_MOST = 80

/**
 * The choices out of what the key holds: per orientation, `shown` or
 * `hidden`, and a width in columns after a colon. A part that is not one of
 * those is not read at all.
 */
export function sideFrom(text) {
  const side = {}
  if (typeof text !== 'string') return side
  for (const part of text.split(';')) {
    const [orientation, value = ''] = part.split('=')
    if (!ORIENTATIONS.includes(orientation)) continue
    const [shown, width] = value.split(':')
    if (shown !== 'shown' && shown !== 'hidden') continue
    const one = { hidden: shown === 'hidden' }
    if (width !== undefined) {
      if (!/^\d{1,3}$/.test(width) || Number(width) < 1 || Number(width) > SIDE_MOST) continue
      one.width = Number(width)
    }
    side[orientation] = one
  }
  return side
}

/** The choices as the key holds them, in a fixed order. */
export function sideText(side) {
  return ORIENTATIONS.filter((one) => side[one] !== undefined)
    .map((one) => {
      const { hidden, width } = side[one]
      return `${one}=${hidden ? 'hidden' : 'shown'}${width === undefined ? '' : `:${width}`}`
    })
    .join(';')
}

/**
 * How the sidebar is drawn this way up: put away or not, and its width in
 * columns, or null for the window's own (or the fold's, `fold`).
 */
export function sideFor(side, orientation, { narrow, fold = null }) {
  const chosen = side[orientation]
  return {
    hidden: chosen?.hidden ?? narrow,
    width: chosen?.width ?? fold,
  }
}

/** The choices with this way up's changed: `hidden`, a `width`, or the width given back (`width: null`). */
export function sideWith(side, orientation, change, now) {
  const was = side[orientation] ?? { hidden: now.hidden }
  const next = { hidden: change.hidden ?? was.hidden }
  const width = 'width' in change ? change.width : was.width
  if (width !== null && width !== undefined) next.width = Math.min(SIDE_MOST, Math.max(1, width))
  return { ...side, [orientation]: next }
}

/** What this device kept, or nothing where it kept nothing or cannot say — and `trouble` told why. */
export function keptSide(trouble = () => {}) {
  try {
    return sideFrom(globalThis.localStorage?.getItem(SIDE_KEY) ?? null)
  } catch (problem) {
    trouble(problem)
    return {}
  }
}

/** Keep the choices, or tell `trouble` why not: the sidebar stays as put while the page is open. */
export function keepSide(side, trouble = () => {}) {
  try {
    globalThis.localStorage?.setItem(SIDE_KEY, sideText(side))
  } catch (problem) {
    trouble(problem)
  }
}
