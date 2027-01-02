// A question put with `tade_ask` whose answers do not fit on its Inbox row:
// answered in a sheet over the Inbox, by one of its options or in the
// person's own words, through the `question` verb — as the window's DECISIONS
// answers it. What is typed is kept in memory alone, and only a `200` clears it.

import { el, into, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { aboutOf, askedOf, docSaid, itemIdOf, MORE_FOLDS, moreOf } from './inbox.js'
import { button, foldable } from './make.js'
import { dialogOf } from './over.js'
import { docIdOf, HOME, pathOf } from './place.js'
import { STEER_MOST } from './words.js'

/** An option's changes, a line each: the setting, was → now, and what it reaches. */
export function changesOf(changes) {
  const list = el('ul', { class: 'question-sets', attrs: { 'aria-label': 'What this changes' } })
  for (const one of changes) {
    const item = el('li')
    textIn(item, one.reach === '' ? `sets ${one.says}` : `sets ${one.says} — ${one.reach}`)
    list.append(item)
  }
  return list
}

/**
 * `send(typed)` answers it, `{ id, picked, words }`, and says what came of it
 * as `{ ok, said }`. Opened with the row's question (`questionOf`) and its words.
 */
export function questionSheetOf(send) {
  const node = dialogOf('wline question-sheet', 'Answer a question')
  // The document it is about first, as its card has it: opened with the question over it.
  const doc = el('a', { class: 'icard-doc' })
  const docName = el('b', { class: 'icard-doc-name' })
  const docKind = el('span', { class: 'icard-doc-kind' })
  into(doc, icon('file'), into(el('span', { class: 'icard-doc-said' }), docName, docKind))
  into(doc, el('span', { class: 'icard-doc-go', text: 'Open' }), icon('chevron'))
  doc.addEventListener('click', () => node.close())
  const asked = el('h3', { class: 'confirm-h' })
  const more = foldable('icard-more', MORE_FOLDS, ['More', 'Less'])
  const picks = el('div', { class: 'question-picks' })
  const box = el('textarea', {
    attrs: { rows: '3', 'aria-label': 'Your own answer', maxlength: String(STEER_MOST) },
  })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const go = button('Send', { kind: 'main' })
  const close = button('Close', { kind: 'quiet sheet-close', does: () => node.close() })
  const acts = into(el('div', { class: 'confirm-acts' }), go, close)
  into(
    node,
    into(
      el('div', { class: 'over-body question-body' }),
      doc,
      asked,
      picks,
      box,
      came,
      acts,
      more.node,
    ),
  )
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
    /** Open it on one question, `{ id, options, recommended, sets }`, and the row it is. */
    open(question, row) {
      open = question
      const says = askedOf(row)
      const about = aboutOf(row)
      doc.hidden = about === null
      if (about !== null) {
        const is = docSaid(row, about)
        textIn(docName, is.name)
        textIn(docKind, is.kind)
        doc.setAttribute('aria-label', `Open ${is.name}, ${is.kind}`)
        const task = docIdOf(about.task, about.name)
        doc.setAttribute('href', pathOf({ ...HOME, item: itemIdOf(row), task }))
      }
      const rest = moreOf(row)
      more.shut()
      more.say(rest)
      more.node.hidden = rest === ''
      textIn(asked, says === '' ? 'It asks you something' : says)
      picks.replaceChildren(
        ...question.options.flatMap((word, at) => {
          // What pressing it changes, plainly, under it — and answered at exactly that (`was`).
          const sets = question.sets?.[at] ?? null
          const press = button(word, {
            kind: at === question.recommended ? 'main' : '',
            does: () =>
              void answer({ picked: at, words: '', ...(sets === null ? {} : { was: sets.was }) }),
          })
          if (sets === null || sets.changes.length === 0) return [press]
          return [press, changesOf(sets.changes)]
        }),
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
