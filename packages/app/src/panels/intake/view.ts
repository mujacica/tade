import { visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import { printable, printableLines } from '@tade/core/pure'
import type { Skin } from '../../skin.ts'
import type { Row } from '../../ui.ts'
import { wrapWords } from '../../view/text.ts'
import { cap, padTo } from '../cells.ts'
import type { Line } from '../frame.ts'

// What a page about a request is drawn from: the request's own words quoted,
// what approving it would start, and a group's heading.
//
// Only another machine's request is drawn here now (`there.ts`): this machine
// takes no work from outside, so the page that approved one here is gone, and
// these are the parts the read-only page for a request there still draws.

/**
 * The request's own lines, wrapped to the room there is — worked out once per
 * body and width rather than four times a second.
 *
 * A page is drawn every frame while it is open, and a request is as long as
 * whoever wrote it made it: re-wrapping a few thousand lines on every frame is
 * the shape of slowness the window is held away from, and the fix is the one
 * the transcript and the file viewer already use — cache what is formatted,
 * never cap what is drawn.
 */
let wrapped: { body: string; width: number; lines: readonly string[] } | null = null

export function quoted(body: string, width: number): readonly string[] {
  if (wrapped && wrapped.body === body && wrapped.width === width) return wrapped.lines
  const lines = printableLines(body)
    .replace(/\s+$/, '')
    .split('\n')
    .flatMap((text) => (text === '' ? [''] : wrapWords(text, width)))
  wrapped = { body, width, lines }
  return lines
}

/**
 * What approving a request would start, as another machine worked it out and
 * sent it (`WouldThere`).
 */
export interface WouldShown {
  starts: readonly {
    task: string
    workspace: string
    done: string
    produces: string | null
    after: readonly { task: string; why: string }[]
    parked: boolean
  }[]
  grant: readonly string[]
  limits: readonly string[]
  problems: readonly string[]
  warnings: readonly string[]
}

/** What approving it would start, as rows: the task, how it is finished, what it waits on. */
export function starts(
  row: () => Row,
  would: WouldShown | null,
  inner: number,
  skin: Skin,
): Line[] {
  if (!would) return []
  const lines: Line[] = []
  if (would.problems.length > 0) {
    for (const problem of would.problems) {
      lines.push(
        ...wrapWords(printable(problem), inner - 4).map((t) =>
          row().space(2).text(t, skin.bad).build(),
        ),
      )
    }
    return lines
  }
  const widest = Math.max(0, ...would.starts.map((one) => visibleWidth(one.task)))
  for (const start of would.starts) {
    const bits = [
      start.workspace,
      `done: ${start.done}`,
      ...(start.produces ? [`produces ${start.produces}`] : []),
      ...(start.parked ? [] : ['already picked up']),
    ]
    lines.push(
      row()
        .space(2)
        .text(padTo(start.task, widest + 2))
        .text(cap(bits.join('  '), Math.max(4, inner - widest - 5)), skin.hint)
        .build(),
    )
    for (const dep of start.after) {
      lines.push(
        row()
          .space(2)
          .text(' '.repeat(widest + 2))
          .text(
            cap(printable(`after ${dep.task} — ${dep.why}`), Math.max(4, inner - widest - 5)),
            skin.hint,
          )
          .build(),
      )
    }
  }
  for (const warning of would.warnings) {
    lines.push(
      ...wrapWords(printable(`warning  ${warning}`), inner - 4).map((t) =>
        row().space(2).text(t, skin.waiting).build(),
      ),
    )
  }
  for (const one of [...would.grant, ...would.limits]) {
    lines.push(
      ...wrapWords(printable(one), inner - 4).map((t) => row().space(2).text(t, skin.hint).build()),
    )
  }
  return lines
}

/** A group's heading: its name, then a rule to the edge. */
export function heading(
  row: () => Row,
  label: string,
  note: string,
  inner: number,
  skin: Skin,
): Line[] {
  const r = row()
    .space()
    .text(cap(label, Math.max(4, inner - 6)), skin.label)
    .space()
  const said = note ? cap(note, Math.max(0, inner - r.used - 4)) : ''
  r.text(
    '─'.repeat(Math.max(1, inner - r.used - visibleWidth(said) - (said ? 2 : 0) - 1)),
    skin.chrome,
  )
  if (said) r.right((g) => g.text(said, skin.hint).space())
  return [r.build()]
}
