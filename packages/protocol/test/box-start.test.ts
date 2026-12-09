import { expect, it } from 'vitest'
import { BoxStart, Launch } from '../src/node.ts'

// The frames that do a box's work — `start` and `launch` — may carry the
// server's trace, a declared optional field, and need not: a server that
// times nothing sends none. What they carry is the shape of Sentry's headers,
// and nothing else.

const START = { box: 'b-1', task: 'shop/fix', person: null, harness: 'pi', route: 'anthropic' }
const LAUNCH = { box: 'b-1', lane: 'shop/fix/agent', cols: 120, rows: 40 }
const TRACE = `${'a'.repeat(32)}-${'b'.repeat(16)}-1`

it('takes a start and a launch with the server’s trace, and each without', () => {
  for (const [schema, body] of [
    [BoxStart, START],
    [Launch, LAUNCH],
  ] as const) {
    expect(schema.safeParse(body).success).toBe(true)
    expect(schema.parse({ ...body, trace: { trace: TRACE, baggage: 'sentry-a=b' } }).trace).toEqual(
      { trace: TRACE, baggage: 'sentry-a=b' },
    )
  }
})

it('refuses a trace of any other shape, or with anything else in it', () => {
  for (const trace of [
    { trace: '../../etc' },
    { trace: TRACE, baggage: 'x'.repeat(8_193) },
    { trace: TRACE, task: 'shop/fix' },
    TRACE,
  ]) {
    expect(BoxStart.safeParse({ ...START, trace }).success).toBe(false)
    expect(Launch.safeParse({ ...LAUNCH, trace }).success).toBe(false)
  }
})
