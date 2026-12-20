// The words a reload costs, shared by the window's panel and Away.
//
// Only terminals end with the window: an agent lives in its host and opens
// again where it was. Keep the warning beside the reload rule, rather than
// letting each surface make the cost sound smaller.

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
