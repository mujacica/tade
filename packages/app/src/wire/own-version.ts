import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Whether the version of Tade on disk is still the one this Tade started as:
// what the away view's restart bar says (`shell-bars.js`), and nothing else.
//
// **A version, never a commit.** The bar used to follow `own-code.ts`, which
// is owed a reload by any commit under a package's `src/` — and agents commit
// to Tade's own checkout many times an hour, so a window run from it had the
// bar up all the time and the bar stopped meaning anything. What is worth a
// restart pressed from a phone is a new Tade: the root manifest's `version`,
// which a release moves and an install (`npm i -g tade-sh`, `tade update`)
// writes. The same three levels up in both layouts (`cli/src/version.ts`),
// so an installed Tade is watched as well as one run from its checkout.
//
// On the beat, **at most once a minute**, one stat of one small file, and a
// read only where the stat says it moved since the last read that could say
// a version — a quiet machine reads nothing of a file that did not change
// (`quiet-machine.test.ts`). Each new
// version is told once, with the version, so a page that put the bar away for
// one is shown it again for the next and never for the same one twice. A
// manifest that cannot be read — gone or half written while an install
// replaces it — says nothing this time and is read again on the next look.

/** How often the manifest is read, at most. */
export const LOOK_EVERY_MS = 60_000

/** The root manifest of the Tade this module is part of. */
export function ownManifest(url: string = import.meta.url): string {
  // packages/app/src/wire/own-version.ts → the root's package.json.
  return fileURLToPath(new URL('../../../../package.json', url))
}

export class OwnVersion {
  private readonly path: string
  private started: string | null = null
  private told: string | null = null
  private lookedAt = Number.NEGATIVE_INFINITY
  private looking: Promise<void> | null = null
  /** The stat of the manifest when a version was last read out of it. */
  private seen: string | null = null

  constructor(path: string = ownManifest()) {
    this.path = path
  }

  /** Note the version Tade starts as. One that cannot be read is never looked at again. */
  async begin(): Promise<void> {
    if (this.started !== null) return
    const read = await versionIn(this.path, null)
    // Nothing seen yet, so it is always read.
    if (read === 'unchanged') return
    this.started = read.version
    this.told = this.started
    this.seen = read.version === null ? null : read.stat
  }

  /**
   * On the beat: read again where a minute has passed since the last look and
   * nothing else is reading. Synchronous and never awaited — the beat is on
   * the thread that draws. `bumped` is called once for each version on disk
   * that differs from the one started as and from the last one told.
   *
   * What could reject is `bumped`, or a read that failed for a reason other
   * than the file not being whole: an unawaited promise `watchProcess`
   * reports rather than a look that went quiet. The next beat looks again.
   */
  beat(now: number, bumped: (version: string) => void): void {
    if (this.started === null || this.looking !== null) return
    if (now - this.lookedAt < LOOK_EVERY_MS) return
    this.lookedAt = now
    this.looking = versionIn(this.path, this.seen)
      .then((read) => {
        if (read === 'unchanged') return
        // Only a stat a version was read under is kept: a half-written file
        // is read again on the next look, whatever its stat says.
        this.seen = read.version === null ? null : read.stat
        const version = read.version
        if (version === null || version === this.told || version === this.started) return
        this.told = version
        bumped(version)
      })
      .finally(() => {
        this.looking = null
      })
  }

  /** The look going now, for a test to wait on. */
  settled(): Promise<void> {
    return this.looking ?? Promise.resolve()
  }

  /** The version Tade started as, once read. */
  startedAs(): string | null {
    return this.started
  }

  /** The newer version on disk, once there is one; null while it is the one started as. */
  newer(): string | null {
    return this.told === this.started ? null : this.told
  }
}

/** What a stat says of a file, as one string: any of it moving is the file moving. */
const statOf = (s: { ino: number; size: number; mtimeMs: number; ctimeMs: number }) =>
  `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`

/**
 * The manifest's `version`, with the stat it was read under; `unchanged`
 * without a read where the stat is still `seen`. The version is null where the
 * file is not there or not whole. Any other failure throws.
 */
async function versionIn(
  path: string,
  seen: string | null,
): Promise<'unchanged' | { version: string | null; stat: string | null }> {
  let text: string
  let at: string
  try {
    at = statOf(await stat(path))
    if (at === seen) return 'unchanged'
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: null, stat: null }
    throw err
  }
  try {
    const version = (JSON.parse(text) as { version?: unknown }).version
    return { version: typeof version === 'string' && version !== '' ? version : null, stat: at }
  } catch (err) {
    // Half written while an install replaces it: read again next time.
    if (err instanceof SyntaxError) return { version: null, stat: at }
    throw err
  }
}
