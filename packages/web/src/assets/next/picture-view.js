// A picture opened whole, over the page, read the first time one is pressed
// (`picture-open.js`, which is on the first visit and this is not): Tade's conversation, an agent's, a
// document's. **Never the page going to the picture's own address**, which in
// a home-screen app is a white page with no way back (no Back button, no
// address bar). A dark ground, the picture fitted to the screen, a close press
// inside the safe areas, and closed by that press, a tap on the ground, Escape
// or a swipe down.
//
// **It zooms and pans itself** rather than leaving it to the browser's own
// pinch, which zooms the whole page under a modal and leaves it zoomed after:
// a pinch or the wheel zooms about the point under it, a double tap or a
// double click goes to twice and back, `+` and `-` step it, and a drag moves a
// zoomed picture, never past its edges. **One message's pictures are stepped
// between** with ‹ ›, the arrow keys or a swipe sideways at fit, and say which
// of them it is (`2 / 3`). The whole picture is asked for only here: the row
// under the message shows a small one (`talk-row.js`'s `?thumb=1`).

import { el, into, textIn } from '../dom.js'
import { button } from './make.js'

/** How far a finger must pull it down before it lets go, in pixels. */
export const SWIPE_CLOSES = 96

/** How far a finger must pull it sideways, at fit, to go to the next or the one before. */
export const SWIPE_STEPS = 64

/** How far in it zooms, as a multiple of the picture fitted to the screen. */
export const ZOOM_MOST = 8

/** Whether a drag down this far, at this angle, with this many fingers, closes it. */
export const swipeCloses = ({ down, across, fingers }) =>
  fingers === 1 && down >= SWIPE_CLOSES && Math.abs(across) < down

/** Where a sideways drag at fit goes: -1 back, 1 on, 0 nowhere. */
export const swipeSteps = ({ down, across, fingers }) =>
  fingers === 1 && Math.abs(across) >= SWIPE_STEPS && Math.abs(down) < Math.abs(across)
    ? across < 0
      ? 1
      : -1
    : 0

/**
 * The picture zoomed to `scale` about the point `at` (from the picture's middle, in pixels), the
 * point under it staying under it, and held inside the room it may move in.
 */
export function zoomed(view, scale, at, room) {
  const to = Math.min(ZOOM_MOST, Math.max(1, scale))
  const by = to / view.scale
  return held({ scale: to, x: at.x - (at.x - view.x) * by, y: at.y - (at.y - view.y) * by }, room)
}

/**
 * A view held inside the room: a zoomed picture's edge never comes past the screen's edge, and
 * at fit it sits in the middle. `room` is the fitted picture's size and the screen's.
 */
export function held(view, room) {
  const most = (fit, screen) => Math.max(0, (fit * view.scale - screen) / 2)
  const x = most(room.width, room.screenWidth)
  const y = most(room.height, room.screenHeight)
  // `+ 0` so a picture held at the middle is at 0, never -0.
  const clamp = (value, edge) => Math.min(edge, Math.max(-edge, value)) + 0
  return { scale: view.scale, x: clamp(view.x, x), y: clamp(view.y, y) }
}

/** Which of `all` to show after a step of `by` from `at`: never past either end. */
export const stepTo = (at, by, count) => Math.min(count - 1, Math.max(0, at + by))

const FIT = { scale: 1, x: 0, y: 0 }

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
  const stage = el('div', { class: 'picture-stage' })
  const img = el('img', { class: 'picture-whole', attrs: { alt: '', draggable: 'false' } })
  const close = button('', { kind: 'picture-close', icon: 'close', label: 'Close the picture' })
  const back = button('', {
    kind: 'picture-step is-back',
    icon: 'back',
    label: 'The picture before',
  })
  const on = button('', { kind: 'picture-step is-on', icon: 'back', label: 'The next picture' })
  const count = el('p', { class: 'picture-count', attrs: { 'aria-live': 'polite' } })
  const zoom = el('div', { class: 'picture-zoom' })
  const out = button('−', { kind: 'picture-zoom-press', label: 'Zoom out' })
  const fit = button('Fit', { kind: 'picture-zoom-press', label: 'Fit to the screen' })
  const inn = button('+', { kind: 'picture-zoom-press', label: 'Zoom in' })
  into(zoom, out, fit, inn)
  into(node, into(stage, img), close, back, on, count, zoom)
  const state = { all: [], at: 0, view: FIT }
  made = { node, img, close, state }

  /** The room the picture has: its size fitted to the screen, and the screen's. */
  const room = () => {
    const screen = stage.getBoundingClientRect()
    const wide = img.naturalWidth || 1
    const high = img.naturalHeight || 1
    const fits = Math.min(screen.width / wide, screen.height / high, 1)
    return {
      width: wide * fits,
      height: high * fits,
      screenWidth: screen.width,
      screenHeight: screen.height,
    }
  }
  /** A point on the screen, from the picture's middle. */
  const from = (x, y) => {
    const screen = stage.getBoundingClientRect()
    return { x: x - screen.left - screen.width / 2, y: y - screen.top - screen.height / 2 }
  }
  const draw = (view, smooth = false) => {
    state.view = view
    img.classList.toggle('is-moving', !smooth)
    img.style.transform =
      view.scale === 1 && view.x === 0 && view.y === 0
        ? ''
        : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
    node.classList.toggle('is-zoomed', view.scale > 1.01)
    out.disabled = view.scale <= 1
    fit.disabled = view.scale <= 1
    inn.disabled = view.scale >= ZOOM_MOST
  }
  const zoomBy = (by, at = { x: 0, y: 0 }) =>
    draw(zoomed(state.view, state.view.scale * by, at, room()), true)
  const show = (at) => {
    state.at = at
    const one = state.all[at]
    img.setAttribute('src', one.src)
    img.setAttribute('alt', one.name)
    node.setAttribute('aria-label', one.name === '' ? 'Picture' : one.name)
    const many = state.all.length > 1
    back.hidden = !many
    on.hidden = !many
    back.disabled = at === 0
    on.disabled = at === state.all.length - 1
    count.hidden = !many && one.name === ''
    textIn(
      count,
      many ? `${at + 1} / ${state.all.length}${one.name ? ` · ${one.name}` : ''}` : one.name,
    )
    draw(FIT)
  }
  const step = (by) => {
    const to = stepTo(state.at, by, state.all.length)
    if (to !== state.at) show(to)
  }
  made.show = show

  close.addEventListener('click', () => node.close())
  back.addEventListener('click', () => step(-1))
  on.addEventListener('click', () => step(1))
  out.addEventListener('click', () => zoomBy(1 / 1.5))
  inn.addEventListener('click', () => zoomBy(1.5))
  fit.addEventListener('click', () => draw(FIT, true))
  // A tap on the ground closes it; a tap on the picture or a press does not.
  let dragged = false
  node.addEventListener('click', (event) => {
    if (dragged) return
    if (event.target === node || event.target === stage) node.close()
  })
  node.addEventListener('cancel', (event) => {
    event.preventDefault()
    node.close()
  })
  node.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const keys = {
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      '+': () => zoomBy(1.5),
      '=': () => zoomBy(1.5),
      '-': () => zoomBy(1 / 1.5),
      0: () => draw(FIT, true),
    }
    const does = keys[event.key]
    if (does === undefined) return
    event.preventDefault()
    does()
  })
  node.addEventListener('close', () => {
    img.removeAttribute('src')
    draw(FIT)
    state.all = []
    node.remove()
  })
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      zoomBy(Math.exp(-event.deltaY / 300), from(event.clientX, event.clientY))
    },
    { passive: false },
  )
  img.addEventListener('dblclick', (event) => {
    const at = from(event.clientX, event.clientY)
    draw(state.view.scale > 1.01 ? FIT : zoomed(state.view, 2, at, room()), true)
  })

  // Fingers and the mouse alike: one moves a zoomed picture, or at fit swipes down to close
  // and sideways to step; two pinch, about the point between them.
  const down = new Map()
  let start = null
  const spread = () => {
    const [a, b] = [...down.values()]
    return {
      gap: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    }
  }
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    stage.setPointerCapture?.(event.pointerId)
    down.set(event.pointerId, { x: event.clientX, y: event.clientY })
    dragged = false
    start = {
      view: state.view,
      at: { x: event.clientX, y: event.clientY },
      fingers: down.size,
      pinch: down.size === 2 ? spread() : null,
    }
  })
  stage.addEventListener('pointermove', (event) => {
    if (!down.has(event.pointerId) || start === null) return
    down.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (down.size === 2) {
      if (start.pinch === null) start = { ...start, view: state.view, pinch: spread(), fingers: 2 }
      const now = spread()
      const at = from(start.pinch.mid.x, start.pinch.mid.y)
      const moved = zoomed(start.view, (start.view.scale * now.gap) / start.pinch.gap, at, room())
      const pan = { x: now.mid.x - start.pinch.mid.x, y: now.mid.y - start.pinch.mid.y }
      draw(held({ ...moved, x: moved.x + pan.x, y: moved.y + pan.y }, room()))
      dragged = true
      return
    }
    const across = event.clientX - start.at.x
    const downBy = event.clientY - start.at.y
    if (Math.hypot(across, downBy) > 6) dragged = true
    if (start.view.scale > 1.01) {
      draw(held({ ...start.view, x: start.view.x + across, y: start.view.y + downBy }, room()))
      return
    }
    // At fit, the picture follows a finger pulling it down, as it always has.
    if (event.pointerType !== 'mouse' && downBy > 0 && Math.abs(across) < downBy)
      img.style.transform = `translateY(${downBy}px)`
  })
  const up = (event) => {
    if (!down.has(event.pointerId)) return
    down.delete(event.pointerId)
    if (start === null || down.size > 0) return
    const was = start
    start = null
    if (was.view.scale > 1.01 || was.fingers > 1 || state.view.scale > 1.01) {
      if (state.view.scale <= 1.01) draw(FIT, true)
      return
    }
    const moved = {
      down: event.clientY - was.at.y,
      across: event.clientX - was.at.x,
      fingers: was.fingers,
    }
    draw(FIT, true)
    if (event.pointerType !== 'mouse' && swipeCloses(moved)) node.close()
    else if (swipeSteps(moved) !== 0) step(swipeSteps(moved))
  }
  stage.addEventListener('pointerup', up)
  stage.addEventListener('pointercancel', up)
  return made
}

/**
 * Open a picture over the page, once its sheet is here: inside `from`'s
 * `.place-work` where it is in one (Tade Server's desk scopes the away view's
 * sheets to it), else on the page itself. A modal is over everything wherever
 * it is. `all` is the message's pictures (`{ src, name }`) to step between,
 * `src` among them; alone where it is not.
 */
export async function showPicture(src, name = '', from = null, all = []) {
  await styled()
  const { node, close, state, show } = viewer()
  const home = from?.closest?.('.place-work') ?? document.body
  if (node.parentNode !== home) home.append(node)
  const listed = all.map((one) => ({ src: one.src, name: one.name ?? '' }))
  const at = listed.findIndex((one) => one.src === src)
  state.all = at === -1 ? [{ src, name }] : listed
  show(at === -1 ? 0 : at)
  if (!node.open) node.showModal()
  close.focus({ preventScroll: true })
}
