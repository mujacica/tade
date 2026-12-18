// The Inbox's card: one item in front, at a width somebody can read, answered
// in turn — the design chosen for the window's Inbox (`view/decisions.ts`) and
// drawn the same way here. Where it came from first (`project › agent`, its
// kind and how long it has waited, `n of m` with ‹ ›), what it asks whole,
// its answers numbered and a row apart with the recommended one in amber, the
// doors (Open, Later) a quieter group under them, and handing it to Tade a
// line at the foot — never one of the answers. After an answer the next item
// is in front at once, with a line saying what was done; Up next is what comes
// after it.
//
// What is pure about it is `inbox.js` (`cardQueue`, `cardIn`, `nextOf`,
// `upNextOf`, `kindOf`), and every press is `cardActsOf`'s, which asks the
// same standing a row's press does (`inbox-press.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { draftToTade, handing } from './hand.js'
import { agentOf, askedOf, deadlineOf, deadlineSaid, itemIdOf, kindOf, upNextOf } from './inbox.js'
import { cardActsOf, handDraft } from './inbox-press.js'
import { button } from './make.js'
import { HOME, pathOf } from './place.js'
import { agoSaid, STEER_MOST } from './words.js'

/** How many come after the one in front, shown under it. */
const UP_NEXT = 3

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
  const card = el('article', { class: 'icard' })
  const top = el('div', { class: 'icard-top' })
  const from = el('p', { class: 'icard-from' })
  const project = el('span', { class: 'icard-pj' })
  const agent = el('b', { class: 'icard-agent' })
  into(
    from,
    project,
    el('span', { class: 'icard-sep', text: '›', attrs: { 'aria-hidden': 'true' } }),
    agent,
  )
  const machine = el('span', { class: 'icard-machine' })
  into(top, from, machine)
  const kind = el('p', { class: 'icard-kind' })
  const glyph = el('span', { class: 'icard-glyph', attrs: { 'aria-hidden': 'true' } })
  const kindWords = el('span', { class: 'icard-said' })
  const waited = el('span', { class: 'icard-waited' })
  into(kind, glyph, kindWords, waited)
  const asked = el('p', { class: 'icard-asked' })
  const deadline = el('p', { class: 'icard-deadline' })
  const answers = el('ol', { class: 'icard-answers', attrs: { 'aria-label': 'Answers' } })
  const own = el('div', { class: 'icard-own' })
  const box = el('textarea', { attrs: { rows: '2', maxlength: String(STEER_MOST) } })
  const send = button('Send', { kind: 'main', does: () => void sendWords() })
  into(own, box, into(el('div', { class: 'icard-own-acts' }), send))
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  const doors = el('div', { class: 'icard-doors', attrs: { role: 'group', 'aria-label': 'Or' } })
  const main = button('', { kind: 'main icard-main' })
  main.addEventListener('click', () => main.tadePress?.())
  const open = el('a', { class: 'btn icard-open', text: 'Open agent' })
  const later = button('Later', { does: () => step(1, true) })
  into(doors, main, open, later)
  const foot = el('div', { class: 'icard-foot' })
  const handWords = el('span', { class: 'icard-else', text: 'Something else?' })
  const hand = button('Hand to Tade', { kind: 'bare icard-hand', does: () => handOver() })
  into(foot, handWords, hand)
  into(card, top, kind, asked, deadline, answers, own, came, doors, foot)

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

  box.addEventListener('input', () => {
    const id = view?.row === null || view === null ? null : itemIdOf(view.row)
    if (id === null) return
    if (box.value === '') typed.delete(id)
    else typed.set(id, box.value)
    send.disabled = sending || box.value.trim() === ''
  })

  function step(by, later = false) {
    if (view === null || view.row === null) return
    const at = view.queue.findIndex((row) => row.key === view.row.key)
    const to = view.queue[at + by] ?? (later ? view.queue[0] : undefined)
    if (to === undefined || to.key === view.row.key) return
    opts.step(itemIdOf(to), 'push')
  }

  /** One answer pressed: said over the next card, which is in front once it is taken. */
  async function answer(go, word) {
    if (sending || view === null || view.row === null) return
    const row = view.row
    sending = true
    say('Sending…', true)
    draw()
    const got = await go()
    sending = false
    if (got.ok) {
      typed.delete(itemIdOf(row))
      box.value = ''
      say('', true)
      textIn(did, `${word} · ${row.project || 'Tade'} › ${agentOf(row)}`)
      opts.answered(itemIdOf(row))
    } else say(got.said, false)
    draw()
  }

  function sendWords() {
    const words = view?.acts?.words ?? null
    const said = box.value.trim()
    if (words === null || said === '') return
    void answer(() => words.go(said), 'Answered')
  }

  function handOver() {
    if (view === null || view.row === null) return
    draftToTade(handDraft(view.row))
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
    textIn(project, row.project || 'Tade')
    textIn(agent, agentOf(row))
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
    const due = deadlineOf(row, now)
    textIn(deadline, deadlineSaid(due))
    deadline.hidden = due === null
    const acts = view.acts
    keyed(
      answers,
      acts.answers.map((one, n) => ({ ...one, n })),
      (one) => `${one.n}:${one.word}`,
      () => {
        const item = el('li')
        const press = el('button', { class: 'btn icard-answer', attrs: { type: 'button' } })
        into(press, el('span', { class: 'icard-n', attrs: { 'aria-hidden': 'true' } }))
        into(press, el('span', { class: 'icard-word' }), el('span', { class: 'icard-star' }))
        press.addEventListener('click', () => press.tadePress?.())
        return into(item, press)
      },
      (item, one) => {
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
      acts.answers.every((one) => one.word.length <= 18),
    )
    answers.hidden = acts.answers.length === 0
    own.hidden = acts.words === null
    if (acts.words !== null) {
      box.setAttribute('aria-label', acts.words.word)
      box.setAttribute('placeholder', acts.words.word)
      const kept = typed.get(itemIdOf(row)) ?? ''
      if (box.value !== kept && document.activeElement !== box) box.value = kept
    }
    send.disabled = sending || box.value.trim() === ''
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
    later.hidden = queue.length < 2
    foot.hidden = !handing()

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
      const other = next.row?.key !== shown
      shown = next.row?.key ?? null
      view = { ...next, acts: next.row === null ? null : cardActsOf(ctx, next.row, next.now) }
      if (other) {
        say('', true)
        box.value = next.row === null ? '' : (typed.get(itemIdOf(next.row)) ?? '')
        scroll.scrollTop = 0
      }
      draw()
    },
    /** What the last answer did is said only over the card that came after it. */
    forget() {
      textIn(did, '')
    },
    /** The keys: 1…9 answer, r types. */
    pick(n) {
      const one = view?.acts?.answers[n]
      if (one !== undefined && !sending) void answer(one.go, one.word)
    },
    type: () => box.focus(),
  }
}
