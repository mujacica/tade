// The box under a channel and under a thread: words, who will answer them, what a new agent would
// run on, and the lists `/` and `@` open over it. One maker for both, so they cannot differ.

import { classOn, el, into, placeholderOn, textIn } from '../dom.js'
import { boxClipOf } from './box-clip.js'
import { button } from './make.js'
import { micOf } from './mic.js'
import { enterSends, namedIn } from './threads.js'
import { triggerOn } from './trigger.js'

/**
 * `on`: `label`, for a screen reader; `skills()` and `mentions()`, where each list is read, and
 * `commands`, whether `/` lists those too; `answers(anchor)` and `model(anchor)`, what the two
 * presses open; `begin(words)`, asked as they leave the box, which answers what sends them —
 * `send({ ids, to })`, answering `{ ok, said }` — and `gone()`, for words that were not taken.
 */
export function boxOf(ctx, on) {
  const node = el('form', { class: 'th-box' })
  const words = el('textarea', { attrs: { rows: '1', placeholder: '', 'aria-label': on.label } })
  const placeholder = placeholderOn(words)
  const send = button('', { kind: 'main', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  const chip = (klass, does) => {
    const made = button('', { kind: `bare ${klass}`, does: () => void does(made) })
    made.setAttribute('aria-haspopup', 'menu')
    return made
  }
  const answers = chip('th-chip-who', on.answers)
  const model = chip('th-chip-model', on.model)
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  // Dictation: the words after what is typed, never sent by it.
  const mic = micOf({ input: words, put: (w) => (words.value = w), say: (w) => textIn(said, w) })
  // Pictures and files with the words, handed over first (`box-files.js`).
  const files = boxClipOf(ctx, said)
  const field = el('div', { class: 'th-field' })
  const gap = el('span', { class: 'th-gap' })
  files.into(
    field,
    words,
    into(el('div', { class: 'th-field-go' }), answers, model, gap, mic.node, send),
  )
  // The clip with the other presses, under the words.
  answers.before(field.querySelector('.talk-clip'))
  into(node, field, said)

  /** Who can be asked where the words go, once an `@` was typed there. */
  let known = null
  /** What is said under the box because of the words in it now, and goes when they do. */
  let trouble = ''
  /** What it is on now, and the words left unsent in each other place. */
  let at = null
  const unsent = new Map()
  let shown = { box: '', hint: '', who: '', to: '', model: null }

  const list = triggerOn(words, {
    opens: /^\s*\/|(?:^|\s)@/,
    sources: (made) => [
      made.slashOf(ctx, on.skills, on.commands),
      made.mentionsOf(ctx, on.mentions, (got) => {
        known = got
        draw()
      }),
    ],
    over: field,
    put: (text) => {
      words.value = text
      draw()
    },
    failed: (why) => textIn(said, why),
  })
  words.addEventListener('input', (event) => {
    list.typed(event)
    draw()
  })
  // The hint — @, / — is said while the box is focused, never as its standing words.
  words.addEventListener('focus', () => draw())
  words.addEventListener('blur', () => draw())

  function draw() {
    const focused = globalThis.document?.activeElement === words && shown.hint !== ''
    placeholder(focused ? `${shown.box} · ${shown.hint}` : shown.box, shown.box)
    const named = namedIn(words.value, known)
    const who = named.names.length > 0 ? `To ${named.names.join(', ')}` : shown.who
    answers.hidden = who === ''
    textIn(answers.querySelector('.btn-words'), `${who} ▾`)
    answers.title = who
    model.hidden = shown.model === null
    textIn(model.querySelector('.btn-words'), shown.model === null ? '' : `${shown.model.said} ▾`)
    classOn(model, 'is-told', shown.model?.told === true)
    const runs = shown.model?.pending ? 'Switches after this turn' : 'What it runs on'
    model.title = `${runs}: ${shown.model?.said ?? ''}`
    if (said.textContent === trouble || named.trouble !== '') textIn(said, named.trouble)
    trouble = named.trouble
  }

  node.addEventListener('submit', (event) => {
    event.preventDefault()
    go()
  })
  /** One at a time and in order, so three messages typed quickly are three, as they were typed. */
  let turn = Promise.resolve()
  function go() {
    const typed = words.value
    if (typed.trim() === '') return
    list.close()
    const from = at
    const { to } = namedIn(typed, known)
    const mine = on.begin(typed)
    textIn(said, 'Sending…')
    // Out of the box at once: the words are on the screen where they were said, or back here.
    words.value = ''
    draw()
    turn = turn.then(() => sent(typed, mine, to.slice(0, 4), from))
  }
  async function sent(typed, mine, to, from) {
    let came = null
    await files.send(async (ids) => {
      came = await mine.send({ ids, to })
      return came
    })
    const ok = came?.ok === true
    // A file not taken was said under the box already, and the words were not sent.
    if (ok) textIn(said, '')
    else if (came !== null) textIn(said, came.said)
    if (!ok) {
      mine.gone()
      if (from !== at) unsent.set(from, typed)
      else if (words.value === '') words.value = typed
      else words.value = `${typed}\n${words.value}`
    }
    draw()
  }
  enterSends(words, go, list)

  return {
    node,
    words,
    focus: () => words.focus(),
    say: (text) => textIn(said, text),
    /** What it is on and what it says there: the words left unsent in each place wait in it. */
    update(place, says) {
      if (place !== at) {
        if (at !== null && words.value !== '') unsent.set(at, words.value)
        words.value = unsent.get(place) ?? ''
        unsent.delete(place)
        at = place
        known = null
        list.close()
        textIn(said, '')
      }
      shown = says
      draw()
    },
  }
}
