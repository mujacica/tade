import { describe, expect, it } from 'vitest'
import { InLane, inLaneReason, picksProblem, picksSaid } from '../src/in-lane.ts'

const form = InLane.parse({
  id: 'q1',
  kind: 'question',
  says: 'Which colour? (+1 more)',
  questions: [
    { ask: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue' }] },
    { ask: 'Which toppings?', many: true, options: [{ label: 'Cheese' }, { label: 'Ham' }] },
  ],
  pressable: true,
})

describe('an answer to what is up in a lane', () => {
  it('is one list of picks per question, each an option it has, and none twice', () => {
    expect(picksProblem(form, [[1], [0, 1]])).toBeNull()
    expect(picksProblem(form, [[1]])).toBe('it asks 2 questions, and 1 were answered')
    expect(picksProblem(form, [[], [0]])).toBe('nothing was picked for "Which colour?"')
    expect(picksProblem(form, [[0, 1], [0]])).toBe('only one may be picked for "Which colour?"')
    expect(picksProblem(form, [[0], [1, 1]])).toBe('an option was picked twice')
    expect(picksProblem(form, [[2], [0]])).toBe('"Which colour?" has no option 3')
    expect(picksProblem(form, [[0.5], [0]])).toBe('"Which colour?" has no option 1.5')
  })

  it('is refused, in its harness’s words, for what cannot be pressed', () => {
    const plan = InLane.parse({
      id: 'p1',
      kind: 'plan',
      says: 'a plan to approve',
      pressable: false,
      why: 'a plan is approved at its own screen',
    })
    expect(picksProblem(plan, [])).toBe('a plan is approved at its own screen')
  })

  it('is said as the options picked, one question to a line', () => {
    expect(picksSaid(form, [[1], [0, 1]])).toBe('Blue; Cheese, Ham')
  })

  it('makes a question asked of you, and a yes/no a permission', () => {
    expect(inLaneReason({ kind: 'question', says: 'Which colour?' })).toBe(
      'asks you: Which colour?',
    )
    expect(inLaneReason({ kind: 'permission', says: 'Bash: ls' })).toBe(
      'wants permission: Bash: ls',
    )
  })
})
