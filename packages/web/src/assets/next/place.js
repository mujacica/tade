// Where the Desk is: which screen, which agent is open, and what is filtered.
//
// **All of it is in the address** — `/next?v=queue&p=tade&m=laptop&t=tade/fix` —
// so a reload, a bookmark and the back button all land where you were, and a
// second tab can hold another filter. Nothing here touches the page: an address
// in, a place out, and the same address back (`test/desk-place.test.ts`).

/** The one path, whatever is picked: the rest is the query. */
export const DESK = '/next'

/** The screens the Desk has so far. A new one goes here and in `boot.js`'s `LISTS`. */
export const VIEWS = ['you', 'queue']

/** How this machine is written in the address: no machine's name can be this (`MACHINE_NAMED`). */
export const HERE_WORD = '~'

/** A place with nothing picked and nothing filtered. */
export const HOME = Object.freeze({
  view: 'you',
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
  const view = query.get('v') ?? 'you'
  const task = query.get('t')
  return {
    view: VIEWS.includes(view) ? view : 'you',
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

/** The address of a place: the same place, written one way. */
export function pathOf(place) {
  const query = new URLSearchParams()
  if (place.view !== 'you') query.set('v', place.view)
  for (const one of uniq(place.projects)) query.append('p', one)
  for (const one of uniq(place.machines)) query.append('m', one === '' ? HERE_WORD : one)
  if (place.byProject) query.set('by', 'project')
  if (place.task !== null) {
    query.set('t', place.task)
    if (place.machine !== '') query.set('on', place.machine)
  }
  const said = query.toString().replaceAll('%2F', '/').replaceAll('%7E', '~')
  return said === '' ? DESK : `${DESK}?${said}`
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
