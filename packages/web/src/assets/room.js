// The room the keyboard leaves on a phone.
//
// **iOS does not shrink the page when the keyboard comes up**: the window keeps
// its height and only the visual viewport — what is actually on the glass —
// shrinks to the room above the keyboard. A page whose body is the screen
// (`frame.css`) then has its foot, the box being typed in and the tab bar,
// under the keyboard, and Safari slides the whole page up to show the box,
// taking the header and the top of the conversation off the screen with it.
//
// So while the keyboard is up the shell is the room above it: the root says
// so with `keyboard-up`, `--room` and `--keys`. The body stays at the top and
// is that tall, and the page scroll goes back to nought, so Safari cannot carry
// the header off the glass or leave it down after the keys close. When the
// keyboard goes the class and measurements go and the body is the screen again.
// A pinch zoom shrinks the visual viewport too, and is not a keyboard: nothing
// changes then.
//
// A browser whose visual viewport never shrinks never sets the class.
//
// **An iPhone's home-screen app can be laid out short of the glass**: under a
// translucent status bar iOS starts the page at the very top and still takes the
// bar's height off it, so `100dvh` and `bottom: 0` both end that much above the
// foot (440 × 956 laid out 894 tall, 62 of status bar) with nothing under the tab
// bar. `--glass` is the screen's own height, and the document is made that tall.
//
// **iOS answers that**: once the document reaches the glass's foot it gives the page
// the whole glass, so `innerHeight`, `100dvh`, `bottom: 0` and the body all grow by the
// same 62, and it takes them back when the document shrinks (seen on iOS 27.2). A gap
// judged by any of those is judged by its own answer: what was given back came and went
// without end and the page jumped with it (31 Dec). The root's `clientHeight` stays 894
// through all of it, so the gap is read off that. And what is given is the screen's height
// in pixels, never a viewport unit with the gap added: `dvh` moves with the answer, and
// `svh` was 894 in one page and 956 in another on the same phone.

/** How much of the window the visual viewport must have lost to be a keyboard rather than a toolbar. */
const KEYBOARD_PX = 120

/** The most a device keeps beside the page: an iPhone Duo's strip is 84. */
const STRIP_PX = 96

/** How long a viewport change is allowed to settle before the room is fitted. */
const FIT_MS = 40

/** How often `--glass` may change at one width before it is left off: once to be given, once to be
 * let go. A band under the bar is better than a page that never stands still. */
const SHORT_MOVES = 2

/** The glass's full height in this orientation, not the layout viewport's height.
 * Mobile Safari can scale that layout height up when content is wide; remembering
 * it as the screen made a keyboard that never closed. Screen dimensions follow
 * the orientation on some browsers and stay physical on others, so the long side
 * is the upright height and the short side the sideways one in either case.
 *
 * A page that is not as wide as that screen is on another: folding an iPhone Duo
 * leaves `screen` the display the app opened on (466 × 678 said of an 867 × 669
 * page, iOS 27.2). Then it is the tallest the glass has been at this width. */
function glassHeight(tallest = globalThis.innerHeight) {
  const { width, height } = globalThis.screen ?? {}
  if (!(width > 0 && height > 0)) return globalThis.innerHeight
  const landscape =
    globalThis.matchMedia?.('(orientation: landscape)')?.matches ??
    globalThis.innerWidth > globalThis.innerHeight
  const across = landscape ? Math.max(width, height) : Math.min(width, height)
  const beside = across - globalThis.innerWidth
  if (beside < 0 || beside > STRIP_PX) return tallest
  return landscape ? Math.min(width, height) : Math.max(width, height)
}

/** The glass's height where iOS laid a home-screen app's page out short of it by the
 * status bar's height exactly, or nought. Any other difference is a window that is not the whole screen (an iPad's),
 * and Safari's own tab ends at its toolbar. */
function glassOf(root) {
  if (globalThis.navigator?.standalone !== true) return 0
  if (typeof getComputedStyle !== 'function') return 0
  const bar = Number.parseFloat(getComputedStyle(root).getPropertyValue('--sat')) || 0
  // The one height `--glass` cannot move (the top of this file). On another screen, no gap.
  const laid = root.clientHeight
  const glass = glassHeight(laid)
  return bar > 0 && Math.abs(glass - laid - bar) <= 1 ? glass : 0
}

/** The shell fitted to the room above the keyboard, now and whenever that changes. */
export function roomOn(root = document.documentElement) {
  const view = globalThis.visualViewport
  if (view === undefined || view === null) return
  /** Whether the keys were up at the last look, or null before one. */
  let was = null
  let due = null
  let wide = 0
  let tallest = 0
  let room = ''
  let keys = ''
  let glass = 0
  let moves = 0
  const home = () => {
    if (globalThis.scrollY !== 0 || view.offsetTop !== 0) globalThis.scrollTo(0, 0)
  }
  const fit = () => {
    due = null
    const zoomed = view.scale > 1.01
    if (globalThis.innerWidth !== wide) {
      tallest = 0
      moves = 0
    }
    wide = globalThis.innerWidth
    if (!zoomed) tallest = Math.max(tallest, view.height)
    const tall = glassHeight(tallest)
    const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? true
    const up = coarse && !zoomed && tall - view.height > KEYBOARD_PX
    const changed = was !== up
    const closing = was === true && !up
    const keysMoved = changed && was !== null
    if (changed) {
      root.classList.toggle('keyboard-up', up)
      // Said once a change, for what lays itself out again around the keys (`talkPart`).
      if (keysMoved) globalThis.dispatchEvent?.(new Event('tade:room'))
    }
    was = up
    // With the keys up the room above them is the height, and nothing is held to the glass's foot.
    const nextGlass = up ? 0 : glassOf(root)
    // The keys coming and going are a person's, so what they move is not counted.
    if (nextGlass !== glass && (keysMoved || moves < SHORT_MOVES)) {
      if (!keysMoved) moves += 1
      if (nextGlass === 0) root.style.removeProperty('--glass')
      else root.style.setProperty('--glass', `${nextGlass}px`)
      glass = nextGlass
    }
    if (!up) {
      if (room !== '') root.style.removeProperty('--room')
      if (keys !== '') root.style.removeProperty('--keys')
      room = ''
      keys = ''
      if (closing) home()
      return
    }
    const nextRoom = `${Math.round(view.height)}px`
    const nextKeys = `${Math.max(0, Math.round(tall - view.height))}px`
    if (nextRoom !== room) root.style.setProperty('--room', nextRoom)
    if (nextKeys !== keys) root.style.setProperty('--keys', nextKeys)
    room = nextRoom
    keys = nextKeys
    // Both events are read, not just the focus change: iOS can scroll during
    // the keyboard animation, and rotation can arrive between the two events.
    home()
  }
  const later = () => {
    if (due !== null) return
    due = setTimeout(fit, FIT_MS)
  }
  view.addEventListener('resize', later, { passive: true })
  view.addEventListener('scroll', later, { passive: true })
  // iOS can give the page its whole height back with a turn, and the glass's not move.
  globalThis.addEventListener?.('resize', later, { passive: true })
  // Back from the background is a new start: iOS may have laid the page out again meanwhile.
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    moves = 0
    later()
  })
  fit()
}
