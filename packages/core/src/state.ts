import { inLaneReason } from './in-lane.ts'
import type { AgentSignal, BackgroundWork, GitSnapshot, TaskState, TestSignal } from './model.ts'

// The state machine. A pure function of probe results: no I/O, no clock reads
// (`now` is passed in), no async. This is the thing that changes most often,
// so it is exhaustively table-tested in core/test/state.test.ts.

export interface ProbeBundle {
  now: number
  parked: boolean
  /**
   * `null` when the worktree is missing — or, where `unread` says why, when
   * git could not look and nothing ever could before.
   */
  git: GitSnapshot | null
  /**
   * Why git could not read a worktree whose folder is there (failed, or ran
   * out of time). `git` is then the last look that could, or null; never a
   * worktree that is missing, which is the only thing a null `git` may fail on.
   */
  unread?: string
  agents: AgentSignal[]
  tests: TestSignal
  /**
   * The work is in a checkout other agents share, so its changes and commits
   * are not this task's alone: they say nothing about where this task is.
   */
  shared?: boolean
  /**
   * Why its agent's model calls are refused for want of a credential, as its
   * reason (`refusedFrom`, `refusedReason`): it can do nothing until somebody
   * mends it, however busy its lane looks, so it is blocked.
   */
  refused?: string
  /**
   * Why its agent cannot get on though its lane looks fine (`LivenessProbe.stuck`): Tade stopped it
   * at a cap, or its saved conversation cannot be resumed. It does nothing until somebody acts, so
   * it is blocked, with the cap or the error as the reason.
   */
  stuck?: string
  /**
   * The disk sweep took its worktree once it was done and merged, its branch
   * kept (`TaskFile.swept`): no worktree is then what finished looks like,
   * never one gone missing.
   */
  swept?: boolean
}

export interface Derived {
  state: TaskState
  /** One short human-readable clause explaining why. */
  reason: string
  /** Working, but no output for longer than `stallMs`. */
  stalled: boolean
}

export const Thresholds = {
  /** An adopted session with activity this recent counts as live. */
  activeWindowMs: 5 * 60_000,
  /** A running turn with no output for this long is flagged stalled. */
  stallMs: 30 * 60_000,
  /** This many consecutive failures forces `failed`. */
  maxFailures: 3,
} as const

export function isLive(a: AgentSignal, now: number): boolean {
  if (a.alive !== null) return a.alive
  return a.lastActivityAt !== null && now - a.lastActivityAt <= Thresholds.activeWindowMs
}

function minutes(ms: number): string {
  const m = Math.floor(ms / 60_000)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

function mostRecent(agents: AgentSignal[]): AgentSignal | undefined {
  return [...agents].sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]
}

/**
 * Why a task is `blocked` when nothing is wrong: its agent finished its turn
 * and is waiting to be told something. Every other `blocked` is waiting on a
 * decision — an approval, failing tests, work left uncommitted.
 */
export const IDLE_REASON = 'agent idle, waiting for input'

/** How the reason begins where a plan's rate limit ended the turn: Tade has it carry on by itself. */
export const LIMITED_REASON = 'turn failed at its plan’s rate limit'

/** Whether that is all there is to it, with nothing uncommitted left to look at. */
export const onlyLimited = (reason: string | null | undefined): boolean =>
  reason?.startsWith(LIMITED_REASON) === true && !reason.endsWith(' uncommitted files')

/** A task whose worktree the disk sweep took, done and merged, its branch kept. */
export const SWEPT_REASON = 'merged; worktree cleaned up'

/** A task whose worktree git says is gone: there is nowhere left to open its agent. */
export const WORKTREE_MISSING = 'worktree missing'

/**
 * Why a task is `failed` when nothing went wrong: somebody stopped its agent before it had changed
 * anything. Drawn as stopped (`markOf`), and no surface calls it trouble.
 */
export const STOPPED_REASON = 'stopped before it changed anything'

/** What each kind of work an agent left running is, as the reason it is still working. */
const WAITING_ON: Record<BackgroundWork['kind'], string> = {
  command: 'waiting on its background command',
  watch: 'waiting on its background watch',
  helper: 'waiting on its helper agent',
  call: 'waiting on its backgrounded tool call',
  wakeup: 'waiting for its scheduled wakeup',
}

/**
 * Why an agent between turns is still working: work of its own it left
 * running, which wakes it when it ends — never a person it waits on. Work past
 * its `until` is over whether or not anything said so. Null for none.
 */
function backgroundReason(a: AgentSignal, now: number): string | null {
  const running = (a.background ?? []).filter((w) => w.until === null || w.until > now)
  const [only] = running
  if (!only) return null
  return running.length === 1
    ? WAITING_ON[only.kind]
    : `waiting on ${running.length} background tasks`
}

/** What each kind of `tade_wait` is, as the reason it is still working. */
const WAITS_ON: Record<NonNullable<AgentSignal['waiting']>['for'], string> = {
  ci: 'waiting on CI',
  review: 'waiting on its review',
  task: 'waiting on another task',
  time: 'waiting',
}

/**
 * Why an agent between turns that called `tade_wait` is still working: Tade
 * wakes it when what it waits for happens or its time comes, so it is not
 * waiting on you. The time is UTC, as the agent was told it (`wait.ts`), and
 * read off the wait rather than a clock. Null for none, or one past its time.
 */
function waitReason(a: AgentSignal, now: number): string | null {
  const wait = a.waiting
  if (!wait || wait.until <= now) return null
  const at = new Date(wait.until).toISOString().slice(11, 16)
  return wait.for === 'time'
    ? `waiting until ${at} UTC`
    : `${WAITS_ON[wait.for]}, until ${at} UTC at the latest`
}

const d = (state: TaskState, reason: string, stalled = false): Derived => ({
  state,
  reason,
  stalled,
})

/**
 * A live agent held on a person: Tade's own approvals first, then what one has
 * up in its own lane — a question asked of you, or its harness's yes/no, which
 * wants permission (`inLaneReason`) — though its turn is still running.
 */
function waitingOnYou(live: AgentSignal[]): Derived | null {
  const pending = live.flatMap((a) => a.pendingPermissions)
  if (pending.length > 0) {
    const more = pending.length > 1 ? ` (+${pending.length - 1} more)` : ''
    return d('blocked', `wants approval: ${pending[0]}${more}`)
  }
  const up = live.find((a) => a.upInLane)?.upInLane
  return up ? d('blocked', inLaneReason(up)) : null
}

export function deriveState(b: ProbeBundle): Derived {
  if (b.shared) return deriveShared(b)
  const { git, now } = b

  // Terminal states first: nothing below can override a merge.
  if (git?.pr?.state === 'merged') return d('merged', 'review merged')
  if (git?.mergedIntoBase) return d('merged', `branch merged into ${git.baseRef ?? 'base'}`)
  if (git === null && b.swept) return d('merged', SWEPT_REASON)

  if (b.parked) return d('parked', 'parked by you')
  if (b.refused) return d('blocked', b.refused)
  if (b.stuck) return d('blocked', b.stuck)

  // A look that could not see is not a worktree that is gone: with nothing
  // git said to go on, the task is where its agent is, as a shared one is.
  if (git === null) {
    return b.unread === undefined
      ? d('failed', WORKTREE_MISSING)
      : byAgents(b, 'agent stopped; git could not look')
  }

  const live = b.agents.filter((a) => isLive(a, now))
  const dirty = git.dirty.length
  const ahead = git.ahead ?? 0
  const hasCleanWork = ahead > 0 && dirty === 0

  const waiting = waitingOnYou(live)
  if (waiting) return waiting

  const looping = b.agents.find((a) => a.consecutiveFailures >= Thresholds.maxFailures)
  if (looping) return d('failed', `${looping.consecutiveFailures} consecutive failures`)

  const primary = mostRecent(live)
  if (primary) {
    if (primary.turn !== 'idle') {
      const silent = primary.lastActivityAt === null ? 0 : now - primary.lastActivityAt
      if (silent > Thresholds.stallMs) return d('working', `no output for ${minutes(silent)}`, true)
      return d('working', dirty > 0 ? `${dirty} files touched` : 'agent running')
    }
    // Its turn ended with work of its own still running, which wakes it again.
    const away = backgroundReason(primary, now) ?? waitReason(primary, now)
    if (away) return d('working', away)
    // The agent's turn ended: it is waiting on a human either way.
    if (b.tests === 'fail') return d('blocked', 'turn ended with failing tests')
    if (hasCleanWork) return d('review', reviewReason(ahead, b.tests))
    const left = `${dirty} uncommitted files`
    if (primary.turnWhy)
      return d('blocked', dirty > 0 ? `${primary.turnWhy}, with ${left}` : primary.turnWhy)
    if (dirty > 0) return d('blocked', `turn ended with ${left}`)
    return d('blocked', IDLE_REASON)
  }

  const dead = mostRecent(b.agents)
  if (dead) {
    if (hasCleanWork && b.tests !== 'fail') return d('review', reviewReason(ahead, b.tests))
    // Stopped on purpose with its commits in the base: what it left beside them is not trouble. A
    // crash there is, since those files may be the next piece of work.
    if (dead.stopped && git.landed)
      return d('merged', `merged, with ${dirty} uncommitted files left`)
    // Stopped on purpose with nothing to show for it: over, and nobody's to look at (`markOf`).
    // Only where git could count: what could not be compared may be work.
    if (dead.stopped && dirty === 0 && git.ahead === 0) return d('failed', STOPPED_REASON)
    if (dead.exitCode !== null && dead.exitCode !== 0) {
      return d('failed', `agent exited with code ${dead.exitCode}`)
    }
    if (dirty > 0) return d('failed', `agent gone, ${dirty} uncommitted files left`)
    if (dead.source === 'lane') return d('failed', 'agent exited without committing')
    // An old adopted session with nothing to show: treat like a fresh task.
  }

  if (hasCleanWork && b.tests !== 'fail') return d('review', reviewReason(ahead, b.tests))
  if (dirty > 0) return d('working', `${dirty} uncommitted files, no agent attached`)
  return d('queued', 'no agent has started')
}

/**
 * A task in a shared checkout is where its agent is: the files and commits
 * there are everyone's, so none of them can say it is finished or stuck.
 */
function deriveShared(b: ProbeBundle): Derived {
  if (b.parked) return d('parked', 'parked by you')
  if (b.refused) return d('blocked', b.refused)
  if (b.stuck) return d('blocked', b.stuck)
  // Only a checkout that is not there. One git could not read — LFS filtering
  // a thousand files past the budget — said this of every task in vrolta on
  // 2026-10-21, and held everything queued behind them.
  if (b.git === null && b.unread === undefined) return d('failed', 'checkout missing')
  return byAgents(b, 'agent stopped: its work is in the checkout')
}

/** Where a task is by its agents alone, never its files: `stopped` is what a stopped agent is. */
function byAgents(b: ProbeBundle, stopped: string): Derived {
  const live = b.agents.filter((a) => isLive(a, b.now))
  const waiting = waitingOnYou(live)
  if (waiting) return waiting
  const looping = b.agents.find((a) => a.consecutiveFailures >= Thresholds.maxFailures)
  if (looping) return d('failed', `${looping.consecutiveFailures} consecutive failures`)
  const primary = mostRecent(live)
  if (primary) {
    if (primary.turn !== 'idle') {
      const silent = primary.lastActivityAt === null ? 0 : b.now - primary.lastActivityAt
      if (silent > Thresholds.stallMs) return d('working', `no output for ${minutes(silent)}`, true)
      return d('working', 'agent running')
    }
    const away = backgroundReason(primary, b.now) ?? waitReason(primary, b.now)
    if (away) return d('working', away)
    if (b.tests === 'fail') return d('blocked', 'turn ended with failing tests')
    return d('blocked', primary.turnWhy ?? IDLE_REASON)
  }
  const dead = mostRecent(b.agents)
  // One stopped on purpose exits with whatever its stop gave it.
  if (dead && !dead.stopped && dead.exitCode !== null && dead.exitCode !== 0) {
    return d('failed', `agent exited with code ${dead.exitCode}`)
  }
  if (dead) return d('review', stopped)
  return d('queued', 'no agent has started')
}

function reviewReason(ahead: number, tests: TestSignal): string {
  const commits = `${ahead} commit${ahead === 1 ? '' : 's'} ahead`
  return tests === 'pass' ? `${commits}, tests green` : `${commits}, tests unverified`
}
