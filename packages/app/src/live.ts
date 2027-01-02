import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  afterGates,
  agentStarted,
  atWorkFrom,
  boxStep,
  type CloseFacts,
  type Config,
  closeFactsFrom,
  closeStep,
  type DoneRule,
  type Effort,
  effortsIn,
  type Finished,
  finishedFrom,
  foldOf,
  type Gated,
  type GateStanding,
  gateHolds,
  gateRow,
  gateStep,
  gatesFrom,
  heldFinished,
  historyFrom,
  isInside,
  type KeyReading,
  type KeySpend,
  keySpendFrom,
  type LookSays,
  letGoAt,
  noSpend,
  pricesFrom,
  type Queued,
  type QueueFacts,
  queueStanding,
  queueStateOf,
  type Reality,
  RuntimeFold,
  type RuntimeReport,
  readLooks,
  ruleMet,
  type Spend,
  type SpendReport,
  settledFrom,
  spendFrom,
  startOfToday,
  summariseWork,
  type TadeEvent,
  type TaskState,
  type TaskWorked,
  type Upstream,
  UsageFold,
  type Watched,
  type WorkHistory,
  type WorkSummary,
  type Workspace,
  withGates,
  workedFrom,
  workspaceFor,
} from '@tade/core'
import { ActivityFold } from '@tade/core/activity'
import type { LaneScreen } from '@tade/drivers-core'
import type { SessionUsage } from '@tade/harnesses-core'
import { makeCollector, type Processes, type StatusCollector } from '@tade/status'
import type { Workbench } from '@tade/workbench'
import { livenessTableFrom } from '@tade/workbench/lane-liveness'
import type { PendingApproval } from '@tade/workbench/workers'
import { aboutRoot } from './away-lifecycle.ts'
import { StateSince } from './away-since.ts'
import {
  ChangesHeld,
  CheckoutGate,
  changesIn,
  diffIn,
  marksIn,
  STILL,
  TreeReads,
  type TreeSaid,
  toldOf,
  treesFrom,
} from './checkout-look.ts'
import { CLOSED_QUEUE_MS, closedQueued } from './closed-queue.ts'
import { type FileEntry, type Listed, treeOf } from './files.ts'
import type { ActionsView, Change, NoteShown, TaskRun } from './frame.ts'
import {
  aTurn,
  type Histories,
  inboxReads,
  JOURNAL,
  overrideLine,
  QUEUE_READS,
  RUNTIME_READS,
  readHistories,
} from './histories.ts'
import { KeyReadings } from './key-readings.ts'
import { LOOKS_AT, lookIn } from './look-soon.ts'
import type { QueuedView, TaskSnapshot } from './model.ts'
import { notesShown } from './notes-shown.ts'
import { branchOf } from './projects.ts'
import { type QueuedWithRoute, queuedRoute, queuedRuns } from './queued-route.ts'
import { snapshotsFrom, tabsFrom } from './reality.ts'
import { SCHEDULE_LINES, ScheduleFold, type ScheduleRuns } from './schedule-fold.ts'
import type { ModelPreview } from './start-size.ts'
import { inSlices } from './wire/in-slices.ts'
import { lookAtWork } from './work-look.ts'

// Reached for alongside `Live` by everyone who reaches for either, so it is
// still here to be imported from: what moved to `reality.ts` was where these
// are written, not who asks for them.
export { knownTasks, snapshotsFrom } from './reality.ts'

// Where the app gets its facts.
//
// Status is a query, so this polls rather than keeping its own idea of the
// world, and the journal it accumulates is what lets the resolver answer
// "which one did you mean".

/** What puts a lane on the lower pane's tabs, or takes it off them. */
const LANE_MOVED: ReadonlySet<string> = new Set(['lane_opened', 'lane_closed', 'lane_exited'])

/**
 * How often commits and check runs that have landed since are written down.
 *
 * A minute, not the refresh beat: this shells out to `git log` once per
 * project, and what it is watching for — somebody finishing a commit — does
 * not move faster than that. The refresh beat is two seconds, and thirty git
 * invocations a minute to notice one commit is the opposite of light.
 */
const LANDED_MS = 60_000

/** One stable empty reading, so the fold's identity check does not miss every frame. */
const NO_KEY_READINGS: readonly KeyReading[] = []

/** How long a folder listing is good for. */
const LISTING_MS = 2_000

/** How long the branch a project's own checkout is on is good for. */
const BRANCH_MS = 10_000

/** How often a task's commits and recorded runs are read again, at the most. */
const WORK_MS = 10_000

/**
 * And while a run is going: a suite you are watching has to move, and what it
 * costs is a small file and the records beside it, not a suite of its own.
 */
const WORK_RUNNING_MS = 1_000

/** How long a look stays quick after somebody starts a run. */
const HURRY_MS = 30_000

export interface LiveOptions {
  client: Workbench
  config: Config
  /** $HOME, for finding agent sessions started outside Tade. */
  home: string
  /** Tade's own home, where every task's file and every check run is. */
  tadeHome: string
  cwd?: string
  pollMs?: number
  /** When the window opened, which "this window" on the Spend page is measured from. */
  openedAt?: number
  /** Providers' own API-key figures, asked on a slow clock rather than on this one. */
  keyReadings?: () => Promise<readonly KeyReading[]>
  /** Where status is looked at: a window's own child, closed by whoever made it; else here. */
  status?: StatusCollector
  now?: () => number
  /**
   * Every look's tasks, with whether anything in the look is not what the last
   * said (`moved`): only that is news to draw. The rest of a beat still runs.
   */
  onTasks?: (tasks: TaskSnapshot[], moved: boolean) => void
  onEvent?: (event: TadeEvent) => void
  /**
   * A task finished, as anybody may be told it: at once where no gate holds
   * it, and once its gate has let go of it where one did — never while it is
   * checked or red, and never for work sent back. `said` is its `task_done`;
   * `at` the same line where it was let go (`afterGates`).
   */
  onFinished?: (said: TadeEvent, at: TadeEvent) => void
  onWarning?: (message: string) => void
  /** Something drawn from a background look has changed. */
  onChange?: () => void
  /**
   * A reader found something due to be looked at again, and nothing else was
   * waiting: look soon (`lookAgain`), so a first answer is not a whole beat away.
   */
  onDue?: () => void
  /**
   * An agent that started without a branch has changed something, so its work
   * now needs one. Said on every look until it has one; acting once is the
   * listener's business.
   */
  onWork?: (task: { id: string; project: string; worktree: string; title: string }) => void
  /**
   * Every tab the lower pane has beside the orchestrator's, whoever opened
   * one: the terminals, and the chats, which carry no project.
   */
  onTerminals?: (terminals: { id: string; project: string; name: string }[]) => void
  /**
   * The processes a look read fresh — the window's and its lanes' — for what
   * Tade is using to be read off the same sample (`Watch.offer`).
   */
  onProcesses?: (processes: Processes) => void
  /**
   * Which gate holds a project's finished tasks, as what is on now says
   * (`gatedOf`); none where nothing gates. Asked as each line is folded.
   */
  gated?: Gated
}

/** A harness's whole-session total as the same `Spend` shape the journal fold answers. */
function spendInSession(session: SessionUsage): Spend {
  const plan = session.plan
  return {
    ...noSpend(),
    input: session.input,
    output: session.output,
    cacheRead: session.cacheRead,
    cacheWrite: session.cacheWrite,
    tokens: session.tokens,
    usd: session.usd,
    usdExact: session.usdExact,
    usdEstimated: session.usdEstimated,
    tokensOnPlan: plan?.tokens ?? 0,
    tokensOnPlanUnrated: plan?.tokens ?? 0,
    tokensUnpriced: plan?.tokens ?? 0,
    hasCost: session.usd > 0,
  }
}

/**
 * Whether a live session moves a task's journal total forward. The session is
 * cumulative too, so it covers a turn still in flight without adding a finished
 * turn twice; an empty or reopened session must never erase the journal.
 */
function sessionMovesForward(journal: Spend | undefined, session: Spend): boolean {
  if (!journal) return true
  const counts = ['input', 'output', 'cacheRead', 'cacheWrite', 'tokens', 'usd'] as const
  return (
    counts.every((key) => session[key] >= journal[key]) &&
    (session.tokens > journal.tokens || session.usd > journal.usd)
  )
}

const NO_SESSIONS: Readonly<Record<string, SessionUsage>> = {}
const NO_HELD: Readonly<Record<string, readonly TadeEvent[]>> = {}

/** Two spends as one: every count added, and money if either had some. `add` is per event, so this is its sum. */
function plusSpend(a: Spend, b: Spend): Spend {
  const out = { ...a } as Record<string, number | boolean>
  for (const [key, value] of Object.entries(b)) {
    if (typeof value === 'boolean')
      out[key] = (a as unknown as Record<string, boolean>)[key] || value
    else out[key] = ((a as unknown as Record<string, number>)[key] ?? 0) + value
  }
  return out as unknown as Spend
}

export class Live {
  private readonly opts: LiveOptions
  private readonly journal: TadeEvent[] = []
  private snapshots: TaskSnapshot[] = []
  /** The snapshots less the tasks being removed (`hide`): what every list is handed. */
  private shown: TaskSnapshot[] = []
  /** Each task being removed behind the list, and whether its removal has finished. */
  private readonly hidden = new Map<string, boolean>()
  /**
   * What the last look said, kept whole rather than only taken apart.
   *
   * Everything else here is a *piece* of one of these, pulled out for the
   * drawing that needed it; the away view needs the shapes themselves, and may
   * not go and ask — reading `collectStatus` or the supervisor again per page
   * refresh would double the `git` and `ps` work this beat already did and
   * give two answers to one question. Keeping the references costs nothing:
   * both were alive for the length of the refresh anyway. `null` before the
   * first look is `unknown`, and is not an empty workspace — which everything
   * above would read as "nothing is running".
   */
  private seen: Workspace | null = null
  private approvals: PendingApproval[] = []
  /** Where each task lives on disk, which is what parking one needs. */
  private readonly worktrees = new Map<string, string>()
  /** The last listing of each folder, so the sidebar is not a disk read. */
  private readonly listings = new Map<
    string,
    { at: number; entries: Listed[]; readable: boolean; unread: string | null }
  >()
  /** What git says about the files of each folder the tree is showing, as last looked. */
  private readonly marks = new Map<string, { at: number; marks: Record<string, string> }>()
  /** The branch each project's checkout was last seen on, and whether a look is under way. */
  private readonly branches = new Map<string, { at: number; branch: string | null }>()
  /** The last look at what is changed in a checkout, by place and base, and whether one is under way. */
  private readonly changed = new ChangesHeld()
  private readonly looking = new Set<string>()
  /** What status said of each checkout it looks at, by where it is (`treesFrom`). */
  private trees = new Map<string, TreeSaid>()
  /**
   * Looks a reader found due, waiting for the window's next look to start
   * them (`lookAgain`). Keyed by what is looked at, so a reader asked thirty
   * times between two looks queues one.
   */
  private readonly due = new Map<string, () => Promise<void>>()
  /** What a subject has on screen, asked again on every beat (`keepAsking`). */
  private readonly asking = new Map<string, () => void>()
  /** What lets a checkout nobody has touched cost a few stats, not git (`checkout-look.ts`). */
  private readonly gate = new CheckoutGate((root) => toldOf(this.seen, root))
  /** How many times anything this answers has changed: see `revision`. */
  private revisions = 0
  /** The last look's answer and tabs, as said: one the same is not news (`doRefresh`). */
  private answered: string | null = null
  private tabs: string | null = null
  /**
   * A look's warnings already said, kept the way a watch keeps its keys: one
   * still standing is said once, not on every look that moved something else,
   * and one that went and came back is said again (`saidOnce`).
   */
  private warned: ReadonlySet<string> = new Set()
  /** The branch each task was started from, as status last saw it. */
  private readonly bases = new Map<string, string>()
  /** The last look at each task's commits and checks, for the ACTIONS tab. */
  private readonly works = new Map<string, { at: number; work: ActionsView }>()
  /** Tasks something was just started in, and until when to look often for it. */
  private readonly hurry = new Map<string, number>()
  private readonly workLooking = new Set<string>()
  /** Each task's branch and how far ahead of its base, for removing it. */
  private readonly facts = new Map<
    string,
    {
      project: string
      branch: string
      ahead: number | null
      workspace: 'checkout' | 'worktree'
      links: readonly { title: string; url: string }[]
    }
  >()
  /**
   * Every `usage` line there has ever been, merged where nothing could tell two
   * apart (`UsageFold`): the Spend page offers the whole journal as a range,
   * and a list cut to a week is a range that quietly answers a different question.
   * Empty until the lists are read, which fold it a page at a time (`readHistories`).
   */
  private usage: UsageFold
  /** What the agents did, folded from the whole journal as `usage` is (`ActivityFold`). */
  private did = new ActivityFold()
  /** The moment the window opened, which the usage fold splits "this window" on. */
  private readonly opened: number
  /** The last spend fold, and the day and the event count it was of. */
  private spent: { since: number; of: number; report: SpendReport } | null = null
  /** The last whole-journal fold by task, and the live session totals it was overlaid with. */
  private spentEver: {
    journal: SpendReport['byTask']
    sessions: Readonly<Record<string, SessionUsage>>
    held: Readonly<Record<string, readonly TadeEvent[]>>
    byTask: SpendReport['byTask']
  } | null = null
  /**
   * The journal's own fold by task, apart from what is in flight: what the
   * count of usage lines and the config it was priced under make it. A line
   * moves one task's row, so only the tasks a new line named are folded again
   * (`spendMoved`) — folding all of them was 150–600 ms inside a frame.
   */
  private spentByTask: {
    of: number
    config: Config
    byTask: SpendReport['byTask']
  } | null = null
  /** The tasks a usage line named since `spentByTask` was folded. */
  private spendMoved = new Set<string>()
  /** Providers' own figures, cached apart from the status beat that asks for them. */
  private readonly keyReadings: KeyReadings | null
  /** The last API-key fold, and the day, event count and provider readings it was of. */
  private keyFold: {
    since: number
    of: number
    readings: readonly KeyReading[]
    rows: readonly KeySpend[]
  } | null = null
  /** The last runtime fold: the day, the run events and the moment it was of. */
  private ran: { since: number; of: number; at: number; report: RuntimeReport } | null = null
  /** The last whole-life working time by task, and the run events it was of. */
  private workedEver: { of: number; byTask: ReadonlyMap<string, TaskWorked> } | null = null
  /** The latest run of each task, and the journal version its state moment was read at. */
  private runEver: { version: number; byTask: ReadonlyMap<string, TaskRun> } | null = null
  private runVersion = 0
  /** One clock for every agent row, not one timer per row. */
  private runtimeTimer: NodeJS.Timeout | null = null
  private runtimeSecond = 0
  /**
   * When commits and check runs were last picked up. Opening the workbench
   * has just done it, so the window's own first look is a minute away.
   */
  private lookedAtLanded = 0
  /** The look at what landed still going, beside which no other begins. */
  private landing: Promise<void> | null = null
  /**
   * How long anything has run, folded from the whole journal rather than a
   * window of it: a run that began last week and is still going is time spent
   * today, and a time filter would drop the start it is measured from.
   */
  private runtime = new RuntimeFold()
  /** When each agent's state began, out of the same whole-journal lines (`StateSince`). */
  private began = new StateSince()
  /** What each gate holding a task is doing with it, as it was last read: one small file a task held. */
  private async gateRows(): Promise<ReadonlyMap<string, readonly string[]>> {
    const now = this.now()
    const rows = new Map<string, readonly string[]>()
    const unread: string[] = []
    for (const [task, one] of this.gates) {
      if (!gateHolds(one, now)) continue
      // Only one being checked has a step to say; one that cannot be read has none, and is still checking.
      const looks =
        one.kind === 'checking'
          ? await readLooks(this.opts.tadeHome, task).catch((err: unknown) => {
              const why = err instanceof Error ? err.message : String(err)
              unread.push(`what ${one.gate} is doing on ${task} could not be read: ${why}`)
              return []
            })
          : []
      const row = gateRow(one, looks.at(-1))
      if (row) rows.set(task, row)
    }
    const { fresh, standing } = saidOnce(this.gatesUnread, unread)
    this.gatesUnread = standing
    for (const why of fresh) this.opts.onWarning?.(why)
    this.gateWords = rows
    return rows
  }

  /** The gates' steps that could not be read, as said: once while it stands (`saidOnce`). */
  private gatesUnread: ReadonlySet<string> = new Set()

  /** What the last look's rows said of each task a gate holds: for Away's rows and a device's. */
  gateWords: ReadonlyMap<string, readonly string[]> = new Map()

  /** Which tasks have finished, from the whole journal: the last 500 events forget. */
  private finished = new Map<string, Finished>()
  /** Where each finished task stands with a gate (`gate.ts`), from the same whole-journal lines. */
  private gates = new Map<string, GateStanding>()
  /** The last look with what a gate holds said on its tasks (`withGates`): what `world` is. */
  private gatedSeen: Workspace | null = null
  /** Whose agent is owed closing, from the whole journal: `close_when_done`'s to read. */
  private closes = new Map<string, CloseFacts>()
  /** Which tasks' agents have ended a turn since they last started. */
  private worked = new Set<string>()
  /** Which tasks' reviews their forge said were merged or closed since they last started (`settledFrom`). */
  private settled = new Set<string>()
  /** Tasks whose own rule is met and not yet written down, as the last refresh saw. */
  private met: { task: string; rule: DoneRule }[] = []
  /**
   * Tasks whose agent has ever started — a run here, or a box on a server's
   * node (`AGENT_STARTS`): queued work that has started is not queued.
   */
  private started = new Set<string>()
  /** Tasks whose boxed agent the journal says is up on a node now (`boxStep`). */
  private readonly boxes = new Set<string>()
  /** Queued work in each project that is not open here, as last read (`closed-queue.ts`). */
  private closedQueue: ReadonlyMap<string, number> = new Map()
  /** When the closed projects' task files were last asked for, and whether that is still going. */
  private closedAsked = Number.NEGATIVE_INFINITY
  private closedReading = false
  /** What the queue reads: removals, runs and their ends, failures, every choice about queued work. */
  private readonly queueEvents: TadeEvent[] = []
  /** What each schedule and watch has done, kept as a tally and its newest (`schedule-fold.ts`). */
  private schedules = new ScheduleFold()
  /** Every line that wrote where a project lives, from the whole journal: what reopening reads. */
  private roots: TadeEvent[] = []
  /** Every line the inbox folds, from the whole journal: a request outlives the last 500 lines. */
  private inbox: TadeEvent[] = []
  /** Every check overruled, from the whole journal: an override outlives the last 500 lines. */
  private overrides: TadeEvent[] = []
  /** Queued work, and what it waits on, as the last refresh saw. */
  private queue: QueuedWithRoute[] = []
  private states = new Map<string, { state: TaskState; reason: string }>()
  private upstreams = new Map<string, Upstream>()
  /** What each project's tree said the last time work was about to start in it. */
  private realities = new Map<string, Reality>()
  /** And each checkout as the last look that could read it, for one that could not (`TreeReads`). */
  private readonly treeReads = new TreeReads()
  private timer: NodeJS.Timeout | null = null
  /** A look something that happened here brings, waiting to begin (`soon`), and when the last one did. */
  private soonTimer: NodeJS.Timeout | null = null
  private soonAt = Number.NEGATIVE_INFINITY
  private refreshing: Promise<void> | null = null
  /** The whole-history lists being read (`histories.ts`), which the first look waits on. */
  private reading: Promise<void> = Promise.resolve()
  /** When they have been, for a reader that would answer "none" out of lists not read yet. */
  get listsRead(): Promise<void> {
    return this.reading
  }
  /** Whether they have been: before it, a figure folded out of them is unknown, not nought. */
  private read = false
  /** Events heard while they were being read, counted once they have been. */
  private heard: TadeEvent[] | null = []
  /** The newest event the lists held: one at or under it was already counted by them. */
  private upTo = 0
  /** The first look that could (`hasLooked`), for whoever needs the tasks before going on. */
  readonly looked: Promise<void>
  private landed: () => void = () => {}
  /** Where status is looked at, and the gate that lets a quiet worktree cost a `stat` (`collector.ts`). */
  private readonly looker: StatusCollector

  private constructor(opts: LiveOptions) {
    this.opts = opts
    this.opened = opts.openedAt ?? this.now()
    this.usage = new UsageFold(this.opened)
    this.keyReadings = opts.keyReadings
      ? new KeyReadings(opts.keyReadings, {
          changed: () => opts.onChange?.(),
          warned: (message) => opts.onWarning?.(message),
        })
      : null
    this.looker = opts.status ?? makeCollector('here')
    this.looked = new Promise((resolve) => {
      this.landed = resolve
    })
  }

  /**
   * Open on what there is and fill in as it arrives: neither the journal's
   * whole-history lists nor the first look at status are waited for here, so
   * the window draws its first frame — *looking…* — before either. The first
   * look waits for the lists instead (`doRefresh`), and `looked` is when it
   * has landed.
   */
  static async start(opts: LiveOptions): Promise<Live> {
    const live = new Live(opts)
    // Heard from before the lists are read, so nothing appended meanwhile is
    // missed, and held until they have been, so nothing is counted twice.
    opts.client.subscribe((event) => live.hear(event))
    live.reading = readHistories(opts.client, live.opened).then((read) => live.use(read))
    // Opening the workbench has just looked at what landed while Tade was
    // shut, so the window's own beat starts a minute from here.
    live.lookedAtLanded = live.now()
    void live.refresh()
    live.timer = setInterval(() => void live.refresh(false), opts.pollMs ?? 2_000)
    live.timer.unref?.()
    live.runtimeTimer = setInterval(() => live.tickRuntime(), 1_000)
    live.runtimeTimer.unref?.()
    return live
  }

  /** An event, as the journal says it: held while the lists are read, then counted once. */
  private hear(event: TadeEvent): void {
    if (this.heard) this.heard.push(event)
    else if (event.seq > this.upTo) this.record(event)
  }

  /** Whose agent is owed closing, and what the journal says of its turn. */
  get closesOwed(): ReadonlyMap<string, CloseFacts> {
    return this.closes
  }

  /**
   * The whole-history lists, read: kept, and what was heard meanwhile counted after them.
   *
   * Folded apart, a fold or a slice a turn, because together they held a window opening on a
   * 400 MB journal for a third of a second. Nothing here is the window's until every one is
   * made, in one turn: a finish is never shown before the gate that holds it is known.
   */
  private async use(read: Histories): Promise<void> {
    const recent = this.afterGates(read.recent).events
    const finished = finishedFrom(read.told)
    await aTurn()
    const closes = closeFactsFrom(read.told)
    await aTurn()
    const letGo = this.afterGates(read.told)
    await aTurn()
    const worked = workedFrom(read.told)
    const settled = settledFrom(read.told)
    const runtime = new RuntimeFold()
    const began = new StateSince()
    await aTurn()
    await inSlices(read.runs, (event) => {
      runtime.add(event)
      began.add(event)
    })
    const finishes = letGo.events.filter((event) => event.type === 'task_done')
    const inOrder = (a: TadeEvent, b: TadeEvent) => a.seq - b.seq
    const queue = [...read.queue.filter((event) => event.type !== 'task_done'), ...finishes]
    queue.sort(inOrder)
    await aTurn()
    const inbox = [...read.inbox.filter((event) => event.type !== 'task_done'), ...finishes]
    inbox.sort(inOrder)
    await aTurn()

    // Each finish where its gate let go of it; one still held is said when it does.
    this.journal.push(...recent)
    this.usage = read.usage
    this.did = read.activity
    // A new fold altogether: every task is folded again from it.
    this.spentByTask = null
    this.spendMoved = new Set()
    this.finished = finished
    this.gates = gatesFrom(read.told, this.gatedBy)
    this.closes = closes
    for (const event of read.told) {
      if (event.type === 'task_done' && event.task && letGo.held.has(event.task))
        this.unsaid.set(event.task, event)
    }
    this.worked = worked
    this.settled = settled
    this.runtime = runtime
    this.began = began
    // Folded as it was read, before anything heard meanwhile is counted into it.
    this.schedules = read.schedules
    for (const event of queue) {
      this.queueEvents.push(event)
      if (agentStarted(event) && event.task) this.started.add(event.task)
      boxStep(this.boxes, event)
    }
    this.roots = read.roots
    this.inbox = inbox
    this.overrides = read.overrides
    for (const why of read.failed) this.opts.onWarning?.(why)
    this.upTo = read.upTo
    this.read = true
    this.runVersion++
    this.revisions++
    const heard = this.heard ?? []
    this.heard = null
    for (const event of heard) this.hear(event)
  }

  /** Whether the first look at status has landed: before it, what is running is unknown. */
  get hasLooked(): boolean {
    return this.seen !== null
  }

  /** Read the config again: a project opened from the window is status's to see at once. */
  useConfig(config: Config): void {
    this.revisions++
    this.opts.config = config
    void this.refresh()
  }

  /** What the last look said, whole, or null before there has been one: a gate's hold said on its tasks. */
  get world(): Workspace | null {
    return this.gatedSeen ?? this.seen
  }

  /** Which gate holds a project's finished tasks, as the window says now. */
  private readonly gatedBy: Gated = (project) => this.opts.gated?.(project) ?? null

  /**
   * What counts as finished now: `task_done`, less what a gate holds
   * (`heldFinished`). The raw fold still decides whether a done rule is met,
   * so a held task is never finished twice.
   */
  private held(): ReadonlyMap<string, Finished> {
    return this.standing().finished
  }

  /** How many finishes were heard: one again under the same name leaves the map's size as it was. */
  private finishes = 0

  /** What `standing` last answered, and what it was of. */
  private stood: {
    of: ReadonlyMap<string, Finished>
    size: number
    version: number
    held: string
    finished: ReadonlyMap<string, Finished>
    gated: ReadonlySet<string>
  } | null = null

  /**
   * What counts as finished, and what a gate holds: the same two until a task
   * finishes or a gate takes or lets go of one. Asked several times a frame,
   * it copied every finish of the journal's life each time.
   */
  private standing(): { finished: ReadonlyMap<string, Finished>; gated: ReadonlySet<string> } {
    const now = this.now()
    const gated: string[] = []
    for (const [task, one] of this.gates)
      if (this.finished.has(task) && gateHolds(one, now)) gated.push(task)
    const held = gated.join('\n')
    const was = this.stood
    if (
      was !== null &&
      was.of === this.finished &&
      was.size === this.finished.size &&
      was.version === this.finishes &&
      was.held === held
    )
      return was
    this.stood = {
      of: this.finished,
      size: this.finished.size,
      version: this.finishes,
      held,
      finished: heldFinished(this.finished, this.gates, now),
      gated: new Set(gated),
    }
    return this.stood
  }

  /** Whether a gate holds this task's finish now: nothing may say it finished, or close its agent. */
  holdsFinish(task: string): boolean {
    return this.finished.has(task) && gateHolds(this.gates.get(task), this.now())
  }

  /** Lines read from the journal, each finish where its gate let go of it (`GATE_READS` among them). */
  afterGates(events: readonly TadeEvent[]): ReturnType<typeof afterGates> {
    return afterGates(events, this.now(), this.gatedBy)
  }

  /** Each project a gate looks at now, with its gate: `gatedBy` as another thread can be told it. */
  gatedProjects(): [string, string][] {
    const names = new Set([
      ...Object.keys(this.opts.config.projects),
      ...this.opts.client.schedules().map((one) => one.project),
    ])
    return [...names].flatMap((name): [string, string][] => {
      const gate = this.gatedBy(name)
      return gate === null ? [] : [[name, gate]]
    })
  }

  /** Finishes a gate holds, unsaid until it lets go. */
  private readonly unsaid = new Map<string, TadeEvent>()

  /** Say a held finish once its gate has let go, or forget it where the work goes on. */
  private sayFinished(task: string, by: TadeEvent): void {
    const said = this.unsaid.get(task)
    if (!said) return
    const stands = this.gates.get(task)
    if (stands?.kind === 'reopened' || by.type === 'task_removed' || by.type === 'task_created') {
      this.unsaid.delete(task)
      return
    }
    if (gateHolds(stands, this.now())) return
    this.unsaid.delete(task)
    const at = letGoAt(said, by)
    this.journal.push(at)
    this.inbox.push(at)
    this.queueEvents.push(at)
    this.opts.onFinished?.(said, at)
  }

  /**
   * A look that never ended stops holding: said on the task, which is what lets
   * go of it here and on every other surface. Tried again on the next beat
   * where it could not be written.
   */
  private letGoOfLate(): void {
    for (const task of this.unsaid.keys()) {
      const stands = this.gates.get(task)
      if (gateHolds(stands, this.now()) || this.lettingGo.has(task)) continue
      this.lettingGo.add(task)
      void this.opts.client.log
        .append({
          type: 'gate_judged',
          task,
          detail: {
            gate: stands?.gate ?? 'a gate',
            run: stands?.run ?? '',
            state: 'skipped',
            summary:
              'not looked at: its look did not come in time, so it counts as finished without one',
            points: [],
            shots: null,
          },
        })
        .catch((err: unknown) =>
          this.opts.onWarning?.(
            `Could not write that ${task} waits on its check no longer: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
        .finally(() => this.lettingGo.delete(task))
    }
  }
  private readonly lettingGo = new Set<string>()

  /** The approvals waiting, as it found them. Their ids, which the drawing drops. */
  get pending(): readonly PendingApproval[] {
    return this.approvals
  }

  get tasks(): TaskSnapshot[] {
    return this.shown
  }

  /** The tasks being taken off every list while their removal goes (`hide`). */
  get hiding(): ReadonlySet<string> {
    return new Set(this.hidden.keys())
  }

  /** One still being removed, not one already gone and waiting for a look to forget it. */
  removing(task: string): boolean {
    return this.hidden.get(task) === false
  }

  /**
   * Take tasks off every list at once, before their removal has finished: a
   * look taken while one is going still lists it, and it must not come back.
   * `removed` says one went, and it stays off until a look no longer lists
   * it; `unhide` gives back one whose removal failed, to be seen again.
   */
  hide(tasks: readonly string[]): void {
    for (const task of tasks) this.hidden.set(task, false)
    this.reshow()
  }

  removed(tasks: readonly string[]): void {
    for (const task of tasks) if (this.hidden.has(task)) this.hidden.set(task, true)
  }

  unhide(tasks: readonly string[]): void {
    for (const task of tasks) this.hidden.delete(task)
    this.reshow()
  }

  /** A look that no longer lists one that went is the end of hiding it. */
  private forgetGone(): void {
    if (this.hidden.size === 0) return
    const listed = new Set(this.snapshots.map((one) => one.task))
    for (const [task, went] of this.hidden) if (went && !listed.has(task)) this.hidden.delete(task)
  }

  private reshow(): void {
    this.shown =
      this.hidden.size === 0
        ? this.snapshots
        : this.snapshots.filter((one) => !this.hidden.has(one.task))
    this.revisions++
  }

  /**
   * The changes that span repositories, folded out of what the task files say
   * — never a table, so a task removed leaves its effort correctly smaller.
   */
  get efforts(): Effort[] {
    return effortsIn(
      this.shown.map((task) => ({
        id: task.task,
        project: task.task.split('/')[0] ?? task.task,
        state: task.state,
        ...(task.effort ? { effort: task.effort } : {}),
      })),
      new Set(this.held().keys()),
    )
  }

  /** Work made and waiting to start, oldest first, as the last look saw it. */
  get queued(): readonly QueuedWithRoute[] {
    return this.queue
  }

  /**
   * The tasks whose agent the journal says is up in its box on a server's
   * node — started or come back to, and not stopped, ended or removed since.
   * A box outlives the Tade that started it, so this is what one opening again
   * takes back up (`Agents.reopenBoxes`). Empty where agents run here.
   */
  get boxesUp(): ReadonlySet<string> {
    return this.boxes
  }

  /**
   * How many queued tasks wait in each project that is closed here, by name:
   * in no queue until it is opened, so said where the project is listed. A
   * project missing from it was not read, which is not none.
   */
  get queuedClosed(): ReadonlyMap<string, number> {
    return this.closedQueue
  }

  /** Everything the queue's rules read, as of now. */
  queueFacts(): QueueFacts {
    const nowhere = this.opts.client.agentsNowhere()
    const { finished, gated } = this.standing()
    return {
      tasks: this.states,
      finished,
      // Held by a gate: what waits on one waits, and is held by nothing else.
      gated,
      events: this.queueEvents,
      now: this.now(),
      reality: this.realities,
      ...(nowhere ? { nowhere } : {}),
      // What queued work needs of the machine, asked as each piece is looked at (`needs.ts`).
      unmet: (needs) => this.opts.client.needsUnmet(needs),
      // Why its project's links could not run it when it was last tried (`link-start.ts`).
      unlinked: (task) => this.opts.client.linkWait(task),
    }
  }

  /**
   * Look at the tree of every project something is about to start in, and
   * keep what it says. The guess in a task file was written when the work was
   * planned; this is the same files now, and an agent that started since has
   * been changing them all along.
   *
   * Only where the rule already says work is ready, which is rarely: two git
   * calls at the moment of starting, and none at all while a queue waits.
   */
  async lookAtTrees(items: readonly Queued[]): Promise<void> {
    const facts = this.queueFacts()
    const want = new Set<string>()
    for (const item of items) {
      if (queueStanding(item, facts).kind === 'ready') want.add(item.project)
    }
    // Replaced, never merged: what a project's tree said an hour ago, when
    // something else was about to start, is not evidence about anything now.
    const looked = new Map<string, Reality>()
    await Promise.all(
      [...want].map(async (project) => looked.set(project, await this.lookAtTree(project))),
    )
    this.realities = looked
  }

  /** What one project's tree says now: who is at work in it, and what has moved. */
  private async lookAtTree(project: string): Promise<Reality> {
    // This project's answer, never the machine's: with one project in a
    // worktree each and another sharing its checkout, a look that asked the
    // machine held the wrong one and read the wrong tree for the other.
    const workspace = workspaceFor(this.opts.config, project)
    // The tasks as the last look listed them, each with its own workspace.
    const facts = { tasks: this.upstreams, finished: this.held() }
    const at = atWorkFrom(this.queueEvents, project, facts)
    const working = [...at.keys()].sort()
    const bare: Reality = { workspace, working, dirty: [], committed: [] }
    // In worktrees nothing is changed under anybody, so there is nothing to
    // read: the branch is the answer, not the tree.
    if (workspace !== 'checkout') return bare
    const root = this.opts.config.projects[project]?.root
    if (!root || working.length === 0) return bare
    return { workspace, working, ...(await this.treeReads.look(root, at, this.opts.tadeHome)) }
  }

  /** What each task could hand queued work to begin from: its branch, where it is, its rule. */
  get upstream(): ReadonlyMap<string, Upstream> {
    return this.upstreams
  }

  /** How many times a schedule has run, from the whole journal, and its newest runs, oldest first. */
  runsOf(schedule: string): ScheduleRuns {
    return this.schedules.runsOf(schedule)
  }

  /** What a watch schedule has done — its newest looks, everything it found, where it looks next. */
  watchedOf(schedule: string): Watched {
    return this.schedules.watchedOf(schedule)
  }

  /** A look a watch took and did not write, because it said what the last one said (`quietLook`). */
  quietLook(schedule: string, at: number, look: LookSays): void {
    this.schedules.quietLook(schedule, at, look)
    this.told()
  }

  /** The looks not written since a watch's last line, for that line to carry (`quietSaid`). */
  quietOf(schedule: string): { n: number; at: number } | undefined {
    return this.schedules.quietOf(schedule)
  }

  /** Every watch's looks not written yet, as the lines a closing window writes (`ScheduleFold.unwritten`). */
  unwritten(): ReturnType<ScheduleFold['unwritten']> {
    return this.schedules.unwritten()
  }

  /** Tasks whose own rule was met at the last look and not yet written down: the window's to write. */
  get rulesMet(): readonly { task: string; rule: DoneRule }[] {
    return this.met
  }

  /** Whether a task's agent has ended a turn since it last started (`workedFrom`). */
  hasWorked = (task: string): boolean => this.worked.has(task)

  get history(): WorkHistory {
    return historyFrom(this.journal, this.now())
  }

  /** What has happened recently, for anything that has to read it directly. */
  get events(): readonly TadeEvent[] {
    return this.journal
  }

  /** Every `config_changed` about where a project lives, from the whole journal. */
  get rootLines(): readonly TadeEvent[] {
    return this.roots
  }

  /** Every line the inbox folds (`INBOX_READS`), from the whole journal, oldest first. */
  get inboxLines(): readonly TadeEvent[] {
    return this.inbox
  }

  /** Every line that overruled the checks (`overrideLine`), from the whole journal, oldest first. */
  get overrideLines(): readonly TadeEvent[] {
    return this.overrides
  }

  /** Where a task lives on disk, once status has seen it. */
  worktreeOf(task: string): string | null {
    return this.worktrees.get(task) ?? null
  }

  /** What one agent has been doing, from the journal. */
  workOn(task: string): WorkSummary {
    return summariseWork(this.journal, task, this.now())
  }

  /**
   * How many times anything this answers has changed: an event recorded, a
   * refresh, the config, a look that came back different.
   *
   * What a subject keys a kept answer on (`wire/kept.ts`), beside what it
   * read of the window's own state — the same revision is the same answers,
   * which is what makes keeping one safe. Never a clock: a kept answer that
   * expired on a timer would be a stale one between the change and the timer.
   */
  get revision(): number {
    return this.revisions
  }

  /**
   * Start every look a reader found due since the last call. The window's
   * look calls it, which is the one place git and the disk are asked for what
   * these readers answer.
   *
   * The readers used to start the look themselves, and a reader is read in the
   * frame: `files`, `marksAt`, `changesAt` and `branchAt` all from the Files
   * subject's facts, so every couple of seconds one frame forked three or four
   * `git`s on its way to the screen. A fork is synchronous on the thread that
   * draws — 9ms at the 95th percentile of the fold, 25 at the worst, on an idle
   * window. Now a frame only ever answers, and what it found due is started a
   * look later: the same looks, as often, and none of them inside a frame.
   *
   * Settles when every look it started has, which only a test waits for.
   */
  lookAgain(): Promise<void> {
    if (this.due.size === 0) return Promise.resolve()
    const due = [...this.due.values()]
    this.due.clear()
    return Promise.all(due.map((look) => look())).then(() => {})
  }

  /**
   * Queue a look for the next `lookAgain`, once however often it is asked,
   * and ask for that look soon when nothing else was waiting.
   */
  private lookSoon(key: string, look: () => Promise<void>): void {
    if (this.due.has(key)) return
    this.due.set(key, look)
    if (this.due.size === 1) this.opts.onDue?.()
  }

  /**
   * Ask `ask` — a subject's reading of what it has on screen — again on every
   * beat, whether or not a frame has read it since.
   *
   * A reader only says a look is due when it is read, and it is read in a
   * frame; and a window nobody is touching draws no frames, because a beat
   * that found what the last one did is not news (`onTasks`). So what is on
   * screen would go stale behind a still window — CHANGES missing the file you
   * just saved — without a door that asks for it on the beat instead.
   */
  keepAsking(name: string, ask: () => void): void {
    this.asking.set(name, ask)
  }

  /** Something this answers is not what it was: counted (`revision`), and said, so it is drawn. */
  private told(): void {
    this.revisions++
    this.opts.onChange?.()
  }

  /**
   * The files under a folder — an agent's worktree, or the project itself when
   * no agent is in front of you — with the folders you opened listed under
   * themselves. Each folder is read at most once per `LISTING_MS`, and never
   * from here: the window draws up to thirty times a second, and the disk is
   * read on its next look (`lookAgain`), like everything else these answer.
   * `null` until the folder itself has been read, and where it could not be:
   * not looked and unread are not empty.
   */
  files(root: string | null, expanded: readonly string[]): FileEntry[] | null {
    if (!root) return []
    const tree = treeOf(expanded, (folder) => this.listing(join(root, folder)))
    return this.listings.get(join(root, ''))?.readable ? tree : null
  }

  /**
   * Why the checkout or one of the folders opened under it could not be read,
   * from the last look. An opened folder's reason names its path. Nothing is
   * looked up here: `files` has already asked for what is due.
   */
  filesUnread(root: string | null, expanded: readonly string[]): string | null {
    if (!root) return null
    const rootSeen = this.listings.get(join(root, ''))
    if (!rootSeen) return null
    if (!rootSeen.readable) {
      return rootSeen.unread === null ? null : `this checkout could not be read: ${rootSeen.unread}`
    }
    const unread = expanded.flatMap((folder) => {
      const seen = this.listings.get(join(root, folder))
      return seen && !seen.readable && seen.unread !== null
        ? [`${folder} could not be read: ${seen.unread}`]
        : []
    })
    return unread.length === 0 ? null : unread.join('; ')
  }

  private listing(dir: string): Listed[] {
    const seen = this.listings.get(dir)
    if (!seen || this.now() - seen.at >= LISTING_MS) {
      this.lookSoon(`listing\0${dir}`, async () => this.list(dir))
    }
    return seen?.entries ?? []
  }

  /** Read a folder, and say so where it is not what it was. */
  private list(dir: string): void {
    const was = this.listings.get(dir)
    let entries: Listed[] = []
    let readable = true
    let unread: string | null = null
    try {
      entries = readdirSync(dir, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        folder: entry.isDirectory(),
      }))
    } catch (err) {
      readable = false
      // A worktree removed under us is not worth a warning: the next status
      // pass stops listing its agent at all. Its list stays not read; the
      // removal status already says why, so no reason is drawn or sent here.
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT' || !this.goneWorktree(dir)) {
        unread = err instanceof Error ? err.message : String(err)
      }
    }
    this.listings.set(dir, { at: this.now(), entries, readable, unread })
    const same =
      was !== undefined &&
      was.readable === readable &&
      was.unread === unread &&
      was.entries.length === entries.length &&
      was.entries.every(
        (one, at) => one.name === entries[at]?.name && one.folder === entries[at]?.folder,
      )
    if (!same) this.told()
  }

  /** Whether this look failed because a task's whole worktree has been removed. */
  private goneWorktree(dir: string): boolean {
    const at = resolve(dir)
    for (const [task, root] of this.worktrees) {
      if (this.facts.get(task)?.workspace !== 'worktree') continue
      const seen = resolve(root)
      if (!isInside(at, seen)) continue
      // A folder deleted inside a worktree that is still there is still unread.
      if (!existsSync(seen)) return true
    }
    return false
  }

  /**
   * What git says about each file under a folder — changed, new, conflicted —
   * for marking them in the tree. From the last look; looks again in the
   * background, like everything else drawn four times a second, and asks git
   * only where the checkout has moved (`CheckoutGate`).
   */
  marksAt(root: string | null): Readonly<Record<string, string>> {
    if (!root) return {}
    // Status has just run `git status` on a tree an agent works in: its word is the marks.
    const said = this.trees.get(resolve(root))
    if (said) return said.marks
    const seen = this.marks.get(root)
    if (!seen || this.now() - seen.at >= LISTING_MS) {
      this.lookSoon(`marks\0${root}`, () => this.lookAtMarks(root))
    }
    return seen?.marks ?? {}
  }

  private async lookAtMarks(root: string): Promise<void> {
    const seen = this.marks.get(root)
    this.marks.set(root, { at: this.now(), marks: seen?.marks ?? {} })
    const named = Object.keys(seen?.marks ?? {})
    const marks = await this.gate
      .ask(`marks\0${root}`, root, named, this.now(), () => marksIn(root))
      .catch(() => null)
    if (marks === null || marks === STILL) return
    this.marks.set(root, { at: this.now(), marks })
    if (JSON.stringify(marks) !== JSON.stringify(seen?.marks ?? {})) this.told()
  }

  /**
   * The branch a project's own checkout is on. Answers from the last look and
   * looks again in the background, for the same reason `changes` does.
   */
  branchAt(root: string): string | null {
    const seen = this.branches.get(root)
    if (!seen || this.now() - seen.at >= BRANCH_MS) {
      this.lookSoon(`branch\0${root}`, () => this.lookAtBranch(root))
    }
    return seen?.branch ?? null
  }

  private async lookAtBranch(root: string): Promise<void> {
    const seen = this.branches.get(root)
    this.branches.set(root, { at: this.now(), branch: seen?.branch ?? null })
    // Wrapped, because no branch at all — a detached HEAD — is an answer.
    const asked = await this.gate
      .ask(`branch\0${root}`, root, [], this.now(), async () => ({ branch: await branchOf(root) }))
      .catch(() => null)
    if (asked === null || asked === STILL) return
    this.branches.set(root, { at: this.now(), branch: asked.branch })
    if (asked.branch !== seen?.branch) this.told()
  }

  /**
   * What a task has done, for the ACTIONS tab: the commits that carry its own
   * trailer, what is changed and not committed, and how its project's checks
   * stand at the commit in hand — including a run going on right now.
   *
   * Answers from the last look at once and looks again in the background,
   * like everything else here: the window draws four times a second and must
   * never wait on git, or on a file, to do it. While a run is going the look
   * comes round faster, because a page you are watching a suite on is a page
   * that has to move.
   */
  actions(task: string | null, review: ActionsView['review'] = null): ActionsView | null {
    if (!task) return null
    const root = this.worktrees.get(task)
    if (!root) return null
    const seen = this.works.get(task)
    const expecting = (this.hurry.get(task) ?? 0) > this.now()
    const every = seen?.work.running || expecting ? WORK_RUNNING_MS : WORK_MS
    if ((!seen || this.now() - seen.at >= every) && !this.workLooking.has(task)) {
      this.lookSoon(`actions\0${task}`, async () => {
        if (this.workLooking.has(task)) return
        this.workLooking.add(task)
        await lookAtWork({
          task,
          root,
          base: this.bases.get(task) ?? null,
          facts: this.facts.get(task) ?? null,
          config: this.opts.config,
          tadeHome: this.opts.tadeHome,
          now: this.now(),
        })
          .then((work) => {
            const was = this.works.get(task)?.work
            this.works.set(task, { at: this.now(), work })
            // Said only where it moved: a look every ten seconds is not news.
            if (JSON.stringify(work) !== JSON.stringify(was)) this.told()
          })
          .catch(() => {})
          .finally(() => this.workLooking.delete(task))
      })
    }
    if (!seen) return null
    // What status already knows is taken from it rather than looked up again:
    // it is polled every couple of seconds anyway.
    const facts = this.facts.get(task)
    return {
      ...seen.work,
      ahead: facts?.ahead ?? seen.work.ahead,
      dirty: this.trees.get(resolve(root))?.dirty ?? seen.work.dirty,
      shared: facts ? facts.workspace === 'checkout' : seen.work.shared,
      review: review ?? seen.work.review,
    }
  }

  /**
   * What the last look at a task's work said, and nothing more.
   *
   * `actions` answers and then looks again in the background; this only ever
   * answers. Search composes what is happening for every task on every
   * keystroke, and a look is git — so what has not been looked at is `null`
   * here rather than a reason to go and find out.
   */
  seenActions(task: string): ActionsView | null {
    return this.works.get(task)?.work ?? null // never `actions`: that looks
  }

  /**
   * Something was just started in this task's tree, so look often for a
   * while: between the button and the run writing anything down there is a
   * moment, and the ten-second look would spend it saying nothing happened.
   */
  hurryUp(task: string): void {
    this.hurry.set(task, this.now() + HURRY_MS)
  }

  /**
   * What a task has changed: where it works, measured from where it branched.
   * A task names a place and a base, and the answer is about the place — so an
   * agent sharing the project's checkout sees everything uncommitted in it,
   * whoever changed it. Not looked at yet reads as none here; what the side
   * draws is `changesAt`'s answer, which can say it has not looked.
   */
  changes(task: string | null): readonly Change[] {
    if (!task) return []
    const root = this.worktrees.get(task)
    if (!root) return []
    return this.changesAt(root, this.bases.get(task) ?? null) ?? []
  }

  /**
   * What is changed in a checkout: measured from `base` where there is one, and
   * from `HEAD` — plain `git status`, in other words — where there is not.
   *
   * Keyed by the place and the base, never by a task, because a change in a
   * checkout is a change whoever made it. Keyed by a task it was nobody's: with
   * no agent in front of you there was no task to ask about, so the view read
   * nothing at all and an edit the orchestrator made by hand was invisible —
   * not stale, never looked for.
   *
   * Answers from the last look at once, and looks again in the background when
   * that is stale: the window draws four times a second and must never wait on
   * git to do it. A look that comes back the same as the last one redraws
   * nothing, like `marksAt` and `branchAt` — this is read every frame now,
   * agent or not, so a beat that always redraws would be a beat that never rests.
   * And a look asks git only where the checkout has moved (`CheckoutGate`).
   * `null` until a look has answered, which the side draws as `…`, never as
   * "nothing changed".
   */
  changesAt(root: string | null, base: string | null): readonly Change[] | null {
    if (!root) return []
    const key = JSON.stringify([root, base])
    const at = this.changed.at(key)
    if ((at === null || this.now() - at >= LISTING_MS) && !this.looking.has(key)) {
      this.lookSoon(`changes\0${key}`, async () => {
        if (this.looking.has(key)) return
        this.looking.add(key)
        const named = this.changed.named(key)
        // The files git does not track are status's to say, where it looks at this tree.
        const asks = !this.trees.has(resolve(root))
        const looked = await this.gate
          .ask(`changes\0${key}`, root, named, this.now(), () => changesIn(root, base, asks))
          .catch(() => null)
          .finally(() => this.looking.delete(key))
        // Still standing is a look that was had: not again until it is stale.
        if (looked !== null && this.changed.keep(key, looked, this.now())) this.told()
      })
    }
    return this.changed.answer(key, this.trees.get(resolve(root))?.untracked)
  }

  /** A task's branch, its project, and how many commits it has that its base does not. */
  factsOf(task: string): {
    project: string
    branch: string
    ahead: number | null
    /** Where it works: the project's checkout with the others, or a worktree of its own. */
    workspace: 'checkout' | 'worktree'
    /** Where the work came from: an issue, a trace. */
    links: readonly { title: string; url: string }[]
  } | null {
    return this.facts.get(task) ?? null
  }

  /** One file's diff, from a root and a base like `changesAt` and `marksAt` (`diffIn`). */
  diffAt(root: string, base: string | null, path: string): Promise<string | null> {
    return diffIn(root, base, path)
  }

  /** The branch a task's changes are counted against: `main`, usually. */
  baseOf(task: string | null): string | null {
    return task ? (this.bases.get(task) ?? null) : null
  }

  /** What you have told Tade that applies to a project, and is still told to anybody. */
  notes(project: string | null): NoteShown[] {
    return notesShown(this.opts.client.recallAll(), project)
  }

  /** What the agents did, over the whole journal: the Usage page's turns, questions and commits. */
  get activity(): ActivityFold {
    return this.did
  }

  /** Every `usage` line the journal holds, merged, for the Spend page's own ranges. */
  get spending(): UsageFold {
    return this.usage
  }

  /** When a task's agent last began a state, out of the journal, or null (`StateSince`). */
  stateSince(task: string): number | null {
    return this.began.of(task)
  }

  /** How long every run there has been took, for the Spend page to ask of its own ranges. */
  get runs(): RuntimeFold {
    return this.runtime
  }

  /** What an agent last said it runs on. */
  vitals(task: string | null): {
    model: string | null
    thinking: string | null
    contextPercent: number | null
    contextTokens?: number | null
  } | null {
    const vitals = task ? this.opts.client.vitals(task) : null
    return vitals
      ? {
          model: vitals.model,
          thinking: vitals.thinking,
          contextPercent: vitals.contextPercent,
          contextTokens: vitals.contextTokens,
        }
      : null
  }

  /**
   * What has been spent since midnight, in total and by task.
   *
   * Folded once per event rather than once per frame. `spendFrom` is pure and
   * `usage` is only ever added to, so the same count of events over the same day
   * is the same answer — and this is read from `facts()`, which is four times a
   * second, over every usage event there has ever been. Twenty-four thousand of
   * them was 3% of a core spent re-deriving a number that only moves when an
   * agent spends something, and on an idle window nothing ever does. The list
   * is the whole journal now, which makes the kept fold worth more rather than
   * less: it is the Spend page's longest range that put it there. Null until
   * the lists are read: what was spent is unknown then, never nothing.
   */
  spendToday(): SpendReport | null {
    if (!this.read) return null
    const since = startOfToday(this.now())
    const spent = this.spent
    if (spent && spent.since === since && spent.of === this.usage.size) return spent.report
    // Priced the same way the Spend page prices it, so the strip's figure and
    // the page's are one number: a harness that says it prices nothing still
    // has a rate for the model it ran on.
    const report = spendFrom(this.usage.events, {
      since,
      prices: pricesFrom(this.opts.config.prices),
      accounts: this.opts.config.accounts,
      renamed: (name) => this.opts.client.accountNow(name),
    })
    this.spent = { since, of: this.usage.size, report }
    return report
  }

  /**
   * Each API key's Tade spend beside its provider's own cached figure. The
   * journal fold is kept like `spendToday`; the network reading is `KeyReadings`',
   * on a five-minute clock and never waited for here. Null until the journal
   * has been read, which is unknown rather than no keys.
   */
  /** What this machine's keys are, as last read (provider and where, never a key): empty before. */
  keyReadingsHeld(): readonly KeyReading[] {
    return this.keyReadings?.readings ?? NO_KEY_READINGS
  }

  apiKeySpend(): readonly KeySpend[] | null {
    if (!this.read) return null
    const now = this.now()
    const since = startOfToday(now)
    const readings = this.keyReadings?.readings ?? NO_KEY_READINGS
    const kept = this.keyFold
    if (kept && kept.since === since && kept.of === this.usage.size && kept.readings === readings) {
      return kept.rows
    }
    const rows = keySpendFrom(this.usage.events, readings, {
      now,
      prices: pricesFrom(this.opts.config.prices),
      accounts: this.opts.config.accounts,
      renamed: (name) => this.opts.client.accountNow(name),
    })
    this.keyFold = { since, of: this.usage.size, readings, rows }
    return rows
  }

  /**
   * What each task has spent over its whole life, folded from every `usage`
   * line the journal holds for it across every model, and the usage of the turn
   * in flight the supervisor holds and has not written yet (`heldSpend`) —
   * which is the whole of a first turn, so without it a working agent's row
   * said no tokens until its turn ended. A live session may move that total
   * forward, but never backwards: the journal remains the answer when the
   * session is empty or has gone.
   *
   * An agent's row is about that agent, and an agent is not a day. The day's figure stays the
   * strip's and the Spend page's, which say their range. Kept by the journal's size and the live
   * sessions' identity, so an unchanged frame hands back the same object; null until the lists are
   * read, which is unknown and never nought.
   */
  spendByTask(): SpendReport['byTask'] | null {
    if (!this.read) return null
    const workers = this.opts.client.workers
    const sessions = workers?.sessionSpend?.() ?? NO_SESSIONS
    const held = workers?.heldSpend?.() ?? NO_HELD
    const journal = this.journalSpendByTask()
    const kept = this.spentEver
    // A live session's total moves several times a second while agents work:
    // that is an overlay on the journal's fold, never a reason to fold it again.
    if (kept && kept.journal === journal && kept.sessions === sessions && kept.held === held) {
      return kept.byTask
    }
    const merged = { ...journal }
    const inFlight = Object.values(held).flat()
    if (inFlight.length > 0) {
      const { byTask: flying } = spendFrom(inFlight, {
        since: 0,
        prices: pricesFrom(this.opts.config.prices),
        accounts: this.opts.config.accounts,
      })
      for (const [task, spend] of Object.entries(flying)) {
        const was = merged[task]
        merged[task] = was ? plusSpend(was, spend) : spend
      }
    }
    for (const [task, usage] of Object.entries(sessions)) {
      const session = spendInSession(usage)
      if (sessionMovesForward(merged[task], session)) merged[task] = session
    }
    this.spentEver = { journal, sessions, held, byTask: merged }
    return merged
  }

  /** The journal's usage folded by task, again only for the tasks a new line named. */
  private journalSpendByTask(): SpendReport['byTask'] {
    const kept = this.spentByTask
    const config = this.opts.config
    if (kept && kept.of === this.usage.size && kept.config === config) return kept.byTask
    const window = { since: 0, prices: pricesFrom(config.prices), accounts: config.accounts }
    let byTask: SpendReport['byTask']
    if (!kept || kept.config !== config) {
      byTask = spendFrom(this.usage.events, window).byTask
    } else {
      const moved = this.spendMoved
      const lines = this.usage.events.filter((event) => event.task && moved.has(event.task))
      const fresh = spendFrom(lines, window).byTask
      byTask = { ...kept.byTask }
      for (const task of moved) {
        const spend = fresh[task]
        if (spend) byTask[task] = spend
        else delete byTask[task]
      }
    }
    this.spendMoved = new Set()
    this.spentByTask = { of: this.usage.size, config, byTask }
    return byTask
  }

  /**
   * How long the agents have run since midnight, in total and by task.
   *
   * Kept as `spendToday` is, over every run event there has ever been: the
   * same events over the same day are the same answer — except that a run
   * still going counts up with the clock. It is drawn to the second, so while
   * one runs it is folded again each second, and never while none does. Null
   * until the lists are read, as `spendToday` is.
   */
  runtimeToday(): RuntimeReport | null {
    if (!this.read) return null
    const now = this.now()
    const since = startOfToday(now)
    const ran = this.ran
    const still =
      ran?.since === since &&
      ran.of === this.runtime.size &&
      (!ran.report.total.running || Math.floor(ran.at / 1000) === Math.floor(now / 1000))
    if (ran && still) return ran.report
    const report = this.runtime.report({ since, now })
    this.ran = { since, of: this.runtime.size, at: now, report }
    return report
  }

  /**
   * How long each task's agents have worked, over its whole life, and when its
   * turn under way began (`RuntimeFold.workedByTask`): what an agent's lane
   * says as `worked 15m 10s` and `turn 2m 4s`, for the surfaces that do not
   * draw its lane (the away view). Kept as `spendByTask` is, by the count of
   * run lines folded — the clock is the reader's to add. Null until the lists
   * are read: unknown, never nought.
   */
  workedByTask(): ReadonlyMap<string, TaskWorked> | null {
    if (!this.read) return null
    const kept = this.workedEver
    if (kept && kept.of === this.runtime.size) return kept.byTask
    const byTask = this.runtime.workedByTask()
    this.workedEver = { of: this.runtime.size, byTask }
    return byTask
  }

  /** The current or latest run of each task, with the moment its present state began. */
  runByTask(): ReadonlyMap<string, TaskRun> | null {
    if (!this.read) return null
    const kept = this.runEver
    if (kept && kept.version === this.runVersion) return kept.byTask
    const byTask = new Map<string, TaskRun>()
    for (const [task, run] of this.runtime.latestRunsByTask()) {
      byTask.set(task, { ...run, stateSince: this.began.of(task) })
    }
    this.runEver = { version: this.runVersion, byTask }
    return byTask
  }

  /** A rendered snapshot of a lane's screen, or nothing if it has none. */
  async capture(lane: string | null, lines: number, styled = false): Promise<string> {
    if (!lane) return ''
    try {
      return await this.opts.client.capture(lane as never, lines, styled)
    } catch {
      // A lane that just exited is not an error worth showing.
      return ''
    }
  }

  /**
   * How far back a lane can be read, and where typing appears in it — what a
   * scrollbar and a cursor are drawn from. Nothing when it has no lane, or
   * when the lane went away while we asked.
   */
  async screen(lane: string | null): Promise<LaneScreen | null> {
    if (!lane) return null
    try {
      return await this.opts.client.screen(lane as never)
    } catch {
      return null
    }
  }

  /**
   * Ask everything again. Never throws: the window must keep drawing.
   *
   * A look somebody asked for is news whatever it finds, as every look was:
   * whoever asks has usually just changed something on screen and is waiting
   * on it. Only the beat's own (`asked: false`) is held to having found
   * something the last look did not.
   *
   * **A look somebody asked for begins after they asked.** Almost every
   * caller has just written something — a park, a wait, a task — and reads it
   * back, and the look under way may have read the task files before that was
   * written: handing it back answered with the world as it was, so a park
   * read back as not parked under load. That look is waited out and a new one
   * asked for; one begun since by somebody else is as good as new. The beat's
   * own shares whatever is under way.
   */
  async refresh(asked = true): Promise<void> {
    // What is on screen, asked about again (`keepAsking`) — every beat, even
    // one a slow look is still answering — and a reading that threw is said.
    for (const ask of this.asking.values()) {
      try {
        ask()
      } catch (err) {
        this.opts.onWarning?.(err instanceof Error ? err.message : String(err))
      }
    }
    const under = asked ? this.refreshing : null
    if (under) await under
    // After the look under way, which would otherwise take it as its own news.
    if (asked) this.answered = null
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null
      // After the refresh is let go of, so whoever waited on `looked` and asks
      // again is asking for a new look rather than handed this one.
      if (this.seen) this.landed()
    })
    return this.refreshing
  }

  /**
   * The lower pane's tabs (`tabsFrom`), said only where they moved, like the
   * tasks. Read off the registry as they are said, never as a look began: the
   * window asks the moment it opens one, and a look begun before that must
   * not take the tab away again.
   */
  tabsNow(): void {
    const tabs = tabsFrom(this.opts.client.lanes())
    if (JSON.stringify(tabs) === this.tabs) return
    this.tabs = JSON.stringify(tabs)
    this.opts.onTerminals?.(tabs)
  }

  /**
   * Look in a moment rather than at the next beat: something happened here that
   * moves how a task stands (`look-soon.ts`). Any number of asks before it
   * begins are that one look. Timed by the clock, not the app's: how often
   * this machine may be asked is the question, and a test's clock stands still.
   */
  soon(): void {
    if (this.soonTimer !== null || this.timer === null) return
    this.soonTimer = setTimeout(
      () => {
        this.soonTimer = null
        this.soonAt = Date.now()
        // One begun before whatever this is for may have read it as it was: waited out, and asked again.
        const under = this.refreshing
        if (under === null) void this.refresh(false)
        else void under.then(() => this.refresh(false))
      },
      lookIn(Date.now(), this.soonAt),
    )
    this.soonTimer.unref?.()
  }

  /** Once a second at most, one redraw for every row whose current run is still open. */
  private tickRuntime(): void {
    const second = Math.floor(this.now() / 1000)
    if (second === this.runtimeSecond) return
    this.runtimeSecond = second
    if (this.runtime.openRuns.some(({ task }) => task !== null)) this.opts.onChange?.()
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.runtimeTimer) clearInterval(this.runtimeTimer)
    this.runtimeTimer = null
    if (this.soonTimer) clearTimeout(this.soonTimer)
    this.soonTimer = null
    if (!this.opts.status) await this.looker.close()
  }

  private async doRefresh(): Promise<void> {
    // Asked, never awaited: a provider's answer lands between status looks.
    this.keyReadings?.beat(this.now())
    this.lookAtWhatLanded()
    this.letGoOfLate()
    try {
      const [answer, pending, lanes] = await Promise.all([
        livenessTableFrom(this.opts.client).then((table) =>
          this.looker.collect({
            config: this.opts.config,
            now: this.now(),
            home: this.opts.home,
            tadeHome: this.opts.tadeHome,
            // A user's own Tade on a server with users reads their tasks alone.
            ...(this.opts.client.scope ? { whose: { ...this.opts.client.scope } } : {}),
            pr: false,
            // Every beat, and held a while by whoever looks (`PORTS_MS`): a dev server's link.
            ports: true,
            cwd: this.opts.cwd,
            lanes: table,
            // Whose processes the look reads fresh and hands back.
            window: process.pid,
          }),
        ),
        this.opts.client.pendingApprovals(),
        this.opts.client.lanes(),
        // Beside the look rather than before it: whether a task is done and
        // whether queued work has started are folded out of the lists.
        this.reading,
      ])
      // Unknown is said, and the last look that could stands in, with this window's own
      // approvals and lanes: never an empty world. Before any look, `unknown` stays.
      if (!answer.known) this.opts.onWarning?.(answer.why)
      else if (answer.processes) this.opts.onProcesses?.(answer.processes)
      const seen = answer.known ? answer.workspace : this.seen
      if (!seen) return
      this.seen = seen
      // What a gate holds, said on its tasks: being checked, or waiting on its verdict.
      const workspace = withGates(seen, this.gates, this.now())
      this.gatedSeen = workspace
      this.approvals = pending
      for (const project of workspace.projects) {
        for (const task of project.tasks) {
          this.worktrees.set(task.id, task.worktree)
          if (task.git?.baseRef) this.bases.set(task.id, task.git.baseRef)
          this.facts.set(task.id, {
            project: project.name,
            branch: task.branch,
            ahead: task.git?.ahead ?? null,
            workspace: task.workspace === 'checkout' ? 'checkout' : 'worktree',
            links: task.links ?? [],
          })
          const worked = (task.git?.dirty.length ?? 0) > 0 || (task.git?.ahead ?? 0) > 0
          // Only an agent with a worktree of its own: the checkout's branch is everyone's.
          if (!task.branch && worked && task.workspace !== 'checkout') {
            this.opts.onWork?.({
              id: task.id,
              project: project.name,
              worktree: task.worktree,
              title: task.title ?? task.id.split('/').at(-1) ?? task.id,
            })
          }
        }
      }
      this.tabsNow()
      this.met = []
      this.queue = []
      this.states = new Map()
      this.upstreams = new Map()
      for (const project of workspace.projects) {
        for (const task of project.tasks) {
          this.states.set(task.id, { state: task.state, reason: task.reason })
          this.upstreams.set(task.id, {
            workspace: task.workspace === 'checkout' ? 'checkout' : 'worktree',
            branch: task.branch,
            head: task.git?.head ?? null,
            done: task.done ?? 'said',
          })
          // Never what has started, here or in a box, nor what the journal
          // calls finished: on a server, both were queued for good and
          // "started" again on every restart.
          if (task.start && !this.started.has(task.id) && !this.finished.has(task.id)) {
            // `parked` comes from the task file rather than from `state`,
            // which a merge is ahead of: the queue's rule needs the told fact.
            const preview: ModelPreview = (...args) => this.opts.client.plannedAgentModel(...args)
            const planned = queuedRoute(task, preview)
            this.queue.push({
              task: task.id,
              project: project.name,
              parked: task.parked === true,
              start: task.start,
              ...(task.by ? { by: task.by } : {}),
              ...(task.needs?.length ? { needs: task.needs } : {}),
              ...(planned ? { planned } : {}),
              runs: queuedRuns(task, preview),
            })
          }
          const rule = task.done
          if (!rule || this.finished.has(task.id)) continue
          const facts = {
            state: task.state,
            reason: task.reason,
            workspace:
              task.workspace === 'checkout' ? ('checkout' as const) : ('worktree' as const),
            worked: this.worked.has(task.id),
            settled: this.settled.has(task.id),
            turning: task.agents.some((a) => a.turn === 'running' && a.alive !== false),
            idle: task.agents.some((a) => a.turn === 'idle' && a.alive !== false),
          }
          if (ruleMet(rule, facts)) this.met.push({ task: task.id, rule })
        }
      }
      this.readClosedQueue(new Set(workspace.projects.map((project) => project.name)))
      const facts = this.queueFacts()
      const queued = new Map<string, QueuedView>()
      const placed = placedFrom(this.queueEvents)
      for (const item of this.queue) {
        const at = item.start.at ? Date.parse(item.start.at) : Number.NaN
        const why = placed.get(item.task)
        queued.set(item.task, {
          state: queueStateOf(item, facts),
          after: item.start.after,
          prompt: item.start.prompt,
          touches: item.start.touches,
          at: Number.isFinite(at) ? at : null,
          ...(why ? { placed: why } : {}),
          ...(item.planned ? { planned: item.planned } : {}),
        })
      }
      // News is a look that says something the last did not. One that found
      // what the last found keeps `revision`, so every answer kept on it stays
      // kept, and is drawn by nobody: it was ~0.7 frames a second on a window
      // nobody touched. `generatedAt` is the one part of a look that always moves.
      const snapshots = snapshotsFrom(
        workspace,
        pending,
        lanes,
        this.held(),
        queued,
        this.opts.client.unheard?.() ?? new Map(),
        await this.gateRows(),
      )
      const said = JSON.stringify([{ ...workspace, generatedAt: '' }, pending, snapshots])
      const moved = said !== this.answered
      if (moved) {
        this.answered = said
        this.revisions++
        this.snapshots = snapshots
        this.reshow()
        this.trees = treesFrom(workspace, this.trees)
        const warned = saidOnce(this.warned, workspace.warnings)
        this.warned = warned.standing
        for (const warning of warned.fresh) this.opts.onWarning?.(warning)
      }
      this.forgetGone()
      this.opts.onTasks?.(this.shown, moved)
    } catch (err) {
      this.opts.onWarning?.(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Write down commits and check runs that have landed since the last look.
   *
   * Opening the window is not the only time work gets committed: agents commit
   * all morning, and a page that only learns about it at the next open says
   * "nothing committed in this window" on a window full of commits. `git log`
   * is a query and both records are keyed — by sha, by run id — so looking
   * again is idempotent and only ever adds.
   *
   * On its own slow beat, because this shells out to git per project and the
   * refresh beat is two seconds. Nothing waits on it and nothing fails
   * because of it: counting what was produced may never be why the window
   * stops drawing.
   *
   * One at a time, and the minute counted from when the last one finished: on
   * a stalled machine a look outlasted its minute, and a new one every minute
   * beside it piled looks up on the machine least able to carry them.
   */
  private lookAtWhatLanded(): void {
    if (this.landing) return
    if (this.now() - this.lookedAtLanded < LANDED_MS) return
    this.landing = this.landOnce().finally(() => {
      this.lookedAtLanded = this.now()
      this.landing = null
    })
  }

  private async landOnce(): Promise<void> {
    // Through a promise rather than straight at it: a client that cannot do
    // this at all must be a look that found nothing, not an unhandled throw
    // out of the frame loop.
    await Promise.resolve()
      .then(() => this.opts.client.lookAtCommits())
      .catch(() => {})
    await Promise.resolve()
      .then(() => this.opts.client.lookAtChecks())
      .catch(() => {})
    // A worktree's setup stopped at its deadline, as its lane wrote it: a read per agent lane.
    await Promise.resolve()
      .then(() => this.opts.client.lookAtSetups())
      .catch((err: unknown) =>
        this.opts.onWarning?.(
          `Could not look for worktree setups stopped at their deadline, so one would not be written down: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
    // An agent working with nobody listening for its calls, found and mended
    // on the same minute: a `stat` per agent lane (`unheard.ts`).
    await Promise.resolve()
      .then(() => this.opts.client.mendChannels())
      .catch((err: unknown) =>
        this.opts.onWarning?.(
          `Could not look for agents nobody is listening to, so one cut off from Tade would not be found or mended: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }

  private record(event: TadeEvent): void {
    this.revisions++
    // A finish is among them once it may be said (`sayFinished`).
    if (event.type !== 'task_done') this.journal.push(event)
    this.usage.add(event)
    this.did.add(event)
    if (event.type === 'usage' && event.task) this.spendMoved.add(event.task)
    if ((RUNTIME_READS as readonly string[]).includes(event.type)) {
      this.runtime.add(event)
      this.began.add(event)
      this.runVersion++
    }
    if (event.task && event.type === 'task_done') {
      for (const [task, done] of finishedFrom([event])) this.finished.set(task, done)
      this.finishes++
      this.runVersion++
    }
    gateStep(this.gates, event, this.gatedBy)
    closeStep(this.closes, event)
    for (const task of settledFrom([event])) this.settled.add(task)
    if (event.task && event.type === 'run_started') {
      this.worked.delete(event.task)
      this.settled.delete(event.task)
    }
    if (event.task && agentStarted(event)) this.started.add(event.task)
    boxStep(this.boxes, event)
    if (event.task && event.type === 'turn_done') this.worked.add(event.task)
    if (SCHEDULE_LINES.includes(event.type)) this.schedules.add(event)
    else if (event.type !== 'task_done' && (QUEUE_READS as readonly string[]).includes(event.type))
      this.queueEvents.push(event)
    if (aboutRoot(event)) this.roots.push(event)
    if (inboxReads(event) && event.type !== 'task_done') this.inbox.push(event)
    if (overrideLine(event)) this.overrides.push(event)
    if (this.journal.length > JOURNAL) this.journal.splice(0, this.journal.length - JOURNAL)
    // Whoever opened or closed it — the window, a device, the orchestrator — the tabs say so now.
    if (LANE_MOVED.has(event.type)) this.tabsNow()
    if (LOOKS_AT.has(event.type)) this.soon()
    this.opts.onEvent?.(event)
    if (!event.task) return
    if (event.type === 'task_done') this.unsaid.set(event.task, event)
    this.sayFinished(event.task, event)
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  /**
   * The closed projects' queued work, read beside the look and never in its
   * way: at most once a minute, one read at a time, and what it finds is kept
   * for the next beat to carry. Nothing awaits it, so its trouble is said here.
   */
  private readClosedQueue(open: ReadonlySet<string>): void {
    const now = this.now()
    if (this.closedReading || now - this.closedAsked < CLOSED_QUEUE_MS) return
    this.closedReading = true
    this.closedAsked = now
    const warn = (why: string) => this.opts.onWarning?.(why)
    // What started, or finished, is not queued, closed or open (`doRefresh`).
    const notQueued = new Set([...this.started, ...this.finished.keys()])
    void closedQueued(this.opts.tadeHome, open, notQueued, warn)
      .then(
        (counts) => {
          this.closedQueue = counts
        },
        (problem: unknown) => warn(problem instanceof Error ? problem.message : String(problem)),
      )
      .finally(() => {
        this.closedReading = false
      })
  }
}

/** Why each task taken from another machine was placed here, where the take said (`placed`). */
const placedFrom: (events: readonly TadeEvent[]) => ReadonlyMap<string, string> = foldOf(
  () => new Map<string, string>(),
  (out, event) => {
    if (event.type !== 'task_taken' || !event.task) return
    if (typeof event.detail.placed === 'string') out.set(event.task, event.detail.placed)
  },
)

/**
 * The warnings of a look that were not standing at the last, and every one
 * standing now: a warning is said when it appears and not again while it
 * stays, and one that went away is forgotten, so it is said if it comes back.
 */
export function saidOnce(
  standing: ReadonlySet<string>,
  now: readonly string[],
): { fresh: string[]; standing: ReadonlySet<string> } {
  const next = new Set(now)
  return { fresh: [...next].filter((one) => !standing.has(one)), standing: next }
}
