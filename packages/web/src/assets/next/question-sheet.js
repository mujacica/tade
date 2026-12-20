// A question put with `tade_ask` whose answers do not fit on its Inbox row:
// answered in a sheet over the Inbox, by one of its options or in the
// person's own words, through the `question` verb — as the window's DECISIONS
// answers it. What is typed is kept in memory alone, and only a `200` clears it.

import { el, into, textIn } from '../dom.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { STEER_MOST } from './words.js'

/**
 * `send(typed)` answers it, `{ id, picked, words }`, and says what came of it
 * as `{ ok, said }`. Opened with the row's question (`questionOf`) and its words.
 */
export function questionSheetOf(send) {
  const node = dialogOf('wline question-sheet', 'Answer a question')
  const asked = el('h3', { class: 'confirm-h' })
  const picks = el('div', { class: 'question-picks' })
  const box = el('textarea', {
    attrs: { rows: '3', 'aria-label': 'Your own answer', maxlength: String(STEER_MOST) },
  })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const go = button('Send', { kind: 'main' })
  const close = button('Close', { kind: 'quiet sheet-close', does: () => node.close() })
  const acts = into(el('div', { class: 'confirm-acts' }), go, close)
  into(node, into(el('div', { class: 'over-body question-body' }), asked, picks, box, came, acts))
  let open = null

  const answer = async (typed) => {
    go.disabled = true
    const got = await send({ id: open.id, ...typed })
    go.disabled = false
    textIn(came, got.said)
    came.hidden = false
    came.classList.toggle('is-bad', !got.ok)
    if (got.ok) {
      box.value = ''
      node.close()
    }
  }
  go.addEventListener('click', () => {
    if (open === null || box.value.trim() === '') return
    void answer({ picked: null, words: box.value })
  })

  return {
    node,
    /** Open it on one question: `{ id, options, recommended }` and what it asks. */
    open(question, says) {
      open = question
      textIn(asked, says === '' ? 'It asks you something' : says)
      picks.replaceChildren(
        ...question.options.map((word, at) =>
          button(word, {
            kind: at === question.recommended ? 'main' : '',
            does: () => void answer({ picked: at, words: '' }),
          }),
        ),
      )
      box.setAttribute(
        'placeholder',
        question.options.length === 0 ? 'Your answer' : 'Or answer in your own words',
      )
      came.hidden = true
      if (!node.open) node.showModal()
      ;(question.options.length === 0 ? box : (picks.firstChild ?? box)).focus?.()
    },
  }
}
