// One item of an agent's work, drawn: made once for its kind and patched as it
// changes, so what is open stays open and what is selected stays selected.
//
// What is drawn is an agent's words and its tools': text nodes and the closed
// list of `markdown.js`, never markup.

import { CALL_STATES, wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, textIn, toneOn } from '../dom.js'
import { icon } from '../icons.js'
import { answerShown } from '../tool-said.js'
import { agentHead } from './agent-head-later.js'
import { agentItems, HELPERS, helperSaid, textSaid } from './agent-items.js'
import { lookIn, lookRow } from './gate-look.js'
import { button, foldable, markIn, markOf } from './make.js'
import { briefSaid, callSaid, daySaid } from './talk-items.js'
import { filesIn } from './talk-row.js'
import { agoSaid, callTook, exactSaid, spanSaid, timeShown } from './times.js'

/** Words longer than this fold, with a press that shows them all. */
const YOURS_FOLDS = 1_400
const TOLD_FOLDS = 420

const KINDS = {
  you: { make: youOf, fill: youIn },
  reply: { make: replyOf, fill: replyIn },
  calls: {
    make: () => agentHead().callsRow(),
    fill: (node, item, view) => agentHead().callsIn(node, item, view),
  },
  helper: { make: helperOf, fill: helperIn },
  question: { make: questionOf, fill: questionIn },
  answer: { make: answerOf, fill: (node, item) => answerIn(node, item.answered) },
  problem: { make: problemOf, fill: problemIn },
  line: { make: lineOf, fill: lineIn },
  waiting: { make: waitingOf, fill: waitingIn },
  top: { make: topOf, fill: topIn },
  look: { make: lookRow, fill: lookIn },
  // Made by `agent-head.js`, which an item of these kinds is drawn only once it is read.
  doing: {
    make: () => agentHead().doingRow(),
    fill: (node, item) => agentHead().doingIn(node, item),
  },
  banner: {
    make: () => agentHead().bannerRow(),
    fill: (node, item) => agentHead().bannerIn(node, item),
  },
}

/** The items' own making and filling. `on`: `retry()`. */
export function agentRows(on) {
  return {
    create(item) {
      const node = el('div', { class: `ti ti-${item.kind}`, attrs: { role: 'listitem' } })
      const day = el('p', { class: 'ti-day' })
      day.hidden = true
      // When it began, over the first item of a stretch (`times.js`); its whole moment on a hover.
      const when = el('time', { class: 'ti-when' })
      when.hidden = true
      // How long the turn that ended here took, as a quiet rule under it.
      const turn = el('p', { class: 'ti-turn' })
      turn.hidden = true
      return into(node, day, when, KINDS[item.kind].make(on), turn)
    },
    /**
     * `view`: `{ now, whole(text), rest(text), helper(id) a feed of its work,
     * opens(id, whether), picture(n, at) where one is asked for, or null }`.
     */
    fill(node, item, view) {
      const [day, when, body, turn] = node.children
      day.hidden = item.day === undefined || item.day === null
      if (!day.hidden) textIn(day, daySaid(item.day, view.now))
      const at = typeof item.at === 'string' ? item.at : null
      timeShown(
        when,
        at ?? '',
        at !== null && item.stamp ? agoSaid(at, view.now) : '',
        at === null ? '' : exactSaid(at, view.now),
      )
      const length = spanSaid(item.turn)
      turn.hidden = length === ''
      textIn(turn, length === '' ? '' : `turn ${length}`)
      KINDS[item.kind].fill(body, item, view, on)
    },
    keeps: (node) => node.querySelector('[aria-expanded="true"], details[open], img') !== null,
    guess,
    /** Open what folds an event away, so that it can be seen where it was found. */
    show(node, n) {
      for (const run of node.querySelectorAll('.steps')) {
        const folded = run.tadeCalls ?? []
        if (!folded.some((call) => isOf(call, n))) continue
        run.open = true
        foldedIn(run)
      }
      for (const row of node.querySelectorAll('.ac'))
        if (row.tadeCall !== undefined && isOf(row.tadeCall, n)) opened(row, true)
    },
  }
}

/** Whether an event is this step, or what came of it. */
const isOf = (call, n) => call.n === n || call.result?.n === n || call.progress?.n === n

/** Whether an event is drawn in this item. */
export const holds = (item, n) =>
  item.n === n ||
  item.answered?.n === n ||
  item.calls?.some((call) => isOf(call, n)) === true ||
  (item.call !== undefined && item.call !== null && isOf(item.call, n))

/** About how tall an item is, until it has been drawn. */
function guess(item) {
  const lines = (text) =>
    1 + Math.floor((text?.words.length ?? 0) / 80) + (text?.words.match(/\n/g)?.length ?? 0)
  switch (item.kind) {
    case 'you':
      return 44 + 22 * Math.min(60, lines(item.text)) + 220 * (item.pictures?.length ?? 0)
    case 'reply':
      return 26 + 24 * lines(item.text)
    case 'calls':
      return 18 + 36 * Math.max(1, agentHead()?.runParts(item.calls).length ?? 1)
    case 'question':
      return 60 + 70 * item.asks.length
    default:
      return 60
  }
}

// ── a text of any length ────────────────────────────────────────────────────

/** A press for what is not here of a long text, under it. */
function restOf() {
  const press = button('', {
    kind: 'more-text',
    does: () => press.tadeRest?.(),
  })
  press.hidden = true
  return press
}

/** Say how much is not here; nothing where all of it is. */
function restIn(press, text, view) {
  const whole = view.whole(text)
  press.hidden = whole.more === 0
  if (!press.hidden) {
    textIn(press.querySelector('.btn-words'), restSaid(whole))
    press.tadeRest = () => view.rest(text)
  }
  return whole.words
}

export function restSaid(whole) {
  if (whole.busy) return 'Reading more…'
  const many = whole.more.toLocaleString('en-US')
  const left = `${many} more character${whole.more === 1 ? '' : 's'}`
  return whole.failed ? `Could not be read. Try again: ${left}` : `Show more: ${left}`
}

// ── what it was told, and what it said ──────────────────────────────────────

/** What it was sent, on its lane's band after `❯`, and `◆ from Tade` where Tade's. */
function youOf() {
  const node = el('div', { class: 'you is-band' })
  const from = el('p', { class: 'from-tade', text: 'from Tade' })
  const bubble = foldable('say-you-words', YOURS_FOLDS)
  bubble.node.classList.add('say-you')
  node.tadeBubble = bubble
  return into(node, from, el('div', { class: 'files' }), bubble.node, restOf())
}

function youIn(node, item, view) {
  const [from, files, bubble, rest] = node.children
  from.hidden = item.tade !== true
  filesIn(
    files,
    item.images.map((said, at) => {
      const src = item.pictures?.includes(at) ? (view.picture?.(item.n, at) ?? null) : null
      const name = pictureSaid(said)
      return { id: `${at} ${src}`, name, src, picture: src !== null, link: true, gone: name }
    }),
  )
  const words = restIn(rest, item.text, view)
  bubble.hidden = words === ''
  node.tadeBubble.say(words)
}

/** A picture it was sent, by its name where it has one. */
const pictureSaid = (name) => (name === 'picture' || name === '' ? 'A picture' : name)

function replyOf() {
  return into(el('div', { class: 'say-it' }), el('div'), restOf())
}

function replyIn(node, item, view) {
  const [words, rest] = node.children
  wordsIn(words, { words: restIn(rest, item.text, view) }, true)
}

// ── its steps ───────────────────────────────────────────────────────────────

// A run of steps is drawn as its lane folds one (`agent-head.js`).

/** A step in words: what its lane says it did, or its tool's name from an older Tade. */
export function stepSaid(call) {
  if (call.tool === null) return 'A step'
  const words = call.words
  if (words !== null && words !== undefined)
    return call.outcome === 'running' ? words.doing || words.did : words.did || words.doing
  return callSaid(call.tool, call.outcome)
}

/** The steps in a fold, made only once somebody opens it. */
export function foldedIn(steps) {
  if (steps.open) eachCall(steps.lastChild, steps.tadeCalls ?? [], steps.tadeView)
}

function eachCall(node, calls, view) {
  node.hidden = calls.length === 0
  keyed(
    node,
    calls,
    (one) => `${one.n}`,
    () => stepOf(),
    (row, one) => stepIn(row, one, view),
  )
}

let steps = 0

/** One step on a line that opens onto what it was given and what came of it. */
export function stepOf() {
  steps += 1
  const id = `step${steps}`
  const node = el('div', { class: 'ui-call ac' })
  const press = el('button', {
    class: 'ui-call-press',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': id },
  })
  const brief = el('span', { class: 'ui-call-brief' })
  into(
    brief,
    el('span', { class: 'ui-call-words' }),
    el('span', { class: 'ui-call-more', text: 'more' }),
  )
  into(
    press,
    el('span', { class: 'glyph', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'ui-call-name' }),
    brief,
    el('span', { class: 'ui-call-state' }),
  )
  const body = el('div', { class: 'ui-call-body', attrs: { id } })
  body.hidden = true
  press.addEventListener('click', () => opened(node, body.hidden))
  return into(node, press, body)
}

function opened(node, open) {
  const [press, body] = node.children
  body.hidden = !open
  press.setAttribute('aria-expanded', open ? 'true' : 'false')
  stepIn(node, node.tadeCall, node.tadeView)
}

/** A line of a step longer than this shows its first three rows until it is opened. */
const BRIEF_FOLDS = 240

export function stepIn(node, call, view) {
  node.tadeCall = call
  node.tadeView = view
  const [press, body] = node.children
  const [glyph, name, brief, word] = press.children
  const state = CALL_STATES[call.outcome] ?? CALL_STATES.none
  textIn(glyph, state.glyph)
  classOn(glyph, 'is-spinning', call.outcome === 'running')
  toneOn(glyph, state.tone)
  classOn(node, 'is-failed', call.outcome === 'failed')
  textIn(name, stepSaid(call))
  // Its lane's words say what it was for; what it was handed is a press away.
  const said = call.words ? '' : briefSaid(call.brief)
  const [words, more] = brief.children
  textIn(words, said)
  brief.hidden = said === ''
  const folds = body.hidden && said.length > BRIEF_FOLDS
  classOn(words, 'is-folded', folds)
  more.hidden = !folds
  // How far it is and how long it took (`times.js`): `3 of 5 · 1m 4s`, `failed · 12s`.
  const at = progressSaid(call)
  const span = callTook(call.at, call.done, call.outcome === 'running', view?.now ?? Date.now())
  textIn(word, [at === '' ? state.word : at, span].filter((one) => one !== '').join(' · '))
  word.hidden = word.textContent === ''
  toneOn(word, state.tone)
  if (!body.hidden) stepBody(body, call, view)
}

/** How far a running step says it is. */
function progressSaid(call) {
  const progress = call.outcome === 'running' ? call.progress : null
  if (progress === null || progress.done === null) return ''
  return progress.of === null ? `${progress.done}` : `${progress.done} of ${progress.of}`
}

function stepBody(body, call, view) {
  if (body.children.length === 0) {
    into(
      body,
      el('p', { class: 'ui-call-label', text: 'Given' }),
      textOf('What it was given'),
      restOf(),
      el('p', { class: 'ui-call-label' }),
      el('p', { class: 'ui-call-head' }),
      textOf('What came of it'),
      restOf(),
      el('button', { class: 'more ui-call-raw', attrs: { type: 'button' } }),
      el('p', { class: 'ui-call-label' }),
    )
    body.children[7].addEventListener('click', () => {
      body.tadeRaw = body.tadeRaw !== true
      stepBody(body, body.tadeCall, body.tadeView)
    })
  }
  body.tadeCall = call
  body.tadeView = view
  const [givenLabel, given, givenRest, cameLabel, head, came, cameRest, raw, none] = body.children
  textPart(givenLabel, given, givenRest, call.input, view)
  const text = call.result ?? (call.outcome === 'running' ? (call.progress?.text ?? null) : null)
  textIn(cameLabel, call.result === null ? 'So far' : 'Came of it')
  const shown = text === null || text.words === '' ? null : text
  textPart(cameLabel, came, cameRest, shown, view)
  // What came of it, as the window draws it: a table's count over its aligned
  // lines, a failure's one sentence, the text as it came a press away.
  const read =
    call.result === null || shown === null
      ? null
      : answerShown(shown.words, call.outcome === 'failed')
  const asWritten = body.tadeRaw === true
  head.hidden = read === null || read.kind === 'text' || (read.kind === 'error' && !read.more)
  textIn(head, read?.head ?? '')
  classOn(head, 'is-failed', read?.kind === 'error')
  raw.hidden = read === null || !read.more
  textIn(raw, asWritten ? 'Show it read' : 'Show it as written')
  if (read !== null && !asWritten && read.kind === 'table') {
    textIn(came.firstElementChild, read.lines.join('\n'))
    cameRest.hidden = true
  }
  if (read !== null && !asWritten && read.kind === 'error' && read.more) {
    came.hidden = true
    cameRest.hidden = true
  }
  const said =
    call.result === null
      ? call.outcome === 'running'
        ? text === null
          ? 'Still going.'
          : ''
        : 'Nothing was written down of what came of it.'
      : call.result.words === ''
        ? 'It answered nothing.'
        : call.outcome === 'unknown'
          ? 'Whether it worked was not written down.'
          : ''
  textIn(none, said)
  none.hidden = said === ''
}

function textPart(label, frame, rest, text, view) {
  const none = text === null || text === undefined
  for (const one of [label, frame]) one.hidden = none
  if (none) {
    rest.hidden = true
    textIn(frame.firstElementChild, '')
    return
  }
  textIn(frame.firstElementChild, restIn(rest, text, view))
}

/** A step's text: one text node in a `<pre>`, in a frame that scrolls and takes the keys. */
function textOf(label) {
  const frame = el('div', {
    class: 'ui-call-text scrolls',
    attrs: { role: 'region', tabindex: '0', 'aria-label': label },
  })
  return into(frame, el('pre'))
}

// ── its helpers ─────────────────────────────────────────────────────────────

function helperOf() {
  const node = el('details', { class: 'helper' })
  const line = el('summary')
  // Its state is said in words beside it.
  const mark = markOf('off')
  mark.setAttribute('aria-hidden', 'true')
  into(line, icon('chevron'), mark, el('b'), el('span', { class: 's' }))
  const body = el('div', { class: 'helper-body' })
  node.addEventListener('toggle', () => node.tadeDraw?.())
  return into(node, line, body)
}

function helperIn(node, item, view) {
  const [, mark, name, said] = node.firstChild.children
  const state = HELPERS[item.state] ?? HELPERS.unknown
  markIn(mark, state.mark)
  textIn(name, helperSaid(item))
  const about = textSaid(item.about)
  textIn(said, [state.word, about === name.textContent ? '' : about].filter(Boolean).join('. '))
  node.tadeDraw = () => helperBody(node, item, view)
  node.tadeDraw()
}

/** A helper's own work, read only while it is open, and followed while it works. */
function helperBody(node, item, view) {
  const body = node.lastChild
  view.opens(item.thread, node.open)
  if (!node.open) return
  const feed = item.thread ? view.helper(item.thread) : null
  if (body.children.length === 0)
    into(
      body,
      el('p', { class: 'quiet', attrs: { role: 'status' } }),
      button('Show what came before', { does: () => node.tadeBack?.() }),
      el('div', { class: 'helper-list', attrs: { role: 'list' } }),
      el('div', { class: 'say-it' }),
    )
  const [quiet, before, list, result] = body.children
  const events = feed?.held.all() ?? []
  textIn(quiet, feed === null ? 'Its own steps are not written down here.' : helperQuiet(feed))
  quiet.hidden = quiet.textContent === ''
  before.hidden = feed === null || feed.held.earlier() === null
  node.tadeBack = () => void feed?.back()
  node.tadeRows ??= agentRows({ retry: () => {} })
  const rows = node.tadeRows
  const inside =
    feed === null
      ? []
      : agentItems(events, { working: item.state === 'working', breaks: feed.held.breaks() }).items
  const within =
    feed === null
      ? view
      : { ...view, whole: feed.whole, rest: (text) => void feed.rest(text), picture: () => null }
  keyed(
    list,
    inside,
    (one) => one.key,
    (one) => rows.create(one),
    (row, one) => rows.fill(row, { ...one, day: null }, within),
  )
  // What it answered with, where its own work does not end with it.
  const text = item.text ?? item.call?.result ?? null
  result.hidden = text === null || text.words === '' || events.length > 0
  if (!result.hidden) {
    if (result.children.length === 0) into(result, el('div'), restOf())
    wordsIn(result.firstChild, { words: restIn(result.lastChild, text, view) }, true)
  }
}

function helperQuiet(feed) {
  if (!feed.read()) return 'Reading what it did…'
  if (feed.why() !== null) return 'What it did could not be read.'
  return feed.held.all().length === 0 ? 'Nothing is written down of it yet.' : ''
}

// ── what it asked, and the rest ─────────────────────────────────────────────

/** Questions as they were asked, each with its options, or a plan to agree to. */
export function askedOf() {
  return into(el('div', { class: 'asks' }), el('div', { class: 'plan' }), el('div'))
}

export function askedIn(node, item, view) {
  const [plan, list] = node.children
  plan.hidden = item.plan === null
  if (item.plan !== null) {
    if (plan.children.length === 0)
      into(plan, el('p', { class: 'by-line', text: 'Its plan' }), el('div'), restOf())
    wordsIn(plan.children[1], { words: restIn(plan.lastChild, item.plan, view) }, true)
  }
  keyed(
    list,
    item.asks.map((ask, at) => ({ ...ask, key: `${at}` })),
    (ask) => ask.key,
    () => into(el('div', { class: 'ask' }), el('p', { class: 'ask-said' }), el('ul')),
    (box, ask) => {
      textIn(box.firstChild, textSaid(ask.ask))
      keyed(
        box.lastChild,
        ask.options.map((option, at) => ({ ...option, key: `${at}` })),
        (option) => option.key,
        () => into(el('li'), el('b'), el('span')),
        (line, option) => {
          textIn(line.firstChild, textSaid(option.label))
          textIn(line.lastChild, textSaid(option.about))
          line.lastChild.hidden = option.about === null
        },
      )
    },
  )
}

function questionOf() {
  return into(
    el('div', { class: 'question' }),
    el('p', { class: 'by-line', text: 'It asked' }),
    askedOf(),
    answerOf(),
  )
}

function questionIn(node, item, view) {
  const [, asked, answer] = node.children
  askedIn(asked, item, view)
  answer.hidden = item.answered === null
  if (item.answered !== null) answerIn(answer, item.answered)
}

function answerOf() {
  return into(el('div', { class: 'answered' }), el('p', { class: 'by-line' }), el('div'))
}

function answerIn(node, answered) {
  const [lead, list] = node.children
  textIn(
    lead,
    answered.ok === true ? 'Answered' : answered.ok === false ? 'Not answered' : 'What came of it',
  )
  const said = answered.answers.map((one, at) => ({
    key: `${at}`,
    ask: answered.answers.length > 1 ? textSaid(one.ask) : '',
    words: textSaid(one.answer),
  }))
  if (said.length === 0 && answered.text.words !== '')
    said.push({ key: 't', ask: '', words: textSaid(answered.text) })
  keyed(
    list,
    said,
    (one) => one.key,
    () => {
      const fold = foldable('told-words', TOLD_FOLDS)
      const row = into(el('div'), el('p', { class: 'by-line' }), fold.node)
      row.tadeFold = fold
      return row
    },
    (row, one) => {
      textIn(row.firstChild, one.ask)
      row.firstChild.hidden = one.ask === ''
      row.tadeFold.say(one.words)
    },
  )
}

function problemOf() {
  return into(el('div', { class: 'wrong', attrs: { role: 'note' } }), markOf('fail'), el('p'))
}

function problemIn(node, item) {
  textIn(node.lastChild, [item.lead ?? '', textSaid(item.text)].filter(Boolean).join(' '))
}

function lineOf() {
  return el('p', { class: 'quiet ti-line' })
}

function lineIn(node, item) {
  textIn(node, [item.lead ?? '', textSaid(item.text)].filter(Boolean).join(' '))
}

function waitingOf() {
  const node = el('div', { class: 'you is-waiting' })
  const bubble = foldable('say-you-words', YOURS_FOLDS)
  bubble.node.classList.add('say-you')
  node.tadeBubble = bubble
  return into(node, bubble.node, el('p', { class: 'came' }))
}

function waitingIn(node, item) {
  node.tadeBubble.say(item.waiting.words)
  textIn(node.lastChild, item.waiting.said)
}

function topOf(on) {
  return into(
    el('div', { class: 'ti-line' }),
    el('p', { class: 'quiet', attrs: { role: 'status' } }),
    button('Try again', { does: () => on.retry() }),
  )
}

function topIn(node, item) {
  const [said, again] = node.children
  textIn(said, item.said)
  again.hidden = item.again !== true
}
