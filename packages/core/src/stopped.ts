import type { TadeEvent } from './events.ts'

// Which agents somebody stopped on purpose, out of the journal.
//
// A lane that is gone looks the same whether its agent crashed, was quit or was stopped: its exit
// code is nought or nothing in all three. On 30 Dec 2026 three agents stopped before they had
// changed anything sat in the Inbox as "agent exited without committing", with nothing to do about
// any of them. The journal can tell: a stop ends the run (`run_exited` with `stopped`) and then
// closes its lane (`lane_closed`).
//
// **Both, never one.** A start that failed ends its run as stopped too, and closes no lane; a
// crashed agent whose lane somebody closes afterwards never had its run stopped. Quitting Tade
// closes no lane either, and what it ended is opened again.

/**
 * Why an agent's lane is gone when its agent is not: the lane was a view that ended with the window,
 * and the agent works on in its host. On 22 December a reload wrote "lanes do not outlive Tade" for
 * every agent while all of them were still working there, which read as the reload killing them.
 */
export const HELD_ON = 'gone: only its view, which ended with the window; its agent works on'

/** What `stopStep` reads. */
export const STOPPED_READS = [
  'run_started',
  'lane_opened',
  'lane_adopted',
  'run_exited',
  'lane_closed',
] as const

/** Per task: its run was ended by a stop (`ended`), and its lane closed after that (`stopped`). */
export type Stops = Map<string, 'ended' | 'stopped'>

/** One line taken into which tasks' agents were stopped on purpose. */
export function stopStep(
  stops: Stops,
  event: Pick<TadeEvent, 'type' | 'task' | 'lane' | 'detail'>,
) {
  const task = event.task
  if (!task) return
  const itsLane = event.lane === `${task}/agent`
  if (event.type === 'run_started') stops.delete(task)
  else if (event.type === 'lane_opened' || event.type === 'lane_adopted') {
    if (itsLane) stops.delete(task)
  } else if (event.type === 'run_exited') {
    if (event.detail.stopped === true) stops.set(task, 'ended')
    else stops.delete(task)
  } else if (event.type === 'lane_closed' && itsLane && stops.has(task)) stops.set(task, 'stopped')
}

/** The tasks whose agent was stopped on purpose and has not been started since. */
export function stoppedFrom(events: readonly TadeEvent[]): Set<string> {
  const stops: Stops = new Map()
  for (const event of events) stopStep(stops, event)
  return stoppedIn(stops)
}

/** Of what `stopStep` holds, the tasks whose agent was stopped. */
export function stoppedIn(stops: Stops): Set<string> {
  return new Set([...stops].flatMap(([task, at]) => (at === 'stopped' ? [task] : [])))
}
