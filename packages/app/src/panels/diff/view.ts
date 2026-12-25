import { printable } from '@tade/core/pure'
import type { DiffLine } from '../../diff.ts'
import { fileText } from '../../highlight.ts'
import { shift } from '../../hits.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { TAB } from '../../viewer.ts'
import { COMMENTED, commentBar, sendSays, toLabel } from '../comment.ts'
import type { PanelContext } from '../context.ts'
import { changesIn } from '../file/inline.ts'
import { BAR, column, type Line, panelSize } from '../frame.ts'
import { ONE_SIDE, type SideRow, sidesOf, TWO_SIDES, twoSides } from './sides.ts'
import { changeAt, type DiffPanel, keptOn } from './state.ts'

// How the patch reader looks: git's answer for one file, the line the keyboard
// is on marked down the side, a dot beside every line a comment is kept on,
// where each change is marked on the bar, and under it the comment box or what
// the marked line's comment says. What a key does is beside this in `state.ts`.

/**
 * How big the patch reader is: as wide as is worth reading, as tall as the
 * window — and twice as wide where the terminal is wide enough for what was
 * there to stand beside what is (`sides.ts`).
 */
const sizeFor = (width: number) => (twoSides(width) ? TWO_SIDES : ONE_SIDE)

/** Its foot: what the marked line says, then the buttons and the keys. */
const FOOT = 2

/**
 * Rows of git's answer the patch reader shows at once. Exported because the
 * keys need the same number, to put a change a few lines down the view.
 */
export function diffBody(width: number, height: number): number {
  return Math.max(1, panelSize({ width, height }, sizeFor(width)).rows - FOOT)
}

export function diff(panel: DiffPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const two = twoSides(ctx.width)
  const { width, rows: tall } = panelSize(ctx, sizeFor(ctx.width))
  // The diff keeps a column for its bar: it is the one panel where how far
  // through a file you are is most of what you want to know.
  const inner = width - 2 - BAR
  const row = () => new Row(inner, skin, ctx.pointer)
  const path = panel.files[panel.file] ?? ''
  const name = panel.task.split('/').at(-1) ?? panel.task
  const rows: Line[] = []
  const parsed = ctx.diff
  const here = ctx.comments?.here ?? []

  if (!parsed) {
    rows.push(row().space().text('reading the diff…', skin.hint).build())
  } else if (parsed.binary) {
    rows.push(row().space().text('Binary — no lines to show.', skin.hint).build())
  } else if (parsed.lines.length === 0) {
    rows.push(row().space().text('No differences from its base.', skin.hint).build())
  } else {
    const numberWidth = String(
      Math.max(...parsed.lines.map((line) => line.new ?? line.old ?? 0)),
    ).length
    // A changed file's lines are its author's, an agent's as often as not:
    // drawn as text, a tab as wide as the viewer draws one.
    const said = (text: string) => fileText(text).replaceAll('\t', TAB)
    const lines = parsed.lines
    // One of git's lines as a half of a row, or as all of it: the mark column
    // (where the keyboard is, else whether a comment is kept here — the same
    // column, so lighting one moves nothing), its number, its sign and its words.
    const lineOn = (r: Row, line: DiffLine, at: number) => {
      const on = panel.at === at
      const number = String((line.kind === 'remove' ? line.old : line.new) ?? '').padStart(
        numberWidth,
      )
      const mark = on ? '▶' : keptOn(line, here) ? COMMENTED : ' '
      r.text(mark, on || mark === COMMENTED ? skin.signal : skin.hint)
        .text(number, skin.hint)
        .space()
      const sign = line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '
      const tone =
        line.kind === 'add' ? skin.done : line.kind === 'remove' ? skin.bad : (t: string) => t
      return r.text(`${sign}${said(line.text)}`, tone)
    }
    // The whole of a line is something to press: it is where a comment goes.
    const pressed = (at: number, from: number, to: number) => ({
      row: 0,
      from,
      to,
      target: { kind: 'control' as const, id: `line:${at}` },
    })
    const heading = (line: DiffLine) => row().space().text(said(line.text), skin.hint).build()
    if (!two) {
      lines.forEach((line, at) => {
        if (line.kind === 'hunk') {
          rows.push(heading(line))
          return
        }
        const built = lineOn(row().space(), line, at).build()
        rows.push({
          text: panel.at === at ? skin.selected(built.text) : built.text,
          hits: [...built.hits, pressed(at, 0, inner - 1)],
        })
      })
    } else {
      // Side by side: what was there on the left, what is on the right.
      const half = Math.floor((inner - 2) / 2)
      const rest = inner - 2 - half
      const side = (at: number | null, room: number) => {
        const line = at === null ? undefined : lines[at]
        const r = new Row(room, skin, ctx.pointer)
        return at === null || !line ? r.build() : lineOn(r, line, at).build()
      }
      for (const one of sidesOf(lines, true).rows as SideRow[]) {
        if ('whole' in one) {
          const line = lines[one.whole]
          if (line) rows.push(heading(line))
          continue
        }
        const left = side(one.old, half)
        const right = side(one.new, rest)
        const text = ` ${left.text}${skin.chrome('│')}${right.text}`
        const on = panel.at !== null && (panel.at === one.old || panel.at === one.new)
        rows.push({
          text: on ? skin.selected(text) : text,
          hits: [
            ...shift(left.hits, 0, 1),
            ...shift(right.hits, 0, half + 2),
            ...(one.old === null ? [] : [pressed(one.old, 0, half)]),
            ...(one.new === null ? [] : [pressed(one.new, half + 2, inner - 1)]),
          ],
        })
      }
    }
  }
  const drafted = ctx.comments?.total ?? 0
  const kept = keptOn(panel.at === null ? undefined : parsed?.lines[panel.at], here)
  // Every change in the file: what the bar marks and `n` and `p` go through.
  const changes = changesIn(parsed && !parsed.binary ? parsed.lines : null)
  // Which change the keyboard is on, at the end of the row the marked line's
  // comment is said on — and that `n` or `p` went round an end to get there, in
  // the colour a panel says things in, because the press did something other
  // than the one before it did.
  const among = parsed ? changeAt(panel, parsed.lines) : null
  // Where the line the keyboard is on and every change are among the rows
  // drawn: git's own lines one under the other, and fewer rows side by side.
  const placed = sidesOf(parsed && !parsed.binary ? parsed.lines : [], two)
  const rowAt = panel.at === null ? null : (placed.rowOf[panel.at] ?? panel.at)
  const rowMarks = two
    ? changes.map((one) => ({
        ...one,
        from: placed.rowOf[one.from] ?? one.from,
        to: (placed.rowOf[one.to - 1] ?? one.to - 1) + 1,
      }))
    : changes
  const position = (r: Row) =>
    among
      ? r.right((on) =>
          on
            .text(
              `change ${among.index + 1} of ${among.count}${among.wrapped ? ', wrapped' : ''}`,
              among.wrapped ? skin.waiting : skin.hint,
            )
            .space(),
        )
      : r
  const said = panel.composing
    ? commentBar(panel.composing, `On line ${panel.composing.line}`, inner, ctx)
    : kept
      ? position(
          row()
            .space()
            .text(`${COMMENTED} to ${toLabel(kept.to, ctx.commentTo ?? [])}: `, skin.signal)
            .text(kept.words.replaceAll('\n', ' ⏎ '), skin.you),
        ).build()
      : among
        ? position(row()).build()
        : blank(inner)
  // The keys in whatever room the buttons and the file stepper leave: which
  // line you are on and that `c` writes on it are what this row says first.
  const stepper = ` ${panel.file + 1}/${panel.files.length} `
  const buttons =
    1 +
    (drafted > 0 ? sendSays(drafted, ctx.comments?.reopens).length + 5 : 0) +
    'Open in editor'.length +
    5 +
    'Ask the agent about this'.length +
    4
  const room = inner - buttons - (panel.files.length > 1 ? stepper.length + 4 : 0) - 2
  const keys = (changes.length > 0 ? STEPS : KEYS).find((one) => one.length <= room) ?? ''
  const drawn = column(
    {
      body: {
        lines: rows,
        width: inner,
        scroll: panel.scroll,
        chosen: panel.following && rowAt !== null ? { from: rowAt, to: rowAt } : null,
        marks: rowMarks,
      },
      foot: [
        said,
        sendFirst(row().space(), drafted, ctx.comments?.reopens)
          .button('Open in editor', { kind: 'control', id: 'editor' })
          .space()
          .button('Ask the agent about this', { kind: 'control', id: 'ask' })
          .right((r) => {
            if (panel.files.length > 1) {
              r.text('‹', skin.signal, { kind: 'control', id: 'prev-file' })
                .text(stepper, skin.hint)
                .text('›', skin.signal, { kind: 'control', id: 'next-file' })
                .space(2)
            }
            if (keys) r.text(keys, skin.hint).space()
          })
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  const counts =
    parsed && !parsed.binary
      ? `${skin.done(`+${parsed.added}`)} ${skin.bad(`−${parsed.removed}`)} `
      : ''
  return box(`${printable(path)} · ${name}`, drawn.rows, width, skin, { corner: `${counts}esc` })
}

/** What the foot says of the keys, longest first: the first that fits is drawn. */
const KEYS = ['↑↓ line · c comment · ←→ file', '↑↓ line · c comment', 'c comment']

/**
 * The same where there are changes to go through: `n` and `p` give way only
 * to `c`, because nothing else on the screen says them.
 */
const STEPS = [
  '↑↓ line · n/p change · c comment · ←→ file',
  '↑↓ line · n/p change · c comment',
  'n/p change · c comment',
  'c comment',
]

/**
 * Send, where there is something to send, and first on the row: it is what
 * the comments are waiting for. Not drawn with nothing kept, because a button
 * with nothing to act on is a button somebody presses to find out.
 */
function sendFirst(row: Row, drafted: number, reopens?: boolean): Row {
  if (drafted === 0) return row
  return row.button(sendSays(drafted, reopens), { kind: 'control', id: 'send' }, 'go').space()
}
