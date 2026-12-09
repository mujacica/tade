import type { Carried } from './port.ts'

// A trace as it crosses a process: read out of what arrived, never trusted as
// it arrived. A webhook's headers, a node's frame and a box's environment are
// all somebody else's text, so what goes on to the SDK is a `sentry-trace`
// value of exactly the shape it has and a `baggage` of a bounded size — and
// anything else is no trace at all, which only means the work starts its own.
// Pure.

/** `<trace id>-<span id>`, and whether it was sampled where it began. */
const SENTRY_TRACE = /^[0-9a-f]{32}-[0-9a-f]{16}(-[01])?$/
/** What the W3C says a baggage header may be, and no more. */
const BAGGAGE_MAX = 8_192

/** What a carried trace is, from what arrived — a header pair, a frame's field — or null. */
export function carriedOf(from: unknown): Carried | null {
  if (!from || typeof from !== 'object') return null
  const said = from as Record<string, unknown>
  const trace = said.trace ?? said['sentry-trace']
  if (typeof trace !== 'string' || !SENTRY_TRACE.test(trace.trim())) return null
  const baggage = said.baggage
  return {
    trace: trace.trim(),
    ...(typeof baggage === 'string' && baggage.length > 0 && baggage.length <= BAGGAGE_MAX
      ? { baggage }
      : {}),
  }
}

/** The headers a carried trace goes on in: what a request leaving Tade is given. */
export function carriedHeaders(carried: Carried | null): Record<string, string> {
  if (!carried) return {}
  return {
    'sentry-trace': carried.trace,
    ...(carried.baggage ? { baggage: carried.baggage } : {}),
  }
}
