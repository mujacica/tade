// Adding a to-do of the person's own, or a reminder where it is given a time: no agent starts. The
// times are the Inbox's, and `whenOf` is the choice of one, here and on a to-do's own page.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button } from './make.js'
import { BRING_BACK, backAt } from './todo-words.js'

/** Core's `TODO_MOST`. */
export const TODO_MOST = 4_000

/** A time picked in the box, or null where there is none in it yet. */
export function pickedAt(value) {
  const at = value === '' ? Number.NaN : new Date(value).getTime()
  return Number.isNaN(at) ? null : at
}

/** The times to come back at, a press each, and a box for any other: `does(at)` once one is chosen. */
export function whenOf(ctx, does) {
  const node = el('div', { class: 'td-when' })
  const line = el('div', { class: 'td-acts' })
  const own = el('div', { class: 'td-acts' })
  const input = el('input', { attrs: { type: 'datetime-local', 'aria-label': 'When' } })
  const pick = () => {
    const at = pickedAt(input.value)
    if (at === null) return input.focus()
    if (at <= ctx.now()) return ctx.announce('That time has gone: pick a later one.')
    own.hidden = true
    does(at)
  }
  for (const one of BRING_BACK)
    line.append(button(one.word, { does: () => does(backAt(one.when, ctx.now())) }))
  line.append(
    button('Pick a time', {
      does: () => {
        own.hidden = !own.hidden
        if (!own.hidden) input.focus()
      },
    }),
  )
  own.hidden = true
  into(own, input, button('Set', { does: pick }))
  return into(node, line, own)
}

/** The form over the list: the words, the project, and when it comes back where it does. */
export function todoForm(ctx, { save, done }) {
  const node = el('form', { class: 'td-form', attrs: { 'aria-label': 'Add a to-do' } })
  const words = el('textarea', {
    attrs: {
      rows: '2',
      maxlength: String(TODO_MOST),
      'aria-label': 'A to-do for yourself, or a reminder',
      placeholder: 'A to-do for yourself, or a reminder',
    },
  })
  const project = el('select', { attrs: { 'aria-label': 'Project' } })
  const when = el('select', { attrs: { 'aria-label': 'Remind me' } })
  for (const [value, text] of [
    ['', 'No reminder'],
    ...BRING_BACK.map((one) => [one.when, one.word]),
    ['pick', 'Pick a time'],
  ])
    when.append(el('option', { text, attrs: { value } }))
  const time = el('input', { attrs: { type: 'datetime-local', 'aria-label': 'When' } })
  const add = button('Add', { kind: 'main' })
  add.setAttribute('type', 'submit')
  const said = el('p', { class: 'came', attrs: { role: 'status' } })
  into(
    node,
    words,
    into(el('div', { class: 'td-acts' }), project, when, time),
    into(el('div', { class: 'td-acts' }), add, button('Cancel', { does: () => done() })),
    said,
  )
  node.hidden = true
  time.hidden = true
  let whose = ''
  let sending = false
  when.addEventListener('change', () => {
    time.hidden = when.value !== 'pick'
  })

  const say = (text) => {
    textIn(said, text)
    classOn(said, 'is-bad', text !== '')
  }

  node.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (sending) return
    if (words.value.trim() === '') return words.focus()
    const until =
      when.value === ''
        ? 0
        : when.value === 'pick'
          ? pickedAt(time.value)
          : backAt(when.value, ctx.now())
    if (until === null || (until !== 0 && until <= ctx.now()))
      return say('Pick a time that is still to come.')
    sending = true
    add.disabled = true
    const came = await save({ words: words.value.trim(), project: project.value, whose, until })
    sending = false
    add.disabled = false
    // What was not taken stays in the box.
    if (!came.ok) return say(came.said)
    words.value = ''
    when.value = ''
    time.hidden = true
    say('')
    done()
  })

  return {
    node,
    show(up) {
      node.hidden = !up
      if (up) requestAnimationFrame(() => words.focus())
    },
    /** `scope` is whose list it is (`todoScope`), `open` every open project: its own are chosen from. */
    update(scope, open) {
      whose = scope.whose ?? ''
      const its =
        scope.projects === null ? open : open.filter((one) => scope.projects.includes(one))
      // A project's own list has only its own; any other may be about none.
      const names = scope.whose === null ? its : ['', ...its]
      keyed(
        project,
        names,
        (one) => one,
        () => el('option'),
        (option, one) => {
          option.setAttribute('value', one)
          textIn(option, one === '' ? 'No project' : one)
        },
      )
      project.hidden = names.length < 2
    },
  }
}
