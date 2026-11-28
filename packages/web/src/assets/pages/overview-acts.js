// A row's presses in the overview: Open, then what `rowActsOf` allows, each
// sent by `bodyFor` and answered by `afterAnswer`, as a card's (`quick.js`).
// Stop and Close ask twice. What happened goes to `told`, the project's line,
// since a row that changes group is drawn again.

import { afterAnswer, bodyFor } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, felt, into, textIn } from '../dom.js'
import { icon } from '../icons.js'

const DRAWN = { park: 'pause', start: 'refresh', stop: 'stop', remove: 'close' }

const ORDER = ['park', 'start', 'stop', 'remove']

/** `ctx` null draws Open alone; `told(name, came)` says what an act came to. */
export function rowActs(ctx, told) {
  const node = el('div', { class: 'ov-acts' })
  const open = el('a', { class: 'press small quietly', attrs: { href: '/' } })
  into(open, icon('arrow'), el('span', { text: 'Open' }))
  node.append(open)
  const presses = new Map()
  let held = null
  let going = false

  const send = async (verb, press) => {
    if (going || held === null || ctx === null) return
    going = true
    press.disabled = true
    const task = held
    const answer = await ctx.ask(
      'POST',
      `/api/act/${verb}`,
      bodyFor(verb, task, keyOf(), ctx.revOf(), {}),
    )
    going = false
    press.disabled = false
    if (answer.status === 200) felt()
    told(task.name ?? task.id, afterAnswer(answer, ctx.sentence(answer)))
  }

  for (const verb of ORDER) {
    const press = el('button', { class: 'press small quietly', attrs: { type: 'button' } })
    const label = el('span')
    into(press, icon(DRAWN[verb]), label)
    press.hidden = true
    const one = { press, label, word: '', asks: false, asked: false }
    press.addEventListener('click', () => {
      if (one.asks && !one.asked) {
        one.asked = true
        classOn(press, 'asked', true)
        textIn(label, `${one.word}?`)
        return
      }
      one.asked = false
      classOn(press, 'asked', false)
      textIn(label, one.word)
      void send(verb, press)
    })
    presses.set(verb, one)
    node.append(press)
  }

  return {
    node,
    update(task, href, acts) {
      held = task
      open.setAttribute('href', href)
      const shown = new Map(ctx === null ? [] : acts.map((act) => [act.verb, act]))
      for (const [verb, one] of presses) {
        const act = shown.get(verb)
        one.press.hidden = act === undefined
        if (act === undefined) {
          one.asked = false
          classOn(one.press, 'asked', false)
          continue
        }
        one.word = act.word
        one.asks = act.asks
        if (!one.asked) textIn(one.label, act.word)
      }
    },
  }
}
