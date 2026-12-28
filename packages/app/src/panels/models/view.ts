import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import { printable } from '@tade/core/pure'
import { sameTarget } from '../../hits.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize, rowLook } from '../frame.ts'
import {
  contextSaid,
  groupOf,
  type ModelChoice,
  type ModelPanel,
  modelChoices,
  priceCells,
  providerName,
} from './state.ts'

// What the model panel looks like. What a key does to it is beside this in
// `state.ts`.

/**
 * The compact columns on the right of a row, each right-aligned in `width`
 * columns (its gap included), in the order they are given up when the panel is
 * narrow: what is read back from the cache first, then how much a model holds,
 * then what it writes. What it reads is the last to go.
 */
const COLUMNS = [
  { id: 'ctx', label: 'context', width: 9 },
  { id: 'in', label: 'in', width: 8 },
  { id: 'out', label: 'out', width: 8 },
  { id: 'cached', label: 'cached', width: 8 },
] as const
type ColumnId = (typeof COLUMNS)[number]['id']
const GIVEN_UP: readonly ColumnId[] = ['cached', 'ctx', 'out', 'in']

/** Columns left clear between the last column and the bar. */
const EDGE = 1

/** The least room a model's id is given before a column on the right is given up for it. */
const ID_LEAST = 22

/**
 * Which right-hand columns fit beside an id that needs `idNeeds` columns, in
 * `room`: all of them where they fit, and else the least important given up
 * one at a time — never a column cut in half.
 */
export function columnsFor(
  room: number,
  idNeeds: number,
  has: { price: boolean; ctx: boolean },
): (typeof COLUMNS)[number][] {
  let kept = COLUMNS.filter((one) => (one.id === 'ctx' ? has.ctx : has.price))
  const used = () => kept.reduce((sum, one) => sum + one.width, 0)
  for (const id of GIVEN_UP) {
    if (room - used() >= Math.min(idNeeds, ID_LEAST)) break
    kept = kept.filter((one) => one.id !== id)
  }
  return kept
}

export function models(panel: ModelPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  // As tall as the window allows: a long list is scrolled, never cut short,
  // and the box keeps its height while typing narrows what is in it.
  const { width, rows: tall } = panelSize(ctx, { max: 120 })
  // The list keeps a column for its bar, so nothing reflows when narrowing
  // leaves fewer models than fit.
  const inner = width - 2 - BAR
  const choices = modelChoices(ctx.models, panel.query)
  const payers = ctx.payers ?? {}
  // A row is the model, then its name in the room the middle has, then compact
  // columns against the right edge. The columns are chosen from the whole
  // catalog, so nothing moves while typing narrows it; where the panel is
  // narrow the least important are given up whole, never cut.
  const lead = 4
  const idOf = (choice: ModelChoice) => printable(choice.id.slice(choice.provider.length + 1))
  const longest = Math.max(0, ...ctx.models.map((model) => visibleWidth(idOf(model))))
  const cols = columnsFor(inner - lead - EDGE, longest, {
    price: ctx.models.some((one) => one.price),
    ctx: ctx.models.some((one) => one.contextWindow),
  })
  const right = cols.reduce((sum, one) => sum + one.width, 0)
  const middle = Math.max(1, inner - lead - right - EDGE)
  const idWidth = Math.min(longest, middle)
  const current = currentPayer(ctx)
  const head: Line[] = [
    new Row(inner, skin)
      .space()
      .field(panel.query, inner - 2, {
        caret: true,
        ...(panel.query ? {} : { ghost: 'type to narrow: opus, kimi, openrouter…' }),
      })
      .build(),
    fitted(
      new Row(inner, skin)
        .space()
        .text(`${ctx.modelTarget} is on `, skin.hint)
        .text(printable(ctx.currentModel ?? 'its default model'), skin.busy)
        .text(current ? ` · ${current}` : '', skin.hint),
      inner,
    ),
    blank(inner),
  ]
  if (cols.length > 0) {
    // What the columns are, over them, and what their money is in the room
    // the middle has.
    const columns = new Row(inner, skin).space(lead)
    const per = cols.some((one) => one.id !== 'ctx') ? '$ per 1M tokens' : ''
    columns.text(visibleWidth(per) <= middle ? per : '', skin.hint)
    columns.space(middle - (visibleWidth(per) <= middle ? visibleWidth(per) : 0))
    for (const col of cols) columns.text(col.label.padStart(col.width), skin.label)
    head.push(columns.build())
  }
  const lines: Line[] = []
  let chosenLine = 0
  let group: string | null = null
  choices.forEach((choice, at) => {
    const payer = choice.link ? null : (payers[choice.provider] ?? null)
    const off = payer?.usable === false || choice.link?.off !== undefined
    if (groupOf(choice) !== group) {
      // Each provider once, with what pays for it: a subscription and whose,
      // or which key — never the key itself. A project's links, by account.
      group = groupOf(choice)
      if (lines.length > 0) lines.push(blank(inner))
      lines.push(
        fitted(
          new Row(inner, skin)
            .space()
            .text(
              printable(choice.link ? group : (payer?.said ?? providerName(choice.provider))),
              off && !choice.link ? skin.waiting : skin.label,
            ),
          inner,
        ),
      )
    }
    const on = at === panel.index
    if (on) chosenLine = lines.length
    const target = { kind: 'control' as const, id: `row:${at}` }
    const pointed = sameTarget(ctx.pointer.hover, target)
    const inUse =
      ctx.currentModel !== null &&
      choice.link?.here !== false &&
      (choice.id === ctx.currentModel || choice.id.endsWith(`/${ctx.currentModel}`))
    const r = new Row(inner, skin)
      .marker(on)
      .space()
      .text(inUse ? '● ' : '  ', skin.done)
    // A model is named by whoever offers it — a provider's own list, read over
    // the network — so its id and its name are drawn as text.
    const id = idOf(choice)
    const shownId = visibleWidth(id) > idWidth ? truncateToWidth(id, idWidth, '…') : id
    r.text(shownId, off ? skin.hint : on || pointed ? skin.you : skin.busy)
    // Its name in what the middle has left, where it says more than the id.
    const nameRoom = middle - visibleWidth(shownId) - 2
    const name = printable(choice.name)
    const said = choice.link ? choice.link.use : name.toLowerCase() === id.toLowerCase() ? '' : name
    if (said && nameRoom >= 8) {
      const cut = visibleWidth(said) > nameRoom ? truncateToWidth(said, nameRoom, '…') : said
      r.space(2)
        .text(cut, skin.hint)
        .space(nameRoom - visibleWidth(cut))
    } else r.space(middle - visibleWidth(shownId))
    const [input, output, cached] = priceCells(choice)
    const tone = input === 'free' ? skin.done : input === 'varies' ? skin.hint : (t: string) => t
    const cell: Record<ColumnId, string> = {
      ctx: contextSaid(choice.contextWindow),
      in: input,
      out: output,
      cached,
    }
    for (const col of cols)
      r.text(cell[col.id].padStart(col.width), col.id === 'ctx' ? skin.hint : tone)
    const built = r.build()
    lines.push({
      text: rowLook(built.text, skin, { on, pointed }),
      hits: [{ row: 0, from: 0, to: inner - 1, target }],
    })
  })
  // Opened on what the harness said last, while it is asked again: said, so a
  // list that changes under you a moment later is one you were told about.
  // Never by the harness's name: there is one, and it is Tade's business.
  const asking = ctx.modelsFrom?.asking ? 'asking what it runs…' : null
  if (choices.length === 0) {
    // Nothing to choose between is three different things: the harness has not
    // answered yet, nothing it runs matches what was typed, or it could not say
    // what it runs at all — and then it is the harness's own sentence, never a
    // fallback to another harness's list.
    const why = asking || ctx.models.length > 0 ? null : (ctx.modelsFrom?.why ?? null)
    const said =
      asking ?? (why ? `${why.charAt(0).toUpperCase()}${why.slice(1)}` : 'No model like that.')
    lines.push(
      new Row(inner, skin)
        .space()
        .text(printable(said), why ? skin.waiting : skin.hint)
        .build(),
    )
  }
  const drawn = column(
    {
      head,
      body: {
        lines,
        width: inner,
        scroll: panel.scroll,
        chosen: panel.following ? { from: chosenLine, to: chosenLine } : null,
      },
      foot: [
        panel.error
          ? new Row(inner, skin)
              .space()
              .text(`▲ ${printable(panel.error)}`, skin.waiting)
              .build()
          : asking && choices.length > 0
            ? new Row(inner, skin).space().text(asking, skin.hint).build()
            : ctx.modelsFrom?.trouble
              ? fitted(
                  new Row(inner, skin)
                    .space()
                    .text(printable(ctx.modelsFrom.trouble), skin.waiting),
                  inner,
                )
              : blank(inner),
        new Row(inner, skin, ctx.pointer)
          .space()
          .text(
            panel.busy
              ? 'Switching…'
              : `↑↓ choose · enter switches · ${choices.length} of ${ctx.models.length}`,
            skin.hint,
          )
          .right((r) => r.button('Cancel', { kind: 'control', id: 'cancel' }).space())
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  return box(`Model for ${ctx.modelTarget}`, drawn.rows, width, skin, { corner: 'esc' })
}

/** A row of words, cut with an ellipsis rather than at the edge where it is wider than the panel. */
function fitted(row: Row, inner: number): Line {
  const built = row.build()
  if (row.used <= inner) return built
  const cut = truncateToWidth(built.text, inner - 1, '…')
  return { ...built, text: cut + ' '.repeat(Math.max(0, inner - visibleWidth(cut))) }
}

/** What pays for the model in use, where it is in the list and something was read for it. */
function currentPayer(ctx: PanelContext): string | null {
  const now = ctx.currentModel
  if (!now) return null
  const model = ctx.models.find((one) => one.id === now || one.id.endsWith(`/${now}`))
  if (model?.link) return printable(model.link.account)
  const payer = model ? ctx.payers?.[model.provider] : undefined
  return payer ? printable(payer.said) : null
}
