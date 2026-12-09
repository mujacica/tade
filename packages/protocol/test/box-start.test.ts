import { expect, it } from 'vitest'
import { BoxStart, NO_TRACE_TAKEN } from '../src/node.ts'

// A start may carry the server's trace, and need not: a server that times
// nothing sends none, and a node from before the field refuses one — which
// the server reads off the refusal (`NO_TRACE_TAKEN`) and starts it again
// without. What it carries is the shape of Sentry's headers, and nothing else.

const START = { box: 'b-1', task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' }
const TRACE = `${'a'.repeat(32)}-${'b'.repeat(16)}-1`

it('takes a start with the server’s trace, and one without', () => {
  expect(BoxStart.safeParse(START).success).toBe(true)
  expect(
    BoxStart.parse({ ...START, trace: { trace: TRACE, baggage: 'sentry-a=b' } }).trace,
  ).toEqual({ trace: TRACE, baggage: 'sentry-a=b' })
})

it('refuses a trace of any other shape, or with anything else in it', () => {
  for (const trace of [
    { trace: '../../etc' },
    { trace: TRACE, baggage: 'x'.repeat(8_193) },
    { trace: TRACE, task: 'shop/fix' },
    TRACE,
  ])
    expect(BoxStart.safeParse({ ...START, trace }).success).toBe(false)
})

it('knows a node from before the field by its refusing that key, and nothing else', () => {
  const older = BoxStart.omit({ trace: true })
  const refused = older.safeParse({ ...START, trace: { trace: TRACE } })
  expect(refused.success).toBe(false)
  const said = `that is not a start: ${refused.error?.issues[0]?.message}`
  expect(NO_TRACE_TAKEN.test(said)).toBe(true)
  const both = older.safeParse({ ...START, trace: { trace: TRACE }, colour: 'red' })
  expect(NO_TRACE_TAKEN.test(`that is not a start: ${both.error?.issues[0]?.message}`)).toBe(true)
  // Anything else a node refuses is the start failing, as it always was.
  const other = BoxStart.safeParse({ ...START, route: 'carrier-pigeon' })
  expect(NO_TRACE_TAKEN.test(`that is not a start: ${other.error?.issues[0]?.message}`)).toBe(false)
  expect(NO_TRACE_TAKEN.test('this node holds no key for the anthropic route')).toBe(false)
})
