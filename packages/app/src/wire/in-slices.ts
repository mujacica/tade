/** How many lines one turn of the event loop steps of a history already read. */
export const SLICE = 5_000

/**
 * Step every line of a history, a slice a turn of the event loop, so a key
 * typed or a frame due meanwhile waits for one slice and never for a hundred
 * thousand lines. What is heard while it runs is the caller's to hold.
 */
export async function inSlices<T>(lines: readonly T[], step: (line: T) => void): Promise<void> {
  for (let at = 0; at < lines.length; at += SLICE) {
    if (at > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    for (const line of lines.slice(at, at + SLICE)) step(line)
  }
}
