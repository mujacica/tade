// The Desk: who this is, the stream, the place in the address, and one paint.
//
// The frame is built once and every part patches itself from one view, worked
// out once a paint (`folds.js`, `work.js`). A new screen is a word in `place.js`'s
// `VIEWS`, a row in `frame.js`'s `SCREENS` and a screen in `screens.js`.

import { actsOf } from '../acts.js'
import { answersWith } from '../conversation.js'
import { el, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { icon } from '../icons.js'
import { forget, startInstall, takeUpdate } from '../install.js'
import { connectionOf, outsideOf, standingOf } from '../live.js'
import { countsOf, forgetView, readView, saveView } from '../offline.js'
import { mustLogIn, passkeys } from '../passkey.js'
import { looking, resend } from '../push.js'
import { restarter } from '../restart.js'
import { roomOn } from '../room.js'
import { barsFor, endingBar } from '../shell.js'
import { shellBars } from '../shell-bars.js'
import { emptyStore, talkOf } from '../store.js'
import { typing } from '../switch.js'
import { forgetUnsent } from '../unsent.js'
import { headActs, press, sureOf } from './acts.js'
import { asker, sentence, stream } from './ask.js'
import { docsPaneOf } from './docs-pane.js'
import {
  crossed,
  docsIn,
  everyRow,
  keyOf,
  limitsOf,
  machinesIn,
  openedIn,
  projectsIn,
  queuedIn,
  sorted,
} from './folds.js'
import { frameOf, limitsOf as limitsNode, talkBeside, themeActions } from './frame.js'
import {
  answeredRows,
  deadlineOf,
  emptySaid,
  foldedRows,
  inboxGroupOf,
  inboxOf,
  needCount,
  seenIn,
} from './inbox.js'
import { answerOn, rowPress } from './inbox-press.js'
import { listOf } from './list.js'
import { confirmAct, confirmsOn } from './make.js'
import { filterOf, findOf } from './over.js'
import { paneOf } from './pane.js'
import {
  DESK,
  docOf,
  filtered,
  HOME,
  inFilter,
  MACHINE,
  onPlain,
  onShells,
  onTimeline,
  onTree,
  pathOf,
  placeAt,
  placeOf,
  shellPlace,
  TREE_VIEWS,
  TREE_WORDS,
  treePlace,
} from './place.js'
import { PLAIN_VIEWS, PLAIN_WORDS } from './plain.js'
import {
  actsThere,
  chosenOf,
  HERE,
  nthPlace,
  pillOf,
  placePath,
  placeScreenOf,
  placesIn,
  pressThere,
  railOf,
  railShown,
  sheetOf,
  tilesOf,
  whereOn,
} from './rail.js'
import { reviewRows } from './review-rows.js'
import { PANE_VIEWS, screensOf } from './screens.js'
import { standingScreen, standingView } from './standing.js'
import { talkScreen } from './talk.js'
import { followSystem, themeKept, themeOn } from './theme.js'
import { unreached } from './unreached.js'
import { hostsOf } from './work.js'
import { standingOn } from './work-acts.js'

themeOn(themeKept())
followSystem()

/** Everything this page holds. `auto` is the row opened for you because nothing was picked. */
const held = { session: null, shell: null, store: emptyStore(), unproven: () => void freshen() }
let place = placeAt(location.pathname, location.search)
// An old address is this page's own from here on: another page's, or the Queue
// screen's that went (`queueIs`), which a project's overview or the Projects took.
const oldAddress =
  location.pathname !== DESK || new URLSearchParams(location.search).get('v') === 'queue'
if (oldAddress) history.replaceState(null, '', pathOf(place))
let auto = null
let wanted = null
let rows = []
/** Where each Inbox row was first drawn, so none moves under a finger (`inbox.js`). */
const seen = new Map()
let broke = null
let changed = false
let restart = false
/** The restart bar was put away: until Tade comes back and says it again. */
let restartHidden = false
let newer = false
/** Why this browser kept no copy, where the machine offered one: the address, or the browser. */
let refused = null
/** When the last view was written, so a paint is not a write. */
let keptAt = 0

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
  find: () => find.open(),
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
  screen: (view) => go({ ...place, view, task: null }, 'push'),
  back: () => {
    if (history.state?.opened === true) history.back()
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
  findable: (every) => findableOn(every),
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
  rowPress: (row, now) => rowPress(ctx, row, () => pane.type(), now),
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
const list = listOf(ctx)
const pane = paneOf(ctx)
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
/** Where things stand, in the pane's place on a wide screen with nothing open. */
const standingPane = standingScreen()
/** The plan limits again, at the foot of the list, where there is no sidebar to say them. */
const foot = limitsNode()
foot.node.classList.add('limits-foot')
/** Where there is no sidebar, the way to every document. */
const allDocs = el('a', { class: 'all-docs', text: 'All documents' })
allDocs.setAttribute('href', pathOf({ ...HOME, view: 'docs' }))
const allSettings = el('a', { class: 'all-docs', text: 'Settings' })
allSettings.setAttribute('href', pathOf({ ...HOME, view: 'settings' }))
list.node.append(allDocs, allSettings, foot.node)
frame.list.append(list.node)

const narrow = () => globalThis.matchMedia('(max-width: 720px)').matches

/** The machine rail (`rail.js`): drawn only where there is more than one place. */
const rail = railOf(ctx)
const pill = pillOf(ctx)
const sheet = sheetOf(ctx)
const placeScreen = placeScreenOf(ctx)
/** The place on the rail that is chosen: this machine unless the address says another. */
let chosen = HERE

/** Choose a place: the address says it, so a reload and the back button land there. */
function choose(id) {
  const path = id === HERE ? pathOf(place) : placePath(id)
  if (`${location.pathname}${location.search}` !== path) history.pushState({}, '', path)
  paint()
}

// ── where we are ────────────────────────────────────────────────────────────

/** Go somewhere: a screen or an agent opened is a step back can undo, a filter is not. */
function go(next, how) {
  const path = pathOf(next)
  place = next
  const opened =
    next.task !== null ||
    next.view === 'project' ||
    next.view === 'machine' ||
    onTimeline(next) ||
    onTree(next) ||
    onShells(next) ||
    onPlain(next)
  if (how === 'push') history.pushState({ opened }, '', path)
  else if (how === 'replace') history.replaceState(history.state, '', path)
  if (next.task !== null) auto = null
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
    go(next, next.task !== null && place.task !== null && !narrow() ? 'replace' : 'push')
    if (next.task !== null && narrow())
      (docOf(next.task) === null ? pane : docs).node.focus({ preventScroll: true })
    else if (next.view !== 'you' && next.task === null)
      (onTalk() ? talk : screens).node.focus({ preventScroll: true })
  })
  addEventListener('popstate', () => {
    place = placeOf(location.search)
    paint()
  })
}

function wireKeys() {
  let g = 0
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      find.open()
      return
    }
    // ⌘1…⌘9 choose a tile on the rail, where the browser hands them to the page.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const id = nthPlace(held.store.places, Number(event.key))
      if (id !== null && document.querySelector('dialog[open]') === null) {
        event.preventDefault()
        choose(id)
        return
      }
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (document.querySelector('dialog[open]') !== null) return
    const field = event.target.closest?.('input, textarea, select, [contenteditable]')
    if (field !== null && field !== undefined) {
      if (event.key === 'Escape') field.blur()
      return
    }
    const key = event.key.toLowerCase()
    const after = performance.now() - g < 1_000
    g = 0
    // `g` then 1…9: a tile on the rail, in a browser tab that keeps ⌘1…⌘9 for itself.
    const nth = after ? nthPlace(held.store.places, Number(key)) : null
    if (nth !== null) choose(nth)
    else if (after && key === 'h') ctx.screen('you')
    else if (after && key === 'p') ctx.screen('projects')
    else if (after && key === 't') ctx.screen('tade')
    else if (after && key === 'd') ctx.screen('docs')
    else if (key === 'g') g = performance.now()
    else if (key === '/') find.open()
    else if (key === 'f' && event.shiftKey) ctx.filter({ projects: [] })
    else if (key === 'f') ctx.openFilter()
    else if (key === 'p') ctx.byProject()
    else if (key === 'j' || event.key === 'ArrowDown') moving().move(1)
    else if (key === 'k' || event.key === 'ArrowUp') moving().move(-1)
    // Only with the command in front of you: a screen has the pane's place otherwise.
    else if ((key === 'y' || key === 'n') && !pane.node.hidden) {
      if (key === 'y') pane.allow()
      else pane.deny()
    } else if (key === 'r') {
      if (onTalk()) talk.type()
      else if (onScreen()) screens.type()
      else if (!docs.node.hidden) docs.type()
      else pane.type()
    } else if (key === 's' && !pane.node.hidden) pane.search()
    else if (key === 'm' && !pane.node.hidden) pane.menu()
    else if (key === 'm' && onScreen()) screens.press()
    else if (event.key === 'Escape') {
      const out =
        place.view === 'project' ||
        place.view === 'machine' ||
        onTimeline(place) ||
        onTree(place) ||
        onShells(place) ||
        onPlain(place)
      if (place.task !== null || out) ctx.back()
      else if (filtered(place)) ctx.filter({ projects: [] })
      return
    } else return
    event.preventDefault()
  })
}

// ── everything there is to find ─────────────────────────────────────────────

/** What each kind of row is called in Find. */
const KINDS = {
  task: 'Agent',
  queue: 'Queue',
  ask: 'Request',
  doc: 'Document',
  review: 'Review',
  asked: 'Question',
  persona: 'Persona',
}

/** What each of a project's own screens has, for Find. */
const TREE_SAYS = {
  changes: 'What is changed and not committed',
  commits: 'Each commit and what it changed',
  checks: 'How they stand, each whole log, running them, and the automatic review',
  reviews: 'What is out for review, with its conversations',
  files: 'Every file of it',
}

/**
 * The acts of this machine that are a screen's own rather than a row's: each a
 * line in ⌘K that opens where it is pressed. Nothing in it is refused (the
 * 16 Dec rule): a device past the door is the terminal.
 */
const MACHINE_ACTS = [
  ['start', 'Start a new agent', 'In a project, in your own words'],
  [
    'extensions',
    'Turn on an extension or a tool server',
    'Or off, or write one down, or run its action',
  ],
  ['schedules', 'Make a schedule or a watch', 'Run one now, rename, pause or remove it'],
  ['proposals', 'Decide proposed work', 'Start it, make it wait, hand it on or leave it'],
  ['finished', 'Close every finished agent', 'Their worktrees and branches go with them'],
  ['skills', 'Let a lesson count, or turn it down', 'What Tade proposed to learn'],
  ['notes', 'Remember a note', 'Or change one, or forget it'],
  ['settings', 'Change a setting', 'Any of them, from here'],
  ['accounts', 'Add, use or sign out an account', 'Who agents run as'],
  ['devices', 'Pair a device or link a Tade Server', 'Or let one in, or sign one out'],
  ['updates', 'Update Tade', 'Or restart it'],
  ['branches', 'Switch, make, pull or push a branch', 'What a project’s folder is on'],
  ['queued', 'Retell queued work, or what it waits for', 'Every piece in the queue'],
]

/** What can be done to one row from ⌘K: its head's acts, the final ones confirmed. */
function rowActs(open) {
  return headActs(open, held.session).map((one) => {
    const run = () =>
      void press(ctx, open, one.verb, one.typed).then((came) => textIn(frame.announce, came.said))
    return {
      key: `act:${one.verb}:${one.word}`,
      name: `${one.word}: ${open.name}`,
      said: open.project,
      where: open.project,
      group: 'Do',
      does: one.sure
        ? () => confirmAct(one.word, run, { sure: sureOf(one.verb, one.word, open.task) })
        : run,
    }
  })
}

/** Each Inbox row's answers, by name: what it would be answered with on its row. */
function answerActs(now) {
  const out = []
  for (const row of rows) {
    if (needCount([row]) === 0) continue
    const one = rowPress(ctx, row, () => pane.type(), now)
    if (one === null) continue
    const each = one.choices ?? [{ word: one.word, does: one.does }]
    for (const choice of each) {
      out.push({
        key: `answer:${row.key}:${choice.word}`,
        name: `${choice.word}: ${row.name}`,
        said: row.what,
        where: row.project,
        group: 'Do',
        does: choice.does,
      })
    }
  }
  return out
}

/**
 * ⌘K on the rail: the chosen machine's acts, or with `every` every machine's,
 * each saying which machine it is on. A confirm names the machine it acts on,
 * whichever is chosen. With one place, this machine's as it always was.
 */
function findableOn(every) {
  const places = placesIn(held.store.places)
  if (!railShown(places)) return findable()
  const named = (id) => places.find((one) => one.id === id)?.name ?? ''
  /** Run on a machine: its confirm says that machine, and then the chosen one again. */
  const on = (id, does) => () => {
    confirmsOn(named(id))
    try {
      does()
    } finally {
      confirmsOn(named(chosen))
    }
  }
  const there = actsThere(places, chosen, every).map((one) => {
    const run = () =>
      void pressThere(
        ctx,
        placesIn(held.store.places).find((place) => place.id === one.place),
        one.task,
        one.verb,
      ).then((said) => textIn(frame.announce, said))
    return {
      ...one,
      does: on(one.place, one.sure ? () => confirmAct(one.word, run) : run),
    }
  })
  if (!every) return chosen === HERE ? findable() : [...there, ...themeActions()]
  const mine = findable().map((one) =>
    one.group === 'Colours' || one.words !== undefined
      ? one
      : { ...one, where: whereOn(named(HERE), one.where), does: on(HERE, one.does) },
  )
  return [...mine, ...there]
}

function findable() {
  const open = opened()
  const acts = open === null ? [] : rowActs(open)
  return [
    ...acts,
    ...answerActs(Date.now()),
    ...MACHINE_ACTS.map(([view, name, said]) => ({
      key: `do:${view}`,
      name,
      said,
      where: PLAIN_WORDS[view]?.name ?? '',
      group: 'Do',
      does: () => go({ ...HOME, view }, 'push'),
    })),
    ...[...rows].sort(sorted).map((row) => ({
      key: `row:${row.key}`,
      id: row.id,
      name: row.name,
      said: `${row.project}, ${row.what}`,
      where: row.project,
      group: KINDS[row.kind],
      does: () =>
        go(row.tree === undefined ? { ...HOME, task: row.id } : { ...HOME, ...row.tree }, 'push'),
    })),
    ...hostsOf(held.store, HOME)
      .filter((host) => standingOn(host, 'queues', held.session).kind === 'yes')
      .map((host) => {
        const paused = host.desk.queue.paused !== null
        return {
          key: `queue:${host.key}`,
          name: `${paused ? 'Resume' : 'Pause'} ${host.project}’s queue`,
          said: paused ? `Paused by ${host.desk.queue.paused.by}` : '',
          where: host.project,
          group: 'Do',
          does: () =>
            void screens
              .turn(host, paused ? 'resume' : 'pause')
              .then((came) => textIn(frame.announce, came.said)),
        }
      }),
    ...projectsIn(held.store, rows).map((one) => ({
      key: `open:${one.name}`,
      name: one.name,
      said: 'Its queue, its agents, its schedules, its checks',
      where: '',
      group: 'Project',
      does: () => go({ ...place, view: 'project', project: one.name, ...NOTHING }, 'push'),
    })),
    ...hostsOf(held.store, HOME).flatMap((host) =>
      TREE_VIEWS.map((view) => ({
        key: `tree:${view}:${host.key}`,
        name: `${TREE_WORDS[view]} of ${host.project}`,
        said: TREE_SAYS[view],
        where: host.project,
        group: 'Project',
        does: () => go(treePlace(HOME, { project: host.project, of: '' }, view), 'push'),
      })),
    ),
    ...projectsIn(held.store, rows).map((one) => ({
      key: `project:${one.name}`,
      name: `Inbox: only ${one.name}`,
      said: 'Show only this project in the Inbox',
      where: '',
      group: 'Do',
      does: () => go({ ...HOME, projects: [one.name] }, 'push'),
    })),
    ...machinesIn(rows, live()).map((one) => ({
      key: 'machine:here',
      name: one.name,
      said: `Its overview, ${one.said}`,
      where: one.said,
      group: 'Machine',
      does: () => go(MACHINE, 'push'),
    })),
    {
      key: 'go:you',
      name: 'Inbox',
      said: 'What needs you: questions, approvals, documents, red checks',
      group: 'Screen',
      does: () => ctx.screen('you'),
    },
    {
      key: 'go:projects',
      name: 'Projects',
      said: 'Each project, what needs you in it and its queue',
      group: 'Screen',
      does: () => ctx.screen('projects'),
    },
    {
      key: 'go:docs',
      name: 'Documents',
      said: 'What agents wrote for you, and what was decided',
      group: 'Screen',
      does: () => ctx.screen('docs'),
    },
    {
      key: 'go:tade',
      name: 'Tade',
      said: 'The conversation with Tade',
      group: 'Screen',
      does: () => ctx.screen('tade'),
    },
    {
      key: 'go:terminals',
      name: 'Shells',
      said: 'Open a terminal on this machine and type in it',
      group: 'Screen',
      does: () => go({ ...HOME, view: 'terminals' }, 'push'),
    },
    ...hostsOf(held.store, HOME).map((host) => ({
      key: `terminals:${host.key}`,
      name: `Shells of ${host.project}`,
      said: 'Open a shell in it',
      group: 'Project',
      does: () => go(shellPlace(host.project), 'push'),
    })),
    ...PLAIN_VIEWS.map((view) => ({
      key: `go:${view}`,
      name: PLAIN_WORDS[view].name,
      said: PLAIN_WORDS[view].said,
      where: view === 'settings' ? '' : 'Settings',
      group: 'Screen',
      does: () => go({ ...HOME, view }, 'push'),
    })),
    {
      key: 'go:all',
      name: 'Show every project',
      said: '',
      group: 'Do',
      does: () => ctx.filter({ projects: [] }),
    },
    ...themeActions(),
    ...talk.findable((id) => {
      ctx.screen('tade')
      // Once it is drawn where it is now.
      requestAnimationFrame(() => requestAnimationFrame(() => talk.reveal(id)))
    }),
  ]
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
 * The row in the pane: the one the address names, or on a wide screen the first
 * that needs you. Never an agent that is only working: with nothing waiting,
 * the pane says where things stand (`standingOf` in `machine-screen.js`).
 */
function opened() {
  const named = openedIn(rows, place)
  if (named !== null || place.task !== null || narrow()) return named
  if (PANE_VIEWS.includes(place.view) || place.view === 'tade') return null
  const waits = (row) => {
    const group = inboxGroupOf(row)
    return group !== null && group !== 'running' && row.kind !== 'review'
  }
  const still = rows.find((row) => row.key === auto && inFilter(place, row) && waits(row))
  if (still !== undefined) return still
  const first = inboxOf(rows, place, seen, Date.now())
    .flatMap((section) => section.rows)
    .find(waits)
  auto = first?.key ?? null
  return first ?? null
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
const NOTHING = { task: null }

let painting = false
let ticking = 0

/** Paint on the next frame, once, however many changes came in together. */
function paint() {
  if (painting) return
  painting = true
  requestAnimationFrame(() => {
    painting = false
    draw()
  })
}

function draw() {
  const now = Date.now()
  // Grouped by the machine's own fold where it sends one (`foldedRows`).
  rows = foldedRows(everyRow(held.store), held.store.inbox, keyOf)
  offered.due(now)
  rows.push(...offered.rows(rows))
  const open = opened()
  const how = standing()
  const screen = onScreen()
  const read = screen || onTalk() ? null : docOpen(open)
  seenIn(seen, rows, now)
  const counts = {
    need: needCount(rows, place),
    queue: queuedIn(rows, place),
    docs: docsIn(rows, place),
  }
  const all = {
    need: needCount(rows),
    queue: queuedIn(rows, HOME),
    docs: docsIn(rows, HOME),
  }
  const limits = limitsOf(held.store)
  // What needs you in each is the Inbox's count, so a badge never says less than it.
  const needIn = (key, name) => needCount(rows.filter((row) => row[key] === name))
  const machines = machinesIn(rows, how === 'live').map((one) => ({
    ...one,
    need: needCount(rows),
  }))
  railIn(all.need, now)
  const projects = projectsIn(held.store, rows).map((one) => ({
    ...one,
    need: needIn('project', one.name),
  }))
  document.body.classList.toggle('pushed', place.task !== null)
  document.body.classList.toggle('on-screen', onScreen() || onTalk())
  document.body.classList.toggle('on-talk', onTalk())
  document.body.classList.toggle('talk-beside', talkBeside())
  document.body.classList.toggle('held', how === 'unreachable' || how === 'closed')
  frame.update({
    place,
    counts,
    limits,
    machines,
    projects,
    now,
    bars: barsNow(how, now),
    live: liveSaid(how),
    all,
    outside: all.need - counts.need,
  })
  list.update({
    sections: inboxOf(rows, place, seen, now, answeredRows(held.store.inbox, keyOf)),
    place,
    open: read?.key ?? open?.key ?? null,
    now,
    none: noneSaid(),
  })
  foot.update(limits, now)
  // A row counting down to its harness giving up is drawn again each second, and only then.
  clearTimeout(ticking)
  if (rows.some((row) => deadlineOf(row, now)?.lapsed === false)) ticking = setTimeout(paint, 1_000)
  filter.update({ place, projects })
  screens.node.hidden = !screen
  const alone = narrow()
  // Wide, with nothing waiting on you open: where things stand, never an agent nobody picked.
  const summary = !alone && !screen && !onTalk() && read === null && open === null
  standingPane.node.hidden = !summary
  if (summary) standingPane.update(standingView(rows, machines, limits, now))
  pane.node.hidden = screen || onTalk() || read !== null || summary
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
function railIn(need, now) {
  const places = placesIn(held.store.places)
  chosen = chosenOf(location.search, places)
  const shown = railShown(places)
  const tiles = shown ? tilesOf(places, chosen, need, now) : []
  document.body.classList.toggle('has-rail', shown)
  rail.update(tiles)
  pill.update(tiles)
  sheet.update(tiles)
  if (!shown) sheet.close()
  const there = chosen === HERE ? undefined : places.find((one) => one.id === chosen)
  const tile = tiles.find((one) => one.on)
  // An act you cannot undo says which machine it is on, where the rail names one.
  confirmsOn(places.find((one) => one.id === chosen)?.name ?? '')
  document.body.classList.toggle('elsewhere', there !== undefined)
  placeScreen.node.hidden = there === undefined
  if (there !== undefined && tile !== undefined) placeScreen.update({ place: there, tile, now })
  else placeScreen.rest()
  // The pill heads whichever is shown: another place's screen, or this machine's list.
  const head = there === undefined ? frame.list.querySelector('.lh') : placeScreen.head
  if (head !== null && pill.node.parentNode !== head) head.prepend(pill.node)
}

/** The last view, kept on this device where the machine allows it: counts and a time (`offline.js`). */
function keep(now) {
  if (held.shell?.keepsView !== true || !held.store.had || now - keptAt < 30_000) return
  keptAt = now
  void saveView(countsOf(held.store, now))
}

/** What needs you everywhere, filtered or not: the tab's title and the home screen's badge. */
let badged = -1
function titleIn() {
  const need = rows.filter((row) => {
    const group = inboxGroupOf(row)
    return group !== null && group !== 'running'
  })
  const n = need.length
  if (n !== badged) {
    badged = n
    document.title = n > 0 ? `(${n}) Tade` : 'Tade'
    if (n > 0) void navigator.setAppBadge?.(n)?.catch?.(() => {})
    else void navigator.clearAppBadge?.()?.catch?.(() => {})
  }
  if (!held.store.had) return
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
        restart,
        hidden: restartHidden,
        theirs: actsOf(held.session).steer,
        restarting: restarting.standing(),
        changed,
        newer,
      },
      {
        reload: () => location.reload(),
        update: () => void takeUpdate(),
        restart: () => go({ ...HOME, view: 'updates' }, 'push'),
        hide: () => {
          restartHidden = true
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
    restart = false
    restartHidden = false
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
  restart: () => {
    restart = true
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

/**
 * Off this machine's door with no login that holds: the passkey and nothing
 * else, because the machine answers nothing more until it is used
 * (`proven`). A login that holds opens the Desk.
 */
function login(devices) {
  tookDevices(devices)
  held.ended = () => void signedOut()
  const lead = el('h1')
  const where = el('p', { class: 'quiet', text: location.host })
  const who = el('span')
  const until = el('span', { class: 'quiet' })
  const under = el('span', { class: 'quiet' })
  const what = el('div', { class: 'confirm-what' })
  what.append(who, until, under)
  const press = el('button', { class: 'btn main wide login-press', attrs: { type: 'button' } })
  press.append(icon('lock'), el('span', { class: 'btn-words' }))
  const not = el('p', {
    class: 'quiet login-not',
    text: 'Not this device? Sign out, then pair it again from the terminal or from a device that is logged in.',
  })
  const leave = el('button', {
    class: 'btn quiet wide',
    text: 'Sign out',
    attrs: { type: 'button' },
  })
  const brand = el('i', { class: 'login-brand', attrs: { 'aria-hidden': 'true' } })
  const node = el('main', { class: 'outside login' })
  node.append(brand, el('div', {}), what, press, not, leave)
  node.children[1].append(lead, where)
  const keys = passkeys({
    ask,
    freshen: async () => {
      const mine = await ask('GET', '/api/devices')
      if (mine.status === 200 && mine.body !== null) tookDevices(mine.body)
      draw()
    },
    paint: () => draw(),
  })
  press.addEventListener('click', () => void keys.press())
  leave.addEventListener('click', async () => {
    // With a body, as the machine takes nothing that changes anything but as JSON.
    await ask('DELETE', `/api/devices/${encodeURIComponent(held.session?.device ?? '')}`, {})
    await signedOut()
  })
  function draw() {
    if (!mustLogIn(held.session)) {
      location.reload()
      return
    }
    const bar = keys.bars(held.session)[0] ?? null
    keys.ready()
    textIn(lead, bar?.lead ?? '')
    const label = held.session?.label ?? ''
    textIn(who, label === '' ? 'This device is paired.' : `This device is paired as ${label}.`)
    // What a login buys, and for how long: the terminal's reach, until the machine's hours run out.
    const hours = held.session?.passkey?.hours
    const lasts =
      typeof hours === 'number' && bar?.press !== undefined
        ? `Log in with its passkey. Then it can do everything the terminal can, until ${shortClockOf(Date.now() + hours * 3_600_000)}.`
        : ''
    textIn(until, lasts)
    until.hidden = lasts === ''
    textIn(under, bar?.under ?? '')
    press.hidden = bar?.press === undefined
    textIn(press.lastChild, bar?.press?.said ?? '')
  }
  // The icons stay: the press draws one.
  const sprite = document.querySelector('svg.sprite')
  document.body.replaceChildren(...(sprite === null ? [] : [sprite]), node)
  draw()
  setInterval(draw, 5_000)
}

/** What the machine answers at the start, and whether it did. */
function answered(mine) {
  if (mine.status === 200 && mine.body !== null && mustLogIn(mine.body.you)) login(mine.body)
  else if (mine.status === 200 && mine.body !== null) opens(mine.body)
  else if (outsideOf(mine.status) === 'unpaired') unpaired()
  else return false
  return true
}

/**
 * Register or refresh the page's copy, and clear a kept view nobody may keep. A
 * copy that cannot be kept is said only where the machine offers one.
 */
async function installed() {
  if (held.shell !== null && held.shell.keepsView !== true) await forgetView()
  const how = await startInstall(held.shell, (what) => {
    newer = what === 'update'
    if (held.session !== null) paint()
  })
  const offered = held.shell?.install === true
  refused = offered && (how === 'insecure' || how === 'cannot') ? how : null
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

/** The page, for a session the machine knows. */
function opens(devices) {
  tookDevices(devices)
  held.ended = () => void signedOut()
  talk.restore()
  const sprite = document.querySelector('svg.sprite')
  document.body.replaceChildren(
    sprite,
    rail.node,
    frame.side.node,
    frame.list,
    pane.node,
    standingPane.node,
    docs.node,
    screens.node,
    talk.node,
    frame.tabs.node,
    filter.node,
    find.node,
    placeScreen.node,
    sheet.node,
    frame.announce,
  )
  wireLinks()
  wireKeys()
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
