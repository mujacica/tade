// The to-do list: each instruction of the person's, in the words it was said in, how far its work
// got, and the one box that is theirs (`src/todos.ts`). One is never one agent: it may have several,
// or none. Drawn in three places by one read: a project's side (`side-sections.js`), the page of
// every one of them (`EVERY_TODO`, narrowed by `todo-sift.js`), an orchestrator's or a project's,
// whose list is on the left and the opened one on the right (`todo-page.js`), and the open count
// beside the side's heading even while it is folded (`agents.js`) and beside the screen's own name,
// again every few seconds while one is shown.

import { actsOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { projectsOf } from '../store.js'
import { deliver } from './acts.js'
import { button, confirmAct } from './make.js'
import { sheetRead } from './pane-later.js'
import { EVERY_TODO, HOME, onEveryTodo, pathOf } from './place.js'
import { talksOf } from './talks.js'
import { todoForm } from './todo-form.js'
import { todoPage } from './todo-page.js'
import { held, hereNow, readTodos, TADE, todosDue, todosFor, withLeftOut } from './todo-read.js'
import { leftSaid, siftTodos, todoSift } from './todo-sift.js'
import { aboutSaid, standsSaid } from './todo-words.js'

export { todosFor } from './todo-read.js'

/** The projects that are an orchestrator's, by its id (`''` is Tade's): null, every one, where there is one. */
export function projectsOfTalk(talks, id) {
  if (talks.length === 0) return null
  return talks.find((one) => (one.id ?? '') === id)?.projects ?? []
}

/** What the page's list is over, by its address: every one, a project's (`p:`), or an orchestrator's. */
export function todoScope(talks, at) {
  if (at === EVERY_TODO) return { projects: null, whose: talks.length === 0 ? '' : TADE, name: '' }
  if (at.startsWith('p:')) return { projects: [at.slice(2)], whose: null, name: at.slice(2) }
  const name = talks.find((one) => (one.id ?? '') === at)?.name ?? ''
  // With one orchestrator nothing has to say whose it is.
  const whose = at || (talks.length === 0 ? '' : TADE)
  return { projects: projectsOfTalk(talks, at), whose, name }
}

/** The opened one as it was last read whole; null before that, and undefined where the machine has none. */
const oneHeld = (item) =>
  held.body?.one === undefined || held.item !== item ? null : (held.body.one ?? undefined)

/** One press on the list, the machine's words for it said, and the list read again. */
export async function pressTodo(ctx, verb, typed) {
  const came = await deliver(ctx, verb, {
    machine: 'here',
    ...typed,
    key: keyOf(),
    rev: ctx.revOf(),
  })
  if (came.said) ctx.announce(came.said)
  const place = ctx.place()
  await readTodos(ctx, place.view === 'todos' ? place.item : null)
  return came
}

/** Tick one or take it back. One an agent is still at work on asks first, and stops nothing. */
export function tickTodo(ctx, one) {
  const go = () =>
    pressTodo(ctx, 'todo', { item: one.task, confirmed: !one.confirmed, was: one.rev })
  if (one.confirmed || one.asks === null) return go()
  confirmAct('Tick it off', () => void go(), {
    sure: one.asks,
    yes: 'Tick it off',
    what: 'The agent carries on: this only takes it off your list.',
  })
  return Promise.resolve()
}

const maySteer = (ctx) => actsOf(ctx.session()).steer === true

/** One list of rows, each a link to the to-do itself: `fill(node, one, view)`. */
function rowsOf(ctx) {
  function make() {
    const item = el('li', { class: 'todo' })
    const box = el('input', { attrs: { type: 'checkbox' } })
    box.addEventListener('change', () => {
      // What it says is the machine's: it moves once the tick is there.
      box.checked = item.tadeTodo.confirmed
      box.disabled = true
      void tickTodo(ctx, item.tadeTodo).finally(() => {
        box.disabled = false
      })
    })
    const about = into(el('span', { class: 'todo-s' }), el('b'), el('span'))
    return into(
      item,
      into(el('label', { class: 'todo-box' }), box),
      into(el('a', { class: 'todo-w' }), el('span'), about),
    )
  }
  function fill(item, one, { many, now, on, at, sift = null }) {
    item.tadeTodo = one
    const [label, link] = item.children
    const box = label.firstChild
    box.checked = one.confirmed
    label.hidden = !maySteer(ctx)
    box.setAttribute('aria-label', `Tick off: ${one.asked}`)
    textIn(link.firstChild, one.asked)
    const [stands, about] = link.lastChild.children
    const is = standsSaid(one, now)
    textIn(stands, is.said)
    stands.className = is.tone === '' ? '' : `t-${is.tone}`
    textIn(about, ` · ${aboutSaid(one, many, now)}`)
    const href = pathOf({ ...HOME, view: 'todos', at, item: one.task, sift })
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
    classOn(item, 'is-over', !one.open)
    classOn(item, 'on', on)
    if (on) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
  return { make, fill }
}

/** What a list with nothing in it says. */
function noneSaid(ctx, open, over, aggregate = true) {
  if (!hereNow(ctx)) return 'That machine’s list is read on it.'
  if (held.why !== '') return held.why
  if (held.body === null) return 'Loading…'
  if (held.body.why === 'off') return 'This Tade keeps no to-do list.'
  if (open > 0) return ''
  if (over > 0) return 'Nothing is open.'
  return aggregate && held.body.leftOut > 0
    ? 'Nothing else asked for here.'
    : 'Nothing asked for yet.'
}

/** A project's side: what is open there, each opening its to-do. */
export function todoList(ctx) {
  void sheetRead('todos-sheet', 'todos.css')
  const list = el('ul', { class: 'todos' })
  const all = el('a', { class: 'wr wr-up', text: 'Everything on the list' })
  const none = el('p', { class: 'sb-none', attrs: { role: 'status' } })
  const rows = rowsOf(ctx)
  return {
    node: into(el('div'), list, none, all),
    update(project) {
      todosDue(ctx)
      const at = `p:${project}`
      const { open, over } = todosFor(hereNow(ctx) ? (held.body?.todos ?? []) : [], [project])
      const now = ctx.now()
      keyed(
        list,
        open,
        (one) => one.task,
        rows.make,
        (item, one) => rows.fill(item, one, { many: false, now, on: false, at }),
      )
      all.setAttribute('href', pathOf({ ...HOME, view: 'todos', at }))
      // A project named here is its own list, not the machine's aggregate: its count is not global.
      const said = withLeftOut(noneSaid(ctx, open.length, over.length, false), false)
      textIn(none, said)
      classOn(none, 'ld-s', said === 'Loading…')
      none.hidden = said === ''
    },
  }
}

/** The page (`?v=todos&at=<whose>&i=<the open one>`): the list part by part, and the one opened beside it. */
export function todosScreen(ctx, shell) {
  void sheetRead('todos-sheet', 'todos.css')
  const grid = el('div', { class: 'td-grid' })
  const list = el('div', {
    class: 'td-list',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The list' },
  })
  const parts = el('div', { class: 'td-parts' })
  const none = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const rows = rowsOf(ctx)
  const form = todoForm(ctx, {
    done: () => showForm(false),
    save: (typed) => pressTodo(ctx, 'todoadd', { ...typed, was: 'new' }),
  })
  const sifts = todoSift(ctx)
  const add = button('Add', { kind: 'main', does: () => showForm(form.node.hidden) })
  const page = todoPage(ctx, {
    tick: (one) => tickTodo(ctx, one),
    change: (one, typed) =>
      pressTodo(ctx, 'todochange', { item: one.task, ...typed, was: one.rev }),
    may: () => maySteer(ctx),
  })
  shell.scroll.replaceWith(grid)
  into(shell.acts, add)
  into(list, form.node, sifts.node, parts, none)
  into(grid, list, page.node)
  /** The parts folded or opened by hand; until then what is done is folded, but for what a filter found. */
  const folded = new Map()
  let sifting = false
  const shutNow = (id) => folded.get(id) ?? (id === 'done' && !sifting)

  function showForm(up) {
    form.show(up)
    add.setAttribute('aria-expanded', String(up))
  }

  function partNode() {
    const node = el('section', { class: 'td-part' })
    const head = into(
      el('button', { class: 'td-part-h', attrs: { type: 'button' } }),
      el('span', { class: 'td-turn', text: '›', attrs: { 'aria-hidden': 'true' } }),
      el('b'),
      el('span', { class: 'td-n' }),
    )
    head.addEventListener('click', () => {
      const id = node.getAttribute('data-key')
      folded.set(id, !shutNow(id))
      ctx.paint()
    })
    return into(node, head, el('ul', { class: 'todos' }))
  }

  return {
    node: shell.node,
    title: shell.title,
    /** `r`: the filter's words, where the page has one. */
    type: () => {
      if (!sifts.node.hidden) sifts.type()
    },
    update({ store, place, now }) {
      todosDue(ctx)
      const talks = talksOf(store)
      const scope = todoScope(talks, place.at)
      // Only a whole-machine list (or the one orchestrator's whole list) may use the global count.
      const aggregate =
        scope.projects === null || (!place.at.startsWith('p:') && talks.length === 1)
      const { open, over } = todosFor(
        hereNow(ctx) ? (held.body?.todos ?? []) : [],
        scope.projects,
        scope.whose,
      )
      const every = onEveryTodo(place)
      const sift = every ? (place.sift ?? null) : null
      const all = [...open, ...over]
      const its = siftTodos(all, sift, talks, now)
      const left = every && hereNow(ctx) ? (held.body?.left ?? 0) : 0
      sifting = sift !== null
      sifts.node.hidden = !every
      if (every)
        sifts.update({
          sift,
          todos: all,
          parts: held.body?.parts ?? [],
          talks,
          count: held.body === null || !hereNow(ctx) ? null : its.length,
        })
      textIn(shell.title, 'To-do')
      // Cut off among the open ones, what is here is the least there are.
      const least = left > 0 && over.length === 0 ? '≥' : ''
      textIn(
        shell.sub,
        [scope.name, open.length ? `${least}${open.length} open` : ''].filter(Boolean).join(' · '),
      )
      add.hidden = !maySteer(ctx) || !hereNow(ctx)
      // One added here about no project goes on the list the filter has chosen.
      form.update(
        talks.length > 0 && sift?.whose ? { ...scope, whose: sift.whose } : scope,
        projectsOf(store).map((one) => one.name),
      )
      const many = scope.projects === null || scope.projects.length !== 1
      keyed(
        parts,
        (held.body?.parts ?? [])
          .map((part) => ({ ...part, rows: its.filter((one) => one.part === part.id) }))
          .filter((part) => part.rows.length > 0),
        (part) => part.id,
        partNode,
        (node, part) => {
          const [head, body] = node.children
          const shut = shutNow(part.id)
          head.setAttribute('aria-expanded', String(!shut))
          textIn(head.children[1], part.label)
          textIn(head.children[2], part.rows.length)
          body.hidden = shut
          keyed(
            body,
            shut ? [] : part.rows,
            (one) => one.task,
            rows.make,
            (item, one) =>
              rows.fill(item, one, { many, now, on: one.task === place.item, at: place.at, sift }),
          )
        },
      )
      // What a filter found is said beside it: that nothing is open is not the answer to it.
      const quiet = sifting && held.body !== null && held.why === '' && hereNow(ctx)
      const said = withLeftOut(
        [quiet ? '' : noneSaid(ctx, open.length, over.length, aggregate), leftSaid(left, sift)]
          .filter(Boolean)
          .join(' '),
        aggregate,
      )
      textIn(none, said)
      none.hidden = said === ''
      grid.dataset.open = place.item === null ? 'list' : 'page'
      page.update({
        id: place.item,
        one: place.item === null ? null : oneHeld(place.item),
        now,
      })
    },
  }
}
