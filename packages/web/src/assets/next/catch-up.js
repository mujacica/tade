// Catch up (`?v=threads&w=catch-up`), read the first time it is opened: what is new, one thread at a
// time, in the order the machine gives — what asks you, what you follow, then the rest by channel.
//
// **Looking reads nothing.** An answer names the last line its card showed (`upTo`), so a reply that
// came meanwhile stays new. A card is held until it is answered, whatever is opened from it. Undo is
// the thread put back to unread from where its card began; of a thread kept, its card again.

import { actsOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { askInTime, readSaid } from './in-time.js'
import { button } from './make.js'
import { messagesOf, threadsPath } from './threads.js'
import { boxOf, madeIn } from './threads-parts.js'

/** How far a finger takes a card before it is answered. */
export const CARD_SWIPE = 88

const threads = (n) => `${n} thread${n === 1 ? '' : 's'}`

/** What the end says, as the window says it (`caughtUpSays`, `@tade/core`): neither ever as a 0. */
export function caughtUp(read, kept) {
  if (read > 0) return `${threads(read)} read${kept > 0 ? `, ${kept} kept unread` : ''}`
  return kept > 0 ? `${threads(kept)} kept unread` : 'Nothing new'
}

/**
 * In `node`, the pane's own. `on`: `send(body)`, the act; `row` and `fill`, the thread's own (`threads-screen.js`); `owners()`; `sent(thread)`, what
 * was replied and not read back; `reply(words, thread)`; `open(thread)`; `marked()`, heard as
 * each answer goes; `list()`, the way to the unread threads.
 */
export function catchUp(ctx, node, on) {
  const where = el('p', { class: 'cu-in' })
  const tag = el('em', { class: 'th-tag' })
  const goes = button('Open thread', { kind: 'bare', does: () => on.open(at()) })
  const asked = el('h4')
  const lines = el('ol', { class: 'th-lines' })
  const words = into(el('div', { class: 'cu-words' }), asked, lines)
  const box = boxOf(ctx, {
    label: 'Reply in this thread',
    commands: true,
    skills: () => `/api/thread/skills?thread=${encodeURIComponent(at())}`,
    mentions: () => threadsPath('mentions', { thread: at() }),
    model: () => {},
    begin: (said) => on.reply(said, at()),
  })
  const card = into(
    el('article', { class: 'cu-card' }),
    into(el('header'), where, tag, goes),
    words,
    box.node,
  )
  const ends = el('h3')
  const end = into(
    el('div', { class: 'cu-end' }),
    ends,
    button('Back to Threads', { does: () => on.list() }),
  )
  const did = el('span')
  const undo = button('Undo', { kind: 'bare', does: () => back() })
  const undone = into(el('p', { class: 'cu-did', attrs: { role: 'status' } }), did, undo)
  const keep = button('Keep unread', { key: '←', does: () => answer('keep') })
  const read = button('Mark as read', { kind: 'main', key: '→', does: () => answer('read') })
  const presses = into(el('div', { class: 'cu-acts' }), keep, read)
  into(node, card, end, undone, presses)

  /** One time through: its threads in order, which of them it is at, and what came of each. */
  let order = null
  /** How many there are past the last one named here: the list is read again for them. */
  let past = 0
  let upTo = 0
  let n = 0
  let came = new Map()
  /** Cards by thread, read once and held: the one drawn, and the one after it. */
  let cards = new Map()
  let trouble = ''
  /** The last answer, for Undo: `{ n, thread, as, card, was }`, or `{ id }` of all at once. */
  let last = null
  let all = false
  /** Answers go one after another, so an Undo is never there before what it takes back. */
  let turn = Promise.resolve()
  let session = 0
  const at = () => order?.[n] ?? ''

  function leave() {
    if (order === null && trouble === '') return
    session += 1
    order = last = null
    n = past = upTo = 0
    came = new Map()
    cards = new Map()
    trouble = ''
    all = false
  }

  const ask = async (of, query) => {
    const mine = session
    const got = await askInTime(ctx.ask, threadsPath(of, query))
    if (mine !== session) return null
    if (got.status === 200) return got.body
    trouble = readSaid(got, ctx.sentence)
    ctx.paint()
    return null
  }

  let listing = false
  /** The order, and once more past its end where it named only the first of them. */
  async function list() {
    if (listing) return
    listing = true
    const got = await ask('unread threads')
    listing = false
    if (got === null) return
    const more = got.catchUp.map((one) => one.thread).filter((key) => !order?.includes(key))
    past = more.length > 0 ? got.unread - got.catchUp.length : 0
    order = [...(order ?? []), ...more]
    upTo = Math.max(upTo, got.upTo)
    ctx.paint()
  }

  /** Read `key`'s card, unless it is here or on its way. */
  async function want(key) {
    if (key === undefined || cards.has(key)) return
    cards.set(key, null)
    const got = await ask('catch up', { thread: key })
    if (got === null) return cards.delete(key)
    // Read on another device meanwhile: passed over, and counted as neither.
    if (got.thread === null) passes(key)
    else cards.set(key, got)
    ctx.paint()
  }
  const passes = (key) => {
    order = order.filter((one, i) => one !== key || i < n)
  }
  /** A card read ahead comes to the front: was it read on another device since? */
  async function still(key) {
    if (!cards.get(key)) return
    const got = await ask('catch up', { thread: key })
    if (got?.thread !== null || at() !== key) return
    passes(key)
    ctx.paint()
  }

  const send = (body) => {
    const key = keyOf()
    const go = () => on.send({ key, ...body })
    turn = turn.then(go, go)
    return turn
  }
  /** Sent; where it was not taken, `undo` puts the screen back to before it was pressed. */
  async function sends(body, undo) {
    const mine = session
    const got = await send(body)
    on.marked()
    if (got.ok || mine !== session) return
    undo()
    trouble = got.said
    ctx.paint()
  }

  function answer(as) {
    const thread = at()
    const shown = cards.get(thread)
    if (presses.hidden || keep.disabled || !shown) return
    const was = { n, thread, as, card: shown, was: came.get(thread) }
    trouble = ''
    came.set(thread, as)
    last = was
    cards.delete(thread)
    // What did not fit on this card is the next one, of the same thread: marked, it is now what is new.
    const rest = as === 'read' && shown.left > 0
    if (!rest) {
      n += 1
      void still(at())
    }
    const line = as === 'read' ? shown.upTo : shown.from
    const going = sends({ change: as, thread, line }, () => stepBack(was))
    if (rest) {
      cards.set(thread, null)
      const mine = session
      void going.then(() => {
        if (mine !== session || cards.get(thread) !== null) return
        cards.delete(thread)
        ctx.paint()
      })
    }
    ctx.paint()
  }

  /** At the card `one` answered, as if it had not been. */
  function stepBack(one) {
    n = one.n
    if (one.was === undefined) came.delete(one.thread)
    else came.set(one.thread, one.was)
    cards.set(one.thread, one.card)
    if (last === one) last = null
  }

  function back() {
    const one = last
    if (one === null) return
    last = null
    trouble = ''
    if (one.id !== undefined) {
      all = false
      void sends({ change: 'undo', id: one.id }, () => {
        all = true
      })
    } else {
      stepBack(one)
      // Kept, nothing was written that is not so still.
      if (one.as === 'read')
        void sends({ change: 'keep', thread: one.thread, line: one.card.from }, () => {})
    }
    ctx.paint()
  }

  function markAll() {
    const id = keyOf()
    all = true
    last = { id }
    trouble = ''
    void sends({ change: 'all', line: upTo, id }, () => {
      all = false
      last = null
    })
    ctx.paint()
  }

  // ── a finger, and the arrow keys ──
  let held = null
  const swiped = (dx) => (Math.abs(dx) < CARD_SWIPE ? '' : dx > 0 ? 'read' : 'keep')
  const moves = (dx) => {
    card.style.setProperty('--dx', `${dx}px`)
    classOn(card, 'is-held', dx !== 0)
    node.dataset.aim = swiped(dx)
  }
  card.addEventListener('pointerdown', (event) => {
    // A press, words being typed and what scrolls sideways by itself are their own.
    const own = event.target?.closest?.('button, a, textarea, input, pre, table')
    if (event.pointerType !== 'touch' || event.isPrimary === false || own || keep.disabled) return
    held = { id: event.pointerId, x: event.clientX, y: event.clientY, on: false }
  })
  card.addEventListener('pointermove', (event) => {
    if (held === null || event.pointerId !== held.id) return
    const dx = event.clientX - held.x
    if (!held.on) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(event.clientY - held.y) * 1.2) return
      held.on = true
      card.setPointerCapture?.(held.id)
    }
    moves(dx)
  })
  const lets = (event) => {
    if (held === null || event.pointerId !== held.id) return
    const as = event.type === 'pointerup' && held.on ? swiped(event.clientX - held.x) : ''
    held = null
    moves(0)
    if (as !== '') answer(as)
  }
  card.addEventListener('pointerup', lets)
  card.addEventListener('pointercancel', lets)
  document.addEventListener('keydown', (event) => {
    const as = { ArrowRight: 'read', ArrowLeft: 'keep' }[event.key]
    if (as === undefined || event.defaultPrevented || event.repeat || !node.isConnected) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (node.closest('[hidden]') || document.querySelector('dialog[open]')) return
    if (event.target?.closest?.('input, textarea, select, pre, [contenteditable="true"], .foot'))
      return
    event.preventDefault()
    answer(as)
  })

  let drawn = ''
  return {
    leave,
    /** Everything read, by a press in the head of what it is in. */
    markAll,
    /**
     * Drawn, and what the pane round it says: `3 of 12`, whether there is anything to mark (`all`),
     * and that a card is being read, or why one could not be.
     */
    update(now) {
      if (order === null && trouble === '') void list()
      const over = all || (order !== null && n >= order.length)
      const reading = over && !all && past > 0
      if (reading && trouble === '') void list()
      const shown = over || order === null ? null : (cards.get(at()) ?? null)
      if (!over && order !== null && trouble === '') {
        void want(at())
        if (shown !== null) void want(order[n + 1])
      }
      const may = actsOf(ctx.session()).steer
      keep.disabled = read.disabled = undo.disabled = !may
      card.hidden = presses.hidden = shown === null
      end.hidden = !over || reading
      const said = [...came.values()]
      const count = (as) => said.filter((one) => one === as).length
      textIn(ends, all ? 'Marked all as read' : caughtUp(count('read'), count('keep')))
      const says = { read: 'Marked as read', keep: 'Kept unread' }[last?.as]
      undone.hidden = last === null
      textIn(did, all ? '' : (says ?? ''))
      if (shown !== null) {
        const { thread, channel } = shown
        const key = `${n}:${thread.key}:${shown.from}`
        const fresh = drawn !== key
        drawn = key
        textIn(where, channel ? `# ${channel.name}` : '')
        madeIn(tag, thread.automation, '', ctx.place().machine)
        // Its first message among what is new says the question itself.
        const opens = shown.lines[0]?.at === thread.opening?.at
        asked.hidden = opens
        textIn(asked, thread.opening?.says || thread.title)
        keyed(
          lines,
          [...messagesOf(shown, on.owners(), now), ...on.sent(thread.key)],
          (one) => one.key,
          on.row,
          (item, one) => on.fill(item, one, now),
        )
        box.update(thread.key, { box: ['Reply'], model: null })
        if (fresh) {
          words.scrollTop = 0
          card.classList.remove('is-in')
          void card.offsetWidth
          card.classList.add('is-in')
        }
      } else drawn = ''
      return {
        sub: shown === null ? '' : `${n + 1} of ${order.length + past}`,
        all: may && shown !== null,
        reading: shown === null && end.hidden && trouble === '',
        why: trouble,
      }
    },
  }
}
