import { capSays, STUCK_READS, type Stuck, stuckSays, type TadeEvent } from '@tade/core'
import { withTranscript } from '../model.ts'
import { problem, tadeDid } from '../transcript.ts'
import { type Wiring, why } from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { wireAbout } from './talk-wire.ts'

// An agent whose saved conversation cannot be resumed, healed once by itself, and one Tade itself
// stopped, said with what lifts it (`stuck.ts` in core has the rule and why the two are kept apart).
//
// The heart hands every journal line in (`heard`) and beats it on the look. A task whose answer
// moves is acted on once for that answer:
//
//   - **unresumable, not healed yet:** started fresh by itself — a new conversation on the same
//     task and branch, its old one kept whole (`startFresh`) — and the person told, on screen and
//     to the orchestrator. Amir asked that Tade heal itself where it can see this.
//   - **unresumable again after a fresh start:** nothing is started; the person is asked, with the
//     error, since a fresh conversation failing the same way is not the conversation's fault.
//   - **capped:** never started fresh — a fresh conversation inherits the task's count — but said
//     with its remedy, once per cap.
//
// Only a person's word lifts a cap (`raiseCalls`, `raiseBudget`); nothing here raises one.

/** Which lines move a task's answer: its own, of the kinds the answer reads. */
const READS: ReadonlySet<string> = new Set(STUCK_READS)

export interface StuckDeps {
  orchestrator: (about: string) => Tellable
  /** Where a task stands now, as the workbench folds its journal (`Workbench.stuckOf`). */
  of(task: string): Stuck
  /** Start a task's agent fresh (`Workbench.startFresh`), with why. Throws why not. */
  startFresh(task: string, why: string): Promise<void>
}

export class Stucks {
  private readonly wire: Wiring
  private readonly deps: StuckDeps
  /** What each task was last acted on as, so one answer is acted on once. */
  private readonly acted = new Map<string, string>()
  /** Tasks whose answer may have moved since the last beat. */
  private readonly moved = new Set<string>()
  private readonly healing = new Set<string>()

  constructor(wire: Wiring, deps: StuckDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * A journal line. The first word about a task this window hears is taken as where it already
   * stood (`seen`), so what was done about it before the window opened is not done a second time.
   */
  heard(event: TadeEvent): void {
    if (!event.task || !READS.has(event.type)) return
    this.moved.add(event.task)
  }

  /** Where a task already stood as the window opened: acted on already, by whoever was there. */
  seen(task: string): void {
    this.acted.set(task, keyOf(this.deps.of(task)))
  }

  beat(): void {
    for (const task of [...this.moved]) {
      this.moved.delete(task)
      const stuck = this.deps.of(task)
      const key = keyOf(stuck)
      // Fine is never acted on, and a fine task's next stuck answer is news again.
      if (key === 'fine') {
        this.acted.delete(task)
        continue
      }
      if (this.acted.get(task) === key) continue
      this.acted.set(task, key)
      const acting = this.act(task, stuck)
        .catch((err: unknown) => this.wire.note(err))
        .finally(() => this.acting.delete(acting))
      this.acting.add(acting)
    }
  }

  /** Every act under way, finished: for tests. */
  async settled(): Promise<void> {
    await Promise.all(this.acting)
  }

  private readonly acting = new Set<Promise<void>>()

  private async act(task: string, stuck: Stuck): Promise<void> {
    if (stuck.kind === 'capped') {
      const said = `${task}: ${capSays(stuck.cap)}`
      this.say(said, false, task)
      tellOrKeep(
        wireAbout(this.wire, task),
        this.deps.orchestrator(task),
        `${said} A fresh conversation would be stopped the same way, so do not start it over: ${stuck.cap.kind === 'calls' ? 'raise its cap if the person asks (tade_agent_calls), or' : ''} make a new task for what is left.`,
        `${task} is stopped at a cap`,
        { about: [{ kind: 'task', task }] },
      )
      return
    }
    if (stuck.kind !== 'unresumable') return
    const says = stuckSays(stuck)
    if (stuck.healed) {
      const said = `${task}: ${says}, and a fresh start failed the same way, so Tade started nothing more. It needs a person: read its error, then start it fresh again or make a new task.`
      this.say(said, true, task)
      tellOrKeep(
        wireAbout(this.wire, task),
        this.deps.orchestrator(task),
        `${said} Ask the person.`,
        `${task} needs a person`,
        { about: [{ kind: 'task', task }] },
      )
      return
    }
    if (this.healing.has(task)) return
    this.healing.add(task)
    try {
      await this.deps.startFresh(task, says)
      const said = `${task}: ${says}, so Tade started it fresh by itself, once — the same task and branch, its old conversation kept.`
      this.say(said, false, task)
      tellOrKeep(
        wireAbout(this.wire, task),
        this.deps.orchestrator(task),
        said,
        `${task} was started fresh`,
        { about: [{ kind: 'task', task }] },
      )
    } catch (err) {
      const said = `${task}: ${says}, and starting it fresh failed: ${why(err)}. It needs a person.`
      this.say(said, true, task)
      tellOrKeep(
        wireAbout(this.wire, task),
        this.deps.orchestrator(task),
        said,
        `${task} could not be started fresh`,
        { about: [{ kind: 'task', task }] },
      )
    } finally {
      this.healing.delete(task)
    }
  }

  private say(line: string, trouble: boolean, task: string): void {
    const wire = wireAbout(this.wire, task)
    const at = wire.now()
    const transcript = wire.state.transcript
    wire.put(
      withTranscript(
        wire.state,
        trouble ? problem(transcript, line, at) : tadeDid(transcript, line, at),
      ),
    )
    this.wire.draw()
  }
}

/** One answer's identity: a task is acted on again only when this changes. */
function keyOf(stuck: Stuck): string {
  if (stuck.kind === 'capped') return `capped:${stuck.cap.kind}`
  if (stuck.kind === 'unresumable') return `unresumable:${stuck.healed}`
  return 'fine'
}
