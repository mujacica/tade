// The Desk: who this is, the stream, the place in the address, and one paint. The frame is built
// once and every part patches itself from one view, worked out once a paint (`folds.js`, `work.js`).
// A new screen is a word in `place.js`'s `VIEWS`, a row in `frame.js`'s `SCREENS` and in `screens.js`.

import { actsOf } from '../acts.js'
import { answersWith } from '../conversation.js'
import { el, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { behind, forget, refreshShell, shellChanged, startInstall } from '../install.js'
import { connectionOf, outsideOf, standingOf } from '../live.js'
import { countsOf, forgetView, readView, saveView } from '../offline.js'
import { mustLogIn, passkeys } from '../passkey.js'
import { clearRead, looking, resend } from '../push.js'
import { restarter } from '../restart.js'
import { roomOn } from '../room.js'
import { barsFor, endingBar } from '../shell.js'
import { shellBars } from '../shell-bars.js'
import { projectsOf, talkOf } from '../store.js'
import { untouched } from '../switch.js'
import { forgetUnsent } from '../unsent.js'
import { reconcileRemovals } from './acts.js'
import { agentsSideOf, agentsView, projectNow, projectTabsOf, tabsView } from './agents.js'
import { agentsAtHeld, backToList, goneTo } from './agents-at.js'
import { layoutOn, overInbox, SPLIT } from './aside.js'
import { asker, sentence, stream } from './ask.js'
import { copyBarOf } from './copy-hidden.js'
import { dockOf } from './dock.js'
import { emptyOf, emptyScreen } from './empty.js'
import {
  docsIn,
  everyRow,
  keyOf,
  limitsOf,
  openedIn,
  projectsIn,
  queuedIn,
  runningAgentCount,
} from './folds.js'
import { bytesSaid, liveSaid, todayOf } from './foot.js'
import { frameOf, onAgents, terminalsInDrawer } from './frame.js'
import { emptySaid, foldedRows } from './inbox.js'
import { inboxHeldOf } from './inbox-held.js'
import { rowPress } from './inbox-press.js'
import { heldKeys, wireKeys } from './keys.js'
import { findAhead } from './later.js'
import { listOf } from './list.js'
import { chosenPlace, followIn, machineAtHeld, onMachine, QUIET, storesFor } from './machine-at.js'
import { button, confirmsOn, tooltipsOn } from './make.js'
import { filterOf } from './over.js'
import { docsLater, paneLater } from './pane-later.js'
import { phoneDrawerOf, sheetsOf } from './phone-drawer.js'
import {
  CATCH_UP,
  crossPlace,
  DESK,
  docOf,
  EVERY_TODO,
  filtered,
  HOME,
  MOVED_VIEWS,
  onCard,
  onDocOfCard,
  onEveryTodo,
  onPlain,
  onShells,
  onThreads,
  onTimeline,
  onTree,
  pathOf,
  placeAt,
  placeOf,
  shellList,
  threadsUp,
} from './place.js'
import {
  alone,
  chosenOf,
  HERE,
  hereAgentsOf,
  inboxFace,
  monogramOf,
  pillOf,
  placesIn,
  railOf,
  railShown,
  sheetLater,
  tilesOf,
} from './rail.js'
import { offerReload } from './reload-offer.js'
import { keepRestartHidden, restartHiddenKept, restartPutAway } from './restart-hidden.js'
import { PANE_VIEWS, readShells, screensOf } from './screens.js'
import { sizesOn } from './sizes.js'
import { deskHere, panelHere } from './talk.js'
import { machineTades, tadesOf, talksIn, teamBeside } from './talks.js'
import { TERMINAL_LIST_MS, terminalsHeld } from './terminal-count.js'
import { themeKept, themeOn } from './theme.js'
import { everyTodoCount } from './todo-read.js'

/** Everything this page holds: the chosen machine's store, and each kept (`machine-at.js`). */
const held = {
  session: null,
  shell: null,
  unproven: () => void freshen(),
  place: () => place.machine,
}
Object.assign(held, storesFor())
let place = placeAt(location.pathname, location.search)
/** Where the agents were last left on this device: Agents goes back there (`agents-at.js`). */
const agentsAt = agentsAtHeld()
/** Where each machine on the rail was last left on this device (`machine-at.js`). */
const machineAt = machineAtHeld()
// An old address is this page's own from here on: another page's, the gone Queue screen's
// (`queueIs`), or a page that is part of another now (`moved`: Automations, Branches, Proposed work).
const oldAddress =
  location.pathname !== DESK ||
  ['queue', ...MOVED_VIEWS].includes(new URLSearchParams(location.search).get('v'))
if (oldAddress) history.replaceState(null, '', pathOf(place))
let rows = []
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
tooltipsOn()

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
  /** The held Inbox projection, for a sheet read after this module has opened. */
  inboxHeld: () => inbox,
  go: (next, how) => go(next, how),
  filter: (part) => go({ ...place, ...part, task: null }, 'replace'),
  byProject: () => go({ ...place, byProject: !place.byProject }, 'replace'),
  /** `keeps`: the pane grown by its own press, with the terminal that is in front of it. */
  screen: (view, keeps = false) => {
    // One screen at a time, Threads is its channels every time it is pressed (Amir, 31 Dec). Beside
    // them it is what was open there last (`threads-screen.js`), and stays as it is pressed again.
    const one = narrow()
    if (view === 'threads' && !one && onThreads(place) && place.task === null) return
    const threads = view === 'threads' ? { of: '', at: '', list: one } : {}
    // To-do is every one of them, unfiltered, and whose list was open is no other screen's to open on.
    const list =
      view === 'todos'
        ? { at: EVERY_TODO, sift: null, machine: HERE }
        : place.view === 'todos'
          ? { at: '' }
          : {}
    // Terminals always opens the machine's one list; the project stays only as New terminal's default.
    const next =
      view === 'terminals'
        ? shellList(place)
        : { ...place, ...list, ...threads, view, task: null, item: null }
    go(view === 'agents' ? agentsAt.back(next, place) : next, 'push', keeps)
  },
  /** They are this machine's, and named while another's is drawn. */
  talkWith: (id) => ctx.talkOn(HERE, id),
  /** Tade by its key or from Find: the conversation in front, with the cursor in it on a desk. */
  toTalk: () => {
    ctx.screen('tade')
    if (deskHere()) typeBy = Date.now() + TYPE_MS
  },
  /**
   * An orchestrator's tile on the rail or in the drawer: its conversation, on the machine it runs
   * on. Where there is a panel that is its tab there, opened where it was folded, with the cursor
   * in it and the page behind as it was — never a page of its own, which has no way back to the
   * agents (Amir, 1 Jan). Another machine's brings that machine's agents behind it.
   */
  talkOn: (machine, id) => {
    const panel = panelHere()
    const whole = panel && onTalk()
    if (chosen !== machine) {
      choose(machine)
      if (whole) wholeOver(place)
    }
    if (machine === HERE) talk.choose(id)
    if (!panel) ctx.screen('tade')
    else {
      showTalk()
      typeBy = Date.now() + TYPE_MS
    }
    talk.toFoot()
  },
  /** Out of the whole page ⤢ gave the conversation: what was behind it, else the agents. */
  unfull: () => {
    const { behind, from } = history.state ?? {}
    if (behind !== undefined && behind === from) return history.back()
    if (behind === undefined) return choose(place.machine ?? HERE)
    place = placeOf(behind.slice(DESK.length))
    history.replaceState({}, '', behind)
    follow()
    paint()
  },
  /** The Inbox's tile on the rail: every machine's Inbox, on this machine's page. */
  inbox: () => go({ ...HOME, projects: place.projects, byProject: place.byProject }, 'push'),
  back: () => {
    // Out of a thread is its channel, then the channels, wherever it was opened from; the step
    // before is taken back only where it was that very level.
    if (onThreads(place) && (place.at !== '' || place.of !== '')) {
      const up = threadsUp(place)
      // Catch up goes back to where it was pressed: the channels, or the list of unread threads.
      const caught = place.of === CATCH_UP && place.at === '' && history.state?.opened === true
      if (caught || history.state?.from === pathOf(up)) history.back()
      else go(up, 'replace')
    } else if (history.state?.opened === true && (!backToList(place) || fromPlan())) history.back()
    else if (place.item !== null || place.task !== null)
      go(
        goneTo(place, null, true) ?? {
          ...place,
          item: onDocOfCard(place) ? place.item : null,
          task: null,
        },
        'replace',
      )
    else if (place.view === 'plan')
      go({ ...HOME, view: 'agents', project: place.project }, 'replace')
    else if (onTree(place)) go(outOf(place), 'replace')
    else if (onShells(place)) go(outOfShells(place), 'replace')
    // What turning one on would do is inside that one's page (`web-plain-tools.ts`).
    else if (onPlain(place) && place.at !== '')
      go({ ...place, at: /^on\//.test(place.at) ? `one${place.at.slice(2)}` : '' }, 'replace')
    // A screen of Settings goes back to Settings, and Settings to the Inbox.
    else if (onPlain(place))
      go(place.view === 'settings' ? HOME : { ...HOME, view: 'settings' }, 'replace')
    else if (place.view === 'todos' && place.at.startsWith('p:'))
      go({ ...HOME, view: 'agents', project: place.at.slice(2) }, 'replace')
    else if (onEveryTodo(place)) go(HOME, 'replace')
    else if (place.view === 'todos') {
      if (deskHere()) choose(place.machine ?? HERE)
      else ctx.screen('tade')
    } else if (place.view === 'machine') go(HOME, 'replace')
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
  toTade: (words, project = null) => {
    talk.opened(project).say(words)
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
    if (one.task !== undefined) go({ ...HOME, task: one.task }, 'push')
    else ctx.screen('tade')
    void (one.task !== undefined ? pane.search(one.looked) : one.open())
  },
  // An agent's work is followed on a stream on this machine; another's is asked again.
  get streams() {
    return (place.machine ?? HERE) === HERE
  },
  /** Choose a place on the machine rail: this machine's Desk, or another's screen. */
  choose: (id) => choose(id),
  /** Tade's mark opens the drawer at every size; the machine pill, the machines' own sheet. */
  openSheet: () => sheets.open(drawer),
  openMachines: () => sheets.open(sheet),
  foldTade: () => dock?.fold(),
  closeSheet: () => sheets.close(),
}

/**
 * Reviews that wait for the person and are nobody's task here: none until `review-rows.js`
 * is read, just after the page opens, as nothing about them is needed to draw it.
 */
let offered = { due() {}, rows: () => [] }
import('./review-rows.js').then(
  ({ reviewRows }) => {
    offered = reviewRows(ctx)
    if (held.session !== null) paint()
  },
  (err) => ctx.announce(`Reviews that wait on you could not be read: ${err}`),
)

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
const pane = paneLater(ctx)
/** The Inbox: its rows, the card in front and the question sheet (`inbox-held.js`). */
const inbox = inboxHeldOf(ctx, {
  place: () => place,
  go: (next, how) => go(next, how),
  replace: (next) => {
    place = next
    history.replaceState(history.state, '', pathOf(place))
  },
  keyOf,
  monogramOf,
})
const card = inbox.card
// What a file opened from the card is answered by (`doc-answer.js`).
ctx.card = card
const docs = docsLater(ctx)
const screens = screensOf(ctx)
const filter = filterOf(ctx)
/** The conversations, with one of them in front (`talks.js`). */
const talk = talksIn(ctx, { held, follow: (store, on) => following(store, on) })
/**
 * Who works for the one in front: a press in the top bar that opens it (`team-screen.js`), its
 * boxes pressed through the sidebar's own row acts (`pane`).
 */
const teamSlot = el('div', { class: 'top-team' })
frame.top.node.insertBefore(teamSlot, frame.top.node.lastChild)
const team = teamBeside(ctx, talk, teamSlot, pane)
/**
 * Find and everything there is to find (`find.js`, `findable.js`): read the first time Find is
 * opened (`later.js`'s reason), so the first visit never pays for either. Find opens as soon as
 * it is here, and is given its items when they come.
 */
let find = null
let findableIn = null
let readingFind = false
/** Find's module, fetched once the page is idle, so a press nearly always opens it at once. */
let findMade = null
const findLater = () => (findMade ??= import('./find.js'))
async function openFind() {
  find?.open()
  if (findableIn !== null || readingFind) return
  readingFind = true
  // What is typed while Find is on its way is Find's, never a key's on the page under it.
  const early = find === null ? heldKeys() : null
  try {
    if (find === null) {
      find = (await findLater()).findOf(ctx)
      document.body.append(find.node)
      const { typed, enter } = early.stop()
      find.open(typed, enter)
    }
    const made = (await import('./findable.js')).findableOf
    findableIn = made(ctx, { opened: () => opened(), chosen: () => chosen, pane, screens, talk })
    find.arrived()
  } catch (err) {
    // A machine that is away cannot hand it over: said, with why, and asked again at the next opening.
    findMade = null
    const why = err instanceof Error ? err.message : String(err)
    ctx.announce(`Find could not read what there is, as the machine did not answer (${why}).`)
  } finally {
    early?.stop()
    readingFind = false
  }
}
/** Tade's mark in the pane's place on a wide screen with nothing open, as the window's empty pane. */
const emptyPane = emptyScreen()
/** The agents sidebar and the project tabs over everything (`agents.js`). */
const side = agentsSideOf(ctx, pane)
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
/** A fold's two halves side by side (`segments.css`), never a Duo's strip: the list's heading stays beside the pane's. */
const split = () =>
  globalThis.matchMedia(SPLIT).matches && !document.documentElement.classList.contains('has-aside')

/** The machine rail (`rail.js`): drawn only where there is more than one place. */
const rail = railOf(ctx)
const pill = pillOf(ctx)
const sheet = sheetLater(ctx)
const drawer = phoneDrawerOf(ctx)
const sheets = sheetsOf([drawer, frame.top.logo], [sheet, pill.node])
// The way back beside the mark on a wide touch screen, whose screens' heads have none (`pane.css`).
frame.top.logo.after(
  button('', { kind: 'bare top-back', icon: 'back', label: 'Back', does: () => ctx.back() }),
)
drawer.screens(frame.drawerTabs.node)
/** The place on the rail that is chosen: this machine unless the address says another. */
let chosen = HERE
/** This machine's orchestrators, for the navbar (`tadesOf`). */
let tades = []
/** Choose a machine: its list of agents, drawn from its own store (`machine-at.js`). */
function choose(id, agent = null) {
  typeBy = 0
  place = chosenPlace(machineAt, id, agent, place, () => history, !narrow())
  follow()
  paint()
}
/** How long the cursor waits for a conversation that is still being read from its machine. */
const TYPE_MS = 10_000
/** Until when an orchestrator just pressed takes the cursor, once it is drawn; 0 is never. */
let typeBy = 0
/** The conversation in the panel, in front and open, with the page behind it left as it is. */
function showTalk() {
  shellsBeside?.leave()
  if (!onTalk() && document.body.classList.contains('tade-folded')) dock?.fold(false, false)
  paint()
}
/** The conversation still on the whole page, over another machine's agents now. */
function wholeOver(behind) {
  place = { ...HOME, view: 'tade', machine: behind.machine }
  history.replaceState({ behind: pathOf(behind) }, '', pathOf(place))
}
/** A stream beside this machine's own: another machine's, or one orchestrator's conversation. */
const following = (store, on) =>
  stream(store, ask, {
    ...QUIET,
    ...on,
    changed: () => paint(),
    broke: (said) => {
      broke = said
    },
    signedOut: () => void signedOut(),
  })
const follow = () =>
  followIn(held, place, (id, store) => {
    const there = following(store, { place: () => id })
    there.open()
    return there
  })

// ── where we are ────────────────────────────────────────────────────────────

/** Where another project's tab goes on this machine, from the place and rows now. */
function projectAt(name) {
  return agentsAt.project(place, name, rows, chosen === HERE)
}

/** Record the agent being left before following the same rule as its tab. */
function chooseProject(name) {
  agentsAt.seen(place, chosen === HERE)
  return projectAt(name)
}

/** Go somewhere: a screen or an agent opened is a step back can undo, a filter is not. */
function go(asked, how, keeps = false) {
  const next = onMachine(asked, place)
  // On a desk the terminals are beside the orchestrator, and where you are stays.
  if (besideTalk(next) && shellsBeside !== null) return shellsBeside.to(next)
  if (how === 'push') typeBy = 0
  // Nor is the conversation a page there: only ⤢ gives it the whole of it (`keeps`).
  if (next.view === 'tade' && next.task === null && !keeps && deskHere()) {
    if ((next.machine ?? HERE) !== (place.machine ?? HERE)) choose(next.machine ?? HERE)
    return showTalk()
  }
  if (next.view === 'tade' && !keeps) shellsBeside?.leave()
  const path = pathOf(next)
  const from = pathOf(place)
  place = next
  follow()
  const opened =
    next.task !== null ||
    onCard(next) ||
    next.view === 'project' ||
    next.view === 'plan' ||
    next.view === 'machine' ||
    next.view === 'todos' ||
    (next.view === 'docs' && next.at !== '') ||
    (next.view === 'threads' && next.of !== '') ||
    onTimeline(next) ||
    onTree(next) ||
    onShells(next) ||
    onPlain(next)
  // `behind` is the page ⤢ was pressed on, so a reload keeps it whole and an old link does not.
  const whole = keeps && next.view === 'tade' ? { behind: from } : {}
  if (how === 'push') history.pushState({ opened, from, ...whole }, '', path)
  else if (how === 'replace') history.replaceState(history.state, '', path)
  paint()
}

/** Whether what is open was pressed in a plan, which is then where Back goes. */
const fromPlan = () => placeOf((history.state?.from ?? '').slice(DESK.length)).view === 'plan'

/** One step out of a tree's screen: its list, then its agent or its project. */
function outOf(from) {
  // A project's own work opened from the Agents side goes back to that section, as it came.
  const section = { changes: 'changes', files: 'files', commits: 'git' }[from.view]
  if (from.of === '' && section !== undefined)
    return { ...HOME, view: 'agents', project: from.project, section }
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
    let next = placeOf(url.search)
    const changing =
      next.project !== null &&
      next.view === 'agents' &&
      link.classList.contains('ptab') &&
      !link.classList.contains('on')
    // Only another project's tab uses the remembered agent; project-page links keep their aim.
    if (changing) next = chooseProject(next.project)
    // The plan pressed again is the plan closed, back where it was opened.
    const shuts = place.view === 'plan' && next.view === 'agents' && next.task === null
    if (shuts && next.project === place.project) return ctx.back()
    // One item to another on the card is a step, never a page Back has to walk through.
    const stepped = onCard(next) && onCard(place)
    // An answer still held keeps its Undo over whichever card is in front.
    go(
      next,
      stepped || (next.task !== null && place.task !== null && !narrow()) ? 'replace' : 'push',
    )
    if (onCard(next) && narrow()) card.node.focus({ preventScroll: true })
    else if (next.task !== null && narrow())
      (docOf(next.task) === null ? pane : docs).node.focus({ preventScroll: true })
    else if (next.view !== 'you' && next.task === null)
      (next.view === 'tade' ? talk.front() : screens).node.focus({ preventScroll: true })
  })
  addEventListener('popstate', () => {
    place = placeOf(location.search)
    follow()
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
 * on the Inbox, what waits is on the card (`inbox-held.js`), and with nothing
 * waiting the pane says where things stand (`standingOf` in `machine-screen.js`).
 */
const opened = () => openedIn(rows, place)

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

const terminals = terminalsHeld({ ask, place: () => held.place(), paint: () => paint() })
/** The terminals beside the orchestrator (`shell-beside.js`), read on desks and tablets. */
let shellsBeside = null
let besideDue = 0
let drawerTerminals = false
const terminalShape = () => {
  const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches === true
  // A web view without `screen` still has the viewport's shape; a still supplies only that.
  const screen = globalThis.screen ?? {
    width: globalThis.innerWidth,
    height: globalThis.innerHeight,
  }
  return {
    coarse,
    drawer: terminalsInDrawer({
      coarse,
      right: document.documentElement.classList.contains('rail-right'),
      screen,
    }),
  }
}
/** A terminal's address, or their list's, where they are beside the orchestrator: never an agent's own. */
const besideTalk = (one) => onShells(one) && one.of === '' && !terminalShape().drawer
function besideRead() {
  if (shellsBeside !== null || Date.now() < besideDue) return
  besideDue = Number.POSITIVE_INFINITY
  import('./shell-beside.js').then(
    ({ besideOf }) => {
      shellsBeside = besideOf(ctx, { talk, terminals, read: readShells })
      talk.beside(shellsBeside)
      // The window and the orchestrator open and close them too: looked at while somebody can see it.
      setInterval(() => {
        if (!terminalShape().drawer && document.visibilityState === 'visible')
          terminals.now(Date.now())
      }, TERMINAL_LIST_MS)
      paint()
    },
    (err) => {
      besideDue = Date.now() + 30_000
      ctx.announce(`The terminals could not be read (${err?.message ?? err}).`)
    },
  )
}

/** The open projects the tabs are of: the machine's list, else whatever its rows are in. */
function projectNames(projects) {
  const open = projectsOf(held.store).map((one) => one.name)
  return open.length > 0 ? open : projects.map((one) => one.name)
}

function draw() {
  const now = Date.now()
  const shape = terminalShape()
  drawerTerminals = shape.drawer
  const tablet = shape.coarse && !drawerTerminals
  sizes?.tabletShape(tablet)
  document.documentElement.classList.toggle('terminals-drawer', drawerTerminals)
  document.documentElement.classList.toggle('terminals-beside', !drawerTerminals)
  document.documentElement.classList.toggle('terminals-tablet', tablet)
  const terminalCount = terminals.now(now).shells.length
  if (!drawerTerminals && held.store.had) besideRead()
  // Opened by its address on a desk or tablet: beside the orchestrator, over its project.
  if (shellsBeside !== null && besideTalk(place)) {
    const asked = place
    place = { ...HOME, view: 'agents', project: asked.project, machine: asked.machine }
    history.replaceState(history.state, '', pathOf(place))
    shellsBeside.to(asked)
  }
  // An old address of the conversation on a desk: that machine's agents, with the panel open on it.
  if (onTalk() && deskHere() && history.state?.behind === undefined) {
    place = machineAt.back(place.machine ?? HERE)
    history.replaceState({}, '', pathOf(place))
    showTalk()
  }
  // Grouped by the machine's own fold where it sends one (`foldedRows`).
  offered.due(now)
  const own = everyRow(held.store)
  // Folded with the rest: a review is in no Inbox group, as in the window's DECISIONS.
  rows = foldedRows([...own, ...offered.rows(own)], held.store.inbox, keyOf)
  // The Inbox is every machine's, held by this page: what waits elsewhere wears its machine's tile.
  const here =
    held.store === held.own ? rows : foldedRows(everyRow(held.own), held.own.inbox, keyOf)
  // A successful removal stays hidden until an update actually drops its row.
  reconcileRemovals(rows)
  if (here !== rows) reconcileRemovals(here)
  inbox.rows(here, held.own.places, now)
  const effectiveRows = inbox.effectiveRows(rows)
  const open = opened()
  const gone = goneTo(place, open, held.store.had)
  if (gone !== null) return void go(gone, 'replace')
  const how = standing()
  const screen = onScreen()
  const read = screen || onTalk() ? null : docOpen(open)
  const counts = {
    need: inbox.need(place),
    queue: queuedIn(rows, place),
    docs: docsIn(rows, place),
  }
  const all = {
    need: inbox.need(),
    queue: queuedIn(rows, HOME),
    docs: docsIn(rows, HOME),
  }
  const limits = limitsOf(held.store)
  // What needs you in each is the Inbox's effective count, so a badge never says less than it.
  const needIn = (key, name) =>
    inbox.need(
      null,
      rows.filter((row) => row[key] === name),
    )
  const projects = projectsIn(held.store, rows).map((one) => ({
    ...one,
    need: needIn('project', one.name),
  }))
  // This machine's tile counts its own: every other place's tile counts its.
  const alone = narrow()
  railIn(inbox.need(null, here), now, all.need, {
    count: terminalCount,
    shown: drawerTerminals,
  })
  const sections = inbox.sections(held.store, now)
  const front = inbox.front(sections, now, alone)
  const carded = front.row !== null && !onScreen() && !onTalk()
  // First: the conversation's place is taken before anything here moves it.
  dock?.update(onTalk(), held.store.had)
  document.body.classList.toggle('pushed', place.task !== null || (carded && place.item !== null))
  // A project's own Changes, Files or Commits keeps the Agents side beside it, as the window's side
  // stays beside what is open from it: `on-screen` takes the side's room for every other screen.
  const beside =
    place.view === 'plan' ||
    (onTree(place) && place.of === '' && ['changes', 'files', 'commits'].includes(place.view))
  document.body.classList.toggle(
    'on-screen',
    (onScreen() && !beside) || onTalk() || (read !== null && place.view === 'docs'),
  )
  document.body.classList.toggle('on-beside', beside)
  document.body.classList.toggle('on-talk', onTalk())
  document.body.classList.toggle('on-inbox', place.view === 'you')
  document.body.classList.toggle('on-agents', place.view === 'agents')
  // A cross-project place's head names the place alone, at every size; no project tab is drawn, but
  // one of several orchestrators has its own projects', none lit, each leading to its agents.
  const cross = crossPlace(place)
  const its = place.view === 'tade' && chosen === HERE && tades.find((one) => one.on)?.projects
  document.body.classList.toggle('on-cross', cross && !its?.length)
  document.body.classList.toggle('on-tades', !!its?.length)
  document.body.classList.toggle('held', how === 'unreachable' || how === 'closed')
  const names = projectNames(projects)
  const project = projectNow(place, rows, names)
  const tabs = tabsView(names, effectiveRows, cross ? null : project, place, projectAt)
  projectTabs.update(its?.length ? tabs.filter((one) => its.includes(one.key)) : tabs)
  side.update(
    agentsView(held.store, rows, project, place, now, side.hidesFinished(), side.scope(project)),
  )
  frame.update({
    place,
    // One list of to-dos is no screen of its own: the To-do screen is every one of them.
    lit: backToList(place)
      ? 'agents'
      : place.view === 'todos' && !onEveryTodo(place)
        ? ''
        : place.view,
    todos: everyTodoCount(ctx),
    counts,
    limits,
    now,
    bars: barsNow(how, now),
    live: liveSaid(how, held.store.fresh, shortClockOf),
    connected: how === 'live',
    machine: placesIn(held.store.places).find((one) => one.id === HERE)?.name ?? 'This machine',
    today: todayOf(held.store),
    foot: held.store.foot ?? [],
    background: held.store.background ?? [],
    host: held.store.host,
    openedAt: held.store.fresh?.openedAt ?? null,
    all,
    agents: runningAgentCount(projectsOf(held.store)),
    outside: all.need - counts.need,
    agentsAt: agentsAt.at(chosen === HERE),
    talks: chosen === HERE && talk.shown().length > 0 ? tades : [],
  })
  list.update({
    sections,
    place,
    open:
      (onDocOfCard(place) ? front.row?.key : null) ??
      read?.key ??
      open?.key ??
      (carded ? front.row.key : null),
    now,
    none: noneSaid(),
    reading: !held.store.had,
  })
  filter.update({ place, projects })
  screens.node.hidden = !screen
  // What waits on you, one at a time, where nothing else was opened.
  // An answer still held keeps its line and Undo in view, with nothing after it.
  const holding = place.view === 'you' && !onScreen() && !onTalk() && card.holding()
  card.node.hidden = !(carded || holding) || read !== null || open !== null
  // What is open heads the page wherever the list and its heading are not drawn: an item, an agent or a document.
  const heads = (alone && !split()) || overInbox()
  // Kept as it stands under a file opened from it, which is answered by it (`doc-answer.js`).
  if (!card.node.hidden || (read !== null && onDocOfCard(place))) {
    const here = placesIn(held.store.places).find((one) => one.id === HERE)?.name ?? ''
    card.update({ row: front.row, queue: front.queue, now, machine: here, alone: heads })
  }
  // Wide, with nothing open: the window's empty pane, never an agent nobody picked.
  const shownEmpty = emptyOf({
    alone,
    screen,
    talk: onTalk(),
    read,
    open,
    carded: !card.node.hidden,
    inbox: place.view === 'you',
  })
  const empty = shownEmpty !== null
  emptyPane.node.hidden = !empty
  if (empty) emptyPane.update({ inbox: shownEmpty.inbox, project })
  else emptyPane.rest()
  pane.node.hidden = screen || onTalk() || read !== null || empty || !card.node.hidden
  if (screen)
    screens.update({ store: held.store, rows, inboxRows: effectiveRows, place, now, alone })
  else screens.rest()
  if (!screen && !pane.node.hidden)
    pane.update({ row: open, now, none: noPaneSaid(), alone: heads })
  if (pane.node.hidden) pane.rest()
  // Opened from the documents, it has the whole page, and no list beside it to have the heading.
  const whole = heads || place.view === 'docs'
  docs.update({ row: held.store.had ? read : null, rows, place, now, alone: whole })
  // Before the conversation's own tabs are drawn: which of them is lit is told by it.
  if (!drawerTerminals) shellsBeside?.update({ project: cross ? null : project, now })
  else shellsBeside?.rest()
  talk.update({ store: held.store, rows, now, on: onTalk(), alone, open })
  // Once the one pressed is drawn: what is hidden, or still being read, takes no cursor.
  if (typeBy > 0 && talkOf(talk.store(held.store))) {
    // Never out of something somebody has begun to type in since.
    const field = document.activeElement?.closest?.('input, textarea, [contenteditable]')
    if (Date.now() < typeBy && (field ?? null) === null) talk.type()
    typeBy = 0
  }
  team.update({ store: held.store, rows, now, on: onTalk() })
  // The title, badge, pulse and notification over what waits (`inbox-held.js`).
  const crossedSaid = inbox.heed(
    held.store.had,
    place.view === 'you' && document.visibilityState === 'visible',
  )
  if (crossedSaid !== '') textIn(frame.announce, crossedSaid)
  agentsAt.seen(place, chosen === HERE)
  machineAt.seen(place)
  // The Inbox in front of somebody is looked at, as the window's is (`inbox_seen`).
  if (place.view === 'you' && held.store.had && document.visibilityState === 'visible') inbox.look()
  keep(now)
}

/**
 * The machine rail, the phone's pill and sheet, and another place's screen
 * where one is chosen: this machine's badge is its own Inbox count (`need`).
 */
function railIn(need, now, total, terminalView) {
  const places = placesIn(held.own.places)
  chosen = chosenOf(location.search, places)
  const shown = railShown(places)
  const view = backToList(place) ? 'agents' : place.view
  const onInbox = view === 'you' && chosen === HERE
  // This machine's tile counts its own agents, whichever machine is drawn.
  const ownRows = held.store === held.own ? rows : everyRow(held.own)
  const ownAgents = hereAgentsOf(ownRows)
  // Said in each one's name where it runs, so `Tade` is never read as a Tade Server named so.
  const own = places.find((one) => one.id === HERE)?.name ?? 'this machine'
  tades = tadesOf(talk.shown(), ownRows, talkOf(held.own)?.busy === true, own)
  // The one open is the one in the panel, where there is one: not folded, nor behind a terminal.
  const talking =
    onTalk() ||
    (panelHere() && !document.body.classList.contains('tade-folded') && shellsBeside?.on() !== true)
  const grouped = (all) => machineTades(all, tades, chosen, talking)
  const tiles = grouped(
    tilesOf(places, onInbox ? '' : chosen, need, now, ownAgents, inbox.needThere),
  )
  // One machine alone is still named above the screens in the phone's drawer, and on the rail where
  // it has several orchestrators to stand under it.
  const drawerTiles =
    tiles.length > 0
      ? tiles
      : grouped(
          tilesOf([alone(need)], onInbox ? '' : chosen, need, now, ownAgents, inbox.needThere),
        )
  document.body.classList.toggle('has-rail', shown)
  // What waits on you on every machine, the window's tile's own face (`inboxFace`).
  // What is in it, by kind, as the window's tile says it: every machine's effective rows.
  const groups = inbox.groups()
  const face = inboxFace(inbox.face(total), groups)
  rail.update(
    tades.length > 1 ? drawerTiles : tiles,
    face,
    onInbox,
    view === 'threads',
    { open: everyTodoCount(ctx), on: onEveryTodo(place) },
    {
      running: runningAgentCount(projectsOf(held.store)),
      on: onAgents(view),
      href: agentsAt.at(chosen === HERE),
    },
  )
  // On this machine's Inbox the pill says every machine, as the Inbox is.
  pill.update(tiles, place.view === 'you' && place.task === null)
  sheet.update(tiles, face, onInbox)
  const disk = held.own.host?.disk
  drawer.update(drawerTiles, view, disk && `${bytesSaid(disk.free)} free`, terminalView)
  if (!shown) sheet.close()
  const there = chosen === HERE ? undefined : places.find((one) => one.id === chosen)
  // An act you cannot undo says which machine it is on, where the rail names one.
  confirmsOn(places.find((one) => one.id === chosen)?.name ?? '')
  // Another machine is drawn by this page's own parts, from its own store: the
  // body says only that it is another's, for what that machine is drawn as of.
  document.body.classList.toggle('elsewhere', there !== undefined)
  document.body.classList.toggle('there-stale', there !== undefined && there.state !== 'live')
  // The phone's pill is beside the machine's name along the top.
  if (pill.node.parentNode !== frame.top.here) frame.top.here.append(pill.node)
}

/** The last view, kept on this device where the machine allows it: counts and a time (`offline.js`). */
function keep(now) {
  if (held.shell?.keepsView !== true || !held.store.had || now - keptAt < 30_000) return
  keptAt = now
  void saveView(countsOf(held.store, now))
}

function noneSaid() {
  if (!held.store.had) return 'Loading…'
  const at = held.store.fresh === null ? '' : shortClockOf(held.store.fresh.at)
  return emptySaid(filtered(place), at)
}

function noPaneSaid() {
  return held.store.had ? 'Pick something to read it here.' : 'Loading…'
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
        restart: restartKey() != null,
        hidden: restartPutAway(restartKey(), restartHidden),
        theirs: actsOf(held.session).steer,
        restarting: restarting.standing(),
        changed,
        newer,
      },
      {
        reload: () => location.reload(),
        update: () => void refreshShell(),
        trust: copyBar.trust,
        hideCopy: copyBar.hideCopy,
        restart: () => void offerReload(restarting, ctx, paint),
        hide: () => {
          restartHidden = restartKey()
          keepRestartHidden(restartHidden)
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

function tookDevices(body) {
  held.session = body.you
  held.shell = body.shell ?? null
  void behind(held.shell?.version, untouched, told)
}

// The restart bar's × is kept for its version, else this run's owed reload.
const restartKey = () => restart ?? (held.store.you?.reloadOwed && held.store.fresh?.epoch)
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

const link = stream(held.own, ask, {
  changed: () => paint(),
  broke: (said) => {
    broke = said
  },
  back: () => {
    // A Tade back says again whether a newer one is on disk, and perhaps serves
    // a new Away (`behind`); what the bar was put away for stays put away.
    restart = null
    if (restartHidden === '') restartHidden = restartHiddenKept()
    restarting.back()
    talk.back()
    void freshen()
  },
  ending: () => {
    if (!restarting.going()) return false
    restarting.ended()
    return true
  },
  signedOut: () => void signedOut(),
  devices: stillIn,
  reload: () => {
    // The worker is asked for the new shell and swaps it in where the page is
    // quiet; with none, a reload — never over something half written: the bar asks instead.
    void shellChanged(untouched).then((how) => {
      if (how === 'reload') location.reload()
      else if (how === 'held') changed = true
      paint()
    })
  },
  restart: (version) => {
    restart = version
  },
})

function outside(lead, under, href, word) {
  const node = el('main', { class: 'outside' })
  node.append(el('h1', { text: lead }), el('p', { text: under }))
  node.append(el('a', { class: 'btn main', text: word, attrs: { href } }))
  document.body.replaceChildren(node)
}

function unpaired() {
  forgetUnsent()
  location.replace(`/pair${location.search}`)
}

/** Off this machine's door with no login that holds: the passkey and nothing else (`login.js`). */
function login(devices) {
  // Not read, the page says it is taking long, with its way to try again (`index.html`).
  import('./login.js').then(({ loginScreen }) =>
    loginScreen({ ask, held, devices, took: tookDevices, signedOut }),
  )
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
// A newer shell (`update`), or none: the bar, drawn where the page is open.
function told(what = 'update') {
  newer = what === 'update'
  if (held.session !== null) paint()
}

async function installed() {
  if (held.shell !== null && held.shell.keepsView !== true) await forgetView()
  const how = await startInstall(held.shell, told, untouched)
  const offered = held.shell?.install === true
  refused = offered && ['insecure', 'untrusted', 'cannot'].includes(how) ? how : null
  if (refused !== null && held.session !== null) paint()
}

async function start() {
  if (answered(await ask('GET', '/api/devices'))) return
  // Drawn only where the machine did not answer, so it is read then (`unreached.js`).
  const { unreached } = await import('./unreached.js')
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

/** Where the orchestrator's panel stands and how big it is, once the page is open. */
let dock = null
let sizes = null

/** The page, for a session the machine knows. */
function opens(devices) {
  tookDevices(devices)
  held.ended = () => void signedOut()
  talk.restore()
  const sprite = document.querySelector('svg.sprite')
  const shape = terminalShape()
  sizes = sizesOn(document.body, shape.coarse && !shape.drawer)
  dock = dockOf(ctx, sizes, talk)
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
    talk.front().node,
    team.node,
    frame.foot.node,
    frame.tabs.node,
    sizes.grip('rail'),
    sizes.grip('side'),
    sizes.grip('list'),
    sizes.grip('orch'),
    sizes.grip('orchw'),
    filter.node,
    sheet.node,
    drawer.node,
    frame.announce,
  )
  wireLinks()
  // Paths made presses once the page is drawn: a link a moment late costs nothing, and a phone's
  // first visit does not carry them (`installable.test.ts`).
  void import('./file-links.js').then((made) => made.fileLinksOn(ctx))
  wireKeys(ctx, { moving, pane, docs, screens, talk, card, onTalk, onScreen })
  roomOn()
  // What is drawn is the screen as it is now, never as the page opened (`aside.js`).
  layoutOn(paint)
  setInterval(paint, 5_000)
  // Find once nothing else is asked for: never part of the first paint, and retried on its press.
  findAhead(findLater, ctx.announce, () => {
    findMade = null
  })
  // One clock for every agent row, never one per row. Moments cross on the row;
  // a tick only repaints while a working run is open and the stream is live.
  setInterval(() => {
    if (!live()) return
    if (
      rows.some(
        (row) =>
          row.kind === 'task' && row.group === 'work' && row.task?.vitals?.row?.run?.until === null,
      )
    )
      paint()
  }, 1_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    talk.back()
    paint()
    link.now()
  })
  paint()
  link.open()
  // A page opened on another machine's address follows that machine's store from the start.
  follow()
  void installed()
  void resend(held.shell, ask)
  looking(held.shell, ask)
  clearRead(held.shell, ask)
}

start().catch((err) => {
  outside(
    'Tade could not be opened',
    `Something went wrong on this page: ${err?.message ?? err}.`,
    pathOf(place),
    'Reload',
  )
})
