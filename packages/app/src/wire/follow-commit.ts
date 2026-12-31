import { git } from '@tade/status'
import { CODE } from './own-code.ts'

// A `tade serve` run from its repository reloads onto the commit checked out
// there (`surfaces.window.reload_on_commit`).
//
// **A commit, never a saved file.** `own-code.ts` says a reload is owed for an
// uncommitted edit too; reloading at each would start Tade on whatever half of
// a change was saved. And only a commit that changes code the running Tade
// holds (`CODE`): one of docs or tests is the same Tade started again.
//
// **It waits rather than takes.** HEAD must stand still for `SETTLED_MS`, as a
// rebase moves it once a commit. A turn of an orchestrator's ends first. And
// where a reload would close a terminal or stop a background job, it says so
// and waits: ending those is a press on a number somebody was shown
// (`web-restart.ts`), and here nobody pressed.
//
// **A commit that will not start costs nothing**: `ready` is asked while this
// Tade goes on, what it said is said once, and the same commit is tried again
// only after `AGAIN_MS`, since what failed may have been the network.

/** How often HEAD is looked at, and how long a moved one must stand still. */
export const LOOK_EVERY_MS = 60_000
export const SETTLED_MS = 10_000
/** How long until a commit that would not start is tried again. */
export const AGAIN_MS = 10 * 60_000

/** What whoever started this Tade does to start the next (`AppOptions.followCommits`). */
export interface Following {
  /** Install and load the new code while this one goes on; throws why it would not start. */
  ready(): Promise<void>
  /** End this Tade and start the next. */
  go(): Promise<void>
}

export interface FollowDeps extends Following {
  root: string
  /** The commit this Tade started on, once noted. */
  startedOn(): string | null
  on(): boolean
  busy(): boolean
  /** What a reload would stop, as a sentence; empty for nothing. */
  cost(): string
  say(text: string): void
  trouble(err: unknown): void
}

export class FollowCommit {
  private readonly deps: FollowDeps
  private lookAt = Number.NEGATIVE_INFINITY
  /** Where HEAD was at the last look, and the commit to reload onto once it stood still. */
  private seen: string | null = null
  private target: string | null = null
  private readied: string | null = null
  private failed: { commit: string; at: number } | null = null
  /** The commit whose waiting, and whose failure, was said. */
  private waitSaid: string | null = null
  private failSaid: string | null = null
  /** Asked to end: there is nothing left to do but be replaced. */
  private going = false
  private working: Promise<void> | null = null

  constructor(deps: FollowDeps) {
    this.deps = deps
  }

  /** On the beat: one step at a time, never awaited. */
  beat(now: number): void {
    if (this.going || this.working !== null || !this.deps.on()) return
    const start = this.deps.startedOn()
    if (start === null) return
    const step = now >= this.lookAt ? this.look(start, now) : this.act(now)
    if (step === null) return
    this.working = step
      .catch((err: unknown) => this.deps.trouble(err))
      .finally(() => {
        this.working = null
      })
  }

  /** The step going now, for a test to wait on. */
  settled(): Promise<void> {
    return this.working ?? Promise.resolve()
  }

  private async look(start: string, now: number): Promise<void> {
    this.lookAt = now + LOOK_EVERY_MS
    const { root } = this.deps
    const read = await git(root, ['rev-parse', '--verify', 'HEAD'])
    // Git that could not say is not a commit that did not move: what was known stands.
    if (!read.ok) return
    const head = read.stdout.trim()
    if (head === this.target) return
    const still = head === this.seen
    this.seen = head
    this.target = null
    if (head === start) return
    if (!still) {
      this.lookAt = now + SETTLED_MS
      return
    }
    const diff = await git(root, ['diff', '--name-only', start, head, '--', ...CODE])
    if (diff.ok && diff.stdout.trim() !== '') this.target = head
  }

  private act(now: number): Promise<void> | null {
    const commit = this.target
    if (commit === null) return null
    if (this.failed?.commit === commit && now < this.failed.at + AGAIN_MS) return null
    if (this.deps.busy()) return null
    const short = commit.slice(0, 9)
    const cost = this.deps.cost()
    if (cost !== '') {
      if (this.waitSaid !== commit)
        this.deps.say(
          `Tade's checkout moved to ${short}. ${cost}, so it reloads once nothing would stop, or when you reload it.`,
        )
      this.waitSaid = commit
      return null
    }
    if (this.readied === commit) {
      this.deps.say(`Tade's checkout moved to ${short}: reloading onto it.`)
      this.going = true
      return this.deps.go().catch((err: unknown) => {
        this.going = false
        this.failed = { commit, at: now }
        throw err
      })
    }
    return this.deps.ready().then(
      // Gone on with at the next beat, which asks again whether a turn has begun.
      () => {
        this.readied = commit
      },
      (err: unknown) => {
        this.failed = { commit, at: now }
        if (this.failSaid === commit) return
        this.failSaid = commit
        const why = err instanceof Error ? err.message : String(err)
        this.deps.trouble(new Error(`Tade did not reload onto ${short}: ${why}`))
      },
    )
  }
}
