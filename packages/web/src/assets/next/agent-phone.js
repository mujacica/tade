// Phone-only placement shared by the agent pane and its lazy header.

/** Whether the pane is at the phone breakpoint now, including after a rotation. */
export const phoneNow = () => globalThis.matchMedia?.('(max-width: 720px)').matches === true

/**
 * Move Stop between the head and the composer without rebuilding its press.
 * `presses` and `list` are in the same order; every other primary act stays put.
 */
export function seatStop(acts, seat, list, presses, phone) {
  const inDock = (at) => phone && list[at]?.verb === 'stop'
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
