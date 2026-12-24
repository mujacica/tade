// Comments on the passages of a document, sent to the task that wrote it: a
// passage selected in the document is commented on and kept as a draft — under
// that agent's name in this browser (`unsent.js`), as comments on the lines of
// its change are (`tree-line.js`) — until Send all sends all of them as **one**
// `annotate`. Nothing is sent by selecting or by keeping: only by Send all.
// Read when a document is first opened (`docs-pane.js`), not with the page.

import { classOn, el, into, textIn } from '../dom.js'
import { press, standing } from './acts.js'
import { NOT_KEPT } from './composer.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { shareButton } from './shares.js'
import { reopens } from './tree-line.js'
import { boxesOf, boxName } from './unsent.js'

/** `REVIEW_MOST`, `BOUNDS.said` and `ANNOTATE_MOST`. */
export const PASSAGES_MOST = 50
export const PASSAGE_MOST = 2_000
export const ANNOTATE_MOST = 16_000

/**
 * A selection as it is kept and sent: its lines' ends one way, no control
 * character in it (which the verb refuses, and the mark between a draft's
 * name's parts is one), nothing trailing a line and nothing round it.
 */
export function passageOf(text) {
  return (
    String(text)
      .replace(/\r\n?/g, '\n')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out.
      .replace(/[\0-\x08\x0b-\x1f\x7f]/g, '')
      .replace(/[ \t]+$/gm, '')
      .trim()
  )
}

/** Where one agent's comments on one of its documents are kept, each under its passage. */
export const passagesName = (key, name) => boxName(key, 'doc', passageOf(name))
const passageName = (key, name, passage) => boxName(key, 'doc', passageOf(name), passage)

/** A kept comment: its passage, out of the name it is kept under, and its words. */
export const commentOf = ({ name, words }) => ({
  name,
  passage: name.slice(name.lastIndexOf('\u001f') + 1),
  words,
})

/** What Send all sends: each passage and its words; and why not (`over`), said rather than cut. */
export function annotateOf(comments) {
  const passages = comments.map((one) => ({ passage: one.passage, words: one.words }))
  const names = comments.map((one) => one.name)
  const all = passages.reduce((sum, one) => sum + one.passage.length + one.words.length, 0)
  const long = passages.find((one) => one.words.length > PASSAGE_MOST)
  const over =
    passages.length > PASSAGES_MOST
      ? `${passages.length - PASSAGES_MOST} comments too many: take some out.`
      : long !== undefined
        ? `A comment is ${long.words.length - PASSAGE_MOST} characters too long.`
        : all > ANNOTATE_MOST
          ? `${all - ANNOTATE_MOST} characters too long: say less, or select less.`
          : null
  return { passages, names, over }
}

/**
 * The comments on the document open in `parts.pages`: the press that comments
 * on what is selected there, the box it is written in, and the list over the
 * document with Send all. `update(row, view, doc)` is the document's row, what
 * is around it and what is known of it now; a null row is none open.
 */
export function docComments(ctx, parts) {
  const { pages, col, scroll, node: pane } = parts
  // Its sheet, linked once: read with this file and never with the page.
  if (globalThis.document?.querySelector('.dcom-sheet') === null) {
    const sheet = el('link', {
      class: 'dcom-sheet',
      attrs: { rel: 'stylesheet', href: '/assets/next/doc-comments.css' },
    })
    into(globalThis.document.head, sheet)
  }
  let at = null
  let picked = ''
  let sending = false
  let left = { said: '', bad: false }
  let letGo = null

  const boxes = boxesOf(ctx, () => draw())
  const all = () => (at === null ? [] : boxes.under(passagesName(at.key, at.name)).map(commentOf))

  // ── the press over a selection ───────────────────────────────────────────
  const pick = button('Comment on this passage', { kind: 'main', does: () => open(picked) })
  const picks = into(el('div', { class: 'dcom-pick' }), pick)
  picks.hidden = true
  into(scroll, picks)
  globalThis.document?.addEventListener('selectionchange', () => {
    const got = globalThis.getSelection?.()
    const range = got && got.rangeCount > 0 && !got.isCollapsed ? got.getRangeAt(0) : null
    const inside = range !== null && pages.contains(range.commonAncestorContainer)
    const text = inside ? passageOf(got.toString()) : ''
    clearTimeout(letGo)
    if (text !== '') {
      picked = text
      shown()
      return
    }
    // A tap on the press itself lets the selection go first: it stays a moment.
    letGo = setTimeout(() => {
      picked = ''
      shown()
    }, 600)
  })
  const shown = () => {
    picks.hidden = at === null || picked === ''
  }

  // ── the box a comment is written in ──────────────────────────────────────
  const dialog = dialogOf('dcom-box', 'Comment on a passage')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  into(head, title, button('Close', { kind: 'sheet-close', does: () => dialog.close() }))
  const form = el('form', { class: 'dcom-in' })
  const quote = el('blockquote', { class: 'dcom-quote' })
  const long = el('p', { class: 'came is-bad', attrs: { role: 'status' } })
  const input = el('textarea', { attrs: { rows: '3', 'aria-label': 'What to say about it' } })
  const keep = button('Add as a comment', { kind: 'main' })
  keep.setAttribute('type', 'submit')
  const said = el('p', {
    class: 'quiet',
    text: 'Kept here until you send all of them, together, to the agent that wrote it.',
  })
  into(form, quote, long, input, into(el('div', { class: 'dcom-foot' }), keep, said))
  into(dialog, head, form)
  into(pane, dialog)
  let writing = null

  function open(passage) {
    if (at === null || passage === '') return
    writing = passageName(at.key, at.name, passage)
    textIn(title, `Comment for ${at.agent}`)
    textIn(quote, passage)
    const over = passage.length - PASSAGE_MOST
    textIn(long, over > 0 ? `The passage is ${over} characters too long: select less.` : '')
    long.hidden = over <= 0
    keep.disabled = over > 0
    input.value = boxes.words(writing)
    textIn(keep.querySelector('.btn-words'), input.value === '' ? 'Add as a comment' : 'Change it')
    if (!dialog.open) dialog.showModal()
    input.focus()
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (writing === null || keep.disabled) return
    if (input.value.trim() === '') return input.focus()
    boxes.keep(writing, input.value)
    dialog.close()
    globalThis.getSelection?.()?.removeAllRanges()
    draw()
  })

  // ── the list over the document, and Send all ─────────────────────────────
  const bar = el('section', { class: 'dcom', attrs: { 'aria-label': 'Your comments' } })
  const top = el('p', { class: 'dcom-head' })
  const list = el('ol', { class: 'dcom-list' })
  const send = button('', { kind: 'main', does: () => void sent() })
  const why = el('p', { class: 'quiet' })
  const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  into(bar, top, list, loosely, into(el('div', { class: 'dcom-foot' }), send, why), came)
  bar.hidden = true
  col.insertBefore(bar, pages)

  async function sent() {
    if (at?.can !== true || sending) return
    const comments = all()
    const asked = annotateOf(comments)
    if (asked.passages.length === 0 || asked.over !== null) return
    sending = true
    left = { said: 'Sending…', bad: false }
    draw()
    const typed = { name: at.name, written: at.written, passages: asked.passages }
    const got = await press(ctx, at.row, 'annotate', typed)
    sending = false
    // Only what was sent is cleared: one added while it went stays.
    const went = new Set(asked.names)
    if (got.ok)
      for (const one of comments)
        if (went.has(one.name) && boxes.words(one.name) === one.words) boxes.keep(one.name, '')
    left = { said: got.said, bad: !got.ok }
    draw()
  }

  function draw() {
    shown()
    const comments = all()
    bar.hidden = at === null || (comments.length === 0 && left.said === '')
    if (bar.hidden) return
    const many = comments.length === 1 ? 'comment' : 'comments'
    textIn(
      top,
      comments.length === 0 ? '' : `${comments.length} ${many} for ${at.agent}, not sent yet`,
    )
    top.hidden = comments.length === 0
    // A browser that keeps nothing has them while the page is open, and asks before it closes.
    loosely.hidden = !boxes.isLoose(passagesName(at.key, at.name))
    list.replaceChildren(
      ...comments.map((one) =>
        into(
          el('li'),
          el('blockquote', { class: 'dcom-quote', text: one.passage }),
          el('p', { class: 'dcom-words', text: one.words.trim() }),
          button('Take it out', {
            does: () => {
              boxes.keep(one.name, '')
              draw()
            },
          }),
        ),
      ),
    )
    const { over } = annotateOf(comments)
    textIn(send.querySelector('.btn-words'), `Send all to ${at.agent}`)
    send.hidden = !at.can || comments.length === 0
    send.disabled = sending || over !== null
    const no = !at.can ? `It cannot be sent them now${at.why === '' ? '' : `: ${at.why}`}.` : ''
    const reason = no || over || reopens(at)
    textIn(why, reason)
    why.hidden = reason === '' || comments.length === 0
    textIn(came, left.said)
    classOn(came, 'is-bad', left.bad)
    came.hidden = left.said === ''
  }

  // Share, beside Copy link: a link anybody reads the document by, made and
  // copied in one press, drawn under the header (`shares.js`). Read with this
  // file, so the page's first visit carries none of it.
  let shared = null
  const made = el('div', { class: 'share-made' })
  made.hidden = true
  const share = shareButton(ctx, () => shared, made)
  pane.querySelector('.acts')?.querySelector('.to-all')?.before(share)
  pane.querySelector('header')?.after(made)

  return {
    update(row, view, doc) {
      shared = doc === null || doc === undefined ? null : { task: doc.task, document: doc.name }
      if (shared?.document !== made.tadeOf) made.hidden = true
      made.tadeOf = shared?.document
      const was = at === null ? null : `${at.key}\u001f${at.name}`
      // Its agent's row: whose drafts these are, and whether it may be told now.
      const own = row === null ? undefined : view.rows.find((one) => one.id === row.of.task)
      if (row === null || own?.kind !== 'task' || doc === null) at = null
      else {
        const can = standing(own, 'annotate', ctx.session())
        at = {
          row: own,
          key: own.key,
          name: row.of.name,
          agent: own.name,
          written: Date.parse(doc.at) || 0,
          can: can.kind === 'yes',
          why: can.why,
          how: can.how,
        }
      }
      if ((at === null ? null : `${at.key}\u001f${at.name}`) !== was) {
        left = { said: '', bad: false }
        if (dialog.open) dialog.close()
      }
      draw()
    },
  }
}
