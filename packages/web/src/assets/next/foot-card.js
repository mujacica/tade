// The foot's usage, larger: the card that opens over the foot bar when the
// usage there is rested on, focused or tapped (`frame.js`'s `planOf`). The
// account in view, each of its limits as a bar with its share and when it
// resets, ‹ › to step round the others, then the tokens each model used today
// and the way to all of it. Limits are an account's and never a model's, so the
// two are two lists.
//
// Read the first time it is wanted, never with the first visit. What it says is
// pure (`modelsView`, `test/desk-usage.test.ts`); the drawing is below it.

import { tokensSaid } from '../call-words.js'
import { el, into, keyed, textIn } from '../dom.js'
import { shortClockOf, whenSaid } from '../figures.js'
import { limitsOf } from './folds.js'
import { accountIn } from './foot.js'
import { barIn } from './frame.js'
import { HOME, pathOf } from './place.js'
import { agoSaid } from './words.js'

/** How far the card stands off the foot and the window's edges. */
const GAP = 8
/** How long the pointer rests on the usage before the card opens, and is away before it closes. */
const OPENS = 350
const CLOSES = 300

/** Since when the tokens are counted: the machine's midnight, on this device's clock. */
export function sinceSaid(at, now) {
  if (at === null || at === undefined) return ''
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return today ? `since ${shortClockOf(at)} today` : `since ${whenSaid(at, now)}`
}

/** The tokens each model used, the biggest the whole bar, and what to say where there are none. */
export function modelsView(store, now) {
  const models = store.models
  // No zero rows: a model with no tokens is not usage.
  const rows = [
    ...(models?.rows ?? []).map((one) => ({
      key: one.model ?? '',
      name: one.model ?? 'Model not recorded',
      tokens: one.tokens,
    })),
    ...(models?.others
      ? [
          {
            key: '\u001fothers',
            name: `${models.others.models} more ${models.others.models === 1 ? 'model' : 'models'}`,
            tokens: models.others.tokens,
          },
        ]
      : []),
  ].filter((one) => one.tokens > 0)
  const top = Math.max(1, ...rows.map((one) => one.tokens))
  const since = sinceSaid(store.fresh?.spendSince, now)
  return {
    models: rows.map((one) => ({
      ...one,
      said: `${tokensSaid(one.tokens)} tokens`,
      share: (one.tokens / top) * 100,
    })),
    period: `Tokens by model${since === '' ? '' : `, ${since}`}`,
    none:
      rows.length > 0
        ? ''
        : models === undefined
          ? 'This machine does not say.'
          : models === null
            ? 'Not read yet.'
            : 'None used yet.',
  }
}

/** How old a remembered reading is, where it is one: `reported 3 h ago`. */
export function reportedSaid(store, key, now) {
  const limit = limitsOf(store).find((one) => one.key === key)
  if (limit === undefined || !limit.remembered) return ''
  const ago = agoSaid(limit.at, now)
  return ago === '' ? '' : `reported ${ago}${ago === 'now' ? '' : ' ago'}`
}

/** One limit's row in the card: the foot's bar, and when it resets under it. */
const limitNode = () =>
  into(
    el('li', { class: 'fc-limit' }),
    into(
      el('span', { class: 'm-part' }),
      el('span', { class: 'm-label' }),
      into(el('span', { class: 'm-track', attrs: { 'aria-hidden': 'true' } }), el('i')),
      el('b', { class: 'm-used' }),
    ),
    el('span', { class: 'fc-reset' }),
  )

function limitIn(node, part) {
  const [bar, reset] = node.children
  barIn(bar, part)
  textIn(reset, part.resets)
}

/**
 * The card, over the foot's usage `foot`: the pointer resting on it opens it
 * after a moment and going away closes it after one, moving onto the card
 * keeps it; focus and a tap open it at once, and Escape, a tap outside or a
 * second tap close it. `step(by)` moves the foot's account, which draws the
 * card again; `view()` is what it draws. `wake` is handed the event that read
 * this file, which came before these listeners did.
 */
export function cardOn(foot, press, { step, view }) {
  const card = cardOf({ step })
  card.node.hidden = true
  document.body.append(card.node)
  let shown = false
  let openedAt = 0
  let timer = null
  const later = (does, ms) => {
    clearTimeout(timer)
    timer = setTimeout(does, ms)
  }
  const open = () => {
    clearTimeout(timer)
    if (shown) return
    shown = true
    openedAt = Date.now()
    press.setAttribute('aria-expanded', 'true')
    card.node.hidden = false
    card.update(view())
    card.place(foot)
  }
  const close = () => {
    clearTimeout(timer)
    if (!shown) return
    shown = false
    press.setAttribute('aria-expanded', 'false')
    card.node.hidden = true
  }
  const inside = (target) => foot.contains(target) || card.node.contains(target)
  const heard = {
    mouseenter: () => later(open, OPENS),
    focusin: open,
    // An arrow steps (`frame.js`); the rest of it is the card, or away again —
    // unless the focus or the pointer the same tap brought has only just opened it.
    click: (event) => {
      if (event.target?.closest?.('.fb-step')) return
      if (shown && Date.now() - openedAt > OPENS) close()
      else open()
    },
  }
  for (const [type, does] of Object.entries(heard)) foot.addEventListener(type, does)
  for (const one of [foot, card.node]) {
    one.addEventListener('mouseenter', () => shown && clearTimeout(timer))
    one.addEventListener('mouseleave', () => later(close, CLOSES))
  }
  foot.addEventListener('focusout', (event) => {
    if (!inside(event.relatedTarget)) later(close, CLOSES)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && shown) close()
  })
  document.addEventListener('pointerdown', (event) => {
    if (shown && !inside(event.target)) close()
  })
  return {
    wake: (type) => (type === 'click' ? open() : heard[type]?.()),
    update: () => shown && card.update(view()),
    close,
  }
}

/** The card's drawing. `step(by)` moves the foot's account. */
export function cardOf({ step }) {
  const node = el('div', {
    class: 'foot-card',
    attrs: { role: 'dialog', 'aria-label': 'Usage' },
  })
  const stepper = (by, label, words) => {
    const press = el('button', {
      class: 'fb-step',
      text: words,
      attrs: { type: 'button', 'aria-label': label },
    })
    press.addEventListener('click', () => step(by))
    return press
  }
  const back = stepper(-1, 'Previous account', '‹')
  const next = stepper(1, 'Next account', '›')
  const name = el('b', { class: 'fc-name' })
  const note = el('span', { class: 'fc-note' })
  const head = into(
    el('div', { class: 'fc-head' }),
    back,
    into(el('div', { class: 'fc-who' }), name, note),
    next,
  )
  const limits = el('ul', { class: 'fc-limits' })
  const quiet = el('p', { class: 'fc-none' })
  const period = el('h3')
  const models = el('ul', { class: 'fc-models' })
  const none = el('p', { class: 'fc-none' })
  const all = el('a', {
    class: 'fc-all btn quiet',
    text: 'All usage and money',
    attrs: { href: pathOf({ ...HOME, view: 'usage' }) },
  })
  into(
    node,
    head,
    limits,
    quiet,
    into(el('div', { class: 'fc-by-model' }), period, models, none),
    all,
  )
  return {
    node,
    /** `{ accounts, chosen, store, now }`: the foot's accounts and the one in view. */
    update({ accounts, chosen, store, now }) {
      const one = accountIn(accounts, chosen)
      if (one === null) return
      back.hidden = accounts.length < 2
      next.hidden = accounts.length < 2
      textIn(name, one.name)
      textIn(note, reportedSaid(store, one.key, now))
      // A zero share is left out rather than drawn as an empty bar; a reset stays.
      const parts = one.known ? one.parts.filter((part) => part.used === null || part.used > 0) : []
      keyed(limits, parts, (part) => part.label, limitNode, limitIn)
      limits.hidden = parts.length === 0
      quiet.hidden = parts.length > 0
      textIn(
        quiet,
        one.known
          ? parts.length === 0
            ? 'No usage reported yet'
            : ''
          : one.parts[0].spoken.replace(/^n/, 'N'),
      )
      const why = one.why ?? ''
      if (quiet.title !== why) quiet.title = why
      const view = modelsView(store, now)
      textIn(period, view.period)
      keyed(
        models,
        view.models,
        (row) => row.key,
        () =>
          into(
            el('li', { class: 'fc-model' }),
            el('span', { class: 'fc-mname' }),
            el('span', { class: 'fc-tokens' }),
            into(el('span', { class: 'm-track', attrs: { 'aria-hidden': 'true' } }), el('i')),
          ),
        (item, row) => {
          const [mname, tokens, bar] = item.children
          textIn(mname, row.name)
          textIn(tokens, row.said)
          // Usage's meters keep a small positive share visible, not rounded to nought.
          const width = `${Math.max(0.5, Math.min(100, row.share)).toFixed(1)}%`
          if (bar.firstChild.style.width !== width) bar.firstChild.style.width = width
        },
      )
      models.hidden = view.models.length === 0
      none.hidden = view.none === ''
      textIn(none, view.none)
    },
    /** Stand over `anchor`, clear of the window's edges: above it, its left edge with the anchor's. */
    place(anchor) {
      const from = anchor.getBoundingClientRect()
      const width = document.documentElement.clientWidth || globalThis.innerWidth || 0
      const height = document.documentElement.clientHeight || globalThis.innerHeight || 0
      const box = node.getBoundingClientRect()
      const left = Math.max(GAP, Math.min(from.left, width - box.width - GAP))
      const bottom = Math.max(GAP, height - from.top + GAP)
      node.style.left = `${Math.round(left)}px`
      node.style.bottom = `${Math.round(bottom)}px`
    },
  }
}
