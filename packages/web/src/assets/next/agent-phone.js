// Placement shared by the agent pane and its lazy header.

/** Whether the pane is at the phone breakpoint now, including after a rotation. */
export const phoneNow = () => globalThis.matchMedia?.('(max-width: 720px)').matches === true

/**
 * Keep Stop in the composer without rebuilding its press, as Tade's is.
 * `presses` and `list` are in the same order; every other primary act stays in the head.
 */
export function seatStop(acts, seat, list, presses) {
  const inDock = (at) => list[at]?.verb === 'stop'
  acts.replaceChildren(...presses.filter((_, at) => !inDock(at)))
  if (seat === null) return
  const stopped = presses.filter((_, at) => inDock(at))
  seat.replaceChildren(...stopped)
  seat.hidden = stopped.length === 0
}

/** The agent's Newest overlay is placed from the dock's measured height. */
export function dockRoomOn(node) {
  const measure = () => {
    const height = Math.ceil(node.getBoundingClientRect().height)
    if (height > 0 && node.parentNode != null)
      node.parentNode.style.setProperty('--dock-h', `${height}px`)
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(node)
  measure()
}
