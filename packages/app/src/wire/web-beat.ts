import { homedir, uptime } from 'node:os'
import type {
  AgentMark,
  PlanStanding,
  Queued,
  QueueFacts,
  Spend,
  TadeEvent,
  TaskRunTime,
  TaskWorked,
  Watched,
  Workspace,
} from '@tade/core'
import {
  foldOf,
  markOf,
  nextCallLine,
  overridesFrom,
  planStandings,
  signsInAs,
  startOfToday,
  titlesOf,
  writtenOrder,
} from '@tade/core'
import type { JudgeFinding } from '@tade/extensions-core'
import { type Offer, offer, type WorkerCapabilities } from '@tade/harnesses-core'
import {
  type AgentVitalsIn,
  type CheckTreeIn,
  commandOut,
  type DeskIn,
  type DoingIn,
  type IntakeIn,
  type SnapshotInput,
  type SourceIn,
  type TalkIn,
} from '@tade/web'
import { toldAnything } from '@tade/workbench'
import {
  type awayCollections,
  findingIn,
  nothingKnown,
  ranOn,
  type Steering,
  steeringOf,
  type TaskExtra,
  talkIn,
} from '../away.ts'
import { type RunTask, runsIn } from '../away-factory.ts'
import { projectLines } from '../away-lifecycle.ts'
import { sinceOf } from '../away-since.ts'
import type { ActionsView, NoteShown } from '../frame.ts'
import type { ByTask } from '../live.ts'
import { projects } from '../model.ts'
import type { Transcript } from '../transcript.ts'
import type { Wiring } from './context.ts'
import { heldFindings } from './findings.ts'
import { accountChip } from './routes.ts'
import type { CheckRecords } from './web-checks.ts'
import { type DeskRead, desksHeld } from './web-desk.ts'
import { documentsHeld } from './web-documents.ts'
import { knownHere } from './web-lanes.ts'
import { mergesIn } from './web-reviews.ts'

// What the window hands the away view on a beat, and what it reads to build it.
//
// **Out of `web.ts` because it is a different subject.** That file is the
// listener's lifetime, the pairing panel and the beat; this is the one
// function that turns what `Live` holds into the collections the projection is
// built from, plus the two interfaces that say exactly what of `Live` it is
// allowed to read. Keeping them apart is what lets the second be read as a
// list of accessors instead of against a thousand-line class.
//
// Nothing here starts work. Every value is one the window already has for its
// own drawing — `seenActions` is the last look and never a look, `spendToday`
// is a kept fold, and `overridesFrom`/`writtenOrder`/`ranOn`/`documentsHeld` are
// folds over the journal it already holds. **No `git`, no `ps`, no
// `collectStatus`**: a page refresh starts nothing at all
// (`test/wire/away.test.ts` asserts it as a count of calls).

/** What the window hands the away view on a beat. */
export type AwayBeat = Parameters<typeof awayCollections>[0]

/** Everything a projection needs but the device it is for and the lifetime. */
export type AwayHeld = Omit<SnapshotInput, 'reach' | 'lifetime'>

/**
 * How a task's agent may be told something, as its harness says.
 *
 * `offer()` is the one rule every surface in Tade asks — the window's own
 * controls, the orchestrator's tools and voice all go through it — and this
 * is the away view asking it too, so no surface offers what another hides.
 * Nothing is running on the task is a *different* answer from the harness
 * having no way to take a message, and both are refusals with a sentence.
 *
 * **Which harness is read out of the run**, never guessed from a model or a
 * route: a `WorkerHandle` carries the harness its agent actually started on.
 */
export function steeringFor(client: Harnessed, task: string): Steering {
  const run = client.runs().find((one) => one.task === task)
  if (run === undefined) return { how: null, why: 'no agent is running on it' }
  const harness = run.harness ?? ''
  const capabilities = harness === '' ? null : client.capabilitiesOf(harness)
  if (capabilities === null) {
    return { how: null, why: `nothing here knows what ${harness || 'its harness'} can do` }
  }
  return {
    ...steeringOf(offer(capabilities, 'steer', capabilities.steer)),
    // What else the window's own menu asks of the same capabilities, through
    // the same `offer()` (`agentOffers`), so the phone's menu and the
    // window's turn the same items off for the same reason.
    offers: {
      harness,
      model: offeredAs(offer(capabilities, 'model', capabilities.model), 'not offered'),
      thinking: offeredAs(offer(capabilities, 'thinking', capabilities.thinking), 'not offered'),
      accounts: capabilities.accounts,
    },
  }
}

/**
 * `steeringOf` for something other than steering: the harness's own sentence
 * where it wrote one, and the window's menu word where it did not — never
 * "cannot be told anything" about a model.
 */
function offeredAs(offered: Offer, word: string): Steering {
  const steering = steeringOf(offered)
  return steering.how === null && offered.note === null ? { how: null, why: word } : steering
}

/** What `steeringFor` reads of the workbench. Two accessors, both held values. */
export interface Harnessed {
  /**
   * The runs there are. `harness` is optional because a `WorkerHandle` can be
   * one picked up from a window that has since closed, whose harness nothing
   * recorded — and that is `unknown`, which is a refusal with a sentence
   * rather than a default that offers a control.
   */
  runs(): readonly { task: string; harness?: string }[]
  capabilitiesOf(harness: string): WorkerCapabilities | null
}

/** When the machine came up, or null where nothing could say. */
export function upSinceOf(): number | null {
  try {
    const seconds = uptime()
    return Number.isFinite(seconds) && seconds > 0 ? Date.now() - seconds * 1000 : null
  } catch {
    // `unknown`, and never nought: a page drawing "up for 0s" because nothing
    // answered is the one lie that would make the whole panel worthless.
    return null
  }
}

/**
 * The conversation, as the projection takes it — or null where talking from
 * away is off.
 *
 * **Here because it is not part of the world**, which is the bug it fixes: the
 * collections are `nothingYet()` until `Live` has looked once, and a `null`
 * conversation there would tell a phone *talking is not turned on* for the
 * first second of every window. The world and the conversation go stale on
 * different clocks, so they are read in different places.
 */
export function talkFor(
  transcript: Transcript,
  talk: { busy(): boolean; whose(): string },
  on: boolean,
  known?: () => readonly string[],
  /** Tade's home and the home directory, which a path in a call's brief is shortened to. */
  places?: { tade: string | null; home: string | null },
): TalkIn | null {
  if (!on) return null
  return talkIn({ transcript, busy: talk.busy(), whose: talk.whose(), known, places })
}

/** Nothing projected yet: an away view that has had no beat still answers. */
export function nothingYet(): AwayHeld {
  return {
    projects: [],
    tasks: [],
    queue: [],
    // No judge has answered yet: not read, which is not none found.
    findings: null,
    notes: [],
    plans: [],
    // The factory floor, empty for the same reason the rest is: nothing has
    // been looked at yet. Each collection reports its own real count of
    // nought, which the page draws as *nothing read yet* out of the freshness
    // rather than as *no source is turned on*.
    intake: [],
    sources: [],
    runs: [],
    warnings: [],
    machineUpSince: null,
    // Nothing folded yet, so there is no period to name: `unknown`, which the
    // page says by saying nothing rather than by naming a date in 1970.
    spendSince: null,
    // No record read yet: *not looked*, which the page draws as coming.
    checks: null,
    // Overlaid by whoever holds the conversation (`talkFor`): it is not part
    // of the world, so it is not this function's to answer.
    talk: null,
  }
}

/**
 * The beat's own parts, out of the window's held values only.
 *
 * `seenActions` is the last look and never a look; `spendToday` is a kept
 * fold; `overridesFrom`, `writtenOrder`, `documentsHeld` and `ranOn` are folds
 * over the journal the window already has; `planUsage` is what each harness
 * already said. **No `git`, no `ps`, no `collectStatus`** — a page refresh
 * starts no work at all, which is the promise a test asserts as a count of
 * calls (`test/away.test.ts`). A free function over `Wiring`, so the away
 * subject's file is the listener and not this list.
 */
export function partsFrom(
  wire: Wiring,
  live: Held,
  world: Workspace,
  kept: { upSince: number | null; records: CheckRecords; factory: FactoryHeld },
  hiding: ReadonlySet<string> = live.hiding ?? new Set(),
): AwayBeat {
  // `world` is the last status look, before `Live.hide` took a removal off
  // every list. Take what `Live` is hiding out of it, so a beat during removal
  // does not put the row back on every paired device — and only that: kept to
  // `live.tasks` instead, a task whose snapshot had not caught up with the look
  // (or a held world with no snapshots at all) vanished from every device.
  // An empty set is the act's re-check: it reads the same world before hiding,
  // so a removal queued behind three others still knows its row has not moved.
  const shown = shownWorld(world, hiding)
  return beatParts(
    {
      rootLines: live.rootLines,
      queuedClosed: live.queuedClosed,
      overrideLines: live.overrideLines,
      pending: live.pending,
      seenActions: (task) => live.seenActions(task),
      spendToday: () => live.spendToday(),
      queued: live.queued,
      queueFacts: () => live.queueFacts(),
      notes: (project) => live.notes(project),
      tasks: live.tasks,
      marks: new Map(wire.state.panes.map((pane) => [pane.task, markOf(pane)])),
      commandOf: commandsFrom(wire),
      ...(live.stateSince ? { stateSince: (task: string) => live.stateSince?.(task) ?? null } : {}),
      gateWords: live.gateWords,
      doing: doingsOf(wire),
      vitals: vitalsOf(wire, live),
      titles: titlesOf(wire.opts.config),
      plans: planStandings(wire.opts.client.planUsage(), wire.now()),
      machineUpSince: kept.upSince,
      // The period `spendToday` covers, by `startOfToday` — the rule `Live` folds
      // by — so the page's label and its figures can never be of two different days.
      spendSince: startOfToday(wire.now()),
      checks: kept.records.heldNow(wire.opts.home, shown),
      findings: heldFindings(wire),
      desks: desksHeld(wire, live, shown, () => knownHere(wire, wire.opts.config)),
      merges: mergesIn(wire.opts.config),
      projectOrder: projects(wire.state),
    },
    shown,
    (task) => steeringFor(wire.opts.client, task),
    kept.factory,
  )
}

/** The last status look less the tasks `Live` is hiding while their removal goes. */
export function shownWorld(world: Workspace, hiding: ReadonlySet<string>): Workspace {
  if (
    hiding.size === 0 ||
    !world.projects.some((project) => project.tasks.some((task) => hiding.has(task.id)))
  )
    return world
  return {
    ...world,
    projects: world.projects.map((project) => ({
      ...project,
      tasks: project.tasks.filter((task) => !hiding.has(task.id)),
    })),
  }
}

/**
 * What the window says over and under each agent's lane, for the away view to
 * say the same: what it runs on now (`Live.vitals`, what its harness last
 * said), its sign-in as the rule's chip says it (`accountChip`, by the account
 * its run started on), how long it has worked and when its turn began
 * (`Live.workedByTask`), and its tokens over its whole life (`spendByTask`, as
 * its lane counts them: cache reads and writes are input). All of it held
 * already — nothing is asked of a harness or read from a disk here.
 */
export function vitalsOf(
  wire: Wiring,
  live: Held,
): (task: string, ran: { harness: string; account: string }) => AgentVitalsIn {
  const worked = live.workedByTask?.() ?? null
  const spent = live.spendByTask?.() ?? null
  const runs = live.runByTask?.() ?? null
  const sources = wire.opts.client.planUsage()
  const now = wire.now()
  return (task, ran) => {
    const said = live.vitals?.(task) ?? null
    const time = worked?.get(task) ?? null
    const spend = spent?.get(task) ?? null
    const run = runs?.get(task) ?? null
    const input = spend === null ? 0 : spend.input + spend.cacheRead + spend.cacheWrite
    const output = spend?.output ?? 0
    const chip =
      ran.harness === ''
        ? null
        : accountChip(signsInAs(ran.harness), ran.account || null, null, sources, now)
    return {
      model: said?.model ?? null,
      thinking: said?.thinking ?? null,
      context: { tokens: said?.contextTokens ?? null, percent: said?.contextPercent ?? null },
      account:
        chip === null
          ? null
          : {
              label: chip.label,
              left:
                chip.left === null
                  ? null
                  : {
                      percent: chip.left.percent,
                      window: chip.left.window,
                      atMost: chip.left.atMost === true,
                      ago: chip.left.ago ?? null,
                    },
            },
      worked: time === null ? null : { ms: time.ms, unknown: time.unknown, since: time.since },
      tokens: input + output > 0 ? { input, output } : null,
      ...(spend !== null || run !== null ? { row: { spend, run } } : {}),
    }
  }
}

/**
 * Each task's agent's newest tool call, as the window watched it happen
 * (`WorkerSupervisor.doingByTask`, kept in memory and never the journal):
 * where a task has had more than one run, the newest call of any. Raw — what
 * it was about is cleaned in `beatParts`, by the rule an approval's command
 * goes out by. A client with no supervisor (a test's) answers none.
 */
export function doingsOf(wire: Wiring): ReadonlyMap<string, RawDoing> {
  const out = new Map<string, RawDoing>()
  const workers = (wire.opts.client as { workers?: { doingByTask?: () => readonly DoneBy[] } })
    .workers
  if (typeof workers?.doingByTask !== 'function') return out
  for (const agent of workers.doingByTask()) {
    // What it is writing is newer than anything it ran: it has nothing running meanwhile.
    const last: RawDoing | undefined = agent.next
      ? { ...agent.next, about: '', ok: null, next: nextCallLine(agent.next.tool) }
      : agent.did.at(-1)
    if (last === undefined) continue
    const had = out.get(agent.task)
    if (had === undefined || last.at > had.at) out.set(agent.task, last)
  }
  return out
}

/** One tool call as the supervisor keeps it: `about` is still the agent's own words. */
export interface RawDoing {
  at: number
  tool: string
  about: string
  ok: boolean | null
  /** A call it is still writing, in words: nothing of its arguments. */
  next?: string
}

/** What `doingByTask` answers, as far as `doingsOf` reads it. */
interface DoneBy {
  task: string
  did: readonly RawDoing[]
  next?: { at: number; tool: string }
}

/**
 * How the window lets an approval's command out (`commandOut`): with the three
 * places only it knows — where the task works, Tade's home, the home directory
 * — and every key it holds, read once a beat and only where an approval waits.
 */
export function commandsFrom(wire: Wiring): (summary: string, work: string) => string {
  let known: string[] | null = null
  return (summary, work) => {
    if (known === null) known = knownHere(wire, wire.opts.config)
    return commandOut(summary, { work, tade: wire.opts.home, home: homedir() }, known)
  }
}

/**
 * The beat's own parts, built out of what `Live` holds.
 *
 * Here rather than in `app.ts` so the window's wiring stays wiring, and out of
 * held values only: `seenActions` is the last look and never a look,
 * `spendToday` is a kept fold, and `overridesFrom`/`orderFrom`/`ranOn` are
 * folds over the journal the window already has. **No `git`, no `ps`, no
 * `collectStatus`** — a page refresh starts no work at all.
 */
export function beatParts(
  live: Beatable,
  world: Workspace,
  steering: (task: string) => Steering,
  /**
   * The factory floor as the inbox subject already folded it.
   *
   * **Handed in rather than folded here**, for the reason the conversation is:
   * the inbox is a fold of the journal *and the task files*, refolded when a
   * line that could change it is written rather than on every frame, and the
   * subject that owns that fold is the one that draws the window's own INTAKE
   * section. A second fold here would read a task file per request per beat,
   * which is exactly the poll this window does not do.
   */
  factory: FactoryHeld = nothingHandedOver(),
): AwayBeat {
  // Before the journal's lists are read nothing is known about money, which
  // is every task's `null` — never a figure of nought.
  const spend = live.spendToday() ?? { byTask: {} }
  // Every check ever overruled for a task, out of the **whole** journal's
  // override lines: an override written this morning is still one tonight.
  const overrides = overridesFrom(live.overrideLines)
  const queueFacts = live.queueFacts()
  // **Every `run_started`, not the last five hundred lines**: what an agent
  // runs on is written once, when it starts, and an agent started this morning
  // on a busy machine is long out of `live.events` — which drew it as `— · —`.
  const ran = ranOn(queueFacts.events)
  // Folds over the journal the window already holds, each pure: whether an
  // agent is waiting on a question, and whether a task's document is actually
  // there. The state and not the triage — a document somebody has already
  // decided about is still a document that exists, and the phone is saying
  // whether there is one to read, never whether anybody has read it. Every
  // `DOCUMENT_EVENTS` line is in the queue's whole-journal list, which is what
  // `approvedFrom` reads too: a document handed over this morning is still there.
  // The same whole-look approvals `reality.ts` turns into each snapshot's
  // `waiting` bit, including a row an act re-checks while its removal hides it.
  const waiting = new Set(live.pending.map((one) => one.task))
  const written = new Set(
    documentsHeld(queueFacts.events)
      .filter((one) => one.state === 'written')
      .map((one) => one.task),
  )
  // **A task is finished when the journal says so**, which is the rule
  // everywhere else in Tade and is not a state: `deriveState` has no `done`.
  // The page needs it so it never offers to finish what is finished, and
  // `taskRev` carries it so a second `done` from an old screen is refused.
  // Out of the **whole** journal, as the window's own panes have it: the last
  // five hundred lines forget an agent that finished an hour ago, which the
  // window drew `✓` and a phone drew as `blocked`.
  const finished = new Set(queueFacts.finished.keys())
  // How many agents each task has had: what tells one run of a task's agent
  // from the next, so a stop replayed after a reopen is refused rather than
  // stopping the agent somebody opened since. Out of the queue's own events,
  // which are the **whole** journal's — the window's recent five hundred would
  // count differently from the door that re-reads it at the act.
  const starts = startsOf(queueFacts.events)
  // Whose agent was told something, out of the same whole journal: what lets
  // comments sent to a stopped one open it again (`reopens`).
  const told = toldOf(queueFacts.events)
  const extras = new Map<string, TaskExtra>()
  const pending = new Map<string, number>()
  for (const approval of live.pending) {
    pending.set(approval.task, (pending.get(approval.task) ?? 0) + 1)
  }
  for (const project of world.projects) {
    for (const task of project.tasks) {
      const approval = live.pending.find((one) => one.task === task.id) ?? null
      extras.set(task.id, {
        ...nothingKnown(),
        work: live.seenActions(task.id),
        overridden: overrides.some((one) => one.task === task.id),
        spend: spend.byTask[task.id] ?? null,
        ran: ran.get(task.id) ?? nothingKnown().ran,
        // Asked and waiting.
        question: waiting.has(task.id),
        approval:
          approval === null
            ? null
            : {
                id: approval.requestId,
                tool: approval.tool,
                sinceAt: approval.at,
                // **Never the summary itself**: it is the command with this
                // machine's paths in it, so it leaves only through `commandOut`,
                // with where this task works as `.` — and the projection sends
                // even that only to a device that may answer it.
                command: live.commandOf?.(approval.summary, task.worktree) ?? null,
              },
        produced: written.has(task.id),
        finished: finished.has(task.id),
        mark: live.marks?.get(task.id) ?? null,
        // Asked of the harness the run actually started on, through `offer()`
        // — the same rule the window's own controls and the orchestrator's
        // tools ask, so no surface offers what another hides.
        steering: steering(task.id),
        starts: starts.get(task.id) ?? 0,
        told: told.has(task.id),
        since: sinceOf(
          live.stateSince?.(task.id) ?? null,
          approval?.at ?? null,
          queueFacts.finished.get(task.id)?.at ?? null,
        ),
        doing: doingOut(live.doing?.get(task.id), (about) =>
          live.commandOf ? live.commandOf(about, task.worktree) : '',
        ),
        finishSaid: finishOut(queueFacts.finished.get(task.id)?.summary, (said) =>
          live.commandOf ? live.commandOf(said, task.worktree) : '',
        ),
        ...(live.gateWords?.has(task.id) ? { gate: live.gateWords.get(task.id) } : {}),
        ...(live.vitals
          ? { vitals: live.vitals(task.id, ran.get(task.id) ?? nothingKnown().ran) }
          : {}),
      })
    }
  }
  return {
    world,
    titles: live.titles,
    extras,
    pending,
    intake: factory.intake,
    sources: factory.sources,
    // **The runs are folded here and the provenance is handed in**, because
    // the two halves come from different places: which tasks name one effort
    // is the world's answer (`world.projects[].tasks`, with `start.after` for
    // the edges), and which request a run came from is the inbox's. Neither
    // half starts anything: both are values this beat already has. A step's
    // runs are the task's own `starts`, so the two counts can never differ.
    runs: runsIn(runTasks(world, { finished, starts, checks: live, spend }), factory.runFrom),
    queued: live.queued,
    queueFacts,
    // Out of the **whole** journal, which is what the window's own pass starts
    // work in (`inWrittenOrder`) and what a `first` from a phone builds on: an
    // order written five hundred lines ago is still the one the queue honours.
    order: writtenOrder(queueFacts.events),
    notes: live.notes(null),
    plans: live.plans,
    machineUpSince: live.machineUpSince,
    spendSince: live.spendSince,
    // Where each project lives, as the journal's own lines say: a closed one is
    // a row a device can open again, and its generation is in every project's
    // revision. The roots stay in here and never reach a row.
    projectLines: projectLines(live.rootLines),
    closedQueued: live.queuedClosed ?? new Map(),
    checks: live.checks,
    findings: live.findings ? live.findings.map(findingIn) : null,
    desks: live.desks ?? new Map(),
    merges: live.merges ?? false,
    projectOrder: live.projectOrder ?? [],
  }
}

/**
 * What `Away` reads of `Live`: held values, every one of them.
 *
 * Named rather than taking `Live` itself, so the one place that decides what
 * leaves the machine can be read against a list of nine accessors instead of
 * against a thousand-line class — and so a tenth cannot arrive by accident.
 */
export interface Held extends DeskRead {
  /** Every line that wrote where a project lives, from the whole journal. */
  rootLines: readonly TadeEvent[]
  /** How many queued tasks wait in each closed project (`Live.queuedClosed`). */
  queuedClosed?: ReadonlyMap<string, number>
  /** Every line that overruled the checks, from the whole journal (`overrideLine`). */
  overrideLines: readonly TadeEvent[]
  /** The approvals waiting. `summary` is the raw command, read only by `commandOut`. */
  pending: readonly { requestId: string; task: string; tool: string; summary: string; at: number }[]
  world: Workspace | null
  seenActions(task: string): ActionsView | null
  queued: readonly Queued[]
  notes(project: string | null): readonly NoteShown[]
  tasks: readonly { task: string; waiting?: boolean }[]
  /** The tasks taken off every list while their removal goes (`Live.hiding`); none when absent. */
  hiding?: ReadonlySet<string>
  /** What each watch did. */
  watchedOf(schedule: string): Watched
  /** What each task's row says while a gate holds it, longest first (`Live.gateWords`). */
  gateWords?: ReadonlyMap<string, readonly string[]>
  /** When a task's agent last began a state, out of the whole journal (`StateSince`). */
  stateSince?(task: string): number | null
  /** What an agent last said it runs on (`Live.vitals`). */
  vitals?(task: string): {
    model: string | null
    thinking: string | null
    contextPercent: number | null
    contextTokens?: number | null
  } | null
  /** Each task's working time over its whole life (`Live.workedByTask`). */
  workedByTask?(): ByTask<TaskWorked> | null
  /** Each task's spend over its whole life (`Live.spendByTask`). */
  spendByTask?(): ByTask<Spend> | null
  /** Each task's current or latest run and state moment (`Live.runByTask`). */
  runByTask?(): ByTask<TaskRunTime & { stateSince: number | null }> | null
}

/**
 * What `beatParts` needs, so it can be tested without a window.
 *
 * **No `events`**: the window's last five hundred lines are not here, so
 * nothing on a beat can fold a fact out of them that the whole journal would
 * answer differently — every list below is the whole journal's.
 */
export interface Beatable {
  rootLines: readonly TadeEvent[]
  /** How many queued tasks wait in each closed project (`Live.queuedClosed`). */
  queuedClosed?: ReadonlyMap<string, number>
  overrideLines: readonly TadeEvent[]
  pending: readonly { requestId: string; task: string; tool: string; summary: string; at: number }[]
  seenActions(task: string): ActionsView | null
  spendToday(): { byTask: Record<string, Spend> } | null
  queued: readonly Queued[]
  queueFacts(): QueueFacts
  notes(project: string | null): readonly NoteShown[]
  plans: readonly PlanStanding[]
  titles: Readonly<Record<string, string>>
  /** The task snapshots the window already drew, for `waiting`. */
  tasks: readonly { task: string; waiting?: boolean }[]
  /**
   * What the window draws beside each agent (`markOf` over its own panes): the
   * one answer a phone is shown, so the two can never disagree about whether
   * an agent is done, idle, working or wanting you.
   */
  marks?: ReadonlyMap<string, AgentMark>
  /**
   * An approval's command as it may leave the machine, from the summary and
   * where its task works (`commandsFrom`). Absent, no command crosses at all —
   * nor what a tool call was about (`doing`).
   */
  commandOf?: (summary: string, work: string) => string
  /** What each task's row says while a gate holds it, longest first (`Live.gateWords`). */
  gateWords?: ReadonlyMap<string, readonly string[]>
  /** When each task's agent last began a state, out of the whole journal (`StateSince`). */
  stateSince?: (task: string) => number | null
  /** Each task's agent's newest tool call the window watched, raw (`doingsOf`). */
  doing?: ReadonlyMap<string, RawDoing>
  /**
   * What the window says over and under each agent's lane (`vitalsOf`): its
   * model, thinking, context, sign-in, working time and tokens. Absent, none
   * cross.
   */
  vitals?: (task: string, ran: { harness: string; account: string }) => AgentVitalsIn
  machineUpSince: number | null
  /** When `spendToday`'s fold starts, which is the period every figure covers. */
  spendSince: number | null
  /** Every tree's run record as last read (`CheckRecords`), null before the first read. */
  checks: readonly CheckTreeIn[] | null
  /** What the judges last said (`heldFindings`), or null where none reads anything. */
  findings?: readonly JudgeFinding[] | null
  /** What the Desk draws of each project past its tasks (`desksHeld`). */
  desks?: ReadonlyMap<string, DeskIn>
  /** Whether a review may be merged at all (`mergesIn`). */
  merges?: boolean
  /** The project tabs in the window's own order (`projects`): the page draws them so. */
  projectOrder?: readonly string[]
}

/**
 * The factory floor as the inbox subject hands it over.
 *
 * Two already-projected collections and one map. The map is the half the
 * runs fold cannot answer: which request an effort came from, and which
 * published version it was stamped from.
 */
export interface FactoryHeld {
  intake: readonly IntakeIn[]
  sources: readonly SourceIn[]
  /** Effort → the request it came from. Empty for a run nobody asked for from outside. */
  runFrom: ReadonlyMap<string, RunFrom>
}

/** Where one run came from, as the inbox knows it. */
export interface RunFrom {
  item: string
  source: string
  stamp: { name: string; version: number } | null
  /** How many times carrying the request out failed before the run existed. */
  retries: number
}

/** Nothing handed over yet: a window with no inbox fold still answers. */
export function nothingHandedOver(): FactoryHeld {
  return { intake: [], sources: [], runFrom: new Map() }
}

/**
 * How many agents have been started on each task, out of `run_started`.
 *
 * **Two is a retry, and that is the whole of the retry history a step has.**
 * There is no counter anywhere and there must not be one: the journal already
 * says every time an agent started, and a tally kept beside it would be a
 * second answer that goes wrong the first time somebody compacts the log — at
 * which point the honest answer is "as many as the journal still remembers",
 * which is what a fold says and a counter would hide.
 */
export const startsOf: (events: readonly TadeEvent[]) => ReadonlyMap<string, number> = foldOf(
  () => new Map<string, number>(),
  (starts, event) => {
    if (event.type !== 'run_started' || !event.task) return
    starts.set(event.task, (starts.get(event.task) ?? 0) + 1)
  },
)

/**
 * The tasks whose agent was told something, by the workbench's own rule
 * (`toldAnything`): a start that carried a prompt, or a turn. Out of what the
 * queue reads, which carries no turns, so it may only ever say less than the
 * act's own look at the journal (`Agents.tellReopening`) — a control the page
 * leaves off, never one the act then refuses.
 */
export const toldOf: (events: readonly TadeEvent[]) => ReadonlySet<string> = foldOf(
  () => new Set<string>(),
  (told, event) => {
    if (event.task && toldAnything([event])) told.add(event.task)
  },
)

/**
 * Every task that names an effort, at the narrowness `runsIn` asks for.
 *
 * The one thing worth saying about it: **`after` comes off the task file and
 * not off the queue**. `live.queued` holds work that has not started, so a run
 * read from there would lose an edge the moment a step began — and a graph
 * whose arrows disappear as the work progresses is worse than no graph. A
 * `Task` carries `start` whether or not it is still queued.
 */
export function runTasks(
  world: Workspace,
  facts: {
    finished: ReadonlySet<string>
    starts: ReadonlyMap<string, number>
    checks: { seenActions(task: string): ActionsView | null }
    spend: { byTask: Record<string, Spend> }
  },
): RunTask[] {
  const tasks: RunTask[] = []
  for (const project of world.projects) {
    for (const task of project.tasks) {
      if (!task.effort) continue
      const money = facts.spend.byTask[task.id] ?? null
      tasks.push({
        id: task.id,
        project: task.project,
        effort: task.effort,
        state: task.state,
        after: (task.start?.after ?? []).map((one) => ({ task: one.task, why: one.why ?? '' })),
        parked: task.parked === true,
        // The journal's answer, and `merged` with it: there is nothing left for
        // anybody to do with a branch that has landed (`effortsIn`'s own rule).
        finished: facts.finished.has(task.id) || task.state === 'merged',
        runs: facts.starts.get(task.id) ?? 0,
        // An agent is on it *now*, which is what makes it the active step — and
        // it is a count of signals rather than a state, because `working` is
        // `deriveState`'s word and covers a task whose agent has gone quiet.
        active: task.agents.length > 0,
        checks: facts.checks.seenActions(task.id)?.rollup ?? 'unknown',
        review: task.git?.pr?.state ?? null,
        // Nought where nothing was recorded is the projection's to decide, not
        // this file's: `null` here means *this window folded no money for it*.
        usd: money === null ? null : money.usd,
      })
    }
  }
  return tasks
}

/** What was said when a task finished, let out as a command is, or null where nothing was. */
export function finishOut(
  summary: string | undefined,
  clean: (said: string) => string,
): string | null {
  const said = summary?.trim() ?? ''
  return said === '' ? null : clean(said) || null
}

/**
 * A tool call as a row carries it: its name, and what it was about only as
 * `commandOut` lets a command out — paths shortened, credentials taken out —
 * or nothing at all where the window has no way to clean it.
 */
export function doingOut(
  raw: RawDoing | undefined,
  clean: (about: string) => string,
): DoingIn | null {
  if (raw === undefined) return null
  return {
    tool: raw.tool,
    about: raw.about === '' ? '' : clean(raw.about),
    at: raw.at,
    ok: raw.ok,
    ...(raw.next === undefined ? {} : { next: raw.next }),
  }
}
