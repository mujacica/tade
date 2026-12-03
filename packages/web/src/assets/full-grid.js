// Which links in a terminal's rows the Desk lets somebody follow.

/**
 * A link a tap may open: `http`, `https` and `mailto` only. A row is text an
 * agent wrote, and a `javascript:` link in it is one nobody meant to follow.
 */
export function safeLink(url) {
  if (typeof url !== 'string' || url.length > 2048) return null
  return /^(https?:|mailto:)/i.test(url) ? url : null
}
