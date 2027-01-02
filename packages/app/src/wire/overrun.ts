import { randomUUID } from 'node:crypto'
import {
  AWAKE,
  beat as awake,
  type CallMade,
  isChatTask,
  isThreadAgent,
  keepGoingSays,
  noOverruns,
  OVERRUN_READS,
  type Overrun,
  type OverrunLimits,
  type OverrunTask,
  overrunId,
  overrunLimitsFor,
  overrunOf,
  overrunOptions,
  overrunSays,
  overrunStep,
  PAUSED_REASON,
  type TadeEvent,
  toPause,
  type Waking,
} from '@tade/core'
import { withoutCredentials } from '@tade/web'
import { type Wiring, why } from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { inSlices } from './in-slices.ts'
import { wireAbout } from './talk-wire.ts'
import { doingNow } from './thread-figures.ts'
import { knownHere } from './web-lanes.ts'

// The window's side of work that goes on too long or goes nowhere (`@tade/core`'s `overrun.ts`,
// which is the whole rule): one Inbox item a task, written again as it changes, its agent paused
// past the second limit, and the person's answer carried out.
//
// Everything decided is read back out of the journal and nothing is held here but what is under
// way, so an answer given a second before Tade closed is carried out when it opens again, and one
// already carried out is not.

/** How often an open item says again how long it has worked and what it is doing. */
const FRESH_MS = 30 * 60_000
/** The least between two writings of one item, where only its words changed. */
const APART_MS = 5 * 60_000
/** How long before pausing an agent that could not be paused is tried again. */
const RETRY_MS = 60_000

/** What a beat looks at once for every task. */
interface Seen {
  running: ReadonlySet<string>
  stopped: ReadonlySet<string>
  did: ReadonlyMap<string, readonly CallMade[]>
}

export interface OverrunDeps {
  orchestrator: (task: string) => Tellable
  /** Stop its agent as the person's own stop does (`Agents.stopExactly`). */
  stop(task: string): Promise<void>
}

export class OverrunWire {
  private readonly all = noOverruns()
  /** Lines heard before the journal was read; null once it was. */
  private early: TadeEvent[] | null = []
  private reading: Promise<void> | null = null
  private waking: Waking = AWAKE
  /** A sleep being written down: until it is, time asleep reads as work. */
  private sleeping: Promise<void> | null = null
  /** One act a task at a time. */
  private readonly acting = new Map<string, Promise<void>>()
  /** By task: when pausing its agent last failed, and why. */
  private readonly unpaused = new Map<string, { at: number; why: string }>()
  /** By task: the last call its agent was seen in, for what a paused one was doing. */
  private readonly last = new Map<string, string>()

  private readonly wire: Wiring
  private readonly deps: OverrunDeps

  constructor(wire: Wiring, deps: OverrunDeps) {
    this.wire = wire
    this.deps = deps
  }

  heard(event: TadeEvent): void {
    if (this.early) this.early.push(event)
    else overrunStep(this.all, event)
  }

  /** The window's own beat, whose gaps are how a sleep is seen (`sleep.ts`). */
  awake(now: number): void {
    this.waking = awake(this.waking, now)
    const slept = this.waking.slept
    if (slept === null) return
    this.sleeping = this.wire.opts.client.log
      .append({ type: 'machine_slept', detail: { from: now - slept, to: now } })
      .then(
        () => {},
        (err: unknown) => this.wire.note(err),
      )
      .finally(() => {
        this.sleeping = null
      })
  }

  /** Look at every task, and act on what is due. Returns at once: nothing here is waited on. */
  beat(now: number): void {
    if (this.early) {
      this.reading ??= this.read()
      return
    }
    if (this.sleeping) return
    const client = this.wire.opts.client
    const seen: Seen = {
      running: new Set(client.runs().map((run) => run.task)),
      stopped: client.stopped?.() ?? new Set(),
      did: new Map((client.workers?.doingByTask?.() ?? []).map((each) => [each.task, each.did])),
    }
    for (const [task, one] of this.all.tasks) {
      if (this.acting.has(task) || (isChatTask(task) && !isThreadAgent(task))) continue
      const act = this.due(task, one, now, seen)
      if (!act) continue
      const doing: Promise<void> = act()
        .catch((err: unknown) => this.wire.note(err))
        .finally(() => this.acting.delete(task))
      this.acting.set(task, doing)
    }
  }

  /** Everything under way, finished: for tests. */
  async settled(): Promise<void> {
    await this.reading
    await this.sleeping
    await Promise.all(this.acting.values())
  }

  private async read(): Promise<void> {
    const lines = await this.wire.opts.client
      .events({ types: [...OVERRUN_READS] })
      .catch((err: unknown) => {
        this.wire.note(`Could not read how long each task has been worked on: ${why(err)}`)
        return [] as TadeEvent[]
      })
    const seen = new Set(lines.map((one) => one.seq))
    await inSlices(lines, (line) => overrunStep(this.all, line))
    for (const line of this.early ?? []) if (!seen.has(line.seq)) overrunStep(this.all, line)
    this.early = null
  }

  /** The one thing to do about a task now, or null. */
  private due(
    task: string,
    one: OverrunTask,
    now: number,
    seen: Seen,
  ): (() => Promise<void>) | null {
    const running = seen.running.has(task)
    if (one.stop) {
      if (!running) return null
      return () => this.stop(task, one)
    }
    if (one.resume) {
      const { words } = one.resume
      return () => this.resume(task, one, words, running)
    }
    // Ended on purpose, by whoever: nothing runs on, and what it waited for is nobody's problem.
    if (!running && seen.stopped.has(task))
      return one.item ? () => this.withdraw(task, one, 'its agent was stopped') : null
    if (!running && !one.item) return null
    const limits = overrunLimitsFor(this.wire.opts.config, task.slice(0, task.indexOf('/')))
    const did = seen.did.get(task) ?? []
    const over = overrunOf(one, limits, now, did)
    if (!over) {
      if (!one.item) return null
      // What it did is watched from memory: a window just opened has seen none of it yet.
      if (one.item.signs.includes('same-call') && did.length === 0) return null
      return () => this.withdraw(task, one, 'what looked wrong is over')
    }
    if (toPause(one, over, now)) {
      const failed = this.unpaused.get(task)
      if (!failed || now - failed.at >= RETRY_MS) return () => this.pause(task, one, over, limits)
    }
    return this.stale(task, one, over, now) ? () => this.say(task, one, over, limits) : null
  }

  /** Whether the item is to be written: there is none, or what it says is not how it stands. */
  private stale(task: string, one: OverrunTask, over: Overrun, now: number): boolean {
    const item = one.item
    if (!item || item.stage !== over.stage) return true
    const age = now - item.at
    if (over.stage === 'pause' && item.agent !== over.agent && !this.unpaused.has(task)) return true
    const signs = over.signs.map((each) => each.sign)
    const changed =
      item.agent !== over.agent ||
      signs.some((sign) => !item.signs.includes(sign)) ||
      (over.time && !one.told)
    return (changed && age >= APART_MS) || (over.agent === 'working' && age >= FRESH_MS)
  }

  private async pause(
    task: string,
    one: OverrunTask,
    over: Overrun,
    limits: OverrunLimits,
  ): Promise<void> {
    const client = this.wire.opts.client
    try {
      await client.pauseAgent(task)
      this.unpaused.delete(task)
    } catch (err) {
      const first = !this.unpaused.has(task)
      this.unpaused.set(task, { at: this.wire.now(), why: why(err) })
      if (first) await this.say(task, one, over, limits)
      return
    }
    await client.log.append({
      type: 'agent_paused',
      task,
      run: `${task}/agent`,
      detail: { workedMs: over.workedMs, limitMs: limits.pauseMs },
    })
    // Said at once, and again once it has stopped: a call it is in may run on for a while.
    await this.say(
      task,
      one,
      { ...over, agent: over.agent === 'still' ? 'still' : 'pausing' },
      limits,
    )
  }

  /**
   * Write the item: the same one again where its stage is the same, which moves
   * nothing and pushes nothing. A pause takes the report's place under an id of
   * its own, so it is one item still and a phone hears of it.
   */
  private async say(
    task: string,
    one: OverrunTask,
    over: Overrun,
    limits: OverrunLimits,
  ): Promise<void> {
    const client = this.wire.opts.client
    const was = one.item
    const same = was?.stage === over.stage
    const known = knownHere(this.wire, this.wire.opts.config)
    const words = withoutCredentials(
      overrunSays(task, over, limits, this.doing(task), this.unpaused.get(task)?.why ?? null),
      known,
    )
    if (was && !same) await this.withdraw(task, one, 'it has reached its limit')
    const id = was && same ? was.id : overrunId(randomUUID().slice(0, 8))
    await client.log.append({
      type: 'question_asked',
      task,
      ...(same ? { urgency: 'routine' as const } : {}),
      detail: {
        id,
        question: words,
        options: overrunOptions(limits),
        to: 'person',
        by: 'tade',
        stage: over.stage,
        signs: over.signs.map((each) => each.sign),
        agent: over.agent,
        time: over.time,
        ...(same ? { updated: true } : {}),
      },
    })
    if (same) return
    tellOrKeep(
      wireAbout(this.wire, task),
      this.deps.orchestrator(task),
      `${words} The person has this in their Inbox, to keep it going or stop it: that is theirs to say. Look at what it is doing and tell them what you make of it; do not steer it on past a pause.`,
      `${task} is running long`,
      { about: [{ kind: 'question', id }] },
    )
  }

  private withdraw(task: string, one: OverrunTask, withdrawing: string): Promise<void> {
    return this.wire.opts.client.log
      .append({
        type: 'question_withdrawn',
        task,
        detail: { id: one.item?.id ?? '', withdrawing, by: 'tade' },
      })
      .then(() => {})
  }

  private async stop(task: string, one: OverrunTask): Promise<void> {
    // Once, whatever comes of it: a stop that failed is said, and the person's to press again.
    one.stop = false
    await this.deps.stop(task)
    this.deps
      .orchestrator(task)
      .note(`${task} ran long, and the person stopped it. Its work and conversation are kept.`)
  }

  private async resume(
    task: string,
    one: OverrunTask,
    words: string,
    running: boolean,
  ): Promise<void> {
    one.resume = null
    const client = this.wire.opts.client
    if (!running) {
      const cwd = this.wire.live?.worktreeOf(task)
      if (!cwd) throw new Error(`${task} is to keep going, but where it works is not known`)
      // Where it left off: its conversation is the work so far.
      await client.reopenAgent({ task: task as never, cwd, pastLimit: true })
    }
    await client.steerAgent(task, keepGoingSays(words))
    this.deps
      .orchestrator(task)
      .note(`${task} ran long, and the person said to keep going: its agent has been told.`)
  }

  private doing(task: string): string {
    const now = doingNow(this.wire.opts.client, `${task}/agent`)
    if (now && now !== 'Thinking') this.last.set(task, now)
    const reason = this.wire.live?.tasks.find((each) => each.task === task)?.reason?.trim()
    // Paused is what the item says already: here, what it was doing before.
    if (!now && reason === PAUSED_REASON) return this.last.get(task) ?? 'between turns'
    return now ?? (reason || 'between turns')
  }
}
