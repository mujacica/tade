import { describe, expect, it } from 'vitest'
import { HOME } from '../src/assets/next/place.js'
import { countsOf, planIn } from '../src/assets/next/plan-picture.js'
import { projectView } from '../src/assets/next/work.js'
import { agent, only, ready, waits } from './desk-plan-world.ts'
import { NOW } from './fixtures.ts'

// A project's page says each thing once: every task that is not over is in its plan, what is over
// is in Finished, and nothing is in both, over rows put through the projection a phone gets.

describe('a project’s page', () => {
  const made = only(
    [ready('first'), waits('second', ['first'])],
    [
      agent('busy'),
      agent('asks', [], { state: 'blocked', mark: 'needs-you' }),
      agent('over', [], { state: 'merged', mark: 'done', lane: 'none' }),
    ],
  )

  it('has every task in its plan or in what is over, and none in both', () => {
    const plan = planIn(made.rows, 'app', NOW, null, true).boxes.map((box) => box.id)
    const over = projectView(made.store, made.rows, 'app', HOME, NOW).over.map((one) => one.key)
    expect([...plan].sort()).toEqual(['app/asks', 'app/busy', 'app/first', 'app/second'])
    expect(over).toContain('app/over')
    expect(plan.filter((id) => over.includes(id))).toEqual([])
  })

  it('counts them in the words their rows use, each once and never a nought', () => {
    const said = (rows: typeof made.rows, all: boolean) =>
      countsOf(planIn(rows, 'app', NOW, null, all)).replaceAll('\u00a0', ' ')
    expect(said(made.rows, true)).toBe('1 needs you · 1 working · 2 queued')
    expect(said(made.rows, false)).toBe('2 queued')
    // Queued work Tade holds is queued, and counted as nothing else.
    const held = only([
      { task: 'app/h', state: { kind: 'held', on: null, because: 'x', changed: null, by: [] } },
    ])
    expect(said(held.rows, true)).toBe('1 queued')
  })

  it('leaves the plan’s own screen to what waits on something', () => {
    expect(planIn(made.rows, 'app', NOW).boxes.map((box) => box.id)).toEqual([
      'app/first',
      'app/second',
    ])
  })
})
