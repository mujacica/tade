// The small things every part of the Desk is made of: an icon, a mark, a
// button, and a button that asks once more before it does something final —
// in a small confirm (a sheet on a phone) that says what happens and where.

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

const TOOLTIP_WAIT = 400
const TOOLTIP_HOLD = 500
const TOOLTIP_GAP = 8
const TOOLTIP_EDGE = 8
let tooltipSerial = 0

/** The words a control actually shows, not words clipped away for a narrow rail. */
function shownWords(node) {
  let words = ''
  const walk = (one) => {
    if (one.nodeType === 3) {
      words += one.textContent ?? ''
      return
    }
    if (one.nodeType !== 1 || one.hidden === true || one.classList.contains('sr-only')) return
    const style = globalThis.getComputedStyle?.(one)
    if (style !== undefined) {
      const clipped = style.clipPath === 'inset(50%)' || style.clipPath === 'inset(50% 50% 50% 50%)'
      const tiny =
        style.position === 'absolute' &&
        style.width === '1px' &&
        style.height === '1px' &&
        style.overflow === 'hidden'
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.contentVisibility === 'hidden' ||
        clipped ||
        tiny
      )
        return
    }
    for (const child of one.childNodes ?? []) walk(child)
  }
  for (const child of node.childNodes ?? []) walk(child)
  return words.replace(/\s+/g, ' ').trim()
}

/** A drawn time (`times.js`'s `timeShown`), whose tip is its whole moment rather than a press's name. */
const isTime = (node) => node?.matches?.('time') === true

/** A control's label where its words are not drawn: one rule for every icon press. */
function iconLabel(node) {
  if (node?.matches?.('time')) return node.dataset?.exact || null
  if (!node?.matches?.('button, a[href], [role="button"]')) return null
  if (node.isConnected === false) return null
  if (node.closest('[hidden], [aria-hidden="true"]') !== null) return null
  if (node.checkVisibility?.({ checkVisibilityCSS: true }) === false) return null
  const label = node.getAttribute('aria-label')?.trim() ?? ''
  return label !== '' && shownWords(node) === '' ? label : null
}

/** Put the overlay beside its control, above or below first, then at a side. */
function placeTooltip(tip, node) {
  const from = node.getBoundingClientRect()
  const box = tip.getBoundingClientRect()
  const width = document.documentElement.clientWidth || globalThis.innerWidth || 0
  const height = document.documentElement.clientHeight || globalThis.innerHeight || 0
  const clamp = (value, most) =>
    Math.max(TOOLTIP_EDGE, Math.min(value, Math.max(TOOLTIP_EDGE, most)))
  let left = clamp(from.left + from.width / 2 - box.width / 2, width - box.width - TOOLTIP_EDGE)
  let top = from.top - box.height - TOOLTIP_GAP
  if (top < TOOLTIP_EDGE) {
    top = from.bottom + TOOLTIP_GAP
    if (top + box.height > height - TOOLTIP_EDGE) {
      const before = from.left - box.width - TOOLTIP_GAP
      const after = from.right + TOOLTIP_GAP
      if (before >= TOOLTIP_EDGE) left = before
      else if (after + box.width <= width - TOOLTIP_EDGE) left = after
      else left = clamp(left, width - box.width - TOOLTIP_EDGE)
      top = clamp(from.top + from.height / 2 - box.height / 2, height - box.height - TOOLTIP_EDGE)
    }
  }
  tip.style.left = `${Math.round(left)}px`
  tip.style.top = `${Math.round(top)}px`
  tip.style.visibility = 'visible'
}

/**
 * Every icon-only press says what it does, read from its `aria-label` when shown.
 * One delegated listener covers presses made later and labels changed by a paint:
 * hover or keyboard focus after a short wait, a pen held a little longer, and
 * gone on scroll, Escape or a press. Never under a finger on a press, and never on
 * focus a script moved after a touch: on a touch screen nothing pops up over the
 * page unasked. A time held under a finger is asked, and says its moment.
 */
export function tooltipsOn(root = document) {
  let waiting = null
  let visible = null
  let press = null
  let pointing = false
  /**
   * Whether the keyboard moved focus last, as `:focus-visible` asks: focus a
   * script hands back after a touch (the drawer closing onto Tade's mark) is
   * not somebody asking what a press does, and its tip covered the banner under it.
   */
  let keyboard = true
  let suppress = null
  const nativeTitles = new Map()
  const listeners = []

  const quietTitle = (node) => {
    const title = node.getAttribute('title')
    if (title === null) return
    if (!nativeTitles.has(node)) nativeTitles.set(node, title)
    node.removeAttribute('title')
  }
  const restoreTitle = (node) => {
    if (!nativeTitles.has(node)) return
    const title = nativeTitles.get(node)
    nativeTitles.delete(node)
    if (node.getAttribute('title') === null) node.setAttribute('title', title)
  }
  const hide = () => {
    if (waiting !== null) globalThis.clearTimeout(waiting.timer)
    waiting = null
    if (visible === null) return
    const ids = (visible.node.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((one) => one !== '' && one !== visible.id)
    if (ids.length === 0) visible.node.removeAttribute('aria-describedby')
    else visible.node.setAttribute('aria-describedby', ids.join(' '))
    visible.tip.remove()
    visible = null
  }
  const stopPress = () => {
    if (press !== null) globalThis.clearTimeout(press.timer)
    press = null
  }
  const dismiss = () => {
    if (press?.long === true) suppress = press.node
    stopPress()
    hide()
  }
  const candidate = (target) => {
    const from = target?.nodeType === 1 ? target : target?.parentElement
    const node = from?.closest?.(
      'button[aria-label], a[href][aria-label], [role="button"][aria-label], time[data-exact]',
    )
    return iconLabel(node) === null ? null : node
  }
  const show = (node) => {
    hide()
    const label = iconLabel(node)
    if (label === null) return
    quietTitle(node)
    const id = `tade-tooltip-${++tooltipSerial}`
    const tip = el('div', {
      class: 'tade-tooltip',
      text: label,
      attrs: { id, role: 'tooltip' },
    })
    tip.style.visibility = 'hidden'
    const layer = node.closest('dialog[open]') ?? root.body
    layer.append(tip)
    const described = new Set(
      (node.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean),
    )
    described.add(id)
    node.setAttribute('aria-describedby', [...described].join(' '))
    visible = { node, tip, id }
    placeTooltip(tip, node)
  }
  const arm = (node, delay = TOOLTIP_WAIT) => {
    if (waiting?.node === node || visible?.node === node) return
    hide()
    quietTitle(node)
    waiting = {
      node,
      timer: globalThis.setTimeout(() => {
        waiting = null
        show(node)
      }, delay),
    }
  }
  const leave = (node, event) => {
    if (event.relatedTarget != null && node.contains(event.relatedTarget)) return
    if (waiting?.node === node || visible?.node === node) hide()
    restoreTitle(node)
  }
  const on = (type, does, capture = true) => {
    root.addEventListener(type, does, capture)
    listeners.push([type, does, capture])
  }

  on('pointerover', (event) => {
    if (event.pointerType === 'touch') return
    const node = candidate(event.target)
    if (node !== null) arm(node)
  })
  on('pointerout', (event) => {
    const node = candidate(event.target)
    if (node !== null) leave(node, event)
  })
  on('pointerdown', (event) => {
    stopPress()
    suppress = null
    pointing = true
    keyboard = false
    hide()
    const node = candidate(event.target)
    if (node !== null) quietTitle(node)
    // Nothing pops up under a finger (the person's rule): a touch on a press only
    // presses. A time is no press, and on a phone a held touch is the only way to
    // read its whole moment (`times.js`'s `timeShown`), so it is asked for there.
    const held = event.pointerType === 'pen' || (event.pointerType === 'touch' && isTime(node))
    if (node === null || !held || event.isPrimary === false || (event.button ?? 0) !== 0) return
    const id = event.pointerId ?? 1
    press = {
      node,
      id,
      x: event.clientX ?? 0,
      y: event.clientY ?? 0,
      long: false,
      timer: globalThis.setTimeout(() => {
        if (press?.id !== id) return
        press.long = true
        show(node)
      }, TOOLTIP_HOLD),
    }
  })
  on('pointermove', (event) => {
    if (press === null || (event.pointerId ?? 1) !== press.id) return
    if (
      Math.hypot((event.clientX ?? press.x) - press.x, (event.clientY ?? press.y) - press.y) <= 10
    )
      return
    stopPress()
    hide()
  })
  on('pointerup', (event) => {
    pointing = false
    if (press === null || (event.pointerId ?? 1) !== press.id) return
    const held = press
    stopPress()
    hide()
    if (!held.long) return
    suppress = held.node
    globalThis.setTimeout(() => {
      if (suppress === held.node) suppress = null
    }, 0)
  })
  on('pointercancel', () => {
    pointing = false
    suppress = null
    stopPress()
    hide()
  })
  on('click', (event) => {
    pointing = false
    stopPress()
    hide()
    const node = candidate(event.target)
    if (suppress !== null && (node === suppress || suppress.contains(event.target))) {
      event.preventDefault()
      event.stopPropagation()
    }
    suppress = null
  })
  on('contextmenu', (event) => {
    if (press?.long !== true && suppress === null) return
    event.preventDefault()
    event.stopPropagation()
  })
  on('focusin', (event) => {
    if (pointing || !keyboard) return
    const node = candidate(event.target)
    if (node !== null) arm(node)
  })
  on('focusout', (event) => {
    const node = candidate(event.target)
    if (node !== null) leave(node, event)
  })
  on('keydown', (event) => {
    keyboard = true
    if (event.key !== 'Escape') return
    dismiss()
  })
  on('scroll', dismiss)
  globalThis.addEventListener?.('blur', dismiss)
  globalThis.addEventListener?.('resize', dismiss)

  return () => {
    stopPress()
    hide()
    for (const [type, does, capture] of listeners) root.removeEventListener(type, does, capture)
    globalThis.removeEventListener?.('blur', dismiss)
    globalThis.removeEventListener?.('resize', dismiss)
    for (const node of nativeTitles.keys()) restoreTitle(node)
  }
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

/** What the confirm's own press says: the act, and on which machine where one is named. */
export function sureMain(words, on = machine) {
  return on === '' ? words : `${words} on ${on}`
}

/** What the confirm's other press says: nothing happens. */
export const KEEP_IT = 'Keep'

/** A final press that loses something is drawn red in its confirm; the rest in the page's own colour. */
const LOSES = /^(remove|delete|close|sign|revoke|forget|throw|turn off)/i

/**
 * A button that does something final: the press opens a confirm — a small
 * dialog at a desk, a sheet at the foot of a phone — that asks in one line,
 * says what changes in one more where the question alone does not
 * (`opts.what`), and does it on one more press, beside Keep. It asks for no
 * passkey (the door asked at the login): it is what stops a mis-tap, and the
 * body's own `confirm` literal is the other half. `opts.again` is the key that
 * presses it (`m` on a merge), which pressed again in its confirm is the
 * second press. Only what the window asks before is asked here: an act it
 * does in one keypress is one press here too.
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

/**
 * The same confirm, opened by something that is not a press of its own: ⌘K's
 * acts, and the Remove question, whose other answers are `opts.also` —
 * `{ words, does }` each, drawn between Keep and the act — and whose act says
 * its own words (`opts.yes`).
 */
export function confirmAct(words, does, opts = {}) {
  return confirmOf(null, words, does, opts)
}

/** The confirm itself, over the page, and gone once it closes. */
function confirmOf(from, words, does, opts) {
  const asked = sureQuestion(words, opts.sure)
  const sheet = el('dialog', { class: 'over confirm', attrs: { 'aria-label': asked } })
  const done = (then) => () => {
    sheet.close()
    then()
  }
  const yes = button(opts.yes ?? sureMain(words), {
    kind: LOSES.test(words) ? 'main is-loss' : 'main',
    does: done(does),
  })
  const no = button(KEEP_IT, { kind: 'quiet', does: () => sheet.close() })
  const also = (opts.also ?? []).map((one) => button(one.words, { does: done(one.does) }))
  const shut = button('', { kind: 'bare confirm-x', icon: 'close', label: 'Close' })
  shut.addEventListener('click', () => sheet.close())
  into(
    sheet,
    into(el('div', { class: 'confirm-top' }), el('h3', { class: 'confirm-h', text: asked }), shut),
    ...(opts.what ? [el('p', { class: 'confirm-what', text: opts.what })] : []),
    into(el('div', { class: 'confirm-acts' }), no, ...also, yes),
  )
  sheetGestures(sheet, () => sheet.close())
  // Its key pressed again (`m` on a merge): the page takes no key under a modal, so the confirm does.
  sheet.addEventListener('keydown', (event) => {
    if (opts.again === undefined || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key.toLowerCase() !== opts.again) return
    event.preventDefault()
    done(does)()
  })
  sheet.addEventListener('close', () => {
    sheet.remove()
    from?.focus?.()
  })
  // Beside its press, so a menu it is in keeps it and a press drawn again takes
  // its question with it; the top layer puts it over everything.
  if (from === null || from.isConnected === false) document.body.append(sheet)
  else from.after(sheet)
  sheet.showModal()
  yes.focus?.()
  return sheet
}

/** Text that folds when it is long, with a press that shows all of it, said as `words` closed and open. */
export function foldable(klass, most = 420, words = ['Show all', 'Show less']) {
  const node = el('div', { class: 'fold' })
  const body = el('p', { class: `fold-text ${klass}` })
  const more = el('button', { class: 'more', attrs: { type: 'button', 'aria-expanded': 'false' } })
  into(node, body, more)
  let open = false
  let long = false
  const draw = () => {
    body.classList.toggle('is-folded', long && !open)
    more.hidden = !long
    textIn(more, open ? words[1] : words[0])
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
    say(said, put = textIn) {
      put(body, said)
      long = said.length > most
      draw()
    },
    /** All of it, with no press: what is never folded here. */
    whole() {
      long = false
      draw()
    },
    /** As a press on it does. */
    turn() {
      open = !open
      draw()
    },
    /** Folded again: what is in it is another one's. */
    shut() {
      open = false
      draw()
    },
  }
}

/** A phone or a Duo, as the root last said (`aside.js`'s `pocket`): its boxes have no model press in them. */
export const onPocket = () =>
  globalThis.document?.documentElement?.classList?.contains('pocket') === true

/**
 * What a row says: its words, or a gate's, longest first. Of a gate's the name goes
 * whole where both do not fit (`.ag-gate`), so neither is ever cut.
 */
export function saysIn(node, said, gate) {
  const [whole, step] = gate ?? []
  if (whole !== said || step === undefined || !whole.endsWith(step)) {
    node.classList.remove('ag-gate')
    textIn(node, said)
    return
  }
  if (!node.classList.contains('ag-gate')) {
    node.classList.add('ag-gate')
    node.replaceChildren(el('span'), el('span'))
  }
  textIn(node.firstChild, whole.slice(0, -step.length))
  textIn(node.lastChild, step)
}
