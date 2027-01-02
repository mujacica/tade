import {
  type AgentMark,
  conflictsOn,
  devServerPorts,
  type Finished,
  foldOf,
  gateSaid,
  markOf,
  modelIn,
  nextCallSaid,
  type PlanStanding,
  type Project,
  type Queued,
  type QueueFacts,
  type QueueState,
  queueStateOf,
  type Reality,
  runFactsOf,
  type Spend,
  type TadeEvent,
  type Task,
  type TaskOrigin,
  taskOrigin,
  UNRECORDED,
  type Workspace,
} from '@tade/core'
import type { JudgeFinding } from '@tade/extensions-core'
import type { Offer } from '@tade/harnesses-core'
import type {
  AgentLane,
  AgentVitalsIn,
  Can,
  Cannot,
  ChatIn,
  CheckTreeIn,
  DeskIn,
  DoingIn,
  FindingIn,
  How,
  IntakeIn,
  NoteIn,
  ProjectIn,
  QueueIn,
  QueueStateIn,
  RunIn,
  SaidFileIn,
  SourceIn,
  TalkIn,
  TaskIn,
} from '@tade/web'
import { chatRev } from '@tade/web'
import { checksIn } from './away-checks.ts'
import { agentLaneOf, closedIn, type ProjectLine, projectAble } from './away-lifecycle.ts'
import type { ActionsView, NoteShown } from './frame.ts'
import { queuedRev } from './queued-rev.ts'
import { type Entry, KEPT_AS, type Transcript, timesSaid, turnOf } from './transcript.ts'

// What the away view is handed, built out of what the window already holds.
//
// **Pure**: `Workspace` in, `SnapshotInput`'s collections out, with the moment
// and the folds passed as arguments. No `node:`, no clock, nothing to await —
// the same rule the window's other pure files are held to, and here it buys
// something specific: the one function that decides what may leave the machine
// can be tested exhaustively against a fixture, without a listener, a socket
// or a browser.
//
// **Nothing is spread.** Every field is written out, because `Workspace`
// carries `project.root` and `task.worktree` — both absolute paths — and
// `Task.agents` carries pids and transcript paths. A projection built by
// taking one of those and leaving things out is only ever as good as the
// leaving-out, and the field somebody adds to `Task` next month arrives on a
// phone by default with nobody having decided it. `@tade/web`'s `input.ts` has
// the argument; this is the side of the boundary that honours it.
//
// **The window never starts work to answer a page.** Everything here is a
// value the window already has for its own drawing: `seenActions` is what the
// last look said and never a look, and a task nobody has looked at reads
// `unknown` — which is first-class and is the honest answer, rather than
// `pass` by omission. The route that warms that cache is the task detail, and
// it belongs to the slice that draws one.

/** What only the window can say about one task, beside what status said. */
export interface TaskExtra {
  /** What the last look at its checks said. Null where nothing has looked. */
  work: ActionsView | null
  /** Whether a red run at its head was overruled. */
  overridden: boolean
  /** The fold of what it spent, or null for nothing recorded. */
  spend: Spend | null
  /** The harness, the model and the sign-in its last run was on. */
  ran: RanOn
  /** Whether its agent asked something and is waiting. */
  question: boolean
  /** The approval waiting: the tool's **name**, and its command only as `commandOut` lets it out. */
  approval: { id: string; tool: string; sinceAt: number; command: string | null } | null
  /** Whether the document it produces has been written. */
  produced: boolean
  /** Whether the journal already says the task is finished. */
  finished: boolean
  /** What the window draws beside it (`markOf` over its pane), or null where it drew none. */
  mark: AgentMark | null
  /** `QueueState`'s own word, or empty for work that is not queued. */
  queue: string
  /** How its agent may be told something, as its harness says. */
  steering: Steering
  /** How many times an agent was started on it, out of `run_started` (`startsOf`). */
  starts: number
  /**
   * Whether its agent was ever told anything (`toldOf`): what lets comments
   * sent to it open it again where it left off. Absent is not told.
   */
  told?: boolean
  /** When its agent began the state it is in (`sinceOf`), or null where nothing says. */
  since?: number | null
  /** Its agent's newest tool call the window saw, cleaned as a command is (`doingFrom`). */
  doing?: DoingIn | null
  /** What was said when it finished, cleaned as a command is; null where nothing was. */
  finishSaid?: string | null
  /** What its row says while a gate holds it, longest first (`Live.gateWords`). */
  gate?: readonly string[]
  /** What the window says over and under its agent's lane (`AgentVitalsIn`); absent where not read. */
  vitals?: AgentVitalsIn
}

/**
 * How a task's agent may be told something, as its harness says.
 *
 * **The away view's own vocabulary and not the harness port's.** `offer()`
 * answers this question for every surface in Tade and answers it as a
 * `Support` plus a note; this is that answer mapped into the three words the
 * wire has (`HOWS`), so a harness gaining a fourth kind of support is a change
 * in `steeringOf` and not a new word on a phone.
 *
 * `how` is null for *cannot*, and then `why` is the sentence beside the
 * control the page turns off — the harness's own `why` where it wrote one,
 * and Tade's where the reason is Tade's.
 */
export interface Steering {
  how: How | null
  why: string
  /**
   * What else its harness lets a person ask of its agent, read off the same
   * capabilities through `offer()` where a run said which harness it is on.
   * Absent where nothing knows, which offers what the window's own menu offers
   * then: everything, refused at the act if the harness says no.
   */
  offers?: AgentAble
}

/** What a harness lets a person ask of a task's agent beyond telling it something. */
export interface AgentAble {
  harness: string
  model: Steering
  thinking: Steering
  /** Whether it can be moved to another account of its harness. */
  accounts: boolean
}

/** Nothing is running, so there is nothing to tell. */
export function notSteerable(why = 'no agent is running on it'): Steering {
  return { how: null, why }
}

/**
 * `offer()`'s answer, in the away view's three words.
 *
 * Here rather than in `@tade/web` because `offer` is the harness port's and
 * the projection may not borrow its vocabulary (R2) — and here rather than
 * in the window's wiring because it is a pure mapping and this is where the
 * pure mapping of what the window holds onto what the page sees lives.
 */
export function steeringOf(offer: Offer): Steering {
  if (!offer.shown) return notSteerable(offer.note ?? 'this harness cannot be told anything')
  switch (offer.support) {
    case 'live':
      return { how: 'now', why: '' }
    case 'idle':
      return { how: 'next-turn', why: offer.note ?? '' }
    case 'restart':
      return { how: 'restart', why: offer.note ?? '' }
    default:
      return notSteerable(offer.note ?? 'this harness cannot be told anything')
  }
}

/**
 * What may be asked of one task right now, and what may not with why.
 *
 * **Possible, never permitted.** Every answer here is about the world — a
 * harness with no way to take a message, an agent that is not running, work
 * already finished, a request that came from outside. What a *device* may do
 * is the gate's (`acts.ts`), asked again at the act against the scopes a
 * person granted at the machine and the origin the request came from. A row
 * that says `can` is still refused where the grant does not allow it, and that
 * is the right way round: the page may not draw a control nothing could carry
 * out, and it may not be the thing that decides who is allowed to press one.
 *
 * **Every verb appears in exactly one of the two lists**, which is what lets
 * the page draw a reason wherever it draws a disabled control instead of
 * leaving a hole somebody has to guess at. `test/away.test.ts` asserts that of
 * the whole of `VERBS`.
 */
export function ableOn(task: AbleFacts): { can: Can[]; cannot: Cannot[] } {
  const can: Can[] = []
  const cannot: Cannot[] = []
  const yes = (verb: string, how: How = 'now'): void => void can.push({ verb, how })
  const no = (verb: string, why: string): void => void cannot.push({ verb, why })

  // Setting work aside and picking it up again, both ways for work from
  // outside the machine too: picking one up is approving it, and a device here
  // is the person (`parked.ts`'s `NotYours`, decided 16 Dec).
  yes('park')

  if (task.approval) yes('answer')
  else no('answer', 'nothing is waiting on an answer')

  // Comments on its change or its document go as one message to it, so by the
  // same rule while it runs. Where it has stopped they are the message it is
  // opened again with, where it left off (`reopen`), as answering its document
  // in the Inbox has one opened again and told — but only an agent that was told something before, and only where
  // opening it is no other act's (`reopens`): one never told anything would
  // take them for its first instruction and start the work, which is a start's.
  // What it was told and has not read yet, read now (`hurry`): by the same rule, as steer's `now`.
  for (const verb of ['steer', 'hurry'] as const) {
    if (task.agents === 0) no(verb, notSteerable().why)
    else if (task.steering.how === null) no(verb, task.steering.why)
    else yes(verb, task.steering.how)
  }
  // A stopped agent has no run to ask how it is told (`steeringFor`), and
  // `agents` still counts its stopped lane: its own lane says (`reopens`). It
  // is told once it is open again, and a harness that will not take it says so.
  const shut = reopens(task)
  for (const verb of ['review', 'annotate'] as const) {
    if (task.agents > 0 && task.steering.how !== null) yes(verb, task.steering.how)
    else if (shut === null) yes(verb, 'reopen')
    // One there that cannot be told says why in its harness's words; one stopped, in ours.
    else no(verb, task.agents > 0 && task.lane !== 'stopped' ? task.steering.why : shut)
  }

  if (task.queue === '') no('queue', 'it is not queued work')
  else yes('queue')
  // Parked work has a place to come back to and takes no turn: putting it back is the act.
  if (task.queue === '') no('place', 'it is not queued work')
  else if (task.parked) no('place', 'it is parked: put it back in the queue first')
  else yes('place')

  if (task.finished) no('done', 'the journal already says it is finished')
  else yes('done')

  // The lifecycle, read off the agent's **own lane** and never off `agents`,
  // which counts a stopped lane as a signal too. `start` brings back one that
  // ran, and starts one that never did.
  if (task.lane === 'running') yes('stop')
  else no('stop', task.lane === 'stopped' ? 'its agent is already stopped' : NEVER_RAN)

  // The rest of the window's own agent menu, each by the rule its item there is
  // drawn by (`menuItems`): what it needs of the lane, and what the harness
  // offers through `offer()`. **Start says nothing to its agent**, so it is
  // refused only where a start would be another act's: work in the queue,
  // whose own Start now is its door, and a stranger's request not yet approved.
  const running = task.lane === 'running'
  if (running) no('start', 'its agent is running')
  else if (task.queue !== '') no('start', 'it is queued work: Start now in its queue starts it')
  else if (task.origin === 'intake' && task.parked && !task.finished) {
    no(
      'start',
      'it came from outside this machine: approving it is its own act, with its own checks',
    )
  } else yes('start')
  yes('remove')
  yes('rename')
  const offers = task.steering.offers
  for (const verb of ['model', 'thinking'] as const) {
    const offered = offers?.[verb] ?? { how: 'now' as How, why: '' }
    if (!running) no(verb, 'its agent is not running')
    else if (offered.how === null) no(verb, offered.why)
    else yes(verb, offered.how)
  }
  // Another account carries the conversation and starts a running agent
  // again there; a stopped one takes it at its next start.
  if (offers !== undefined && !offers.accounts) no('account', 'only one account here')
  else yes('account', running ? 'restart' : 'now')
  // A budget is held only by a server's box: offered in the menu only there
  // (`awayMenuOf`), and refused in words by the workbench anywhere else.
  yes('budget')

  return { can, cannot }
}

/** Why there is no agent to stop or to open again: none ever ran. */
const NEVER_RAN = 'no agent has run on it: Start starts one'

/**
 * Why comments sent to a task whose agent is not running cannot open it again,
 * or null where they can: its agent was told something before, and opening it
 * is nobody else's act — not queued work's, whose own Start now starts it, and
 * not a stranger's request nobody has approved.
 */
export function reopens(
  task: Pick<AbleFacts, 'told' | 'queue' | 'origin' | 'parked' | 'finished' | 'lane'>,
): string | null {
  if (task.lane === 'running') return 'its agent is running'
  if (task.told !== true) return NEVER_TOLD
  return anotherActs(task)
}

/**
 * Why opening a stopped agent that was told before is another act's, or null:
 * queued work's, whose own Start now starts it, or approving a request from
 * outside. The half of `reopens` the door's `toldAnything` does not ask, so
 * the window's Send and a share's ask it at the act (`wire/comments.ts`).
 */
export function anotherActs(
  task: Pick<AbleFacts, 'queue' | 'origin' | 'parked' | 'finished'>,
): string | null {
  if (task.queue !== '') return 'it is queued work: Start now in its queue starts it'
  if (task.origin === 'intake' && task.parked && !task.finished) {
    return 'it came from outside this machine: approving it is its own act, with its own checks'
  }
  return null
}

/** Why comments cannot open an agent nobody told anything: they would be its first instruction. */
export const NEVER_TOLD =
  'its agent was never told anything, so comments do not start it: Start starts it'

/** What `ableOn` reads. Named, so a test can build one without a `Task`. */
export interface AbleFacts {
  parked: boolean
  origin: string
  approval: boolean
  agents: number
  finished: boolean
  queue: string
  steering: Steering
  /** Its agent's own lane, out of `agentLaneOf`. */
  lane: AgentLane
  /** Whether its agent was ever told anything (`TaskExtra.told`). */
  told?: boolean
}

/** What a run was on, as the journal recorded it. Never guessed from a name. */
export interface RanOn {
  harness: string
  model: string
  account: string
}

export function nothingRecorded(): RanOn {
  return { harness: '', model: '', account: '' }
}

/**
 * What each task last ran on, folded out of `run_started`.
 *
 * **Read out of the journal and never out of a model's name or a route's
 * wish**: the provider is the harness's declared answer (`runFactsOf`), and a
 * route is a wish. `UNRECORDED` becomes the empty string, which is how the
 * projection spells *nobody said* — `@tade/web` turns that into `null` and the
 * page draws an em dash.
 */
export const ranOn: (events: readonly TadeEvent[]) => ReadonlyMap<string, RanOn> = foldOf(
  () => new Map<string, RanOn>(),
  (out, event) => {
    if (event.type !== 'run_started' || !event.task) return
    const facts = runFactsOf(event)
    out.set(event.task, {
      harness: said(facts.harness),
      model: said(modelIn(event).name),
      account: said(facts.account ?? ''),
    })
  },
)

/** One project, once its root is not in it. */
export function projectIn(
  project: Project,
  titles: Readonly<Record<string, string>>,
  line: ProjectLine | undefined = undefined,
  desk: DeskIn | null = null,
  merges = false,
): ProjectIn {
  // `root` is deliberately not read at all, rather than read and dropped.
  const title = titles[project.name] ?? ''
  return {
    name: project.name,
    title,
    open: true,
    changes: line?.changes ?? 0,
    desk,
    ...projectAble(true, merges),
  }
}

/**
 * Where a project's tab is in the window's own row (`order`), so a device
 * draws its tabs as the window does; none where the window has no tab for it.
 */
export function placedIn(project: ProjectIn, order: readonly string[]): ProjectIn {
  const at = order.indexOf(project.name)
  return at === -1 ? project : { ...project, order: at }
}

/**
 * One task, field by field.
 *
 * The two that are not a straight copy are worth the words.
 *
 * **`reason`.** A task blocked on an approval arrives as `{kind:'approval'}`
 * and never as `deriveState`'s clause, because that clause holds the harness's
 * one-line summary of the call — `Bash: <the whole command>`, a raw tool
 * payload with a machine path in it, and the commonest reason a task is
 * blocked. The command goes as `approval.command`, already through `commandOut`.
 *
 * **`movedAt` is a moment, never an age.** An elapsed figure changes on every
 * beat, so every row would differ from the last beat's and a tick of the clock
 * would resend the whole tree to every connected phone (`delta.ts`).
 */
export function taskIn(
  task: Task,
  extra: TaskExtra,
  pending: number,
  /** Its project's forecast (`Project.conflicts`), which the window's row wears ⇄ for. */
  conflicts: Project['conflicts'] = undefined,
): TaskIn {
  const git = task.git
  // The window's own mark, and `markOf` over the same facts for a task it drew no pane for.
  const mark =
    extra.mark ??
    markOf({
      state: task.state,
      reason: task.reason,
      approval: extra.approval,
      finished: extra.finished ? {} : null,
    })
  const clashes = conflictsOn(task.id, conflicts)
  const workspace = task.workspace === 'worktree' ? 'worktree' : 'checkout'
  return {
    id: task.id,
    project: task.project,
    state: task.state,
    mark,
    reason:
      extra.approval !== null
        ? { kind: 'approval', tool: extra.approval.tool, also: Math.max(0, pending - 1) }
        : {
            kind: 'clause',
            // Drawn done, it says so: never `agent idle, waiting for input` beside a ✓.
            said: extra.finished && mark === 'done' ? 'finished' : laneReasonOut(task.reason),
          },
    stalled: task.stalled,
    // The **told** fact out of the task file, never `state === 'parked'`: a
    // merge is ahead of a park in `deriveState`, so a parked task whose branch
    // landed reads `merged` and the park would be invisible. The queue reads it
    // the same way and for the same reason (`live.ts`).
    parked: task.parked === true,
    createdAt: moment(task.created) ?? 0,
    movedAt: movedAt(task),
    since: extra.since ?? null,
    doing: extra.doing ?? null,
    finishSaid: extra.finishSaid ?? null,
    title: task.title ?? '',
    intent: task.intent_spoken,
    branch: task.branch,
    ahead: git?.ahead ?? null,
    behind: git?.behind ?? null,
    // A count, never the names: nobody taps a repository path on a phone, and
    // a path is the one thing the projection adds none of.
    dirty: git === null ? null : git.dirty.length,
    workspace,
    // Its tree is shared with every other agent in the project, so which of
    // the changed files are its own cannot be told — which the page says,
    // rather than counting somebody else's work as this agent's.
    shared: workspace === 'checkout',
    effort: task.effort ?? '',
    ...(task.persona ? { persona: task.persona } : {}),
    ...(sizeChangeOf(task) ? { sizeChange: sizeChangeOf(task) } : {}),
    ...(clashes.length > 0 ? { conflicts: clashes } : {}),
    // What it waited on, kept once it started as the window's pane keeps it (`reality.ts`);
    // a queued one's are its queue row's.
    ...(extra.queue === '' && task.start && task.start.after.length > 0
      ? { waitsOn: task.start.after.map((one) => ({ task: one.task, why: one.why ?? '' })) }
      : {}),
    // Only where the gate is what its reason says, as the window's row draws it (`snapshotsFrom`).
    ...(extra.gate && gateSaid(task.reason) ? { gate: extra.gate } : {}),
    done: task.done ?? null,
    produces: task.produces === undefined ? null : { name: task.produces, written: extra.produced },
    harness: extra.ran.harness,
    model: extra.ran.model,
    account: extra.ran.account,
    origin: originIn(taskOrigin(task.by)),
    // Counts. Never a pid, never a session id, never a transcript path — and
    // `task.agents` is the field that carries all three.
    agents: task.agents.length,
    lanes: task.lanes.length,
    servers: devServerPorts(
      task.lanes.flatMap((lane) => lane.ports ?? []),
      task.port,
    ),
    question: extra.question,
    approval: extra.approval,
    finished: extra.finished,
    queue: extra.queue,
    // A word for the agent's own lane and a count of starts: never the lane's
    // id, its pid or its attach line, which `task.lanes` carries.
    lane: agentLaneOf(task),
    starts: extra.starts,
    // What is *possible*, which is a question about a harness and a lane and
    // so one only the window can answer. Permission is asked again at the act.
    ...ableOn({
      parked: task.parked === true,
      origin: taskOrigin(task.by).kind,
      approval: extra.approval !== null,
      agents: task.agents.length,
      finished: extra.finished,
      queue: extra.queue,
      steering: extra.steering,
      lane: agentLaneOf(task),
      told: extra.told === true,
    }),
    spend: extra.spend ?? noSpendAt(),
    checks: checksIn(extra.work, extra.overridden),
    review: git?.pr ?? null,
    ...(extra.vitals === undefined ? {} : { vitals: extra.vitals }),
  }
}

/**
 * Its size and how a bump moved it, as the window's row says it (`reality.ts`'s `sizeChange`):
 * `medium → large`, `medium · bump undone`, `medium · bump held`; '' where nothing moved.
 */
export function sizeChangeOf(task: Pick<Task, 'bump' | 'bump_hold' | 'size'>): string {
  if (task.bump?.state === 'applied') return `${task.bump.from} → ${task.bump.to}`
  if (task.bump?.state === 'undone') return `${task.bump.from} · bump undone`
  if (task.bump_hold || task.bump) return `${task.size ?? 'size'} · bump held`
  return ''
}

/**
 * One finding, field by field: what the agent said and which way somebody
 * judged it, and never a verdict's own sentence, which the extension does not
 * hand over either.
 */
export function findingIn(one: JudgeFinding): FindingIn {
  return {
    key: one.key,
    question: one.question,
    project: one.project,
    tasks: [...one.tasks],
    at: one.at,
    probability: one.probability,
    file: one.file,
    stillThere: one.stillThere,
    account: one.account && { did: one.account.did, at: one.account.at },
    verdict: one.verdict && { was: one.verdict.was, at: one.verdict.at },
  }
}

/** Who asked for the work, in `taskOrigin`'s own words. */
export function originIn(origin: TaskOrigin): TaskIn['origin'] {
  return { kind: origin.kind, name: origin.name }
}

/**
 * Queued work, with the list of changed files turned into a count.
 *
 * `QueueState` carries `changed`: the repository paths work going on now has
 * touched. Nobody taps one of those on a phone, so what crosses the boundary
 * is **how many**, and the names stay at the machine. `because` is `holdSaid`'s
 * own sentence, which is Tade's words.
 */
export function queueIn(
  items: readonly Queued[],
  facts: QueueFacts,
  order: readonly string[] = [],
): QueueIn[] {
  return queueHere(items, facts, order)
}

function queueHere(
  items: readonly Queued[],
  facts: QueueFacts,
  order: readonly string[],
): QueueIn[] {
  // Where each stands in its project's queue: `inWrittenOrder`'s own sort, over
  // the order the beat read once, so the place a page sends back is the one the
  // act finds it at.
  const written = new Map(order.map((task, at) => [task, at]))
  const behind = order.length
  const places = new Map<string, number>()
  const counted = new Map<string, number>()
  for (const item of [...items].sort(
    (one, other) => (written.get(one.task) ?? behind) - (written.get(other.task) ?? behind),
  )) {
    const at = counted.get(item.project) ?? 0
    places.set(item.task, at)
    counted.set(item.project, at + 1)
  }
  return items.map((item) => {
    const at = written.get(item.task) ?? -1
    return {
      task: item.task,
      project: item.project,
      state: queueStateIn(queueStateOf(item, facts)),
      // Where in the written preference this task is, or null for one nobody
      // put anywhere. **A preference among the ready and never a rule**: the
      // window starts work by `readyToStart`, and an order is only ever a
      // tie-break inside it.
      order: at === -1 ? null : at,
      place: places.get(item.task) ?? 0,
      waitsOn: (item.start.after ?? []).map((one) => ({
        task: one.task,
        why: one.why ?? '',
        finishedAt: timeOr(facts.finished.get(one.task)?.at),
      })),
      ...(item.needs?.length ? { needs: item.needs } : {}),
      notBefore: timeOr(item.start.at),
      ...(item.runs ? { runs: item.runs } : {}),
      rev: queuedRev(item.start),
    }
  })
}

/** A written moment as one, or null where there is none to read. */
function timeOr(at: string | null | undefined): number | null {
  const ms = at ? Date.parse(at) : Number.NaN
  return Number.isFinite(ms) ? ms : null
}

function queueStateIn(state: QueueState): QueueStateIn {
  switch (state.kind) {
    case 'waiting':
      return {
        kind: 'waiting',
        on: [...state.on],
        ...(state.approval && state.approval.length > 0 ? { approval: [...state.approval] } : {}),
      }
    case 'held':
      return {
        kind: 'held',
        on: state.on,
        because: state.because,
        changed: state.changed === undefined ? null : state.changed.length,
        by: [...(state.by ?? [])],
      }
    case 'scheduled':
      return { kind: 'scheduled', at: state.at }
    case 'paused':
      return { kind: 'paused', all: state.all, parked: state.parked === true }
    default:
      return { kind: 'ready' }
  }
}

/**
 * The notes, verbatim.
 *
 * **Never reworded, never lowercased, never summarised**, and a `summary` is
 * only ever one somebody wrote beside the note — never a reading of its text.
 * They are not scrubbed either: a note that says *the fix is in
 * /Users/me/thing.ts* goes out as it was written, which is the claim
 * `@tade/web`'s `input.ts` makes and no stronger one.
 */
export function noteIn(notes: readonly NoteShown[]): NoteIn[] {
  return notes.map((note) => ({
    text: note.text,
    summary: note.summary ?? '',
    scope: note.scope ?? null,
    by: note.by ?? '',
    at: note.at,
  }))
}

/** What the window hands the away view on a beat, minus the device's reach. */
export interface AwayParts {
  world: Workspace
  titles: Readonly<Record<string, string>>
  extras: ReadonlyMap<string, TaskExtra>
  /** How many approvals are waiting, per task, for the `(+n more)` clause. */
  pending: ReadonlyMap<string, number>
  queued: readonly Queued[]
  queueFacts: QueueFacts
  /** The order last written for the ready work, as `orderFrom` reads it. */
  order: readonly string[]
  notes: readonly NoteShown[]
  plans: readonly PlanStanding[]
  machineUpSince: number | null
  /** The moment `TaskExtra.spend` is folded from. The window's own midnight. */
  spendSince: number | null
  /** What the judges last said (`findingIn`), or null where no judge reads anything. */
  findings: readonly FindingIn[] | null
  /**
   * The factory floor, already projected by the slices that hold it.
   *
   * **Already projected, unlike everything else here**, and that is the one
   * asymmetry in this file worth explaining. Every collection above is built
   * out of a `Workspace` this function is handed, field by field, because the
   * domain value it comes from carries paths. These three come from folds the
   * window keeps for its own drawing — the inbox (`wire/intake.ts`) and the
   * runs (`wire/web-beat.ts`) — and are mapped field by field *there*, by
   * `away-factory.ts`, which is this file's rule applied in the place that
   * holds the fold. Folding them again here would mean reading a task file per
   * request on the beat the window draws on.
   */
  intake: readonly IntakeIn[]
  sources: readonly SourceIn[]
  runs: readonly RunIn[]
  /** What the journal says about where each project lives (`projectLines`). */
  projectLines: ReadonlyMap<string, ProjectLine>
  /** How many queued tasks wait in each closed project (`Live.queuedClosed`). */
  closedQueued?: ReadonlyMap<string, number>
  /** Every tree's run record as last read (`wire/web-checks.ts`), or null before the first read. */
  checks: readonly CheckTreeIn[] | null
  /** What the Desk draws of each project past its tasks (`away-desk.ts`); none where not looked. */
  desks?: ReadonlyMap<string, DeskIn>
  /** Whether the person's merge setting lets anything merge (`extensions.review.merge`). */
  merges?: boolean
  /** The project tabs in the window's own order (`model.ts`'s `projects`). */
  projectOrder?: readonly string[]
}

/** Every collection one projection is built from, as one value. */
export interface AwayCollections {
  projects: ProjectIn[]
  tasks: TaskIn[]
  queue: QueueIn[]
  /**
   * What the judges last said, as the window holds it (`heldFindings`) — asked
   * of the extensions on the beat, never by a page — or null where no judge
   * here reads anything, which is not a judge that found nothing.
   */
  findings: readonly FindingIn[] | null
  notes: NoteIn[]
  plans: readonly PlanStanding[]
  intake: readonly IntakeIn[]
  sources: readonly SourceIn[]
  runs: readonly RunIn[]
  warnings: readonly string[]
  machineUpSince: number | null
  spendSince: number | null
  checks: readonly CheckTreeIn[] | null
}

// **The conversation is deliberately not among them.** Everything above is a
// fold of the *world* — what `Live` last looked at, on the clock it looks on —
// and the conversation is the window's own, true the moment it is read. So
// `talkIn` is called by whoever holds it (`wire/web-beat.ts`'s `talkFor`) and
// laid over these, and `AwayHeld` is what the two make together. Folding it in
// here would mean a `null` conversation for as long as `Live` has not looked
// once, which a page reads as *talking is not turned on*.

/**
 * The whole input, built once per beat and shared by every device.
 *
 * Once and not once per device: the collections are the same for everybody and
 * the *reach* is what differs, so the projector narrows them per device
 * (`readingFor`). Building per device instead would be four projections' worth
 * of work on the thread the window draws on.
 */
export function awayCollections(parts: AwayParts): AwayCollections {
  const tasks: TaskIn[] = []
  // Folded once here rather than carried per task, so the word on a task row
  // and the state on its queue row are the same reading of the same facts.
  const words = queueWords(parts.queued, parts.queueFacts)
  for (const project of parts.world.projects) {
    for (const task of project.tasks) {
      const extra = parts.extras.get(task.id) ?? nothingKnown()
      tasks.push(
        taskIn(
          task,
          { ...extra, queue: words.get(task.id) ?? '' },
          parts.pending.get(task.id) ?? 0,
          project.conflicts,
        ),
      )
    }
  }
  const open = new Set(parts.world.projects.map((project) => project.name))
  return {
    // Open ones out of the world, closed ones out of the journal — a project the
    // last look still lists is open, whatever a line written since says, and the
    // door re-asks the config at the act.
    projects: [
      ...parts.world.projects.map((project) =>
        projectIn(
          project,
          parts.titles,
          parts.projectLines.get(project.name),
          parts.desks?.get(project.name) ?? null,
          parts.merges ?? false,
        ),
      ),
      ...closedIn(parts.projectLines, open, parts.closedQueued),
    ].map((project) => placedIn(project, parts.projectOrder ?? [])),
    tasks,
    queue: queueIn(parts.queued, parts.queueFacts, parts.order),
    findings: parts.findings,
    notes: noteIn(parts.notes),
    plans: parts.plans,
    // Carried as they were handed over. Nothing is narrowed here: a device's
    // read scope is the projection's to apply (`snapshotOf`), and applying it
    // twice in two places is how a rule comes to be half-applied.
    intake: parts.intake,
    sources: parts.sources,
    runs: parts.runs,
    // Status's own words, handed over as it wrote them — and **they are not
    // all path-free**: `collectStatus` writes a project's own checkout into a
    // warning when git will not answer there. They are the one metadata field
    // this side does not compose, so the projection keeps the claim at its own
    // boundary (`withoutPaths`, `@tade/web`'s `fields.ts`) rather than here,
    // where it would have to be done again for every future producer.
    warnings: parts.world.warnings,
    machineUpSince: parts.machineUpSince,
    // The period every money figure here covers, handed over rather than
    // described: the window folds from its own midnight, and the phone is
    // somewhere else.
    spendSince: parts.spendSince,
    checks: parts.checks,
  }
}

/**
 * The conversation, as a device may read it.
 *
 * **One line per entry, of the kind the window's strip draws it as**
 * (`entryLines`): *asked*, *reply* (the model's), *own* (Tade answering in its
 * own words), *tade* (its news), *routed*, *suggestion*, *tool* and *problem*
 * — so a page takes each line's mark and colour from its kind (`glyphs.js`)
 * rather than choosing a shape from a guess, which would be a second reading
 * of the same entries.
 *
 * **A tool entry's call goes as the window holds it, and the projection
 * decides.** Its arguments — a command, a path, a prompt — and what the tool
 * answered are handed over raw, and `@tade/web` cleans them at its boundary
 * and sends them only under `lanes` (`withCalls`); every other device reads
 * the tool's **name** and how it went, as it always did.
 */
export function talkIn(from: {
  transcript: Transcript
  busy: boolean
  whose: string
  /** The keys every line is cleaned of, asked for only where there is a line. */
  known?: () => readonly string[]
  /** Where a path in a call's brief is shortened to: Tade's home and the home directory. */
  places?: { tade: string | null; home: string | null }
}): TalkIn {
  const lines = chatLines(from.transcript)
  return {
    lines,
    // Built from the same two facts the window re-checks at the moment it
    // hands a message over, through the same function the device echoes back.
    rev: chatRev({ busy: from.busy }),
    busy: from.busy,
    whose: from.whose,
    // When the turn in flight began, as the strip counts its own seconds.
    since: from.busy ? from.transcript.thinking : null,
    writing: from.busy ? writingSaid(from.transcript) : null,
    // The record goes back further than what the window holds: a page read up
    // to the top of its lines asks for what is before them (`/api/chat`).
    earlier: from.transcript.earlier !== null,
    ...(from.places === undefined ? {} : { places: { work: null, ...from.places } }),
    // Raised per device by whoever knows that device's scopes. Never here.
    mine: false,
    known: lines.length > 0 ? (from.known?.() ?? []) : [],
  }
}

/** What the call it is writing is about to do, in words, or null where it is writing none. */
function writingSaid({ writing, thinking }: Transcript): string | null {
  return writing && thinking !== null ? nextCallSaid(writing.tool, writing.named) : null
}

/**
 * Every entry as a line, with an id that is stable while the conversation
 * grows and loses its front.
 *
 * `<the moment, ISO>#<n>` — the shape a note's id already has, and for the
 * same two reasons. It sorts in the order things were said, which matters
 * because a delta is a shallow merge keyed by it and the page draws them in id
 * order; and it does not move when an old entry falls off the top, which an
 * index would. `n` tells apart two entries in the same millisecond, counted
 * over the whole list so that dropping one from the front changes nobody's id.
 */
export function chatLines(transcript: Transcript): ChatIn[] {
  const seen = new Map<number, number>()
  const out: ChatIn[] = []
  for (const entry of transcript.entries) {
    const n = seen.get(entry.at) ?? 0
    seen.set(entry.at, n + 1)
    out.push({
      ...chatLine(entry),
      ...saidWith(entry, n),
      id: `${new Date(entry.at).toISOString()}#${n}`,
      at: entry.at,
      // Gone on from to write a call, so whole: its last word is held back no longer.
      ...(entry.kind === 'said' && entry.streaming && transcript.writing
        ? { streaming: false }
        : {}),
      // Read back out of the record, rather than said here as it happened.
      ...(entry.read === true ? { read: true } : {}),
      ...(entry.kind === 'you' && entry.waits === true ? { waits: true } : {}),
      ...(entry.kind === 'you' && entry.thread ? { inThread: entry.thread } : {}),
      // How long it took: the call's answer and the turn's length, where each was seen here.
      ...(entry.kind === 'tool' && entry.done !== undefined ? { done: entry.done } : {}),
      ...turnIn(transcript, entry),
    })
  }
  return out
}

/** How long the turn that ended on this line took, where it was kept (`turnOf`). */
function turnIn(transcript: Transcript, entry: Entry): Pick<ChatIn, 'turn'> {
  const turn = turnOf(transcript, entry)
  return turn === undefined ? {} : { turn }
}

/** The key a device's message was pressed with, and the pictures and files that went with it. */
function saidWith(entry: Entry, n: number): Pick<ChatIn, 'key' | 'files'> {
  if (entry.kind !== 'you') return {}
  return {
    ...(entry.key === undefined ? {} : { key: entry.key }),
    ...(entry.images.length === 0
      ? {}
      : { files: entry.images.map((path, at) => fileIn(path, `${entry.at}-${n}-${at}`)) }),
  }
}

/**
 * One picture or file as a page is told of it: its own name, and an id that is
 * only the line it was said on and its place there — so asking for one is
 * looking it up in the conversation, and no path crosses either way.
 */
function fileIn(path: string, id: string): SaidFileIn {
  const name = path.split('/').at(-1) ?? ''
  return {
    id,
    name: name.replace(KEPT_AS, '') || 'a file',
    picture: path.startsWith('/') && PICTURE.test(name),
  }
}

/** What a page may draw: the kinds of picture a model takes (`images.ts`). */
const PICTURE = /\.(png|jpe?g|gif|webp)$/i

/** How far apart a `said` line and the line it was shown as may be, to be the same words. */
const SAID_NEAR_MS = 120_000

/**
 * What went with words said at `at`, as a device is told of them (`tade/1`'s `Message.files`):
 * the newest line of the conversation that said those very words within `SAID_NEAR_MS`, with
 * the ids `saidFile` looks up — so no path, and nothing the journal does not already say,
 * crosses. Empty where none went, or where the window holds that line no longer.
 */
export function saidFilesAt(transcript: Transcript, text: string, at: number): SaidFileIn[] {
  const seen = new Map<number, number>()
  let found: SaidFileIn[] = []
  for (const entry of transcript.entries) {
    const n = seen.get(entry.at) ?? 0
    seen.set(entry.at, n + 1)
    if (entry.kind !== 'you' || entry.text !== text || entry.images.length === 0) continue
    if (Math.abs(entry.at - at) > SAID_NEAR_MS) continue
    found = entry.images.map((path, which) => fileIn(path, `${entry.at}-${n}-${which}`))
  }
  return found
}

/** The file an id names, out of the conversation itself, or null for no such line or file. */
export function saidFile(transcript: Transcript, id: string): string | null {
  const asked = /^(\d{1,15})-(\d{1,6})-(\d{1,4})$/.exec(id)
  if (asked === null) return null
  const [at, n, which] = asked.slice(1).map(Number) as [number, number, number]
  const entry = transcript.entries.filter((one) => one.at === at)[n]
  return entry?.kind === 'you' ? (entry.images[which] ?? null) : null
}

/** One entry's own fields, without its id. */
function chatLine(entry: Entry): Omit<ChatIn, 'id' | 'at'> {
  const plain = { from: '', tool: '', outcome: '' as const, streaming: false, call: null }
  switch (entry.kind) {
    case 'you':
      return { ...plain, kind: 'asked', from: entry.from, text: entry.text }
    case 'said':
      return {
        ...plain,
        // The model's words and Tade's own are different lines, because what
        // somebody may believe of them is different: one is a reply, the other
        // is Tade answering in its own words — drawn as the strip draws it,
        // bright and as markdown, never as its news.
        kind: entry.by === 'orchestrator' ? 'reply' : 'own',
        text: entry.text,
        streaming: entry.streaming,
      }
    case 'tool':
      return {
        ...plain,
        kind: 'tool',
        tool: entry.tool,
        text: '',
        outcome: entry.state,
        // What it was handed and what it answered, **as the window holds
        // them**: `@tade/web`'s `withCalls` cleans them and sends them only to
        // a device granted an agent's own bytes (`lanes`).
        // A call still going has no answer yet, which is not one that answered nothing.
        call: {
          // The call's own id in the orchestrator's record: opening it on a
          // page reads its whole answer from there (`callAnswer`). One you ran
          // yourself is in no record, so its answer goes with the row.
          ...(entry.yours === true ? {} : { id: entry.id }),
          input: entry.input ?? null,
          result: entry.state === 'running' ? null : entry.result,
        },
      }
    case 'problem':
      return { ...plain, kind: 'problem', text: timesSaid(entry) }
    // Where Tade's grammar sent something, and something it offers to ask with
    // the words a press would send: each its own kind, as the strip draws it.
    case 'routed':
      return { ...plain, kind: 'routed', text: entry.text }
    case 'suggestion':
      return { ...plain, kind: 'suggestion', text: entry.text, ask: entry.ask }
    case 'tade':
      return { ...plain, kind: 'tade', text: entry.whole ?? timesSaid(entry) }
  }
}

/**
 * Where each queued task stands, in the queue's own one word.
 *
 * The *word* and nothing else: the queue collection carries the whole of each
 * state with its sentence and its counts, and what this is for is `taskRev` —
 * so a queue choice made from a screen drawn while the work was waiting on
 * something else is refused as a choice about a different world. One fold, so
 * the row and the queue row cannot disagree about which state it is in.
 */
export function queueWords(items: readonly Queued[], facts: QueueFacts): Map<string, string> {
  const out = new Map<string, string>()
  for (const item of items) out.set(item.task, queueStateOf(item, facts).kind)
  return out
}

/** What is true of a task the window has learned nothing extra about. */
export function nothingKnown(): TaskExtra {
  return {
    work: null,
    overridden: false,
    spend: null,
    ran: nothingRecorded(),
    question: false,
    approval: null,
    produced: false,
    finished: false,
    mark: null,
    queue: '',
    // **Nothing known is nothing offered**, which is the direction that has to
    // be right: a task the window has learned nothing about must not draw a
    // steer control on the strength of a default.
    steering: notSteerable('nothing here knows what its harness can do'),
    starts: 0,
  }
}

/**
 * The reason a task is given on a phone. `deriveState`'s clause for a yes/no
 * says its whole line — the command it wants permission for, with this
 * machine's paths in it — so it goes as its first words alone.
 */
export function laneReasonOut(clause: string): string {
  return clause.startsWith('wants permission: ') ? 'wants permission' : clause
}

/** The facts the queue's own rule needs, as the window has them. */
export interface QueueParts {
  tasks: ReadonlyMap<string, { state: Task['state']; reason: string }>
  finished: ReadonlyMap<string, Finished>
  events: readonly TadeEvent[]
  reality?: ReadonlyMap<string, Reality>
  now: number
}

/** `UNRECORDED` and nothing said are one answer on the wire: the empty string. */
function said(value: string): string {
  return value === UNRECORDED ? '' : value
}

/**
 * The last time anything about this task was seen to move.
 *
 * The newest of what git saw and what an agent last did, because either one
 * alone is wrong in a way somebody notices: a task whose agent has been
 * thinking for ten minutes has an old commit, and a task somebody committed to
 * by hand has no agent at all.
 */
function movedAt(task: Task): number | null {
  const moments = [task.git?.headTime ?? null, ...task.agents.map((one) => one.lastActivityAt)]
  const known = moments.filter((at): at is number => at !== null && Number.isFinite(at))
  return known.length === 0 ? null : Math.max(...known)
}

/** An ISO string as a moment, or null for one that is not a date. */
function moment(said: string): number | null {
  const at = Date.parse(said)
  return Number.isFinite(at) ? at : null
}

/**
 * Nought of everything, rather than no `spend` field.
 *
 * `TaskIn.spend` is required because *nothing recorded* and *nothing spent*
 * are told apart by `hasCost` rather than by the field's absence — a `null`
 * here would reach the page as a missing figure, which the page would draw as
 * `$0.00`, which is the one lie this whole projection is written to avoid.
 */
function noSpendAt(): Spend {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
    usdListed: 0,
    usdAtList: 0,
    usdOnPlan: 0,
    tokensOnPlan: 0,
    tokensUnpriced: 0,
    tokensOnPlanUnrated: 0,
    tokensAtListUnrated: 0,
    hasCost: false,
  }
}
