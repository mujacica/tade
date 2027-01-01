// Comments on the passages of a document, sent to the task that wrote it: a
// passage selected in the document is commented on and kept as a draft — under
// that agent's name in this browser (`unsent.js`), as comments on the lines of
// its change are (`tree-line.js`) — until Send all sends all of them as **one**
// `annotate`. Nothing is sent by selecting or by keeping: only by Send all.
// Read when a document is first opened (`docs-pane.js`), not with the page.

import { el, into, textIn } from '../dom.js'
import { docWindow } from './docs.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { share } from './shares.js'
import { draftsBar } from './tree-line.js'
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
  const { pages, scroll, node: pane } = parts
  // Its sheet and the drafts bar's (`tree.css`), each linked once: read with this file and never with the page.
  for (const name of ['dcom', 'tree']) {
    if (globalThis.document?.querySelector(`.${name}-sheet`) !== null) continue
    const file = name === 'dcom' ? 'doc-comments' : 'tree'
    const attrs = { rel: 'stylesheet', href: `/assets/next/${file}.css` }
    into(globalThis.document.head, el('link', { class: `${name}-sheet`, attrs }))
  }
  let at = null
  let picked = ''
  let letGo = null

  const boxes = boxesOf(ctx, () => draw())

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
  // In an `.html` document the selection is its frame's, which says it (`headers.ts`'s `NOTES_SCRIPT`)
  // — or the page itself does, if its scripts run: its words are quoted, and sent by a press alone.
  globalThis.addEventListener('message', (event) => {
    const frame = docWindow(pages)
    if (!frame || event.source !== frame || event.data?.tade !== 'passage') return
    clearTimeout(letGo)
    picked = passageOf(String(event.data.is).slice(0, ANNOTATE_MOST * 2))
    shown()
  })
  const shown = () => {
    picks.hidden = at === null || picked === ''
  }

  // ── the box a comment is written in ──────────────────────────────────────
  const dialog = dialogOf('dcom-box', 'Comment on a passage')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  into(head, title, button('Close', { kind: 'sheet-close', does: () => dialog.close() }))
  const form = el('form', { class: 'wline-in' })
  const quote = el('blockquote', { class: 'dcom-quote' })
  const long = el('p', { class: 'came is-bad', attrs: { role: 'status' } })
  const input = el('textarea', { attrs: { rows: '3', 'aria-label': 'What to say about it' } })
  const keep = button('Add as a comment', { kind: 'main' })
  keep.setAttribute('type', 'submit')
  const said = el('p', {
    class: 'quiet',
    text: 'Kept here until you send all of them, together, to the agent that wrote it.',
  })
  into(form, quote, long, input, into(el('div', { class: 'wline-foot' }), keep, said))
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
    picked = ''
    draw()
  })

  // ── the list over the document, and Send all: a change's comments' own bar ─
  const bar = draftsBar(ctx, boxes, {
    verb: 'annotate',
    loose: true,
    under: (on) => passagesName(on.key, on.name),
    place: (one) => el('blockquote', { class: 'dcom-quote', text: one.at }),
    asked: (comments, on) => {
      const asked = annotateOf(comments.map((one) => ({ ...one, passage: one.at })))
      const typed = { name: on.name, written: on.written, passages: asked.passages }
      return { typed, names: asked.names, over: asked.over }
    },
  })
  bar.node.classList.add('dcom')
  pages.parentNode.before(bar.node)

  function draw() {
    shown()
    bar.update(at)
  }

  // Share, in the document's menu: a link anybody reads the document by, made and
  // copied in one press, drawn under the header (`shares.js`). Read with this
  // file, so the page's first visit carries none of it.
  let shared = null
  const made = el('div', { class: 'share-made' })
  made.hidden = true
  pane.querySelector('header')?.after(made)

  return {
    /** A passage is picked, a comment is open, or some are kept and not sent. */
    isWriting: () => at !== null && (picked !== '' || dialog.open || bar.names().size > 0),
    /** What Share does with the one open, or null where it cannot be shared. */
    share: () => (shared === null ? null : () => void share(ctx, shared, made)),
    update(row, view, doc) {
      shared = doc === null || doc === undefined ? null : { task: doc.task, document: doc.name }
      if (shared?.document !== made.tadeOf) made.hidden = true
      made.tadeOf = shared?.document
      const was = at === null ? null : `${at.key}\u001f${at.name}`
      // Its agent's row: whose drafts these are, and whether it may be told now.
      const own = row === null ? undefined : view.rows.find((one) => one.id === row.of.task)
      if (row === null || own?.kind !== 'task' || doc === null) at = null
      else {
        at = {
          row: own,
          key: own.key,
          name: row.of.name,
          agent: own.name,
          written: Date.parse(doc.at) || 0,
        }
      }
      if ((at === null ? null : `${at.key}\u001f${at.name}`) !== was && dialog.open) dialog.close()
      draw()
    },
  }
}
