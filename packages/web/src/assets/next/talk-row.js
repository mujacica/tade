// One item of the conversation, drawn: made once for its kind and patched as it
// changes, so what is open stays open and what is selected stays selected.

import { callIn, callRow, wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { button, foldable, markIn, markOf, sureButton } from './make.js'
import { lostSaid } from './outbox.js'
import { HOME, pathOf } from './place.js'
import { briefSaid, callSaid, daySaid, fromSaid, refsIn, runOf, runSaid } from './talk-items.js'

/** Words longer than this fold, with a press that shows them all. */
const YOURS_FOLDS = 1_400
const TOLD_FOLDS = 420
/** More agents than this under one answer are behind a press that names how many. */
const REFS_SHOWN = 6

/** What a kind of item is made of, and how it is filled. */
const KINDS = {
  you: { make: youOf, fill: youIn },
  answer: { make: answerOf, fill: answerIn },
  calls: { make: callsOf, fill: callsIn },
  note: { make: noteOf, fill: noteIn },
  problem: { make: problemOf, fill: problemIn },
  offer: { make: offerOf, fill: offerIn },
  waiting: { make: waitingOf, fill: waitingIn },
  gap: { make: () => lineOf('Reading what was said in between…'), fill: () => {} },
  top: { make: topOf, fill: topIn },
  doing: { make: doingOf, fill: doingIn },
  none: { make: () => lineOf('Nothing said yet.'), fill: () => {} },
}

/**
 * The items' own making and filling. `on`: `ask(words)`, `again(key)`,
 * `change(key)`, `clear(key)`, `retry()`.
 */
export function rowsOf(on) {
  return {
    create(item) {
      const node = el('div', { class: `ti ti-${item.kind}`, attrs: { role: 'listitem' } })
      const day = el('p', { class: 'ti-day' })
      day.hidden = true
      into(node, day, KINDS[item.kind].make(on))
      return node
    },
    /** `view`: `{ now, device, rows, names, mine }`. */
    fill(node, item, view) {
      const [day, body] = node.children
      day.hidden = item.day === undefined || item.day === null
      if (!day.hidden) textIn(day, daySaid(item.day, view.now))
      KINDS[item.kind].fill(body, item, view, on)
    },
    /** Whether a node holds something worth keeping while it is off the screen. */
    keeps: (node) => node.querySelector('[aria-expanded="true"], details[open], img') !== null,
    guess,
  }
}

/** About how tall an item is, until it has been drawn. */
export function guess(item) {
  const lines = (words) => 1 + Math.floor(words.length / 80) + (words.match(/\n/g)?.length ?? 0)
  switch (item.kind) {
    case 'you':
      return (
        44 +
        22 * Math.min(60, lines(item.line.text?.words ?? '')) +
        220 * (item.line.files ?? []).filter((one) => one.picture).length
      )
    case 'answer':
      return 26 + 24 * lines(item.line.text?.words ?? '')
    case 'calls':
      return 18 + 36 * Math.max(1, runOf(item.calls).shown.length)
    case 'note':
    case 'offer':
    case 'problem':
      return 24 + 20 * Math.min(5, lines(item.line.text?.words ?? ''))
    default:
      return 60
  }
}

const lineOf = (words) => el('p', { class: 'quiet ti-line', text: words })

// ── what you said ───────────────────────────────────────────────────────────

function youOf() {
  const node = el('div', { class: 'you' })
  const from = el('p', { class: 'by-line' })
  const bubble = foldable('say-you-words', YOURS_FOLDS)
  bubble.node.classList.add('say-you')
  into(node, from, el('div', { class: 'files' }), bubble.node)
  node.tadeBubble = bubble
  return node
}

function youIn(node, item, view) {
  const { line } = item
  const [from, files] = node.children
  // Kept, and not answered yet: Tade is on something else, or the machine that
  // answers cannot be reached.
  const said = [fromSaid(line, view.device), line.waits === true ? 'Waiting' : '']
    .filter((words) => words !== '')
    .join(' · ')
  from.hidden = said === ''
  textIn(from, said)
  filesIn(
    files,
    (line.files ?? []).map((one) => ({ ...one, src: `/api/talk/file/${one.id}`, link: true })),
  )
  node.tadeBubble.say(line.text?.words ?? '')
}

/** Pictures drawn and files named. A picture opens whole in a tab of its own; `gone` is said where it cannot be. */
export function filesIn(node, files) {
  node.hidden = files.length === 0
  keyed(
    node,
    files,
    (one) => one.id,
    (one) => (one.picture ? pictureOf(one) : nameOf()),
    (item, one) => {
      if (!one.picture) textIn(item.lastChild, one.name)
    },
  )
}

function pictureOf(one) {
  const holder = el(one.link ? 'a' : 'span', {
    class: 'pic',
    attrs: one.link ? { href: one.src, target: '_blank', rel: 'noreferrer' } : {},
  })
  const picture = el('img', { attrs: { alt: one.name, src: one.src } })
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

function answerOf() {
  const node = el('div', { class: 'say-tade' })
  const from = el('p', { class: 'by-line' })
  const words = el('div')
  const refs = el('div', { class: 'refs' })
  const more = el('details', { class: 'refs-more' })
  const summary = el('summary')
  into(summary, icon('chevron'), el('span'))
  into(more, summary, el('div', { class: 'refs' }))
  refs.hidden = true
  more.hidden = true
  return into(node, from, words, refs, more)
}

function answerIn(node, item, view) {
  const { line } = item
  const [from, words, refs, more] = node.children
  const there = typeof line.there === 'string' && line.there !== '' ? `On ${line.there}` : ''
  from.hidden = there === ''
  textIn(from, there)
  wordsIn(words, line.text, true)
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
      link.setAttribute('href', pathOf({ ...HOME, task: row.id, machine: row.machine }))
      markIn(mark, row.group)
      textIn(name, row.name)
      textIn(what, row.what)
    },
  )
}

// ── what it did ─────────────────────────────────────────────────────────────

function callsOf() {
  const node = el('div', { class: 'calls' })
  const steps = el('details', { class: 'steps' })
  const line = el('summary')
  into(line, icon('chevron'), el('span', { class: 'steps-said' }))
  into(steps, line, el('div', { class: 'steps-list' }))
  steps.addEventListener('toggle', () => foldedIn(steps))
  return into(node, steps, el('div', { class: 'steps-list' }))
}

function callsIn(node, item) {
  const [steps, shown] = node.children
  const run = runOf(item.calls)
  steps.hidden = run.folded.length === 0
  steps.tadeCalls = run.folded
  textIn(steps.querySelector('.steps-said'), runSaid(run.folded))
  foldedIn(steps)
  eachCall(shown, run.shown)
}

/** The calls in a fold, made only once somebody opens it. */
function foldedIn(steps) {
  if (steps.open) eachCall(steps.lastChild, steps.tadeCalls ?? [])
}

function eachCall(node, calls) {
  node.hidden = calls.length === 0
  keyed(
    node,
    calls,
    (one) => one.id,
    () => callRow(),
    (row, one) =>
      callIn(
        row,
        {
          tool: callSaid(one.tool, one.outcome),
          outcome: one.outcome ?? 'none',
          call: one.call ? { ...one.call, brief: briefSaid(one.call.brief) } : null,
        },
        '/api/talk/answer',
      ),
  )
}

// ── what Tade told the orchestrator, and the rest ───────────────────────────

function noteOf() {
  const node = el('div', { class: 'told' })
  const words = foldable('told-words', TOLD_FOLDS)
  node.tadeWords = words
  return into(node, words.node)
}

function noteIn(node, item) {
  node.tadeWords.say(item.line.text?.words ?? '')
}

function problemOf() {
  const node = el('div', { class: 'wrong', attrs: { role: 'note' } })
  return into(node, markOf('fail'), el('p'))
}

function problemIn(node, item) {
  textIn(node.lastChild, item.line.text?.words ?? '')
}

function offerOf(on) {
  const node = el('div', { class: 'offer' })
  const press = button('Ask this', { does: () => on.ask(press.tadeAsk ?? '') })
  return into(node, el('p', { class: 'quiet' }), press)
}

function offerIn(node, item, view) {
  const [words, press] = node.children
  textIn(words, item.line.text?.words ?? '')
  press.tadeAsk = item.line.ask ?? ''
  press.hidden = press.tadeAsk === '' || !view.mine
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
    sureButton('Delete it', () => on.clear(key()), { sure: 'Delete it? Press again' }),
  )
  node.tadeBubble = bubble
  return into(node, el('div', { class: 'files' }), bubble.node, line)
}

function waitingIn(node, item) {
  const one = item.waiting
  const [files, , line] = node.children
  const [said, again, change, clear] = line.children
  node.tadeKey = one.key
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
  node.tadeBubble.say(one.words)
  textIn(said, waitSaid(one))
  classOn(said, 'is-bad', one.state === 'refused')
  const inAir = one.state === 'sending' || one.state === 'sent'
  again.hidden = (one.state !== 'refused' && one.state !== 'maybe') || one.lost > 0
  change.hidden = inAir || (one.state === 'waiting' && one.maybe)
  clear.hidden = inAir
}

function topOf(on) {
  const node = el('div', { class: 'ti-line' })
  return into(
    node,
    el('p', { class: 'quiet', attrs: { role: 'status' } }),
    button('Try again', { does: () => on.retry() }),
  )
}

function topIn(node, item) {
  const [said, again] = node.children
  textIn(said, item.said)
  again.hidden = item.again !== true
}

function doingOf() {
  return into(
    el('p', { class: 'doing' }),
    el('span', { attrs: { role: 'status' } }),
    el('span', { class: 'took', attrs: { 'aria-hidden': 'true' } }),
  )
}

function doingIn(node, item) {
  textIn(node.firstChild, item.said)
  textIn(node.lastChild, item.took ?? '')
}
