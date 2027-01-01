import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import {
  type Approval,
  type ApprovalSettings,
  type Asker,
  type BackgroundWork,
  type Caution,
  decideApproval,
  type Gated,
  type HeadMove,
  type InLaneKind,
  modelDetail,
  modelIdentity,
  type PastLimit,
  syncToldSays,
  type TadeEvent,
  type TaskId,
  type ThinkingLevel,
  type Tier,
  trailerWarning,
  usageGrainOf,
  usageKeyOf,
  usageMerged,
  type Wrote,
  withCaution,
  withMove,
  withoutMove,
} from '@tade/core'
import {
  commandIn,
  type PermissionDecision,
  PermissionNotPendingError,
  type RunId,
  type SessionUsage,
  type SkillSaid,
  type WorkerAdapter,
  type WorkerExtras,
  type WorkerHandle,
  type WorkerImage,
  type WorkerModel,
  WorkerNotFoundError,
  WorkerRefusedError,
  type WorkerSignal,
} from '@tade/harnesses-core'
import { type AgentTurns, agentTurns, noReporter, type Reporter, scrub } from '@tade/telemetry'
import { checksQueueWait, externalProblem } from './bump-detectors.ts'
import { handedOver, type VersionsKept } from './document-versions.ts'
import { type Doing, Doings, type TurnEnd } from './doing.ts'
import { doneSays, finishOnce } from './done-once.ts'
import type { EventStore } from './events.ts'
import { adapterParts } from './harnesses.ts'
import { HeldMoves, heldMoveError } from './held-moves.ts'
import { PERSON_ANSWERED, personAnswered, plainWords, sameWords } from './person-answered.ts'
import type { ThreadTurns } from './thread-asks.ts'

// Runs agents and decides what they may do. Every tool call arrives here held;
// the approval policy answers it, and the log records what happened either
// way — including in bypass mode, where nothing is ever held up but the
// journal still knows a force push went through.

/** How long, and how many, of what Tade said to a run are kept to tell its words from the person's. */
const TOLD_KEPT_MS = 60 * 60_000
const TOLD_KEPT = 20

/**
 * How long a call must have run already before a plain steer said behind it says it waits. A
 * minute: shorter than that, the call is a read or a quick command, and the steer is read in
 * seconds; past it, the call may be a suite (the one on 29 December ran 25 minutes).
 */
export const WAIT_SAID_MS = 60_000
/**
 * How long a plain steer may wait unread before the orchestrator is told, once, naming the task,
 * the wait and what runs. Five minutes: past any build or test run that ends on its own in good
 * time, and short enough that a change of plan said behind a suite reaches it well before the
 * suite ends. Never acted on by itself: saying it again with `now` is the sender's choice.
 */
export const UNREAD_TOLD_MS = 5 * 60_000
/** How many unread steers are kept per run: older ones are said by their newer ones' wait. */
const UNREAD_STEERS_KEPT = 8

/** What one task's agent has been doing (`WorkerSupervisor.doingByTask`). */
interface DoneBy {
  task: string
  run: string
  did: Doing[]
  ends: TurnEnd[]
  /** The call it is writing now, which has not begun. Absent for none. */
  next?: { at: number; tool: string }
}

/** A call a run has under way (`Doings.running`): what a steer said behind it waits for. */
export interface Behind {
  tool: string
  about: string
  since: number
}

/** A plain steer said behind a call that has run `WAIT_SAID_MS` already: what its answer says. */
export interface SteerWaits extends Behind {
  /** When the steer was said. */
  at: number
}

/** A plain steer still unread `UNREAD_TOLD_MS` after it was said (`steersUnread`). */
export interface SteerUnread {
  task: TaskId | null
  run: string
  at: number
  words: string
  /** What its agent is still running, where it is in a call; null where it is not. */
  behind: Behind | null
}

interface UnreadSteer {
  words: string
  at: number
  behind: Behind | null
  told: boolean
}

export interface StartRunRequest {
  task: TaskId
  cwd: string
  prompt: string
  size?: import('@tade/core').TaskSize
  run?: RunId
  model?: WorkerModel
  /** Policy boundary: writes inside routine, outside not. Empty is none (`chats.ts`); `cwd` unless said. */
  worktree?: string
  /** What extensions add to it: instructions, tools, harness-native pieces. */
  extras?: WorkerExtras
  /** The harness it runs in — `harness@account` for an account's — the default one unless said. */
  harness?: string
  /** The account it runs as, when not its harness's own sign-in. */
  account?: string
  /** How hard it thinks from its first turn; the harness's default unless said. */
  thinking?: ThinkingLevel
  /** Pictures to send with the opening prompt. */
  images?: readonly WorkerImage[]
  /**
   * Brought back in the place of an agent whose lane went: when that lane's
   * tab was first opened, so its tab goes back where it was (`LaneRecord.openedAt`).
   */
  openedAt?: number
  /**
   * A person asked for this start, so it goes past its project's
   * `max_parallel` rather than being refused (`guardParallel`).
   */
  pastLimit?: boolean
  /** Tade brought it back by itself and nobody asked it for anything (`run_started`'s `back`). */
  back?: boolean
  /** Written by the workbench when it did: the limit, and how many now run. */
  over?: PastLimit
  /** Which of its project's links it starts on, and those passed over with why (`link-start.ts`). */
  link?: { at: number; skipped: readonly string[] }
  /**
   * Who writes down what its model calls cost. `egress` for a run behind the
   * egress proxy on a key route: the proxy sees every call — subagents and a
   * harness's background calls too — and writes a `usage` line for each, so
   * the harness's own figure is not written, or `spendFrom` would count every
   * call twice (egress spike, correction 3). The harness's own unless said,
   * which is also a subscription's, where the proxy only tunnels and sees
   * nothing.
   */
  spentBy?: SpentBy
}

/** Who writes down what a run's model calls cost (`StartRunRequest.spentBy`). */
export type SpentBy = 'harness' | 'egress'

/** An agent running one of Tade's extension tools. */
export interface ExtensionCall {
  run: RunId
  task: TaskId
  /** Where it works, which is where the tool works on its behalf. */
  cwd: string
  tool: string
  input: Record<string, unknown>
  callId: string
  /** Aborted when the agent gives the call up: what the tool started can stop. */
  signal?: AbortSignal
}

export interface PendingApproval {
  run: RunId
  task: TaskId
  requestId: string
  tool: string
  /** Exact enough to read back before approving. */
  summary: string
  tier: Tier
  rule: string
  reason: string
  at: number
}

export interface WorkerSupervisorOptions {
  /** Tade's home: where a task's own file is, and so what it says it produces. */
  home: string
  /** The adapter for the default harness. */
  adapter: WorkerAdapter
  /** Every harness's adapter, by id, for agents on another one. */
  adapters?: Readonly<Record<string, WorkerAdapter>>
  log: EventStore
  /** What is kept of a document at each handoff (`document-versions.ts`); every version unless said. */
  versions?: () => VersionsKept
  /** Which gate checks a project's finished work, as the window says now (`Workbench.gated`). */
  gated?: () => Gated
  approvals: ApprovalSettings
  /** An agent said what its work is called. */
  onTitle?: (task: TaskId, title: string, named: boolean) => void
  /**
   * An agent called an extension tool. Whatever this answers — or the reason
   * it threw — goes back to the agent as the tool's result.
   */
  onExtensionCall?: (call: ExtensionCall) => Promise<string>
  /**
   * What a run is doing may read differently now — a signal was heard about
   * it. For whoever tells somebody else what this supervisor holds (a node
   * telling its server, `@tade/node`); nothing here waits on it.
   */
  onChanged?: (run: RunId) => void
  onBoundary?: (task: TaskId) => void
  /** What an agent is to be told of files it just wrote (`ExtensionHost.wroteSays`), or null. */
  wroteSays?: (about: {
    task: TaskId
    cwd: string
    paths: readonly string[]
    before: readonly string[]
  }) => Promise<string | null>
  /**
   * Each agent's turns, for what it was asked in a thread (`thread-asks.ts`): one begun, words it
   * has read, one ended with the last thing it said in it — which a thread's own agent says in
   * its thread (design §4.3) — and the agent gone. Never awaited; what fails is its own to say.
   */
  threadAsks?: ThreadTurns
  /** Where Tade's own trouble goes, and what times its agents' turns. */
  report?: Reporter
  /**
   * The checks rule, asked about a call the policy would otherwise let
   * through: a push with nothing green behind it comes back refused, with
   * what is missing. Absent means no rule, which is what a window without a
   * config has.
   */
  checks?: (call: {
    task: string | null
    project: string | null
    worktree: string
    tool: string
    input: Readonly<Record<string, unknown>>
  }) => Promise<{ allow: true; note?: string } | { allow: false; reason: string }>
  /**
   * A second reading of a command the rules did not name, asked with the agent
   * held at it. It may only ever come back stricter, and it is given a
   * deadline by whoever answers it: nothing here waits on it twice, and a run
   * that goes away while it is being asked is answered as if nobody read it.
   * Absent means nobody reads them, which is what Tade does on its own.
   */
  caution?: (call: {
    task: string
    project: string
    worktree: string
    tool: string
    command: string
    input: Readonly<Record<string, unknown>>
    decided: { tier: Tier; rule: string; reason: string }
    signal: AbortSignal
  }) => Promise<{ caution: Caution | null; problems: readonly string[] }>
}

interface RunState {
  handle: WorkerHandle
  /** The harness this run is in, which answers everything said to it. */
  adapter: WorkerAdapter
  task: TaskId
  worktree: string
  /**
   * Which sign-in and provider this run is on. Kept beside the adapter because
   * an adapter is made per account and does not carry either in its id — and
   * the Spend page's harness, account and provider facets are folds over what
   * the journal was told, so a fact not written down at the time is a facet
   * that can only ever say *not recorded* about the work already done.
   */
  facts: { harness: string; account: string | null; provider: string | null }
  /** Who writes its spend down: where it is the egress proxy, its harness's `usage` is not written. */
  spentBy: SpentBy
  /**
   * The model it last said it was on, by its own name — so `run_model` is
   * written when that changes and not once a turn. Null until anybody has
   * said, which is what a run started with no model asked for looks like.
   */
  model: string | null
  stop: () => void
  /**
   * Which start of this run id it is (`startOf`). A run id is its lane's, so
   * moving an agent to another account starts the same id again — and the lane
   * that was closed for it says it ended only after `close()` has returned
   * (the pty driver), by which time the new start may hold the id. On
   * 2026-11-25 that late exit ended four moved agents' new runs: the window let
   * go of them and closed their sockets while their lanes worked on, and every
   * Tade call they made for four hours was "Tade isn't open".
   */
  start: number
}

/** Counted across every supervisor, so a start is never mistaken for another's. */
let starts = 0

export type { Doing, TurnEnd } from './doing.ts'

/** What an agent has up in its own lane: a question it asked, which waits on its answer. */
export interface UpInLane {
  asks: string
  form: boolean
  /** Which of the three it is: what `inLaneReason` says of it. */
  kind: InLaneKind
}

/**
 * What a tool call was about, in one line that is the same every time the same
 * call is made — which is what makes a repeat countable without reading it.
 */
export function aboutToolCall(input: unknown): string {
  const said = (input ?? {}) as Record<string, unknown>
  for (const key of ['command', 'script', 'cmd', 'path', 'file_path', 'filePath', 'file']) {
    const value = said[key]
    if (typeof value === 'string' && value.length > 0) return short(value)
  }
  const pattern = said.pattern ?? said.query
  if (typeof pattern === 'string' && pattern.length > 0) return short(pattern)
  return short(JSON.stringify(clipped(input)))
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 160 ? `${flat.slice(0, 159)}…` : flat
}

/** What an agent is running on right now, as it last said. Never journalled. */
export interface RunVitals {
  model: string | null
  /** How hard it is thinking, as the harness took the level it was given. */
  thinking: string | null
  contextTokens: number | null
  contextPercent: number | null
  retuneOperation?: string
}

export class WorkerSupervisor {
  private readonly home: string
  private readonly adapter: WorkerAdapter
  /** By harness, and by `harness@account` for an account other than a harness's own. */
  private readonly adapters: Record<string, WorkerAdapter>
  private readonly log: EventStore
  private readonly versions: WorkerSupervisorOptions['versions']
  private readonly gated: WorkerSupervisorOptions['gated']
  private approvals: ApprovalSettings
  private readonly onTitle: WorkerSupervisorOptions['onTitle']
  private readonly onExtensionCall: WorkerSupervisorOptions['onExtensionCall']
  private readonly onChanged: WorkerSupervisorOptions['onChanged']
  private readonly onBoundary: WorkerSupervisorOptions['onBoundary']
  private readonly wroteSays: WorkerSupervisorOptions['wroteSays']
  private readonly threadAsks: ThreadTurns | undefined
  /** By run: the last thing a thread agent said in the turn it is in, for its thread at the end. */
  private readonly lastSaid = new Map<string, string>()
  private readonly checks: WorkerSupervisorOptions['checks']
  private readonly askCaution: WorkerSupervisorOptions['caution']
  private readonly runs = new Map<string, RunState>()
  /**
   * The ends of agents that went on their own and are still being written:
   * `detach` waits for them, so the journal a closing window shuts after it
   * has every `run_exited` — the lane that ended is told with `void`, and an
   * end let go of mid-way was one written to a journal already closed.
   */
  private readonly ending = new Set<Promise<void>>()
  /**
   * Starts under way: `detach` waits for them before it lets go, or one that
   * finished after would put its run back into a supervisor already let go
   * of, and that run's end would be written to a journal already closed.
   */
  private readonly starting = new Set<Promise<unknown>>()
  /** Let go of by `detach`: Tade is closing, and nothing starts under it any more. */
  private letGo = false
  private readonly pendingApprovals = new Map<string, PendingApproval>()
  /** By task: what each agent last said about its model and context. */
  private readonly vitalsByTask = new Map<string, RunVitals>()
  /**
   * By task: the whole session usage its harness last said, replaced as one object so a frame
   * keeps its identity until the total moves. This is the pane footer's count, not another delta
   * to add to the journal (which would count a finished turn twice).
   */
  private sessionSpent: Readonly<Record<string, SessionUsage>> = {}
  /**
   * By run: whether the agent is in the middle of a turn, as it said. A lane
   * cannot tell — its screen changes either way — and an agent whose turn is
   * over looks, from outside, exactly like one that is thinking.
   */
  private readonly turns = new Map<string, 'running' | 'idle'>()
  /** By run: a turn begun and not ended — `turns` stays `running` through one. */
  private readonly inTurn = new Set<string>()
  /** By run: the latest problem its harness said in the turn, for an end that gives no reason. */
  private readonly problems = new Map<string, string>()
  /**
   * By run: what it left running past its turn, as a harness that can say
   * (`capabilities.background`) last said — absent for one that cannot, which
   * is not the same as nothing running.
   */
  private readonly background = new Map<string, BackgroundWork[]>()
  /**
   * By run: the usage of the turn it is in, not yet written, each line merged
   * with any alike in everything but its counts (`usageKeyOf`).
   *
   * A harness says what each message cost, and a turn is a dozen or twenty of
   * them: they were a line apiece, which is most of what a journal is.
   * Compaction folds them later, but only over the ceiling and never on the
   * newest day, and every other machine's copy then folds too (`feeds.ts`).
   * A turn's usage is written when it ends instead — or when the run stops, the
   * window lets go, or a quarter hour turns, so no line lands outside the
   * quarter hour a range could start on by more than the wait for the
   * run's next usage. What a crash loses is what was held, which opening
   * again takes back from the harness's own record where it keeps one
   * (`reconcileSpend`).
   */
  private readonly heldUsage = new Map<string, { since: number; lines: Map<string, TadeEvent> }>()
  /**
   * By task: the usage held for the turn in flight, not yet in the journal, so an
   * agent row counts it live. Replaced as one object whenever what is held moves,
   * so a frame keeps its identity until then. Unlike `sessionSpent` this needs
   * nothing new of the harness: every `usage` signal is held here already.
   */
  private heldByTask: Readonly<Record<string, readonly TadeEvent[]>> = {}
  /** Orders held lines, so a merge keeps the newer's facts (`usageMerged`). */
  private usageSeq = 0
  /**
   * By run: a question it asked a person (`asks`), with the call it belongs
   * to. Its turn is still running, and it goes nowhere until somebody answers,
   * so it is not drawn as working.
   */
  private readonly upInLane = new Map<string, { call: string; asks: string }>()
  /** By run: what each agent has been doing lately; by task, what it wrote (`doing.ts`). */
  private readonly doing = new Doings()
  /**
   * By run: plain steers its harness took and its agent has not read yet, oldest first, with what
   * was running when each was said (`steerWaits`). In memory, like `doing`: the journal has
   * `message_sent` and `message_delivered`, and this is only what the window watched between.
   */
  private readonly unreadSteers = new Map<string, UnreadSteer[]>()
  /**
   * Hard-tier requests you have already refused, per run. Asking again for the
   * same thing is refused without troubling you; asking for something else is
   * new information and gets a fresh hearing.
   */
  private readonly refused = new Map<string, Set<string>>()
  /**
   * A second reading in flight, per run: an agent that has gone is not worth
   * finishing a reading about, and whatever is answering is told to stop.
   */
  private readonly reading = new Map<string, Set<AbortController>>()
  /**
   * Extension tools an agent is waiting on, by `run:callId`: one it gives up
   * on is told to stop, rather than running on for nobody (a related
   * `checks_run` went on for fourteen minutes after Claude Code had let it go).
   */
  private readonly calling = new Map<string, AbortController>()
  /**
   * What went wrong asking for a second reading, per run, said once. A gate
   * that has stopped reading must be said — and saying it at every command an
   * agent runs is how people learn to scroll past it.
   */
  private readonly saidAbout = new Map<string, Set<string>>()
  /**
   * By run: what Tade itself said to it lately — its opening, steers, queued
   * words — so words it says the person typed are never Tade's own said back
   * (`saidByTade`): an agent cannot tell a steer from typing, and a harness
   * that tells them apart is checked here too.
   */
  private readonly toldBy = new Map<string, { words: string; at: number }[]>()

  /** By task: that its checkout moved while its agent was not at work (`held-moves.ts`). */
  private readonly moves: HeldMoves

  /** Each agent's turn while it is in it, as the work of a model. */
  private readonly timing: AgentTurns
  /**
   * When each adapter's plan reading that was last written down was said. By
   * adapter, because one is made per account and its runs share one reading.
   */
  private readonly planWritten = new WeakMap<WorkerAdapter, number>()

  constructor(opts: WorkerSupervisorOptions) {
    this.home = opts.home
    this.moves = new HeldMoves(opts.home)
    this.adapter = opts.adapter
    this.adapters = { [opts.adapter.id]: opts.adapter, ...opts.adapters }
    this.log = opts.log
    this.versions = opts.versions
    this.gated = opts.gated
    this.approvals = opts.approvals
    this.onTitle = opts.onTitle
    this.onExtensionCall = opts.onExtensionCall
    this.onChanged = opts.onChanged
    this.onBoundary = opts.onBoundary
    this.wroteSays = opts.wroteSays
    this.threadAsks = opts.threadAsks
    this.checks = opts.checks
    this.askCaution = opts.caution
    this.timing = agentTurns(opts.report ?? noReporter())
  }

  /**
   * Take charge of an agent that is about to start in a lane: open its channel,
   * subscribe, and record that it began. The lane itself is opened by whoever
   * called this, with `adapter.launchSpec()` — placing the process is the
   * driver's business, and supervising it is ours.
   */
  /**
   * Take charge of an agent that was already working when we opened.
   *
   * The same supervision, minus the claim that it started now: it did not, and
   * the journal already says when it did. Its extension is dialling for this
   * socket on a timer, so this is what lets an agent adopted from a closed
   * window be gated and steered again rather than only typed at.
   */
  async resume(request: StartRunRequest): Promise<WorkerHandle | null> {
    const run = request.run ?? ''
    if (!run || this.runs.has(run)) return null
    const adapter = this.harness(request.harness)
    const stop = adapter.onSignal(run, (signal) => {
      void this.onSignal(run, signal).finally(() => this.onChanged?.(run))
    })
    try {
      const handle = await adapter.supervise({
        run,
        task: request.task,
        cwd: request.cwd,
        prompt: '',
        alreadyRunning: true,
      })
      // Before anything else is awaited: what it missed is said once this
      // returns, and has to find the run's task here when it is.
      this.runs.set(run, {
        handle,
        adapter,
        task: request.task,
        worktree: request.cwd,
        facts: factsOf(request, adapter),
        spentBy: request.spentBy ?? 'harness',
        model: modelAsked(request),
        stop,
        start: ++starts,
      })
      return handle
    } catch {
      // A channel we cannot open means an agent we cannot gate. It carries on
      // working either way, and the journal catches up from the session file.
      stop()
      return null
    }
  }

  async start(request: StartRunRequest): Promise<WorkerHandle> {
    if (this.letGo)
      throw new Error(
        `Tade is closing and has let go of its agents: ${request.task}'s was not started`,
      )
    const starting = this.begin(request)
    this.starting.add(starting)
    try {
      return await starting
    } finally {
      this.starting.delete(starting)
    }
  }

  private async begin(request: StartRunRequest): Promise<WorkerHandle> {
    const run = request.run ?? `r_${randomUUID().slice(0, 8)}`
    if (this.runs.has(run)) throw new Error(`run already exists: ${run}`)
    const worktree = request.worktree ?? request.cwd

    const adapter = this.harness(request.harness)
    // Its opening is Tade's words, which its harness may hear typed.
    if (request.prompt) this.told(run, request.prompt)
    // Subscribe before starting: the first signals arrive during start().
    const stop = adapter.onSignal(run, (signal) => {
      void this.onSignal(run, signal).finally(() => this.onChanged?.(run))
    })
    let handle: WorkerHandle
    try {
      handle = await adapter.supervise({
        run,
        task: request.task,
        cwd: request.cwd,
        prompt: request.prompt,
        ...(request.model ? { model: request.model } : {}),
        ...(request.thinking ? { thinking: request.thinking } : {}),
        ...(request.extras ? { extras: request.extras } : {}),
        ...(request.images ? { images: request.images } : {}),
      })
    } catch (err) {
      stop()
      this.toldBy.delete(run)
      throw err
    }
    const facts = factsOf(request, adapter)
    this.runs.set(run, {
      handle,
      adapter,
      task: request.task,
      worktree,
      facts,
      spentBy: request.spentBy ?? 'harness',
      model: modelAsked(request),
      stop,
      start: ++starts,
    })
    await this.log.append({
      type: 'run_started',
      task: request.task,
      run,
      detail: {
        cwd: request.cwd,
        adapter: adapter.id,
        ...(request.size ? { size: request.size } : {}),
        // The model by its own name, and the spelling that reaches it again
        // where they differ — written exactly as `usage` and `run_model` write
        // it, because a run timed under one spelling and priced under another
        // is one agent drawn as two models that never ran together. Nothing at
        // all when nothing was asked for: pi picks by what you are signed in
        // to, and what it picked arrives as `run_model`.
        ...modelDetail(request.model?.id),
        // Which sign-in and which provider, beside which harness: three rows
        // that are one model reached three ways are only ever told apart by
        // these, and a model id is not one of them (`factsOf`).
        account: facts.account,
        provider: facts.provider,
        approvals: this.approvals.mode,
        // A person's start past `max_parallel`, and by how much, so it is never silent.
        ...(request.over ? { over: request.over } : {}),
        ...(request.back ? { back: true } : {}),
        ...(request.link ? { link: request.link } : {}),
        // Told something, so its conversation is one to come back to (`wasTold`).
        ...(request.prompt ? { told: true } : {}),
        // Whose record its spend is, where it is not its harness's (`reconcileSpend` reads it).
        ...(request.spentBy === 'egress' ? { spentBy: 'egress' } : {}),
      },
    })
    return handle
  }

  list(): WorkerHandle[] {
    return [...this.runs.values()].map((r) => ({ ...r.handle, harness: r.adapter.id }))
  }

  /** What a run has up in its own lane for a person, in one line — a question it asked — or null for nothing. */
  upInLaneOf(run: string): UpInLane | null {
    const up = this.upInLane.get(run)
    return up === undefined ? null : { asks: up.asks, form: true, kind: 'question' }
  }

  /** Approvals waiting on a human, newest last. */
  pending(task?: TaskId): PendingApproval[] {
    const all = [...this.pendingApprovals.values()]
    return (task ? all.filter((p) => p.task === task) : all).sort((a, b) => a.at - b.at)
  }

  /**
   * `now`: the turn stopped and the words said at once (`WorkerAdapter.steer`). `skill` goes to
   * the harness beside the words, so what is written down is what was said. A plain steer said
   * while its agent is in a call that has run `WAIT_SAID_MS` already hands back that call: it is
   * read when the call ends, which the sender is told rather than a bare ok. Null otherwise.
   */
  async steer(
    run: RunId,
    message: string,
    opts: {
      now?: boolean
      skill?: SkillSaid
      images?: readonly WorkerImage[]
      by?: Asker
    } = {},
  ): Promise<SteerWaits | null> {
    this.require(run)
    const how = {
      ...(opts.now ? { now: true } : {}),
      ...(opts.skill ? { skill: opts.skill } : {}),
      ...(opts.images?.length ? { images: opts.images } : {}),
    }
    await this.withHeld(
      run,
      'steer',
      message,
      (words) =>
        this.adapterOf(run).steer(
          run,
          words,
          opts.now || opts.skill || opts.images?.length ? how : undefined,
        ),
      opts.by,
    )
    // Read now stops the turn: nothing is waited behind, and nothing is left unread.
    if (opts.now) {
      this.unreadSteers.delete(run)
      return null
    }
    const at = Date.now()
    const behind = this.turns.get(run) === 'running' ? this.doing.running(run) : null
    const kept = this.unreadSteers.get(run) ?? []
    kept.push({ words: plainWords(message), at, behind, told: false })
    this.unreadSteers.set(run, kept.slice(-UNREAD_STEERS_KEPT))
    return behind && at - behind.since >= WAIT_SAID_MS ? { ...behind, at } : null
  }

  /**
   * Plain steers said `UNREAD_TOLD_MS` ago or more that the agent has still not read, each handed
   * back once (`told`), with the task and what it waits behind: what the window tells the
   * orchestrator, which may say it again with `now`. Its harness's own count is asked first, so
   * one whose agent has every word it was sent hands back nothing and forgets them.
   */
  steersUnread(now: number): SteerUnread[] {
    const out: SteerUnread[] = []
    for (const [run, kept] of this.unreadSteers) {
      const state = this.runs.get(run)
      if (!state || (state.adapter.unread?.(run) ?? 0) === 0) {
        this.unreadSteers.delete(run)
        continue
      }
      for (const one of kept) {
        if (one.told || now - one.at < UNREAD_TOLD_MS) continue
        one.told = true
        const behind = this.turns.get(run) === 'running' ? this.doing.running(run) : null
        out.push({ task: state.task, run, at: one.at, words: one.words, behind })
      }
    }
    return out
  }

  /** A steer its agent has read: no longer waiting. Matched on its words, as its harness said them. */
  private steerRead(run: string, words: string): void {
    const kept = this.unreadSteers.get(run)
    if (!kept) return
    const read = plainWords(words)
    const at = kept.findIndex((one) => sameWords(one.words, read, true))
    if (at >= 0) kept.splice(at, 1)
    if (kept.length === 0) this.unreadSteers.delete(run)
  }

  /** What was steered and is not read yet, read now (`WorkerAdapter.hurry`); its harness's words where it cannot. */
  async hurry(run: RunId): Promise<void> {
    this.require(run)
    const adapter = this.adapterOf(run)
    if (!adapter.hurry)
      throw new WorkerRefusedError(
        'its harness holds nothing back to hurry: what is steered is read as it comes',
      )
    await adapter.hurry(run)
  }

  /** Its turn ended once the calls it is in have ended (`WorkerAdapter.pause`). */
  async pause(run: RunId): Promise<void> {
    this.require(run)
    const adapter = this.adapterOf(run)
    if (!adapter.pause)
      throw new WorkerRefusedError('its harness cannot end a turn between two tool calls')
    await adapter.pause(run)
  }

  async queue(run: RunId, message: string): Promise<void> {
    this.require(run)
    await this.withHeld(run, 'queue', message, (words) => this.adapterOf(run).queue(run, words))
  }

  /**
   * Say something to a run, under what was held for it (`HeldMoves`), and write it down. The
   * record keeps the words as they were given, with what was put above them beside: what
   * compares a message with what was sent never meets a file name in it. One of its harness's
   * own commands goes as itself, and what is held waits for words.
   */
  private async withHeld(
    run: RunId,
    how: 'steer' | 'queue' | 'prompt',
    message: string,
    say: (words: string) => Promise<void>,
    by?: Asker,
  ): Promise<void> {
    const task = this.runs.get(run)?.task
    const command = commandIn(message, this.adapterOf(run).capabilities.commands) !== null
    const move = task && !command ? await this.moves.take(task) : null
    const words = move ? withMove(move, message) : message
    this.told(run, words)
    try {
      await say(words)
    } catch (err) {
      if (task && move)
        await this.moves.giveBack(task, move).catch((also: unknown) => {
          throw heldMoveError(err, also)
        })
      throw err
    }
    if (task && move) await this.moves.save(task)
    await this.sent(run, how, message, null, move ? syncToldSays(move) : undefined, by)
  }

  /**
   * A task's checkout moved. An agent in a turn is told now; any other is not woken for it, and
   * hears with the next thing it is told — or in the next turn it starts, whatever starts it.
   * Held first either way, so a turn that starts between the look and the hold finds it here.
   */
  async checkoutMoved(task: TaskId, run: RunId, move: HeadMove): Promise<'told' | 'later'> {
    await this.moves.add(task, move)
    if (await this.sayMoved(run)) return 'told'
    await this.moves.save(task)
    return 'later'
  }

  /** What was held for a run, said into the turn it is in; false where it is in none, or it was not taken. */
  private async sayMoved(run: RunId): Promise<boolean> {
    const state = this.runs.get(run)
    // A question it waits on is an open turn, and nothing in it is read before the answer.
    const atWork = () => this.inTurn.has(run) && !this.upInLane.has(run)
    if (!state || !atWork()) return false
    const move = await this.moves.take(state.task)
    if (!move) return false
    if (!atWork()) {
      await this.moves.giveBack(state.task, move)
      return false
    }
    const words = syncToldSays(move)
    this.told(run, words)
    try {
      await state.adapter.steer(run, words, { aside: true })
    } catch (err) {
      // Held again, so it is said with the next words or in the next turn.
      await this.moves.giveBack(state.task, move).catch((also: unknown) => {
        throw heldMoveError(err, also)
      })
      return false
    }
    await this.moves.save(state.task)
    await this.sent(run, 'steer', words, state.task)
    return true
  }

  /** `sayMoved` where nobody waits on it: what goes wrong is written down, and closing waits for it. */
  private sayMovedSoon(run: RunId, task: TaskId | null): void {
    const saying = this.sayMoved(run)
      .then(() => {})
      .catch(async (err: unknown) => {
        const message = `could not keep that its checkout moved, which its agent is to be told: ${String(err)}`
        await this.log.append({ type: 'warning', task, run, detail: { message } })
      })
    this.ending.add(saying)
    void saying.finally(() => this.ending.delete(saying))
  }

  /** What its extensions say of files an agent just wrote, said into the turn it wrote them in. */
  private sayWroteSoon(
    run: RunId,
    state: RunState | undefined,
    wrote: ReturnType<Doings['answered']>,
  ): void {
    if (!this.wroteSays || !state || !wrote) return
    const { task } = state
    const saying = this.wroteSays({ task, cwd: state.worktree, ...wrote })
      .then(async (words) => {
        // Advice for work under way: a turn that ended meanwhile is not woken for it.
        if (words === null || !this.inTurn.has(run)) return
        this.told(run, words)
        await state.adapter.steer(run, words, { aside: true })
        await this.sent(run, 'steer', words, task)
      })
      .catch(async (err: unknown) => {
        const message = `could not tell an agent about the files it wrote: ${String(err)}`
        await this.log.append({ type: 'warning', task, run, detail: { message } })
      })
    this.ending.add(saying)
    void saying.finally(() => this.ending.delete(saying))
  }

  /**
   * An agent's instruction as it is started again, under what was held for it. A new conversation
   * has read nothing that could be out of date, so there it is let go of. `unsent` where the
   * start failed.
   */
  async opening(
    task: TaskId,
    prompt: string,
    resuming: boolean,
  ): Promise<{ prompt: string; unsent: () => Promise<void> }> {
    const move = prompt === '' ? null : await this.moves.take(task)
    if (!move) return { prompt, unsent: async () => {} }
    await this.moves.save(task)
    return {
      prompt: resuming ? withMove(move, prompt) : prompt,
      unsent: () => this.moves.giveBack(task, move),
    }
  }

  /**
   * Words Tade said to a run, written down once its harness took them, so
   * "did it get my message" has an answer: `message_delivered` follows from a
   * harness that can say its agent read them, `message_unsent` from any that
   * could not give them. `typed` is the workbench's fallback, at the terminal.
   */
  async sent(
    run: RunId,
    how: 'steer' | 'queue' | 'prompt' | 'typed',
    words: string,
    of: TaskId | null = null,
    above?: string,
    by?: Asker,
  ): Promise<void> {
    const task = this.runs.get(run)?.task ?? of
    const detail = { how, said: words, ...(above ? { above } : {}), ...(by ? { by } : {}) }
    await this.log.append({ type: 'message_sent', task, run, detail })
  }

  /**
   * Words Tade said to a run, by whatever way it said them — the workbench
   * types a steer at the terminal where the adapter could not — so they are
   * never taken for the person's (`saidByTade`). Before they are said: the
   * harness may hear them typed before the call returns.
   */
  told(run: RunId, words: string): void {
    const now = Date.now()
    const kept = (this.toldBy.get(run) ?? []).filter((one) => now - one.at < TOLD_KEPT_MS)
    kept.push({ words: plainWords(words), at: now })
    this.toldBy.set(run, kept.slice(-TOLD_KEPT))
  }

  /**
   * Whether words said to be the person's are words Tade itself said to this
   * run lately; `quoted` where its agent says so, and may quote part of them.
   */
  saidByTade(run: RunId, words: string, quoted = false): boolean {
    const typed = plainWords(words)
    const now = Date.now()
    return (this.toldBy.get(run) ?? []).some(
      (one) => now - one.at < TOLD_KEPT_MS && sameWords(one.words, typed, quoted),
    )
  }

  async setModel(run: RunId, model: WorkerModel): Promise<void> {
    this.require(run)
    await this.adapterOf(run).setModel(run, model)
  }

  async setThinking(run: RunId, level: ThinkingLevel): Promise<void> {
    this.require(run)
    await this.adapterOf(run).setThinking(run, level)
  }

  async name(run: RunId, title: string): Promise<void> {
    this.require(run)
    await this.adapterOf(run).name(run, title)
  }

  async prompt(run: RunId, message: string): Promise<void> {
    this.require(run)
    await this.withHeld(run, 'prompt', message, (words) => this.adapterOf(run).prompt(run, words))
  }

  /** Answer an approval a human was asked for. */
  async decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    const key = `${run}:${requestId}`
    const approval = this.pendingApprovals.get(key)
    if (!approval) throw new PermissionNotPendingError(requestId)
    this.pendingApprovals.delete(key)
    if (!decision.allow && approval.tier === 'hard') {
      const already = this.refused.get(run) ?? new Set<string>()
      already.add(signatureOf(approval.tool, approval.summary))
      this.refused.set(run, already)
    }
    await this.adapterOf(run).decide(run, requestId, decision)
    await this.log.append({
      type: decision.allow ? 'permission_granted' : 'permission_denied',
      task: approval.task,
      run,
      detail: {
        requestId,
        tool: approval.tool,
        summary: approval.summary,
        tier: approval.tier,
        rule: approval.rule,
        reason: decision.reason ?? '',
        // The ledger keeps what you said, not a paraphrase of it.
        said: decision.said ?? '',
      },
    })
  }

  async abort(run: RunId): Promise<void> {
    this.require(run)
    await this.adapterOf(run).abort(run)
  }

  async stop(run: RunId): Promise<void> {
    const state = this.runs.get(run)
    if (!state) return
    // Asked first: once forgotten, `adapterOf` is the default adapter, not this
    // run's, and an account's adapter left holding it refuses its next start.
    const adapter = this.adapterOf(run)
    const spent = this.takeUsage(run)
    // A refusal is scoped to the run it was given in, so this drops that too.
    this.forget(run)
    const unsent = adapter.takeUnsent?.(run) ?? []
    try {
      await adapter.stop(run)
    } finally {
      await this.writeUsage(spent)
      await this.noteUnsent(run, state.task, unsent, 'the agent was stopped first')
    }
    await this.log.append({ type: 'run_exited', task: state.task, run, detail: { stopped: true } })
  }

  /**
   * An agent's process ended without anyone stopping it: a crash, `/quit`, a
   * lane closed from outside. An agent in a lane cannot say so itself — its
   * channel dies with it — so whoever watches the lane reports it here.
   * Nothing to do for a run already stopped or never seen.
   */
  async gone(run: RunId, code: number | null, start?: number): Promise<void> {
    const state = this.runs.get(run)
    if (!state) return
    // The lane that ended was another start's: this one's lane is still there.
    if (start !== undefined && state.start !== start) return
    const ending = this.ended(run, state.task, code)
    this.ending.add(ending)
    try {
      await ending
    } finally {
      this.ending.delete(ending)
    }
  }

  /** Which start of a run is supervised now, for whoever follows its lane; null when none is. */
  startOf(run: RunId): number | null {
    return this.runs.get(run)?.start ?? null
  }

  /** Whether a run is being supervised: listened to, gated, its tools answered. */
  /**
   * The tools that never ask, as the config says now: `approvals.auto_allow`
   * is read by this supervisor alone (`decideApproval`), so a change to it — an
   * Inbox's Always allow, the Settings page — holds from the next tool call.
   * The mode is not: under `bypass` the harness asks nothing, which only a
   * new agent changes.
   */
  useAutoAllow(tools: readonly string[]): void {
    this.approvals = { ...this.approvals, autoAllow: [...tools] }
  }

  has(run: RunId): boolean {
    return this.runs.has(run)
  }

  private async ended(run: RunId, task: TaskId | null, code: number | null): Promise<void> {
    // An agent that has gone is waiting for nothing. Left in the list it would
    // count against `max_parallel` for ever and refuse its own restart; its
    // approvals would sit there looking like something needs you, keeping the
    // task `blocked` against an agent that cannot act on a yes.
    const adapter = this.adapterOf(run)
    const spent = this.takeUsage(run)
    this.forget(run)
    if (task) this.vitalsByTask.delete(task)
    if (task) this.threadAsks?.gone(task)
    const unsent = adapter.takeUnsent?.(run) ?? []
    // The harness holds the run too, and would refuse to supervise it again.
    // Its process is already gone, so stopping it only lets go.
    await adapter.stop(run).catch(() => {})
    await this.writeUsage(spent)
    await this.noteUnsent(run, task, unsent, 'the agent ended first')
    await this.log.append({ type: 'run_exited', task, run, detail: { code } })
  }

  /** Close the window: let go of every agent, ending none of them. */
  async detach(): Promise<void> {
    this.letGo = true
    // Whether each started is its own caller's to hear; once it has, it is let go of below.
    await Promise.allSettled([...this.starting])
    for (const run of this.runs.values()) run.stop()
    const unsent = [...this.runs].map(
      ([run, { adapter, task }]) =>
        [run as RunId, task, adapter.takeUnsent?.(run as RunId) ?? []] as const,
    )
    const spent = [...this.heldUsage.keys()].flatMap((run) => this.takeUsage(run))
    this.runs.clear()
    this.turns.clear()
    this.problems.clear()
    this.pendingApprovals.clear()
    await this.writeUsage(spent)
    for (const adapter of Object.values(this.adapters)) await adapter.detach()
    for (const [run, task, words] of unsent) {
      await this.noteUnsent(run, task, words, 'Tade was closed first, and the agent works on')
    }
    // Whether each was written or failed is its own caller's to hear.
    await Promise.allSettled([...this.ending])
  }

  /** Words a run was let go of before it was given them, written down with what they were. */
  private async noteUnsent(
    run: RunId,
    task: TaskId | null,
    unsent: readonly { words: string; typed: boolean }[],
    why: string,
  ): Promise<void> {
    for (const { words, typed } of unsent) {
      const detail = { stands: typed ? 'unsure' : 'lost', why, said: withoutMove(words) }
      await this.log.append({ type: 'message_unsent', task, run, detail })
    }
  }

  async shutdown(): Promise<void> {
    for (const run of [...this.runs.keys()]) await this.stop(run)
    for (const adapter of Object.values(this.adapters)) await adapter.shutdown()
  }

  /**
   * Answer runs of another account too: an adapter made for it once somebody
   * starts an agent on it, under `harness@account`.
   */
  add(key: string, adapter: WorkerAdapter): void {
    this.adapters[key] = adapter
  }

  /** A harness's adapter by id; the default one when none is named. */
  private harness(id: string | undefined): WorkerAdapter {
    if (!id) return this.adapter
    const adapter = this.adapters[id]
    if (!adapter)
      throw new Error(`no harness called ${id}: Tade runs ${Object.keys(this.adapters).join(', ')}`)
    return adapter
  }

  /** The adapter a run is in: what it was started with, or the default for one we never saw start. */
  adapterOf(run: string): WorkerAdapter {
    return this.runs.get(run)?.adapter ?? this.adapter
  }

  /** Drop everything held on behalf of a run: it is not coming back. */
  private forget(run: RunId): void {
    for (const key of [...this.pendingApprovals.keys()]) {
      if (key.startsWith(`${run}:`)) this.pendingApprovals.delete(key)
    }
    this.refused.delete(run)
    for (const controller of this.reading.get(run) ?? []) controller.abort()
    this.reading.delete(run)
    this.saidAbout.delete(run)
    this.lastSaid.delete(run)
    this.toldBy.delete(run)
    this.unreadSteers.delete(run)
    this.timing.gone(run)
    this.doing.forget(run)
    const state = this.runs.get(run)
    state?.stop()
    this.runs.delete(run)
    this.turns.delete(run)
    this.inTurn.delete(run)
    this.problems.delete(run)
    this.background.delete(run)
    this.upInLane.delete(run)
  }

  /** Whether an agent is in the middle of a turn: unknown until it has said. */
  turnOf(run: string): 'running' | 'idle' | 'unknown' {
    return this.turns.get(run) ?? 'unknown'
  }

  /** Bumps need the whole idle boundary, not just an idle label. */
  quietForRetune(run: RunId): boolean {
    return (
      this.turnOf(run) === 'idle' &&
      !this.inTurn.has(run) &&
      !this.upInLaneOf(run) &&
      (this.backgroundOf(run)?.length ?? 0) === 0 &&
      ![...this.calling.keys()].some((key) => key.startsWith(`${run}:`)) &&
      ![...this.pendingApprovals.values()].some((one) => one.run === run)
    )
  }

  endsOf(run: RunId): readonly TurnEnd[] {
    return this.doing.has(run) ? this.doing.of(run).ends : []
  }

  /** What an agent left running past its turn; undefined where its harness cannot say. */
  backgroundOf(run: string): BackgroundWork[] | undefined {
    return this.background.get(run)
  }

  /**
   * Hold a turn's usage, merged with a line alike; what is due to be written
   * now, oldest first. Outside a turn — a harness that never says one began,
   * or usage told after its turn ended — nothing is held and the line is due
   * as itself, as is one a sum could change the meaning of (`usageKeyOf`).
   */
  private holdUsage(
    run: RunId,
    task: TaskId | null,
    detail: Record<string, unknown>,
    now: number,
  ): TadeEvent[] {
    const held = this.heldUsage.get(run)
    const due = held && usageGrainOf(now) !== usageGrainOf(held.since) ? this.takeUsage(run) : []
    // When it was is the moment it is written, so only the facts are keyed.
    const line: TadeEvent = {
      seq: ++this.usageSeq,
      ts: new Date(0).toISOString(),
      type: 'usage',
      urgency: 'routine',
      task,
      lane: null,
      run,
      detail,
    }
    const key = usageKeyOf(line, Number.POSITIVE_INFINITY)
    if (!this.inTurn.has(run) || key.startsWith('alone')) {
      return [...due, line]
    }
    const into = this.heldUsage.get(run) ?? { since: now, lines: new Map<string, TadeEvent>() }
    const was = into.lines.get(key)
    into.lines.set(key, was ? usageMerged(was, line) : line)
    this.heldUsage.set(run, into)
    this.noteHeld()
    return due
  }

  /** A run's held usage, taken out to be written. */
  private takeUsage(run: string): TadeEvent[] {
    const held = this.heldUsage.get(run)
    this.heldUsage.delete(run)
    if (held) this.noteHeld()
    return held ? [...held.lines.values()] : []
  }

  /** `heldByTask` made again from what is held now. */
  private noteHeld(): void {
    const by: Record<string, TadeEvent[]> = {}
    for (const { lines } of this.heldUsage.values()) {
      for (const line of lines.values()) {
        if (!line.task) continue
        const into = by[line.task] ?? []
        into.push(line)
        by[line.task] = into
      }
    }
    this.heldByTask = by
  }

  /**
   * Each task's usage held for the turn in flight and not written yet: what an
   * agent row adds to the journal's fold so its figures move as the turn does.
   * Stable until what is held changes.
   */
  heldSpend(): Readonly<Record<string, readonly TadeEvent[]>> {
    return this.heldByTask
  }

  /**
   * Every line started in this tick, in order: `append` numbers a line as it
   * is called, and signals are handled side by side, so an await between
   * them lets the next signal's line in ahead of the rest.
   */
  private async writeUsage(lines: readonly TadeEvent[]): Promise<void> {
    await Promise.all(
      lines.map(({ task, run, detail }) => this.log.append({ type: 'usage', task, run, detail })),
    )
  }

  /** Whoever was told of a run's changes, told; what it throws is its own. */

  private async onSignal(run: RunId, signal: WorkerSignal): Promise<void> {
    const state = this.runs.get(run)
    const task = state?.task ?? null
    switch (signal.type) {
      case 'permission_request':
        await this.onPermissionRequest(run, signal, state)
        return
      case 'turn_done': {
        const spent = this.takeUsage(run)
        const reason =
          signal.reason || (signal.status === 'error' ? this.problems.get(run) : undefined)
        this.inTurn.delete(run)
        this.problems.delete(run)
        // Its last words in the turn answer what it was asked in a thread, however it ended.
        const reply = this.lastSaid.get(run)
        this.lastSaid.delete(run)
        if (task) this.threadAsks?.ended(task, reply ?? null)
        // A question is never left up past its turn.
        this.upInLane.delete(run)
        if (signal.signedOut || (reason && externalProblem(reason))) this.doing.outside(run)
        const infrastructure = this.doing.ended(run, { at: signal.at, status: signal.status })
        this.timing.done(run, { status: signal.status, at: signal.at })
        // In the same tick as the turn's usage, so a `failed` told just after
        // the turn ended is not written down before it.
        await Promise.all([
          this.writeUsage(spent),
          this.log.append({
            type: 'turn_done',
            task,
            run,
            detail: {
              status: signal.status,
              at: signal.at,
              ...(infrastructure ? { infrastructure } : {}),
              // Why it failed, as its provider or the problem just before its end said. An error
              // with no words says that, rather than looking like one whose cause was recorded.
              ...(signal.status === 'error'
                ? { why: turnWhy(reason || 'no reason given', homedir()) }
                : {}),
            },
          }),
        ])
        await this.notePlan(run, state)
        return
      }
      case 'failed':
        await this.log.append({ type: 'failed', task, run, detail: { error: signal.error } })
        return
      case 'exited':
        await this.ended(run, task, signal.code)
        return
      case 'turn_started': {
        // pi says this again when its socket reconnects mid-turn: one turn.
        const began = !this.inTurn.has(run)
        if (began) {
          this.upInLane.delete(run)
          this.problems.delete(run)
          this.lastSaid.delete(run)
        }
        // Seen from its start, so whether it got anywhere can be said at its end.
        if (began) this.doing.started(run)
        if (began && task) this.threadAsks?.began(task)
        this.inTurn.add(run)
        this.turns.set(run, 'running')
        if (task) {
          this.timing.started(run, {
            task,
            model: this.vitalsByTask.get(task)?.model ?? null,
            harness: state?.adapter.id,
            at: signal.at,
          })
        }
        // Started by words that did not carry what was held: typed in its lane, a nudge, a wake.
        if (began) this.sayMovedSoon(run, task)
        // When a model started working, which `runtimeFrom` folds against
        // `turn_done` — the only thing that can say how long it worked.
        if (began)
          await this.log.append({ type: 'turn_started', task, run, detail: { at: signal.at } })
        return
      }
      case 'done': {
        const answer = async (text: string) => {
          if (signal.callId === undefined) return
          await state?.adapter.answer(run, signal.callId, { ok: true, text }).catch(() => {})
        }
        // Not finished while it is owed words it has not read: what it was
        // told may change what finished is. Its harness refuses the call
        // itself where it can; this is the rule for one that did not.
        const unread = this.adapterOf(run).unread?.(run) ?? 0
        if (unread > 0) {
          const what = unread === 1 ? 'a message' : `${unread} messages`
          await this.log.append({
            type: 'warning',
            task,
            run,
            detail: {
              message: `its agent said it was finished with ${what} from Tade not read yet, so it is not marked done: it reads them next`,
            },
          })
          await answer('Nothing is finished yet: you have a message from Tade to read first.')
          return
        }
        const detail = async () => ({
          summary: signal.summary,
          ...(await handedOver({ home: this.home, log: this.log }, task, this.versions?.())),
        })
        if (!task) {
          const made = { by: 'agent', ...(await detail()) }
          await this.log.append({ type: 'task_done', task, run, detail: made })
          return
        }
        // Once per finish, and the person's word past a gate: `done-once.ts`.
        const gated = this.gated?.() ?? (() => null)
        const asked = { by: 'agent', gated, now: Date.now(), run }
        await answer(doneSays(task, await finishOnce(this.log, task, asked, detail)))
        return
      }
      case 'unsent': {
        const { stands, why, words } = signal
        const detail = { stands, why, said: withoutMove(words) }
        await this.log.append({ type: 'message_unsent', task, run, detail })
        return
      }
      case 'delivered': {
        // As it was given, and as `message_sent` has it: without what was held for the agent.
        const said = withoutMove(signal.words)
        this.steerRead(run, said)
        if (task) this.threadAsks?.read(task, said)
        await this.log.append({ type: 'message_delivered', task, run, detail: { said } })
        return
      }
      case 'typed_in_lane':
        // Declared, never sniffed: only a harness that says it can tell is heard.
        if (!state?.adapter.capabilities.typed) return
        // A prompt was submitted in its lane, so nothing is up there any more.
        this.upInLane.delete(run)
        if (!task) return
        // And never Tade's own words, whatever the harness made of them.
        if (this.saidByTade(run, signal.words)) return
        await personAnswered(this.log, { task, run, words: signal.words, how: 'lane' })
        return
      case 'idle':
        this.turns.set(run, 'idle')
        if (task) this.onBoundary?.(task)
        return
      case 'background': {
        // Declared, never sniffed: only a harness that says it can is heard.
        if (!state?.adapter.capabilities.background) return
        const before = this.background.get(run)
        this.background.set(run, signal.work)
        // Written down when it changes, for whoever cannot ask this window —
        // `tade status` in another terminal (`backgroundFrom`).
        if (before && JSON.stringify(before) === JSON.stringify(signal.work)) return
        await this.log.append({ type: 'background_work', task, run, detail: { work: signal.work } })
        return
      }
      case 'started':
        // A session just opened has nothing in flight until it is given
        // something. A model changed mid-turn says `started` too, and must not
        // end the turn it happened in.
        if (!this.turns.has(run)) this.turns.set(run, 'idle')
        if (task) {
          this.noteVitals(task, signal)
          this.onBoundary?.(task)
        }
        // And this is where a run that was started with no model asked for
        // finally has one: before its first turn, and before anything it does
        // could ever have cost money.
        await this.noteModel(run, state, signal.model)
        return
      case 'trailer_seen':
        await this.log.append({
          type: 'warning',
          task,
          run,
          detail: { message: trailerWarning(task ?? 'an agent', signal.commits) },
        })
        return
      case 'refusal_fallback': {
        // Declared, never sniffed: only a harness that says it moves on a
        // content-policy refusal is heard. The warning names both models and
        // the task, so a move to a second model is never silent; the refused
        // turn stays filed under the model that refused, and the turns after
        // it under the fallback, as the harness's own `usage` lines say.
        const support = state?.adapter.capabilities.refusalFallback
        if (!support || support === 'none') return
        const from = signal.from ?? 'the model it was on'
        // Where the move applies is the harness's declaration, not a guess:
        // `live` re-sends the refused request, `idle` applies from the next turn.
        const moved =
          support === 'live'
            ? `the request went again on ${signal.to}`
            : `the agent moved to ${signal.to} from its next turn (a refusal ends the turn; the refused request is not re-sent)`
        await this.log.append({
          type: 'warning',
          task,
          run,
          detail: { message: `${task}: ${from} refused on content policy, so ${moved}` },
        })
        return
      }
      case 'context':
        if (task) this.noteVitals(task, signal)
        return
      case 'compacted':
        // Only the harness sees a compaction it did by itself: written down so
        // how often agents ran out of room can be counted (`ActivityFold`).
        await this.log.append({ type: 'agent_compacted', task, run, detail: { at: signal.at } })
        return
      case 'session_usage':
        if (task) this.sessionSpent = { ...this.sessionSpent, [task]: signal.usage }
        return
      case 'titled':
        if (state) this.onTitle?.(state.task, signal.title, signal.named)
        return
      case 'extension_call':
        await this.answerExtensionCall(run, signal, state)
        return
      case 'extension_cancelled':
        this.calling.get(`${run}:${signal.callId}`)?.abort()
        return
      case 'usage': {
        if (task && signal.model) this.noteVitals(task, { type: 'started', model: signal.model })
        // Before anything is awaited: the turn this belongs to ends in the
        // signal after it, and a span that has already closed takes no tokens.
        this.timing.usage(run, signal)
        // Behind the egress proxy on a key route, the proxy's line for each
        // call is the record: this one would be the same calls again. Which
        // model it is on is still the harness's to say.
        if (state?.spentBy === 'egress') {
          await this.noteModel(run, state, signal.model)
          return
        }
        // What the turn cost, as the harness priced it. The journal is where
        // spend is read back from, so it goes in whether or not anyone asked —
        // held until the turn ends (`heldUsage`), and decided before anything
        // is awaited, so the `turn_done` after it finds it held.
        const detail = {
          ...modelDetail(signal.model),
          input: signal.input,
          output: signal.output,
          cacheRead: signal.cacheRead,
          cacheWrite: signal.cacheWrite,
          tokens: signal.tokens,
          usd: signal.usd,
          // A plan paid for this turn — or did not — as the harness tells
          // turn by turn where one sign-in reaches plans and keys alike:
          // the fold reads it before anything the account says.
          ...(signal.plan === undefined ? {} : { plan: signal.plan }),
          // Whether that money was priced, guessed, or is no money at all
          // because a plan pays — as the harness itself declares it. Written
          // down beside the figure rather than worked out when it is read:
          // adding an exact dollar to an estimated one without saying so is
          // how a total nobody can defend gets onto a dashboard.
          priced: signal.priced ?? this.adapterOf(run).capabilities.spend.usd,
          // And which harness, sign-in and provider spent it: facts about
          // the run, written beside the figure rather than read off a name.
          ...factsDetail(this.runs.get(run)?.facts),
          // A router's turn says the provider it actually reached, which may
          // differ from the route the run started on. The harness's answer wins.
          ...(signal.provider ? { provider: signal.provider } : {}),
        }
        const due = this.holdUsage(run, task, detail, Date.now())
        // A harness that says what a turn cost without ever having said what
        // it opened on still says which model it is billing for, so the model
        // is written down here too — once, and again only if it changes.
        await this.noteModel(run, state, signal.model)
        await this.writeUsage(due)
        return
      }
      // Timed, not written down: what an agent did inside a turn is the shape
      // of the turn, and the journal keeps what was decided about it instead.
      case 'writing':
        this.doing.writing(run, signal.tool === null ? null : { at: signal.at, tool: signal.tool })
        return
      case 'message_delta':
        this.doing.writing(run, null)
        return
      case 'tool_call':
        this.timing.tool(run, { callId: signal.callId, tool: signal.tool, at: signal.at })
        if (signal.asks) {
          this.upInLane.set(run, { call: signal.callId, asks: signal.asks })
        }
        this.doing.called(run, task, signal, signal.asks ?? aboutToolCall(signal.input))
        return
      case 'tool_result':
        if (this.upInLane.get(run)?.call === signal.callId) this.upInLane.delete(run)
        // Its question was answered in its own lane, or what was held could not be said before.
        this.sayMovedSoon(run, task)
        this.timing.toolDone(run, { callId: signal.callId, ok: signal.ok, at: signal.at })
        this.sayWroteSoon(run, state, this.doing.answered(run, signal))
        // A call that failed because of the harness or Tade, as the harness declared it: written
        // down (Tade's own trouble, reported and proposed by kind, `faults.ts`), never its words.
        if (signal.fault) {
          await this.log.append({
            type: 'harness_fault',
            task,
            run,
            detail: {
              kind: signal.fault.kind,
              harness: this.adapterOf(run).id,
              ...(signal.fault.tool ? { tool: signal.fault.tool } : {}),
              healed: signal.fault.healed === true,
            },
          })
        }
        return
      case 'harness_fault':
        // The same, outside any tool call: a provider's check before a turn, say.
        await this.log.append({
          type: 'harness_fault',
          task,
          run,
          detail: {
            kind: signal.kind,
            harness: this.adapterOf(run).id,
            healed: signal.healed === true,
          },
        })
        return
      case 'folder_reached': {
        const { place, name, program, path, blocked } = signal
        const detail = { place, name, program, path, blocked, theirs: true }
        await this.log.append({ type: 'folder_reached', task, run, detail })
        return
      }
      case 'folders_trouble':
        await this.log.append({
          type: 'warning',
          task,
          run,
          detail: { message: `${task}: ${signal.why}`, theirs: true },
        })
        return
      case 'message':
        // Only the newest: what it ends its turn on is what answers a thread that asked.
        if (task && signal.text.trim() !== '') this.lastSaid.set(run, signal.text.trim())
        return
      case 'problem':
        // The durable harness says a model's error here as well as on `turn_done`; an older or
        // different shape may put the words only here. Keep them for the end of this turn.
        this.problems.set(run, signal.text)
        return
      default:
        // Streamed messages are noise in the journal; tool calls are recorded
        // when they are decided.
        return
    }
  }

  /**
   * What each agent has been doing lately, by task: the last tools it ran and
   * how its last turns ended. For a watch that reads whether an agent is
   * getting anywhere — nothing here decides anything, and nothing here is
   * written down.
   */
  doingByTask(): DoneBy[] {
    const out: DoneBy[] = []
    for (const [run, state] of this.runs) {
      if (!this.doing.has(run)) continue
      const kept = this.doing.of(run)
      const next = this.doing.nextOf(run)
      out.push({
        task: state.task,
        run,
        did: [...kept.did],
        ends: [...kept.ends],
        ...(next ? { next } : {}),
      })
    }
    return out
  }

  /** What each task's agent wrote while this window watched, by task (`Doings.wroteBy`). */
  wrote(): Map<string, Wrote[]> {
    return this.doing.wroteBy()
  }

  /** What a task's agent wrote before this window watched, out of its harness's record (`Doings.recalled`). */
  recalled(task: string, wrote: readonly Wrote[]): void {
    this.doing.recalled(task, wrote)
  }

  /**
   * What an agent last said it is running on. Kept in memory, not the journal:
   * it is a reading, like a lane's screen, and a stale one is worse than none.
   */
  vitals(task: string): RunVitals | null {
    return this.vitalsByTask.get(task) ?? null
  }

  /** Each task's whole-session usage as its harness last said it; stable until one changes. */
  sessionSpend(): Readonly<Record<string, SessionUsage>> {
    return this.sessionSpent
  }

  /**
   * What a run turned out to be on, written down the first time its harness
   * says so and again whenever it changes.
   *
   * `run_started` can only record what was *asked* for, and a route that asks
   * for nothing — pi picks by what you are signed in to — leaves it with
   * nothing to record: 86 of the 161 runs in the journal this was written from
   * named no model, and every hour they ran was time attributed to nothing.
   * Compared by the model's own name rather than by the spelling, so a harness
   * answering `claude-opus-5` to a route that asked for
   * `anthropic/claude-opus-5` is the same model and writes no line.
   */
  private async noteModel(
    run: RunId,
    state: RunState | undefined,
    said: string | null,
  ): Promise<void> {
    if (!state) return
    const { name } = modelIdentity(said)
    if (!name || name === state.model) return
    state.model = name
    await this.log.append({
      type: 'run_model',
      task: state.task,
      run,
      // With the harness that ran it, as on `usage`: a model is its harness's own.
      detail: { ...modelDetail(said), ...factsDetail(this.runs.get(run)?.facts) },
    })
  }

  /**
   * How much of its plan the run's account had used as the turn ended, written
   * down when the harness has been told something new since the last line.
   *
   * `limits()` is the last thing the service said and nothing before it, so a
   * reading not written here is gone once the next one arrives. Read as the
   * turn ends because a subscription's harness has heard its figure by then,
   * and a share only grows inside a window, so the last reading of a turn is
   * the most that turn took it to.
   */
  private async notePlan(run: RunId, state: RunState | undefined): Promise<void> {
    if (!state) return
    const plan = state.adapter.limits()
    if (!plan || plan.windows.length === 0) return
    if (this.planWritten.get(state.adapter) === plan.at) return
    this.planWritten.set(state.adapter, plan.at)
    await this.log.append({
      type: 'plan_said',
      task: state.task,
      run,
      detail: {
        at: plan.at,
        windows: plan.windows.map(({ minutes, used, resetsAt }) => ({ minutes, used, resetsAt })),
        ...factsDetail(state.facts),
      },
    })
  }

  private noteVitals(
    task: string,
    signal:
      | {
          type: 'started'
          model: string | null
          thinking?: string | null
          retuneOperation?: string
        }
      | { type: 'context'; tokens: number | null; percent: number | null },
  ): void {
    const was = this.vitalsByTask.get(task) ?? {
      model: null,
      thinking: null,
      contextTokens: null,
      contextPercent: null,
    }
    this.vitalsByTask.set(
      task,
      signal.type === 'started'
        ? {
            ...was,
            model: signal.model ?? was.model,
            thinking: signal.thinking ?? was.thinking,
            ...(signal.retuneOperation ? { retuneOperation: signal.retuneOperation } : {}),
          }
        : { ...was, contextTokens: signal.tokens, contextPercent: signal.percent },
    )
  }

  /** Run the tool an agent asked for, and give it the answer whatever happens. */
  private async answerExtensionCall(
    run: RunId,
    signal: Extract<WorkerSignal, { type: 'extension_call' }>,
    state: RunState | undefined,
  ): Promise<void> {
    let result: { ok: boolean; text: string }
    if (!this.onExtensionCall || !state) {
      result = { ok: false, text: 'Tade has no extension tools to run here' }
    } else if (
      signal.tool === PERSON_ANSWERED &&
      typeof signal.input.words === 'string' &&
      this.saidByTade(run, signal.input.words, true)
    ) {
      // Only this supervisor knows what Tade said to its runs (`saidByTade`).
      result = {
        ok: false,
        text: 'those words are what Tade passed on to you, not something the person typed in your terminal: there is nothing to report, so carry on with them',
      }
    } else {
      const key = `${run}:${signal.callId}`
      const controller = new AbortController()
      this.calling.set(key, controller)
      try {
        const text = await this.onExtensionCall({
          run,
          task: state.task,
          cwd: state.worktree,
          tool: signal.tool,
          input: signal.input,
          callId: signal.callId,
          signal: controller.signal,
        })
        result = { ok: true, text }
      } catch (err) {
        result = { ok: false, text: err instanceof Error ? err.message : String(err) }
      } finally {
        this.calling.delete(key)
      }
    }
    const infrastructure =
      !result.ok && (checksQueueWait(signal.tool, result.text) || externalProblem(result.text))
    if (infrastructure) this.doing.outside(run)
    // Written down: one of Tade's own tools called by an agent is an act with
    // a who and a why — how an override is read back out of the journal long
    // after the window closed — and a tool that failed is news either way.
    await this.log.append({
      type: 'tool_call',
      task: state?.task ?? null,
      run,
      detail: {
        tool: signal.tool,
        input: clipped(signal.input),
        caller: 'agent',
        ...(infrastructure ? { infrastructure } : {}),
        ...(result.ok ? {} : { problem: result.text.slice(0, 300) }),
      },
    })
    await this.adapterOf(run)
      .answer(run, signal.callId, result)
      .catch(() => {})
  }

  private async onPermissionRequest(
    run: RunId,
    signal: Extract<WorkerSignal, { type: 'permission_request' }>,
    state: RunState | undefined,
  ): Promise<void> {
    const task = state?.task ?? null
    const decided = decideApproval(
      {
        tool: signal.tool,
        input: signal.input,
        worktree: state?.worktree ?? null,
        // What the tool does is its harness's to say: tool names are not ours.
        effect: (state?.adapter ?? this.adapter).effectOf(signal.tool),
      },
      this.approvals,
    )
    // Read a second time, where somebody offered to: the rules above are a
    // list of patterns, and what nobody wrote a pattern for is exactly what
    // this is for. It can only come back stricter.
    const second = await this.readAgain(run, task, signal, state, decided)
    const approval = second.approval
    const noted = second.caution
      ? {
          caution: {
            by: second.caution.by,
            ...(second.caution.version ? { version: second.caution.version } : {}),
          },
        }
      : {}

    // Refused once in this run, refused again without asking. A "no" you have
    // to repeat every time the agent retries is not really a no — and being
    // asked the same destructive question four times is how people start
    // saying yes to make it stop.
    if (
      approval.tier === 'hard' &&
      this.refused.get(run)?.has(signatureOf(signal.tool, signal.summary))
    ) {
      await this.adapterOf(run).decide(run, signal.requestId, {
        allow: false,
        reason: 'already refused in this run',
      })
      await this.log.append({
        type: 'permission_denied',
        task,
        run,
        detail: {
          requestId: signal.requestId,
          tool: signal.tool,
          summary: signal.summary,
          tier: approval.tier,
          rule: approval.rule,
          reason: 'already refused in this run',
          repeated: true,
        },
      })
      return
    }

    if (approval.decision === 'allow') {
      // The policy would let it through; the checks rule is asked last,
      // because a push with nothing green behind it is the one thing the
      // policy has no opinion about.
      const checked = this.checks
        ? await this.checks({
            task,
            project: task ? (task.split('/')[0] ?? null) : null,
            worktree: state?.worktree ?? '',
            tool: signal.tool,
            input: signal.input as Record<string, unknown>,
          }).catch(() => ({ allow: true as const }))
        : { allow: true as const }
      if (!checked.allow) {
        await this.adapterOf(run).decide(run, signal.requestId, {
          allow: false,
          reason: checked.reason,
        })
        await this.log.append({
          type: 'permission_denied',
          task,
          run,
          detail: {
            requestId: signal.requestId,
            tool: signal.tool,
            summary: signal.summary,
            tier: approval.tier,
            rule: 'checks',
            reason: checked.reason,
          },
        })
        return
      }
      await this.adapterOf(run).decide(run, signal.requestId, { allow: true })
      await this.log.append({
        type: 'tool_call',
        task,
        run,
        // A destructive command that ran without asking is still worth seeing
        // later, so it is logged above the routine noise.
        urgency: approval.tier === 'hard' ? 'notable' : 'routine',
        detail: {
          tool: signal.tool,
          summary: signal.summary,
          tier: approval.tier,
          rule: approval.rule,
          approved: 'automatically',
          ...noted,
          // A red check that was overruled or only told about is still
          // recorded red: nothing rewrites a run because somebody pushed.
          ...('note' in checked && checked.note ? { checks: checked.note } : {}),
        },
      })
      return
    }

    const pending: PendingApproval = {
      run,
      task: task ?? '',
      requestId: signal.requestId,
      tool: signal.tool,
      summary: signal.summary,
      tier: approval.tier,
      rule: approval.rule,
      reason: approval.reason,
      at: signal.at,
    }
    this.pendingApprovals.set(`${run}:${signal.requestId}`, pending)
    await this.log.append({
      type: 'permission_request',
      task,
      run,
      detail: {
        requestId: signal.requestId,
        tool: signal.tool,
        summary: signal.summary,
        tier: approval.tier,
        rule: approval.rule,
        reason: approval.reason,
        ...noted,
      },
    })
  }

  /**
   * What somebody else makes of a command Tade's own rules let through — or
   * would only ask one word about.
   *
   * Asked about commands and nothing else: a read is a read, and a write
   * inside an agent's own worktree is the work. Never asked about something
   * already at `hard`, which is as cautious as there is. What comes back may
   * only raise the tier (`withCaution`), so every way this can fail — nobody
   * offering to read, an answer too late, a reading that threw, a run that
   * went away mid-question — is Tade's own answer, unchanged.
   */
  private async readAgain(
    run: RunId,
    task: TaskId | null,
    signal: Extract<WorkerSignal, { type: 'permission_request' }>,
    state: RunState | undefined,
    decided: Approval,
  ): Promise<{ approval: Approval; caution: Caution | null }> {
    // Nothing to read about, or nothing to read it against: a run whose task or
    // state we lost. An *empty* worktree is not that — it owns no files.
    if (!this.askCaution || decided.tier === 'hard') return { approval: decided, caution: null }
    if (!task || state?.worktree === undefined) return { approval: decided, caution: null }
    const input = (signal.input ?? {}) as Record<string, unknown>
    const command = ['command', 'script', 'cmd']
      .map((key) => input[key])
      .find((value): value is string => typeof value === 'string' && value.length > 0)
    if (command === undefined) return { approval: decided, caution: null }

    const controller = new AbortController()
    const inFlight = this.reading.get(run) ?? new Set<AbortController>()
    inFlight.add(controller)
    this.reading.set(run, inFlight)
    try {
      const read = await this.askCaution({
        task,
        project: task.split('/')[0] ?? '',
        worktree: state.worktree,
        tool: signal.tool,
        command,
        input,
        decided: { tier: decided.tier, rule: decided.rule, reason: decided.reason },
        signal: controller.signal,
      })
      for (const problem of read.problems) await this.sayOnce(run, task, problem)
      return {
        approval: withCaution(decided, read.caution, this.approvals),
        caution: read.caution,
      }
    } catch (err) {
      await this.sayOnce(run, task, err instanceof Error ? err.message : String(err))
      return { approval: decided, caution: null }
    } finally {
      inFlight.delete(controller)
    }
  }

  /**
   * A gate that has stopped reading, written down the first time it happens in
   * a run. Not at every command: the same sentence under every line an agent
   * runs is one nobody reads twice.
   */
  private async sayOnce(run: RunId, task: TaskId | null, problem: string): Promise<void> {
    const said = this.saidAbout.get(run) ?? new Set<string>()
    if (said.has(problem)) return
    said.add(problem)
    this.saidAbout.set(run, said)
    await this.log.append({
      type: 'warning',
      task,
      run,
      detail: { message: `nothing read this agent's commands a second time: ${problem}` },
    })
  }

  private require(run: RunId): RunState {
    const state = this.runs.get(run)
    if (!state) throw new WorkerNotFoundError(run)
    return state
  }
}

/**
 * What a tool was called with, small enough to keep: the journal holds the
 * shape of what happened, never a body of text somebody pasted into it.
 */
export function clipped(input: unknown, depth = 0): Record<string, unknown> {
  if (typeof input !== 'object' || input === null) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value.length > 300 ? `${value.slice(0, 300)}…` : value
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value
    else if (Array.isArray(value))
      out[key] = value.slice(0, 20).map((one) => clippedOne(one, depth))
  }
  return out
}

/**
 * One item of a list, kept the way `clipped` keeps a field: an object as its
 * own small shape, a level or two down, never `String()` of it — which wrote
 * `[object Object]` into every row that showed a question's call.
 */
function clippedOne(one: unknown, depth: number): unknown {
  if (typeof one === 'string') return one.slice(0, 100)
  if (typeof one === 'number' || typeof one === 'boolean' || one === null) return one
  if (typeof one === 'object' && !Array.isArray(one) && depth < 2) return clipped(one, depth + 1)
  return '…'
}

/**
 * What makes two requests the same request. A different command is new
 * information and gets asked about again; the identical one does not.
 */
function signatureOf(tool: string, summary: string): string {
  return `${tool}\u0000${summary}`
}

/**
 * Which harness, sign-in and provider a run is on. `harness` arrives as the
 * key its adapter is filed under — the harness alone, or `harness@account` —
 * so the two halves are taken back apart rather than trusted to arrive.
 *
 * The provider is the **adapter's** answer wherever it has one, and only then
 * the route's: a route is a wish and a harness is what happens. This machine's
 * route asked for `provider: openrouter` beside `harness: claude-code`, and
 * eleven thousand Claude Code runs were filed under a router it cannot reach.
 * Only a harness that routes (pi) has nothing to say, and there the route is it.
 */
function factsOf(request: StartRunRequest, adapter: WorkerAdapter): RunState['facts'] {
  const parts = adapterParts(request.harness ?? '')
  return {
    harness: parts.harness || adapter.id,
    account: request.account ?? parts.account,
    provider: adapter.provider ?? request.model?.provider ?? null,
  }
}

/**
 * The model a run was asked to start on, by its own name — what `run_started`
 * records, and so what a `run_model` has to differ from to be worth writing.
 */
function modelAsked(request: StartRunRequest): string | null {
  return modelIdentity(request.model?.id).name || null
}

/** The run's facts as journal detail, leaving out what nobody recorded. */
function factsDetail(facts: RunState['facts'] | undefined): Record<string, unknown> {
  if (!facts) return {}
  return {
    ...(facts.harness ? { harness: facts.harness } : {}),
    ...(facts.account ? { account: facts.account } : {}),
    ...(facts.provider ? { provider: facts.provider } : {}),
  }
}

/** How much of a turn's error is kept on its `turn_done`: a provider's line, never a page of it. */
export const TURN_WHY_MOST = 300

/**
 * Why a turn ended in error, as it is written down and shown: one line, keys and this machine's
 * paths taken out (`scrub`), cut to `TURN_WHY_MOST`. A provider's words can carry a request id
 * or a key it echoed back; the journal is read by people and sent nowhere, and still never holds one.
 */
export function turnWhy(reason: string, home: string): string {
  const line = scrub(reason, home).replace(/\s+/g, ' ').trim()
  return line.length > TURN_WHY_MOST ? `${line.slice(0, TURN_WHY_MOST - 1)}…` : line
}
