// The one to-do read shared by a project side's heading, its open list and the whole to-do page.
// The heading is drawn while its section is folded, so the read cannot wait for the list to open.

import { askInTime, readSaid } from './in-time.js'

const AGAIN_MS = 5_000
/** How old the list may be for a count beside a screen's name, which is on every page. */
const COUNT_MS = 30_000
/** Whose one about no project is where it names nobody: core's `TADE`. */
export const TADE = '@tade'

/** The last answer, for every list on the page: a tick in one is a tick in the other. */
export const held = { body: null, at: 0, why: '', reading: false, item: null }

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

/** Read the list, and the opened one whole with it. */
export async function readTodos(ctx, item) {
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

export const hereNow = (ctx) => (ctx.place().machine ?? 'here') === 'here'

/** Add the machine's closed-project count to an aggregate list, and never say nought. */
export function withLeftOut(said, aggregate = true) {
  const leftOut = aggregate ? (held.body?.leftOut ?? 0) : 0
  const left =
    leftOut > 0 ? `${leftOut} to-do${leftOut === 1 ? '' : 's'} left out in closed projects` : ''
  return [said, left].filter(Boolean).join(' · ')
}

/** Read where it is due, or where another was opened since. */
export function todosDue(ctx, every = AGAIN_MS) {
  const place = ctx.place()
  const item = place.view === 'todos' ? place.item : null
  if (held.reading || !hereNow(ctx)) return
  if (ctx.now() - held.at >= every || (item !== null && item !== held.item))
    void readTodos(ctx, item)
}

/**
 * The last answer where every open one is in it, else null: what is open comes first in an answer
 * (core's `todosInOrder`), so with rows left over that is only where one that is over is here too.
 */
function wholeOpen(ctx) {
  const body = held.body
  if (
    !hereNow(ctx) ||
    held.why !== '' ||
    body === null ||
    body.why !== null ||
    !Array.isArray(body.todos) ||
    (body.left !== 0 && body.todos.every((one) => one.open))
  )
    return null
  return body.todos
}

/** A project's open to-dos beside its side's heading, or null where that number is not known. */
export function todoCount(ctx, project) {
  todosDue(ctx)
  const todos = wholeOpen(ctx)
  return todos === null ? null : todosFor(todos, [project]).open.length
}

/** The first words of a project's oldest open to-do, for its folded heading; empty where not known. */
export function oldestTodo(ctx, project) {
  const open = todosFor(wholeOpen(ctx) ?? [], [project]).open
  if (open.length === 0) return ''
  const oldest = open.reduce((a, b) => (Date.parse(b.at) < Date.parse(a.at) ? b : a))
  return (oldest.asked ?? '').trim().split('\n', 1)[0]
}

/** Every open to-do on this machine, beside the To-do screen's name, or null where it is not known. */
export function everyTodoCount(ctx) {
  todosDue(ctx, COUNT_MS)
  return wholeOpen(ctx)?.filter((one) => one.open).length ?? null
}
