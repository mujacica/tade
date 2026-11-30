// What the full view (`full.js`) asks of the window's drawing, and what it does
// where the drawing it was given cannot answer.
//
// **The page and the drawing are two ages of the same code.** `full.js` is one
// of the away page's files, read from disk and live-reloaded where Tade runs
// from its repository (`reloading.ts`); the drawing it imports is the running
// window's, built once at the first `/draw/` and kept for as long as that
// window is open (`drawn.ts`). An agent that commits a new `FarFace` method and
// the `full.js` line calling it leaves a window started earlier serving the
// face without it to a page that calls it: on 30 Nov 2026 that was
// `TypeError: held.face?.hideSidebar is not a function`, and the whole view
// was one line of that.
//
// So the page asks rather than assumes. What it cannot draw without is
// `NEEDED`, and a face missing one is drawn as nothing but the restart bar.
// Everything else is `OPTIONAL`: a stand-in that does nothing, and the sentence
// saying what goes with it — the window still drawn, and the reason said.
// Read off the face itself, never a version number somebody has to bump.

/** What answers a press that did nothing. */
const NOTHING = Object.freeze({ intents: [], looked: false, draw: false })

/** What the window's drawing module must export, and the face it makes must answer, for anything to be drawn. */
export const NEEDED = Object.freeze({
  module: ['FarFace', 'LastFrame', 'setCapabilities', 'skin'],
  face: ['take', 'lost', 'looking', 'rev', 'draw', 'open', 'tap', 'swipe', 'key'],
})

/**
 * The face's methods the page can go without: what stands in for each, and
 * what that costs here, in the page's own words.
 */
export const OPTIONAL = Object.freeze({
  hideSidebar: { stands: () => undefined, costs: 'the projects list cannot be put away' },
  holdSidebar: { stands: () => undefined, costs: 'the list keeps the window’s own width' },
  sidebarDrawn: { stands: () => null, costs: 'a width dragged is not kept' },
  grab: { stands: () => null, costs: 'edges and scrollbars cannot be dragged' },
  drag: { stands: () => NOTHING, costs: 'edges and scrollbars cannot be dragged' },
  letGo: { stands: () => NOTHING, costs: 'edges and scrollbars cannot be dragged' },
  shapeAt: { stands: () => 'default', costs: 'the pointer does not change over an edge' },
  hover: { stands: () => NOTHING, costs: 'nothing lights under the mouse' },
  targetAt: { stands: () => null, costs: 'choosing an agent does not put the list away' },
})

/**
 * The drawing as the page may use it.
 *
 * `tade` is the imported module, `make` builds a face from it. What comes back
 * is `{ face, missing, cannot }`: `cannot` names what the drawing lacks that
 * nothing is drawn without (and `face` is null), `missing` the optional
 * methods the face stood in for. Never throws for a drawing that is merely
 * older; a face whose constructor throws is the caller's to catch.
 */
export function drawingOf(tade, make) {
  const absent = NEEDED.module.filter((name) => tade?.[name] === undefined)
  if (absent.length > 0) return { face: null, missing: [], cannot: absent }
  const face = make(tade)
  const cannot = NEEDED.face.filter((name) => !(name in face))
  if (cannot.length > 0) return { face: null, missing: [], cannot }
  const missing = Object.keys(OPTIONAL).filter((name) => typeof face[name] !== 'function')
  for (const name of missing) face[name] = OPTIONAL[name].stands
  return { face, missing, cannot: [] }
}

/**
 * The restart bar's line for a drawing older than the page: one line, because
 * the bar is above the window and a sideways phone has few rows to give it.
 * The whole of what it costs is `olderSaid`'s, in the panel.
 */
export function olderBar(drawn) {
  if (drawn.cannot.length > 0) return 'The window cannot be drawn here until Tade restarts.'
  if (drawn.missing.length === 0) return ''
  return 'This page is newer than the window it draws: a few presses do nothing until Tade restarts.'
}

/** What the page says about a drawing older than itself: what it lacks, and what that costs. */
export function olderSaid(drawn) {
  if (drawn.cannot.length > 0) {
    return `The window cannot be drawn here: the machine’s Tade serves a drawing older than this page (it has no ${drawn.cannot.join(', ')}).`
  }
  if (drawn.missing.length === 0) return ''
  const costs = [...new Set(drawn.missing.map((name) => OPTIONAL[name].costs))]
  return `The machine’s Tade serves a drawing older than this page, so here ${costs.join('; ')}.`
}

/**
 * What the stream's `epoch` means for a page whose drawing came from `mine`:
 * which start of the server it is talking to now (`told`), and whether the
 * page must be drawn again from that one's drawing.
 *
 * A connection that blinked is the same start, and loses nothing. Another
 * start is a Tade that went and came back, however it went (a restart
 * pressed here, one at the machine, a crash), and what this page imported is
 * the drawing of the one that went.
 *
 * A page whose document said nothing (`''`: drawn by a Tade from before the
 * epoch was written in) takes the first it is told, unless an earlier stream
 * of this page opened and said none (`unsaid`): then that earlier Tade had no
 * epoch, and one that tells one is another start — the way a window started
 * before 30 Nov 2026 is restarted onto this code.
 */
export function epochAgain(mine, told, unsaid = false) {
  if (typeof told !== 'string' || told === '') return { epoch: mine, reload: false }
  if (mine === '') return { epoch: told, reload: unsaid }
  return { epoch: mine, reload: told !== mine }
}
