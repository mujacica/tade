// The Desk: who this is, the stream, the place in the address, and one paint.
//
// The frame is built once and every part patches itself from one view, worked
// out once a paint (`folds.js`, `work.js`). A new screen is a word in `place.js`'s
// `VIEWS`, a row in `frame.js`'s `SCREENS` and a screen in `screens.js`.

import { actsOf } from '../acts.js'
import { attentionAfter, countShown, notify } from '../attention.js'
import { answersWith } from '../conversation.js'
import { el, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { forget, startInstall, takeUpdate } from '../install.js'
import { connectionOf, outsideOf, standingOf } from '../live.js'
import { countsOf, forgetView, readView, saveView } from '../offline.js'
import { mustLogIn, passkeys } from '../passkey.js'
import { looking, resend } from '../push.js'
import { restarter } from '../restart.js'
import { roomOn } from '../room.js'
import { barsFor, endingBar } from '../shell.js'
import { shellBars } from '../shell-bars.js'
import { emptyStore, projectsOf, talkOf } from '../store.js'
import { typing } from '../switch.js'
import { forgetUnsent } from '../unsent.js'
import { agentsSideOf, agentsView, projectNow, projectTabsOf, tabsView } from './agents.js'
import { asker, sentence, stream } from './ask.js'
import { copyBarOf } from './copy-hidden.js'
import { docsPaneOf } from './docs-pane.js'
import { emptyScreen } from './empty.js'
import {
  crossed,
  docsIn,
  everyRow,
  keyOf,
  limitsOf,
  openedIn,
  projectsIn,
  queuedIn,
} from './folds.js'
import { todayOf } from './foot.js'
import { frameOf } from './frame.js'
import {
  answeredRows,
  cardIn,
  cardQueue,
  emptySaid,
  foldedRows,
  inboxGroupOf,
  inboxOf,
  itemIdOf,
  needCount,
  nextOf,
  seenIn,
  thereRows,
} from './inbox.js'
import { inboxCardOf } from './inbox-card.js'
import { answerOn, rowPress } from './inbox-press.js'
import { wireKeys } from './keys.js'
import { listOf } from './list.js'
import { loginScreen } from './login.js'
import { confirmsOn } from './make.js'
import { filterOf, findOf } from './over.js'
import { paneOf } from './pane.js'
import {
  DESK,
  docOf,
  filtered,
  HOME,
  onCard,
  onPlain,
  onShells,
  onTimeline,
  onTree,
  pathOf,
  placeAt,
  placeOf,
} from './place.js'
import {
  chosenOf,
  HERE,
  hereAgentsOf,
  inboxFace,
  monogramOf,
  pillOf,
  placePath,
  placeScreenOf,
  placesIn,
  railOf,
  railShown,
  sheetOf,
  tilesOf,
} from './rail.js'
import { keepRestartHidden, restartHiddenKept, restartPutAway } from './restart-hidden.js'
import { reviewRows } from './review-rows.js'
import { PANE_VIEWS, screensOf } from './screens.js'
import { sizesOn } from './sizes.js'
import { talkScreen } from './talk.js'
import { themeKept, themeOn } from './theme.js'
import { unreached } from './unreached.js'

/** Everything this page holds. */
const held = { session: null, shell: null, store: emptyStore(), unproven: () => void freshen() }
let place = placeAt(location.pathname, location.search)
// An old address is this page's own from here on: another page's, or the Queue
// screen's that went (`queueIs`), which a project's overview or the Projects took.
const oldAddress =
  location.pathname !== DESK || new URLSearchParams(location.search).get('v') === 'queue'
if (oldAddress) history.replaceState(null, '', pathOf(place))
let wanted = null
let rows = []
/** The Inbox's rows: this machine's, then what waits at every other place on the rail (`thereRows`). */
let inboxRows = []
/** Where each Inbox row was first drawn, so none moves under a finger (`inbox.js`). */
const seen = new Map()
/**
 * What was answered from the card, by its id, and when: out of the card's turn
 * until the machine says it no longer waits, or a while has gone by and it
 * still does — then it is back, because the answer did not take.
 */
const answeredHere = new Map()
const ANSWERED_HOLDS_MS = 30_000
/** The card's items, in order, as last drawn: where an item that went was (`cardIn`). */
let cardBefore = []
let broke = null
let changed = false
/** The version of Tade on disk newer than the one running, `''` for code with none; null while none is. */
let restart = null
/** The version the restart bar was put away for: away until Tade says a newer one (`restart-hidden.js`). */
let restartHidden = restartHiddenKept()
let newer = false
/** Why this browser kept no copy, where the machine offered one: the address, its certificate, or the browser. */
let refused = null
/** The copy's bar: why it was put away on this device, and its presses (`copy-hidden.js`). */
const copyBar = copyBarOf(() => paint())
/** When the last view was written, so a paint is not a write. */
let keptAt = 0

// Light, dark or the system's, as this device chose in Settings (`theme.js`).
themeOn(document.documentElement, themeKept())

const ask = asker(held)
answersWith(ask)

const ctx = {
  ask,
  sentence,
  session: () => held.session,
  store: () => held.store,
  paint: () => paint(),
  announce: (said) => textIn(frame.announce, said),
  revOf: () => held.store.fresh?.rev ?? 0,
  place: () => place,
  find: () => void openFind(),
  openFilter: () => {
    filter.open()
    paint()
  },
  now: () => Date.now(),
  live: () => live(),
  rows: () => rows,
  go: (next, how) => go(next, how),
  filter: (part) => go({ ...place, ...part, task: null }, 'replace'),
  byProject: () => go({ ...place, byProject: !place.byProject }, 'replace'),
  screen: (view) => go({ ...place, view, task: null, item: null }, 'push'),
  /** The Inbox's tile on the rail: every machine's Inbox, on this machine's page. */
  inbox: () => go({ ...HOME, projects: place.projects, byProject: place.byProject }, 'push'),
  back: () => {
    if (history.state?.opened === true) history.back()
    else if (place.item !== null) go({ ...place, item: null }, 'replace')
    else if (place.task !== null) go({ ...place, task: null }, 'replace')
    else if (onTree(place)) go(outOf(place), 'replace')
    else if (onShells(place)) go(outOfShells(place), 'replace')
    else if (onPlain(place) && place.at !== '') go({ ...place, at: '' }, 'replace')
    // A screen of Settings goes back to Settings, and Settings to the Inbox.
    else if (onPlain(place))
      go(place.view === 'settings' ? HOME : { ...HOME, view: 'settings' }, 'replace')
    else if (place.view === 'machine') go(HOME, 'replace')
    // An agent's Timeline goes back to the agent.
    else if (onTimeline(place)) go({ ...HOME, task: place.of }, 'replace')
    else go({ ...place, view: 'projects', project: null }, 'replace')
  },
  peek: (link) => {
    // Moving through the list reads each agent beside it, where there is a beside.
    if (!narrow()) go(placeOf(new URL(link.href).search), 'replace')
  },
  /** ⌘K's items: the chosen machine's, or with `every` (Tab in it) every machine's. */
  /** Null while `findable.js` is read, the first time Find opens. */
  findable: (every) => (findableIn === null ? null : findableIn(every)),
  findScope: () => {
    const places = placesIn(held.store.places)
    const name = places.find((one) => one.id === HERE)?.name ?? ''
    return { many: railShown(places), here: chosen === HERE, name }
  },
  deep: (typed, heard) => talk.search(typed, heard),
  /** Words about an agent's work, put in its box and shown there. Nothing is sent. */
  tell: (row, words) => {
    pane.put(row.key, words)
    go({ ...HOME, task: row.id }, 'push')
    // Once it is drawn: what is hidden takes no focus.
    requestAnimationFrame(() => requestAnimationFrame(() => pane.type()))
  },
  /** Words typed where work is added, sent to Tade instead and its screen opened on them. */
  toTade: (words) => {
    talk.say(words)
    ctx.screen('tade')
  },
  /** Whether talking to Tade is on here: a page with nothing to talk to offers no way to. */
  talking: () => Boolean(talkOf(held.store)),
  freshen: () => freshen(),
  /** Restart Tade (Settings → Updates): settled once the machine answered, then where it stands. */
  restart: async () => {
    await restarting.press()
    return restarting.standing()
  },
  shell: () => held.shell,
  signedOut: () => signedOut(),
  rowPress: (row) => rowPress(ctx, row, () => pane.type()),
  openSaid: (one) => {
    ctx.screen('tade')
    void one.open()
  },
  /** Choose a place on the machine rail: this machine's Desk, or another's screen. */
  choose: (id) => choose(id),
  openSheet: () => {
    sheet.open()
  },
  closeSheet: () => {
    sheet.close()
    pill.node.focus()
  },
}

/** Reviews that wait for the person and are nobody's task here. */
const offered = reviewRows(ctx)

const proving = passkeys({
  ask,
  freshen: () => freshen(),
  paint: () => paint(),
  credentials: () => navigator.credentials,
})
/** Restarting Tade: pressed on Settings → Updates, and said by the bars while it goes. */
const restarting = restarter(ctx, () => paint())
const frame = frameOf(ctx)
const list = listOf(ctx, { card: true })
const pane = paneOf(ctx)
/** The Inbox's card: one item in front, answered in turn (`inbox-card.js`). */
const card = inboxCardOf(ctx, {
  step: (id) => {
    card.forget()
    go({ ...place, task: null, item: id }, onCard(place) ? 'replace' : 'push')
  },
  answered: (id) => {
    const following = nextOf(cardQueue(inboxOf(inboxRows, place, seen, Date.now()), skipped()), id)
    answeredHere.set(id, Date.now())
    // The next one is in front at once; on a phone with nothing after it, the list.
    const to = following === null || itemIdOf(following) === id ? null : itemIdOf(following)
    go({ ...place, task: null, item: to }, 'replace')
  },
})
const docs = docsPaneOf(ctx)
const screens = screensOf(ctx)
const filter = filterOf(ctx)
const find = findOf(ctx)
/**
 * A question put with `tade_ask` whose answers do not fit on its row, answered
 * in a sheet over the Inbox: read the first time one is opened (`later.js`'s
 * reason), so a phone that never needs it never pays for it.
 */
let questions = null
ctx.askQuestion = async (_row, question, says) => {
  if (questions === null) {
    let made = null
    try {
      made = (await import('./question-sheet.js')).questionSheetOf
    } catch (err) {
      // A machine that is away cannot hand over the sheet: said, with why, and asked again on a press.
      const why = err instanceof Error ? err.message : String(err)
      ctx.announce(`The question could not be opened, as the machine did not answer (${why}).`)
      return
    }
    if (questions === null) {
      questions = made((typed) => answerOn(ctx, 'question', null, typed))
      document.body.append(questions.node)
    }
  }
  questions.open(question, says)
}
const talk = talkScreen(ctx)
/**
 * Everything there is to find (`findable.js`): read the first time Find is
 * opened (`later.js`'s reason), so a first open never pays for it. Find opens at
 * once, so nothing typed is lost, and is given its items when they come.
 */
let findableIn = null
let readingFind = false
async function openFind() {
  find.open()
  if (findableIn !== null || readingFind) return
  readingFind = true
  try {
    const made = (await import('./findable.js')).findableOf
    findableIn = made(ctx, { opened: () => opened(), chosen: () => chosen, pane, screens, talk })
    find.arrived()
  } catch (err) {
    // A machine that is away cannot hand it over: said, with why, and asked again at the next opening.
    const why = err instanceof Error ? err.message : String(err)
    ctx.announce(`Find could not read what there is, as the machine did not answer (${why}).`)
  } finally {
    readingFind = false
  }
}
/** Tade's mark in the pane's place on a wide screen with nothing open, as the window's empty pane. */
const emptyPane = emptyScreen()
/** The agents sidebar and the project tabs over everything (`agents.js`). */
const side = agentsSideOf()
const projectTabs = projectTabsOf()
frame.top.slot.append(projectTabs.node)
/** Where there is no sidebar, the way to every document. */
const allDocs = el('a', { class: 'all-docs', text: 'All documents' })
allDocs.setAttribute('href', pathOf({ ...HOME, view: 'docs' }))
const allSettings = el('a', { class: 'all-docs', text: 'Settings' })
allSettings.setAttribute('href', pathOf({ ...HOME, view: 'settings' }))
list.node.append(allDocs, allSettings)
frame.list.append(list.node)

const narrow = () => globalThis.matchMedia('(max-width: 720px)').matches

/** The machine rail (`rail.js`): drawn only where there is more than one place. */
const rail = railOf(ctx)
const pill = pillOf(ctx)
const sheet = sheetOf(ctx)
const placeScreen = placeScreenOf(ctx)
/** The place on the rail that is chosen: this machine unless the address says another. */
let chosen = HERE

/**
 * Choose a place, in the address so a reload and Back land there. This machine is its agents,
 * never the Inbox (every machine's, its own tile): from it the same address, a press that did nothing.
 */
function choose(id, agent = null) {
  if (id === HERE && place.view === 'you') place = { ...HOME, view: 'agents' }
  const path = id === HERE ? pathOf(place) : placePath(id, agent)
  if (`${location.pathname}${location.search}` !== path) {
    history.pushState({}, '', path)
    if (agent !== null) place = placeOf(path.slice(path.indexOf('?')))
  }
  paint()
}

// ── where we are ────────────────────────────────────────────────────────────

/** Go somewhere: a screen or an agent opened is a step back can undo, a filter is not. */
function go(next, how) {
  const path = pathOf(next)
  place = next
  const opened =
    next.task !== null ||
    onCard(next) ||
    next.view === 'project' ||
    next.view === 'machine' ||
    onTimeline(next) ||
    onTree(next) ||
    onShells(next) ||
    onPlain(next)
  if (how === 'push') history.pushState({ opened }, '', path)
  else if (how === 'replace') history.replaceState(history.state, '', path)
  paint()
}

/** One step out of a tree's screen: its list, then its agent or its project. */
function outOf(from) {
  if (from.at !== '') return { ...from, at: '' }
  if (from.of !== '') return { ...HOME, task: from.of }
  return { ...HOME, view: 'project', project: from.project }
}

/** One step out of the terminals: where they were opened from. */
function outOfShells(from) {
  if (from.project === null) return HOME
  if (from.of !== '') return { ...HOME, task: from.of }
  return { ...HOME, view: 'project', project: from.project }
}

/** A row's link, wherever it is pressed: opened here, unless a new tab was asked for. */
function wireLinks() {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = event.target.closest?.('a')
    if (link === null || link === undefined || link.target === '_blank') return
    const url = new URL(link.href)
    if (url.origin !== location.origin || url.pathname !== DESK) return
    event.preventDefault()
    const next = placeOf(url.search)
    // One item to another on the card is a step, never a page Back has to walk through.
    const stepped = onCard(next) && onCard(place)
    if (stepped) card.forget()
    go(
      next,
      stepped || (next.task !== null && place.task !== null && !narrow()) ? 'replace' : 'push',
    )
    if (onCard(next) && narrow()) card.node.focus({ preventScroll: true })
    else if (next.task !== null && narrow())
      (docOf(next.task) === null ? pane : docs).node.focus({ preventScroll: true })
    else if (next.view !== 'you' && next.task === null)
      (onTalk() ? talk : screens).node.focus({ preventScroll: true })
  })
  addEventListener('popstate', () => {
    place = placeOf(location.search)
    paint()
  })
}

// ── the paint ───────────────────────────────────────────────────────────────

const standing = () => {
  const { tries, open, ended } = link.state
  const first = !held.store.had && tries === 0 && !open && ended === null
  if (first) return 'connecting'
  return standingOf(connectionOf(link.state, Date.now()), link.state.tries)
}
const live = () => standing() === 'live'

/**
 * The row in the pane: the one the address names. Nothing is opened for you:
 * on the Inbox, what waits is on the card (`cardNow`), and with nothing
 * waiting the pane says where things stand (`standingOf` in `machine-screen.js`).
 */
function opened() {
  return openedIn(rows, place)
}

/** What the card holds out of its turn: answered here a moment ago. */
function skipped() {
  return new Set(answeredHere.keys())
}

/**
 * The card, where the Inbox has the pane: the item the address names, or on a
 * wide screen the first that waits. An item that went — answered here or
 * anywhere — gives its place to the one after it, and the address follows.
 */
function cardNow(sections, now, alone) {
  const answered = new Set(inboxRows.map((row) => itemIdOf(row)))
  for (const [id, at] of answeredHere)
    if (!answered.has(id) || now - at > ANSWERED_HOLDS_MS) answeredHere.delete(id)
  const queue = cardQueue(sections, skipped())
  const wanted = place.view === 'you' && place.task === null && (place.item !== null || !alone)
  const row = wanted ? cardIn(queue, place.item, cardBefore) : null
  cardBefore = queue.map(itemIdOf)
  if (place.item !== null && wanted && itemIdOf(row ?? { key: '' }) !== place.item) {
    // The address says what is in front, so a reload lands on it.
    place = { ...place, item: row === null ? null : itemIdOf(row) }
    history.replaceState(history.state, '', pathOf(place))
  }
  return { row, queue }
}

/**
 * The document that is open: an undecided one is a row like any other, and any
 * other is only its name until it is read.
 */
function docOpen(open) {
  if (open?.kind === 'doc') {
    return { ...open, of: { task: open.doc.task, name: open.doc.name }, live: true }
  }
  const of = docOf(place.task)
  if (of === null) return null
  const project = of.task.slice(0, of.task.indexOf('/'))
  return {
    kind: 'doc',
    key: keyOf(place.task),
    project,
    of,
    live: false,
    doc: null,
  }
}

/** Whether one of the screens has the pane, rather than an agent. */
const onScreen = () => PANE_VIEWS.includes(place.view) && place.task === null
/** Whether the conversation with Tade has the pane's place. */
const onTalk = () => place.view === 'tade' && place.task === null
/** What up and down move through. */
const moving = () => (onScreen() ? screens : list)

let painting = false

/** Paint on the next frame, once, however many changes came in together. */
function paint() {
  if (painting) return
  painting = true
  requestAnimationFrame(() => {
    painting = false
    draw()
  })
}

/** The open projects the tabs are of: the machine's list, else whatever its rows are in. */
function projectNames(projects) {
  const open = projectsOf(held.store).map((one) => one.name)
  return open.length > 0 ? open : projects.map((one) => one.name)
}

function draw() {
  const now = Date.now()
  // Grouped by the machine's own fold where it sends one (`foldedRows`).
  rows = foldedRows(everyRow(held.store), held.store.inbox, keyOf)
  offered.due(now)
  rows.push(...offered.rows(rows))
  // The Inbox is every machine's: what waits elsewhere wears its machine's tile.
  inboxRows = [...rows, ...thereRows(placesIn(held.store.places), keyOf, monogramOf)]
  const open = opened()
  const how = standing()
  const screen = onScreen()
  const read = screen || onTalk() ? null : docOpen(open)
  seenIn(seen, inboxRows, now)
  const counts = {
    need: needCount(inboxRows, place),
    queue: queuedIn(rows, place),
    docs: docsIn(rows, place),
  }
  const all = {
    need: needCount(inboxRows),
    queue: queuedIn(rows, HOME),
    docs: docsIn(rows, HOME),
  }
  const limits = limitsOf(held.store)
  // What needs you in each is the Inbox's count, so a badge never says less than it.
  const needIn = (key, name) => needCount(rows.filter((row) => row[key] === name))
  const projects = projectsIn(held.store, rows).map((one) => ({
    ...one,
    need: needIn('project', one.name),
  }))
  // This machine's tile counts its own: every other place's tile counts its.
  railIn(needCount(rows), now, all.need)
  const alone = narrow()
  const sections = inboxOf(
    inboxRows,
    place,
    seen,
    now,
    answeredRows(held.store.inbox, keyOf, now),
    held.store.inbox?.left ?? null,
  )
  const front = cardNow(sections, now, alone)
  const carded = front.row !== null && !onScreen() && !onTalk()
  document.body.classList.toggle('pushed', place.task !== null || (carded && place.item !== null))
  document.body.classList.toggle('on-screen', onScreen() || onTalk())
  document.body.classList.toggle('on-talk', onTalk())
  document.body.classList.toggle('on-inbox', place.view === 'you')
  document.body.classList.toggle('on-agents', place.view === 'agents')
  document.body.classList.toggle('held', how === 'unreachable' || how === 'closed')
  const names = projectNames(projects)
  const project = projectNow(place, rows, names)
  projectTabs.update(tabsView(names, rows, project, place))
  side.update(agentsView(held.store, rows, project, place, now))
  frame.update({
    place,
    counts,
    limits,
    now,
    bars: barsNow(how, now),
    live: liveSaid(how),
    isLive: how === 'live',
    machine: placesIn(held.store.places).find((one) => one.id === HERE)?.name ?? 'This machine',
    today: todayOf(held.store),
    foot: held.store.foot ?? [],
    host: held.store.host,
    all,
    outside: all.need - counts.need,
  })
  list.update({
    sections,
    place,
    open: read?.key ?? open?.key ?? (carded ? front.row.key : null),
    now,
    none: noneSaid(),
  })
  filter.update({ place, projects })
  screens.node.hidden = !screen
  // What waits on you, one at a time, where nothing else was opened.
  card.node.hidden = !carded || read !== null || open !== null
  if (!card.node.hidden) {
    const here = placesIn(held.store.places).find((one) => one.id === HERE)?.name ?? ''
    card.update({ row: front.row, queue: front.queue, now, machine: here })
  }
  // Wide, with nothing open: the window's empty pane, never an agent nobody picked.
  const empty = !alone && !screen && !onTalk() && read === null && open === null && card.node.hidden
  emptyPane.node.hidden = !empty
  if (empty) emptyPane.update({ inbox: place.view === 'you', project })
  else emptyPane.rest()
  pane.node.hidden = screen || onTalk() || read !== null || empty || !card.node.hidden
  if (screen) screens.update({ store: held.store, rows, place, now, alone })
  else screens.rest()
  if (!screen && !pane.node.hidden) pane.update({ row: open, now, none: noPaneSaid(), alone })
  if (pane.node.hidden) pane.rest()
  docs.update({ row: held.store.had ? read : null, rows, place, now, alone })
  talk.update({ store: held.store, rows, now, on: onTalk(), alone })
  titleIn()
  keep(now)
}

/**
 * The machine rail, the phone's pill and sheet, and another place's screen
 * where one is chosen: this machine's badge is its own Inbox count (`need`).
 */
function railIn(need, now, total) {
  const places = placesIn(held.store.places)
  chosen = chosenOf(location.search, places)
  const shown = railShown(places)
  const onInbox = place.view === 'you' && chosen === HERE
  const tiles = tilesOf(places, onInbox ? '' : chosen, need, now, hereAgentsOf(rows))
  document.body.classList.toggle('has-rail', shown)
  // What waits on you on every machine, the window's tile's own face (`inboxFace`).
  const waiting = held.store.inbox?.waiting ?? null
  const unseen =
    waiting === null
      ? total
      : waiting.filter((one) => one.owner === 'person' && !one.seen).length +
        Math.max(0, total - waiting.filter((one) => one.owner === 'person').length)
  const tade = (waiting ?? []).filter((one) => one.owner === 'orchestrator').length
  // What is in it, by kind, as the window's tile says it: every machine's rows (`inboxGroupOf`).
  const groups = inboxRows.map((row) => ({ group: inboxGroupOf(row) })).filter((one) => one.group)
  rail.update(tiles, inboxFace({ total, unseen: Math.min(total, unseen), tade }, groups), onInbox)
  // On this machine's Inbox the pill says every machine, as the Inbox is.
  pill.update(tiles, place.view === 'you' && place.task === null)
  sheet.update(tiles)
  if (!shown) sheet.close()
  const there = chosen === HERE ? undefined : places.find((one) => one.id === chosen)
  const tile = tiles.find((one) => one.on)
  // An act you cannot undo says which machine it is on, where the rail names one.
  confirmsOn(places.find((one) => one.id === chosen)?.name ?? '')
  document.body.classList.toggle('elsewhere', there !== undefined)
  placeScreen.node.hidden = there === undefined
  if (there !== undefined && tile !== undefined)
    placeScreen.update({ place: there, tile, now, selected: place })
  else placeScreen.rest()
  // The phone's pill is beside the machine's name along the top.
  if (pill.node.parentNode !== frame.top.here) frame.top.here.append(pill.node)
}

/**
 * The Inbox pulses while something has just arrived, then settles to its
 * steady violet: a class on the body the rail's tile and the phone's tab read,
 * taken off when the pulse is over.
 */
let settling = null
function pulseIn(now) {
  document.body.classList.toggle('inbox-arrived', now.pulsing)
  // A reminder is the softer pulse: something has waited unseen for minutes.
  document.body.classList.toggle('inbox-reminded', now.kind === 'reminder')
  if (!now.pulsing || settling !== null) return
  settling = setTimeout(() => {
    settling = null
    document.body.classList.remove('inbox-arrived', 'inbox-reminded')
  }, now.until - Date.now())
}

/** The last view, kept on this device where the machine allows it: counts and a time (`offline.js`). */
function keep(now) {
  if (held.shell?.keepsView !== true || !held.store.had || now - keptAt < 30_000) return
  keptAt = now
  void saveView(countsOf(held.store, now))
}

/**
 * What needs you everywhere, filtered or not: the tab's title, its icon and
 * the home screen's badge, a pulse on the Inbox when something new waits,
 * and a notification where this browser was allowed to show one
 * (`attention.js`). Only once the machine has said: arriving is not news.
 */
let badged = -1
let noticed = null
function titleIn() {
  const need = inboxRows.filter((row) => {
    const group = inboxGroupOf(row)
    return group !== null && group !== 'tade'
  })
  const n = need.length
  if (n !== badged) {
    badged = n
    countShown(n, '/assets/icon-192.png')
  }
  if (!held.store.had) return
  // When it asks for the eye is the window's rule (`inbox-attention.js`):
  // a row's own fold says whose it is and whether it was seen, and nothing
  // moves while the Inbox is in front of you.
  noticed = attentionAfter(
    noticed,
    need.map((row) => ({
      key: row.key,
      title: row.name,
      ...(row.waiting ? { rev: row.waiting.rev, seen: row.waiting.seen } : {}),
    })),
    Date.now(),
    { looking: place.view === 'you' && document.visibilityState === 'visible' },
  )
  pulseIn(noticed)
  if (noticed.came.length > 0)
    notify(noticed.came).catch((err) =>
      ctx.announce(`This browser would not show the notification: ${err?.message ?? err}.`),
    )
  const said = crossed(wanted, need)
  wanted = need.map(({ key, name }) => ({ key, name }))
  if (said !== '') textIn(frame.announce, said)
}

function noneSaid() {
  if (!held.store.had) return 'Asking the machine…'
  const at = held.store.fresh === null ? '' : shortClockOf(held.store.fresh.at)
  return emptySaid(filtered(place), at)
}

function noPaneSaid() {
  if (!held.store.had) return ''
  if (place.task !== null) return `${place.task} is not here now. It may have been closed.`
  return 'Pick something to read it here.'
}

function liveSaid(how) {
  const at = held.store.fresh === null ? null : shortClockOf(held.store.fresh.at)
  if (how === 'live' || how === 'stale') return at === null ? 'Live' : `Live, as of ${at}`
  if (how === 'connecting') return 'Connecting…'
  return at === null ? 'Not connected' : `Not connected since ${at}`
}

function barsNow(how, now) {
  const own = broke === null ? [] : [{ key: 'broke', lead: 'Could not read this.', under: broke }]
  const ending = endingBar(held.session?.until, now)
  proving.ready()
  const said = [
    ...own,
    ...(ending === null ? [] : [ending]),
    ...proving.bars(held.session),
    ...shellBars(
      {
        refused,
        copyHidden: copyBar.hidden(),
        restart: restart !== null,
        hidden: restartPutAway(restart, restartHidden),
        theirs: actsOf(held.session).steer,
        restarting: restarting.standing(),
        changed,
        newer,
      },
      {
        reload: () => location.reload(),
        update: () => void takeUpdate(),
        trust: copyBar.trust,
        hideCopy: copyBar.hideCopy,
        restart: () => go({ ...HOME, view: 'updates' }, 'push'),
        hide: () => {
          restartHidden = restart
          if (restart) keepRestartHidden(restart)
          if (!restarting.going()) restarting.back()
          paint()
        },
      },
    ),
  ]
  const bars = barsFor(how, connectionOf(link.state, now), held.store, now, link.state.tries, said)
  return bars.map((one) =>
    one.key === 'unreachable' || one.key === 'closed' || one.key === 'reconnecting'
      ? { ...one, press: { said: 'Try now', does: () => link.now() } }
      : one,
  )
}

// ── the session and the stream ──────────────────────────────────────────────

function tookDevices(body) {
  held.session = body.you
  held.shell = body.shell ?? null
}

/** Where this device stands, on the Desk: a login that ran out is the login screen again. */
function stillIn(body) {
  tookDevices(body)
  if (mustLogIn(held.session)) location.reload()
}

async function freshen() {
  const mine = await ask('GET', '/api/devices')
  if (mine.status !== 200 || mine.body === null) return
  stillIn(mine.body)
  paint()
}

async function signedOut() {
  held.session = null
  held.ended = undefined
  forgetUnsent()
  await forgetView()
  await forget()
  location.replace('/pair')
}

const link = stream(held.store, ask, {
  changed: () => paint(),
  broke: (said) => {
    broke = said
  },
  back: () => {
    // A Tade back says again for itself whether a newer one is on disk; what
    // the bar was put away for stays put away.
    restart = null
    if (restartHidden === '') restartHidden = restartHiddenKept()
    restarting.back()
    talk.back()
  },
  ending: () => {
    if (!restarting.going()) return false
    restarting.ended()
    return true
  },
  signedOut: () => void signedOut(),
  devices: stillIn,
  reload: () => {
    // Never over something half written: the bar asks instead.
    if (!typing()) location.reload()
    else changed = true
    paint()
  },
  restart: (version) => {
    restart = version
  },
})

/** One sentence and one way on, in place of the page. */
function outside(lead, under, href, word) {
  const node = el('main', { class: 'outside' })
  node.append(el('h1', { text: lead }), el('p', { text: under }))
  node.append(el('a', { class: 'btn main', text: word, attrs: { href } }))
  document.body.replaceChildren(node)
}

/** No session: pairing, whatever address was asked for. */
function unpaired() {
  forgetUnsent()
  location.replace('/pair')
}

/** Off this machine's door with no login that holds: the passkey and nothing else (`login.js`). */
function login(devices) {
  loginScreen({ ask, held, devices, took: tookDevices, signedOut })
}

/** What the machine answers at the start, and whether it did. */
function answered(mine) {
  if (mine.status === 200 && mine.body !== null && mustLogIn(mine.body.you)) login(mine.body)
  else if (mine.status === 200 && mine.body !== null) opens(mine.body)
  else if (outsideOf(mine.status) === 'unpaired') unpaired()
  else return false
  return true
}

/** Register or refresh the page's copy, and clear a kept view nobody may keep; a refusal said only where one is offered. */
async function installed() {
  if (held.shell !== null && held.shell.keepsView !== true) await forgetView()
  const how = await startInstall(held.shell, (what) => {
    newer = what === 'update'
    if (held.session !== null) paint()
  })
  const offered = held.shell?.install === true
  refused = offered && ['insecure', 'untrusted', 'cannot'].includes(how) ? how : null
  if (refused !== null && held.session !== null) paint()
}

async function start() {
  if (answered(await ask('GET', '/api/devices'))) return
  const sprite = document.querySelector('svg.sprite')
  const page = unreached({
    ask: (signal) => ask('GET', '/api/devices', undefined, signal),
    answered,
    kept: readView,
    now: () => Date.now(),
  })
  document.body.replaceChildren(sprite, page.node)
  addEventListener('online', page.wake)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') page.wake()
  })
  void installed()
}

/** The dragged sizes (`sizes.js`), once the page is open. */
let sizes = null

/** How much room the window has for a region now: the pane keeps 360px beside the rail and a column, the strip's cover 240px. */
function roomFor(name) {
  const width = globalThis.innerWidth ?? Number.POSITIVE_INFINITY
  const height = globalThis.innerHeight ?? Number.POSITIVE_INFINITY
  if (name === 'orch') return height - 240 - 96
  if (name === 'rail') return Number.POSITIVE_INFINITY
  return width - (sizes?.now('rail') ?? 64) - 360
}

/** The page, for a session the machine knows. */
function opens(devices) {
  tookDevices(devices)
  held.ended = () => void signedOut()
  talk.restore()
  const sprite = document.querySelector('svg.sprite')
  sizes = sizesOn(document.body, roomFor)
  document.body.replaceChildren(
    sprite,
    rail.node,
    frame.top.node,
    frame.bars,
    side.node,
    frame.list,
    pane.node,
    card.node,
    emptyPane.node,
    docs.node,
    screens.node,
    placeScreen.node,
    talk.node,
    frame.foot.node,
    frame.tabs.node,
    sizes.grip('rail'),
    sizes.grip('side'),
    sizes.grip('list'),
    sizes.grip('orch'),
    filter.node,
    find.node,
    sheet.node,
    frame.announce,
  )
  wireLinks()
  wireKeys(ctx, { moving, pane, docs, screens, talk, card, onTalk, onScreen })
  roomOn()
  globalThis.matchMedia('(max-width: 720px)').addEventListener('change', paint)
  setInterval(paint, 5_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    talk.back()
    paint()
    link.now()
  })
  paint()
  link.open()
  void installed()
  void resend(held.shell, ask)
  looking(held.shell, ask)
}

start().catch((err) => {
  outside(
    'Tade could not be opened',
    `Something went wrong on this page: ${err?.message ?? err}.`,
    pathOf(place),
    'Reload',
  )
})
