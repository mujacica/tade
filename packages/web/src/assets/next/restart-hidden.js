// Which version of Tade the restart bar was put away for, kept on this device
// under one key: a version number, and nothing about anybody's work
// (`assets.test.ts` holds it). Kept past the page, because a phone reloads a
// page it put in a drawer, and a bar put away should stay away until Tade says
// a newer version is on disk (`own-version.ts`), not until the next reload.

const RESTART_HIDDEN_KEY = 'tade.next.restartHidden'

/**
 * Whether the bar stays put away: the version on disk (`''` for the away
 * view's own code under live reload, which names none) is the one it was put
 * away for. A newer one is said again.
 */
export const restartPutAway = (onDisk, hiddenFor) => onDisk !== null && onDisk === hiddenFor

/** The version the bar was put away for; null where it was not, or the browser keeps nothing. */
export function restartHiddenKept() {
  try {
    const kept = globalThis.localStorage?.getItem(RESTART_HIDDEN_KEY)
    return typeof kept === 'string' ? kept : null
  } catch {
    return null
  }
}

/** Keep that the bar was put away for this version. */
export function keepRestartHidden(version) {
  try {
    globalThis.localStorage?.setItem(RESTART_HIDDEN_KEY, version)
  } catch {
    // A browser that keeps nothing keeps it put away for this page alone.
  }
}
