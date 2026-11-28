// A finger on the full view (§10 T4 of the Duo plan): what it means, worked
// out on the phone and handed to the window's own face, so nothing waits on
// the machine.
//
// - **A tap is a click**, at the cell under it, looked up in the hit map the
//   last drawing returned (`FarFace.tap`). Two taps on the same cell in quick
//   succession are a double click, as the window counts them.
// - **A vertical swipe is the wheel**: every row's worth of travel is one line
//   through the one move every surface makes (`FarFace.swipe`), over the
//   region the finger started on, and a flick goes on with momentum, slowing
//   as a phone's own lists do, until it stops or another finger lands.
// - **A finger put down on an edge or a scrollbar takes hold of it**
//   (`FarFace.grab`), and every move until it is lifted drags it: the
//   sidebar's edge narrower or wider, the bottom panel taller, a bar's thumb.
//   The edge is one cell wide, which no finger is, so the page looks a cell or
//   two either side of the finger for it (`full.js`).
// - **A long press starts a selection**: the page's own, in the DOM, of the row
//   under the finger, which the phone's handles then widen — the machine is
//   never asked to copy, because it would copy onto its own clipboard
//   (`ON_A_PHONE` says so). While a selection is being made the browser has
//   the finger; the bar's Copy puts it on this phone's clipboard.
//
// A mouse on a desk is the same window: a click is a tap, the wheel is the
// wheel, and a press on an edge or a bar drags it, under the pointer the
// machine's terminal would show there — so the page is usable from a
// laptop's browser too.

/** How far a finger may move and still be a tap, in CSS px. */
const SLOP = 10

/** How long a finger held still is a long press, in ms. */
const HOLD_MS = 450

/** Two taps on one cell within this are a double click, as the window counts one. */
const AGAIN_MS = 350

/** Below this a flick has stopped, in px per ms. */
const STILL = 0.04

/** How much of its speed a flick keeps each frame. */
const KEEPS = 0.94

/** Listen on `node` and say what each touch meant through `to`. */
export function touchOn(node, to) {
  let start = null
  let held = null
  let flick = null
  let last = null

  const stopFlick = () => {
    if (flick !== null) cancelAnimationFrame(flick.frame)
    flick = null
  }

  /** Travel turned into lines, the remainder kept for the next move. */
  const travel = (from, dy) => {
    from.carry += dy
    const rows = Math.trunc(from.carry / to.rowPx())
    if (rows === 0) return
    from.carry -= rows * to.rowPx()
    // A finger going up pulls what is below into view: further down, as a notch is.
    to.swipe(from.cell.x, from.cell.y, -rows)
  }

  node.addEventListener(
    'touchstart',
    (event) => {
      stopFlick()
      if (to.selecting() || event.touches.length !== 1) {
        start = null
        return
      }
      const touch = event.touches[0]
      clearTimeout(held)
      if (to.grab(touch.clientX, touch.clientY, 'touch')) {
        start = { holding: true, x: touch.clientX, y: touch.clientY, moved: false }
        return
      }
      const cell = to.cellAt(touch.clientX, touch.clientY)
      start = {
        x: touch.clientX,
        y: touch.clientY,
        lastY: touch.clientY,
        at: event.timeStamp,
        lastAt: event.timeStamp,
        speed: 0,
        cell,
        carry: 0,
        moved: false,
        long: false,
      }
      clearTimeout(held)
      held = setTimeout(() => {
        if (start === null || start.moved) return
        start.long = true
        to.longPress(start.x, start.y)
      }, HOLD_MS)
    },
    { passive: true },
  )

  node.addEventListener(
    'touchmove',
    (event) => {
      if (start === null || to.selecting()) return
      const touch = event.touches[0]
      if (touch === undefined) return
      if (start.holding) {
        event.preventDefault()
        start.moved ||= Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > SLOP / 2
        to.drag(touch.clientX, touch.clientY)
        return
      }
      if (!start.moved && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > SLOP) {
        start.moved = true
        clearTimeout(held)
      }
      if (!start.moved || start.cell === null) return
      // The page's, not the browser's: nothing behind the window to scroll.
      event.preventDefault()
      const dy = touch.clientY - start.lastY
      const dt = Math.max(1, event.timeStamp - start.lastAt)
      start.speed = 0.6 * start.speed + 0.4 * (dy / dt)
      start.lastY = touch.clientY
      start.lastAt = event.timeStamp
      travel(start, dy)
    },
    { passive: false },
  )

  node.addEventListener(
    'touchend',
    (event) => {
      clearTimeout(held)
      const was = start
      start = null
      if (was?.holding) {
        event.preventDefault()
        to.letGo(was.moved)
        return
      }
      if (was === null || to.selecting() || was.long) return
      if (was.moved) {
        if (was.cell !== null && Math.abs(was.speed) > STILL * 4) coast(was)
        return
      }
      // A tap: the page's own, so no click follows it and no double tap zooms.
      event.preventDefault()
      const cell = to.cellAt(was.x, was.y)
      const again =
        last !== null &&
        cell !== null &&
        event.timeStamp - last.at < AGAIN_MS &&
        last.cell.x === cell.x &&
        last.cell.y === cell.y
      const clicks = again ? Math.min(3, last.clicks + 1) : 1
      last = cell === null ? null : { at: event.timeStamp, cell, clicks }
      to.tap(was.x, was.y, cell, clicks)
    },
    { passive: false },
  )

  node.addEventListener('touchcancel', () => {
    clearTimeout(held)
    // Something held is let go where it is; a lift nobody made is no tap on it.
    if (start?.holding) to.letGo(true)
    start = null
  })

  /** A flick going on after the finger left, slowing each frame. */
  function coast(from) {
    let speed = from.speed
    let at = performance.now()
    const step = (now) => {
      const dt = Math.min(48, now - at)
      at = now
      travel(from, speed * dt)
      speed *= KEEPS ** (dt / 16)
      if (Math.abs(speed) < STILL) {
        flick = null
        return
      }
      flick = { frame: requestAnimationFrame(step) }
    }
    flick = { frame: requestAnimationFrame(step) }
  }

  // A mouse on a desk: a press on an edge or a bar takes hold of it, captured
  // so a drag off the grid keeps going, and the click that follows the lift is
  // not also a tap. A finger is the touch events' above, never these.
  let mouse = null
  /** Until when a click is the lift of something held, and not a tap: one may not follow at all. */
  let swallowUntil = 0
  const isMouse = (event) => event.pointerType === 'mouse' || event.pointerType === 'pen'
  node.addEventListener('pointerdown', (event) => {
    if (!isMouse(event) || event.button !== 0 || to.selecting()) return
    if (!to.grab(event.clientX, event.clientY, 'mouse')) return
    event.preventDefault()
    mouse = { x: event.clientX, y: event.clientY, moved: false }
    node.setPointerCapture?.(event.pointerId)
    node.style.cursor = to.shapeAt(event.clientX, event.clientY)
  })
  node.addEventListener('pointermove', (event) => {
    if (!isMouse(event)) return
    if (mouse === null) {
      node.style.cursor = to.shapeAt(event.clientX, event.clientY)
      return
    }
    mouse.moved ||= Math.hypot(event.clientX - mouse.x, event.clientY - mouse.y) > 2
    to.drag(event.clientX, event.clientY)
  })
  const lift = (event) => {
    if (!isMouse(event) || mouse === null) return
    const was = mouse
    mouse = null
    swallowUntil = event.timeStamp + 500
    to.letGo(was.moved)
    node.style.cursor = to.shapeAt(event.clientX, event.clientY)
  }
  node.addEventListener('pointerup', lift)
  node.addEventListener('pointercancel', lift)

  node.addEventListener('click', (event) => {
    if (event.timeStamp < swallowUntil) {
      swallowUntil = 0
      return
    }
    if (to.selecting()) return
    const cell = to.cellAt(event.clientX, event.clientY)
    to.tap(event.clientX, event.clientY, cell, Math.min(3, Math.max(1, event.detail)))
  })
  let wheel = 0
  node.addEventListener(
    'wheel',
    (event) => {
      const cell = to.cellAt(event.clientX, event.clientY)
      if (cell === null) return
      event.preventDefault()
      wheel += event.deltaMode === 1 ? event.deltaY * to.rowPx() : event.deltaY
      const rows = Math.trunc(wheel / to.rowPx())
      if (rows === 0) return
      wheel -= rows * to.rowPx()
      to.swipe(cell.x, cell.y, rows)
    },
    { passive: false },
  )
}
