import { ago } from '@tade/core/history'
import {
  keptWords,
  NO_PROJECT,
  OPEN_TODOS,
  printable,
  siftsTodos,
  TODO_PARTS,
  type Todo,
  type TodoPart,
  todoKept,
  todoMarks,
  todoOpen,
  todoPart,
  todosLeftOutSaid,
  todoTitle,
} from '@tade/core/pure'
import { sameTarget } from '../../hits.ts'
import type { Skin } from '../../skin.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { widthOf } from '../../width.ts'
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize, rowLook, searchRow, tabRow } from '../frame.ts'
import {
  doneFolded,
  everyTodo,
  filterOptions,
  TODO_FILTERS,
  TODO_SCOPES,
  type TodosPanel,
  type TodosView,
  todoAdds,
  todoChoices,
  todoSift,
  todosFound,
} from './state.ts'
import { untilWords } from './words.ts'

// What the to-do list looks like. What a key does to it is beside this in
// `state.ts`.

/** How a stage is painted: what is still moving, what finished, and what went. */
function tone(item: Todo, skin: Skin): (text: string) => string {
  const { work } = item
  if (work.length === 0) return skin.hint
  if (work.some((one) => one.tested === 'failed')) return skin.bad
  if (work.some((one) => one.stage === 'working')) return skin.busy
  if (work.every((one) => one.stage === 'finished')) return skin.done
  return work.every((one) => one.stage === 'removed' && one.built) ? skin.hint : skin.waiting
}

/**
 * An item in two rows: the box that is yours to tick and what was asked, with
 * where it stands at the right; under it its projects and when it was said, or when it comes back.
 */
function item(todo: Todo, at: number, panel: TodosPanel, width: number, ctx: PanelContext) {
  const { skin } = ctx
  const on = at === panel.index
  const row = { kind: 'control' as const, id: `row:${at}` }
  const pointed = sameTarget(ctx.pointer.hover, row)
  const marks = todoMarks(todo).join(' · ')
  const top = new Row(width, skin, ctx.pointer)
    .marker(on)
    .space()
    .check(
      todo.confirmed !== null,
      cap(printable(todoTitle(todo)), Math.max(8, width - marks.length - 8)),
      { kind: 'control', id: `tick:${at}` },
    )
    .right((r) => r.text(marks, tone(todo, skin)).space())
    .build()
  const when = Date.parse(todo.at)
  // What removing its agent kept, and the press that brings it back.
  const kept = todoKept(todo)[0]?.kept
  const BACK = 'Bring back'
  const under = new Row(width, skin, ctx.pointer)
    .marker(on)
    .space(3)
    .text(
      cap(
        printable(
          [
            todo.projects.join(', '),
            todo.kind === 'yours' ? 'no agent' : '',
            kept ? keptWords(kept) : '',
            todo.until === null
              ? Number.isFinite(when)
                ? ago(ctx.now - when)
                : ''
              : untilWords(todo, ctx.now),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        width - 5 - (kept ? BACK.length + 4 : 0),
      ),
      skin.hint,
    )
    .right((r) => (kept ? r.button(BACK, { kind: 'control', id: `back:${at}` }).space() : r))
    .build()
  const whole = { row: 0, from: 0, to: width - 1, target: row }
  return [top, under].map(
    (line): Line => ({
      text: rowLook(line.text, skin, { on, pointed }),
      hits: [whole, ...line.hits],
    }),
  )
}

/**
 * The filters over the list of every one, each its key and a press that opens its options, a row
 * more where a narrow window has no room for the next; and under them what was found.
 */
function filters(
  panel: TodosPanel,
  view: TodosView,
  make: () => Row,
  inner: number,
  skin: Skin,
): Line[] {
  const lines: Line[] = []
  let line = make().space()
  for (const { id, key } of TODO_FILTERS) {
    if (id === 'whose' && view.talks.length === 0) continue
    const named = filterOptions(id, view.items, view).find((one) => one.value === panel[id])
    const label = cap(printable(named?.label ?? panel[id]), Math.max(4, inner - key.length - 10))
    const took = key.length + 1 + widthOf(label) + 6
    if (line.used > 1 && line.used + 2 + took > inner) {
      lines.push(line.build())
      line = make().space()
    } else if (line.used > 1) line.space(2)
    line
      .text(key, skin.hint)
      .space()
      .button(
        `${label} ▾`,
        { kind: 'control', id: `filter:${id}` },
        panel[id] !== '' || panel.picking === id ? 'primary' : 'rest',
      )
  }
  lines.push(line.build())
  if (!siftsTodos(todoSift(panel), view.talks)) return [...lines, blank(inner)]
  const found = todosFound(view.items, panel, view).length
  const said = view.reading ? '' : found === 0 ? 'Nothing on this list matches.' : `${found} found`
  const clear = (row: Row) =>
    row
      .button('Clear the filter', { kind: 'control', id: 'clear' })
      .space()
      .text('ctrl+u', skin.hint)
  const says = make().space().text(said, skin.label)
  // Under what was found where a narrow window has no room beside it.
  if (said !== '' && said.length + 30 > inner)
    return [...lines, says.build(), clear(make().space()).build()]
  return [...lines, clear(says.space(said === '' ? 0 : 2)).build()]
}

/** The options of the filter being chosen, in the list's place. */
function options(panel: TodosPanel, view: TodosView, make: () => Row, ctx: PanelContext): Line[] {
  const { picking } = panel
  if (picking === null) return []
  return filterOptions(picking, view.items, view).map((option, at) => {
    const target = { kind: 'control' as const, id: `pick:${at}` }
    const on = at === panel.index
    const row = make().marker(on).space()
    const line = row
      .text(option.value === panel[picking] ? '◉ ' : '○ ', ctx.skin.hint, target)
      .text(cap(printable(option.label), Math.max(1, row.width - 6)), undefined, target)
      .build()
    return {
      text: rowLook(line.text, ctx.skin, { on, pointed: sameTarget(ctx.pointer.hover, target) }),
      hits: [{ row: 0, from: 0, to: row.width - 1, target }, ...line.hits],
    }
  })
}

/**
 * Every instruction of yours, part by part, and how far each got: working, yours to look
 * at, one of your own, left until later or done — with the one box that is yours. Tab moves the scope from this project to its group to
 * everything; typing narrows; space ticks. Everything has the filters, and what is done folded.
 */
export function todos(panel: TodosPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const view = ctx.todos ?? {
    items: [],
    now: ctx.now,
    talks: [],
    over: null,
    reading: true,
    leftOut: 0,
  }
  const { width, rows: tall } = panelSize(ctx, { max: 110 })
  const inner = width - 2 - BAR
  const make = () => new Row(inner, skin, ctx.pointer)
  const leftOut = todosLeftOutSaid(view.leftOut)
  const every = everyTodo(panel)
  const choices = todoChoices(view.items, panel, view)
  const folded = doneFolded(panel, view)
  const done = every
    ? todosFound(view.items, panel, view).filter((one) => todoPart(one, view.now) === 'done').length
    : 0
  /** What is done on the list of every one: its heading folds it. */
  const doneHead = () => {
    const target = { kind: 'control' as const, id: 'done' }
    return make()
      .space()
      .text(`${folded ? '▸' : '▾'} Done`, skin.label, target)
      .space()
      .text(String(done), skin.hint, target)
      .build()
  }
  const lines: Line[] = []
  let chosen: { from: number; to: number } | null = null
  let part: TodoPart | null = null
  choices.forEach((one, at) => {
    const its = todoPart(one, view.now)
    if (its !== part) {
      part = its
      const label = TODO_PARTS.find((each) => each.id === its)?.label ?? its
      const many = choices.filter((each) => todoPart(each, view.now) === its).length
      const folds = its === 'done' && every && !siftsTodos(todoSift(panel), view.talks)
      lines.push(
        folds
          ? doneHead()
          : make().space().text(label, skin.label).space().text(String(many), skin.hint).build(),
      )
    }
    if (at === panel.index) chosen = { from: lines.length, to: lines.length + 1 }
    lines.push(...item(one, at, panel, inner, ctx))
  })
  if (folded && done > 0) {
    if (choices.length === 0) lines.push(make().space().text('Nothing is open.', skin.hint).build())
    lines.push(doneHead())
  }
  if (todoAdds(panel)) {
    const at = choices.length
    if (panel.index >= at) chosen = { from: lines.length, to: lines.length }
    const { project } = todoSift(panel)
    const onto = project && project !== NO_PROJECT ? printable(project) : 'your list'
    const add = make()
      .marker(panel.index >= at)
      .space()
      .text(cap(`+ Add “${printable(panel.query.trim())}” to ${onto}`, inner - 4), skin.hint, {
        kind: 'control',
        id: 'add',
      })
      .build()
    lines.push({ ...add, text: rowLook(add.text, skin, { on: panel.index >= at, pointed: false }) })
  }
  const sifted = every && siftsTodos(todoSift(panel), view.talks)
  if (choices.length === 0 && done === 0 && !todoAdds(panel) && (!sifted || view.reading)) {
    const none = view.reading
      ? 'Reading what was asked…'
      : view.items.length === 0
        ? leftOut !== ''
          ? 'Nothing else asked for here.'
          : 'Nothing asked for here yet.'
        : panel.part === OPEN_TODOS
          ? 'Everything here is confirmed.'
          : 'No item like that.'
    lines.push(make().space().text(none, skin.hint).build())
  }
  const open = view.items.filter(todoOpen).length
  const on = choices[panel.index]
  const keys = panel.busy
    ? 'Saving…'
    : panel.picking !== null
      ? 'enter chooses · esc goes back'
      : on && todoKept(on).length > 0
        ? 'enter ticks · ctrl+b brings its work back · tab scope'
        : every
          ? 'enter ticks · type to find or add · tab scope · ctrl+d done'
          : 'enter ticks · type to find or add · tab scope · shift+tab open only'
  const drawn = column(
    {
      head: [
        ...tabRow(make, skin, 'over', TODO_SCOPES, panel.scope, 'scope', inner),
        searchRow(inner, ctx, {
          text: panel.query,
          says: 'type to narrow',
          caret: true,
          ...(panel.query ? {} : { ghost: 'type to find one, or to add one for yourself' }),
        }),
        ...(every ? filters(panel, view, make, inner, skin) : [blank(inner)]),
      ],
      body: {
        lines: panel.picking === null ? lines : options(panel, view, make, ctx),
        width: inner,
        scroll: panel.scroll,
        chosen: !panel.following
          ? null
          : panel.picking === null
            ? chosen
            : { from: panel.index, to: panel.index },
      },
      foot: [
        panel.error
          ? make()
              .space()
              .text(cap(`▲ ${printable(panel.error)}`, inner - 2), skin.waiting)
              .build()
          : leftOut !== ''
            ? make()
                .space()
                .text(cap(leftOut, inner - 2), skin.hint)
                .build()
            : blank(inner),
        make()
          .space()
          .text(every ? `${open} open · ${keys}` : `${keys} · ${open} open`, skin.hint)
          .right((r) => {
            if (!every)
              r.check(panel.part === OPEN_TODOS, 'Open only', {
                kind: 'control',
                id: 'open',
              }).space(2)
            r.button('Close', { kind: 'control', id: 'close' }).space()
          })
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  const over = view.over ? ` · ${printable(view.over)}` : ''
  return box(`To-do${over}`, drawn.rows, width, skin, { corner: 'esc' })
}
