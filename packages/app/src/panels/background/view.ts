import { type JobShown, jobRunSaid, printable } from '@tade/core/pure'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize } from '../frame.ts'
import type { BackgroundPanel } from './state.ts'

// The orchestrator's background jobs, in the middle of the window: minimal, a
// job a few lines. Running first — what it is for, then `command · 6m of 30m`
// and a Stop on the right, then the last line it printed, quiet — and under
// RECENTLY ENDED those that ended in the last hour with how, in the tone of
// it. What a key does is `state.ts`; the list is `@tade/core`'s `jobsShown`.

const WIDTH = 78

/** How an ended job is said, and its tone: `ok · exit 0`, `failed · exit 2`, `stopped · why`. */
function endedSaid(one: JobShown): string {
  const said = one.ended?.said ?? ''
  if (one.outcome === 'ok' || one.outcome === 'failed') return `${one.outcome} · ${said}`
  // `stopped: why` reads as `stopped · why`.
  return said.replace(/^(stopped|lost): /, '$1 · ')
}

export function background(panel: BackgroundPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const jobs = ctx.backgroundShown ?? []
  const now = ctx.now ?? Date.now()
  const running = jobs.filter((one) => one.outcome === 'running')
  const ended = jobs.filter((one) => one.outcome !== 'running')
  const { width, rows: tall } = panelSize(ctx, { max: WIDTH, needs: 4 + jobs.length * 3 })
  const inner = width - 2 - BAR
  const row = () => new Row(inner, skin, ctx.pointer)
  const lines: Line[] = []
  const say = (words: string, paint: (text: string) => string = (text) => text) =>
    lines.push(
      row()
        .space()
        .text(cap(printable(words), inner - 3), paint)
        .build(),
    )

  if (running.length === 0) {
    lines.push(blank(inner))
    say('Nothing is running in the background.', skin.hint)
  }
  for (const one of running) {
    lines.push(blank(inner))
    const stop = { kind: 'control' as const, id: `stop:${one.id}` }
    lines.push(
      row()
        .space()
        .text(cap(printable(one.what), inner - 12), skin.you)
        .right((r) => r.button('Stop', stop, 'harm').space())
        .build(),
    )
    say(`${one.kind} · ${jobRunSaid(one, now)}`, skin.busy)
    if (one.last !== '') say(`› ${one.last}`, skin.hint)
  }
  if (ended.length > 0) {
    lines.push(blank(inner))
    lines.push(row().space().text('RECENTLY ENDED', skin.label).build())
    for (const one of ended) {
      const tone =
        one.outcome === 'ok' ? skin.done : one.outcome === 'failed' ? skin.bad : skin.waiting
      lines.push(
        row()
          .space()
          .text(cap(printable(one.what), inner - 20))
          .right((r) => r.text(jobRunSaid(one, now), skin.hint).space())
          .build(),
      )
      say(`${one.kind} · ${endedSaid(one)}`, tone)
      if (one.last !== '') say(`› ${one.last}`, skin.hint)
    }
  }
  lines.push(blank(inner))
  const drawn = column(
    { body: { lines, width: inner, scroll: panel.scroll, chosen: null }, rows: tall },
    ctx,
  )
  const title =
    running.length > 0 ? `In the background · ${running.length} running` : 'In the background'
  return box(title, drawn.rows, width, skin, { corner: 'esc' })
}
