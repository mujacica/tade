import {
  answersFor,
  approvedFrom,
  atOnceIn,
  describeQueueState,
  expandHome,
  holdSaid,
  intakeFrom,
  intakeOf,
  inWrittenOrder,
  isCapped,
  isNoRoom,
  joined,
  keptSaid,
  NeedsUnmet,
  NO_NODE,
  orderFirst,
  type Plan,
  pastLimitSays,
  projectsIn,
  QUEUE_CHANGES,
  type Queued,
  type QueueFacts,
  queueStateOf,
  readyToStart,
  type StartCondition,
  startFrom,
  TaskSize,
  type Wait,
  waitsElsewhere,
} from '@tade/core'
import { type HandedOn, handOnWaits, readTaskFile, theirLine } from '@tade/workbench'
import { NoLinkRuns } from '@tade/workbench/link-start'
import { ScheduledRouteHold } from '@tade/workbench/scheduled-route'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import { type ScheduleView, showPlan, showQueue, withTranscript } from '../model.ts'
import { promptPanel } from '../panels/small/state.ts'
import { type WaitsPanel, type WaitsView, waitRowsOf, waitsPanel } from '../panels/waits/state.ts'
import type { PanelInputs } from '../panels.ts'
import {
  alreadyFinishedSays,
  changedSays,
  describeQueue,
  describeSchedule,
  handedOnSays,
  heldMessage,
  inPlaceSays,
  nowSays,
  planAnswer,
  planBusyOf,
  unnamedSays,
  unreadSays,
  whyStarting,
} from '../queue.ts'
import { QUEUE_SCOPES } from '../queue-view.ts'
import { isThere, refOf } from '../there.ts'
import { tadeDid } from '../transcript.ts'
import {
  type Actions,
  clockOf,
  type Menus,
  notify,
  type Prompts,
  type Subject,
  type Submits,
  type Wiring,
  whenShort,
  why,
} from './context.ts'
import { Forecast } from './forecast.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { decideLeftovers, type LeftoversRequest } from './leftovers.ts'
import { adviceOnHeld, adviceOnPlan, joinAdvice, startAdvice } from './plan-advice.ts'
import { decideProposal, type ProposalRequest } from './proposals.ts'
import { intakeStarting, probingNow } from './queue-holds.ts'
// Type-only, so it is erased and no module edge exists between the two
// subjects: the queue's tools answer for schedules as well, and this is the
// shape of what `queue_schedule` takes. What it *does* is the schedules'.
import type { ScheduleRequest } from './schedules.ts'
import type { ThereDoor } from './server-agent.ts'
import { askStartSize, sizeItems, taskStartSizes } from './start-size.ts'
import { wireAbout } from './talk-wire.ts'

// Queued work is a task that has not started, and this is what starts it.
//
// The window starts it by rule on every look at the tasks — never a model
// deciding again — as far as `max_parallel` leaves room, and writes why. What
// a plan guessed is checked against the tree at the moment of starting, and
// overlap it did not expect holds it, through the one hold path there is.
// Evidence may only ever hold: it reaches `readyToStart` through `queueStateOf`,
// so it can never start what the rule would not.

/**
 * What can be done to one piece of queued work, from its row or its menu.
 *
 * Not `QUEUE_CHANGES`, which is what the orchestrator's tool takes: `first` and
 * `remove` are the window's words for an order written and a piece dropped.
 * `after` and `retell` ask for a line first — what it waits on, what it is told.
 */
const CHANGES = ['start', 'first', 'pause', 'resume', 'wait', 'after', 'retell', 'remove'] as const

/** What is done to one piece of queued work and never to a whole project's queue. */
const ONE_PIECE: ReadonlySet<string> = new Set(['start', 'wait', 'after', 'retell', 'remove'])

/** What this subject needs from the rest of the window. */
export interface QueueDeps {
  /** Where queued work on another machine goes (`there.ts`); null where the window links nothing. */
  there?(): ThereDoor | null
  /**
   * The orchestrator: `note` what it has not heard yet, to go with the next
   * thing said, and `tell` what it needs now rather than then.
   */
  orchestrator(about?: string | null): Tellable
  /** Agents about to take a slot that no run lists yet (`Agents.comingBack`). */
  comingBack(): readonly string[]
  /** The schedules, which the queue's tools answer for as well. */
  schedules: {
    views(): readonly ScheduleView[]
    set(req: ScheduleRequest): Promise<string>
    runNow(id: string, asked: boolean): Promise<string>
  }
  /** A paired device's name, so a start from it says which (`whyStarting`); null where unknown. */
  deviceName?(id: string): string | null
}

/** What the orchestrator's queue tools do, answered from this window. */
export interface QueueTools {
  advance(): Promise<string[]>
  /** `hears` says which projects whoever asks may be told of; every one unless given. */
  describe(hears?: (project: string) => boolean): Promise<string>
  change(req: {
    task?: string
    schedule?: string
    project?: string
    change: string
    name?: string
    order?: readonly string[]
    /** For `after`: what it waits on, each with why, and whether it waits for an approval too. */
    after?: readonly { task: string; why: string; approved?: boolean }[]
    /** For `after`: the list replaces what it waits on, rather than adding to it. */
    replace?: boolean
    size?: TaskSize
    /** For `retell`: what its agent is told when it starts. */
    prompt?: string
    /** For `retell`: what it says it will change. */
    touches?: readonly string[]
    /** For `remove`: what waited on it is held (the default), or waits on what it waited on. */
    dependents?: 'hold' | 'inherit'
    /** For `start` by the orchestrator: the person's words asking for it, which take it past `max_parallel`. */
    said?: string
    by?: 'you' | 'orchestrator'
    /** For `remove`: what it was removed for, written on `task_removed` beside `by`. */
    why?: string
  }): Promise<string>
  plan(plan: Plan): Promise<string>
  schedule(req: ScheduleRequest): Promise<string>
  /** What was decided about work a schedule or a watch made parked for it: `proposals.ts`. */
  decide(req: ProposalRequest): Promise<string>
  /** What was decided about one agent's list of leftovers, in one call: `leftovers.ts`. */
  leftovers(req: LeftoversRequest): Promise<string>
}

/**
 * Queued work a change is being written about, per window: what its passes
 * leave alone until the change is written and a look begun after it has landed.
 *
 * **Per window and not per `Queue`**, because a queue pass is the window's and
 * the doors that write a change are not all the queue's: a paired device's
 * start goes to the workbench from the away view (`web-acting.ts`). A set
 * private to the queue left that start between its two lines, where a pass
 * started the work by its own rule, as nobody's start. Kept beside the wiring
 * rather than on it, so no hand-built `Wiring` is missing a member tsc never
 * sees it needs.
 */
const ALONE = new WeakMap<Wiring, Set<string>>()

function aloneIn(wire: Wiring): Set<string> {
  let alone = ALONE.get(wire)
  if (!alone) {
    alone = new Set()
    ALONE.set(wire, alone)
  }
  return alone
}

/** Whether this window's queue passes are leaving the task alone now. */
export function leftAlone(wire: Wiring, task: string): boolean {
  return aloneIn(wire).has(task)
}

/**
 * Write a start, with the work left out of this window's passes across it.
 *
 * Starting parked work is two lines, the park lifted and then the start
 * (`pickUpToStart`), and a pass whose look fell between them read the work as
 * ready and nobody's choice, and started it by its own rule. So it is left
 * alone until both are written **and a look begun after them has landed** — one
 * begun in between would land later still and say the same. A pass already
 * under way is not waited for: its look began before the park was lifted, so it
 * reads the work as parked and starts none of it (`queueStateOf`), and a
 * person's start is never held behind it.
 *
 * Every door in the window that starts queued work writes through this: the
 * queue's own tool and a device's start.
 */
export async function startAlone<T>(
  wire: Wiring,
  task: string,
  write: () => Promise<T>,
): Promise<T> {
  const alone = aloneIn(wire)
  if (alone.has(task)) throw new Error(`${task} is already being changed in the queue`)
  alone.add(task)
  try {
    const written = await write()
    await wire.live?.refresh()
    return written
  } finally {
    alone.delete(task)
  }
}

export class Queue implements Subject {
  private readonly wire: Wiring
  private readonly deps: QueueDeps
  /** The queue pass under way, if one is. */
  private advancing: Promise<string[]> | null = null
  /** Queued work being started now, so a refresh in the middle does not start it twice. */
  private readonly starting = new Set<string>()
  /** How many starts any pass has made, and which that each task's was: what `settle` answers from. */
  private starts = 0
  private readonly startNumber = new Map<string, number>()
  /** Starts a person asked for that went past `max_parallel`, and the line that says so. */
  private readonly pastSaid = new Map<string, string>()
  /**
   * Queued work a change is being written about, which passes leave alone
   * until it has: work taking over the waits of a task being removed — one in
   * between would hold each on a task that had gone, and say so, about a wait a
   * moment from being handed on — and parked work being started, from any door
   * in this window (`startAlone`).
   */
  private get handing(): Set<string> {
    return aloneIn(this.wire)
  }
  /** Tasks whose rule was met and is being written down, so it is written once. */
  private readonly marking = new Set<string>()
  /**
   * Queued work the orchestrator is being answered about now: a hold found in
   * the look after its change is written down as ever, and goes in the answer
   * it is reading rather than in a second message a turn later.
   */
  private readonly answering = new Set<string>()
  /** What would collide, told on the same pass (`forecast.ts`). */
  private readonly forecast: Forecast
  /** Projects whose checkout the last look could not read, said once until one can. */
  private readonly unread = new Set<string>()
  /** Work from outside waiting its turn on an unknown plan, and what was said of it. */
  private readonly waitSaid = new Map<string, string>()
  /** The work whose start was refused for want of a node, said once until it starts (`NO_NODE`). */
  private readonly nodeWaitSaid = new Set<string>()
  /** What was said of work none of its project's links can run, by task (`NoLinkRuns.key`). */
  private readonly linkWaitSaid = new Map<string, string>()
  /** What each piece of queued work was last said to wait on for its needs (`needs.ts`): said once a reason. */
  private readonly needsSaid = new Map<string, string>()

  constructor(wire: Wiring, deps: QueueDeps) {
    this.wire = wire
    this.deps = deps
    this.forecast = new Forecast(wire, {
      tell: (text, project) => deps.orchestrator(project).tell(text),
      news: (said, project) => deps.orchestrator(project).note(said),
      said: (text, project) => this.said(text, project),
    })
  }

  /**
   * There is no pause-everything button: pausing is done to one piece of work,
   * beside its name. The whole queue can still be held from the orchestrator
   * (`tade_queue_change` with a project and no task).
   */
  actions(): Actions {
    return {
      ...Object.fromEntries(
        CHANGES.map((change) => [`queue-${change}:`, (task: string) => this.change(task, change)]),
      ),
      'queue-plan': () => {
        this.wire.put(showPlan(this.wire.state))
        this.wire.draw()
      },
      // How much of the tree the queue is showing, remembered for the project
      // it was pressed in. The `timed` switch that stood beside it went with
      // the split: the argument is `QueueView`'s.
      'queue-scope:': (name) => {
        const scope = QUEUE_SCOPES.find((one) => one === name)
        if (scope) this.wire.put(showQueue(this.wire.state, { scope }))
        this.wire.draw()
      },
    }
  }

  menus(): Menus {
    return {
      'queue-size': {
        title: () => 'Start on which size?',
        items: sizeItems,
        choose: ({ id }, item) => this.change(id, 'start', TaskSize.parse(item)),
      },
    }
  }

  /**
   * Start whatever queued work is ready, and say what is held. By rule, on
   * every look at the tasks: a plan keeps going whether or not the orchestrator
   * is busy, or there at all. One pass at a time, so nothing starts twice.
   */
  advance(): Promise<string[]> {
    this.advancing ??= this.doAdvance().finally(() => {
      this.advancing = null
    })
    return this.advancing
  }

  /**
   * Work held for what it needs of the machine (`QueueFacts.unmet`) is never
   * written — no answer of anybody's clears it, a machine with the label does
   * — so it is said here, on screen and to the orchestrator, once a reason:
   * its sentence names which labels and which machine lacks them, so it can
   * put the work where they are (`tade_server_act add`) or tell the person.
   */
  private sayNeeds(item: Queued, state: ReturnType<typeof queueStateOf>, facts: QueueFacts): void {
    const because =
      state.kind === 'held' && state.on === null && item.needs?.length
        ? facts.unmet?.(item.needs)
        : null
    if (!because || state.kind !== 'held' || state.because !== because) {
      this.needsSaid.delete(item.task)
      return
    }
    if (this.needsSaid.get(item.task) === because) return
    this.needsSaid.set(item.task, because)
    this.said(`${item.task} waits: ${because}`, item.task)
    this.deps.orchestrator(item.task).note(`${item.task} waits for a machine: ${because}`, {
      about: [{ kind: 'parked', task: item.task }],
    })
  }

  private async doAdvance(): Promise<string[]> {
    const live = this.wire.live
    if (!live) return []
    const transcript = this.wire.state.transcript
    const items = live.queued.filter(
      (item) => !this.starting.has(item.task) && !this.handing.has(item.task),
    )
    // What the tree says now, for whatever is about to start in it: `touches`
    // was one person's reading of the code when the work was planned, and
    // agents have been changing files ever since. Looked at here, at the
    // moment of starting, because that is the moment it is true.
    await live.lookAtTrees(items).catch(() => {})
    const facts = live.queueFacts()
    for (const [project, seen] of facts.reality ?? []) {
      if (seen.unread === undefined) this.unread.delete(project)
      else if (!this.unread.has(project)) {
        this.unread.add(project)
        this.said(unreadSays(project, seen.unread), project)
        this.deps.orchestrator(project).note(unreadSays(project, seen.unread))
      }
    }
    for (const item of items) {
      const state = queueStateOf(item, facts)
      this.sayNeeds(item, state, facts)
      if (state.kind !== 'held') continue
      // A start that failed wrote its own hold when it failed; what waits on
      // trouble and what the tree moved under are written here.
      const how =
        state.on !== null
          ? { on: state.on }
          : state.changed
            ? { changed: state.changed, by: state.by ?? [] }
            : null
      if (!how) continue
      if (holdSaid(item.task, state, facts.events)) continue
      await this.wire.opts.client.holdQueued(item.task, state.because, how).catch(() => {})
      this.said(`${item.task} is held: ${state.because}`, item.task)
      if (this.answering.has(item.task)) continue
      // Who answers is read now, not at start: Settings replaces the config.
      const told = {
        holds: this.wire.opts.config.queue.holds,
        working: facts.reality?.get(item.project)?.working ?? [],
      }
      this.tellHeld(item.task, heldMessage(item.task, state, told))
      // Read again against what moved, off the queue's pass: told only if
      // something stood out, after the hold itself (`plan-advice.ts`).
      if (state.changed && state.changed.length > 0) {
        void adviceOnHeld(
          this.wire,
          {
            task: item.task,
            project: item.project,
            prompt: item.start.prompt,
            touches: item.start.touches,
          },
          state.changed,
          state.by ?? [],
        ).then((advice) => {
          if (advice.stood) {
            tellOrKeep(
              wireAbout(this.wire, item.task),
              this.deps.orchestrator(item.task),
              advice.lines.join('\n'),
              `what Jev read about ${item.task}`,
              { about: [{ kind: 'parked', task: item.task }] },
            )
          }
        })
      }
    }
    // Room only where a project says how many may run: the queue waits for a
    // slot rather than failing the start the way a limit used to. A finished
    // task's agent is not counted, lane open or not (`atOnceIn`). An agent on its
    // way back is, which no run lists yet: what was working when the window
    // closed gets its room back before anything new is given it.
    const room = new Map<string, number>()
    const running = [
      ...this.wire.opts.client.runs().map((run) => run.task as string),
      ...this.deps.comingBack(),
    ]
    for (const project of Object.keys(this.wire.opts.config.projects)) {
      const most = answersFor(this.wire.opts.config, project).max_parallel
      if (!most) continue
      room.set(project, most - atOnceIn(project, running, facts.finished))
    }
    const started: string[] = []
    // What came from outside this machine is asked again here, for the reason
    // the trees are: a grant is permission at the moment of acting, and a
    // request can be closed, rewritten or un-granted while its task waits.
    const intake = intakeFrom(facts.events)
    // While a plan is unknown, one request from outside runs at a time to make
    // it known, and this is the one running, if any (`planTooTight`).
    let probing = probingNow(this.wire, intake, facts.finished)
    // In the order last written for it, which is a fact in the journal like
    // every other choice about the queue. The rule is unchanged: what starts
    // is what `readyToStart` says is ready, as far as there is room.
    for (const task of readyToStart(inWrittenOrder(items, facts.events), facts, room)) {
      const seen = items.find((one) => one.task === task)
      const worktree = live.worktreeOf(task)
      if (!seen || !worktree) continue
      // What it waits on, and whether it is parked, read once more out of its
      // task file at the moment of starting: the look these items came from may
      // have begun before a wait or a park was written on it, and one read a
      // moment late must still hold.
      let onFile: StartCondition | undefined
      let parked = false
      try {
        const file = await readTaskFile(this.wire.opts.home, task)
        onFile = file?.start
        parked = file?.parked === true
      } catch (err) {
        // Not started on a look that may be stale, and said once, as a wait
        // is: nobody has to answer it, and the next look reads the file again.
        const because = `its task file could not be read again before starting (${why(err)}), so the next look tries again`
        if (this.waitSaid.get(task) !== because) {
          this.waitSaid.set(task, because)
          this.said(`${task} waits: ${because}`, task)
          this.deps
            .orchestrator(task)
            .note(`${task} waits: ${because}`, { about: [{ kind: 'parked', task }] })
        }
        continue
      }
      if (parked) continue
      const item = onFile ? { ...seen, start: onFile } : seen
      if (onFile && queueStateOf(item, facts).kind !== 'ready') continue
      const outside = intakeOf(intake, task)
      const { says, verified } = outside
        ? await intakeStarting(this.wire, outside, task, worktree, probing)
        : { says: null, verified: null }
      if (says?.kind === 'waits') {
        // Not a hold: nobody has to answer it, and the next look decides again.
        if (this.waitSaid.get(task) !== says.because) {
          this.waitSaid.set(task, says.because)
          this.said(`${task} waits: ${says.because}`, task)
          this.deps
            .orchestrator(task)
            .note(`${task} waits: ${says.because}`, { about: [{ kind: 'parked', task }] })
        }
        continue
      }
      this.waitSaid.delete(task)
      if (says?.kind === 'held') {
        await this.holdStart(task, says.because, false, facts.events)
        continue
      }
      // A removal or a rewrite may have begun while we asked about this start.
      if (this.handing.has(task)) continue
      this.starting.add(task)
      // Let through to make a plan known says so, since nothing else would.
      const whose = whyStarting(item, facts, (id) => this.deps.deviceName?.(id) ?? null)
      const because = says?.kind === 'probe' ? `${whose} — ${says.because}` : whose
      try {
        const lane = await this.wire.opts.client.startQueued({
          task,
          worktree,
          why: because,
          ...(verified ? { verified } : {}),
          from: startFrom(
            item.start.after,
            live.upstream,
            live.baseOf(task),
            item.project,
            item.start.from,
          ),
        })
        started.push(task)
        this.nodeWaitSaid.delete(task)
        this.linkWaitSaid.delete(task)
        if (outside) probing ??= task
        this.startNumber.set(task, ++this.starts)
        // A person's start past the limit says so, beside the journal's `over`.
        const past = lane.over ? pastLimitSays(item.project, lane.over) : null
        if (past) this.pastSaid.set(task, `${task} ${past}`)
        const answer = [because, lane.passed, lane.routeNote, past].filter(Boolean).join('; ')
        this.deps.orchestrator(task).note(`started ${task}: ${answer}`)
        this.said(`started ${task}: ${answer}`, task)
      } catch (err) {
        this.starting.delete(task)
        // Parked since this pass looked — a watch, a template or intake parks
        // what it makes straight after making it — is refused by the start
        // door and is not a failed start: the park already holds it, and a
        // `start: failed` hold written for it outlives the park, so the work
        // stayed held after it was decided and picked up.
        if ((await readTaskFile(this.wire.opts.home, task))?.parked) continue
        if (err instanceof ScheduledRouteHold) {
          await this.holdStart(task, err.message, err.plan, facts.events)
          continue
        }
        // None of its project's links can run it now: it waits, held by why
        // (`linkWait`), and is tried again. Said once a reason, to both.
        if (err instanceof NoLinkRuns) {
          if (this.linkWaitSaid.get(task) !== err.key) {
            this.linkWaitSaid.set(task, err.key)
            this.said(`${task} waits: ${err.message}`)
            this.deps.orchestrator().note(`${task} waits: ${err.message}`)
          }
          continue
        }
        // Refused for want of a node — the server's node was between links,
        // a reinstall restarting it — is no failed start: the `nowhere` hold
        // has it while none is linked, and the next look starts it once one
        // is (`troubleStarting`). Said once, as a wait is.
        if (why(err) === NO_NODE) {
          if (!this.nodeWaitSaid.has(task)) this.said(`${task} waits: ${NO_NODE}`, task)
          this.nodeWaitSaid.add(task)
          continue
        }
        // Refused at the limit — something else took the room between this
        // look and the start, a hand start beside the queue's — is no failed
        // start either: it is ready, and starts once there is room again.
        if (isNoRoom(why(err))) continue
        // Refused for what it needs of the machine — its labels went between
        // the look and the start — is the `unmet` hold's, which the next look
        // says, and clears by itself once a machine has them (`needs.ts`).
        const needs = live.queued.find((one) => one.task === task)?.needs ?? []
        if (err instanceof NeedsUnmet || (needs.length > 0 && live.queueFacts().unmet?.(needs)))
          continue
        // Held with why, and said: work that silently never starts looks like waiting.
        await this.wire.opts.client.holdQueued(task, why(err), { start: 'failed' }).catch(() => {})
        this.said(`${task} could not start: ${why(err)}`, task)
        const held = { because: `it could not start: ${why(err)}` }
        const told = { holds: this.wire.opts.config.queue.holds }
        this.tellHeld(task, heldMessage(task, held, told))
      }
    }
    if (started.length > 0) await live.refresh()
    await this.forecast.look()
    // Drawn where it did something: what it says goes in the conversation
    // (`said`), and a beat with nothing ready — nearly every beat — says nothing.
    if (started.length > 0 || this.wire.state.transcript !== transcript) this.wire.draw()
    return started
  }

  /**
   * A choice about queued work made in the window: written down as yours, and
   * acted on at once rather than at the next look — pressing Start and waiting
   * two seconds for anything to happen reads as broken.
   */
  async change(task: string, change: string, size?: TaskSize): Promise<void> {
    // Queued work on another machine: the same press, carried there.
    if (isThere(task)) {
      const door = this.deps.there?.()
      if (door) return door.fromTaskMenu(task, `queue-${change}`)
      notify(this.wire, `this window does not link to ${refOf(task).machine}`)
      this.wire.draw()
      return
    }
    if (change === 'after' || change === 'retell') {
      this.ask(task, change)
      return
    }
    try {
      if (change === 'start' && size === undefined) {
        const { current, choices } = await taskStartSizes(this.wire, task)
        askStartSize(this.wire, { for: 'queue', id: task }, choices, current)
        return
      }
      // "Do this one first" is an order written like any other: this task in
      // front of whatever order the queue is already in.
      const live = this.wire.live
      const order =
        change === 'first' && live ? orderFirst(live.queued, live.queueFacts().events, task) : []
      const answer =
        change === 'remove'
          ? await this.removeQueuedExactly(task)
          : await this.tools().change(
              change === 'first'
                ? { change: 'order', order, by: 'you' }
                : { task, change, by: 'you', ...(size ? { size } : {}) },
            )
      notify(this.wire, answer)
    } catch (err) {
      this.wire.note(err)
    }
    this.wire.draw()
  }

  /** A task's own rule met — an idle turn, committed work, a merge — written down, once. */
  async recordRulesMet(): Promise<void> {
    for (const { task, rule } of this.wire.live?.rulesMet ?? []) {
      if (this.marking.has(task)) continue
      this.marking.add(task)
      await this.wire.opts.client.markDone(task, { by: 'rule', rule }).catch(() => {})
    }
  }

  /** What the orchestrator's queue tools do, answered from this window. */
  tools(): QueueTools {
    return {
      advance: () => this.advance(),
      describe: async (hears) => {
        await this.wire.live?.refresh()
        const live = this.wire.live
        if (!live) return 'Tade is still opening.'
        const now = this.wire.now()
        const heard = <T extends { project: string }>(all: readonly T[]) =>
          hears ? all.filter((one) => hears(one.project)) : all
        const schedules = heard(this.deps.schedules.views())
        return [
          describeQueue(heard(live.queued), live.queueFacts(), clockOf),
          ...(schedules.length > 0
            ? [
                '',
                'Automations:',
                ...schedules.map((one) => describeSchedule(one, (at) => whenShort(at, now))),
              ]
            : []),
        ].join('\n')
      },
      schedule: (req) => this.deps.schedules.set(req),
      // Through the queue's own doors: a wait, a removal, a pass that starts it.
      decide: (req) => decideProposal(this.wire, this.tools(), req),
      leftovers: (req) => decideLeftovers(this.wire, this.tools(), req),
      change: async (req) => {
        if (req.size && (req.schedule || req.change !== 'start')) {
          throw new Error(
            'size is for starting a queued task; set a schedule’s size on the schedule itself',
          )
        }
        if (req.schedule) return this.changeSchedule(req)
        const change = QUEUE_CHANGES.find((one) => one === req.change)
        // The workbench refuses these too; the window is what can say what
        // there is to name.
        if (!req.task && ONE_PIECE.has(req.change)) {
          throw new Error(
            unnamedSays(
              req.change,
              (this.wire.live?.queued ?? []).map((one) => one.task),
            ),
          )
        }
        if (req.dependents && req.change !== 'remove') {
          throw new Error(
            `dependents says what becomes of what waited on work being removed, so it goes with remove, not ${req.change}`,
          )
        }
        if (req.change === 'remove') return this.remove(req.task, req.by, req.dependents, req.why)
        if (!change) {
          throw new Error(
            `${req.change} is not something to do to queued work: ${[...QUEUE_CHANGES, 'remove'].join(', ')}`,
          )
        }
        // An order is written down like every other choice about the queue,
        // and changes only which of what is already ready goes first.
        const order =
          change === 'order'
            ? (req.order ?? []).filter((task) =>
                (this.wire.live?.queued ?? []).some((one) => one.task === task),
              )
            : []
        if (change === 'order' && order.length === 0) {
          throw new Error(
            `nothing in that order is queued work${req.order?.length ? ` (${joined([...req.order])})` : ''}: say which queued tasks come first`,
          )
        }
        // Starting parked work picks it up (`pickUpToStart`), and the answer
        // says so, since nothing else would: the park is gone by the time the
        // queue has looked again.
        const pickedUp =
          change === 'start' &&
          (this.wire.live?.queued ?? []).some((one) => one.task === req.task && one.parked)
        const since = this.starts
        const write = () =>
          this.wire.opts.client.changeQueued({
            ...(req.task ? { task: req.task } : {}),
            ...(req.project ? { project: req.project } : {}),
            ...(change === 'order' ? { order } : {}),
            ...(change === 'after'
              ? { after: req.after ?? [], replace: req.replace === true }
              : {}),
            ...(change === 'retell' && req.prompt !== undefined ? { prompt: req.prompt } : {}),
            ...(change === 'retell' && req.touches ? { touches: req.touches } : {}),
            ...(change === 'start' && req.said ? { said: req.said } : {}),
            ...(change === 'start' && req.size ? { size: req.size } : {}),
            change,
            by: req.by ?? 'orchestrator',
            // `you` here is a press in this window: the CLI says itself.
            ...(req.by === 'you' ? { door: 'window' as const } : {}),
          })
        // A start is written as two lines where the work is parked, so it is
        // left alone across both (`startAlone`), as a removal's waits are
        // while they are handed on (`handOn`).
        if (change === 'start' && req.task && this.starting.has(req.task)) {
          throw new Error(`${req.task} is already starting`)
        }
        const written =
          change === 'start' && req.task
            ? await startAlone(this.wire, req.task, write)
            : await write()
        // Answered with where things stand once the queue has looked again,
        // never with what the change meant to do: the piece it was about, the
        // pieces of an order, or a whole queue let go again. A whole queue
        // paused is one sentence and needs no list saying so of each piece.
        const about = req.task
          ? [req.task]
          : change === 'order'
            ? order
            : change === 'resume'
              ? (this.wire.live?.queued ?? [])
                  .filter((one) => !req.project || one.project === req.project)
                  .map((one) => one.task)
              : []
        const started = await this.settle(about, since, req.by)
        const lead =
          change === 'order'
            ? `Done: ${joined(order)}, in that order, as each becomes ready.`
            : req.task
              ? pickedUp
                ? `Done: ${req.task} is picked up.`
                : 'Done.'
              : `Done: ${req.project ? `${req.project}'s queue` : 'the queue'} is ${change === 'pause' ? 'paused' : 'back on'}.`
        // What a wait or a retell wrote is answered out of the task file it
        // wrote, never out of the last look's copy of it, which may have begun
        // before the change or come back unknown and left the one before it
        // standing. On 2026-11-23 answering from that read "Done" beside every
        // wait but the one just added, again and again, and the orchestrator
        // re-sent the list with replace and lost the waits it had not repeated.
        const fresh =
          written && req.task && !started.includes(req.task)
            ? await this.queuedNow(req.task)
            : { item: null }
        const now = this.nowOf(
          about.filter((one) => !started.includes(one)),
          fresh.item,
        )
        const past = started.flatMap((one) => {
          const line = this.pastSaid.get(one)
          return line ? [`${line}.`] : []
        })
        // A wait on work that has already finished holds nothing, and is said,
        // since "waits on" names only what still holds it.
        const finished =
          change === 'after' && req.task && written
            ? alreadyFinishedSays(this.finishedOf(req.task, req.after ?? [], written))
            : null
        // The orchestrator's own start waits for room like the queue's: it is
        // told what takes it past the limit, which is the person's to ask.
        const room =
          change === 'start' && req.task && !started.includes(req.task) && !req.said
            ? this.roomSays(req.task)
            : null
        return [
          changedSays(lead, started, now),
          ...(fresh.trouble ? [fresh.trouble] : []),
          ...(finished ? [finished] : []),
          ...past,
          ...(room ? [room] : []),
        ].join(' ')
      },
      plan: async (asked) => {
        // Checked against what the projects are already on, which no plan can
        // see: agents working now, and work an earlier plan left to start.
        // Every repository the plan reaches into, since it may reach several.
        const reaches = projectsIn(asked)
        const busy = planBusyOf(this.wire.live?.tasks ?? [], reaches)
        const plan = asked
        const since = this.starts
        // Work runs here: a plan naming another machine for an agent is refused.
        const made = await this.wire.opts.client.planTasks(plan, 'orchestrator', busy)
        // Read by itself while the plan settles, and never waited for: advice
        // that is back in time goes in the answer, and advice that is not
        // follows it only if something stood out (`plan-advice.ts`).
        const advising = startAdvice(adviceOnPlan(this.wire, plan, made.made))
        // Settled like any other change: `refresh` and `advance` hand back the
        // look and the pass under way, which read the queue before the plan was
        // in it, and the answer said "Queued" about work the next beat started.
        // Every start since the plan was written counts, by whichever pass.
        // Nothing is `answering`: what a plan's pass holds is told as ever.
        const ours = new Set(made.made.map((task) => task.id))
        const started = (await this.settle([], since)).filter((task) => ours.has(task))
        const live = this.wire.live
        const facts = live?.queueFacts()
        const waiting = made.made
          .map((task) => task.id)
          .filter((task) => !started.includes(task))
          .map((task) => {
            const item = live?.queued.find((one) => one.task === task)
            return {
              task,
              state:
                item && facts ? describeQueueState(queueStateOf(item, facts), clockOf) : 'queued',
            }
          })
        const answer = planAnswer({
          projects: reaches.filter((project) => made.made.some((task) => task.project === project)),
          ...(plan.effort ? { effort: plan.effort } : {}),
          made: made.made.map((task) => task.id),
          started,
          waiting,
          warnings: made.warnings,
        })
        return joinAdvice(answer, advising, (text) =>
          tellOrKeep(
            wireAbout(this.wire, made.made[0]?.project ?? null),
            this.deps.orchestrator(made.made[0]?.project ?? null),
            text,
            'what Jev read in a plan',
          ),
        )
      },
    }
  }

  /** What `queue_change` does when it names a schedule rather than a task. */
  private async changeSchedule(req: {
    schedule?: string
    change: string
    name?: string
    said?: string
    by?: 'you' | 'orchestrator'
  }): Promise<string> {
    const id = req.schedule ?? ''
    const by = req.by ?? 'orchestrator'
    // A watch paused past its hourly cap resumes on the person's word
    // (`watch-cap.ts`): the orchestrator passes their line, checked here.
    const one = this.wire.opts.client.schedules().find((each) => each.id === id)
    if (req.change === 'resume' && by === 'orchestrator' && one && isCapped(one)) {
      await theirLine(
        { log: this.wire.opts.client.log },
        req.said ?? '',
        'word to resume it',
        `${one.name} went past its hourly cap, so it is back on only on the person's word: pass the line of theirs that asks for it, word for word, as said — and where they have not said one, ask them`,
      )
    }
    if (req.change === 'start') {
      const name = this.wire.opts.client.schedules().find((each) => each.id === id)?.name ?? id
      const said = await this.deps.schedules.runNow(id, true)
      return said ? `${said}.` : `${name} ran now.`
    }
    if (
      req.change === 'rename' ||
      req.change === 'pause' ||
      req.change === 'resume' ||
      req.change === 'remove'
    ) {
      const kept = await this.wire.opts.client.changeSchedule({
        id,
        change: req.change,
        by,
        ...(req.name ? { name: req.name } : {}),
      })
      this.wire.draw()
      return req.change === 'remove'
        ? `${id} is removed.`
        : `${kept?.name ?? id} is ${req.change === 'rename' ? 'renamed' : req.change === 'pause' ? 'paused' : 'back on'}.`
    }
    throw new Error(
      `${req.change} is not something to do to a schedule: start, pause, resume, rename, remove`,
    )
  }

  /** The same removal as the queue's menu, but never remove work that has started since the press. */
  async removeQueuedExactly(task: string): Promise<string> {
    // Keep queue passes out while checking the task file and taking it out.
    if (this.starting.has(task) || this.handing.has(task)) {
      throw new Error(`${task} is already being changed in the queue`)
    }
    this.handing.add(task)
    try {
      const { item, trouble } = await this.queuedNow(task)
      if (item === null) throw new Error(trouble ?? `${task} is not queued any more`)
      return await this.remove(task, 'you', 'hold', 'queued work removed from a device')
    } finally {
      this.handing.delete(task)
    }
  }

  /**
   * Take one piece of queued work away, with its worktree and its branch, and
   * say what became of what waited on it. With `hold`, the default, each is
   * held on the removal until somebody answers it; with `inherit` each waits
   * on what the removed one waited on instead (`handOnWaits`), so taking one
   * task out of a chain holds nothing after it.
   */
  private async remove(
    task: string | undefined,
    by?: 'you' | 'orchestrator',
    dependents: 'hold' | 'inherit' = 'hold',
    why = 'queued work removed',
  ): Promise<string> {
    if (!task) throw new Error('remove is for one piece of work: say which')
    const facts = this.wire.live?.factsOf(task)
    const worktree = this.wire.live?.worktreeOf(task)
    if (!facts || !worktree) throw new Error(`there is no queued work called ${task}`)
    const waited = (this.wire.live?.queued ?? [])
      .filter((one) => one.task !== task && one.start.after.some((dep) => dep.task === task))
      .map((one) => one.task)
    const root = this.wire.opts.config.projects[facts.project]?.root
    let off = ''
    const removing = async () => {
      // Off the list at once, as an agent's removal is (`Agents.removeAll`),
      // and back on it if it could not go.
      const live = this.wire.live
      live?.hide([task])
      try {
        const result = await this.wire.opts.client.removeTask({
          root: root ? expandHome(root) : worktree,
          worktree,
          branch: facts.branch,
          task,
          force: true,
          by: by ?? 'orchestrator',
          why,
        })
        if (!result.removed) throw new Error(result.reason)
        if (result.offMain) off = ` ${result.offMain}.`
        if (result.kept) off += ` ${keptSaid(result.kept)}.`
        live?.removed([task])
      } catch (err) {
        live?.unhide([task])
        throw err
      }
    }
    // Every removal of unstarted work on record was followed by a plan for the
    // same work under a new name, so the orchestrator is told what changes it
    // in place (`inPlaceSays`); a person who pressed Remove meant it.
    const unstarted =
      by !== 'you' && (this.wire.live?.queued ?? []).some((one) => one.task === task)
    const said = (answer: string) => (unstarted ? inPlaceSays(answer, task) : answer) + off
    if (dependents === 'inherit') return said(await this.handOn(task, waited, by, removing))
    const since = this.starts
    await removing()
    const started = await this.settle(waited, since, by)
    if (waited.length === 0)
      return said(changedSays(`${task} is removed. Nothing waited on it.`, started, []))
    return said(
      changedSays(
        `${task} is removed. ${joined(waited)} waited on it:`,
        started,
        this.nowOf(waited.filter((one) => !started.includes(one))),
      ),
    )
  }

  /**
   * Remove a task and hand its waits on to what waited on it, answered with
   * where each stands once the queue has looked again. Asked of the task
   * files rather than of the last look, which may be a moment behind them.
   */
  private async handOn(
    task: string,
    waited: readonly string[],
    by: 'you' | 'orchestrator' | undefined,
    removing: () => Promise<void>,
  ): Promise<string> {
    for (const one of waited) this.handing.add(one)
    let handed: HandedOn[]
    let since: number
    try {
      // A pass under way read them before they were left alone.
      await this.advancing?.catch(() => {})
      since = this.starts
      handed = await handOnWaits(
        this.wire.opts.client,
        { task, by: by ?? 'orchestrator' },
        removing,
      )
      // Left alone until a look begun after their waits were rewritten has
      // landed. One begun before read them still waiting on the task removed,
      // and the pass it set off once it landed found that task gone and held
      // them on it — after the answer had said they took over its waits.
      await this.wire.live?.refresh()
    } finally {
      for (const one of waited) this.handing.delete(one)
    }
    const about = handed.map((one) => one.task)
    const started = await this.settle(about, since, by)
    const now = this.nowOf(about.filter((one) => !started.includes(one)))
    return handedOnSays(task, handed, started, now)
  }

  /**
   * Look again after a change, and start what it made ready: a pass under way
   * finishes first, and a fresh one reads the change after it. What that pass
   * holds is told to the orchestrator in its answer rather than again a turn
   * later (`answering`); a change made at the keyboard is told as ever.
   *
   * Answered with every start made `since` the change was written, by
   * whichever pass made it. The pass under way may have read the change too —
   * Live hears each journal line as it is appended, and a pass reads its
   * facts after its look at the trees — and then it is that pass that starts
   * the work. Counting only the fresh pass, the answer to a start that had
   * worked was "not queued any more", beside another suite whose load kept
   * the look slow enough to straddle the change.
   */
  private async settle(
    about: readonly string[],
    since: number,
    by?: 'you' | 'orchestrator',
  ): Promise<string[]> {
    const quiet = by === 'you' ? [] : about
    for (const task of quiet) this.answering.add(task)
    try {
      await this.advancing?.catch(() => {})
      // A look begun after the change, never the one under way: the beat's
      // look had often read the task files before the change was written, and
      // the pass after it then read every wait but the one just added.
      await this.wire.live?.refresh()
      await this.advance()
    } finally {
      for (const task of quiet) this.answering.delete(task)
    }
    return [...this.startNumber]
      .filter(([, number]) => number > since)
      .sort(([, one], [, other]) => one - other)
      .map(([task]) => task)
  }

  /**
   * Why a start the orchestrator wrote waits where a person's would not: its
   * project is at `max_parallel`, and only their words take it past.
   */
  private roomSays(task: string): string | null {
    const live = this.wire.live
    const item = live?.queued.find((one) => one.task === task)
    const limit = item ? answersFor(this.wire.opts.config, item.project).max_parallel : undefined
    if (!live || !item || !limit) return null
    if (queueStateOf(item, live.queueFacts()).kind !== 'ready') return null
    return `${item.project} is at its limit of ${limit}: a start the person asks for goes past it, so pass their words asking for it as said.`
  }

  /**
   * Where each piece of queued work stands now, in a sentence each — `fresh`,
   * where given, as its task file says it now rather than as the last look did.
   */
  private nowOf(tasks: readonly string[], fresh: Queued | null = null): string[] {
    const live = this.wire.live
    if (!live) return []
    const facts = live.queueFacts()
    return tasks.map((task) => {
      const item = fresh?.task === task ? fresh : live.queued.find((one) => one.task === task)
      return nowSays(task, item ? queueStateOf(item, facts) : null, clockOf)
    })
  }

  /**
   * One piece of queued work as its task file says it is now, null where it
   * is not queued work any more, or why its file could not be read back. Read off the file rather than the last
   * look, which may be a look begun before the change that is being answered.
   */
  private async queuedNow(task: string): Promise<{ item: Queued | null; trouble?: string }> {
    let file: Awaited<ReturnType<typeof readTaskFile>>
    try {
      file = await readTaskFile(this.wire.opts.home, task)
    } catch (err) {
      // The change is written; only reading it back failed, and the answer says so.
      return {
        item: null,
        trouble: `Its task file could not be read back (${why(err)}), so where it stands is as the last look saw it: tade_queue reads it again.`,
      }
    }
    if (!file?.start || this.wire.opts.client.runs().some((run) => run.task === task)) {
      return { item: null }
    }
    const seen = this.wire.live?.queued.find((one) => one.task === task)
    return {
      item: {
        task,
        project: seen?.project ?? file.project,
        parked: file.parked === true,
        start: file.start,
        ...(seen?.by ? { by: seen.by } : {}),
      },
    }
  }

  /**
   * Which of the waits just asked for hold nothing, because the work is here
   * and finished — and approved, where an approval was asked for too. Named as
   * written (`written`), so a bare name reads as its qualified id.
   */
  private finishedOf(task: string, asked: readonly Wait[], written: StartCondition): string[] {
    const facts = this.wire.live?.queueFacts()
    if (!facts) return []
    const here = task.split('/')[0] ?? ''
    const named = new Set(
      asked.map((dep) => {
        const said = dep.task.trim()
        return said.includes('/') || waitsElsewhere(said) ? said : `${here}/${said}`
      }),
    )
    const approved = written.after.some((dep) => dep.approved) ? approvedFrom(facts.events) : null
    return written.after
      .filter((dep) => named.has(dep.task) && !waitsElsewhere(dep.task))
      .filter((dep) => facts.finished.has(dep.task))
      .filter((dep) => !dep.approved || approved?.has(dep.task) === true)
      .map((dep) => dep.task)
  }

  /**
   * What it waits on, picked from a list that starts from what its task file
   * says now (`panels/waits/`), or what it is told, asked for in a line — so
   * unpicking every wait is waiting on nothing. A prompt of several lines is
   * not put in a one-line field, which would join its lines when it was saved.
   */
  private ask(task: string, change: 'after' | 'retell'): void {
    const item = this.wire.live?.queued.find((one) => one.task === task)
    if (!item) {
      notify(this.wire, `there is no queued work called ${task}`)
      this.wire.draw()
      return
    }
    if (change === 'after') {
      this.wire.put({ ...this.wire.state, panel: waitsPanel(task, item.start.after) })
      this.wire.draw()
      return
    }
    const name = task.split('/').slice(1).join('/')
    const panel = promptPanel(
      'queue-retell',
      `What ${name} is told`,
      'PROMPT',
      item.start.prompt.includes('\n') ? '' : item.start.prompt,
    )
    this.wire.put({ ...this.wire.state, panel: { ...panel, target: task } })
    this.wire.draw()
  }

  /**
   * What the waits panel lists: every task the work could wait on, read off
   * the last look — what its task file says it waits on, the agents at work
   * and the rest of the queue, across every project, since a wait may name
   * work anywhere.
   */
  private waitsView(task: string): WaitsView {
    const live = this.wire.live
    const item = live?.queued.find((one) => one.task === task)
    if (!live) return { task, rows: [] }
    return {
      task,
      rows: waitRowsOf({
        task,
        after: item?.start.after ?? [],
        tasks: live.tasks,
        queued: live.queued,
        finished: new Set(live.queueFacts().finished.keys()),
      }),
    }
  }

  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    return panel?.kind === 'waits' ? { waits: this.waitsView(panel.task) } : {}
  }

  inputs(): PanelInputs {
    const panel = this.wire.state.panel
    return panel?.kind === 'waits' ? { waitRows: this.waitsView(panel.task).rows } : {}
  }

  /**
   * The list picked, saved as the orchestrator's tool saves one: `after`,
   * replacing what it waited on, so nothing waits on itself and nothing on a
   * loop whichever door it came through. A refusal is put back in the panel,
   * in the queue's own words, with what was picked still picked.
   */
  submits(): Submits {
    return {
      waits: async (panel: WaitsPanel) => {
        try {
          const answer = await this.tools().change({
            task: panel.task,
            change: 'after',
            after: panel.picked,
            replace: true,
            by: 'you',
          })
          this.wire.put(acknowledge({ ...this.wire.state, panel: null }, answer, this.wire.now()))
        } catch (err) {
          this.wire.put({ ...this.wire.state, panel: { ...panel, busy: false, error: why(err) } })
        }
      },
    }
  }

  prompts(): Prompts {
    const done = (answer: string) =>
      this.wire.put(acknowledge({ ...this.wire.state, panel: null }, answer, this.wire.now()))
    return {
      'queue-retell': async (panel, text) => {
        const task = panel.target ?? ''
        const door = isThere(task) ? this.deps.there?.() : null
        if (door) return done(await door.retell(task, text))
        done(await this.tools().change({ task, change: 'retell', prompt: text, by: 'you' }))
      },
    }
  }

  /** A preflight refusal is one fact for the queue, the transcript and the orchestrator. */
  private async holdStart(
    task: string,
    because: string,
    plan: boolean,
    events: Parameters<typeof holdSaid>[2],
  ): Promise<void> {
    if (holdSaid(task, { because }, events)) return
    try {
      await this.wire.opts.client.holdQueued(task, because, { start: 'failed' })
    } catch (err) {
      this.wire.note(err)
      return
    }
    this.said(`${task} is held: ${because}`, task)
    const told = { holds: this.wire.opts.config.queue.holds }
    this.tellHeld(task, heldMessage(task, { because, plan }, told))
  }

  /**
   * A hold, told now or kept as news. It is written down by now, so no later
   * look tells it again (`holdSaid`): lost here, nobody would ever hear it.
   */
  private tellHeld(task: string, text: string): void {
    tellOrKeep(wireAbout(this.wire, task), this.deps.orchestrator(task), text, `${task} is held`, {
      about: [{ kind: 'parked', task }],
    })
  }

  /** Something the queue did, where you would look for it. */
  private said(text: string, about: string | null = null): void {
    const wire = wireAbout(this.wire, about)
    wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, text, wire.now())))
  }
}
