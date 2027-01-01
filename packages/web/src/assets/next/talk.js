// The conversation with Tade, whole: the screen, and on a wide one the column
// that is always there. It is one thing on the page, moved between the two by
// the stylesheet alone, so the place, the draft and what is open are the same.

import { afterAnswer, stopBody } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, textIn } from '../dom.js'
import { chatOf, omitted, talkOf } from '../store.js'
import { unheard } from '../trouble.js'
import { maybeSaid } from './acts.js'
import { composerOf } from './composer.js'
import { backgroundSaid } from './foot.js'
import { openJobs } from './frame.js'
import { handsTo } from './hand.js'
import { button, topHeading } from './make.js'
import { outboxOf } from './outbox.js'
import { HOME } from './place.js'
import { historyOf } from './said-keys.js'
import { itemsOf, timesLater, wordsOf } from './talk-items.js'
import { linesOf } from './talk-lines.js'
import { rowsOf } from './talk-row.js'
import { unsentOf } from './unsent.js'
import { vlistOf } from './vlist.js'

/** Where the window has no room for the conversation beside the work (`side.css`): it is one line there. */
export const COMPACT = '(max-width: 1100px), (pointer: coarse)'
/** Compact except on a tablet, whose orchestrator shares its panel with the terminal tabs. */
export const compactTalk = () =>
  globalThis.matchMedia?.(COMPACT).matches === true &&
  globalThis.document?.documentElement?.classList.contains('terminals-tablet') !== true

/** A wide page too short for the panel (`talk.css`): the conversation is one line there too. */
const SHORT = '(min-width: 721px) and (max-height: 520px)'
/** Whether the page has the panel at all: a desk, or a tablet. Everywhere else Tade is a page. */
export const panelHere = () => !compactTalk() && globalThis.matchMedia?.(SHORT).matches !== true
/** A desk: the panel, and no Tade among the screens' own tabs. */
export const deskHere = () => panelHere() && globalThis.matchMedia?.(COMPACT).matches !== true

/**
 * What was said, as one line for the head it folds to: its prose, without a table's rows or
 * the marks markdown draws with, so `| Plan | Used |` is never what is read there.
 */
export function lineOf(words) {
  return words
    .split('\n')
    .filter((one) => !/^\s*(\||```|[-:| ]+$)/.test(one))
    .join(' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** How near the top reads further back, in pixels. */
const NEAR = 1_200
/** Whose line it is, in Find. */
const NAMED = { asked: 'You', tool: 'Step' }

/** `of` says which orchestrator's it is (`talks.js`): its `id`, null for Tade's, and `name()`. */
export function talkScreen(ctx, of = { id: null }) {
  const node = el('section', { class: 'tade', attrs: { tabindex: '-1', 'aria-label': 'Tade' } })
  // Where the visible head is gone, the same heading stays for a screen reader.
  const phoneHeading = el('div', { class: 'sr-only talk-phone-heading' })
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to For you',
    does: () => ctx.screen('you'),
  })
  // Named as the window's tab over its strip names it, and no more: the window
  // says its model in the foot, beside its other figures, never over the words.
  const title = el('h2', { text: 'orchestrator' })
  // Notes and the other chats are the sidebar's Work links and Find's, never buttons over the words.
  /** The same count in its head, where the strip along a desk's foot has no rows to give a line. */
  const jobsHead = el('button', {
    class: 'talk-bg-n',
    attrs: { type: 'button', 'aria-haspopup': 'dialog' },
  })
  jobsHead.hidden = true
  jobsHead.addEventListener('click', () => openJobs(ctx))
  // One line, as the window's `orchestrator  +` row: the chosen orchestrator's tab (`talks.js`
  // fills `tabsAt`), then any terminals, the newest line said where the box is folded away, and
  // its presses — Stop only while a turn runs and the box is not there to hold it, ▾ to fold, ⤢
  // the whole page.
  const tabsAt = el('div', { class: 'talk-tabs-at' })
  const newest = el('span', { class: 'talk-newest' })
  const hstop = button('', {
    kind: 'bare talk-hstop',
    icon: 'stop',
    label: 'Stop what Tade is doing',
  })
  hstop.hidden = true
  hstop.addEventListener('click', () =>
    stopTurn().then((done) => ctx.announce(done.said || (done.ok ? 'Stopped.' : ''))),
  )
  const fold = button('', {
    kind: 'bare talk-fold',
    icon: 'chevron',
    does: () => ctx.foldTade(),
  })
  const full = button('', {
    kind: 'bare talk-full',
    icon: 'full',
    does: () => (view?.on === true ? ctx.unfull() : ctx.screen('tade', true)),
  })
  into(head, back, title, tabsAt, newest, jobsHead, hstop, fold, full)
  // Where it is only its line (`is-line`), the line is a press: back where it was on a desk folded
  // (`dock.js`), or its own page where the window has no room for it beside the work.
  head.addEventListener('click', (event) => {
    if (!node.classList.contains('is-line') || event.target.closest?.('button, a') != null) return
    if (compactTalk()) ctx.screen('tade')
  })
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
  /**
   * What it left running so it could keep answering, over its box: the count
   * the window's strip says and each job with its age. Said on a phone too,
   * where the panel's head is not drawn. Nothing while none runs.
   */
  const jobs = el('button', {
    class: 'talk-bg',
    attrs: { type: 'button', 'aria-haspopup': 'dialog' },
  })
  jobs.hidden = true
  jobs.addEventListener('click', () => openJobs(ctx))

  const lines = linesOf()
  let view = null
  /** A page being read, and Find's look through the record once it is read (`talk-find.js`). */
  let reading = null
  let finder = null
  let found = null
  let failed = false
  let names = ''
  let byKey = new Map()
  let ticking = null
  /** The turn that was going at the last paint, so its end is said once. */
  let busy = false
  /** What the machine's clock last said, and when that was here. */
  let heard = { at: '', machine: 0, here: 0 }

  const unsent = unsentOf(
    of.id === null ? 'tade' : `tade:${of.id}`,
    () => ctx.session()?.device ?? null,
  )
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
  handsTo(
    {
      on: () => talkOf(ctx.store()) !== null,
      send(words, inbox = [], open = false) {
        const key = outbox.send(words, [], inbox)
        items.toFoot()
        // Open the conversation for a hand-over, but never put its words in
        // the composer or take focus from what the person was writing.
        if (open) ctx.screen('tade')
        return key
      },
      state: (key) => handedState(key),
      draft(words, inbox = []) {
        // Handed from the Inbox: those items go with the next words sent, and are
        // with Tade from then (`inbox_handed`); nothing is handed until then.
        handedKeys = inbox
        composer.put(words)
        ctx.screen('tade')
        requestAnimationFrame(() => requestAnimationFrame(() => composer.focus()))
      },
    },
    of.id,
  )

  /** What became of one message sent from a press: in the outbox, or in the conversation. */
  function handedState(key) {
    const one = outbox.all().find((each) => each.key === key)
    if (one !== undefined) return { state: one.state, said: one.said }
    const all = lines.all()
    const at = all.findIndex((line) => line.kind === 'asked' && line.key === key)
    const busy = talkOf(ctx.store())?.busy === true
    if (at === -1) return { state: 'sent', said: '', answer: '', busy, has: false }
    const next = all.findIndex((line, n) => n > at && line.kind === 'asked')
    const turn = all.slice(at + 1, next === -1 ? all.length : next)
    const words = turn
      .filter((line) => line.kind === 'reply' || line.kind === 'own')
      .map(wordsOf)
      .filter((one) => one.trim() !== '')
    return {
      state: 'sent',
      said: '',
      answer: words.at(-1) ?? '',
      busy: busy && next === -1,
      has: true,
    }
  }

  /** Inbox items Hand put on the line, waiting for the words they go with. */
  let handedKeys = []
  const composer = composerOf(ctx, {
    keep: unsent.setDraft,
    // What was said to Tade, as far back as is read, then what is on its way.
    history: () =>
      historyOf([
        ...lines
          .all()
          .filter((line) => line.kind === 'asked')
          .map(wordsOf),
        ...outbox.all().map((one) => one.words),
      ]),
    send(words, files) {
      outbox.send(words, files, handedKeys)
      handedKeys = []
      items.toFoot()
    },
    stop: () => stopTurn(),
    // `/todos` opens the list here, as it does at the machine, over this one's projects.
    todos: () => ctx.go({ ...HOME, view: 'todos', at: of.id ?? '' }, 'push'),
  })

  /** Stop the turn, from the box or from the head of the line it folded to. */
  async function stopTurn() {
    const talk = talkOf(ctx.store())
    const answer = await ctx.ask('POST', '/api/ask/stop', stopBody(talk, keyOf(), ctx.revOf()))
    if (unheard(answer)) return { ok: false, said: maybeSaid() }
    const came = afterAnswer(answer, ctx.sentence(answer))
    return { ok: came.ok, said: came.said }
  }

  const rows = rowsOf({
    ask: (words) => composer.put(words),
    again: (key) => outbox.again(key),
    change(key) {
      const one = outbox.take(key)
      if (one !== null) composer.put(one.words, one.files, one.lost)
    },
    clear: (key) => outbox.clear(key),
    /** The window's `more` over the first line: what was said before it, read now. */
    earlier() {
      failed = false
      readBack(true)
    },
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
  into(node, phoneHeading, head, opening, scroll, latest, jobs, composer.node, drop)

  const drawing = () => ({
    now: view.now,
    device: ctx.session()?.device ?? null,
    rows: view.rows,
    names,
    byKey,
    mine: talkOf(view.store)?.mine === true,
  })

  /**
   * Read the page before, where somebody is near the top or something between
   * is unread — or wherever they are, where they pressed `more` (`asked`).
   */
  function readBack(asked = false) {
    if (reading !== null || found?.busy() || failed || view === null) return
    if (scroll.clientHeight === 0) return
    const does = whatToRead(asked)
    if (does === null) return
    reading = does().then((read) => {
      reading = null
      if (!read) failed = true
      draw()
    })
    // Said at once: `… reading what was said before`, in place of the `more` pressed.
    draw()
  }

  /** What is to read where the reader is now, or null. */
  function whatToRead(asked = false) {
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
    if (items.top() > NEAR && !asked) return null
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
   * Look through everything said before the lines held here, for Find: read
   * when Find first looks (`talk-find.js`), as Find's own items are. `heard` is
   * told `{ rows, going, done, failed, to }` as it goes.
   */
  function search(typed, heard) {
    let inner = null
    let stopped = false
    finder ??= import('./talk-find.js').then(({ finderOf }) =>
      finderOf({
        ask: ctx.ask,
        lines,
        good,
        draw,
        reveal,
        readOlder,
        reading: () => reading,
        unfail: () => {
          failed = false
        },
        said(words) {
          opening.hidden = words === ''
          textIn(opening, words)
        },
      }),
    )
    finder.then(
      (made) => {
        found = made
        if (!stopped) inner = made.search(typed, heard)
      },
      // A machine that is away cannot hand it over: said, with why, and as a look
      // that failed; asked again at the next look.
      (err) => {
        finder = null
        ctx.announce(`Find could not look back through the conversation: ${err}`)
        if (!stopped) heard({ rows: [], failed: true, to: null })
      },
    )
    return {
      more: () => inner?.more(),
      stop() {
        stopped = true
        inner?.stop()
      },
    }
  }

  function reveal(id) {
    const item = all().find((one) => one.line?.id === id)
    if (item === undefined) return
    const row = items.reveal(item.key)
    row?.classList.add('is-found')
    setTimeout(() => row?.classList.remove('is-found'), 2_000)
  }

  function all() {
    const talk = talkOf(view.store)
    const held = lines.all()
    const out = itemsOf(held, outbox.all(), lines.gap())
    // As the window's strip: more in the record is `↑ said before this` with its
    // `more`, read as somebody scrolls up to it too; the start of it is nothing.
    if (failed)
      out.unshift({
        key: 'top',
        kind: 'top',
        loose: true,
        said: 'What came before could not be read.',
        again: true,
      })
    else if (lines.earlier())
      out.unshift({ key: 'top', kind: 'top', loose: true, reading: reading !== null })
    if (talk?.busy === true && quietTurn(held))
      out.push({ key: 'doing', kind: 'doing', seconds: secondsOf(talk) })
    else if (held.length === 0 && outbox.all().length === 0 && view.store.had)
      out.push({ key: 'none', kind: 'none' })
    return out
  }

  /**
   * Whether a turn shows nothing of itself: the window's spinner and `thinking`
   * stand only where no answer is arriving and no call is running, each of which
   * is already its own line.
   */
  const quietTurn = (held) => {
    const last = held.at(-1)
    if ((last?.kind === 'reply' || last?.kind === 'own') && last.streaming === true) return false
    return !held.some((line) => line.kind === 'tool' && line.outcome === 'running')
  }

  /** How long the turn has been going, on the machine's own clock moved on by this one's. */
  const secondsOf = (talk) => {
    const since = Date.parse(talk.since ?? '')
    if (Number.isNaN(since)) return 0
    return Math.max(0, Math.floor((heard.machine + (Date.now() - heard.here) - since) / 1000))
  }

  function draw() {
    if (view === null) return
    items.update(all())
  }
  void timesLater(draw)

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
    id: of.id,
    node,
    type: () => composer.focus(),
    /** Its head: the panel is moved by it (`dock-move.js`), and the tabs stand in it (`talks.js`). */
    head,
    tabsAt,
    /** Do what moves the panel, with the conversation kept at its place (`dock.js`). */
    through: (does) => items.through(does),
    /** Opened, from a tab, the rail or its page: at the newest line, wherever it was left. */
    toFoot: () => items.toFoot(),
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
      // Its own page opened: what was said last is what is read first.
      const opened = next.on && view?.on !== true
      view = next
      node.setAttribute('role', next.on ? 'main' : 'complementary')
      const several = next.talks?.length > 0
      const name = of.name?.() ?? 'Tade'
      // Whom it goes to is said before anything is sent, where there are several.
      textIn(title, several ? name : 'orchestrator')
      if (node.getAttribute('aria-label') !== name) node.setAttribute('aria-label', name)
      // With the screen to itself the list is hidden at every width, so this is the page's heading.
      topHeading(title, next.on)
      // Where navigation replaces the head (`nav-orchestrator.css`); terminals beside it keep it.
      const headGone =
        next.alone ||
        (next.on &&
          document.documentElement?.classList.contains('nav-tade') === true &&
          document.documentElement?.classList.contains('terminals-tablet') === false)
      if (headGone) phoneHeading.append(title)
      else if (title.parentNode !== head) back.after(title)
      const talk = talkOf(next.store)
      const at = next.store.fresh?.at ?? ''
      if (at !== heard.at) heard = { at, machine: Date.parse(at) || next.now, here: Date.now() }
      const moreBefore = omitted(next.store, 'chat') > 0 || talk?.earlier === true
      lines.newest(chatOf(next.store), next.store.fresh?.epoch ?? null, moreBefore)
      outbox.seen(lines.all().slice(-200), ctx.session()?.device ?? null)
      names = next.rows.map((row) => `${row.key}:${row.name}`).join('|')
      byKey = new Map(next.rows.map((row) => [row.key, row]))
      classOn(node, 'is-off', talk === null)
      // The machine's own jobs are Tade's orchestrator's; another's conversation has none here.
      const running = of.id === null ? backgroundSaid(next.store.background, next.now) : null
      jobs.hidden = running === null
      jobsHead.hidden = running === null
      // The head is one line: the count alone, `⧗ 2`, its jobs in its title and its sheet.
      textIn(jobsHead, running === null ? '' : `⧗ ${running.each.length}`)
      jobsHead.setAttribute('aria-label', running?.said ?? '')
      if (jobsHead.title !== (running?.tip ?? '')) jobsHead.title = running?.tip ?? ''
      textIn(
        jobs,
        running === null
          ? ''
          : [running.said, ...running.each.map((one) => `${one.what} ${one.age}`.trim())].join(
              ' · ',
            ),
      )
      composer.update(talk, name, of.id)
      draw()
      if (opened) items.toFoot()
      const now = talk?.busy === true
      classOn(node, 'is-busy', now)
      hstop.hidden = !now
      // The newest thing said, for the line it folds to: the words of a turn, never a tool's name alone.
      const last = [...lines.all()]
        .reverse()
        .find((line) => line.kind !== 'tool' && wordsOf(line).trim() !== '')
      const said = now ? 'thinking…' : last === undefined ? '' : lineOf(wordsOf(last))
      textIn(newest, said)
      classOn(newest, 'is-busy', now)
      const folded = document.body.classList.contains('tade-folded')
      // One line along the bottom: folded on a desk, or wherever the work has the room to itself.
      const compact = compactTalk()
      classOn(node, 'is-line', !next.on && (folded || compact))
      classOn(node, 'is-compact', compact)
      const fl = folded ? `Show ${name} (⌘J)` : `Fold ${name} to one line (⌘J)`
      if (fold.getAttribute('aria-label') !== fl) fold.setAttribute('aria-label', fl)
      classOn(fold, 'is-folded', folded)
      const wl = next.on ? `Put ${name} back beside the work` : `${name} on the whole page`
      if (full.getAttribute('aria-label') !== wl) full.setAttribute('aria-label', wl)
      classOn(full, 'on', next.on)
      if (busy && !now) ctx.announce(`${name} answered.`)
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
