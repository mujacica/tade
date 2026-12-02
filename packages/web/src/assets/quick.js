// The presses on a card: the answers to an agent waiting on you, a thumb's
// reach from the overview.
//
// **The window's acts, and nothing else.** Each press is a verb out of
// `acts.js` — `controlsFor` decides whether it is drawn, `bodyFor` what it
// sends, `afterAnswer` what came of it — and the machine re-asks the setting,
// the origin, the passkey and the state at the act whatever the card said. A
// verb this device cannot ask for is **absent**; a verb the world cannot do
// right now is absent too, because its reason is the window's to give in
// full, one tap away in the full view.
//
// Four presses and a link: allow and deny what an agent is waiting on, mark it
// finished (two taps, as everywhere — finishing starts whatever waited on it),
// set it aside or pick it back up, and *Tell* — which opens the agent in the
// full view (`agentPath`), because telling an agent something is a sentence
// typed into its own lane and a card is no place to write one. **Allow is never blind**:
// above it, whole, the command it allows, and no Allow where any of it is not
// here to be read (`answersFor`).

import { afterAnswer, answersFor, bodyFor, confirms, controlsFor } from './acts.js'
import { keyOf } from './controls.js'
import { classOn, el, felt, into, textIn } from './dom.js'
import { icon } from './icons.js'
import { agentPath } from './routes.js'
import { THERE_VERBS } from './there.js'
import { answerIn, command, commandIn } from './ui.js'

/** The verbs a card offers a press for, in the order they are drawn. */
export const QUICK = ['answer', 'done', 'park']

/** The short word on each press: a card is a thumb's width, not a sentence's. */
export function quickWord(verb, row, asked = false) {
  if (asked) return 'Sure?'
  switch (verb) {
    case 'answer':
      return `Allow ${row.approval?.tool ?? ''}`.trim()
    case 'done':
      return 'Done'
    case 'park':
      return row.parked === true ? 'Resume' : 'Set aside'
    default:
      return ''
  }
}

/** `command: false` where the page draws the command itself. */
export function quickActs(ctx, opts = {}) {
  const node = el('div', { class: 'quick' })
  const toRun = opts.command === false ? null : command()
  toRun?.classList.add('quick-command')
  // Nothing until a row says what may be asked of it.
  node.hidden = true
  const said = el('p', { class: 'quick-said', attrs: { role: 'status' } })
  const atMachine = el('p', { class: 'quick-said' })
  const presses = new Map()
  let held = null
  let going = false

  const send = async (verb, typed, press) => {
    if (going || held === null) return
    if (verb === 'answer' && typed.allow === true && !answersFor(held, true).allow) return
    going = true
    press.disabled = true
    const answer = await ctx.ask(
      'POST',
      `/api/act/${verb}`,
      bodyFor(verb, held, keyOf(), ctx.revOf(), typed),
    )
    going = false
    press.disabled = false
    if (answer.status === 200) felt()
    const came = afterAnswer(answer, ctx.sentence(answer))
    answerIn(said, came.said, came.trouble)
  }

  const pressOf = (verb, word, kind, typed, drawn) => {
    const press = el('button', { class: `press small ${kind}`, attrs: { type: 'button' } })
    const label = el('span')
    into(press, icon(drawn), label)
    let asked = false
    press.addEventListener('click', () => {
      if (confirms(verb) && !asked) {
        asked = true
        classOn(press, 'asked', true)
        textIn(label, quickWord(verb, held ?? {}, true))
        return
      }
      asked = false
      classOn(press, 'asked', false)
      void send(verb, typed, press)
    })
    presses.set(word, { press, label, verb })
    return press
  }

  const allow = pressOf('answer', 'allow', '', { allow: true }, 'check')
  const deny = pressOf('answer', 'deny', 'quietly', { allow: false }, 'close')
  const done = pressOf('done', 'done', 'quietly', { summary: '' }, 'flag')
  const park = pressOf('park', 'park', 'quietly', {}, 'pause')
  const tell = el('a', { class: 'press small quietly', attrs: { href: '/' } })
  into(tell, icon('talk'), el('span', { text: 'Tell' }))
  into(node, toRun, allow, deny, done, park, tell, atMachine, said)

  return {
    node,
    update(task, view) {
      held = task
      const acts = view.may.acts ?? {}
      const standing = new Map(
        controlsFor(task, acts, [...QUICK, 'steer']).map((one) => [one.verb, one.kind]),
      )
      // Another machine's card (`thereCtx`): only what its outbox takes.
      const yes = (verb) =>
        standing.get(verb) === 'yes' && (ctx.machine === undefined || THERE_VERBS.includes(verb))
      const answers = answersFor(task, yes('answer'))
      allow.hidden = !answers.allow
      deny.hidden = !answers.deny
      atMachine.hidden = answers.said === ''
      textIn(atMachine, answers.said)
      done.hidden = !yes('done')
      park.hidden = !yes('park')
      tell.hidden = !yes('steer')
      tell.setAttribute('href', agentPath(task.id, ctx.machine ?? ''))
      if (toRun !== null) commandIn(toRun, yes('answer') ? (task.approval?.command ?? null) : null)
      for (const one of presses.values()) {
        if (one.press.classList.contains('asked')) continue
        textIn(one.label, one === presses.get('deny') ? 'Deny' : quickWord(one.verb, task))
      }
      node.hidden = [allow, deny, done, park, tell].every((one) => one.hidden)
    },
  }
}
