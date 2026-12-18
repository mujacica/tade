import { ENOUGH, printable } from '@tade/core/pure'
import type { JudgeReplayFact } from '@tade/extensions-core'
import type { Skin } from '../../skin.ts'
import { blank, type Row } from '../../ui.ts'
import { cap, padTo } from '../cells.ts'
import type { Line } from '../frame.ts'

// The Judge tab's second table: candidate judges asked Jev's questions again
// (`jev_replay`), each counted against the recorded answers and against the
// verdicts people wrote. Counts, and a rate only from `ENOUGH`, because a judge
// is never graded by a judge and a rate over two is a fact nobody has. A
// version is what the judge's service said it was, so it is drawn as text
// (`printable`), never as whatever it carried.

const GAP = 2

/** The judges asked again, newest first, under the judge's own record. */
export function judgesAskedAgain(
  judges: readonly JudgeReplayFact[],
  at: { row: () => Row; skin: Skin; rows: Line[]; inner: number },
): void {
  const { row, skin, rows, inner } = at
  rows.push(blank(inner))
  rows.push(row().space().text('Judges asked again', skin.you).build())
  rows.push(
    row()
      .space()
      .text(padTo('JUDGE', 26), skin.label)
      .space(GAP)
      .text(padTo('AGREED', 14), skin.label)
      .space(GAP)
      .text(padTo('CONFIRMED CAUGHT', 18), skin.label)
      .space(GAP)
      .text(padTo('DISMISSED RAISED', 18), skin.label)
      .space(GAP)
      .text('COST', skin.label)
      .build(),
  )
  for (const one of judges) {
    const s = one.score
    const used = 1 + 26 + GAP + 14 + GAP + 18 + GAP + 18 + GAP
    rows.push(
      row()
        .space()
        .text(padTo(cap(printable(`${one.judge} · ${one.version}`), 26), 26))
        .space(GAP)
        .text(padTo(counted(s.agreed, s.asked), 14))
        .space(GAP)
        .text(
          padTo(counted(s.confirmed.caught, s.confirmed.of), 18),
          s.confirmed.of === 0 ? skin.hint : undefined,
        )
        .space(GAP)
        .text(
          padTo(counted(s.dismissed.raisedAgain, s.dismissed.of), 18),
          s.dismissed.of === 0 ? skin.hint : undefined,
        )
        .space(GAP)
        .text(cap(`$${one.costUsd.toFixed(2)}`, Math.max(0, inner - used)), skin.hint)
        .build(),
    )
    rows.push(
      row()
        .space(3)
        .text(
          cap(
            printable(
              `beside ${one.against.join(', ') || 'readings nobody versioned'} · ${s.read} read${s.couldNot > 0 ? `, ${s.couldNot} could not be` : ''}`,
            ),
            inner - 4,
          ),
          skin.hint,
        )
        .build(),
    )
  }
}

/** `3/4`, and the rate after it only from `ENOUGH`. */
function counted(n: number, of: number): string {
  if (of === 0) return '—'
  return of < ENOUGH ? `${n}/${of}` : `${n}/${of} ${Math.round((100 * n) / of)}%`
}
