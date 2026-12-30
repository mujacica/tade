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

/** How much of the window the visual viewport must have lost to be a keyboard rather than a toolbar. */
const KEYBOARD_PX = 120

/** How long a viewport change is allowed to settle before the room is fitted. */
const FIT_MS = 40

/** The glass's full height in this orientation, not the layout viewport's height.
 * Mobile Safari can scale that layout height up when content is wide; remembering
 * it as the screen made a keyboard that never closed. Screen dimensions follow
 * the orientation on some browsers and stay physical on others, so the long side
 * is the upright height and the short side the sideways one in either case. */
function glassHeight() {
  const { width, height } = globalThis.screen ?? {}
  if (!(width > 0 && height > 0)) return globalThis.innerHeight
  const landscape =
    globalThis.matchMedia?.('(orientation: landscape)')?.matches ??
    globalThis.innerWidth > globalThis.innerHeight
  return landscape ? Math.min(width, height) : Math.max(width, height)
}

/** The shell fitted to the room above the keyboard, now and whenever that changes. */
export function roomOn(root = document.documentElement) {
  const view = globalThis.visualViewport
  if (view === undefined || view === null) return
  /** Whether the keys were up at the last look, or null before one. */
  let was = null
  let due = null
  let room = ''
  let keys = ''
  const home = () => {
    if (globalThis.scrollY !== 0 || view.offsetTop !== 0) globalThis.scrollTo(0, 0)
  }
  const fit = () => {
    due = null
    const tall = glassHeight()
    const zoomed = view.scale > 1.01
    const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? true
    const up = coarse && !zoomed && tall - view.height > KEYBOARD_PX
    const changed = was !== up
    const closing = was === true && !up
    if (changed) {
      root.classList.toggle('keyboard-up', up)
      // Said once a change, for what lays itself out again around the keys (`talkPart`).
      if (was !== null) globalThis.dispatchEvent?.(new Event('tade:room'))
    }
    was = up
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
  fit()
}
