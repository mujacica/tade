import { renameSync as moveSync } from 'node:fs'
import { rename as move } from 'node:fs/promises'

// The one rename. A file written beside another and renamed over it is how Tade
// writes anything whole, and Windows refuses that for as long as somebody else has
// either file open: an antivirus reading what was just written, a reader that has not
// let go. It is over in milliseconds, so there it is tried again for about a second.
// Everywhere else a refusal is final and this is Node's own rename
// (`test/one-rename.test.ts` holds every package to it).

/** What Windows answers while somebody holds the file; a folder nobody may write answers so too. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY'])
const WAITS_MS = [10, 20, 40, 80, 160, 320, 500]
/** Shorter where the wait stops the whole process, the window's drawing included. */
const WAITS_SYNC_MS = [5, 10, 20, 40, 80]

/** The machine and its rename: this one's, unless a test says another. */
export interface RenamedOn<T> {
  platform?: NodeJS.Platform
  move?: (from: string, to: string) => T
}

const heldStill = (err: unknown, platform: NodeJS.Platform): boolean =>
  platform === 'win32' && HELD.has((err as NodeJS.ErrnoException).code ?? '')

export async function rename(
  from: string,
  to: string,
  on: RenamedOn<Promise<void>> = {},
): Promise<void> {
  const { platform = process.platform, move: moved = move } = on
  for (const wait of WAITS_MS) {
    try {
      return await moved(from, to)
    } catch (err) {
      if (!heldStill(err, platform)) throw err
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
  return moved(from, to)
}

export function renameSync(from: string, to: string, on: RenamedOn<void> = {}): void {
  const { platform = process.platform, move: moved = moveSync } = on
  for (const wait of WAITS_SYNC_MS) {
    try {
      moved(from, to)
      return
    } catch (err) {
      if (!heldStill(err, platform)) throw err
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
  }
  moved(from, to)
}
