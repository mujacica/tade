// A picture opened whole, over the page, read the first time one is pressed
// (`picture-open.js`, which is on the first visit and this is not): Tade's conversation, an agent's, a
// document's. **Never the page going to the picture's own address**, which in
// a home-screen app is a white page with no way back (no Back button, no
// address bar). A dark ground, the picture fitted to the screen, a close press
// inside the safe areas, and closed by that press, a tap on the ground, Escape
// or a swipe down. Pinch zooms it, as the browser zooms anything: the page lets
// it (`touch-action: pinch-zoom`) and the swipe gives way to two fingers.

import { el, into } from '../dom.js'
import { button } from './make.js'

/** How far a finger must pull it down before it lets go, in pixels. */
export const SWIPE_CLOSES = 96

/** Whether a drag down this far, at this angle, with this many fingers, closes it. */
export const swipeCloses = ({ down, across, fingers }) =>
  fingers === 1 && down >= SWIPE_CLOSES && Math.abs(across) < down

let made = null

/** Its sheet, linked once and waited for, so it is never seen unstyled. */
function styled() {
  if (document.querySelector('.picture-view-sheet')) return Promise.resolve()
  return new Promise((done) => {
    const link = document.createElement('link')
    link.setAttribute('class', 'picture-view-sheet')
    link.setAttribute('rel', 'stylesheet')
    link.setAttribute('href', '/assets/next/picture-view.css')
    link.addEventListener('load', done)
    link.addEventListener('error', done)
    document.head.append(link)
  })
}

function viewer() {
  if (made !== null) return made
  const node = el('dialog', { class: 'picture-view', attrs: { 'aria-label': 'Picture' } })
  const img = el('img', { class: 'picture-whole', attrs: { alt: '' } })
  const close = button('', { kind: 'picture-close', icon: 'close', label: 'Close the picture' })
  close.addEventListener('click', () => node.close())
  into(node, img, close)
  // A tap on the ground closes it; a tap on the picture does not.
  node.addEventListener('click', (event) => {
    if (event.target === node) node.close()
  })
  node.addEventListener('cancel', (event) => {
    event.preventDefault()
    node.close()
  })
  node.addEventListener('close', () => {
    img.removeAttribute('src')
    img.style.transform = ''
    node.remove()
  })
  let from = null
  let fingers = 0
  node.addEventListener(
    'touchstart',
    (event) => {
      fingers = event.touches.length
      from = fingers === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
    },
    { passive: true },
  )
  node.addEventListener(
    'touchmove',
    (event) => {
      fingers = Math.max(fingers, event.touches.length)
      if (from === null || fingers > 1 || globalThis.visualViewport?.scale > 1.01) return
      const down = event.touches[0].clientY - from.y
      if (down > 0) img.style.transform = `translateY(${down}px)`
    },
    { passive: true },
  )
  node.addEventListener('touchend', (event) => {
    if (from === null) return
    const end = event.changedTouches[0]
    const gone = swipeCloses({ down: end.clientY - from.y, across: end.clientX - from.x, fingers })
    from = null
    img.style.transform = ''
    if (gone) node.close()
  })
  made = { node, img, close }
  return made
}

/**
 * Open a picture over the page, once its sheet is here: inside `from`'s
 * `.place-work` where it is in one (Tade Server's desk scopes the away view's
 * sheets to it), else on the page itself. A modal is over everything wherever it is.
 */
export async function showPicture(src, name = '', from = null) {
  await styled()
  const { node, img, close } = viewer()
  const home = from?.closest?.('.place-work') ?? document.body
  if (node.parentNode !== home) home.append(node)
  img.setAttribute('src', src)
  img.setAttribute('alt', name)
  node.setAttribute('aria-label', name === '' ? 'Picture' : name)
  if (!node.open) node.showModal()
  close.focus({ preventScroll: true })
}
