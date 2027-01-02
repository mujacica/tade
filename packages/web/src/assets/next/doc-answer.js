// What is asked, answered over a file opened from its Inbox card: the card's own
// answers and its own box, so a press here is the press there — held, with Undo
// over the next card — and what is typed in one is in the other (`inbox-card.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button } from './make.js'
import { STEER_MOST } from './words.js'

/** Past this what is asked is not its heading: it is read under it. */
const HEADS = 200

/** `card.answering()` is what the card in front offers now, or null. */
export function docAnswerOf(card) {
  const node = el('section', {
    class: 'decide doc-decide doc-answer',
    attrs: { 'aria-label': 'What you are asked' },
  })
  const top = el('div', { class: 'doc-top' })
  const asks = el('h3')
  let open = false
  const fold = button('', {
    kind: 'doc-fold',
    does: () => {
      open = !open
      update(view)
    },
  })
  into(top, asks, fold)
  const asked = el('p', {
    class: 'asked-of scrolls doc-asked',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What it asks you' },
  })
  const line = el('div', { class: 'row-btn' })
  const own = el('div', { class: 'composer' })
  const box = el('textarea', {
    attrs: { rows: '1', maxlength: String(STEER_MOST), enterkeyhint: 'send' },
  })
  const send = button('', { kind: 'send', icon: 'send', label: 'Send', does: () => words() })
  into(own, box, send)
  const why = el('p', { class: 'quiet', text: 'It was written again: read the new one first.' })
  into(node, into(el('div', { class: 'in' }), top, asked, line, own, why))
  let view = { off: false }
  let of = null

  const fit = () => {
    box.style.height = ''
    if (box.value !== '') box.style.height = `${Math.min(box.scrollHeight, 140)}px`
  }
  const words = () => {
    if (!view.off && box.value.trim() !== '') card.answering()?.words?.go()
  }
  box.addEventListener('input', () => {
    card.answering()?.words?.type(box.value)
    fit()
    classOn(send, 'is-quiet', box.value.trim() === '')
  })
  box.addEventListener('keydown', (event) => {
    const keyboard = globalThis.matchMedia?.('(pointer: fine)').matches === true
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !keyboard) return
    event.preventDefault()
    words()
  })

  /** Whether it is drawn: with nothing to answer here, the document's own box is. */
  function update(next) {
    view = next
    const now = card.answering()
    node.hidden = now === null || (now.answers.length === 0 && now.words === null)
    if (node.hidden) {
      of = null
      return false
    }
    const other = of !== now.id
    of = now.id
    if (other) open = false
    // The question itself is the heading, in view with the file even while the answers are put away.
    const heads = now.asked !== '' && now.asked.length <= HEADS
    textIn(asks, heads ? now.asked : now.said)
    textIn(fold.querySelector('.btn-words'), open ? 'Hide' : 'Answer')
    fold.setAttribute('aria-expanded', String(open))
    classOn(node, 'is-open', open)
    textIn(asked, heads ? '' : now.asked)
    asked.hidden = asked.textContent === ''
    why.hidden = !view.off
    keyed(
      line,
      now.answers.map((one, n) => ({ ...one, n })),
      (one) => `${one.n}:${one.word}`,
      () => {
        const press = button('', { does: () => press.tadePress?.() })
        return press
      },
      (press, one) => {
        textIn(press.querySelector('.btn-words'), one.main ? `${one.word} ★` : one.word)
        // What pressing it changes is said on its card: there it is pressed.
        press.disabled = view.off || now.sending
        classOn(press, 'main', one.main)
        press.tadePress = one.go
      },
    )
    line.hidden = now.answers.length === 0
    own.hidden = now.words === null
    if (now.words !== null) {
      box.setAttribute('aria-label', now.words.word)
      box.setAttribute('placeholder', now.words.word)
      if (box.value !== now.words.typed && (other || document.activeElement !== box)) {
        box.value = now.words.typed
        fit()
      }
      send.disabled = view.off || now.sending
      classOn(send, 'is-quiet', box.value.trim() === '')
    }
    return true
  }

  return {
    node,
    update,
    type() {
      open = true
      update(view)
      if (!own.hidden) box.focus()
    },
  }
}
