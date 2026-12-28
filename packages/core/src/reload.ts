import type { Job } from './jobs.ts'

// The words a reload costs, shared by the window's panel and Away.
//
// Terminal lanes and background jobs end with the window: an agent lives in
// its host and opens again where it was. Keep the warning beside the reload
// rule, rather than letting each surface make the cost sound smaller.

/** A running job named in a reload warning. */
export type ReloadJob = Pick<Job, 'id' | 'what' | 'command' | 'agent'>

/** What reloading stops, as a clause naming every job; empty with none running. */
export function reloadingStopsJobs(jobs: readonly ReloadJob[]): string {
  if (jobs.length === 0) return ''
  const named = jobs.map((job) => {
    const what = job.what || job.command || job.agent || job.id
    return what === job.id ? job.id : `${what} (${job.id})`
  })
  return `Reloading stops ${jobs.length} background job${jobs.length === 1 ? '' : 's'}: ${named.join(', ')}`
}

/** How many terminals are open, said as what a close or a reload would close. */
export function terminalsOpen(count: number): string {
  return `${count} terminal${count === 1 ? ' is' : 's are'} open in this window.`
}

/** The warning the window's reload panel gives when terminals would close. */
export const RELOADING_CLOSES = 'Reloading closes them. Agents keep working.'

/** The same warning Away gives before its confirmation tap. */
export function reloadWarning(stops: number): string {
  return stops > 0
    ? `${terminalsOpen(stops)} ${RELOADING_CLOSES}`
    : 'Agents keep working, and the conversation carries on.'
}

/** What Away says after the confirmed press, while the stream reconnects. */
export const RELOADING_AWAY =
  'Reloading… Agents keep working, and this page reconnects by itself when Tade is back.'
