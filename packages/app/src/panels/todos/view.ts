import { ago } from '@tade/core/history'
import { printable, type Todo, todoAskedBy, todoMarks, todoTitle } from '@tade/core/pure'
import { sameTarget } from '../../hits.ts'
import type { Skin } from '../../skin.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize, rowLook, searchRow, tabRow } from '../frame.ts'
import { TODO_SCOPES, type TodosPanel, todoChoices } from './state.ts'

// What the to-do list looks like. What a key does to it is beside this in
// `state.ts`.

/** How a stage is painted: what is still moving, what finished, and what went. */
function tone(item: Todo, skin: Skin): (text: string) => string {
  if (item.stage === 'removed') return skin.hint
  if (item.tested === 'failed') return skin.bad
  if (item.stage === 'working') return skin.busy
  if (item.stage === 'finished') return skin.done
  return skin.waiting
}

/**
 * An item in two rows: the box that is yours to tick and what was asked, with
 * where it stands at the right; under it its task, who asked and when.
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
  const under = new Row(width, skin, ctx.pointer)
    .marker(on)
    .space(3)
    .text(
      cap(
        printable(
          `${todo.task} · asked by ${todoAskedBy(todo)}${Number.isFinite(when) ? ` · ${ago(ctx.now - when)}` : ''}`,
        ),
        width - 5,
      ),
      skin.hint,
    )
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
 * Everything that was asked for, newest first, and how far each got: asked,
 * working, finished or removed, then tested, merged and — the one box that is
 * yours — confirmed. Tab moves the scope from this project to its group to
 * everything; typing narrows; space ticks.
 */
export function todos(panel: TodosPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const view = ctx.todos ?? { items: [], over: null, reading: true }
  const { width, rows: tall } = panelSize(ctx, { max: 110 })
  const inner = width - 2 - BAR
  const make = () => new Row(inner, skin, ctx.pointer)
  const choices = todoChoices(view.items, panel)
  const lines: Line[] = []
  let chosen: { from: number; to: number } | null = null
  choices.forEach((one, at) => {
    if (at === panel.index) chosen = { from: lines.length, to: lines.length + 1 }
    lines.push(...item(one, at, panel, inner, ctx))
  })
  if (choices.length === 0) {
    const none = view.reading
      ? 'Reading what was asked…'
      : view.items.length === 0
        ? 'Nothing asked for here yet.'
        : panel.open
          ? 'Everything here is confirmed.'
          : 'No item like that.'
    lines.push(make().space().text(none, skin.hint).build())
  }
  const open = view.items.filter((one) => one.confirmed === null && one.stage !== 'removed').length
  const keys = panel.busy ? 'Saving…' : 'space ticks · tab scope · shift+tab open only'
  const drawn = column(
    {
      head: [
        ...tabRow(make, skin, 'over', TODO_SCOPES, panel.scope, 'scope', inner),
        searchRow(inner, ctx, {
          text: panel.query,
          says: 'type to narrow',
          caret: true,
          ...(panel.query ? {} : { ghost: 'type to narrow by words, task or stage' }),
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
