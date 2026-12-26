// What an agent asks, as presses: its one question is answered by one press on
// an option; several, or one that takes several, are picked first and sent
// together, with other words for each.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { textSaid } from './agent-items.js'
import { askedIn, askedOf } from './agent-row.js'
import { button } from './make.js'
import { STEER_MOST } from './words.js'

/** Whether its options can be pressed: all are here whole, and it is no plan. */
export const pressable = (open) =>
  open.plan === null &&
  open.asks.length > 0 &&
  open.asks.every(
    (ask) => ask.options.length > 0 && ask.options.every((one) => one.label.more === 0),
  )

/** Whether one press answers all of it. */
export const isOne = (open) => open.asks.length === 1 && !open.asks[0].many

/**
 * What is sent: `picks` is, for each question, the options picked and the other
 * words. Each answer says which question it is of; the questions' own words are
 * left out only where the message would be too long to send.
 */
export function answerOf(open, picks) {
  const answers = open.asks.map((ask, at) => {
    const { on, words } = picks[at]
    const said = ask.options.filter((_, n) => on.includes(n)).map((one) => one.label.words)
    return [...said, words.trim()].filter((one) => one !== '').join(', ')
  })
  if (answers.length === 1) return answers[0]
  const whole = open.asks.map((ask, at) => `${textSaid(ask.ask)}\n${answers[at]}`).join('\n\n')
  if (whole.length <= STEER_MOST) return whole
  return answers.map((one, at) => `Question ${at + 1}: ${one}`).join('\n')
}

/** The questions with nothing picked or written. */
export const unanswered = (open, picks) =>
  open.asks.filter((_, at) => picks[at].on.length === 0 && picks[at].words.trim() === '')

/** The picks with one option pressed: one of one, or on and off of many. */
export function pickedIn(pick, n, many) {
  if (!many) return { ...pick, on: pick.on.includes(n) ? [] : [n] }
  return {
    ...pick,
    on: pick.on.includes(n)
      ? pick.on.filter((one) => one !== n)
      : [...pick.on, n].sort((a, b) => a - b),
  }
}

/**
 * `on.send(words, name)` says what came of it, `{ ok, said }`. The other words are
 * kept by the name of what is open, one to a line: `on.words(name)`, `on.keep(name, words)`.
 */
export function askFormOf(on) {
  const node = el('div', {
    class: 'asked-of scrolls',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What it asks' },
  })
  const read = askedOf()
  const list = el('div', { class: 'opts-of' })
  into(node, read, list)
  const line = el('div', { class: 'row-btn' })
  const send = button('Answer', { kind: 'main', does: () => void go(null) })
  const count = el('span', { class: 'quiet' })
  into(line, send, count)
  let open = null
  let can = false
  /** Of the question that is open: what is picked, what was sent, whether it is being sent. */
  let key = null
  let picks = []
  let busy = false
  let sent = false

  async function go(one) {
    if (open === null || busy || sent) return
    const mine = key
    const words = one ?? answerOf(open, picks)
    busy = true
    draw()
    const got = await on.send(words, mine)
    if (key !== mine) return
    busy = false
    sent = got.ok
    draw()
  }

  function press(at, n) {
    // A question that is gone, or was another agent's, is never answered by its old buttons.
    if (open === null) return
    if (isOne(open)) {
      void go(open.asks[0].options[n].label.words)
      return
    }
    picks = picks.map((pick, n2) => (n2 === at ? pickedIn(pick, n, open.asks[at].many) : pick))
    draw()
  }

  function draw() {
    const shown = can && pressable(open)
    read.hidden = shown
    list.hidden = !shown
    line.hidden = !shown || isOne(open)
    if (!shown) return
    keyed(
      list,
      open.asks.map((ask, at) => ({ ...ask, at, key: `${at}` })),
      (ask) => ask.key,
      askNode,
      askIn,
    )
    const left = unanswered(open, picks)
    send.disabled = busy || sent || left.length > 0
    const n = open.asks.length
    textIn(count, left.length === 0 || n === 1 ? '' : `${n - left.length} of ${n} answered`)
  }

  function askNode(ask) {
    const box = el('fieldset', { class: 'ask' })
    const other = el('input', { class: 'opt-other', attrs: { type: 'text' } })
    other.addEventListener('input', () => {
      picks[ask.at] = { ...picks[ask.at], words: other.value }
      const all = picks.map((pick) => pick.words).join('\n')
      on.keep(key, all.trim() === '' ? '' : all)
      draw()
    })
    return into(box, el('legend', { class: 'ask-said' }), el('div', { class: 'opts' }), other)
  }

  function askIn(box, ask) {
    const [said, opts, other] = box.children
    textIn(said, textSaid(ask.ask))
    const one = isOne(open)
    other.hidden = one
    other.disabled = busy || sent
    other.setAttribute('placeholder', 'Other words')
    other.setAttribute('aria-label', `Other words for: ${textSaid(ask.ask)}`)
    if (other.value !== picks[ask.at].words) other.value = picks[ask.at].words
    keyed(
      opts,
      ask.options.map((option, n) => ({ ...option, n, key: `${n}` })),
      (option) => option.key,
      (option) => {
        const made = el('button', { class: 'opt', attrs: { type: 'button' } })
        made.addEventListener('click', () => press(ask.at, option.n))
        return into(made, el('b'), el('span'))
      },
      (made, option) => {
        textIn(made.firstChild, textSaid(option.label))
        textIn(made.lastChild, textSaid(option.about))
        made.lastChild.hidden = option.about === null
        made.disabled = busy || sent
        const picked = picks[ask.at].on.includes(option.n)
        classOn(made, 'on', picked)
        if (one) made.removeAttribute('aria-pressed')
        else made.setAttribute('aria-pressed', picked ? 'true' : 'false')
      },
    )
  }

  function reread() {
    const kept = key === null ? [] : on.words(key).split('\n')
    picks = picks.map((pick, at) => ({ ...pick, words: kept[at] ?? '' }))
  }

  return {
    node,
    line,
    again() {
      if (key === null || busy || sent) return
      reread()
      draw()
    },
    /** What is open, whether it can be answered here, how it is drawn, its name. True for another one. */
    update(next, view, may, name) {
      const other = name !== key
      if (other) {
        key = name
        busy = false
        sent = false
        picks = (next?.asks ?? []).map(() => ({ on: [] }))
        reread()
      }
      open = next
      can = may
      node.hidden = open === null
      if (open === null) {
        line.hidden = true
        return false
      }
      askedIn(read, open, view)
      draw()
      return other
    },
  }
}

/**
 * A command, breakable after its separators and nowhere else where it has one:
 * a path or a dotted name wraps at `/` `.` `_` `=`, never mid-word, and a flag's
 * `-` stays with its name. `<wbr>` adds no character, so it copies as it was.
 */
export function commandIn(node, text) {
  if (node.dataset.text === text) return node
  node.dataset.text = text
  node.textContent = ''
  for (const part of text.split(/(?<=[/._=,:])(?=[^\s/._=,:])/)) {
    if (node.lastChild !== null) node.append(document.createElement('wbr'))
    // A line may end after a hyphen: a flag's own is held to the name after it.
    for (const [at, bit] of part.split(/((?<=^|\s)-+[^\s/._=,:-]+)/).entries()) {
      if (bit === '') continue
      node.append(at % 2 === 1 ? el('span', { class: 'flag', text: bit }) : bit)
    }
  }
  return node
}
