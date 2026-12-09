import { describe, expect, it } from 'vitest'
import { carriedHeaders, carriedOf } from '../src/carry.ts'

// What arrives from another process is somebody else's text: a trace of the one
// shape there is, or none.

const TRACE = '0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1'

describe('a carried trace', () => {
  it('is read from a header pair or a frame, in the one shape there is', () => {
    expect(carriedOf({ 'sentry-trace': TRACE, baggage: 'sentry-trace_id=0af7' })).toEqual({
      trace: TRACE,
      baggage: 'sentry-trace_id=0af7',
    })
    expect(carriedOf({ trace: `${TRACE.slice(0, 49)}` })).toEqual({ trace: TRACE.slice(0, 49) })
  })

  it('is nothing in any other shape, and a baggage past its size is dropped', () => {
    for (const odd of [
      null,
      'x',
      { trace: 'x' },
      { trace: `${TRACE}\nInjected: 1` },
      { trace: 7 },
    ]) {
      expect(carriedOf(odd)).toBeNull()
    }
    expect(carriedOf({ trace: TRACE, baggage: 'b'.repeat(9_000) })).toEqual({ trace: TRACE })
  })

  it('goes on in the headers a request leaving Tade is given', () => {
    expect(carriedHeaders({ trace: TRACE, baggage: 'b=1' })).toEqual({
      'sentry-trace': TRACE,
      baggage: 'b=1',
    })
    expect(carriedHeaders(null)).toEqual({})
  })
})
