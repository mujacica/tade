// The full view's commands (§10 T4 of the Duo plan): one panel pulled out of
// the screen's right edge, so the window has the whole of the glass.
//
// There was a bar above the window (the switch, List, Type) and a row of keys
// under it, and on a phone the two took four of the window's rows for good.
// Now there is a **handle**: a narrow tab in a gutter of its own at the right
// edge (`--fv-gutter`), which the window is drawn beside and never under. A
// tap on it, or a pull leftwards, brings the panel out over the window; a
// tap on the handle again, a tap anywhere on the window, or Escape puts it
// back. In it: the way back to the overview, the projects list put away or
// shown, the keyboard, the keys a phone has none of, and what the page last
// had to say — room for more without spending a row.
//
// **Where the handle sits**: low on the right, above the home indicator and
// clear of a rounded corner, which is below where an iPhone held sideways has
// its camera in the same band. What the page says while the panel is in is
// a dot on the handle and a line for a few seconds at the top that no press
// is under (`toast`), and whole in the panel until it is said otherwise.
//
// A press on a key keeps the focus where it was (`full-keys.js`), so the
// phone's keyboard stays up and the panel stays out while keys are pressed.

import { el, into, textIn } from './dom.js'

/** How long a word the page says shows over the window before it is the panel's alone. */
const TOAST_MS = 5_000

/** How far a finger pulls the handle leftwards for the panel to come out, in CSS px. */
const PULL = 16

/**
 * The handle and the panel in `host`, holding `parts` — the presses, in the
 * order drawn — and a node `keys` the key row is built in. What the page gets
 * back opens and closes it and says its words.
 */
export function panelOn(host, parts) {
  const panel = el('aside', {
    class: 'fv-panel ui-panel',
    attrs: { id: 'fv-panel', 'aria-label': 'Commands' },
  })
  panel.hidden = true
  const said = el('p', { class: 'fv-said', attrs: { role: 'status' } })
  const keys = el('div', { class: 'fv-keys', attrs: { role: 'group', 'aria-label': 'Keys' } })
  into(panel, ...parts, keys, said)

  const handle = el('button', {
    class: 'fv-handle',
    attrs: {
      type: 'button',
      'aria-label': 'Commands',
      'aria-expanded': 'false',
      'aria-controls': 'fv-panel',
    },
  })
  into(handle, el('span', { class: 'fv-grip', attrs: { 'aria-hidden': 'true' } }))
  const toast = el('p', { class: 'fv-toast ui-panel', attrs: { 'aria-hidden': 'true' } })
  into(host, panel, handle, toast)

  let toastTimer = 0
  const isOpen = () => !panel.hidden
  const open = () => {
    panel.hidden = false
    handle.setAttribute('aria-expanded', 'true')
  }
  const close = () => {
    panel.hidden = true
    handle.setAttribute('aria-expanded', 'false')
  }
  const toggle = () => (isOpen() ? close() : open())

  // A tap is a toggle; a pull leftwards opens it, as a drawer comes out.
  let pull = null
  handle.addEventListener('pointerdown', (event) => {
    pull = { x: event.clientX, opened: false }
    // The keyboard stays up, and the field keeps the keys, while the handle is pressed.
    event.preventDefault()
  })
  handle.addEventListener('pointermove', (event) => {
    if (pull === null || pull.opened || pull.x - event.clientX < PULL) return
    pull.opened = true
    open()
  })
  handle.addEventListener('pointerup', () => {
    const was = pull
    pull = null
    if (was?.opened) return
    toggle()
  })
  handle.addEventListener('pointercancel', () => {
    pull = null
  })
  // A keyboard's press on a focused handle comes as a click with no pointer before it.
  handle.addEventListener('click', (event) => {
    if (event.detail === 0) toggle()
  })
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    close()
    handle.focus({ preventScroll: true })
  })

  /** What the page has to say, or nothing: whole in the panel, briefly over the window, a dot on the handle. */
  function say(words) {
    textIn(said, words)
    handle.classList.toggle('has-said', words !== '')
    clearTimeout(toastTimer)
    textIn(toast, words)
    toast.classList.toggle('is-shown', words !== '')
    if (words !== '') toastTimer = setTimeout(() => toast.classList.remove('is-shown'), TOAST_MS)
  }

  return { node: panel, handle, keys, open, close, isOpen, say }
}
