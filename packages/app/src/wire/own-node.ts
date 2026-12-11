import { access, constants } from 'node:fs/promises'

// Whether the Node this Tade runs on is still on disk.
//
// `brew upgrade node` deletes the version folder `process.execPath` is in, and
// the process carries on from memory as though nothing happened. Everything it
// starts afterwards that names that file fails — a child spawned with
// `process.execPath`, a Claude Code agent's hooks written before
// `lastingNode` (`core/src/lasting-node.ts`) — and the window said nothing,
// so a reload of Tade was found to be the way out only after the breakage.
//
// So on the beat, **at most every 30 s**, one asynchronous `access` asks
// whether the file is still there. Once it is gone a reload is owed: the
// strip's chip turns into the reload, `tade_updates` says why in
// `reloadOwed`, and the orchestrator is told once. A gone Node never comes
// back to this process, so it is looked at no more.

/** How often the file is looked at, at most. */
export const LOOK_EVERY_MS = 30_000

/** What the file system answers for a path that is no Node to run any more. */
const GONE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'])

/** The Node this Tade started on, once it is gone. */
export interface GoneNode {
  /** Its version, as `process.version` said it: `v26.14.0`. */
  version: string
  /** The file it started from. */
  path: string
}

/** Why a gone Node owes a reload, in the words the chip's reason, `tade_updates` and the orchestrator share. */
export function nodeGoneSays(gone: GoneNode): string {
  return `The Node this Tade started on (${gone.version}, ${gone.path}) is no longer on disk: it was upgraded or removed under it. This window runs on it until it reloads, and anything it starts that names that file fails.`
}

export class OwnNode {
  private readonly path: string
  private readonly version: string
  private gone = false
  private lookedAt = Number.NEGATIVE_INFINITY
  private looking: Promise<void> | null = null

  constructor(path: string = process.execPath, version: string = process.version) {
    this.path = path
    this.version = version
  }

  /**
   * On the beat: look again where 30 s have passed since the last look,
   * nothing else is looking, and the file has not gone yet. Synchronous and
   * never awaited — the beat is on the thread that draws. `replaced` is called
   * once, the first time the file is found gone.
   *
   * A failure other than the file not being there rejects, and is an unawaited
   * promise `watchProcess` reports rather than a look that went quiet; the next
   * beat looks again.
   */
  beat(now: number, replaced: (gone: GoneNode) => void): void {
    if (this.gone || this.looking !== null) return
    if (now - this.lookedAt < LOOK_EVERY_MS) return
    this.lookedAt = now
    this.looking = there(this.path)
      .then((still) => {
        if (still || this.gone) return
        this.gone = true
        replaced({ version: this.version, path: this.path })
      })
      .finally(() => {
        this.looking = null
      })
  }

  /** The look going now, for a test to wait on. */
  settled(): Promise<void> {
    return this.looking ?? Promise.resolve()
  }

  /** The Node this Tade started on, once it is found gone; null while it is there. */
  replaced(): GoneNode | null {
    return this.gone ? { version: this.version, path: this.path } : null
  }
}

/** Whether the file is there to run; any failure but its not being one throws. */
async function there(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch (err) {
    if (GONE.has((err as NodeJS.ErrnoException).code ?? '')) return false
    throw err
  }
}
