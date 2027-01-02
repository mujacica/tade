import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRunsWithoutTails, type Shell } from '@tade/checks-core'
import {
  type AccountKind,
  type AccountModels,
  AccountName,
  type AccountSwap,
  type AgentSignal,
  type Asker,
  accountDir,
  accountFor,
  accountModelsDir,
  accountModelsFile,
  accountSaid,
  accountWritten,
  afterGates,
  answersFor,
  atOnceIn,
  type BackgroundWork,
  branchOfTask,
  type Carrier,
  type Caution,
  CHANNEL_SUMMARIES,
  type Config,
  ConfigSchema,
  cappedSays,
  capThread,
  carriedOn,
  carriesTrailer,
  choicesFor,
  companyOf,
  companyOfAccount,
  composeAgentPrompt,
  conversationsKeptOf,
  cutShortTold,
  type DoneRule,
  ENDPOINT,
  type EventFilter,
  type EventInput,
  endingTold,
  endpointAt,
  expandHome,
  extensionsRoot,
  FIRST_CHOSEN,
  fallbackIn,
  finishedFrom,
  firstChoices,
  foldersHeldOn,
  folderTrouble,
  forOrchestrator,
  GATE_READS,
  type Gated,
  GIVE_UP,
  goneChannels,
  groupTitle,
  HERE,
  type HeadMove,
  harnessNow,
  hasLinks,
  hereProblem,
  type IntakeCandidate,
  isAccountOf,
  isCapped,
  isChatLane,
  isChatTask,
  isThreadAgent,
  jobWork,
  keptDetail,
  type LaneId,
  type LookTrouble,
  leftOnOwn,
  linkedTo,
  linkRows,
  linksInUse,
  listsWithout,
  loadConfig,
  looksFile,
  machineLabel,
  madeInReflog,
  mayMoveTo,
  modelDetail,
  modelLastRunOn,
  modelLinked,
  modelRefused,
  modelsDue,
  moveRefused,
  NeedsUnmet,
  type Note,
  needsOf,
  needsProblem,
  needsUnmetHere,
  nextRefused,
  noAttributionFor,
  noRoomSays,
  noSpend,
  notClaudePlan,
  notesFor,
  notesGiven,
  OWN_SIGN_IN,
  OWNER_LINES,
  type Owners,
  onOwnSignIn,
  orchestratorAccount,
  orchestratorAt,
  orchestratorName,
  orchestratorNext,
  orchestratorOfThread,
  orchestratorOn,
  orchestratorSettings,
  orchestratorsOf,
  orchestratorUnsaid,
  otherFolders,
  ownAnswers,
  ownerCompany,
  ownerId,
  ownersFrom,
  ownOffSays,
  ownSignInLabel,
  ownSignInName,
  ownSignInOn,
  PAUSED_BY_CAP,
  type PastLimit,
  PLACE_LINES,
  PLAN_TIGHT,
  type Plan,
  type PlanBusy,
  type PlanChoice,
  type PlanSaid,
  type PlanSource,
  type PlanStanding,
  PROVIDERS,
  placesFrom,
  planKey,
  planLabel,
  planStandings,
  plansSaidFrom,
  postsElsewhere,
  producesPath,
  producesProblem,
  providerInDoubt,
  pushFor,
  type QuietSaid,
  REFUSAL_ENDS,
  ROUTE_ROLES,
  type RouteQuery,
  type RouteRole,
  readAttribution,
  recordAttribution,
  recordsDir,
  refusalOf,
  refusedFrom,
  refusedReason,
  renamedConfig,
  renamesFrom,
  renamesIn,
  resolveRoute,
  roleOfTask,
  routeIn,
  rowModel,
  runtimeDir,
  type Schedule,
  type ScheduleAsked,
  type Scopes,
  type Sender,
  type SetupEnded,
  type SinceSaid,
  type StartCondition,
  type Stuck,
  senderAbout,
  senderOfTask,
  sendRefused,
  signInChosen,
  signInSaid,
  signsInAs,
  sinceLastLook,
  sizeSaid,
  sourceOf,
  spendFrom,
  startingModel,
  swapHomesFrom,
  swapsFrom,
  TADE,
  TASK_KINDS,
  TASK_SIZES,
  type TadeEvent,
  TaskId,
  type TaskKind,
  type TaskPersona,
  type TaskSize,
  type TaskSource,
  THINKING_LEVELS,
  type ThinkingLevel,
  TODO_MATCH_READS,
  TODO_READS,
  type Todo,
  taskBudgetUsd,
  taskOrigin,
  terminalShell,
  threadIs,
  threadNamed,
  todoFor,
  topicOfAgent,
  trailerWarning,
  UNSIZED,
  type Unsubscribe,
  watchCapOf,
  withoutAccount,
  workspaceFor,
  writesFreely,
} from '@tade/core'
import { tipsOf } from '@tade/core/git-bundle'
import { OwnLabels } from '@tade/core/machine-labels'
import { narrow } from '@tade/core/private'
import { rename } from '@tade/core/rename'
import {
  LaneNotFoundError,
  type LaneScreen,
  type Piece,
  type PieceOptions,
  type PointerReport,
  type ResizeOptions,
  type WheelTurn,
  type WorkspaceCapabilities,
  type WorkspaceDriver,
} from '@tade/drivers-core'
import {
  type AccountStatus,
  type HarnessAccount,
  type HarnessModels,
  type HarnessSession,
  type HarnessSpend,
  type HistoryAsk,
  type HistoryPage,
  invocable,
  modelsOffered,
  NO_HISTORY,
  noHarnessSpend,
  type Offer,
  offer,
  type PermissionDecision,
  type RunId,
  resumeOffer,
  type SignIn,
  type SignInHere,
  type SkillSaid,
  type SkillsHere,
  type Support,
  skillOwner,
  steeredWords,
  WORKER_ENV,
  type WorkerAdapter,
  type WorkerCapabilities,
  type WorkerExtras,
  type WorkerHandle,
  type WorkerImage,
  type WorkerModel,
  WorkerNotFoundError,
  WorkerRefusedError,
  type WorkPage,
  withSkill,
} from '@tade/harnesses-core'
import { git, type OffMain, offMain, offMainSaid, readCommits } from '@tade/status'
import type { Reporter } from '@tade/telemetry'
import { parse as parseYaml } from 'yaml'
import type { AccountView } from './accounts.ts'
import {
  askPlans,
  borrowersOf,
  carryRefused,
  harnessAccount,
  identityOf,
  listAccounts,
  noConversationSays,
  planSources,
  type SignInKind,
  signInKindOf,
  signInMoved,
  signIns,
  toldAnything,
  wasTold,
} from './accounts.ts'
import { asMaker, makerNow } from './acting-as.ts'
import { answerAgentTool, BOX_TOOLS } from './agent-tools.ts'
import { type WorkPageSource, type WorkSource, workCan, workOptions } from './agent-work.ts'
import { recordAuthored } from './authored.ts'
import { budgetOf, raiseBudget } from './box-budget.ts'
import { raiseCalls } from './box-calls.ts'
import {
  type BoxedAgents,
  type BoxedDoing,
  type BoxedRepo,
  type BoxedTold,
  boxedHandle,
  boxedRecord,
  NOT_FROM_HERE,
  PICTURES_IN_BOX,
  PICTURES_NOT_SEEN,
  SKILLS_IN_BOX,
  STARTED_WITHOUT_PICTURES,
} from './boxed.ts'
import { type BroughtBack, bringBack } from './bring-back.ts'
import { guardBudget } from './budget.ts'
import { buildsEnv } from './builds.ts'
import { checksQueueWait, externalProblem, stoppedInstruction } from './bump-detectors.ts'
import { carryPiece, mcpForBox } from './carried.ts'
import { channelSummariesFor, reopenChat } from './chats.ts'
import { boxSetup, checksGate, checksTold, sharesCheckout } from './checks.ts'
import {
  type CiSettledReport,
  type CiWaitingTask,
  ciWaitingIn,
  recordCiSettled,
} from './ci-waits.ts'
import { type KeptWrite, keptIn, recordKept } from './config-kept.ts'
import { handedOver } from './document-versions.ts'
import {
  documentsFolder,
  documentsOf,
  followsProblem,
  removedDocument,
  settleDocuments,
  waitedDetail,
} from './documents.ts'
import { type DoneCame, finishOnce } from './done-once.ts'
import { chooseDriver, troubleSaid } from './driver-choice.ts'
import { EventLog, type EventStore } from './events.ts'
import { fenceEnv } from './fence.ts'
import {
  type FoundWork,
  fireAgentSchedule,
  fireHereAgent,
  foundLanded,
  makeFoundWork,
  RUN_AGENT_LINES,
  runAgentDone,
  runLanded,
} from './found.ts'
import { FRESH_READ_MS, freshWords, withinMs } from './fresh.ts'
import {
  givenSays,
  heldBack,
  missingHere,
  namesSaid,
  type ToGive,
  type Told,
  wordsIn,
} from './given.ts'
import {
  accountKey,
  adapterKey,
  HARNESS_ADAPTERS,
  type HarnessOptions,
  heldByHarnesses,
} from './harnesses.ts'
import { heldMoveError } from './held-moves.ts'
import { takeBackOwnIgnore } from './ignore.ts'
import { type Taken, takeIntake } from './intake.ts'
import {
  linkedModelSaid,
  linkedModels,
  NoLinkRuns,
  pickedSaid,
  pickRow,
  type RowHost,
  type RowPicked,
} from './link-start.ts'
import { type LinkChange, type LinkHost, linkedProjects, linkingSays, linkNow } from './linking.ts'
import { type HomeLock, lockHome } from './lock.ts'
import { ensureMachine, ifMissing, type MachineFile, mintEpoch } from './machine-file.ts'
import { Memory, type Noted } from './memory.ts'
import { type RetireRequest, retireNote, settleNotes } from './notes.ts'
import { OpenWaits } from './open-waits.ts'
import {
  type Asked,
  agentsAway,
  type FolderHost,
  folderRefused,
  forgetFolder,
  moveOwn,
  setFolder,
  setOwnSignIn,
} from './own-folders.ts'
import { notStartable, type ParkedBy, park } from './parked.ts'
import { personaFor } from './persona-for.ts'
import { makePlan, type PlanMade } from './plans.ts'
import { inTime, Pool } from './pool.ts'
import { worktreePortEnv } from './ports.ts'
import {
  BOX_SETUP_LOG,
  boxSetupLine,
  preparedDetail,
  setupBefore,
  setupEndedOf,
  setupLogPath,
  setupTold,
  writeSetupEnded,
} from './prepare.ts'
import { runningCheckout, runningVersion } from './programs.ts'
import { changeQueued, type HeldHow, holdQueued, type QueueChangeRequest } from './queue-changes.ts'
import { READ_FOR_BOX } from './read-for-box.ts'
import { type LaneRecord, LaneRegistry, type SpawnRequest } from './registry.ts'
import { modelOnRoute } from './route-model.ts'
import { settleRuns, taskGone } from './run-files.ts'
import type { SaidSearch } from './said.ts'
import {
  type CheckedLaunch,
  checkLaunch,
  launchSelection,
  ScheduledRouteHold,
  scheduledRoute,
} from './scheduled-route.ts'
import { type KeptSchedule, type ScheduleScope, Schedules } from './schedules.ts'
import { type Scratch, Scratches, scratchOf, type Untold } from './scratch.ts'
import {
  REVIEWING_READS,
  type Reviewing,
  recordSettled,
  reviewingFrom,
  type SettledReview,
  settlingIn,
} from './settling.ts'
import { PREVIEW_FROM_BOX, RECORD_FROM_BOX } from './shown-from-box.ts'
import { continueRun as continueAgent } from './sleep.ts'
import { StoppedAgents } from './stops.ts'
import { Stucks } from './stucks.ts'
import { balanceAccounts, type RunningAgent, swappedHere } from './swaps.ts'
import { DiskSweeper, type Swept } from './sweep.ts'
import {
  BUMP_EVENTS,
  type BumpRequest,
  type BumpResult,
  type Dest,
  type LiveBump,
  type SavedMove,
  TaskBumps,
} from './task-bump.ts'
import { takeTitle, taskSaid, titleForWork } from './task-said.ts'
import {
  aloneOn,
  beginBoxedAt,
  beginBoxedFrom,
  beginFrom,
  createTask,
  finishRemovals,
  freeBranch,
  guardName,
  keepBranch,
  NOBODY,
  nameTask,
  nameTaskSetup,
  type ParkResult,
  type RemoveResult,
  readTaskFile,
  removeTask,
  setTaskAccount,
  setTitle,
  TASK_BRANCH_PREFIX,
  type TaskWorktree,
  taskContextPath,
  taskFilePath,
  worktreeBack,
  worktreesAgain,
} from './tasks.ts'
import {
  findTerminal,
  matchingLines,
  nextTerminal,
  shellsFrom,
  type TerminalInfo,
} from './terminals.ts'
import { type HeardIn, madeFor, ThreadAsks } from './thread-asks.ts'
import { type ThreadDrafters, ThreadTitles } from './thread-titles.ts'
import { todosOf } from './todos-fold.ts'
import { TurnWhyFacts } from './turn-whys.ts'
import { keyOf, stillUnheard, unheardLanes, unheardSaid } from './unheard.ts'
import {
  type ExtensionCall,
  type PendingApproval,
  type RunVitals,
  type StartRunRequest,
  type SteerUnread,
  type SteerWaits,
  type UpInLane,
  WorkerSupervisor,
  type WorkerSupervisorOptions,
} from './workers.ts'
import { WRITE_FOR_BOX } from './write-for-box.ts'

// The workbench: everything Tade is holding while it is open — the lanes, the
// journal, the agents under supervision, the notes.
//
// It is an object, not a service. There is no server here because there is
// nothing left for one to guard: what is running is the driver's to report,
// what happened is the journal's, what the work looks like is git's. Closing
// the workbench lets go of all of it and stops none of it.

export interface WorkbenchOptions {
  home: string
  /** Whether the caller already read a config file; otherwise `open` reads its existence itself. */
  configExists?: boolean
  /** Overrides `workspace.driver`. Mostly for tests. */
  driver?: string
  version?: string
  /**
   * Where the harness keeps its sessions, for reading back what an agent spent
   * while nobody was watching. Defaults to the harness's own location, which
   * is where agents write because Tade deliberately does not move them.
   */
  sessionsRoot?: string
  /** Whose home harnesses find their own sign-ins in: for tests, so none reads yours. */
  harnessHome?: string
  /**
   * How a harness's adapter is made, by name, in place of the registry's
   * (`HARNESS_ADAPTERS`): for tests, so a window opened in one never asks the
   * machine's own `claude` or `codex` who it is signed in as. Only names the
   * registry has; the rest are made as it says.
   */
  harnesses?: Readonly<Record<string, (opts: HarnessOptions) => WorkerAdapter>>
  /**
   * What extensions give agents: extras at launch, and a way to run the tools
   * they call. Passed in, so the workbench never has to know what an extension
   * is — only that there may be more to hand an agent than its prompt.
   */
  extensions?: WorkbenchExtensions
  /**
   * How a model is reached for a thread's title and summary (`thread-titles.ts`): whoever opens
   * the window knows the routes and keys. Absent, threads keep their first words and nothing is
   * summarised — a Tade Server, a test, `tade status`.
   */
  threadDrafters?: ThreadDrafters
  /**
   * Where Tade's own trouble goes. Nothing is sent unless the window opened
   * one that sends; what it is for here is timing agents' turns.
   */
  report?: Reporter
  /**
   * The home is held, and its journal opened, by whoever opens this: a Tade
   * Server, which holds its home (`tade.lock`) and writes one journal in
   * sealed segments (design §6.3) that this workbench reads and writes through
   * the seam (`EventStore`) as a window reads `events.jsonl`. Absent, the
   * workbench locks the home and opens its `events.jsonl` itself, as it always
   * has. Closing the workbench closes neither: they are the holder's.
   *
   * `agents`, where the holder has them: every agent starts in a box on the
   * server's nodes rather than in a lane here (`boxed.ts`), and stops there.
   *
   * `user`, whose Tade this is on the server: only that user's schedules and
   * watches are listed and run here, and the ones it makes are theirs
   * (`ScheduleScope`). Absent, every schedule in the home is this one's.
   *
   * `via`, where the turn the orchestrator is in was heard: the platform a
   * message came on (`slack`, `jira`), asked when it makes a task, so what
   * Slack started is routed as Slack's (`workers.sources`). Null for a turn
   * from anywhere else.
   */
  held?: {
    journal: EventStore
    agents?: BoxedAgents
    user?: ScheduleScope
    via?: () => TaskSource | null
  }
}

/** A lock somebody else holds: let go of by them. */
const HELD_ELSEWHERE: HomeLock = { release: async () => {} }

/** A journal somebody else opened: written and read here, closed by them. */
function keptOpen(journal: EventStore): EventStore {
  return {
    append: (input) => journal.append(input),
    read: (filter) => journal.read(filter),
    pages: (filter, size) => journal.pages(filter, size),
    subscribe: (fn, filter) => journal.subscribe(fn, filter),
    close: async () => {},
  }
}

export interface WorkbenchExtensions {
  /**
   * What an agent starting on a task in this project gets besides its prompt,
   * in terms of the harness it runs in.
   */
  extras(target: {
    project: string
    task: string
    cwd: string
    harness: string
    /** Its agent works in a box, so a tool that reads or writes its files here refuses it. */
    boxed?: boolean
    /** The account it starts as, null for the own sign-in, and what that is where it is no Claude plan. */
    as?: { account: string | null; notClaude?: string }
  }): WorkerExtras | undefined
  /** Whether what is written to a task may be about any project (`freelyTold`), once a workbench holds the tasks. */
  useWork?(freely: (task: string) => Promise<boolean>): void
  /** The connections there are here, by the name a linked project allows one by (`given.ts`). */
  connections?(): readonly string[]
  /** Those of them its agents read already, and are allowed only to change things through. */
  connectionsRead?(): readonly string[]
  /** Run a tool an agent called. Throws with the reason it could not. */
  call(call: ExtensionCall & { project: string }): Promise<string>
  /**
   * What the extensions make of a command an agent is held at, for what the
   * approval rules do not name. Only ever stricter, never an allow, and given
   * a deadline by whoever answers: an agent is waiting on it.
   */
  caution(request: {
    project: string
    task: string
    worktree: string
    tool: string
    command: string
    input: Readonly<Record<string, unknown>>
    decided: { tier: 'auto' | 'soft' | 'hard'; rule: string; reason: string }
    signal: AbortSignal
  }): Promise<{ caution: Caution | null; problems: readonly string[] }>
  /** What an agent is told of files it just wrote, or null (`ExtensionHost.wroteSays`). */
  wroteSays?(about: {
    project: string
    task: string
    cwd: string
    paths: readonly string[]
    before: readonly string[]
    boxed: boolean
  }): string | null
}

export interface WorkbenchInfo {
  pid: number
  version: string
  driver: string
  capabilities: WorkspaceCapabilities
  home: string
  openedAt: number
  lanes: number
  runs: number
  approvals: string
}

export interface CreateTaskRequest {
  project: string
  slug: string
  intent: string
  /** Defaults to the project's configured root. */
  root?: string
  base?: string
  /** No branch until there is work to name it after. */
  detached?: boolean
  /** What the agent should know before it starts: written beside its task file. */
  context?: string
  /** Where the work came from, kept with the task and shown beside it. */
  links?: readonly { title: string; url: string }[]
  /** Where the agent works; the project's own answer (`workspaceFor`) unless said. */
  workspace?: 'checkout' | 'worktree'
  /** The change this task is one repository's share of, by its slug. */
  effort?: string
  /** Its harness, when that is not the route's. */
  harness?: string
  /** The branch two machines' copies of it are merged on (`mergeProposal`): pushed there, never put up for review. */
  merges?: string
  /** Who asked for it, as `TaskOrigin` says it: kept with the task and in the journal. */
  by?: string
  /** How it counts as finished; `said` unless chosen. */
  done?: DoneRule
  /**
   * The document it produces rather than a change to the code, named in the
   * task's documents folder: what an agent sent to plan, audit or research writes.
   */
  produces?: string
  /** What kind of work it is (`TASK_KINDS`): an `operate` or `answer` task never gets an agent. */
  kind?: TaskKind
  /** The size chosen for it, whose route sits between the project's and its role's. */
  size?: TaskSize
  /**
   * Where the ask was heard, where `by` does not say it: a task the owner's
   * orchestrator made from what Slack or Jira said (`workers.sources`).
   */
  via?: TaskSource
  /** The persona its agent is told as, where a template's step named one; otherwise the rule picks (`personaByOrigin`). */
  persona?: TaskPersona
  /** When it starts: after other tasks, not before a time. Made now, started by the queue. */
  start?: StartCondition
  /** Made parked, for queued work on its way to another machine (`CreateTaskOptions.parked`). */
  parked?: boolean
  /**
   * The labels a machine must carry to run it (`TaskFile.needs`, `needs.ts`):
   * a start on a machine without them is refused with why, and queued work
   * waits for one. Refused where any is not a label.
   */
  needs?: readonly string[]
  /** Made as a proposal for the orchestrator to decide (`proposals.ts`), called this. */
  proposed?: { title: string }
  /** The to-do item it is for, where that is known and not to be matched by its words (`bringBack`). */
  todo?: string
  /** The press from another device that made it, by its own key: what a press sent again finds it by. */
  asked?: string
  /**
   * The tasks whose documents this work acts on, where it waits on none of
   * them: written on its `task_created` line, which is what marks each
   * document acted on (`documentsIn`). Refused for a task with no document,
   * and for the document's own agent (`followsProblem`).
   */
  follows?: readonly string[]
  /** Whoever makes it puts it in a thread they name (`conversation_attached`): never in the one being answered. */
  inThread?: boolean
}

/**
 * How many commits one look at a project reads, at the most.
 *
 * A bound rather than a window: the look is already limited to commits since
 * the last one written down, and this is what stops a machine that was shut
 * for a fortnight from reading a year of history to find them.
 */
const COMMITS_SEEN = 200
/** How long a commit nobody has claimed is left before it is written down as nobody's. */
const CLAIMED_MS = 10_000

/** How long a sign-in that has said nothing about its plan has to say it is signed in, before a swap passes it by. */
const SIGNED_IN_MS = 5_000

/**
 * An agent started: past its project's limit by `over`, and with the links it passed over and the
 * pictures it was not given, in words.
 */
export type Started = LaneRecord & { over?: PastLimit; passed?: string; pictures?: string }

/** How long work no link could run waits before it is tried again (`linkWait`). */
const LINK_RETRY_MS = 2 * 60_000
/**
 * Removed tasks' conversations archived at once: each is a copy and a gzip of
 * a store of up to 14 MB, about a tenth of a second a megabyte, and the
 * window's own thread does part of it.
 */
const ARCHIVING_AT_ONCE = 3

/** How long closing waits for conversations still being archived; the next open finishes the rest. */
const ARCHIVING_CLOSE_MS = 10_000

export interface RemoveTaskRequest {
  root: string
  worktree: string
  branch: string
  /** The task's id: whose folder to take away, and what says it shares the checkout. */
  task?: string
  force?: boolean
  /**
   * Who asked (`you`, `orchestrator`, a device, `cli`) and through what, written on
   * `task_removed`: on 25 Dec nobody could tell from the journal which of the five
   * doors a removal came through.
   */
  by?: string
  why?: string
}

/** Whether a journal line is this workbench's: every one, or its person's where a server holds it. */
const forScope = (line: Pick<TadeEvent, 'for'>, user: string | undefined): boolean =>
  user === undefined || line.for == null || line.for === user

export class Workbench {
  readonly home: string
  readonly log: EventStore
  readonly registry: LaneRegistry
  readonly driver: WorkspaceDriver
  readonly workers: WorkerSupervisor
  /** The config as it was opened, and as the window has changed it since. */
  config: Config
  /** Whether a config file was actually read; false means no open-project list is known. Settings updates it on a reload. */
  configExists?: boolean
  readonly memory: Memory
  /** Who this machine is to the person's others: its id and its journal's epoch (`machine-file.ts`). */
  readonly machine: MachineFile
  /** The schedules as told: `kept` rather than `schedules`, which is the method that lists them. */
  private readonly kept: Schedules
  /** Whose subscription each sign-in said it is when last asked (`accounts`), by harness and name. */
  private readonly identities = new Map<string, string>()
  /**
   * What kind of sign-in each said it is when last asked (`signInKindOf`), by
   * the same key: what makes the own sign-in on a subscription a plan
   * (`paysFor`), since nothing in the config says so.
   */
  private readonly kinds = new Map<string, SignInKind>()
  /** The own sign-ins a swap pass asked what kind they are, so a pass asks each once. */
  private readonly kindAsked = new Set<string>()
  /**
   * The last reading of each sign-in's plan the journal held when this opened
   * (`plansSaidFrom`, by `planKey`): what a harness that hears its plan only
   * while working says after a restart, until one of its agents says more —
   * and kept as each new one is written (`rememberPlans`), so a reading any
   * adapter heard is here without anybody asking again.
   */
  private readonly plansSaid = new Map<string, PlanSaid>()
  /** Stops keeping `plansSaid` as `plan_said` lines are written (`rememberPlans`). */
  private stopRemembering: Unsubscribe | null = null
  /** Which agents are in a `tade_wait` (`open-waits.ts`), kept from `rememberWaits` on. */
  private readonly openWaits = new OpenWaits()
  /** Where each task's agent stands against Tade's caps and its own conversation (`stucks.ts`). */
  private readonly stuckFacts = new Stucks()
  /** Why each agent's last turn failed or was paused (`turn-whys.ts`). */
  private readonly turnWhys = new TurnWhyFacts()
  private readonly stoppedAgents = new StoppedAgents()
  private readonly bumps: TaskBumps
  private readonly stopBumpWakes: Unsubscribe | null
  /** Stops stopping a scheduled run's thread agent at its turn's end (`runAgentDone`). */
  private readonly stopRunAgents: Unsubscribe | null
  /** Whose each channel and topic is and was (`thread-owners.ts`), kept as each line is written. */
  readonly owners: Owners
  private readonly stopOwners: Unsubscribe
  /** What agents were asked in threads and have not answered (`thread-asks.ts`). */
  readonly threadAsks: ThreadAsks
  /**
   * The thread whose question the orchestrator is answering now, and its channel: the work it
   * makes meanwhile is that thread's. Told by whatever holds the threads.
   */
  heardIn: (() => HeardIn | null) | null = null
  /** Whether the orchestrator's turn now is on the person's own words: told by whatever holds it. */
  forPerson: (() => boolean) | null = null
  /** The job a task's agent left running (`jobs.ts`): told by whatever holds the jobs. */
  jobOf: ((task: string) => { id: string } | undefined) | null = null
  /** Naming and summarising threads on the small route (`thread-titles.ts`); null where nothing reaches a model. */
  readonly titles: ThreadTitles | null
  private readonly stoppingAgents = new Set<string>()
  /**
   * Every `account_swapped` line (`swap.ts`), read once at open and kept as
   * each is written, and their fold: which sign-in new agents of a sign-in
   * that ran low run as instead, and where each agent a swap moved came from.
   */
  private readonly swapLines: TadeEvent[] = []
  /** Every account rename the journal holds, oldest first (`account_renamed`). */
  private readonly renames: { from: string; to: string }[] = []
  /** What an account a line names is called now (`renamesFrom`). */
  private renamed: (name: string | null) => string | null = (name) => name
  private swaps = new Map<string, AccountSwap>()
  private swapHomes = new Map<string, { home: string | null; on: string | null }>()
  /** The `workers.swap` pass under way, so two never overlap. */
  private balancing: Promise<void> | null = null
  private readonly lock: HomeLock
  /**
   * Whose this Tade is, on a server with users (`held.user`): the tasks it
   * makes are filed as theirs and its look reads only theirs. Null anywhere
   * else, where every task in the home is this one's.
   */
  readonly scope: ScheduleScope | null
  private readonly version: string
  /** One adapter per harness there is, the same ones the supervisor answers runs with. */
  private readonly adapters: Record<string, WorkerAdapter>
  /** How an adapter is made, for an account's, which is made the first time it is needed. */
  private readonly harnessOptions: HarnessOptions
  /** What makes each harness's adapter: the registry's, unless a test said otherwise. */
  private readonly harnesses: Readonly<Record<string, (opts: HarnessOptions) => WorkerAdapter>>
  private readonly openedAt = Date.now()
  private closing: Promise<void> | null = null
  /** When each agent's view was opened again after ending under a working agent (`laneEnded`). */
  private readonly viewsReopened = new Map<string, number[]>()
  /** Views lost and not yet said, said together (`viewLost`). */
  private readonly viewsLost: string[] = []
  private viewsLostTimer: NodeJS.Timeout | null = null
  private readonly extensions: WorkbenchExtensions | null
  /** A route's provider and model that disagree, said once a window (`modelFor`). */
  private readonly disagreeing = new Set<string>()
  /** Agents a swap left where they were for want of their model there, each said once. */
  private readonly stayed = new Set<string>()
  /** An account was asked in the background since the beat last looked (`refreshDueModels`). */
  private modelsMoved = false
  /** Adapters made only to ask for an account's models, where agents are boxed (`lister`). */
  private readonly listers = new Map<string, WorkerAdapter>()
  /** Tasks no link of their project could run when last tried, with why (`linkWait`). */
  private readonly linkWaits = new Map<string, { said: string; until: number; config: Config }>()
  /** Agents past the limit's guard and not yet listed as running (`guardParallel`). */
  private readonly pastGuard = new Set<string>()
  /** The temporary folders of removed tasks, settled one after another (`scratch.ts`). */
  private readonly scratches: Scratches
  private readonly sweeper: DiskSweeper
  /** Removed tasks' conversations being archived (`settleRunsLater`), a few at a time. */
  private readonly archiving = new Pool(ARCHIVING_AT_ONCE)
  private readonly settlingRuns = new Set<Promise<void>>()
  /** The first thing archiving could not even say, for whoever closes: there is nowhere else to say it. */
  private archiveTrouble: { err: unknown } | null = null
  /** The look at commits still going, which a second caller joins (`lookAtCommits`). */
  private lookingAtCommits: Promise<void> | null = null
  /** When the oldest commit the last look left unclaimed was made (`CLAIMED_MS`). */
  private unclaimedSince = Number.POSITIVE_INFINITY
  /** The look at check runs still going, which a second caller joins (`lookAtChecks`). */
  private lookingAtChecks: Promise<void> | null = null
  /** The look at how setups ended, which a second caller joins (`lookAtSetups`). */
  private lookingAtSetups: Promise<void> | null = null
  /** The look for agents nobody hears, which a second caller joins (`mendChannels`). */
  private mending: Promise<void> | null = null
  /** What the last look for unheard agents found, to be found again before it is mended. */
  private unheardBefore = new Set<string>()
  /** The agents that look could not mend, by task, in their rows' words. */
  private unheardNow: ReadonlyMap<string, string> = new Map()
  /** The lanes already written down as not mended, so each is said once. */
  private readonly unheardTold = new Set<string>()

  /** Where a server holds this workbench's agents: in boxes on its nodes (`boxed.ts`). */
  private readonly boxed: BoxedAgents | null
  /** Where the orchestrator's turn was heard, asked when it makes a task (`held.via`). */
  private readonly heardVia: (() => TaskSource | null) | null
  /**
   * Searching what agents said and did, which the window answers on the thread it reads agents'
   * records on (`useSaid`): what an agent's `tade_search_said` asks. Null until a window gives it.
   */
  said: SaidSearch | null = null
  /** The tasks whose agents this workbench started in a box, until they end or it stops them. */
  private readonly inBoxes = new Map<string, WorkerHandle>()
  /** The boxed tasks `stopAgent` is stopping: their agents' end is the stop's, not their own. */
  private readonly stoppingBoxes = new Set<string>()
  /** Each boxed task's last bringing back, which the next waits for (`bringBack`): one a task. */
  private readonly bringing = new Map<string, Promise<void>>()
  /** What was said of names in what a linked project's agent is told, once a window (`sayNames`). */
  private readonly namesTold = new Set<string>()
  /** Each boxed task's last word on why its work was not brought back, said once until it changes (`bringingBack`). */
  private readonly leftSaid = new Map<string, string>()
  /** When each account was last given another folder, by its plan's key (`keepFolders`). */
  private readonly foldersSince = new Map<string, number>()
  /** The folder each account's adapter was made for, by its key. */
  private readonly accountDirs = new Map<string, string>()
  /** Each account being removed, which a second removal joins (`removeAccount`): one an account. */
  private readonly removingAccounts = new Map<string, Promise<void>>()
  /** This machine's labels, once a task needed one (`needsUnmet`). */
  private labelsHere: OwnLabels | null = null
  /** How a tool an agent calls is run here: Tade's own, or an extension's (`answerAgentTool`). */
  private readonly answerTool: ((call: ExtensionCall) => Promise<string>) | null

  private constructor(opts: {
    owners: Owners
    threadAsks: ThreadAsks
    home: string
    version: string
    driver: WorkspaceDriver
    log: EventStore
    registry: LaneRegistry
    workers: WorkerSupervisor
    config: Config
    configExists?: boolean
    lock: HomeLock
    adapters: Record<string, WorkerAdapter>
    harnessOptions: HarnessOptions
    harnesses: Readonly<Record<string, (opts: HarnessOptions) => WorkerAdapter>>
    extensions?: WorkbenchExtensions
    threadDrafters?: ThreadDrafters
    machine: MachineFile
    boxed?: BoxedAgents
    answerTool?: (call: ExtensionCall) => Promise<string>
    scope?: ScheduleScope
    heardVia?: () => TaskSource | null
  }) {
    this.boxed = opts.boxed ?? null
    this.heardVia = opts.heardVia ?? null
    this.answerTool = opts.answerTool ?? null
    // A boxed agent that ended by itself ends its run here: the queue's room
    // frees, and `runs()` stops counting it, as a host lane's exit does — and
    // `run_exited` is written, as the supervisor writes one for a host lane.
    // Its box stays up, keeping its conversation, so without the line the
    // journal said only `box_started`, and the window and the server's own
    // status read it as running until somebody stopped its box. One this
    // workbench is stopping is the stop's to write (`box_stopped`), and one it
    // did not start, or already stopped, is not its run to end.
    opts.boxed?.onEnded?.((task) => {
      const ran = this.inBoxes.get(task)
      this.inBoxes.delete(task)
      if (!ran || this.stoppingBoxes.has(task)) return
      void this.log.append({ type: 'run_exited', task, run: ran.run, detail: { code: null } })
    })
    // And whatever it committed comes out of its box, after every turn and at its end.
    opts.boxed?.onSettled?.((task) => {
      void this.bringBack(task)
    })
    this.home = opts.home
    this.machine = opts.machine
    this.adapters = opts.adapters
    this.harnessOptions = opts.harnessOptions
    this.harnesses = opts.harnesses
    this.version = opts.version
    this.driver = opts.driver
    this.log = opts.log
    this.registry = opts.registry
    this.scratches = new Scratches({
      home: opts.home,
      log: opts.log,
      lanes: () => opts.registry.list(),
    })
    this.sweeper = new DiskSweeper({
      home: opts.home,
      config: () => this.config,
      log: opts.log,
      lanes: () => opts.registry.list(),
      adapters: () => Object.values(this.adapters),
    })
    this.workers = opts.workers
    this.config = opts.config
    this.configExists = opts.configExists
    this.bumps = new TaskBumps({
      home: this.home,
      log: this.log,
      config: () => this.config,
      observes: (task) => this.workers.has(`${task}/agent` as RunId),
      live: (task) => this.bumpLive(task),
      ends: (task) => this.workers.endsOf(`${task}/agent` as RunId),
      stopReason: (task, lines) => this.bumpStopReason(task, lines),
      destination: async (task, live, from, to, saved) =>
        this.bumpDestination(task, live, from, to, saved),
    })
    this.stopBumpWakes = this.boxed
      ? null
      : this.log.subscribe((event) => this.bumps.wake(event), { types: BUMP_EVENTS })
    // A scheduled run's thread agent stops when its turn ends, its thread kept (`runAgentDone`).
    this.stopRunAgents = this.boxed
      ? null
      : this.log.subscribe(
          (event) => {
            runAgentDone(this, event).catch((err: unknown) =>
              this.log.append({
                type: 'warning',
                task: event.task,
                detail: {
                  message: `${event.task} ran for a schedule and was not stopped after its turn: ${err instanceof Error ? err.message : String(err)}`,
                },
              }),
            )
          },
          { types: [RUN_AGENT_LINES[0]] },
        )
    this.owners = opts.owners
    this.threadAsks = opts.threadAsks
    this.stopOwners = this.log.subscribe(
      (event) => {
        if (forScope(event, opts.scope?.user)) this.owners.add(event)
      },
      { types: [...OWNER_LINES] },
    )
    this.lock = opts.lock
    this.memory = Memory.open(opts.home)
    this.kept = Schedules.open(opts.home, opts.scope ?? null)
    this.scope = opts.scope ?? null
    this.extensions = opts.extensions ?? null
    // A server's journal is its own, and its threads its users': named there, not here.
    this.titles =
      opts.threadDrafters && !this.boxed
        ? new ThreadTitles(
            {
              home: opts.home,
              log: opts.log,
              config: () => this.config,
              events: (filter) => this.events(filter),
              eventPages: (filter, size) => this.eventPages(filter, size),
            },
            opts.threadDrafters,
          )
        : null
    this.titles?.start()
  }

  static async open(opts: WorkbenchOptions): Promise<Workbench> {
    // The home holds the journal, the notes, the keys and every file beside
    // them, so it is its owner's alone: made 0700, and one an older Tade made
    // 0755 narrowed on every open, which keeps out other people on the machine
    // whatever mode each file in it was written with. A narrowing that fails
    // is said, never what stops the window opening.
    await mkdir(opts.home, { recursive: true, mode: 0o700 })
    const unnarrowed = await narrow(opts.home, 0o700).then(
      () => null,
      (cause: unknown) =>
        `could not make ${opts.home} readable by its owner alone: ${String(cause)}`,
    )
    const lock = opts.held ? HELD_ELSEWHERE : await lockHome(opts.home)
    // Kept out here so the failure path can close it: an open that got as far
    // as the journal and then went wrong — no driver, a registry that would not
    // load — used to release the lock and leave the file behind, which is the
    // descriptor `doClose` says the garbage collector now throws about.
    let journal: EventStore | null = null
    try {
      // A broken config must not stop Tade opening; `tade config --check` is
      // where a typo gets reported, so here it degrades to defaults.
      // Boxed, every agent has a branch of its own, so no push mode is said to need one.
      const loaded = await loadConfig(join(opts.home, 'config.yaml'), {
        boxed: opts.held?.agents !== undefined,
      })
      const config = loaded.ok ? loaded.config : ConfigSchema.parse({})
      // Who this home is, before its journal: a journal about to begin from
      // nothing begins a new epoch, so a copy of the old one elsewhere is set
      // aside rather than taken to go on (`machine-file.ts`).
      const machine = await ensureMachine(opts.home, Date.now())
      // This home's own `events.jsonl`, unless a server holds the journal.
      let own: EventLog | null = null
      let log: EventStore
      if (opts.held) log = keptOpen(opts.held.journal)
      else {
        own = await EventLog.open({
          path: join(opts.home, 'events.jsonl'),
          journal: { maxBytes: config.journal.max_mb * 1_048_576 },
        })
        log = own
      }
      journal = log
      // A journal that folded is another history of the lines it had served,
      // so it is a new life of it.
      if (own !== null && own.folded > 0) machine.file = await mintEpoch(opts.home, Date.now())
      if (unnarrowed) await log.append({ type: 'warning', detail: { message: unnarrowed } })
      // A home met for the first time is not news; a known one whose journal
      // began again, or whose machine file would not read, is.
      if (machine.newEpoch !== null) {
        await log.append({
          type: 'warning',
          detail: {
            message: `This machine's journal is a new epoch (${machine.file.epoch.id}): ${machine.newEpoch}`,
          },
        })
      }
      const { driver, warning } = await chooseDriver({
        wanted: opts.driver ?? config.workspace.driver,
        config,
        home: opts.home,
        trouble: troubleSaid(log),
      })
      if (warning) await log.append({ type: 'warning', detail: { message: warning } })
      const lanes = join(opts.home, 'lanes.json')
      if (!loaded.ok) {
        await log.append({
          type: 'warning',
          detail: {
            message: `config.yaml is invalid, using defaults: ${loaded.issues[0]?.message ?? ''}`,
          },
        })
      }
      // A setting Tade used to read and does not any more. Said once a window,
      // because the alternative is a key that quietly does nothing and a
      // person who goes on believing it works.
      for (const said of loaded.ok ? loaded.warnings : []) {
        await log.append({ type: 'warning', detail: { message: `config.yaml: ${said}` } })
      }
      // A channel answer whose channel is not here is read past too, and said
      // once a window beside the other config warnings. Archived channels are
      // in this fold and keep their answers. A failed look says it could not
      // check, never that every configured channel is gone.
      if (loaded.ok && Object.keys(config.channels).length > 0) {
        const lines = await log.read({ types: PLACE_LINES }).catch(async (cause: unknown) => {
          await log.append({
            type: 'warning',
            detail: {
              message: `config.yaml: the channels could not be read, so channels.* could not be checked: ${String(cause)}`,
            },
          })
          return null
        })
        if (lines !== null) {
          const scope = opts.held?.user
          const mine = lines.filter(
            (line) => scope === undefined || line.for == null || line.for === scope.user,
          )
          const places = placesFrom(mine)
          for (const id of goneChannels(
            config,
            places.channels.map((one) => one.id),
          ))
            await log.append({
              type: 'warning',
              detail: {
                message: `config.yaml: channels.${id} is ignored: #${id} is gone or was never made`,
              },
            })
        }
      }
      // One adapter per harness there is; the route's is the default.
      const harnessOptions: HarnessOptions = {
        runDir: join(opts.home, 'runs'),
        socketDir: runtimeDir(opts.home),
        // A box's agents run on its node's route, which is no account of this home's.
        ...(opts.held?.agents ? {} : { modelsDir: accountModelsDir(opts.home) }),
        approvals: config.approvals.mode,
        // An agent's lane ends with this window under `pty`: one that had not reached its host
        // yet is handed to it as the window lets go (`DurableAdapter.detach`).
        handOver: true,
        ...(opts.sessionsRoot ? { sessionsRoot: opts.sessionsRoot } : {}),
        ...(opts.harnessHome ? { home: opts.harnessHome } : {}),
        // Into the agent's own lane, through its driver: nothing else reaches it.
        type: (run: RunId, text: string) =>
          registry.write(run as unknown as LaneId, Buffer.from(text, 'utf8')),
        onWarning: (message: string) => {
          void log.append({ type: 'warning', detail: { message } }).catch(() => {})
        },
      }
      const harnesses = Object.fromEntries(
        Object.entries(HARNESS_ADAPTERS).map(([id, make]) => [id, opts.harnesses?.[id] ?? make]),
      )
      const adapters: Record<string, WorkerAdapter> = Object.fromEntries(
        Object.entries(harnesses).map(([id, make]) => [id, make(harnessOptions)]),
      )
      // Opened once the harnesses are here, since an agent's lane may be only a view of it: what
      // they still hold is asked, so a lane gone with the window is not said to be its agent gone.
      const registry = await LaneRegistry.open({
        driver,
        log,
        home: opts.home,
        path: lanes,
        held: () => heldByHarnesses(Object.values(adapters)),
      })
      const defaultHarness = config.workers.routes[config.workers.default]?.harness ?? 'durable'
      const fallback = adapters[defaultHarness] ?? adapters.pi
      if (!fallback) throw new Error(`no harness called ${defaultHarness}`)
      const threadAsks = new ThreadAsks({
        home: opts.home,
        append: (input) => log.append(input),
        whose: (thread) => workbench.whoseAsked(thread),
        trouble: (task, message) => {
          log
            .append({ type: 'warning', task, detail: { message } })
            .catch((error: unknown) =>
              opts.report?.trouble({ error, where: 'an answer in a thread', task }),
            )
        },
      })
      const workers = new WorkerSupervisor({
        home: opts.home,
        adapter: fallback,
        adapters,
        log,
        versions: () => workbench.config.documents,
        gated: () => workbench.gated,
        approvals: {
          mode: config.approvals.mode,
          autoAllow: config.approvals.auto_allow,
          rules: config.approvals.rules,
        },
        ...(opts.report ? { report: opts.report } : {}),
        // The checks rule: a push with nothing green behind it comes back
        // refused, with what is missing and the call that fixes it.
        checks: checksGate({
          config,
          tadeHome: opts.home,
          events: () => log.read({ types: ['tool_call'] }).catch(() => []),
          head: async (worktree) => {
            const head = await git(worktree, ['rev-parse', 'HEAD'])
            return head.ok ? head.stdout.trim() : null
          },
        }),
        // Written into the task, not held: the branch may be named long after,
        // by a window opened later. Not one taken from the opening instruction,
        // where the work has a name of its own (`takeTitle`).
        onTitle: (task, title, named) => {
          void takeTitle(opts.home, task, title, named).catch(() => {})
        },
        // What an agent says to what a thread asked it is a line of that thread.
        threadAsks,
        // A tool an agent calls runs in this process: Tade's own, or an extension's.
        onExtensionCall: (call) =>
          asMaker({ agent: call.task }, () =>
            answerAgentTool(
              {
                ...opts,
                log,
                tasks: () => workbench,
                said: () => workbench.said,
                asks: () => threadAsks,
                threads: () => workbench,
              },
              call,
            ),
          ),
        onBoundary: (task) => workbench.bumps.consider(task),
        // And so does a second reading of what it is about to run. Left out
        // where there are no extensions, which is the gate Tade has on its own.
        ...(opts.extensions
          ? {
              caution: (call: Parameters<WorkbenchExtensions['caution']>[0]) =>
                opts.extensions!.caution(call),
              wroteSays: async (
                about: Parameters<NonNullable<WorkerSupervisorOptions['wroteSays']>>[0],
              ) =>
                opts.extensions?.wroteSays?.({
                  ...about,
                  project: about.task.split('/')[0] ?? '',
                  boxed: (await workbench.inBox(about.task)) !== null,
                }) ?? null,
            }
          : {}),
      })

      // Whose each channel and thread is, before anything can be asked of one: every line that
      // changes it from here on is heard by the workbench itself (`thread-owners.ts`).
      const owned = await log.read({ types: [...OWNER_LINES] })
      const workbench = new Workbench({
        threadAsks,
        owners: ownersFrom(owned.filter((line) => forScope(line, opts.held?.user?.user))),
        home: opts.home,
        version: opts.version ?? '0.0.0',
        driver,
        log,
        registry,
        workers,
        config,
        configExists: opts.configExists ?? (loaded.ok ? loaded.exists : false),
        lock,
        adapters,
        harnessOptions,
        harnesses,
        ...(opts.extensions ? { extensions: opts.extensions } : {}),
        ...(opts.threadDrafters ? { threadDrafters: opts.threadDrafters } : {}),
        machine: machine.file,
        ...(opts.held?.agents ? { boxed: opts.held.agents } : {}),
        ...(opts.held?.user ? { scope: opts.held.user } : {}),
        ...(opts.held?.via ? { heardVia: opts.held.via } : {}),
        // The same answer for an agent in a box, whose call comes over its node's link.
        answerTool: (call) =>
          answerAgentTool(
            {
              ...opts,
              log,
              tasks: () => workbench,
              said: () => workbench.said,
              asks: () => threadAsks,
              threads: () => workbench,
            },
            call,
          ),
      })
      opts.extensions?.useWork?.((task) => workbench.freelyTold(task))
      await log.append({
        type: 'tade_opened',
        // Which Tade it is, written down because a running process cannot be
        // asked: `tade host upgrade` reads it back by the pid that holds the
        // home, to say what the service runs before a restart and after it.
        detail: {
          pid: process.pid,
          driver: driver.id,
          lanes: registry.list().length,
          version: runningVersion(),
          // And the commit, where it runs from a checkout, whose version says nothing of where it is.
          commit: runningCheckout()?.commit ?? null,
        },
      })
      // Pick the agents that kept working back up: the channel first, so their
      // extensions can reconnect, then the spend that went unreported while
      // there was nothing for them to report to. Neither is fatal. Anything an
      // agent wrote for itself gets a commit now, so it is reviewable.
      await recordAuthored(
        extensionsRoot(opts.home, config.orchestrator.extensions),
        'tools written since Tade was last open',
      )
      // Before anything looks at the tasks: a removal Tade stopped in the middle
      // of is finished, so none is left half removed.
      for (const done of await finishRemovals({ home: opts.home, config, log }).catch(
        (err: unknown) => {
          void log.append({
            type: 'warning',
            detail: {
              message: `no removal begun before Tade last closed was finished: ${err instanceof Error ? err.message : String(err)}`,
            },
          })
          return []
        },
      )) {
        await log.append({
          type: 'task_removed',
          task: done.task,
          detail: {
            branch: done.branch,
            worktree: done.worktree,
            forced: done.forced,
            finished: 'on opening, begun before Tade last closed',
            ...(done.kept ? keptDetail(done.kept) : {}),
          },
        })
      }
      // A restored home has its tasks' files and none of their worktrees, and
      // what was pushed can be put back.
      await worktreesAgain({
        home: opts.home,
        config,
        log,
        scope: opts.held?.user ?? null,
      }).catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `no task's worktree was made again: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.resupervise().catch(() => {})
      await workbench.reconcileSpend().catch(() => {})
      await workbench.recallWrites().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `which files the agents wrote before Tade opened was not read back, so a file one left uncommitted reads as nobody's: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.lookAtCommits().catch(() => {})
      await workbench.lookAtChecks().catch(() => {})
      await workbench.rememberSwaps().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `no account swap was read back, so new agents run as the accounts the settings name until a plan runs low again: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.rememberWaits().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `which agents are waiting (tade_wait) was not read back, so one that waits reads waiting for you until it is woken: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await threadAsks
        .recall((types) => log.read({ types: [...types] as never }))
        .catch((err: unknown) =>
          log.append({
            type: 'warning',
            detail: {
              message: `what agents were asked in threads was not read back, so an answer to one stays in its agent's own conversation: ${err instanceof Error ? err.message : String(err)}`,
            },
          }),
        )
      await workbench.rememberStucks().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `which agents are stopped at a cap or cannot resume was not read back, so status says neither until one happens again: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.rememberStops().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `which agents were stopped on purpose was not read back, so one stopped before it changed anything reads as failed: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.rememberPlans().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `no plan reading was read back, so plans read as nothing said until an agent says: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await workbench.lookAtSetups().catch((err: unknown) =>
        log.append({
          type: 'warning',
          detail: {
            message: `no worktree setup stopped at its deadline was looked for: ${err instanceof Error ? err.message : String(err)}`,
          },
        }),
      )
      await settleDocuments(workbench, config.documents.keep_days)
      await settleNotes({ home: opts.home, memory: workbench.memory, log }, config.notes.keep_days)
      await workbench.settleRunFiles()
      return workbench
    } catch (err) {
      await journal?.close().catch(() => {})
      await lock.release()
      throw err
    }
  }

  /**
   * Open the channel again for agents that were already working.
   *
   * An agent whose window closed has an extension dialling for a socket that
   * is no longer there. Putting it back is what makes reopening whole rather
   * than partial: without it a surviving agent can be typed at and nothing
   * else — no journal, no spend as it happens, and under `policy` a gate with
   * nobody at the other end, which refuses everything.
   */
  private async resupervise(): Promise<void> {
    for (const lane of this.registry.list()) {
      if (lane.kind !== 'agent' || !lane.alive) continue
      await this.resuperviseLane(lane)
    }
  }

  /** Listen again for one agent lane that is working; whether it is listened to now. */
  private async resuperviseLane(lane: LaneRecord): Promise<boolean> {
    // By the harness it was started in: another adapter would listen on a
    // channel its agent never dials.
    const harness = lane.harness ?? (await this.harnessOf(lane.task))
    // And the account it was started on, whose adapter is made again here.
    const resumed = await Promise.resolve()
      .then(() => this.adapterFor(harness, lane.account))
      .then(() =>
        this.workers.resume({
          task: lane.task as never,
          run: lane.id as RunId,
          cwd: lane.spec.cwd,
          prompt: '',
          harness: adapterKey(harness, lane.account),
        }),
      )
      .catch(() => null)
    if (resumed) this.followExit(lane.id as LaneId)
    return resumed !== null
  }

  /**
   * The agents whose lane is working with nobody listening for their Tade
   * calls, as the last look found them, by task: what their rows say instead
   * of what status would. Empty when every one is heard (`unheard.ts`).
   */
  unheard(): ReadonlyMap<string, string> {
    return this.unheardNow
  }

  /**
   * Look for agents nobody is listening to, and listen again: supervised
   * again where nothing supervises a working lane, started again where the
   * socket it dials is gone. Each one mended or not is written down
   * (`agent_unheard`), which is how the orchestrator and the window are told.
   * Only what two looks in a row found is mended (`stillUnheard`), and one a
   * caller joins while it runs, like `lookAtChecks`.
   */
  mendChannels(): Promise<void> {
    this.mending ??= this.mendChannelsOnce().finally(() => {
      this.mending = null
    })
    return this.mending
  }

  private async mendChannelsOnce(): Promise<void> {
    const found = await unheardLanes(this.registry.list(), (run) => this.workers.has(run as RunId))
    const { mend, seen } = stillUnheard(found, this.unheardBefore)
    this.unheardBefore = seen
    const still = new Map<string, string>()
    for (const one of mend) {
      const key = keyOf(one)
      let mended: 'listened again' | 'started again' | null = null
      let error: string | null = null
      try {
        if (one.why === 'unsupervised' && (await this.resuperviseLane(one.lane))) {
          mended = 'listened again'
        } else {
          // Its socket gone from under a run that is supervised, or one that
          // would not be taken back: started again, which carries its
          // conversation and binds the socket afresh — what a person's stop
          // and start did for the four on 2026-11-25.
          await this.stopAgent(one.task)
          await this.startAgent({ task: one.task as TaskId, cwd: one.lane.spec.cwd, prompt: '' })
          mended = 'started again'
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      if (!mended) still.set(one.task, unheardSaid(one.why, one.missed))
      // Said once per lane that could not be mended: tried again every look,
      // and a line a minute about the same agent is a journal nobody reads.
      if (!mended && this.unheardTold.has(key)) continue
      if (!mended) this.unheardTold.add(key)
      await this.log.append({
        type: 'agent_unheard',
        task: one.task,
        lane: one.lane.id,
        detail: {
          why: one.why,
          missed: one.missed,
          mended,
          ...(error ? { error } : {}),
        },
      })
    }
    this.unheardNow = still
  }

  /**
   * Tell the supervisor when an agent's lane ends. The lane is the only thing
   * that sees it: an agent running in a terminal takes its channel down with
   * it, so it never gets to say it exited.
   */
  private followExit(lane: LaneId): void {
    // The start being followed, so this lane's exit can only ever end it: one
    // said after the lane was closed for a restart under the same id — moving
    // an agent to another account — is not the new run's (`RunState.start`).
    const start = this.workers.startOf(lane as unknown as RunId) ?? undefined
    const ended = (code: number | null, signal: number | null) =>
      // A throw here is reported as unawaited (`watchProcess`), which is where it belongs.
      void this.laneEnded(lane, code, signal, start)
    // A short-lived agent can exit while spawn is still saving its lane.
    // Use the exit the registry saw instead of subscribing to a dead lane.
    const record = this.registry.get(lane)
    if (!record) return
    if (!record.alive) {
      ended(record.exitCode, null)
      return
    }
    try {
      const stop = this.registry.onExit(lane, ({ code, signal }) => {
        stop()
        ended(code, signal)
      })
    } catch (err) {
      if (!(err instanceof LaneNotFoundError)) throw err
      // The driver let go of the lane after the registry look above. Its exit still belongs to
      // this start; there is simply no lane left to subscribe to.
      ended(record.exitCode, null)
    }
  }

  /**
   * An agent's lane ended. Where its harness holds the agent itself (`held`) and still does, only
   * the view ended: the agent works on, so its view is opened again and nothing is stopped.
   * Anything else is the agent's end (`WorkerSupervisor.gone`).
   *
   * Ending it there says `stop` to the harness, which for an agent host is "end this agent". At
   * 05:08 on 26 Dec a test guard in another project SIGKILLed every `node` on the machine that was
   * not its own ancestor: 64 views, and not the host. Each view's exit was taken for its agent's,
   * so Tade itself ended all 64 agents mid-turn in their host, which then had nothing to hold.
   */
  private async laneEnded(
    lane: LaneId,
    code: number | null,
    signal: number | null,
    start: number | undefined,
  ): Promise<void> {
    // Only the start this lane was followed for, still supervised: one stopped on purpose — whose
    // host may not have let go of it yet — or started again since is not a view to put back.
    const ours = () =>
      start !== undefined && this.workers.startOf(lane as unknown as RunId) === start
    const held = this.closing || !ours() ? false : await this.stillHeld(lane)
    // Asking the harness and opening the view both yield. A stop or a close in either wait makes
    // this exit somebody else's, and no warning about a view put back is due after it.
    if (this.closing || !ours()) return
    if (held === false) {
      await this.workers.gone(lane as unknown as RunId, code, start)
      return
    }
    const how = signal ? `was killed (signal ${signal})` : `ended (code ${code ?? 'unknown'})`
    if (held !== true) {
      // A look that failed is not an agent that ended: ending it would end work nobody can bring
      // back, and leaving it is only a run supervised a while longer.
      this.viewLost(
        lane,
        how,
        `its harness could not say whether the agent works on (${held}), so it was not stopped`,
      )
      return
    }
    const now = Date.now()
    const recent = (this.viewsReopened.get(lane) ?? []).filter((at) => now - at < VIEW_AGAIN_MS)
    if (recent.length >= VIEWS_AGAIN_AT_MOST) {
      this.viewLost(
        lane,
        how,
        `its view ended ${recent.length + 1} times in ${VIEW_AGAIN_MS / 1000}s, so it was not opened again; the agent works on in its host`,
      )
      return
    }
    this.viewsReopened.set(lane, [...recent, now])
    let reopened: LaneRecord
    try {
      reopened = await this.registry.relaunch(lane)
    } catch (err) {
      if (this.closing || !ours()) return
      const why = err instanceof Error ? err.message : String(err)
      this.viewLost(
        lane,
        how,
        `its view could not be opened again (${why}); the agent works on in its host`,
      )
      return
    }
    if (this.closing || !ours()) return
    if (!reopened.alive) {
      // It ended again before it could be followed. That is another exit, not a view put back.
      this.followExit(lane)
      return
    }
    this.viewLost(lane, how, 'its agent works on in its host, and its view was opened again')
    this.followExit(lane)
  }

  /**
   * Whether a lane's agent is still held by its harness: true or false, or why it could not look.
   * False for any lane whose harness keeps no agent past its lane, or is no longer there to ask.
   */
  private async stillHeld(lane: LaneId): Promise<boolean | string> {
    const record = this.registry.get(lane)
    if (record?.kind !== 'agent') return false
    let adapter: WorkerAdapter
    try {
      adapter = this.adapterFor(record.harness, record.account)
    } catch (err) {
      // A harness that cannot be made any more holds nothing, and its lane's end is its agent's,
      // which is what `gone` was always told: said, so a harness gone missing is not silent.
      this.viewLost(lane, 'ended', `its harness could not be asked (${(err as Error).message})`)
      return false
    }
    if (!adapter.held) return false
    const asked = await adapter.held().catch((err: Error) => `it failed: ${err.message}`)
    if (typeof asked === 'string') return asked
    return asked === null ? 'it did not answer in time' : asked.includes(lane)
  }

  /**
   * Said loudly, as one warning for every view lost together: a burst is one cause, and the
   * signal it names is what tells somebody it came from outside Tade.
   */
  private viewLost(lane: LaneId, how: string, then: string): void {
    this.viewsLost.push(`${lane} ${how}: ${then}`)
    if (this.viewsLostTimer) return
    // Unawaited, a journal that could not take it is reported (`watchProcess`), never dropped.
    this.viewsLostTimer = setTimeout(() => void this.sayViewsLost(), VIEWS_LOST_MS)
    this.viewsLostTimer.unref?.()
  }

  /** The views lost and not yet said, said now: by the timer, or by the window closing. */
  private async sayViewsLost(): Promise<void> {
    if (this.viewsLostTimer) clearTimeout(this.viewsLostTimer)
    this.viewsLostTimer = null
    const lost = this.viewsLost.splice(0)
    if (lost.length === 0) return
    const message =
      lost.length === 1
        ? `An agent's view ended: ${lost[0]}`
        : `${lost.length} agents' views ended at once, which is something outside Tade ending them:\n${lost.join('\n')}`
    await this.log.append({ type: 'warning', detail: { message } })
  }

  /**
   * Read back which files each agent wrote before this window opened, out of its harness's own
   * record (`WorkerAdapter.wrote`): whose an uncommitted file is in a shared checkout — the
   * own-diff check, the conflict forecast — was otherwise only what this window saw written, so
   * after a restart every file left uncommitted read as nobody's. A record that could not be read
   * is said, and leaves that agent's files as nobody Tade can say, as before.
   */
  private async recallWrites(): Promise<void> {
    const seen = new Set<string>()
    for (const lane of this.registry.list()) {
      if (lane.kind !== 'agent' || seen.has(lane.task)) continue
      seen.add(lane.task)
      const harness = lane.harness ?? (await this.harnessOf(lane.task))
      try {
        const adapter = this.adapterFor(harness, lane.account)
        const wrote = (await adapter.wrote?.(lane.task as TaskId, lane.spec.cwd)) ?? []
        this.workers.recalled(lane.task, wrote)
      } catch (err) {
        await this.log.append({
          type: 'warning',
          task: lane.task,
          detail: {
            message: `which files ${lane.task}'s agent wrote before Tade opened was not read back, so a file it left uncommitted reads as nobody's: ${err instanceof Error ? err.message : String(err)}`,
          },
        })
      }
    }
  }

  /**
   * Account for what the agents spent while nobody was watching.
   *
   * The supervision extension reports each turn as it happens, but only while
   * Tade is there to be told — and under a driver whose lanes outlive the
   * window, it often is not. A harness writes every message to its own record
   * regardless, so on opening we compare what that says against what the
   * journal already knows — that task's usage, off the index, and never every
   * usage line there is (84k of them, read before the window drew anything) —
   * and record the difference. The harness's record is the ledger; the journal
   * is a copy of it that can fall behind. Best effort by design: a session we
   * cannot read leaves the accounting short, which is a worse answer than the
   * truth and a far better one than refusing to open.
   */
  private async reconcileSpend(): Promise<void> {
    for (const lane of this.registry.list()) {
      if (lane.kind !== 'agent') continue
      const harness = lane.harness ?? (await this.harnessOf(lane.task))
      const adapter = await Promise.resolve()
        .then(() => this.adapterFor(harness, lane.account))
        .catch(() => null)
      const session = await Promise.resolve()
        .then(() => adapter?.spent(lane.task as TaskId, lane.spec.cwd) ?? noHarnessSpend())
        .catch(() => noHarnessSpend())
      if (session.messages === 0) continue
      const told = await this.log
        .read({ types: ['usage', 'run_started'], task: lane.task })
        .catch(() => [])
      // Behind the egress proxy on a key route the proxy's lines are the
      // record, and the session's own tally is the same calls again.
      if (told.findLast((one) => one.type === 'run_started')?.detail.spentBy === 'egress') continue
      const known = spendFrom(told).byTask[lane.task] ?? noSpend()
      // What this harness's dollars are worth, so money it cannot price is
      // never reconciled in: the journal reads a plan's turns as no money, so
      // the difference would be the whole session, written again at every
      // open and never closing. Tokens reconcile either way.
      //
      // It cannot fire as things are — a harness that declares it cannot
      // price a turn keeps no price in its own record either, and both that
      // do report nothing — and it is here so that a change to one of them
      // cannot quietly open it.
      const prices = adapter?.capabilities.spend.usd !== 'none'
      // Each measure on its own, never below nothing: a harness whose record
      // keeps tokens and no prices (Claude Code's) knows less money than the
      // journal was told live, and that is not a refund.
      const missing = {
        input: Math.max(0, session.input - known.input),
        output: Math.max(0, session.output - known.output),
        cacheRead: Math.max(0, session.cacheRead - known.cacheRead),
        cacheWrite: Math.max(0, session.cacheWrite - known.cacheWrite),
        tokens: Math.max(0, session.tokens - known.tokens),
        usd: prices ? Math.max(0, session.usd - known.usd) : 0,
      }
      // Only ever forward. The journal knowing more than the session means the
      // session was trimmed or replaced, and inventing a negative charge to
      // make the two agree would corrupt every total that reads it.
      if (missing.tokens <= 0 && missing.usd <= 0) continue
      const exact = prices ? Math.max(0, session.usdExact - known.usdExact) : 0
      const estimated = prices ? Math.max(0, session.usdEstimated - known.usdEstimated) : 0
      for (const part of planParts(missing, session, known.tokensOnPlan)) {
        for (const line of pricedParts(
          part,
          exact,
          estimated,
          // What a custom endpoint charges is nobody's here to say.
          adapter?.ownModelsOnly ? 'none' : (adapter?.capabilities.spend.usd ?? 'estimate'),
        )) {
          const { priced, ...counts } = line
          await this.log.append({
            type: 'usage',
            task: lane.task,
            detail: {
              ...counts,
              // What it last ran on, so the spend lands on a model rather than on
              // the bucket for nothing recorded — written the one way every other
              // writer writes it, or money found later would be a row of its own.
              ...modelDetail(session.model),
              priced,
              // And whose it was: the lane says which harness and which sign-in,
              // so money found later is filed exactly where the live turns were.
              harness,
              ...(lane.account ? { account: lane.account } : {}),
              source: 'session',
              reason: 'spent while Tade was closed',
            },
          })
        }
      }
    }
  }

  /**
   * Write down commits nobody has written down yet, once each.
   *
   * How much an agent actually wrote is the one statistic that cannot be
   * answered by asking again later. `git log` is a query, and every answer it
   * gives changes: a rebase rewrites the shas, a squash merge collapses ten
   * commits into one, and removing a worktree takes the whole history of that
   * branch with it. So the count is kept at the moment it is true, keyed by
   * sha, which is exactly what `watch_found` does for a watch — the journal is
   * the record, and nothing here holds one of its own.
   *
   * Only commits since the last one written down. On a machine that has never
   * run Tade that means nothing at all: a project's first open would otherwise
   * dump years of somebody else's history into today, and a chart that spikes
   * on the day you installed something is a chart nobody trusts again.
   *
   * Best effort throughout. A project whose root has moved, a checkout that is
   * not a repository and a git that will not run are all the same answer as a
   * project with no new commits, because counting things may never be why a
   * window fails to open.
   *
   * One look at a time, as with check runs: a caller that comes while one is
   * going joins it, or two looks that both read the journal before either
   * wrote put the same commit in twice — 49 shas went in more than once.
   */
  lookAtCommits(): Promise<void> {
    this.lookingAtCommits ??= this.lookAtCommitsOnce().finally(() => {
      this.lookingAtCommits = null
    })
    return this.lookingAtCommits
  }

  private async lookAtCommitsOnce(): Promise<void> {
    const written = await this.log.read({ types: ['commit_seen'] }).catch(() => [])
    const seen = new Set<string>()
    for (const event of written) {
      const sha = event.detail.sha
      if (typeof sha === 'string') seen.add(sha)
    }
    // Where to start: `sinceLastLook`'s to decide, and the one part of this
    // worth testing on its own.
    const newest = sinceLastLook(
      written,
      written.length > 0 ? [] : await this.log.read({ types: ['tade_opened'] }).catch(() => []),
    )
    // A second of overlap, because git's `--since` is granular to the second
    // and a commit made in the same second as the boundary would fall the
    // wrong side of it. Overlapping costs nothing: the sha decides what is
    // new, not the window.
    const since = Math.min(newest === 0 ? Date.now() : newest, this.unclaimedSince) - 1_000
    let unclaimed = Number.POSITIVE_INFINITY
    for (const [project, settings] of Object.entries(this.config.projects)) {
      const root = settings?.root
      if (!root) continue
      const plain = noAttributionFor(this.config, project)
      const commits = await readAttribution(this.home)
        .then(({ commits: recorded }) =>
          readCommits(root, { limit: COMMITS_SEEN, since, recorded }),
        )
        .catch(() => [])
      // Oldest first, so the journal reads in the order the work happened.
      for (const commit of [...commits].reverse()) {
        if (seen.has(commit.sha)) continue
        // This line is written once, and an agent's host writes down whose its
        // commit is a moment after git made it: one nobody has claimed yet is
        // left for the next look, which starts from it.
        if (plain && commit.task === null && Date.now() - commit.at < CLAIMED_MS) {
          unclaimed = Math.min(unclaimed, commit.at)
          continue
        }
        seen.add(commit.sha)
        await this.log
          .append({
            type: 'commit_seen',
            // Whose it is, is the trailer's to say. A commit without one is
            // nobody's, and is counted as the project's rather than guessed on
            // to whichever agent happened to be running when it landed.
            task: commit.task,
            detail: {
              sha: commit.sha,
              project,
              // When it actually landed, which is not when we noticed: a
              // window that opens on Tuesday and catches up Monday's work
              // would otherwise put Monday's commits in Tuesday's total.
              at: commit.at,
              attributed: commit.task !== null,
              added: commit.added,
              removed: commit.removed,
              files: commit.files,
            },
          })
          .catch(() => {})
      }
    }
    this.unclaimedSince = unclaimed
  }

  /**
   * Write down check runs nobody has written down yet, once each.
   *
   * A run is already kept where it ran — `checks.jsonl` in that directory's own
   * records — but that file rotates at a couple of hundred runs and goes with
   * the task. So "how often does `types` fail, and how long does it take" would
   * be answerable only about work in progress, the opposite of the question.
   *
   * Read rather than written at the moment of running, for the same reason
   * commits are: `tade check` runs with no window, and a second writer in one
   * journal would interleave with the window's. The run it wrote is picked up
   * by whichever window opens next, keyed by the run's own id, so nothing is
   * counted twice and nothing is missed because nobody was watching.
   *
   * One look at a time: a caller that comes while one is going joins it. The
   * window looks every minute whether or not the last look finished, and two
   * looks that both read the journal before either wrote put the same run in
   * twice — on a stalled machine, one cancelled run went in eight times.
   */
  lookAtChecks(): Promise<void> {
    this.lookingAtChecks ??= this.lookAtChecksOnce().finally(() => {
      this.lookingAtChecks = null
    })
    return this.lookingAtChecks
  }

  private async lookAtChecksOnce(): Promise<void> {
    const written = await this.log.read({ types: ['check_ran'] }).catch(() => [])
    const seen = new Set<string>()
    for (const event of written) {
      const id = event.detail.run
      if (typeof id === 'string') seen.add(id)
    }
    // Every folder that could hold runs: each project's own, and each agent's
    // in `worktree` mode, where its checks actually ran.
    const roots = new Map<string, { task: string | null; project: string }>()
    for (const name of Object.keys(this.config.projects))
      roots.set(recordsDir(this.home, name), { task: null, project: name })
    for (const lane of this.registry.list()) {
      const project = lane.task.split('/')[0] ?? ''
      if (lane.kind !== 'agent' || sharesCheckout(this.config, project, lane.spec.cwd)) continue
      roots.set(recordsDir(this.home, project, lane.task), { task: lane.task, project })
    }
    for (const [root, { task, project }] of roots) {
      // Less their tails, which this never says: what is kept of a record
      // that has not changed is read instead of it, even by a window opened
      // tomorrow (`readRunsWithoutTails`).
      const runs = await readRunsWithoutTails(root).catch(() => [])
      for (const run of runs) {
        if (seen.has(run.id)) continue
        seen.add(run.id)
        const attributed =
          task ??
          (typeof run.task === 'string' && run.task === run.by && run.task.split('/')[0] === project
            ? run.task
            : null)
        const started = Date.parse(run.startedAt ?? '')
        const finished = Date.parse(run.finishedAt ?? '')
        const ms =
          Number.isFinite(started) && Number.isFinite(finished) && finished >= started
            ? finished - started
            : null
        await this.log
          .append({
            type: 'check_ran',
            task: attributed,
            detail: {
              run: run.id,
              check: run.check,
              state: run.state,
              required: run.required,
              where: run.where.kind,
              runner: run.where.kind === 'here' ? run.where.runner : run.where.forge,
              by: run.by ?? 'unknown',
              ...(Number.isFinite(started) ? { startedAt: started } : {}),
              // A nonzero exit alone does not say whether the tests ran. An
              // attributable named failure is stronger than a busy runner or a hook that never ran.
              infrastructure:
                run.state !== 'passed' &&
                (run.state !== 'failed' ||
                  !run.failing?.files.length ||
                  externalProblem(run.summary ?? '')),
              // When it ran, not when this window read it out of the file: a
              // run from yesterday picked up at today's open is yesterday's.
              ...(Number.isFinite(finished)
                ? { at: finished }
                : Number.isFinite(started)
                  ? { at: started }
                  : {}),
              ...(ms === null ? {} : { ms }),
            },
          })
          .catch(() => {})
      }
    }
  }

  /**
   * Write down each worktree setup that was stopped at its deadline
   * (`setup_cut_short`), as its lane wrote the ending (`setupEndedOf`).
   *
   * The lane is the only thing there when a setup ends, and only whoever holds
   * the home may append, so the lane writes a file and this reads it — at
   * open, and on the window's minute with the commits and the checks. Keyed by
   * the task and when it ended, so looking again only ever adds, and a look a
   * caller joins while it runs, like `lookAtChecks`. Every agent lane the
   * registry keeps is looked at, a dead one's too: an agent that finished
   * while the window was closed still began on a half-made tree.
   */
  lookAtSetups(): Promise<void> {
    this.lookingAtSetups ??= this.lookAtSetupsOnce().finally(() => {
      this.lookingAtSetups = null
    })
    return this.lookingAtSetups
  }

  private async lookAtSetupsOnce(): Promise<void> {
    // Thrown rather than read as none: a look that could not read what it wrote
    // before would write every ending again.
    const written = await this.log.read({ types: ['setup_cut_short'] })
    const seen = new Set(written.map((event) => `${event.task}\0${String(event.detail.at)}`))
    const looked = new Set<string>()
    for (const lane of this.registry.list()) {
      if (lane.kind !== 'agent' || looked.has(lane.task)) continue
      looked.add(lane.task)
      const ended = await setupEndedOf(this.home, lane.task)
      if (ended?.how !== 'deadline') continue
      const key = `${lane.task}\0${String(ended.at)}`
      if (seen.has(key)) continue
      seen.add(key)
      // Thrown to whoever looked: the next look finds it unwritten and tries again.
      await this.log.append({
        type: 'setup_cut_short',
        task: lane.task,
        lane: lane.id,
        detail: {
          command: ended.command,
          deadline_s: ended.deadline_s,
          ran_s: ended.ran_s,
          at: ended.at,
          log: setupLogPath(this.home, lane.task),
        },
      })
    }
  }

  /** Every sign-in's plan as its harness last said (`planSources`), or once asked (`askPlans`). */
  planUsage(only?: PlanChoice): PlanSource[] {
    return planSources(this.config, {
      only,
      adapterFor: this.adapterFor.bind(this),
      identity: (harness, name) => this.identities.get(`${harness}\u0000${name ?? ''}`) ?? null,
      remembered: (harness, name) => this.plansSaid.get(planKey(harness, name)) ?? null,
      borrowing: this.borrowing.bind(this),
      kind: (harness, name) => this.kinds.get(`${harness}\u0000${name ?? ''}`) ?? null,
    })
  }

  askPlans(timeoutMs: number, only?: PlanChoice): Promise<PlanSource[]> {
    return askPlans(
      this.config,
      {
        adapterFor: this.adapterFor.bind(this),
        remembered: (harness, name) => this.plansSaid.get(planKey(harness, name)) ?? null,
        borrowing: this.borrowing.bind(this),
        kind: (harness, name) => this.kinds.get(`${harness}\u0000${name ?? ''}`) ?? null,
      },
      timeoutMs,
      only,
    )
  }

  /**
   * The adapters already made for the harnesses that run on a sign-in without
   * being its own (`borrowersOf`), whose live plan reading is that sign-in's:
   * never one made to ask, which would add a harness nobody started.
   */
  private borrowing(harness: string, name: string | null): WorkerAdapter[] {
    return borrowersOf(harness).flatMap((id) => this.adapters[adapterKey(id, name)] ?? [])
  }

  /**
   * Read back the last reading of every sign-in's plan (`plan_said`), so a
   * plan the journal heard about is still drawn — marked remembered, as of
   * when it was said — after the conversation that heard it, and after a
   * restart. Best effort: a journal that would not answer leaves the plans
   * as their harnesses hold them, which is what they were before.
   */
  async rememberPlans(): Promise<void> {
    // And every reading written from now on, as it is written: a harness holds
    // only what its own agents told it, so a reading another adapter heard —
    // a borrower's, one written by a harness this process did not make — was
    // otherwise drawn only after a restart. A subscription, never a timer:
    // nothing is asked, and nothing moves until an agent says something.
    // Subscribed before the read, so a line written during it is not missed;
    // the newest wins either way (`keepPlans`).
    this.stopRemembering ??= this.log.subscribe((event) => this.keepPlans([event]), {
      types: ['plan_said'],
    })
    await this.rememberRenames()
    this.keepFolders(await this.log.read({ types: ['state_change'] }))
    this.keepPlans(await this.log.read({ types: ['plan_said'] }))
  }

  /**
   * Read back which agents are in a `tade_wait`, and keep each line written
   * from now on (`OpenWaits`): what `waitingOf` answers the look with.
   */
  async rememberWaits(): Promise<void> {
    await this.openWaits.open(this.log)
  }

  /**
   * Read back where each agent stands against Tade's caps and its own conversation, and keep each
   * line written from now on (`stucks.ts`): what `stucks` answers the look with.
   */
  async rememberStucks(): Promise<void> {
    await this.stuckFacts.open(this.log)
  }

  /** Read back which agents were stopped on purpose, and keep each stop from now on (`stops.ts`). */
  async rememberStops(): Promise<void> {
    await this.stoppedAgents.open(this.log)
    await this.turnWhys.open(this.log)
  }

  /** Every task whose agent was stopped on purpose and has not been started since. */
  stopped(): ReadonlySet<string> {
    return this.stoppedAgents.tasks()
  }

  /** Why a task's last turn ended other than by itself (`turn-why.ts`); undefined where it did not. */
  turnWhyOf(task: string): string | undefined {
    return this.turnWhys.of(task)
  }

  /** Every task whose agent cannot get on though its lane looks fine, and why (`stuckFrom`). */
  stucks(): ReadonlyMap<string, string> {
    return this.stuckFacts.reasons()
  }

  /** Where one task's agent stands: fine, held to a cap, or a conversation that will not resume. */
  stuckOf(task: string): Stuck {
    return this.stuckFacts.of(task)
  }

  /** What a task's agent said it waits for with `tade_wait`, still open; undefined for nothing. */
  waitingOf(task: string, now = Date.now()): AgentSignal['waiting'] | undefined {
    return this.openWaits.of(task, now)
  }

  /** An account given another folder is on another plan: what it said before is not this one's. */
  private keepFolders(changes: readonly TadeEvent[]): void {
    for (const { ts, detail } of changes) {
      if (typeof detail.account !== 'string' || typeof detail.folder !== 'string') continue
      const key = planKey('durable', detail.account)
      const at = Date.parse(ts)
      this.foldersSince.set(key, at)
      if ((this.plansSaid.get(key)?.at ?? at) < at) this.plansSaid.delete(key)
    }
  }

  /** Keep each sign-in's newest reading out of `said`, never an older one over a newer. */
  private keepPlans(said: readonly TadeEvent[]): void {
    for (const [key, reading] of plansSaidFrom(said, this.renamed)) {
      const was = this.plansSaid.get(key)
      if (reading.at < (this.foldersSince.get(key) ?? 0)) continue
      if (!was || reading.at >= was.at) this.plansSaid.set(key, reading)
    }
  }

  /** Read back every account swap the journal holds (`swapsFrom`), so a reopened Tade redirects as the last did. */
  async rememberSwaps(): Promise<void> {
    await this.rememberRenames()
    this.swapLines.push(...(await this.log.read({ types: ['account_swapped'] })))
    this.foldSwaps()
  }

  /** Read back every account rename, so a line under an old name is the account's now. */
  async rememberRenames(): Promise<void> {
    if (this.renames.length > 0) return
    this.renames.push(...renamesIn(await this.log.read({ types: ['account_renamed'] })))
    this.renamed = renamesFrom(this.renameLines())
  }

  private foldSwaps(): void {
    this.swaps = swapsFrom(this.swapLines, this.renamed)
    this.swapHomes = swapHomesFrom(this.swapLines, this.renamed)
  }

  /** Write an `account_swapped` line and fold it in. */
  private async writeSwap(line: EventInput): Promise<void> {
    this.swapLines.push(await this.log.append(line))
    this.foldSwaps()
  }

  /**
   * The sign-in a start meant for `account` runs as: where a plan that ran
   * low sent that sign-in's work, while `workers.swap` is on — and the account
   * itself where nothing did, the swap is off, or it went to one removed since.
   */
  private swappedFor(
    harness: string,
    account: string | undefined,
    sender: Sender,
  ): string | undefined {
    if (!this.config.workers.swap.enabled || this.swaps.size === 0) return account
    // A swap is a sign-in's, so a harness that runs on another's (`signsInAs`)
    // goes where that one's work went: a durable agent with Claude Code's.
    const to = swappedHere(this.swaps, this.signInExists, signsInAs(harness), account ?? null)
    // Never onto one that may not carry it, or that nobody named for it: it stays where it was
    // meant to run (`links.ts`, `account-use.ts`).
    if (
      to !== (account ?? null) &&
      (sendRefused(this.config, sender, to) || !mayMoveTo(this.config, sender, to))
    )
      return account
    return to ?? undefined
  }

  /**
   * The sign-in an orchestrator runs as, null for the harness's own: the one
   * chosen for it, and while that one's plan is full the next it was told to go
   * on as (`orchestratorOn`) — the window starts it again there between turns,
   * and back once there is room. `workers.swap` is the agents' and never moves one.
   */
  orchestratorSignIn(id: string = TADE): string | null {
    let plans: readonly PlanStanding[] | null = null
    return orchestratorOn(this.config, id, (account) => {
      plans ??= planStandings(this.planUsage(), Date.now())
      const plan = plans.find((one) => one.account === account && one.pays === 'plan')
      return (plan?.windows ?? []).some((one) => one.used >= this.config.workers.swap.at)
    })
  }

  /** Whether a sign-in is still one a harness runs as: its own, or an account it signs in as (`isAccountOf`). */
  private readonly signInExists = (harness: string, name: string | null): boolean =>
    (name === null || isAccountOf(this.config, name, harness)) &&
    (ownSignInOn(this.config) || !onOwnSignIn(this.config, name))

  /** Said once a start went where a swap sent it, so it comes back with the rest: no news of its own. */
  private async startedSwapped(
    task: string,
    harness: string,
    meant: string | undefined,
    account: string | undefined,
  ): Promise<void> {
    const signIn = signsInAs(harness)
    const named = (one: string | undefined) =>
      planLabel({
        harness: signIn,
        account: one ?? null,
        ownName: ownSignInLabel(this.config, harness),
      })
    await this.writeSwap({
      type: 'account_swapped',
      task,
      detail: {
        harness,
        from: meant ?? null,
        to: account ?? null,
        home: meant ?? null,
        started: true,
        says: `${task} started as ${named(account)} rather than ${named(meant)}, whose plan ran low.`,
      },
    }).catch((err: unknown) =>
      // Started all the same: what is lost is only that it comes back with the swap.
      this.log.append({
        type: 'warning',
        task,
        detail: {
          message: `${task} started as ${named(account)} where a swap sent it, but that was not written down, so it stays there when the swap ends: ${err instanceof Error ? err.message : String(err)}`,
        },
      }),
    )
  }

  /**
   * One pass of `workers.swap` (`swaps.ts`): a sign-in in use whose plan is
   * at the threshold has its work moved to another of its harness with room,
   * a swap whose sign-in has room again ends, and each running agent that is
   * not where the swaps say is moved as soon as it is between turns. Reads
   * the plans the harnesses already hold; the one thing it may ask is
   * whether a sign-in that has never said anything is signed in at all, and
   * only when a swap would go there. Nothing while the setting is off, and
   * never two at once.
   */
  balanceAccounts(now = Date.now()): Promise<void> {
    if (!this.config.workers.swap.enabled) return Promise.resolve()
    if (this.balancing) return this.balancing
    this.balancing = this.balanceOnce(now).finally(() => {
      this.balancing = null
    })
    return this.balancing
  }

  private async balanceOnce(now: number): Promise<void> {
    const swap = this.config.workers.swap
    await this.askOwnKinds()
    const harnesses = [...new Set(signIns(this.config).map((one) => one.harness))].filter(
      (harness) => this.adapterFor(harness).capabilities.accounts,
    )
    const newAgents = harnesses.flatMap((harness) =>
      [
        null,
        // New agents of a linked project take the link that has room: no swap sends them anywhere.
        ...Object.keys(this.config.projects).filter((one) => !hasLinks(this.config, one)),
      ].map((project) => ({
        harness,
        account: this.accountUsing(harness, project) ?? null,
        ...(project ? { sender: { projects: [project], agentOf: project } as Sender } : {}),
      })),
    )
    const running: RunningAgent[] = []
    for (const handle of this.workers.list()) {
      const lane = this.registry.get(`${handle.task}/agent` as LaneId)
      if (!lane?.alive || lane.kind !== 'agent' || !lane.harness) continue
      // By the harness whose sign-ins it runs on: a durable agent is on Claude
      // Code's accounts, so it moves with them (`signsInAs`).
      const signIn = signsInAs(lane.harness)
      if (!harnesses.includes(signIn)) continue
      const background = this.backgroundOf(handle.run)
      running.push({
        task: handle.task,
        worktree: lane.spec.cwd,
        harness: signIn,
        account: lane.account ?? null,
        idle: this.workers.turnOf(handle.run) === 'idle' && (background?.length ?? 0) === 0,
        sender: this.senderOf(handle.task),
      })
    }
    await balanceAccounts({
      rule: { at: swap.at, back: swap.back },
      now,
      standings: planStandings(this.planUsage(), now),
      newAgents,
      running,
      current: () => ({ swaps: this.swaps, homes: this.swapHomes }),
      exists: this.signInExists,
      refused: (sender, account, from) =>
        from === undefined
          ? sendRefused(this.config, sender, account)
          : moveRefused(this.config, sender, from, account),
      mayMove: (sender, account) => mayMoveTo(this.config, sender, account),
      signedIn: async (harness, name) => {
        // With a deadline: a harness that does not answer is not one to send work to.
        let late: ReturnType<typeof setTimeout> | undefined
        const status = await Promise.race([
          // A check that throws stops the pass, which says why once: never read as "not signed in".
          this.adapterFor(harness, name ?? undefined).account(),
          new Promise<null>((done) => {
            late = setTimeout(() => done(null), SIGNED_IN_MS)
            late.unref?.()
          }),
        ]).finally(() => clearTimeout(late))
        return status?.signedIn === true
      },
      ownName: (harness, name) => (name === null ? ownSignInLabel(this.config, harness) : null),
      write: (line) => this.writeSwap(line),
      move: async (agent, to) => {
        try {
          const moved = await this.setAgentAccount({
            task: agent.task,
            worktree: agent.worktree,
            account: to,
            by: 'swap',
          })
          return { carried: moved.carried }
        } catch (err) {
          if (!(err instanceof ModelNotThere)) throw err
          // Looked at again every pass, so said once: the others move all the same.
          const key = `${agent.task}\u0000${to ?? ''}`
          if (!this.stayed.has(key)) {
            this.stayed.add(key)
            await this.log.append({
              type: 'warning',
              task: agent.task,
              detail: { message: err.message },
            })
          }
          return null
        }
      },
    })
  }

  info(): WorkbenchInfo {
    return {
      pid: process.pid,
      version: this.version,
      driver: this.driver.id,
      capabilities: { ...this.driver.capabilities },
      home: this.home,
      openedAt: this.openedAt,
      lanes: this.registry.list().filter((l) => l.alive).length,
      runs: this.workers.list().length,
      approvals: this.config.approvals.mode,
    }
  }

  // --- lanes
  //
  // Thin by design: the registry is the thing that knows about lanes, and
  // these exist so callers say `tade.capture(lane)` rather than reaching
  // through two objects to get there.

  async spawn(req: SpawnRequest): Promise<LaneRecord> {
    const port = await worktreePortEnv(this.home, req.task)
    return this.registry.spawn({
      ...req,
      ...(Object.keys(port).length > 0 ? { env: { ...req.env, ...port } } : {}),
    })
  }

  /** Start a lane again from its stored spec, after it went away. */
  async relaunch(lane: LaneId): Promise<LaneRecord> {
    const record = this.registry.get(lane)
    const unusable =
      record?.kind === 'agent'
        ? (this.accountUnusable(record.task, record.account) ??
          this.notLinked(record.task, await this.carrierOf(record)))
        : null
    if (unusable) throw new Error(unusable)
    return this.registry.relaunch(lane)
  }

  lanes(task?: string): LaneRecord[] {
    return this.registry.list(task)
  }

  lane(id: LaneId): LaneRecord | null {
    return this.registry.get(id)
  }

  write(lane: LaneId, data: Uint8Array | string): Promise<void> {
    return this.registry.write(lane, typeof data === 'string' ? Buffer.from(data, 'utf8') : data)
  }

  /** The lane's screen. `styled` keeps its colour, for drawing it the way it looks. */
  capture(lane: LaneId, lines = 100, styled = false): Promise<string> {
    return this.registry.capture(lane, lines, styled)
  }

  /** A stretch of a lane's lines, the newest or further back, and where they are. */
  piece(lane: LaneId, opts: PieceOptions): Promise<Piece> {
    return this.registry.piece(lane, opts)
  }

  /** How far back that screen can be read, where typing appears, and whose the scrolling is. */
  screen(lane: LaneId): Promise<LaneScreen> {
    return this.registry.screen(lane)
  }

  /** Turn the wheel over a lane whose program scrolls itself. */
  wheel(lane: LaneId, turn: WheelTurn): Promise<void> {
    return this.registry.wheel(lane, turn)
  }

  /** Tell a lane what the pointer did, for a program that answers it itself. */
  point(lane: LaneId, report: PointerReport): Promise<void> {
    return this.registry.point(lane, report)
  }

  /** Paste into a lane as its program asked for pastes: bracketed only while it has that on. */
  paste(lane: LaneId, text: string): Promise<void> {
    return this.registry.paste(lane, text)
  }

  /** Tell a lane whether it has the window's keyboard: a focus report, to a program that asked for them. */
  keyboard(lane: LaneId, has: boolean): Promise<void> {
    return this.registry.keyboard(lane, has)
  }

  /** Whether a lane's program has taken the whole screen — nano, vim, less — rather than sitting at a prompt. */
  fullScreen(lane: LaneId): Promise<boolean> {
    return this.registry.fullScreen(lane)
  }

  resize(lane: LaneId, cols: number, rows: number, options?: ResizeOptions): Promise<void> {
    return this.registry.resize(lane, cols, rows, options)
  }

  /** Somebody used this lane in the window here: its size is this window's, until another screen on it is used. */
  used(lane: LaneId): Promise<void> {
    return this.registry.used(lane)
  }

  setTitle(lane: LaneId, title: string): Promise<void> {
    return this.registry.setTitle(lane, title)
  }

  // --- terminals

  /** The terminals open now, those beside an agent among them, in one project or all of them. */
  terminals(project?: string): TerminalInfo[] {
    return shellsFrom(this.registry.list(), project)
  }

  /**
   * Open a terminal: a login shell in the project's folder, or wherever you
   * say. Called `terminal <n>` unless you name it.
   */
  async openTerminal(req: {
    project: string
    cwd?: string
    name?: string
    cols?: number
    rows?: number
  }): Promise<TerminalInfo> {
    const configured = this.config.projects[req.project]
    const cwd = req.cwd ?? (configured ? expandHome(configured.root) : undefined)
    if (!cwd) throw new Error(`unknown project "${req.project}"`)
    const next = nextTerminal(req.project, this.registry.list())
    const name = req.name?.trim() || next.name
    await this.registry.spawn({
      id: next.id as LaneId,
      task: `${req.project}/terminals`,
      kind: 'terminal',
      cwd,
      ...terminalShell(),
      ...(req.cols ? { cols: req.cols } : {}),
      ...(req.rows ? { rows: req.rows } : {}),
      title: name,
    })
    const opened = this.terminals(req.project).find((terminal) => terminal.id === next.id)
    if (!opened) throw new Error(`the terminal did not start in ${cwd}`)
    return opened
  }

  /**
   * The terminal somebody meant: an id, a name, a number — within a project
   * when one is given. Throws with the choices when it could be several.
   */
  terminal(said: string | null | undefined, project?: string): TerminalInfo {
    const all = this.terminals(project)
    const exact = all.find((terminal) => terminal.id === said)
    const found = exact ?? findTerminal(all, said)
    if (found) return found
    if (all.length === 0) throw new Error('no terminal is open')
    throw new Error(`which terminal? ${all.map((terminal) => terminal.name).join(', ')}`)
  }

  async renameTerminal(said: string, name: string, project?: string): Promise<TerminalInfo> {
    const terminal = this.terminal(said, project)
    const text = name.trim()
    if (!text) throw new Error('a terminal needs a name')
    await this.registry.setTitle(terminal.id as LaneId, text)
    return { ...terminal, name: text }
  }

  async closeTerminal(said: string, project?: string): Promise<TerminalInfo> {
    const terminal = this.terminal(said, project)
    await this.registry.close(terminal.id as LaneId)
    return terminal
  }

  /**
   * Type a command into a terminal, and press enter unless told not to. What
   * runs is exactly what a person typing it would have run, in the shell
   * they can see.
   */
  async runInTerminal(
    said: string,
    command: string,
    opts: { submit?: boolean; project?: string } = {},
  ): Promise<TerminalInfo> {
    const terminal = this.terminal(said, opts.project)
    const text = command.replace(/[\r\n]+$/, '')
    await this.registry.write(
      terminal.id as LaneId,
      Buffer.from(opts.submit === false ? text : `${text}\r`, 'utf8'),
    )
    return terminal
  }

  /** What a terminal shows, and as much of its scrollback as asked for, as plain text. */
  async readTerminal(said: string, lines = 200, project?: string): Promise<string> {
    const terminal = this.terminal(said, project)
    return this.registry.capture(terminal.id as LaneId, lines, false)
  }

  /** Lines in a terminal's scrollback containing some text. */
  async searchTerminal(
    said: string,
    text: string,
    project?: string,
  ): Promise<{ terminal: TerminalInfo; matches: { line: number; text: string }[] }> {
    const terminal = this.terminal(said, project)
    const screen = await this.registry.capture(terminal.id as LaneId, 5_000, false)
    return { terminal, matches: matchingLines(screen, text) }
  }

  /** Close a lane. To close the workbench itself, use `close()`. */
  closeLane(lane: LaneId): Promise<void> {
    return this.registry.close(lane)
  }

  /** What a human would run to see this lane in their own terminal, or another window as a pane. */
  attachCommand(lane: LaneId, options?: Parameters<WorkspaceDriver['attachCommand']>[1]): string {
    return this.registry.attachCommand(lane, options)
  }

  /**
   * Raise a lane's own window, where the driver has real windows to raise.
   * Throws `UnsupportedCapabilityError` where it does not: check
   * `driver.capabilities.focus` first rather than calling it hopefully.
   */
  focusLane(lane: LaneId): Promise<void> {
    return this.registry.focus(lane)
  }

  /**
   * Watch a lane: the rendered screen as it is now, then every byte after.
   * The snapshot comes first so a new watcher sees what it missed rather than
   * an empty pane until the agent next says something.
   */
  async watch(
    lane: LaneId,
    onData: (chunk: Uint8Array) => void,
    opts: { lines?: number; onExit?: (exit: { code: number | null }) => void } = {},
  ): Promise<{ snapshot: string; cols: number; rows: number; stop: Unsubscribe }> {
    const record = this.registry.get(lane)
    if (!record) throw new Error(`no such lane: ${lane}`)
    const snapshot = await this.registry.capture(lane, opts.lines ?? 200)
    const stops = [this.registry.onOutput(lane, onData)]
    // Watching something that ends has to be told it ended, or whoever is
    // looking at it waits forever at a screen that will never change again.
    if (opts.onExit) stops.push(this.registry.onExit(lane, opts.onExit))
    return {
      snapshot,
      cols: record.spec.cols ?? 80,
      rows: record.spec.rows ?? 24,
      stop: () => {
        for (const stop of stops) stop()
      },
    }
  }

  // --- tasks

  /** Create a task: a branch, a worktree, and your intent recorded verbatim. */
  async createTask(asked: CreateTaskRequest): Promise<TaskWorktree> {
    // A task the orchestrator makes in a turn heard on a platform says so, so it routes as that platform's.
    const heard = asked.via ?? (asked.by === 'orchestrator' ? this.heardVia?.() : null)
    const req: CreateTaskRequest = heard ? { ...asked, via: heard } : asked
    const configured = this.config.projects[req.project]
    const root = req.root ?? (configured ? expandHome(configured.root) : undefined)
    if (!root) {
      throw new Error(`unknown project "${req.project}": add it to config.yaml or pass a root`)
    }
    // A need no machine could say it has, refused before anything is made (`needs.ts`).
    const unfit = req.needs === undefined ? null : needsProblem(req.needs)
    if (unfit) throw new Error(`${req.project}/${req.slug} cannot need that: ${unfit}`)
    // Refuse a name any task has had: the rule, and the journal it is asked of, are `tasks.ts`'.
    const created = () => this.log.read({ types: ['task_created'] })
    await guardName({ keyOf: this.keyOf(), created }, `${req.project}/${req.slug}`)
    const workspace = req.workspace ?? workspaceFor(this.config, req.project)
    if ((req.done === 'committed' || req.done === 'merged') && workspace !== 'worktree') {
      // In a shared checkout nothing is any one agent's to commit or merge.
      throw new Error(
        `a task in ${req.project}'s checkout cannot finish when ${req.done}: agents there share one branch. Use said, idle or manual`,
      )
    }
    // A boxed agent works on a branch of its own in its box, whatever the
    // project says, so only off a server does a shared checkout rule it out.
    if (req.done === 'settled' && workspace !== 'worktree' && !this.boxed) {
      throw new Error(
        `a task in ${req.project}'s checkout cannot finish when settled: agents there share one branch and open no review of their own. Use said, idle or manual`,
      )
    }
    // A task may finish when its review is merged or closed (`settled`), but
    // that is nobody's default: its agent counts against `max_parallel` until
    // then, so a server whose limit is 2 stopped as soon as two reviews sat
    // unmerged (ipax, 14 Dec). On a server an agent opens its review and says
    // it is done, which frees its slot; what comes back on the review after
    // that is the review watches' (`review.checks-failed`), which start the
    // work it needs. Only where a review can be opened may a task ask to
    // settle: a project that pushes nothing, or only branches, never has one,
    // and a task waiting for it waited for ever, holding its slot.
    const reviews =
      this.boxed && pushFor(this.config, req.project, 'worktree').mode === 'branch-and-review'
    if (req.done === 'settled' && this.boxed && !reviews) {
      throw new Error(
        `a task in ${req.project} cannot finish when settled: its agents open no review here (push is ${pushFor(this.config, req.project, 'worktree').mode}). Use said, idle or manual`,
      )
    }
    const follows = [...new Set((req.follows ?? []).map((one) => one.trim()).filter(Boolean))]
    if (follows.length > 0) {
      const problem = followsProblem(await documentsOf(this), follows, req.by)
      if (problem) throw new Error(problem)
    }
    const done = req.done
    // Told as a persona: the one a template's step named, or the one where it
    // came from calls for (`personaByOrigin`), written once into the task file.
    const unsaid: string[] = []
    const persona = req.persona ?? (await personaFor(this.home, req, (text) => unsaid.push(text)))
    for (const message of unsaid) {
      await this.log.append({
        type: 'warning',
        detail: { message: `${req.project}/${req.slug}: ${message}` },
      })
    }
    // Whatever an older Tade added to this project's ignore rules for a
    // folder that is not there any more.
    await takeBackOwnIgnore(this.log, req.project, root)
    // Queued work keeps the model its size resolves to now, so starting it
    // later needs nobody to choose that route again (`queuedStart`).
    const start = await this.queuedStart(req)
    const task = await createTask({
      home: this.home,
      project: req.project,
      root,
      noAttribution: noAttributionFor(this.config, req.project),
      slug: req.slug,
      intent: req.intent,
      worktreeRoot: join(this.home, 'worktrees'),
      ...(req.base ? { base: req.base } : {}),
      ...(req.detached ? { detached: true } : {}),
      ...(req.context ? { context: req.context } : {}),
      ...(req.links ? { links: req.links } : {}),
      ...(req.by ? { by: req.by } : {}),
      ...(done ? { done } : {}),
      ...(req.produces ? { produces: req.produces } : {}),
      ...(req.kind ? { kind: req.kind } : {}),
      ...(req.size ? { size: req.size } : {}),
      ...(req.via ? { via: req.via } : {}),
      ...(persona ? { persona } : {}),
      ...(start ? { start } : {}),
      ...(req.parked ? { parked: true } : {}),
      ...(req.needs?.length ? { needs: req.needs } : {}),
      ...(req.effort ? { effort: req.effort } : {}),
      ...(req.merges ? { merges: req.merges } : {}),
      harness: req.harness,
      prepare: answersFor(this.config, req.project).prepare,
      workspace,
      // On a server with users, filed as whose it is unless that is its owner.
      ...(this.scope && !this.scope.owner ? { for: this.scope.user } : {}),
    })
    // Work an orchestrator makes on the person's own words is work they asked for (`Thread.theirs`).
    const maker = makerNow()
    const theirs =
      (req.by === 'orchestrator' || (maker !== null && 'orchestrator' in maker)) &&
      this.forPerson?.() === true
    // Which of the person's instructions it is for, kept as it is made so that nothing has to be
    // matched later (`todosFrom`). A list that cannot be read costs the note, never the task.
    const todo =
      req.todo ??
      (await this.log
        .read({ types: [...TODO_MATCH_READS] })
        .then((lines) =>
          todoFor(lines, {
            task: task.id,
            intent: req.intent,
            at: new Date().toISOString(),
            ...(req.by ? { by: req.by } : {}),
            ...(req.effort ? { effort: req.effort } : {}),
          }),
        )
        .catch(async (err: unknown) => {
          const why = err instanceof Error ? err.message : String(err)
          await this.log.append({
            type: 'warning',
            task: task.id,
            detail: { message: `which to-do this work is for could not be read: ${why}` },
          })
          return null
        }))
    await this.log.append({
      type: 'task_created',
      task: task.id,
      detail: {
        branch: task.branch,
        worktree: task.worktree,
        workspace: task.workspace,
        base: task.base,
        // The journal is where "what was that about" gets answered.
        intent_spoken: req.intent,
        ...(todo ? { todo } : {}),
        ...(req.effort ? { effort: req.effort } : {}),
        ...(req.by ? { by: req.by } : {}),
        ...(req.asked ? { asked: req.asked } : {}),
        ...(theirs ? { their_words: true } : {}),
        ...(done ? { done } : {}),
        ...(req.produces ? { produces: req.produces } : {}),
        ...(req.kind && req.kind !== 'change' ? { kind: req.kind } : {}),
        ...(req.size ? { size: req.size } : {}),
        ...(req.needs?.length ? { needs: needsOf(req.needs) } : {}),
        ...(req.via ? { via: req.via } : {}),
        ...(persona ? { persona: persona.name } : {}),
        ...(req.proposed ? { proposed: true, title: req.proposed.title } : {}),
        ...(start ? waitedDetail(start.after) : {}),
        ...(follows.length > 0 ? { follows } : {}),
        ...(start?.at ? { at: start.at } : {}),
        ...preparedDetail(task.prepared),
      },
    })
    // Made while a thread's question was being answered: that thread's from now on, by rule.
    const heardAt = req.inThread ? null : madeFor(req.by, this.heardIn, this.threadAsks)
    if (heardAt)
      await this.log.append({
        type: 'conversation_attached',
        task: task.id,
        detail: { integration: 'tade', ...heardAt },
      })
    return task
  }

  /**
   * The start condition queued work keeps, with the model its size resolves
   * to written into it. An explicit model stays explicit; with none, the
   * route is resolved now by the same order a start uses, so the queue can
   * start the task later on that model without anybody choosing it again.
   */
  private async queuedStart(req: CreateTaskRequest): Promise<StartCondition | undefined> {
    if (!req.start || !req.size) return req.start
    // Which link runs it is decided as it starts, when what can run is known.
    if (hasLinks(this.config, req.project)) return req.start
    const role = roleOfTask(req.produces, kindOf(req.kind))
    const source = sourceOf({ via: req.via, by: req.by })
    const resolved = resolveRoute(this.config, {
      project: req.project,
      role,
      size: req.size,
      ...(source ? { source } : {}),
    })
    const harness = req.harness ?? resolved.harness
    const model = req.start.model
      ? req.start.model
      : await modelOnRoute(
          resolved,
          harness,
          this.adapterFor(harness, this.accountUsing(harness, req.project, resolved.account)),
          this.disagreeing,
          async (message) => {
            await this.log.append({ type: 'warning', detail: { message } })
          },
        )
    const thinking = req.start.thinking ?? routeIn(resolved, harness).thinking
    return {
      ...req.start,
      ...(model ? { model } : {}),
      ...(thinking ? { thinking } : {}),
    }
  }

  /**
   * Make every task in a plan. `makePlan` does the work — it is about several
   * projects at once, which is its own subject — and this hands it the few
   * things it needs of the workbench.
   */
  async planTasks(
    plan: Plan,
    by = 'orchestrator',
    /** Work the projects already have, so the plan is checked against it too. */
    busy: readonly PlanBusy[] = [],
  ): Promise<PlanMade> {
    const made = await makePlan(
      {
        config: this.config,
        events: (filter) => this.log.read(filter),
        note: async (event) => {
          await this.log.append(event)
        },
        createTask: (req) => this.createTask(req),
        resolveModel: (said, project) => this.resolveModel(said, undefined, project),
        keyOf: this.keyOf(),
      },
      plan,
      by,
      busy,
    )
    // Made parked, so no queue pass finds one ready; parked again through the
    // one door that writes a park, for its journal line, as `found.ts` does.
    if (plan.parked) for (const task of made.made) await this.parkTask(task.id, true, { by })
    return made
  }

  /** Check the credential the local launch would use, without preparing or starting the work. */
  async queuedCredential(task: string, cwd: string): Promise<CheckedLaunch | null> {
    // A box picks its credential on its node. The master's key or account
    // settings are not evidence that the node will use an API key.
    if (this.boxed) return null
    const file = await readTaskFile(this.home, task)
    if (!file?.start || file.parked) return null
    const req = { task: task as TaskId, cwd }
    const { harness, account, adapter, link } = await this.launchSignIn({
      ...req,
      ...(file.start.model ? { model: file.start.model } : {}),
    })
    if (!adapter.startCredential) return null
    const unusable = this.accountUnusable(task, account)
    if (unusable) {
      const choice = { harness, account: account ?? null }
      return { choice, selected: { id: '' }, check: { kind: 'blocked', because: unusable } }
    }
    const resuming = (await this.keptOn(task, cwd, harness, account)) !== null
    // Where the harness keeps its model, the journal's last model is not
    // proof of the credential a saved conversation will use.
    if (resuming && adapter.capabilities.resumeKeeps) return null
    const model = link
      ? link.model
      : await this.launchModel(
          { ...req, ...(!resuming && file.start.model ? { model: file.start.model } : {}) },
          harness,
          adapter,
          resuming,
        )
    const choice = { harness, account: account ?? null }
    const found = await adapter.settleModel?.(model)
    if (found && !found.ok)
      return { choice, selected: { id: '' }, check: { kind: 'blocked', because: found.reason } }
    return checkLaunch(adapter, found?.model ?? model, cwd, choice)
  }

  /**
   * Start queued work: from where it should begin, on what it was planned to
   * run on, told what it was planned to be told. Said in the journal, so what
   * started it and why is there to be asked about later.
   *
   * Told once. Work whose agent already has a conversation has had its
   * instruction — it was started before, and the queue is looking at it again
   * because what says so was lost — so it is brought back where it left off
   * instead, and the journal says which of the two happened.
   */
  async startQueued(req: {
    task: string
    worktree: string
    /** What it begins on top of, in a worktree: what it waited on, or the base. */
    from?: readonly string[]
    why: string
    /** The route an intake start was checked against, if it could be verified. */
    verified?: CheckedLaunch
  }): Promise<Started & { routeNote?: string }> {
    const file = await readTaskFile(this.home, req.task)
    if (!file?.start || file.parked) throw notStartable(req.task, file)
    if (file.workspace !== 'checkout' && req.from && req.from.length > 0) {
      await beginFrom(this.home, req.worktree, req.task, req.from, this.plainFor(req.task))
    }
    const { start } = file
    const told = await this.hasConversation(req.task, req.worktree)
    // In a box, work in the project's checkout is on a branch of its own all
    // the same, cut where `beginBoxedFrom` says — never coming back, whose
    // branch already has its work.
    if (this.boxed && file.workspace === 'checkout' && !told) {
      await this.beginInBox(req.task, start.after, start.from)
    }
    // A start a person asked for goes past `max_parallel`, as the queue let it
    // (`readyToStart`); one the queue made by its own rule never does.
    const changed = await this.log.read({ types: ['queue_changed'], task: req.task })
    const pastLimit = choicesFor(req.task, changed).past
    const checked = req.verified
    let routeNote =
      checked?.check.kind === 'ready' && checked.check.unknownQuota
        ? `${checked.selected.provider}/${checked.selected.id}: quota is unknown for the selected credential`
        : null
    const scheduled = taskOrigin(file.by).kind === 'schedule'
    const lane = await this.startAgent(
      {
        task: req.task as TaskId,
        cwd: req.worktree,
        prompt: told ? '' : start.prompt,
        pastLimit,
        ...(!told && start.model ? { model: start.model } : {}),
        ...(!told && start.thinking && isThinkingLevel(start.thinking)
          ? { thinking: start.thinking }
          : {}),
      },
      {
        ...(scheduled ? { scheduled: (note) => (routeNote = note) } : {}),
        ...(req.verified ? { verified: req.verified } : {}),
      },
    )
    await this.log.append({
      type: 'queue_started',
      task: req.task,
      detail: {
        why: routeNote ? `${req.why} — ${routeNote}` : req.why,
        after: start.after.map((dep) => dep.task),
        ...(told ? { reopened: true } : {}),
      },
    })
    return routeNote ? { ...lane, routeNote } : lane
  }

  /**
   * A boxed task's branch at what it waited on in its own project
   * (`beginBoxedFrom`): each of those boxes' work brought back first, so a
   * finish said a moment ago is not begun from without its last turn, and
   * work that finishes by merging left out, since the base has it. Work that
   * says where it begins begins there and nowhere else (`beginBoxedAt`), as
   * in a worktree (`startFrom`): what it waited on decides only when.
   */
  private async beginInBox(
    task: string,
    after: readonly { task: string }[],
    from: string | undefined,
  ): Promise<void> {
    const project = task.split('/')[0] ?? ''
    const root = this.config.projects[project]?.root
    if (!root) return
    const own = await this.boxBranch(task, expandHome(root))
    if (from) return beginBoxedAt(this.home, expandHome(root), task, own, from)
    const refs: string[] = []
    for (const dep of after) {
      if (!dep.task.startsWith(`${project}/`)) continue
      if ((await readTaskFile(this.home, dep.task))?.done === 'merged') continue
      await this.bringBack(dep.task)
      refs.push(await branchOfTask(this.home, dep.task))
    }
    await beginBoxedFrom(this.home, expandHome(root), task, own, refs, this.plainFor(task))
  }

  /** Whether Tade's name stays out of what this task puts in its repository. */
  private plainFor(task: string): boolean {
    return noAttributionFor(this.config, task.split('/')[0] ?? '')
  }

  /**
   * The branch a boxed task works on: the one it has, or, before it has any
   * and with no attribution, a name that does not say Tade made it, kept first.
   */
  private async boxBranch(task: string, repo: string): Promise<string> {
    const has = await branchOfTask(this.home, task)
    if (!has.startsWith(TASK_BRANCH_PREFIX) || !this.plainFor(task)) return has
    if ((await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${has}`])).ok) return has
    const project = task.split('/')[0] ?? ''
    const made = await freeBranch(this.home, project, repo, task.slice(project.length + 1))
    await keepBranch(this.home, task, made)
    return made
  }

  // --- schedules

  /** The schedules as they stand, paused ones included. */
  schedules(): KeptSchedule[] {
    return this.kept.all()
  }

  /**
   * Make a schedule, or change the one with its id. Refused with why when its
   * rule cannot be kept or its project is not one Tade knows.
   */
  async setSchedule(schedule: Schedule, by: string): Promise<KeptSchedule> {
    // `here` is nobody's project, and runs where thread agents run (`hereProblem`).
    if (schedule.project !== HERE && !this.config.projects[schedule.project]) {
      throw new Error(`unknown project "${schedule.project}": add it to config.yaml first`)
    }
    const nobodys = hereProblem(schedule)
    if (nobodys) throw new Error(`${schedule.name}: ${nobodys}`)
    const kept = this.kept.set(schedule, by)
    await this.log.append({
      type: 'schedule_changed',
      detail: { schedule: kept.id, change: 'set', by, name: kept.name },
    })
    return kept
  }

  /** Rename, pause, resume or remove a schedule, as whoever asked. */
  async changeSchedule(req: {
    id: string
    change: 'rename' | 'pause' | 'resume' | 'remove'
    by: string
    name?: string
    /** For a pause by its cap: how many arrived in the hour, which its line says. */
    arrived?: number
  }): Promise<KeptSchedule | null> {
    let kept: KeptSchedule | null = null
    // A watch paused by its cap, or resumed from one, says so in its thread (`capThread`).
    const was = this.kept.get(req.id)
    const capLine =
      was !== null &&
      ((req.change === 'pause' && req.by === PAUSED_BY_CAP) ||
        (req.change === 'resume' && isCapped(was)))
        ? {
            ...capThread(this.postsWhereItMay(was)),
            says:
              req.change === 'pause'
                ? cappedSays(was.name, watchCapOf(was.does), req.arrived)
                : `${was.name} is back on, resumed by ${req.by}`,
          }
        : {}
    if (req.change === 'rename') kept = this.kept.rename(req.id, req.name ?? '', req.by)
    if (req.change === 'pause' || req.change === 'resume') {
      kept = this.kept.pause(req.id, req.change === 'pause', req.by)
    }
    if (req.change === 'remove') this.kept.remove(req.id, req.by)
    await this.log.append({
      type: 'schedule_changed',
      detail: {
        schedule: req.id,
        change: req.change,
        by: req.by,
        ...capLine,
        ...(req.name ? { name: req.name } : {}),
      },
    })
    return kept
  }

  /**
   * A schedule as its runs land: as it says, and in no channel where the one it says is another
   * orchestrator's by now (`postsElsewhere`), which would be told of this one's work there.
   */
  postsWhereItMay<T extends ScheduleAsked>(one: T): T {
    return postsElsewhere(this.config, one, this.owners) ? { ...one, posts: undefined } : one
  }

  /**
   * A schedule came due: written down first — so a window that stops half way
   * never runs it twice — and then, for one that starts agents, its agent's task
   * made as queued work (`fireAgentSchedule`): started by the queue, or made
   * parked for the orchestrator to decide where `proposed` says so.
   */
  async fireSchedule(
    id: string,
    due: { run: boolean; due: number; missed: number },
    now = Date.now(),
    proposed = false,
  ): Promise<{ task: string | null; agent?: string; thread?: string }> {
    const kept = this.kept.get(id)
    if (!kept) throw new Error(`there is no schedule called ${id}`)
    const schedule = this.postsWhereItMay(kept)
    const does = schedule.does
    if (!due.run || does.kind !== 'agent') {
      await this.log.append({
        type: 'schedule_fired',
        // A watch looks on a clock: what it finds is news, the looking is not.
        ...(does.kind === 'watch' ? { urgency: 'routine' as const } : {}),
        detail: {
          schedule: id,
          due: new Date(due.due).toISOString(),
          missed: due.missed,
          ran: due.run,
          // Where it said it posts: an ask's run lands there (`runLanding`).
          ...(due.run && does.kind === 'ask' ? runLanded(schedule, due.due) : {}),
        },
      })
      return { task: null }
    }
    // Nobody's: a thread agent in the run's own thread, never a task (`fireHereAgent`).
    if (schedule.project === HERE) return fireHereAgent(this, { ...schedule, does }, due, proposed)
    return fireAgentSchedule(this, { ...schedule, does }, due, now, proposed)
  }

  /**
   * A watch looked: how much it found, which was new, how much of that waits for its next
   * look, and where that look starts — or why it could not look, or the machine it left it to.
   */
  async watchChecked(
    id: string,
    look:
      | ({
          found: number
          fresh: readonly string[]
          left: number
          /** Why it found nothing, where the watch said: never a problem. */
          said?: string
          on?: string
          /** What deliveries named that this look read, so the next is not handed it (`Watched.rang`). */
          read?: readonly string[]
          /**
           * Beside `on`: what the machine it was left to had already found,
           * which this one had not (`handedKeys`), so a watch taken back never
           * offers it again.
           */
          handed?: readonly string[]
        } & SinceSaid &
          QuietSaid)
      // `trouble` is classified by the `catch` that held the error (`troubleOf`): that is
      // the only moment anything knows, and a classifier over `problem` breaks on a rewording.
      | ({ problem: string; trouble: LookTrouble; until?: number } & QuietSaid),
  ): Promise<void> {
    // Either may carry the quiet looks before it that were not written (`quietSaid`).
    await this.log.append({
      type: 'watch_checked',
      detail: { schedule: id, ...look },
    })
  }

  /**
   * Something a watch found for the first time, written down so it never starts work
   * twice. Given what to tell an agent, it is made as queued work named for what it is
   * about, or parked as a proposal for the orchestrator (`found.ts`). Otherwise it was
   * told to someone, or could not be: written down with why, or every look would retry it.
   */
  async watchFound(
    id: string,
    finding: { key: string; title: string; covers?: readonly string[]; intake?: IntakeCandidate },
    outcome:
      | {
          agent: FoundWork
          /** A person asked for this delivery again: `takeIntake` says what that skips. */
          again?: boolean
          /** Made parked for the orchestrator to decide: never intake, whose grant decides. */
          proposed?: boolean
        }
      | { told: string }
      | { problem: string }
      /**
       * Handed to a task already here, whose agent was told it
       * (`WatchAgent.resumes`): found, and counted as that task's work.
       */
      | { resumed: string },
  ): Promise<{ task: string | null; said?: string; outcome?: Taken['outcome'] }> {
    const kept = this.kept.get(id)
    if (!kept) throw new Error(`there is no schedule called ${id}`)
    const schedule = this.postsWhereItMay(kept)
    const watch = schedule.does.kind === 'watch' ? schedule.does.watch : null
    const found = {
      schedule: id,
      key: finding.key,
      title: finding.title,
      // What else it stands for (`Finding.covers`), found with it: never offered again alone.
      ...(finding.covers && finding.covers.length > 0 ? { covers: [...finding.covers] } : {}),
      ...(watch ? { watch } : {}),
      // Where its schedule said what it finds lands (`findingLanding`).
      ...foundLanded(schedule, finding.key),
    }
    // Work from outside this machine goes through the rule that reads the
    // owner's grant, and only what that rule settled is written down as found:
    // a transient failure keeps the external id so the next look tries again.
    if ('agent' in outcome && finding.intake) {
      const taken = await takeIntake(this, {
        schedule: id,
        watch: schedule.does.kind === 'watch' ? schedule.does.watch : id,
        candidate: finding.intake,
        agent: outcome.agent,
        ...(outcome.again ? { again: true } : {}),
        now: Date.now(),
      })
      if (taken.settled) {
        await this.log.append({
          type: 'watch_found',
          task: taken.task,
          detail: { ...found, ...(taken.task ? {} : { problem: taken.said }) },
        })
      }
      return { task: taken.task, said: taken.said, outcome: taken.outcome }
    }
    if ('resumed' in outcome) {
      await this.log.append({
        type: 'watch_found',
        task: outcome.resumed,
        detail: { ...found, told: `${outcome.resumed}'s agent` },
      })
      return { task: outcome.resumed }
    }
    if (!('agent' in outcome)) {
      const circles =
        watch === 'jev.circles' && 'told' in outcome
          ? TaskId.safeParse(finding.key.split(':', 1)[0])
          : null
      await this.log.append({
        type: 'watch_found',
        ...(circles?.success ? { task: circles.data } : {}),
        detail: { ...found, ...outcome },
      })
      return { task: null }
    }
    // Queued work named for what it is about, or parked to be decided: `found.ts`.
    const proposed = outcome.proposed === true
    return makeFoundWork(this, { id, project: schedule.project }, found, outcome.agent, proposed)
  }

  /** A person's choice about queued work, written down for the queue to read: `queue-changes.ts`. */
  changeQueued(req: QueueChangeRequest): Promise<StartCondition | null> {
    if (req.task) this.linkWaits.delete(req.task)
    return changeQueued(this, req)
  }

  /** Queued work that could not start, held with why until someone chooses: `queue-changes.ts`. */
  holdQueued(task: string, because: string, how: HeldHow): Promise<void> {
    return holdQueued(this.log, task, because, how)
  }

  /**
   * Record that a task is finished: a person marking it, the orchestrator on
   * their word, or Tade seeing the task's own rule met. Its agent says so
   * itself, through its harness. Whatever waits on it starts from this, so a
   * task the journal already has as finished, and not started since, is left
   * as it is rather than finished a second time, unless a gate holds it and the
   * person says so (`done-once.ts`). Hands back which it was.
   */
  markDone(
    task: string,
    how: { by: Asker | 'rule'; summary?: string; rule?: DoneRule },
  ): Promise<DoneCame> {
    const asked = { by: how.by, gated: this.gated, now: Date.now() }
    return finishOnce(this.log, task, asked, async () => ({
      summary: how.summary?.trim() ?? '',
      ...(how.rule ? { rule: how.rule } : {}),
      // Whatever finished it, the document it produced goes with the line:
      // an agent saying so itself is only one of five ways a task ends.
      ...(await handedOver(this, task, this.config.documents)),
    }))
  }

  /** Which gate checks a project's finished work before it counts, as the window holding it says. */
  gated: Gated = () => null

  /** Each harness's own answer for what conversation a task name makes, for `guardName`'s rule. */
  keyOf(): ((id: string) => string)[] {
    return Object.values(this.adapters).map((one) => (id) => one.conversationKey(id as TaskId))
  }

  /**
   * Give an agent that started without a branch one, named for its work. Said
   * in the journal, because a branch appearing is something you may look for.
   */
  async nameTask(req: {
    task: string
    root: string
    worktree: string
    title: string
  }): Promise<string> {
    const branch = await nameTask({
      ...req,
      home: this.home,
      noAttribution: this.plainFor(req.task),
    })
    await this.log.append({
      type: 'task_named',
      task: req.task,
      detail: { branch, title: req.title },
    })
    return branch
  }

  /**
   * A task's branch is called something else now: written down, because it is
   * what a restored home finds the branch by (`worktreesAgain`).
   */
  async branchRenamed(req: {
    task: string
    branch: string
    was: string
    /** Who asked (`byOf`). */
    by: string
  }): Promise<void> {
    const { task, ...detail } = req
    await keepBranch(this.home, task, req.branch)
    await this.log.append({ type: 'task_named', task, detail })
  }

  /**
   * The commits a task sharing its project's checkout made that local main lacks
   * (`offMain`), or null for one with a worktree or a box of its own, whose
   * branch is where its work belongs. Throws where git could not look.
   */
  async offMainOf(task: string): Promise<OffMain | null> {
    const root = this.config.projects[task.split('/')[0] ?? '']?.root
    if (!root || this.boxed) return null
    if ((await readTaskFile(this.home, task))?.workspace !== 'checkout') return null
    const { commits: recorded } = await readAttribution(this.home)
    return offMain(expandHome(root), task, { recorded })
  }

  /** `offMainOf` in a sentence, or null where main has it all; a look that failed says so. */
  async offMainSaid(task: string): Promise<string | null> {
    try {
      return offMainSaid(await this.offMainOf(task))
    } catch (err) {
      return `Tade could not check whether local main has its commits: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  /** Remove a task. Refuses to destroy uncommitted or unmerged work. */
  async removeTask(req: RemoveTaskRequest): Promise<RemoveResult> {
    const lost = await removedDocument(this, req.task ?? null)
    // Asked before it goes: which folder it is can be made from where it worked.
    const scratch = req.task ? await this.scratchOf(req.task, req.worktree) : []
    // Before its task file goes, which says whether it shared the checkout.
    const off = req.task ? await this.offMainSaid(req.task) : null
    const result = await removeTask({ ...req, home: this.home })
    if (result.removed) {
      await this.log.append({
        type: 'task_removed',
        ...(req.task ? { task: req.task } : {}),
        detail: {
          branch: req.branch,
          worktree: req.worktree,
          forced: req.force === true,
          ...(req.by ? { by: req.by } : {}),
          ...(req.why ? { why: req.why } : {}),
          ...(off ? { off_main: off } : {}),
          ...(result.kept ? keptDetail(result.kept) : {}),
          ...lost,
        },
      })
      // Nobody waits on either: what came of each is a line of the journal.
      // Archiving a conversation was most of a removal — 0.1 to 5 s of the
      // 1 to 6 each of 22 took on 22 Dec, a copy and a gzip of its store —
      // and the task is gone without it; one a close cuts short is finished
      // by the next open's `settleRunFiles()`.
      if (req.task) this.settleRunsLater(req.task)
      if (req.task) this.scratches.settle(req.task, req.root, scratch)
      if (off) return { ...result, offMain: off }
    }
    return result
  }

  /** Bring back what removing a task kept of its work, as a new task (`bring-back.ts`). No agent starts. */
  bringBackKept(req: { task: string; by: string }): Promise<BroughtBack> {
    return bringBack(
      { home: this.home, log: this.log, create: (made) => this.createTask(made) },
      req,
    )
  }

  /** A removed task's run files and conversation, taken away a few at a time, off its removal. */
  private settleRunsLater(task: string): void {
    // `settleRuns` says its own trouble in the journal and never throws; a
    // throw past it is a journal that could not be written to, so it is what
    // closing throws (`doClose`), as a scratch folder's is.
    const going = this.archiving
      .run(() => this.settleRunFiles(task))
      .then(
        () => {},
        (err: unknown) => {
          this.archiveTrouble ??= { err }
        },
      )
    this.settlingRuns.add(going)
    void going.then(() => this.settlingRuns.delete(going))
  }

  /** Every removed task's run files and conversation, put away: for a test, and for closing. */
  async runsSettled(): Promise<void> {
    while (this.settlingRuns.size > 0) await Promise.allSettled([...this.settlingRuns])
  }

  /**
   * The temporary folders a task's agent was given, wherever it worked: none
   * for a task no agent ever ran in here.
   */
  private async scratchOf(task: string, worktree: string): Promise<(Scratch | Untold)[]> {
    const ran = await this.log.read({ types: ['run_started'], task })
    if (ran.length === 0) return []
    const cwds = this.registry
      .list(task)
      .filter((lane) => lane.kind === 'agent')
      .map((lane) => lane.spec.cwd)
    return scratchOf(Object.values(this.adapters), task, [worktree, ...cwds])
  }

  /** Every removed task's temporary folder, done with: for a test to wait on. */
  /**
   * Take away what agents that are done left on the disk, or with `apply`
   * false only say what would go (`sweep.ts`). One pass at a time; never throws.
   */
  sweepDisk(apply: boolean): Promise<Swept> {
    return this.sweeper.sweep(apply)
  }

  /**
   * The temporary folders a task's agent was given, as its harnesses say
   * (`scratchOf`): none where a harness gives none. For the disk ledger.
   */
  async scratchFolders(task: string, worktree: string): Promise<string[]> {
    return (await this.scratchOf(task, worktree)).flatMap((one) =>
      'folder' in one ? [one.folder] : [],
    )
  }

  scratchSettled(): Promise<void> {
    return this.scratches.settled()
  }

  /** What a task's runs were launched with, taken away once nothing can launch them again. */
  private settleRunFiles(task?: string): Promise<RunId[]> {
    return settleRuns(
      {
        home: this.home,
        log: this.log,
        lanes: () => this.registry.list(),
        adapters: () => Object.values(this.adapters),
        archive: () => conversationsKeptOf(this.config).how !== 'delete',
      },
      task,
    )
  }

  /** Set a task aside, or pick it back up. Who asked, and what they saw: `parked.ts`. */
  parkTask(task: string, parked: boolean, how: ParkedBy = {}): Promise<ParkResult> {
    return park(this, task, parked, how)
  }

  // --- notes

  /**
   * Write something down, exactly as it was said, with the headline whoever
   * took it wrote for it — never a tidier version of the words. The same
   * words again are one note (`Memory.remember`), and the answer says so.
   */
  remember(text: string, scope: Scopes = null, by = 'unknown', summary?: string | null): Noted {
    return this.memory.remember(text, scope, by, Date.now(), summary ?? null)
  }

  /** Notes about a task, its project and everything, newest first; `null` asks for the last. */
  recall(scope: string | null): Note[] {
    return this.memory.recall(scope)
  }

  /** Everything remembered, newest first. */
  recallAll(): Note[] {
    return this.memory.all()
  }

  /** Take a note back, named by when it was said and what it said. False when there was no such note. */
  forget(note: { at: string; text: string }, by = 'unknown'): boolean {
    return this.memory.forget(note, by)
  }

  /** Remove a note, with why, and the journal says so (`notes.ts`). */
  retireNote(req: RetireRequest): Promise<Note> {
    return retireNote({ home: this.home, memory: this.memory, log: this.log }, req)
  }

  // --- agents

  /**
   * Bring an agent back to where it left off: the same lane, the same
   * conversation, and nothing said to it.
   *
   * This is what reopening the window does, and it is deliberately not
   * `startAgent` with an empty prompt by convention — the request has no
   * prompt to pass, so no caller can reattach and instruct in one breath.
   * An agent that was already told what to do must never be told again: it
   * would start the work over, on top of what it has already done.
   */
  reopenAgent(req: Omit<StartRunRequest, 'prompt'>): Promise<Started> {
    return this.startAgent({ ...req, prompt: '' })
  }

  /**
   * Put an agent to work, in a lane you can watch.
   *
   * This is how agents run: pi as itself, in a terminal, driven by the same
   * keystrokes you would type. It outlives us exactly as far as the driver
   * says it does, and reopening finds it again rather than starting it over —
   * the lane by adoption, the conversation by pi's own session id.
   *
   * `prompt` is the opening instruction, which is said once. Coming back to
   * an agent is `reopenAgent`, which says nothing.
   */
  async startAgent(
    req: StartRunRequest,
    checks: { scheduled?: (note: string | null) => void; verified?: CheckedLaunch } = {},
  ): Promise<Started> {
    // One start of a task's agent at a time. Between the "already running"
    // check and the spawn are seconds of asking harnesses and the journal, and
    // on 2026-11-23 a click opening a task the orchestrator had just made got
    // through first with nothing said: the start carrying its prompt was then
    // refused as already running, and the agent sat idle for ten minutes.
    return aloneOn(`${this.home}#agent:${req.task}`, async () => {
      if (req.prompt !== '') await this.stopUntold(req.task)
      const over = await this.guardParallel(req.task, req.pastLimit === true)
      try {
        return await this.launchAgent(req, over, checks)
      } finally {
        this.pastGuard.delete(req.task)
      }
    })
  }

  /**
   * "Start fresh": a task's agent started again in a new conversation, on the same task, branch
   * and work, for a saved conversation that cannot be resumed (`stuckFrom`). Its agent is stopped,
   * its old conversation set aside whole by its harness (`setAside`, never deleted; a server's box
   * keeps it in the box, which a stop takes, so there it is the stop), and it is started told why,
   * what the task is for, what is committed on its branch and the last words the old one can still
   * give (`freshWords`). `fresh` on the journal says what was done and who asked (`by`); throws
   * why not, with nothing started.
   */
  async startFresh(
    req: { task: string; cwd: string; why: string; by: string; pastLimit?: boolean },
    how: 'started' | 'offered' = 'offered',
  ): Promise<Started> {
    const file = await readTaskFile(this.home, req.task)
    if (file === null) throw new Error(`there is no task ${req.task}`)
    // Its last words, read before anything is set aside: after, there is nothing to read. One that
    // could not be read is said in the brief as nothing read back, and here, why.
    const items = await withinMs(
      this.agentHistory(req.task, { limit: 40 }).then((page) => page.items),
      FRESH_READ_MS,
    ).catch(async (err: unknown) => {
      await this.log.append({
        type: 'warning',
        task: req.task,
        detail: {
          message: `its last words could not be read for its fresh start: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
      return []
    })
    await this.stopAgent(req.task)
    let kept: string | null = null
    if (!this.boxed) {
      const adapter = this.adapterFor(await this.harnessOf(req.task))
      if (!adapter.setAside)
        throw new Error(`${req.task}'s harness cannot start it over without its conversation`)
      kept = await adapter.setAside(req.task as TaskId)
    }
    const prompt = await freshWords({
      intent: file.intent_spoken,
      why: req.why,
      cwd: req.cwd,
      base: file.base,
      items,
    })
    const lane = await this.startAgent({
      task: req.task as TaskId,
      cwd: req.cwd,
      prompt,
      ...(req.pastLimit ? { pastLimit: true } : {}),
    })
    await this.log.append({
      type: 'conversation_unresumable',
      task: req.task,
      detail: { fresh: how, why: req.why, by: req.by, ...(kept ? { kept } : {}) },
    })
    return lane
  }

  /**
   * A person letting a task's agent make `RAISE_CALLS` more model calls past the give-up cap,
   * handed to its running box and kept in its task file (`box-calls.ts`), and written down with
   * who asked (`calls_raised`). Throws why not.
   */
  async raiseCalls(task: string, by: string): Promise<{ calls: number; running: boolean }> {
    const raised = await raiseCalls(this.home, this.boxed, task)
    await this.log.append({
      type: 'calls_raised',
      task,
      detail: { calls: raised.calls, by, running: raised.running },
    })
    return raised
  }

  /**
   * Why no agent can start here now, where none can: a server's boxes with no
   * node linked to make them on (`BoxedAgents.nowhere`). Null on a machine
   * whose agents run in its own lanes.
   */
  agentsNowhere(): string | null {
    return this.boxed?.nowhere?.() ?? null
  }

  /**
   * Why work that needs these labels (`TaskFile.needs`) cannot start here now,
   * or null where it can: on a server, the router's sentence over its nodes
   * (`BoxedAgents.unmet`); elsewhere, this machine's own labels as last worked
   * out (`machine-labels.ts`). Never waits — the queue asks it on every look —
   * so labels not worked out yet are said as that, and the look is started.
   */
  needsUnmet(needs: readonly string[]): string | null {
    if (needs.length === 0) return null
    if (this.boxed) return this.boxed.unmet?.(needs) ?? null
    return needsUnmetHere(needs, machineLabel(), this.ownLabels().latest()?.labels ?? null)
  }

  /**
   * Why no link of a task's project could run it when it was last tried, or
   * null once it is worth trying again: a while later, a plan having started
   * over, the config changed, or the accounts having been looked at.
   */
  linkWait(task: string): string | null {
    const wait = this.linkWaits.get(task)
    if (!wait) return null
    return wait.config === this.config && Date.now() < wait.until ? wait.said : null
  }

  /** Throws why none of a project's links can run new work of a size now, before any is made. */
  async linkReady(project: string, size?: TaskSize): Promise<void> {
    if (!hasLinks(this.config, project)) return
    const query: RouteQuery = { project, role: 'act', ...(size ? { size } : {}) }
    await pickRow(this.rowHost(query), { project, size })
  }

  /** What choosing among a project's links asks of this workbench (`link-start.ts`). */
  private rowHost(query: RouteQuery): RowHost {
    const { config } = this
    return {
      config,
      home: this.home,
      now: () => Date.now(),
      adapter: (account) => this.adapterFor('durable', account),
      standings: () => planStandings(this.planUsage(), Date.now()),
      onRoute: async (adapter) => {
        const resolved = resolveRoute(config, query)
        const warn = async (message: string) => {
          await this.log.append({ type: 'warning', detail: { message } })
        }
        const model = await modelOnRoute(resolved, 'durable', adapter, this.disagreeing, warn)
        const { thinking } = routeIn(resolved, 'durable')
        return { ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) }
      },
    }
  }

  /**
   * The link a new agent of a linked project starts on; null where its project
   * has none, or it has a conversation, which stays on the account and model it
   * is on. Throws `NoLinkRuns` where none can run it.
   */
  private async linkFor(
    req: Pick<StartRunRequest, 'task' | 'cwd' | 'account' | 'model'>,
    harness: string,
  ): Promise<RowPicked | null> {
    const project = req.task.split('/')[0] ?? ''
    if (this.boxed || !hasLinks(this.config, project)) return null
    if (await this.keptOn(req.task, req.cwd, harness, undefined)) return null
    const named = req.account ?? (await this.taskAccount(req.task))
    const account = named === null ? undefined : signInChosen(this.config, harness, named)
    const refused = account === undefined ? null : this.notLinked(req.task, account)
    if (refused) throw new Error(refused)
    const { role, size, source } = await this.taskRoute(req.task)
    const { config } = this
    try {
      const picked = await pickRow(this.rowHost({ project, role, size, source }), {
        project,
        size,
        account,
        model: req.model,
      })
      this.linkWaits.delete(req.task)
      return picked
    } catch (err) {
      if (err instanceof NoLinkRuns) {
        const until = Math.min(Date.now() + LINK_RETRY_MS, err.roomAt ?? Number.POSITIVE_INFINITY)
        this.linkWaits.set(req.task, { said: err.message, until, config })
      }
      throw err
    }
  }

  /** This machine's labels, worked out on it every so often: made the first time a task needs one. */
  private ownLabels(): OwnLabels {
    this.labelsHere ??= new OwnLabels()
    return this.labelsHere
  }

  /**
   * Stop an agent that is running but has never been told anything, so a start
   * with an opening instruction can launch it with one — an opening is said
   * at launch (`LaunchSpec.opening`) and not to a running agent. Only if Tade
   * started it, nothing in the journal says it was told something or had a
   * turn, and it is not in one now. Anything else stays, and the start is
   * refused as before.
   */
  private async stopUntold(task: string): Promise<void> {
    const lane = `${task}/agent` as LaneId
    if (!this.registry.get(lane)?.alive || this.workers.turnOf(lane) === 'running') return
    const heard = await this.log.read({ types: ['run_started', 'turn_started'], task })
    if (!heard.some((event) => event.type === 'run_started') || toldAnything(heard)) return
    await this.stopAgent(task)
  }

  /** The adapter the launch and its credential check use, including a standing account swap. */
  private async launchSignIn(
    req: Pick<StartRunRequest, 'task' | 'cwd' | 'account' | 'harness' | 'model'>,
  ) {
    const harness = req.harness ?? (await this.harnessOf(req.task))
    const link = await this.linkFor(req, harness)
    if (link) {
      const account = link.row.account ?? undefined
      const adapter = this.adapterFor(harness, account)
      return { harness, meant: account, account, adapter, link }
    }
    const named = req.account ? signInChosen(this.config, harness, req.account) : null
    const meant = req.account
      ? (named ?? undefined)
      : await this.accountOf(req.task, harness, req.cwd)
    let account = req.account ? meant : this.swappedFor(harness, meant, this.senderOf(req.task))
    // A swap takes a conversation only where its project links the model it is on.
    if (account !== meant && (await this.modelNotLinked(req.task, harness, account)))
      account = meant
    return { harness, meant, account, adapter: this.adapterFor(harness, account), link }
  }

  /** Why the model a task's conversation is on may not go on as an account its project links; null where it may. */
  private async modelNotLinked(
    task: string,
    harness: string,
    account: string | undefined,
  ): Promise<string | null> {
    const project = task.split('/')[0] ?? ''
    if (!hasLinks(this.config, project)) return null
    const on = await this.lastModelOf(task, harness)
    return on ? modelRefused(this.config, project, account ?? null, on.id) : null
  }

  /**
   * Why a task's agent may not start as `account`, or null: the own sign-in
   * while that is off, or a folder of the person's that is not there. Never
   * another account in its place.
   */
  private accountUnusable(task: string, account: string | undefined): string | null {
    const name = account ?? null
    if (!ownSignInOn(this.config) && onOwnSignIn(this.config, name)) {
      const project = task.split('/')[0] ?? ''
      const where = this.config.projects[project] ? ` --project ${project}` : ''
      return ownOffSays(
        task,
        name,
        `choose an account with Account in its menu, or for new agents in Settings › Accounts or with \`tade accounts use <account>${where}\``,
      )
    }
    const trouble = name ? folderTrouble(this.config, this.home, name) : null
    return trouble ? `${task} runs as ${name}, and nothing was started: ${trouble}` : null
  }

  /**
   * What a task's agent sends, by whose it is: its project's, or for a thread's agent the
   * company its channel belongs to (`Sender.of`), which only that company's accounts carry.
   */
  senderOf(task: string): Sender {
    const topic = topicOfAgent(task)
    return senderOfTask(
      task,
      topic === null ? undefined : ownerCompany(this.config, this.owners.topic(topic) ?? null),
    )
  }

  /** Whose a thread's agent is, as every line it writes says it; nothing with one orchestrator. */
  whoseThread(task: string): { with?: string } {
    const topic = topicOfAgent(task)
    return topic === null
      ? {}
      : forOrchestrator(this.config, ownerId(this.config, this.owners.topic(topic) ?? null))
  }

  /** Whose any thread is, as a line in it says; nothing with one orchestrator. */
  whoseAsked(thread: string): { with?: string } {
    const is = threadIs(thread)
    const project = thread.startsWith('topic:') || is === 'here' ? null : (is.split('/')[0] ?? null)
    return forOrchestrator(
      this.config,
      orchestratorOfThread(this.config, { key: thread, project }, this.owners),
    )
  }

  /** Why a task's agent may not be sent where it would go, and nothing was started; null where it may. */
  private notLinked(task: string, carrier: Carrier): string | null {
    const why = sendRefused(this.config, this.senderOf(task), carrier)
    return why ? `${task} was not started. ${why}` : null
  }

  /**
   * Whether an orchestrator may write what it likes to a task's agent, there or
   * not yet (`writesFreely`): everywhere, until a project has links.
   */
  async freelyTold(task: string, id: string = TADE): Promise<boolean> {
    if (!linksInUse(this.config)) return true
    const lane = this.registry.get(`${task}/agent` as LaneId)
    const sender = this.senderOf(task)
    // A company's thread agent that is not running starts on what its channel says, not on what
    // new agents run as, and no start takes an account but that company's (`notLinked`).
    if (!lane?.alive && sender.of !== undefined) return sender.of === id
    const carrier = lane?.alive
      ? await this.carrierOf(lane)
      : (await this.agentHarness(task)).account
    return writesFreely(this.config, id, sender, carrier)
  }

  /** Who receives what a lane's agent sends: its account, or a provider's own sign-in here. */
  private async carrierOf(lane: Pick<LaneRecord, 'task' | 'harness' | 'account'>) {
    const harness = lane.harness ?? 'durable'
    const model = await this.lastModelOf(lane.task, harness)
    return this.adapterFor(harness, lane.account).carriedElsewhere?.(model) ?? lane.account ?? null
  }

  /** Throws why an agent may not run as an account: `accountUnusable`, or its folder not signed in. */
  private async accountReady(
    task: string,
    account: string | undefined,
    adapter: WorkerAdapter,
    model?: WorkerModel,
  ): Promise<void> {
    const unusable = this.accountUnusable(task, account)
    if (unusable) throw new Error(unusable)
    const refused = this.notLinked(task, adapter.carriedElsewhere?.(model) ?? account ?? null)
    if (refused) throw new Error(refused)
    const trouble = await adapter.accountTrouble?.(model)
    if (trouble) throw new Error(`${task} runs as ${account}, and nothing was started: ${trouble}`)
  }

  /** A configured model as the account has it; throws what it has where that is not one of them. */
  private async settled(
    task: string,
    adapter: WorkerAdapter,
    model: WorkerModel | undefined,
  ): Promise<WorkerModel | undefined> {
    const found = await adapter.settleModel?.(model)
    if (!found) return model
    if (!found.ok) throw new Error(`${task} was not started: ${found.reason}`)
    return found.model
  }

  /** A conversation coming back on a model its account no longer has: said, and left on it. */
  private async sayModelGone(task: string, harness: string, adapter: WorkerAdapter): Promise<void> {
    const on = await this.lastModelOf(task, harness)
    const found = on ? await adapter.settleModel?.(on) : undefined
    if (!found || found.ok) return
    await this.log.append({
      type: 'warning',
      task,
      detail: {
        message: `${task} goes on in its conversation on a model it may no longer reach: ${found.reason}. Switch its model`,
      },
    })
  }

  private async launchModel(
    req: Pick<StartRunRequest, 'task' | 'model'>,
    harness: string,
    adapter: WorkerAdapter,
    resuming: boolean,
  ): Promise<WorkerModel | undefined> {
    // A saved conversation either keeps its model or is told what it last ran on.
    return (
      req.model ??
      (resuming && adapter.capabilities.resumeKeeps
        ? undefined
        : ((resuming ? await this.lastModelOf(req.task, harness) : undefined) ??
          (await this.modelFor(req.task, harness, adapter))))
    )
  }

  /** `startAgent` once the limit has answered. */
  private async launchAgent(
    req: StartRunRequest,
    over: PastLimit | null,
    {
      scheduled,
      verified,
    }: { scheduled?: (note: string | null) => void; verified?: CheckedLaunch },
  ): Promise<Started> {
    await guardBudget(this, req.task, Date.now())
    // Operate and answer tasks are done on the master — by the verbs, or from
    // the knowledge layer — never by an agent (design §5.1): one asked to
    // start is refused, whoever asks.
    const { kind, size } = await this.taskRoute(req.task)
    if (kind === 'operate')
      throw new Error(
        `${req.task} is operate work — status, steering, approving, scheduling, settings — which Tade does itself and no agent starts for; make a change task for code`,
      )
    // A finished task whose worktree the disk sweep took opens again in it, put back from its branch.
    await worktreeBack(this.home, this.config, req.task, req.cwd)
    if (kind === 'answer')
      throw new Error(
        `${req.task} is a question answered from what Tade knows (knowledge_ask), which no agent starts for; make a research task to have an agent read for it`,
      )
    // What it needs of the machine (`TaskFile.needs`), asked of a new start
    // whoever asks — a rule, never the model's choice. Coming back to an agent
    // already here is not asked: it ran here. On a server the router asks it
    // of the nodes as it places the box (`Want.labels`).
    if (!this.boxed && req.prompt !== '') {
      const needs = needsOf((await readTaskFile(this.home, req.task))?.needs)
      if (needs.length > 0) {
        const labels = await this.ownLabels().now()
        const why = needsUnmetHere(needs, machineLabel(), labels.labels)
        if (why) throw new NeedsUnmet(`${req.task} cannot start here: ${why}`)
      }
    }
    if (this.boxed) {
      if (verified) throw new ScheduledRouteHold('the verified credential is not on this node')
      return this.launchBoxed(this.boxed, req, over)
    }
    const lane = `${req.task}/agent` as LaneId
    if (this.registry.get(lane)?.alive) {
      // Two agents in one worktree is two agents editing the same files.
      throw new Error(`${req.task} already has an agent running: steer it or stop it first`)
    }
    const { harness, meant, account, adapter, link } = await this.launchSignIn(req)
    const unusable = this.accountUnusable(req.task, account)
    if (unusable) throw new Error(unusable)
    const resuming = await this.bringConversation(req, harness, account)
    const notClaude = notClaudePlan(this.config, account ?? null)
    const extras = withTade(
      req.extras ??
        this.extensions?.extras({
          project: req.task.split('/')[0] ?? '',
          task: req.task,
          cwd: req.cwd,
          harness,
          as: { account: account ?? null, ...(notClaude ? { notClaude } : {}) },
        }),
      await this.agentPrompt(req.task, req.cwd, adapter.capabilities),
      this.plainFor(req.task),
    )
    const { chosen } = await taskSaid(this.home, req.task)
    // Titled by its work, never by what it is told first (`titleForWork`).
    const called = await titleForWork(this.home, req.task, chosen)
    // The model new agents start on is for new agents. One coming back to its
    // conversation keeps the model that conversation was on, which its session
    // remembers — told the default instead, it would quietly change models.
    // Coming back, a harness that keeps its model is left on it; one that does
    // not is told again what it last ran on, as the journal heard it.
    const keeps = resuming && adapter.capabilities.resumeKeeps
    const thinking =
      req.thinking ??
      (link ? link.thinking : keeps ? undefined : await this.thinkingFor(req.task, harness))
    const asked = link ? link.model : await this.launchModel(req, harness, adapter, resuming)
    // A link that was picked has been asked all of this.
    if (!link)
      await this.accountReady(
        req.task,
        account,
        adapter,
        asked ?? (resuming ? await this.lastModelOf(req.task, harness) : undefined),
      )
    // One coming back stays on the model its conversation has, which nothing here chooses.
    const model = link || (keeps && !asked) ? asked : await this.settled(req.task, adapter, asked)
    if (keeps && !asked) await this.sayModelGone(req.task, harness, adapter)
    // A conversation told to go on on another model goes on only on one its project links.
    const unlinked =
      !link && model
        ? modelRefused(this.config, req.task.split('/')[0] ?? '', account ?? null, model.id)
        : null
    if (unlinked) throw new Error(`${req.task} was not started. ${unlinked}`)
    const choice = { harness, account: account ?? null }
    if (verified) {
      // The source can take time to ask. Do not start on a route other than
      // the one whose payment was used to decide the intake hold.
      const selected = launchSelection(adapter, model)
      if (
        keeps ||
        choice.harness !== verified.choice.harness ||
        choice.account !== verified.choice.account ||
        selected?.provider !== verified.selected.provider ||
        selected?.id !== verified.selected.id
      ) {
        throw new ScheduledRouteHold('the launch route changed after its credential was checked')
      }
    }
    if (scheduled) {
      scheduled(
        await scheduledRoute(
          adapter,
          keeps && !model ? await this.lastModelOf(req.task, harness) : model,
          keeps,
          req.cwd,
          choice,
          () => this.planUsage(choice),
          this.config.queue.hold_scheduled,
          Date.now,
        ),
      )
    }
    // The route's fallback model, handed over only where the harness declares
    // it moves on a content-policy refusal; a wish nothing reads is not handed.
    const fallback = await this.fallbackFor(req.task, harness, adapter, account)
    const port = await worktreePortEnv(this.home, req.task)
    const sender = this.senderOf(req.task)
    // What its `bash` may not search the whole of: Tade's declaration, never the harness's guess.
    const fence = await fenceEnv(this.config, req.task, req.cwd)
    // Where its project's builds go, and the lock they wait for (`builds.ts`): declared, never sniffed.
    const builds = buildsEnv(this.config, this.home, req.task)
    const opening = await this.workers.opening(req.task, req.prompt, resuming)
    const spec = {
      run: lane as RunId,
      task: req.task,
      cwd: req.cwd,
      prompt: opening.prompt,
      ...(chosen ? { title: chosen } : {}),
      ...(called ? { called } : {}),
      ...(extras ? { extras } : {}),
      ...(model ? { model } : {}),
      ...(verified || (scheduled && adapter.startCredential) ? { strictRoute: true } : {}),
      // A checked intake route cannot switch to another provider after a refusal.
      ...(fallback &&
      (!verified || launchSelection(adapter, fallback)?.provider === verified.selected.provider)
        ? { fallback }
        : {}),
      ...(thinking ? { thinking } : {}),
      env: {
        ...port,
        ...fence,
        ...builds,
        // The company a thread's agent is one of, which the harness holds every request to.
        // Said as none for any other thread, so one inherited is never taken for its own.
        ...(isThreadAgent(req.task) ? { [WORKER_ENV.company]: sender.of ?? '' } : {}),
      },
      ...(this.config.agents.compact_tokens > 0
        ? { compactAt: this.config.agents.compact_tokens }
        : {}),
      // Nothing in its commits may say whose they are, so its host writes it down.
      ...(this.plainFor(req.task) && !isChatTask(req.task)
        ? { recordCommits: { home: this.home } }
        : {}),
      // What a gate makes of a task's work is drawn in its lane; a conversation has none.
      ...(isChatTask(req.task) || isThreadAgent(req.task)
        ? {}
        : { looks: looksFile(this.home, req.task) }),
      lane,
    }
    // Listen before launching: the channel has to exist for the agent's very
    // first signal, and its path is derived from the run id so both halves
    // agree without being told.
    const starting = this.workers.start({
      ...req,
      prompt: opening.prompt,
      run: lane as RunId,
      ...(size ? { size } : {}),
      ...(over ? { over } : {}),
      ...(link ? { link: { at: link.row.at, skipped: link.skipped } } : {}),
      model: spec.model,
      ...(spec.thinking ? { thinking: spec.thinking } : {}),
      harness: adapterKey(harness, account),
      ...(extras ? { extras } : {}),
    })
    await starting.catch(async (err: unknown) => {
      await opening.unsent().catch((also: unknown) => {
        throw heldMoveError(err, also)
      })
      throw err
    })
    const launch = adapter.launchSpec(spec)
    await this.namesInStart(req, account)
    try {
      const record = await this.registry.spawn({
        id: lane,
        task: req.task,
        kind: 'agent',
        cwd: req.cwd,
        command: launch.command,
        args: launch.args,
        // Said at this launch and written down nowhere: what puts the lane
        // back later must not repeat the instruction it opened with.
        ...(launch.opening ? { opening: launch.opening } : {}),
        // A new agent in a new worktree: its setup first, in this lane (`prepare.ts`).
        ...(await setupBefore(this.home, this.config, req.task, !resuming && req.prompt !== '')),
        // The task's assignment wins over an inherited or harness-set PORT.
        env: { ...launch.env, ...port },
        title: req.task,
        harness,
        giveWay: this.config.agents.give_way,
        ...(account ? { account } : {}),
        ...(req.openedAt !== undefined ? { openedAt: req.openedAt } : {}),
      })
      this.followExit(lane)
      if (account !== meant) void this.startedSwapped(req.task, harness, meant, account)
      const passed = link && pickedSaid(this.config, link)
      return { ...record, ...(over ? { over } : {}), ...(passed ? { passed } : {}) }
    } catch (err) {
      // Nothing to supervise after all.
      await this.workers.stop(lane as RunId).catch(() => {})
      await opening.unsent().catch((also: unknown) => {
        throw heldMoveError(err, also)
      })
      throw err
    }
  }

  /**
   * `launchAgent` where a server holds the agents: the start handed to its
   * nodes, which make the box, launch the harness in it under its own
   * adapter and supervise it there, and journal where (`box_started`). The
   * harness and model are chosen here, by the same rules as a lane's.
   */
  private async launchBoxed(
    boxed: BoxedAgents,
    req: StartRunRequest,
    over: PastLimit | null,
  ): Promise<Started> {
    if (this.inBoxes.has(req.task))
      throw new Error(`${req.task} already has an agent running: steer it or stop it first`)
    // What leaves a box goes through its server's way out, where nothing holds it to links yet.
    if (linksInUse(this.config))
      throw new Error(
        `${req.task} was not started: projects here are linked to accounts, and an agent in a box cannot be held to that yet`,
      )
    const harness = req.harness ?? (await this.harnessOf(req.task))
    const told = (workdir: string | null) => this.toldInBox(req, harness, workdir)
    // Coming back: the conversation is the box's, so its harness is launched
    // again in the box that keeps it, told nothing — never a new box, which
    // would start the work over with nothing said.
    if (req.prompt === '') {
      if (!boxed.reopen)
        throw new Error(`coming back to ${req.task}'s agent in its box ${NOT_FROM_HERE}`)
      // The route's fallback, handed as a lane's coming back is (`launchAgent`).
      const fallback = await this.fallbackFor(req.task, harness, this.adapterFor(harness))
      const where = await boxed.reopen({
        task: req.task,
        ...(req.model ? { model: req.model.id } : {}),
        ...(fallback ? { fallback: fallback.id } : {}),
        told,
      })
      const at = Date.now()
      this.inBoxes.set(req.task, boxedHandle(req.task, where.lane, harness, at))
      const record = boxedRecord({ task: req.task, cwd: req.cwd, harness }, where, at)
      return over ? { ...record, over } : record
    }
    const project = req.task.split('/')[0] ?? ''
    const { role, size, source, kind, budget } = await this.taskRoute(req.task)
    const route = resolveRoute(this.config, {
      ...(project ? { project } : {}),
      role,
      ...(size ? { size } : {}),
      ...(source ? { source } : {}),
    })
    const adapter = this.adapterFor(harness)
    const model = req.model ?? (await this.modelFor(req.task, harness, adapter))
    // The route's fallback model, handed as a lane's is (`launchAgent`): only
    // where the harness declares it moves on a content-policy refusal.
    const fallback = await this.fallbackFor(req.task, harness, adapter)
    // Its harness's own provider under the route, never another harness's.
    const provider = routeIn(route, harness).provider ?? model?.provider
    const repo = await this.repoForBox(req.task, req.cwd)
    // A new box's checkout is a bare clone: readied in the box, as a new
    // worktree is, before its agent is told anything (`readyBox`) — what holds
    // the boxes asks what it is told once the box is made and before its
    // harness is launched, so this is the one moment between the two.
    const { setup } = repo ? await boxSetup(this.config, project, req.cwd) : {}
    const file = await readTaskFile(this.home, req.task)
    const needs = needsOf(file?.needs)
    const calls = file?.calls
    const unseen = (req.images?.length ?? 0) > 0
    const where = await boxed.start({
      task: req.task,
      harness,
      ...(needs.length > 0 ? { needs } : {}),
      ...(provider ? { provider } : {}),
      prompt: unseen ? `${req.prompt}\n\n${PICTURES_NOT_SEEN}` : req.prompt,
      ...(model ? { model: model.id } : {}),
      ...(fallback ? { fallback: fallback.id } : {}),
      told: setup
        ? async (workdir) =>
            this.toldInBox(req, harness, workdir, await this.readyBox(req.task, setup))
        : told,
      ...(repo ? { repo } : {}),
      // What its box's proxy lets it spend: its own, or its kind's (design §12.4).
      budgetUsd: taskBudgetUsd({ kind, budget }),
      // And how long it may work, by its kind (design §12.6).
      capMinutes: GIVE_UP.minutes[kind ?? 'change'],
      // And how many calls, where a person raised it past the give-up cap (`raiseCalls`).
      ...(calls !== undefined ? { calls } : {}),
    })
    const at = Date.now()
    this.inBoxes.set(req.task, boxedHandle(req.task, where.lane, harness, at))
    const record = boxedRecord({ task: req.task, cwd: req.cwd, harness }, where, at)
    return {
      ...record,
      ...(over ? { over } : {}),
      ...(unseen ? { pictures: STARTED_WITHOUT_PICTURES } : {}),
    }
  }

  /**
   * What an agent in a box is told and lent, as one on the host is
   * (`launchAgent`): Tade's agent prompt — where it works being its box's
   * checkout on the task's branch, and nothing of this machine's — and the
   * extensions' words and tools, the tool list carried as its text, because
   * the file it is written in here is not in the box.
   *
   * **And what a host agent is given by path** — skills, native extension
   * modules, MCP configs — carried as their files (`carried.ts`), which its
   * node writes where the box sees them read-only. Never a key: an MCP
   * server's `env` and `headers` stay here, and that is said. Its tools —
   * Tade's own and the extensions' — reach it by its node calling them here
   * (`answerAgentTool`).
   */
  private async toldInBox(
    req: StartRunRequest,
    harness: string,
    workdir: string | null,
    /** The setup run in its box before it started, and where what it printed is there (`readyBox`). */
    setup: { command: string; log: string; told?: string } | null = null,
  ): Promise<BoxedTold> {
    const extras = withTade(
      req.extras ??
        this.extensions?.extras({
          project: req.task.split('/')[0] ?? '',
          task: req.task,
          cwd: req.cwd,
          harness,
          boxed: true,
        }),
      await this.agentPrompt(req.task, req.cwd, this.adapterFor(harness).capabilities, {
        worktree: workdir ?? 'the working folder of your box',
        branch: await branchOfTask(this.home, req.task),
        ...(setup ? { setup } : {}),
      }),
      this.plainFor(req.task),
    )
    // And the one tool that reads what its prompt names of this home, which its box cannot see,
    // and, where its task produces a document, the one that writes it there.
    const { produces } = await taskSaid(this.home, req.task)
    const tools = withReadForBox(
      extras.tools ? await readFile(extras.tools, 'utf8') : null,
      !!produces && !producesProblem(produces),
      { preview: !!this.boxed?.preview, record: !!this.boxed?.keep },
    )
    const skills = await Promise.all((extras.skills ?? []).map((path) => carryPiece(path)))
    const extensions = await Promise.all((extras.extensions ?? []).map((path) => carryPiece(path)))
    const mcp: string[] = []
    for (const path of extras.mcp ?? []) {
      const { text, stripped } = mcpForBox(await readFile(path, 'utf8'), path)
      mcp.push(text)
      if (stripped.length > 0)
        await this.log.append({
          type: 'warning',
          task: req.task,
          detail: {
            message: `${req.task}'s agent is in a box, which is never given a key, so ${stripped.join(', ')} from ${path} reached it without the env and headers it is given here`,
          },
        })
    }
    return {
      ...(extras.instructions ? { instructions: extras.instructions } : {}),
      ...(tools ? { tools } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(extensions.length > 0 ? { extensions } : {}),
      ...(mcp.length > 0 ? { mcp } : {}),
      ...(extras.plain ? { plain: true as const } : {}),
    }
  }

  /**
   * A boxed agent's work brought back to the project's repository: its
   * task's branch fetched out of its box's checkout (design §6.2) — after
   * every turn it ends and when it ends (`onSettled`), and before its box is
   * stopped, because its checkout goes with its box. One at a time per task;
   * what could not be done is a `warning` saying where the work still is, and
   * it throws only where the journal will not take that.
   *
   * **A fetch by the master, not a push through the egress proxy.** The
   * project's repository is a folder on this machine (`projects.<name>.root`),
   * which smart HTTP through the proxy cannot reach; a push is the agent's to
   * remember, and work it forgot would go with the box; and the proxy's rule
   * is for the forge, where a review is, never for the project's own copy.
   * The fetch needs no credential, and only ever **fast-forwards**: what the
   * repository has on the branch that the box's does not is never lost to it
   * — unless nothing on it is its own (`ownCommit`): an agent that moved its
   * branch onto another (`git reset --keep` onto a review's branch) left the
   * repository's copy at its base, main's commit.
   *
   * Says what could not be done, which is also written down as a warning, or
   * null where it was brought back or there was nothing to bring: a push or a
   * review reads the repository's branch next, and what it would read there
   * is not the agent's work where this says something.
   */
  bringBack(task: string): Promise<string | null> {
    const next = (this.bringing.get(task) ?? Promise.resolve()).then(() => this.bringingBack(task))
    // The next waits for this one however it ends: a failure is its own caller's to hear.
    this.bringing.set(
      task,
      Promise.allSettled([next]).then(() => undefined),
    )
    return next
  }

  private async bringingBack(task: string): Promise<string | null> {
    let why: string | null
    try {
      why = await this.fetchFromBox(task)
    } catch (cause) {
      why = `${task}'s work in its box was not brought back: ${cause instanceof Error ? cause.message : String(cause)}`
    }
    // Said once, not after every turn it stays so — nine identical lines in two
    // minutes for one stuck task — and again once it was brought back between.
    if (!why) {
      this.leftSaid.delete(task)
      return null
    }
    // Written down once, and still said to whoever asked each time.
    if (this.leftSaid.get(task) === why) return why
    // A journal that will not take it is a rejection: reported where nobody awaits it (`watchProcess`).
    await this.log.append({ type: 'warning', task, detail: { message: why } })
    this.leftSaid.set(task, why)
    return why
  }

  /** `bringBack`'s fetch: null where it was brought back or there is nothing to bring, and otherwise why not. */
  private async fetchFromBox(task: string): Promise<string | null> {
    const root = this.config.projects[task.split('/')[0] ?? '']?.root
    if (!root || !this.boxed?.workdirOf) return null
    const workdir = await this.boxed.workdirOf(task)
    if (!workdir) return null
    const repo = expandHome(root)
    const branch = await branchOfTask(this.home, task)
    const left = (why: string) =>
      `${task}'s work in its box was not brought back to ${repo}: ${why}. It is still in its box, at ${workdir}`
    // Its checkout's own repository, and nothing it points at: a box may write
    // a `.git` file naming another repository of this machine's.
    const from = join(workdir, '.git')
    // Nothing there is an answer; anything else that stopped the look is thrown, and said.
    const found = await lstat(from).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT' || cause.code === 'ENOTDIR') return null
      throw cause
    })
    let carried: string | null = null
    if (!found) {
      // On another machine: carried over the link as a bundle of what this repository lacks.
      if (!this.boxed.carryBack)
        return left('its box’s checkout is not on this machine, so it cannot be fetched from here')
      const file = join(tmpdir(), `tade-back-${randomBytes(8).toString('hex')}.bundle`)
      try {
        carried = await this.boxed.carryBack(task, branch, await tipsOf(repo, 'refs/heads/'), file)
      } catch (cause) {
        await rm(file, { force: true })
        return left(
          `it could not be carried from its node: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
      if (!carried) return null
    } else if (!found.isDirectory()) return left(`${from} is not a repository's own folder`)
    try {
      const was = await git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`])
      const why = await this.fetchInto(repo, branch, carried ?? from, left)
      if (why === null && !carried && this.plainFor(task))
        // It was brought back, whatever becomes of writing down whose it is.
        await this.recordFromBox(task, repo, branch, from, was.ok ? was.stdout.trim() : null).catch(
          (cause: Error) =>
            this.log.append({
              type: 'warning',
              task,
              detail: {
                message: `${task}'s work was brought back, and whose its commits are was not written down: ${cause.message}`,
              },
            }),
        )
      return why
    } finally {
      if (carried) await rm(carried, { force: true })
    }
  }

  /**
   * The commits brought back that its box's own reflog says were made there,
   * written down as its task's: nothing in them may say so. The reflog is read
   * as the text it is, never by git in a repository its agent writes, and only
   * believed about commits that just arrived on the task's own branch. One
   * replayed there (a rebase, a cherry-pick) is nobody's, as is everything
   * carried from another machine's box, which comes with no reflog.
   */
  private async recordFromBox(
    task: string,
    repo: string,
    branch: string,
    from: string,
    was: string | null,
  ): Promise<void> {
    const logs = join(from, 'logs', 'HEAD')
    const found = await lstat(logs).catch(ifMissing(null))
    if (!found?.isFile()) return
    const made = madeInReflog(await readFile(logs, 'utf8'))
    const base = was ?? (await readTaskFile(this.home, task))?.base
    const arrived = await git(repo, [
      'log',
      '--format=%H%x00%B%x01',
      `refs/heads/${branch}`,
      ...(base ? [`^${base}`] : ['-n', '200']),
    ])
    if (!arrived.ok) return
    const own = arrived.stdout.split('\u0001').flatMap((one) => {
      const [sha = '', words = ''] = one.trim().split('\0')
      return made.has(sha) ? [{ sha, words }] : []
    })
    await recordAttribution(
      this.home,
      own.map(({ sha }) => ({ kind: 'commit' as const, sha, task })),
    )
    const carrying = own.filter((one) => carriesTrailer(one.words)).map((one) => one.sha)
    if (carrying.length > 0)
      await this.log.append({
        type: 'warning',
        task,
        detail: { message: trailerWarning(task, carrying) },
      })
  }

  /**
   * `fetchFromBox`'s fetch of the task's branch from `from` — the box's own
   * `.git`, or a bundle carried from a node on another machine — into the
   * task's worktree where the branch is checked out there, or the repository's
   * branch, as a fast-forward, or where it is not one, only where nothing would
   * be lost by it (`ownCommit`).
   *
   * **An agent may move its branch onto other work** — `git reset --keep` onto
   * a review's branch it was told to build on — and then what its box has is
   * no fast-forward of the branch Tade made at the task's base, which nothing
   * but that base is on. Only fast-forwarding refused every turn's work, and
   * the box went with it still inside (TADE-1W). So the branch here follows
   * the box's wherever every commit on it is on another branch, tag or remote
   * as well: nothing is lost by it. A commit on it nowhere else is never
   * dropped, and that is said.
   */
  private async fetchInto(
    repo: string,
    branch: string,
    from: string,
    left: (why: string) => string,
  ): Promise<string | null> {
    const said = (ran: { stderr: string }) => ran.stderr.trim().split('\n').slice(-2).join(' ')
    const at = await checkedOutAt(repo, branch)
    if (at === 'main')
      return left(
        `${branch} is checked out in ${repo} itself, which Tade does not change under anybody: check out another branch there, and it is brought back after its next turn`,
      )
    const ref = `refs/heads/${branch}`
    const where = at ?? repo
    // What the box's branch is at, then its commits fetched in without naming anything after them.
    const listed = await git(where, ['ls-remote', '--', from, ref], BRING_MS)
    if (!listed.ok) return left(said(listed) || 'git could not read it')
    const tip = listed.stdout.trim().split(/\s/)[0] ?? ''
    // Its agent deleted or renamed it: whatever it did is still in its box, and that is said.
    if (!tip) return left(`its box has no branch ${branch}`)
    const fetched = await git(
      where,
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--',
        from,
        ref,
      ],
      BRING_MS,
    )
    if (!fetched.ok) return left(said(fetched) || 'git could not fetch it')
    const here = await git(where, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])
    const was = here.ok ? here.stdout.trim() : null
    if (was === tip) return null
    const forward = was ? (await git(where, ['merge-base', '--is-ancestor', was, tip])).ok : true
    if (!forward) {
      const own = await ownCommit(where, branch)
      if (own)
        return left(
          `what its box has is not a fast-forward of ${branch} here, which has ${own.slice(0, 9)} and no other branch does, so it is left as it is`,
        )
    }
    if (at) {
      // The task's own worktree holds the branch: moved there, so its files follow, and what is
      // uncommitted there is kept or the move refused (`--keep`). The index is read again first:
      // a file written back to what is committed only looks changed to a stale index, and
      // `--keep` refuses on that look ("not uptodate") where nothing would be lost.
      if (!forward) await git(at, ['update-index', '-q', '--refresh'], BRING_MS)
      const moved = forward
        ? await git(at, ['merge', '--ff-only', '--quiet', tip], BRING_MS)
        : await git(at, ['reset', '--quiet', '--keep', tip], BRING_MS)
      return moved.ok ? null : left(said(moved) || `${at} could not be moved to it`)
    }
    // Only from what it was a moment ago: anything that moved it since wins, and that is said.
    const moved = await git(repo, [
      'update-ref',
      '-m',
      'tade: brought back from its box',
      ref,
      tip,
      was ?? '',
    ])
    return moved.ok ? null : left(said(moved) || `${branch} could not be moved to it`)
  }

  /**
   * The task's repository, as its box checks it out: the project's own, its
   * branch `tade/<name>` — the task's worktree's, where it has one, and made at
   * what its folder stands on where it works in the shared checkout — and its
   * commits by whoever this repository says commits here. Null for a task of a
   * project with no repository configured, whose box gets none.
   */
  private async repoForBox(task: string, cwd: string): Promise<BoxedRepo | null> {
    const root = this.config.projects[task.split('/')[0] ?? '']?.root
    if (!root) return null
    const head = await git(cwd, ['rev-parse', 'HEAD'])
    if (!head.ok)
      throw new Error(
        `${task}'s folder ${cwd} has no commit to check out in its box: ${head.stderr.trim() || 'git could not say'}`,
      )
    const name = await git(cwd, ['config', 'user.name'])
    const email = await git(cwd, ['config', 'user.email'])
    return {
      from: expandHome(root),
      branch: await this.boxBranch(task, expandHome(root)),
      base: head.stdout.trim(),
      ...(name.ok && email.ok && name.stdout.trim() && email.stdout.trim()
        ? { author: { name: name.stdout.trim(), email: email.stdout.trim() } }
        : // Given nobody, its node would commit as Tade.
          this.plainFor(task)
          ? { author: { ...NOBODY } }
          : {}),
    }
  }

  /**
   * The conversations a harness keeps for a folder, each of `tasks` whose
   * conversation is one of them named on it: asked of the adapter that
   * harness's agents run under, for that account, which is the only thing
   * that may read its store (`WorkerAdapter.sessions`).
   */
  sessionsIn(req: {
    harness: string
    account?: string | null
    cwd: string
    tasks: readonly TaskId[]
  }): Promise<HarnessSession[]> {
    return this.adapterFor(req.harness, req.account).sessions(req.cwd, req.tasks)
  }

  /** Have a task's agent carry on one of a folder's conversations (`WorkerAdapter.carrySession`). */
  carrySession(req: {
    harness: string
    account?: string | null
    session: string
    task: TaskId
    cwd: string
  }): Promise<boolean> {
    return this.adapterFor(req.harness, req.account).carrySession(req.session, req.task, req.cwd)
  }

  /** Whether a harness can come back to a conversation whose agent has gone, as every surface offers it. */
  resumeOf(harness: string): Offer {
    return resumeOffer(this.adapterFor(harness).capabilities)
  }

  /**
   * A thread agent's conversation set aside whole by its harness, so its next
   * start opens a new one (`WorkerAdapter.setAside`, never deleted): what it is
   * kept under, null where there was none. What `freshThreadAgent` asks.
   */
  async setAside(harness: string, task: string): Promise<string | null> {
    const adapter = this.adapterFor(harness)
    if (!adapter.setAside)
      throw new Error(`${harness} cannot start ${task} over without its conversation`)
    return adapter.setAside(task as TaskId)
  }

  /**
   * Whether this task's agent has a conversation to come back to, which its
   * harness keeps rather than Tade. A task that has one has been told what it
   * is for at least once.
   */
  private async hasConversation(task: string, cwd: string): Promise<boolean> {
    // An agent in a box keeps its conversation in its box, not on this machine.
    if (this.boxed) return (await this.boxed.holds?.(task)) ?? false
    const harness = await this.harnessOf(task)
    const account = await this.accountOf(task, harness, cwd)
    return (await this.keptOn(task, cwd, harness, account)) !== null
  }

  /**
   * The sign-in of its harness that keeps a task's conversation, `first` if it
   * does, or null where none does. Asked of the adapters, because only a harness
   * knows where its record is, and only of sign-ins it says it can have more of.
   */
  private async keptOn(
    task: string,
    cwd: string,
    harness: string,
    first: string | undefined,
  ): Promise<{ account: string | undefined } | null> {
    for (const account of [first, ...this.otherSignIns(harness, first)]) {
      const has = await Promise.resolve()
        .then(() => this.adapterFor(harness, account).hasConversation(task as TaskId, cwd))
        .catch(() => false)
      if (has) return { account }
    }
    return null
  }

  /** A harness's sign-ins other than this one: none for one that has only the one. */
  private otherSignIns(harness: string, than: string | undefined): (string | undefined)[] {
    if (!this.adapterFor(harness).capabilities.accounts) return []
    const added = Object.keys(this.config.accounts).filter((name) =>
      isAccountOf(this.config, name, harness),
    )
    return [undefined, ...added].filter((one) => one !== than)
  }

  /**
   * Have an agent's conversation where it is about to run, and say whether it
   * has one: an account chosen for it takes its conversation with it, from
   * whichever sign-in keeps it. Asked to come back saying nothing, with no
   * conversation anywhere, an agent that was told something is refused in words,
   * because the empty session it would open reads exactly like an agent that
   * never got its prompt.
   */
  private async bringConversation(
    req: StartRunRequest,
    harness: string,
    account: string | undefined,
  ): Promise<boolean> {
    const adapter = this.adapterFor(harness, account)
    const kept = await this.keptOn(req.task, req.cwd, harness, account)
    if (kept) {
      if (kept.account === account) return true
      const from = this.adapterFor(harness, kept.account)
      const carried = await from.carryConversation(req.task, req.cwd, adapter).catch((err) => {
        throw new Error(
          `${carryRefused(req.task, kept.account, account)}: ${(err as Error).message}`,
        )
      })
      if (!carried) throw new Error(carryRefused(req.task, kept.account, account))
      await this.log.append({
        type: 'state_change',
        task: req.task,
        detail: { account: account ?? 'default', carried, by: 'reopen' },
      })
      return true
    }
    if (req.prompt === '' && adapter.capabilities.resume) {
      const heard = await this.log.read({ types: ['run_started', 'turn_started'], task: req.task })
      if (wasTold(heard, adapter.id)) throw new Error(noConversationSays(req.task, harness))
    }
    return false
  }

  /**
   * Look through what a linked project's agent is told as it starts for other
   * projects' names (`namesSaid`). It holds nothing up: a look that failed is said.
   */
  private async namesInStart(req: StartRunRequest, account: string | undefined): Promise<void> {
    const project = req.task.split('/')[0] ?? ''
    if (!hasLinks(this.config, project)) return
    try {
      const { persona, intent } = await taskSaid(this.home, req.task)
      const own = account ? this.accountFor(account) : null
      const guide = own?.theirs ? await wordsIn(join(own.dir, 'CLAUDE.md')) : null
      const { told } = notesGiven(this.config, project, this.memory.recall(req.task))
      await this.sayNames(req.task, [
        { what: 'its request', text: `${intent}\n${req.prompt}` },
        { what: 'its context file', text: await wordsIn(taskContextPath(this.home, req.task)) },
        { what: 'your rules for every agent', text: this.config.agents.instructions },
        { what: 'its persona', text: persona?.prompt },
        { what: 'your notes', text: told.map((one) => one.text).join('\n') },
        { what: `the guide in ${account}'s folder`, text: guide },
      ])
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      const message = `what ${req.task}'s agent is told could not be looked through for other projects' names: ${why}`
      await this.log.append({ type: 'warning', task: req.task, detail: { message } })
    }
  }

  /** What an agent starting on a task is told about where it is. */
  private async agentPrompt(
    task: string,
    cwd: string,
    /** What its harness lets it say: that it is done, and whether the person typed to it (`typed`). */
    can: Pick<WorkerCapabilities, 'done' | 'typed'>,
    /**
     * Where an agent in a box works: its own checkout, on its own branch, and
     * nothing of this machine's — the setup it was readied with too, whose log
     * is in the box, never a worktree's here, which it cannot read.
     */
    inBox?: {
      worktree: string
      branch: string
      setup?: { command: string; log: string; told?: string }
    },
  ): Promise<string> {
    const project = task.split('/')[0] ?? ''
    const configured = this.config.projects[project]
    const testCommand = answersFor(this.config, project).test_command
    const said = await taskSaid(this.home, task)
    const { intent, produces, merges } = said
    // A box's checkout is its own, whatever the project's agents share here.
    const workspace = inBox ? 'worktree' : said.workspace
    // A parted branch's merge is told its own push in its own words — onto
    // the branch itself, never a review — so no sentence here may tell it to
    // push its branch and open one (`mergeProposal`).
    const push = merges ? 'never' : pushFor(this.config, project, workspace).mode
    const head = await git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    const context = taskContextPath(this.home, task)
    const { checks } = await checksTold(
      { config: this.config, home: this.home },
      project,
      cwd,
      task,
      !!inBox,
    )
    // A thread agent is told which thread it answers in, as the journal names it now.
    const topic = topicOfAgent(task)
    const places = topic ? placesFrom(await this.log.read({ types: PLACE_LINES })) : null
    const thread = topic && places ? threadNamed(places, topic) : null
    const owner = this.whoseThread(task).with
    // And what its channel's other threads were about, by their summaries (design §9.1).
    const channelSummaries =
      topic && places
        ? await channelSummariesFor(
            this.home,
            places,
            topic,
            CHANNEL_SUMMARIES,
            (thread, err) => {
              void this.log.append({
                type: 'warning',
                task,
                detail: {
                  message: `${task} was not told ${thread}'s summary: ${err instanceof Error ? err.message : String(err)}`,
                },
              })
            },
            owner,
          )
        : []
    return composeAgentPrompt({
      task,
      ...(thread ? { thread } : {}),
      ...(channelSummaries.length > 0 ? { channelSummaries } : {}),
      ...(said.reads ? { reads: said.reads } : {}),
      ...(said.persona ? { persona: said.persona } : {}),
      project,
      worktree: inBox?.worktree ?? cwd,
      root: inBox ? null : configured ? expandHome(configured.root) : null,
      intent,
      branch: inBox?.branch ?? (head.ok ? head.stdout.trim() : ''),
      // A company's thread is told what its orchestrator is, never the notes about everything.
      notes:
        owner === undefined
          ? notesGiven(this.config, project, this.memory.recall(task)).told
          : notesFor(this.config, owner, this.memory.recall(task), this.owners),
      ...(hasLinks(this.config, project) ? { linked: true } : {}),
      ...(!inBox &&
      foldersHeldOn(process.platform) &&
      otherFolders(this.config, project) === 'block'
        ? { foldersBlocked: true }
        : {}),
      context: existsSync(context) ? context : null,
      documents: documentsFolder(this.home, project),
      // Neither is in its box, which reads them through Tade (`read-for-box.ts`).
      ...(inBox ? { readThrough: READ_FOR_BOX, writeThrough: WRITE_FOR_BOX } : {}),
      workspace,
      // Its push is Tade's to make: its box cannot reach the forge (`pushTold`).
      boxed: !!inBox,
      commit: this.config.agents.commit,
      noAttribution: noAttributionFor(this.config, project),
      instructions: this.config.agents.instructions,
      push,
      ...(testCommand ? { testCommand } : {}),
      // Not in a box, whose builds are its own.
      ...(configured?.builds?.shared && !inBox
        ? { sharedBuilds: expandHome(configured.builds.shared) }
        : {}),
      // In a box too: checks_run runs them there, through its node (`inBox`).
      ...(checks ? { checks } : {}),
      ...(inBox ? (inBox.setup ? { setup: inBox.setup } : {}) : await setupTold(this.home, task)),
      // The resolved path, not the name: the agent is told the one place to
      // write it, and a hand-edited name Tade would not have written is left
      // out rather than joined onto a path.
      ...(produces && !producesProblem(produces)
        ? { produces: producesPath(this.home, task, produces) }
        : {}),
      canSayDone: can.done,
      // Told to say the person answered it in its lane only where nothing else can.
      heardTyped: can.typed === true,
      // Told it finishes when its review settles only where it can open one:
      // a `settled` task whose project pushes nothing was told to wait for a
      // review nobody could open, and sat idle on a slot (ipax, 13 Dec).
      settles: said.settles && push === 'branch-and-review',
    })
  }

  /**
   * A harness's adapter: the route's harness unless one is named. The very
   * one the supervisor answers its runs with, never a second made to ask.
   */
  private adapterFor(harness?: string, account?: string | null): WorkerAdapter {
    const id =
      harness ?? this.config.workers.routes[this.config.workers.default]?.harness ?? 'durable'
    const own = this.adapters[id]
    if (!own)
      throw new Error(
        `no harness called ${id}: Tade runs ${Object.keys(HARNESS_ADAPTERS).join(', ')}`,
      )
    if (!account) return own
    const key = adapterKey(id, account)
    const known = this.adapters[key]
    const as = this.accountFor(account)
    // One made for another folder is let go of once nothing runs in it.
    const moved = this.accountDirs.get(key) !== as.dir
    if (known && (!moved || this.runsOn(known).length > 0)) return known
    // An account's own adapter, made the first time an agent needs it and
    // answering its runs from then on.
    const made = this.harnesses[id]?.({ ...this.harnessOptions, account: as })
    if (!made) throw new Error(`no harness called ${id}`)
    this.adapters[key] = made
    this.accountDirs.set(key, as.dir)
    this.workers.add(key, made)
    return made
  }

  /**
   * An account as its harness is given it: its folder, and
   * for one paid by API key, the command that reads that key from where Tade
   * keeps it — never the key.
   */
  private accountFor(name: string): HarnessAccount {
    return harnessAccount(this.config, this.home, name)
  }

  /**
   * The account a task's agent runs as: its own choice — `default` being the
   * harness's own sign-in — else the one it last ran as in this harness, else
   * the one its project's new agents use (`accountFor`). One that is not this
   * harness's is not used: an account belongs to one harness.
   *
   * The one it last ran as is the lane's record, kept after the lane is gone,
   * and it is what makes a switch reach only new agents: an agent reopened
   * after Tade closed, or started again on its task, goes back to the sign-in
   * its conversation is kept in, rather than to whichever one the project was
   * switched to meanwhile — where its conversation is not.
   *
   * That record can be missing or wrong (a save that failed, an agent that
   * reopened on an empty session), and the harness's own record cannot: a
   * conversation kept on another sign-in is where an agent nobody moved goes
   * back to. One that is running is where it is, and is not looked for.
   */
  private async accountOf(
    task: string,
    harness: string,
    cwd?: string,
  ): Promise<string | undefined> {
    const own = await this.taskAccount(task)
    if (own === OWN_SIGN_IN) return undefined
    if (own) return isAccountOf(this.config, own, harness) ? own : undefined
    const ran = this.registry.get(`${task}/agent` as LaneId)
    const usable =
      ran?.harness === harness && (!ran.account || isAccountOf(this.config, ran.account, harness))
    const project = task.split('/')[0] ?? null
    const sized = usable ? undefined : await this.sizeAccountOf(task)
    const last = usable
      ? ran.account
      : ((await this.firstLinked(task)) ?? this.accountUsing(harness, project, sized))
    if ((usable && ran.alive) || this.otherSignIns(harness, last).length === 0) return last
    const kept = await this.keptOn(task, cwd ?? ran?.spec.cwd ?? '', harness, last)
    return kept ? kept.account : last
  }

  /** The account of the first of its project's links for a task's size, where one is added. */
  private async firstLinked(task: string): Promise<string | undefined> {
    const project = task.split('/')[0] ?? ''
    if (!hasLinks(this.config, project)) return undefined
    const { size } = await this.taskRoute(task)
    return linkRows(this.config, project, size ?? UNSIZED)[0]?.account ?? undefined
  }

  /** The account chosen by a task's size (`workers.sizes.<size>.account`), when size wins in `resolveRoute`. */
  private async sizeAccountOf(task: string): Promise<string | undefined> {
    const project = task.split('/')[0]
    const { role, size, source } = await this.taskRoute(task)
    if (!size) return undefined
    return resolveRoute(this.config, {
      ...(project ? { project } : {}),
      role,
      size,
      ...(source ? { source } : {}),
    }).account
  }

  /** The account a harness's new agents run as in a project, or on the machine where there is none. */
  private accountUsing(
    harness: string,
    project: string | null = null,
    sizeAccountChosen?: string,
  ): string | undefined {
    return accountFor(this.config, project, harness, sizeAccountChosen) ?? undefined
  }

  private async taskAccount(task: string): Promise<string | null> {
    try {
      const file = parseYaml(await readFile(taskFilePath(this.home, task), 'utf8')) as {
        account?: unknown
      } | null
      return typeof file?.account === 'string' ? file.account : null
    } catch {
      return null
    }
  }

  /**
   * A page of what a task's agent said, out of its harness's own record — the
   * harness and the folder its lane was started with, so an agent whose
   * project has since moved to another harness is still read where it talked.
   * A task no agent ran is an empty page; a record that is there and could
   * not be read throws, as `history` does. A removed task's lane is forgotten,
   * so its archived conversation (`conversations.keep`) is asked of the
   * harness its project's agents run in.
   */
  async agentHistory(task: string, ask: HistoryAsk): Promise<HistoryPage> {
    const lane = this.registry.get(`${task}/agent` as LaneId)
    if (lane?.kind !== 'agent') {
      if (await taskGone(this.home, task)) {
        return this.adapterFor(await this.harnessOf(task)).history(task as TaskId, '', ask)
      }
      return NO_HISTORY
    }
    const harness = lane.harness ?? (await this.harnessOf(task))
    const account = await this.accountOf(task, harness)
    return this.adapterFor(harness, account).history(task as TaskId, lane.spec.cwd, ask)
  }

  /**
   * The skills a person may invoke by name in a task's agent: its own project's, from the folder
   * it works in, those of the account it runs as, and those Tade launched it with. Never another
   * project's. Each is `off`, saying so, while no agent is there to use it.
   */
  async agentSkills(task: string): Promise<SkillsHere> {
    if (this.boxed) return { skills: [], why: SKILLS_IN_BOX }
    const lane = this.registry.get(`${task}/agent` as LaneId)
    if (lane?.kind !== 'agent') return { skills: [], why: 'no agent has worked on this yet' }
    const harness = lane.harness ?? (await this.harnessOf(task))
    const account = await this.accountOf(task, harness)
    const adapter = this.adapterFor(harness, account)
    if (!adapter.skills) return { skills: [], why: `${harness} takes no skill by name` }
    const found = await adapter.skills(lane.id as RunId, [lane.spec.cwd])
    const project = task.split('/')[0] ?? task
    const off = lane.alive ? null : 'its agent is not running'
    return {
      skills: invocable(
        found.map((one) => ({ ...one, off: one.off ?? off })),
        (one) => skillOwner(one, () => project, account ?? null),
      ),
      why: null,
    }
  }

  /**
   * Where that agent's own words and work are read from, for a thread to read
   * (`agent-work.ts`); null for a task no agent ran.
   */
  async agentWork(task: string): Promise<WorkSource | null> {
    const lane = this.registry.get(`${task}/agent` as LaneId)
    if (lane?.kind !== 'agent') return null
    const harness = lane.harness ?? (await this.harnessOf(task))
    return this.workSourceFor(task, harness, lane.spec.cwd)
  }

  private async workSourceFor(task: string, harness: string, cwd: string): Promise<WorkSource> {
    const account = await this.accountOf(task, harness)
    const adapter = this.adapterFor(harness, account)
    return {
      harness,
      task,
      cwd,
      options: workOptions(this.harnessOptions, account ? this.accountFor(account) : null),
      everyMs: adapter.capabilities.work.everyMs,
      can: workCan(adapter),
    }
  }

  /**
   * The harness and capabilities a page already read on a boxed agent's node is cleaned and
   * answered with; null where its record is here. Metadata for that page, not a record on the master.
   */
  async boxedWorkSource(task: string): Promise<WorkPageSource | null> {
    const boxed = this.inBoxes.get(task)
    if (!boxed) return null
    const harness = boxed.harness ?? (await this.harnessOf(task))
    const account = await this.accountOf(task, harness)
    return { harness, task, can: workCan(this.adapterFor(harness, account)) }
  }

  /**
   * One page of a boxed agent's own work, read where its record is — on the
   * node beside its box (`BoxedAgents.work`) — or null for a task whose agent
   * is not in a box this workbench started, whose record is here. Throws, in
   * words, where its node cannot be asked: never an empty page, which would
   * read as an agent that said nothing.
   */
  async boxedWork(
    task: string,
    ask: { record: string | null; before: number | null; after: number | null; limit: number },
  ): Promise<WorkPage | null> {
    if (!this.inBoxes.has(task)) return null
    const work = this.boxed?.work
    if (!work) throw new Error(`${task}'s agent is in a box, and nothing here reads its work there`)
    return JSON.parse(await work.call(this.boxed, task, ask)) as WorkPage
  }

  /**
   * The harness a task's agent runs in and what it can be asked to do there,
   * as the harness declares it: what the window shows and hides for it.
   */
  async agentHarness(
    task: string,
  ): Promise<{ harness: string; account: string | null; capabilities: WorkerCapabilities }> {
    const harness = await this.harnessOf(task)
    const at = await this.accountOf(task, harness)
    // Where it would start, which is what a start's plan is read for: one
    // running is where it is until the swap moves it.
    const running = this.registry.get(`${task}/agent` as LaneId)?.alive === true
    const account = running ? at : this.swappedFor(harness, at, this.senderOf(task))
    return {
      harness,
      account: account ?? null,
      capabilities: this.adapterFor(harness).capabilities,
    }
  }

  private canQuietly(task: string, feature: 'model' | 'thinking' | 'rename'): boolean {
    try {
      this.can(task, feature)
      return true
    } catch {
      return false
    }
  }

  /**
   * Refuse what a running agent's harness cannot do, with the harness's own
   * reason: the same sentence the window shows beside the control it hides.
   */
  private can(task: string, feature: 'model' | 'thinking' | 'rename'): Support {
    const run = this.workers.list().find((handle) => handle.task === task)
    const adapter = run ? this.workers.adapterOf(run.run) : this.adapterFor()
    const support = adapter.capabilities[feature]
    const said = offer(adapter.capabilities, feature, support)
    if (!said.shown) throw new Error(`${adapter.id} ${said.note}`)
    return support
  }

  /** A planned new agent's model, to be shown: before checking its credentials or launching anything. */
  plannedAgentModel(
    query: RouteQuery,
    harness?: string,
    model?: WorkerModel,
  ): WorkerModel | undefined {
    if (query.project && !model) {
      // Which of its links runs it is known only as it starts: all of them, in order.
      const said = sizeSaid(this.config, query.project, query.size ?? UNSIZED)
      if (said !== null) return { id: said }
    }
    const route = resolveRoute(this.config, query)
    const id = harness ?? route.harness
    const account = this.accountUsing(id, query.project ?? null, route.account)
    const adapter = this.adapterFor(id, this.swappedFor(id, account, senderAbout(query.project)))
    const chosen = model ?? startingModel(routeIn(route, id), []).model
    return adapter.launchModel ? adapter.launchModel(chosen) : chosen
  }

  /** The harness a task's agent runs in: its own choice, else the route for its project, size and role. */
  private async harnessOf(task: string): Promise<string> {
    const { harness, role, size, source } = await this.taskRoute(task)
    // A task file outlives the harness it named, as a lane record does.
    if (harness) return harnessNow(harness)
    const project = task.split('/')[0] ?? ''
    return resolveRoute(this.config, {
      project,
      role,
      ...(size ? { size } : {}),
      ...(source ? { source } : {}),
    }).harness
  }

  /**
   * What a task's file says about where its agent runs: a harness of its own,
   * its size, where its work came from (`sourceOf`), and its role (design
   * §12.2, `roleOfTask`) — and its kind. Unreadable is `act`, which is every
   * task before roles.
   */
  private async taskRoute(task: string): Promise<{
    harness: string | null
    role: RouteRole
    size: TaskSize | undefined
    source: TaskSource | undefined
    kind: TaskKind | undefined
    budget: number | undefined
  }> {
    try {
      const file = parseYaml(await readFile(taskFilePath(this.home, task), 'utf8')) as {
        harness?: unknown
        produces?: unknown
        kind?: unknown
        size?: unknown
        budget?: unknown
        by?: unknown
        via?: unknown
      } | null
      return {
        budget:
          typeof file?.budget === 'number' && Number.isFinite(file.budget) && file.budget > 0
            ? file.budget
            : undefined,
        harness: typeof file?.harness === 'string' ? file.harness : null,
        role: roleOfTask(
          typeof file?.produces === 'string' ? file.produces : undefined,
          kindOf(file?.kind),
        ),
        size: TASK_SIZES.find((one) => one === file?.size),
        source: sourceOf(file),
        kind: kindOf(file?.kind),
      }
    } catch {
      return {
        harness: null,
        role: 'act',
        size: undefined,
        source: undefined,
        kind: undefined,
        budget: undefined,
      }
    }
  }

  // --- accounts ------------------------------------------------------------------

  /**
   * Every account there is to run agents as: each harness's own sign-in, and
   * the ones added beside it, with who each is signed in as — as the harness
   * says, asked now — how much of its plan is used, and how many agents are on
   * it. Never throws: a harness that cannot answer says so in `status.problem`.
   */
  async accounts(): Promise<AccountView[]> {
    const running = this.workers.list()
    const views = await listAccounts(this.config, {
      adapterFor: (harness, name) => this.adapterFor(harness, name ?? undefined),
      agentsOn: (adapter) =>
        running.filter((run) => this.workers.adapterOf(run.run) === adapter).length,
    })
    // Who each said it is, kept as the mark its plan carries (`identityOf`):
    // asked only here, where somebody asked, never on a beat.
    for (const view of views) {
      const key = `${view.harness}\u0000${view.name ?? ''}`
      if (view.status.signedIn) this.linkWaits.clear()
      const lister = this.lister(view.harness, view.name)
      const models = lister.modelList?.() ?? null
      if (models) {
        view.models = models
        if (view.status.signedIn && signInMoved(view, Date.now()))
          this.askLater(view.harness, view.name)
      }
      const mark = identityOf(view.harness, view.status)
      if (mark === null) this.identities.delete(key)
      else this.identities.set(key, mark)
      this.keepKind(key, view.status)
    }
    return views
  }

  /**
   * The models an account last said it has, by name — null for the own
   * sign-in — as its list file holds them; never a built-in list, and empty
   * where it was never read.
   */
  modelsOf(name: string | null): AccountModels | null {
    const harness = name === null ? 'durable' : this.config.accounts[name]?.harness
    if (harness === undefined) return null
    return this.lister(harness, name).modelList?.() ?? null
  }

  /** What a sign-in said it is, kept for `paysFor`: what it no longer says is forgotten. */
  private keepKind(key: string, status: AccountStatus): void {
    const kind = signInKindOf(status)
    if (kind === null) this.kinds.delete(key)
    else this.kinds.set(key, kind)
  }

  /**
   * Each own sign-in no answer has said the kind of yet, asked once with a
   * deadline: the config says what an added account is, and nothing says what
   * the own sign-in is until it is asked (`paysFor`). Without this a swap pass
   * on a window nobody looked at the accounts in read a subscription as paid
   * per token and never moved anything onto it.
   */
  private async askOwnKinds(): Promise<void> {
    await Promise.all(
      signIns(this.config)
        .filter((one) => one.name === null)
        .map(async ({ harness }) => {
          const key = `${harness}\u0000`
          if (this.kinds.has(key) || this.kindAsked.has(key)) return
          this.kindAsked.add(key)
          let late: ReturnType<typeof setTimeout> | undefined
          const status = await Promise.race([
            this.adapterFor(harness).account(),
            new Promise<null>((done) => {
              late = setTimeout(() => done(null), SIGNED_IN_MS)
              late.unref?.()
            }),
          ])
            .catch(async (err: unknown) => {
              // Asked once a window, so said once: the pass goes on without knowing this kind.
              const why = err instanceof Error ? err.message : String(err)
              await this.log.append({
                type: 'warning',
                detail: { message: `could not ask what ${harness}'s own sign-in is: ${why}` },
              })
              return null
            })
            .finally(() => clearTimeout(late))
          if (status) this.keepKind(key, status)
        }),
    )
  }

  /** What answers for one sign-in's list of models: its adapter, or where agents are boxed one made to ask. */
  private lister(harness: string, name: string | null): WorkerAdapter {
    if (!this.boxed) return this.adapterFor(harness, name)
    const key = adapterKey(harness, name)
    const made = this.listers.get(key)
    if (made) return made
    const lister = this.harnesses[harness]?.({
      ...this.harnessOptions,
      modelsDir: accountModelsDir(this.home),
      ...(name ? { account: this.accountFor(name) } : {}),
    })
    if (!lister) throw new Error(`no harness called ${harness}`)
    this.listers.set(key, lister)
    return lister
  }

  /**
   * Ask accounts for their models now — one, or every one there is — each on
   * its own, so one that does not answer costs the others nothing. No model
   * turn is made. What each has after it, a failure on it in words.
   */
  async refreshModels(only?: { harness: string; name: string | null }): Promise<AccountModels[]> {
    const which = only ? [only] : signIns(this.config)
    const asked = await Promise.all(
      which.map(({ harness, name }) => this.lister(harness, name).refreshModels?.()),
    )
    return asked.filter((one): one is AccountModels => !!one)
  }

  /**
   * The beat's: every account due to be asked again (`modelsDue`). Whether any
   * was, here or in the background since the last look.
   */
  async refreshDueModels(now = Date.now()): Promise<boolean> {
    if (process.env.PI_OFFLINE) return false
    const moved = this.modelsMoved
    this.modelsMoved = false
    const due = signIns(this.config).filter(({ harness, name }) => {
      const list = this.lister(harness, name).modelList?.()
      return !!list && modelsDue(list, now)
    })
    await Promise.all(due.map((one) => this.refreshModels(one)))
    return moved || due.length > 0
  }

  /** An account that was added, or signed in as somebody else, asked in the background. */
  private askLater(harness: string, name: string | null): void {
    if (process.env.PI_OFFLINE) return
    this.refreshModels({ harness, name }).then(
      () => {
        this.modelsMoved = true
      },
      (err: unknown) =>
        this.log.append({
          type: 'warning',
          detail: {
            message: `could not ask for the models of ${signInSaid(name)}: ${String(err)}`,
          },
        }),
    )
  }

  /**
   * Add an account to run a harness's agents as, beside its own sign-in: its
   * folder made and made ready, and its name written down. Signing in to it is
   * the next step, and the harness's own.
   */
  async addAccount(req: {
    name: string
    harness: string
    kind?: AccountKind
    share?: boolean
    /** For a custom endpoint: where it is, what is sent there, and what it runs. */
    endpoint?: string
    headers?: Readonly<Record<string, string>>
    key?: string
    model?: string
    models?: readonly string[]
    /** A folder of the person's it is, rather than one Tade makes: left as it is. */
    folder?: string
    /** Whose it is (`account-cards.ts`'s `PROVIDERS`); Claude's where left out. */
    provider?: string
    /** Who asked, and their words, as the `config_changed` line says it: the orchestrator, on a line of theirs. */
    by?: { by: string; said: string }
  }): Promise<string | null> {
    const name = req.name.trim().toLowerCase()
    const parsed = AccountName.safeParse(name)
    if (!parsed.success) {
      throw new Error(`"${req.name}" cannot name an account: ${parsed.error.issues[0]?.message}`)
    }
    if (this.config.accounts[name]) throw new Error(`there is already an account called ${name}`)
    const own = this.adapterFor(req.harness)
    if (!own.capabilities.accounts) {
      throw new Error(`${req.harness} ${own.capabilities.why.accounts ?? 'has one account'}`)
    }
    if (ownSignInName(this.config, req.harness) === name) {
      throw new Error(
        `${name} is what ${req.harness}'s own sign-in is called: give this one another name, or have an account take that one over in a folder you have, with \`tade accounts move-own <folder>\``,
      )
    }
    const kind = req.kind ?? (req.endpoint === undefined ? 'subscription' : ENDPOINT)
    if (kind !== ENDPOINT && (req.endpoint ?? req.headers ?? req.model ?? req.models))
      throw new Error('only a custom endpoint has an address, headers or models of its own')
    const provider = req.provider?.trim().toLowerCase() || undefined
    const offered = provider === undefined ? null : PROVIDERS.find((one) => one.id === provider)
    if (provider !== undefined && !offered)
      throw new Error(
        `${provider} is not a provider an account can be of: ${PROVIDERS.map((one) => one.id).join(', ')}`,
      )
    if (offered && (kind === ENDPOINT || !offered.pays.includes(kind)))
      throw new Error(
        `a ${offered.title} account is paid for with ${offered.pays.map((one) => (one === 'api-key' ? 'an API key' : 'a plan')).join(' or ')}`,
      )
    // Claude's is what an account is where it says none, so it is not written.
    const whose = provider === undefined || provider === 'anthropic' ? undefined : provider
    const folder = req.folder?.trim() || undefined
    if (folder && whose)
      throw new Error('only a Claude plan has a folder: a key account keeps nothing on disk')
    // Its settings are its folder's own: nothing is shared into one of the person's.
    const share = folder || kind === ENDPOINT ? false : (req.share ?? true)
    const headers = Object.entries(req.headers ?? {})
    if (folder) {
      const refused = folderRefused(this.config, this.home, name, folder)
      if (refused) throw new Error(refused)
    }
    const before = this.config
    await this.writeConfigs(
      [
        {
          key: `accounts.${name}`,
          value: {
            harness: req.harness,
            kind,
            share,
            ...(whose ? { provider: whose } : {}),
            ...(folder ? { folder } : {}),
            ...(req.endpoint === undefined ? {} : { endpoint: endpointAt(req.endpoint) }),
            ...(headers.length > 0 ? { headers: Object.fromEntries(headers) } : {}),
            ...(kind === ENDPOINT && req.key?.trim() ? { key: req.key.trim() } : {}),
            ...(req.model?.trim() ? { model: req.model.trim() } : {}),
            ...(req.models && req.models.length > 0 ? { models: [...req.models] } : {}),
          },
        },
        ...firstChoices(before, kind),
      ],
      req.by,
    )
    await this.adapterFor(req.harness, name).prepareAccount(share)
    await this.log.append({
      type: 'state_change',
      detail: { account: name, harness: req.harness, kind, added: true, by: req.by?.by ?? 'you' },
    })
    this.askLater(req.harness, name)
    return firstChoices(before, kind).length > 0 ? FIRST_CHOSEN : null
  }

  /**
   * Take an account away: signed out, its folder removed, its name gone —
   * and nothing left pointing at it. A folder of the person's own stays, signed in.
   * `agentsTo`: the account its agents, working and saved, go on as. Refused while an agent runs as it.
   *
   * A second removal while one runs joins it rather than starting another:
   * signing out and deleting the folder take seconds, so a second press — from
   * the window, the away view or `tade accounts remove` — arrived while the
   * first was still working, passed every check and wrote `removed` twice.
   */
  removeAccount(name: string, by?: Asked, agentsTo?: string): Promise<void> {
    const running = this.removingAccounts.get(name)
    if (running) return running
    const removal = this.removeAccountOnce(name, by, agentsTo).finally(() => {
      this.removingAccounts.delete(name)
    })
    this.removingAccounts.set(name, removal)
    return removal
  }

  private async removeAccountOnce(name: string, by?: Asked, agentsTo?: string): Promise<void> {
    const account = this.config.accounts[name]
    if (!account) throw new Error(`no account called ${name}`)
    // The orchestrator is in another process, with its conversation in this
    // account's folder: moved first, so nothing is taken from under it.
    const company = companyOfAccount(this.config, name)
    if (company !== null && this.config.groups[company]?.orchestrator?.account === name)
      throw new Error(
        `${groupTitle(this.config, company)}'s orchestrator runs as ${name}: choose another account for it first, with \`tade companies orchestrator ${company} <account>\``,
      )
    if (orchestratorAccount(this.config) === name) {
      throw new Error(
        `the orchestrator runs as ${name}: move it to another account first, in Settings › Orchestrator`,
      )
    }
    const links = linkedProjects(this.config, name)
    if (links.length > 0)
      throw new Error(
        `${links.join(', ')} ${links.length === 1 ? 'is' : 'are'} linked to ${name}: take that away first, with \`tade links remove ${links[0]} ${name}\``,
      )
    const left = leftOnOwn(this.config, withoutAccount(this.config, name))
    if (left) throw new Error(left)
    if (agentsTo) await agentsAway(this.folders(), name, agentsTo)
    const busy = this.runsOn(this.adapterFor(account.harness, name))
    if (busy.length > 0) {
      throw new Error(
        `${busy.map((run) => run.task).join(', ')} ${busy.length === 1 ? 'runs' : 'run'} as ${name}: stop ${busy.length === 1 ? 'it' : 'them'} first`,
      )
    }
    await forgetFolder(this.folders(), name)
    if (this.config.workers.accounts[account.harness] === name) {
      await this.writeConfig(`workers.accounts.${account.harness}`, undefined)
    }
    // And every project and group that named it: each goes back to the answer under its own.
    for (const project of Object.keys(this.config.projects)) {
      if (ownAnswers(this.config, project).accounts?.[account.harness] === name)
        await this.writeConfig(`projects.${project}.accounts.${account.harness}`, undefined)
    }
    for (const [group, said] of Object.entries(this.config.groups)) {
      if (said.accounts?.[account.harness] === name)
        await this.writeConfig(`groups.${group}.accounts.${account.harness}`, undefined)
    }
    // And every task size that named it: each goes back to the harness's account row.
    for (const [size, entry] of Object.entries(this.config.workers.sizes)) {
      if (entry?.account === name)
        await this.writeConfig(`workers.sizes.${size}.account`, undefined)
    }
    for (const { key, value } of listsWithout(this.config, name))
      await this.writeConfig(key, value === undefined ? undefined : [...value])
    await this.writeConfig(`accounts.${name}`, undefined, false, by)
    delete this.adapters[adapterKey(account.harness, name)]
    this.accountDirs.delete(adapterKey(account.harness, name))
    this.listers.delete(adapterKey(account.harness, name))
    await rm(accountModelsFile(this.home, name), { force: true })
    await this.log.append({
      type: 'state_change',
      detail: { account: name, harness: account.harness, removed: true, by: by?.by ?? 'you' },
    })
  }

  /**
   * Change what is said of a custom endpoint: where it is, its headers, its key and its models,
   * each left as it is where `said` leaves it out and taken away where it is null. What it did, in
   * words, and never a value of any.
   */
  async setEndpoint(
    name: string,
    said: {
      endpoint?: string | undefined
      headers?: Readonly<Record<string, string>> | null | undefined
      key?: string | null | undefined
      model?: string | null | undefined
      models?: readonly string[] | null | undefined
    },
    asked?: Asked,
  ): Promise<string> {
    const was = this.config.accounts[name]
    if (was?.kind !== ENDPOINT) throw new Error(`${name} is not a custom endpoint`)
    const writes: KeptWrite[] = []
    const { endpoint, headers, key, model, models } = said
    const at = (one: string) => `accounts.${name}.${one}`
    if (endpoint !== undefined) writes.push({ key: at('endpoint'), value: endpointAt(endpoint) })
    if (headers !== undefined)
      writes.push({
        key: at('headers'),
        value: headers && Object.keys(headers).length > 0 ? { ...headers } : undefined,
        secret: true,
      })
    if (key !== undefined)
      writes.push({ key: accountKey(name), value: key?.trim() || undefined, secret: true })
    if (model !== undefined) writes.push({ key: at('model'), value: model?.trim() || undefined })
    if (models !== undefined)
      writes.push({
        key: at('models'),
        value: models && models.length > 0 ? [...models] : undefined,
      })
    if (writes.length === 0) throw new Error(`say what of ${name} to change`)
    await this.writeConfigs(writes, asked)
    // Another address, or other ones it lets in, may have other models.
    await rm(accountModelsFile(this.home, name), { force: true })
    this.askLater(was.harness, name)
    const links = linkedProjects(this.config, name)
    const moved = endpoint !== undefined && endpointAt(endpoint) !== endpointAt(was.endpoint ?? '')
    return [
      `${name} is ${endpointAt(this.config.accounts[name]?.endpoint ?? '')}, and what runs as it is sent there from its next request.`,
      ...(moved && links.length > 0
        ? [
            `${links.join(', ')} ${links.length === 1 ? 'was' : 'were'} linked to where it was before, and ${links.length === 1 ? 'runs' : 'run'} on it again once that is confirmed: \`tade links add ${links[0]} ${name}\`.`,
          ]
        : []),
    ].join(' ')
  }

  /**
   * Which account an orchestrator runs as, and the ones it goes on as while that one's plan is
   * full (`orchestratorOn`); null for none. Refused where one may not hear what it hears.
   */
  async orchestratorRunsAs(said: {
    account?: string | undefined
    whenFull?: readonly string[] | null | undefined
    /** A company's, by its group. Its own account is a link change (`runs-on`), asked first. */
    company?: string | undefined
  }): Promise<string> {
    const id = said.company ?? TADE
    if (id !== TADE && !orchestratorsOf(this.config).includes(id))
      throw new Error(`${id} has no orchestrator of its own here`)
    if (id !== TADE && said.account !== undefined)
      throw new Error(
        `choose ${id}'s account with \`tade companies orchestrator ${id} ${said.account}\``,
      )
    const named = (name: string) => {
      const account = signInChosen(this.config, 'durable', name.trim())
      if (account !== null && !this.config.accounts[account])
        throw new Error(`no account called ${name}`)
      const why = nextRefused(this.config, id, account)
      if (why)
        throw new Error(
          `${orchestratorName(this.config, id)} cannot run as ${accountSaid(this.config, account)}: ${why}`,
        )
      return account ?? OWN_SIGN_IN
    }
    const writes: KeptWrite[] = []
    if (said.account !== undefined)
      writes.push({ key: 'orchestrator.account', value: named(said.account) })
    if (said.whenFull !== undefined)
      writes.push({
        key: orchestratorAt(id, 'when_full'),
        value: said.whenFull && said.whenFull.length > 0 ? said.whenFull.map(named) : undefined,
      })
    if (writes.length === 0)
      throw new Error('say the account, or the ones for when its plan is full')
    await this.writeConfigs(writes)
    const now = orchestratorUnsaid(this.config, id)
    const next = orchestratorNext(this.config, id).map((one) => accountSaid(this.config, one))
    const own = orchestratorSettings(this.config, id).account ?? null
    return [
      now ??
        `${orchestratorName(this.config, id)} runs as ${accountSaid(this.config, signInChosen(this.config, 'durable', own))}.`,
      next.length > 0
        ? `While that plan is full it goes on as ${next.join(', then ')}.`
        : 'It stays there when that plan is full.',
    ].join(' ')
  }

  /** Give an account a folder the person has, or with null the one Tade makes (`setFolder`). */
  async setAccountFolder(name: string, folder: string | null, asked?: Asked): Promise<string> {
    const said = await setFolder(this.folders(), name, folder, asked)
    this.listers.clear()
    // Another folder is another account, whose list the old one's never was.
    await rm(accountModelsFile(this.home, name), { force: true })
    this.askLater(this.config.accounts[name]?.harness ?? 'durable', name)
    return said
  }

  /**
   * Give an added account another name, everywhere the config names it, in one
   * validated write (`renamedConfig`), or not at all. A folder Tade made under
   * its home keeps its path, pinned as the account's `folder`, so whatever runs
   * there goes on where it is: running agents are left as they are, and a
   * saved agent's record names the new account. The journal is never
   * rewritten: an `account_renamed` line says what the old name now means.
   */
  async renameAccount(from: string, to: string, asked?: Asked): Promise<string> {
    const account = this.config.accounts[from]
    if (!account) throw new Error(`there is no account called ${from}`)
    const name = to.trim().toLowerCase()
    const writes = renamedConfig(this.config, from, name)
    // A folder Tade made is where it is, under the old name: kept, and pinned.
    const made = account.folder === undefined && account.kind === 'subscription'
    const dir = accountDir(this.home, from, account)
    const pinned = made && existsSync(dir)
    const moved = writes.map((one) =>
      one.key === `accounts.${name}` && pinned
        ? { ...one, value: { ...(one.value as object), folder: dir } }
        : one,
    )
    await this.writeConfigs(
      moved.map((one) => ({ key: one.key, value: one.value as KeptWrite['value'] })),
      asked,
    )
    await this.log.append({
      type: 'account_renamed',
      detail: { from, to: name, by: asked?.by ?? 'you' },
    })
    this.renames.push({ from, to: name })
    this.renamed = renamesFrom(this.renameLines())
    // Saved agents go back to it under its new name.
    for (const lane of this.registry.list())
      if (lane.account === from) await this.registry.setAccount(lane.id as LaneId, name)
    // Its list of models is its own, under its new name.
    await rename(accountModelsFile(this.home, from), accountModelsFile(this.home, name)).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      },
    )
    this.listers.clear()
    this.foldSwaps()
    return pinned
      ? `${from} is called ${name} now; it stays in ${dir}, where it was.`
      : `${from} is called ${name} now.`
  }

  /** The renames written so far, as lines a fold reads (`renamesFrom`). */
  private renameLines(): TadeEvent[] {
    return this.renames.map(
      (one, at) =>
        ({ seq: at, ts: '', type: 'account_renamed', detail: one }) as unknown as TadeEvent,
    )
  }

  /** What an account a journal line names is called now. */
  accountNow(name: string | null): string | null {
    return this.renamed(name)
  }

  /** The own sign-in's label moved to an account in a folder the person has (`moveOwn`). */
  moveOwnSignIn(
    req: { folder: string; name?: string | null | undefined },
    asked?: Asked,
  ): Promise<string> {
    return moveOwn(this.folders(), req, asked)
  }

  /** The own sign-in on or off as an account (`setOwnSignIn`). */
  useOwnSignIn(
    on: boolean,
    opts: { agentsTo?: string | undefined; asked?: Asked | undefined } = {},
  ): Promise<string> {
    return setOwnSignIn(this.folders(), on, opts)
  }

  /** What linking an account to a project, or marking one, would mean and stop. Saves nothing. */
  linkingSays(change: LinkChange): Promise<string> {
    return linkingSays(this.linking(), change)
  }

  /** What a project's agents are given here and what they are not (`given.ts`). */
  async givenSays(project: string): Promise<string> {
    const reached = await this.log.read({ types: ['folder_reached'] })
    return givenSays({ ...this.toGive(), reached }, project)
  }

  private toGive(config = this.config): ToGive {
    return {
      config,
      env: process.env,
      connections: this.extensions?.connections?.() ?? null,
      read: this.extensions?.connectionsRead?.() ?? [],
      notes: this.memory.all(),
    }
  }

  /** Say to the person where a linked project's agent is told of another project (`namesSaid`). */
  private async sayNames(task: string, told: readonly Told[]): Promise<void> {
    const said = namesSaid(this.config, task, told)
    if (!said || this.namesTold.has(said)) return
    this.namesTold.add(said)
    await this.log.append({ type: 'warning', task, detail: { message: said, theirs: true } })
  }

  /** Do it, where `seen` is still what `linkingSays` says of it (`linking.ts`). */
  link(change: LinkChange, seen: string, asked?: Asked): Promise<string> {
    return linkNow(this.linking(), change, seen, asked)
  }

  /** Whose own sign-in a configured model runs on, where that is no account here; null where it is. */
  private elsewhere(
    harness: string,
    account: string | null,
    provider: string | undefined,
    model: string | undefined,
  ): Carrier {
    // A bare name is one the harness finds among its accounts' models: Claude's.
    if (!model || !(provider || model.includes('/'))) return null
    const on = { id: model, ...(provider ? { provider } : {}) }
    return this.adapterFor(harness, account).carriedElsewhere?.(on) ?? null
  }

  private linking(): LinkHost {
    return {
      config: this.config,
      working: async () => (this.boxed ? [] : (await this.workingAgents()).lanes),
      sender: (task) => this.senderOf(task),
      carrier: (lane) => this.carrierOf(lane),
      model: async (lane) => (await this.lastModelOf(lane.task, lane.harness ?? 'durable'))?.id,
      lacks: async (account, said, thinking) => {
        const adapter = this.adapterFor('durable', account)
        const as = rowModel(said, carriedOn(this.config, account))
        const found = await adapter.settleModel?.(as)
        // Never read is not the same as not there: it is asked again as work starts.
        if (found?.ok === false) return found.gone ? found.reason : null
        const model = found?.model ?? as
        const elsewhere = adapter.carriedElsewhere?.(model)
        if (elsewhere)
          return `${said} runs on ${accountSaid(this.config, elsewhere)}, which cannot be linked yet`
        const levels = (await adapter.models()).find((one) =>
          one.id.endsWith(model.id),
        )?.thinkingLevels
        return thinking && levels && !levels.includes(thinking)
          ? `${model.id} thinks at ${levels.join(', ')}, not ${thinking}`
          : null
      },
      carriers: (project, account) => {
        const found = new Map<string, Carrier>()
        for (const role of ROUTE_ROLES)
          for (const size of [undefined, ...TASK_SIZES]) {
            const { harness, provider, model } = resolveRoute(this.config, {
              ...(project ? { project } : {}),
              role,
              ...(size ? { size } : {}),
            })
            const one = this.elsewhere(harness, account, provider, model) ?? account
            found.set(JSON.stringify(one), one)
          }
        return [...found.values()]
      },
      thinks: (id) => {
        const { harness, provider, model } = orchestratorSettings(this.config, id)
        const account = this.orchestratorSignIn(id)
        return this.elsewhere(harness, account, provider, model) ?? account
      },
      held: (after, project) => heldBack(this.toGive(after), project),
      missing: (what, name) => missingHere(this.toGive(), what, name),
      reads: (name) => this.toGive().read?.includes(name) === true,
      signedIn: (account) => this.adapterFor('durable', account).account(),
      write: (writes, asked) => this.writeConfigs(writes, asked),
      note: async (detail) => {
        await this.log.append({ type: 'state_change', detail })
      },
    }
  }

  /** The runs an adapter answers, by the supervisor. */
  private runsOn(adapter: WorkerAdapter): WorkerHandle[] {
    return this.workers.list().filter((run) => this.workers.adapterOf(run.run) === adapter)
  }

  /** What the acts on folders and the own sign-in need of this (`own-folders.ts`). */
  private folders(): FolderHost {
    const config = () => this.config
    return {
      home: this.home,
      get config() {
        return config()
      },
      asking: (as, name) => {
        const made = this.harnesses[as.accounts[name]?.harness ?? 'durable']?.({
          ...this.harnessOptions,
          account: harnessAccount(as, this.home, name),
        })
        if (!made) throw new Error(`no harness runs ${name}`)
        return made
      },
      lanes: () => this.registry.list(),
      working: async () => (this.boxed ? [] : (await this.workingAgents()).lanes),
      sender: (task) => this.senderOf(task),
      idle: (lane) =>
        this.workers.turnOf(lane.id) === 'idle' && (this.backgroundOf(lane.id)?.length ?? 0) === 0,
      stop: (task) => this.stopAgent(task),
      again: async (lane) => {
        const now = this.registry.get(lane.id as LaneId) ?? lane
        if (isChatLane(now.id) || topicOfAgent(now.id) !== null) await reopenChat(this, now)
        else await this.reopenAgent({ task: now.task as TaskId, cwd: now.spec.cwd, back: true })
      },
      setLaneAccount: (lane, name) => this.registry.setAccount(lane.id as LaneId, name),
      write: (writes, asked) => this.writeConfigs(writes, asked),
      note: async (detail) => {
        this.keepFolders([await this.log.append({ type: 'state_change', detail })])
      },
    }
  }

  /**
   * Which account a harness's new agents run as: `null` for its own sign-in.
   * With a project, that project's own answer, remembered over the machine's;
   * `undefined` there gives the question back to the machine. An agent
   * already working stays on the account it started as.
   */
  async useAccount(
    harness: string,
    name: string | null | undefined,
    project?: string,
  ): Promise<void> {
    // The own sign-in by its name is written as the own sign-in, so naming it
    // again later leaves nothing pointing at a name that has gone.
    if (name) name = signInChosen(this.config, harness, name)
    if (name && this.config.accounts[name]?.harness !== harness) {
      throw new Error(`${name} is not a ${harness} account`)
    }
    const owner = name === undefined ? null : companyOfAccount(this.config, name)
    const linked = project !== undefined && linkedTo(this.config, project).includes(name ?? null)
    if (owner !== null && !linked && owner !== companyOf(this.config, project ?? null))
      throw new Error(
        `${name ?? 'your own sign-in'} is ${groupTitle(this.config, owner)}'s, and only ${groupTitle(this.config, owner)}'s projects and those linked to it run on it`,
      )
    if (project === undefined) {
      await this.writeConfig(
        `workers.accounts.${harness}`,
        name === undefined ? undefined : accountWritten(this.config, name),
      )
    } else {
      if (!this.config.projects[project]) throw new Error(`no project called ${project}`)
      if (name !== undefined && hasLinks(this.config, project)) {
        const why = sendRefused(this.config, { projects: [project], agentOf: project }, name)
        if (why) throw new Error(why)
        throw new Error(
          `${project} has links, and its new agents start on the first that can run: put this one first with \`tade links add ${project} ${name ?? OWN_SIGN_IN} --first\``,
        )
      }
      const said = name === undefined ? undefined : (name ?? OWN_SIGN_IN)
      await this.writeConfig(`projects.${project}.accounts.${harness}`, said)
    }
    await this.log.append({
      type: 'state_change',
      detail: {
        harness,
        account:
          name ?? (project !== undefined && name === undefined ? 'as the machine' : 'default'),
        forNewAgents: true,
        ...(project === undefined ? {} : { project }),
        by: 'you',
      },
    })
  }

  /**
   * Call a harness's own sign-in something (`workers.default_names`), or
   * nothing again with `null`. A label: it signs in where it always did, and
   * the name works wherever an account is chosen. Refused for a name an added
   * account of that harness already has, in the schema's words.
   */
  async nameOwnSignIn(harness: string, name: string | null): Promise<string | null> {
    if (!HARNESS_ADAPTERS[harness]) {
      throw new Error(
        `no harness called ${harness}: there are ${Object.keys(HARNESS_ADAPTERS).join(', ')}`,
      )
    }
    const named = name?.trim().toLowerCase() || null
    if (named !== null) {
      const parsed = AccountName.safeParse(named)
      if (!parsed.success) {
        throw new Error(`"${name}" cannot name a sign-in: ${parsed.error.issues[0]?.message}`)
      }
    }
    await this.writeConfig(`workers.default_names.${harness}`, named ?? undefined)
    return named
  }

  /**
   * Run one task's agent as another account — the one to move to when an
   * account has run out of its plan. Its conversation goes with it, where the
   * harness can carry it, so it goes on rather than starting over; a running
   * agent is started again there.
   */
  async setAgentAccount(req: {
    task: string
    worktree: string
    account: string | null
    /** Who moved it: the person (or the orchestrator on their words), or `workers.swap`. */
    by?: 'you' | 'swap'
  }): Promise<{
    account: string | null
    restarted: boolean
    carried: boolean
    /** What its own sign-in is called, where it went back to one somebody named. */
    ownName: string | null
  }> {
    return this.withAgentRoute(req.task, () => this.setAgentAccountNow(req))
  }

  private async setAgentAccountNow(
    req: Parameters<Workbench['setAgentAccount']>[0],
  ): ReturnType<Workbench['setAgentAccount']> {
    const harness = await this.harnessOf(req.task)
    req = { ...req, account: signInChosen(this.config, harness, req.account) }
    if (req.account && !isAccountOf(this.config, req.account, harness)) {
      throw new Error(`${req.account} is not a ${harness} account`)
    }
    const current = await this.accountOf(req.task, harness, req.worktree)
    // From wherever it is kept: the account last chosen may be one it never reached.
    const kept = await this.keptOn(req.task, req.worktree, harness, current)
    const from = this.adapterFor(harness, kept ? kept.account : current)
    const to = this.adapterFor(harness, req.account ?? undefined)
    // Asked before it is stopped: one that could not start there goes on where it is.
    const on = await this.lastModelOf(req.task, harness)
    await this.accountReady(req.task, req.account ?? undefined, to, on)
    const has = on && from !== to ? await to.settleModel?.(on) : undefined
    if (has && !has.ok)
      throw new ModelNotThere(
        `${req.task} stays where it is: ${has.reason}. Switch its model first`,
      )
    // Its conversation goes along, and with it whatever it could be told where it was.
    const stays =
      kept && moveRefused(this.config, this.senderOf(req.task), kept.account ?? null, req.account)
    if (stays) throw new Error(`${req.task} stays where it is. ${stays}`)
    const unlinked = await this.modelNotLinked(req.task, harness, req.account ?? undefined)
    if (kept && unlinked) throw new ModelNotThere(`${req.task} stays where it is: ${unlinked}`)
    const lane = `${req.task}/agent` as LaneId
    const running = this.registry.get(lane)?.alive === true
    if (running && !kept)
      await this.linkFor(
        { task: req.task as TaskId, cwd: req.worktree, account: req.account ?? OWN_SIGN_IN },
        harness,
      )
    if (running) await this.stopAgent(req.task)
    const carried =
      kept && from !== to
        ? await from.carryConversation(req.task as TaskId, req.worktree, to).catch(() => false)
        : false
    // Its own sign-in said as such, so a project or a machine that runs new
    // agents as another account does not take this one back there.
    await setTaskAccount(this.home, req.task, req.account ?? OWN_SIGN_IN)
    if (running) {
      await this.startAgent({
        task: req.task as TaskId,
        cwd: req.worktree,
        prompt: '',
        ...(req.account ? { account: req.account } : {}),
      })
    }
    await this.log.append({
      type: 'state_change',
      task: req.task,
      detail: { account: req.account ?? 'default', carried, by: req.by ?? 'you' },
    })
    return {
      account: req.account,
      restarted: running,
      carried,
      ownName: req.account === null ? ownSignInLabel(this.config, harness) : null,
    }
  }

  /**
   * What to run, in a terminal you can see, to sign an account in: the
   * harness's own sign-in, so what you give it goes where it keeps it. `here`
   * says whether a browser opened here is one the person can see — not one
   * driven from their phone — and is this process's own answer by default.
   */
  signInFor(harness: string, name: string | null, here?: SignInHere): SignIn {
    this.ownOnOrThrow(name)
    const spec = this.adapterFor(harness, name ?? undefined).signIn(here)
    if (!spec)
      throw new Error(`${name ?? harness} has nothing to sign in to: it is paid for with a key`)
    return spec
  }

  /** Refuses signing the own sign-in in or out while it is turned off: it is no account here. */
  private ownOnOrThrow(name: string | null): void {
    if (name === null && !ownSignInOn(this.config))
      throw new Error('your own sign-in is turned off here: name an account, or turn it back on')
  }

  async signOut(harness: string, name: string | null): Promise<void> {
    this.ownOnOrThrow(name)
    await this.adapterFor(harness, name ?? undefined).signOut()
    await this.log.append({
      type: 'state_change',
      detail: { harness, account: name ?? 'default', signedOut: true, by: 'you' },
    })
  }

  /**
   * Write an API-key account's key into the config, and say where it went.
   *
   * The harness is still handed a command that prints it rather than the key
   * itself — a key in a launch line is a key in the process table — but the
   * key is here, in plain sight, next to the account it belongs to. Taking
   * the account away takes it with it: it is one of the account's own fields.
   */
  async saveAccountKey(name: string, key: string): Promise<string> {
    if (!['api-key', ENDPOINT].includes(this.config.accounts[name]?.kind ?? '')) {
      throw new Error(`${name} is not an account that has an API key`)
    }
    await this.writeConfig(accountKey(name), key.trim() === '' ? undefined : key.trim(), true)
    // Another key may have other models.
    await rm(accountModelsFile(this.home, name), { force: true })
    this.askLater(this.config.accounts[name]?.harness ?? 'durable', name)
    return 'config.yaml'
  }

  /**
   * Write one setting from the Accounts page, read the config back so what was
   * written is what runs, and write it down as `config_changed` (`config-kept.ts`).
   */
  private async writeConfig(
    key: string,
    value: KeptWrite['value'],
    secret = false,
    asked?: Asked,
  ): Promise<void> {
    await this.writeConfigs([{ key, value, secret }], asked)
  }

  /** `writeConfig` for several keys at once: all of them, or none where the config would not load. */
  private async writeConfigs(writes: readonly KeptWrite[], asked?: Asked): Promise<void> {
    const kept = keptIn(this.home, writes, asked?.by ?? 'window')
    this.config = kept.config
    const changes = asked ? kept.changes.map((one) => ({ ...one, said: asked.said })) : kept.changes
    await recordKept(changes, (line) => this.log.append(line))
  }

  /**
   * What a task's agent may spend in its whole life, where a box holds it to
   * that (`box-budget.ts`); null where nothing here holds an agent to a budget.
   */
  budgetOf(task: string): Promise<number | null> {
    return budgetOf(this.home, this.boxed, task)
  }

  /**
   * A person's "+$10" (design §12.4): a task's budget raised by `by` dollars,
   * handed to its running agent's box and kept in its task file. Throws why not.
   */
  raiseBudget(task: string, by: number): Promise<{ budgetUsd: number; running: boolean }> {
    return raiseBudget(this.home, this.boxed, task, by)
  }

  /**
   * What a running agent was steered and has not read yet, read now: its turn
   * stopped and those words said, as `steerAgent`'s `now` would have —
   * ctrl+enter on an empty box. Nothing waiting, nothing happens. Never typed
   * at a lane: there are no words to type.
   */
  async hurryAgent(task: string): Promise<void> {
    if (this.boxed) {
      if (!this.boxed.hurry) throw new Error(`hurrying ${task}'s agent in its box ${NOT_FROM_HERE}`)
      return this.boxed.hurry(task)
    }
    const lane = `${task}/agent` as LaneId
    if (!this.registry.get(lane)?.alive) throw new Error(`no agent running on ${task}`)
    await this.workers.hurry(lane as RunId)
  }

  /**
   * A running agent's turn ended once every tool call it is in has ended,
   * never by stopping one: its conversation and files stay as they are, and the
   * next thing it is told carries on from there (`overrun.ts`).
   */
  async pauseAgent(task: string): Promise<void> {
    if (this.boxed) {
      if (!this.boxed.pause) throw new Error(`pausing ${task}'s agent in its box ${NOT_FROM_HERE}`)
      return this.boxed.pause(task)
    }
    const lane = `${task}/agent` as LaneId
    if (!this.registry.get(lane)?.alive) throw new Error(`no agent running on ${task}`)
    await this.workers.pause(lane as RunId)
  }

  /**
   * Say something to a running agent without stopping it.
   *
   * Over the channel when there is one, which delivers it as a message into
   * the turn. Failing that — an agent adopted from a window that has since
   * closed, whose extension has nowhere to reconnect yet — type it at the
   * terminal, which is what you would do yourself.
   *
   * `now`: read now rather than at the turn's next boundary — its turn is
   * stopped and the words start the next one, where its harness can do that.
   *
   * `skill`: the one the message calls (`agentSkills`), which goes with it.
   *
   * `by`: whose words they are, where they are the person's own: written on the line
   * (`message_sent`), which is how "mark it done" is known to be theirs (`theirDone`). Left out
   * for everything Tade, the orchestrator, a guest or a command line says.
   *
   * Hands back the call a plain steer waits behind, where its agent is in one that has run a
   * while (`WorkerSupervisor.steer`): read when it ends, which the sender is told. Null otherwise.
   */
  async steerAgent(
    task: string,
    message: string,
    opts: {
      now?: boolean
      skill?: SkillSaid
      images?: readonly WorkerImage[]
      by?: Asker
    } = {},
  ): Promise<SteerWaits | null> {
    if (this.boxed) {
      if (opts.skill) throw new WorkerRefusedError(SKILLS_IN_BOX)
      // Its box is on another machine: a picture kept here is not where its agent could open it.
      if (opts.images?.length) throw new WorkerRefusedError(PICTURES_IN_BOX)
      // Through the node holding its box, whose supervision says it into its turn.
      if (!this.boxed.steer) throw new Error(`steering ${task}'s agent in its box ${NOT_FROM_HERE}`)
      await this.boxed.steer(task, message, opts.now ? { now: true } : {})
      return null
    }
    const lane = `${task}/agent` as LaneId
    if (!this.registry.get(lane)?.alive) throw new Error(`no agent running on ${task}`)
    await this.sayNames(task, [{ what: 'a message', text: message }])
    try {
      return await this.workers.steer(lane as RunId, message, opts)
    } catch (err) {
      // Words its harness would not type are not typed past it either, nor a whole skill, nor
      // pictures: typed, the words would go and what they are about would not.
      if (err instanceof WorkerRefusedError || opts.skill || opts.images?.length) throw err
      const why = await this.whyNotTyped(task, lane)
      if (why !== null) throw new WorkerRefusedError(`nothing was typed: ${why}`)
      // Past the adapter, which says which of its commands a steer may run, so
      // as words whatever they begin with (`steeredWords`): a command nobody
      // can vouch for is never run by typing it.
      const words = withSkill(steeredWords(message, { commands: [] }))
      // Tade's words, typed: never to be taken for the person's (`saidByTade`).
      this.workers.told(lane as RunId, words)
      // The newline is the send: without it the words sit in pi's input box.
      await this.registry.write(lane, Buffer.from(`${words}\n`, 'utf8'))
      await this.workers.sent(lane as RunId, 'typed', words, task as TaskId, undefined, opts.by)
      return null
    }
  }

  /**
   * A task's checkout moved under its agent: said now to one in a turn, and held for any other
   * until it is next told something (`WorkerSupervisor.checkoutMoved`) — a stopped one too, whose
   * conversation is brought back. One that never had an agent reads the tree as it is then.
   */
  async checkoutMoved(task: string, move: HeadMove): Promise<'told' | 'later'> {
    const lane = `${task}/agent` as LaneId
    if (!this.registry.get(lane)) throw new Error(`no agent has worked on ${task}`)
    return this.workers.checkoutMoved(task as TaskId, lane as RunId, move)
  }

  /** Plain steers still unread a while after they were said, each once (`WorkerSupervisor.steersUnread`). */
  steersUnread(now: number): SteerUnread[] {
    return this.workers.steersUnread(now)
  }

  /**
   * Give an agent's work a name you chose. Kept in its task, so nothing names it
   * over it; told to its session when it is running, and when it next starts
   * otherwise. Its branch keeps its name: renaming a branch is its own choice.
   */
  async renameAgent(req: {
    task: string
    worktree: string
    title: string
    /** Who asked: the keyboard, or a device from away (`byOf`). */
    by?: Asker
  }): Promise<string> {
    const title = req.title.replace(/\s+/g, ' ').trim()
    if (!title) throw new Error('what should it be called?')
    await setTitle(this.home, req.task, title, true)
    const run = `${req.task}/agent` as RunId
    // Kept in the task either way; told to a session whose harness can take it.
    if (this.registry.get(run as unknown as LaneId)?.alive && this.canQuietly(req.task, 'rename')) {
      await this.workers.name(run, title).catch(() => {})
    }
    await this.log.append({
      type: 'task_named',
      task: req.task,
      detail: { title, by: req.by ?? 'you' },
    })
    return title
  }

  bumpTask(request: BumpRequest): Promise<BumpResult> {
    const task = TaskId.parse(request.task)
    if (this.boxed) throw new Error('size changes are not supported on boxed agents')
    return this.bumps.change({ ...request, task })
  }

  private bumpLive(task: string): LiveBump | null {
    const lane = `${task}/agent` as LaneId
    const run = lane as RunId
    const record = this.registry.get(lane)
    if (
      !record?.alive ||
      this.stoppingAgents.has(task) ||
      this.boxed ||
      !this.workers.quietForRetune(run) ||
      (this.backgroundOf(run)?.length ?? 0) > 0
    )
      return null
    const start = this.workers.startOf(run)
    const handle = this.workers.list().find((one) => one.run === run)
    const vitals = this.workers.vitals(task)
    const adapter = this.workers.adapterOf(run)
    const retune = adapter.retune?.bind(adapter)
    if (start === null || !handle?.sessionId || !vitals?.model || !retune) return null
    return {
      start,
      sessionId: handle.sessionId,
      model: vitals.model,
      thinking: vitals.thinking,
      ...(vitals.retuneOperation ? { retuneOperation: vitals.retuneOperation } : {}),
      account: record.account ?? null,
      move: (change) => retune(run, change),
    }
  }

  private bumpStopReason(task: string, lines: readonly TadeEvent[]): string | null {
    if (this.stoppingAgents.has(task)) return 'the agent is being stopped'
    const begin = lines.findLast((one) => one.type === 'run_started')?.seq ?? 0
    const since = Date.now() - this.config.workers.bump.window_minutes * 60_000
    const recent = lines.filter((line) => line.seq > begin)
    const answers = new Set(
      lines.filter((one) => one.type === 'question_answered').map((one) => one.detail.id),
    )
    if (
      lines.some(
        (one) =>
          one.type === 'question_asked' && one.detail.by === 'agent' && !answers.has(one.detail.id),
      )
    ) {
      return 'the agent is waiting for an answer'
    }
    const lastTurn = recent.findLast((line) => line.type === 'turn_done')
    if (lastTurn && lastTurn.detail.status !== 'ok')
      return 'the last turn was stopped or ended in a provider or harness error'
    if (
      recent.some((line) => {
        if (
          line.type === 'person_answered' ||
          line.type === 'message_sent' ||
          line.type === 'message_delivered'
        ) {
          const said = line.detail.said ?? line.detail.words
          return typeof said === 'string' && stoppedInstruction(said)
        }
        if (Date.parse(line.ts) < since) return false
        if (
          line.type === 'permission_denied' ||
          line.type === 'harness_fault' ||
          line.type === 'failed'
        )
          return true
        const problem = line.detail.problem
        return (
          line.type === 'tool_call' &&
          (line.detail.infrastructure === true ||
            (typeof problem === 'string' &&
              (checksQueueWait(String(line.detail.tool), problem) || externalProblem(problem))))
        )
      })
    )
      return 'a stop instruction, access refusal or infrastructure problem is not evidence for changing size'
    return null
  }

  private async bumpDestination(
    task: string,
    live: LiveBump,
    from: TaskSize,
    to: TaskSize,
    undo?: SavedMove,
  ): Promise<Dest> {
    const run = `${task}/agent` as RunId
    const record = this.registry.get(run as LaneId)
    const adapter = this.workers.adapterOf(run)
    const project = task.split('/')[0] ?? ''
    const config = this.config
    const { role, source } = await this.taskRoute(task)
    const query = { project, role, source }
    if (!undo && hasLinks(config, project))
      throw new Error(
        `${project} chooses its models with links, and a running agent is not moved between them by size yet: switch its model instead`,
      )
    const current = resolveRoute(config, { ...query, size: from })
    const target = resolveRoute(config, { ...query, size: to })
    if (
      !undo &&
      (!config.workers.sizes[to]?.model ||
        answersFor(config, project).worker ||
        (source && config.workers.sources[source]))
    ) {
      throw new Error(
        `no unmasked model is configured for ${to}; check workers.sizes.${to}.model and the project or source route`,
      )
    }
    if (
      target.harness !== record?.harness ||
      accountFor(config, project, target.harness, target.account) !== live.account
    ) {
      throw new Error(
        `the ${to} size requires a different harness or sign-in; a live size change cannot move either`,
      )
    }
    const modelName = (route: typeof target) =>
      route.provider && route.model && !route.model.startsWith(`${route.provider}/`)
        ? `${route.provider}/${route.model}`
        : route.model
    // As this account has it: `opus` in a route is the newest Opus here.
    const runsAs = async (name: string | undefined) => {
      const found = name === undefined ? undefined : await adapter.settleModel?.({ id: name })
      return found?.ok && found.model?.provider ? `${found.model.provider}/${found.model.id}` : name
    }
    const expected = undo ? undefined : await runsAs(modelName(current))
    if (
      undo
        ? live.model !== undo.model ||
          live.account !== undo.account ||
          live.sessionId !== undo.sessionId ||
          (undo.thinking !== null && live.thinking !== undo.thinking)
        : expected !== live.model ||
          (current.thinking !== undefined && current.thinking !== live.thinking)
    ) {
      throw new Error(
        'the agent is not on the expected model, thinking level or conversation; its own choice stays in place',
      )
    }
    const named = undo ? undo.before : await runsAs(modelName(target))
    if (!named || named === live.model)
      throw new Error(`the ${to} size does not name a different model`)
    const models = await adapter.models()
    const model = models.find((one) => one.id === named)
    if (!model) throw new Error(`the exact model ${named} is not in the running account’s catalog`)
    const thinking = undo ? undo.beforeThinking : (target.thinking ?? live.thinking)
    if (
      thinking &&
      !(model.thinkingLevels ?? adapter.capabilities.thinkingLevels).some(
        (level) => level === thinking,
      )
    ) {
      throw new Error(`${model.id} does not support ${thinking} thinking`)
    }
    const tokens = this.workers.vitals(task)?.contextTokens
    if (
      typeof tokens === 'number' &&
      (model.contextWindow === undefined || tokens >= model.contextWindow)
    ) {
      throw new Error('the destination cannot be verified to fit this conversation’s context')
    }
    if (model.subscription !== true)
      throw new Error(
        'the destination bills by API; there is no enforced live task allowance for that move',
      )
    if (!undo && !models.some((one) => one.id === live.model && one.subscription === true)) {
      throw new Error('an undo would restore an API route without an enforced live task allowance')
    }
    const now = Date.now()
    const plan = planStandings(this.planUsage(), now).find(
      (one) => one.harness === signsInAs(adapter.id) && one.account === live.account,
    )
    if (
      !plan ||
      plan.cannotTell ||
      plan.remembered ||
      plan.reset?.length ||
      plan.at === null ||
      now - plan.at > 15 * 60_000
    ) {
      throw new Error('the destination sign-in has not reported fresh plan headroom')
    }
    // A reading from a different payer under the same harness is not headroom
    // for this destination. The host also verifies the actual provider auth.
    if (live.model.split('/')[0] !== model.provider) {
      throw new Error('the destination provider’s plan headroom could not be verified')
    }
    if (plan.windows.some((window) => window.used >= PLAN_TIGHT))
      throw new Error('the destination plan is at or near its limit')
    await guardBudget(this, task, now, true)
    if (config !== this.config)
      throw new Error('routing or budget settings changed; reconsider the size change')
    return { provider: model.provider, id: model.id.slice(model.provider.length + 1), thinking }
  }

  /**
   * Switch a running agent to another model, said the way people say it —
   * "opus 5". That agent alone: what new agents start on is the project's
   * default, a setting (`workers.routes.<route>.model`, and `.harnesses.<h>.`
   * for another harness), and choosing for one agent never writes it — a
   * default is changed where defaults are, never on the side of a switch.
   */
  async setAgentModel(task: string, said: string): Promise<{ provider: string; id: string }> {
    return this.withAgentRoute(task, () => this.setAgentModelNow(task, said))
  }

  private async withAgentRoute<T>(task: string, change: () => Promise<T>): Promise<T> {
    return aloneOn(this.bumps.lock(task), async () => {
      const state = (await readTaskFile(this.home, task))?.bump?.state
      if (state === 'pending' || state === 'undo-pending') {
        throw new Error(
          'an unacknowledged size change must be reconciled before changing the agent’s route',
        )
      }
      return change()
    })
  }

  private async setAgentModelNow(
    task: string,
    said: string,
  ): Promise<{ provider: string; id: string }> {
    const run = `${task}/agent` as RunId
    if (!this.registry.get(run as unknown as LaneId)?.alive) {
      throw new Error(`${task} has no agent running: open it first`)
    }
    const support = this.can(task, 'model')
    const adapter = this.workers.adapterOf(run)
    // Named among what its own harness offers: another harness's model is no
    // model at all to this one.
    const at = this.registry.get(run as unknown as LaneId)?.account ?? null
    const model = await this.modelSaid(task.split('/')[0] ?? '', said, adapter, at)
    const why = sendRefused(
      this.config,
      this.senderOf(task),
      adapter.carriedElsewhere?.(model) ?? at,
    )
    if (why) throw new Error(`${task} stays on the model it has. ${why}`)
    // What it switched to is journalled by the agent itself, as the model its usage is priced at.
    if (support === 'restart') await this.restartAgent(task, { model })
    else await this.workers.setModel(run, model)
    return model
  }

  /**
   * A model somebody said: among a project's links where it has any — on one
   * account alone where the agent is on it — else among what the harness offers.
   */
  private async modelSaid(
    project: string,
    said: string,
    adapter: WorkerAdapter,
    only?: string | null,
  ): Promise<{ provider: string; id: string }> {
    if (hasLinks(this.config, project))
      return linkedModelSaid(this.rowHost({ project }), project, said, only)
    const found = await adapter.resolveModel(said)
    if (!found.ok) throw new Error(found.reason)
    return { provider: found.provider, id: found.id }
  }

  /**
   * The models a task's agent could run on: its own harness's, on the account
   * it runs as — a model is reached through a sign-in, and another account's
   * catalog is not this agent's. An empty answer carries the harness's own
   * words rather than anybody else's list.
   */
  async agentModels(task: string): Promise<HarnessModels> {
    const harness = await this.harnessOf(task)
    const account = await this.accountOf(task, harness)
    const project = task.split('/')[0] ?? ''
    return hasLinks(this.config, project)
      ? linkedModels(this.rowHost({ project }), project, harness, account ?? null)
      : modelsOffered(this.adapterFor(harness, account))
  }

  /**
   * What one harness offers to run on an account — null for its own sign-in,
   * and where none is said the one its new agents use: for choosing a model
   * before there is any agent to ask, which is what Settings and the
   * orchestrator's own picker do.
   */
  async harnessModels(harness: string, account?: string | null): Promise<HarnessModels> {
    try {
      const on = account === undefined ? this.accountUsing(harness) : account
      return await modelsOffered(this.adapterFor(harness, on))
    } catch {
      return { harness, models: [], why: 'is not a harness Tade runs' }
    }
  }

  /**
   * What a harness can do, as it declares it, before any agent runs in it:
   * what a surface offering a choice for a harness nobody has started yet is
   * drawn by. Null for one Tade does not run.
   */
  capabilitiesOf(harness: string): WorkerCapabilities | null {
    try {
      return this.adapterFor(harness).capabilities
    } catch {
      return null
    }
  }

  /** A model said for a task's agent, among what its harness offers. Throws what to ask. */
  async resolveModelFor(task: string, said: string): Promise<{ provider: string; id: string }> {
    const harness = await this.harnessOf(task)
    const account = this.swappedFor(
      harness,
      await this.accountOf(task, harness),
      this.senderOf(task),
    )
    // One that has run goes on where it is; a new one may start on any of its project's links.
    const ran = this.registry.get(`${task}/agent` as LaneId) !== undefined
    const only = ran ? (account ?? null) : undefined
    return this.modelSaid(task.split('/')[0] ?? '', said, this.adapterFor(harness, account), only)
  }

  /**
   * Start a running agent again on the same conversation, with what changed:
   * how a harness that takes a model or a thinking level only at launch is
   * given one. Never in the middle of a turn, which it would cut short.
   */
  private async restartAgent(
    task: string,
    change: { model?: WorkerModel; thinking?: ThinkingLevel },
  ): Promise<void> {
    const lane = `${task}/agent` as LaneId
    const record = this.registry.get(lane)
    if (!record?.alive) throw new Error(`${task} has no agent running: open it first`)
    if (this.workers.turnOf(lane) === 'running') {
      throw new Error(
        `${task} is in the middle of a turn, and changing that means starting it again: ask once the turn ends`,
      )
    }
    await this.stopAgent(task)
    await this.startAgent({
      task: task as TaskId,
      cwd: record.spec.cwd,
      prompt: '',
      ...(record.harness ? { harness: record.harness } : {}),
      ...(record.account ? { account: record.account } : {}),
      // Said outright where links would otherwise choose again.
      ...(!record.account && hasLinks(this.config, task.split('/')[0] ?? '')
        ? { account: OWN_SIGN_IN }
        : {}),
      ...change,
    })
  }

  /**
   * How hard an agent thinks from its next turn on. That agent alone, as with
   * its model (`setAgentModel`): how hard new agents think is the project's
   * default, a setting, and choosing for one agent never writes it.
   */
  async setAgentThinking(task: string, level: string): Promise<{ level: ThinkingLevel }> {
    return this.withAgentRoute(task, () => this.setAgentThinkingNow(task, level))
  }

  private async setAgentThinkingNow(
    task: string,
    level: string,
  ): Promise<{ level: ThinkingLevel }> {
    const chosen = THINKING_LEVELS.find((one) => one === level.trim().toLowerCase())
    if (!chosen) {
      throw new Error(`${level} is not a thinking level: ${THINKING_LEVELS.join(', ')}`)
    }
    const run = `${task}/agent` as RunId
    if (!this.registry.get(run as unknown as LaneId)?.alive) {
      throw new Error(`${task} has no agent running: open it first`)
    }
    const support = this.can(task, 'thinking')
    const thinker = this.workers.adapterOf(run)
    const levels = thinker.capabilities.thinkingLevels
    if (!levels.includes(chosen)) {
      throw new Error(
        `${this.workers.adapterOf(run).id} thinks at ${levels.join(', ')}, not ${chosen}`,
      )
    }
    // What it settled on is said back by the agent: a model that cannot think that hard takes less.
    if (support === 'restart') await this.restartAgent(task, { thinking: chosen })
    else await this.workers.setThinking(run, chosen)
    return { level: chosen }
  }

  /**
   * The model someone named, among the ones they are signed in to. Throws what
   * to ask them when it is not one model: before anything is started on it.
   */
  async resolveModel(
    said: string,
    harness?: string,
    project: string | null = null,
  ): Promise<{ provider: string; id: string }> {
    const id = harness ?? resolveRoute(this.config, project ? { project } : {}).harness
    const account = this.swappedFor(id, this.accountUsing(id, project), senderAbout(project))
    return this.modelSaid(project ?? '', said, this.adapterFor(id, account))
  }

  /** The tasks in a project waiting on their review to be merged or closed (`settled`), unfinished. */
  settling(project: string): Promise<string[]> {
    return settlingIn(this.home, this.log, project, this.scope)
  }

  /** The tasks in a project that opened a review nobody has said settled yet (`reviewingFrom`). */
  async reviewing(project: string): Promise<Reviewing[]> {
    // Off the window's thread: every tool call is in it.
    const lines = await this.eventsAway({ types: [...REVIEWING_READS] })
    return reviewingFrom(lines, project, Date.now())
  }

  /** Write down that a task's review was merged or closed, once (`recordSettled`). */
  reviewSettled(task: string, review: SettledReview): Promise<boolean> {
    return recordSettled(this.log, task, review)
  }

  /** The tasks in a project waiting on CI with their wait still open (`ciWaitingIn`). */
  ciWaiting(project: string): Promise<CiWaitingTask[]> {
    return ciWaitingIn(this.log, this.home, project, Date.now(), this.scope)
  }

  /** Write down that CI on a waiting task's commit finished, once per wait (`recordCiSettled`). */
  ciSettled(task: string, ci: CiSettledReport): Promise<boolean> {
    return recordCiSettled(this.log, task, ci)
  }

  /** Whether this workbench's agents run in boxes on a server's nodes. */
  get boxes(): boolean {
    return this.boxed !== null
  }

  /** Stop an agent: the lane ends, the task and its worktree stay. */
  async stopAgent(task: string): Promise<void> {
    this.stoppingAgents.add(task)
    try {
      await this.stopAgentNow(task)
    } finally {
      this.stoppingAgents.delete(task)
    }
  }

  private async stopAgentNow(task: string): Promise<void> {
    if (this.boxed) {
      // Its work first: stopping its box takes its checkout with it.
      await this.bringBack(task)
      // Asked of the nodes whether or not it was started here: a server that
      // restarted still stops what its nodes hold.
      this.stoppingBoxes.add(task)
      try {
        await this.boxed.stop(task)
        this.inBoxes.delete(task)
      } finally {
        this.stoppingBoxes.delete(task)
      }
      return
    }
    const lane = `${task}/agent` as LaneId
    const record = this.registry.get(lane)
    if (this.workers.has(lane as RunId)) await this.workers.stop(lane as RunId).catch(() => {})
    // Not supervised by this window — one that opened after its lane ended — and perhaps still
    // its harness's: asked of that harness, which ends what it holds.
    else
      await Promise.resolve()
        .then(() => this.adapterFor(record?.harness, record?.account).stop(lane as RunId))
        .catch((err: Error) =>
          this.log.append({
            type: 'warning',
            task,
            detail: { message: `${task}'s agent could not be stopped: ${err.message}` },
          }),
        )
    await this.registry.close(lane)
  }

  /**
   * The agents working right now, by task: each harness's own answer where it holds its agents
   * itself (`held`), whatever lane is open on them, and a live lane's otherwise. An agent a lane
   * once viewed whose harness could not be asked is counted by its lane, and the harness said.
   */
  async workingAgents(): Promise<{ lanes: LaneRecord[]; warnings: string[] }> {
    const agents = this.registry.list().filter((lane) => lane.kind === 'agent')
    const warnings: string[] = []
    const held = new Map<string, Set<string> | null>()
    for (const lane of agents) {
      const key = adapterKey(lane.harness ?? '', lane.account)
      if (held.has(key)) continue
      let adapter: WorkerAdapter
      try {
        adapter = this.adapterFor(lane.harness, lane.account)
      } catch (err) {
        warnings.push(`${key} could not be asked which agents it holds: ${(err as Error).message}`)
        held.set(key, null)
        continue
      }
      if (!adapter.held) {
        held.set(key, null)
        continue
      }
      const runs = await adapter.held()
      if (runs === null) warnings.push(`${adapter.id} could not say which agents it holds`)
      held.set(key, runs === null ? null : new Set(runs))
    }
    const lanes = agents.filter((lane) => {
      const runs = held.get(adapterKey(lane.harness ?? '', lane.account))
      return runs ? runs.has(lane.id) || lane.alive : lane.alive
    })
    return { lanes, warnings }
  }

  /** The agents working right now. */
  /** The model and context an agent last reported. Null until it has said. */
  vitals(task: string): RunVitals | null {
    return this.workers.vitals(task)
  }

  runs(): WorkerHandle[] {
    // An agent in a box is supervised on its node, and is working all the same.
    return [...this.workers.list(), ...this.inBoxes.values()]
  }

  /** Whether an agent is in the middle of a turn, as it last said. */
  turnOf(run: string): 'running' | 'idle' | 'unknown' {
    const boxed = this.boxedOn(run)
    if (boxed) return boxed.turn
    return this.workers.turnOf(run)
  }

  /**
   * What an agent left running past its turn, as its harness said — for one
   * in a box, as its node last told it; undefined where it cannot say.
   */
  backgroundOf(run: string): BackgroundWork[] | undefined {
    const boxed = this.boxedOn(run)
    if (boxed) return boxed.background
    const said = this.workers.backgroundOf(run)
    const job = run.endsWith('/agent') ? this.jobOf?.(run.slice(0, -'/agent'.length)) : undefined
    return job ? [...(said ?? []), jobWork(job)] : said
  }

  /** What an agent has up in its own lane for a person, or null for nothing. */
  upInLaneOf(run: string): UpInLane | null {
    // A boxed agent's node does not say it: nothing in a box is drawn as asking you.
    if (this.boxedOn(run)) return null
    return this.workers.upInLaneOf(run)
  }

  /** A boxed agent by the run `runs()` lists it as (its lane), as its node last told it. */
  private boxedOn(run: string): BoxedDoing | null {
    if (!this.boxed) return null
    const task = [...this.inBoxes.values()].find((one) => one.run === run)?.task
    return task ? (this.boxed.doingOf?.(task) ?? null) : null
  }

  /**
   * Every task whose agent's model calls are refused for want of a credential
   * (`refusedFrom`), and its state's reason: the refusals written, then only
   * those tasks' later lines — never every `usage` line there is. None where
   * nothing here runs agents in boxes, whose way out is the only one that refuses.
   */
  async refusals(): Promise<ReadonlyMap<string, string>> {
    if (!this.boxed) return new Map()
    const refused = (await this.log.read({ types: ['egress_refused'] })).filter(
      (event) => event.task && refusalOf(event),
    )
    const tasks = [...new Set(refused.map((event) => event.task as string))]
    // The latest end of each is all the fold needs.
    const ends = await Promise.all(
      tasks.map((task) => this.log.read({ types: REFUSAL_ENDS, task, limit: 1 })),
    )
    const out = new Map<string, string>()
    for (const [task, refusal] of refusedFrom([...refused, ...ends.flat()]))
      out.set(task, refusedReason(refusal))
    return out
  }

  /** Every agent in a box this workbench started, as its node last told it: what a host agent's doings are. */
  boxedDoings(): BoxedDoing[] {
    if (!this.boxed?.doings) return []
    return this.boxed.doings().filter((one) => this.inBoxes.has(one.task))
  }

  /**
   * A way to run a line in a task's box, in its checkout, through whatever
   * holds the box (`BoxedAgents.run`): how a tool runs a project's own checks
   * for an agent in a box rather than running the box's code here. Null where
   * nothing here holds the task's box, or what holds them cannot run a line.
   */
  async inBox(task: string): Promise<Shell | null> {
    const boxed = this.boxed
    if (!boxed?.run || !boxed.workdirOf) return null
    const root = await boxed.workdirOf(task)
    if (!root) return null
    const run = boxed.run.bind(boxed)
    return {
      host: `${task}'s box`,
      root,
      // Whatever holds the box honours a line's signal (`BoxedAgents.run`).
      stops: true,
      run: (line, options) =>
        run(task, {
          line,
          ms: options.ms,
          ...(options.cwd ? { cwd: options.cwd } : {}),
          ...(options.env ? { env: options.env } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        }),
    }
  }

  /**
   * A new box's checkout readied before its agent starts: the project's setup,
   * as a new worktree's runs in its lane (`setupBefore`), run in the box as its
   * user — never here, where its install scripts would run as the server — so
   * its agent does not find a bare clone and go looking for a package manager.
   * What it said is said to the agent where it can read it; one that failed or
   * could not be run is a `warning` too, and its agent starts all the same,
   * told that ending's sentence (`endingTold`) as a worktree's is. One stopped at its deadline is said and written down
   * as a worktree's is: `cutShortTold` in what its agent is told, and a
   * `setup_cut_short` — written here, since this is where it ended and this
   * holds the home, where a worktree's lane can only leave a file for the
   * window to find (`lookAtSetups`). Null where nothing ran.
   */
  private async readyBox(
    task: string,
    setup: { command: string; ms: number; from: string },
  ): Promise<{ command: string; log: string; told?: string } | null> {
    const shell = await this.inBox(task)
    if (!shell) return null
    const began = Date.now()
    const ended = await shell.run(boxSetupLine(setup.command), { ms: setup.ms }).then(
      (ran) =>
        ran.code === 0
          ? null
          : ran.timedOut
            ? ('deadline' as const)
            : { how: 'failed' as const, said: `failed with exit ${ran.code ?? 'unknown'}` },
      (cause: Error) => ({
        how: 'unstarted' as const,
        said: `could not be run there: ${cause.message}`,
        why: cause.message,
      }),
    )
    const log = join(shell.root, BOX_SETUP_LOG)
    const deadline_s = Math.round(setup.ms / 1000)
    const at = Date.now()
    await this.boxSetupEnded(task, setup, {
      how: ended === null ? 'done' : ended === 'deadline' ? 'deadline' : ended.how,
      command: setup.command,
      deadline_s,
      ran_s: Math.round((at - began) / 1000),
      at,
      said:
        ended === null
          ? 'done'
          : ended === 'deadline'
            ? `stopped: it ran past ${deadline_s}s`
            : ended.said,
    })
    if (ended === 'deadline') {
      await this.log.append({
        type: 'setup_cut_short',
        task,
        detail: {
          command: setup.command,
          deadline_s,
          ran_s: Math.round((at - began) / 1000),
          at,
          log,
        },
      })
      return {
        command: setup.command,
        log,
        told: cutShortTold({ command: setup.command, deadline_s }, log),
      }
    }
    if (!ended) return { command: setup.command, log }
    await this.log.append({
      type: 'warning',
      task,
      detail: {
        message: `${task}'s box's setup (${setup.command}) ${ended.said}; its agent starts all the same, told ${'why' in ended ? 'why' : `to read ${log} in its box`}`,
      },
    })
    return {
      command: setup.command,
      log,
      // A run that never reached the box wrote no log: why is said instead.
      told: endingTold(
        ended.how,
        { command: setup.command, deadline_s },
        log,
        'why' in ended ? ended.why : undefined,
      ),
    }
  }

  /**
   * How a box's setup ended, written where a worktree's lane writes its own
   * (`writeSetupEnded`) and its setup named in the task's file (`nameTaskSetup`),
   * so status says it beside the task as it says a worktree's (`setupSaid`).
   * One that could not be written is a `warning`: the agent starts all the same.
   */
  private async boxSetupEnded(
    task: string,
    setup: { command: string; from: string },
    ended: SetupEnded,
  ): Promise<void> {
    try {
      await nameTaskSetup(this.home, task, {
        command: setup.command,
        from: setup.from,
        deadline_s: ended.deadline_s,
      })
      await writeSetupEnded(this.home, task, ended)
    } catch (err) {
      await this.log.append({
        type: 'warning',
        task,
        detail: {
          message: `${task}'s box's setup (${setup.command}) ${ended.said}, and that could not be written down for status: ${err instanceof Error ? err.message : String(err)}`,
        },
      })
    }
  }

  /**
   * A tool an agent in a box called, run here as a host agent's is — Tade's
   * own or an extension's, where the extensions and their keys are. Whose
   * call it is was settled where it arrived: the node holding the agent said
   * that run is on that task's lane (`Nodes.call`), which holds past a restart
   * of this Tade, as the agent does. Its text, or a throw the agent reads.
   */
  /** The window's search of what agents said and did, for an agent's `tade_search_said`. */
  useSaid(search: SaidSearch | null): void {
    this.said = search
  }

  answerAgentTool(call: ExtensionCall): Promise<string> {
    if (!this.answerTool) return Promise.reject(new Error('Tade runs no tools for agents here'))
    return this.answerTool(call)
  }

  /** Approvals waiting on a human. Empty unless approvals are switched on. */
  pendingApprovals(task?: string): PendingApproval[] {
    return this.workers.pending(task)
  }

  promptRun(run: RunId, message: string): Promise<void> {
    return this.workers.prompt(run, message)
  }

  /** Why its harness says words must not be put straight into its lane; null where they may. */
  private async whyNotTyped(task: string, lane: LaneId): Promise<string | null> {
    const kept = this.registry.get(lane)
    const harness = kept?.harness ?? (await this.harnessOf(task as TaskId))
    return (await this.adapterFor(harness, kept?.account).whyNotTyped?.(task)) ?? null
  }

  /**
   * Tell an agent whose turn the machine cut off — a laptop that slept
   * mid-reply — to carry on where it stopped. What it is told and the record
   * that it was told are `sleep.ts`'s; which agent is running as this run is
   * the only part that is here.
   */
  async continueRun(run: RunId, slept: number): Promise<void> {
    const handle = this.workers.list().find((one) => one.run === run)
    if (!handle) throw new WorkerNotFoundError(run)
    const on = {
      adapter: this.workers.adapterOf(run),
      task: handle.task,
      log: this.log,
      told: (said: RunId, words: string) => this.workers.told(said, words),
    }
    await continueAgent(run, slept, on)
  }

  async steerRun(run: RunId, message: string): Promise<void> {
    await this.workers.steer(run, message)
  }

  decideApproval(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    return this.workers.decide(run, requestId, decision)
  }

  stopRun(run: RunId): Promise<void> {
    return this.workers.stop(run)
  }

  // --- the journal

  events(filter: EventFilter = {}): Promise<TadeEvent[]> {
    return this.log.read(filter)
  }

  /** What `events` answers without blocking the window thread, where the journal can do that. */
  eventsAway(filter: EventFilter = {}): Promise<TadeEvent[]> {
    return this.log.readAway ? this.log.readAway(filter) : this.log.read(filter)
  }

  /**
   * The to-dos past these gates, off the window thread and kept until a line changes them, where
   * the journal can do that. Shared between whoever asks: only ever read.
   */
  async todosAway(
    gated: readonly (readonly [string, string])[] = [],
    now = Date.now(),
  ): Promise<readonly Todo[]> {
    if (this.log.todosAway) return this.log.todosAway(gated, now)
    const lines = await this.eventsAway({ types: [...TODO_READS] })
    return todosOf(lines, { gated, now }).items
  }

  /** What `events` answers, oldest first, a page at a time (`EventLog.pages`). */
  eventPages(filter: EventFilter = {}, size?: number): AsyncIterable<TadeEvent[]> {
    return this.log.pages(filter, size)
  }

  subscribe(handler: (event: TadeEvent) => void, filter: EventFilter = {}): Unsubscribe {
    return this.log.subscribe(handler, filter)
  }

  /**
   * Refuse to run more agents on a project than it allows — unless a person
   * asked for this start (`pastLimit`), which goes past it and answers with by
   * how much, for `run_started` to say. The queue's own starts never get here
   * past the limit: it waits for room (`readyToStart`).
   *
   * Counted the way the queue counts its room (`atOnceIn`): a finished task's
   * agent takes no slot, lane open or not — so neither does starting one again.
   * And with the starts already past this guard (`pastGuard`), which the
   * supervisor lists only once a harness has been asked about: a window bringing
   * back seven agents at once would otherwise see room seven times, say nothing
   * of going past it, and let starts through that the limit would refuse.
   */
  private async guardParallel(task: string, pastLimit: boolean): Promise<PastLimit | null> {
    const project = task.split('/')[0] ?? ''
    const limit = answersFor(this.config, project).max_parallel
    if (!limit) return null
    const finished = finishedFrom(
      afterGates(await this.log.read({ types: [...GATE_READS] }), Date.now()).events,
    )
    if (finished.has(task)) return null
    const running = atOnceIn(
      project,
      [...this.runs().map((h) => h.task as string), ...this.pastGuard],
      finished,
    )
    if (running < limit || pastLimit) {
      this.pastGuard.add(task)
      return running < limit ? null : { limit, running: running + 1 }
    }
    throw new Error(noRoomSays(project, running, limit))
  }

  /** How hard new agents in a task's project think, when a level was chosen. */
  private async thinkingFor(task: string, harness: string): Promise<ThinkingLevel | undefined> {
    const project = task.split('/')[0]
    const { role, size, source } = await this.taskRoute(task)
    return routeIn(
      resolveRoute(this.config, {
        ...(project ? { project } : {}),
        role,
        ...(size ? { size } : {}),
        ...(source ? { source } : {}),
      }),
      harness,
    ).thinking
  }

  /**
   * The model new agents in a task's project start on, as its route says.
   *
   * A provider kept beside a model spelled as another provider's is read with
   * what the harness offers (`startingModel`), because handed both pi makes up
   * a model under the provider's name and the agent starts on nothing that
   * exists. Asked only of a harness that routes (`provider` is null): one that
   * reaches its models through its own provider never reads the route's.
   */
  private async modelFor(
    task: string,
    harness: string,
    adapter: WorkerAdapter,
  ): Promise<WorkerModel | undefined> {
    const project = task.split('/')[0]
    const { role, size, source } = await this.taskRoute(task)
    const resolved = resolveRoute(this.config, {
      ...(project ? { project } : {}),
      role,
      ...(size ? { size } : {}),
      ...(source ? { source } : {}),
    })
    return modelOnRoute(resolved, harness, adapter, this.disagreeing, async (message) => {
      await this.log.append({ type: 'warning', detail: { message } })
    })
  }

  /**
   * The fallback model a task's route names, for a content-policy refusal and
   * no other failure, handed to a harness only where it declares it can move
   * (`capabilities.refusalFallback`): a route that names one for a harness
   * that declares nothing is a wish nothing reads, so it is not handed over.
   * Resolved as the route's model is (`startingModel`), because a provider
   * kept beside another provider's spelling would have the harness make a
   * model up that nobody offers. When it fires the harness says so
   * (`refusal_fallback`), and the turns after it are filed under the fallback.
   */
  private async fallbackFor(
    task: string,
    harness: string,
    adapter: WorkerAdapter,
    account?: string,
  ): Promise<WorkerModel | undefined> {
    const support = adapter.capabilities.refusalFallback
    if (!support || support === 'none') return undefined
    const project = task.split('/')[0]
    const { role, size, source } = await this.taskRoute(task)
    const resolved = resolveRoute(this.config, {
      ...(project ? { project } : {}),
      role,
      ...(size ? { size } : {}),
      ...(source ? { source } : {}),
    })
    const at = fallbackIn(resolved, harness)
    if (!at?.model) return undefined
    const offered =
      adapter.provider === null && providerInDoubt(at) ? (await modelsOffered(adapter)).models : []
    const { model } = startingModel(at, offered)
    if (this.boxed) return model
    const found = await adapter.settleModel?.(model)
    const to = found?.ok === false ? undefined : (found?.model ?? model)
    // Only ever another model its project links, on the account it runs as.
    const unlinked =
      to !== undefined &&
      hasLinks(this.config, project ?? '') &&
      (!!adapter.carriedElsewhere?.(to) ||
        !modelLinked(this.config, project ?? '', account ?? null, to.id))
    if (to && !unlinked) return to
    const why = found?.ok === false ? found.reason : `${project} does not link ${to?.id}`
    // It is for a refusal that may never come, so the agent starts without it, and that is said.
    await this.log.append({
      type: 'warning',
      task,
      detail: { message: `${task} has no fallback model to move to: ${why}` },
    })
    return undefined
  }

  /**
   * The model a task's agent last ran on, as it said when it opened and again
   * as it reported what it spent.
   *
   * The *spelling* is what is wanted here and not the model's own name: this
   * is handed back to a harness to start an agent on, and a bare
   * `claude-opus-5` is offered by several providers — pi refuses to guess
   * between them, which is an agent that exits before reading a word.
   */
  private async lastModelOf(task: string, harness: string): Promise<WorkerModel | undefined> {
    const said = await this.log.read({ types: ['usage', 'run_model'] }).catch(() => [])
    const id = modelLastRunOn(said, task, harness)
    // The spelling alone, never the provider beside it: the spelling already
    // carries whatever route it was reached by — that is what makes it a
    // spelling and not a name — and handing a harness both would ask it for
    // `openrouter/openrouter/anthropic/claude-opus-5`.
    return id ? { id } : undefined
  }

  /** Whether closing has begun: from here on nothing may be begun through this, or written. */
  get isClosing(): boolean {
    return this.closing !== null
  }

  /**
   * Close the window. Agents under supervision are our own children and stop
   * with us; lanes are let go of rather than ended, so under a driver whose
   * lanes outlive us they carry on working while nothing watches.
   */
  async close(): Promise<void> {
    this.closing ??= this.doClose()
    return this.closing
  }

  /**
   * Every step of it is tried, and the journal and the lock go back whatever
   * happened above them — the same rule `attach` obeys about the terminal it
   * put in raw mode: an exit path that gives up half way is worse than the
   * failure that stopped it.
   *
   * What it costs when they are not is one-sided. A detach that failed leaves a
   * lane running, which is survivable; a journal left open leaves a file descriptor nobody holds a
   * reference to any more, and since Node 20 that is not a leak that waits for
   * the process to end — it is an **error thrown out of the garbage
   * collector**, landing on whatever happened to be running at the time. In
   * this repository that was the test suite, blaming files at random under
   * load for a handle none of them had opened.
   *
   * The first thing that went wrong is still thrown, so nothing goes silently;
   * it is thrown at the end, once everything has been let go of.
   */
  private async doClose(): Promise<void> {
    const trouble: unknown[] = []
    const step = (what: () => Promise<unknown>) => what().catch((err) => void trouble.push(err))
    this.stopBumpWakes?.()
    this.stopRunAgents?.()
    this.stopOwners()
    this.titles?.stop()
    await step(() => this.bumps.close())
    await step(() => this.log.append({ type: 'tade_closing', detail: { pid: process.pid } }))
    // Let go of both, ending neither: saying `shutdown` to an agent because a
    // window closed would stop exactly the work the agent host keeps alive.
    await step(() => this.workers.detach())
    await step(() => this.registry.detach())
    // Waited for a while: one cut short is finished by the next open.
    await step(async () => {
      await inTime(this.runsSettled(), ARCHIVING_CLOSE_MS)
      if (this.archiveTrouble) throw this.archiveTrouble.err
    })
    // Stopped rather than waited for, and what was not done is written down.
    await step(() => this.scratches.close())
    await step(() => this.sweeper.close())
    this.stopRemembering?.()
    this.stuckFacts.close()
    this.stoppedAgents.close()
    this.turnWhys.close()
    this.openWaits.close()
    await step(() => this.sayViewsLost())
    await step(() => this.log.close())
    await step(() => this.lock.release())
    if (trouble.length > 0) throw trouble[0]
  }

  /** Stop everything, lanes included, rather than letting go of it. */
  async stopEverything(): Promise<void> {
    await this.workers.shutdown()
    await this.registry.shutdown()
    await this.close()
  }
}

/** An agent was not moved: the account it would run as does not have the model it is on. */
class ModelNotThere extends Error {}

/** A level someone wrote down, if it is one there is. */
function isThinkingLevel(level: string): level is ThinkingLevel {
  return (THINKING_LEVELS as readonly string[]).includes(level)
}

export type { LaneId, LaneRecord, SpawnRequest }

/**
 * What Tade tells an agent about itself, before what extensions add. Said in
 * its instructions rather than its prompt, so it holds when the conversation
 * is reopened, and a prompt you typed yourself is never rewritten.
 */
/** How long bringing a boxed agent's work back may take: a fetch on one machine. */
const BRING_MS = 120_000

/** How long views lost together are gathered into one warning (`viewLost`). */
const VIEWS_LOST_MS = 1_000
/** The window over which an agent's view is opened again at most `VIEWS_AGAIN_AT_MOST` times. */
const VIEW_AGAIN_MS = 60_000
/** A view that keeps ending is left closed rather than opened again for ever. */
const VIEWS_AGAIN_AT_MOST = 3

/**
 * A commit on `branch` that no other branch, tag or remote of the repository has:
 * what moving it anywhere but forward would lose. Null where it has none.
 * Where git could not say, its tip, which is kept as if it were one.
 */
async function ownCommit(where: string, branch: string): Promise<string | null> {
  const ref = `refs/heads/${branch}`
  const listed = await git(where, [
    'rev-list',
    '-n',
    '1',
    ref,
    '--not',
    // Read against `refs/heads/` by `--branches`, so the branch's name and not its ref.
    `--exclude=${branch}`,
    '--branches',
    '--tags',
    '--remotes',
  ])
  if (!listed.ok) return (await git(where, ['rev-parse', ref])).stdout.trim() || ref
  return listed.stdout.trim() || null
}

/**
 * Where a branch is checked out in a repository: `main` for its own working
 * tree, a linked worktree's folder, or null where none has it.
 */
async function checkedOutAt(repo: string, branch: string): Promise<string | 'main' | null> {
  const listed = await git(repo, ['worktree', 'list', '--porcelain', '-z'])
  if (!listed.ok) return null
  const want = `branch refs/heads/${branch}`
  let first = true
  for (const entry of listed.stdout.split('\0\0')) {
    const lines = entry.split('\0').filter(Boolean)
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length)
    if (!path) continue
    if (lines.includes(want)) return first ? 'main' : path
    first = false
  }
  return null
}

/**
 * A boxed agent's tool list (`ToolSpec[]` as JSON) with `tade_read` in it,
 * and `tade_write` where its task produces a document: the extensions' tools,
 * and the ones of Tade's own its harness does not ship.
 */
function withReadForBox(
  tools: string | null,
  writes: boolean,
  shows: { preview: boolean; record: boolean } = { preview: false, record: false },
): string {
  const listed: unknown = tools ? JSON.parse(tools) : []
  if (!Array.isArray(listed)) throw new Error('the extensions’ tool list is not a list')
  const own = new Set<string>(BOX_TOOLS.map((one) => one.name))
  // Lent only where its task writes a document, and where whatever holds the
  // boxes serves previews and keeps recordings.
  const left = new Set<string>([
    ...(writes ? [] : [WRITE_FOR_BOX]),
    ...(shows.preview ? [] : [PREVIEW_FROM_BOX]),
    ...(shows.record ? [] : [RECORD_FROM_BOX]),
  ])
  return JSON.stringify([
    ...listed.filter((one) => !own.has(one?.name)),
    ...BOX_TOOLS.filter((one) => !left.has(one.name)),
  ])
}

function withTade(extras: WorkerExtras | undefined, told: string, plain: boolean): WorkerExtras {
  return {
    ...(extras ?? {}),
    ...(plain ? { plain: true as const } : {}),
    instructions: [told, extras?.instructions ?? '']
      .filter((part) => part.trim() !== '')
      .join('\n\n'),
  }
}

/**
 * What a harness's record says was spent while Tade was closed, as the usage
 * lines it is written down in: one, as it always was, unless the harness
 * tells turn by turn what a plan paid for (`HarnessSpend.plan`).
 * Then the plan's share the journal has not heard of is a line of its own
 * (`plan: true`) and the rest another (`plan: false`), so a plan's tokens are
 * never priced at nought as money. The record keeps a plan's share as a total
 * and not split from the rest by kind, so where both are missing the plan's
 * line carries its tokens alone, and its list price is a floor rather than a
 * figure (`tokensOnPlanUnrated`); where only a plan's are, it carries them all.
 */
export function planParts(
  missing: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    tokens: number
    usd: number
  },
  session: HarnessSpend,
  knownOnPlan: number,
): Array<typeof missing & { plan?: boolean }> {
  if (!session.plan) return [missing]
  const onPlan = Math.min(missing.tokens, Math.max(0, session.plan.tokens - knownOnPlan))
  if (onPlan <= 0) return [{ ...missing, plan: false }]
  if (onPlan >= missing.tokens && missing.usd <= 0) return [{ ...missing, plan: true }]
  return [
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: onPlan, usd: 0, plan: true },
    { ...missing, tokens: missing.tokens - onPlan, plan: false },
  ]
}

/**
 * One reconciled part's money by who priced it. Exact and estimated dollars may need separate
 * lines, but the token counts stay on the first only: the session is one total, never two turns.
 * The split is capped at the part's forward-only missing total, and any remainder is conservatively
 * left as an estimate rather than promoted to money the provider said was exact.
 */
export function pricedParts(
  part: ReturnType<typeof planParts>[number],
  exact: number,
  estimated: number,
  fallback: 'exact' | 'estimate' | 'none',
): Array<ReturnType<typeof planParts>[number] & { priced: 'exact' | 'estimate' | 'none' }> {
  if (part.usd <= 0 || (exact <= 0 && estimated <= 0)) return [{ ...part, priced: fallback }]
  const exactUsd = Math.min(part.usd, Math.max(0, exact))
  const estimatedUsd = part.usd - exactUsd
  if (exactUsd > 0 && estimatedUsd > 0) {
    return [
      { ...part, usd: exactUsd, priced: 'exact' },
      {
        ...part,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 0,
        usd: estimatedUsd,
        priced: 'estimate',
      },
    ]
  }
  return [{ ...part, priced: exactUsd > 0 ? 'exact' : 'estimate' }]
}

/** A task file's kind, where it names one Tade knows. */
function kindOf(value: unknown): TaskKind | undefined {
  return (TASK_KINDS as readonly unknown[]).includes(value) ? (value as TaskKind) : undefined
}
