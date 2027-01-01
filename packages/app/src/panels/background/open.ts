import { duration, type JobShown, jobRunSaid, printable, printableLines } from '@tade/core/pure'
import type { JobRead } from '@tade/web'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { wrapWords } from '../../view/text.ts'
import { widthOf } from '../../width.ts'
import { cap } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { BAR, column, type Line, panelSize } from '../frame.ts'
import type { BackgroundPanel } from './state.ts'

// One background job, opened in the middle of the window: what it is for and how
// it stands, its command as it was run, where and since when, and what it prints
// with its newest line kept in view — or what a helper was asked, and the press
// that opens its own thread. What a press does is `state.ts`.

/** As wide as a program's own lines mostly are. */
const WIDEST = 112

/** How many lines of a command stand over its output; `Whole command` shows the rest. */
const COMMAND_LINES = 3

/** A part of what it printed, as it is held: whole lines, and where it is in the whole of it. */
export interface HeldPart {
  from: number
  next: number
  text: string
}

/** The opened job as far as it has been read (`wire/job-open.ts`). */
export interface JobOpenView {
  id: string
  /** Null before the first answer. */
  job: JobRead | null
  parts: readonly HeldPart[]
  /** The line still being written. */
  open: string
  /** Why it could not be read, or null. */
  problem: string | null
}

/** How an ended job is said: `ok · exit 0`, `failed · exit 2`, `stopped · why`. */
export function endedSaid(one: JobShown): string {
  const said = one.ended?.said ?? ''
  if (one.outcome === 'ok' || one.outcome === 'failed') return `${one.outcome} · ${said}`
  // `stopped: why` reads as `stopped · why`.
  return said.replace(/^(stopped|lost): /, '$1 · ')
}

/** A program's line in rows of `room`, every space of it kept and nothing cut. */
function rowsOf(line: string, room: number): string[] {
  if (widthOf(line) <= room) return [line]
  const out: string[] = []
  let row = ''
  let used = 0
  for (const char of line) {
    const wide = widthOf(char)
    if (used + wide > room && row !== '') {
      out.push(row)
      row = ''
      used = 0
    }
    row += char
    used += wide
  }
  out.push(row)
  return out
}

/** Every part's rows, made once for a width: a window draws four times a second. */
const drawnParts = new WeakMap<HeldPart, { inner: number; lines: Line[] }>()

function linesOf(text: string, inner: number): Line[] {
  return printableLines(text.replace(/\n$/, ''))
    .split('\n')
    .flatMap((line) => rowsOf(line, inner - 2))
    .map((line) => ({ text: ` ${line}`, hits: [] }))
}

function partLines(part: HeldPart, inner: number): Line[] {
  if (part.text === '') return []
  const held = drawnParts.get(part)
  if (held?.inner === inner) return held.lines
  const lines = linesOf(part.text, inner)
  drawnParts.set(part, { inner, lines })
  return lines
}

export function backgroundOpened(
  panel: BackgroundPanel,
  shown: JobShown | null,
  ctx: PanelContext,
): Drawn {
  const { skin } = ctx
  const view = ctx.backgroundOpen ?? null
  const job = view?.job ?? null
  const now = ctx.now ?? Date.now()
  const { width, rows: tall } = panelSize(ctx, { max: WIDEST })
  const inner = width - 2 - BAR
  const row = () => new Row(inner, skin, ctx.pointer)
  const plain = (text: string) => text
  const line = (words: string, paint: (text: string) => string = plain): Line =>
    row()
      .space()
      .text(cap(printable(words), inner - 2), paint)
      .build()
  const kind = shown?.kind ?? job?.kind ?? 'command'
  const running = shown?.outcome === 'running'

  const head: Line[] = []
  if (shown) {
    const tone =
      shown.outcome === 'running'
        ? skin.busy
        : shown.outcome === 'ok'
          ? skin.done
          : shown.outcome === 'failed'
            ? skin.bad
            : skin.waiting
    const stands = running ? 'running' : endedSaid(shown)
    head.push(line(`${kind} · ${stands} · ${jobRunSaid(shown, now)}`, tone))
    const when = [
      `started ${ctx.date(shown.at)}`,
      ...(shown.ended ? [`ended ${ctx.date(shown.ended.at)}`] : []),
      ...(shown.limit === null ? [] : [`limit ${duration(shown.limit * 1000)}`]),
    ]
    head.push(line(when.join(' · '), skin.hint))
  }
  if (job?.cwd) head.push(line(`in ${job.cwd}`, skin.hint))
  const command = job?.command
    ? printableLines(job.command)
        .split('\n')
        .flatMap((one) => rowsOf(one, inner - 4))
    : []
  const long = command.length > COMMAND_LINES
  const said = (text: string, at: number) =>
    row()
      .space()
      .text(at === 0 ? '$ ' : '  ', skin.hint)
      .text(text, skin.you)
      .build()
  if (command.length > 0 && !panel.whole) {
    head.push(blank(inner), ...command.slice(0, COMMAND_LINES).map(said))
  }
  if (kind === 'command' && job) {
    const first = view?.parts[0]
    const earlier = !panel.whole && first !== undefined && first.from > 0
    head.push(
      blank(inner),
      row()
        .space()
        .text(panel.whole ? 'COMMAND' : 'OUTPUT', skin.label)
        .right((r) => {
          if (earlier) r.chip('Show earlier', { kind: 'control', id: `earlier:${panel.open}` })
          if (earlier && (long || panel.whole)) r.space()
          if (long || panel.whole)
            r.chip(panel.whole ? 'Output' : 'Whole command', { kind: 'control', id: 'whole' })
          r.space()
        })
        .build(),
    )
  }

  const lines: Line[] = []
  if (view?.problem) lines.push(line(view.problem, skin.bad))
  if (job === null) {
    if (!view?.problem) lines.push(line('Reading…', skin.hint))
  } else if (kind === 'helper') {
    lines.push(blank(inner), row().space().text('ASKED', skin.label).build())
    if (job.asked === null)
      lines.push(line('What it was asked was not kept. It is in its thread.', skin.hint))
    else
      for (const one of wrapWords(printableLines(job.asked), inner - 2))
        lines.push(row().space().text(one).build())
  } else if (panel.whole) {
    lines.push(...command.map(said))
  } else if (job.out?.says === 'gone') {
    lines.push(line('What it printed is no longer kept.', skin.hint))
  } else if (job.out?.says === 'nothing') {
    lines.push(line(running ? 'It has printed nothing yet.' : 'It printed nothing.', skin.hint))
  } else {
    for (const part of view?.parts ?? []) for (const one of partLines(part, inner)) lines.push(one)
    if (view?.open) lines.push(...linesOf(view.open, inner))
  }

  const follows = kind === 'command' && !panel.whole
  const foot = row()
    .space()
    .button('Back', { kind: 'control', id: 'back' })
    .right((r) => {
      if (follows && running && !panel.following)
        r.button('Newest', { kind: 'control', id: 'follow' }).space()
      if (job?.thread)
        r.button('Open its thread', { kind: 'control', id: `thread:${job.thread}` }).space()
      if (running) r.button('Stop', { kind: 'control', id: `stop:${panel.open}` }, 'harm').space()
    })
    .build()
  const drawn = column(
    {
      head,
      body: {
        lines,
        width: inner,
        scroll: panel.scroll,
        chosen:
          panel.following && follows && lines.length > 0
            ? { from: lines.length - 1, to: lines.length - 1 }
            : null,
      },
      foot: [blank(inner), foot],
      rows: tall,
    },
    ctx,
  )
  const title = printable(shown?.what ?? job?.what ?? 'Background job')
  return box(cap(title, width - 10), drawn.rows, width, skin, { corner: 'esc' })
}
