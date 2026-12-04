// Deleting what the Desk keeps of unsent messages (`next/unsent.js`). Its own
// file, and small, because the pairing page does it too when a pairing is over.

export const UNSENT_KEY = 'tade.next.unsent'

let over = false

/** Whether this page was signed out: whatever it has in the air, it keeps nothing more. */
export const isOver = () => over

/** Delete all of it, and keep nothing more from this page. */
export function forgetUnsent() {
  over = true
  removeUnsent()
}

export function removeUnsent() {
  try {
    globalThis.localStorage?.removeItem(UNSENT_KEY)
  } catch {
    // A browser that keeps nothing kept none of it.
  }
}
