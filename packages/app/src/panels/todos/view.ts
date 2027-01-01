import { ago } from '@tade/core/history'
import {
  keptWords,
  printable,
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
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize, rowLook, searchRow, tabRow } from '../frame.ts'
import { TODO_SCOPES, type TodosPanel, todoAdds, todoChoices } from './state.ts'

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
              : `${todo.until <= ctx.now ? 'due since' : 'back'} ${momentWords(todo.until)}`,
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

/** When something comes back, in this machine's own clock: `Mon 4 Jan, 09:00`. */
function momentWords(at: number): string {
  const day = new Date(at)
  const date = day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${date}, ${day.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

/**
 * Every instruction of yours, part by part, and how far each got: working, yours to look
 * at, one of your own, left until later or done — with the one box that is yours. Tab moves the scope from this project to its group to
 * everything; typing narrows; space ticks.
 */
export function todos(panel: TodosPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const view = ctx.todos ?? { items: [], now: ctx.now, over: null, reading: true, leftOut: 0 }
  const { width, rows: tall } = panelSize(ctx, { max: 110 })
  const inner = width - 2 - BAR
  const make = () => new Row(inner, skin, ctx.pointer)
  const leftOut = todosLeftOutSaid(view.leftOut)
  const choices = todoChoices(view.items, panel)
  const lines: Line[] = []
  let chosen: { from: number; to: number } | null = null
  let part: TodoPart | null = null
  choices.forEach((one, at) => {
    const its = todoPart(one, view.now)
    if (its !== part) {
      part = its
      const label = TODO_PARTS.find((each) => each.id === its)?.label ?? its
      const many = choices.filter((each) => todoPart(each, view.now) === its).length
      lines.push(
        make().space().text(label, skin.label).space().text(String(many), skin.hint).build(),
      )
    }
    if (at === panel.index) chosen = { from: lines.length, to: lines.length + 1 }
    lines.push(...item(one, at, panel, inner, ctx))
  })
  if (todoAdds(panel)) {
    const at = choices.length
    if (panel.index >= at) chosen = { from: lines.length, to: lines.length }
    const add = make()
      .marker(panel.index >= at)
      .space()
      .text(cap(`+ Add “${printable(panel.query.trim())}” to your list`, inner - 4), skin.hint, {
        kind: 'control',
        id: 'add',
      })
      .build()
    lines.push({ ...add, text: rowLook(add.text, skin, { on: panel.index >= at, pointed: false }) })
  }
  if (choices.length === 0 && !todoAdds(panel)) {
    const none = view.reading
      ? 'Reading what was asked…'
      : view.items.length === 0
        ? leftOut !== ''
          ? 'Nothing else asked for here.'
          : 'Nothing asked for here yet.'
        : panel.open
          ? 'Everything here is confirmed.'
          : 'No item like that.'
    lines.push(make().space().text(none, skin.hint).build())
  }
  const open = view.items.filter(todoOpen).length
  const on = choices[panel.index]
  const keys = panel.busy
    ? 'Saving…'
    : on && todoKept(on).length > 0
      ? 'enter ticks · ctrl+b brings its work back · tab scope'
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
        blank(inner),
      ],
      body: {
        lines,
        width: inner,
        scroll: panel.scroll,
        chosen: panel.following ? chosen : null,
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
          .text(`${keys} · ${open} open`, skin.hint)
          .right((r) =>
            r
              .check(panel.open, 'Open only', { kind: 'control', id: 'open' })
              .space(2)
              .button('Close', { kind: 'control', id: 'close' })
              .space(),
          )
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  const over = view.over ? ` · ${printable(view.over)}` : ''
  return box(`To-do${over}`, drawn.rows, width, skin, { corner: 'esc' })
}
