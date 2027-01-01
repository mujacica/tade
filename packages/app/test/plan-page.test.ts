import { describe, expect, it } from 'vitest'
import { planIn, stepsOf } from '../../web/src/assets/next/plan-picture.js'
import { waitsIn } from '../../web/src/assets/next/queue-tree.js'
import { NOW } from '../../web/test/fixtures.ts'
import { chainOf, planOf } from '../src/model.ts'
import { layoutPlan } from '../src/plan-graph.ts'
import { both, CASES } from './plan-rows.ts'

// The window's plan and the away view's page, given the same rows: the same tasks, in the same
// steps, for the same waits. The page alone draws a box for another project's task, and nothing
// else may differ.

const sorted = (list: readonly string[]) => [...list].sort()
const stepped = (columns: string[][], known: ReadonlySet<string>) =>
  columns.map((column) => sorted(column.filter((id) => known.has(id))))
const drawn = (waits: readonly { from: string; to: string; why: string }[], known: Set<string>) =>
  sorted(
    waits
      .filter((one) => known.has(one.from) && known.has(one.to))
      .map((one) => `${one.from} > ${one.to}: ${one.why}`),
  )

describe('the window’s plan and the page’s', () => {
  it.each(CASES)('are one plan: %s', (_, rows) => {
    const { state, page } = both(rows)
    const window = planOf(state)
    const plan = planIn(page, 'app', NOW)
    const ids = window.tasks.map((pane) => pane.task)
    const known = new Set(ids)
    expect(sorted(plan.boxes.map((box) => box.id))).toEqual(sorted(ids))
    expect(drawn(plan.waits, known)).toEqual(drawn(window.waits, known))
    const everyStep = new Set(rows.map((_row, i) => i))
    expect(
      stepped(
        stepsOf(plan, everyStep).steps.map((slots) => slots.map((slot) => slot.id)),
        known,
      ),
    ).toEqual(stepped(layoutPlan(ids, window.waits).columns, known))
    // `plan` is offered by the same rule.
    expect(waitsIn(page, 'app').length > 0).toBe(window.waits.length > 0)
  })

  it('is one chain on a task’s own page too', () => {
    const { state, page } = both(CASES[1]?.[1] ?? [])
    const window = chainOf(state, 'app/c')
    const chain = planIn(page, 'app', NOW, 'app/c')
    expect(sorted(chain.boxes.map((box) => box.id))).toEqual(
      sorted(window.tasks.map((pane) => pane.task)),
    )
    expect(chain.waits).toHaveLength(window.waits.length)
  })

  it('differ by another project’s box alone', () => {
    const { state, page } = both([['after', false, ['api/paging']]])
    expect(planOf(state).tasks.map((pane) => pane.task)).toEqual(['app/after'])
    expect(planIn(page, 'app', NOW).boxes.map((box) => box.id)).toEqual(['app/after', 'api/paging'])
  })
})
