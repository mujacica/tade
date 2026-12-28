// Moving the orchestrator's panel (`dock.js`): dragged by its head, with where
// it would land drawn under the pointer, or chosen in the menu beside its name,
// which a keyboard reaches. Read after the first visit.
//
// Where a drag lands is pure (`test/desk-dock.test.ts`); the drawing is below it.

import { classOn, el } from '../dom.js'
import { icon } from '../icons.js'
import { actionList } from './agent-action-list.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { DOCKS } from './sizes.js'

/** Each place in words: in the menu, and as it is said once the panel is there. */
const WORDS = { bottom: 'Along the bottom', right: 'On the right', left: 'On the left' }

/** How far a press moves before it is a drag, and how far past the panel is still the panel. */
const DRAG_FROM = 6
const NEAR = 24
/** How near an edge, as a share of the way across, is at it. */
const EDGE = 0.1

const inside = (x, y, box, by) =>
  x >= box.left - by && x <= box.right + by && y >= box.top - by && y <= box.bottom + by

/** The nearest edge of `room`, and how near: a share of the way across it. */
function nearestTo({ x, y }, room) {
  const across = (x - room.left) / (room.right - room.left)
  const up = (room.bottom - y) / (room.bottom - room.top)
  const side = Math.min(across, 1 - across)
  if (up <= side) return { edge: 'bottom', far: up }
  return { edge: across < 0.5 ? 'left' : 'right', far: side }
}

/**
 * Where it would land, let go of at `to` having been taken hold of at `from`: by
 * the nearest edge. Still over itself it stays where it is, but for the pointer
 * taken right to an edge it did not start at: along a strip to its end.
 */
export function landingAt(to, from, room, own, now) {
  const { edge, far } = nearestTo(to, room)
  if (!inside(to.x, to.y, own, NEAR)) return edge
  const began = nearestTo(from, room)
  return far <= EDGE && !(began.far <= EDGE && began.edge === edge) ? edge : now
}

/** The box it would have there: `room` is between the top and the foot, `rail` how wide the rail is. */
export function landingBox(at, room, { rail, height, width }) {
  if (at === 'bottom')
    return { left: room.left, top: room.bottom - height, width: room.right - room.left, height }
  const left = at === 'left' ? room.left + rail : room.right - width
  return { left, top: room.top, width, height: room.bottom - room.top }
}

/** `on`: `head()`, the panel's as it is now (`talks.js`), the `sizes`, and `at()`, where it stands. */
export function moverOf(ctx, { head: headNow, sizes, at }) {
  let head = null
  const menu = actionList('Where the orchestrator is')
  const press = button('', {
    kind: 'bare dock-press',
    icon: 'panel-bottom',
    label: 'Move the orchestrator panel: bottom, left or right',
    does: () => void open(),
  })
  press.setAttribute('aria-haspopup', 'menu')
  press.setAttribute('aria-expanded', 'false')
  const ghost = el('div', { class: 'dock-ghost', attrs: { 'aria-hidden': 'true' } })
  let fits = false
  let drawn = 'bottom'

  function move(to) {
    if (to === sizes.dock()) return
    sizes.dockTo(to)
    ctx.paint()
    ctx.announce(`The orchestrator is ${WORDS[to].toLowerCase()}.`)
  }

  async function open() {
    try {
      // Its rows are drawn as an agent's actions are, by the same sheet.
      await sheetRead('agent-pane-sheet', 'agent.css')
    } catch (err) {
      ctx.announce(`The menu could not open (${err?.message ?? err}).`)
      return
    }
    if (!menu.open(press, 'the orchestrator')) return
    menu.draw([
      DOCKS.map((one) => ({
        label: WORDS[one],
        glyph: `panel-${one}`,
        on: one === at(),
        value: one === at() ? 'now' : '',
        pick: () => move(one),
      })),
      [
        {
          label: 'Reset position and size',
          glyph: 'back',
          pick() {
            sizes.reset('orch')
            sizes.reset('orchw')
            move(DOCKS[0])
          },
        },
      ],
    ])
  }

  /** The press being held: where it began, and once it is a drag, where it would land. */
  let drag = null

  function show(event) {
    const top = document.querySelector('.bars').getBoundingClientRect().bottom
    const foot = document.querySelector('.footbar').getBoundingClientRect()
    const room = { left: foot.left, right: foot.right, top, bottom: foot.top }
    const own = head.parentNode.getBoundingClientRect()
    drag.to = landingAt({ x: event.clientX, y: event.clientY }, drag, room, own, at())
    const box = landingBox(drag.to, room, {
      rail: document.querySelector('.rail').getBoundingClientRect().width,
      height: sizes.shown('orch'),
      width: sizes.shown('orchw'),
    })
    for (const [name, px] of Object.entries(box)) ghost.style.setProperty(name, `${px}px`)
    if (!ghost.isConnected) document.body.append(ghost)
    classOn(document.body, 'docking', true)
  }

  /** Let go of, or given up: the panel moves only for a `to`. */
  function end(to = null) {
    if (drag === null) return
    head.releasePointerCapture?.(drag.id)
    drag = null
    ghost.remove()
    classOn(document.body, 'docking', false)
    document.removeEventListener('keydown', escaped, true)
    globalThis.removeEventListener('blur', left)
    if (to !== null && fits) move(to)
  }
  const left = () => end()

  // Before the page's own keys, where Escape is a step back.
  function escaped(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    end()
  }

  const heard = {
    pointerdown(event) {
      if (!fits || event.button !== 0 || event.target.closest('button, a') !== null) return
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, to: null }
      head.setPointerCapture?.(event.pointerId)
      document.addEventListener('keydown', escaped, true)
      globalThis.addEventListener('blur', left)
    },
    pointermove(event) {
      if (drag === null) return
      const far = Math.hypot(event.clientX - drag.x, event.clientY - drag.y)
      if (drag.to !== null || far >= DRAG_FROM) show(event)
    },
    pointerup: () => end(drag?.to ?? null),
    pointercancel: left,
  }

  /** The head it is dragged by, with its press: another conversation's is another node. */
  function by(next) {
    if (next === head) return
    end()
    for (const [type, does] of Object.entries(heard)) {
      head?.removeEventListener(type, does)
      next.addEventListener(type, does)
    }
    head?.classList.remove('moves')
    head = next
    head.append(press)
  }

  by(headNow())

  return {
    /** Whether the window has room for it at a side: with none, there is nowhere to move it. */
    update(can) {
      by(headNow())
      fits = can
      if (!fits) end()
      classOn(head, 'moves', fits)
      press.hidden = !fits
      if (drawn === at()) return
      drawn = at()
      press.querySelector('.ic')?.replaceWith(icon(`panel-${drawn}`))
    },
  }
}
