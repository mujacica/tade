// The to-do list: everything that was asked for, in the words it was asked in, how far it got, and
// the one box that is the person's (`src/todos.ts`). Drawn in two places by one list: a project's
// side (`side-sections.js`) and an orchestrator's own page, over the projects that are its. Read
// when one is first opened, and again every few seconds while it is on the screen.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { deliver } from './acts.js'
import { askInTime, readSaid } from './in-time.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { HOME, pathOf } from './place.js'
import { talksOf } from './talks.js'
import { agoSaid } from './words.js'

const AGAIN_MS = 5_000

/** The last answer, for every list on the page: a tick in one is a tick in the other. */
const held = { body: null, at: 0, why: '', reading: false }

/** The items of these projects, what is open apart from what is over; every one where null. */
export function todosFor(todos, projects) {
  const its = projects === null ? todos : todos.filter((one) => projects.includes(one.project))
  return { open: its.filter((one) => one.open), over: its.filter((one) => !one.open) }
}

/** The projects that are an orchestrator's, by its id (`''` is Tade's): null, every one, where there is one. */
export function projectsOfTalk(talks, id) {
  if (talks.length === 0) return null
  return talks.find((one) => (one.id ?? '') === id)?.projects ?? []
}

export function todoList(ctx) {
  void sheetRead('todos-sheet', 'todos.css')
  const list = el('ul', { class: 'todos' })
  const more = button('', {
    kind: 'quiet todos-more',
    does: () => {
      all = !all
      ctx.paint()
    },
  })
  const none = el('p', { class: 'sb-none', attrs: { role: 'status' } })
  const node = into(el('div'), list, none, more)
  let all = false

  async function read() {
    held.reading = true
    held.at = ctx.now()
    const answer = await askInTime(ctx.ask, '/api/todos')
    held.reading = false
    if (answer.status === 200) held.body = answer.body
    held.why = answer.status === 200 ? '' : readSaid(answer, ctx.sentence)
    ctx.paint()
  }

  async function tick(one) {
    const body = {
      machine: 'here',
      item: one.task,
      confirmed: !one.confirmed,
      was: one.rev,
      key: keyOf(),
      rev: ctx.revOf(),
    }
    const came = await deliver(ctx, 'todo', body)
    if (came.said) ctx.announce(came.said)
    await read()
  }

  function rowNode() {
    const item = el('li', { class: 'todo' })
    const box = el('input', { attrs: { type: 'checkbox' } })
    box.addEventListener('change', () => {
      box.disabled = true
      void tick(item.tadeTodo).finally(() => {
        box.disabled = false
      })
    })
    const words = into(el('a', { class: 'todo-w' }), el('span'), el('span', { class: 'todo-s' }))
    return into(item, into(el('label', { class: 'todo-box' }), box), words)
  }

  function rowIn(item, one, many) {
    item.tadeTodo = one
    const [label, words] = item.children
    const box = label.firstChild
    if (!box.disabled) box.checked = one.confirmed
    box.setAttribute('aria-label', `Confirm: ${one.asked}`)
    textIn(words.firstChild, one.asked)
    const about = [
      one.marks.join(' · '),
      many ? one.project : '',
      agoSaid(Date.parse(one.at), ctx.now()),
    ]
    textIn(words.lastChild, about.filter(Boolean).join(' · '))
    // Its agent, while there is one to open: a removed task leads nowhere.
    if (ctx.rows().some((row) => row.id === one.task))
      words.setAttribute('href', pathOf({ ...HOME, task: one.task }))
    else words.removeAttribute('href')
    classOn(item, 'is-over', !one.open)
  }

  return {
    node,
    /** How many are open among the projects drawn last; null before a read. */
    count: () => (held.body === null ? null : list.tadeOpen),
    /** `projects` whose items these are, or null for every one. */
    update(projects) {
      const here = (ctx.place().machine ?? 'here') === 'here'
      if (here && !held.reading && ctx.now() - held.at >= AGAIN_MS) void read()
      const { open, over } = todosFor(here ? (held.body?.todos ?? []) : [], projects)
      list.tadeOpen = open.length
      keyed(
        list,
        all ? [...open, ...over] : open,
        (one) => one.task,
        rowNode,
        (item, one) => rowIn(item, one, projects === null || projects.length > 1),
      )
      more.hidden = over.length === 0
      textIn(
        more.querySelector('.btn-words'),
        all ? 'Hide what is done' : `Show ${over.length} done`,
      )
      const said = !here
        ? 'That machine’s list is read on it.'
        : held.why !== ''
          ? held.why
          : held.body === null
            ? 'Loading…'
            : held.body.why === 'off'
              ? 'This Tade keeps no to-do list.'
              : open.length > 0
                ? ''
                : over.length > 0
                  ? 'Nothing is open.'
                  : 'Nothing asked for yet.'
      textIn(none, said)
      classOn(none, 'ld-s', said === 'Loading…')
      none.hidden = said === ''
    },
  }
}

/** An orchestrator's own page (`?v=todos&at=<its id>`): the list over the projects that are its. */
export function todosScreen(ctx, shell) {
  const list = todoList(ctx)
  into(shell.col, list.node)
  return {
    node: shell.node,
    title: shell.title,
    update({ store, place }) {
      const talks = talksOf(store)
      const name = talks.find((one) => (one.id ?? '') === place.at)?.name
      textIn(shell.title, name ? `To-do · ${name}` : 'To-do')
      list.update(projectsOfTalk(talks, place.at))
      const n = list.count()
      textIn(shell.sub, n ? `${n} open` : '')
    },
  }
}
