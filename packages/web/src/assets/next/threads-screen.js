// The Threads place, read when first opened, laid out as Slack's (Amir, 28 Dec:
// "As mobile it should have design like slack"): a channel list, a channel as a
// stream of messages with "N replies" under each, and one thread. Three columns
// on a desk; on a phone one at a time, named in the one head above.
//
// **A question is drawn once**, answered by the Inbox card's own press
// (`cardActsOf`), so one act settles both. What is open is read again at most
// once a beat: status is a query, never a memory this page keeps.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { deliver, press, standing } from './acts.js'
import { askInTime, readSaid } from './in-time.js'
import { cardActsOf } from './inbox-press.js'
import { button, sureButton } from './make.js'
import { HOME, pathOf } from './place.js'
import { filesIn } from './talk-row.js'
import {
  automationRows,
  cardRow,
  dayOf,
  headOf,
  messagesOf,
  pressesOf,
  railOf,
  rowsOf,
  smallCount,
  threadsPath,
  yoursOf,
} from './threads.js'
import { triggerOn } from './trigger.js'

/** How often what is open is read again while it is on the screen. */
const AGAIN_MS = 4_000
/** The Threads row's own place: every channel's threads you are in, never a channel's key. */
const YOURS = 'yours'
/** How many channels the Threads row reads, those with something unread first. */
const YOURS_MOST = 8
const narrowNow = () => globalThis.matchMedia?.('(max-width: 720px)').matches === true

const at = (place, part) => pathOf({ ...HOME, view: 'threads', ...part, machine: place.machine })

/** A link whose address is written only when it changed. */
const hrefIn = (link, href) => link.getAttribute('href') !== href && link.setAttribute('href', href)

/** What a column says with nothing in it: a mark, why, and the one thing to do there. */
function emptyOf(glyph, act, does) {
  const head = el('b')
  const node = into(
    el('div', { class: 'th-none' }),
    el('span', { class: 'th-g', text: glyph }),
    head,
  )
  if (does) into(node, button(act, { does }))
  return {
    node,
    say(on, said) {
      node.hidden = !on
      textIn(head, said)
    },
  }
}

/** Enter sends, as a conversation's box does; Shift+Enter is a new line. A list open over it goes first. */
function enterSends(box, send, list = null) {
  box.addEventListener('keydown', (event) => {
    if (list?.key(event)) return
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void send()
    }
  })
}

export function threadsScreen(ctx, shell) {
  if (document.querySelector('.threads-sheet') === null) {
    const attrs = { rel: 'stylesheet', href: '/assets/next/threads.css' }
    const sheet = el('link', { class: 'threads-sheet', attrs })
    // Drawn again once it is laid out, so a stream opens at its newest message.
    sheet.addEventListener('load', () => ctx.paint())
    into(document.head, sheet)
  }
  const part = (tag, klass, label) => el(tag, { class: klass, attrs: { 'aria-label': label } })
  const grid = el('div', { class: 'th-grid' })
  const rail = part('nav', 'th-rail', 'Channels')
  const list = part('section', 'th-list', 'Threads')
  const talk = part('section', 'th-talk', 'Thread')
  into(grid, rail, list, talk)
  shell.scroll.replaceWith(grid)

  // The rail: New thread and New channel, Threads, then the pins and channels.
  const top = el('a', { class: 'th-all' })
  into(top, el('span', { class: 'th-g', text: '≡' }), el('span', { text: 'Threads' }))
  into(top, el('span', { class: 'th-n' }))
  const newThread = button('New thread', { kind: 'main', icon: 'edit' })
  const newChannel = button('', { icon: 'hash', label: 'New channel' })
  const making = el('form', { class: 'th-make' })
  const name = el('input', { attrs: { 'aria-label': 'Name' } })
  // A thread's first line and whether an agent starts on it (THREADS-FLOW §6).
  const first = el('textarea', { attrs: { rows: '2', 'aria-label': 'First line' } })
  first.setAttribute('placeholder', 'First line')
  const agent = el('input', { attrs: { type: 'checkbox' } })
  const withAgent = into(
    el('label', { class: 'th-agent' }),
    agent,
    el('span', { text: 'with an agent' }),
  )
  const makeSend = button('Start', { kind: 'main' })
  makeSend.setAttribute('type', 'submit')
  // Where it goes: a chip per channel, the open one picked, or a new one.
  const where = el('div', { class: 'th-where' })
  let goes = ''
  making.append(name, where, first, withAgent)
  making.hidden = true
  const cancel = button('Cancel', { kind: 'quiet' })
  cancel.addEventListener('click', () => {
    making.hidden = true
  })
  making.append(into(el('div', { class: 'th-make-go' }), cancel, makeSend))
  const pinnedHead = el('h3', { text: 'Pinned' })
  const pinned = el('ul')
  const channels = el('ul')
  const news = into(el('div', { class: 'th-new' }), newThread, newChannel)
  const addChannel = button('Add channel', {
    kind: 'bare th-add',
    does: () => openMaking('channel'),
  })
  into(rail, news, making, top, pinnedHead, pinned, el('h3', { text: 'Channels' }), channels)
  into(rail, addChannel)
  /** What the box makes: a thread in the open channel, or a channel. */
  let makes = 'thread'
  const openMaking = (what) => {
    makes = what
    // On a phone in a channel the rail is not drawn: the box opens over the stream.
    if (narrowNow() && grid.dataset.depth !== 'rail') details.before(making)
    else news.after(making)
    making.hidden = false
    name.value = ''
    name.setAttribute('placeholder', what === 'thread' ? 'Title' : 'Channel name')
    first.value = ''
    agent.checked = false
    first.hidden = withAgent.hidden = where.hidden = what !== 'thread'
    textIn(makeSend, what === 'thread' ? 'Start' : 'Make')
    goes = shownOpen
    pickWhere()
    name.focus()
  }
  function pickWhere() {
    const chips = [...railOf(held.places.body).channels, { key: '', name: '＋ new channel' }]
    keyed(
      where,
      chips,
      (one) => one.key,
      (one) =>
        button('', {
          kind: 'chip',
          does: () => {
            if (one.key === '') return openMaking('channel')
            goes = one.key
            pickWhere()
          },
        }),
      (chip, one) => {
        textIn(chip.lastChild, one.key ? `#${one.name}` : one.name)
        classOn(chip, 'on', one.key === goes)
      },
    )
  }
  newThread.addEventListener('click', () => openMaking('thread'))
  newChannel.addEventListener('click', () => openMaking('channel'))
  making.addEventListener('submit', async (event) => {
    event.preventDefault()
    const words = name.value.trim()
    if (words === '') return
    if (makes === 'thread') {
      making.hidden = await start(goes || shownOpen, words, first.value.trim(), agent.checked)
      return
    }
    const fresh = { machine: 'here', was: 'new', key: keyOf(), rev: ctx.revOf() }
    const body = { change: 'make', channel: '', name: words.replace(/^#/, '') }
    const came = await deliver(ctx, 'channel', { ...fresh, ...body })
    ctx.announce(came.said)
    making.hidden = came.ok
    held.places.at = 0
    ctx.paint()
  })
  /** A thread begun in a channel, its agent told its first line where asked; then opened. */
  async function start(channel, title, said, hireOne) {
    const fresh = { machine: 'here', was: 'new', key: keyOf(), rev: ctx.revOf() }
    const body = { change: 'start', thread: '', channel, title, text: said }
    const came = await deliver(ctx, 'thread', { ...fresh, ...body })
    const started = came.ok && came.rev?.startsWith('topic:')
    const hired = started && hireOne ? await hire(came.rev, said || title) : null
    ctx.announce(hired === null ? came.said : `${came.said}. ${hired}`)
    held.places.at = held.threads.at = 0
    if (started) ctx.go({ ...ctx.place(), of: channel, at: came.rev })
    ctx.paint()
    return came.ok
  }
  /** A new topic's own agent, told its first line, against the topic as read now. */
  async function hire(thread, said) {
    const read = await askInTime(ctx.ask, threadsPath('thread', { thread }))
    const was = read.status === 200 ? read.body?.thread?.rev : undefined
    if (typeof was !== 'string') return `Its agent was not started: ${readSaid(read, ctx.sentence)}`
    const fresh = { machine: 'here', was, key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, 'threadagent', { ...fresh, change: 'start', thread, said })
    return came.said
  }

  // A channel, as Slack's: a slim head, its stream of messages, and the box that begins a thread.
  const listName = el('h3')
  const listSub = el('p', { class: 'quiet' })
  // Its details — its Automations — behind one press, never tabs. No project filter: threads
  // are every project's, whichever is chosen (Amir, 28 Dec).
  const infoOf = () =>
    button('', { kind: 'bare th-i', icon: 'more', label: 'Details', does: () => toggleInfo() })
  const info = infoOf()
  const headInfo = infoOf()
  const compose = button('', {
    kind: 'bare th-i th-compose',
    icon: 'edit',
    label: 'New thread',
    does: () => openMaking('thread'),
  })
  shell.acts?.append(compose, headInfo)
  const toggleInfo = () => {
    grid.dataset.info = String(grid.dataset.info !== 'true')
    ctx.paint()
  }
  const autoHead = el('h4')
  const autoRows = el('ul', { class: 'th-rows' })
  const details = into(el('div', { class: 'th-info' }), autoHead, autoRows)
  const rows = el('ol', { class: 'th-stream', attrs: { 'aria-live': 'polite' } })
  const listSaid = el('p', { class: 'quiet th-said' })
  const listNone = emptyOf('#', 'Start one', () => openMaking('thread'))
  const listHead = into(el('div', { class: 'th-hd' }), listName, listSub)
  const chanBox = el('form', { class: 'th-box' })
  const chanWords = el('textarea', { attrs: { rows: '1', 'aria-label': 'Begin a thread here' } })
  const chanSend = button('', { kind: 'main', icon: 'send', label: 'Send' })
  chanSend.setAttribute('type', 'submit')
  into(chanBox, into(el('div', { class: 'th-field' }), chanWords, chanSend))
  const begin = async () => {
    const said = chanWords.value.trim()
    if (said === '' || shownOpen === '') return
    chanSend.disabled = true
    const title = Array.from(said.split('\n')[0]).slice(0, 300).join('')
    if (await start(shownOpen, title, said, false)) chanWords.value = ''
    chanSend.disabled = false
  }
  chanBox.addEventListener('submit', (event) => {
    event.preventDefault()
    void begin()
  })
  enterSends(chanWords, begin)
  into(list, into(el('header'), listHead, info), details, rows, listNone.node, listSaid, chanBox)
  let streamEnd = true
  rows.addEventListener('scroll', () => {
    streamEnd = rows.scrollHeight - rows.scrollTop - rows.clientHeight < 40
  })

  // The open thread: its head, Pin and Mute, its conversation and its box.
  const talkTitle = el('h3')
  const chips = el('span', { class: 'th-chips' })
  const talkSub = el('p', { class: 'quiet' })
  const pin = button('Pin', { kind: 'bare' })
  const mute = button('Mute', { kind: 'bare' })
  pin.addEventListener('click', () => toggle(pin, 'pin'))
  mute.addEventListener('click', () => toggle(mute, 'mute'))
  const linking = el('div', { class: 'th-where' })
  const link = button('Link…', { kind: 'bare', does: () => (linking.hidden = !linking.hidden) })
  const open = el('a', { class: 'btn bare', text: 'Open agent' })
  const stop = sureButton('Stop', () => void stopIt(), { kind: 'bare' })
  const talkHead = into(el('div', { class: 'th-hd' }), into(el('div'), talkTitle, chips), talkSub)
  const talkActs = into(el('div', { class: 'th-acts' }), pin, mute, link, open, stop, linking)
  const lines = el('ol', { class: 'th-lines', attrs: { 'aria-live': 'polite' } })
  const talkSaid = el('p', { class: 'quiet th-said' })
  const box = el('form', { class: 'th-box' })
  const words = el('textarea', { attrs: { rows: '1', 'aria-label': 'Reply in this thread' } })
  const send = button('', { kind: 'main', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  const boxSaid = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const replyField = into(el('div', { class: 'th-field' }), words, send)
  into(box, replyField, boxSaid)
  // What whoever the reply goes to can be asked for by name, listed on a slash: the thread's
  // agent's skills where it has one, its orchestrator's otherwise (`/api/thread/skills`).
  const slash = triggerOn(words, {
    opens: /^\s*\//,
    sources: (made) => [
      made.slashOf(ctx, () => `/api/thread/skills?thread=${encodeURIComponent(ctx.place().at)}`),
    ],
    over: replyField,
    put: (said) => {
      words.value = said
    },
    failed: (why) => textIn(boxSaid, why),
  })
  words.addEventListener('input', (event) => slash.typed(event))
  const talkNone = emptyOf('?')
  into(talk, into(el('header'), talkHead, talkActs), lines, talkNone.node, talkSaid, box)

  /** What was read, the path it was read by, when, and why there is nothing. */
  const held = {}
  for (const kind of ['places', 'threads', 'thread'])
    held[kind] = { body: null, path: '', at: 0, why: '', reading: false }
  held.yours = { lists: new Map(), at: 0, reading: false }
  let view = null
  /** The channel drawn now, where a new thread goes. */
  let shownOpen = ''
  /** The key unanswered words went with, so the same words again are one act. */
  let unheard = null
  /** Threads said seen at their newest line: a look is written once. */
  const seen = new Set()
  let atEnd = true
  lines.addEventListener('scroll', () => {
    atEnd = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40
  })

  /** A thread's own press — pin, mute, seen — against its `rev` as drawn. */
  async function act(thread, change, channel = '') {
    const fresh = { machine: 'here', key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, 'thread', {
      ...fresh,
      was: thread.rev,
      change,
      thread: thread.key,
      channel,
    })
    held.places.at = held.threads.at = held.thread.at = 0
    ctx.paint()
    return came
  }
  async function toggle(press, what) {
    const thread = held.thread.body?.thread
    if (!thread) return
    press.disabled = true
    const on = what === 'pin' ? thread.pinned : thread.muted
    const came = await act(thread, on ? `un${what}` : what)
    press.disabled = false
    ctx.announce(came.said)
  }

  /** Its topic's own agent, or else its task's, as the agent's own Stop does. */
  async function stopIt() {
    const thread = held.thread.body?.thread
    const row = taskRow(thread)
    const fresh = { machine: 'here', was: thread?.rev, key: keyOf(), rev: ctx.revOf() }
    const came = pressesOf(thread).stop
      ? await deliver(ctx, 'threadagent', { ...fresh, change: 'stop', thread: thread.key })
      : await press(ctx, row, 'stop')
    ctx.announce(came.said)
    held.thread.at = 0
    ctx.paint()
  }
  const taskRow = (thread) => ctx.rows().find((row) => row.id === thread?.task && row.task) ?? null

  async function read(kind, path, now) {
    const one = held[kind]
    if (one.reading || (one.path === path && now - one.at < AGAIN_MS)) return
    if (one.path !== path) one.body = null
    Object.assign(one, { path, at: now, reading: true })
    const answer = await askInTime(ctx.ask, path)
    one.reading = false
    if (one.path !== path) return
    if (answer.status === 200) one.body = answer.body
    one.why = answer.status === 200 ? (answer.body?.why ?? '') : readSaid(answer, ctx.sentence)
    ctx.paint()
  }

  box.addEventListener('submit', (event) => {
    event.preventDefault()
    void reply()
  })
  async function reply() {
    const said = words.value
    const thread = ctx.place().at
    if (said.trim() === '' || thread === '') return
    slash.close()
    send.disabled = true
    textIn(boxSaid, 'Sending…')
    const key = unheard?.said === said ? unheard.key : keyOf()
    const body = { was: 'thread', key, rev: ctx.revOf(), thread, said }
    const answer = await ctx.ask('POST', '/api/ask/thread', body)
    send.disabled = false
    unheard = answer.status === 0 ? { said, key } : null
    if (answer.status === 0)
      return void textIn(boxSaid, 'No answer came. Send again: it is said once.')
    const took = answer.status === 200 && answer.body?.did !== false
    if (took) words.value = ''
    textIn(boxSaid, took ? '' : ctx.sentence(answer))
    held.thread.at = 0
    if (view !== null) update(view)
  }
  enterSends(words, reply, slash)

  function drawRail(place, open) {
    const shown = railOf(held.places.body)
    textIn(top.lastChild, smallCount(shown.unread))
    hrefIn(top, at(place, { of: YOURS }))
    classOn(top, 'on', open === YOURS)
    classOn(top, 'is-loud', shown.unread > 0)
    const make = () => {
      const link = into(el('a'), el('span', { class: 'th-g' }), el('span'))
      return into(el('li'), into(link, el('span', { class: 'th-n' })))
    }
    const fill = (item, one) => {
      const [glyph, name, n] = item.firstChild.children
      const link = item.firstChild
      textIn(glyph, one.glyph)
      textIn(name, one.name)
      textIn(n, smallCount(one.n))
      hrefIn(link, at(place, one.kind === 'thread' ? { of: open, at: one.key } : { of: one.key }))
      const on = one.key === open || one.key === place.at
      classOn(link, 'on', on)
      classOn(link, 'is-loud', one.n > 0)
      classOn(link, 'is-muted', one.muted === true)
      link.toggleAttribute('aria-current', on)
    }
    keyed(pinned, shown.pinned, (one) => one.key, make, fill)
    pinnedHead.hidden = shown.pinned.length === 0
    keyed(channels, shown.channels, (one) => one.key, make, fill)
    return shown
  }

  /** One message of a channel's stream: a face, who and when, the words, and its replies. */
  function streamItem() {
    const face = el('span', { class: 'th-av', attrs: { 'aria-hidden': 'true' } })
    const who = into(
      el('p'),
      el('b'),
      el('span', { class: 'quiet' }),
      el('span', { class: 'th-n' }),
    )
    const about = el('p', { class: 'th-about' })
    const says = el('p', { class: 'th-says' })
    const more = el('span', { class: 'th-replies' })
    const link = into(el('a'), face, into(el('div'), who, about, says, more))
    return into(el('li'), link)
  }
  function fillStream(item, one, href, place) {
    const link = item.firstChild
    const [face, body] = link.children
    const [who, about, says, more] = body.children
    face.className = `th-av is-${one.by}`
    textIn(face, one.by === 'orchestrator' || one.by === 'tade' ? '' : one.author[0].toUpperCase())
    textIn(who.children[0], one.author)
    textIn(who.children[1], one.clock)
    textIn(who.children[2], one.n)
    textIn(about, `${one.mark.glyph === '·' ? '' : `${one.mark.glyph} `}${one.about}`)
    about.dataset.tone = one.mark.tone
    textIn(says, one.says)
    textIn(more, one.replies || 'Reply')
    hrefIn(link, href)
    classOn(link, 'on', one.key === place.at)
    classOn(link, 'is-loud', one.loud)
  }

  function drawList(place, open, now) {
    const yours = open === YOURS
    const answer = yours ? null : held.threads.body
    const channel = held.places.body?.channels?.find((one) => one.key === open)
    textIn(listName, yours ? 'Threads' : channel ? `#${channel.name}` : '')
    const threads = yours ? yoursOf([...held.yours.lists.values()]) : (answer?.threads ?? [])
    const done = (task) => ctx.rows().some((row) => row.id === task && row.group === 'done')
    // The Threads row is newest first, as Slack's; a channel oldest first, its newest by the box.
    const shown = rowsOf(threads, open, now, done)
    if (yours) shown.reverse()
    const clocks = automationRows(answer)
    textIn(autoHead, clocks.length > 0 ? 'Automations' : 'No automation posts here')
    keyed(
      autoRows,
      clocks,
      (one) => one.key,
      () => into(el('li'), into(el('a', { class: 'ag' }), el('b'), el('span', { class: 'ag-s' }))),
      (item, one) => {
        textIn(item.firstChild.firstChild, one.name)
        textIn(item.firstChild.lastChild, one.project)
        const to = { ...HOME, view: 'schedules', at: one.project, machine: place.machine }
        hrefIn(item.firstChild, pathOf(to))
      },
    )
    details.hidden = grid.dataset.info !== 'true' || yours
    const homeOf = (key) => threads.find((one) => one.key === key)?.home ?? open
    keyed(
      rows,
      shown,
      (one) => one.key,
      streamItem,
      (item, one) => {
        const of = yours ? homeOf(one.key) : open
        fillStream(item, one, at(place, { of, at: one.key }), place)
      },
    )
    if (rows.dataset.of !== open) streamEnd = true
    rows.dataset.of = open
    // Again once laid out: a scroll before then is clamped to nothing and reads as the person's.
    const toEnd = () => {
      rows.scrollTop = rows.scrollHeight
      streamEnd = true
    }
    if (streamEnd && !yours) {
      toEnd()
      globalThis.requestAnimationFrame?.(toEnd)
    }
    const left = answer?.left ?? 0
    const count = yours
      ? shown.length
      : answer === null
        ? (channel?.threads ?? 0)
        : threads.length + left
    const counted = `${count} thread${count === 1 ? '' : 's'}`
    textIn(listSub, yours ? (count > 0 ? counted : '') : channel ? counted : '')
    const reading = yours ? held.yours.reading && shown.length === 0 : answer === null
    const empty = !reading && shown.length === 0 && !held.threads.why
    const none = yours
      ? 'Nothing waits on you in a thread'
      : `No threads in ${listName.textContent} yet`
    listNone.say(empty, none)
    classOn(rows, 'is-reading', reading && !held.threads.why)
    textIn(
      listSaid,
      (yours ? '' : held.threads.why) || (left > 0 ? `${left} earlier threads are not shown.` : ''),
    )
    chanBox.hidden = yours || channel === undefined
    chanWords.setAttribute('placeholder', channel ? `Message #${channel.name}` : '')
    return { name: listName.textContent, sub: listSub.textContent }
  }

  /** The threads you are in: every channel's, read a few at a time, those with something unread first. */
  async function readYours(now) {
    const one = held.yours
    if (one.reading || now - one.at < AGAIN_MS) return
    const channels = (held.places.body?.channels ?? [])
      .toSorted((a, b) => b.unread + b.waiting - (a.unread + a.waiting))
      .slice(0, YOURS_MOST)
    if (channels.length === 0) return
    Object.assign(one, { at: now, reading: true })
    const answers = await Promise.all(
      channels.map((c) => askInTime(ctx.ask, threadsPath('threads', { channel: c.key }))),
    )
    for (const [n, answer] of answers.entries())
      if (answer.status === 200) one.lists.set(channels[n].key, answer.body?.threads ?? [])
    one.reading = false
    ctx.paint()
  }

  function drawThread(now) {
    const answer = held.thread.body
    const thread = answer?.thread ?? null
    textIn(talkTitle, thread?.title ?? '')
    const head = headOf(thread, held.places.body?.channels)
    keyed(
      chips,
      head.chips,
      (one) => one.said,
      () => el('span', { class: 'th-chip' }),
      (chip, one) => {
        textIn(chip, one.said)
        chip.dataset.tone = one.tone
      },
    )
    textIn(talkSub, head.where)
    // On a phone its presses wait behind the head's ⋯, as Slack's thread details do.
    talkActs.hidden = thread === null || (narrowNow() && grid.dataset.info !== 'true')
    textIn(pin.lastChild, thread?.pinned ? '★ Pinned' : '☆ Pin')
    textIn(mute.lastChild, thread?.muted ? 'Muted' : 'Mute')
    classOn(pin, 'on', thread?.pinned === true)
    classOn(mute, 'on', thread?.muted === true)
    const can = pressesOf(thread, held.places.body?.channels)
    const row = taskRow(thread)
    link.hidden = can.link.length === 0
    if (thread?.key !== linking.dataset.of) linking.hidden = true
    linking.dataset.of = thread?.key ?? ''
    keyed(
      linking,
      can.link,
      (one) => one.key,
      (one) =>
        button(`#${one.name}`, {
          kind: 'chip',
          does: async () =>
            ctx.announce((await act(held.thread.body.thread, 'link', one.key)).said),
        }),
      () => {},
    )
    open.hidden = row === null
    if (row) hrefIn(open, pathOf({ ...HOME, task: row.id }))
    stop.hidden = !can.stop && standing(row, 'stop', ctx.session()).kind !== 'yes'
    // Looked at, once its newest line is on the screen: the count on the rail goes with it.
    const mark = thread && `${thread.key}@${thread.last?.at}`
    if (thread?.unread > 0 && !seen.has(mark)) {
      seen.add(mark)
      void act(thread, 'seen')
    }
    // Kept at the newest line until the person scrolls up.
    if (lines.dataset.of !== thread?.key) {
      atEnd = true
      // Another thread may be another's to answer: its skills are read again on the next slash.
      slash.close()
    }
    lines.dataset.of = thread?.key ?? ''
    // Its first message, then how many replies, as Slack's thread opens; a day's rule among them.
    const days = []
    const said = messagesOf(answer)
    let lastDay = dayOf(said[0]?.at, now)
    for (const [n, one] of said.entries()) {
      const day = dayOf(one.at, now)
      if (day !== lastDay) days.push({ key: `day:${day}`, day })
      lastDay = day
      days.push(one)
      if (n === 0 && said.length > 1) {
        const count = said.length - 1
        days.push({ key: 'replies', day: `${count} repl${count === 1 ? 'y' : 'ies'}` })
      }
    }
    keyed(
      lines,
      days,
      (one) => one.key,
      (one) => {
        if (one.day !== undefined) return el('li', { class: 'th-day', text: one.day })
        // Who said it, as Slack draws a message: a square with their initial, name, time.
        const face = el('span', { class: `th-av is-${one.by}`, attrs: { 'aria-hidden': 'true' } })
        textIn(
          face,
          one.by === 'orchestrator' || one.by === 'tade' ? '' : one.author[0].toUpperCase(),
        )
        const who = into(el('p'), el('b', { text: one.author }))
        into(who, el('span', { class: 'quiet', text: one.clock }))
        return into(
          el('li', { class: one.reply ? 'is-reply' : '' }),
          face,
          into(el('div'), who, el('div')),
        )
      },
      (item, one) => {
        if (one.day !== undefined) return
        keyed(
          item.children[1].children[1],
          one.words.map((w, n) => ({ ...w, n })),
          (w) => w.n,
          () => el('p'),
          (p, w) => {
            // Its words, and what went with them under them where anything did.
            const files = w.files ?? []
            if (files.length === 0) textIn(p, w.says)
            else filesUnder(p, w.says, files)
            classOn(p, 'quiet', w.kind === 'notice')
          },
        )
        if (one.card !== undefined) drawCard(item, one.card)
      },
    )
    if (atEnd) lines.scrollTop = lines.scrollHeight
    const left = answer?.left ?? 0
    const earlier = left > 0 ? `${left} earlier lines are not shown.` : ''
    classOn(lines, 'is-reading', answer === null && !held.thread.why)
    talkNone.say(answer !== null && thread === null && !held.thread.why, 'This thread is not here')
    textIn(talkSaid, held.thread.why || earlier)
    box.hidden = thread === null
    words.setAttribute('placeholder', thread === null ? '' : `Reply in ${thread.title}…`)
  }

  /**
   * A line said with pictures or files: its words, then the conversation's own row of small
   * pictures, each opening whole among the line's (`talk-row.js`'s `filesIn`), by the id it names.
   */
  function filesUnder(p, says, files) {
    if (p.querySelector('.files') === null)
      p.replaceChildren(el('span', { class: 'th-says' }), el('span', { class: 'files th-files' }))
    textIn(p.firstChild, says)
    filesIn(
      p.lastChild,
      files.map((one) => ({ ...one, src: `/api/talk/file/${one.id}`, link: true })),
    )
  }

  /** A question, once: its answers as the Inbox card presses them, and the way to that card. */
  function drawCard(item, card) {
    const body = item.children[1]
    const node =
      body.querySelector('.th-card') ?? into(body, el('div', { class: 'th-card' })).lastChild
    const row = cardRow(card, ctx.rows())
    const answers = row === null ? [] : cardActsOf(ctx, row).answers
    const also = el('a', { text: row === null ? 'answered · Inbox ›' : 'also in Inbox ›' })
    also.setAttribute('href', pathOf(row === null ? HOME : { ...HOME, item: card.waiting }))
    // Drawn again only when it changed, so a press is never pulled from under a finger.
    const said = [also.textContent, ...answers.map((one) => one.word)].join('\n')
    if (node.dataset.said === said) return
    node.dataset.said = said
    const presses = answers.map((one) => {
      const press = button(`${one.word}${one.main ? ' ★' : ''}`, { kind: one.main ? 'main' : '' })
      press.addEventListener('click', async () => {
        press.disabled = true
        ctx.announce((await one.go())?.said ?? '')
        held.thread.at = 0
        ctx.paint()
      })
      return press
    })
    node.replaceChildren(...presses, also)
  }

  function update(next) {
    view = next
    const { place, now } = next
    read('places', threadsPath('places'), now)
    // A desk opens on the default channel; a phone on the channel list.
    const wide = !narrowNow()
    const first = held.places.body?.default ?? ''
    const open = place.of || (place.at !== '' || wide ? first : '')
    shownOpen = open === YOURS ? '' : open || first
    if (open === YOURS) void readYours(now)
    else if (open !== '') read('threads', threadsPath('threads', { channel: open }), now)
    if (place.at !== '') read('thread', threadsPath('thread', { thread: place.at }), now)
    const shown = drawRail(place, open)
    const depth = place.at !== '' ? 'thread' : open !== '' ? 'list' : 'rail'
    grid.dataset.depth = shell.node.dataset.depth = depth
    if (grid.dataset.at !== `${open}@${place.at}`) grid.dataset.info = 'false'
    grid.dataset.at = `${open}@${place.at}`
    list.hidden = open === ''
    // On a desk the third column stays, saying what to do.
    talk.hidden = place.at === '' && !wide
    talk.dataset.empty = String(place.at === '')
    const listed = open !== '' ? drawList(place, open, now) : null
    if (place.at !== '') drawThread(now)
    else talkNone.say(true, 'Pick a thread')
    // One head, as Slack's: on a phone it names where you are, and its one back arrow goes up a level.
    const n = shown.channels.length
    const counted = held.places.body === null ? 'Reading…' : `${n} channel${n === 1 ? '' : 's'}`
    const thread = held.thread.body?.thread
    const [title, sub] =
      wide || depth === 'rail'
        ? ['Threads', held.places.why || counted]
        : depth === 'list'
          ? [listed.name, listed.sub]
          : ['Thread', thread?.title ?? '']
    textIn(shell.title, title)
    textIn(shell.sub, sub)
    headInfo.hidden = depth === 'rail' || open === YOURS
    // New thread is the rail's; in a channel its box begins one, as Slack's does.
    compose.hidden = depth !== 'rail'
  }

  return {
    node: shell.node,
    title: shell.title,
    update,
    type: () => words.focus(),
    close() {
      view = null
    },
  }
}
