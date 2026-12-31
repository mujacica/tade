// The screen as it is now. A strip down the right the screens' rail may stand
// in (`asideOf`), from what the browser says — its safe-area insets and its
// viewport segments — never which device it is; and a paint whenever any of
// what the stylesheets lay the page out by changes (`LAYOUT_QUERIES`), so a page
// turned into a shape is drawn exactly as one that opened in it.

import { ASIDE_PX, asideOf, foldScreen, pocketScreen, railRight } from './frame.js'

/** The insets as the page's own CSS has them (`--sal`, `--sar`), in pixels. */
function insetsOf(probe) {
  const style = getComputedStyle(probe)
  return {
    top: Number.parseFloat(style.paddingTop) || 0,
    left: Number.parseFloat(style.paddingLeft) || 0,
    right: Number.parseFloat(style.paddingRight) || 0,
  }
}

/** A fold's two halves side by side, as `segments.css` asks it. */
export const SPLIT = '(horizontal-viewport-segments: 2), (spanning: single-fold-vertical)'

/** Compact, as `side.css` lays it out: the Inbox's list gives way to what is opened over it. */
const COMPACT =
  '(min-width: 721px) and (max-width: 1100px), (min-width: 721px) and (pointer: coarse)'

/** Compact and pushed over the Inbox: its list, and the list's heading, are not drawn. */
export const overInbox = () =>
  globalThis.matchMedia(COMPACT).matches &&
  document.body.classList.contains('on-inbox') &&
  document.body.classList.contains('pushed')

/** The queries the stylesheets lay the page out by: a paint follows each one's change. */
export const LAYOUT_QUERIES = [
  '(max-width: 720px)',
  '(max-width: 1100px)',
  '(max-height: 520px)',
  '(pointer: coarse)',
  '(orientation: landscape)',
  SPLIT,
]

/** Paint again whenever the screen's shape changes: any of the queries, its size, its turn. */
export function layoutOn(paint) {
  for (const query of LAYOUT_QUERIES)
    globalThis.matchMedia?.(query)?.addEventListener?.('change', paint)
  globalThis.addEventListener('resize', paint, { passive: true })
  globalThis.addEventListener('orientationchange', paint, { passive: true })
  asideOn(document.documentElement, paint)
}

/** A fold's halves either way: a change of either is a change of where the screens stand. */
const SEGMENTED = [SPLIT, '(vertical-viewport-segments: 2), (spanning: single-fold-horizontal)']

/** Where the screens' own navigation is drawn, with its Tade button beside the work. */
const NAV_TADE = '(max-width: 1100px), (pointer: coarse)'
/** A touch shape with room for the terminals' row, not a phone, Duo or short landscape. */
export const TERMINAL_ROW = '(min-width: 721px) and (min-height: 521px) and (pointer: coarse)'
export const terminalRowShape = (root = document.documentElement) =>
  globalThis.matchMedia?.(TERMINAL_ROW)?.matches === true && !root.classList.contains('rail-right')

/** A phone or a Duo, as the root last said (`pocketScreen`): its boxes have no model press in them. */
export const onPocket = () =>
  globalThis.document?.documentElement?.classList?.contains('pocket') === true

/** `has-aside`, `rail-right`, `pocket`, `has-brow`, `nav-tade`, `terminal-row` and `--aside` on the root, now and whenever the screen changes; `changed` hears each change. */
export function asideOn(root = document.documentElement, changed = () => {}) {
  if (typeof getComputedStyle !== 'function') return
  const probe = document.createElement('div')
  probe.className = 'aside-probe'
  probe.setAttribute('aria-hidden', 'true')
  document.body.append(probe)
  let was = ''
  const fit = () => {
    // Today's browsers say them on `viewport` (the Viewport Segments API); older ones elsewhere.
    const said =
      globalThis.viewport?.segments ??
      globalThis.visualViewport?.segments ??
      globalThis.getWindowSegments?.() ??
      []
    const segments = [...said].map((one) => ({
      left: one.left ?? one.x ?? 0,
      top: one.top ?? one.y ?? 0,
      width: one.width ?? 0,
    }))
    const insets = insetsOf(probe)
    const width = asideOf({ ...insets, segments })
    const right = railRight(width, segments, globalThis.screen)
    const pocket = pocketScreen({
      coarse: globalThis.matchMedia?.('(pointer: coarse)')?.matches === true,
      right,
      screen: globalThis.screen,
    })
    // A Duo's strip along the top: the status pill at its right, the rest the page's to draw in.
    const brow = insets.top >= ASIDE_PX && foldScreen(globalThis.screen)
    // Phones, Duo and narrow windows already have a Tade button in their navigation. The
    // terminal-row shape is the exception: its navigation keeps the row beside the work.
    const terminalRow = globalThis.matchMedia?.(TERMINAL_ROW)?.matches === true && !right
    const navTade = globalThis.matchMedia?.(NAV_TADE)?.matches === true
    const shape = `${width} ${right} ${navTade} ${brow} ${terminalRow} ${pocket}`
    if (shape === was) return
    was = shape
    root.classList.toggle('has-aside', width > 0)
    root.classList.toggle('rail-right', right)
    root.classList.toggle('pocket', pocket)
    root.classList.toggle('has-brow', brow)
    root.classList.toggle('nav-tade', navTade)
    root.classList.toggle('terminal-row', terminalRow)
    if (width > 0) root.style.setProperty('--aside', `${width}px`)
    else root.style.removeProperty('--aside')
    changed()
  }
  globalThis.addEventListener('resize', fit, { passive: true })
  globalThis.addEventListener('orientationchange', fit, { passive: true })
  globalThis.visualViewport?.addEventListener?.('resize', fit, { passive: true })
  // A fold can come with the page away, and its events with it: looked at again on the way back.
  document.addEventListener('visibilitychange', fit)
  globalThis.navigator?.devicePosture?.addEventListener?.('change', fit)
  for (const query of [...SEGMENTED, NAV_TADE, TERMINAL_ROW])
    globalThis.matchMedia?.(query)?.addEventListener?.('change', fit)
  fit()
}
