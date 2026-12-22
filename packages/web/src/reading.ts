import { AGENT, type AgentIn, activityOf, agentOf, type MomentsIn } from './agent.ts'
import { revise, tick } from './delta.ts'
import { type EvaluationsFor, type EvaluationsOut, evaluationsFor } from './evaluations.ts'
import { type AnsweredPage, answeredBefore } from './inbox-out.ts'
import type { SnapshotInput } from './input.ts'
import { BUDGET, type Budget } from './page.ts'
import type { ActivityOut, AgentOut, ChatPage, Delta, Snapshot } from './protocol.ts'
import { type Cursors, chatBefore } from './snapshot.ts'

// The whole of what the away view may read, declared in one place.
//
// **It is not a port, and that is deliberate.** R1 says a port is an interface
// plus a registry beside a conformance suite, and the reason is that a port has
// implementations somebody chooses between — a driver, a harness, a forge. This
// has exactly one implementation for ever: the window, which is the only
// process that holds `tade.lock`, the pending approvals, the lane liveness and
// `Live`'s held state. A registry would offer a choice nobody has, and a
// conformance suite would describe one implementation to itself. What this is,
// is dependency inversion: `@tade/web` imports neither `@tade/app` nor
// `@tade/workbench` (held by `protocol.test.ts`), so it declares what it
// needs and the window implements it.
//
// It is written in this package's own vocabulary and not the workbench's (R2):
// `snapshot()` and `chat()`, never `collectStatus` or `recall`.
//
// This is the one file in the package that is not pure: `projector` holds the last projection and the revision, which is
// state, and the pure half of what it does is `revise` in `delta.ts`.
//
// **Phase 1 ships only the reading half, and there is no mutation method to
// call.** That is a stronger guarantee than a flag that disables one: a
// `WebActing` that does not exist cannot be reached by a bug, a stolen session
// or a route somebody added in a hurry. Whoever adds one adds a type, and that
// is the conversation.

export interface WebReading {
  /**
   * The projection as of the last beat. The revision it is, is on its own
   * freshness (`fresh.rev`), so a snapshot and a delta say it the same way.
   *
   * Never throws: a projection is the one thing the page needs to draw
   * anything at all, and an away view that answers an exception has nothing to
   * say about why.
   */
  snapshot(): Snapshot
  /**
   * The revision the held projection is, **without building one**.
   *
   * Its own accessor because the stream needs it before it knows whether a
   * snapshot is what it is going to send: a reconnection that the delta ring
   * can answer costs no projection at all, and reading the revision off
   * `snapshot().fresh.rev` would build one every time to find that out.
   */
  readonly rev: number
  /**
   * The lines of the conversation with Tade said before the line `before`
   * names, oldest first (`chatBefore`): what a page reads as somebody scrolls
   * up past what the snapshot carries. What the window holds — reading its
   * record further back first is `WebEarlier`'s, which the route asks before
   * this.
   */
  chat(before: string): ChatPage
  /**
   * What was answered past what the snapshot carries, a page at a time
   * (`answeredBefore`): the person's own (`mine`) or Tade's, after `after`.
   * Optional: a reading with no Inbox has nothing more to page.
   */
  answered?(mine: boolean, after: string): AnsweredPage
  /**
   * One agent, for a device that has its page open: what it has been doing,
   * and the last rows of its screen.
   *
   * Its own call rather than a field on the snapshot, and one more: **asking is what
   * makes the window look.** A lane is read on the beat only while some device
   * keeps asking about it (`web-lanes.ts`), so an agent nobody has
   * open costs nothing, and a page that stops asking stops the reading within
   * a beat or two. Synchronous like the rest: the answer is what the window
   * already holds, and the first one for an agent nobody was watching says
   * `not read yet`.
   */
  agent(task: string, seen?: string | null): AgentOut
  /**
   * One agent's moments alone (`activityOf`): `held` where the window read a
   * stretch of them further back than it holds (`WebActivity`), else the
   * newest it holds. **Asking is not looking** here: nothing of its screen or
   * conversation is drawn from this, so the window reads neither for it.
   */
  activity(task: string, held?: MomentsIn | null): ActivityOut
  /**
   * The scorecards and the judge's calibration, as this device may read them.
   *
   * Its own call rather than a field on the snapshot — it moves when work
   * finishes, and nobody needs four tables of it twice a second — and one more: a
   * scorecard is a sum, so it is folded over the projects this device reads
   * rather than filtered afterwards (`evaluations.ts`). Money is behind
   * `spend` and what the judge said behind `findings`.
   */
  evaluations(): EvaluationsOut
}

/**
 * The reading, plus the beat that moves it on.
 *
 * The window calls `beat` on its existing 2-second refresh and sends whatever
 * comes back. Nothing here keeps a timer: a projection nobody is looking at is
 * not built, and the beat belongs to the window because the window is what
 * already has a beat.
 */
export interface Projector extends WebReading {
  /**
   * One beat. Returns what to send, or `null` on a beat where nothing about
   * the projection changed — which is most of them.
   */
  beat(input: SnapshotInput, now: number): Delta | null
  /**
   * The server's own clock moved on and the projection did not.
   *
   * Not a revision: it leaves `rev` where it was and carries the freshness
   * alone. A client that misses one has an older `at` and a correct tree.
   */
  tick(now: number): Delta
}

export interface ProjectorOptions {
  budget?: Budget
  /** Where each collection carries on from, for a client paging one. */
  cursors?: Cursors
  /**
   * What the window holds about one agent, or null for nothing.
   *
   * A function and not a field of the input, because it is asked about one
   * task at the moment a device asks — and because asking is the window's
   * signal to go on looking at that lane, which only the window can act on.
   */
  agent?: (task: string) => AgentIn | null
  /** The scorecards over the projects named, out of what the window already holds. */
  evaluations?: EvaluationsFor
}

/**
 * A projector over an input somebody else gathers.
 *
 * The input arrives on every beat rather than being asked for, so this holds
 * no reference to the window and cannot reach back into it — which is the
 * whole of why the projection is testable without a window.
 */
export function projector(
  first: SnapshotInput,
  now: number,
  opts: ProjectorOptions = {},
): Projector {
  const budget = opts.budget ?? BUDGET
  const cursors = opts.cursors ?? {}
  const made = revise(null, first, now, cursors, budget)
  let held = made.snapshot
  let rev = made.rev
  let input = first

  return {
    get rev() {
      return rev
    },
    snapshot(): Snapshot {
      return held
    },
    chat(before: string): ChatPage {
      return chatBefore(input.talk, before, budget)
    },
    answered(mine: boolean, after: string): AnsweredPage {
      return input.inbox === undefined
        ? { rows: [], more: false }
        : answeredBefore(input.inbox, mine, after, budget)
    },
    agent(task: string, seen: string | null = null): AgentOut {
      return agentOf(input.tasks, task, opts.agent?.(task) ?? null, AGENT, seen)
    },
    activity(task: string, held: MomentsIn | null = null): ActivityOut {
      return activityOf(input.tasks, task, held ?? opts.agent?.(task) ?? null)
    },
    evaluations(): EvaluationsOut {
      return evaluationsFor(opts.evaluations)
    },
    beat(next: SnapshotInput, at: number): Delta | null {
      input = next
      const been = revise(
        held,
        { ...next, lifetime: { ...next.lifetime, rev } },
        at,
        cursors,
        budget,
      )
      if (been.kind === 'unchanged') return null
      held = been.snapshot
      rev = been.rev
      return been.kind === 'changed' ? been.delta : null
    },
    tick(at: number): Delta {
      return tick(held, at)
    },
  }
}
