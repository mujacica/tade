// The Threads place, read when first opened (design `slack-channels-design` §5): the channels, the
// open channel as its messages, and a thread beside it. It splits where Agents does, with the same
// list width and grip (`--w-side`): the channels stay on the left and what is open is on the right,
// a thread in its channel's place; three columns where there is room; and one at a time on a phone,
// as Slack's drill-down, under one head. The bare address opens the channels where one screen shows
// at a time, and what was open here last where they stand beside it.
//
// **A message typed in a channel starts a thread**, and every answer is in the thread. There is no
// empty page for a new one: New thread is the channel's own box.
//
// **A question is drawn once**, answered by the Inbox card's own press (`cardActsOf`). Search and
// every menu are read when first wanted (`threads-find.js`).

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { deliver, press, standing } from './acts.js'
import { SPLIT } from './aside.js'
import { channelStream } from './channel-stream.js'
import { dropOn } from './drop.js'
import { askInTime, readSaid } from './in-time.js'
import { docSaid, itemIdOf } from './inbox.js'
import { cardActsOf } from './inbox-press.js'
import { button, markIn as groupIn, markOf, onPocket, topHeading } from './make.js'
import { sheetRead } from './pane-later.js'
import { CATCH_UP, docIdOf, HOME, pathOf, UNREAD } from './place.js'
import {
  answeringIn,
  answersIn,
  asksOf,
  automationRows,
  cardRow,
  chipOf,
  clockOf,
  dayOf,
  factsOf,
  firstNew,
  headOf,
  inTurn,
  jobOf,
  keepThreads,
  messagesOf,
  ownersOf,
  ownRuns,
  pinnedFirst,
  pressesOf,
  railOf,
  repliesOf,
  repliesSaid,
  STARTS,
  sectionsOf,
  smallCount,
  sortedBy,
  tagOf,
  threadsKept,
  threadsPath,
  typingOf,
  unreadRows,
  wentOf,
  whenSaid,
} from './threads.js'
import {
  boxOf,
  channelAct,
  dayFill,
  dayRow,
  emptyOf,
  endOf,
  faceOf,
  giveChannel,
  hrefIn,
  madeIn,
  makingForm,
  markIn,
  milestoneIn,
  nameTone,
  ownerLine,
  pieceIn,
  reactionIn,
  rowFill,
  rowNode,
  slackRead,
} from './threads-parts.js'
import { exactSaid, timeShown } from './times.js'

/** How often what is open is read again while it is on the screen. */
const AGAIN_MS = 4_000
/** Where an automation is: the Agents side's AUTOMATIONS, in its project. */
const AUTOMATIONS = { view: 'agents', section: 'automations' }
/** What an address said for a new thread before a channel's box was one: read as the channel. */
const DRAFT = 'new'
/** The least a channel and a thread beside each other need, and the list's width until it is dragged. */
const BOTH = 800
const SIDE = 280

const screenIs = (query) => globalThis.matchMedia?.(query).matches === true

const at = (place, part) => pathOf({ ...HOME, view: 'threads', ...part, machine: place.machine })

const later = (does) => globalThis.requestAnimationFrame?.(does)

/** A column: its head — title, a quiet line, whose it is, its presses — and what stands in it empty. */
function columnOf(klass, label, glyph, change, pick) {
  const node = el('section', { class: `th-col ${klass}`, attrs: { 'aria-label': label } })
  const head = el('header', { class: 'th-head' })
  const title = el('h3')
  const sub = el('p', { class: 'quiet th-meta' })
  const whose = ownerLine({ sub, change })
  const acts = el('div', { class: 'th-acts' })
  into(head, into(el('div', { class: 'th-hd' }), title, whose.node), acts)
  const said = el('p', { class: 'quiet th-said', attrs: { role: 'status' } })
  const none = emptyOf(glyph, pick)
  // Whatever it waits on, Tade's mark in its middle: never a column that looks empty.
  const wait = el('div', { class: 'ld th-wait', attrs: { role: 'status' } })
  return {
    node,
    head,
    title,
    sub,
    whose,
    acts,
    said,
    none,
    /** The mark while what it shows is read; hidden by whatever draws next. */
    waits(on, words) {
      wait.hidden = !on
      if (on) textIn(wait, words)
    },
    /** `rows` are what it shows, between its head and its box. */
    build(box, newer, ...rows) {
      into(node, head, ...rows, none.node, wait, said, box)
      // `↓ N new` stands on the box, however tall that is.
      box.prepend(newer)
    },
    /** `whole`, what a hover says where the head says less. */
    named(name, whole = name) {
      textIn(title, name)
      if (title.title !== whole) title.title = whole
    },
  }
}

export function threadsScreen(ctx, shell) {
  if (document.querySelector('.threads-sheet') === null) {
    const attrs = { rel: 'stylesheet', href: '/assets/next/threads.css' }
    const sheet = el('link', { class: 'threads-sheet', attrs })
    // Drawn again once it is laid out, so a conversation opens at its newest message.
    sheet.addEventListener('load', () => ctx.paint())
    into(document.head, sheet)
  }
  slackRead(ctx, () => ctx.paint())
  const kept = threadsKept()
  const grid = el('div', { class: 'th-grid' })
  const side = el('nav', { class: 'th-side', attrs: { 'aria-label': 'Channels' } })
  const chan = columnOf(
    'th-chan',
    'Channel',
    '#',
    () => void ownerIt(),
    (words) => chanBox.start(words),
  )
  const main = columnOf('th-main', 'Thread', '#', () => toChannel())
  into(grid, side, chan.node, main.node)
  shell.scroll.replaceWith(grid)
  // The grip and the window move how many columns there is room for.
  if (globalThis.ResizeObserver) {
    const sized = new ResizeObserver(() => ctx.paint())
    sized.observe(grid)
    sized.observe(side)
  }
  const go = (part, how = 'push') => ctx.go({ ...ctx.place(), list: false, ...part }, how)
  /** Whether a place is the unread threads or catching up on them, which stand where a channel does. */
  const across = (place = ctx.place()) => place.of === UNREAD || place.of === CATCH_UP
  const toChannel = () => go({ of: across() ? ctx.place().of : shownOpen, at: '' })

  // ── the sidebar: its head, search, then the channels, as Slack's ──
  const pressOf = (klass, opts) => button('', { ...opts, kind: `bare th-i ${klass}`.trim() })
  const newThread = pressOf('th-new-thread', {
    icon: 'edit',
    label: 'New thread',
    does: () => compose(),
  })
  const newChannel = pressOf('', { icon: 'hash', label: 'New channel', does: () => make.open() })
  const foldSide = pressOf('th-fold-side', {
    icon: 'panel-left',
    label: 'Hide the channels (⌘.)',
    does: () => fold(),
  })
  const makes = into(el('span', { class: 'th-makes' }), newChannel, newThread)
  const sideHead = into(
    el('div', { class: 'th-side-hd' }),
    el('h3', { text: 'Threads' }),
    foldSide,
    makes,
  )
  const addChannel = button('Add channel', {
    kind: 'bare th-add-channel',
    does: () => make.open(),
  })
  addChannel.prepend(el('span', { class: 'th-g', text: '+', attrs: { 'aria-hidden': 'true' } }))
  // Tade's mark, where one screen's Threads home stands in for the top bar (`pane.css`'s `is-top`).
  const brand = button('', {
    kind: 'bare th-i th-brand',
    label: 'Open machines and screens',
    does: () => ctx.openSheet?.(),
  })
  brand.prepend(el('span', { class: 'brand', attrs: { 'aria-hidden': 'true' } }))
  if (shell.title.parentNode) shell.title.before(brand)
  const backOf = shell.head?.querySelector('.back') ?? null
  // Search is read the first time it is focused (`threads-find.js`), with the menus and Archived.
  const find = el('input', {
    attrs: { type: 'search', 'aria-label': 'Search threads', placeholder: 'Search threads' },
  })
  const findBox = into(el('label', { class: 'th-find' }), find)
  const hits = el('ol', { class: 'th-hits', attrs: { 'aria-live': 'polite' } })
  hits.hidden = true
  // A channel made here: its name, and whose it is where there are several orchestrators.
  const make = makingForm({
    ctx,
    owners: () => owners,
    made: () => {
      held.places.at = 0
      ctx.paint()
    },
  })
  // Above the channels: the threads with something new in all of them, and catching up on them.
  const allRow = into(
    el('a', { class: 'th-group-hd th-all' }),
    into(el('span', { class: 'th-g' }), icon('talk')),
    el('span', { text: 'Threads' }),
    el('span', { class: 'th-n' }),
  )
  const catchesUp = () =>
    button('Catch up', { kind: 'th-catch', does: () => go({ of: CATCH_UP, at: '' }) })
  const sideCatch = catchesUp()
  const allTop = into(el('div', { class: 'th-group-top th-all-top' }), allRow, sideCatch)
  const groups = el('div', { class: 'th-groups' })
  // The channels while they are read: Tade's mark beside its words (`desk.css`'s `.ld-s`).
  const sideWait = el('p', { class: 'quiet ld-s th-wait', text: 'Loading channels…' })
  into(side, sideHead, findBox, hits, allTop, make.node, sideWait, groups, addChannel)

  // ── the channel: its messages, or its threads as a list, and its box ──
  const unfold = pressOf('th-unfold', {
    icon: 'panel-left',
    label: 'Show the channels (⌘.)',
    does: () => fold(),
  })
  const chanMore = pressOf('', {
    icon: 'more',
    label: 'More for this channel',
    does: () => void channelMenu(),
  })
  chanMore.setAttribute('aria-haspopup', 'menu')
  chan.acts.append(chanMore)
  const stream = channelStream(ctx, {
    href: (thread) => at(ctx.place(), { of: shownOpen, at: thread }),
    open: (thread) => go({ of: shownOpen, at: thread }, ctx.place().at === '' ? 'push' : 'replace'),
    paint: () => ctx.paint(),
  })
  // As a list: its threads as three-line rows, its Archived (read later), its Automations.
  const page = el('div', { class: 'th-page' })
  const rows = el('ol', { class: 'th-rows' })
  const archived = el('div', { class: 'th-archived' })
  const autoHead = el('h4')
  const autoRows = el('ul', { class: 'th-autos' })
  into(page, rows, archived, autoHead, autoRows)
  // Every channel's unread threads, and catching up on them (`catch-up.js`, read as it opens).
  const news = el('div', { class: 'th-page th-news' })
  const newsRows = el('ol', { class: 'th-rows' })
  const newsMore = button('Show more', {
    kind: 'bare',
    does: () => {
      newsPages += 1
      held.unread.at = 0
      ctx.paint()
    },
  })
  into(news, newsRows, newsMore)
  // Hidden, a browser may let go of where a list was: kept, so Back is the same place in it.
  let newsTop = 0
  let newsPages = 1
  const stays = new Set()
  news.addEventListener('scroll', () => {
    if (!news.hidden && !chan.node.hidden) newsTop = news.scrollTop
  })
  const cards = el('div', { class: 'cu' })
  const chanCatch = catchesUp()
  const readAll = button('Mark all as read', { kind: 'bare', does: () => caught?.markAll() })
  chan.acts.prepend(chanCatch, readAll)
  const chanBox = boxOf(ctx, {
    label: 'Message this channel',
    commands: false,
    skills: () => {
      const owner = channelAt()?.owner
      return `/api/talk/skills${owner && !owner.startsWith('@') ? `?o=${encodeURIComponent(owner)}` : ''}`
    },
    mentions: () => threadsPath('mentions', { channel: shownOpen }),
    model: (from) => void nextModel(from),
    history: () => stream.said(),
    begin: (words) => beginThread(words),
  })
  chan.build(chanBox.node, stream.newer, stream.node, page, news, cards)
  dropOn(chan.node, chanBox.take)

  // ── the thread: its head, its conversation, and its box ──
  const toChan = pressOf('th-to-chan', {
    icon: 'back',
    label: 'Back to the channel',
    does: () => toChannel(),
  })
  main.head.prepend(toChan)
  // Its presses as an agent's head has them (`pane.js`): ■ Stop, then ⋯ for the rest — pin,
  // its bell, another channel, its agent — in away's line icons, never an emoji.
  const stop = button('Stop', {
    kind: 'bare th-stop',
    icon: 'stop',
    label: 'Stop its agent',
    does: () => void stopIt(),
  })
  stop.replaceChildren(into(el('span', { class: 'th-stop-face' }), ...stop.childNodes))
  const more = pressOf('th-more-acts', {
    icon: 'more',
    label: 'More for this thread',
    does: () => void threadMenu(),
  })
  more.setAttribute('aria-haspopup', 'menu')
  const full = pressOf('th-full', {
    icon: 'full',
    label: 'Full width',
    does: () => {
      whole = !whole
      ctx.paint()
    },
  })
  const close = pressOf('th-close', {
    icon: 'close',
    label: 'Close this thread',
    does: () => {
      whole = false
      toChannel()
    },
  })
  into(main.acts, stop, full, more, close)
  const lines = el('ol', { class: 'th-lines', attrs: { 'aria-live': 'polite', tabindex: '0' } })
  const end = endOf(lines)
  const mainBox = boxOf(ctx, {
    label: 'Reply in this thread',
    commands: true,
    skills: () => `/api/thread/skills?thread=${encodeURIComponent(ctx.place().at)}`,
    mentions: () => threadsPath('mentions', { thread: ctx.place().at }),
    model: (from) => void threadModel(from),
    history: () => [
      ...(held.thread.body?.lines ?? [])
        .filter((one) => one.by === 'you' || one.by === 'device')
        .map((one) => one.says),
      ...replies.filter((one) => one.thread === ctx.place().at).map((one) => one.says),
    ],
    begin: (words) => beginReply(words, ctx.place().at),
  })
  main.build(mainBox.node, end.newer, lines)
  dropOn(main.node, mainBox.take)

  /** What was read, the path it was read by, when, and why there is nothing. */
  const fresh = () => ({ body: null, path: '', at: 0, why: '', reading: false })
  const held = { places: fresh(), threads: fresh(), thread: fresh(), unread: fresh() }
  /** The orchestrators a channel may belong to, by id (`ownersOf`); null where there is one. */
  let owners = null
  /** The channel drawn now, where a message typed in its box goes. */
  let shownOpen = ''
  /** A thread at the full width, its channel put away until it is closed or pressed back. */
  let whole = false
  /** What the box chose for each channel's next message: `{ model, account, thinking, label }`. */
  const next = new Map()
  /** Words said in a thread and not in a read of it yet. */
  let replies = []
  /** The key unanswered words went with, so the same words again are one act. */
  const unheard = new Map()
  const keyFor = (where, words) => unheard.get(`${where}\n${words}`) ?? keyOf()
  const heardIt = (where, words, key, lost) =>
    lost ? unheard.set(`${where}\n${words}`, key) : unheard.delete(`${where}\n${words}`)
  /** Threads said seen at their newest line: a look is written once. */
  const seen = new Set()
  /** The first new line of the open thread (`lineId`), under its New rule until the thread is left. */
  let newFrom = null

  const channelAt = (key = shownOpen) =>
    held.places.body?.channels?.find((one) => one.key === key) ?? null
  /** What an orchestrator that answers in a channel is called. */
  const ownerName = (channel) => owners?.get(channel?.owner)?.name ?? 'Tade'

  /** The read-later half: search, the menus and Archived (`threads-find.js`). */
  let rest = null
  const restOf = async () => {
    rest ??= import('./threads-find.js').then(
      (made) => made.threadsFind(ctx, parts),
      (err) => {
        // Asked for again on the next press, and said now rather than going quiet.
        rest = null
        ctx.announce(`Search and the menus could not be read (${err?.message ?? err}).`)
        return new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : () => {}) })
      },
    )
    return rest
  }
  const parts = {
    hits,
    find,
    archived,
    kept,
    keep: () => keepThreads(kept),
    open: () => shownOpen,
    paint: () => ctx.paint(),
    places: () => held.places.body,
    ownerOf: (id) => owners?.get(id),
    go: (thread, channel) => go({ of: channel ?? shownOpen, at: thread }),
  }
  find.addEventListener('focus', () => void restOf(), { once: true })
  find.addEventListener('input', async () => (await restOf()).search(find.value))
  find.addEventListener('keydown', async (event) => {
    if (event.key !== 'Escape') return
    find.value = ''
    ;(await restOf()).search('')
  })

  /** ⌘.: the sidebar put away, and back; kept on this device. */
  function fold() {
    kept.side = !kept.side
    keepThreads(kept)
    ctx.paint()
  }

  // ── a message in the channel: the start of a thread ──
  /** New thread: the channel's own box, because a message typed there is one. */
  function compose() {
    make.node.hidden = true
    const beside = !chan.node.hidden && ctx.place().at !== '' && !across()
    if (!beside) go({ of: shownOpen || (held.places.body?.default ?? ''), at: '' })
    chanBox.focus()
    later(() => chanBox.focus())
  }

  function beginThread(words) {
    const channel = shownOpen
    const chosen = next.get(channel)
    next.delete(channel)
    const mine = stream.sending(channel, words)
    return {
      async send({ ids, to }) {
        const said = `${words}\n${to}`
        const key = keyFor(channel, said)
        const came = await deliver(ctx, 'thread', {
          machine: 'here',
          was: 'new',
          key,
          rev: ctx.revOf(),
          change: 'start',
          thread: '',
          channel,
          text: words,
          model: chosen?.model ?? '',
          account: chosen?.account ?? '',
          thinking: chosen?.thinking ?? '',
          ...(ids.length ? { files: ids } : {}),
          to,
        })
        heardIt(channel, said, key, came.lost)
        const thread = came.ok && came.rev?.startsWith('topic:') ? came.rev : null
        if (thread === null) return { ok: false, said: came.said }
        mine.settled(thread)
        stream.again()
        held.places.at = held.threads.at = 0
        // Beside its channel where there is a beside; where there is none, the channel stays.
        const place = ctx.place()
        const here = place.view === 'threads' && shownOpen === channel && !chan.node.hidden
        if (here && colsNow() === 'three')
          go({ of: channel, at: thread }, place.at === '' ? 'push' : 'replace')
        else ctx.paint()
        return { ok: true, said: '' }
      },
      gone() {
        mine.gone()
        if (chosen && !next.has(channel)) next.set(channel, chosen)
        ctx.paint()
      },
    }
  }

  function beginReply(words, thread) {
    const mine = { thread, says: words, at: new Date().toISOString(), done: null }
    replies.push(mine)
    if (thread === ctx.place().at) end.reset()
    ctx.paint()
    return {
      async send({ ids, to }) {
        const asked = `${words}\n${to}`
        const key = keyFor(thread, asked)
        const answer = await ctx.ask('POST', '/api/ask/thread', {
          was: 'thread',
          key,
          rev: ctx.revOf(),
          thread,
          said: words,
          ...(ids.length ? { files: ids } : {}),
          to,
        })
        heardIt(thread, asked, key, answer.status === 0)
        const ok = answer.status === 200 && answer.body?.did !== false
        if (ok) {
          mine.done = Date.now()
          held.thread.at = 0
          stream.again()
          ctx.paint()
        }
        const lost = 'No answer came. Send again: it is said once.'
        return { ok, said: ok ? '' : answer.status === 0 ? lost : ctx.sentence(answer) }
      },
      gone() {
        replies = replies.filter((one) => one !== mine)
        ctx.paint()
      },
    }
  }

  // ── the menus ──
  /** What a choice in the model menu is kept as until it is sent. */
  const asModel = (one) =>
    one?.model || one?.account || one?.thinking
      ? { asked: one.model, account: one.account, thinking: one.thinking, from: 'thread' }
      : null
  async function nextModel(from) {
    const channel = shownOpen
    ;(await restOf()).modelMenu(from, {
      thread: null,
      channel,
      chosen: asModel(next.get(channel)),
      pick: (choice) => {
        next.set(channel, { ...next.get(channel), label: undefined, ...choice })
        ctx.paint()
      },
    })
  }
  async function threadModel(from) {
    const thread = held.thread.body?.thread
    if (!thread) return
    ;(await restOf()).modelMenu(from, {
      thread,
      pick: async ({ label: _label, ...choice }) =>
        ctx.announce((await act(thread, 'model', '', choice)).said),
    })
  }
  /** One of a channel's settings, written against its `rev` as drawn. */
  async function setChannel(verb, channel, body) {
    const sent = { machine: 'here', was: channel.rev, key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, verb, { ...sent, channel: channel.key, ...body })
    ctx.announce(came.said)
    held.places.at = 0
    ctx.paint()
  }
  /** A channel's ⋯: how it is read, what new agents in it run on, and its bell. */
  async function channelMenu() {
    const channel = channelAt()
    if (channel === null) return
    const made = await restOf()
    made.channelMenu(chanMore, channel, {
      mute: async () => {
        const change = channel.muted ? 'unmute' : 'mute'
        ctx.announce((await channelAct(ctx, channel.rev, { change, channel: channel.key })).said)
        held.places.at = 0
        ctx.paint()
      },
      model: () =>
        void made.modelMenu(chanMore, {
          thread: null,
          channel: channel.key,
          chosen: channel.model?.from === 'channel' ? { ...channel.model, from: 'thread' } : null,
          pick: ({ model = '', account = '', thinking = '' }) =>
            setChannel('channelmodel', channel, { model, account, thinking }),
        }),
    })
  }
  /** ⋯: pin, the bell, another channel, its agent, and what it knows. */
  async function threadMenu() {
    const view_ = held.thread.body
    const thread = view_?.thread
    const row = taskRow(thread)
    ;(await restOf()).threadMenu(more, view_, {
      act,
      agentAct,
      pin: () => pinIt(),
      link: pressesOf(view_?.thread, held.places.body?.channels).link,
      agent: row === null ? null : pathOf({ ...HOME, task: row.id }),
      // The row under its first message has it too, a long way up in a long one.
      runs: ownRuns(thread) ? chipOf(thread, channelAt(thread?.home), held.places.body) : null,
      model: () => void threadModel(more),
      about: headOf(thread, held.places.body?.channels, owners).where,
      owners,
      open: (task) => ctx.go({ ...HOME, task, machine: ctx.place().machine }, 'push'),
    })
  }
  /** Whose the open channel is, given to another. */
  async function ownerIt() {
    const channel = channelAt()
    if (channel)
      await giveChannel({ ctx, channel, owners, press: chan.whose.press }, await restOf())
    held.places.at = held.thread.at = 0
    ctx.paint()
  }

  // ── what is done to a thread ──
  /** A thread's own press — pin, mute, seen, model — against its `rev` as drawn. */
  async function act(thread, change, channel = '', choice = null) {
    const came = await deliver(ctx, 'thread', {
      machine: 'here',
      key: keyOf(),
      rev: ctx.revOf(),
      was: thread.rev,
      change,
      thread: thread.key,
      channel,
      ...(choice ?? {}),
    })
    held.places.at = held.threads.at = held.thread.at = 0
    stream.again()
    ctx.paint()
    return came
  }
  async function pinIt() {
    const thread = held.thread.body?.thread
    if (thread) ctx.announce((await act(thread, thread.pinned ? 'unpin' : 'pin')).said)
  }
  /** Its orchestrator's answer, its topic's own agent, or else its task's, as the agent's own Stop does. */
  async function stopIt() {
    const thread = held.thread.body?.thread
    if (pressesOf(thread).stop || answeringIn(held.thread.body)) return agentAct(thread, 'stop')
    ctx.announce((await press(ctx, taskRow(thread), 'stop')).said)
    held.thread.at = 0
    ctx.paint()
  }
  /** A topic's own agent stopped, or started fresh told only the thread. */
  async function agentAct(thread, change) {
    const sent = { machine: 'here', was: thread?.rev, key: keyOf(), rev: ctx.revOf() }
    ctx.announce((await deliver(ctx, 'threadagent', { ...sent, change, thread: thread.key })).said)
    held.thread.at = 0
    ctx.paint()
  }
  const taskRow = (thread) => ctx.rows().find((row) => row.id === thread?.task && row.task) ?? null

  async function read(kind, path, now) {
    const one = held[kind]
    if (one.reading || (one.path === path && now - one.at < AGAIN_MS)) return
    if (one.path !== path) one.body = null
    const from = Date.now()
    Object.assign(one, { path, at: now, reading: true })
    const answer = await askInTime(ctx.ask, path)
    one.reading = false
    if (one.path !== path) return ctx.paint()
    if (answer.status === 200) one.body = answer.body
    one.why = answer.status === 200 ? (answer.body?.why ?? '') : readSaid(answer, ctx.sentence)
    // What was said here before this read began is in it.
    if (kind === 'thread' && answer.status === 200)
      replies = replies.filter((each) => each.done === null || each.done > from)
    ctx.paint()
  }

  /** Every channel's unread threads, as many pages of them as were asked for. */
  async function readUnread(now) {
    const one = held.unread
    if (one.reading || now - one.at < AGAIN_MS) return
    Object.assign(one, { at: now, reading: true })
    let body = null
    let answer
    for (let n = 0; n < newsPages && (body === null || body.left > 0); n += 1) {
      const after = body?.threads.at(-1)?.thread.key
      answer = await askInTime(ctx.ask, threadsPath('unread threads', { after }))
      if (answer.status !== 200) break
      body = { ...answer.body, threads: [...(body?.threads ?? []), ...answer.body.threads] }
    }
    one.reading = false
    if (body !== null) one.body = body
    one.why = answer.status === 200 ? '' : readSaid(answer, ctx.sentence)
    ctx.paint()
  }

  const sendRead = (body) =>
    deliver(ctx, 'catchup', { machine: 'here', was: '-', rev: ctx.revOf(), ...body })
  /** What a thread held that was new, read up to the last line that was on the screen. */
  async function readTo(thread, line) {
    await sendRead({ key: keyOf(), change: 'read', thread, line })
    stale()
  }
  /** What counts as new changed: everything that says so is read again. */
  function stale() {
    for (const one of Object.values(held)) one.at = 0
    stream.again()
    ctx.paint()
  }

  /** Catching up, read the first time it is opened. */
  let caught = null
  let catching = null
  const catchingUp = () => {
    catching ??= Promise.all([
      import('./catch-up.js'),
      sheetRead('catch-up-sheet', 'catch-up.css'),
    ]).then(
      ([made]) => {
        caught = made.catchUp(ctx, cards, {
          row: lineRow,
          fill: lineFill,
          owners: () => owners,
          sent: sentIn,
          reply: beginReply,
          open: (thread) => go({ of: CATCH_UP, at: thread }, ctx.place().at ? 'replace' : 'push'),
          list: () => go({ of: UNREAD, at: '' }, 'replace'),
          send: sendRead,
          marked: stale,
        })
        ctx.paint()
      },
      (err) => {
        catching = null
        ctx.announce(`Catch up could not be read (${err?.message ?? err}).`)
      },
    )
  }

  // ── drawing ──
  /** The channels, as Slack's: a name, bold where something is new, and how many threads you follow have it. */
  function drawSide(place, open, now, one) {
    keyed(
      groups,
      sectionsOf(railOf(held.places.body), { one, now, owners }),
      (each) => each.key,
      (each) => {
        const head = el(each.channel ? 'a' : 'h4', { class: 'th-group-hd' })
        if (each.channel)
          into(
            head,
            el('span', { class: 'th-g', text: '#' }),
            el('span'),
            el('span', { class: 'th-age' }),
            el('span', { class: 'th-n' }),
            el('span', { class: 'th-group-sub' }),
          )
        const add =
          each.owner && !each.owner.gone
            ? button('+', {
                kind: 'bare th-i',
                label: `New channel for ${each.name}`,
                does: () => make.open(each.owner.id),
              })
            : null
        return into(
          el('section', { class: 'th-group' }),
          into(el('div', { class: 'th-group-top' }), head, add),
        )
      },
      (node, each) => {
        const top = node.firstChild
        const head = top.querySelector('.th-group-hd')
        classOn(node, 'is-owner', each.owner !== undefined)
        markIn(top, each.owner)
        if (!each.channel)
          return void textIn(head, each.owner?.gone ? `${each.name} · nobody answers` : each.name)
        const [, word, age, n, under] = head.children
        textIn(word, each.channel.name)
        textIn(age, each.asks ? 'asks you' : each.age)
        age.dataset.tone = each.asks ? 'need' : ''
        textIn(n, smallCount(each.channel.n))
        textIn(under, each.under)
        hrefIn(head, at(place, { of: each.key }))
        const on = open === each.key
        classOn(head, 'on', on)
        classOn(head, 'is-loud', each.channel.loud)
        classOn(head, 'is-muted', each.channel.muted === true)
        head.toggleAttribute('aria-current', on)
      },
    )
  }

  /** The row above the channels, and the press beside it: each says what there is, and never a 0. */
  function drawAcross(place) {
    const new_ = held.places.body?.unreadThreads
    textIn(allRow.lastChild, smallCount(new_?.followed ?? 0))
    hrefIn(allRow, at(place, { of: UNREAD }))
    classOn(allRow, 'is-loud', new_ !== undefined)
    classOn(allRow, 'on', across(place))
    allRow.toggleAttribute('aria-current', across(place))
    allTop.hidden = held.places.body === null
    sideCatch.hidden = new_ === undefined || place.of === CATCH_UP
    if (place.of !== UNREAD) {
      stays.clear()
      newsTop = 0
      newsPages = 1
    }
    if (place.of !== CATCH_UP) caught?.leave()
  }

  /** Every channel's unread threads: whose channel, the question, who spoke last and what, how many new. */
  function drawUnread(place, now) {
    void readUnread(now)
    const { body, why } = held.unread
    const drawn = unreadRows(body?.threads ?? [], stays, now)
    keyed(
      newsRows,
      drawn,
      (one) => one.key,
      (one) =>
        one.head
          ? into(el('li'), el('h4', { text: one.head }))
          : into(
              el('li'),
              into(
                el('a', { class: 'th-row' }),
                into(
                  el('span', { class: 'th-r1' }),
                  el('span', { class: 'th-in' }),
                  el('em', { class: 'th-tag' }),
                  el('span', { class: 'th-age' }),
                ),
                el('b'),
                into(
                  el('span', { class: 'th-r1' }),
                  into(el('span', { class: 'th-r2' }), el('span', { class: 'th-who' }), el('span')),
                  el('span', { class: 'th-new' }),
                ),
              ),
            ),
      (item, one) => {
        if (one.head) return
        const link = item.firstChild
        const [top, title, foot] = link.children
        const [channel, tag, age] = top.children
        textIn(channel, one.under)
        textIn(tag, one.made ? 'automation' : '')
        textIn(age, one.age)
        textIn(title, one.title)
        textIn(foot.firstChild.firstChild, one.who ? `${one.who}:` : '')
        textIn(foot.firstChild.lastChild, one.says)
        textIn(foot.lastChild, one.fresh)
        hrefIn(link, at(place, { of: UNREAD, at: one.key }))
        classOn(link, 'is-loud', one.loud)
        classOn(link, 'on', one.key === place.at)
        link.toggleAttribute('aria-current', one.key === place.at)
      },
    )
    newsMore.hidden = !(body?.left > 0)
    if (news.scrollTop !== newsTop) news.scrollTop = newsTop
    return { reading: body === null && !why, empty: drawn.length === 0, why }
  }

  /** What stands where a channel does for all of them, and what its head says. */
  function drawAll(place, now) {
    const cu = place.of === CATCH_UP
    if (cu && caught === null) catchingUp()
    const said = cu ? caught?.update(now) : null
    const drawn = cu ? { reading: true, why: '', ...said } : drawUnread(place, now)
    for (const one of [page, stream.node, stream.newer, chanBox.node]) one.hidden = true
    news.hidden = cu || drawn.empty
    cards.hidden = !cu || !caught
    chan.waits(drawn.reading, 'Loading threads…')
    chan.none.say(
      !drawn.reading && drawn.empty && !drawn.why,
      'Nothing unread',
      'Threads you follow, and any with something new, are here.',
    )
    textIn(chan.said, drawn.why)
    const name = cu ? 'Catch up' : 'Threads'
    chan.named(name)
    chan.whose.draw(null)
    textIn(chan.sub, said?.sub ?? '')
    chanCatch.hidden = cu || !(held.unread.body?.unread > 0)
    readAll.hidden = said?.all !== true
    return { name, sub: said?.sub ?? '' }
  }

  /** A channel's threads as a list, in the order chosen, then Archived and its Automations. */
  function drawList(place, open, now, by) {
    read('threads', threadsPath('threads', { channel: open }), now)
    const { body: answer, why } = held.threads
    const threads = pinnedFirst(sortedBy(answer?.threads ?? [], by))
    keyed(
      rows,
      threads,
      (one) => one.key,
      () => rowNode(true),
      (item, one) =>
        rowFill(
          item,
          factsOf(one, now),
          at(place, { of: open, at: one.key }),
          one.key === place.at,
        ),
    )
    // Archived, folded at the foot: drawn by the read-later half once there is any.
    archived.hidden = !(answer?.archived?.length > 0)
    if (!archived.hidden)
      void restOf().then((made) =>
        made.archived(answer, (key) => at(place, { of: open, at: key }), now),
      )
    const clocks = automationRows(answer)
    textIn(autoHead, clocks.length > 0 ? 'Automations' : '')
    keyed(
      autoRows,
      clocks,
      (one) => one.key,
      () =>
        into(
          el('li'),
          into(el('a', { class: 'th-row' }), el('b'), el('span', { class: 'th-age' })),
        ),
      (item, one) => {
        textIn(item.firstChild.firstChild, one.name)
        textIn(item.firstChild.lastChild, one.project)
        const part = { ...AUTOMATIONS, project: one.project, machine: place.machine }
        hrefIn(item.firstChild, pathOf({ ...HOME, ...part }))
      },
    )
    const left = answer?.left ?? 0
    return {
      reading: answer === null && !why,
      empty: threads.length === 0,
      why: why || (left > 0 ? `${left} earlier threads are not shown.` : ''),
    }
  }

  /** The orchestrator words that name nobody ask. */
  const asksIn = (owned) => owned?.owner.name ?? 'Tade'

  /** How a message works, as an empty box says it: whole, or shorter where that does not fit. */
  const howTo = (owned, lists) =>
    owned?.box
      ? [owned.box, 'Nobody answers here']
      : [
          `Ask ${asksIn(owned)} (@tade) · @name asks an agent instead · / ${lists}`,
          `Ask ${asksIn(owned)} (@tade) · @name asks an agent`,
          `Ask ${asksIn(owned)} · @name asks an agent`,
          `Ask ${asksIn(owned)} (@tade)`,
          `Ask ${asksIn(owned)}`,
        ]

  /** The channel: its messages, or its threads as a list; and what its box says. */
  function drawChannel(place, open, now) {
    const channel = channelAt(open)
    const by = kept.sort[open] ?? 'sent'
    const listed = open !== '' && (by !== 'sent' || stream.off(open))
    const drawn = listed
      ? drawList(place, open, now, by === 'sent' ? 'recent' : by)
      : open === ''
        ? { reading: held.places.body === null && !held.places.why, empty: true, why: '' }
        : stream.update(open, place.at, now, owners)
    page.hidden = !listed
    news.hidden = cards.hidden = chanCatch.hidden = readAll.hidden = true
    stream.node.hidden = listed || drawn.empty
    if (stream.node.hidden) stream.newer.hidden = true
    const chosen = next.get(channel?.key)
    chan.waits(drawn.reading && drawn.empty, 'Loading messages…')
    chan.none.say(
      !drawn.reading && drawn.empty && !drawn.why,
      open === '' ? 'Pick a channel' : 'Start the first thread',
      channel === null
        ? ''
        : `${asksIn(answersIn(null, channel, owners))} answers what you write in # ${channel.name}, in a thread under it. @name asks an agent instead.`,
      channel === null ? [] : STARTS,
    )
    textIn(chan.said, drawn.why)
    const name = channel ? `# ${channel.name}` : ''
    chan.named(name)
    const owned = answersIn(null, channel, owners)
    chan.whose.draw(owned, 'page', open === held.places.body?.default)
    textIn(chan.sub, channel?.muted ? 'muted' : '')
    chanBox.node.hidden = channel === null
    const mine = asModel(chosen)
    const base = chipOf(null, channel, held.places.body)
    chanBox.update(open, {
      box: howTo(owned, 'skills'),
      asks: { name: asksIn(owned), none: owned?.box ?? '' },
      model:
        base === null || onPocket()
          ? null
          : mine
            ? { said: chosen.label ?? chosen.model ?? base.said, told: true }
            : base,
    })
    return { name, sub: channel?.muted ? 'muted' : '' }
  }

  /** What was replied in a thread and is in no read of it yet, as its messages. */
  const sentIn = (thread) =>
    replies
      .filter((each) => each.thread === thread)
      .map((one, n) => ({
        key: `sent:${n}:${one.at}`,
        author: 'You',
        by: 'you',
        at: one.at,
        clock: '',
        exact: '',
        words: [{ kind: 'said', says: one.says, files: [], names: [] }],
        sending: one.done === null,
      }))

  /** The rows of a thread: its messages by day, what is new under a rule, then what waits for an answer. */
  function linesOf(answer, thread, now) {
    // The first unread as the thread opened, its rule kept there until the thread is left.
    if (thread && newFrom?.thread !== thread.key)
      newFrom = { thread: thread.key, line: firstNew(answer), aimed: false }
    const said = [...messagesOf(answer, owners, now, newFrom?.line), ...sentIn(ctx.place().at)]
    const out = []
    // Today goes without saying at a thread's top; begun before it, its first day has its heading.
    let last = dayOf(now, now)
    // Its first message, set apart: when it was said is in its own head, with the day.
    const opens = !(answer?.left > 0) && said[0]?.author !== undefined
    if (!opens && thread) out.push({ key: 'replies', replies: true })
    for (const [n, one] of said.entries()) {
      if (n === 0 && opens) {
        out.push({ ...one, root: true }, { key: 'replies', replies: true })
        last = dayOf(one.at, now)
        continue
      }
      const day = dayOf(one.at, now)
      const fresh = one.fresh === true
      if (day !== last) out.push({ key: `day:${day}`, day, fresh })
      else if (fresh) out.push({ key: 'new', day: '', fresh })
      last = day
      out.push(one)
    }
    const asks = asksOf(answer)
    // Its own agent at work on what nobody is said to wait for: a row in its state word.
    if (inTurn(thread) && !asks.some((ask) => ask.own && !ask.failed))
      out.push({ key: 'ask:doing', ask: { failed: false, why: '', said: typingOf(thread) } })
    out.push(...asks.map((ask) => ({ key: `ask:${ask.line}:${ask.to}:${ask.failed}`, ask })))
    return { out, keys: said.map((one) => one.key) }
  }

  function lineRow(one) {
    if (one.day !== undefined) return dayRow()
    if (one.replies)
      return into(
        el('li', { class: 'th-replies' }),
        el('b'),
        into(el('span', { class: 'th-st' }), markOf('off'), el('span')),
        button('', {
          kind: 'bare th-chip-model',
          does: (event) => void threadModel(event.currentTarget),
        }),
      )
    if (one.ask !== undefined)
      return into(
        el('li', { class: 'th-ask' }),
        into(el('span', { class: 'th-st' }), markOf('off'), el('span')),
        el('span', { class: 'quiet' }),
        button('Try again', {
          does: async () => {
            const thread = held.thread.body?.thread
            const choice = { answers: one.ask.line }
            if (thread) ctx.announce((await act(thread, 'retry', '', choice)).said)
          },
        }),
      )
    if (one.job !== undefined) {
      const by = { by: 'agent', author: jobOf(one.job, 0).name }
      // Its clock moves every second, which nobody wants read out: its milestones are lines.
      return into(
        el('li', { class: 'th-job-row', attrs: { 'aria-live': 'off' } }),
        faceOf(by),
        into(
          el('div'),
          into(
            el('p'),
            el('b', { class: nameTone(by), text: by.author }),
            el('em', { class: 'th-tag', text: tagOf(by) }),
            timeShown(
              el('time', { class: 'quiet' }),
              one.at,
              clockOf(one.at),
              exactSaid(one.at, Date.now()),
            ),
          ),
          into(
            el('a', { class: 'th-job' }),
            into(el('span'), markOf('off'), el('b')),
            into(el('span'), el('span', { class: 'th-st' }), el('span', { class: 'quiet' })),
            el('span', { class: 'th-steps' }),
            el('span', { class: 'quiet' }),
          ),
        ),
      )
    }
    const who = into(el('p'), el('b', { class: nameTone(one), text: one.author }))
    // Its clock, with its whole moment a hover, a focus or a held touch away (`timeShown`).
    const when = one.root ? whenSaid(one.at, Date.now()) : one.clock
    into(
      who,
      el('em', { class: 'th-tag', text: tagOf(one) }),
      timeShown(el('time', { class: 'quiet' }), one.at, when, one.exact),
    )
    return into(
      el('li', {
        class: [one.sending && 'is-sending', one.root && 'is-root'].filter(Boolean).join(' '),
      }),
      faceOf(one),
      into(el('div'), who, el('div')),
    )
  }

  function lineFill(item, one, now) {
    if (one.day !== undefined) return dayFill(item, one)
    if (one.replies) return drawReplies(item)
    if (one.ask !== undefined) {
      const [words, why, again] = item.children
      groupIn(words.firstChild, one.ask.failed ? 'fail' : 'work')
      words.firstChild.setAttribute('aria-hidden', 'true')
      textIn(words.lastChild, one.ask.said)
      textIn(why, one.ask.why)
      classOn(item, 'is-failed', one.ask.failed)
      again.hidden = !one.ask.failed
      return
    }
    if (one.job !== undefined) {
      const job = jobOf(one.job, now)
      const card = item.lastChild.lastChild
      const [named, goes, steps, about] = card.children
      card.dataset.tone = goes.firstChild.dataset.tone = job.tone
      groupIn(named.firstChild, job.group)
      named.firstChild.setAttribute('aria-hidden', 'true')
      textIn(named.lastChild, job.title)
      textIn(goes.firstChild, job.said)
      textIn(goes.lastChild, [job.worked, job.steps].filter(Boolean).join(' · '))
      keyed(
        steps,
        job.list.map((step, n) => ({ ...step, n })),
        (step) => step.n,
        () => into(el('span'), markOf('off'), el('span')),
        (row, step) => {
          groupIn(row.firstChild, { doing: 'work', done: 'done' }[step.state] ?? 'queue')
          textIn(row.lastChild, step.text)
        },
      )
      textIn(about, `${job.about} · Open agent ›`)
      return hrefIn(card, pathOf({ ...HOME, task: one.job.task, machine: ctx.place().machine }))
    }
    // Each of its words a block of its own: an agent's or Tade's as markdown, its paragraphs and
    // lists with their gaps; the person's as typed. Every one is whole, however long.
    keyed(
      item.children[1].children[1],
      one.words.map((w, n) => ({ ...w, n })),
      (w) => w.n,
      () => el('div', { class: 'th-w' }),
      (box, w) => {
        const markdown = (w.kind === 'said' || w.milestone === 'finished') && one.by !== 'you'
        // A milestone has its own mark, which says how it went.
        const went = w.kind === 'notice' && !w.milestone ? wentOf(one.by, w.says) : ''
        const quiet = w.kind === 'notice' && went === '' && !w.milestone
        milestoneIn(box, pieceIn(box, { ...w, markdown, quiet }), w)
        reactionIn(box, w.mark)
        box.dataset.went = went
      },
    )
    if (one.card !== undefined) drawCard(item, one.card)
    if (one.root)
      madeIn(
        item.querySelector('.th-tag'),
        held.thread.body?.thread?.automation,
        tagOf(one),
        ctx.place().machine,
      )
  }

  /** The row between a thread's first message and its replies: how many, how its agent stands, what it runs on. */
  function drawReplies(item) {
    const view_ = held.thread.body
    const thread = view_?.thread
    const [count, stands, model] = item.children
    textIn(count, repliesSaid(repliesOf(view_)))
    const { state } = headOf(thread ?? null, null)
    stands.hidden = state === null
    if (state !== null) {
      groupIn(stands.firstChild, state.group)
      stands.firstChild.setAttribute('aria-hidden', 'true')
      textIn(stands.lastChild, state.said)
      stands.dataset.tone = state.tone
    }
    // What it runs on is its own agent's: an orchestrator answers on its own.
    const runs = ownRuns(thread) ? chipOf(thread, channelAt(thread?.home), held.places.body) : null
    model.hidden = runs === null
    textIn(model.querySelector('.btn-words'), runs === null ? '' : `${runs.said} ▾`)
    model.title = runs?.pending ? 'Switches after this turn' : 'What it runs on'
    classOn(model, 'is-told', runs?.told === true)
    item.hidden = count.textContent === '' && stands.hidden && model.hidden
  }

  function drawThread(place, now) {
    read('thread', threadsPath('thread', { thread: place.at }), now)
    const answer = held.thread.body
    const thread = answer?.thread ?? null
    const channels = held.places.body?.channels
    const can = pressesOf(thread, channels)
    more.hidden = thread === null
    const answering = answeringIn(answer)
    stop.setAttribute('aria-label', answering ? 'Stop the answer' : 'Stop its agent')
    stop.hidden =
      !can.stop && !answering && standing(taskRow(thread), 'stop', ctx.session()).kind !== 'yes'
    if (lines.dataset.of !== place.at) end.reset()
    lines.dataset.of = place.at
    const { out, keys } = linesOf(answer, thread, now)
    keyed(
      lines,
      out,
      (one) => one.key,
      lineRow,
      (item, one) => lineFill(item, one, now),
    )
    // Opened where what is new in it starts: its NEW rule, or its first message where all of it is.
    if (newFrom?.line && !newFrom.aimed) {
      newFrom.aimed = true
      const n = out.findIndex((one) => one.fresh)
      if (n >= 0) end.from(lines.children[n])
    }
    end.drawn(keys)
    // Looked at, once its newest line is on a screen somebody has in front of them: read to there.
    const line = answer?.unseen?.upTo
    const mark = thread && `${thread.key}@${line}`
    if (
      line !== undefined &&
      !seen.has(mark) &&
      end.at() &&
      document.visibilityState !== 'hidden'
    ) {
      seen.add(mark)
      void readTo(thread.key, line)
    }
    const { why } = held.thread
    main.waits(answer === null && !why, 'Loading thread…')
    main.none.say(answer !== null && thread === null && !why, 'This thread is not here')
    const left = answer?.left ?? 0
    textIn(main.said, why || (left > 0 ? `${left} earlier lines are not shown.` : ''))
    // Two things and no more: that it is a thread, and of which channel. Its own title is its first words.
    main.named('Thread', thread?.title)
    const home = channels?.find((one) => one.key === thread?.home)
    const in_ = home ? `# ${home.name}` : (thread?.project ?? '')
    const owned = answersIn(thread, channelAt(thread?.home), owners)
    main.whose.draw(thread ? owned : null, 'thread', false)
    textIn(main.sub, owned === null ? in_ : '')
    mainBox.node.hidden = thread === null && answer !== null
    mainBox.update(place.at, {
      box: thread === null ? [''] : howTo(owned, 'commands'),
      asks: { name: asksIn(owned), none: owned?.box ?? '' },
      // What its own agent runs on is in the row under its first message; here, only what one that
      // `@agent` would start is to run on.
      model:
        ownRuns(thread) || onPocket()
          ? null
          : chipOf(thread, channelAt(thread?.home), held.places.body),
    })
    return { name: 'Thread', sub: owned?.said ?? in_, whole: thread?.title }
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
    // What it is about opens rendered, its answers with it, and Back is its card in the Inbox.
    const about = row?.kind === 'doc' ? row.doc : (row?.waiting?.about ?? null)
    const on = about === null ? null : docSaid(row, about)
    const reads = el('a', { class: 'th-card-doc' })
    if (on !== null) {
      into(reads, icon('file'), el('b', { text: on.name }), el('span', { text: on.kind }))
      reads.setAttribute('aria-label', `Open ${on.name}, ${on.kind}`)
      reads.setAttribute(
        'href',
        pathOf({ ...HOME, item: itemIdOf(row), task: docIdOf(about.task, about.name) }),
      )
    }
    const said_ = [also.textContent, reads.textContent, ...answers.map((one) => one.word)].join(
      '\n',
    )
    if (node.dataset.said === said_) return
    node.dataset.said = said_
    const presses = answers.map((one) => {
      const press_ = button(`${one.word}${one.main ? ' ★' : ''}`, { kind: one.main ? 'main' : '' })
      press_.addEventListener('click', async () => {
        press_.disabled = true
        ctx.announce((await one.go())?.said ?? '')
        held.thread.at = 0
        ctx.paint()
      })
      return press_
    })
    node.replaceChildren(...(about === null ? [] : [reads]), ...presses, also)
  }

  /**
   * How many columns there is room for: `one` where Agents is one screen (a phone, a Duo closed or
   * upright), `fold` where a browser says its two halves, else `three` or `two` by the room this
   * place really has beside the channels. A Duo open whose browser says no halves is `two`.
   */
  function colsNow() {
    const aside = document.documentElement?.classList?.contains('has-aside') === true
    const split = screenIs(SPLIT) && !aside
    if (split) return 'fold'
    if (screenIs('(max-width: 720px)')) return 'one'
    const width = grid.clientWidth || (screenIs('(min-width: 1180px)') ? BOTH + SIDE : 0)
    const list = Number.parseFloat(document.body?.style?.getPropertyValue?.('--w-side')) || SIDE
    return width - (kept.side ? 0 : list) >= BOTH ? 'three' : 'two'
  }

  /** Which columns are drawn for where the address is: the rest are put away whole. */
  function layout(cols, place) {
    const thread = place.at !== ''
    const depth = thread ? 'thread' : place.of !== '' ? 'list' : 'rail'
    const show =
      cols === 'one'
        ? [{ rail: 'side', list: 'chan', thread: 'main' }[depth]]
        : [
            // With room for two the channels stay, and a thread takes its channel's place.
            (cols === 'fold' || !kept.side) && 'side',
            (!thread || (cols === 'three' && !whole)) && 'chan',
            thread && 'main',
          ].filter(Boolean)
    side.hidden = !show.includes('side')
    chan.node.hidden = !show.includes('chan')
    main.node.hidden = !show.includes('main')
    grid.dataset.show = show.join(' ')
    grid.dataset.cols = cols
    grid.dataset.depth = shell.node.dataset.depth = depth
    return depth
  }

  /** What `last` opened, until it is known to be there still: `{ of, at }`, else null. */
  let landed = null
  /** This machine's alone is kept, as another's channels are not these. */
  const ours = (place) => (place.machine ?? 'here') === 'here'

  /**
   * Where the bare address opens: the channels themselves on one screen (`one`); beside them, what
   * was open here last on this device, and the first channel where nothing was, or where that is
   * gone or archived. An address that names a channel or a thread is never moved.
   * True where it went somewhere else, which draws again.
   */
  function lands(place, one, first) {
    const channels = held.places.body?.channels
    if (place.of === '' && place.at === '') {
      if (one) return false
      const last = ours(place) ? kept.last : undefined
      if (last === undefined && first === '') return false
      landed = last ?? null
      go(last ?? { of: first, at: '' }, 'replace')
      return true
    }
    if (landed !== null && (landed.of !== place.of || landed.at !== place.at)) landed = null
    const thread = held.thread.path === threadsPath('thread', { thread: place.at }) && held.thread
    const gone =
      (channels !== undefined && !channels.some((each) => each.key === place.of)) ||
      (place.at !== '' &&
        thread?.body &&
        (!thread.body.thread || thread.body.thread.state === 'archived'))
    if (landed !== null && gone && first !== '') {
      landed = null
      go({ of: first, at: '' }, 'replace')
      return true
    }
    // Known to be there: archived from here on it stays where somebody archived it.
    if (channels !== undefined && (place.at === '' || thread?.body)) landed = null
    // A thread's link may name no channel: its own is the level above it.
    const home = thread?.body?.thread?.key === place.at ? thread.body.thread.home : null
    if (place.of === '' && channels?.some((each) => each.key === home)) {
      go({ of: home }, 'replace')
      return true
    }
    const same = kept.last?.of === place.of && kept.last.at === place.at
    if (place.of !== '' && !across(place) && ours(place) && !same) {
      kept.last = { of: place.of, at: place.at }
      keepThreads(kept)
    }
    return false
  }

  function update(given) {
    const { now } = given
    const place = given.place.at === DRAFT ? { ...given.place, at: '' } : given.place
    const cols = colsNow()
    const one = cols === 'one'
    owners = ownersOf(held.places.body)
    read('places', threadsPath('places'), now)
    const first = railOf(held.places.body).channels[0]?.key ?? ''
    if (lands(place, one, first)) return
    if (place.at === '') whole = false
    // Beside the list a channel is always open, the default one first; a thread is over its own.
    const its = held.thread.body?.thread
    const home = its?.key === place.at ? its.home : null
    const open = across(place) ? '' : place.of || home || (one && place.at === '' ? '' : first)
    if (open !== '') shownOpen = open
    else if (shownOpen === '') shownOpen = first
    if (place.at === '') Object.assign(held.thread, { body: null, path: '' })
    const depth = layout(cols, place)
    classOn(shell.node, 'th-one', one)
    drawSide(place, open, now, one)
    drawAcross(place)
    sideWait.hidden = held.places.body !== null || held.places.why !== ''
    const draws = across(place) ? drawAll : (where, when) => drawChannel(where, open, when)
    const channel = chan.node.hidden ? null : draws(place, now)
    const thread = main.node.hidden ? null : drawThread(place, now)
    if (thread === null) newFrom = null

    // The presses that depend on what is beside what.
    toChan.setAttribute('aria-label', across(place) ? 'Back' : 'Back to the channel')
    toChan.hidden = one || !chan.node.hidden
    full.hidden = cols !== 'three'
    full.setAttribute('aria-label', whole ? 'Show the channel beside it' : 'Full width')
    full.setAttribute('aria-pressed', String(whole))
    close.hidden = cols !== 'three'
    const unfoldAt = chan.node.hidden ? main.head : chan.head
    if (unfold.parentNode !== unfoldAt) unfoldAt.prepend(unfold)
    unfold.hidden = !kept.side || one || cols === 'fold'
    foldSide.hidden = one || cols === 'fold'

    // One head, as Slack's: on one screen it is the screen's own, which says where you are, and its
    // back arrow goes up a level. The home says Threads alone: never a count, never projects.
    const shown = thread ?? channel
    const inHead = one && depth !== 'rail'
    chan.head.hidden = one && owners === null
    main.head.hidden = one
    topHeading(chan.title, !one && thread === null)
    topHeading(main.title, !one)
    const headed = inHead ? shown.name : 'Threads'
    textIn(shell.title, headed)
    const whole_ = (inHead && shown.whole) || headed
    if (shell.title.title !== whole_) shell.title.title = whole_
    textIn(shell.sub, inHead ? shown.sub : held.places.why)
    classOn(shell.node, 'th-in-head', inHead)
    const putIn = (parent, ...nodes) => {
      for (const node of nodes) if (parent && node.parentNode !== parent) parent.append(node)
    }
    if (one) putIn(shell.acts, newThread, chanCatch, readAll, chanMore, stop, more)
    else {
      putIn(makes, newThread)
      putIn(chan.acts, chanCatch, readAll, chanMore)
      if (stop.parentNode !== main.acts) main.acts.prepend(stop)
      if (more.parentNode !== main.acts) close.before(more)
    }
    newThread.hidden = one && depth !== 'rail'
    chanMore.hidden = open === '' || (one && depth !== 'list')
    if (depth !== 'thread') stop.hidden = more.hidden = true
    // One head for every depth there: what acts on the list in the middle shows over it alone.
    if (one && depth !== 'list') chanCatch.hidden = readAll.hidden = true
    newChannel.hidden = one
    // Where each orchestrator heads its own channels, its `+` makes one there.
    addChannel.hidden = held.places.body === null || owners !== null
    make.draw()
    const makeAt = one && owners === null ? addChannel : groups
    if (make.node.nextSibling !== makeAt) makeAt.before(make.node)
    // The home has Tade's mark, not a way back.
    brand.hidden = !one || depth !== 'rail'
    if (backOf) backOf.hidden = one && depth === 'rail'
  }

  return {
    node: shell.node,
    title: shell.title,
    update,
    type: () => (main.node.hidden ? chanBox : mainBox).focus(),
    fold: () => (['one', 'fold'].includes(colsNow()) ? undefined : fold()),
    titled: () => colsNow() === 'one',
    close() {},
  }
}
