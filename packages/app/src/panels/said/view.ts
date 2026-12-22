import { printable } from '@tade/core/pure'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { cap, padTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize } from '../frame.ts'
import type { SaidPanel } from './state.ts'

// One thing an agent said or did, drawn in place: what came before it, it, and what came after,
// each as what it was and its words, the one found marked and what was looked for lit in it.
// What a key does to it is beside this in `state.ts`.

/** Wide enough to read a paragraph, and no wider. */
const WIDEST = 100

/** The column the kind of each event is said in. */
const AS = 9

/** How many lines of one event are drawn: the one found whole, the rest a few. */
const AROUND_LINES = 4

export function saidRead(panel: SaidPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width, rows: tall } = panelSize(ctx, { max: WIDEST })
  const inner = width - 2 - BAR
  const row = () => new Row(inner, skin, ctx.pointer)
  const shown = ctx.saidView ?? null
  const lines: Line[] = []
  let found: { from: number; to: number } | null = null

  if (!shown || shown.events.length === 0) {
    const said = panel.problem ?? (panel.busy ? 'Reading…' : 'It is no longer in its record.')
    lines.push(
      blank(inner),
      row()
        .space()
        .text(printable(said), panel.problem ? skin.bad : skin.hint)
        .build(),
    )
  } else {
    const want = panel.query.toLowerCase()
    const room = Math.max(8, inner - AS - 3)
    for (const [i, event] of shown.events.entries()) {
      const here = i === shown.found
      const all = printable(event.text)
        .split('\n')
        .flatMap((line) => wrapped(line, room))
      const text = here ? all : all.slice(0, AROUND_LINES)
      if (!here && all.length > AROUND_LINES) text.push('…')
      const from = lines.length
      lines.push(blank(inner))
      for (const [at, line] of text.entries()) {
        const r = row()
          .text(here ? '▌' : ' ', skin.signal)
          .text(at === 0 ? padTo(event.as, AS) : ' '.repeat(AS), here ? skin.label : skin.hint)
          .space()
        lit(r, line, want, here ? (t: string) => t : skin.hint, skin.waiting)
        if (at === 0 && event.at) r.right((g) => g.text(event.at ?? '', skin.hint).space())
        lines.push(r.build())
      }
      if (here) found = { from, to: lines.length - 1 }
    }
  }

  const foot = row()
    .space()
    .button('Go to the agent', { kind: 'control', id: 'agent' })
    .right((g) =>
      g
        .text('↑↓ scrolls', skin.hint)
        .space(2)
        .button('Close', { kind: 'control', id: 'close' })
        .space(),
    )
    .build()
  const drawn = column(
    {
      body: {
        lines,
        width: inner,
        scroll: panel.scroll,
        chosen: panel.following ? found : null,
      },
      foot: [blank(inner), foot],
      rows: tall,
    },
    ctx,
  )
  const title = shown ? `${shown.agent}  ${shown.project}` : panel.task
  return box(cap(printable(title), width - 10), drawn.rows, width, skin, { corner: 'esc' })
}

/** A line cut into rows of `room`, at spaces where it can be: never cut short. */
function wrapped(line: string, room: number): string[] {
  if (line.length <= room) return [line]
  const out: string[] = []
  let rest = line
  while (rest.length > room) {
    const space = rest.lastIndexOf(' ', room)
    const at = space > room / 2 ? space : room
    out.push(rest.slice(0, at))
    rest = rest.slice(at).replace(/^ /, '')
  }
  if (rest) out.push(rest)
  return out
}

/** A line with what was looked for lit wherever it is said in it. */
function lit(
  r: Row,
  line: string,
  want: string,
  plain: (text: string) => string,
  mark: (text: string) => string,
): void {
  if (!want) return void r.text(line, plain)
  const lower = line.toLowerCase()
  let at = 0
  for (;;) {
    const found = lower.indexOf(want, at)
    if (found < 0) break
    r.text(line.slice(at, found), plain).text(line.slice(found, found + want.length), mark)
    at = found + want.length
  }
  r.text(line.slice(at), plain)
}
