// A setting changed where it stands: a switch, a list or a field, saved the
// moment it changes (`row.edit`, made by the machine). A safety row asks once,
// in place, before it moves either way — a safety row's default is not always
// the careful answer (approvals' is `bypass`) — while its reset is one press,
// as the person decided. A refused change puts the control
// back and says why, and the row is read again whatever came of it.

import { el, into, textIn } from '../dom.js'
import { button } from './make.js'

/**
 * The control for `edit`, and the line under it that asks or confirms.
 * `save(value)` sends it and answers `{ ok, said }`.
 */
export function editNode(edit, save, note = '') {
  const box = el('div', { class: 'set-edit' })
  const status = el('p', { class: 'set-edit-said', attrs: { role: 'status' } })
  status.hidden = true
  const asking = el('div', { class: 'set-edit-ask' })
  asking.hidden = true
  let now = edit.value
  if (note !== '') {
    status.hidden = false
    textIn(status, note)
  }

  const said = (words, ok) => {
    status.hidden = words === ''
    textIn(status, words)
    status.classList.toggle('is-bad', !ok)
  }

  async function sent(value, back) {
    asking.hidden = true
    said('Saving…', true)
    const got = await save(value)
    if (got.ok) {
      now = value
      said('✓ Saved', true)
      return
    }
    back()
    said(got.said, false)
  }

  /** Asked once, in place, before a safety row moves off its default. */
  function ask(value, words, back) {
    const yes = button(`Yes, ${words}`, { kind: 'main', does: () => void sent(value, back) })
    const no = button('Keep it', {
      kind: 'quiet',
      does: () => {
        asking.hidden = true
        back()
      },
    })
    asking.replaceChildren(
      el('p', { class: 'set-edit-says', text: `${edit.sure} Change it to ${words}?` }),
      into(el('div', { class: 'plain-presses' }), yes, no),
    )
    asking.hidden = false
    said('', true)
    yes.focus()
  }

  const wordsOf = (value) => edit.options.find((one) => one.value === value)?.words ?? value
  const change = (value, back) => {
    if (value === now) return
    if (edit.sure !== '') ask(value, wordsOf(value).toLowerCase(), back)
    else void sent(value, back)
  }

  let control
  if (edit.kind === 'switch') {
    control = el('button', {
      class: 'set-switch',
      attrs: { type: 'button', role: 'switch', 'aria-label': edit.press.words },
    })
    control.append(el('i'))
    const show = (value) =>
      control.setAttribute('aria-checked', value === 'true' ? 'true' : 'false')
    show(now)
    control.addEventListener('click', () => {
      const next = now === 'true' ? 'false' : 'true'
      show(next)
      change(next, () => show(now))
    })
  } else if (edit.kind === 'pick') {
    control = el('select', { attrs: { 'aria-label': edit.press.words } })
    for (const option of edit.options) {
      const made = el('option', { text: option.words, attrs: { value: option.value } })
      if (option.value === now) made.setAttribute('selected', '')
      control.append(made)
    }
    control.addEventListener('change', () =>
      change(control.value, () => {
        control.value = now
      }),
    )
  } else {
    control = el('input', {
      attrs: {
        type: 'text',
        'aria-label': edit.press.words,
        placeholder: edit.hint,
        autocomplete: 'off',
        autocapitalize: 'off',
        spellcheck: 'false',
        enterkeyhint: 'done',
      },
    })
    control.value = now
    // Saved when it is left or Enter is pressed, never on every key.
    const done = () =>
      change(control.value.trim(), () => {
        control.value = now
      })
    control.addEventListener('change', done)
    control.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') control.blur()
      if (event.key === 'Escape') {
        control.value = now
        control.blur()
      }
    })
  }
  // Back to what nothing set gives, at once: going back is never what asks.
  const reset =
    edit.reset === ''
      ? []
      : [
          button(edit.reset, {
            kind: 'quiet set-reset',
            does: () => void sent('', () => {}),
          }),
        ]
  into(box, control, ...reset, status, asking)
  return box
}
