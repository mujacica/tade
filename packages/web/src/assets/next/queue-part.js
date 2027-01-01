// One project's queue on its page: the plan is its list (`plan-picture.js`), so what runs, what
// comes next and what it waits for are said once, and what can be done with a piece is in its row
// once it is pressed. The keys a row answers are the ones the old list had.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { press } from './acts.js'
import { leaving } from './agent-lifecycle.js'
import { button, sureButton } from './make.js'
import { HOME, pathOf } from './place.js'
import { pictureOf, planIn } from './plan-picture.js'
import { pausedSaid } from './work.js'
import { meantForTade, pressOn, queueActs, standingOn } from './work-acts.js'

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
  const node = el('section', { class: 'queue-part', attrs: { 'aria-label': 'Plan' } })
  const band = el('div', { class: 'band' })
  const bandSaid = el('p')
  const resume = button('Resume', { kind: 'main', does: () => void turned('resume') })
  into(band, bandSaid, resume)
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const picture = pictureOf(ctx, { acts: (box) => actsIn(box) })
  into(node, band, came, picture.node)
  let view = null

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

  const itemOf = (id) => [...view.items, ...view.aside].find((one) => one.row.id === id)
  /** An act as it is now: where a piece stands may have moved since its press was drawn. */
  const now = (id, key) => {
    const item = itemOf(id)
    const act = item && queueActs(view, item, ctx.session()).find((each) => each.key === key)
    if (act) void did(item, act)
    return Boolean(act)
  }

  // Up and down walk the rows, and a queued one answers its acts' keys.
  picture.node.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const row = event.target.closest?.('.pl-row')
    if (!row) return
    const by = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key]
    if (by !== undefined) {
      const rows = [...picture.node.querySelectorAll('.pl-p')]
      const to = rows[rows.indexOf(row.querySelector('.pl-p')) + by]
      if (to === undefined) return
      to.focus()
    } else {
      const key = KEYS[event.key]
      if (key === undefined || !now(row.getAttribute('data-key'), key)) return
    }
    event.preventDefault()
    event.stopPropagation()
  })

  /** What a pressed piece of the queue can be told, for the picture to draw in its row. */
  function actsIn(box) {
    const one = view === null ? undefined : itemOf(box.id)
    if (one === undefined) return null
    const acts = queueActs(view, one, ctx.session())
    const docs = one.docs ?? []
    // What it waits for is the picture's to say; when it starts, and as what, is said here.
    const waiting = one.row.queued.state.kind === 'waiting'
    const says = [waiting || box.says !== '' ? '' : one.stands, one.route]
      .filter(Boolean)
      .join('. ')
    const key = JSON.stringify([
      acts.map((act) => [act.word, act.off, act.sure, act.why]),
      docs.map((doc) => doc.key),
    ])
    const reads = docs.map((doc) =>
      el('a', {
        class: 'btn',
        text: `Read ${doc.name}`,
        attrs: { href: pathOf({ ...HOME, task: doc.id }) },
      }),
    )
    if (one.you && docs.length === 0 && one.n !== null)
      reads.push(
        el('a', {
          class: 'btn',
          text: 'All documents',
          attrs: { href: pathOf({ ...HOME, view: 'docs' }) },
        }),
      )
    const presses = acts.map((act) => {
      const does = () => void now(box.id, act.key)
      const made =
        act.sure === undefined
          ? button(act.word, { key: SHOWN[act.key], does })
          : sureButton(act.word, does, { sure: act.sure })
      made.disabled = act.off
      if (act.off) made.title = act.why
      return made
    })
    const off = acts.find((act) => act.off && act.why !== '')
    const why = off === undefined ? [] : [el('p', { class: 'pl-off', text: `${off.why}.` })]
    return { key, says, nodes: [...reads, ...presses, ...why] }
  }

  return {
    node,
    turn: (change) => turned(change),
    /** Another project: what was pressed in the one before is not in it. */
    reset() {
      came.hidden = true
      picture.reset()
    },
    /** Whether this queue can be paused from here. */
    pauses: () =>
      view !== null &&
      view.paused === null &&
      standingOn(view.host, 'queues', ctx.session()).kind === 'yes',
    /** Draw a queue, and hand back the plan that was drawn. */
    update(next, rows) {
      view = next
      const can = standingOn(view.host, 'queues', ctx.session()).kind === 'yes'
      band.hidden = view.paused === null
      textIn(bandSaid, pausedSaid(view, ctx.now(), can))
      resume.hidden = !can
      // A piece removed behind an Undo is off the plan until it comes back (`undo.js`).
      const plan = planIn(
        rows.filter((row) => !leaving.has(row.key)),
        view.host.project,
        ctx.now(),
        null,
        true,
      )
      picture.node.hidden = plan.boxes.length === 0
      picture.update(plan)
      return plan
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
