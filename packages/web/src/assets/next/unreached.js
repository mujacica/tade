// What the Desk shows when it opens and the machine does not answer: that, what
// this device was last told (counts and a time, nothing more: `offline.js`), and
// a press to try now. It asks again by itself, and goes on only when the machine
// has answered, so a page opened on a train is this page and never a blank one.

import { el, into, textIn } from '../dom.js'
import { clockOf, duration } from '../figures.js'
import { backoffAt } from '../live.js'

/** The counts a device may keep, as they are called here. */
const COUNTS = [
  ['Need you', 'wantsYou'],
  ['Working', 'working'],
  ['In the queue', 'queue'],
  ['Requests', 'inbox'],
  ['Plans', 'runs'],
  ['Projects', 'projects'],
]

/** How long one question may take before it counts as no answer. */
export const ASK_MS = 10_000

/** When a kept view is from, in words, or null where nothing readable was kept. */
export function lastSaid(view, now) {
  if (typeof view?.savedAt !== 'number') return null
  // This device's clock against itself, and the machine's time as the machine's.
  const ago = duration(Math.max(0, now - view.savedAt))
  const at = typeof view.at === 'number' ? clockOf(view.at) : null
  return `Last seen ${ago} ago${at === null ? '' : `, as of ${at}`}`
}

/**
 * The page, and its asking. `ask(signal)` is one question, whose answer
 * `answered` takes and says whether it was one; `later` and `unlater` are the
 * clock. `wake()` asks at once.
 */
export function unreached({
  ask,
  answered,
  kept,
  now,
  later = setTimeout,
  unlater = clearTimeout,
}) {
  const node = el('main', { class: 'outside' })
  const state = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const press = el('button', { class: 'btn main', text: 'Try now', attrs: { type: 'button' } })
  into(
    node,
    el('h1', { text: 'The machine is not answering' }),
    el('p', { text: 'It may be asleep, or Tade may be closed there.' }),
    press,
    state,
  )
  let tries = 0
  let asking = false
  let over = false
  let timer = null

  async function again() {
    if (asking || over) return
    unlater(timer)
    asking = true
    textIn(state, 'Trying…')
    const answer = await ask(AbortSignal.timeout(ASK_MS))
    asking = false
    if (over) return
    if (answered(answer)) {
      over = true
      return
    }
    wait()
  }
  function wait() {
    const ms = backoffAt(tries)
    tries += 1
    textIn(state, `Not answering. Trying again in ${duration(ms)}.`)
    timer = later(() => void again(), ms)
  }
  function wake() {
    tries = 0
    void again()
  }
  press.addEventListener('click', wake)

  void kept().then((view) => {
    const said = lastSaid(view, now())
    if (said === null) return
    const counts = el('dl', { class: 'last-counts' })
    for (const [word, key] of COUNTS) {
      if (typeof view[key] !== 'number') continue
      const one = el('div')
      into(one, el('dt', { text: word }), el('dd', { text: String(view[key]) }))
      into(counts, one)
    }
    into(
      node,
      el('h2', { text: said }),
      counts,
      el('p', {
        class: 'quiet',
        text: 'What this device was last told, not what is happening now.',
      }),
    )
  })
  wait()
  return { node, wake }
}
