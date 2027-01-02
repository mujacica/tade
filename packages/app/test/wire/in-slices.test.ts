import { expect, it } from 'vitest'
import { inSlices, SLICE } from '../../src/wire/in-slices.ts'

it('steps every line once and in order, giving way between slices', async () => {
  const lines = Array.from({ length: SLICE * 2 + 3 }, (_, at) => at)
  const stepped: number[] = []
  const atTurn: number[] = []
  let over = false
  const turn = () => {
    atTurn.push(stepped.length)
    if (!over) setImmediate(turn)
  }
  setImmediate(turn)
  await inSlices(lines, (line) => stepped.push(line))
  over = true
  expect(stepped).toEqual(lines)
  // Somebody else's turn came after each full slice: nothing stepped two in one go.
  expect(atTurn).toContain(SLICE)
  expect(atTurn).toContain(SLICE * 2)
})
