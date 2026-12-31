import type { EventType } from '@tade/core'

// When a journal line is worth looking at once, rather than on the beat.
//
// What another machine draws of this one is the last look here, told it over
// the link: with a look every two seconds and nothing else, an agent starting,
// finishing a turn or asking was drawn there up to two seconds late before the
// link added its own. So a line that moves how a task stands brings a look
// with it — in a moment, so what comes with the line is in the same look, and
// never two closer together than `LOOK_APART_MS`, however many lines come.
// What an agent says, uses and calls while it works is none of these.

/** Lines after which a task here may stand differently. */
export const LOOKS_AT: ReadonlySet<EventType> = new Set<EventType>([
  'task_created',
  'task_named',
  'task_removed',
  'task_moved',
  'task_taken',
  'task_done',
  // A gate began a look, judged, was passed on, or was settled: the task reads differently.
  'gate_checking',
  'gate_judged',
  'gate_passed',
  'gate_settled',
  'state_change',
  'agent_closed',
  'queue_started',
  'queue_changed',
  'lane_opened',
  'lane_adopted',
  'lane_exited',
  'lane_closed',
  'run_started',
  'run_exited',
  'permission_request',
  'permission_granted',
  'permission_denied',
  'turn_started',
  'turn_done',
  'failed',
])

/** How long after a line the look begins: an agent's `idle` follows its `turn_done` with no line of its own. */
export const LOOK_SOON_MS = 40

/** How far apart two looks brought by lines begin, at least. */
export const LOOK_APART_MS = 400

/** How long to wait before a look: `last` is when the last one brought this way began. */
export function lookIn(now: number, last: number): number {
  return Math.max(LOOK_SOON_MS, last + LOOK_APART_MS - now)
}
