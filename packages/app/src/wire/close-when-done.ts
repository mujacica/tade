import {
  answeredAt,
  type CloseFacts,
  closeWaitsOn,
  closeWhenDoneFor,
  idleWaitsOn,
  isChatTask,
  isThreadAgent,
  type TadeEvent,
} from '@tade/core'
import { eventNews, eventTell } from '../inbox.ts'
import { withTranscript } from '../model.ts'
import { aboutEvent } from '../notices.ts'
import { problem, tadeDid } from '../transcript.ts'
import { type Wiring, why } from './context.ts'
import type { Tellable } from './handed.ts'
import { byOrchestrator, wireAbout } from './talk-wire.ts'

// A finished agent's lane, closed by itself where `close_when_done` says.
//
// The rule is core's (`close-when-done.ts`); this is the window keeping to the order it
// asks for. What an agent left is already on its list by the time it is
// finished: `tade_done` sends its leftovers first and is refused if they were
// not taken, and the `leftovers_reported` line is written before it answers. What
// it reported goes to the orchestrator at once rather than waiting as news,
// because "goes with the next thing you say" can be tomorrow and the lane is to
// go today, and the close waits for that to be accepted: a report that could not
// be told keeps the lane open and is said, and tried again.
//
// Only the lane goes. `stopAgent` leaves the task, its branch or worktree, its
// conversation and its documents, and takes the `lost` mark off the lane, so the
// next window has nothing to bring back and a press of Open carries on.
//
// **An agent that has done nothing for `close_idle_hours` closes the same way**,
// finished or not, unless something is holding it (`idleWaitsOn`, `Heart.heldOpen`).
// Nothing is told first, since nothing was reported: its last words reached the
// orchestrator when that turn ended (`turns-ended.ts`). A chat or a thread's own
// agent is a conversation somebody comes back to, and is left alone.
//
// **On a server a finished agent's box goes whatever the setting says** (design
// §8.3): a box is a machine's worth of somebody's money, and nothing is in it
// that `stopAgent` does not bring back first. There is no lane here to ask
// after — its node holds it — so the box is stopped through the nodes, which
// answer for one a server that restarted no longer knows it started.

/** How long before something that failed here is tried again, and how long nobody to tell goes unsaid. */
export const CLOSE_RETRY_MS = 60_000

export interface CloseWhenDoneDeps {
  orchestrator: (about: string) => Tellable
  /** End the agent's lane and nothing else. */
  close(task: string): Promise<void>
  /** Whether a person has this agent in front of them. */
  looking(task: string): boolean
  /** What a quiet agent is still waiting on or running, or null (`Heart.heldOpen`). */
  held(task: string): string | null
}

const HOUR_MS = 3_600_000

const laneOf = (task: string) => `${task}/agent` as never

export class CloseWhenDone {
  private readonly wire: Wiring
  private readonly deps: CloseWhenDoneDeps
  /** The `task_done` lines the orchestrator has, by number: a task may finish twice. */
  private readonly told = new Set<number>()
  private readonly telling = new Set<number>()
  /** Reports only this has, because `heard` took them: told or noted, never let go of. */
  private readonly held = new Map<string, TadeEvent>()
  /** What failed, or has nobody to tell, and when it is next looked at. */
  private readonly notBefore = new Map<string, number>()
  /** What has been said on screen, so a beat that finds it again says nothing. */
  private readonly said = new Set<string>()
  /** One pass at a time: a close takes longer than a beat. */
  private passing = false

  constructor(wire: Wiring, deps: CloseWhenDoneDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** Whether this task's agent is owed closing, whatever state its lane is in. */
  owes(task: string): boolean {
    const facts = this.wire.live?.closesOwed.get(task)
    if (!facts || this.wire.live?.holdsFinish(task)) return false
    return (Boolean(facts.done) && this.on(task)) || this.idle(task, facts)
  }

  /** Whether it has done nothing for long enough, with nothing holding it open. */
  private idle(task: string, facts: CloseFacts): boolean {
    const client = this.wire.opts.client
    // A server's boxes are its nodes' to hold, and a chat is closed by whoever has it.
    if (client.boxes || isChatTask(task) || isThreadAgent(task)) return false
    const waits = idleWaitsOn(facts, {
      now: this.wire.now(),
      after: this.wire.opts.config.agents.close_idle_hours * HOUR_MS,
      turn: client.turnOf(`${task}/agent`),
      looking: this.deps.looking(task),
      held: () => this.deps.held(task),
    })
    return waits === null
  }

  /**
   * A line of the journal: true where it is a report this has taken on, so it
   * goes to the orchestrator from here and nowhere else — said twice otherwise,
   * once now and once with the next thing somebody says.
   */
  heard(event: TadeEvent): boolean {
    if (event.type !== 'task_done' || !event.task || !this.closes(event.task)) return false
    this.held.set(event.task, event)
    void this.report(event.task, event)
    return true
  }

  /** Look at everything owed closing and close what nothing is holding open. */
  async beat(): Promise<void> {
    if (this.passing) return
    this.passing = true
    try {
      await this.pass()
    } catch (err) {
      this.wire.note(err)
    } finally {
      this.passing = false
    }
  }

  private async pass(): Promise<void> {
    const live = this.wire.live
    if (!live) return
    this.letGo()
    const client = this.wire.opts.client
    const closed: { task: string; project: string }[] = []
    for (const [task, facts] of live.closesOwed) {
      // Held by a gate: not finished yet, so neither told nor closed.
      if (!facts.done || !this.closes(task) || live.holdsFinish(task)) continue
      void this.report(task, facts.done)
      const waits = closeWaitsOn(facts, {
        now: this.wire.now(),
        turn: client.turnOf(`${task}/agent`),
        approval: client.pendingApprovals(task).length > 0,
        lost: client.lane(laneOf(task))?.lost === true,
        told: this.told.has(facts.done.seq),
        looking: this.deps.looking(task),
      })
      if (waits || !this.due(`close:${task}`)) continue
      if (await this.close(task, this.doneDetail(task, facts.done)))
        closed.push({ task, project: projectOf(task) })
    }
    const quiet = await this.closeIdle(live.closesOwed)
    if (closed.length === 0 && quiet.length === 0) return
    await live.refresh()
    // A line for each orchestrator whose agents they were: never one company's work in another's.
    for (const mine of byOrchestrator(this.wire.opts.config, closed)) {
      const names = mine.map((one) => one.task).join(', ')
      const line = `Closed the agent on ${names}: finished, and its work all stays.`
      const on = wireAbout(this.wire, mine[0]?.project ?? null)
      on.put(withTranscript(on.state, tadeDid(on.state.transcript, line, on.now())))
    }
    for (const mine of byOrchestrator(this.wire.opts.config, quiet)) {
      const names = mine.map((one) => one.task).join(', ')
      const line = `Closed the agent on ${names}: idle for too long, and its work all stays.`
      const on = wireAbout(this.wire, mine[0]?.project ?? null)
      on.put(withTranscript(on.state, tadeDid(on.state.transcript, line, on.now())))
    }
    this.wire.draw()
  }

  /** Close every agent with a lane that has been idle too long and is owed no close for finishing. */
  private async closeIdle(
    owed: ReadonlyMap<string, CloseFacts>,
  ): Promise<{ task: string; project: string }[]> {
    const closed: { task: string; project: string }[] = []
    const client = this.wire.opts.client
    // By the lanes there are, not by every task there ever was: thousands, every two seconds.
    for (const lane of client.lanes()) {
      if (!lane.alive && !lane.lost) continue
      const { task } = lane
      const facts = owed.get(task)
      if (facts === undefined || lane.id !== laneOf(task)) continue
      // Finished and owed its own close: that one waits for its report to be told.
      if (facts.done && this.on(task)) continue
      if (!this.due(`close:${task}`) || !this.idle(task, facts)) continue
      const idle = {
        idle_ms: this.wire.now() - facts.quietSince,
        setting: 'agents.close_idle_hours',
      }
      if (await this.close(task, idle)) closed.push({ task, project: projectOf(task) })
    }
    return closed
  }

  /** What a finished agent's close says of itself in the journal. */
  private doneDetail(task: string, done: TadeEvent): Record<string, unknown> {
    const setting = closeWhenDoneFor(this.wire.opts.config, projectOf(task))
      ? (answeredAt(this.wire.opts.config, projectOf(task), 'close_when_done') ??
        'agents.close_when_done')
      : 'boxed'
    return { done_by: String(done.detail.by ?? 'unknown'), setting }
  }

  private async close(task: string, says: Record<string, unknown>): Promise<boolean> {
    const client = this.wire.opts.client
    const lost = client.lane(laneOf(task))?.lost === true
    try {
      await this.deps.close(task)
    } catch (err) {
      this.failed(
        task,
        `close:${task}`,
        `Could not close the agent on ${task}: ${why(err)}. It stays open, and is tried again.`,
      )
      await client.log
        .append({
          type: 'warning',
          task,
          detail: { message: `could not close its agent: ${why(err)}` },
        })
        .catch((failed: unknown) => this.wire.note(failed))
      return false
    }
    this.notBefore.delete(`close:${task}`)
    this.said.delete(`close:${task}`)
    // After it happened: a line for a close that then failed is worse than none.
    await client.log
      .append({ type: 'agent_closed', task, detail: { ...says, lost } })
      .catch((err: unknown) => this.wire.note(err))
    return true
  }

  /** Put what a task reported in the orchestrator's hands, once. */
  private async report(task: string, done: TadeEvent): Promise<void> {
    if (this.told.has(done.seq) || this.telling.has(done.seq)) return
    const key = `told:${task}`
    const orchestrator = this.deps.orchestrator(task)
    if (!orchestrator.started) {
      // It is usually on its way, so this is only said once it has not come.
      if (!this.notBefore.has(key)) this.notBefore.set(key, this.wire.now() + CLOSE_RETRY_MS)
      else if (this.due(key)) {
        this.say(
          task,
          key,
          `${task} finished, and its agent stays open until the orchestrator can be told.`,
        )
      }
      return
    }
    if (!this.due(key)) return
    this.telling.add(done.seq)
    try {
      await orchestrator.tell(reportOf(this.wire, done), aboutEvent(done))
      this.told.add(done.seq)
      this.held.delete(task)
      this.notBefore.delete(key)
      this.said.delete(key)
    } catch (err) {
      this.failed(
        task,
        key,
        `Could not tell the orchestrator ${task} finished (${why(err)}), so its agent stays open, and it is tried again.`,
      )
    } finally {
      this.telling.delete(done.seq)
    }
  }

  /**
   * A report this took on for a close that is no longer coming — the setting
   * went off, or the lane went some other way — goes the way it would have gone,
   * with the next thing somebody says, rather than nowhere.
   */
  private letGo(): void {
    for (const [task, done] of this.held) {
      if (this.closes(task) || this.telling.has(done.seq)) continue
      this.held.delete(task)
      this.deps.orchestrator(task).note(eventNews(done) ?? `${task} finished`, aboutEvent(done))
    }
  }

  private on(task: string): boolean {
    return this.wire.opts.client.boxes || closeWhenDoneFor(this.wire.opts.config, projectOf(task))
  }

  /** Whether the setting says so and there is a lane to close: one running, or one the window lost. */
  private closes(task: string): boolean {
    if (!this.on(task)) return false
    // A box is its node's to say about, and stopping one that is gone is nothing.
    if (this.wire.opts.client.boxes) return true
    const lane = this.wire.opts.client.lane(laneOf(task))
    return lane?.alive === true || lane?.lost === true
  }

  private due(key: string): boolean {
    return (this.notBefore.get(key) ?? 0) <= this.wire.now()
  }

  private failed(task: string, key: string, line: string): void {
    this.notBefore.set(key, this.wire.now() + CLOSE_RETRY_MS)
    this.say(task, key, line)
  }

  /** Said once until it clears: nothing goes wrong silently, and nothing every two seconds. */
  private say(task: string, key: string, line: string): void {
    if (this.said.has(key)) return
    this.said.add(key)
    const on = wireAbout(this.wire, task)
    on.put(withTranscript(on.state, problem(on.state.transcript, line, on.now())))
    this.wire.draw()
  }
}

const projectOf = (task: string) => task.split('/')[0] ?? task

/** What a task reported, as the orchestrator is told it: with its document, where it has one. */
function reportOf(wire: Wiring, done: TadeEvent): string {
  const events = wire.live?.queueFacts().events ?? []
  return eventTell(done, events) ?? eventNews(done) ?? `${String(done.task)} finished`
}
