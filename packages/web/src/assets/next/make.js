// The small things every part of the Desk is made of: an icon, a mark, a
// button, and a button that asks once more before it does something final —
// in a confirm drawer (a sheet on a phone) that says what happens and where.

import { el, into, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { MARK_WORDS } from './folds.js'

/**
 * Each state's glyph: the window's own (`markGlyph` in the app's `model.ts`), so
 * a row reads the same in the terminal and on a phone. Working is the
 * spinner's cell, still; stopped moving is that cell full.
 */
export const MARK_GLYPHS = {
  need: '!',
  fail: '✕',
  review: '○',
  work: '⠿',
  idle: '●',
  queue: '◌',
  done: '✓',
  off: '○',
  parked: '‖',
  stall: '⣿',
  pass: '✓',
}

/** A state's mark: a glyph, its colour, and its word for whoever cannot see either. */
export function markOf(group) {
  const node = el('span', { class: 'mk' })
  into(
    node,
    el('span', { class: 'mk-g', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'sr-only' }),
  )
  markIn(node, group)
  return node
}

/** The same mark, now for another state. */
export function markIn(node, group) {
  const want = `mk mk-${group}`
  if (node.className !== want) node.className = want
  textIn(node.firstChild, MARK_GLYPHS[group] ?? '·')
  textIn(node.lastChild, MARK_WORDS[group] ?? '')
}

/**
 * A screen's own title as the page's one top heading where nothing beside it is
 * (`alone`): a phone hides the list, and the list's title with it.
 */
export function topHeading(node, alone) {
  if (alone) node.setAttribute('aria-level', '1')
  else node.removeAttribute('aria-level')
}

export const linkButton = (ctx, of) =>
  button('Copy link', {
    does: () => of() && import('./link-copy.js').then((m) => m.copyLink(ctx, of())),
  })

/** A button with words, and a key beside them where one does the same. */
export function button(words, opts = {}) {
  const node = el('button', {
    class: `btn ${opts.kind ?? ''}`.trim(),
    attrs: { type: 'button', 'aria-label': opts.label },
  })
  if (opts.icon !== undefined) node.append(icon(opts.icon))
  into(node, el('span', { class: 'btn-words', text: words }))
  if (opts.key !== undefined) into(node, kbd(opts.key))
  if (opts.does !== undefined) node.addEventListener('click', opts.does)
  return node
}

/** A key, drawn as one. */
export const kbd = (key) => el('kbd', { text: key, attrs: { 'aria-hidden': 'true' } })

/** How far a finger travels down before a sheet closes. */
export const SHEET_SWIPE = 72

/** Outside press, Escape and a phone's downward swipe all close through `close`. */
export function sheetGestures(node, close, opts = {}) {
  const swipe = opts.swipe !== false
  const outside = opts.outside ?? null
  const handle = opts.handle ?? node
  let held = null
  let swallow = false
  if (swipe) handle.setAttribute('data-sheet-gesture', '')
  const reset = () => {
    held = null
    handle.classList.remove('is-swiping')
  }
  const shut = () => {
    reset()
    close()
  }
  // Capture also swallows the click at the end of a swipe, before it reaches a row.
  node.addEventListener(
    'click',
    (event) => {
      if (swallow) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation?.()
        swallow = false
        return
      }
      if (event.target === node || (outside !== null && event.target === outside)) shut()
    },
    true,
  )
  node.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    shut()
  })
  if (!swipe) return { close: shut }

  const scrolled = (target) => {
    let at = target
    while (at !== null && at !== undefined && at !== node) {
      if ((at.scrollTop ?? 0) > 0) return true
      at = at.parentNode
    }
    return target === node && (node.scrollTop ?? 0) > 0
  }
  node.addEventListener('pointerdown', (event) => {
    if (
      (globalThis.matchMedia?.('(max-width: 720px)')?.matches ?? true) === false ||
      (event.button ?? 0) !== 0 ||
      event.isPrimary === false ||
      held !== null ||
      event.target?.closest?.('input, textarea, select, [contenteditable="true"]')
    )
      return
    held = {
      id: event.pointerId ?? 1,
      x: event.clientX ?? 0,
      y: event.clientY ?? 0,
      dx: 0,
      dy: 0,
      active: false,
    }
  })
  node.addEventListener('pointermove', (event) => {
    if (held === null || (event.pointerId ?? 1) !== held.id) return
    const dx = (event.clientX ?? held.x) - held.x
    const dy = (event.clientY ?? held.y) - held.y
    held.dx = dx
    held.dy = dy
    if (!held.active) {
      if (dy < 8 || Math.abs(dy) < Math.abs(dx) * 1.2) return
      if (scrolled(event.target)) {
        reset()
        return
      }
      held.active = true
      handle.classList.add('is-swiping')
      node.setPointerCapture?.(held.id)
    }
    if (held.active) event.preventDefault()
  })
  node.addEventListener('pointerup', (event) => {
    if (held === null || (event.pointerId ?? 1) !== held.id) return
    const current = held
    const dx = (event.clientX ?? current.x + current.dx) - current.x
    const dy = Math.max(current.dy, (event.clientY ?? current.y + current.dy) - current.y)
    reset()
    if (!current.active) return
    swallow = true
    globalThis.setTimeout(() => {
      swallow = false
    }, 0)
    if (dy >= SHEET_SWIPE && dy > Math.abs(dx) * 1.2) close()
  })
  node.addEventListener('pointercancel', reset)
  return { close: shut }
}

/** The machine a final press acts on, as its confirm says it: set once the snapshot names it. */
let machine = ''

/** Name the machine every confirm speaks of (`boot.js`, from the snapshot). */
export function confirmsOn(name) {
  machine = typeof name === 'string' ? name.trim() : ''
}

/** What a final press asks, without the second press's old words: `Done?`. */
export function sureQuestion(words, sure) {
  const asked = (sure ?? '').replace(/\s*Press again\.?$/, '').trim()
  return asked === '' ? `${words}?` : asked
}

/** What the confirm's own press says: the act, and on which machine. */
export function sureMain(words, on = machine) {
  if (on !== '') return `${words} on ${on}`
  return `Yes, ${words.charAt(0).toLowerCase()}${words.slice(1)}`
}

/** What the confirm's other press says: nothing happens. */
export const KEEP_IT = 'Keep it as it is'

/**
 * A button that does something final: the press opens a confirm — a drawer at
 * a desk, a sheet on a phone — that says what happens and on which machine,
 * and one more press there does it. It asks for no passkey (the door asked at
 * the login): it is what stops a mis-tap, and the body's own `confirm` literal
 * is the other half. `opts.what` is a line saying what changes, where the
 * question alone does not; `opts.again` is the key that presses it (`m` on a
 * merge), which pressed again in its confirm is the second press.
 */
export function sureButton(words, does, opts = {}) {
  const node = button(words, opts)
  node.addEventListener('click', () => {
    // A press on it while its confirm is up: that is the second press, as it
    // always was. A finger or a mouse presses the confirm's own button, since
    // what is under a modal takes no press, and its key is the confirm's own.
    const open = node.tadeConfirm
    if (open?.open === true) {
      open.close()
      does()
      return
    }
    opts.asked?.()
    node.tadeConfirm = confirmOf(node, words, does, opts)
  })
  return node
}

/** The same confirm, opened by something that is not a press of its own: ⌘K's acts. */
export function confirmAct(words, does, opts = {}) {
  return confirmOf(null, words, does, opts)
}

/** The confirm itself, beside the press that opened it, and gone once it closes. */
function confirmOf(from, words, does, opts) {
  const sheet = el('dialog', {
    class: 'over confirm',
    attrs: { 'aria-label': sureQuestion(words, opts.sure) },
  })
  const what = el('div', { class: 'confirm-what' })
  if (opts.what !== undefined && opts.what !== '') into(what, el('span', { text: opts.what }))
  into(
    what,
    el('span', {
      class: 'quiet',
      text: machine === '' ? 'On this machine' : `On ${machine}`,
    }),
  )
  const yes = button(sureMain(words), { kind: 'main wide' })
  const no = button(KEEP_IT, { kind: 'quiet wide', does: () => sheet.close() })
  yes.addEventListener('click', () => {
    sheet.close()
    does()
  })
  into(
    sheet,
    el('h3', { class: 'confirm-h', text: sureQuestion(words, opts.sure) }),
    what,
    into(el('div', { class: 'confirm-acts' }), yes, no),
  )
  sheetGestures(sheet, () => sheet.close())
  // Its key pressed again (`m` on a merge): the page takes no key under a modal, so the confirm does.
  sheet.addEventListener('keydown', (event) => {
    if (opts.again === undefined || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key.toLowerCase() !== opts.again) return
    event.preventDefault()
    sheet.close()
    does()
  })
  sheet.addEventListener('close', () => {
    sheet.remove()
    from?.focus?.()
  })
  // Beside its press, so a menu it is in keeps it, and the top layer puts it over everything.
  if (from === null || from.isConnected === false) document.body.append(sheet)
  else from.after(sheet)
  sheet.showModal()
  yes.focus?.()
  return sheet
}

/** Text that folds when it is long, with a press that shows all of it. */
export function foldable(klass, most = 420) {
  const node = el('div', { class: 'fold' })
  const body = el('p', { class: `fold-text ${klass}` })
  const more = el('button', { class: 'more', attrs: { type: 'button', 'aria-expanded': 'false' } })
  into(node, body, more)
  let open = false
  let long = false
  const draw = () => {
    body.classList.toggle('is-folded', long && !open)
    more.hidden = !long
    textIn(more, open ? 'Show less' : 'Show all')
    more.setAttribute('aria-expanded', open ? 'true' : 'false')
  }
  more.addEventListener('click', () => {
    open = !open
    draw()
  })
  return {
    node,
    body,
    /** Say it. The same words again change nothing, so an open fold stays open. */
    say(words, put = textIn) {
      put(body, words)
      long = words.length > most
      draw()
    },
  }
}
