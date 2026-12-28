// The Threads place on the Desk, read when it is first opened (`screens.js`):
// the rail — THREADS, PINNED, CHANNELS — a channel's threads as two-line rows
// with its projects as a filter, and one thread's whole conversation with a
// reply box at its foot. Three columns on a desk; on a phone one at a time,
// as far in as the address goes (`?v=threads&w=<channel>&at=<thread>`).
//
// **A question is drawn once**, as a card naming its Inbox item with "also in
// Inbox ›": answered here by the very press the Inbox card makes
// (`cardActsOf`), so one act settles both — never a second item, count or
// notification. What is open is read again while it is on the screen
// (`GET /api/threads`, the window's own fold), at most once a beat: status is
// a query, never a memory this page keeps.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { deliver, press, standing } from './acts.js'
import { askInTime, readSaid } from './in-time.js'
import { cardActsOf } from './inbox-press.js'
import { button, sureButton } from './make.js'
import { HOME, pathOf } from './place.js'
import {
  automationRows,
  cardRow,
  dayOf,
  headOf,
  messagesOf,
  pressesOf,
  projectsIn,
  railOf,
  rowsOf,
  smallCount,
  threadsPath,
} from './threads.js'

/** How often what is open is read again while it is on the screen. */
const AGAIN_MS = 4_000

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

export function threadsScreen(ctx, shell) {
  if (document.querySelector('.threads-sheet') === null) {
    const attrs = { rel: 'stylesheet', href: '/assets/next/threads.css' }
    into(document.head, el('link', { class: 'threads-sheet', attrs }))
  }
  const part = (tag, klass, label) => el(tag, { class: klass, attrs: { 'aria-label': label } })
  const grid = el('div', { class: 'th-grid' })
  const rail = part('nav', 'th-rail', 'Channels')
  const list = part('section', '', 'Threads')
  const talk = part('section', 'th-talk', 'Thread')
  into(grid, rail, list, talk)
  shell.scroll.replaceWith(grid)

  // The rail, as Slack's sidebar: New thread and New channel on top, what is unread, then the pins and channels.
  const top = el('a', { class: 'th-all' })
  into(top, el('span', { class: 'th-g', text: '≡' }), el('span', { text: 'All unread' }))
  into(top, el('span', { class: 'th-n' }))
  const newThread = button('New thread', { kind: 'main', icon: 'edit' })
  const newChannel = button('', { icon: 'hash', label: 'New channel' })
  const making = el('form', { class: 'th-make' })
  const name = el('input', { attrs: { 'aria-label': 'Name' } })
  // A thread's first line and whether an agent starts on it (THREADS-FLOW §6): the only trace of "chat".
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
  // Where it goes, as the mockup's sheet asks: a chip per channel, the open one first picked, or a new one.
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
  into(rail, news, making, top, pinnedHead, pinned, el('h3', { text: 'Channels' }), channels)
  /** What the box makes: a thread in the open channel, or a channel. */
  let makes = 'thread'
  const openMaking = (what) => {
    makes = what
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
    const said = first.value.trim()
    const body =
      makes === 'thread'
        ? { change: 'start', thread: '', channel: goes || shownOpen, title: words, text: said }
        : { change: 'make', channel: '', name: words.replace(/^#/, '') }
    const fresh = { machine: 'here', was: 'new', key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, makes, { ...fresh, ...body })
    const started = makes === 'thread' && came.ok && came.rev?.startsWith('topic:')
    const hired = started && agent.checked ? await hire(came.rev, said || words) : null
    ctx.announce(hired === null ? came.said : `${came.said}. ${hired}`)
    making.hidden = came.ok
    held.places.at = held.threads.at = 0
    if (started) ctx.go({ ...ctx.place(), of: goes || shownOpen, at: came.rev })
    ctx.paint()
  })
  /** A new topic's own agent, told its first line: `was` is the topic as the machine reads it now. */
  async function hire(thread, said) {
    const read = await askInTime(ctx.ask, threadsPath('thread', { thread }))
    const was = read.status === 200 ? read.body?.thread?.rev : undefined
    if (typeof was !== 'string') return `Its agent was not started: ${readSaid(read, ctx.sentence)}`
    const fresh = { machine: 'here', was, key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, 'threadagent', { ...fresh, change: 'start', thread, said })
    return came.said
  }

  // The open channel's list, with its projects as a filter.
  const listName = el('h3')
  const listSub = el('p', { class: 'quiet' })
  const listBack = el('a', { class: 'th-back', text: '‹ Channels' })
  const filter = el('select', { attrs: { 'aria-label': 'Project' } })
  filter.addEventListener('change', () =>
    ctx.go({ ...ctx.place(), project: filter.value || null }, 'replace'),
  )
  const rows = el('ul', { class: 'th-rows' })
  const listSaid = el('p', { class: 'quiet th-said' })
  const listNone = emptyOf('#', 'Start one', () => openMaking('thread'))
  const listHead = into(el('div', { class: 'th-hd' }), listName, listSub)
  // Threads | Automations, as the mockups' tabs: the schedules that post into this channel.
  let autos = false
  const tabs = into(el('div', { class: 'th-tabs' }), button('Threads'), button(''))
  for (const [n, tab] of [...tabs.children].entries())
    tab.addEventListener('click', () => {
      autos = n === 1
      ctx.paint()
    })
  const autoRows = el('ul', { class: 'th-rows' })
  into(
    list,
    into(el('header'), listBack, listHead, filter, tabs),
    rows,
    autoRows,
    listNone.node,
    listSaid,
  )

  // The open thread: its head with its chips, Pin and Mute, its conversation, and the reply box.
  const talkTitle = el('h3')
  const talkBack = el('a', { class: 'th-back' })
  const chips = el('span', { class: 'th-chips' })
  const talkSub = el('p', { class: 'quiet' })
  const pin = button('Pin', { kind: 'bare' })
  const mute = button('Mute', { kind: 'bare' })
  pin.addEventListener('click', () => toggle(pin, 'pin'))
  mute.addEventListener('click', () => toggle(mute, 'mute'))
  // Link… files it into another channel too; Open agent goes to its task's page; Stop stops its agent.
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
  const send = button('Send', { kind: 'main' })
  send.setAttribute('type', 'submit')
  const boxSaid = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(box, into(el('div', { class: 'th-field' }), words, send), boxSaid)
  const talkNone = emptyOf('?')
  into(talk, into(el('header'), talkBack, talkHead, talkActs), lines, talkNone.node, talkSaid, box)

  /** What was read, the path it was read by, when, and why there is nothing. */
  const held = {}
  for (const kind of ['places', 'threads', 'thread'])
    held[kind] = { body: null, path: '', at: 0, why: '', reading: false }
  let view = null
  /** The channel drawn now, where a new thread goes. */
  let shownOpen = ''
  /** The key words that got no answer were sent with, so the same words again are one act. */
  let unheard = null
  /** The threads said seen at their newest line, so a look is written once, never once a beat. */
  const seen = new Set()
  let atEnd = true
  lines.addEventListener('scroll', () => {
    atEnd = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40
  })

  /** What a thread's own press does — pin, mute or seen, or undoing it — against its `rev` as drawn. */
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
  words.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void reply()
    }
  })

  function drawRail(place, open) {
    const shown = railOf(held.places.body)
    textIn(top.lastChild, smallCount(shown.unread))
    hrefIn(top, at(place, {}))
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

  function drawList(place, open, now) {
    const answer = held.threads.body
    const channel = held.places.body?.channels?.find((one) => one.key === open)
    textIn(listName, channel ? `#${channel.name}` : '')
    const threads = answer?.threads ?? []
    const projects = projectsIn(threads)
    const project = place.project ?? ''
    keyed(
      filter,
      ['', ...projects],
      (one) => one,
      (one) => el('option', { text: one || 'Every project', attrs: { value: one } }),
      () => {},
    )
    filter.value = project
    filter.hidden = projects.length === 0
    const done = (task) => ctx.rows().some((row) => row.id === task && row.group === 'done')
    const shown = rowsOf(threads, open, project, now, done)
    const clocks = automationRows(answer)
    textIn(tabs.lastChild.lastChild, `Automations · ${clocks.length}`)
    for (const [n, tab] of [...tabs.children].entries()) classOn(tab, 'on', autos === (n === 1))
    rows.hidden = autos
    autoRows.hidden = !autos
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
    keyed(
      rows,
      shown,
      (one) => one.key,
      () => {
        const first = into(el('span', { class: 'ag-1' }), el('b'), el('span', { class: 'th-n' }))
        into(first, el('span', { class: 'ag-t' }))
        const link = into(el('a', { class: 'ag' }), el('span'), first)
        into(link, el('span', { class: 'ag-s ag-w' }), el('span', { class: 'ag-s ag-w' }))
        return into(el('li'), link)
      },
      (item, one) => {
        const link = item.firstChild
        const [mark, first, said, where] = link.children
        textIn(mark, one.mark.glyph)
        mark.className = `mk mk-${one.mark.tone}`
        textIn(first.children[0], one.title)
        textIn(first.children[1], one.n)
        textIn(first.children[2], one.age)
        textIn(said, one.said || one.where)
        textIn(where, one.said ? one.where : '')
        hrefIn(link, at(place, { of: open, at: one.key, project: place.project }))
        classOn(link, 'on', one.key === place.at)
        classOn(link, 'is-loud', one.loud)
      },
    )
    const left = answer?.left ?? 0
    const count = answer === null ? (channel?.threads ?? 0) : threads.length + left
    textIn(
      listSub,
      channel && [`${count} thread${count === 1 ? '' : 's'}`, ...projects].join(' · '),
    )
    const empty = answer !== null && (autos ? clocks : shown).length === 0 && !held.threads.why
    const none = autos ? 'automations post' : 'threads'
    listNone.say(empty, `No ${none} in ${listName.textContent}${project && ` from ${project}`} yet`)
    classOn(rows, 'is-reading', answer === null && !held.threads.why)
    textIn(listSaid, held.threads.why || (left > 0 ? `${left} more not shown.` : ''))
  }

  function drawThread(now) {
    const answer = held.thread.body
    const thread = answer?.thread ?? null
    textIn(talkTitle, thread?.title ?? '')
    const channel = held.places.body?.channels?.find((one) => one.key === shownOpen)
    textIn(talkBack, `‹ ${channel ? `#${channel.name}` : 'Threads'}`)
    hrefIn(talkBack, at(ctx.place(), { of: shownOpen, project: ctx.place().project }))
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
    talkActs.hidden = thread === null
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
    // Kept at the newest line until the person scrolls up, as a conversation is, and opened there.
    if (lines.dataset.of !== thread?.key) atEnd = true
    lines.dataset.of = thread?.key ?? ''
    const days = []
    for (const one of messagesOf(answer)) {
      const day = dayOf(one.at, now)
      if (day !== days.findLast((d) => d.day !== undefined)?.day)
        days.push({ key: `day:${day}`, day })
      days.push(one)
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
        const klass = `${one.reply ? 'is-reply ' : ''}${one.agent ? 'is-agent' : ''}`.trim()
        return into(el('li', { class: klass }), face, into(el('div'), who, el('div')))
      },
      (item, one) => {
        if (one.day !== undefined) return
        keyed(
          item.children[1].children[1],
          one.words.map((w, n) => ({ ...w, n })),
          (w) => w.n,
          () => el('p'),
          (p, w) => {
            textIn(p, w.says)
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

  /** A question, once: its answers as the Inbox card presses them, and the way to that card. */
  function drawCard(item, card) {
    const body = item.children[1]
    const node =
      body.querySelector('.th-card') ?? into(body, el('div', { class: 'th-card' })).lastChild
    const row = cardRow(card, ctx.rows())
    const answers = row === null ? [] : cardActsOf(ctx, row).answers
    const also = el('a', { text: row === null ? 'answered · Inbox ›' : 'also in Inbox ›' })
    also.setAttribute('href', pathOf(row === null ? HOME : { ...HOME, item: card.waiting }))
    // Drawn again only when what it offers changed, so a press is never pulled from under a finger.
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
    // A desk opens on the default channel; a phone on the rail, as far in as the address goes.
    const wide = !globalThis.matchMedia?.('(max-width: 720px)').matches
    const first = held.places.body?.default ?? ''
    const open = place.of || (place.at !== '' || wide ? first : '')
    shownOpen = open || first
    hrefIn(listBack, at(place, {}))
    if (open !== '') read('threads', threadsPath('threads', { channel: open }), now)
    if (place.at !== '') read('thread', threadsPath('thread', { thread: place.at }), now)
    const shown = drawRail(place, open)
    textIn(shell.title, 'Threads')
    const counted = held.places.body === null ? 'Reading…' : `${shown.channels.length} channels`
    textIn(shell.sub, held.places.why || counted)
    grid.dataset.depth = place.at !== '' ? 'thread' : open !== '' ? 'list' : 'rail'
    list.hidden = open === ''
    // On a desk the third column stays, saying what to do, rather than the page closing up.
    talk.hidden = place.at === '' && !wide
    talk.dataset.empty = String(place.at === '')
    if (open !== '') drawList(place, open, now)
    if (place.at !== '') drawThread(now)
    else talkNone.say(true, 'Pick a thread')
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
