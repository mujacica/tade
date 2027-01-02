// Where the Desk is: which screen, which agent is open, and what is filtered.
//
// **All of it is in the address** — `/?v=docs&p=tade&t=tade/fix` —
// so a reload, a bookmark and the back button all land where you were, and a
// second tab can hold another filter. Nothing here touches the page: an address
// in, a place out, and the same address back (`test/desk-place.test.ts`).

import { PLAIN_VIEWS } from './plain.js'

/** The one path, whatever is picked: the rest is the query. */
export const DESK = '/'

/** The screens the Desk has so far. One that takes the pane whole is in `screens.js` too. */
export const VIEWS = [
  'you',
  'agents',
  'tade',
  'projects',
  'project',
  'plan',
  'docs',
  'todos',
  'terminals',
  'machine',
  'timeline',
  'server',
  'threads',
]

/** The screens of one tree's work: a project's checkout, or a task's own. */
export const TREE_VIEWS = ['changes', 'commits', 'checks', 'reviews', 'files']

/** What each of them is called. */
export const TREE_WORDS = {
  changes: 'Changes',
  commits: 'Commits',
  checks: 'Checks',
  reviews: 'Reviews',
  files: 'Files',
}

/** Whether a place is one of them. */
export const onTree = (place) => TREE_VIEWS.includes(place.view)

/**
 * Whether a place is the terminals: all of them, or a project's or a task's
 * (`project`, `of`) with one open (`at`).
 */
export const onShells = (place) => place.view === 'terminals'

/** Whether a place is an agent's Timeline: its project, and the task as `of`. */
export const onTimeline = (place) => place.view === 'timeline'

/**
 * Whether a place is the Threads place: a channel open (`of`, `w=`) and a thread
 * in it (`at`) — never a project, as threads are every project's (Amir, 28 Dec).
 */
export const onThreads = (place) => place.view === 'threads'

/** What is open there that is no channel: every channel's unread threads, and catching up on them. */
export const UNREAD = 'unread'
export const CATCH_UP = 'catch-up'

/**
 * One level out of the Threads place: a thread's channel, then the channels themselves, asked for
 * by name (`list`), as beside them the bare address opens what was open last (`threads-screen.js`).
 */
export const threadsUp = (place) =>
  place.at !== '' && place.of !== ''
    ? { ...place, at: '' }
    : { ...place, of: '', at: '', list: true }

/**
 * Every to-do on this machine, whoever's it is: an address no orchestrator has, as its id is a
 * group's name. An empty one is Tade's own list where there are several, and `p:` a project's.
 */
export const EVERY_TODO = '*'
export const onEveryTodo = (place) => place.view === 'todos' && place.at === EVERY_TODO
/** What that page is narrowed by (`todo-sift.js`), each by its name in the address. */
const SIFTS = { q: 'q', project: 'in', part: 'part', whose: 'whose' }

/** A filter with its empty parts left out, or null where nothing is left: every to-do. */
export function siftOf(said) {
  const kept = Object.keys(SIFTS).flatMap((key) => {
    const value = (said?.[key] ?? '').slice(0, 200)
    return value.trim() === '' ? [] : [[key, value]]
  })
  return kept.length === 0 ? null : Object.fromEntries(kept)
}

/** The filter an address has, where it is the page that has one. */
function siftIn(query) {
  if (query.get('v') !== 'todos' || query.get('at') !== EVERY_TODO) return null
  return siftOf(
    Object.fromEntries(Object.entries(SIFTS).map(([key, name]) => [key, query.get(name) ?? ''])),
  )
}

/** Whether a place is one of the plain screens (`plain.js`), which have one thing open or none. */
export const onPlain = (place) => PLAIN_VIEWS.includes(place.view)

/**
 * The Agents side's sections a place may open (`?s=`), as the window's side heads them:
 * AUTOMATIONS, CHANGES, FILES, NOTES and GIT.
 */
export const SECTIONS = ['automations', 'changes', 'files', 'notes', 'git']

/**
 * Pages of their own that are parts of others now (asked for by the person, 30 Dec): Automations
 * is the side's AUTOMATIONS, Branches its GIT, and Proposed work is decided in the Inbox, where the
 * window's DECISIONS decide it. An old address, and ⌘K's acts, land where that work is.
 */
const MOVED = { schedules: 'automations', branches: 'git' }
export const MOVED_VIEWS = [...Object.keys(MOVED), 'proposals']
export function moved(place) {
  if (!MOVED_VIEWS.includes(place.view)) return place
  const kept = { projects: place.projects, byProject: place.byProject, machine: place.machine }
  if (place.view === 'proposals') return { ...HOME, ...kept }
  const project = place.at || place.project || null
  return { ...HOME, ...kept, view: 'agents', project, section: MOVED[place.view] }
}

/** Whether a place is cross-project, so its head names the place alone instead of the project tabs. */
const CROSS_VIEWS = ['you', 'threads', 'tade', 'docs', 'todos', 'machine', 'projects']
export function crossPlace(place) {
  // A document opened from its screen is no one project's place either.
  return (
    (place.task === null || place.view === 'docs') &&
    (CROSS_VIEWS.includes(place.view) ||
      onPlain(place) ||
      (onShells(place) && (place.project === null || place.list === true)))
  )
}

/** The machine the page is on: what is held of one is never drawn for another. */
export const machineOf = (ctx) => ctx?.place?.()?.machine ?? 'here'

/** A place with nothing picked and nothing filtered. */
export const HOME = Object.freeze({
  view: 'you',
  /** The project whose screen it is, where the screen is a project's. */
  project: null,
  /** The task whose tree it is, and the one thing open in it. */
  of: '',
  at: '',
  task: null,
  /** The Inbox item whose card is in front (`inbox-card.js`), or the to-do that is open (`todos.js`). */
  item: null,
  /** The Agents side's section to open and bring into view (`SECTIONS`), or null. */
  section: null,
  projects: Object.freeze([]),
  byProject: false,
  /**
   * The machine on the rail it is on (`?m=`, `rail.js`): `here` is this one.
   * Every address the page writes keeps it, so moving inside another machine
   * never lands back on this one (`places.ts`, one page for every machine).
   */
  machine: 'here',
})

/** Whether a place has an Inbox item's card in front, rather than an agent or a screen. */
export const onCard = (place) => place.view === 'you' && place.task === null && place.item !== null

/** Whether a place is a document opened from an Inbox item's card, which it goes back to. */
export const onDocOfCard = (place) =>
  place.view === 'you' && (place.item ?? null) !== null && docOf(place.task) !== null

const uniq = (list) => [...new Set(list)].sort()

/** The place an address names. A word it does not know is left out, never guessed at. */
export function placeOf(search) {
  const query = new URLSearchParams(search)
  const asked = queueIs(query)
  const named = query.get('j')
  const tree = TREE_VIEWS.includes(asked)
  const shells = asked === 'terminals'
  const timeline = asked === 'timeline'
  const threads = asked === 'threads'
  const takes = tree || shells || timeline || ['project', 'plan'].includes(asked)
  // A project's agents, where a phone keeps the sidebar: its project, or the one last looked at.
  const agents = asked === 'agents'
  const project = (takes || agents) && named !== null && named !== '' ? named : null
  // A project's screen with no project is the list of them, and so is a Timeline of nobody.
  const view =
    (takes && !shells && project === null) || (timeline && !query.get('w')) ? 'projects' : asked
  const task = query.get('t')
  // A document opened from an item's card keeps the card, which Back leads to.
  const carded = !task || (view === 'you' && docOf(task) !== null)
  const item = (view === 'you' || view === 'todos') && carded ? query.get('i') : null
  const section = agents && SECTIONS.includes(query.get('s')) ? query.get('s') : null
  const sift = siftIn(query)
  const known = [VIEWS, TREE_VIEWS, PLAIN_VIEWS, MOVED_VIEWS].some((all) => all.includes(view))
  return moved({
    view: known ? view : 'you',
    project,
    of: tree || timeline || threads || (shells && project !== null) ? (query.get('w') ?? '') : '',
    at:
      tree ||
      shells ||
      threads ||
      asked === 'server' ||
      asked === 'todos' ||
      asked === 'docs' ||
      [...PLAIN_VIEWS, 'schedules', 'branches'].includes(asked)
        ? (query.get('at') ?? '')
        : '',
    task: task === null || task === '' ? null : task,
    item: item === null || item === '' ? null : item,
    section,
    projects: uniq(query.getAll('p').filter((one) => one !== '')),
    byProject: query.get('by') === 'project',
    machine: machineIn(query.getAll('m')),
    // The whole machine's list, with the project it was opened from kept only as New terminal's default;
    // and Threads' channels, where a narrow screen asked for them rather than what was open last.
    ...((shells || threads) && query.get('list') === '1' ? { list: true } : {}),
    ...(sift === null ? {} : { sift }),
  })
}

/**
 * The machine an address is on: one `m=` naming a place as `PLACE_ID` reads
 * one (`places.ts`), else this one. An older address's `m=~` and `m=` given
 * twice filtered several machines, which no place is.
 */
function machineIn(named) {
  if (named.length !== 1) return 'here'
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(named[0]) ? named[0] : 'here'
}

/**
 * What `v` asks for, where the Queue screen that was is the project overview
 * that draws its queue now: the one project filtered to, else every project.
 */
function queueIs(query) {
  const asked = query.get('v') ?? 'you'
  if (asked !== 'queue') return asked
  const only = query.getAll('p').filter((one) => one !== '')
  if (only.length !== 1) return 'projects'
  query.set('j', only[0])
  return 'project'
}

/**
 * The place an address names, at `/` or at one that led here before: the Desk's
 * own first address (`/next`) and the full view's (`/draw/?agent=…`). An agent
 * of another machine's there (`@machine<U+001F>project/task`) is of no machine
 * this page draws, so it opens nothing.
 */
export function placeAt(pathname, search) {
  if (!pathname.startsWith('/draw')) return placeOf(search)
  const task = new URLSearchParams(search).get('agent') ?? ''
  return task === '' || task.startsWith('@') ? HOME : { ...HOME, task }
}

/** The address of a place: the same place, written one way. */
export function pathOf(place) {
  const query = new URLSearchParams()
  if (place.machine && place.machine !== 'here') query.set('m', place.machine)
  if (place.view !== 'you') query.set('v', place.view)
  const tree = onTree(place)
  const shells = onShells(place)
  const timeline = onTimeline(place)
  if (shells && place.list === true) query.set('list', '1')
  if (
    (tree || shells || timeline || ['project', 'plan', 'agents'].includes(place.view)) &&
    place.project !== null
  ) {
    query.set('j', place.project)
  }
  if (place.view === 'agents' && place.section) query.set('s', place.section)
  if ((shells || timeline) && place.project !== null && place.of !== '') query.set('w', place.of)
  if (place.view === 'threads' && place.of !== '') query.set('w', place.of)
  if (place.view === 'threads' && place.list === true && place.of === '' && place.at === '')
    query.set('list', '1')
  if (tree) {
    for (const [name, held] of [
      ['w', place.of],
      ['at', place.at],
    ]) {
      if (held !== undefined && held !== '') query.set(name, held)
    }
  }
  if (
    (onPlain(place) || shells || ['server', 'threads', 'todos', 'docs'].includes(place.view)) &&
    place.at !== ''
  )
    query.set('at', place.at)
  if (onEveryTodo(place))
    for (const [key, value] of Object.entries(siftOf(place.sift) ?? {}))
      query.set(SIFTS[key], value)
  for (const one of uniq(place.projects)) query.append('p', one)
  if (place.byProject) query.set('by', 'project')
  if (place.task !== null) query.set('t', place.task)
  const carded = place.task === null ? ['you', 'todos'].includes(place.view) : onDocOfCard(place)
  if (carded && (place.item ?? null) !== null) query.set('i', place.item)
  const said = query.toString().replaceAll('%2F', '/').replaceAll('%7E', '~').replaceAll('%3A', ':')
  return said === '' ? DESK : `${DESK}?${said}`
}

/** A project's plan: what waits on what in it, in the Agents page's own room. */
export const planPlace = (project) => ({ ...HOME, view: 'plan', project })

/** One screen of a tree's work: `{ project, of }`, and the one thing open in it. */
export const treePlace = (place, tree, view, at = '') => ({
  ...place,
  view,
  project: tree.project,
  of: tree.of,
  at,
  task: null,
})

/** The terminals of a project, or beside a task of it, with one of them open. */
export const shellPlace = (project, of = '', at = '', machine = 'here') => ({
  ...HOME,
  view: 'terminals',
  project,
  of,
  at,
  machine,
})

/** Every terminal on the place's machine; its project is only New terminal's default. */
export const shellList = (place) => {
  // An agent's address names its task, not a project; that task still says which project is in view.
  const task = place.task || place.of
  const project = place.project || (task ? task.split('/')[0] : null)
  return { ...shellPlace(project), machine: place.machine, list: true }
}

/** An agent's Timeline: what happened to its task, oldest first. */
export const timelinePlace = (project, of) => ({ ...HOME, view: 'timeline', project, of })

/** This machine's overview. */
export const MACHINE = Object.freeze({ ...HOME, view: 'machine' })

/** How a document is named in the address, beside agents and requests. */
export const docIdOf = (task, name) => `doc:${task}:${name}`

/** The document an address names, or null where it names something else. */
export function docOf(id) {
  const said = /^doc:([^:/]+\/[^:/]+):(.+)$/.exec(id ?? '')
  return said === null ? null : { task: said[1], name: said[2] }
}

/** A list with one name put in or taken out. */
export function toggled(list, one) {
  return list.includes(one) ? list.filter((held) => held !== one) : uniq([...list, one])
}

/** Whether anything is filtered at all. */
export function filtered(place) {
  return place.projects.length > 0
}

/** Whether a row is inside the filter: every project where none is picked. */
export function inFilter(place, row) {
  return place.projects.length === 0 || place.projects.includes(row.project)
}

/** The filter in words, as the button that opens it says it. */
export function filterSaid(place) {
  return place.projects.length === 0 ? 'All projects' : `Only ${place.projects.join(', ')}`
}
