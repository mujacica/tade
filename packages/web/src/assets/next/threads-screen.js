// The Threads place, read when first opened (design `threads-ux-pass` §2, D2):
// Claude Desktop's two columns where there is room — a sidebar of Recent, Pinned
// and each channel's newest threads, and the thread, a channel's page or a draft
// beside it, a thread read from a channel beside that channel's page, as Slack's, or across the
// whole width — and Slack's drill-down where there is not, one level under one
// head. A foldable open is the two columns, one each side of its hinge.
//
// **New thread is a draft** (§3): an empty conversation with its box focused,
// held on this device alone; the first send starts the thread and its agent in
// one act, and a draft left empty is dropped with nothing written.
//
// **A question is drawn once**, answered by the Inbox card's own press (`cardActsOf`). Search,
// the sort, model and bell menus and Archived are read when first wanted (`threads-find.js`).

import { keyOf } from '../controls.js'
import { wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, placeholderOn, textIn } from '../dom.js'
import { deliver, press, standing } from './acts.js'
import { SPLIT } from './aside.js'
import { boxClipOf } from './box-clip.js'
import { askInTime, readSaid } from './in-time.js'
import { cardActsOf } from './inbox-press.js'
import { button, topHeading } from './make.js'
import { micOf } from './mic.js'
import { HOME, pathOf } from './place.js'
import { filesIn } from './talk-row.js'
import {
  answersIn,
  automationRows,
  cardRow,
  channelModelOf,
  chipOf,
  dayOf,
  enterSends,
  factsOf,
  foldBefore,
  headOf,
  isLong,
  keepThreads,
  messagesOf,
  ownersOf,
  pressesOf,
  railOf,
  sectionsOf,
  smallCount,
  sortedBy,
  threadsKept,
  threadsPath,
  typingOf,
} from './threads.js'
import { giveChannel, makingForm, ownerLine } from './threads-owners.js'
import { emptyOf, hrefIn, markIn, metaIn, rowFill, rowNode } from './threads-rows.js'
import { timeShown } from './times.js'
import { triggerOn } from './trigger.js'

/** How often what is open is read again while it is on the screen. */
const AGAIN_MS = 4_000
/** Where an automation is: the Agents side's AUTOMATIONS, in its project. */
const AUTOMATIONS = { view: 'agents', section: 'automations' }
/** How many threads a channel's group shows in the sidebar before `N more`. */
const GROUP_MOST = 5
/** A draft's key in the address: never a thread's, which has a kind before its colon. */
export const DRAFT = 'new'
/** One column at a time: a phone either way up, or a foldable closed. Two on a desk and a foldable open. */
const oneNow = () =>
  globalThis.matchMedia?.('(max-width: 1100px)').matches === true &&
  globalThis.matchMedia?.(SPLIT).matches !== true

/** A foldable open: the channels on one screen, the thread on the other, and no third column. */
const hinged = () => globalThis.matchMedia?.(SPLIT).matches === true

const at = (place, part) => pathOf({ ...HOME, view: 'threads', ...part, machine: place.machine })

/** A node's own child with a class, never a grandchild's. */
const childOf = (node, klass) =>
  [...node.children].find((one) => one.classList.contains(klass)) ?? null

/** `fromSlack`, once it is read (`slack-markdown.js`); null before the screen first opens. */
let slack = null

export function threadsScreen(ctx, shell) {
  if (document.querySelector('.threads-sheet') === null) {
    const attrs = { rel: 'stylesheet', href: '/assets/next/threads.css' }
    const sheet = el('link', { class: 'threads-sheet', attrs })
    // Drawn again once it is laid out, so a conversation opens at its newest message.
    sheet.addEventListener('load', () => ctx.paint())
    into(document.head, sheet)
  }
  // How a thread reads Slack's words, read with the screen and drawn again once here: until
  // then a message is its words as written.
  if (slack === null) {
    slack = (w) => w
    import('../slack-markdown.js').then((one) => {
      slack = one.fromSlack
      ctx.paint()
    })
  }
  const kept = threadsKept()
  const part = (tag, klass, label) => el(tag, { class: klass, attrs: { 'aria-label': label } })
  const grid = el('div', { class: 'th-grid' })
  const side = part('nav', 'th-side', 'Threads')
  const main = part('section', 'th-main', 'Thread')
  // The channel's page beside the thread read from it, as Slack's: its own head, then `page`.
  const beside_ = part('section', 'th-channel', 'Channel')
  into(grid, side, beside_, main)
  shell.scroll.replaceWith(grid)

  // ── the sidebar: its head, search, Recent, Pinned, then each channel as a group ──
  const newThread = button('', {
    kind: 'bare th-i th-new-thread',
    icon: 'edit',
    label: 'New thread',
    does: () => startDraft(),
  })
  const newChannel = button('', {
    kind: 'bare th-i',
    icon: 'hash',
    label: 'New channel',
    does: () => make.open(),
  })
  const foldSide = button('', {
    kind: 'bare th-i th-fold-side',
    icon: 'panel-left',
    label: 'Hide the thread list (⌘.)',
    does: () => fold(),
  })
  const sideHead = into(el('div', { class: 'th-side-hd' }), el('h3', { text: 'Threads' }), foldSide)
  // New channel and New thread: the sidebar's head on two columns (one screen: `update`).
  const makes = into(el('span', { class: 'th-makes' }), newChannel, newThread)
  sideHead.append(makes)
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
  // Search is read the first time it is focused (`threads-find.js`), with the sort menu and Archived.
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
  const making = make.node
  const groups = el('div', { class: 'th-groups' })
  // The channels while they are read: Tade's mark beside its words (`desk.css`'s `.ld-s`).
  const sideWait = el('p', { class: 'quiet ld-s th-wait', text: 'Loading channels…' })
  into(side, sideHead, findBox, hits, making, sideWait, groups, addChannel)

  // ── the main column: a thread's head, its conversation and box; or a channel's page ──
  const head = el('header', { class: 'th-head' })
  const unfold = button('', {
    kind: 'bare th-i th-unfold',
    icon: 'panel-left',
    label: 'Show the thread list (⌘.)',
    does: () => fold(),
  })
  const title = el('h3')
  // One quiet line under the title: its agent's state with the agent rows' mark, then where it is.
  const sub = el('p', { class: 'quiet th-meta' })
  // Its presses as an agent's head has them (`pane.js`): ■ Stop, then ⋯ for the rest — pin, who
  // answers, its bell, another channel, its agent — in away's line icons, never an emoji.
  const stop = button('Stop', {
    kind: 'bare th-stop',
    icon: 'stop',
    label: 'Stop its agent',
    does: () => void stopIt(),
  })
  stop.replaceChildren(into(el('span', { class: 'th-stop-face' }), ...stop.childNodes))
  const more = button('', {
    kind: 'bare th-i th-more-acts',
    icon: 'more',
    label: 'More for this thread',
    does: () => void threadMenu(),
  })
  more.setAttribute('aria-haspopup', 'menu')
  const sortPress = button('Recent activity', {
    kind: 'bare th-sort',
    icon: 'filter',
    does: () => void sortMenu(),
  })
  sortPress.setAttribute('aria-haspopup', 'menu')
  // The thread to the full width and back beside its channel, kept on this device; and closed.
  const widen = button('', {
    kind: 'bare th-i th-widen',
    icon: 'full',
    does: () => {
      kept.wide = !kept.wide
      keepThreads(kept)
      ctx.paint()
    },
  })
  const shut = button('', {
    kind: 'bare th-i th-shut',
    icon: 'close',
    label: 'Close this thread',
    does: () => ctx.go({ ...ctx.place(), of: shownOpen, at: '' }, 'push'),
  })
  const acts = into(el('div', { class: 'th-acts' }), sortPress, stop, more, widen, shut)
  const whose = ownerLine({ sub, change: () => void ownerIt() })
  const headWords = into(el('div', { class: 'th-hd' }), title, whose.node)
  into(head, unfold, headWords, acts)
  const lines = el('ol', { class: 'th-lines', attrs: { 'aria-live': 'polite', tabindex: '0' } })
  const newer = button('', { kind: 'th-newer', does: () => toEnd() })
  newer.hidden = true
  // A channel's page: its threads as three-line rows, its Automations, its Archived (read later).
  const page = el('div', { class: 'th-page' })
  const rows = el('ol', { class: 'th-rows' })
  const archived = el('div', { class: 'th-archived' })
  const autoHead = el('h4')
  const autoRows = el('ul', { class: 'th-autos' })
  into(page, rows, archived, autoHead, autoRows)
  const channelName = el('h3')
  const channelMeta = el('p', { class: 'quiet th-meta' })
  const channelHead = into(
    el('header', { class: 'th-head' }),
    into(
      el('div', { class: 'th-hd' }),
      channelName,
      into(el('div', { class: 'th-under' }), channelMeta),
    ),
  )
  const channelSaid = el('p', { class: 'quiet th-said', attrs: { role: 'status' } })
  into(beside_, channelHead, channelSaid)
  const said = el('p', { class: 'quiet th-said', attrs: { role: 'status' } })
  const none = emptyOf('#')
  // Whatever the main column waits on, Tade's mark in its middle: never a column that looks empty.
  const wait = el('div', { class: 'ld th-wait', attrs: { role: 'status' } })
  const box = el('form', { class: 'th-box' })
  const words = el('textarea', { attrs: { rows: '1', 'aria-label': 'Reply in this thread' } })
  const placeholder = placeholderOn(words)
  const send = button('', { kind: 'main', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  // The model chip (§5.3): what the next turn runs on, the thread's own or its channel's.
  const chip = button('', { kind: 'bare th-chip-model' })
  chip.addEventListener('click', () => void modelMenu())
  const boxSaid = el('p', { class: 'quiet', attrs: { role: 'status' } })
  // Dictation, as on Tade's box and an agent's: the words after what is typed, never sent by it.
  const mic = micOf({ input: words, put: (w) => (words.value = w), say: (w) => textIn(boxSaid, w) })
  // Pictures and files with the words, handed over first (`box-files.js`).
  const files = boxClipOf(ctx, boxSaid)
  const field = el('div', { class: 'th-field' })
  files.into(field, words, into(el('div', { class: 'th-field-go' }), chip, mic.node, send))
  // A draft's line over its box: where it goes, and how it is named.
  const draftSaid = el('p', { class: 'quiet th-draft-said' })
  into(box, draftSaid, field, boxSaid)
  into(main, head, lines, page, none.node, wait, said, newer, box)

  // What whoever the reply goes to can be asked for by name, listed on a slash.
  const slash = triggerOn(words, {
    opens: /^\s*\//,
    sources: (made) => [
      made.slashOf(ctx, () => `/api/thread/skills?thread=${encodeURIComponent(ctx.place().at)}`),
    ],
    over: field,
    put: (said) => {
      words.value = said
    },
    failed: (why) => textIn(boxSaid, why),
  })
  words.addEventListener('input', (event) => slash.typed(event))
  // The box's hint — @tade, / — is said while it is focused, never as its standing words.
  words.addEventListener('focus', () => ctx.paint())
  words.addEventListener('blur', () => ctx.paint())

  /** What was read, the path it was read by, when, and why there is nothing. */
  const held = {}
  for (const kind of ['places', 'threads', 'thread', 'recent'])
    held[kind] = { body: null, path: '', at: 0, why: '', reading: false }
  /** Each channel's threads, as its group draws them: read a few at a time, kept between beats. */
  const lists = new Map()
  let view = null
  /** The orchestrators a channel may belong to, by id (`ownersOf`); null where there is one. */
  let owners = null
  /** The channel drawn now, where a new thread goes. */
  let shownOpen = ''
  /** The key unanswered words went with, so the same words again are one act. */
  let unheard = null
  /** Threads said seen at their newest line: a look is written once. */
  const seen = new Set()
  let atEnd = true
  /** How many lines were on the screen when the reader scrolled up, for `↓ N new`. */
  let readTo = 0
  /** Where the open thread is folded (`foldBefore`), settled as it opens, and whether it was opened out. */
  let fold_ = { of: undefined, before: null, open: false }
  lines.addEventListener('scroll', () => {
    atEnd = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40
    if (atEnd) newer.hidden = true
  })
  const toEnd = () => {
    lines.scrollTop = lines.scrollHeight
    atEnd = true
    newer.hidden = true
  }
  /** The read-later half: search, sort and Archived (`threads-find.js`). */
  let later = null
  const laterOf = async () => {
    later ??= import('./threads-find.js').then(
      (made) => made.threadsFind(ctx, parts),
      (err) => {
        // Asked for again on the next press, and said now rather than going quiet.
        later = null
        ctx.announce(`Search and sorting could not be read (${err?.message ?? err}).`)
        return NONE
      },
    )
    return later
  }
  /** What stands in for the read-later half while it could not be read: each press does nothing. */
  const NONE = {
    search() {},
    sortMenu() {},
    modelMenu() {},
    threadMenu() {},
    ownerMenu() {},
    whoMenu() {},
    archived() {},
  }
  const parts = {
    hits,
    find,
    archived,
    sortPress,
    kept,
    keep: () => keepThreads(kept),
    open: () => shownOpen,
    paint: () => ctx.paint(),
    places: () => held.places.body,
    ownerOf: (id) => owners?.get(id),
    go: (thread, channel) =>
      ctx.go({ ...ctx.place(), of: channel ?? shownOpen, at: thread }, 'push'),
  }
  find.addEventListener('focus', () => void laterOf(), { once: true })
  find.addEventListener('input', async () => (await laterOf()).search(find.value))
  find.addEventListener('keydown', async (event) => {
    if (event.key !== 'Escape') return
    find.value = ''
    ;(await laterOf()).search('')
  })
  async function sortMenu() {
    ;(await laterOf()).sortMenu()
  }
  /** ⋯: pin, who answers, the bell, another channel, its agent, and what it knows. */
  const threadMenu = async () => {
    const view_ = held.thread.body
    const row = taskRow(view_?.thread)
    ;(await laterOf()).threadMenu(more, view_, {
      act,
      agentAct,
      pin: () => pinIt(),
      link: pressesOf(view_?.thread, held.places.body?.channels).link,
      agent: row === null ? null : pathOf({ ...HOME, task: row.id }),
      owners,
      open: (task) => ctx.go({ ...HOME, task, machine: ctx.place().machine }, 'push'),
    })
  }
  async function modelMenu() {
    ;(await laterOf()).modelMenu(chip, {
      thread: held.thread.body?.thread ?? null,
      draft: ctx.place().at === DRAFT,
      pick: (choice) => picked(choice),
    })
  }

  /** ⌘.: the sidebar put away for a full-width thread, and back; kept on this device. */
  function fold() {
    kept.side = !kept.side
    keepThreads(kept)
    ctx.paint()
  }

  // ── the draft: a new thread on this device alone until its first words are sent ──
  /** What the draft will start on, where somebody chose: `{ model, account, thinking }`. */
  let draftModel = null
  function startDraft() {
    making.hidden = true
    ctx.go({ ...ctx.place(), of: shownOpen, at: DRAFT }, 'push')
    globalThis.requestAnimationFrame?.(() => words.focus())
    words.focus()
  }
  /** The first send: the thread and its own agent in one act, named by its words (§3.1). */
  async function begin(said, ids = []) {
    const channel = shownOpen
    const fresh = {
      machine: 'here',
      was: 'new',
      key: unheard?.said === said ? unheard.key : keyOf(),
      rev: ctx.revOf(),
    }
    const body = {
      change: 'start',
      thread: '',
      channel,
      title: '',
      text: said,
      agent: true,
      model: draftModel?.model ?? '',
      account: draftModel?.account ?? '',
      thinking: draftModel?.thinking ?? '',
      ...(ids.length ? { files: ids } : {}),
    }
    const came = await deliver(ctx, 'thread', { ...fresh, ...body })
    unheard = came.lost ? { said, key: fresh.key } : null
    if (!came.ok || !came.rev?.startsWith('topic:')) {
      textIn(boxSaid, came.said)
      return false
    }
    draftModel = null
    held.places.at = held.threads.at = 0
    lists.delete(channel)
    // In place: same column, the words already on the screen as its first line.
    ctx.go({ ...ctx.place(), of: channel, at: came.rev }, 'replace')
    return true
  }
  /** A model picked from the chip: the draft's, or told the live thread (`model`). */
  async function picked(choice) {
    if (ctx.place().at === DRAFT) {
      draftModel = choice
      ctx.paint()
      return
    }
    const thread = held.thread.body?.thread
    if (!thread) return
    const came = await act(thread, 'model', '', choice)
    ctx.announce(came.said)
  }

  /** Whose the open channel is, given to another; in a thread, the way to its channel. */
  async function ownerIt() {
    const place = ctx.place()
    if (place.at !== '') return void ctx.go({ ...place, of: shownOpen, at: '' }, 'push')
    const channel = held.places.body?.channels?.find((one) => one.key === shownOpen)
    if (channel) await giveChannel({ ctx, channel, owners, press: whose.press }, await laterOf())
    held.places.at = held.thread.at = held.recent.at = 0
    ctx.paint()
  }

  /** A thread's own press — pin, mute, seen, model — against its `rev` as drawn. */
  async function act(thread, change, channel = '', choice = null) {
    const fresh = { machine: 'here', key: keyOf(), rev: ctx.revOf() }
    const came = await deliver(ctx, 'thread', {
      ...fresh,
      was: thread.rev,
      change,
      thread: thread.key,
      channel,
      ...(choice ?? {}),
    })
    held.places.at = held.threads.at = held.thread.at = 0
    ctx.paint()
    return came
  }
  async function pinIt() {
    const thread = held.thread.body?.thread
    if (!thread) return
    const came = await act(thread, thread.pinned ? 'unpin' : 'pin')
    ctx.announce(came.said)
  }

  /** Its topic's own agent, or else its task's, as the agent's own Stop does. */
  async function stopIt() {
    const thread = held.thread.body?.thread
    if (pressesOf(thread).stop) return agentAct(thread, 'stop')
    ctx.announce((await press(ctx, taskRow(thread), 'stop')).said)
    held.thread.at = 0
    ctx.paint()
  }
  /** A topic's own agent stopped, or started fresh told only the thread. */
  async function agentAct(thread, change) {
    const fresh = { machine: 'here', was: thread?.rev, key: keyOf(), rev: ctx.revOf() }
    ctx.announce((await deliver(ctx, 'threadagent', { ...fresh, change, thread: thread.key })).said)
    held.thread.at = 0
    ctx.paint()
  }
  const taskRow = (thread) => ctx.rows().find((row) => row.id === thread?.task && row.task) ?? null

  async function read(kind, path, now, one = held[kind]) {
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
  /** A channel's threads, for its group and its page. */
  function listOf(channel) {
    if (!lists.has(channel))
      lists.set(channel, { body: null, path: '', at: 0, why: '', reading: false })
    return lists.get(channel)
  }

  box.addEventListener('submit', (event) => {
    event.preventDefault()
    void reply()
  })
  async function reply() {
    const words_ = words.value
    const thread = ctx.place().at
    if (words_.trim() === '' || thread === '') return
    slash.close()
    send.disabled = true
    textIn(boxSaid, 'Sending…')
    if (thread === DRAFT) {
      const took = (await files.send(async (ids) => ({ ok: await begin(words_, ids) }))).ok
      send.disabled = false
      if (took) {
        words.value = ''
        textIn(boxSaid, '')
      }
      return
    }
    const key = unheard?.said === words_ ? unheard.key : keyOf()
    const body = { was: 'thread', key, rev: ctx.revOf(), thread, said: words_ }
    let answer = null
    await files.send(async (ids) => {
      answer = await ctx.ask('POST', '/api/ask/thread', ids.length ? { ...body, files: ids } : body)
      return { ok: answer.status === 200 && answer.body?.did !== false }
    })
    send.disabled = false
    // A file not taken was said under the box already, and the words were not sent.
    if (answer === null) return
    unheard = answer.status === 0 ? { said: words_, key } : null
    if (answer.status === 0)
      return void textIn(boxSaid, 'No answer came. Send again: it is said once.')
    const took = answer.status === 200 && answer.body?.did !== false
    if (took) words.value = ''
    textIn(boxSaid, took ? '' : ctx.sentence(answer))
    held.thread.at = 0
    atEnd = true
    if (view !== null) update(view)
  }
  enterSends(words, reply, slash)

  // ── drawing ──
  /** The sidebar: Recent, Pinned, then each channel as a group of its newest threads. */
  function drawSide(place, open, now, one) {
    const rail = railOf(held.places.body)
    const listed = (key) => listOf(key).body
    const sections = sectionsOf(rail, held.recent.body, listed, {
      one,
      now,
      most: GROUP_MOST,
      owners,
    })
    keyed(
      groups,
      sections,
      (each) => each.key,
      (each) => {
        const head = el(each.channel ? 'a' : 'h4', { class: 'th-group-hd' })
        if (each.channel)
          into(
            head,
            el('span', { class: 'th-g', text: '#' }),
            el('span'),
            el('span', { class: 'th-n' }),
            el('span', { class: 'th-group-sub' }),
          )
        const add = each.channel
          ? button('', {
              kind: 'bare th-i th-add',
              icon: 'edit',
              label: `New thread in ${each.name}`,
            })
          : each.owner && !each.owner.gone
            ? button('+', { kind: 'bare th-i', label: `New channel for ${each.name}` })
            : null
        const folder = each.fold
          ? button('', { kind: 'bare th-i th-folder', icon: 'chevron', label: `Fold ${each.name}` })
          : null
        folder?.addEventListener('click', () => {
          const at = kept.folded.indexOf(each.key)
          if (at === -1) kept.folded.push(each.key)
          else kept.folded.splice(at, 1)
          keepThreads(kept)
          ctx.paint()
        })
        add?.addEventListener('click', () => {
          if (each.owner) return make.open(each.owner.id)
          shownOpen = each.key
          startDraft()
        })
        return into(
          el('section', { class: 'th-group' }),
          into(el('div', { class: 'th-group-top' }), folder, head, add),
          el('ol', { class: 'th-group-rows' }),
          el('a', { class: 'th-more' }),
        )
      },
      (node, each) => {
        const [top, list, more] = node.children
        const head = top.querySelector('.th-group-hd')
        classOn(node, 'is-owner', each.owner !== undefined)
        markIn(top, each.owner)
        if (each.channel) {
          const [, word, n, under] = head.children
          textIn(word, each.channel.name)
          textIn(n, smallCount(each.channel.n))
          textIn(under, each.under)
          hrefIn(head, at(place, { of: each.key }))
          const on = open === each.key && place.at === ''
          classOn(head, 'on', on)
          classOn(head, 'is-loud', each.channel.n > 0)
          classOn(head, 'is-muted', each.channel.muted === true)
          head.toggleAttribute('aria-current', on)
        } else textIn(head, each.owner?.gone ? `${each.name} · nobody answers` : each.name)
        // One screen folds nothing: a channel opens its page.
        const folded = !one && kept.folded.includes(each.key)
        classOn(node, 'is-closed', folded)
        const shown = folded ? [] : each.threads
        // The draft, dim, at the top of the channel it will go to.
        const drafting = place.at === DRAFT && each.key === shownOpen && !folded
        const withDraft = drafting
          ? [{ key: DRAFT, title: 'New thread', draft: true }, ...shown]
          : shown
        keyed(
          list,
          withDraft,
          (thread) => thread.key,
          () => rowNode(false),
          (item, thread) => {
            const facts = thread.draft
              ? {
                  title: '✎ New thread',
                  age: '',
                  tip: 'Not kept until you send',
                  loud: false,
                  muted: false,
                }
              : factsOf(thread, now)
            if (thread.pinned && each.key === 'pinned') facts.title = `★ ${facts.title}`
            const home = thread.home ?? each.channel?.key ?? open
            // Recent and Pinned mix every orchestrator's: each row says whose.
            const theirs = each.channel ? null : ownerIn(thread, home)
            const href = at(place, { of: home, at: thread.key })
            rowFill(item, facts, href, thread.key === place.at, theirs)
            classOn(item.firstChild, 'is-draft', thread.draft === true)
          },
        )
        more.hidden = folded || !(each.more > 0)
        textIn(more, `${each.more} more`)
        if (each.channel) hrefIn(more, at(place, { of: each.key }))
      },
    )
    return rail
  }

  /** Whose a listed thread is: as it says, else as its channel does. */
  function ownerIn(thread, home) {
    if (owners === null) return null
    // A pin is a key and a title alone: whose it is, is what a channel read since says; else no mark.
    const pin = () =>
      [...lists.values()]
        .flatMap((one) => one.body?.threads ?? [])
        .find((one) => one.key === thread.key)
    const channel = held.places.body?.channels?.find((one) => one.key === home)
    return owners.get(thread.owner ?? (thread.pinned ? pin()?.owner : channel?.owner)) ?? null
  }

  /** A channel's page: its threads as three-line rows in the order chosen, then Archived and its Automations. */
  function drawPage(place, open, now, beside = false) {
    const list = listOf(open)
    const answer = list.body
    const by = kept.sort[open] ?? 'recent'
    const threads = sortedBy(answer?.threads ?? [], by)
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
      void laterOf().then((made) =>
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
        hrefIn(
          item.firstChild,
          pathOf({ ...HOME, ...AUTOMATIONS, project: one.project, machine: place.machine }),
        )
      },
    )
    const reading = answer === null && !list.why
    const channel = held.places.body?.channels?.find((one) => one.key === open)
    const count = threads.length + (answer?.left ?? 0)
    const left =
      list.why || ((answer?.left ?? 0) > 0 ? `${answer.left} earlier threads are not shown.` : '')
    // Beside a thread the main column's own words are the thread's.
    if (beside) textIn(channelSaid, reading ? 'Loading threads…' : left)
    else {
      waitFor(reading, 'Loading threads…')
      none.say(
        !reading && threads.length === 0 && !list.why,
        `No threads in #${channel?.name ?? ''} yet`,
        'Start one with ✎: it is named from what you send.',
      )
      textIn(said, left)
    }
    const sorted = {
      recent: 'Recent activity',
      unread: 'Unread first',
      created: 'Newest created',
      name: 'Name',
    }[by]
    textIn(sortPress.querySelector('.btn-words'), sorted)
    sortPress.setAttribute('aria-label', `${sorted} · Sort threads`)
    return {
      title: channel ? `# ${channel.name}` : '',
      // No count until the read came back: a channel being read is not a channel of none.
      sub: [
        reading ? '' : `${count} thread${count === 1 ? '' : 's'}`,
        channelModelOf(channel, held.places.body),
      ]
        .filter(Boolean)
        .join(' · '),
    }
  }

  function drawThread(now) {
    const answer = held.thread.body
    const thread = answer?.thread ?? null
    const channels = held.places.body?.channels
    const head = headOf(thread, channels, owners)
    more.hidden = thread === null
    const can = pressesOf(thread, channels)
    const row = taskRow(thread)
    stop.hidden = !can.stop && standing(row, 'stop', ctx.session()).kind !== 'yes'
    // Looked at, once its newest line is on the screen: the counts go with it.
    const mark = thread && `${thread.key}@${thread.last?.at}`
    if (thread?.unread > 0 && !seen.has(mark) && atEnd) {
      seen.add(mark)
      void act(thread, 'seen')
    }
    if (lines.dataset.of !== thread?.key) {
      atEnd = true
      readTo = 0
      slash.close()
    }
    lines.dataset.of = thread?.key ?? ''
    // Its messages, a day's rule among them, and the amber New rule above the first unread.
    const said_ = messagesOf(answer, owners)
    const firstNew = thread?.unread > 0 ? Math.max(0, said_.length - thread.unread) : -1
    if (fold_.of !== thread?.key)
      fold_ = {
        of: thread?.key,
        before: foldBefore(said_, firstNew, (card) => cardRow(card, ctx.rows()) !== null),
        open: false,
      }
    const middle = (one, n) => n > 0 && fold_.before !== null && one.at < fold_.before
    const folds = said_.filter(middle).length
    const drawn = []
    let lastDay = dayOf(said_[0]?.at, now)
    for (const [n, one] of said_.entries()) {
      if (n === 1 && folds > 0) drawn.push({ key: 'fold', folds })
      if (!fold_.open && middle(one, n)) continue
      const day = dayOf(one.at, now)
      if (day !== lastDay) drawn.push({ key: `day:${day}`, day })
      lastDay = day
      if (n === firstNew && n > 0) drawn.push({ key: 'new', day: 'New', fresh: true })
      drawn.push(one)
    }
    keyed(
      lines,
      drawn,
      (one) => one.key,
      (one) => {
        if (one.folds !== undefined) return foldRow()
        if (one.day !== undefined)
          return el('li', { class: `th-day${one.fresh ? ' is-new' : ''}`, text: one.day })
        const klass = one.owner ? `tone-${one.owner.tone} is-owner` : `is-${one.by}`
        const face = el('span', { class: `th-av ${klass}`, attrs: { 'aria-hidden': 'true' } })
        const tades = one.by === 'orchestrator' || one.by === 'tade'
        textIn(face, one.owner?.letter ?? (tades ? '' : one.author[0].toUpperCase()))
        const who = into(el('p'), el('b', { text: one.author }))
        // Its clock, with its whole moment a hover, a focus or a held touch away (`timeShown`).
        into(who, timeShown(el('time', { class: 'quiet' }), one.at, one.clock, one.exact))
        return into(
          el('li', { class: one.reply ? 'is-reply' : '' }),
          face,
          into(el('div'), who, el('div')),
        )
      },
      (item, one) => {
        if (one.folds !== undefined) {
          const press_ = item.firstChild
          press_.setAttribute('aria-expanded', String(fold_.open))
          return void textIn(
            press_.querySelector('.btn-words'),
            fold_.open ? `Fold ${one.folds} messages` : `Show ${one.folds} more messages`,
          )
        }
        if (one.day !== undefined) return
        // Each of its words a block of its own (Kenan, 30 Dec: "fali i separacija poruka"): an
        // agent's or Tade's as markdown, its paragraphs and lists with their gaps; the person's as
        // typed, line breaks kept; long ones folded with Show more, and all of it a press away.
        keyed(
          item.children[1].children[1],
          one.words.map((w, n) => ({ ...w, n })),
          (w) => w.n,
          () => el('div', { class: 'th-w' }),
          (box, w) => {
            const files = w.files ?? []
            const markdown = w.kind === 'said' && one.by !== 'you'
            const body = wordsBox(box, files.length > 0)
            // Its words as Slack draws them (`fromSlack`), tables and the rest of Markdown with them.
            wordsIn(body, { words: markdown ? slack(w.says ?? '') : w.says }, markdown)
            if (files.length > 0) filesUnder(box, files)
            classOn(box, 'quiet', w.kind === 'notice')
            foldLong(box, body, w.says)
          },
        )
        if (one.card !== undefined) drawCard(item, one.card)
      },
    )
    // While its agent works: a typing row under the last message, in its state word.
    const typing = typingOf(thread)
    classOn(lines, 'is-typing', typing !== '')
    lines.dataset.doing = typing === '' ? '' : `◆ ${typing}`
    // Kept at the newest line until the person scrolls up; then `↓ N new` over the box.
    if (atEnd) {
      lines.scrollTop = lines.scrollHeight
      readTo = said_.length
    } else if (said_.length > readTo) {
      const fresh = said_.length - readTo
      newer.hidden = false
      textIn(newer.querySelector('.btn-words'), `↓ ${fresh} new`)
    }
    const left = answer?.left ?? 0
    waitFor(answer === null && !held.thread.why, 'Loading thread…')
    none.say(answer !== null && thread === null && !held.thread.why, 'This thread is not here')
    textIn(said, held.thread.why || (left > 0 ? `${left} earlier lines are not shown.` : ''))
    const home = channels?.find((one) => one.key === thread?.home)
    // Plain words in the box; what it can be asked for is said while it is focused (`hintOf`).
    const owned = answersIn(thread, home, owners)
    const plain = owned?.box ?? 'Reply'
    const hint = owned ? owned.hint : '@tade asks Tade · / commands'
    const focused = globalThis.document?.activeElement === words && hint !== ''
    placeholder(thread === null ? '' : focused ? `${plain} · ${hint}` : plain, plain)
    return { title: thread?.title ?? '', sub: head.where, state: head.state, thread }
  }

  /** The row that stands for a long thread's middle: pressed, every message of it, and again, folded. */
  function foldRow() {
    const press_ = button('', {
      kind: 'quiet th-fold',
      does: () => {
        fold_.open = !fold_.open
        // Opened, it stays where the reader pressed rather than going to the newest line.
        atEnd = false
        readTo = Number.POSITIVE_INFINITY
        ctx.paint()
      },
    })
    return into(el('li', { class: 'th-day th-fold-row' }), press_)
  }

  /** A message's words' own node, first in its box; the box holds its pictures after it. */
  function wordsBox(box, withFiles) {
    let body = childOf(box, 'th-says')
    if (body === null) {
      body = el('div', { class: 'th-says' })
      box.prepend(body)
    }
    if (!withFiles) childOf(box, 'th-files')?.remove()
    return body
  }

  /** The pictures and files said with it, under its words: the conversation's own small pictures. */
  function filesUnder(box, files) {
    let shelf = childOf(box, 'th-files')
    if (shelf === null) {
      shelf = el('span', { class: 'files th-files' })
      childOf(box, 'th-says')?.after(shelf)
    }
    filesIn(
      shelf,
      files.map((one) => ({ ...one, src: `/api/talk/file/${one.id}`, link: true })),
    )
  }

  /**
   * A very long message folded to its first screenful with Show more, which opens all of it —
   * never cut: every word is in the page (`THREAD_LINE_WORDS`), and opened stays open while it is.
   */
  function foldLong(box, body, says) {
    const long = isLong(says)
    let more = childOf(box, 'th-more')
    if (!long) {
      more?.remove()
      classOn(body, 'is-folded', false)
      return
    }
    if (more === null) {
      more = button('Show more', {
        kind: 'quiet th-more',
        does: () => {
          const open = !box.classList.contains('is-open')
          classOn(box, 'is-open', open)
          textIn(more.querySelector('.btn-words'), open ? 'Show less' : 'Show more')
          classOn(body, 'is-folded', !open)
        },
      })
      box.append(more)
    }
    classOn(body, 'is-folded', !box.classList.contains('is-open'))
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
    const said_ = [also.textContent, ...answers.map((one) => one.word)].join('\n')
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
    node.replaceChildren(...presses, also)
  }

  /** The main column's mark while what it shows is read; hidden by whatever draws next. */
  function waitFor(on, words) {
    wait.hidden = !on
    if (on) textIn(wait, words)
  }

  function update(next) {
    view = next
    wait.hidden = true
    const { place, now } = next
    const one = oneNow()
    owners = ownersOf(held.places.body)
    read('places', threadsPath('places'), now)
    read('recent', threadsPath('recent threads'), now)
    const first = held.places.body?.default ?? ''
    const draft = place.at === DRAFT
    // A desk opens on the default channel's page; a phone on the channel list.
    const home_ = place.at !== '' && !draft ? held.thread.body?.thread?.home : null
    const open = place.of || home_ || (place.at !== '' || !one ? first : '')
    if (open !== '') shownOpen = open
    else if (shownOpen === '') shownOpen = first
    // Every channel's threads: its group on a desk, its row's newest thread on a phone.
    for (const channel of held.places.body?.channels ?? [])
      read('threads', threadsPath('threads', { channel: channel.key }), now, listOf(channel.key))
    if (place.at !== '' && !draft) read('thread', threadsPath('thread', { thread: place.at }), now)
    else if (held.thread.body !== null && !draft) held.thread.body = null
    drawSide(place, open, now, one)
    const depth = place.at !== '' ? 'thread' : open !== '' ? 'list' : 'rail'
    grid.dataset.depth = shell.node.dataset.depth = depth
    classOn(shell.node, 'th-one', one)
    grid.dataset.side = kept.side && !one ? 'folded' : 'open'
    // What the main column is: a thread, a draft, a channel's page, or nothing yet.
    const showing = draft ? 'draft' : place.at !== '' ? 'thread' : open !== '' ? 'page' : 'none'
    main.dataset.showing = showing
    // A thread is read beside its channel where there is room, or across the whole width.
    const roomy = showing === 'thread' && !one && !hinged()
    const beside = roomy && !kept.wide
    grid.dataset.beside = beside ? 'channel' : ''
    beside_.hidden = !beside
    // One page, moved with its own scrolling: the list is where it was when a thread opens from it.
    const pageIn = beside ? beside_ : main
    if (page.parentNode !== pageIn) {
      const top = page.scrollTop
      if (beside) beside_.append(page)
      else none.node.before(page)
      page.scrollTop = top
    }
    widen.hidden = shut.hidden = !roomy
    const widenSaid = kept.wide ? 'Back beside the channel' : 'Open to the full width'
    widen.setAttribute('aria-label', widenSaid)
    widen.title = widenSaid
    classOn(widen, 'on', kept.wide)
    lines.hidden = showing !== 'thread'
    page.hidden = showing !== 'page' && !beside
    box.hidden = showing !== 'thread' && showing !== 'draft'
    if (showing !== 'thread') newer.hidden = true
    acts.hidden = showing === 'none' || showing === 'draft'
    if (showing !== 'thread') stop.hidden = more.hidden = true
    sortPress.hidden = showing !== 'page' && !beside
    // On one screen a channel's title and sort are the screen's head.
    head.hidden = one && showing === 'page' && owners === null
    let shown = { title: 'Threads', sub: '' }
    if (showing === 'thread') {
      const drawn = drawThread(now)
      shown = drawn
      if (beside) {
        const its = drawPage(place, open, now, true)
        textIn(channelName, its.title)
        metaIn(channelMeta, null, its.sub)
      }
      none.node.hidden = drawn.thread !== null || held.thread.body === null
    } else if (showing === 'page') shown = drawPage(place, open, now)
    else if (showing === 'draft') {
      const channel = held.places.body?.channels?.find((each) => each.key === shownOpen)
      shown = { title: 'New thread', sub: channel ? `in # ${channel.name}` : '' }
      none.say(
        true,
        'What’s on your mind?',
        'Its own agent, no task. Named from what you send; gone if you send nothing.',
      )
      textIn(said, '')
      words.setAttribute(
        'placeholder',
        channel ? `Start a thread in # ${channel.name}` : 'Start a thread',
      )
    } else {
      // The channels not read yet: the mark, and no ask to pick from a list that is not there.
      const reading = held.places.body === null && !held.places.why
      waitFor(reading, 'Loading threads…')
      none.say(!reading, 'Pick a channel')
    }
    sideWait.hidden = held.places.body !== null || held.places.why !== ''
    // The draft's chip says what it will start on; a live thread's, what its next turn runs on.
    const chipFrom = held.places.body?.channels?.find((each) => each.key === shownOpen)
    const model = chipOf(
      showing === 'thread' ? held.thread.body?.thread : null,
      chipFrom,
      held.places.body,
    )
    chip.hidden = model === null || !(held.places.body?.models?.length > 0 || model)
    const chosen = draft && draftModel ? `${draftModel.label ?? draftModel.model}` : model?.said
    textIn(chip.querySelector('.btn-words'), chosen ? `${chosen} ▾` : '')
    classOn(chip, 'is-told', model?.told === true || (draft && draftModel !== null))
    chip.title = model?.pending ? 'Switches after this turn' : 'What it runs on'
    textIn(draftSaid, draft ? 'Not kept until you send: the first words name it.' : '')
    textIn(title, shown.title)
    if (title.title !== shown.title) title.title = shown.title
    // Whose it is and so who answers, beside its mark; a channel's is pressed to give it to another.
    const thread = showing === 'thread' ? (held.thread.body?.thread ?? null) : null
    const home = held.places.body?.channels?.find(
      (each) => each.key === (thread ? thread.home : shownOpen),
    )
    const none_ = showing === 'none' || (showing === 'thread' && !thread)
    const owned = none_ ? null : answersIn(thread, home, owners)
    whose.draw(owned, showing, shownOpen === first)
    metaIn(
      sub,
      showing === 'thread' ? (shown.state ?? null) : null,
      showing === 'draft' && owned !== null ? '' : shown.sub,
    )
    // Two columns hide the screen's own head: the main column's title is the page's heading then.
    topHeading(title, !one)
    // One head, as Slack's: on a phone it names where you are, and its back arrow goes up a level.
    // The home says Threads alone: never a count, never projects.
    const [shellTitle, shellSub] =
      !one || depth === 'rail' ? ['Threads', held.places.why || ''] : [shown.title, shown.sub]
    textIn(shell.title, shellTitle)
    if (shell.title.title !== shellTitle) shell.title.title = shellTitle
    // A thread on one screen: its head is the screen's — back, its name over the quiet line, ■ Stop
    // and ⋯ — one compact row, the column's own head not drawn (`threads.css`'s `.th-in-head`).
    const inHead = one && depth === 'thread' && shell.acts != null
    metaIn(shell.sub, inHead ? (shown.state ?? null) : null, shellSub)
    classOn(shell.node, 'th-in-head', inHead)
    const actsAt = inHead ? shell.acts : acts
    for (const press_ of [stop, more]) if (press_.parentNode !== actsAt) actsAt.append(press_)
    // One screen: compose and sort in its head, Add channel the list's last row.
    const composeAt = one ? shell.acts : makes
    if (shell.acts && newThread.parentNode !== composeAt) composeAt.append(newThread)
    const sortAt = one ? shell.acts : beside ? channelHead : acts
    if (shell.acts && sortPress.parentNode !== sortAt)
      if (beside) sortAt.append(sortPress)
      else sortAt.prepend(sortPress)
    newThread.hidden = one && depth === 'thread'
    newChannel.hidden = one
    // Where each orchestrator heads its own channels, its `+` makes one there.
    addChannel.hidden = !one || held.places.body === null || owners !== null
    make.draw()
    const makeAt = one && owners === null ? addChannel : groups
    if (making.nextSibling !== makeAt) makeAt.before(making)
    // The home has Tade's mark, not a way back.
    brand.hidden = !one || depth !== 'rail'
    if (backOf) backOf.hidden = one && depth === 'rail'
    // Leaving a draft with nothing typed drops it: nothing was written, nothing is said.
    if (!draft) draftModel = null
  }

  return {
    node: shell.node,
    title: shell.title,
    update,
    type: () => words.focus(),
    fold: () => (oneNow() ? undefined : fold()),
    titled: () => oneNow(),
    close() {
      view = null
    },
  }
}
