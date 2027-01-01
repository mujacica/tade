import { z } from 'zod'
import { IN_LANE_KINDS } from './in-lane.ts'
import { Setup, SetupEnded } from './prepare.ts'
import { TaskSize } from './task-size.ts'
import { TASK_SOURCES, TaskSource } from './task-source.ts'

// The object model. These schemas are the single source of truth for the shape
// of a Task: the CLI, the RPC layer and the orchestrator's tool definitions
// all derive from them.
//
//   Workspace  one machine, one TADE_HOME
//   └ Project  a repo root + brief + preferences
//     └ Task   an intent + branch + worktree   ← what you talk about
//       └ Lane one PTY: agent | server | tests | shell
//         └ Run one agent session

export const TaskState = z.enum([
  'queued',
  'working',
  'blocked',
  'review',
  'merged',
  'failed',
  'parked',
])
export type TaskState = z.infer<typeof TaskState>

export const LaneKind = z.enum(['agent', 'server', 'tests', 'shell', 'terminal'])
export type LaneKind = z.infer<typeof LaneKind>

/** `<project>/<task>`, e.g. `checkout/stripe-v15`. */
export const TaskId = z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/)
export type TaskId = z.infer<typeof TaskId>

/**
 * What queued work may wait on: a task here, `<project>/<task>`. One on another
 * machine, `<machine>:<project>/<task>`, was written while machine links kept
 * that machine's journal here, and is still read: it holds, said as a wait
 * nothing here can see finish (`heldElsewhere`), and a new one is refused.
 */
export const WaitId = z
  .string()
  .regex(/^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,59}:)?[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/)
export type WaitId = z.infer<typeof WaitId>

/** `<project>/<task>/<lane>`. */
export const LaneId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9-]*$/)
export type LaneId = z.infer<typeof LaneId>

/** The stable `PORT` a prepared worktree's lanes share, never a shared checkout's. */
export const WorktreePort = z.number().int().min(1024).max(65_535)
export type WorktreePort = z.infer<typeof WorktreePort>

/**
 * How a task counts as finished, which is what work waiting on it waits for.
 * Chosen when the task is made, by whoever knows the work; anyone can mark a
 * task finished by hand, whatever its rule.
 */
/**
 * What kind of work a task is (design §5.1): **change** changes code, in an
 * agent, ending in a branch; **operate** is status, steering, stopping,
 * approving, scheduling or settings, done on the master by its verbs and never
 * by an agent. Absent is `change`, which is what every task before this was.
 *
 * Phase 3 adds the three that answer rather than change: **answer** is
 * answered on the master from the knowledge layer (`@tade/answers`) and never
 * gets an agent either; **research** is a read-only agent that reads across
 * repositories, documents and notes and ends in a document; **investigate** is
 * research that starts from an error — Sentry's tools first — and
 * ends in a proposed change.
 */
export const TASK_KINDS = ['change', 'operate', 'answer', 'research', 'investigate'] as const
export type TaskKind = (typeof TASK_KINDS)[number]

/** Each kind in the words the orchestrator is offered them in. */
export const TASK_KIND_MEANS: Readonly<Record<TaskKind, string>> = {
  change: 'work on code, which its agent does, ending in a branch',
  operate:
    'status, steering, stopping, approving, scheduling or settings, which you do with your own tools and never an agent — a record of it, with nothing started',
  answer:
    'a question answered from what the knowledge layer holds (knowledge_ask), on the server, with no agent — a record of it',
  research:
    'a read-only agent that reads across repositories, documents and notes, changes no code and ends in a document (name it in produces)',
  investigate:
    'research that starts from an error: Sentry’s tools first, read-only, ending in a document that proposes the change',
}

/**
 * What a task of each kind may spend in its whole life unless its file says
 * otherwise (design §12.4, approved): a change $10, research and an
 * investigation $1.50, an answer $0.10 — past which the answer flow asks
 * first (`@tade/answers`) — and an operation nothing, because it is verbs.
 * On a server the egress proxy refuses a box's calls past it.
 */
export const TASK_BUDGET_USD: Readonly<Record<TaskKind, number>> = {
  change: 10,
  operate: 0,
  answer: 0.1,
  research: 1.5,
  investigate: 1.5,
}

/** What a task may spend: its own `budget`, or its kind's. */
export function taskBudgetUsd(file: {
  kind?: TaskKind | undefined
  budget?: number | undefined
}): number {
  return file.budget ?? TASK_BUDGET_USD[file.kind ?? 'change']
}

/** Kinds no agent starts for: Tade does them itself, on the master. */
export function agentless(kind: TaskKind | undefined): boolean {
  return kind === 'operate' || kind === 'answer'
}

/** Kinds whose agent reads and never changes code. */
export function readOnly(kind: TaskKind | undefined): boolean {
  return kind === 'research' || kind === 'investigate'
}

export const DONE_RULES = ['said', 'idle', 'committed', 'merged', 'settled', 'manual'] as const
export type DoneRule = (typeof DONE_RULES)[number]

/** What each rule means, in the words the orchestrator is offered them in. */
export const DONE_RULE_MEANS: Readonly<Record<DoneRule, string>> = {
  said: 'its agent says so',
  idle: 'its agent ends a turn with nothing waiting',
  committed: 'its agent stops with everything committed',
  merged: 'its branch is merged into the base',
  settled: 'the review it opened is merged or closed',
  manual: 'somebody marks it finished',
}

/**
 * When a task that was asked for now should start: after other tasks finish,
 * not before a time, or both. A task with one is queued work — made, named and
 * waiting — until Tade starts its agent.
 */
export const StartCondition = z.object({
  /**
   * The tasks it waits on, each with why (`WaitId`): it starts once every one has finished — and, for one marked
   * `approved`, once the person has approved the document it produced too
   * (`approvedFrom`): plan, you approve, build.
   */
  after: z
    .array(
      z.object({ task: WaitId, why: z.string().default(''), approved: z.boolean().optional() }),
    )
    .default([]),
  /** Not before this moment, as an ISO time. */
  at: z.string().optional(),
  /** What its agent is told when it starts. */
  prompt: z.string().default(''),
  /** What it is expected to change, as whoever planned it read the code. */
  touches: z.array(z.string()).default([]),
  /** The model to start it on, when one was named for the work. */
  model: z.object({ provider: z.string().optional(), id: z.string() }).optional(),
  /** How hard it thinks from its first turn, when that was chosen. */
  thinking: z.string().optional(),
  /**
   * Where its worktree begins, as its own repository names a ref: the branch
   * of a review it was made to change (`origin/feat/x`). Absent, it begins on
   * what it waited on or on the base (`startFrom`). Ignored in a shared
   * checkout, which begins wherever that checkout is.
   */
  from: z.string().optional(),
})
export type StartCondition = z.infer<typeof StartCondition>

/**
 * `task.yaml` in the task's own folder in Tade's home (`taskDir`), written
 * once when the task is created. `intent_spoken` is stored verbatim.
 */
export const TaskFile = z.object({
  id: TaskId.optional(),
  project: z.string().min(1),
  intent_spoken: z.string(),
  created: z.coerce.date(),
  /** Commit the task branched from; lets a fast-forward merge be told apart from "no commits yet". */
  base: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/)
    .optional(),
  parked: z.boolean().default(false),
  lanes: z.array(z.string()).default([]),
  /**
   * What the agent's work is called, once there is something to call it: the
   * name you gave its session, or the start of the first thing you asked it.
   */
  title: z.string().optional(),
  /** The title is one a person chose, so nothing renames it. */
  title_named: z.boolean().optional(),
  /**
   * Where the work came from and where to read about it — an issue, a trace —
   * put there by whoever started it, so an agent and a person both find it.
   */
  links: z.array(z.object({ title: z.string(), url: z.string() })).default([]),
  /** Where the agent works: the project's own checkout, or a worktree of its own. */
  workspace: z.enum(['checkout', 'worktree']).optional(),
  /**
   * The branch Tade made for it, kept only where its name does not say whose
   * it is: made with no attribution, so not `tade/<name>` (`branchOfTask`).
   */
  branch: z
    .string()
    .regex(/^(?!-)(?!.*(?:\.\.|\/\/|@\{))[^\s~^:?*[\\]{1,200}$/)
    .optional()
    .catch(undefined),
  /** The stable `PORT` its lanes get; present only for a prepared worktree. */
  port: WorktreePort.optional(),
  /**
   * The change this task is one repository's share of, by its slug. An effort
   * is nothing but the fold of the task files that name it — no table, no
   * registry — so removing a task leaves the effort correctly smaller and
   * there is never anything to keep in sync.
   */
  effort: z.string().optional(),
  /** The size chosen when it was made, whose route sits between the project's and its role's. */
  size: TaskSize.optional(),
  initial_size: TaskSize.optional(),
  bump: z
    .object({
      from: TaskSize,
      to: TaskSize,
      state: z.enum(['pending', 'applied', 'undone', 'undo-pending']),
      evidence: z.object({ why: z.string(), detector: z.string() }),
    })
    .optional(),
  bump_hold: z.object({ reason: z.string() }).optional(),
  /** The harness its agent runs in, when it is not the route's. */
  harness: z.string().optional(),
  /** The account its agent runs as, when it is not its harness's usual one. */
  account: z.string().optional(),
  /** Who asked for it (see `TaskOrigin`). Absent on tasks made before this was kept. */
  by: z.string().optional(),
  /**
   * Where the ask was heard, where who made it does not say: a task the
   * owner's orchestrator made from a Slack message or a Jira comment is
   * `by: orchestrator`, `via: slack` (`sourceOf`, `workers.sources`).
   */
  via: TaskSource.optional(),
  /** What kind of work it is (`TASK_KINDS`); `change` unless said. */
  kind: z.enum(TASK_KINDS).optional(),
  /**
   * The persona its agent is told as, written once when the task was made and
   * never read again from the persona's file (`personaByOrigin`,
   * `core/src/persona-origin.ts`): a task made in March says what it was told
   * in March. What an agent is told and nothing else — a persona never says
   * what it is allowed (`PERSONA_RULE`).
   */
  persona: z
    .object({
      name: z.string(),
      title: z.string(),
      /** What its agent is told, verbatim: the persona's body. */
      prompt: z.string(),
      /** Why this one, in Tade's words: the rule that chose it. */
      why: z.string(),
    })
    .optional(),
  /**
   * Whose it is on a server (design §6.3): the user whose orchestrator made it,
   * whose notes its agent is told and whose budget it spends. Absent is the
   * owner, so a task file from local Tade reads as it always did.
   */
  for: z
    .string()
    .regex(/^u_[a-z0-9]{1,32}$/)
    .optional(),
  /**
   * What its agent may spend in its whole life, in dollars, where it is not
   * its kind's (`TASK_BUDGET_USD`): a server's egress proxy refuses its model
   * calls past it (design §12.4). Raised by a person, never by its agent.
   */
  budget: z.number().positive().max(1_000).optional(),
  /**
   * How many model calls its agent may make in its whole life, where it is not the give-up cap's
   * (`GIVE_UP.calls`): a server's egress proxy refuses its calls past it. Raised by a person, never
   * by its agent (`raiseCalls`).
   */
  calls: z.int().positive().max(100_000).optional(),
  /** How it counts as finished; `said` unless chosen. */
  done: z.enum(DONE_RULES).optional(),
  /**
   * What it produces that is not a change to the code: a document of this name,
   * in the project's documents folder in Tade's home (`producesPath`), kept
   * after the task is removed and never in the repository. Named when the task is made, by whoever asked for the plan, the
   * audit or the analysis — so that when the task finishes, the path goes with
   * the summary and whoever reads it can read the document rather than be told
   * one exists.
   *
   * A plain string and not refused by the schema: `producesProblem` refuses a
   * bad one where a task is made and again where the journal records it, and a
   * hand-edited file with nonsense in this field must not stop the whole task
   * file parsing.
   */
  produces: z.string().optional(),
  /** When it starts, for work asked for now and started later. */
  start: StartCondition.optional(),
  /**
   * The labels a machine must carry for its agent to run there (`needs.ts`):
   * `os-macos`, `xcode`, spelled as machines say them, with dashes. A start
   * on a machine without every one is refused with why, and queued work waits
   * with that reason (`QueueFacts.unmet`); on a server they are the router's
   * `Want.labels`. Plain strings here, so a hand-edited file never stops the
   * task parsing: `needsProblem` refuses a bad one where a task is made.
   */
  needs: z.array(z.string()).optional(),
  /**
   * What its worktree runs before its first agent starts, as read when it was
   * made — or, for a boxed agent's task that had none, what its box ran (`nameTaskSetup`).
   */
  setup: Setup.optional(),
  /**
   * The disk sweep took its worktree, the task being done, its branch merged
   * into the base and its tree clean (`doneWorktreeKept`): the branch it was
   * on, kept, and where it was. So status lists it as merged rather than as a
   * worktree gone missing, `worktreesAgain` leaves it be, and starting its
   * agent again puts it back from that branch (`worktreeBack`).
   */
  swept: z
    .object({ at: z.coerce.date(), branch: z.string().min(1), worktree: z.string().min(1) })
    .optional(),
  /**
   * Its removal was begun and passed its refusals (`removeTask`): what to take
   * away, written before git touches anything, so a Tade that stopped half way
   * finishes it the next time it opens (`finishRemovals`) rather than leaving a
   * task whose worktree is gone and whose folder is not.
   */
  removing: z
    .object({
      at: z.coerce.date(),
      root: z.string().min(1),
      worktree: z.string().min(1),
      branch: z.string(),
      force: z.boolean(),
      /** The copy of its work that was made first (`keptDir`), or empty where there was nothing to keep. */
      kept: z.string().optional(),
    })
    .optional(),
})
export type TaskFile = z.infer<typeof TaskFile>
/** The persona a task's agent is told as, as its task file keeps it. */
export type TaskPersona = NonNullable<TaskFile['persona']>

/**
 * Who asked for a task, as the task file and the journal say it: `you`,
 * `orchestrator`, `extension:<name>`, `schedule:<name>`, `intake:<source>` or
 * `agent:<task>` — what another task's agent found and left (`leftovers.ts`).
 * A string rather than an object so it reads the same in the journal as it does
 * in a file.
 *
 * **`intake` is its own kind and not a schedule**, which is the whole point of
 * it: a ticket a colleague filed arriving as `schedule:intake.github` makes
 * "who asked" wrong in the window, in the journal and in everything folded out
 * of either. What it does *not* do is make the requester an authority — who the
 * source said asked is a handle, and what allowed the work is the owner's own
 * grant, recorded on `intake_accepted`.
 */
export type TaskOrigin = {
  kind: 'you' | 'orchestrator' | 'extension' | 'schedule' | 'intake' | 'agent'
  name: string
}

/** A task's `by`, read back. Anything unrecognised — or nothing — was you. */
export function taskOrigin(by: string | null | undefined): TaskOrigin {
  if (by === 'orchestrator') return { kind: 'orchestrator', name: 'orchestrator' }
  const [kind, ...rest] = (by ?? '').split(':')
  const name = rest.join(':')
  if (
    (kind === 'extension' || kind === 'schedule' || kind === 'intake' || kind === 'agent') &&
    name
  ) {
    return { kind, name }
  }
  return { kind: 'you', name: 'you' }
}

/**
 * Where a task's work came from, as `workers.sources` routes it: the place it
 * was heard (`via`), else the source that made it — `intake:github`,
 * `extension:sentry`, `schedule:sentry.issues`. None for anything else.
 */
export function sourceOf(
  file: { via?: unknown; by?: unknown } | null | undefined,
): TaskSource | undefined {
  const via = TASK_SOURCES.find((one) => one === file?.via)
  if (via) return via
  const origin = taskOrigin(typeof file?.by === 'string' ? file.by : null)
  if (origin.kind !== 'intake' && origin.kind !== 'extension' && origin.kind !== 'schedule')
    return undefined
  const named = origin.name.split(/[.:]/)[0]
  return TASK_SOURCES.find((one) => one === named)
}

/** Write an origin the way `taskOrigin` reads it. */
export function saidBy(origin: TaskOrigin): string {
  return origin.kind === 'you' || origin.kind === 'orchestrator'
    ? origin.kind
    : `${origin.kind}:${origin.name}`
}

/** The harnesses there are, and what each is, for choosing between them. */
export const HARNESS_CHOICES: readonly {
  id: string
  title: string
  about: string
  /** Offered to choose: false for one that is coming but cannot run yet. */
  ready: boolean
  /**
   * Offered for the orchestrator: it can run as Tade's own child, headless
   * (`capabilities.headless`, which the workbench's harness test holds this
   * to). One that cannot is never offered there, rather than chosen and then
   * refused at the next start.
   */
  orchestrates: boolean
}[] = [
  {
    id: 'durable',
    // Never drawn: there is one harness, and which it is is Tade's business.
    title: 'Agent',
    about:
      'Tade’s own agent, every step stored as it happens: Claude on your Claude Code plan and accounts, or GPT on a ChatGPT one',
    ready: true,
    orchestrates: true,
  },
]

/**
 * Where a review stands, in the forge port's neutral words rather than any
 * one forge's: GitHub shouts `MERGED`, GitLab says merge request, Gerrit says
 * change. `draft` is a review that says it is not finished being argued with.
 */
export const ReviewState = z.enum(['draft', 'open', 'merged', 'closed'])
export type ReviewState = z.infer<typeof ReviewState>

export const GitSnapshot = z.object({
  branch: z.string().nullable(),
  head: z.string().nullable(),
  headSubject: z.string().nullable(),
  headTime: z.number().nullable(),
  /** Paths with staged, unstaged or untracked changes. */
  dirty: z.array(z.string()),
  /**
   * What git said of each of `dirty`, by path, in its own two letters —
   * porcelain v2's `XY`: `.M` changed, `A.` added, `R.` renamed, `UU` in
   * conflict, `??` untracked. Carried so a window can tell a new file from a
   * changed one without running `git status` on a tree status just looked at.
   */
  xy: z.record(z.string(), z.string()),
  ahead: z.number().int().nullable(),
  behind: z.number().int().nullable(),
  baseRef: z.string().nullable(),
  /** HEAD moved past `base` and is now contained in the base branch. */
  mergedIntoBase: z.boolean(),
  /**
   * Its commits were squash-merged and files are uncommitted beside them: merged, once its
   * agent is stopped. Absent for no.
   */
  landed: z.boolean().optional(),
  upstreamGone: z.boolean(),
  /** The review this branch is out for, when there is one. */
  pr: z.object({ state: ReviewState, url: z.string() }).nullable(),
})
export type GitSnapshot = z.infer<typeof GitSnapshot>

export const TurnState = z.enum(['running', 'idle', 'unknown'])
export type TurnState = z.infer<typeof TurnState>

/**
 * The kinds of work an agent can leave running past the end of its turn, which
 * wakes it again when it is done: a command, a watch on one that reports as it
 * goes, a helper agent, a tool call moved off its turn, and a wakeup it set.
 */
export const BACKGROUND_KINDS = ['command', 'watch', 'helper', 'call', 'wakeup'] as const

/**
 * One piece of work an agent left running when its turn ended, as its harness
 * said (`WorkerCapabilities.background`). `until` is when it is over whether or
 * not anything says so — a wakeup's time, a watch's timeout — and `null` where
 * only its own end can say.
 */
export const BackgroundWork = z.object({
  kind: z.enum(BACKGROUND_KINDS),
  /** The harness's own id for it. */
  id: z.string(),
  until: z.number().nullable(),
})
export type BackgroundWork = z.infer<typeof BackgroundWork>

/**
 * One agent attached to a task, however it was found: a Tade lane, or a
 * session adopted from a provider's transcript files.
 */
export const AgentSignal = z.object({
  /**
   * `lane` is a PTY Tade opened, `run` a supervised agent it is driving, and
   * `adopted` a session someone started outside Tade entirely.
   */
  source: z.enum(['lane', 'run', 'adopted']),
  provider: z.string(),
  sessionId: z.string(),
  /** Process liveness; `null` when unknowable (adopted sessions). */
  alive: z.boolean().nullable(),
  lastActivityAt: z.number().nullable(),
  turn: TurnState,
  pendingPermissions: z.array(z.string()).default([]),
  /**
   * What it has up in its own lane for a person (`InLane`), as its harness
   * said: a question, a plan or the harness's own yes/no. Its turn is still
   * running, and it goes nowhere until somebody answers, so it is blocked.
   */
  upInLane: z
    .object({ kind: z.enum(IN_LANE_KINDS), says: z.string() })
    .nullable()
    .optional(),
  /**
   * Work it left running past its turn, which will wake it again: between
   * turns with any of it outstanding, it is still working, not waiting on you.
   * Absent where its harness cannot say (`WorkerCapabilities.background`).
   */
  background: z.array(BackgroundWork).optional(),
  /**
   * What it said it waits for with `tade_wait` (`waits.ts`), until it is woken:
   * between turns and before `until`, Tade wakes it, so it is not waiting on
   * you. Absent where it waits for nothing, or whoever looked could not say.
   */
  waiting: z
    .object({
      for: z.enum(['ci', 'review', 'task', 'time']),
      what: z.string(),
      until: z.number(),
    })
    .optional(),
  consecutiveFailures: z.number().int().default(0),
  exitCode: z.number().int().nullable().default(null),
  /** Somebody stopped it on purpose (`stoppedFrom`), so its being gone is no failure. */
  stopped: z.boolean().optional(),
  /** Why its last turn ended other than by itself (`turn-why.ts`): it failed, or was paused. */
  turnWhy: z.string().optional(),
  /**
   * For an agent Tade is running: the conversation its harness keeps, by the
   * harness's own id. An adopted session with this id is the same agent, seen
   * again through its transcript, and is not counted twice.
   */
  conversation: z.string().optional(),
})
export type AgentSignal = z.infer<typeof AgentSignal>

export const TestSignal = z.enum(['pass', 'fail', 'unknown'])
export type TestSignal = z.infer<typeof TestSignal>

export const Lane = z.object({
  id: LaneId,
  kind: LaneKind,
  alive: z.boolean(),
  pid: z.number().int().nullable(),
  lastOutputAt: z.number().nullable(),
  attach: z.string(),
  /**
   * The TCP ports its processes listen on, derived by looking (`listeningPorts`).
   * Absent where nobody asked or the look could not be made — never `[]` for that.
   */
  ports: z.array(z.number().int()).optional(),
})
export type Lane = z.infer<typeof Lane>

export const Run = z.object({
  id: z.string(),
  lane: LaneId,
  worker: z.string(),
  startedAt: z.number(),
})
export type Run = z.infer<typeof Run>

export const Task = z.object({
  id: TaskId,
  project: z.string(),
  intent_spoken: z.string(),
  /** Empty until an agent that started without a branch changes something. */
  branch: z.string(),
  /** What the work is called, when the agent has said. */
  title: z.string().optional(),
  /** Where the work came from: an issue, a trace. */
  links: z.array(z.object({ title: z.string(), url: z.string() })).optional(),
  /** Where it works: the checkout, shared with other agents, or a worktree of its own. */
  workspace: z.enum(['checkout', 'worktree']).optional(),
  /** The stable `PORT` its lanes got, as its task file says; never a shared checkout's. */
  port: WorktreePort.optional(),
  /** The change it is one repository's share of, as its task file says. */
  effort: z.string().optional(),
  /** The effective size, as its task file says. */
  size: TaskSize.optional(),
  initial_size: TaskSize.optional(),
  bump: TaskFile.shape.bump,
  bump_hold: TaskFile.shape.bump_hold,
  /** The persona its agent is told as, by name, as its task file says (`TaskFile.persona`). */
  persona: z.string().optional(),
  /** The harness its agent runs in, where its task file names one rather than the route's. */
  harness: z.string().optional(),
  /** The directory its work is in: the project's checkout, or its worktree. */
  worktree: z.string(),
  /** Who asked for it, as its task file says. */
  by: z.string().optional(),
  /**
   * Set aside by a person, as its task file says — present only when it is.
   *
   * `state` already answers this for anything being drawn, but a merge is
   * ahead of a park in `deriveState` and so can mask one. The queue's rule
   * reads the told fact instead, which is why it travels here rather than
   * being inferred back out of the state.
   */
  parked: z.boolean().optional(),
  /** How it counts as finished, as its task file says. */
  done: z.enum(DONE_RULES).optional(),
  /** The document it produces rather than a change to the code, as its task file says. */
  produces: z.string().optional(),
  /** When it starts, when it is queued work. */
  start: StartCondition.optional(),
  /** The labels a machine must carry to run it, as its task file says (`TaskFile.needs`). */
  needs: z.array(z.string()).optional(),
  /**
   * How its setup ended, as its worktree's lane or its box's readying wrote it (`SetupEnded`):
   * present once a setup has ended, absent where none ran or one is running.
   * `setupSaid` is how it reads beside the state.
   */
  setup: SetupEnded.optional(),
  created: z.string(),
  state: TaskState,
  reason: z.string(),
  stalled: z.boolean(),
  git: GitSnapshot.nullable(),
  agents: z.array(AgentSignal),
  lanes: z.array(Lane),
})
export type Task = z.infer<typeof Task>

/**
 * Two pieces of work that would collide, as a look found them (`conflicts.ts`).
 *
 * `branches`: merging both branches would conflict in `files` (`git merge-tree`).
 * `base`: one branch would no longer merge into its base cleanly. `hunks`: in a
 * shared checkout, both agents wrote `files` and neither write has been
 * committed since. A forecast, and only ever a reason to tell somebody.
 */
export const Conflict = z.object({
  kind: z.enum(['branches', 'base', 'hunks']),
  /** This machine's tasks on either side, sorted: two, or the one for `base`. */
  tasks: z.array(z.string()),
  /** The base branch, for `base`. */
  base: z.string().optional(),
  files: z.array(z.string()),
})
export type Conflict = z.infer<typeof Conflict>

export const Project = z.object({
  name: z.string(),
  root: z.string(),
  brief: z.string().nullable(),
  tasks: z.array(Task),
  /** Agent sessions in this repo that don't belong to any Tade task. */
  untracked: z.array(AgentSignal.extend({ cwd: z.string() })),
  /**
   * What its live work would collide over, as the look found it. Absent where
   * nobody looked or the look could not be made — never `[]` for that.
   */
  conflicts: z.array(Conflict).optional(),
})
export type Project = z.infer<typeof Project>

export const Workspace = z.object({
  generatedAt: z.string(),
  projects: z.array(Project),
  /** Recently active agent sessions outside any known project. */
  elsewhere: z.array(AgentSignal.extend({ cwd: z.string() })),
  warnings: z.array(z.string()),
})
export type Workspace = z.infer<typeof Workspace>

/** Stop listening. Returned by anything that starts a subscription. */
export type Unsubscribe = () => void

/**
 * A value, or the promise of one.
 *
 * Ports use this where an implementation may reasonably be either: asking a
 * running object is immediate, asking across a process is not, and a port that
 * insisted on a promise would make the immediate answer pretend.
 */
export type Awaitable<T> = T | Promise<T>
