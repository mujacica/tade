// The conversation with Tade, whole: the screen, and on a wide one the column
// that is always there. It is one thing on the page, moved between the two by
// the stylesheet alone, so the place, the draft and what is open are the same.

import { afterAnswer, stopBody } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, textIn } from '../dom.js'
import { ageSaid } from '../figures.js'
import { chatOf, omitted, talkOf } from '../store.js'
import { doingOf } from '../talk.js'
import { unheard } from '../trouble.js'
import { maybeSaid } from './acts.js'
import { composerOf } from './composer.js'
import { handsTo } from './hand.js'
import { button, topHeading } from './make.js'
import { outboxOf } from './outbox.js'
import { HOME, pathOf } from './place.js'
import { briefSaid, callSaid, itemsOf, wordsOf } from './talk-items.js'
import { linesOf } from './talk-lines.js'
import { rowsOf } from './talk-row.js'
import { unsentOf } from './unsent.js'
import { vlistOf } from './vlist.js'

/** How near the top reads further back, in pixels. */
const NEAR = 1_200
/** How many lines one look back for something finds before it waits to be asked for more. */
const FOUND_PAGE = 20
/** How often a machine busy with other searches is asked again, and how many times. */
const BUSY_MS = 1_000
const BUSY_TRIES = 5

/** Wait this long. */
const waited = (ms) => new Promise((done) => setTimeout(done, ms))

/** Whose line it is, in Find. */
const NAMED = { asked: 'You', tool: 'Step' }

export function talkScreen(ctx) {
  const node = el('section', { class: 'tade', attrs: { tabindex: '-1', 'aria-label': 'Tade' } })
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to For you',
    does: () => ctx.screen('you'),
  })
  const title = el('h2', { text: 'Tade' })
  const sub = el('span', { class: 'sub' })
  // What Tade was told to remember and its other chats, beside the conversation
  // they belong to rather than only in Find.
  const beside = el('nav', { class: 'talk-beside-links', attrs: { 'aria-label': 'With Tade' } })
  for (const view of ['notes', 'chats'])
    beside.append(
      el('a', {
        class: 'btn',
        text: view === 'notes' ? 'Notes' : 'Chats',
        attrs: { href: pathOf({ ...HOME, view }) },
      }),
    )
  into(head, back, title, sub, beside)
  const scroll = el('div', {
    class: 'scroll talk-scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The conversation with Tade' },
  })
  const list = el('div', { class: 'tlist', attrs: { role: 'list' } })
  into(scroll, list)
  const latest = button('Newest', { kind: 'latest', icon: 'chevron', does: () => items.toFoot() })
  latest.hidden = true
  /** What opening a line that was found is at, where it takes a moment or failed. */
  const opening = el('p', { class: 'talk-opening', attrs: { role: 'status' } })
  opening.hidden = true

  const lines = linesOf()
  let view = null
  /** A page being read, and the line being opened. */
  let reading = null
  let finding = null
  let failed = false
  let names = ''
  let byKey = new Map()
  let ticking = null
  /** The turn that was going at the last paint, so its end is said once. */
  let busy = false
  /** What the machine's clock last said, and when that was here. */
  let heard = { at: '', machine: 0, here: 0 }

  const unsent = unsentOf('tade', () => ctx.session()?.device ?? null)
  const outbox = outboxOf({
    kept: unsent,
    ask: ctx.ask,
    sentence: ctx.sentence,
    rev: ctx.revOf,
    was: () => talkOf(ctx.store())?.rev ?? '',
    now: () => Date.now(),
    key: keyOf,
    later: (does, ms) => setTimeout(does, ms),
    unlater: (timer) => clearTimeout(timer),
    changed: () => ctx.paint(),
  })

  // What the Desk cannot press itself goes through this conversation (`hand.js`).
  handsTo({
    on: () => talkOf(ctx.store()) !== null,
    send(words) {
      const key = outbox.send(words)
      items.toFoot()
      return key
    },
    state: (key) => handedState(key),
    draft(words) {
      composer.put(words)
      ctx.screen('tade')
      requestAnimationFrame(() => requestAnimationFrame(() => composer.focus()))
    },
  })

  /** What became of one message sent from a press: in the outbox, or in the conversation. */
  function handedState(key) {
    const one = outbox.all().find((each) => each.key === key)
    if (one !== undefined) return { state: one.state, said: one.said }
    const all = lines.all()
    const at = all.findIndex((line) => line.kind === 'asked' && line.key === key)
    const busy = talkOf(ctx.store())?.busy === true
    if (at === -1) return { state: 'sent', said: '', answer: '', busy }
    const next = all.findIndex((line, n) => n > at && line.kind === 'asked')
    const turn = all.slice(at + 1, next === -1 ? all.length : next)
    const words = turn
      .filter((line) => line.kind === 'reply' || line.kind === 'own')
      .map(wordsOf)
      .filter((one) => one.trim() !== '')
    return { state: 'sent', said: '', answer: words.at(-1) ?? '', busy: busy && next === -1 }
  }

  const composer = composerOf(ctx, {
    keep: unsent.setDraft,
    send(words, files) {
      outbox.send(words, files)
      items.toFoot()
    },
    async stop() {
      const talk = talkOf(ctx.store())
      const answer = await ctx.ask('POST', '/api/ask/stop', stopBody(talk, keyOf(), ctx.revOf()))
      if (unheard(answer)) return { ok: false, said: maybeSaid() }
      const came = afterAnswer(answer, ctx.sentence(answer))
      return { ok: came.ok, said: came.said }
    },
  })

  const rows = rowsOf({
    ask: (words) => composer.put(words),
    again: (key) => outbox.again(key),
    change(key) {
      const one = outbox.take(key)
      if (one !== null) composer.put(one.words, one.files, one.lost)
    },
    clear: (key) => outbox.clear(key),
    retry() {
      failed = false
      draw()
      readBack()
    },
  })
  const items = vlistOf({
    scroll,
    node: list,
    create: rows.create,
    fill: (one, item) => rows.fill(one, item, drawing()),
    keeps: rows.keeps,
    guess: rows.guess,
    moved: () => {
      latest.hidden = items.pinned()
      readBack()
    },
  })
  const drop = el('p', { class: 'drop-here', text: 'Drop it to add it to your message' })
  drop.hidden = true
  into(node, head, opening, scroll, latest, composer.node, drop)

  const drawing = () => ({
    now: view.now,
    device: ctx.session()?.device ?? null,
    rows: view.rows,
    names,
    byKey,
    mine: talkOf(view.store)?.mine === true,
  })

  /** Read the page before, where somebody is near the top or something between is unread. */
  function readBack() {
    if (reading !== null || finding !== null || failed || view === null) return
    if (scroll.clientHeight === 0) return
    const does = whatToRead()
    if (does === null) return
    reading = does().then((read) => {
      reading = null
      if (!read) failed = true
      draw()
    })
  }

  /** What is to read where the reader is now, or null. */
  function whatToRead() {
    const next = lines.next()
    const gap = list.querySelector('.ti-gap')
    if (gap !== null) {
      // Below the reader, it is read on from what they are reading. Above
      // them, it is read back from the newest lines.
      const below = gap.getBoundingClientRect().top > scroll.getBoundingClientRect().top
      const place = below ? lines.further(false) : null
      if (place !== null) return () => readPlace(place, false)
      if (next?.gap === true) return () => readOlder(next.before)
    }
    if (items.top() > NEAR) return null
    const place = lines.further(true)
    if (place !== null) return () => readPlace(place, true)
    return next === null ? null : () => readOlder(next.before)
  }

  /** The lines before one the window knows. False where they could not be read. */
  async function readOlder(before) {
    const got = await ctx.ask('GET', `/api/chat?before=${encodeURIComponent(before)}`)
    if (!good(got)) return false
    lines.older(got.body)
    return true
  }

  /** The record read on from a line that was found. */
  async function readPlace(place, older) {
    const got = await ctx.ask('GET', `/api/chat/page?page=${encodeURIComponent(place)}`)
    if (!good(got)) return false
    lines.on(got.body, older)
    return true
  }

  const good = (got) => got.status === 200 && got.body?.v === 1 && isRead(got.body.why)
  const isRead = (why) => why !== 'unread' && why !== 'busy'

  /**
   * Look through everything said before the lines held here. `heard` is told
   * `{ rows, going, done, failed, to }` as it goes. Nothing more is asked for
   * once it has stopped.
   */
  function search(typed, heard) {
    const before = lines.from()
    const quit = new AbortController()
    /** The places in the record read so far, the newest first. */
    const pages = []
    const rows = []
    let from = null
    let to = null
    let going = false
    let done = before === null
    let bad = false
    const tell = () => {
      if (!quit.signal.aborted) heard({ rows, going, done, failed: bad, to })
    }
    async function one() {
      const query = new URLSearchParams({ q: typed, before })
      if (from !== null) query.set('from', from)
      for (let tries = 0; ; tries += 1) {
        const got = await ctx.ask('GET', `/api/chat/find?${query}`, undefined, quit.signal)
        if (got.body?.why !== 'busy' || tries === BUSY_TRIES || quit.signal.aborted) return got
        await waited(BUSY_MS)
      }
    }
    async function more() {
      if (going || done || quit.signal.aborted) return
      going = true
      bad = false
      tell()
      const enough = rows.length + FOUND_PAGE
      while (rows.length < enough && !done && !bad) {
        const got = await one()
        if (quit.signal.aborted) return
        if (!good(got)) bad = true
        else {
          pages.push(...got.body.pages)
          rows.push(...got.body.found.map((row) => hitOf(row, pages)))
          from = got.body.next
          to = got.body.to ?? to
          done = from === null
          tell()
        }
      }
      going = false
      tell()
    }
    void more()
    return { more, stop: () => quit.abort() }
  }

  const hitOf = (row, pages) => ({
    key: `said:${row.id}`,
    name: NAMED[row.kind] ?? 'Tade',
    said:
      row.kind === 'tool' ? `${callSaid(row.tool, row.outcome)} ${briefSaid(row.said)}` : row.said,
    at: row.at,
    group: 'Said',
    open: () => open(row, pages.slice(0, Math.max(0, pages.indexOf(row.page)))),
  })

  /** Put a line that was found on the screen, reading what it needs. */
  async function open(row, newer) {
    const mine = {}
    finding = mine
    const said = (words) => {
      opening.hidden = words === ''
      textIn(opening, words)
    }
    if (!lines.has(row.id)) said('Opening it…')
    await reading
    const read =
      lines.has(row.id) ||
      (await (row.page === null ? readTo(row, mine) : readAt(row, newer, mine)))
    // Another was opened while this one was read.
    if (finding !== mine) return
    finding = null
    said(read ? '' : 'That part of the conversation could not be read. Find it again to try again.')
    if (!read) return
    failed = false
    draw()
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    reveal(row.id)
  }

  /** Back to a line the window holds. */
  async function readTo(row, mine) {
    for (let n = 0; n < 30 && !lines.has(row.id); n += 1) {
      const next = lines.next()
      if (next === null || finding !== mine || !(await readOlder(next.before))) break
    }
    return lines.has(row.id)
  }

  /** The stretch of the record a line is in. */
  async function readAt(row, newer, mine) {
    const query = new URLSearchParams({ page: row.page, around: row.id })
    const got = await ctx.ask('GET', `/api/chat/page?${query}`)
    if (finding !== mine || !good(got)) return false
    lines.stretch(got.body, newer)
    return lines.has(row.id)
  }

  function reveal(id) {
    const item = all().find(
      (one) => one.line?.id === id || one.calls?.some((call) => call.id === id),
    )
    if (item === undefined) return
    const row = items.reveal(item.key)
    row?.classList.add('is-found')
    setTimeout(() => row?.classList.remove('is-found'), 2_000)
  }

  function all() {
    const talk = talkOf(view.store)
    const held = lines.all()
    const out = itemsOf(held, outbox.all(), lines.gap())
    if (failed)
      out.unshift({
        key: 'top',
        kind: 'top',
        loose: true,
        said: 'What came before could not be read.',
        again: true,
      })
    else if (lines.earlier())
      out.unshift({ key: 'top', kind: 'top', loose: true, said: 'Reading what came before…' })
    else if (held.length > 0)
      out.unshift({ key: 'top', kind: 'top', loose: true, said: 'The conversation starts here.' })
    if (talk?.busy === true)
      out.push({ key: 'doing', kind: 'doing', said: doingNow(held, talk), took: tookSaid(talk) })
    else if (held.length === 0 && outbox.all().length === 0 && view.store.had)
      out.push({ key: 'none', kind: 'none' })
    return out
  }

  /** What it is at. A call in flight is the line above, whole, and is not said twice. */
  const doingNow = (held, talk) =>
    held.at(-1)?.outcome === 'running' ? 'Working…' : doingOf(held, talk)

  const tookSaid = (talk) => {
    if (talk.since === null || talk.since === undefined) return ''
    // The machine's own clock, moved on by this one's: the two are never the same.
    return ageSaid(talk.since, heard.machine + (Date.now() - heard.here)) ?? ''
  }

  function draw() {
    if (view === null) return
    items.update(all())
  }

  // Dropped anywhere on the conversation: the box has it.
  let over = 0
  const carries = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files')
  node.addEventListener('dragenter', (event) => {
    if (!carries(event)) return
    over += 1
    drop.hidden = false
  })
  node.addEventListener('dragover', (event) => {
    if (carries(event)) event.preventDefault()
  })
  node.addEventListener('dragleave', (event) => {
    if (!carries(event)) return
    over = Math.max(0, over - 1)
    drop.hidden = over === 0
  })
  node.addEventListener('drop', (event) => {
    over = 0
    drop.hidden = true
    if (!carries(event)) return
    event.preventDefault()
    composer.take([...event.dataTransfer.files])
  })
  // Words are kept past the page. A picture or a file never is, and nor are
  // words in a browser that keeps nothing.
  globalThis.addEventListener('beforeunload', (event) => {
    if (outbox.losing() || composer.losing()) event.preventDefault()
  })
  globalThis.addEventListener('storage', () => outbox.sync())

  return {
    node,
    type: () => composer.focus(),
    /** Words typed somewhere else on the page, sent as this box sends them (`outbox.js`). */
    say(words) {
      outbox.send(words, [])
      items.toFoot()
    },
    /** What was kept when the page was last closed, once it is known whose this device is. */
    restore() {
      const { words, files } = unsent.draft()
      composer.restore(words, files)
      outbox.restore()
    },
    /** The stream is back, or the page is looked at again. */
    back: () => {
      outbox.back()
      failed = false
    },
    /** Every line held, for Find: by its words, newest first. */
    findable(does) {
      return [...lines.all()].reverse().flatMap((line) => {
        const words = wordsOf(line)
        if (words === '') return []
        const name = NAMED[line.kind] ?? 'Tade'
        return [
          {
            key: `said:${line.id}`,
            name,
            said: '',
            group: 'Said',
            words,
            does: () => does(line.id),
          },
        ]
      })
    },
    /** Put one line on the screen, found by its words. */
    reveal,
    /** Look through the whole of it for Find. */
    search,
    /** `{ store, rows, now, on, live }`; `on` is whether it has the pane's place. */
    update(next) {
      view = next
      node.setAttribute('role', next.on ? 'main' : 'complementary')
      // With the screen to itself the list is hidden at every width, so this is the page's heading.
      topHeading(title, next.on)
      beside.hidden = !next.on
      const talk = talkOf(next.store)
      const at = next.store.fresh?.at ?? ''
      if (at !== heard.at) heard = { at, machine: Date.parse(at) || next.now, here: Date.now() }
      const moreBefore = omitted(next.store, 'chat') > 0 || talk?.earlier === true
      lines.newest(chatOf(next.store), next.store.fresh?.epoch ?? null, moreBefore)
      outbox.seen(lines.all().slice(-200), ctx.session()?.device ?? null)
      names = next.rows.map((row) => `${row.key}:${row.name}`).join('|')
      byKey = new Map(next.rows.map((row) => [row.key, row]))
      textIn(sub, talk?.model ? `Runs on ${talk.model}` : next.on ? '' : 'Always here')
      classOn(node, 'is-off', talk === null)
      composer.update(talk)
      draw()
      const now = talk?.busy === true
      if (busy && !now) ctx.announce('Tade answered.')
      busy = now
      if (now && ticking === null)
        ticking = setInterval(() => {
          if (document.visibilityState === 'visible') draw()
        }, 1_000)
      if (!now && ticking !== null) {
        clearInterval(ticking)
        ticking = null
      }
    },
  }
}
