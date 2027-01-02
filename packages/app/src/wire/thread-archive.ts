import { type Config, type QuietThread, threadsToArchive } from '@tade/core'
import type { Threads } from './threads.ts'

// Threads that went quiet, archived by themselves (design addendum, Amir 29
// Dec: "Go for it"): on the window's open and hourly after, beside its other
// sweeps (`DiskWatch`), never on a frame.
//
// **What is archived is the core's rule** (`threadsToArchive`): quiet for its
// channel's `archive_after_days`, else every thread's, else 14; never one
// pinned, never one with a question to the person open, never where the days
// are 0. **What it writes is a told line**, `thread_archived` with `auto: true`
// and `by: tade`, through the very door the Archive button goes through
// (`Threads.told`) — so Restore undoes it, the fold brings the thread back the
// moment anything is said in it, and nothing is ever deleted.

/** How often the sweep looks, after the one on open. */
export const ARCHIVE_EVERY_MS = 3_600_000

export interface ThreadArchiveDeps {
  threads: Pick<Threads, 'forArchive' | 'told'>
  config(): Config
  now(): number
  /** Said where a line could not be written: a warning, never silence. */
  trouble(message: string): void
}

export class ThreadArchive {
  private readonly deps: ThreadArchiveDeps
  private sweptAt = Number.NEGATIVE_INFINITY
  private busy = false

  constructor(deps: ThreadArchiveDeps) {
    this.deps = deps
  }

  /**
   * The beat: a sweep where one is due and the threads have been read. Returns at once, and
   * looks in a turn of its own: what waits on every thread was 65 ms of the first beat.
   */
  beat(): void {
    if (this.busy || this.deps.now() - this.sweptAt < ARCHIVE_EVERY_MS) return
    this.busy = true
    setImmediate(() => {
      this.busy = false
      try {
        this.look()
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        this.deps.trouble(`which threads went quiet could not be worked out: ${why}`)
      }
    })
  }

  private look(): void {
    const now = this.deps.now()
    // Not read yet is not swept: the first beat after the fold is, which is the open's.
    const quiet = this.deps.threads.forArchive()
    if (quiet === null) return
    this.sweptAt = now
    this.busy = true
    void this.sweep(now, quiet).finally(() => {
      this.busy = false
    })
  }

  /** One pass: the keys it archived. */
  async sweep(
    now: number,
    quiet: readonly QuietThread[] | null = this.deps.threads.forArchive(),
  ): Promise<string[]> {
    if (quiet === null) return []
    const due = threadsToArchive(this.deps.config(), quiet, now)
    const done: string[] = []
    for (const thread of due) {
      try {
        await this.deps.threads.told('thread_archived', { thread, auto: true }, 'tade')
        done.push(thread)
      } catch (err) {
        this.deps.trouble(
          `${thread} went quiet and was not archived: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    return done
  }
}
