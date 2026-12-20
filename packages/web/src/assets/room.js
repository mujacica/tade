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
// so with `keyboard-up`, `--room` and `--keys`, the body is that tall, the tab
// bar steps aside (it is under the keyboard anyway), and the page is put back
// where it was rather than slid. When the keyboard goes the class goes and the body is
// the screen again. A pinch zoom shrinks the visual viewport too, and is not a
// keyboard: nothing changes while the page is zoomed.
//
// Nothing here knows what device it is on: a browser whose visual viewport
// never shrinks — a desk, Android with its own resize — never sets the class.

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
  let keys = ''
  const fit = () => {
    due = null
    const zoomed = view.scale > 1.01
    const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? true
    const up = coarse && !zoomed && globalThis.innerHeight - view.height > KEYBOARD_PX
    const changed = was !== up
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
      return
    }
    const nextRoom = `${Math.round(view.height)}px`
    const nextKeys = `${Math.round(globalThis.innerHeight - view.height)}px`
    if (nextRoom !== room) root.style.setProperty('--room', nextRoom)
    if (nextKeys !== keys) root.style.setProperty('--keys', nextKeys)
    room = nextRoom
    keys = nextKeys
    // Undo Safari's slide once, when the keyboard opens. A viewport scroll after
    // that is the reader's, and must not be pulled back or laid out again.
    if (changed && (globalThis.scrollY !== 0 || view.offsetTop !== 0)) globalThis.scrollTo(0, 0)
  }
  const later = () => {
    if (due !== null) return
    due = setTimeout(fit, FIT_MS)
  }
  view.addEventListener('resize', later, { passive: true })
  view.addEventListener('scroll', later, { passive: true })
  fit()
}
