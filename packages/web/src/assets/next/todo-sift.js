// Narrowing the page of every to-do (`?v=todos&at=*`): by words, a project, where it stands and,
// where there are several, whose list it is on. What is picked is the address's (`place.js`), so a
// reload, Back and a link sent to somebody keep it. `todos.js` draws the list this leaves.

import { el, into, keyed, textIn } from '../dom.js'
import { button } from './make.js'
import { onEveryTodo, siftOf } from './place.js'
import { TADE, todosFor } from './todo-read.js'
import { standsSaid } from './todo-words.js'

/** What "about no project" is in the address: no project's name starts so. */
export const NO_PROJECT = '@none'
/** Everything not over, whichever part it is in. */
export const OPEN = 'open'
/** How long typing rests before the address has it: a browser refuses many changes in a row. */
const REST_MS = 250

/** The to-dos one filter leaves, in the order they came; all of them where it is null. */
export function siftTodos(todos, sift, talks, now) {
  if (sift === null) return [...todos]
  const words = (sift.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  // With one orchestrator there is no whose: a link from a machine with several narrows nothing by it.
  const whose = talks.length === 0 ? '' : (sift.whose ?? '')
  const its = whose === '' ? null : ofTalk(todos, talks, whose)
  return todos.filter((one) => {
    if (its !== null && !its.has(one)) return false
    if (sift.part === OPEN ? !one.open : sift.part && one.part !== sift.part) return false
    if (sift.project === NO_PROJECT ? one.projects.length > 0 : sift.project)
      if (!one.projects.includes(sift.project)) return false
    const text = [one.asked, one.task, ...one.projects, ...one.marks, standsSaid(one, now).said]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** The to-dos on one orchestrator's list, by its id as the address says it: Tade's own is `TADE`. */
function ofTalk(todos, talks, whose) {
  const talk = talks.find((one) => (one.id ?? TADE) === whose)
  const { open, over } = todosFor(todos, talk?.projects ?? [], whose)
  return new Set([...open, ...over])
}

/** What is said of a list that is not all there is: what was not sent is not here, nor looked through. */
export function leftSaid(left, sift) {
  if (!(left > 0)) return ''
  const more = `${left} more ${left === 1 ? 'is' : 'are'} not on this page`
  return sift === null
    ? `${more}.`
    : `${more} and ${left === 1 ? 'was' : 'were'} not looked through.`
}

const picked = (select, options, value) => {
  // One the address names and the list has nothing of is still what is picked.
  const all =
    value === '' || options.some((one) => one.value === value)
      ? options
      : [...options, { value, text: value }]
  keyed(
    select,
    all,
    (one) => `o:${one.value}`,
    () => el('option'),
    (option, one) => {
      if (option.getAttribute('value') !== one.value) option.setAttribute('value', one.value)
      textIn(option, one.text)
    },
  )
  if (select.value !== value) select.value = value
}

/** The boxes over the list. */
export function todoSift(ctx) {
  const node = el('div', { class: 'td-sift', attrs: { role: 'search', 'aria-label': 'Filter' } })
  const words = el('input', {
    attrs: {
      type: 'search',
      maxlength: '200',
      'aria-label': 'Filter by words',
      placeholder: 'Filter by words',
    },
  })
  const chosen = (label) => el('select', { attrs: { 'aria-label': label } })
  const project = chosen('Project')
  const part = chosen('Where it stands')
  const whose = chosen('Orchestrator')
  const found = el('span', { class: 'quiet', attrs: { role: 'status' } })
  const clear = button('Clear the filter', { kind: 'bare', does: () => emptied() })
  const foot = into(el('div', { class: 'td-acts td-found' }), found, clear)
  into(node, words, into(el('div', { class: 'td-acts' }), part, project, whose), foot)
  let resting = null
  /** The words the address had when it was last drawn. */
  let had = ''

  function narrow(said) {
    clearTimeout(resting)
    resting = null
    const place = ctx.place()
    // Left while the typing rested: what is open now has no filter to change.
    if (!onEveryTodo(place)) return
    ctx.go({ ...place, sift: siftOf({ ...place.sift, q: words.value, ...said }) }, 'replace')
  }

  function emptied() {
    words.value = ''
    narrow({ project: '', part: '', whose: '' })
    words.focus()
  }

  words.addEventListener('input', () => {
    clearTimeout(resting)
    resting = setTimeout(() => narrow({}), REST_MS)
  })
  words.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') narrow({})
  })
  project.addEventListener('change', () => narrow({ project: project.value }))
  part.addEventListener('change', () => narrow({ part: part.value }))
  whose.addEventListener('change', () => narrow({ whose: whose.value }))

  return {
    node,
    type: () => words.focus(),
    /** `found` is how many the filter leaves, null before the list was read. */
    update({ sift, todos, parts, talks, count }) {
      const q = sift?.q ?? ''
      // Changed by Back or a link, never by what is being typed here.
      if (q !== had && resting === null && words.value !== q) words.value = q
      had = q
      picked(
        part,
        [
          { value: '', text: 'Any state' },
          { value: OPEN, text: 'Open' },
          ...parts.map((one) => ({ value: one.id, text: one.label })),
        ],
        sift?.part ?? '',
      )
      const names = [...new Set(todos.flatMap((one) => one.projects))].sort()
      picked(
        project,
        [
          { value: '', text: 'Every project' },
          ...names.map((one) => ({ value: one, text: one })),
          { value: NO_PROJECT, text: 'No project' },
        ],
        sift?.project ?? '',
      )
      whose.hidden = talks.length === 0
      picked(
        whose,
        [
          { value: '', text: 'Every orchestrator' },
          ...talks.map((one) => ({ value: one.id ?? TADE, text: one.name })),
        ],
        talks.length === 0 ? '' : (sift?.whose ?? ''),
      )
      foot.hidden = sift === null
      textIn(
        found,
        count === null ? '' : count === 0 ? 'Nothing on this list matches.' : `${count} found`,
      )
    },
  }
}
