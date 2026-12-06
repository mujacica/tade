// Where the Desk is: which screen, which agent is open, and what is filtered.
//
// **All of it is in the address** — `/?v=docs&p=tade&m=laptop&t=tade/fix` —
// so a reload, a bookmark and the back button all land where you were, and a
// second tab can hold another filter. Nothing here touches the page: an address
// in, a place out, and the same address back (`test/desk-place.test.ts`).

import { PLAIN_VIEWS } from './plain.js'

/** The one path, whatever is picked: the rest is the query. */
export const DESK = '/'

/** The screens the Desk has so far. One that takes the pane whole is in `screens.js` too. */
export const VIEWS = ['you', 'tade', 'projects', 'project', 'docs', 'terminals', 'machine']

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

/** Whether a place is one of the plain screens (`plain.js`), which have one thing open or none. */
export const onPlain = (place) => PLAIN_VIEWS.includes(place.view)

/** How this machine is written in the address: no machine's name can be this (`MACHINE_NAMED`). */
export const HERE_WORD = '~'

/** A place with nothing picked and nothing filtered. */
export const HOME = Object.freeze({
  view: 'you',
  /** The project whose screen it is, where the screen is a project's. */
  project: null,
  /** The task whose tree it is, its machine, and the one thing open in it. */
  of: '',
  on: '',
  at: '',
  task: null,
  machine: '',
  projects: Object.freeze([]),
  machines: Object.freeze([]),
  byProject: false,
})

const uniq = (list) => [...new Set(list)].sort()

/** The place an address names. A word it does not know is left out, never guessed at. */
export function placeOf(search) {
  const query = new URLSearchParams(search)
  const asked = queueIs(query)
  const named = query.get('j')
  const tree = TREE_VIEWS.includes(asked)
  const shells = asked === 'terminals'
  const takes = tree || shells || asked === 'project'
  const machine = asked === 'machine'
  const project = takes && named !== null && named !== '' ? named : null
  // A project's screen with no project is the list of them.
  const view = takes && !shells && project === null ? 'projects' : asked
  const task = query.get('t')
  return {
    view: [VIEWS, TREE_VIEWS, PLAIN_VIEWS].some((all) => all.includes(view)) ? view : 'you',
    project,
    of: tree || (shells && project !== null) ? (query.get('w') ?? '') : '',
    on:
      tree || machine || (shells && project === null)
        ? fromAddress(query.get('wm') ?? (machine ? HERE_WORD : ''))
        : '',
    at: tree || shells || PLAIN_VIEWS.includes(asked) ? (query.get('at') ?? '') : '',
    task: task === null || task === '' ? null : task,
    machine: query.get('on') ?? '',
    projects: uniq(query.getAll('p').filter((one) => one !== '')),
    machines: uniq(
      query
        .getAll('m')
        .filter((one) => one !== '')
        .map((one) => (one === HERE_WORD ? '' : one)),
    ),
    byProject: query.get('by') === 'project',
  }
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

/** Between a machine's name and its task, in the full view's old links. */
const BETWEEN = '\u001f'

/**
 * The place an address names, at `/` or at one that led here before: the Desk's
 * own first address (`/next`) and the full view's (`/draw/?agent=…`), whose agent
 * may be another machine's (`@machine<between>project/task`).
 */
export function placeAt(pathname, search) {
  if (!pathname.startsWith('/draw')) return placeOf(search)
  const asked = new URLSearchParams(search).get('agent') ?? ''
  const cut = asked.startsWith('@') ? asked.indexOf(BETWEEN) : -1
  const task = cut < 0 ? asked : asked.slice(cut + 1)
  return task === '' ? HOME : { ...HOME, task, machine: cut < 0 ? '' : asked.slice(1, cut) }
}

/** The address of a place: the same place, written one way. */
export function pathOf(place) {
  const query = new URLSearchParams()
  if (place.view !== 'you') query.set('v', place.view)
  const tree = onTree(place)
  const shells = onShells(place)
  if ((tree || shells || place.view === 'project') && place.project !== null) {
    query.set('j', place.project)
  }
  if (shells && place.project !== null && place.of !== '') query.set('w', place.of)
  if (shells && place.project === null && place.on !== '') query.set('wm', place.on)
  if (place.view === 'machine') query.set('wm', place.on === '' ? HERE_WORD : place.on)
  if (tree) {
    for (const [name, held] of [
      ['w', place.of],
      ['wm', place.on],
      ['at', place.at],
    ]) {
      if (held !== undefined && held !== '') query.set(name, held)
    }
  }
  if ((onPlain(place) || shells) && place.at !== '') query.set('at', place.at)
  for (const one of uniq(place.projects)) query.append('p', one)
  for (const one of uniq(place.machines)) query.append('m', one === '' ? HERE_WORD : one)
  if (place.byProject) query.set('by', 'project')
  if (place.task !== null) {
    query.set('t', place.task)
    if (place.machine !== '') query.set('on', place.machine)
  }
  const said = query.toString().replaceAll('%2F', '/').replaceAll('%7E', '~').replaceAll('%3A', ':')
  return said === '' ? DESK : `${DESK}?${said}`
}

/** One screen of a tree's work: `{ project, of, on }`, and the one thing open in it. */
export const treePlace = (place, tree, view, at = '') => ({
  ...place,
  view,
  project: tree.project,
  of: tree.of,
  on: tree.on,
  at,
  task: null,
  machine: '',
})

/** The terminals of a project, or beside a task of it, with one of them open. */
export const shellPlace = (project, of = '', at = '') => ({
  ...HOME,
  view: 'terminals',
  project,
  of,
  at,
})

/** One machine's overview: `on` is its name, and this machine's is empty (`~` in the address). */
export const machinePlace = (machine) => ({ ...HOME, view: 'machine', on: machine })

/** A machine's name as the address writes it, back: `~` is this machine. */
const fromAddress = (said) => (said === HERE_WORD ? '' : said)

/** The terminals, saying where one on another machine is opened: none of those is typed into here. */
export const shellsThere = (machine) => ({ ...HOME, view: 'terminals', on: machine })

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
  return place.projects.length > 0 || place.machines.length > 0
}

/** Whether a row is inside the filter: every project and machine where none is picked. */
export function inFilter(place, row) {
  return (
    (place.projects.length === 0 || place.projects.includes(row.project)) &&
    (place.machines.length === 0 || place.machines.includes(row.machine))
  )
}

/** The filter in words, as the button that opens it says it. */
export function filterSaid(place) {
  const projects =
    place.projects.length === 0 ? 'All projects' : `Only ${place.projects.join(', ')}`
  if (place.machines.length === 0) {
    return place.projects.length === 0 ? 'All projects, all machines' : projects
  }
  return `${projects} on ${place.machines.map(machineNamed).join(', ')}`
}

/** A machine's name as the page says it: the one that answers this page has no row to be named by. */
export function machineNamed(machine) {
  return machine === '' ? 'this machine' : machine
}
