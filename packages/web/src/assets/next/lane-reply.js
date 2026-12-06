// What an agent has up in its own lane, as presses: its harness's yes/no, or a
// question put up as a form (`task.inLane`). One press answers a yes/no, and a
// question with one choice; several, or one that takes several, are picked and
// then sent together. All of it is the `reply` verb, which names what is up by
// its id and sends the options by their place: its harness presses the keys.

import { classOn, el, into, textIn } from '../dom.js'
import { button } from './make.js'

/** Whether one press of an option answers all of it: a yes/no, or one question with one choice. */
export const answeredByOne = (up) =>
  up.kind === 'permission' || (up.questions.length === 1 && !up.questions[0].many)

/** The picks with option `n` of question `at` pressed: one of one, or on and off of many. */
export function pickedWith(picks, up, at, n) {
  return picks.map((on, q) => {
    if (q !== at) return on
    if (!up.questions[q].many) return on.includes(n) ? [] : [n]
    return on.includes(n) ? on.filter((one) => one !== n) : [...on, n].sort((a, b) => a - b)
  })
}

/** Whether every question has something picked, so the answer can be sent. */
export const picksReady = (up, picks) =>
  up.questions.length > 0 && up.questions.every((_, at) => (picks[at] ?? []).length > 0)

/**
 * The presses for what is up. `send(id, picks)` answers it, `{ ok, said }`.
 * `update(up, can)`: what is up now, or null, and whether this device may
 * answer it here — `{ kind: 'yes' }`, or `{ kind: 'no', why }`.
 */
export function laneReplyOf(send) {
  const node = el('div', {
    class: 'lane-reply',
    attrs: { role: 'group', 'aria-label': 'What it asks in its own lane' },
  })
  const says = el('pre', {
    class: 'cmdline',
    attrs: { tabindex: '0', 'aria-label': 'What it wants permission for' },
  })
  const list = el('div', { class: 'lane-qs' })
  const line = el('div', { class: 'row-btn' })
  // Not "Answer": that is the conversation's own form's press, beside it in the same box.
  const answer = button('Send', {
    kind: 'main',
    label: 'Send these answers',
    does: () => void go(picks),
  })
  const why = el('p', { class: 'quiet' })
  into(line, answer)
  into(node, says, list, line, why)
  let up = null
  let can = { kind: 'no', why: '' }
  let picks = []
  let sending = false
  /** Each option's button, by question and place. */
  let presses = []

  async function go(chosen) {
    if (sending || up === null || can.kind !== 'yes') return
    sending = true
    draw()
    try {
      await send(up.id, chosen)
    } finally {
      sending = false
      draw()
    }
  }

  /** The questions and their options, made again only when what is up is another. */
  function build() {
    list.replaceChildren()
    presses = []
    if (up === null) return
    const one = answeredByOne(up)
    for (const [at, question] of up.questions.entries()) {
      const part = el('div', { class: 'lane-q' })
      // A yes/no's question is the harness's own, and says nothing the head does not.
      if (up.kind !== 'permission') into(part, el('p', { class: 'lane-ask', text: question.ask }))
      const options = el('div', { class: 'row-btn' })
      const row = question.options.map((option, n) => {
        const pressed = one
          ? () => void go(up.questions.map((_, q) => (q === at ? [n] : [])))
          : () => {
              picks = pickedWith(picks, up, at, n)
              draw()
            }
        const press = button(option.label, {
          kind: one && n === 0 ? 'main' : '',
          does: pressed,
        })
        if (option.detail !== null) press.setAttribute('title', option.detail)
        if (!one) press.setAttribute('aria-pressed', 'false')
        into(options, press)
        return press
      })
      presses.push(row)
      into(part, options)
      into(list, part)
    }
  }

  function draw() {
    node.hidden = up === null
    if (up === null) return
    says.hidden = up.kind !== 'permission'
    textIn(says, up.kind === 'permission' ? up.says : '')
    const pressable = up.pressable && can.kind === 'yes'
    list.hidden = !pressable
    const one = answeredByOne(up)
    line.hidden = !pressable || one
    answer.disabled = sending || !picksReady(up, picks)
    for (const [at, row] of presses.entries()) {
      for (const [n, press] of row.entries()) {
        press.disabled = sending
        if (one) continue
        const on = (picks[at] ?? []).includes(n)
        press.setAttribute('aria-pressed', on ? 'true' : 'false')
        classOn(press, 'on', on)
      }
    }
    why.hidden = pressable
    textIn(why, up.pressable ? (can.why ?? '') : (up.why ?? ''))
  }

  return {
    node,
    update(next, may) {
      const other = next?.id !== up?.id
      up = next ?? null
      can = may
      if (other) {
        picks = (up?.questions ?? []).map(() => [])
        build()
      }
      draw()
    },
    /** Whether it is drawn: what is up, from this machine. */
    shown: () => !node.hidden,
  }
}
