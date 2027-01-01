import type { Wrote } from '@tade/core'
import type { RunId, WorkerSignal } from '@tade/harnesses-core'
import { checksQueueWait, externalProblem } from './bump-detectors.ts'

// What each agent has been doing lately, as the window watched it happen: the
// last tools it ran, how its last turns ended, and which files it wrote.
//
// Kept in memory and nowhere else, like a lane's screen: it is a reading, and
// a stale one is worse than none. The journal holds what was *decided* about a
// tool call; what an agent did inside a turn is the shape of the turn, and
// writing every step of it down would be the log becoming the transcript.

/** One tool call an agent made. */
export interface Doing {
  at: number
  tool: string
  /** What it was about, short and the same every time it is the same call. */
  about: string
  /** Whether it worked; null while it is still running. */
  ok: boolean | null
}

/** How a turn ended, as its harness said. */
export interface TurnEnd {
  at: number
  status: 'ok' | 'error' | 'aborted'
  /**
   * Whether the turn got anywhere: a call in it wrote a file, or a call that
   * had failed before in this run worked — a new diff, or a test that passes
   * now (design §12.6). Absent where the window did not see the whole turn,
   * which is never read as "it got nowhere".
   */
  moved?: boolean
  external?: boolean
}

/** How much of one agent's recent doing is kept: enough to see a loop in it. */
const KEPT_DOING = 40
const KEPT_TURNS = 12
/** How many files one task's writes are remembered for, the oldest written going first. */
const KEPT_WRITES = 512
/** How many calls that failed are remembered per run, for one that works later. */
const KEPT_FAILED = 256

export class Doings {
  /**
   * By run: the last things each agent did, and how its last turns ended.
   * Bounded, because a window is open for days and an agent that is fine is
   * the ordinary case: what is kept is what a loop would show up in.
   */
  private readonly doing = new Map<string, { did: Doing[]; ends: TurnEnd[] }>()
  /** Calls still running, so an answer can find what it answers and what it wrote. */
  private readonly calls = new Map<string, { did: Doing; task: string; writes: string[] }>()
  /**
   * By task, not by run: the files its harness said a call wrote, once the
   * call worked, and when. Kept past the run, because hunks an agent left
   * uncommitted are still in the checkout after it stops.
   */
  private readonly wrote = new Map<string, Map<string, number>>()
  /**
   * By run: the turn going on now, once the window has seen where it began —
   * at a `turn_started` or the end of the one before — and whether it has got
   * anywhere yet; and the calls that have failed, so one working later counts.
   */
  private readonly turn = new Map<string, { moved: boolean; outside?: boolean }>()
  private readonly failed = new Map<string, Set<string>>()
  /** By run: the call it is writing now, which has not begun. Never one of `did`: nothing ran. */
  private readonly next = new Map<string, { at: number; tool: string }>()

  /** What is kept about one run, made the first time it does anything. */
  of(run: string): { did: Doing[]; ends: TurnEnd[] } {
    const already = this.doing.get(run)
    if (already) return already
    const fresh = { did: [] as Doing[], ends: [] as TurnEnd[] }
    this.doing.set(run, fresh)
    return fresh
  }

  has(run: string): boolean {
    return this.doing.has(run)
  }

  /** A turn began: from here, what it does is all seen. */
  started(run: RunId): void {
    this.turn.set(run, { moved: false })
    this.next.delete(run)
  }

  /** It went on to writing a call to `tool`; null once it is writing words again. */
  writing(run: RunId, call: { at: number; tool: string } | null): void {
    if (call === null) {
      this.next.delete(run)
      return
    }
    this.of(run)
    this.next.set(run, call)
  }

  /** The call a run is writing now, or null. */
  nextOf(run: string): { at: number; tool: string } | null {
    return this.next.get(run) ?? null
  }

  called(
    run: RunId,
    task: string | null,
    signal: Extract<WorkerSignal, { type: 'tool_call' }>,
    about: string,
  ): void {
    this.next.delete(run)
    const kept = this.of(run)
    const did: Doing = { at: signal.at, tool: signal.tool, about, ok: null }
    kept.did.push(did)
    if (kept.did.length > KEPT_DOING) kept.did.shift()
    this.calls.set(`${run}:${signal.callId}`, {
      did,
      task: task ?? '',
      writes: signal.writes ?? [],
    })
  }

  /** A call that ended. What it wrote, with what its task had written before, where it wrote anything. */
  answered(
    run: RunId,
    signal: Extract<WorkerSignal, { type: 'tool_result' }>,
  ): { paths: readonly string[]; before: readonly string[] } | null {
    const key = `${run}:${signal.callId}`
    const call = this.calls.get(key)
    this.calls.delete(key)
    if (!call) return null
    if (
      signal.fault ||
      (!signal.ok &&
        (checksQueueWait(call.did.tool, signal.summary) || externalProblem(signal.summary)))
    ) {
      const did = this.of(run).did
      const at = did.indexOf(call.did)
      if (at >= 0) did.splice(at, 1)
      this.outside(run)
      return null
    }
    call.did.ok = signal.ok
    this.progress(run, call.did, signal.ok, call.writes.length > 0)
    // A write that failed wrote nothing anybody holds.
    if (!signal.ok || !call.task || call.writes.length === 0) return null
    const files = this.wrote.get(call.task) ?? new Map<string, number>()
    const before = [...files.keys()]
    for (const path of call.writes) {
      files.delete(path)
      files.set(path, signal.at)
    }
    while (files.size > KEPT_WRITES) files.delete(files.keys().next().value as string)
    this.wrote.set(call.task, files)
    return { paths: call.writes, before }
  }

  /**
   * The oldest call a run has under way, and since when: what a plain steer waits behind, since
   * a steer is read at the turn's next boundary and a running call is none (`steerWaits`).
   */
  running(run: string): { tool: string; about: string; since: number } | null {
    let oldest: Doing | null = null
    for (const [key, call] of this.calls)
      if (key.startsWith(`${run}:`) && (oldest === null || call.did.at < oldest.at))
        oldest = call.did
    return oldest && { tool: oldest.tool, about: oldest.about, since: oldest.at }
  }

  /** A stop, infrastructure fault or a checks queue wait is not a still turn. */
  outside(run: RunId): void {
    const turn = this.turn.get(run)
    if (turn) turn.outside = true
    else this.turn.set(run, { moved: false, outside: true })
  }

  ended(run: RunId, end: TurnEnd): boolean {
    this.next.delete(run)
    const kept = this.of(run)
    const turn = this.turn.get(run)
    const outside = turn?.outside === true
    kept.ends.push(
      outside ? { ...end, external: true } : turn ? { ...end, moved: turn.moved } : end,
    )
    if (kept.ends.length > KEPT_TURNS) kept.ends.shift()
    // The next turn begins where this one ended: nothing happens in between, and no call of this
    // one is still under way, whether or not its harness said how each ended.
    this.turn.set(run, { moved: false })
    for (const key of [...this.calls.keys()]) if (key.startsWith(`${run}:`)) this.calls.delete(key)
    return outside
  }

  /** Whether a call that has answered moved its turn on. */
  private progress(run: string, did: Doing, ok: boolean, writes: boolean): void {
    const key = `${did.tool} ${did.about}`
    const failed = this.failed.get(run) ?? new Set<string>()
    this.failed.set(run, failed)
    if (!ok) {
      failed.delete(key)
      failed.add(key)
      if (failed.size > KEPT_FAILED) failed.delete(failed.values().next().value as string)
      return
    }
    const passes = failed.delete(key)
    const turn = this.turn.get(run)
    if (turn && (writes || passes)) turn.moved = true
  }

  /** A run that is not coming back: what it was doing goes, what it wrote stays. */
  forget(run: RunId): void {
    this.doing.delete(run)
    this.turn.delete(run)
    this.failed.delete(run)
    this.next.delete(run)
    for (const key of [...this.calls.keys()]) if (key.startsWith(`${run}:`)) this.calls.delete(key)
  }

  /**
   * What a task's agent wrote before this window watched, as its harness's own record keeps it:
   * read back on opening, so a file it left uncommitted is still its after a restart. A file
   * already written while this window watched keeps the newer time.
   */
  recalled(task: string, wrote: readonly Wrote[]): void {
    if (!task || wrote.length === 0) return
    const files = this.wrote.get(task) ?? new Map<string, number>()
    const all = [...files].map(([path, at]) => ({ path, at }))
    for (const one of wrote) {
      const at = files.get(one.path)
      if (at === undefined || at < one.at) all.push(one)
    }
    const kept = new Map<string, number>()
    for (const one of all.sort((a, b) => a.at - b.at)) {
      kept.delete(one.path)
      kept.set(one.path, one.at)
    }
    while (kept.size > KEPT_WRITES) kept.delete(kept.keys().next().value as string)
    this.wrote.set(task, kept)
  }

  /** What each task's agent wrote, by task, oldest first. */
  wroteBy(): Map<string, Wrote[]> {
    const out = new Map<string, Wrote[]>()
    for (const [task, files] of this.wrote) {
      out.set(
        task,
        [...files].map(([path, at]) => ({ path, at })),
      )
    }
    return out
  }
}
