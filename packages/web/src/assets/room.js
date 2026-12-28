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
// so with `keyboard-up`, `--room`, `--room-top` and `--keys`. The body is that
// tall and follows the viewport's offset, which puts the composer exactly above
// the keys without scrolling the page behind it. When the keyboard goes the
// class and measurements go and the body is the screen again. A pinch zoom
// shrinks the visual viewport too, and is not a keyboard: nothing changes then.
//
// A browser whose visual viewport never shrinks never sets the class.

/** How much of the window the visual viewport must have lost to be a keyboard rather than a toolbar. */
const KEYBOARD_PX = 120

/** How long a viewport change is allowed to settle before the room is fitted. */
const FIT_MS = 40

/** The shell fitted to the room above the keyboard, now and whenever that changes. */
export function roomOn(root = document.documentElement) {
  const view = globalThis.visualViewport
  if (view === undefined || view === null) return
  /** Whether the keys were up at the last look, or null before one. */
  let was = null
  let due = null
  let room = ''
  let top = ''
  let keys = ''
  // The home-screen app's window shrinks with the keys too: measure against the
  // tallest it has been at this width, never the window as it is now.
  let wide = 0
  let tall = 0
  const fit = () => {
    due = null
    if (globalThis.innerWidth !== wide) tall = 0
    wide = globalThis.innerWidth
    tall = Math.max(tall, globalThis.innerHeight)
    const zoomed = view.scale > 1.01
    const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? true
    const up = coarse && !zoomed && tall - view.height > KEYBOARD_PX
    const changed = was !== up
    if (changed) {
      root.classList.toggle('keyboard-up', up)
      // Said once a change, for what lays itself out again around the keys (`talkPart`).
      if (was !== null) globalThis.dispatchEvent?.(new Event('tade:room'))
    }
    was = up
    if (!up) {
      if (room !== '') root.style.removeProperty('--room')
      if (top !== '') root.style.removeProperty('--room-top')
      if (keys !== '') root.style.removeProperty('--keys')
      room = ''
      top = ''
      keys = ''
      return
    }
    const nextRoom = `${Math.round(view.height)}px`
    const nextTop = `${Math.round(view.offsetTop)}px`
    const nextKeys = `${Math.max(0, Math.round(tall - view.height - view.offsetTop))}px`
    if (nextRoom !== room) root.style.setProperty('--room', nextRoom)
    if (nextTop !== top) root.style.setProperty('--room-top', nextTop)
    if (nextKeys !== keys) root.style.setProperty('--keys', nextKeys)
    room = nextRoom
    top = nextTop
    keys = nextKeys
    // Keep the layout page where the reader left it. The shell follows the
    // viewport offset instead of pulling that page back to the top.
    if (changed && (globalThis.scrollY !== 0 || view.offsetTop !== 0))
      globalThis.scrollTo(0, globalThis.scrollY)
  }
  const later = () => {
    if (due !== null) return
    due = setTimeout(fit, FIT_MS)
  }
  view.addEventListener('resize', later, { passive: true })
  view.addEventListener('scroll', later, { passive: true })
  fit()
}
