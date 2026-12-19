// The bar about this page's copy, put away on this device under one key: why
// no copy was kept (`untrusted`, `insecure`) and nothing about anybody's work
// (`assets.test.ts`). What it points at is done once or never, so put away it
// stays away for that reason until the reason changes.

const COPY_HIDDEN_KEY = 'tade.next.copyHidden'

/** Why no copy was kept when the bar was put away; null where it was not, or nothing is kept. */
export function copyHiddenKept() {
  try {
    const kept = globalThis.localStorage?.getItem(COPY_HIDDEN_KEY)
    return typeof kept === 'string' ? kept : null
  } catch {
    return null
  }
}

/** Keep that the bar was put away for this reason. */
export function keepCopyHidden(why) {
  try {
    globalThis.localStorage?.setItem(COPY_HIDDEN_KEY, why)
  } catch {
    // A browser that keeps nothing keeps it put away for this page alone.
  }
}

/**
 * This machine's certificate authority's page: the home network's own name and
 * port over plain http (`network-listener.ts`'s `CA_PAGE`), the one page a
 * device that does not trust the https yet opens without a warning.
 */
export function trustPageOf(at) {
  const url = new URL('/ca', at)
  url.protocol = 'http:'
  return url.href
}

/** The bar as the Desk holds it: why it was put away, and its two presses. */
export function copyBarOf(paint) {
  let hidden = copyHiddenKept()
  return {
    hidden: () => hidden,
    trust: () => void globalThis.open(trustPageOf(location.href), '_blank', 'noopener'),
    hideCopy: (why) => {
      hidden = why
      keepCopyHidden(why)
      paint()
    },
  }
}
