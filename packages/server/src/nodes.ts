import { createHash, randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core'
import { NO_NODE } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import { makeBundle, pieceOf, receive, tipsOf } from '@tade/core/git-bundle'
import { elsewhereThan, machineOf } from '@tade/core/machine-id'
import {
  BOUNDARIES,
  type Boundary,
  type NodeSeen,
  type Placed,
  place,
  type Want,
} from '@tade/core/router'
import { Ledger, type SaidLimits } from '@tade/egress'
import {
  type BoxExtras,
  type BoxHeld,
  type BoxRun,
  type BoxStart,
  type Called,
  type LaneDoing,
  type Launch,
  type NodeAnswer,
  NodeRefused,
  type NodeReport,
  type Prepare,
  ROUTE_KINDS,
  type RouteKind,
  RUN_MOST_MS,
  type ToolCall,
} from '@tade/protocol/node'
import type { Asker, NodeSession, TerminalSide } from '@tade/protocol/serve'
import { noReporter, type Reporter, type Span } from '@tade/telemetry'
import { fitExtras } from './carry.ts'
import { Fleet, type Member } from './fleet.ts'
import type { Lanes } from './link.ts'

// The nodes a server holds (design §6.1): each a device of the server's that
// dialled out over `tade/1`, said `node` and was welcomed as one. The master
// runs no agent code; it asks a node to start a box, launch a task's harness
// in it and stop it, and carries the lanes the node keeps to whoever opens one
// — local Tade's `t` on a server agent, the desk's terminal.
//
// **Where a lane is, is asked, never remembered**: the node holding it says so
// (`boxes`), so a master that restarted, or a node that reconnected, needs no
// table of its own to be right.
//
// **Where a box goes is the router's** (`@tade/core`'s `place`, design §11):
// a pure rule over what each node last reported (`Fleet`), so a start says
// why it went where it did (`box_started`'s `placed`) and work no node can
// take waits with every node's reason. A node silent for a minute is lost:
// its boxes' tasks start again on another from what was brought back of their
// branches, and the node, if it comes back, has those boxes stopped
// (`recover`, `putRight`). What every other node spent goes to each one with
// its report's answer (`ledger`), so a person's day and the month hold across
// nodes. A node on another machine is handed its repository as a git bundle
// (`seed`) and gives its work back the same way (`carryBack`).
//
// **What it started, came back to and stopped is journalled** (`box_started`,
// `box_reopened`, `box_stopped`):
// the master holds no lane of its own for a boxed agent, so the journal is
// where task state, the desk and "what happened here" read that it ran, where,
// and that it was stopped. Each line is written after the thing happened.

/** Why a lane cannot be opened, or an agent started, where no node is linked (`@tade/core`'s, which the queue reads back). */
export { NO_NODE }

/**
 * Why queued work waits on a server with no node linked (`Nodes.nowhere`):
 * said on the desk and in the briefing as the hold, and gone the moment one
 * links, when the work starts by itself.
 */
export const WAITING_FOR_NODE =
  'waiting for a node to link — no agent runs on this server until one does: tade node link'

/** How long a look at where a lane is may take, per node. */
const WHERE_MS = 5_000

/** How long a box's start may take where its repository is cloned into it. */
const CLONE_MS = 10 * 60_000

/** How much longer than a line run in a box may take its node is given to say how it ended (`run`). */
const RUN_SLACK_MS = 30_000

/**
 * How long a node whose link dropped is waited for to link again (`linkedNow`):
 * a node redials by itself within a second or two — and, linked to a server
 * older than `renew`, drops its socket on purpose to renew its session, every
 * `SESSION_MS` — so a start or a reopen part-way through when it does goes on
 * over the new link (TADE-1B).
 */
export const RELINK_MS = 15_000

/**
 * How long a box no task claims is left before it is stopped (`sweep`): long
 * enough that a task being moved, or a person whose Tade has not opened on
 * this server since it started, never loses one. Its checkout's uncommitted
 * work is set aside by its node, and kept a month (`SET_ASIDE_KEPT_MS`).
 */
export const ORPHAN_GRACE_MS = 6 * 60 * 60_000

/**
 * Whether a box's task (`project/name`) is still somebody's: true, false
 * where the task is known to be gone, null where this cannot say — a project
 * it does not have. Each person's Tade on the server answers for its own
 * (`Nodes.claim`).
 */
export type Claimer = (task: string) => boolean | null

/** A task's agent lane, as every surface names it. */
export const agentLane = (task: string) => `${task}/agent`

/** A box's id for a task: readable, and never the same for two tasks. */
export function boxFor(task: string): string {
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
  const hash = createHash('sha256').update(task).digest('hex').slice(0, 8)
  return `${slug || 'task'}-${hash}`
}

export interface AgentStart {
  task: string
  /** Whose the task is; null for the owner. */
  person: string | null
  harness: string
  route: RouteKind
  prompt?: string
  model?: string
  /**
   * The route's fallback model, spelled as `model` is, for a content-policy
   * refusal — sent only where there is one, so a node older than the field
   * is asked nothing it would refuse.
   */
  fallback?: string
  git?: Record<string, string>
  cols?: number
  rows?: number
  /** Whether its tool calls are held for a person; `bypass` unless said. */
  approvals?: 'bypass' | 'policy'
  /** Tunnels its box may open beside its route's own (`boxes.allow`); none unless said. */
  allow?: readonly string[]
  /** CPU and memory its box gets (`boxes.limits`); the provider's defaults unless said. */
  limits?: BoxStart['limits']
  /**
   * What Tade tells it and lends it — its agent prompt, and the tools it may
   * call (`call`) — composed once its box says where it works, which is what
   * the prompt tells it.
   */
  told?: (workdir: string | null) => Promise<BoxExtras>
  /** The task's repository, checked out in its box on its branch. */
  repo?: NonNullable<BoxStart['repo']>
  /** What its agent may spend in its whole life (`BoxStart.budgetUsd`); the node's own limit unless said. */
  budgetUsd?: number
  /** The minutes its agent may work (`BoxStart.capMinutes`); the node's own cap unless said. */
  capMinutes?: number
  /** The model calls its agent may make in its whole life, where a person raised the cap (`BoxStart.calls`). */
  calls?: number
  /**
   * The project's environment its box is made from (`Environments.readyFor`):
   * its snapshot and its checkout with the dependencies installed. The node
   * makes it plain where it does not hold it, and that is written down
   * (`box_started`'s `from`).
   */
  environment?: string
  /**
   * The labels the node it goes on must carry (`TaskFile.needs`): the
   * router's `Want.labels`, so work that needs `xcode` goes only to a node
   * that says it has Xcode, and none that does is a refusal naming each.
   */
  needs?: readonly string[]
}

/**
 * How a server's Tade answers a tool one of its boxed agents called: the
 * tool's text, or a throw. `signal` is aborted where the agent gave it up.
 */
export type AnswerTool = (call: ToolCall, signal?: AbortSignal) => Promise<string>

/**
 * A node lost now, as the desk's Inbox draws it (`Nodes.lost`): the boxes it
 * held when it went silent, and where each went — started again on another
 * node (`moved`, `to` that node's name once a report says it holds it), being
 * started again now (`moving`), or waiting for somebody (`waits`, with the
 * words the warning wrote of why).
 */
export interface LostNode {
  name: string
  /** When it was taken as lost (ISO). */
  lostAt: string
  provider: string
  boxes: {
    task: string
    state: 'moved' | 'moving' | 'waits'
    to: string | null
    why: string | null
  }[]
}

/**
 * A box as Boxes & nodes draws it (`Nodes.fleetNow`): what its node last
 * reported of it, whose task it is as the Tades that claim tasks say, what
 * its agent was last told doing, and the lost node it was started again from.
 */
export interface FleetBox {
  box: string
  task: string
  working: boolean
  /** Whether any Tade says the task is its own; where none does, `person` says nothing. */
  claimed: boolean
  /** Whose Tade claims it: a person's id, or null for the owner's (as `claim` is told). */
  person: string | null
  /** Its agent as its node last told it; null where no node told one. */
  doing: {
    turn: 'running' | 'idle' | 'unknown'
    /** The last tool it ran, as its node said it; null where it ran none. */
    last: string | null
  } | null
  /** The lost node it was started again from, by its name; null where it was never moved. */
  movedFrom: string | null
}

/** A node as Boxes & nodes draws it (`Nodes.fleetNow`): its last report, read, and what became of it. */
export interface FleetNode {
  name: string
  /** Whether its socket is held now. */
  linked: boolean
  /** How long since its last report. */
  heardMs: number
  /** When it last reported (ISO): for a lost node, when it was last seen. */
  heardAt: string
  /** When it was taken as lost (ISO); null while it is not. */
  lostAt: string | null
  /** Whether it runs on this server's machine; null where either cannot say. */
  local: boolean | null
  provider: NodeReport['provider']
  labels: string[]
  draining: boolean
  maxBoxes: number
  load: number
  cpus: number
  memoryFree: number
  diskFree: number
  /** The environments it holds, by hash. */
  environments: string[]
  version: string
  /** What its boxes spent this month, from the server's journal; null where the server reads none. */
  spent: { usd: number; unpriced: number } | null
  boxes: FleetBox[]
  /** Where each box it held went, while it is lost (`lost`); null while it is not. */
  lost: LostNode['boxes'] | null
}

/** What the server was last told of a lane's agent, and by which node. */
interface Told {
  device: string
  now: LaneDoing
}

/**
 * The route a box's model calls leave by, for a provider a route names: the
 * provider where it is one a box can take, and otherwise the owner's own
 * subscription through the unmodified binary, which is personal mode's
 * default (design §7.1). A harness that cannot take it is refused by the
 * node, in its own words, before any box is made.
 */
export function routeFor(provider: string | undefined): RouteKind {
  return (ROUTE_KINDS as readonly string[]).includes(provider ?? '')
    ? (provider as RouteKind)
    : 'subscription'
}

export interface NodesOptions {
  /** Write one line in the server's journal (`Server.append`). */
  append: (input: EventInput) => Promise<unknown>
  /** The server's journal's `usage` lines after a seq: what the ledger folds (`ledger`). None, and nodes are handed nothing. */
  usage?: (after: number) => Promise<readonly TadeEvent[]>
  /** This machine's hash (`machineOf`): which nodes can read a path of its own. Read from the machine unless a test says. */
  machine?: string | null
  /** The clock reports are heard by and silence is read from; the machine's unless a test says. */
  clock?: () => number
  /** Where a box's start is timed (`Server.report`); nowhere unless said. */
  report?: Reporter
}

export class Nodes implements Lanes {
  private readonly held = new Map<string, NodeSession>()
  /** Each task's start under way, which the next start of it waits for (`start`). */
  private readonly startsOf = new Map<string, Promise<unknown>>()
  private readonly append: NodesOptions['append']
  private readonly report: Reporter
  /**
   * Each lane's agent as its node last told it (`doing`): a reading, kept past
   * its node's socket — a node that cannot say is not one whose agents ended —
   * and dropped only when a node says the lane has no run on it.
   */
  private readonly lanesTold = new Map<string, Told>()
  private readonly hearing = new Set<(lane: string, now: LaneDoing | null) => void>()
  /**
   * Who answers boxed agents' tools: each user's own Tade, for the tasks that
   * are theirs (`owns`); one that says nothing of whose answers the rest.
   */
  private readonly answering: { answer: AnswerTool; owns: ((task: string) => boolean) | null }[] =
    []
  /** The tools boxed agents wait on now, by call: what a restart of the server would cut off (`calling`). */
  private readonly callsOpen = new Map<string, { task: string; tool: string }>()
  private readonly joining = new Set<(device: string) => void>()
  /** Each claimer, and whose Tade it answers for: null for the owner's (`claim`). */
  private readonly claimers = new Map<Claimer, string | null>()
  /** When each box no task claimed was first seen so, by node and box (`sweep`). */
  private readonly unclaimedSince = new Map<string, number>()

  /** What each node last reported, and which are lost (`reported`, `sweepLost`). */
  readonly fleet: Fleet
  /** The nodes that could not be told the budgets: said once each, not every report. */
  private readonly limitsUnsaid = new Set<string>()
  /** What every node spent this month, a fold over the server's journal (`ledger`). */
  private readonly ledgerOf = new Ledger()
  private readonly opts: NodesOptions
  private readonly clock: () => number
  private readonly machine: string | null
  /** Each task's last start in this server's life: what it is started again with where its node is lost (`recover`). */
  private readonly startsKept = new Map<string, AgentStart>()
  /** Whether a hosted node may take a box, and its month's budget (`boxes.burst`), as the owner's config says now. */
  private burstLimit: (() => { allowed: boolean; monthUsd: number }) | null = null
  /** A person's day, the month and optionally one turn as the owner's config says them now (`boxes.budgets`, `limitsFrom`). */
  private limitsSource: (() => Promise<SaidLimits>) | null = null
  /** The weakest walls a box may have now: a team's server's never `none` (`boundaryFrom`). */
  private boundaryNow: () => Boundary = () => 'none'
  /** Tasks started again elsewhere because their node was lost, by task: the lost node's device. */
  private readonly movedFrom = new Map<string, string>()
  /** Tasks whose lost node's box could not be started again elsewhere, by task: that node's device, and why. */
  private readonly notMoved = new Map<string, { device: string; why: string }>()

  constructor(opts: NodesOptions) {
    this.opts = opts
    this.append = opts.append
    this.report = opts.report ?? noReporter()
    this.clock = opts.clock ?? Date.now
    this.machine = opts.machine === undefined ? machineOf() : opts.machine
    this.fleet = new Fleet({ append: opts.append, clock: this.clock })
    this.fleet.onBack((member) => {
      // Back, it holds its boxes again: none of them waits on anybody now.
      for (const [task, not] of this.notMoved)
        if (not.device === member.device) this.notMoved.delete(task)
      void this.putRight(member).catch((cause: unknown) =>
        this.append({
          type: 'warning',
          actor: 'system',
          detail: {
            message: `what ${member.name} held when it came back could not be put right: ${(cause as Error).message}`,
          },
        }),
      )
    })
  }

  /**
   * Told of every node welcomed, by its device: what was waiting for one — an
   * orchestrator with no way to a model, say — tries again. Returns the way to stop.
   */
  onJoined(listener: (device: string) => void): () => void {
    this.joining.add(listener)
    return () => this.joining.delete(listener)
  }

  /**
   * A way to say whether a box's task is still somebody's, for `sweep`, from
   * `person`'s Tade — null for the owner's — whose the stop it leads to is
   * said as. Returns the way to stop.
   */
  claim(claimer: Claimer, person: string | null = null): () => void {
    this.claimers.set(claimer, person)
    return () => this.claimers.delete(claimer)
  }

  /**
   * Every box no task claims any more stopped, once it has gone unclaimed for
   * `grace`: a box is unclaimed when somebody's Tade knows its project and
   * says its task is gone, nobody says it is theirs, and no agent works in it.
   * Where nobody can say, or a node cannot list its boxes, nothing is
   * stopped. One that will not stop is said, and tried again next time.
   * Answers the boxes it stopped.
   */
  async sweep(now: number, grace = ORPHAN_GRACE_MS): Promise<string[]> {
    const stopped: string[] = []
    const seen = new Set<string>()
    for (const node of [...this.held.values()]) {
      // A node that cannot say what it holds has nothing stopped: its boxes' grace starts again.
      const listed = await node.ask('boxes', {}, WHERE_MS).then(
        (said) => said,
        (cause: Error) => ({ boxes: [], unlisted: cause.message }),
      )
      for (const box of listed.boxes) {
        const key = `${node.device} ${box.box}`
        // A Tade that does not have the project (null) says nothing either way.
        const said = [...this.claimers].map(([claimer, person]) => ({
          person,
          says: claimer(box.task),
        }))
        const orphaned =
          said.some((one) => one.says === false) &&
          !said.some((one) => one.says === true) &&
          !box.lanes.some((lane) => lane.alive)
        if (!orphaned) continue
        seen.add(key)
        const since = this.unclaimedSince.get(key) ?? now
        this.unclaimedSince.set(key, since)
        if (now - since < grace) continue
        try {
          await node.ask('stop', { box: box.box })
        } catch (cause) {
          await this.append({
            type: 'warning',
            actor: 'system',
            detail: {
              message: `${box.box} on ${node.device} belongs to no task any more, and could not be stopped: ${(cause as Error).message}`,
            },
          })
          continue
        }
        this.unclaimedSince.delete(key)
        seen.delete(key)
        stopped.push(box.box)
        // Said as each person's whose Tade said its task is gone — not one
        // that does not have its project — so whoever's it was reads it as
        // stopped: a person sees only their own lines (`for`), the owner only
        // the lines that name nobody.
        const gone = said.filter((one) => one.says === false).map((one) => one.person)
        for (const person of new Set(gone)) {
          await this.append({
            type: 'box_stopped',
            task: box.task,
            actor: 'system',
            ...(person ? { for: person } : {}),
            detail: { node: node.device, box: box.box, why: 'its task is gone' },
          })
        }
      }
    }
    // A box claimed again, or gone, starts its grace afresh if it is ever unclaimed.
    for (const key of [...this.unclaimedSince.keys()]) {
      if (!seen.has(key)) this.unclaimedSince.delete(key)
    }
    return stopped
  }

  /** A node welcomed: held until its socket ends. */
  join(_asker: Asker, session: NodeSession): () => void {
    this.held.set(session.device, session)
    for (const listener of this.joining) listener(session.device)
    return () => {
      if (this.held.get(session.device) === session) this.held.delete(session.device)
    }
  }

  /**
   * A node's word on one of its lanes' agents: kept as the last one, and told
   * to whoever listens (`onTold`) — null being a lane whose agent ended.
   */
  told(device: string, lane: string, now: LaneDoing | null): void {
    if (now === null) {
      // Another node's word on the lane is not this one's to take back.
      const was = this.lanesTold.get(lane)
      if (was && was.device !== device) return
      this.lanesTold.delete(lane)
    } else this.lanesTold.set(lane, { device, now })
    // Each its own: one that throws is a promise nobody awaited, which is
    // reported (`watchProcess`), and the others still hear.
    for (const one of [...this.hearing]) void Promise.resolve().then(() => one(lane, now))
  }

  /** Told of every lane's agent as its node tells it. Returns the way to stop. */
  onTold(listener: (lane: string, now: LaneDoing | null) => void): () => void {
    this.hearing.add(listener)
    return () => this.hearing.delete(listener)
  }

  /** A task's agent as its node last told it; null where none told one. */
  doingOf(task: string): LaneDoing | null {
    return this.lanesTold.get(agentLane(task))?.now ?? null
  }

  /** Every agent in a box, as its node last told it. */
  doings(): LaneDoing[] {
    return [...this.lanesTold.values()].map((one) => one.now)
  }

  /**
   * Who answers the tools boxed agents call: the server's Tade, which holds
   * the extensions and their keys. Returns the way to stop answering.
   */
  answerCalls(answer: AnswerTool, owns: ((task: string) => boolean) | null = null): () => void {
    const held = { answer, owns }
    this.answering.push(held)
    return () => {
      const at = this.answering.indexOf(held)
      if (at >= 0) this.answering.splice(at, 1)
    }
  }

  /** Whose Tade answers a task's agent's tools: the one that owns it, else one that owns everything. */
  private answererOf(task: string): AnswerTool | null {
    return (
      this.answering.find((one) => one.owns?.(task) === true)?.answer ??
      this.answering.find((one) => one.owns === null)?.answer ??
      null
    )
  }

  /**
   * A tool a node's agent called, run by the server's Tade — only for a run
   * that node said is on that lane, for that task, so one node's word cannot
   * run a tool as another's agent or as a task it holds nothing of. A tool
   * that fails, or one nobody here answers, is a failed call in words. One its
   * agent gave up (`signal`, the node's `uncall`) is told to stop.
   */
  async call(device: string, call: ToolCall, signal?: AbortSignal): Promise<Called> {
    const told = this.lanesTold.get(call.lane)
    if (!told || told.device !== device || told.now.run !== call.run || told.now.task !== call.task)
      return {
        ok: false,
        text: `this server was never told that ${call.run} runs on ${call.lane}, so it runs no tool for it`,
      }
    const open = `${device}:${call.run}:${call.callId}`
    this.callsOpen.set(open, { task: call.task, tool: call.tool })
    try {
      // Whose Tade answers is asked inside: a task file nobody could read is a failed call in words.
      const answering = this.answererOf(call.task)
      if (!answering)
        return { ok: false, text: 'no Tade on this server answers its agents’ tools yet' }
      return { ok: true, text: await answering(call, signal) }
    } catch (cause) {
      return { ok: false, text: cause instanceof Error ? cause.message : String(cause) }
    } finally {
      this.callsOpen.delete(open)
    }
  }

  /** The tools boxed agents are waiting on the server for now, each with its task. */
  calling(): { task: string; tool: string }[] {
    return [...this.callsOpen.values()]
  }

  /** The node a device is, while it is linked; null where it is not. */
  of(device: string): NodeSession | null {
    return this.held.get(device) ?? null
  }

  /** The devices of the nodes linked now. */
  get linked(): string[] {
    return [...this.held.keys()]
  }

  /**
   * Why no agent can start here now: no node linked (`WAITING_FOR_NODE`);
   * null while one is. What the queue holds its work with, so it never tries
   * a start that `first` would refuse.
   */
  nowhere(): string | null {
    if (this.held.size === 0) return WAITING_FOR_NODE
    const placed = this.placing({ project: '' })
    return placed.device === null ? `waiting for room on a node — ${placed.why}` : null
  }

  /**
   * Why no node can take work needing these labels now — the router's own
   * sentence, each node and what it lacks — or null where one can. What
   * queued work that needs a label waits with (`BoxedAgents.unmet`).
   */
  unmet(needs: readonly string[]): string | null {
    if (needs.length === 0 || this.held.size === 0) return null
    const placed = this.placing({ project: '', labels: needs })
    return placed.device === null ? `it needs ${needs.join(', ')}, and ${placed.why}` : null
  }

  /**
   * The node environments are built on and boxes started on now: the one
   * linked first, as a start's is (phase 1's single node; the router is phase
   * 5's). Null where none is linked.
   */
  builder(): string | null {
    return this.placing({ project: '' }).device
  }

  /**
   * A project's environment built on `device` (`tade/1`'s `prepare`): waited
   * for as long as the build may take, and a little more for the node to say
   * how it ended. Throws, in the node's words, where it would not build.
   */
  async prepare(device: string, body: Prepare): Promise<NodeAnswer<'prepare'>> {
    const node = await this.linkedNow(device)
    return node.ask('prepare', body, body.ms + 60_000)
  }

  /** An environment gone from the node that built it: its snapshot and its checkout. */
  async forgetEnvironment(device: string, environment: string): Promise<void> {
    const node = await this.linkedNow(device)
    await node.ask('forget-environment', { environment })
  }

  private first(): NodeSession {
    const [session] = this.held.values()
    if (!session) throw new Error(NO_NODE)
    return session
  }

  /**
   * Every linked node as the router reads it: its last report, or — for one
   * linked that has not reported yet, a node older than reports or one just
   * welcomed — an empty node heard now, which is what phase 1's one node was.
   */
  private seenNow(): NodeSeen[] {
    const now = this.clock()
    return [...this.held.values()].map((session) => {
      const member = this.fleet.of(session.device)
      if (member) {
        const seen = this.fleet.seen().find((one) => one.device === session.device)
        if (seen) return seen
      }
      return {
        device: session.device,
        name: session.device,
        heard: now,
        provider: { name: 'unreported', boundary: 'none', billing: 'own-hardware' },
        labels: [],
        boxes: 0,
        maxBoxes: Number.MAX_SAFE_INTEGER,
        load: 0,
        cpus: 1,
        memoryFree: Number.MAX_SAFE_INTEGER,
        diskFree: Number.MAX_SAFE_INTEGER,
        environments: [],
        mirrors: [],
        projects: [],
        draining: false,
      }
    })
  }

  /** Where a box wanting `want` goes now, by the router, over the linked nodes. */
  private placing(want: Want): Placed {
    const now = this.clock()
    const limit = this.burstLimit?.()
    // What hosted nodes spent this month, from the ledger as it was last folded.
    const hosted = new Set(
      this.fleet
        .all()
        .filter((member) => member.report.provider.billing !== 'own-hardware')
        .map((member) => member.name),
    )
    const spent = this.ledgerOf.spentOn(hosted, now)
    const burst = limit
      ? {
          allowed: limit.allowed,
          // A figure some of whose calls nothing could price cannot say what is left.
          leftUsd: spent.unpriced > 0 ? null : limit.monthUsd - spent.usd,
        }
      : undefined
    // The mode's floor, never below what the start itself asked for.
    const floor = this.boundaryNow()
    const boundary = strongerOf(want.boundary ?? 'none', floor)
    return place({ ...want, boundary, ...(burst ? { burst } : {}) }, this.seenNow(), now)
  }

  /**
   * Where the weakest walls a box may have are read from at each placing: a
   * team's server says `userspace-kernel`, so no node running `none` takes
   * one (design §7.1). `none` until something says.
   */
  boundaryFrom(floor: () => Boundary): void {
    this.boundaryNow = floor
  }

  /**
   * The linked nodes whose boxes have no walls, by name: those that say
   * `none`, and those that have not said, which cannot be shown otherwise.
   * What a server must be rid of before it is a team's.
   */
  unbounded(): string[] {
    return this.seenNow()
      .filter((node) => node.provider.boundary === 'none')
      .map((node) => node.name)
  }

  /**
   * Where `boxes.burst` is read from at each placing: the owner's Tade's
   * config as it reads now. Until something says, no hosted node takes a box.
   */
  burstFrom(limit: () => { allowed: boolean; monthUsd: number }): () => void {
    this.burstLimit = limit
    return () => {
      if (this.burstLimit === limit) this.burstLimit = null
    }
  }

  /**
   * Where `boxes.budgets` is read from on every node's report: the owner's
   * Tade's config as it reads then, handed to the node (`limits`) beside the
   * ledger, so a change holds on every node within a report. Until something
   * says, each node holds its own (`DEFAULT_LIMITS`).
   */
  limitsFrom(limits: () => Promise<SaidLimits>): () => void {
    this.limitsSource = limits
    return () => {
      if (this.limitsSource === limits) this.limitsSource = null
    }
  }

  /** The node a task's box goes on, by the router, or a refusal saying why none can take it. */
  private chosen(agent: AgentStart): { node: NodeSession; why: string } {
    if (this.held.size === 0) throw new Error(NO_NODE)
    const placed = this.placing({
      project: agent.task.split('/')[0] ?? '',
      ...(agent.environment ? { environment: agent.environment } : {}),
      ...(agent.repo ? { repo: agent.repo.from } : {}),
      ...(agent.needs?.length ? { labels: agent.needs } : {}),
    })
    const node = placed.device === null ? undefined : this.held.get(placed.device)
    if (!node) throw new NodeRefused(placed.why)
    return { node, why: placed.why }
  }

  // --- several nodes (design §11) ---

  /**
   * A node's report, heard: kept as its last (`Fleet`), and answered with
   * what every other node spent (`ledger`), so its proxy's budget holds a
   * person's day and the month across nodes. Only a node linked now is heard.
   */
  async reported(device: string, name: string, report: NodeReport): Promise<void> {
    const node = this.held.get(device)
    if (!node) return
    await this.fleet.heard(device, name, report)
    await this.limitsTo(node, name)
    if (!this.opts.usage) return
    try {
      this.ledgerOf.take(await this.opts.usage(this.ledgerOf.cursor), this.clock())
      await node.ask('ledger', this.ledgerOf.elsewhere(name, this.clock()), WHERE_MS)
    } catch (cause) {
      // A node older than `ledger` folds its own journal, as one node always did.
      if (!(cause instanceof NodeRefused))
        await this.append({
          type: 'warning',
          actor: 'system',
          detail: {
            message: `${name} could not be told what the other nodes spent, so its budget counts its own alone for now: ${(cause as Error).message}`,
          },
        })
    }
  }

  /** The server's budgets handed to a node (`limitsFrom`); a node older than the verb keeps its own, said once. */
  private async limitsTo(node: NodeSession, name: string): Promise<void> {
    const source = this.limitsSource
    if (source === null) return
    try {
      await node.ask('limits', await source(), WHERE_MS)
      this.limitsUnsaid.delete(name)
    } catch (cause) {
      // A node older than `limits` holds its own; anything else is said, once a node.
      if (cause instanceof NodeRefused || this.limitsUnsaid.has(name)) return
      this.limitsUnsaid.add(name)
      await this.append({
        type: 'warning',
        actor: 'system',
        detail: {
          message: `${name} could not be told this server's budgets, so it holds its own for now: ${(cause as Error).message}`,
        },
      })
    }
  }

  /** What every other node spent, as `name` is handed it now (`ledger`): for tests and `tade server nodes`. */
  async spentBesides(name: string): Promise<ReturnType<Ledger['elsewhere']>> {
    if (this.opts.usage)
      this.ledgerOf.take(await this.opts.usage(this.ledgerOf.cursor), this.clock())
    return this.ledgerOf.elsewhere(name, this.clock())
  }

  /**
   * A node drained — no new box goes on it, its boxes work on — or taken back
   * into use, by its name: written as `by`'s where a person asked (the desk's
   * Drain), and as the node's own where nobody is named (`tade server drain`).
   */
  async drain(name: string, draining: boolean, by?: string): Promise<void> {
    const member = this.fleet.named(name)
    const node = member ? this.held.get(member.device) : this.held.get(name)
    if (!node) throw new Error(`no node called ${name} is linked to this server now`)
    await node.ask('drain', { draining })
    // Heard at once rather than at its next report, so nothing is placed on it meanwhile.
    if (member)
      await this.fleet.heard(member.device, member.name, { ...member.report, draining }, by)
  }

  /** Every node this server has heard from and what its last report said it is labelled with: no ledger read. */
  labelled(): { name: string; labels: readonly string[]; linked: boolean; heardAt: string }[] {
    return this.fleet.all().map((member) => ({
      name: member.name,
      labels: member.report.labels,
      linked: this.held.has(member.device),
      heardAt: new Date(member.heard).toISOString(),
    }))
  }

  /**
   * Every node this server has heard from, as Boxes & nodes draws them
   * (`FleetNode`, `/v1/nodes`): each one's last report, what its boxes spent
   * this month, each box with whose task it is, what its agent is doing and
   * the lost node it moved from, and for a lost node where each of its boxes
   * went — one whose boxes all moved too, which the Inbox leaves out because
   * it needs nobody.
   */
  async fleetNow(): Promise<FleetNode[]> {
    const now = this.clock()
    if (this.opts.usage) this.ledgerOf.take(await this.opts.usage(this.ledgerOf.cursor), now)
    const lost = new Map(this.lost().map((one) => [one.name, one.boxes]))
    const nameOf = (device: string) => this.fleet.of(device)?.name ?? device
    return this.fleet.all().map((member) => {
      const { report } = member
      return {
        name: member.name,
        linked: this.held.has(member.device),
        heardMs: now - member.heard,
        heardAt: new Date(member.heard).toISOString(),
        lostAt: member.lostAt === null ? null : new Date(member.lostAt).toISOString(),
        local:
          this.machine === null || report.machine === null
            ? null
            : !elsewhereThan(this.machine, report.machine),
        provider: report.provider,
        labels: report.labels,
        draining: report.draining,
        maxBoxes: report.maxBoxes,
        load: report.load,
        cpus: report.cpus,
        memoryFree: report.memoryFree,
        diskFree: report.diskFree,
        environments: report.environments,
        version: report.version,
        spent: this.opts.usage ? this.ledgerOf.spentOn(new Set([member.name]), now) : null,
        boxes: report.boxes.map((box) => {
          const claims = [...this.claimers].filter(([claimer]) => claimer(box.task) === true)
          const told = this.lanesTold.get(agentLane(box.task))
          const doing = told?.device === member.device ? told.now : null
          const from = this.movedFrom.get(box.task)
          return {
            box: box.box,
            task: box.task,
            working: box.working,
            claimed: claims.length > 0,
            person: claims[0]?.[1] ?? null,
            doing:
              doing === null
                ? null
                : {
                    turn: doing.turn,
                    last: doing.did.at(-1)?.about || doing.did.at(-1)?.tool || null,
                  },
            movedFrom: from !== undefined && from !== member.device ? nameOf(from) : null,
          }
        }),
        lost: lost.get(member.name) ?? null,
      }
    })
  }

  /** Every node this server has heard from, as `tade server nodes` lists them. */
  nodes(): {
    name: string
    device: string
    linked: boolean
    heardMs: number
    lost: boolean
    draining: boolean
    boxes: number
    working: number
    maxBoxes: number
    provider: string
    version: string
  }[] {
    const now = this.clock()
    return this.fleet.all().map((member) => ({
      name: member.name,
      device: member.device,
      linked: this.held.has(member.device),
      heardMs: now - member.heard,
      lost: member.lostAt !== null,
      draining: member.report.draining,
      boxes: member.report.boxes.length,
      working: member.report.boxes.filter((box) => box.working).length,
      maxBoxes: member.report.maxBoxes,
      provider: member.report.provider.name,
      version: member.report.version,
    }))
  }

  /**
   * The nodes silent past `LOST_MS` found and written lost (`node_lost`), and
   * each task whose box one held started again on another node (`recover`).
   * Answers the tasks started again. Looked at every `LOOK_LOST_MS`.
   */
  async sweepLost(): Promise<string[]> {
    const moved: string[] = []
    for (const member of await this.fleet.sweep()) {
      for (const box of member.report.boxes) {
        if (await this.recover(box.task, member)) moved.push(box.task)
      }
    }
    return moved
  }

  /**
   * The nodes lost now, each with the boxes it held when it went silent and
   * where each went (`LostNode`): what the desk's Inbox draws as *Node lost*
   * (`/v1/nodes/lost`). A box is `moved` where this server started its task
   * again elsewhere, `waits` where it could not and said why (`recover`), and
   * `moving` until one of the two is known.
   */
  lost(): LostNode[] {
    const members = this.fleet.all()
    return members
      .filter((member) => member.lostAt !== null)
      .map((member) => ({
        name: member.name,
        lostAt: new Date(member.lostAt ?? member.heard).toISOString(),
        provider: member.report.provider.name,
        boxes: member.report.boxes.map(({ task }) => {
          if (this.movedFrom.get(task) === member.device) {
            // Named once a node's report says it holds the box: until then, started but not yet heard of.
            const there = members.find(
              (other) =>
                other.lostAt === null &&
                other.device !== member.device &&
                other.report.boxes.some((box) => box.task === task),
            )
            return { task, state: 'moved' as const, to: there?.name ?? null, why: null }
          }
          const not = this.notMoved.get(task)
          return not?.device === member.device
            ? { task, state: 'waits' as const, to: null, why: not.why }
            : { task, state: 'moving' as const, to: null, why: null }
        }),
      }))
  }

  /** The device of a lost node whose last report held `task`'s box; null where none does. */
  private lostHolding(task: string): string | null {
    return (
      this.fleet
        .all()
        .find(
          (member) =>
            member.lostAt !== null && member.report.boxes.some((box) => box.task === task),
        )?.device ?? null
    )
  }

  /**
   * A task whose node was lost, started again on another (design §11): from
   * its branch as it was last brought back — after every turn its agent ended
   * — with what it was first told and a word on what happened, because its
   * conversation was in the box and did not come with it. Only a task this
   * server started in its life: one it knows nothing of is said, in words,
   * and waits for a person to start it again.
   */
  private async recover(task: string, lost: Member): Promise<boolean> {
    const kept = this.startsKept.get(task)
    const lane = agentLane(task)
    // Its agent's last word was the lost node's: it has ended, as far as anybody here can say.
    const told = this.lanesTold.get(lane)
    if (told?.device === lost.device) this.told(lost.device, lane, null)
    if (!kept) {
      this.notMoved.set(task, {
        device: lost.device,
        why: 'this server did not start it in this run, so it is not started again by itself',
      })
      await this.append({
        type: 'warning',
        task,
        actor: 'system',
        detail: {
          message: `${task}'s box was on ${lost.name}, which is lost, and this server did not start it in this run, so it is not started again by itself: start it again, and it carries on from its branch as last brought back`,
        },
      })
      return false
    }
    this.movedFrom.set(task, lost.device)
    const again: AgentStart = {
      ...kept,
      prompt: [
        `The node your box was on, ${lost.name}, went silent and was taken as lost. This is a new box on another node.`,
        'Your branch is here as it was last brought back, after the last turn you ended; anything you did after that, and anything you had not committed, is gone with that box, and so is your conversation.',
        'Look at what your branch has, then carry on with what you were asked:',
        '',
        kept.prompt ?? '(you were not given an opening instruction)',
      ].join('\n'),
    }
    try {
      await this.start(again, lost.device)
      this.notMoved.delete(task)
      return true
    } catch (cause) {
      this.movedFrom.delete(task)
      this.notMoved.set(task, { device: lost.device, why: (cause as Error).message })
      await this.append({
        type: 'warning',
        task,
        actor: 'system',
        detail: {
          message: `${task}'s box was on ${lost.name}, which is lost, and it could not be started again elsewhere: ${(cause as Error).message}`,
        },
      })
      return false
    }
  }

  /**
   * A lost node back: each box it holds whose task was started again on
   * another node meanwhile is stopped there, so one task never has two
   * agents. Its checkout's uncommitted work is set aside by the node, as any
   * box's is when it is stopped, and that is said.
   */
  private async putRight(member: Member): Promise<void> {
    const node = this.held.get(member.device)
    if (!node) return
    for (const box of member.report.boxes) {
      if (this.movedFrom.get(box.task) !== member.device) continue
      await node.ask('stop', { box: box.box })
      this.movedFrom.delete(box.task)
      await this.append({
        type: 'box_stopped',
        task: box.task,
        actor: 'system',
        detail: {
          node: member.name,
          box: box.box,
          why: 'its node came back after its task was started again on another',
        },
      })
    }
  }

  /** Whether a node is on another machine than this server's, so a path of the server's is not one it can read. */
  private remote(device: string): boolean {
    return elsewhereThan(this.machine, this.fleet.of(device)?.report.machine)
  }

  /**
   * The project's repository handed a node on another machine before a box
   * there is checked out from it (`tade/1`'s `mirror` and `seed`): a bundle of
   * every branch the node's mirror lacks, a piece at a time. Nothing where it
   * lacks nothing.
   */
  private async seed(node: NodeSession, from: string): Promise<void> {
    const { tips } = await node.ask('mirror', { from })
    const heads = (await tipsOf(from, 'refs/heads/')).length
    if (heads === 0) throw new Error(`${from} has no branch to hand ${node.device}`)
    const file = join(tmpdir(), `tade-seed-${randomBytes(8).toString('hex')}.bundle`)
    try {
      const made = await makeBundle(from, ['--branches'], tips, file)
      if (!made.file) return
      for (let offset = 0; offset < made.size; ) {
        const base64 = await pieceOf(made.file, offset)
        const said = await node.ask(
          'seed',
          { from, sha: made.sha256, total: made.size, offset, base64 },
          CLONE_MS,
        )
        offset = said.have
        if (said.done) break
      }
    } finally {
      await rm(file, { force: true })
    }
  }

  /**
   * A task's branch carried back from the box that holds it, on a node on
   * another machine — whose checkout this server cannot read — as a bundle of
   * the commits `have` lacks, a piece at a time, into `file`. Null where there
   * is nothing new, or no node holds its box.
   */
  async carryBack(
    task: string,
    branch: string,
    have: readonly string[],
    file: string,
  ): Promise<string | null> {
    const found = await this.holdingBox(task)
    if (!found) return null
    const box = found.held.box
    const first = await found.node.ask('bundle', { box, branch, have: [...have], offset: 0 })
    if (first.size === 0) return null
    let piece: typeof first | null = first
    return receive({ size: first.size, sha256: first.sha }, file, async (offset) => {
      const now: typeof first =
        piece && piece.offset === offset
          ? piece
          : await found.node.ask('bundle', { box, branch, have: [...have], offset })
      piece = null
      if (now.sha !== first.sha)
        throw new Error(`${task}'s branch changed while it was carried back`)
      return now.base64
    })
  }

  /** Whether the box holding a task is on a node this server cannot read the checkout of. */
  async elsewhere(task: string): Promise<boolean> {
    const found = await this.holdingBox(task)
    return found ? this.remote(found.node.device) : false
  }

  /**
   * The link a node is on now, for asking it something after an await. **A
   * session is one socket, never the node**: a node redials whenever its link
   * drops (and, before `renew`, every hour on purpose), so one held across
   * a wait — `told` assembling what its agent is lent, a start before it of
   * the same task — can be a socket that has closed, which refuses every ask
   * as a dropped link while the node is linked again beside it (TADE-1B).
   * Waits `RELINK_MS` for one between sockets; throws where none comes back.
   * Only for an ask not yet sent: one the dropped socket had sent may have
   * been done, and is never asked again.
   */
  private async linkedNow(device: string, ms = RELINK_MS): Promise<NodeSession> {
    const now = this.held.get(device)
    if (now) return now
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        stop()
        reject(
          new Error(
            `the link to node ${device} dropped and it did not link again within ${Math.round(ms / 1000)}s`,
          ),
        )
      }, ms)
      const stop = this.onJoined((joined) => {
        const session = joined === device ? this.held.get(device) : undefined
        if (!session) return
        clearTimeout(timer)
        stop()
        resolve(session)
      })
    })
  }

  /**
   * A task's agent started: its box made on a node, its harness launched on
   * the lane `<task>/agent`, and `box_started` written. A box whose harness
   * would not launch, or whose start the journal would not take, is stopped
   * again, so nothing is left running that nobody asked for or knows of.
   *
   * **No node linked is a refusal, not Tade's trouble**: `NO_NODE` is thrown
   * before anything is timed, so a person's Start on a server with none is
   * told why in words and never reaches the reporter as a box that failed —
   * the way the queue's tries did before it held its work on `nowhere`
   * (TADE-16).
   */
  async start(
    agent: AgentStart,
    /** The device of a lost node it is being started again from: never placed there again. */
    movedFrom?: string,
  ): Promise<{ node: string; box: string; lane: string }> {
    // Refused here, before anything is timed; which node is asked is `starting`'s, after any wait.
    this.first()
    if (!movedFrom) this.startsKept.set(agent.task, agent)
    // Timed as a box made and a harness launched in it: names from a closed
    // set only — never the task, whose id is made from somebody's title.
    const span = this.report.doing({
      name: 'start an agent in a box',
      op: 'sandbox.create',
      attributes: { 'app.harness': agent.harness, 'app.route.kind': agent.route },
    })
    // One start a task at a time: a node adopts the box a start finds, so a
    // second start while the first is launching would launch its agent twice.
    // After the first, the second finds its agent working and takes it up.
    // How the first ended is its own caller's, who was told: here it is only waited for.
    const before = this.startsOf.get(agent.task) ?? Promise.resolve()
    // Started again by a person while a lost node still holds its box (the
    // Inbox's Start it again): moved from that node as `recover` moves one, so
    // if it comes back its box there is stopped and one task has one agent.
    const from = movedFrom ?? this.lostHolding(agent.task) ?? undefined
    const mine = before.catch(() => {}).then(() => this.starting(agent, span, from))
    this.startsOf.set(agent.task, mine)
    try {
      const started = await mine
      if (from !== undefined && from !== movedFrom) {
        this.movedFrom.set(agent.task, from)
        this.notMoved.delete(agent.task)
      }
      return started
    } catch (cause) {
      // A node's refusal is said where the start goes on, in its words, and
      // the node reports its own trouble: reported here too, it was TADE-17.
      if (!(cause instanceof NodeRefused)) span.wrong(cause)
      throw cause
    } finally {
      if (this.startsOf.get(agent.task) === mine) this.startsOf.delete(agent.task)
      span.end()
    }
  }

  private async starting(
    agent: AgentStart,
    span: Span,
    movedFrom?: string,
  ): Promise<{ node: string; box: string; lane: string }> {
    const box = boxFor(agent.task)
    // Its box where a node holds it already — a server that restarted starts
    // again what it knew was running, and its node found that box — so it is
    // started there, where its work is, and never beside it on another node.
    // A lost node's is not asked: it cannot answer, and its box is put right if it comes back.
    const there = await this.holdingBox(agent.task, movedFrom)
    const still = there ? await this.stillWorking(there, agent) : null
    if (still) return still
    const placed = there ? { node: there.node, why: 'it holds its box' } : this.chosen(agent)
    const node = placed.node
    // A node on another machine is handed the repository first: the server's path is not on its disk.
    if (agent.repo?.from.startsWith('/') && this.remote(node.device))
      await this.seed(node, agent.repo.from)
    const start: BoxStart = {
      box,
      task: agent.task,
      person: agent.person,
      harness: agent.harness,
      route: agent.route,
      ...(agent.git ? { git: agent.git } : {}),
      ...(agent.approvals ? { approvals: agent.approvals } : {}),
      // Only where there is one, so a node older than the field is asked nothing it would refuse.
      ...(agent.allow?.length ? { allow: [...agent.allow] } : {}),
      ...(agent.limits ? { limits: agent.limits } : {}),
      ...(agent.repo ? { repo: agent.repo } : {}),
      ...(agent.budgetUsd !== undefined ? { budgetUsd: agent.budgetUsd } : {}),
      ...(agent.capMinutes !== undefined ? { capMinutes: agent.capMinutes } : {}),
      ...(agent.calls !== undefined ? { calls: agent.calls } : {}),
      ...(agent.environment ? { environment: agent.environment } : {}),
    }
    // A clone of a repository takes as long as its history.
    const ms = agent.repo ? CLONE_MS : undefined
    // The node's making of the box goes on with this trace, where one is timed.
    const trace = span.carry()
    const made = await node.ask('start', { ...start, ...(trace ? { trace } : {}) }, ms)
    try {
      // What would not fit a launch is said, and its box is stopped below.
      const extras = agent.told
        ? await fitExtras(node, await agent.told(made.workdir ?? null))
        : null
      const { lane } = await this.launching(node.device, span, {
        box,
        lane: agentLane(agent.task),
        ...(agent.prompt ? { prompt: agent.prompt } : {}),
        ...(agent.model ? { model: agent.model } : {}),
        ...(agent.fallback ? { fallback: agent.fallback } : {}),
        ...(extras ? { extras } : {}),
        cols: agent.cols ?? 120,
        rows: agent.rows ?? 40,
      })
      await this.append({
        type: 'box_started',
        task: agent.task,
        actor: 'system',
        ...(agent.person ? { for: agent.person } : {}),
        detail: {
          node: node.device,
          box,
          lane,
          harness: agent.harness,
          route: agent.route,
          // Why it went where it did (`place`), and where from if its node was lost.
          placed: placed.why,
          ...(movedFrom ? { movedFrom: this.fleet.of(movedFrom)?.name ?? movedFrom } : {}),
          // Whether it was made from its project's environment, or plain where the node had none to use.
          ...(agent.environment
            ? { environment: agent.environment, from: made.from ?? 'plain' }
            : {}),
        },
      })
      return { node: node.device, box, lane }
    } catch (cause) {
      // A box that was there before this start holds work of its own, and is left holding it.
      if (there) throw cause
      await this.linkedNow(node.device)
        .then((now) => now.ask('stop', { box }))
        .catch((left: Error) => {
          ;(cause as Error).message += ` (and its box could not be stopped: ${left.message})`
        })
      throw cause
    }
  }

  /**
   * A harness launched on its node, timed inside `span` — a start's or a
   * reopen's — and carrying that launch's trace, which the node's launch and
   * its box's calls out after it go on with.
   */
  private async launching(
    device: string,
    span: Span,
    launch: Omit<Launch, 'trace'>,
  ): Promise<{ lane: string }> {
    const timed = span.inside({ name: 'launch the harness', op: 'sandbox.launch' })
    const trace = timed.carry()
    // Asked of the node's link now: what it is lent was assembled since it was last asked.
    return this.linkedNow(device)
      .then((node) => node.ask('launch', { ...launch, ...(trace ? { trace } : {}) }))
      .finally(() => timed.end())
  }

  /**
   * A task's agent brought back to its conversation in the box that keeps it:
   * its harness launched again on its lane with nothing said to it, which its
   * adapter on the node starts on the conversation the box holds. Throws,
   * saying so, where no node holds its box — a box gone took its
   * conversation with it — or its agent is running still.
   */
  async reopen(agent: {
    task: string
    /** Whose the task is; null for the owner. */
    person?: string | null
    /** Tunnels its box may open beside its route's own (`boxes.allow`) as they read now; none unless said. */
    allow?: readonly string[]
    model?: string
    fallback?: string
    told?: AgentStart['told']
    cols?: number
    rows?: number
  }): Promise<{ node: string; box: string; lane: string }> {
    // Timed as a start is, so the launch on the node and its box's calls out
    // after it are one trace with it: no names but the work's own.
    const span = this.report.doing({ name: 'reopen an agent in its box', op: 'sandbox.reopen' })
    try {
      return await this.reopening(agent, span)
    } catch (cause) {
      if (!(cause instanceof NodeRefused)) span.wrong(cause)
      throw cause
    } finally {
      span.end()
    }
  }

  private async reopening(
    agent: Parameters<Nodes['reopen']>[0],
    span: Span,
  ): Promise<{ node: string; box: string; lane: string }> {
    const found = await this.holdingBox(agent.task)
    if (!found) {
      // Every node linked answered and none holds it: the box is gone, so the
      // journal stops calling it up (`boxStep`) — otherwise each Tade opening
      // here takes it up again and says it missing, on every restart, for
      // ever. With no node linked nobody looked, and nothing is written; a
      // node that could not answer threw above (`holdingBox`).
      if (this.held.size > 0)
        await this.append({
          type: 'box_stopped',
          task: agent.task,
          actor: 'system',
          ...(agent.person ? { for: agent.person } : {}),
          detail: { box: boxFor(agent.task), why: 'no node holds its box' },
        })
      throw new Error(
        `no node holds ${agent.task}'s box, and its conversation went with it: start it with what it is to do`,
      )
    }
    const still = await this.stillWorking(found, agent)
    if (still) return still
    const { node, held } = found
    await this.allowing(node, held.box, agent.allow)
    const extras = agent.told ? await fitExtras(node, await agent.told(held.workdir ?? null)) : null
    const box = held.box
    const { lane } = await this.launching(node.device, span, {
      box,
      lane: agentLane(agent.task),
      ...(agent.model ? { model: agent.model } : {}),
      ...(agent.fallback ? { fallback: agent.fallback } : {}),
      ...(extras ? { extras } : {}),
      cols: agent.cols ?? 120,
      rows: agent.rows ?? 40,
    })
    // After it launched, as `box_started` is: the master holds no lane for it,
    // so this is where "it was come back to, and where" is read out of.
    await this.append({
      type: 'box_reopened',
      task: agent.task,
      actor: 'system',
      ...(agent.person ? { for: agent.person } : {}),
      detail: { node: node.device, box, lane },
    })
    return { node: node.device, box, lane }
  }

  /**
   * A task's agent still working in the box a node holds, taken up as it is
   * rather than launched a second time — which the node refuses, and which a
   * start would answer by stopping the box and the work in it — and
   * `box_reopened` written, since it was come back to. Null where it is not
   * working, for a launch.
   */
  private async stillWorking(
    found: { node: NodeSession; held: BoxHeld },
    agent: { task: string; person?: string | null; allow?: readonly string[] },
  ): Promise<{ node: string; box: string; lane: string } | null> {
    const lane = agentLane(agent.task)
    if (!found.held.lanes.some((one) => one.lane === lane && one.alive)) return null
    const { node, held } = found
    await this.allowing(node, held.box, agent.allow)
    await this.append({
      type: 'box_reopened',
      task: agent.task,
      actor: 'system',
      ...(agent.person ? { for: agent.person } : {}),
      detail: { node: node.device, box: held.box, lane },
    })
    return { node: node.device, box: held.box, lane }
  }

  /**
   * A box come back to without a start handed the server's `boxes.allow` as
   * it reads now — none where none was said, as a start would hand it — since
   * a start is what hands a box its list, and an agent still working after a
   * server restarted is taken up with none. Where the node would not (one older
   * than the verb) or could not, the box keeps what it had and that is said:
   * the agent working on is worth more than the list.
   */
  private async allowing(
    node: NodeSession,
    box: string,
    allow: readonly string[] | undefined,
  ): Promise<void> {
    try {
      await node.ask('allow', { box, allow: [...(allow ?? [])] })
    } catch (cause) {
      await this.append({
        type: 'warning',
        actor: 'system',
        detail: {
          message: `${box} on ${node.device} could not be handed boxes.allow as it reads now, and keeps the list it had: ${(cause as Error).message}`,
        },
      })
    }
  }

  /** Whether a node holds a task's box, and so its conversation. */
  async holds(task: string): Promise<boolean> {
    return (await this.holdingBox(task)) !== null
  }

  /**
   * Where a task's agent works in its box — its checkout, the same path inside
   * and out (`BoxHeld.workdir`) — as the node holding it says; null where no
   * node holds its box, or the box has no checkout.
   */
  async workdirOf(task: string): Promise<string | null> {
    return (await this.holdingBox(task))?.held.workdir ?? null
  }

  /**
   * One page of a boxed agent's own work, read on the node holding its box
   * out of its record there (`tade/1`'s `work`): the JSON a local agent's
   * record would answer, so its older history pages the same way. Throws, in
   * words, where no node holds the box, or its node is older than the verb.
   */
  async work(
    task: string,
    ask: { record: string | null; before: number | null; after: number | null; limit: number },
  ): Promise<string> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s box, so its work cannot be read`)
    const answer = await node.ask('work', { box: boxFor(task), task, ...ask })
    return answer.page
  }

  /**
   * What a task's running agent may now spend in its whole life, handed to
   * the box on whichever node holds it (`tade/1`'s `budget`, design §12.4's
   * "+$10"): its proxy holds the agent's next call to it, the box not started
   * again. Throws where no node holds the task's box, or the node refused —
   * one older than the verb keeps the budget the box was started with.
   */
  async budget(task: string, budgetUsd: number): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s box, so its budget cannot be changed`)
    await node.ask('budget', { box: boxFor(task), budgetUsd })
  }

  /**
   * How many model calls a task's running agent may make in its whole life, handed to the box on
   * whichever node holds it (`tade/1`'s `calls`): a person let it go past the give-up cap. Throws
   * where no node holds the task's box, or the node refused.
   */
  async calls(task: string, calls: number): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s box, so its call cap cannot be changed`)
    await node.ask('calls', { box: boxFor(task), calls })
  }

  /**
   * Words said to a task's agent in its box, into its turn by its harness
   * (`steer`); `now`, its turn stopped and the words read at once.
   */
  async steer(task: string, message: string, opts: { now?: boolean } = {}): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s agent`)
    await node.ask('steer', { lane: agentLane(task), message, ...(opts.now ? { now: true } : {}) })
  }

  /** What a task's agent in its box was steered and has not read yet, read now (`hurry`). */
  async hurry(task: string): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s agent`)
    await node.ask('hurry', { lane: agentLane(task) })
  }

  /** A task's agent in its box, its turn ended once the calls it is in have ended (`pause`). */
  async pause(task: string): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s agent`)
    await node.ask('pause', { lane: agentLane(task) })
  }

  /**
   * A task's agent stopped and its box gone, on whichever node holds it, and
   * `box_stopped` written as `person`'s — null for the owner — as its
   * `box_started` was, so they read it as stopped. False where no node holds
   * it, which writes nothing.
   */
  async stop(task: string, person: string | null = null): Promise<boolean> {
    const node = await this.holding(task)
    if (!node) return false
    const box = boxFor(task)
    await node.ask('stop', { box })
    await this.append({
      type: 'box_stopped',
      task,
      actor: 'system',
      ...(person ? { for: person } : {}),
      detail: { node: node.device, box },
    })
    return true
  }

  /**
   * A tool call a task's agent is held at, answered on whichever node holds
   * it: its gate runs there, beside the box, and its request is the one its
   * `permission_request` line named. Throws where no node holds the task, or
   * the call is not held there.
   */
  async decide(
    task: string,
    request: string,
    decision: { allow: boolean; reason?: string; said?: string },
  ): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s agent`)
    await node.ask('decide', { lane: agentLane(task), request, ...decision })
  }

  /**
   * A line run to its end in a task's box, in its checkout, by the node that
   * holds it (`tade/1`'s `run`): a project's own checks run where its agent's
   * work is. Waited for as long as the line may take, and a moment over for
   * the node to say so. Throws where no node holds the task's box.
   *
   * Aborting `signal` stops the line in the box (`run-stop`): it is answered
   * once what it started there is killed, and fails where the stop could not
   * be asked — never left to run on there while it is said to have stopped.
   */
  async run(
    task: string,
    line: Omit<BoxRun, 'box' | 'id'>,
    signal?: AbortSignal,
  ): Promise<NodeAnswer<'run'>> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s box, so nothing can be run in it`)
    // Within what a node takes: a second at least, and never past the longest a line may run.
    const ms = Math.min(RUN_MOST_MS, Math.max(1_000, Math.round(line.ms)))
    const box = boxFor(task)
    const id = randomBytes(8).toString('hex')
    const asked = node.ask('run', { box, ...line, ms, id }, ms + RUN_SLACK_MS)
    if (!signal) return asked
    return new Promise((resolve, reject) => {
      const stop = () => {
        node
          .ask('run-stop', { box, id })
          .catch((cause: Error) =>
            reject(
              new Error(
                `the line in ${task}'s box could not be stopped, and runs on there until its own limit: ${cause.message}`,
              ),
            ),
          )
      }
      signal.addEventListener('abort', stop, { once: true })
      asked.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
      if (signal.aborted) stop()
    })
  }

  /** The node holding a task's box, as the nodes say; null where none does. */
  private async holding(task: string): Promise<NodeSession | null> {
    return (await this.holdingBox(task))?.node ?? null
  }

  /** The node holding a task's box and the box as it says, or null where none does. */
  private async holdingBox(
    task: string,
    besides?: string,
  ): Promise<{ node: NodeSession; held: BoxHeld } | null> {
    const box = boxFor(task)
    for (const node of this.held.values()) {
      // A node lost, or one a task was moved from, is not where it is now.
      if (node.device === besides || this.fleet.of(node.device)?.lostAt != null) continue
      const { boxes } = await node.ask('boxes', {}, WHERE_MS)
      const held = boxes.find((one) => one.box === box)
      if (held) return { node, held }
    }
    return null
  }

  /**
   * A port on the loopback inside a task's box, carried both ways (`tade/1`'s
   * `reach`): what a preview of it is served over, a connection at a time. A
   * string is why not — no node holds the box, or the node's own words.
   */
  async reach(
    task: string,
    port: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> {
    if (this.held.size === 0) return NO_NODE
    const holding = await this.holdingBox(task).catch((cause: Error) => cause.message)
    if (typeof holding === 'string') return `where ${task}'s box is could not be asked: ${holding}`
    if (!holding) return `no node holds ${task}'s box, so nothing in it can be reached`
    return holding.node.reach(boxFor(task), port, bytes, ended)
  }

  /**
   * A file a task's agent made in its box, by its path inside the box's
   * checkout, carried out in pieces (`tade/1`'s `take`) and held to the hash
   * the node gave for it. Throws, in words, where no node holds the box or the
   * file cannot be taken.
   */
  async take(task: string, path: string): Promise<Buffer> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s box, so nothing can be taken out of it`)
    const box = boxFor(task)
    const pieces: Buffer[] = []
    let offset = 0
    let size = 0
    let sha = ''
    do {
      const piece = await node.ask('take', { box, path, offset })
      if (piece.offset !== offset) throw new Error(`the node sent ${path} from the wrong place`)
      size = piece.size
      sha = piece.sha
      const bytes = Buffer.from(piece.base64, 'base64')
      if (bytes.length === 0 && offset < size)
        throw new Error(`the node sent an empty piece of ${path}`)
      pieces.push(bytes)
      offset += bytes.length
    } while (offset < size)
    const whole = Buffer.concat(pieces)
    if (createHash('sha256').update(whole).digest('hex') !== sha)
      throw new Error(`${path} came out of ${task}'s box other than the node read it`)
    return whole
  }

  async open(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> {
    if (this.held.size === 0) return NO_NODE
    const missed: string[] = []
    for (const node of this.held.values()) {
      const listed = await node.ask('boxes', {}, WHERE_MS).catch((cause: Error) => {
        missed.push(`${node.device}: ${cause.message}`)
        return null
      })
      if (!listed?.boxes.some((box) => box.lanes.some((one) => one.lane === lane))) continue
      return node.attach(lane, mode, bytes, ended)
    }
    // A node that could not say is not a node that has none.
    return missed.length > 0
      ? `no node said it holds ${lane}, and ${missed.length} could not say (${missed.join('; ')})`
      : `no node holds a lane ${lane}`
  }

  /**
   * Every box the nodes hold now, with its task and lanes: what a device is
   * listed of its agents' terminals (`shells.ts`). A node that could not say
   * makes the whole a sentence why, because a node that could not look is not
   * one that holds nothing.
   */
  async boxLanes(): Promise<readonly { task: string; lanes: BoxHeld['lanes'] }[] | string> {
    const out: { task: string; lanes: BoxHeld['lanes'] }[] = []
    const missed: string[] = []
    for (const node of this.held.values()) {
      const listed = await node.ask('boxes', {}, WHERE_MS).catch((cause: Error) => {
        missed.push(`${node.device}: ${cause.message}`)
        return null
      })
      for (const box of listed?.boxes ?? []) out.push({ task: box.task, lanes: box.lanes })
    }
    return missed.length > 0
      ? `${missed.length} node${missed.length === 1 ? '' : 's'} could not say what they hold (${missed.join('; ')})`
      : out
  }
}

/** The stronger of two walls, in the router's order. */
function strongerOf(a: Boundary, b: Boundary): Boundary {
  return BOUNDARIES.indexOf(a) >= BOUNDARIES.indexOf(b) ? a : b
}
