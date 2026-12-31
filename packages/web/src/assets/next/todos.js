// The to-do list: each instruction of the person's, in the words it was said in, how far its work
// got, and the one box that is theirs (`src/todos.ts`). One is never one agent: it may have several,
// or none. Drawn in two places by one read: a project's side (`side-sections.js`), and the page of
// an orchestrator or a project, whose list is on the left and the opened one on the right
// (`todo-page.js`). Read when one is first drawn, and again every few seconds while it is shown.

import { actsOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { projectsOf } from '../store.js'
import { deliver } from './acts.js'
import { askInTime, readSaid } from './in-time.js'
import { button, confirmAct } from './make.js'
import { sheetRead } from './pane-later.js'
import { HOME, pathOf } from './place.js'
import { talksOf } from './talks.js'
import { todoForm } from './todo-form.js'
import { todoPage } from './todo-page.js'
import { aboutSaid, standsSaid } from './todo-words.js'

const AGAIN_MS = 5_000
/** Whose one about no project is where it names nobody: core's `TADE`. */
const TADE = '@tade'

/** The last answer, for every list on the page: a tick in one is a tick in the other. */
const held = { body: null, at: 0, why: '', reading: false, item: null }

/**
 * The items with work in these projects, what is open apart from what is over; every one where
 * null. One about no project is on `whose` list alone: null for a project's own list, which has none.
 */
export function todosFor(todos, projects, whose = null) {
  const its =
    projects === null
      ? todos
      : todos.filter((one) =>
          one.projects.length === 0
            ? whose !== null && (one.with ?? TADE) === whose
            : one.projects.some((name) => projects.includes(name)),
        )
  return { open: its.filter((one) => one.open), over: its.filter((one) => !one.open) }
}

/** The projects that are an orchestrator's, by its id (`''` is Tade's): null, every one, where there is one. */
export function projectsOfTalk(talks, id) {
  if (talks.length === 0) return null
  return talks.find((one) => (one.id ?? '') === id)?.projects ?? []
}

/** What the page's list is over, by its address: a project's (`p:`), or an orchestrator's. */
export function todoScope(talks, at) {
  if (at.startsWith('p:')) return { projects: [at.slice(2)], whose: null, name: at.slice(2) }
  const name = talks.find((one) => (one.id ?? '') === at)?.name ?? ''
  // With one orchestrator nothing has to say whose it is.
  const whose = at || (talks.length === 0 ? '' : TADE)
  return { projects: projectsOfTalk(talks, at), whose, name }
}

/** Read the list, and the opened one whole with it. */
async function read(ctx, item) {
  held.reading = true
  held.at = ctx.now()
  held.item = item
  const answer = await askInTime(
    ctx.ask,
    item === null ? '/api/todos' : `/api/todos?${new URLSearchParams({ item })}`,
  )
  held.reading = false
  if (answer.status === 200) held.body = answer.body
  held.why = answer.status === 200 ? '' : readSaid(answer, ctx.sentence)
  ctx.paint()
}

const hereNow = (ctx) => (ctx.place().machine ?? 'here') === 'here'

/** Read where it is due, or where another was opened since. */
function due(ctx) {
  const place = ctx.place()
  const item = place.view === 'todos' ? place.item : null
  if (held.reading || !hereNow(ctx)) return
  if (ctx.now() - held.at >= AGAIN_MS || (item !== null && item !== held.item)) void read(ctx, item)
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
  await read(ctx, place.view === 'todos' ? place.item : null)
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
  function fill(item, one, { many, now, on, at }) {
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
    const href = pathOf({ ...HOME, view: 'todos', at, item: one.task })
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
    classOn(item, 'is-over', !one.open)
    classOn(item, 'on', on)
    if (on) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
  return { make, fill }
}

/** What a list with nothing in it says. */
function noneSaid(ctx, open, over) {
  if (!hereNow(ctx)) return 'That machine’s list is read on it.'
  if (held.why !== '') return held.why
  if (held.body === null) return 'Loading…'
  if (held.body.why === 'off') return 'This Tade keeps no to-do list.'
  if (open > 0) return ''
  return over > 0 ? 'Nothing is open.' : 'Nothing asked for yet.'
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
      due(ctx)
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
      const said = noneSaid(ctx, open.length, over.length)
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
  const add = button('Add', { kind: 'main', does: () => showForm(form.node.hidden) })
  const page = todoPage(ctx, {
    tick: (one) => tickTodo(ctx, one),
    change: (one, typed) =>
      pressTodo(ctx, 'todochange', { item: one.task, ...typed, was: one.rev }),
    may: () => maySteer(ctx),
  })
  shell.scroll.replaceWith(grid)
  into(shell.acts, add)
  into(list, form.node, parts, none)
  into(grid, list, page.node)
  /** The parts folded or opened by hand; what is done is folded until then. */
  const folded = new Map([['done', true]])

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
      folded.set(id, !(folded.get(id) === true))
      ctx.paint()
    })
    return into(node, head, el('ul', { class: 'todos' }))
  }

  return {
    node: shell.node,
    title: shell.title,
    update({ store, place, now }) {
      due(ctx)
      const scope = todoScope(talksOf(store), place.at)
      const { open, over } = todosFor(
        hereNow(ctx) ? (held.body?.todos ?? []) : [],
        scope.projects,
        scope.whose,
      )
      const its = [...open, ...over]
      textIn(shell.title, 'To-do')
      textIn(
        shell.sub,
        [scope.name, open.length ? `${open.length} open` : ''].filter(Boolean).join(' · '),
      )
      add.hidden = !maySteer(ctx) || !hereNow(ctx)
      form.update(
        scope,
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
          const shut = folded.get(part.id) === true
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
              rows.fill(item, one, { many, now, on: one.task === place.item, at: place.at }),
          )
        },
      )
      const said = noneSaid(ctx, open.length, over.length)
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
