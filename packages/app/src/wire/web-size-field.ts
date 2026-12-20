import type { TaskSize } from '@tade/core'
import { askOf, type PlainPage } from '@tade/web'
import { type StartSizeChoice, sizeLabel } from '../start-size.ts'
import type { Wiring } from './context.ts'
import { taskStartSizes } from './start-size.ts'

export function sizeField(choices: readonly StartSizeChoice[], current: TaskSize = 'medium') {
  return askOf('size', 'Size', {
    kind: 'pick',
    value: current,
    options: choices.map(({ size, model }) => ({
      value: size,
      words: `${sizeLabel(size)} · ${model}`,
      note: '',
    })),
  })
}

/** Only read the task files on this page, not every proposal the journal holds. */
export async function withProposalSizes(wire: Wiring, page: PlainPage): Promise<PlainPage> {
  for (const part of page.parts) {
    await Promise.all(
      part.rows.map(async (row) => {
        const start = row.presses.find(
          (one) => one.verb === 'proposal' && one.typed.decision === 'start',
        )
        if (!start) return
        const { choices, current } = await taskStartSizes(wire, row.key)
        start.asks.unshift(sizeField(choices, current))
      }),
    )
  }
  return page
}
