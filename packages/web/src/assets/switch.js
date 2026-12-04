// Whether somebody is in the middle of writing, asked before the page reloads.

/** Whether somebody has typed into a box on the page: nothing reloads or leaves under them. */
export function typing() {
  return [...document.querySelectorAll('textarea, input')].some(
    (one) => one.value.trim() !== '' && one.offsetParent !== null,
  )
}
