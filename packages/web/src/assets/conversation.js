// A conversation's lines drawn as one: the words as markdown, and a tool call as
// a compact row that opens onto what it was handed and what it answered. The
// conversation with Tade and an agent's both draw with this, so they read alike.
//
// **What is drawn here is nobody's words.** A reply, a call's arguments and a
// tool's answer are text a model or a tool wrote, cleaned at the machine
// (`@tade/web`'s `cleanText`) and never trusted here: words go through
// `markdown.js`, which builds nodes and never markup, and a call's arguments
// and answer are one text node each in a `<pre>` — drawn as they came, with
// the `…` the machine left where it took something out.
//
// **A call's answer is never cut and never previewed.** A row says whether its
// call answered and carries none of it; opening it asks the machine for the
// whole of it (`/api/…/answer/<call>`, `answered.ts`), which is drawn in a box
// that scrolls — five lines or five thousand, with nothing saying how much more
// there was, because there is none. A call with nothing to ask by came with
// its whole answer instead, and opening it draws that in the same box.
//
// **A row that opens is a real button with its own words**: the tool's name,
// the line that says which call it was, and how it went — so a screen reader,
// a voice control and a thumb all reach it by what it shows, and
// `aria-expanded` says whether it is open. One with nothing written down is
// the same row with nothing to open, and so is not a button.
//
// **The line that says which call it was is never cut** — not at the machine
// (`briefOut`) and not here. It wraps, so a row reads in full; one so long
// that it would take a screen of rows — a command of a hundred lines run
// together — folds to its first three while the row is closed, with `more`
// under it, and opening the row unfolds it.

import { classOn, el, into, textIn, toneOn } from './dom.js'
import { toolNamed } from './glyphs.js'
import { markdownIn } from './markdown.js'
import { answerShown } from './tool-said.js'

/**
 * How a call went, as its glyph, its word and its tone — never colour alone,
 * and **the window's own marks** (`transcript-view.ts`): `✓` green for one that
 * worked, `✗` red for one that failed, `·` for one whose record does not say,
 * and the spinner while it is going (the glyph is its text alternative; the
 * stylesheet draws it turning, `is-spinning`).
 */
export const CALL_STATES = {
  running: { glyph: '◌', word: 'still going', tone: 't-working' },
  ok: { glyph: '✓', word: '', tone: 't-done' },
  failed: { glyph: '✗', word: 'failed', tone: 't-failed' },
  none: { glyph: '◌', word: 'no answer', tone: 't-quiet' },
  // It answered, in a record that does not say whether it worked: never ok.
  unknown: { glyph: '·', word: 'cannot tell', tone: 't-quiet' },
}

/**
 * How long a call's line may be before a closed row folds it to its first
 * three lines (`.ui-call-words.is-folded`): the length a note folds at
 * (`notes-shape.js`), three lines and more on a phone.
 */
export const BRIEF_FOLDS = 240

let calls = 0

/** How a page asks the machine for something: `next/boot.js`'s `ask`, handed over once. */
let asking = null

/** Where a call's whole answer is asked for: `next/boot.js` hands its `ask` over at start. */
export function answersWith(ask) {
  asking = ask
}

/**
 * Words into a bubble: as markdown where they are a model's or an agent's,
 * and as they were typed where they are a person's — whose own `*` and `#`
 * are theirs to have meant literally.
 */
export function wordsIn(node, said, markdown) {
  const words = said === null || said === undefined ? '' : said.words
  node.hidden = words === ''
  classOn(node, 'ui-md', markdown)
  classOn(node, 'said', true)
  if (markdown) markdownIn(node, words)
  else textIn(node, words)
}

/** An empty call row: the press, and what it opens onto. */
export function callRow() {
  calls += 1
  const id = `call${calls}`
  const node = el('div', { class: 'ui-call' })
  const press = el('button', {
    class: 'ui-call-press',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': id },
  })
  const glyph = el('span', { class: 'glyph', attrs: { 'aria-hidden': 'true' } })
  const name = el('span', { class: 'ui-call-name' })
  const state = el('span', { class: 'ui-call-state' })
  into(press, glyph, name, briefOf(), state)
  // The same row with nothing to open: the same four parts, as text.
  const still = el('div', { class: 'ui-call-press is-still' })
  into(
    still,
    el('span', { class: 'glyph', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'ui-call-name' }),
    briefOf(),
    el('span', { class: 'ui-call-state' }),
  )
  const body = el('div', { class: 'ui-call-body', attrs: { id } })
  body.hidden = true
  press.addEventListener('click', () => {
    body.hidden = !body.hidden
    press.setAttribute('aria-expanded', body.hidden ? 'false' : 'true')
    foldIn(press, !body.hidden)
    if (!body.hidden) void answerIn(node)
  })
  into(node, press, still, body)
  return node
}

/** The line that says which call it was, and the mark that it is folded. */
function briefOf() {
  const brief = el('span', { class: 'ui-call-brief' })
  const more = el('span', { class: 'ui-call-more', text: 'more' })
  more.hidden = true
  into(brief, el('span', { class: 'ui-call-words' }), more)
  return brief
}

/**
 * Fold a long line to its first lines while its row is closed, and say so with
 * `more`; open, it is all there. A line the length of a row is never folded.
 */
function foldIn(row, open) {
  const [words, more] = row.children[2].children
  const folds = !open && (words.textContent ?? '').length > BRIEF_FOLDS
  classOn(words, 'is-folded', folds)
  more.hidden = !folds
}

/**
 * One call, written into a row `callRow` made: its name, the line that says
 * which, how it went, and — where there is one — the call to open.
 *
 * Patched like every row (`textIn`), so a row somebody opened stays open, and
 * what they selected in it stays selected, while the call it is about answers.
 */
export function callIn(node, one, at = null) {
  const [press, still, body] = node.children
  const state = CALL_STATES[one.outcome] ?? CALL_STATES.none
  const call = one.call ?? null
  // A call that crossed always has something to open onto: what it was
  // handed, and what it answered or why that cannot be shown.
  const opens = call !== null
  press.hidden = !opens
  still.hidden = opens
  if (!opens) body.hidden = true
  for (const row of [press, still]) partsOf(row, one, state, call)
  classOn(node, 'is-failed', one.outcome === 'failed')
  if (!opens) return
  // Where its whole answer is asked for, and what it was the last time it was
  // drawn: a call that answered since, or another call in this row, asks again.
  const where =
    call.answered === 'words' && call.id !== null && at !== null
      ? `${at}/${encodeURIComponent(call.id)}`
      : null
  // A call with nothing to ask by came with its whole answer (`CallSchema.answer`).
  const carried = where === null && call.answered === 'words' ? (call.answer?.words ?? '') : null
  const was = node.tadeAnswer
  if (
    was === undefined ||
    was.where !== where ||
    was.answered !== call.answered ||
    was.carried !== carried
  ) {
    node.tadeAnswer = {
      where,
      answered: call.answered,
      failed: one.outcome === 'failed',
      carried,
      read: carried === null ? null : { says: 'words', text: carried },
    }
  }
  partsIn(body, call, node.tadeAnswer)
  if (!body.hidden) void answerIn(node)
}

/**
 * Ask for an open call's whole answer, once: a press that opens it again while
 * one is in flight asks nothing more, and one that could not be read is asked
 * again the next time it is opened.
 */
async function answerIn(node) {
  const held = node.tadeAnswer
  if (held === undefined || held.where === null || asking === null) return
  if (held.read !== null && held.read.says !== 'unread' && held.read.says !== 'gone') return
  held.read = { says: 'reading', text: null }
  partsIn(node.children[2], null, held)
  const answer = await asking('GET', held.where)
  if (node.tadeAnswer !== held) return
  held.read =
    answer.status === 200 && answer.body !== null && typeof answer.body.says === 'string'
      ? { says: answer.body.says, text: answer.body.text ?? null }
      : { says: 'gone', text: null }
  partsIn(node.children[2], null, held)
}

/** A row's four parts: how it went, the tool's name, what it was handed in a line, and the word. */
function partsOf(row, one, state, call) {
  const [glyph, name, brief, word] = row.children
  textIn(glyph, state.glyph)
  classOn(glyph, 'is-spinning', one.outcome === 'running')
  textIn(name, toolNamed(one.tool))
  textIn(brief.firstElementChild, call?.brief ?? '')
  brief.hidden = (call?.brief ?? '') === ''
  foldIn(row, row.getAttribute('aria-expanded') === 'true')
  textIn(word, state.word)
  word.hidden = state.word === ''
  toneOn(glyph, state.tone)
  toneOn(word, state.tone)
}

/** What a call was handed and what it answered, each under its own label. */
function partsIn(body, call, held) {
  if (body.children.length === 0) {
    const raw = el('button', { class: 'more ui-call-raw', attrs: { type: 'button' } })
    raw.addEventListener('click', () => {
      body.tadeRaw = body.tadeRaw !== true
      partsIn(body, null, body.tadeHeld)
    })
    into(
      body,
      el('p', { class: 'ui-call-label', text: 'Handed' }),
      callText('What it was handed'),
      el('p', { class: 'ui-call-label', text: 'Answered' }),
      el('p', { class: 'ui-call-head' }),
      callText('What it answered'),
      raw,
      el('p', { class: 'ui-call-label' }),
    )
  }
  body.tadeHeld = held
  const [handedLabel, handed, answeredLabel, head, answered, raw, none] = body.children
  if (call !== null) fill(handedLabel, handed, call.input?.words ?? null)
  const whole = held.read?.says === 'words' ? held.read.text : null
  shownIn(answeredLabel, head, answered, raw, whole, held.failed === true, body.tadeRaw === true)
  const said = noAnswer(held)
  textIn(none, said)
  none.hidden = said === ''
}

/**
 * What to say where there are no words to show. A call that answered nothing
 * and one whose answer nobody kept are two different facts, and an answer
 * being read, one that could not be, and one this device may not see are
 * three more.
 */
function noAnswer(held) {
  if (held.answered === 'nothing') return 'It answered nothing'
  if (held.answered !== 'words') return 'What it answered was not written down'
  return NO_ANSWER[held.read?.says ?? 'reading'] ?? ''
}

/** What a call's answer says when it is not words to show. */
const NO_ANSWER = {
  reading: 'Reading what it answered…',
  nothing: 'It answered nothing',
  unrecorded: 'What it answered was not written down',
  unread: 'Its harness’s record is there and could not be read. Open it again to try again.',
  gone: 'The machine did not answer. Open it again to try again.',
  'not here': 'What it answered is not on this device',
}

/**
 * A call's answer as the window draws it (`answerShown`): a table's count and
 * columns over its aligned lines, an error's one sentence in red, and the text
 * as it came a press away; anything else as it came.
 */
function shownIn(label, head, frame, raw, whole, failed, asWritten) {
  const shown = whole === null ? null : answerShown(whole, failed)
  const table = shown?.kind === 'table' && !asWritten
  fill(label, frame, shown === null ? null : table ? shown.lines.join('\n') : whole)
  // An error says its sentence over the text, which stays a press away where it says more.
  head.hidden = shown === null || shown.kind === 'text' || (shown.kind === 'error' && !shown.more)
  textIn(head, shown?.head ?? '')
  classOn(head, 'is-failed', shown?.kind === 'error')
  if (shown?.kind === 'error' && shown.more && !asWritten) frame.hidden = true
  raw.hidden = shown === null || !shown.more
  textIn(raw, asWritten ? 'Show it read' : 'Show it as written')
}

function fill(label, frame, words) {
  label.hidden = words === null
  frame.hidden = words === null
  textIn(frame.firstElementChild, words ?? '')
}

/**
 * A call's text: one text node in a `<pre>`, in a frame that scrolls sideways
 * on its own and is a named, focusable region so a keyboard can scroll it too.
 */
function callText(label) {
  const frame = el('div', {
    class: 'ui-call-text scrolls',
    attrs: { role: 'region', tabindex: '0', 'aria-label': label },
  })
  into(frame, el('pre'))
  return frame
}
