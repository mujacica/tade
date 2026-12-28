import { type FolderReport, lettable, reportSaid } from '@tade/core/pure'
import { Row } from '../../ui.ts'
import { cap, wrapTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import type { Line } from '../frame.ts'

// What a linked project's agents reached for outside it (`@tade/core`'s `folder-reports.ts`),
// under its Other folders row on Settings › Projects, as the web's project page lists them: a row
// each, Allow writing its path into the project's allowed folders, and Block — while it is only
// reported — turning blocking on. Both are the settings wire's (`reached-allow:`, `reached-block:`),
// through the one write every row goes through.

/** The row whose value says whether they are blocked, and under which these are drawn. */
export const isOtherFolders = (path: string): string | null =>
  /^projects\.([a-z0-9][a-z0-9-]*)\.other_folders$/.exec(path)?.[1] ?? null

export function reachedLines(
  reports: readonly FolderReport[] | 'unavailable',
  project: string,
  blocking: boolean,
  ctx: PanelContext,
  width: number,
): Line[] {
  const { skin } = ctx
  const row = (indent: number) => new Row(width, skin, ctx.pointer).space(indent)
  const top = row(1).text('Reached outside', skin.label)
  if (reports !== 'unavailable' && reports.length > 0 && !blocking)
    top.right((r) =>
      r.button('Block', { kind: 'control', id: `reached-block:${project}:` }, 'danger').space(),
    )
  const out: Line[] = [top.build()]
  if (reports === 'unavailable')
    return [
      ...out,
      row(3).text('What its agents reached for could not be read now.', skin.hint).build(),
    ]
  if (reports.length === 0)
    return [...out, row(3).text('Nothing, since its links were made.', skin.hint).build()]
  for (const one of reports) {
    const allow = lettable(one)
    const room = Math.max(8, width - (allow ? 14 : 6))
    const said = row(3).text(cap(reportSaid(one), room), one.blocked ? skin.hint : skin.waiting)
    if (allow)
      said.right((r) =>
        r.button('Allow', { kind: 'control', id: `reached-allow:${project}:${one.path}` }).space(),
      )
    out.push(said.build())
    for (const part of wrapTo(one.path, width - 6, 2))
      out.push(row(5).text(part, skin.hint).build())
  }
  return out
}
