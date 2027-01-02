// The Inbox's card: one item in front, at a width somebody can read, answered
// in turn — the design chosen for the window's Inbox (`view/decisions.ts`) and
// drawn the same way here. Where it came from first (`project › agent`, its
// kind and how long it has waited, `n of m` with ‹ ›), then the document it is
// about, opened by one press, then the question alone in the larger type, its
// answers numbered and a row apart with the recommended one in amber, then
// everything else written with it, folded behind More where it is long
// (`moreOf`; `@tade/core`'s `askWords` divides them), and the doors
// (Open, Hand to Tade, Later) a quieter group under them — Hand to Tade sends
// the item as the person's own line at once, without touching the composer.
// After an answer the next item is in front at once, with a line saying what
// was done; Up next is what comes after it.
//
// What is pure about it is `inbox.js` (`cardQueue`, `cardIn`, `nextOf`,
// `upNextOf`, `kindOf`), and every press is `cardActsOf`'s, which asks the
// same standing a row's press does (`inbox-press.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { draftToTade, handing, handTo } from './hand.js'
import {
  aboutOf,
  agentOf,
  askedOf,
  briefOf,
  docSaid,
  itemIdOf,
  kindOf,
  LATER_CHOICES,
  MORE_FOLDS,
  moreOf,
  threadIn,
  upNextOf,
} from './inbox.js'
import { cardActsOf, handDraft, laterOf } from './inbox-press.js'
import { button, foldable, linkButton, topHeading } from './make.js'
import { sheetRead } from './pane-later.js'
import { docIdOf, HOME, pathOf, placeOf } from './place.js'
import { agoSaid, STEER_MOST } from './words.js'

/** How many come after the one in front, shown under it. */
const UP_NEXT = 3

/**
 * How long an answer is held before it is sent, its line over the next card
 * saying so with Undo: the window's `UNDO_HOLD_MS`. Nothing reaches the
 * machine until it is over, so Undo is simply never sending.
 */
export const UNDO_MS = 5_000
/** How long what was done stays over the card, Undo then handing it to Tade. */
const DONE_MS = 30_000

/** What an answer did, in a few words: the machine's first clause, and that it is for good where it is. */
export function doneSaid({ row, word, said }) {
  const first = said.split(/\. | · /)[0].replace(/\.$/, '') || word
  const always = row.task?.approval && word.startsWith('Always allow ') ? ' · always' : ''
  return `${first[0].toUpperCase()}${first.slice(1)}${always}`
}

/**
 * The card's pane. `ctx` is the page's; `opts.step(id, how)` puts another item
 * in front (`how` is `push` for a press of ‹ › or Later, `replace` after an
 * answer), and `opts.answered(id)` says one was answered here.
 */
export function inboxCardOf(ctx, opts) {
  const node = el('main', { class: 'pane card-pane', attrs: { tabindex: '-1' } })
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to the Inbox',
    does: () => ctx.back(),
  })
  const title = el('h2', { text: 'Inbox' })
  const count = el('span', { class: 'sub card-count' })
  const prev = button('', { kind: 'bare card-step', icon: 'back', label: 'The one before' })
  const next = button('', { kind: 'bare card-step card-next', icon: 'back', label: 'The next one' })
  prev.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  into(head, back, title, count, into(el('div', { class: 'acts card-steps' }), prev, next))

  const scroll = el('div', { class: 'scroll', attrs: { tabindex: '0', role: 'region' } })
  scroll.setAttribute('aria-label', 'What waits on you')
  const col = el('div', { class: 'col card-col' })
  // What the last answer did, with the way to it: over the card, in the window's green.
  const did = el('p', { class: 'card-did', attrs: { role: 'status' } })
  const didWords = el('span')
  const undo = button('Undo', { kind: 'quiet card-undo', does: () => undoHeld() })
  into(did, didWords, undo)
  const card = el('article', { class: 'icard' })
  const top = el('div', { class: 'icard-top' })
  const from = el('p', { class: 'icard-from' })
  const project = el('span', { class: 'icard-pj' })
  const agent = el('b', { class: 'icard-agent' })
  const sep = el('span', { class: 'icard-sep', text: '›', attrs: { 'aria-hidden': 'true' } })
  into(from, project, sep, agent)
  const machine = el('span', { class: 'icard-machine' })
  into(top, from, machine)
  const kind = el('p', { class: 'icard-kind' })
  const glyph = el('span', { class: 'icard-glyph', attrs: { 'aria-hidden': 'true' } })
  const kindWords = el('span', { class: 'icard-said' })
  const waited = el('span', { class: 'icard-waited' })
  into(kind, glyph, kindWords, waited)
  const asked = el('p', { class: 'icard-asked' })
  const brief = foldable('icard-brief', MORE_FOLDS, ['More', 'Less'])
  const more = foldable('icard-more', MORE_FOLDS, ['More', 'Less'])
  const answers = el('ol', { class: 'icard-answers', attrs: { 'aria-label': 'Answers' } })
  // The same box as every other composer: the arrow inside it, and Enter sends at a keyboard.
  const own = el('div', { class: 'composer icard-own' })
  const box = el('textarea', {
    attrs: { rows: '1', maxlength: String(STEER_MOST), enterkeyhint: 'send' },
  })
  const send = button('', { kind: 'send', icon: 'send', label: 'Send', does: () => sendWords() })
  into(own, box, send)
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  const doors = el('div', { class: 'icard-doors', attrs: { role: 'group', 'aria-label': 'Or' } })
  const main = button('', { kind: 'main icard-main' })
  main.addEventListener('click', () => main.tadePress?.())
  const open = el('a', { class: 'btn icard-open', text: 'Open agent' })
  // Handing it to Tade is a door beside Later: it sends the item now and
  // opens the conversation, leaving any unsent composer words alone.
  const hand = button('Hand to Tade', { kind: 'icard-hand', does: () => handOver() })
  const later = button('Later', {
    does: () => (view?.row?.waiting?.later ? leave('back') : laterUp(!choosing)),
  })
  const link = linkButton(ctx, () => view?.row && view)
  into(doors, main, open, hand, later, link)
  // Later's choices, under its door while it is up: a press each, or its number.
  const whens = el('div', { class: 'icard-later', attrs: { role: 'group', 'aria-label': 'Later' } })
  for (const [n, one] of LATER_CHOICES.entries()) {
    const press = button(one.word, { does: () => leave(one.when) })
    press.prepend(
      el('span', { class: 'icard-n', text: String(n + 1), attrs: { 'aria-hidden': 'true' } }),
    )
    whens.append(press)
  }
  whens.hidden = true
  // What the keys are, once, at the foot (`keys.js`): drawn only where there is a keyboard.
  const foot = el('p', { class: 'icard-keys' })
  // The document it is about, over what it asks: its title and what it is, opened by a press anywhere on it.
  const doc = el('a', { class: 'icard-doc' })
  const docName = el('b', { class: 'icard-doc-name' })
  const docKind = el('span', { class: 'icard-doc-kind' })
  into(doc, icon('file'), into(el('span', { class: 'icard-doc-said' }), docName, docKind))
  into(doc, el('span', { class: 'icard-doc-go', text: 'Open' }), icon('chevron'))
  // What was handed over with it, drawn once their part is read (`inbox-files.js`).
  const files = el('section', { class: 'icard-files', attrs: { 'aria-label': 'Files with it' } })
  files.hidden = true
  let drawn = null
  let fetching = false
  // The rest of its thread: the same agent's other items, and Take all where
  // more than one has a recommendation (the window's `Y`).
  const thread = el('section', {
    class: 'icard-thread',
    attrs: { 'aria-label': 'Also from this agent' },
  })
  const threadHead = el('h3', { class: 'up-next-h' })
  const threadList = el('ul', { class: 'icard-thread-rows' })
  const takeAll = button('', { kind: 'icard-take-all', does: () => takeThread() })
  into(thread, threadHead, threadList, takeAll)
  into(card, top, kind, doc, asked, answers, own, came, brief.node, more.node, files, thread)
  into(card, doors, whens, foot)

  const nextPart = el('section', { class: 'up-next', attrs: { 'aria-label': 'Up next' } })
  const nextHead = el('h3', { class: 'up-next-h' })
  const nextList = el('ol', { class: 'up-next-rows' })
  into(nextPart, nextHead, nextList)
  into(col, did, card, nextPart)
  into(scroll, col)
  into(node, head, scroll)

  /** What is drawn: `{ row, queue, now, machine }`. */
  let view = null
  /** What is typed for each item, kept while the page is open. */
  const typed = new Map()
  let sending = false
  /** Item revisions already handed from this card, so a double press sends once. */
  const handed = new Set()
  /** Later's choices are up. */
  let choosing = false

  box.addEventListener('input', () => {
    const id = view?.row === null || view === null ? null : itemIdOf(view.row)
    if (id === null) return
    if (box.value === '') typed.delete(id)
    else typed.set(id, box.value)
    fit()
    quiet()
  })
  box.addEventListener('keydown', (event) => {
    // Enter sends where there is a shift to hold; on a phone it is a new line.
    const keyboard = globalThis.matchMedia?.('(pointer: fine)').matches === true
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !keyboard) return
    event.preventDefault()
    sendWords()
  })

  /** One line empty, growing with what is typed until it scrolls. */
  function fit() {
    box.style.height = ''
    if (box.value !== '') box.style.height = `${Math.min(box.scrollHeight, 180)}px`
  }

  /** Nothing to send: the arrow alone, quiet, as every other box draws it. */
  function quiet() {
    send.disabled = sending
    classOn(send, 'is-quiet', box.value.trim() === '')
  }

  function step(by) {
    if (view === null || view.row === null) return
    const at = view.queue.findIndex((row) => row.key === view.row.key)
    const to = view.queue[at + by]
    if (to === undefined || to.key === view.row.key) return
    opts.step(itemIdOf(to), 'push')
  }

  function laterUp(up) {
    choosing = up && view?.row !== null && laterOf(ctx, view.row) !== null
    draw()
  }

  /** Left for later by `when` (or brought back, `back`): said over the next card. */
  function leave(when) {
    const go = view?.row ? laterOf(ctx, view.row) : null
    if (go === null) return
    choosing = false
    const word = when === 'back' ? 'Back in your Inbox' : 'Left for later'
    void answer(() => go(when), word, false)
  }

  /** One answer pressed: said over the next card, which is in front once it is taken. */
  /**
   * The last answer: held until `UNDO_MS` is over (`timer`), then sent; once
   * sent, what the machine said was done, kept a while for Undo to hand to Tade.
   */
  let held = null

  /** The card's files, read with the first that has some; asked again on a later card if that failed. */
  async function filesIn() {
    if (fetching) return
    fetching = true
    try {
      const [made] = await Promise.all([
        import('./inbox-files.js'),
        sheetRead('docs-view-sheet', 'docs-view.css'),
        sheetRead('doc-page-sheet', 'doc-page.css'),
      ])
      drawn = made.inboxFilesOf(ctx, files, scroll)
      draw()
    } catch (err) {
      ctx.announce(`The files could not be drawn (${err?.message ?? err}).`)
      setTimeout(() => {
        fetching = false
      }, DONE_MS)
    }
  }

  /** Say the held answer over the card: what it is, and Undo while it can be. */
  function sayHeld() {
    if (held === null) {
      textIn(didWords, '')
      undo.hidden = true
      return
    }
    const where = `${held.row.project || held.row.from || 'Tade'} › ${agentOf(held.row)}`
    const bad = held.timer === null && !held.ok
    const words =
      held.timer !== null
        ? `${held.word} · sending`
        : bad
          ? `${held.word} · ${where}: ${held.said}`
          : doneSaid(held)
    textIn(didWords, words)
    // One line: where it was and all the machine said of it are its title. A refusal wraps, whole.
    if (bad) didWords.removeAttribute('title')
    else didWords.setAttribute('title', `${held.said || held.word} · ${where}`)
    classOn(did, 'is-bad', bad)
    undo.hidden = held.timer === null && (!held.ok || !handing())
    textIn(
      undo.querySelector('.btn-words') ?? undo,
      held.timer !== null ? 'Undo' : 'Undo with Tade',
    )
  }

  /** Send what is held now, and say what the machine did with it. */
  async function sendHeld() {
    const one = held
    if (one === null || one.timer === null) return
    clearTimeout(one.timer)
    one.timer = null
    sayHeld()
    const got = await one.go()
    one.ok = got.ok
    one.said = got.said ?? ''
    if (held === one) {
      sayHeld()
      one.timer = null
      setTimeout(() => {
        if (held === one) {
          held = null
          sayHeld()
          ctx.paint?.()
        }
      }, DONE_MS)
    }
    // Refused: the item is still there, and comes back into the card's turn.
    if (!got.ok) for (const each of one.rows) opts.unanswered?.(itemIdOf(each))
  }

  /**
   * Undo: one still held is never sent, and in front again; one sent is
   * handed to Tade with what was answered, to undo what it can.
   */
  function undoHeld() {
    const one = held
    if (one === null) return
    held = null
    // Taken back, sent or not: the item is in every count again at once.
    for (const each of one.rows) opts.unanswered?.(itemIdOf(each))
    if (one.timer !== null) {
      clearTimeout(one.timer)
      sayHeld()
      opts.step(itemIdOf(one.row), 'replace')
      draw()
      return
    }
    sayHeld()
    const asked = askedOf(one.row).replace(/\s+/g, ' ').trim()
    draftToTade(
      `I changed my mind about ${one.row.project || one.row.from || 'Tade'} › ${agentOf(one.row)}${asked ? ` (“${asked}”)` : ''}: I answered “${one.word}”. Undo what you can, and `,
      [],
      one.row.project,
    )
  }

  /**
   * One answer pressed: held for `UNDO_MS` over the next card, which is in
   * front at once. Later (`hold` false) goes at once: it has its own way back.
   */
  async function answer(go, word, hold = true, rows = null) {
    if (sending || view === null || view.row === null) return
    const row = view.row
    if (!hold) return answerNow(row, go)
    // A second answer sends the first: two are never held at once.
    await sendHeld()
    const all = rows ?? [row]
    held = { row, rows: all, word, go, ok: true, said: '', timer: null }
    // The thread's others are out of the card's turn with it (`skip`), back with Undo.
    for (const one of all) if (one !== row) opts.skip?.(itemIdOf(one))
    held.timer = setTimeout(() => void sendHeld(), UNDO_MS)
    typed.delete(itemIdOf(row))
    box.value = ''
    fit()
    say('', true)
    sayHeld()
    opts.answered(itemIdOf(row))
    draw()
  }

  /**
   * The thread's recommendations, each its item's own recommended press
   * (`cardActsOf`'s main answer): never an approval, and none where only one
   * item has one — that is `y`.
   */
  function threadTakes() {
    if (view === null || view.row === null) return []
    const takes = threadIn(view.queue, view.row).flatMap((row) => {
      if (row.task?.approval || row.waiting?.recommended === null) return []
      const main = cardActsOf(ctx, row).answers.find((one) => one.main)
      return main === undefined ? [] : [{ row, ...main }]
    })
    return takes.length > 1 ? takes : []
  }

  /** Take all: one answer held for them all, Undo taking every one back. */
  async function takeThread() {
    const takes = threadTakes()
    if (takes.length === 0 || sending || view === null || view.row === null) return
    const go = async () => {
      const got = await Promise.all(takes.map((one) => one.go()))
      const bad = got.find((one) => !one.ok)
      return bad ?? { ok: true, said: `${takes.length} answered` }
    }
    await answer(
      go,
      takes.map((one) => one.word).join(' · '),
      true,
      takes.map((one) => one.row),
    )
  }

  /** What Later does: sent now, and said over the next card once it is taken. */
  async function answerNow(row, go) {
    sending = true
    say('Sending…', true)
    draw()
    const got = await go()
    sending = false
    if (got.ok) {
      say('', true)
      opts.answered(itemIdOf(row))
    } else say(got.said, false)
    draw()
  }

  // A page closed inside the hold sends what was pressed, as far as the browser lets it.
  globalThis.addEventListener?.('pagehide', () => void sendHeld())

  function sendWords() {
    const words = view?.acts?.words ?? null
    const said = box.value.trim()
    if (sending || words === null || said === '') return
    void answer(() => words.go(said), 'Answered')
  }

  function handOver() {
    if (view === null || view.row === null) return
    const key = view.row.waiting?.key ?? null
    if (key === null) {
      say('That item has no Inbox key to hand to Tade.', false)
      return
    }
    const rev = view.row.waiting?.rev ?? ''
    const claim = `${view.row.project ?? ''}\u0000${key}\u0000${rev}`
    if (handed.has(claim)) return
    const got = handTo(handDraft(view.row), view.row.project, [key], true)
    if (got.ok) handed.add(claim)
    say(got.said, got.ok)
  }

  function say(words, ok) {
    textIn(came, words)
    classOn(came, 'is-bad', !ok)
  }

  function draw() {
    if (view === null) return
    const { row, queue, now } = view
    card.hidden = row === null
    nextPart.hidden = row === null
    const at = row === null ? -1 : queue.findIndex((one) => one.key === row.key)
    textIn(count, row === null ? '' : `${at + 1} of ${queue.length}`)
    prev.disabled = at <= 0
    next.disabled = at === -1 || at >= queue.length - 1
    if (row === null) return
    textIn(project, row.project || row.from || 'Tade')
    textIn(agent, agentOf(row))
    // One Tade itself put, about no project: its name once.
    agent.hidden = agent.textContent === project.textContent
    sep.hidden = agent.hidden
    // Another machine's item says which; this machine's says its name.
    const on = row.machine ?? view.machine
    textIn(machine, on)
    machine.hidden = on === ''
    const is = kindOf(row)
    textIn(glyph, is.glyph)
    const want = `icard-kind t-${is.tone}`
    if (kind.className !== want) kind.className = want
    textIn(kindWords, is.said)
    const ago = agoSaid(row.at, now)
    textIn(waited, ago === '' ? '' : ago === 'now' ? ' · just now' : ` · waiting ${ago}`)
    const words = askedOf(row)
    textIn(asked, words)
    asked.hidden = words === ''
    classOn(asked, 'is-command', Boolean(row.task?.approval))
    const read = briefOf(row)
    brief.say(read)
    brief.node.hidden = read === ''
    // What a reader wrote is what is answered: over the answers, and whole.
    if (row.kind === 'guest') {
      if (asked.nextSibling !== brief.node) asked.after(brief.node)
      brief.whole()
    } else if (came.nextSibling !== brief.node) came.after(brief.node)
    const rest = moreOf(row)
    more.say(rest)
    more.node.hidden = rest === ''
    const acts = view.acts
    keyed(
      answers,
      acts.answers.map((one, n) => ({ ...one, n })),
      (one) => `${one.n}:${one.word}:${(one.sets ?? []).map((each) => each.says).join('|')}`,
      () => {
        const item = el('li')
        const press = el('button', { class: 'btn icard-answer', attrs: { type: 'button' } })
        into(press, el('span', { class: 'icard-n', attrs: { 'aria-hidden': 'true' } }))
        into(press, el('span', { class: 'icard-word' }), el('span', { class: 'icard-star' }))
        press.addEventListener('click', () => press.tadePress?.())
        return into(item, press)
      },
      (item, one) => {
        // What pressing it changes, plainly, under it: the setting, was → now, what it reaches.
        const sets = one.sets ?? []
        let list = item.querySelector('.icard-sets')
        if (sets.length === 0) list?.remove()
        else {
          if (list === null) {
            list = el('ul', { class: 'icard-sets', attrs: { 'aria-label': 'What this changes' } })
            item.append(list)
          }
          list.replaceChildren(
            ...sets.map((each) => {
              const line = el('li')
              textIn(
                line,
                each.reach === '' ? `sets ${each.says}` : `sets ${each.says} — ${each.reach}`,
              )
              return line
            }),
          )
        }
        const press = item.firstChild
        press.tadePress = () => void answer(one.go, one.word)
        press.disabled = sending
        classOn(press, 'main', one.main)
        textIn(press.children[0], String(one.n + 1))
        textIn(press.children[1], one.word)
        textIn(press.children[2], one.main && acts.answers.length > 1 ? '★ recommended' : '')
      },
    )
    // Short answers sit side by side; a long one has a row of its own.
    classOn(
      answers,
      'is-short',
      acts.answers.every((one) => one.word.length <= 18 && !one.sets),
    )
    answers.hidden = acts.answers.length === 0
    own.hidden = acts.words === null
    if (acts.words !== null) {
      box.setAttribute('aria-label', acts.words.word)
      box.setAttribute('placeholder', acts.words.word)
      const kept = typed.get(itemIdOf(row)) ?? ''
      if (box.value !== kept && document.activeElement !== box) {
        box.value = kept
        fit()
      }
    }
    quiet()
    main.hidden = acts.main === null
    if (acts.main !== null) {
      textIn(main.querySelector('.btn-words'), acts.main.word)
      main.tadePress = acts.main.does
    }
    // The way to the item itself: an agent, a request, a document, its checks.
    textIn(open, acts.openWord)
    classOn(open, 'main', acts.opens)
    open.hidden = acts.open === null
    if (acts.open !== null && open.getAttribute('href') !== acts.open)
      open.setAttribute('href', acts.open)
    // Left for later already: its one press brings it back now.
    const away = Boolean(row.waiting?.later)
    const leaves = laterOf(ctx, row) !== null
    textIn(later.querySelector('.btn-words') ?? later, away ? 'Bring it back now' : 'Later')
    later.hidden = !leaves
    classOn(later, 'main', choosing)
    whens.hidden = !choosing || away
    hand.hidden = !handing() || away
    foot.hidden = globalThis.matchMedia?.('(pointer: fine)').matches !== true
    textIn(foot, keysSaid(acts, row, leaves, choosing, threadTakes().length))
    // The document it is, or is about, and what came with it, which says itself whether there is any.
    const about = aboutOf(row)
    if (about === null || drawn === null) files.hidden = true
    doc.hidden = about === null
    if (about !== null) {
      const id = itemIdOf(row)
      const is = docSaid(row, about)
      textIn(docName, is.name)
      textIn(docKind, is.kind)
      doc.setAttribute('aria-label', `Open ${is.name}, ${is.kind}`)
      const href = pathOf({ ...HOME, item: id, task: docIdOf(about.task, about.name) })
      if (doc.getAttribute('href') !== href) doc.setAttribute('href', href)
      const of = { task: about.task, name: about.name }
      if (drawn !== null) drawn.update(of, id)
      else void filesIn()
    }

    // The thread: the same agent's other items, each a link to its card.
    const others = threadIn(queue, row).slice(1)
    thread.hidden = others.length === 0
    textIn(threadHead, `Also from this agent · ${others.length}`)
    keyed(
      threadList,
      others,
      (one) => one.key,
      () => into(el('li'), el('a', { class: 'up-row' })),
      (item, one) => {
        const link = item.firstChild
        const star = one.waiting?.recommended
        const main = star === null || star === undefined ? null : one.waiting.options?.[star]
        textIn(
          link,
          `${kindOf(one).glyph} ${askedOf(one).replace(/\s+/g, ' ')}${main ? ` · ★ ${main}` : ''}`,
        )
        const href = pathOf({ ...HOME, item: itemIdOf(one) })
        if (link.getAttribute('href') !== href) link.setAttribute('href', href)
      },
    )
    const takes = threadTakes()
    takeAll.hidden = takes.length === 0
    textIn(
      takeAll.querySelector('.btn-words') ?? takeAll,
      `Take Tade’s ${takes.length} recommendations`,
    )
    takeAll.disabled = sending

    const ahead = upNextOf(queue, itemIdOf(row), UP_NEXT)
    textIn(nextHead, ahead.all === 0 ? 'Nothing after this one' : `Up next · ${ahead.all}`)
    keyed(
      nextList,
      ahead.rows,
      (one) => one.key,
      () => {
        const item = el('li')
        const link = el('a', { class: 'up-row' })
        into(link, el('span', { class: 'up-glyph', attrs: { 'aria-hidden': 'true' } }), el('b'))
        into(link, el('span', { class: 'up-t' }), el('span', { class: 'up-pj' }))
        into(link, el('span', { class: 'up-s' }))
        return into(item, link)
      },
      (item, one) => {
        const link = item.firstChild
        const [glyph, name, time, where, said] = link.children
        const it = kindOf(one)
        textIn(glyph, it.glyph)
        const tone = `up-glyph t-${it.tone}`
        if (glyph.className !== tone) glyph.className = tone
        textIn(name, agentOf(one))
        textIn(time, agoSaid(one.at, now))
        const at = one.machine ?? view.machine
        textIn(where, at === '' ? one.project : `${one.project} · ${at}`)
        textIn(said, askedOf(one).replace(/\s+/g, ' '))
        const href = pathOf({ ...HOME, item: itemIdOf(one) })
        if (link.getAttribute('href') !== href) link.setAttribute('href', href)
      },
    )
  }

  let shown = null
  return {
    node,
    /** `{ row, queue, now, machine }`: the item in front, the ones it steps through, and this machine's name. */
    update(next) {
      topHeading(title, next.alone)
      const other = next.row?.key !== shown
      shown = next.row?.key ?? null
      view = { ...next, acts: next.row === null ? null : cardActsOf(ctx, next.row) }
      if (other) {
        choosing = false
        brief.shut()
        more.shut()
        say('', true)
        box.value = next.row === null ? '' : (typed.get(itemIdOf(next.row)) ?? '')
        fit()
        scroll.scrollTop = 0
      }
      draw()
    },
    /** What the last answer did is said only over the card that came after it; one still held is sent. */
    forget() {
      if (held?.timer !== null && held !== null) void sendHeld()
      held = null
      sayHeld()
    },
    /** Whether an answer is held or was just sent, its line over the card still saying so. */
    holding: () => held !== null,
    /** `Y`: every recommendation the thread lists, as one held answer. */
    takeAll: () => void takeThread(),
    /** `u`: the answer still held taken back, or the one sent handed to Tade to undo. */
    undo: () => undoHeld(),
    /** The keys: 1…9 answer, or with Later up a choice; r types. */
    pick(n) {
      if (choosing) {
        const one = LATER_CHOICES[n]
        if (one !== undefined) leave(one.when)
        return
      }
      const one = view?.acts?.answers[n]
      if (one !== undefined && !sending) void answer(one.go, one.word)
    },
    /** `y`: Tade's recommendation, where it recommends one. */
    recommended() {
      const one = view?.acts?.answers.find((each) => each.main)
      if (one !== undefined && !sending && view.acts.answers.length > 1)
        void answer(one.go, one.word)
    },
    /** `l`: Later's choices up, or away; on a Later item, back now. */
    later() {
      if (view?.row?.waiting?.later) leave('back')
      else laterUp(!choosing)
    },
    /** Escape with Later's choices up puts them away; true where it did. */
    away() {
      if (!choosing) return false
      laterUp(false)
      return true
    },
    /** `m`: what was written with it, unfolded or folded again. */
    more() {
      for (const one of [brief, more]) if (!one.node.hidden) one.turn()
    },
    /** `t`: the line to Tade with this one on it. */
    hand: () => handOver(),
    /** `o`: the document it is about, else its agent. */
    open() {
      const on = view?.row ? aboutOf(view.row) : null
      const href = on === null ? (view?.acts?.open ?? null) : doc.getAttribute('href')
      if (href !== null) ctx.go(placeOfHref(href), 'push')
    },
    step,
    type: () => box.focus(),
    /** What is asked and its answers, for a file opened from here: the same presses, the same words. */
    answering() {
      if (view === null || view.row === null) return null
      const { row, acts } = view
      const id = itemIdOf(row)
      return {
        id,
        said: kindOf(row).said,
        asked: askedOf(row),
        sending,
        // One that changes settings is pressed where what it changes is said.
        answers: acts.answers
          .filter((one) => !one.sets?.length)
          .map((one) => ({ ...one, go: () => void answer(one.go, one.word) })),
        words:
          acts.words === null
            ? null
            : {
                word: acts.words.word,
                typed: typed.get(id) ?? '',
                type(said) {
                  if (said === '') typed.delete(id)
                  else typed.set(id, said)
                },
                go() {
                  const said = (typed.get(id) ?? '').trim()
                  if (said !== '') void answer(() => acts.words.go(said), 'Answered')
                },
              },
      }
    },
  }
}

/** Where an address on this page goes, as a place. */
function placeOfHref(href) {
  return placeOf(new URL(href, location.href).search)
}

/**
 * The card's keys, once, at its foot: what each does for this item, as the
 * window's card says them (`footKeys`).
 */
export function keysSaid(acts, row, leaves, choosing, takes = 0) {
  if (choosing) return `1–${LATER_CHOICES.length} leave it until then · l or esc keep it`
  if (row.waiting?.later) return 'l bring it back · j/k next'
  const n = acts.answers.length
  const parts = []
  if (n > 0) parts.push(n === 1 ? '1 pick' : `1–${Math.min(9, n)} pick`)
  if (n > 1 && acts.answers.some((one) => one.main)) parts.push('y recommended')
  if (takes > 1) parts.push(`Y all ${takes}`)
  parts.push('j/k next')
  if (leaves) parts.push('l later')
  if (handing()) parts.push('t hand to Tade')
  if (briefOf(row).length > MORE_FOLDS || moreOf(row).length > MORE_FOLDS) parts.push('m more')
  if (acts.open !== null || aboutOf(row) !== null) parts.push('o open')
  if (acts.words !== null) parts.push('r answer in words')
  parts.push('u undo')
  return parts.join(' · ')
}
