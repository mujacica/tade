// One item of the conversation, drawn as the window's strip draws it
// (`transcript-view.ts`): a mark down the left — `❯` what you said, `◆` the
// orchestrator, `●` Tade, `→` where its grammar sent something, `?` something
// worth asking, `✗` what went wrong — and a call on its own line, `✓ name ·
// what it was handed`, with what it answered in one line under it. Made once
// for its kind and patched as it changes, so what is open stays open and what
// is selected stays selected. The marks and words are `@tade/core`'s
// (`talk-words.js`); the look is the page's own.

import { callIn, callRow, wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import {
  READING_BEFORE,
  SAID_BEFORE,
  SUGGESTION_ASKS,
  TALK_LEGEND,
  TALK_MARKS,
  thinkingSaid,
} from '../talk-words.js'
import { rowMark } from './folds.js'
import { button, foldable, markIn, markOf, timeShown } from './make.js'
import { lostSaid } from './outbox.js'
import { opensPicture } from './picture-open.js'
import { HOME, pathOf } from './place.js'
import { daySaid, detailOf, fromSaid, refsIn } from './talk-items.js'
import { agoSaid, callTook, exactSaid, spanSaid } from './times.js'

/** Words longer than this fold, with a press that shows them all. */
const YOURS_FOLDS = 1_400
const TOLD_FOLDS = 420
/** More agents than this under one answer are behind a press that names how many. */
const REFS_SHOWN = 6

/** What a kind of item is made of, and how it is filled. */
const KINDS = {
  you: { make: youOf, fill: youIn },
  answer: { make: answerOf, fill: answerIn },
  tool: { make: toolOf, fill: toolIn },
  note: { make: () => marked('tade', noteBody()), fill: noteIn },
  routed: { make: () => marked('routed', el('p')), fill: plainIn },
  problem: { make: () => marked('problem', el('p'), 'note'), fill: plainIn },
  offer: { make: offerOf, fill: offerIn },
  waiting: { make: waitingOf, fill: waitingIn },
  gap: { make: () => lineOf('Reading what was said in between…'), fill: () => {} },
  top: { make: topOf, fill: topIn },
  doing: { make: doingOf, fill: doingIn },
  none: { make: legendOf, fill: () => {} },
}

/**
 * The items' own making and filling. `on`: `ask(words)`, `again(key)`,
 * `change(key)`, `clear(key)`, `retry()`, `earlier()`.
 */
export function rowsOf(on) {
  return {
    create(item) {
      const node = el('div', { class: `ti ti-${item.kind}`, attrs: { role: 'listitem' } })
      const day = el('p', { class: 'ti-day' })
      day.hidden = true
      // When it was said and how long it took, at the right of its first line (`times.js`).
      const when = el('time', { class: 'ti-when' })
      when.hidden = true
      // How long the turn that ended here took, as a quiet rule under it.
      const turn = el('p', { class: 'ti-turn' })
      turn.hidden = true
      into(node, day, when, KINDS[item.kind].make(on), turn)
      return node
    },
    /** `view`: `{ now, device, rows, names, mine }`. */
    fill(node, item, view) {
      const [day, when, body, turn] = node.children
      day.hidden = item.day === undefined || item.day === null
      if (!day.hidden) textIn(day, daySaid(item.day, view.now))
      timesIn(when, turn, item, view.now)
      KINDS[item.kind].fill(body, item, view, on)
    },
    /** Whether a node holds something worth keeping while it is off the screen. */
    keeps: (node) => node.querySelector('[aria-expanded="true"], details[open], img') !== null,
    guess,
  }
}

/**
 * A line's time and a call's duration, and the turn's length under its last
 * line. The time is drawn only on the first line of a stretch (`item.stamp`);
 * every line's whole moment is a hover or a held touch on it, and on the
 * duration too, where the line drew no time of its own.
 */
function timesIn(when, turn, item, now) {
  const line = item.line
  if (line === undefined) {
    when.hidden = true
    turn.hidden = true
    return
  }
  const call = line.kind === 'tool'
  const span = call ? callTook(line.at, line.done, line.outcome === 'running', now) : ''
  const ago = item.stamp ? agoSaid(line.at, now) : ''
  const exact = exactSaid(line.at, now, call ? (line.done ?? null) : null)
  timeShown(when, line.at, [span, ago].filter((one) => one !== '').join(' · '), exact)
  const length = spanSaid(line.turn)
  turn.hidden = length === ''
  textIn(turn, length === '' ? '' : `turn ${length}`)
}

/**
 * About how tall an item is, until it has been drawn: each line's height, and
 * the room around it (`talk.css`: 8px under every line, 12px more over what
 * you said). A guess too tall is a row that shrinks as it is measured, which
 * moves what is under somebody reading.
 */
export function guess(item) {
  const lines = (words) => 1 + Math.floor(words.length / 80) + (words.match(/\n/g)?.length ?? 0)
  switch (item.kind) {
    case 'you':
      return (
        20 + 22 * Math.min(60, lines(item.line.text?.words ?? '')) + (item.line.files ? 116 : 0)
      )
    case 'answer':
      return 12 + 23 * lines(item.line.text?.words ?? '')
    case 'tool':
      return item.line.call?.preview ? 47 : 28
    case 'note':
    case 'offer':
    case 'problem':
    case 'routed':
      return 8 + 22 * Math.min(5, lines(item.line.text?.words ?? ''))
    default:
      return 30
  }
}

const lineOf = (words) => el('p', { class: 'quiet ti-line', text: words })

/**
 * A line led by its mark: the mark for whoever is speaking, and what they said
 * beside it, wrapped under itself as the window indents a line that wraps.
 * `role` is what a screen reader is told the line is, where it is more than text.
 */
function marked(kind, body, role) {
  const node = el('div', { class: `tl tl-${kind}`, attrs: role ? { role } : {} })
  const mark = el('span', { class: 'tl-mark', attrs: { 'aria-hidden': 'true' } })
  textIn(mark, TALK_MARKS[kind] ?? '')
  return into(node, mark, body)
}

// ── what you said ───────────────────────────────────────────────────────────

/**
 * What was said to Tade, after `❯`, as the window draws it: the person's words
 * with nothing over them, and a device's with the window's line under them —
 * `from Kitchen iPad, not from you` — because that is the one case that would
 * otherwise read as theirs.
 */
function youOf() {
  const node = el('div', { class: 'you' })
  const bubble = foldable('say-you-words', YOURS_FOLDS)
  bubble.node.classList.add('say-you')
  const from = el('p', { class: 'by-line' })
  into(node, el('div', { class: 'files' }), bubble.node, from)
  node.tadeBubble = bubble
  return marked('you', node)
}

function youIn(node, item, view) {
  const { line } = item
  const [files, , from] = node.lastChild.children
  // Kept, and not answered yet: Tade is on something else, or the machine that
  // answers cannot be reached.
  const said = [fromSaid(line, view.device), line.waits === true ? 'waiting' : '']
    .filter((words) => words !== '')
    .join(' · ')
  from.hidden = said === ''
  textIn(from, said)
  filesIn(
    files,
    (line.files ?? []).map((one) => ({ ...one, src: `/api/talk/file/${one.id}`, link: true })),
  )
  node.lastChild.tadeBubble.say(line.text?.words ?? '')
}

/** Pictures drawn small and files named. A picture opens whole over the page (`picture-view.js`); `gone` is said where it cannot be. */
export function filesIn(node, files) {
  node.hidden = files.length === 0
  node.tadePics = files.filter((one) => one.picture && one.link)
  keyed(
    node,
    files,
    (one) => one.id,
    (one) => (one.picture ? pictureOf(one, () => node.tadePics) : nameOf()),
    (item, one) => {
      if (!one.picture) textIn(item.lastChild, one.name)
    },
  )
}

function pictureOf(one, all) {
  const holder = el(one.link ? 'a' : 'span', {
    class: 'pic',
    attrs: one.link ? { href: one.src, rel: 'noreferrer' } : {},
  })
  if (one.link) opensPicture(holder, () => one.name, all)
  const src = one.link ? one.src + (one.src.includes('?') ? '&thumb=1' : '?thumb=1') : one.src
  const picture = el('img', { attrs: { alt: one.name, src, loading: 'lazy' } })
  picture.addEventListener('error', () => {
    const said = one.gone ?? `${one.name}: no longer kept`
    const gone = el('span', { class: 'quiet', text: said })
    holder.replaceChildren(gone)
    holder.removeAttribute('href')
  })
  return into(holder, picture)
}

const nameOf = () => into(el('span', { class: 'file' }), icon('file'), el('span'))

// ── an answer, and the agents it names ──────────────────────────────────────

/**
 * Words back, after `◆` where they are the orchestrator's and `●` where Tade
 * answered in its own: as markdown, with a way to each agent they name.
 */
function answerOf() {
  const node = el('div', { class: 'say-tade' })
  const words = el('div')
  const refs = el('div', { class: 'refs' })
  const more = el('details', { class: 'refs-more' })
  const summary = el('summary')
  into(summary, icon('chevron'), el('span'))
  into(more, summary, el('div', { class: 'refs' }))
  refs.hidden = true
  more.hidden = true
  into(node, words, refs, more)
  return marked('orchestrator', node)
}

function answerIn(node, item, view) {
  const { line } = item
  const own = line.kind === 'own'
  node.className = `tl tl-${own ? 'tade' : 'orchestrator'}`
  textIn(node.firstChild, own ? TALK_MARKS.tade : TALK_MARKS.orchestrator)
  const [words, refs, more] = node.lastChild.children
  wordsIn(words, line.text, true)
  classOn(words, 'is-streaming', line.streaming === true)
  // A name is looked for once the answer is whole: half of one is another name.
  const said = line.streaming === true ? '' : (line.text?.words ?? '')
  const was = node.tadeRefs
  if (was === undefined || was.said !== said || was.names !== view.names)
    node.tadeRefs = { said, names: view.names, keys: refsIn(said, view.rows).map((row) => row.key) }
  const rows = node.tadeRefs.keys.map((key) => view.byKey.get(key)).filter((row) => row)
  const many = rows.length > REFS_SHOWN
  refIn(refs, many ? [] : rows)
  more.hidden = !many
  if (!many) return
  textIn(more.firstChild.lastChild, `${rows.length} agents named`)
  refIn(more.lastChild, rows)
}

function refIn(node, rows) {
  node.hidden = rows.length === 0
  keyed(
    node,
    rows,
    (row) => row.key,
    () =>
      into(
        el('a', { class: 'ref' }),
        markOf('off'),
        el('b'),
        el('span', { class: 's' }),
        icon('chevron'),
      ),
    (link, row) => {
      const [mark, name, what] = link.children
      link.setAttribute('href', pathOf({ ...HOME, task: row.id }))
      markIn(mark, rowMark(row))
      textIn(name, row.name)
      textIn(what, row.what)
    },
  )
}

// ── what it did ─────────────────────────────────────────────────────────────

/**
 * A call on its own line, as the window draws one: how it went (`✓`, `✗`, `·`,
 * turning while it runs), the tool's name in words and what it was handed,
 * each value cut as the window cuts it (`detailOf`), and under it what it
 * answered in one line (`CallSchema.preview`) — a failure's sentence in red.
 * Pressing it opens the whole of what it was handed and answered, as the
 * window's `more` opens a table or an error.
 */
function toolOf() {
  const node = el('div', { class: 'tl tl-call' })
  const said = el('p', { class: 'tl-said' })
  said.hidden = true
  return into(node, callRow(), said)
}

function toolIn(node, item) {
  const { line } = item
  const [row, said] = node.children
  const call = line.call ?? null
  callIn(
    row,
    {
      tool: line.tool,
      outcome: line.outcome ?? 'none',
      call: call === null ? null : { ...call, brief: detailOf(call.brief) },
    },
    '/api/talk/answer',
  )
  const preview = line.outcome === 'running' ? '' : (call?.preview ?? '')
  said.hidden = preview === ''
  textIn(said, preview)
  classOn(said, 'is-failed', line.outcome === 'failed')
}

// ── what Tade did, and the rest ─────────────────────────────────────────────

/** Something Tade did or noticed, after `●`, quiet: folded where it runs long. */
function noteBody() {
  const node = el('div', { class: 'told' })
  const words = foldable('told-words', TOLD_FOLDS)
  node.tadeWords = words
  return into(node, words.node)
}

function noteIn(node, item) {
  node.lastChild.tadeWords.say(item.line.text?.words ?? '')
}

/** Where Tade's grammar sent something (`→`), and what went wrong (`✗`, red): words alone. */
function plainIn(node, item) {
  textIn(node.lastChild, item.line.text?.words ?? '')
}

/** Something worth asking (`?`), with the window's `ask` beside it: it goes in the box, unsent. */
function offerOf(on) {
  const node = el('div', { class: 'offer' })
  const press = button(SUGGESTION_ASKS, {
    kind: 'bare',
    does: () => on.ask(press.tadeAsk ?? ''),
  })
  into(node, el('p'), press)
  return marked('suggestion', node)
}

function offerIn(node, item, view) {
  const [words, press] = node.lastChild.children
  textIn(words, item.line.text?.words ?? '')
  press.tadeAsk = item.line.ask ?? ''
  press.hidden = press.tadeAsk === '' || !view.mine
  press.setAttribute('aria-label', `Ask: ${press.tadeAsk}`)
}

const WAITS = {
  sending: 'Sending…',
  waiting: 'Not sent yet',
  sent: 'Sent. Tade reads it next.',
  refused: 'Not sent',
  answered: 'Not sent. Tade answered it here',
  maybe: 'It may have been sent already',
}

/** Where one that is not in the conversation stands, in words. */
export function waitSaid(one) {
  const lead = one.state === 'waiting' && one.maybe ? WAITS.maybe : WAITS[one.state]
  const rest = [
    one.said,
    one.state === 'maybe' ? 'Look in the conversation before you send it again.' : '',
    one.lost > 0 ? lostSaid(one.lost) : '',
  ]
    .filter((words) => words !== '')
    .map((words) => (/[.!?]$/.test(words) ? words : `${words}.`))
  if (rest.length === 0) return lead
  return `${lead}${one.state === 'answered' ? ':' : '.'} ${rest.join(' ')}`
}

/** What was typed here and is not in the conversation yet: after `❯`, with where it stands under it. */
function waitingOf(on) {
  const node = el('div', { class: 'you is-waiting' })
  const bubble = foldable('say-you-words', YOURS_FOLDS)
  bubble.node.classList.add('say-you')
  const line = el('div', { class: 'waits' })
  const said = el('p', { class: 'came', attrs: { role: 'status' } })
  const key = () => node.tadeKey
  into(
    line,
    said,
    button('Send again', { does: () => on.again(key()) }),
    button('Change it', { does: () => on.change(key()) }),
    button('Delete it', { does: () => on.clear(key()) }),
  )
  node.tadeBubble = bubble
  into(node, el('div', { class: 'files' }), bubble.node, line)
  return marked('you', node)
}

function waitingIn(node, item) {
  const one = item.waiting
  const body = node.lastChild
  const [files, , line] = body.children
  const [said, again, change, clear] = line.children
  body.tadeKey = one.key
  filesIn(
    files,
    one.files.map((file, at) => ({
      id: `${at}`,
      name: file.name,
      picture: file.shown !== null && file.shown !== undefined,
      src: file.shown,
      link: false,
    })),
  )
  body.tadeBubble.say(one.words)
  textIn(said, waitSaid(one))
  classOn(said, 'is-bad', one.state === 'refused')
  const inAir = one.state === 'sending' || one.state === 'sent'
  again.hidden = (one.state !== 'refused' && one.state !== 'maybe') || one.lost > 0
  change.hidden = inAir || (one.state === 'waiting' && one.maybe)
  clear.hidden = inAir
}

/**
 * Over the first line: more in the record (`↑ said before this`, with the
 * window's `more`), that it is being read, or that it could not be.
 */
function topOf(on) {
  const node = el('div', { class: 'ti-line tl-top' })
  return into(
    node,
    el('p', { class: 'quiet', attrs: { role: 'status' } }),
    button('more', { kind: 'bare', does: () => on.earlier?.() }),
    button('Try again', { does: () => on.retry() }),
  )
}

function topIn(node, item) {
  const [said, more, again] = node.children
  const words = item.again ? item.said : item.reading ? READING_BEFORE : SAID_BEFORE
  textIn(said, words)
  more.hidden = item.again === true || item.reading === true
  again.hidden = item.again !== true
}

/**
 * While the orchestrator is on a turn and nothing is coming out of it — no
 * words arriving, no call running — the window's spinner and `thinking · 12s`.
 * No key here stops a turn, so no `esc stops it`: the box's Stop does.
 */
function doingOf() {
  // The page's own turning mark for work going on (`markOf`), where the window turns its spinner.
  const node = el('p', { class: 'tl tl-doing', attrs: { role: 'status' } })
  return into(node, markOf('work'), el('span', { class: 'tl-quiet' }))
}

function doingIn(node, item) {
  textIn(node.lastChild, thinkingSaid(item.seconds ?? 0))
}

/** Nothing said yet: how to read what will be, the window's legend of marks. */
function legendOf() {
  const node = el('p', { class: 'tl-legend' })
  // A mark and its words are one piece, never broken over two lines; each mark
  // in the colour of the lines it leads, in the legend's order.
  TALK_LEGEND.forEach(([mark, words], at) => {
    const key = el('span', { class: `tl-key tl-key-${LEGEND_KINDS[at]}`, text: mark })
    into(node, into(el('span'), key, ' ', el('span', { class: 'tl-quiet', text: words })))
  })
  return node
}

/** The kind each of the legend's marks leads, for its colour. */
const LEGEND_KINDS = ['you', 'orchestrator', 'tade', 'call']
