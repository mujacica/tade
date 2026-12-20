import type { Setting } from '@tade/core'
import { printable } from '@tade/core/pure'
import {
  BUMP_HISTORY_EMPTY,
  BUMP_HISTORY_TITLE,
  BUMP_HISTORY_UNAVAILABLE,
  bumpDetectorName,
  bumpModels,
  bumpTime,
} from '../../bump-history.ts'
import { blank, Row } from '../../ui.ts'
import { wrapTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import type { Line } from '../frame.ts'

export function bumpLines(ctx: PanelContext, width: number, settings: readonly Setting[]): Line[] {
  const { skin, bumpHistory: history } = ctx
  const lines = [new Row(width, skin).space().text(BUMP_HISTORY_TITLE, skin.label).build()]
  const text = (words: string, tone = skin.hint) => {
    for (const piece of wrapTo(printable(words), width - 2, 3)) {
      lines.push(new Row(width, skin).space().text(piece, tone).build())
    }
  }
  if (!history) text('Reading bump history…')
  else if (history === 'unavailable') text(BUMP_HISTORY_UNAVAILABLE)
  else if (history.recent.length === 0) text(BUMP_HISTORY_EMPTY)
  else
    for (const row of history.recent) {
      text(row.task, skin.you)
      text(bumpModels(row))
      text(`${bumpDetectorName(settings, row.detector)} · ${bumpTime(row.at)}`)
      lines.push(blank(width))
    }
  return lines
}
