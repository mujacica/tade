// One project's queue on one machine, drawn and pressed: the same part on the
// Queue screen and on the project's own. Patched in place, so a row under a
// thumb or with the focus stays the same row, and a press asked twice keeps its
// question. A row's presses are made the first time they are looked at: a long
// queue is hundreds of rows and one of them is being pressed.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { press } from './acts.js'
import { leaving } from './agent-lifecycle.js'
import { rowMark } from './folds.js'
import { button, sureButton } from './make.js'
import { HOME, pathOf } from './place.js'
import { pausedSaid } from './work.js'
import { dropOf, meantForTade, pressOn, queueActs, standingOn } from './work-acts.js'

/** The keys a row answers, by what each does. */
const KEYS = { K: 'up', J: 'down', h: 'hold', s: 'start', u: 'back' }
/** The key an act's button shows. */
const SHOWN = { up: '⇧K', down: '⇧J', hold: 'H', start: 'S', back: 'U' }

/** A section's head: its word, its count, and its presses at the end. */
export function headOf(word, level = 'h3') {
  const node = el('header')
  const title = el(level, { text: word })
  const count = el('span', { class: 'cn' })
  const end = el('span', { class: 'r' })
  into(node, title, count, end)
  return { node, title, count, end }
}

export function queuePart(ctx) {
  const node = el('section', { class: 'sec queue-part' })
  const head = headOf('Queue')
  const turn = button('Pause queue', { does: () => void turned('pause') })
  const turnWhy = el('span', { class: 'quiet' })
  into(head.end, turnWhy, turn)
  const band = el('div', { class: 'band' })
  const bandSaid = el('p')
  const resume = button('Resume', { kind: 'main', does: () => void turned('resume') })
  into(band, bandSaid, resume)
  const lead = el('p', { class: 'quiet lead' })
  // What waits on what, over the list of what starts in which order: read the
  // first time a queue has any, as most never do (`queue-graph.js`).
  const graphAt = el('div', { class: 'qg-at' })
  let graph = null
  let reading = false
  const list = el('ol', { class: 'qrs' })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const asideHead = headOf('Held and parked', 'h4')
  const aside = el('ul', { class: 'qrs aside' })
  into(node, head.node, band, lead, graphAt, list, came, asideHead.node, aside)
  let view = null
  let opened = null
  let counts = null

  const say = (words, ok) => {
    came.hidden = false
    textIn(came, words)
    classOn(came, 'is-bad', !ok)
  }

  async function turned(change) {
    const { host } = view
    say('Sending…', true)
    const done = await pressOn(ctx, host, 'queues', { change })
    say(done.said, done.ok)
  }

  async function did(item, act) {
    if (act.off) {
      say(`${act.why}.`, false)
      return
    }
    if (act.verb === 'remove') {
      const holds = act.holds?.length ? ` Holds ${act.holds.join(', ')}.` : ''
      // Read on the press: removing is rare, and the queue's screen asks for its files at once.
      const { undoable } = await import('./undo.js')
      void undoable(ctx, item.row.key, `Removed ${item.row.name}.${holds}`, async () => {
        const got = await press(ctx, item.row, 'remove')
        if (!got.ok) say(`${item.row.name} ${got.said}`, false)
        return got
      })
      return
    }
    say('Sending…', true)
    const done =
      act.verb === 'decide'
        ? await pressOn(ctx, view.host, act.verb, act.typed)
        : await press(ctx, item.row, act.verb, act.typed)
    const about = act.verb === 'decide' ? act.typed.doc.name : item.row.name
    say(`${about} ${done.said}`, done.ok)
  }

  const itemOf = (key) => [...view.items, ...view.aside].find((one) => one.key === key)

  function rowNode() {
    const item = el('li', { class: 'qr' })
    const main = el('button', { class: 'qm', attrs: { type: 'button', 'aria-expanded': 'false' } })
    const first = el('span', { class: 'q1' })
    into(first, el('b'), el('span', { class: 'nx' }))
    into(main, first, el('span', { class: 'q2' }))
    into(item, el('span', { class: 'qn' }), main, el('div', { class: 'qa' }))
    const key = () => item.getAttribute('data-key')
    main.addEventListener('click', () => {
      opened = opened === key() ? null : key()
      draw()
    })
    // Made as soon as somebody is near enough to want them, and not before.
    for (const near of ['pointerenter', 'focusin']) {
      item.addEventListener(near, () => actsIn(item, itemOf(key())))
    }
    item.addEventListener('keydown', (event) => keyOn(event, item))
    item.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData('text/plain', key())
      event.dataTransfer.effectAllowed = 'move'
      dragged = key()
    })
    item.addEventListener('dragend', () => {
      dragged = null
      marked(null)
    })
    item.addEventListener('dragover', (event) => {
      const drop = dropAt(event, item)
      if (drop === null) return
      event.preventDefault()
      marked(item, below(event, item))
    })
    item.addEventListener('dragleave', () => marked(null))
    item.addEventListener('drop', (event) => {
      const drop = dropAt(event, item)
      marked(null)
      if (drop === null) return
      event.preventDefault()
      const act = queueActs(view, drop.item, ctx.session()).find((one) => one.verb === 'place')
      if (act !== undefined) void did(drop.item, { ...act, typed: drop.typed })
    })
    return item
  }

  let dragged = null
  const below = (event, item) => {
    const box = item.getBoundingClientRect()
    return event.clientY > box.top + box.height / 2
  }
  const dropAt = (event, item) =>
    dragged === null
      ? null
      : dropOf(view, dragged, item.getAttribute('data-key'), below(event, item))
  const marked = (item, under = false) => {
    for (const one of list.children) {
      classOn(one, 'drop-over', one === item && !under)
      classOn(one, 'drop-under', one === item && under)
    }
  }

  function keyOn(event, item) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Up and down walk the rows, from a row's own button or any press on it.
    const by = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key]
    if (by !== undefined) {
      const rows = [...node.querySelectorAll('.qm')]
      const to = rows[rows.indexOf(item.querySelector('.qm')) + by]
      if (to === undefined) return
      event.preventDefault()
      event.stopPropagation()
      to.focus()
      return
    }
    const name = KEYS[event.key]
    const one = itemOf(item.getAttribute('data-key'))
    if (name === undefined || one === undefined) return
    const act = queueActs(view, one, ctx.session()).find((each) => each.key === name)
    if (act === undefined) return
    event.preventDefault()
    event.stopPropagation()
    void did(one, act)
  }

  function actsIn(item, one) {
    if (one === undefined) return
    const box = item.lastChild
    const acts = queueActs(view, one, ctx.session())
    const docs = one.docs ?? []
    const is = [
      ...acts.map((act) => `${act.word}${act.off}${act.sure}${act.why}`),
      ...docs.map((doc) => doc.key),
    ].join('|')
    item.tadeItem = one
    // Rebuilt only when the presses change, so one being asked twice keeps its question.
    if (item.tadeActs === is) return
    item.tadeActs = is
    const now = (act) =>
      queueActs(view, item.tadeItem, ctx.session()).find((each) => each.key === act.key)
    const presses = acts.map((act) => {
      const does = () => {
        const fresh = now(act)
        if (fresh !== undefined) void did(item.tadeItem, fresh)
      }
      const made =
        act.sure === undefined
          ? button(act.word, { kind: 'qb', key: SHOWN[act.key], does })
          : sureButton(act.word, does, { kind: 'qb', sure: act.sure })
      made.disabled = act.off
      if (act.off) made.title = act.why
      return made
    })
    const reads = docs.map((doc) =>
      el('a', {
        class: 'btn qb',
        text: `Read ${doc.name}`,
        attrs: { href: pathOf({ ...HOME, task: doc.id }) },
      }),
    )
    if (one.you && docs.length === 0 && one.n !== null)
      reads.push(
        el('a', {
          class: 'btn qb',
          text: 'All documents',
          attrs: { href: pathOf({ ...HOME, view: 'docs' }) },
        }),
      )
    const open = el('a', { class: 'btn qb', text: docs.length === 0 ? 'Read it' : 'Read the task' })
    open.setAttribute('href', pathOf({ ...ctx.place(), task: one.row.id }))
    const off = acts.find((act) => act.off && act.why !== '')
    box.replaceChildren(open, ...reads, ...presses)
    if (off !== undefined) box.append(el('p', { class: 'quiet qa-why', text: `${off.why}.` }))
  }

  function rowIn(item, one) {
    const [n, main] = item.children
    const [first, why] = main.children
    textIn(n, one.n === null ? (rowMark(one.row) === 'parked' ? '‖' : '') : String(one.n))
    textIn(first.firstChild, one.row.name)
    textIn(first.lastChild, one.next ? 'next' : '')
    first.lastChild.hidden = !one.next
    textIn(why, one.why)
    classOn(item, 'is-next', one.next)
    classOn(item, 'is-you', one.you)
    const open = opened === one.key
    classOn(item, 'open', open)
    main.setAttribute('aria-expanded', open ? 'true' : 'false')
    const drags = one.n !== null && fine()
    if (item.draggable !== drags) item.draggable = drags
    if (open || item.tadeActs !== undefined) actsIn(item, one)
  }

  const fine = () => globalThis.matchMedia?.('(pointer: fine)').matches === true

  function drawGraph() {
    graphAt.hidden = !view.chained
    if (!view.chained) return
    if (graph !== null) {
      graph.part.update(view, graph.chains(view))
      return
    }
    if (reading) return
    reading = true
    import('./queue-graph.js').then(
      (read) => {
        const part = read.graphPart(ctx)
        // One queue's chains, worked out once for each view of it.
        const held = new WeakMap()
        const chains = (one) => {
          if (!held.has(one)) held.set(one, read.chainsOf(one, one.rows))
          return held.get(one)
        }
        graph = { part, chains }
        graphAt.replaceChildren(part.node)
        if (view !== null) drawGraph()
      },
      (err) => {
        // Not read, as offline with nothing kept: said, and asked again on the
        // next draw; the list under it says the same in words.
        reading = false
        const said = document.createElement('p')
        said.className = 'qg-said'
        said.textContent = `The drawing of what waits on what did not load (${String(err?.message ?? err)}). The list below says the same.`
        graphAt.replaceChildren(said)
      },
    )
  }

  function draw() {
    if (view === null) return
    const focused = document.activeElement?.closest?.('.qr')
    const was =
      focused !== null && focused !== undefined && node.contains(focused)
        ? focused.getAttribute('data-key')
        : null
    const can = standingOn(view.host, 'queues', ctx.session())
    const paused = view.paused !== null
    band.hidden = !paused
    textIn(bandSaid, pausedSaid(view, ctx.now(), can.kind === 'yes'))
    resume.hidden = can.kind !== 'yes'
    turn.hidden = paused || can.kind !== 'yes'
    turnWhy.hidden = can.kind === 'yes' || can.why === ''
    textIn(turnWhy, can.kind === 'yes' || can.why === '' ? '' : `${can.why}.`)
    lead.hidden = view.lead === ''
    textIn(lead, view.lead)
    drawGraph()
    textIn(head.count, counts ?? (view.items.length === 0 ? '' : String(view.items.length)))
    // A piece removed behind an Undo is off the list until it comes back (`undo.js`).
    const here = (one) => !leaving.has(one.row.key)
    keyed(list, view.items.filter(here), (one) => one.key, rowNode, rowIn)
    list.hidden = view.items.length === 0
    asideHead.node.hidden = view.aside.length === 0
    textIn(asideHead.count, String(view.aside.length))
    aside.hidden = view.aside.length === 0
    keyed(aside, view.aside.filter(here), (one) => one.key, rowNode, rowIn)
    // A row that moved takes the focus with it.
    if (was !== null && !node.contains(document.activeElement)) {
      for (const one of node.querySelectorAll('.qr')) {
        if (one.getAttribute('data-key') === was)
          one.querySelector('.qm').focus({ preventScroll: true })
      }
    }
  }

  return {
    node,
    head,
    turn: (change) => turned(change),
    /** Draw a queue. `said` is its count in other words, where one screen says more. */
    update(next, said = null) {
      counts = said
      if (view !== null && view.key !== next.key) {
        opened = null
        came.hidden = true
      }
      view = next
      draw()
    },
  }
}

/**
 * Put work in a queue, in your own words. `hosts()` is what may be picked; with
 * one there is nothing to pick. What was typed is kept for each until it is in.
 */
export function addPart(ctx, hosts, picks) {
  const node = el('form', { class: 'dock addw' })
  const field = el('div', { class: 'composer' })
  const input = el('textarea', { attrs: { rows: '1', enterkeyhint: 'enter' } })
  const pick = el('select', { attrs: { 'aria-label': 'Which project' } })
  const send = button('Add to queue', { kind: 'main' })
  send.setAttribute('type', 'submit')
  // The same words to Tade, which can start, stop or tidy what is already
  // there — on any machine — where new work in a queue cannot (`meantForTade`).
  const toTade = button('Ask Tade', { does: () => tell() })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const why = el('p', { class: 'quiet' })
  into(field, input)
  if (picks) into(field, pick)
  into(field, toTade, send)
  into(node, field, came, why)
  let picked = null
  /** The press's own key, kept until the words change or the work is in. */
  let key = null
  /** Words that read as Tade's and were not added: pressing Add again with them adds them. */
  let warned = null
  const kept = new Map()

  const host = () => {
    const list = hosts()
    return list.find((one) => one.key === picked) ?? list[0] ?? null
  }
  const fit = () => {
    classOn(node, 'has-words', input.value !== '')
    input.style.height = ''
    if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 180)}px`
  }
  async function go() {
    const at = host()
    const words = input.value
    if (at === null || words.trim() === '' || send.disabled) return
    // Something for Tade about work already there is not new work: say so once,
    // and the same press again adds it all the same.
    if (meantForTade(words) && warned !== words && !toTade.hidden) {
      warned = words
      came.hidden = false
      classOn(came, 'is-bad', true)
      textIn(
        came,
        'That reads like something for Tade about work already there, so it was not added: Ask Tade, or press Add to queue again to make it new work.',
      )
      return
    }
    send.disabled = true
    came.hidden = false
    classOn(came, 'is-bad', false)
    textIn(came, 'Sending…')
    key ??= crypto.randomUUID()
    const done = await pressOn(ctx, at, 'add', { words }, key)
    send.disabled = false
    textIn(came, done.said)
    classOn(came, 'is-bad', !done.ok)
    if (!done.ok) return
    key = null
    if (input.value !== words) return
    input.value = ''
    kept.delete(at.key)
    fit()
  }
  /** The words to Tade, sent as its own box sends them, and Tade's screen opened on them. */
  function tell() {
    const words = input.value
    if (words.trim() === '' || ctx.toTade === undefined) return
    ctx.toTade(words)
    const at = host()
    if (at !== null) kept.delete(at.key)
    input.value = ''
    warned = null
    key = null
    came.hidden = true
    fit()
  }
  node.addEventListener('submit', (event) => {
    event.preventDefault()
    void go()
  })
  input.addEventListener('input', () => {
    key = null
    warned = null
    const at = host()
    if (at !== null) kept.set(at.key, input.value)
    fit()
  })
  input.addEventListener('keydown', (event) => {
    const keyboard = globalThis.matchMedia?.('(pointer: fine)').matches === true
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !keyboard) return
    event.preventDefault()
    void go()
  })
  pick.addEventListener('change', () => {
    // The words stay: only where they go changed.
    const words = input.value
    const before = host()
    if (before !== null) kept.delete(before.key)
    picked = pick.value
    key = null
    if (words !== '') kept.set(picked, words)
    update()
  })

  function update() {
    const list = hosts()
    const at = host()
    node.hidden = at === null
    if (at === null) return
    if (picked !== at.key) {
      picked = at.key
      input.value = kept.get(picked) ?? input.value
      came.hidden = true
      fit()
    }
    const can = standingOn(at, 'add', ctx.session())
    field.hidden = can.kind !== 'yes'
    // Only where talking to Tade is on here.
    toTade.hidden = ctx.talking?.() !== true
    why.hidden = can.kind === 'yes' || can.why === ''
    textIn(why, can.kind === 'yes' ? '' : `You cannot add work from here: ${can.why}.`)
    const words = picks ? 'Add work, in your own words' : `Put work into ${at.project}`
    if (input.getAttribute('placeholder') !== words) {
      input.setAttribute('placeholder', words)
      input.setAttribute('aria-label', words)
    }
    if (!picks) return
    keyed(
      pick,
      list,
      (one) => one.key,
      () => el('option'),
      (option, one) => {
        option.value = one.key
        textIn(option, one.project)
      },
    )
    if (pick.value !== picked) pick.value = picked
  }

  return {
    node,
    update,
    type: () => input.focus(),
    /** Another project's screen: what was typed here stays here. */
    reset() {
      picked = null
      input.value = ''
      key = null
      came.hidden = true
    },
  }
}
