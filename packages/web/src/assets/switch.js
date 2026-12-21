// Whether somebody is in the middle of writing, asked before the page reloads.

/** Whether somebody has typed into a box on the page: nothing reloads or leaves under them. */
export function typing() {
  return [...document.querySelectorAll('textarea, input')].some(
    (one) => one.value.trim() !== '' && one.offsetParent !== null,
  )
}

/**
 * Whether the page may be swapped for a new shell under whoever is looking:
 * nothing typed, no sheet or menu open. A swap is a reload, so anything half
 * done would be lost to it.
 */
export function untouched() {
  return (
    !typing() &&
    document.querySelector('dialog[open], [aria-haspopup][aria-expanded="true"]') === null
  )
}
