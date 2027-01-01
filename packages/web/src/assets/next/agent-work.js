// An agent's work, whole, drawn as it happens. It stays at the newest line unless
// the person reads further up (`vlist.js`), and everything before is read as they
// get near it (`agent-feed.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { feedOf, workPath } from './agent-feed.js'
import { findBarOf } from './agent-find.js'
import { agentHead, agentHeadAgain, agentHeadTrouble } from './agent-head-later.js'
import { PASSES, WHY } from './agent-held.js'
import { agentItems, cannotSaid, eventsOf, textSaid, todoSaid } from './agent-items.js'
import { agentRows, holds } from './agent-row.js'
import { looksOf, withLooks } from './gate-look.js'
import { button, markIn, markOf } from './make.js'
import { vlistOf } from './vlist.js'

/** How near the top reads further back, and near the end of a place gone to reads on. */
const NEAR = 1_200
/** How often a conversation is asked for where its harness gives no events. */
export const LOOK_MS = 2_500
/** How many events are held at the newest line. */
const HELD = 4_000
/** How long a message is drawn as sent before its agent's own record has it. */
const SENT_MS = 600_000

/** `on`: `changed()` after what it asks, or how far its list is, may have. */
export function agentWork(ctx, on) {
  const node = el('div', { class: 'work' })
  const scroll = el('div', {
    class: 'scroll work-scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What was said' },
  })
  const list = el('div', { class: 'tlist', attrs: { role: 'list' } })
  into(scroll, list)
  const latest = button('Newest', { kind: 'latest', icon: 'chevron', does: () => toFoot() })
  latest.hidden = true
  const quiet = el('p', { class: 'quiet work-quiet', attrs: { role: 'status' } })
  quiet.hidden = true
  const find = findBarOf({
    feed: () => feed,
    go: (n) => go(n),
    closed: () => scroll.focus({ preventScroll: true }),
    now: () => view?.now ?? Date.now(),
  })
  const todo = todoOf()
  into(node, find.node, scroll, latest, quiet)

  let row = null
  let view = null
  let showing = false
  let feed = null
  /** What gates looked at of its work (`gate-look.js`). */
  let looks = null
  /** Counts up, so nothing of one agent is drawn for another. */
  let opened = 0
  /** Feeds of helpers' own work, and the ones open on the page. */
  let helpers = new Map()
  let open = new Set()
  /** The conversation as it is told where a harness gives no events. */
  let plain = null
  let failed = false
  let reading = false
  let drawnTo = -1
  /** What it is doing, as last drawn: the live line at the foot of its work. */
  let doing = null
  let due = false
  /** What was made of one agent's record, and whose: `of` is that row's key. */
  let made = { items: [], todo: [], asked: null, of: null }
  let ends
  /** What was sent from here, by agent. */
  const sent = new Map()

  const rows = agentRows({
    retry() {
      failed = false
      near()
      soon()
    },
  })
  const items = vlistOf({
    scroll,
    node: list,
    create: rows.create,
    fill: (one, item) => rows.fill(one, item, drawing()),
    keeps: rows.keeps,
    guess: rows.guess,
    follows: () => feed?.held.more() !== true,
    moved: () => {
      latestIn()
      near()
    },
  })

  const drawing = () => ({
    now: view.now,
    whole: feed.whole,
    rest: (text) => void feed.rest(text),
    picture: (n, at) => pictureAt(n, at),
    helper: (id) => helperOf(id),
    get looks() {
      return looks
    },
    opens(id, is) {
      if (!id || open.has(id) === is) return
      if (is) open.add(id)
      else open.delete(id)
      helperOf(id).look(is && looked())
    },
  })

  /** Where a picture it was sent is asked for, by where it was said. */
  function pictureAt(n, at) {
    const record = feed.held.record()
    if (!record || untold()) return null
    return `${workPath(row.id)}/picture/${n}-${at}?record=${encodeURIComponent(record)}`
  }

  function looksFor() {
    const mine = opened
    return looksOf({
      ask: ctx.ask,
      path: `/api/agent/${row.id.split('/').map(encodeURIComponent).join('/')}/looks`,
      place: ctx.place?.()?.machine ?? 'here',
      // A page that hands each ask on itself has no address a picture can be drawn from.
      pictures: ctx.streams !== false,
      changed: () => {
        if (mine === opened) soon()
      },
    })
  }

  function feedFor(thread) {
    const mine = opened
    return feedOf({
      ask: ctx.ask,
      path: workPath(row.id),
      thread,
      // Followed by a stream where this machine serves one; another's is asked again (`agent-feed.js`).
      streams: thread === null && ctx.streams !== false,
      changed: () => {
        if (mine === opened) soon()
      },
      ended: () => ctx.refresh?.(),
    })
  }

  function helperOf(id) {
    let one = helpers.get(id)
    if (one === undefined) {
      one = feedFor(id)
      helpers.set(id, one)
    }
    return one
  }

  const looked = () => showing && row !== null && document.visibilityState === 'visible'

  function lookNow() {
    const is = looked()
    feed?.look(is)
    for (const [id, one] of helpers) one.look(is && open.has(id))
    if (is) void looks?.look(row.task?.gate !== undefined)
  }

  document.addEventListener('visibilitychange', lookNow)

  /** Whether what is drawn is the conversation as it is told, rather than its events. */
  const untold = () =>
    feed !== null &&
    feed.held.all().length === 0 &&
    (feed.why() === 'off' ||
      (feed.why() === 'unread' && !feed.read()) ||
      typeof feed.meta().can.messages === 'string')

  let asking = false
  /** The opening `look()` was asked for this agent. */
  let firstLook = -1
  async function look() {
    if (asking || !looked() || !untold()) return
    asking = true
    const mine = opened
    const path = `/api/agent/${row.id.split('/').map(encodeURIComponent).join('/')}`
    const seen = plain?.rev ? `?seen=${encodeURIComponent(plain.rev)}` : ''
    const got = await ctx.ask('GET', path + seen)
    asking = false
    if (mine !== opened || got.status !== 200 || got.body === null) return
    const talked = got.body.conversation
    if (talked !== null && talked.turns !== null) {
      plain = { rev: talked.rev, events: eventsOf(talked.turns), before: talked.before !== null }
      soon()
    }
  }
  setInterval(() => void look(), LOOK_MS)
  setInterval(() => {
    if (row === null || feed === null || !looked()) return
    void looks.look(row.task?.gate !== undefined)
    if (row.group === 'work' || looks.going()) soon()
  }, 1_000)

  /** Read what is before or after, where the reader is near the end of what is here. */
  function near() {
    if (reading || failed || feed === null || !feed.read() || scroll.clientHeight === 0) return
    const { held } = feed
    let does = null
    if (held.more() && items.below() < NEAR) does = feed.forth
    else if (held.earlier() !== null && items.top() < NEAR) does = feed.back
    if (does === null) return
    reading = true
    const mine = opened
    void does().then((ok) => {
      reading = false
      if (mine !== opened) return
      failed = !ok
      soon()
    })
  }

  function toFoot() {
    // From a place further back, the newest page takes its place.
    if (feed?.held.more()) feed.newest()
    drawnTo = -1
    items.toFoot()
  }

  async function go(n) {
    const mine = opened
    const ok = await feed.go(n)
    if (mine !== opened || !ok) return false
    failed = false
    draw()
    await framed()
    if (mine !== opened) return false
    const item = made.items.find((one) => holds(one, n)) ?? nearest(n)
    if (item === undefined) return false
    const found = items.reveal(item.key)
    if (found === null) return false
    rows.show(found, n)
    found.classList.add('is-found')
    setTimeout(() => found.classList.remove('is-found'), 2_000)
    return true
  }

  const framed = () =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))

  /** What is drawn of an event that has no line of its own: the line before it. */
  const nearest = (n) => made.items.filter((one) => Number.isFinite(one.n) && one.n <= n).at(-1)

  /** Draw on the next frame, once, however much came in together. */
  function soon() {
    if (due) return
    due = true
    requestAnimationFrame(() => {
      due = false
      draw()
      on.changed()
    })
  }

  /** What was sent from here and is not in its record yet. */
  function waiting(events) {
    const mine = sent.get(row.key) ?? []
    const left = mine.filter(
      (one) =>
        Date.now() - one.at < SENT_MS &&
        !events.some(
          (event) =>
            event.kind === 'sent' &&
            event.n > one.after &&
            oneLine(event.text.words).includes(one.start),
        ),
    )
    if (left.length !== mine.length) sent.set(row.key, left)
    return left
  }

  function draw() {
    if (row === null || view === null || feed === null) return
    // Nothing is drawn until `agent-head.js` is read.
    const head = agentHead(soon)
    if (head === null) {
      const why = agentHeadTrouble()
      textIn(quiet, why ? `It could not be drawn: ${why}` : 'Opening…')
      classOn(quiet, 'ld', !why)
      quiet.hidden = false
      return
    }
    const told = untold()
    // Told rather than recorded: asked for as it opens, not at the interval's next
    // beat, which left an empty band where its conversation goes (`browser-desk.ts`).
    if (told && plain === null && firstLook !== opened) {
      firstLook = opened
      void look()
    }
    const { held } = feed
    if (items.pinned() && !held.more()) held.trim(HELD)
    const events = told ? (plain?.events ?? []) : held.all()
    const working = row.group === 'work' || row.group === 'need'
    const start = told ? !plain?.before : feed.held.earlier() === null
    made = {
      ...agentItems(events, {
        working,
        breaks: held.breaks(),
        threads: feed.meta().threads,
        waiting: held.more() ? [] : waiting(events),
        start,
      }),
      of: row.key,
    }
    made.items = withLooks(made.items, events, looks.all(), { start, more: held.more() })
    ends = feed.read() && feed.why() === null && !held.more() && !told ? made.ends : undefined
    const base = `${opened}.${feed.era()}${told ? 'p' : ''}`
    for (const item of made.items) item.key = `${base}${item.key}`
    // What it waits on is whole in its own place, under the list.
    const shown = head.shownItems(made.items).filter((item) => item !== made.asked)
    const banner = start && events.length > 0 ? head.bannerOf(row.task) : null
    const out = [
      ...(banner === null ? [] : [{ key: 'banner', kind: 'banner', banner }]),
      ...topOf(told, events),
      ...shown,
    ]
    // A gate that holds it is working, not the agent: the look above says so.
    doing =
      !held.more() && row.group === 'work' && row.task?.gate === undefined
        ? doingNow(head, events)
        : null
    if (doing !== null) out.push({ key: 'doing', kind: 'doing', ...doing })
    // What came since the reader went up is said on the press that goes there.
    const end = events.at(-1)?.n ?? -1
    if (drawnTo < 0 || items.pinned()) drawnTo = end
    items.update(out)
    latestIn(end)
    quietIn(told, events)
    todo.update(made.todo, drawing())
    near()
  }

  function topOf(told, events) {
    const top = { key: 'top', kind: 'top', loose: true }
    if (events.length === 0) return []
    if (failed) return [{ ...top, said: 'What is here could not be read further.', again: true }]
    if (told)
      return plain.before ? [{ ...top, said: 'Only its newest messages are told here.' }] : []
    return feed.held.earlier() === null
      ? [{ ...top, said: 'The conversation starts here.' }]
      : [{ ...top, said: 'Reading what came before…' }]
  }

  function doingNow(head, events) {
    return head.doingOf(made, events, row.task, Date.now())
  }

  function latestIn(end = made.end) {
    made.end = end
    latest.hidden = items.pinned()
    textIn(
      latest.querySelector('.btn-words'),
      end > drawnTo || feed?.held.more() ? 'New below' : 'Newest',
    )
  }

  function quietIn(told, events) {
    const lines = []
    const why = feed.why()
    const reading = !feed.read() && why === null && events.length === 0
    if (reading) lines.push('Loading what was said…')
    // What stays true of this Tade is said in what is known of it (`cannot`), never a row here.
    else if (why !== null && why !== 'off' && !(told && events.length > 0 && !PASSES.includes(why)))
      lines.push(feed.meta().said ?? WHY[why] ?? WHY.unread)
    else if (feed.read() && events.length === 0 && why === null)
      lines.push('Nothing has been said yet.')
    textIn(quiet, lines.join(' '))
    classOn(quiet, 'ld', reading)
    quiet.hidden = lines.length === 0
  }

  return {
    node,
    todo: todo.node,
    /** The row that is open, and whether the pane is on the screen. */
    update(next, shown) {
      view = next
      const was = row?.key ?? null
      row = next.row
      showing = shown && row !== null
      if ((row?.key ?? null) !== was) {
        agentHeadAgain()
        opened += 1
        // What one agent asks is never left to be drawn, or answered, under another row.
        made = { items: [], todo: [], asked: null, of: null }
        feed?.look(false)
        for (const one of helpers.values()) one.look(false)
        helpers = new Map()
        open = new Set()
        plain = null
        failed = false
        reading = false
        drawnTo = -1
        doing = null
        ends = undefined
        find.reset()
        items.update([])
        items.toFoot()
        feed = row === null ? null : feedFor(null)
        looks = row === null ? null : looksFor()
      }
      lookNow()
      if (row !== null) draw()
      else todo.update([], null)
    },
    /** What the open agent asks, read from its own record; null for any other row. */
    asked: () =>
      row === null || feed === null || feed.held.more() || made.of !== row.key ? null : made.asked,
    askedView: () => drawing(),
    /** The question its record ends in, '' for none, nothing where that cannot be told. */
    ends: () => ends,
    /** What is not told of it, each a sentence: in what is known of it, never a row of its own. */
    cannot() {
      if (feed === null) return []
      const told = untold() && (plain?.events.length ?? 0) > 0
      return [
        ...(feed.why() === 'off' ? [feed.meta().said ?? WHY.off] : []),
        ...(told ? ['Its work is not told step by step here. This is what was said.'] : []),
        ...cannotSaid(feed.meta().can),
      ]
    },
    /**
     * What the head's pill says beside its state's word: nothing. What it is doing is
     * the live line at the foot of its work, as in its lane, and is said once.
     */
    doing: () => null,
    /** How many secrets were taken out of what is here. */
    taken: () => (feed?.held.all() ?? []).reduce((sum, one) => sum + (one.taken ?? 0), 0),
    search: (words) => {
      if (row !== null && !untold()) find.open(words)
    },
    searches: () => row !== null && !untold(),
    /**
     * What the open agent was sent, oldest first, as far back as is read, then what was sent from
     * here and is not in its record yet: its own history, for ↑, ↓ and ctrl+r in its box.
     */
    said() {
      if (row === null) return []
      const events = untold() ? (plain?.events ?? []) : (feed?.held.all() ?? [])
      const recorded = events
        .filter((one) => one.kind === 'sent')
        .map((one) => one.text?.words ?? '')
      return [...recorded, ...(sent.get(row.key) ?? []).map((one) => one.words)]
    },
    /** Where its record is now: a message about to be sent comes after it. */
    mark: () => (untold() ? (plain?.events ?? []) : (feed?.held.all() ?? [])).at(-1)?.n ?? -1,
    /** A message was sent to an agent, the one that is open or another. */
    sent(to, words, key, after) {
      const mine = sent.get(to) ?? []
      const one = {
        key,
        words,
        start: oneLine(words).slice(0, 120),
        at: Date.now(),
        after,
        said: 'Sent',
      }
      sent.set(to, [...mine, one])
      if (row?.key !== to) return
      toFoot()
      soon()
    },
    toFoot,
  }
}

const oneLine = (words) => words.replace(/\s+/g, ' ').trim()

const STATES = {
  waiting: { mark: 'queue', word: 'To do' },
  doing: { mark: 'work', word: 'Doing' },
  done: { mark: 'done', word: 'Done' },
  dropped: { mark: 'off', word: 'Dropped' },
  null: { mark: 'off', word: 'Cannot tell' },
}

/** Its to-do list: a line that says how far it is, and opens onto all of it. */
function todoOf() {
  const node = el('details', { class: 'todo' })
  const line = el('summary')
  const list = el('ul', {
    class: 'scrolls todo-list',
    attrs: { tabindex: '0', 'aria-label': 'Its to-do list' },
  })
  const [word, far, now] = ['word', 'far', 'now'].map((part) =>
    el('span', { class: `todo-${part}` }),
  )
  const more = el('span', {
    class: 'todo-more',
    text: 'More below',
    attrs: { 'aria-hidden': 'true' },
  })
  // The list stays last: the pane moves that child onto its low-screen line.
  into(node, into(line, icon('chevron'), into(el('span'), word, far, now)), more, list)
  node.hidden = true
  more.hidden = true
  let held = []
  const showMore = () => {
    more.hidden = list.scrollHeight - list.scrollTop - list.clientHeight < 2
  }
  const draw = () => {
    if (!node.open) return
    keyed(
      list,
      held,
      (one) => one.id,
      () => {
        // Its state is said in words beside it.
        const mark = markOf('off')
        mark.setAttribute('aria-hidden', 'true')
        return into(el('li'), mark, el('span', { class: 'todo-words' }), el('span', { class: 's' }))
      },
      (item, one) => {
        const state = STATES[one.state] ?? STATES.null
        markIn(item.firstChild, state.mark)
        textIn(item.children[1], one.text === null ? 'It has no words.' : textSaid(one.text))
        textIn(item.lastChild, state.word)
      },
    )
    showMore()
  }
  node.addEventListener('toggle', draw)
  list.addEventListener('scroll', showMore, { passive: true })
  if (typeof globalThis.ResizeObserver === 'function')
    new globalThis.ResizeObserver(showMore).observe(list)
  return {
    node,
    update(todo) {
      held = todo
      node.hidden = todo.length === 0
      // On a phone on its side only how far it is has room, and the list says the rest.
      const said = todoSaid(todo)
      const [from, to] = [said.indexOf(':') + 2, said.indexOf(' done')]
      textIn(word, said.slice(0, from))
      textIn(far, said.slice(from, to))
      textIn(now, said.slice(to))
      draw()
    },
  }
}
