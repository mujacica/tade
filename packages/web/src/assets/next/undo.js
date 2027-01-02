// A press the window makes in one keypress, made here in one press too, with a
// moment to take it back: nothing is sent until `UNDO_MS` is over, so Undo is
// simply never sending — the Inbox card's rule (`inbox-card.js`). Read with
// the agent menu and the queue, never on the first visit.

import { el, into, textIn } from '../dom.js'
import { reconcileRemovals, removalSettled } from './acts.js'
import { leaving } from './agent-lifecycle.js'
import { UNDO_MS } from './inbox-card.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'

/** How far a finger takes the toast before letting go dismisses it, in pixels. */
export const TOAST_SWIPE = 64
/** How far a flick is predicted to go before letting go dismisses it, in pixels. */
export const TOAST_FLICK = 140
const TOAST_INTENT = 8
const TOAST_FLICK_MS = 150
const TOAST_STILL_MS = 100

/** The one held press, and the toast that says it: made the first time it is needed. */
let held = null
let toast = null
let swipe = null
let swallow = false

function resetSwipe() {
  swipe = null
  if (toast === null) return
  toast.classList.remove('is-swiping')
  toast.style.setProperty('--toast-x', '0px')
  toast.style.setProperty('--toast-y', '0px')
}

/** A swipe's ending click is not a press on Undo or Close. */
function swallowClick() {
  swallow = true
  setTimeout(() => {
    swallow = false
  }, 0)
}

/** The edge a movement points to: the top, or either side; down is the page's. */
function direction(dx, dy) {
  if (dy < 0 && Math.abs(dy) >= Math.abs(dx)) return 'top'
  if (dx < 0 && Math.abs(dx) > Math.abs(dy)) return 'left'
  if (dx > 0 && Math.abs(dx) > Math.abs(dy)) return 'right'
  return null
}

/** Read the finger's recent velocity, when the event carries a clock reading. */
function moveSwipe(current, event) {
  const x = event.clientX ?? current.lastX
  const y = event.clientY ?? current.lastY
  const at = typeof event.timeStamp === 'number' ? event.timeStamp : null
  const elapsed = at !== null && current.lastAt !== null ? at - current.lastAt : null
  if (elapsed !== null && elapsed > 0 && (x !== current.lastX || y !== current.lastY)) {
    current.vx = (x - current.lastX) / elapsed
    current.vy = (y - current.lastY) / elapsed
  } else if (elapsed !== null && elapsed > TOAST_STILL_MS) {
    // A flick that stopped before the finger lifted is no longer a flick.
    current.vx = 0
    current.vy = 0
  }
  current.lastX = x
  current.lastY = y
  current.lastAt = at
  current.dx = x - current.x
  current.dy = y - current.y
}

/** A short move in an allowed direction, or a flick whose predicted end goes far enough. */
function dismisses(current) {
  const px = current.dx + current.vx * TOAST_FLICK_MS
  const py = current.dy + current.vy * TOAST_FLICK_MS
  const allowed = direction(current.dx, current.dy) !== null || direction(px, py) !== null
  return (
    allowed &&
    (Math.hypot(current.dx, current.dy) >= TOAST_SWIPE || Math.hypot(px, py) >= TOAST_FLICK)
  )
}

function say(said, can) {
  if (toast === null) {
    void sheetRead('agent-pane-sheet', 'agent.css')
    const node = el('div', { class: 'toast', attrs: { role: 'status', tabindex: '0' } })
    toast = node
    into(
      node,
      el('span'),
      button('Undo', { kind: 'bare toast-undo', does: () => back() }),
      button('', {
        kind: 'bare toast-close',
        icon: 'close',
        label: 'Dismiss message',
        does: () => {
          if (!swallow) dismiss()
        },
      }),
    )
    // Capture the click at the end of a swipe before it reaches either press.
    node.addEventListener(
      'click',
      (event) => {
        if (!swallow) return
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation?.()
        swallow = false
      },
      true,
    )
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || node.hidden) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    })
    node.addEventListener('pointerdown', (event) => {
      // A press on a control stays a press until it moves; then its click is swallowed too.
      const own = event.target?.closest?.(
        'button, a, input, textarea, select, [contenteditable="true"]',
      )
      if (
        event.pointerType !== 'touch' ||
        event.isPrimary === false ||
        (event.button ?? 0) !== 0 ||
        swipe !== null ||
        node.hidden
      )
        return
      const x = event.clientX ?? 0
      const y = event.clientY ?? 0
      const at = typeof event.timeStamp === 'number' ? event.timeStamp : null
      swipe = {
        id: event.pointerId ?? 1,
        x,
        y,
        lastX: x,
        lastY: y,
        lastAt: at,
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0,
        own: own !== null && own !== undefined,
        active: false,
        still: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false,
      }
    })
    node.addEventListener('pointermove', (event) => {
      const current = swipe
      if (current === null || (event.pointerId ?? 1) !== current.id) return
      moveSwipe(current, event)
      if (!current.active) {
        if (Math.hypot(current.dx, current.dy) < TOAST_INTENT) return
        current.active = true
        node.setPointerCapture?.(current.id)
      }
      event.preventDefault()
      // Undo and Close never move the toast, but a drag from either must not press it.
      if (current.own) return
      node.classList.add('is-swiping')
      if (!current.still) {
        node.style.setProperty('--toast-x', `${current.dx}px`)
        node.style.setProperty('--toast-y', `${current.dy}px`)
      }
    })
    node.addEventListener('pointerup', (event) => {
      const current = swipe
      if (current === null || (event.pointerId ?? 1) !== current.id) return
      moveSwipe(current, event)
      const active = current.active || Math.hypot(current.dx, current.dy) >= TOAST_INTENT
      const went = !current.own && active && dismisses(current)
      resetSwipe()
      if (!active) return
      event.preventDefault()
      swallowClick()
      if (went) dismiss()
    })
    node.addEventListener('pointercancel', (event) => {
      const current = swipe
      if (current === null || (event.pointerId ?? 1) !== current.id) return
      const active = current.active || Math.hypot(current.dx, current.dy) >= TOAST_INTENT
      resetSwipe()
      if (active) swallowClick()
    })
  }
  resetSwipe()
  const [words, undo] = toast.children
  textIn(words, said)
  undo.hidden = !can
  if (!toast.isConnected) document.body.append(toast)
  toast.hidden = said === ''
}

/** Put the message away without taking back the press it describes. */
function dismiss() {
  resetSwipe()
  if (held === null) {
    say('', false)
    return
  }
  void send()
}

function back() {
  if (swallow) return
  resetSwipe()
  const one = held
  if (one === null) return
  held = null
  clearTimeout(one.timer)
  removalSettled(one.key, false)
  say('', false)
  one.ctx.paint?.()
}

/** Send what is held now, and say what the machine did with it where it was refused. */
async function send() {
  const one = held
  if (one === null) return
  held = null
  clearTimeout(one.timer)
  say('', false)
  const got = await one.go().catch((err) => ({
    ok: false,
    said: err instanceof Error ? err.message : String(err),
  }))
  removalSettled(one.key, got.ok)
  if (!got.ok) say(got.said, false)
  reconcileRemovals(one.ctx.rows?.() ?? [])
  one.ctx.paint?.()
}

// A page put away sends what it held, rather than leaving it neither done nor said.
globalThis.addEventListener?.('pagehide', () => void send())

/**
 * Do `go` in `UNDO_MS`, saying `said` with Undo until then; `key` is the row
 * it is about, off the list meanwhile. A second press sends the first: two are
 * never held at once.
 */
export async function undoable(ctx, key, said, go) {
  await send()
  reconcileRemovals(ctx.rows?.() ?? [])
  leaving.add(key)
  held = { ctx, key, go, timer: setTimeout(() => void send(), UNDO_MS) }
  say(said, true)
  ctx.paint?.()
}
