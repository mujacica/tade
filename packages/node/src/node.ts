import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import type { EventInput, LaneId, TadeEvent } from '@tade/core'
import { CHAIN_START, type Epoch, isEpoch } from '@tade/core/feeds'
import { FIRST_CONVERSATION } from '@tade/core/fresh'
import {
  Assembly,
  alsoFailed,
  BUNDLE_MOST,
  makeBundle,
  pieceOf,
  tipsOf,
} from '@tade/core/git-bundle'
import { labelsTogether, OwnLabels } from '@tade/core/machine-labels'
import { providerName } from '@tade/core/providers'
import { PtyDriver } from '@tade/drivers-pty'
import {
  allowFor,
  type BoxRoute,
  type BudgetLimits,
  boxEnv,
  EgressProxy,
  type Elsewhere,
  keyFor,
  proxyEnv,
  proxyRouteOf,
  RELAY_PORT,
  ROUTES,
  type Route,
  routeEnv,
  routesFor,
  type SaidLimits,
  subscriptionSecret,
  type Wanting,
  wantingFor,
} from '@tade/egress'
import type { PermissionDecision, RunId } from '@tade/harnesses-core'
import { installBoxEnv, MODEL_CREDENTIAL } from '@tade/harnesses-durable/box-env'
import { BOX_ENV, type Boxed, type BoxedRoute } from '@tade/harnesses-durable/boxed'
import { storePath } from '@tade/harnesses-durable/record'
import { workInStore } from '@tade/harnesses-durable/store-read'
import { DEFAULT_INDEX, FeedServer, type Given, Journal, openIndex } from '@tade/journal'
import type { JournalIndex } from '@tade/journal-index-core'
import type { NodeTerminal, NodeUplink } from '@tade/protocol/client'
import {
  BACKGROUND_MOST,
  type BoxExtras,
  type BoxHeld,
  type BoxRun,
  type BoxRunStop,
  CARRY_CHUNK,
  type LaneDoing,
  type Lend,
  type NodeAnswer,
  type NodeReport,
  TAKE_MOST,
  type Take,
  ToolCall,
  WORK_PAGE_BYTES,
  type WorkAskBody,
} from '@tade/protocol/node'
import {
  execStoppable,
  type Sandbox,
  type SandboxLimits,
  type SandboxProvider,
} from '@tade/sandboxes-core'
import { ask } from '@tade/server/socket'
import { type Carried, carriedOf, noReporter, type Reporter, type Span } from '@tade/telemetry'
import type { ExtensionCall } from '@tade/workbench/workers'
import {
  type Checkout,
  checkOut,
  checkoutFolder,
  copyCheckout,
  Mirrors,
  mirrorCredential,
  mirrorFolder,
  uncommittedIn,
} from './checkout.ts'
import { Environments } from './environments.ts'
import { BOXED_HARNESSES, type BoxedHarness, boxedHarness, signInWayOf } from './harnesses.ts'
import { BoxLane } from './lanes.ts'
import { type AskedRoute, workingRoute } from './link.ts'
import { ranOutput } from './output.ts'
import { Pieces } from './pieces.ts'
import { canRunAgents, openProvider } from './providers.ts'
import { reachIn } from './reach.ts'
import { drainingIn, MAX_BOXES, REPORT_MS, reportOf, setDraining } from './report.ts'

export { ranOutput } from './output.ts'

import { BATCH_BYTES } from './push.ts'
import {
  codeIn,
  linkIn,
  SIGN_IN_BOX_MS,
  SIGN_IN_CODE,
  SIGN_IN_DOWN_MS,
  SIGN_IN_HELD_MS,
  SIGN_IN_LINK_MS,
  SIGN_IN_TAKEN_MS,
  SIGN_IN_TASK,
  SIGN_IN_TOKEN_MS,
  type SignInStage,
  SigningIn,
  screenOf,
  within,
} from './sign-in.ts'
import {
  REFRESHABLE,
  type RefreshableCredential,
  Subscriptions,
  type SubscriptionsOptions,
} from './subscriptions.ts'
import {
  canSupervise,
  carriedFolder,
  SOCKET_PATH_MAX,
  Supervision,
  supervisionFolder,
} from './supervised.ts'

// The node agent (design §6.2, §13.2): what runs on a machine that runs
// agents, beside — never inside — the boxes it makes.
//
// - **Boxes**, through a `SandboxProvider` named in the registry.
// - **Each box's one way out**, an egress socket of its own that the node's
//   proxy listens on, and the relay inside the box that harnesses reach it by
//   (`@tade/egress`). The credentials stay here: a box's environment holds a
//   base URL and a placeholder.
// - **Its own journal**, segmented like the master's, where the proxy's
//   `usage` and `egress_refused` lines go, and which the budget is a fold over.
//   It is pushed to the master as a feed (`FeedServer.give` → the master's
//   `take`), so the node is the one writer of its own lines and the master
//   holds a copy, never a second truth.
//
// - **Its agents' lanes**: a view onto Tade's own agent, which runs on the
//   node beside its box with its tools in the box (`launch`, `harnesses.ts`),
//   carried to whoever opens it (`attach`). The agent is its agent host's, not
//   this process's, so a node that stops leaves every agent working, and the
//   node started again finds each box it left (`open`) and opens a lane on its
//   agent when somebody comes back to it.
//
// What a node is told to do — start this box, launch that agent, stop it —
// comes from the master over `tade/1` (`link.ts`, `@tade/protocol/node`).

/** What a call through a lent way out is filed under: the orchestrator's conversation, as its own usage is. */
export const LENT_TASK = FIRST_CONVERSATION

/** Each route a node may lend, as the key the owner keeps for it is called in Setup › Models. */
const LENT_TITLES: Readonly<Record<'anthropic' | 'openrouter' | 'openai', string>> = {
  anthropic: `${providerName('anthropic')} API key`,
  openrouter: `${providerName('openrouter')} key`,
  openai: `${providerName('openai')} API key`,
}

export interface NodeOptions {
  /** The node's own folder: its journal, its boxes, its egress sockets. */
  home: string
  /** The node's name, as the master knows it: `node:<name>` is its actor. */
  name: string
  /** A provider by its registry name, or one a test makes. */
  provider: string | ((root: string) => SandboxProvider)
  /** A credential by name, read at the moment a call needs it. */
  secret: (name: string) => string | undefined
  /**
   * A credential kept by name, where the node made one itself — its owner's
   * subscription, signed in to in a box (`signIn`). None, and the node signs
   * nobody in.
   */
  keep?: (name: string, value: string) => void
  /**
   * For tests: how a refreshable subscription is read and refreshed — its
   * vendors' credentials, the fetch that reaches their token endpoints, the
   * clock. The vendors' own (`REFRESHABLE`) unless said.
   */
  subscriptions?: Pick<SubscriptionsOptions, 'credentials' | 'fetch' | 'now'>
  /** The master's socket, where this node's journal goes. None: it is kept here only. */
  master?: string
  limits?: BudgetLimits
  routes?: Readonly<Record<string, Route>>
  /** A journal index a test hands in; the node's SQLite one otherwise. */
  makeIndex?: () => JournalIndex
  /** Where a box's relay listens inside it. */
  relayPort?: number
  /**
   * How long a box whose agents have all ended their turn, and which nothing
   * has needed, is left running before it is paused (`pauseIdle`); `IDLE_PAUSE_MS`
   * unless said, and 0 never. Only where the provider can pause a box.
   */
  idlePauseMs?: number
  /** The clock idleness is read by; the machine's unless a test hands its own. */
  now?: () => number
  /** How long a box is given to answer before it is started again (`answers`); `ANSWER_MS` unless a test says. */
  answerMs?: number
  /** Where the node says what went wrong that it could not write down. */
  trouble?: (message: string) => void
  /** How each harness runs in a box, by name; `BOXED_HARNESSES` unless a test hands in its own. */
  harnesses?: Readonly<Record<string, BoxedHarness>>
  /**
   * Where the node's own trouble goes and its work is timed — a box made, a
   * call through its proxy, its agents' turns — opened by `tade node run`
   * from the node's home's config (`reporterIn`). None unless said.
   */
  report?: Reporter
  /** How long a box's start may take (`ProviderOpening.startMs`); the provider's own unless said. */
  boxStartMs?: number
  /** How long a sign-in's box has to be made and its way out started; `SIGN_IN_BOX_MS` unless said. */
  signInBoxMs?: number
  /** How long a sign-in's program has to show it took the code; `SIGN_IN_TAKEN_MS` unless said. */
  signInTakenMs?: number
  /** How long a sign-in's program has to give what it signed in to; `SIGN_IN_TOKEN_MS` unless said. */
  signInTokenMs?: number
  /**
   * What it is labelled by hand, for work that wants a label (`Want.labels`,
   * design §11), beside the ones worked out on the machine (`ownLabels`).
   */
  labels?: readonly string[]
  /**
   * The labels worked out on the machine — its OS, architecture and tools
   * (`machine-labels.ts`) — looked at every so often; a test hands its own.
   */
  ownLabels?: OwnLabels
  /** The most boxes it holds at once (`MAX_BOXES` unless said): the router's room. */
  maxBoxes?: number
  /** The Tade it runs, as its reports say: what an upgrade is read from. */
  version?: string
  /** How often it reports to its master (`REPORT_MS` unless a test says). */
  reportMs?: number
  /** For tests of the egress proxy: how a tunnel's name resolves and what counts as public. */
  tunnels?: Pick<ConstructorParameters<typeof EgressProxy>[0], 'lookup' | 'reachable' | 'connect'>
}

/**
 * What the master answers a batch of this node's journal with, whichever way
 * it went — its socket on this machine, or `tade/1`'s `give`: the part a node
 * acts on.
 */
export type FeedAnswer =
  | { took: number; held: { seq: number; h: string } }
  | { refused: string; want: { seq: number; h: string } | null }

export interface BoxStart {
  /** The box's id, as the provider names it. */
  id: string
  task: string
  /** Whose the task is: the budget's person. Null for the owner. */
  person: string | null
  /** The harness in the box, as its usage is filed. */
  harness: string
  /** How its model calls leave: a key route through the proxy, or a subscription tunnel. */
  route: BoxRoute
  /** Forges it pushes to, as `https://<host>/` → the proxy's git route. */
  git?: Readonly<Record<string, string>>
  limits?: SandboxLimits
  /** Anything else the harness needs, which may never be a key (`checkSpec`). */
  env?: Readonly<Record<string, string>>
  /** Whether its agent's tool calls are held for a person (`policy`); `bypass` unless said. */
  approvals?: 'bypass' | 'policy'
  /**
   * Tunnels it may open beside its route's own, as `host:port`: the server's
   * `boxes.allow`. Kept with the box, so one taken back keeps what it was last
   * started with; a start of a box already held hands it the list as it reads
   * now (`allowedNow`).
   */
  allow?: readonly string[]
  /** The task's repository, checked out in the box on its branch as its agent's working folder (`checkout.ts`). */
  repo?: Checkout
  /** What its agent may spend in its whole life, in dollars (`BoxStart.budgetUsd` on the wire); the node's own task limit unless said. */
  budgetUsd?: number
  /** The minutes its agent may work before its calls are refused (`BoxStart.capMinutes` on the wire). */
  capMinutes?: number
  /** The model calls its agent may make in its whole life, where a person raised the cap (`BoxStart.calls`). */
  calls?: number
  /**
   * The project's environment to make the box from (`environments.ts`): its
   * snapshot, and a copy of its checkout as the task's. One this node does not
   * hold, or cannot use, is a box made plain, and that is said (`madeFrom`).
   */
  environment?: string
  /**
   * The server's trace this start is part of (`BoxStart.trace` on the wire),
   * read again with `carriedOf` before anything goes on with it: a master is
   * trusted to ask, not to be well formed. Never kept with the box.
   */
  trace?: Carried
}

/** A harness launched in a box (`Launch` on the wire, its extras unpacked). */
export interface LaunchOptions {
  box: string
  lane: string
  prompt?: string
  model?: string
  /** The route's fallback model, spelled as `model` is, for a content-policy refusal. */
  fallback?: string
  /** What Tade tells it and lends it, beside its harness's own (`BoxExtras`). */
  extras?: BoxExtras
  cols: number
  rows: number
  /** The server's trace this launch is part of, read again with `carriedOf`; never kept with the box. */
  trace?: Carried
}

/** Who this node is, and which life of its journal: minted once, kept in `node.json`. */
interface NodeFile {
  name: string
  epoch: Epoch
}

/**
 * The relay a box runs. Its types are stripped here and it is written as
 * plain JavaScript, because the `node` a box finds first may be the
 * machine's own and older than the type stripping this repository runs on.
 */
const RELAY = createRequire(import.meta.url).resolve('@tade/egress/relay')

/**
 * Why a box made for `was` is not one `now` can be started in, or null where
 * it is: the harness, the route and the person are fixed in what the box was
 * made with, and a checkout is shown it only when it is made. Never a route's
 * token, which is refreshed.
 */
export function unlike(was: BoxStart, now: BoxStart): string | null {
  if (was.harness !== now.harness) return `was made for ${was.harness}, not ${now.harness}`
  const vendor = (route: BoxRoute) =>
    route.kind === 'subscription' ? `${route.vendor} subscription` : route.kind
  if (vendor(was.route) !== vendor(now.route))
    return `was made for the ${vendor(was.route)} route, not ${vendor(now.route)}`
  if ((was.person ?? null) !== (now.person ?? null)) return 'was made for somebody else'
  if (now.repo && !was.repo) return 'was made without a checkout of its repository'
  return null
}

/** How much of a file taken out of a box (`take`) one answer carries: what fits `CARRY_CHUNK` as base64. */
const TAKE_PIECE = (CARRY_CHUNK / 4) * 3

/** How long a lane's agent's changes wait to be told its server together. */
const TELL_MS = 100

/** The most of a tool call a frame carries, below `MAX_FRAME` with room for the frame around it. */
const CALL_MOST = 60_000

/** A box's name in the node's folders: short, because a socket's path is held to about a hundred bytes. */
const shortFor = (box: string) => createHash('sha256').update(box).digest('hex').slice(0, 10)

/**
 * The node's folder for a box whose harness runs beside it (`outside`):
 * `<home>/o/<hash>`, its lanes' home where the node has none. Never shown to the box.
 */
export function outsideFolder(home: string, box: string): string {
  return join(home, 'o', shortFor(box))
}

/**
 * A box's folder of its own for its way out: `<home>/e/<hash>`. A provider may
 * bind the folder rather than the socket (gVisor does), and a box must never
 * see another's way out.
 */
export function egressFolder(home: string, box: string): string {
  return join(home, 'e', shortFor(box))
}

/** The home a device sign-in's program writes what it signed in to, shown to its box (`SignInHome`). */
export function signInHome(home: string, id: string): string {
  return join(home, 'sign-in', id)
}

/**
 * A box's egress socket, in its own folder; thrown, saying so, where the
 * node's home is too deep for one — asked before anything is made, so it is
 * said when the box is asked for rather than as a socket that would not bind.
 */
export function egressSocket(home: string, box: string): string {
  const socket = join(egressFolder(home, box), 'egress.sock')
  const bytes = Buffer.byteLength(socket)
  if (bytes > SOCKET_PATH_MAX) {
    throw new Error(
      `the node's home ${home} is too deep for its boxes' way out: ${socket} would be ${bytes} bytes long, past ${SOCKET_PATH_MAX}. Give the node a shorter home`,
    )
  }
  return socket
}

/**
 * What the node keeps of a box it started, so a node started again can take
 * it back whole: how it was asked for, where its relay listens, and the run
 * supervised on each of its lanes. `<home>/started/<hash>.json`, gone with
 * the box.
 */
interface Started {
  start: BoxStart
  port: number
  runs: Record<string, RunId>
  /**
   * How each run's lane was opened, by lane: its lanes are the node's own
   * terminals and end with it, while its agent works on in its agent host, so
   * a node started again opens each again on the line it was opened on
   * (`viewAgain`). Never a credential (`withoutCredentials`).
   */
  views?: Record<string, View>
  /** Whether it was made from the environment its start named (`madeFrom`), so one taken back still says. */
  from?: 'environment' | 'plain'
}

const startedFile = (home: string, box: string) => join(home, 'started', `${shortFor(box)}.json`)

/** The line a lane was opened on, as it is kept (`Started.views`): its opening instruction never in it. */
interface View {
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  cols: number
  rows: number
}

/** A lane's environment as it is kept: anything named as a model's credential left out (`MODEL_CREDENTIAL`). */
function withoutCredentials(env: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !MODEL_CREDENTIAL.test(key)))
}

/**
 * A start as it is kept (`Started`), with anything a node before this one put
 * on its route left out: a subscription's token rode on it once, when it was
 * handed to the box, and a token is the node's secret, never a copy in a file.
 */
function withoutToken(start: BoxStart): BoxStart {
  const route = start.route as BoxRoute & { token?: unknown }
  if (route.kind !== 'subscription' || route.token === undefined) return start
  return { ...start, route: { kind: 'subscription', vendor: route.vendor } }
}

/**
 * How long a box is given to run `true` before it is taken as not answering
 * (`answers`) and started again. A box that answers does so in well under a
 * second, gVisor's included; one that has not in ten is wedged.
 */
export const ANSWER_MS = 10_000

/**
 * How long a box is left idle before it is paused (`pauseIdle`): a quarter
 * of an hour — longer than a person takes to read what an agent ended its
 * turn with and answer, so a conversation going on is not paused under it,
 * while a box nobody came back to stops taking memory and CPU from those
 * working (a box's limits are reserved whether it works or not, design §10.6).
 */
export const IDLE_PAUSE_MS = 15 * 60_000

/**
 * How long a stopped box's uncommitted work is kept in `<home>/set-aside/`
 * (`dropCheckout`) before it is removed, and said: a month — long past the
 * six hours a box no task claims is left before it is stopped
 * (`ORPHAN_GRACE_MS`), so whoever's work it was has had time to hear where it
 * is and take it, while a node stopping boxes for years does not fill its disk.
 */
export const SET_ASIDE_KEPT_MS = 30 * 24 * 60 * 60_000

/**
 * When a set-aside checkout (`<box>-<ISO time with : and . as ->`) was set
 * aside, as `dropCheckout` named it; null for a name it did not write, which
 * is never removed.
 */
export function setAsideAt(name: string): number | null {
  const at = /-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(name)
  if (!at) return null
  const when = Date.parse(`${at[1]}T${at[2]}:${at[3]}:${at[4]}.${at[5]}Z`)
  return Number.isNaN(when) ? null : when
}

/** A box started here, or started by a node before this one and taken back. */
interface Held {
  box: Sandbox
  socket: string
  start: BoxStart
  port: number
  supervision: Supervision
  /** Its lanes: views on the node onto its agents, which run beside it (`outside`). */
  lanes: PtyDriver
}

export class NodeAgent {
  readonly name: string
  readonly provider: SandboxProvider
  readonly proxy: EgressProxy
  private readonly opts: NodeOptions
  private readonly journal: Journal
  private readonly index: JournalIndex
  private readonly feed: FeedServer
  private readonly epoch: Epoch
  private readonly boxes = new Map<string, Held>()
  /** A bare mirror of every repository its boxes were checked out from (`Mirrors`). */
  readonly mirrors: Mirrors
  /** What its agents are carried that was too big for a launch, by hash (`carry`). */
  readonly pieces: Pieces
  /** The projects' environments this node has built (`prepare`). */
  readonly environments: Environments
  /** When each box held was last needed (`touch`): what idleness is read from. */
  private readonly touched = new Map<string, number>()
  /** Boxes this node paused for idleness, so only those are carried on by it (`awake`). */
  private readonly pausedIdle = new Set<string>()
  /** The look for idle boxes, every while (`pauseIdle`); none where nothing is paused. */
  private idleLook: ReturnType<typeof setInterval> | null = null
  /** Whether each box made from a start naming an environment was made from it; kept with the box (`Started.from`). */
  private readonly madeFroms = new Map<string, 'environment' | 'plain'>()
  /** The lines running in boxes that the server named (`run`'s `id`), by box and name: how `runStop` stops one. */
  private readonly running = new Map<string, AbortController>()
  /** What is kept of each box, written one at a time (`keep`). */
  private keeping: Promise<void> = Promise.resolve()
  /**
   * Boxes a node before this one left that could not be taken back whole —
   * nothing was kept of them, or what was could not be reopened — found again:
   * listed and stopped like any other, and nothing more.
   */
  private readonly found = new Map<string, { box: Sandbox }>()
  /** How each running agent's lane was opened, by lane: what a node started again opens it on (`Started.views`). */
  private readonly views = new Map<string, View>()
  /** Closed (`close`): its lanes ending then are its own doing, and end no run. */
  private closed = false
  /** The file each box is having taken out of it (`take`), read whole, until its last piece goes. */
  private readonly taking = new Map<string, { path: string; bytes: Buffer; sha: string }>()
  /** Every agent's lane, by its name: `<task>/agent`. */
  private readonly lanes = new Map<string, BoxLane>()
  /**
   * Each box's trace now, by box: the making of it, then its latest launch —
   * what every call through its proxy goes on with (`BoxEgress.trace`), so its
   * agent's calls out are part of the start or the reopen that launched it,
   * with nothing asked of the harness. Kept in memory only: a box taken back
   * after the node restarts has none until it is launched again.
   */
  private readonly traces = new Map<string, Carried>()
  /** The run supervised on each lane, by the lane's name. */
  private readonly runs = new Map<string, RunId>()
  /** Where the master's copy of this journal ends, as it last said. */
  private cursor = { after: 0, h: CHAIN_START }
  /** What this node may say to its server unasked, while it is linked (`linked`). */
  private uplink: NodeUplink | null = null
  /** The report to its master, every `REPORT_MS` while linked. */
  private reporting: ReturnType<typeof setInterval> | null = null
  /** Whether it takes new boxes: read from its home when it opens, kept there when it changes (`drain`). */
  private drained = false
  /** The labels worked out on its machine, looked at again every so often (`OwnLabels`). */
  private ownLabels: OwnLabels | null = null
  /** What its last look at its labels could not ask, said once until it changes. */
  private labelsUnsaid = ''
  /** What every other node spent, as its master last said (`ledger`): added to its proxy's budget. */
  private spentElsewhere: Elsewhere | null = null
  /** Each box's branch being carried back to its master as a bundle (`bundle`), by box. */
  private readonly bundles = new Map<string, { file: string; size: number; sha: string }>()
  /** A repository's bundle being put together for its mirror (`seed`), by where a start names it from. */
  private readonly seeding = new Map<string, Assembly>()
  /** Lanes whose agent changed, to be told the server together a moment later (`changed`). */
  private readonly changing = new Set<string>()
  private telling: ReturnType<typeof setTimeout> | null = null
  /**
   * What each task's agent was last refused a launch for, for want of a
   * credential: said as itself once, and `again` until one launches.
   */
  private readonly wantingSaid = new Map<string, string>()
  /** Subscriptions being signed in to (`signIn`), by their box, each let go of past `SIGN_IN_HELD_MS`. */
  private readonly signingIn = new Map<
    string,
    { one: SigningIn; timer: ReturnType<typeof setTimeout> }
  >()

  private constructor(
    opts: NodeOptions,
    parts: { provider: SandboxProvider; journal: Journal; index: JournalIndex; epoch: Epoch },
  ) {
    this.opts = opts
    this.name = opts.name
    this.provider = parts.provider
    this.journal = parts.journal
    this.index = parts.index
    this.epoch = parts.epoch
    this.feed = new FeedServer(parts.journal)
    this.mirrors = new Mirrors({
      home: opts.home,
      say: (message) => this.say(message),
      // The token the box's proxy attaches on the same forge's git route, so a
      // private repository is cloned here as its agent will fetch it there.
      credential: (from) => mirrorCredential(from, opts.routes ?? ROUTES, opts.secret),
    })
    this.pieces = new Pieces(opts.home)
    // The node's subscriptions, the only thing that refreshes one: each call
    // through a subscription's route is handed a current access token.
    const subscriptions = new Subscriptions({
      secret: opts.secret,
      ...(opts.keep ? { keep: opts.keep } : {}),
      ...opts.subscriptions,
    })
    this.proxy = new EgressProxy({
      routes: opts.routes,
      secret: opts.secret,
      subscription: (vendor, person) => subscriptions.attach(vendor, person),
      record: (line) => this.write(line),
      // The turn ceiling folds the same journal's turn boundaries beside its
      // usage rows; the proxy keeps no tally of its own.
      events: () => this.journal.read({ types: ['usage', 'turn_started', 'turn_done'] }),
      limits: opts.limits,
      elsewhere: () => this.spentElsewhere,
      ...(opts.report ? { report: opts.report } : {}),
      ...opts.tunnels,
    })
    this.environments = new Environments({
      home: opts.home,
      provider: parts.provider,
      proxy: this.proxy,
      mirrors: this.mirrors,
      relay: (box, port) => this.relay(box, port),
      port: opts.relayPort ?? RELAY_PORT,
      socket: (box) => ({
        socket: egressSocket(opts.home, box),
        folder: egressFolder(opts.home, box),
      }),
      write: (line) => this.write(line),
      actor: `node:${opts.name}`,
    })
  }

  static async open(opts: NodeOptions): Promise<NodeAgent> {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(opts.name)) {
      throw new Error(
        `a node may be called lower case letters, digits and dashes, not "${opts.name}"`,
      )
    }
    await mkdir(opts.home, { recursive: true, mode: 0o700 })
    await mkdir(join(opts.home, 'e'), { recursive: true, mode: 0o700 })
    await mkdir(join(opts.home, 'started'), { recursive: true, mode: 0o700 })
    const file = await ensureNodeFile(opts.home, opts.name)
    const index =
      opts.makeIndex?.() ?? openIndex(DEFAULT_INDEX, { path: join(opts.home, 'journal.db') })
    let journal: Journal
    try {
      journal = await Journal.open({
        dir: join(opts.home, 'journal'),
        index,
        // Every line is given to the master in a batch that fits one frame, so
        // none may be larger than a batch: one that was would stop the push there.
        maxLineBytes: BATCH_BYTES,
        trouble: opts.trouble,
      })
    } catch (cause) {
      index.close()
      throw cause
    }
    const root = join(opts.home, 'boxes')
    const provider =
      typeof opts.provider === 'string'
        ? openProvider(opts.provider, { root, startMs: opts.boxStartMs })
        : opts.provider(root)
    const node = new NodeAgent(opts, { provider, journal, index, epoch: file.epoch })
    node.drained = await drainingIn(opts.home)
    await node.findAgain()
    node.lookForIdle()
    // Pieces nobody asked for in a month go; one that cannot is said, and starts nothing less.
    await node.pieces
      .sweep(Date.now())
      .catch((cause: Error) =>
        node.say(`old carried pieces could not be removed: ${cause.message}`),
      )
    return node
  }

  /**
   * Every box a node before this one left: a node restarted takes back what
   * it kept of each (`Started`) — its way out opened again, its agents
   * supervised again and a lane opened again onto each, which its agent host
   * kept working while no node was here (`takeBack`). A box that cannot be
   * taken back is said, and held all the same, so it can still be stopped.
   */
  private async findAgain(): Promise<void> {
    let listed: Awaited<ReturnType<SandboxProvider['list']>>
    try {
      listed = await this.provider.list()
    } catch (cause) {
      this.say(
        `the boxes a node before this one left could not be listed: ${(cause as Error).message}`,
      )
      return
    }
    const unstartable = new Map<string, { box: Sandbox; tried: string }>()
    for (const info of listed) {
      // What it was started for is read first: what a box is, is the node's word, never the box's.
      const kept = await this.kept(info.id)
      const box = await this.provider.reopen(info.id).catch((cause: Error) => {
        this.say(`${info.id} could not be found again: ${cause.message}`)
        return null
      })
      if (!box) continue
      // Brought back to work before anything is asked of it: a box stopped —
      // a reboot, a crash — is started, and one that does not answer is
      // started again. One that cannot be is made again below from what its
      // task keeps here, where something was kept of what it was started for;
      // otherwise its task's next start makes it again (`adopting`).
      const why = await this.answers(box)
      const tried = why ? await this.restarted(box, why) : null
      if (tried !== null) {
        if (kept) {
          unstartable.set(info.id, { box, tried })
          continue
        }
        this.found.set(info.id, { box })
        continue
      }
      if (kept && (await this.takeBack(box, kept))) {
        // Started again, its relay went with what ran in it.
        if (why) await this.relay(box, kept.port).catch((cause: Error) => this.say(cause.message))
        continue
      }
      this.found.set(info.id, { box })
    }
    // What a node before this one kept of a box the provider no longer has,
    // or has but cannot start: made again from its task's folders here.
    for (const kept of await this.allKept()) {
      const id = kept.start.id
      if (this.boxes.has(id) || this.found.has(id)) continue
      const broken = unstartable.get(id)
      if (!broken && listed.some((info) => info.id === id)) continue
      const tried = broken?.tried ?? 'was gone'
      await this.remake(kept.start, kept.port, broken?.box ?? null).catch((cause: Error) =>
        this.say(
          `${id} ${tried}, and making it again from what its task keeps here failed: ${cause.message}`,
        ),
      )
    }
  }

  /** Everything kept of the boxes started here (`keep`); one that cannot be read is said and passed. */
  private async allKept(): Promise<Started[]> {
    let names: string[]
    try {
      names = await readdir(join(this.opts.home, 'started'))
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw cause
    }
    const all: Started[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        all.push(
          this.filled(JSON.parse(await readFile(join(this.opts.home, 'started', name), 'utf8'))),
        )
      } catch (cause) {
        this.say(`what was kept in started/${name} could not be read: ${(cause as Error).message}`)
      }
    }
    return all
  }

  /**
   * Null where a box runs a program now; otherwise why not, in words that
   * follow its id — `was stopped`, `did not answer in 10s`. Asked of a box
   * before anything is started in it, so a box a reboot stopped, or one that
   * hangs, is brought back rather than refusing its task's work.
   */
  private async answers(box: Sandbox): Promise<string | null> {
    if (box.info.state !== 'running') return `was ${box.info.state}`
    const ms = this.opts.answerMs ?? ANSWER_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`did not answer in ${ms / 1000}s`), ms)
    })
    const asked = box.exec(['true'], { cwd: '/', timeoutMs: ms }).then(
      (ran) =>
        ran.code === 0
          ? null
          : `could not run a program (${ran.timedOut ? 'it ran out of time' : `it ended ${ran.code}`}${ran.stderr.trim() ? `: ${ran.stderr.trim().split('\n').at(-1)}` : ''})`,
      (cause: Error) => `could not run a program: ${cause.message}`,
    )
    try {
      return await Promise.race([asked, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * A box that did not answer (`why`) started again where it is
   * (`Sandbox.restart`) and asked again: null where it answers now, otherwise
   * what was tried and why it failed, in words that follow its id.
   */
  private async restarted(box: Sandbox, why: string): Promise<string | null> {
    // A box paused — for idleness, by this node or one before it — is carried
    // on where it is: starting it again would end what is running in it.
    if (box.info.state === 'paused' && this.provider.capabilities.pause) {
      const resumed = await box.resume().then(
        () => null,
        (cause: Error) => cause.message,
      )
      this.pausedIdle.delete(box.info.id)
      if (resumed === null && (await this.answers(box)) === null) return null
    }
    const { restart, why: whyNot } = this.provider.capabilities
    if (!restart)
      return `${why}, and ${this.provider.name} cannot start a box again: ${whyNot.restart ?? 'it declares it cannot'}`
    try {
      await box.restart()
    } catch (cause) {
      return `${why}, and starting it again failed: ${(cause as Error).message}`
    }
    const still = await this.answers(box)
    return still ? `${why}, and once started again it ${still}` : null
  }

  /**
   * A box held here made to work before it is used: started again where it
   * does not answer, its relay with it, and made again from what its task
   * keeps where it cannot be started. Its lanes ended with what ran in it.
   * Throws one sentence naming the box, what was tried and why it failed —
   * said once, where its task's start reads it.
   */
  private async recovered(held: Held): Promise<Sandbox> {
    const id = held.start.id
    const why = await this.answers(held.box)
    if (why === null) return held.box
    const tried = await this.restarted(held.box, why)
    if (tried === null) {
      await this.lanesEnded(id, `its box ${id} ${why}, and was started again`)
      try {
        await this.relay(held.box, held.port)
        return held.box
      } catch (cause) {
        return this.remadeOrSaid(
          held.start,
          held.port,
          held.box,
          `${why}; started again, its relay failed: ${(cause as Error).message}`,
        )
      }
    }
    return this.remadeOrSaid(held.start, held.port, held.box, tried)
  }

  /** `remake`, and where that fails too, one sentence said and thrown. */
  private async remadeOrSaid(
    spec: BoxStart,
    port: number,
    was: Sandbox | null,
    tried: string,
  ): Promise<Sandbox> {
    try {
      return await this.remake(spec, port, was)
    } catch (cause) {
      const said = `${spec.id} ${tried}, and making it again from what its task keeps here failed: ${(cause as Error).message}`
      this.say(said)
      throw new Error(said)
    }
  }

  /**
   * A box made again for `spec` from what its task keeps on this node — its
   * checkout, its agents' supervision and conversations, its lanes' folder —
   * after the one it had was gone or could not be started. The new box is
   * shown the same folders, so no committed or uncommitted work and no
   * conversation is lost; only what was inside the old box itself is (a task
   * with no repository works in the box's own workdir). `was`, the old box,
   * is taken down first and nothing else is. Throws where it cannot be,
   * having taken down only the box it made.
   *
   * A held box made again on another route (`rerouted`) is the same, except
   * that what it is handed to reach its models — its environment, its
   * harness's files and its way out — is made again for the new one, and
   * held and kept as the box's before the new box is made, so a box that
   * fails to come up is brought back on the route it was moving to.
   */
  private async remake(spec: BoxStart, port: number, was: Sandbox | null): Promise<Sandbox> {
    const harness = boxedHarness(spec.harness, spec.route.kind, this.opts.harnesses)
    if (!existsSync(supervisionFolder(this.opts.home, spec.id)))
      throw new Error('its agents’ supervision folder is not here any more')
    const checkout = spec.repo ? checkoutFolder(this.opts.home, spec.id) : null
    if (checkout && !existsSync(checkout)) throw new Error('its checkout is not here any more')
    const old = this.boxes.get(spec.id)
    const rerouting = old !== undefined && unlike(old.start, spec) !== null
    await this.lanesEnded(spec.id, `its box ${spec.id} was made again`)
    if (was) await was.destroy()
    this.found.delete(spec.id)
    const socket = egressSocket(this.opts.home, spec.id)
    await mkdir(egressFolder(this.opts.home, spec.id), { recursive: true, mode: 0o700 })
    const carried = carriedFolder(this.opts.home, spec.id)
    await mkdir(carried, { recursive: true, mode: 0o700 })
    if (!old || rerouting) {
      await this.proxy.close(socket)
      await this.proxy.open(this.egressFor(socket, spec))
    }
    let supervision: Supervision
    if (old && rerouting) {
      // Its runs ended with its lanes above; what is let go of here is its channel.
      await old.supervision
        .detach()
        .catch((cause: Error) =>
          this.say(
            `${spec.id}: its supervision on its old route was not let go of: ${cause.message}`,
          ),
        )
      supervision = await Supervision.rerouted(this.supervisionFor(spec, harness, port))
      this.boxes.set(spec.id, { ...old, start: spec, supervision })
      await this.keep(spec.id)
    } else
      supervision = old?.supervision ?? Supervision.reopen(this.supervisionFor(spec, harness, port))
    return this.boxIn(spec, { socket, port, supervision, carried, checkout })
  }

  /**
   * A held box moved to `route` where it is, rather than cleared: made again
   * (`remake`) over the same checkout, supervision and conversations, since
   * what a box is handed to reach its models is fixed when it is made. Only
   * the route changes; the rest of what it was started with is kept. Throws
   * one sentence, said, where it cannot be.
   */
  private rerouted(held: Held, route: BoxRoute, why: string): Promise<Sandbox> {
    return this.remadeOrSaid({ ...held.start, route }, held.port, held.box, why)
  }

  /**
   * The person's subscription a box on a key route with no key here should
   * run on instead (`workingRoute`), with the sentence that says so; null
   * where its route works, or nothing here stands in for it.
   */
  private insteadOf(spec: BoxStart): { route: BoxRoute; instead: string } | null {
    if (spec.route.kind === 'subscription') return null
    if (!wantingFor(spec.route, spec.person, this.opts.secret, this.opts.routes)) return null
    const other = this.workingOf(spec)
    return other && !('wanting' in other) && other.instead
      ? { route: other.route, instead: other.instead }
      : null
  }

  /** What `workingRoute` makes of the route `spec` asked for, or null for a harness this node does not have. */
  private workingOf(spec: BoxStart): ReturnType<typeof workingRoute> | null {
    const harness = (this.opts.harnesses ?? BOXED_HARNESSES)[spec.harness]
    return harness
      ? workingRoute(spec.route.kind, harness, spec.person, this.opts.secret, this.opts.routes)
      : null
  }

  /** Every lane of a box ended where what ran in it has (`why`): its run's end written, its server told. */
  private async lanesEnded(id: string, why: string): Promise<void> {
    const held = this.boxes.get(id)
    for (const [name, lane] of [...this.lanes]) {
      if (lane.box !== id) continue
      const run = this.runs.get(name)
      if (held && run)
        await held.supervision
          .gone(run, null)
          .catch((cause: Error) =>
            this.say(`${name}: its end could not be written down: ${cause.message}`),
          )
      lane.close(why)
      this.lanes.delete(name)
      this.runs.delete(name)
      this.views.delete(name)
      this.tell(name)
    }
  }

  /** What was kept of a box started here, or null where nothing was (or it cannot be read, which is said). */
  private async kept(id: string): Promise<Started | null> {
    let text: string
    try {
      text = await readFile(startedFile(this.opts.home, id), 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
      this.say(`${id}: what was kept of it could not be read: ${(cause as Error).message}`)
      return null
    }
    try {
      const kept = JSON.parse(text) as Started
      if (kept.start?.id !== id) throw new Error(`it is ${kept.start?.id ?? 'nobody'}'s`)
      return this.filled(kept)
    } catch (cause) {
      this.say(`${id}: what was kept of it is not one: ${(cause as Error).message}`)
      return null
    }
  }

  /** What was kept of a box, its route as this node would start it now. */
  private filled(kept: Started): Started {
    // Kept before a subscription said its vendor, when every one was Anthropic's.
    const route = kept.start.route as BoxRoute & { vendor?: string }
    if (route?.kind !== 'subscription') return kept
    if (route.vendor === undefined) route.vendor = 'anthropic'
    // A token a node before this one wrote with it is never read: the proxy attaches the one held now.
    kept.start = withoutToken(kept.start)
    return kept
  }

  /**
   * A box a node before this one started, held again as if started here: its
   * way out opened again on its own socket, which its relay reaches per
   * connection, and its supervision reopened on the folder its agents are
   * using. Its lanes were the node before's own terminals and ended with it,
   * while each agent worked on in its agent host: each run is taken back and
   * a lane opened again onto it on the line it was opened on (`viewAgain`),
   * which its agent host answers with the agent as it is. False, having said
   * why and let go of what it began, where it could not be done.
   */
  private async takeBack(box: Sandbox, kept: Started): Promise<boolean> {
    const { start, port } = kept
    let socket: string | null = null
    let supervision: Supervision | null = null
    try {
      const harness = boxedHarness(start.harness, start.route.kind, this.opts.harnesses)
      socket = egressSocket(this.opts.home, start.id)
      await this.proxy.open(this.egressFor(socket, start))
      supervision = Supervision.reopen(this.supervisionFor(start, harness, port))
    } catch (cause) {
      if (socket)
        await this.proxy
          .close(socket)
          .catch((err: Error) =>
            this.say(`${start.id}: its way out could not be closed: ${err.message}`),
          )
      this.say(
        `${start.id}: its way out and its agents' supervision could not be taken back, so its agents work on unsupervised: ${(cause as Error).message}`,
      )
      return false
    }
    const held: Held = { box, socket, start, port, supervision, lanes: this.lanesOf(box) }
    this.boxes.set(start.id, held)
    if (kept.from) this.madeFroms.set(start.id, kept.from)
    for (const [name, run] of Object.entries(kept.runs)) {
      const view = kept.views?.[name]
      if (!view) {
        this.say(
          `${name}: how its lane was opened was not kept, so it is not shown again; its task's next start comes back to it`,
        )
        continue
      }
      await this.viewAgain(held, name, run, view)
    }
    await this.keep(start.id)
    return true
  }

  /**
   * A run a node before this one supervised, taken back: its channel opened
   * again, where its agent dials it, and a lane opened onto it again on the
   * line it was opened on — its box's environment said afresh, since that is
   * never kept. A lane that cannot be opened ends the run, written down.
   */
  private async viewAgain(held: Held, name: string, run: RunId, view: View): Promise<void> {
    const cwd = this.cwdOf(held)
    if (!(await held.supervision.resume(run, cwd)))
      this.say(
        `${name}: its agent's channel could not be opened again, so it works on unsupervised`,
      )
    // Only an agent beside its box (`outside`) is held by an agent host; any
    // other's lane was the agent, and ended with the node before.
    const harness = (this.opts.harnesses ?? BOXED_HARNESSES)[held.start.harness]
    if (!harness?.outside) {
      await held.supervision
        .gone(run, null)
        .catch((left: Error) =>
          this.say(`${name}: its end could not be written down: ${left.message}`),
        )
      return
    }
    try {
      const beside = await this.besideOf(held, cwd)
      await held.lanes.open({
        id: name as LaneId,
        cwd: view.cwd,
        command: view.command,
        args: view.args,
        env: beside ? { ...view.env, [BOX_ENV]: JSON.stringify(beside) } : view.env,
        cols: view.cols,
        rows: view.rows,
      })
    } catch (cause) {
      this.say(`${name}: its lane could not be opened again: ${(cause as Error).message}`)
      await held.supervision
        .gone(run, null)
        .catch((left: Error) =>
          this.say(`${name}: its end could not be written down: ${left.message}`),
        )
      return
    }
    const lane = new BoxLane(name, held.start.id, held.lanes, {
      alive: true,
      trouble: (message) => this.say(message),
    })
    this.lanes.set(name, lane)
    this.views.set(name, view)
    this.supervise(held, name, run, lane)
  }

  /** What the proxy is told of a box's way out. */
  private egressFor(socket: string, spec: BoxStart): Parameters<EgressProxy['open']>[0] {
    return {
      socket,
      task: spec.task,
      person: spec.person,
      harness: spec.harness,
      routes: routesFor(spec.route, Object.values(spec.git ?? {})),
      allow: allowFor(spec.route, spec.allow),
      ...(spec.repo ? { branch: spec.repo.branch } : {}),
      trace: () => this.traces.get(spec.id) ?? null,
      ...(spec.budgetUsd !== undefined ? { taskUsd: spec.budgetUsd } : {}),
      ...(spec.capMinutes !== undefined ? { capMinutes: spec.capMinutes } : {}),
      ...(spec.calls !== undefined ? { calls: spec.calls } : {}),
    }
  }

  /** How a box's agents are supervised, as `Supervision` is told. */
  private supervisionFor(
    spec: BoxStart,
    harness: BoxedHarness,
    port: number,
  ): Parameters<typeof Supervision.open>[0] {
    return {
      home: this.opts.home,
      box: spec.id,
      task: spec.task,
      person: spec.person,
      route: spec.route,
      harness,
      approvals: spec.approvals ?? 'bypass',
      base: `http://127.0.0.1:${port}`,
      journal: this.journal,
      onWarning: (message) => this.say(`${spec.task}: ${message}`),
      call: (call) => this.callUp(call),
      changed: (run) => this.changed(run),
      ...(this.opts.report ? { report: this.opts.report } : {}),
    }
  }

  /**
   * What of the environment a start names this node can make its box from:
   * its snapshot and its checkout, each null where it cannot. Null where it
   * names none, or this node holds none it can use — another provider's, or
   * one its provider can no longer make a box from — which is said.
   */
  private async usableEnvironment(
    spec: BoxStart,
  ): Promise<{ snapshot: string | null; copy: string | null } | null> {
    if (!spec.environment) return null
    const held = await this.environments.find(spec.environment).catch((cause: Error) => {
      this.say(`${spec.id}: its environment could not be read: ${cause.message}`)
      return null
    })
    const short = spec.environment.slice(0, 12)
    if (!held) {
      this.say(
        `${spec.id} named environment ${short}, which this node does not hold, so it was made plain`,
      )
      return null
    }
    if (held.provider !== this.provider.name) {
      this.say(
        `${spec.id} named environment ${short}, which was built with ${held.provider}, not ${this.provider.name}, so it was made plain`,
      )
      return null
    }
    const snapshot =
      held.snapshot && this.provider.capabilities.snapshot !== 'none' ? held.snapshot : null
    const copy = spec.repo ? this.environments.checkoutOf(spec.environment) : null
    return { snapshot, copy: copy && existsSync(copy) ? copy : null }
  }

  /** A box needed now: its idleness counted from here. */
  private touch(id: string): void {
    this.touched.set(id, (this.opts.now ?? Date.now)())
  }

  /**
   * A box this node paused for idleness carried on, because something needs
   * it (`why`), and said; a box it did not pause is left to `recovered`.
   * Touched either way, so it is not paused again under what needs it.
   */
  private async awake(id: string, why: string): Promise<void> {
    this.touch(id)
    if (!this.pausedIdle.has(id)) return
    const held = this.boxes.get(id)
    this.pausedIdle.delete(id)
    if (!held) return
    await held.box.resume()
    this.write({
      type: 'box_resumed',
      actor: `node:${this.name}`,
      task: held.start.task,
      detail: { box: id, why },
    })
  }

  /**
   * Every box held whose agents have all ended their turn, that runs no line
   * (`run`), whose lanes nobody has open, and that nothing has needed for
   * `idlePauseMs`, paused where it is (design §17 phase 4, "idle pause"): its
   * processes stop, its memory stays, and anything that needs it carries it on
   * first (`awake`). Answers the boxes paused. Asked every while by the node
   * itself (`lookForIdle`), and by a test with the time it is.
   */
  async pauseIdle(now = (this.opts.now ?? Date.now)()): Promise<string[]> {
    const after = this.opts.idlePauseMs ?? IDLE_PAUSE_MS
    if (after <= 0 || !this.provider.capabilities.pause) return []
    const paused: string[] = []
    for (const [id, held] of this.boxes) {
      if (this.pausedIdle.has(id)) continue
      const since = this.touched.get(id)
      // A box taken back after a restart is counted from when it was found.
      if (since === undefined) {
        this.touched.set(id, now)
        continue
      }
      const idle = now - since
      if (idle < after) continue
      if ([...this.running.keys()].some((key) => key.startsWith(`${id}/`))) continue
      const lanes = [...this.lanes].filter(([, lane]) => lane.box === id)
      if (lanes.some(([, lane]) => lane.watched)) continue
      const working = lanes.some(([name]) => {
        const run = this.runs.get(name)
        return run !== undefined && held.supervision.reading(run)?.turn !== 'idle'
      })
      if (working) continue
      try {
        await held.box.pause()
      } catch (cause) {
        this.say(`${id} was idle and could not be paused: ${(cause as Error).message}`)
        this.touch(id)
        continue
      }
      this.pausedIdle.add(id)
      paused.push(id)
      this.write({
        type: 'box_paused',
        actor: `node:${this.name}`,
        task: held.start.task,
        detail: { box: id, idleMs: idle },
      })
    }
    return paused
  }

  /** The look for idle boxes started, a few times within each `idlePauseMs`; none where nothing would be paused. */
  private lookForIdle(): void {
    const after = this.opts.idlePauseMs ?? IDLE_PAUSE_MS
    if (after <= 0 || !this.provider.capabilities.pause) return
    this.idleLook = setInterval(
      () => {
        this.pauseIdle().catch((cause: Error) =>
          this.say(`the look for idle boxes failed: ${cause.message}`),
        )
      },
      Math.max(1_000, Math.min(60_000, Math.floor(after / 4))),
    )
    this.idleLook.unref?.()
  }

  /**
   * Whether a box made in this node's life from a start that named an
   * environment was made from it; null where it named none, or the box was
   * made by a node before this one and nothing was kept of it (`Started.from`).
   */
  madeFrom(id: string): 'environment' | 'plain' | null {
    return this.madeFroms.get(id) ?? null
  }

  /** Where a box's agents work, or null where this node holds no such box (`cwdOf`). */
  workdirOf(id: string): string | null {
    const held = this.boxes.get(id)
    return held ? this.cwdOf(held) : null
  }

  /** Where a box's agents work: its checkout of the task's repository, or the box's own folder where it has none. */
  private cwdOf(held: Held): string {
    return held.start.repo ? checkoutFolder(this.opts.home, held.start.id) : held.box.info.workdir
  }

  /**
   * A run placed on its lane and followed: its words typed there, and its end
   * — which an agent in a lane cannot say, its channel ending with it — said
   * for it, as the workbench says a host lane's.
   */
  private supervise(held: Held, name: string, run: RunId, lane: BoxLane): void {
    held.supervision.placedOn(run, lane)
    held.lanes.onExit(name as LaneId, ({ code }) => {
      // Its lane ended with this node, which ends no agent: it works on in its
      // agent host, and the node started next takes it back (`viewAgain`).
      if (this.closed) return
      if (this.runs.get(name) === run) {
        this.runs.delete(name)
        this.views.delete(name)
      }
      // Its server told at once that its agent ended, so its run ends there and the room frees.
      this.tell(name)
      held.supervision
        .gone(run, code)
        .catch((cause: Error) =>
          this.say(`${name}: its end could not be written down: ${cause.message}`),
        )
        .then(() => this.keep(held.start.id))
    })
    this.runs.set(name, run)
    // Told before anything it does can reach the server: its tool calls are run only for a run told.
    this.tell(name)
  }

  /**
   * What is kept of a box started here written down again, from what is held
   * now: written whole and renamed into place, one at a time. One that could
   * not be is said — the box works on, and would only not be taken back.
   */
  private keep(id: string): Promise<void> {
    this.keeping = this.keeping.then(async () => {
      const held = this.boxes.get(id)
      const at = startedFile(this.opts.home, id)
      try {
        if (!held) {
          await rm(at, { force: true })
          return
        }
        const runs: Record<string, RunId> = {}
        const views: Record<string, View> = {}
        for (const [name, run] of this.runs) {
          if (this.lanes.get(name)?.box !== id) continue
          runs[name] = run
          const view = this.views.get(name)
          if (view) views[name] = view
        }
        const from = this.madeFroms.get(id)
        const kept: Started = {
          start: withoutToken(held.start),
          port: held.port,
          runs,
          views,
          ...(from ? { from } : {}),
        }
        await writeFile(`${at}.new`, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
        await rename(`${at}.new`, at)
      } catch (cause) {
        this.say(
          `${id}: what is kept of it could not be written, so a node started again could not take it back: ${(cause as Error).message}`,
        )
      }
    })
    return this.keeping
  }

  /**
   * The driver of a box's lanes: terminals of the node's own. Its agent runs
   * beside the box (`outside`), held by an agent host of the box's own, so a
   * lane is only a view onto it: one that ends with this node leaves the agent
   * working, and the next lane opened on it shows where it is. Nothing of the
   * node's environment but where its programs are.
   */
  private lanesOf(box: Sandbox): PtyDriver {
    const dir = outsideFolder(this.opts.home, box.info.id)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return new PtyDriver({
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? dir },
      trouble: (problem) => this.say(`${box.info.id}: ${problem.message}`),
    })
  }

  /**
   * A line in the node's journal, never awaited by what caused it. One the
   * journal will not take is said where somebody reads the node's trouble.
   */
  private write(line: EventInput): void {
    this.journal.append(line).catch((cause: Error) => {
      ;(this.opts.trouble ?? ((m) => process.stderr.write(`${m}\n`)))(
        `the node's journal would not take a ${line.type} line: ${cause.message}`,
      )
    })
  }

  /**
   * A box made, its way out opened and its relay listening, or nothing at all
   * — timed as the server's start of it goes on, where it carried its trace:
   * named by harness, route and provider only, never the task, whose id is
   * made from somebody's title.
   */
  async start(spec: BoxStart): Promise<Sandbox> {
    const { trace, ...start } = spec
    const from = carriedOf(trace)
    const span = (this.opts.report ?? noReporter()).doing({
      name: 'make a box',
      op: 'sandbox.make',
      attributes: {
        'app.harness': spec.harness,
        'app.route.kind': spec.route.kind,
        'app.provider': this.provider.name,
      },
      ...(from ? { from } : {}),
    })
    try {
      const box = await this.making(start, span)
      this.traced(spec.id, span)
      return box
    } catch (cause) {
      span.wrong(cause)
      throw cause
    } finally {
      span.end()
    }
  }

  private async making(spec: BoxStart, span: Span): Promise<Sandbox> {
    const adopted = await this.adopting(spec)
    if (adopted) return adopted
    // Before anything is made: a provider that cannot show a box folders live
    // cannot supervise an agent in it, and says so rather than making a box
    // whose agent could never report.
    const cannot = canRunAgents(this.provider)
    if (cannot) throw new Error(cannot)
    // Nor does a harness that cannot take this route get a box.
    const harness = boxedHarness(spec.harness, spec.route.kind, this.opts.harnesses)
    // Nor does one whose every model call would be refused.
    const wanting = this.wantingOf(spec)
    if (wanting) this.wanted(spec, wanting, 'started')
    canSupervise(this.opts.home, spec.id)
    const socket = egressSocket(this.opts.home, spec.id)
    const folder = egressFolder(this.opts.home, spec.id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const port = this.opts.relayPort ?? RELAY_PORT
    await this.proxy.open(this.egressFor(socket, spec))
    let box: Sandbox | null = null
    let supervision: Supervision | null = null
    const checkout = spec.repo ? checkoutFolder(this.opts.home, spec.id) : null
    // What its agents are carried of the host's — skills, native extensions,
    // MCP configs — written by this node at each launch, and read-only in the box.
    const carried = carriedFolder(this.opts.home, spec.id)
    try {
      await rm(carried, { recursive: true, force: true })
      await mkdir(carried, { recursive: true, mode: 0o700 })
      // Before the box, which is shown its folder as it is made.
      supervision = await Supervision.open(this.supervisionFor(spec, harness, port))
      const environment = await this.usableEnvironment(spec)
      if (spec.repo && checkout) {
        const cloning = span.inside({ name: 'check out the repository', op: 'git.clone' })
        const repo = spec.repo
        try {
          const mirror = await this.mirrors.warm(repo.from)
          if (environment?.copy) {
            await copyCheckout(environment.copy, checkout, repo, mirror).catch(
              async (cause: Error) => {
                environment.copy = null
                this.say(
                  `${spec.id}: its environment's checkout could not be copied, so it was checked out plain: ${cause.message}`,
                )
                await checkOut(checkout, repo, mirror)
              },
            )
          } else await checkOut(checkout, repo, mirror)
        } finally {
          cloning.end()
        }
      }
      const parts = { socket, port, supervision, carried, checkout }
      if (environment?.snapshot) {
        try {
          box = await this.boxIn(spec, { ...parts, from: environment.snapshot }, span)
        } catch (cause) {
          environment.snapshot = null
          this.say(
            `${spec.id} could not be made from its environment's snapshot, so it was made fresh: ${(cause as Error).message}`,
          )
        }
      }
      box ??= await this.boxIn(spec, parts, span)
      if (spec.environment) {
        this.madeFroms.set(
          spec.id,
          environment && (environment.snapshot || environment.copy) ? 'environment' : 'plain',
        )
        // Kept with the box, so a node started again still says what it was made from.
        await this.keep(spec.id)
      }
      return box
    } catch (cause) {
      // Whatever was begun is taken down; what failed is the error, and a
      // cleanup that failed too is said in it.
      const left: string[] = []
      if (box) await box.destroy().catch((err: Error) => left.push(`the box: ${err.message}`))
      await supervision?.close().catch((err: Error) => left.push(`its supervision: ${err.message}`))
      await this.proxy.close(socket).catch((err: Error) => left.push(`its way out: ${err.message}`))
      await rm(folder, { recursive: true, force: true }).catch((err: Error) =>
        left.push(`its egress folder: ${err.message}`),
      )
      if (checkout)
        await rm(checkout, { recursive: true, force: true }).catch((err: Error) =>
          left.push(`its checkout: ${err.message}`),
        )
      await rm(carried, { recursive: true, force: true }).catch((err: Error) =>
        left.push(`what it was carried: ${err.message}`),
      )
      if (left.length > 0)
        (cause as Error).message += ` (and could not take down ${left.join('; ')})`
      throw cause
    }
  }

  /**
   * A box made for `spec` on the folders the node keeps for it, its relay
   * listening, and held: what making one and making one again share. One
   * whose relay will not listen is taken down, and nothing else.
   */
  private async boxIn(
    spec: BoxStart,
    parts: {
      socket: string
      port: number
      supervision: Supervision
      carried: string
      checkout: string | null
      /** A snapshot to make it from (`SandboxSpec.from`): only as it is first made. */
      from?: string
    },
    span?: Span,
  ): Promise<Sandbox> {
    const { socket, port, supervision, carried, checkout, from } = parts
    const harness = boxedHarness(spec.harness, spec.route.kind, this.opts.harnesses)
    const creating = span?.inside({ name: 'create the sandbox', op: 'sandbox.provider' })
    const box = await this.provider
      .create({
        id: spec.id,
        task: spec.task,
        ...(from ? { from } : {}),
        env: {
          ...spec.env,
          ...harness.env(spec.route),
          ...boxEnv({ route: spec.route, git: spec.git, port }),
        },
        egress: { socket },
        limits: spec.limits,
        // Its supervision, carried in (`supervised.ts`) — but for a harness beside its box
        // (`outside`), whose supervision and lanes are the node's: its agent host's socket is
        // there, and nothing in the box may reach it.
        shared: [
          ...(harness.outside ? [] : [{ path: supervision.folder, writable: true }]),
          { path: carried },
          // And the task's repository, where its agent works.
          ...(checkout ? [{ path: checkout, writable: true }] : []),
        ],
      })
      .finally(() => creating?.end())
    try {
      await this.relay(box, port)
    } catch (cause) {
      await box.destroy().catch((err: Error) => {
        ;(cause as Error).message += ` (and the box could not be taken down: ${err.message})`
      })
      throw cause
    }
    this.boxes.set(spec.id, {
      box,
      socket,
      start: spec,
      port,
      supervision,
      lanes: this.lanesOf(box),
    })
    this.touch(spec.id)
    await this.keep(spec.id)
    return box
  }

  /**
   * A start for a box this node already holds is that box, adopted with
   * whatever work is in it: a server that restarted starts again the work it
   * knew was running, and the node it reaches has found that work's box where
   * it was left (`findAgain`). Refusing the name would refuse that task for
   * ever. Held — taken back, or started in this node's life — it is used as
   * it is; found with nothing kept of it, its way out and supervision are
   * taken back for this start (`adoptFound`). A held box that differs only in
   * its route is moved onto the new one where it is (`rerouted`). Only a box
   * made for another harness or person, or one that cannot be taken back, is
   * cleared and made again, and that is said, since its uncommitted work goes
   * with it. Null where there is no such box, or it was cleared.
   */
  private async adopting(spec: BoxStart): Promise<Sandbox | null> {
    const held = this.boxes.get(spec.id)
    const found = this.found.get(spec.id)
    if (!held && !found) return this.remadeIfKept(spec)
    let why: string | null
    if (held) {
      why = unlike(held.start, spec)
      if (why === null || unlike(held.start, { ...spec, route: held.start.route }) === null) {
        await this.allowedNow(held, spec.allow)
        await this.budgetedNow(held, spec.budgetUsd)
      }
      if (why === null) return this.recovered(held)
      // Another route and nothing else: moved onto it where it is, its work and conversations kept.
      if (unlike(held.start, { ...spec, route: held.start.route }) === null) {
        this.say(
          `${spec.id} was started again, and the box it had ${why}, so it was made again on it over the same checkout and conversations`,
        )
        return this.rerouted(held, spec.route, why)
      }
    } else {
      why = found ? await this.adoptFound(spec, found) : null
      if (why === null) return this.boxes.get(spec.id)?.box ?? null
    }
    this.say(
      `${spec.id} was started again, and the box it had ${why}, so it was cleared and made again: whatever was uncommitted in it is gone`,
    )
    await this.stop(spec.id)
    return null
  }

  /**
   * A held box handed its server's `boxes.allow` as this start reads it, where
   * that is not what it was started with: its way out told where it is, so its
   * tunnels are not cut, and kept, so a node started again takes it back with
   * it. The list is the person's, read again at every start, and a box that
   * kept its first one never saw a host added — or a host taken off.
   */
  private async allowedNow(held: Held, allow: readonly string[] | undefined): Promise<void> {
    const now = [...new Set(allow ?? [])]
    const was = new Set(held.start.allow ?? [])
    if (now.length === was.size && now.every((one) => was.has(one))) return
    const { allow: _was, ...rest } = held.start
    held.start = now.length ? { ...rest, allow: now } : rest
    this.proxy.allowing(held.socket, allowFor(held.start.route, now))
    await this.keep(held.start.id)
  }

  /**
   * A box held here handed its server's `boxes.allow` as it reads now
   * (`tade/1`'s `allow`): asked where the server comes back to a box without
   * starting it again — its agent working still after the server restarted, or
   * its harness launched again in it — which no start would otherwise reach.
   * Throws where this node holds no such box.
   */
  async allow(box: string, allow: readonly string[]): Promise<void> {
    const held = this.boxes.get(box)
    if (!held) throw new Error(`there is no box ${box} on this node`)
    await this.allowedNow(held, allow)
  }

  /**
   * A box held here handed what its task's agent may now spend in its whole
   * life (`tade/1`'s `budget`, design §12.4's "+$10"): its way out told where
   * it is, so the agent's next call is held to it without the box started
   * again, and kept, so a node started again takes it back with it. Throws
   * where this node holds no such box.
   */
  async budget(box: string, budgetUsd: number): Promise<void> {
    const held = this.boxes.get(box)
    if (!held) throw new Error(`there is no box ${box} on this node`)
    await this.budgetedNow(held, budgetUsd)
  }

  /** A box's task let make `calls` model calls in its whole life, from its next one (`tade/1`'s `calls`). */
  async calls(box: string, calls: number): Promise<void> {
    const held = this.boxes.get(box)
    if (!held) throw new Error(`there is no box ${box} on this node`)
    if (held.start.calls === calls) return
    held.start = { ...held.start, calls }
    this.proxy.calling(held.socket, calls)
    await this.keep(held.start.id)
  }

  /**
   * A held box handed a budget where it is not what it was started with: a
   * start of a box already held (a budget said on it is the one that holds
   * now), or the server's `budget`. None said leaves it as it is.
   */
  private async budgetedNow(held: Held, budgetUsd: number | undefined): Promise<void> {
    if (budgetUsd === undefined || held.start.budgetUsd === budgetUsd) return
    held.start = { ...held.start, budgetUsd }
    this.proxy.budgeting(held.socket, budgetUsd)
    await this.keep(held.start.id)
  }

  /**
   * A box the provider no longer has, for a task whose folders this node
   * still keeps — something removed it, or a node before this one could not
   * make it again (`findAgain`) — made again from them for `spec`, where it is
   * the same start: never a fresh checkout over uncommitted work. Null where
   * nothing is kept of it, or it was kept for another start.
   */
  private async remadeIfKept(spec: BoxStart): Promise<Sandbox | null> {
    const kept = await this.kept(spec.id)
    if (!kept || unlike(kept.start, spec) !== null) return null
    if (!existsSync(supervisionFolder(this.opts.home, spec.id))) return null
    return this.remadeOrSaid(spec, kept.port, null, 'was gone')
  }

  /**
   * A box found again with nothing kept of it, taken back as `spec`'s: its
   * way out opened again and its supervision reopened on the folder it
   * already shares, which is why both must still be there, and its relay
   * started where it no longer listens. Null when it was, or why it could not
   * be, having let go of whatever it began.
   */
  private async adoptFound(spec: BoxStart, found: { box: Sandbox }): Promise<string | null> {
    // What a box is shown is fixed when it is made: a folder gone since cannot be shown it again.
    if (!existsSync(supervisionFolder(this.opts.home, spec.id)))
      return 'has no supervision folder left'
    if (spec.repo && !existsSync(checkoutFolder(this.opts.home, spec.id)))
      return 'was made without a checkout of its repository'
    const port = this.opts.relayPort ?? RELAY_PORT
    // One that does not answer is started again, and made again from its
    // task's folders where it cannot be: its work is in them, not in the box.
    const broken = await this.answers(found.box)
    const tried = broken ? await this.restarted(found.box, broken) : null
    if (tried !== null) {
      await this.remadeOrSaid(spec, port, found.box, tried)
      return null
    }
    if (!(await this.takeBack(found.box, { start: spec, port, runs: {} })))
      return 'could not be taken back'
    this.found.delete(spec.id)
    try {
      await this.relay(found.box, port)
    } catch (cause) {
      return `has no relay that listens: ${(cause as Error).message}`
    }
    return null
  }

  /** The relay put in the box and started, and waited for until it listens. */
  private async relay(box: Sandbox, port: number): Promise<void> {
    if (!box.info.egress) throw new Error(`${box.info.id} has no egress socket inside it`)
    const at = `${box.info.user.home}/.tade-relay.mjs`
    await box.write(at, stripTypeScriptTypes(await readFile(RELAY, 'utf8')), 0o644)
    const started = await box.exec(
      ['sh', '-c', `nohup node "$0" "$1" "$2" >"$0.log" 2>&1 &`, at, box.info.egress, String(port)],
      { timeoutMs: 10_000 },
    )
    if (started.code !== 0)
      throw new Error(`the relay in ${box.info.id} did not start: ${started.stderr.trim()}`)
    const listening = await box.exec(
      [
        'node',
        '-e',
        `const net=require('node:net');const t=Date.now();(function go(){const s=net.connect(${port},'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0)});s.on('error',()=>{if(Date.now()-t>8000)process.exit(1);setTimeout(go,50)})})()`,
      ],
      { timeoutMs: 15_000 },
    )
    if (listening.code !== 0) {
      const log = await box.read(`${at}.log`).then(
        (bytes) => new TextDecoder().decode(bytes).trim(),
        (err: Error) => `its log could not be read: ${err.message}`,
      )
      throw new Error(`the relay in ${box.info.id} never listened on ${port}: ${log}`)
    }
  }

  /**
   * An agent's harness started in a lane of its own in its box, as the lane
   * `lane`: supervised from before its first word (`Supervision.launch`), on
   * the line its own adapter writes, its opening instruction said once, at
   * this launch.
   */
  async launch(opts: LaunchOptions): Promise<BoxLane> {
    const { trace, ...launch } = opts
    const from = carriedOf(trace)
    const span = (this.opts.report ?? noReporter()).doing({
      name: 'launch a harness in its box',
      op: 'sandbox.launch',
      attributes: { 'app.provider': this.provider.name },
      ...(from ? { from } : {}),
    })
    // The box goes on in this launch's trace before its harness starts, not
    // once the launch is over: an agent calls out as soon as it runs, and one
    // that did while the lane was being kept was filed under the box's making
    // — once on macOS CI. A launch that fails leaves the box the trace it had.
    const was = this.traces.get(opts.box)
    this.traced(opts.box, span)
    try {
      return await this.launchingIn(launch)
    } catch (cause) {
      if (was) this.traces.set(opts.box, was)
      else this.traces.delete(opts.box)
      span.wrong(cause)
      throw cause
    } finally {
      span.end()
    }
  }

  /** A box's trace from now on: `span`'s, where it is timed; a box that is not timed keeps none. */
  private traced(box: string, span: Span): void {
    const carried = span.carry()
    if (carried) this.traces.set(box, carried)
    else this.traces.delete(box)
  }

  private async launchingIn(opts: Omit<LaunchOptions, 'trace'>): Promise<BoxLane> {
    const found = this.boxes.get(opts.box)
    if (!found) throw new Error(`there is no box called ${opts.box} on this node`)
    await this.awake(opts.box, 'launch')
    // Its box made to work first: one stopped or wedged since it was started is brought back.
    await this.recovered(found)
    let held = this.boxes.get(opts.box) as Held
    const was = this.lanes.get(opts.lane)
    if (was?.alive) throw new Error(`${opts.lane} is already running`)
    // A key route whose key went, where the person's subscription is here: the box moved onto it where it is.
    const instead = this.insteadOf(held.start)
    if (instead) {
      this.say(`${held.start.task}: ${instead.instead}, and its box was moved onto it`)
      await this.rerouted(
        held,
        instead.route,
        `was moved to another route, since ${instead.instead}`,
      )
      held = this.boxes.get(opts.box) as Held
    }
    // An agent that could only fail is never launched: its server is told why, and what would mend it.
    const wanting = this.wantingOf(held.start)
    if (wanting) this.wanted(held.start, wanting, 'launched')
    const cwd = this.cwdOf(held)
    // What was too big for the launch, read in from what was carried before it.
    const extras = opts.extras ? await this.pieces.resolve(opts.extras) : undefined
    const { run, launch } = await held.supervision.launch({
      cwd,
      ...(opts.prompt ? { prompt: opts.prompt } : {}),
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.fallback ? { fallback: opts.fallback } : {}),
      ...(extras ? { extras } : {}),
    })
    const id = opts.lane as LaneId
    let view: View
    try {
      // A harness beside its box runs on the node, in its supervision folder, told its box.
      const beside = await this.besideOf(held, cwd)
      view = {
        command: launch.command,
        args: [...launch.args],
        env: withoutCredentials(launch.env),
        cwd: beside ? held.supervision.folder : cwd,
        cols: opts.cols,
        rows: opts.rows,
      }
      // The opening goes to this launch and is kept nowhere of the node's.
      await held.lanes.open({
        id,
        cwd: view.cwd,
        command: launch.command,
        args: [...launch.args, ...(launch.opening ?? [])],
        env: beside ? { ...launch.env, [BOX_ENV]: JSON.stringify(beside) } : launch.env,
        cols: opts.cols,
        rows: opts.rows,
      })
    } catch (cause) {
      // Its run is let go of; one that would not be is said in the error, never in its place.
      await held.supervision.gone(run, null).catch((left: Error) => {
        ;(cause as Error).message += ` (and its run could not be let go of: ${left.message})`
      })
      throw cause
    }
    const lane = new BoxLane(opts.lane, opts.box, held.lanes, {
      alive: true,
      trouble: (message) => this.say(message),
    })
    this.lanes.set(opts.lane, lane)
    this.views.set(opts.lane, view)
    this.supervise(held, opts.lane, run, lane)
    this.wantingSaid.delete(held.start.task)
    await this.keep(opts.box)
    return lane
  }

  /**
   * What an agent beside its box (`BoxedHarness.outside`) is told of it, or
   * null for one in it: how to start the box's environment, which every one of
   * its tools runs through (`installBoxEnv`, put in the box again at every
   * launch), the box's way out, which its model is reached through, and where
   * in the box it works. Nothing of it is a model credential: the proxy
   * attaches its key or its person's subscription, and it is told only which
   * of its routes (`proxyRouteOf`) — a key's, `claude` or `chatgpt`.
   */
  private async besideOf(held: Held, cwd: string): Promise<Boxed | null> {
    const harness = (this.opts.harnesses ?? BOXED_HARNESSES)[held.start.harness]
    if (!harness?.outside) return null
    return {
      line: await installBoxEnv(held.box),
      egress: held.socket,
      route: proxyRouteOf(held.start.route) as BoxedRoute,
      cwd,
    }
  }

  /**
   * A tool call its agent's gate is holding, answered — by a person, on the
   * master, which asked over `tade/1`. Throws where the lane has no run, or
   * the call is not held (answered already, or never asked).
   */
  async decide(lane: string, request: string, decision: PermissionDecision): Promise<void> {
    const found = this.lanes.get(lane)
    const run = this.runs.get(lane)
    const held = found ? this.boxes.get(found.box) : undefined
    if (!found || !run || !held) throw new Error(`there is no lane ${lane} on this node`)
    await this.awake(found.box, 'decide')
    await held.supervision.decide(run, request, decision)
  }

  /** A lane's run, and the box holding it; thrown where the lane has no run here. */
  private runOn(lane: string): { run: RunId; held: Held } {
    const found = this.lanes.get(lane)
    const run = this.runs.get(lane)
    const held = found ? this.boxes.get(found.box) : undefined
    if (!found || !run || !held)
      throw new Error(`there is no agent running on ${lane} on this node`)
    return { run, held }
  }

  /** Words said to a lane's agent, into its turn, by its harness's own adapter; `now`, read at once. */
  async steer(lane: string, message: string, opts: { now?: boolean } = {}): Promise<void> {
    const { run, held } = this.runOn(lane)
    await this.awake(held.start.id, 'steer')
    await held.supervision.steer(run, message, opts)
  }

  /** What a lane's agent was steered and has not read yet, read now, by its harness's own adapter. */
  async hurry(lane: string): Promise<void> {
    const { run, held } = this.runOn(lane)
    await this.awake(held.start.id, 'hurry')
    await held.supervision.hurry(run)
  }

  /** A lane's agent's turn ended once the calls it is in have ended, by its harness's own adapter. */
  async pause(lane: string): Promise<void> {
    const { run, held } = this.runOn(lane)
    await this.awake(held.start.id, 'pause')
    await held.supervision.pause(run)
  }

  /**
   * A line run to its end in a box's checkout, inside the box as its user
   * (`tade/1`'s `run`): how its server runs a project's own checks where its
   * agent's work is, rather than running the box's code outside it. Only a box
   * started here — one found again after a restart has no checkout this node
   * knows — and a line that fails is its exit, never a throw. A line the
   * server named can be stopped before it ends (`runStop`); stopped, it is
   * answered as a line that was killed is.
   */
  async run(request: BoxRun): Promise<NodeAnswer<'run'>> {
    const held = this.boxes.get(request.box)
    if (!held) throw new Error(`this node holds no box ${request.box} to run anything in`)
    await this.awake(request.box, 'run')
    const key = request.id ? `${request.box}/${request.id}` : null
    if (key && this.running.has(key)) {
      throw new Error(`a line called ${request.id} is already running in ${request.box}`)
    }
    const stopping = new AbortController()
    if (key) this.running.set(key, stopping)
    const at = this.cwdOf(held)
    try {
      const ran = await execStoppable(held.box, ['sh', '-c', request.line], {
        cwd: request.cwd ? join(at, request.cwd) : at,
        timeoutMs: request.ms,
        ...(request.env ? { env: request.env } : {}),
        // Unique in the box: a line not named still carries a mark, which nothing asks for.
        mark: `${request.box}-${request.id ?? randomBytes(8).toString('hex')}`,
        signal: stopping.signal,
      })
      return {
        box: request.box,
        code: ran.code,
        timedOut: ran.timedOut,
        ...ranOutput(ran.stdout, ran.stderr),
      }
    } finally {
      if (key) this.running.delete(key)
      this.touch(request.box)
    }
  }

  /**
   * A line the server named stopped before it ends (`tade/1`'s `run-stop`):
   * everything it started in its box is killed, and its `run` answers once it
   * has. Answered with whether it was running; one that already ended is not
   * a failure, and a stop that could not be made reaches the server as its
   * `run` failing.
   */
  runStop(request: BoxRunStop): NodeAnswer<'run-stop'> {
    const line = this.running.get(`${request.box}/${request.id}`)
    line?.abort()
    return { box: request.box, id: request.id, running: line !== undefined }
  }

  /**
   * Linked to its server again: what it may say unasked from now on, and
   * every lane it holds told again — an agent that ended while it was not
   * linked is told as ended now, so the server's run of it ends too.
   */
  linked(up: NodeUplink): void {
    this.uplink = up
    for (const name of this.lanes.keys()) this.tell(name)
    // What it is and how full, now and every while: what places boxes on it, and says it is alive.
    void this.sendReport()
    if (this.reporting) clearInterval(this.reporting)
    this.reporting = setInterval(() => void this.sendReport(), this.opts.reportMs ?? REPORT_MS)
    this.reporting.unref?.()
  }

  /** A lane's agent as its supervision has it now; null where nothing runs on it. */
  private doingOn(name: string): LaneDoing | null {
    const run = this.runs.get(name)
    const lane = this.lanes.get(name)
    const held = lane ? this.boxes.get(lane.box) : undefined
    if (!run || !lane?.alive || !held) return null
    const reading = held.supervision.reading(run)
    if (!reading) return null
    return {
      task: reading.task,
      run,
      startedAt: reading.startedAt,
      turn: reading.turn,
      // Nothing is ever up to be answered by its options; said for a server that still reads it.
      inLane: null,
      did: reading.did.slice(-40).map((one) => ({
        at: one.at,
        tool: one.tool.slice(0, 200),
        about: one.about.slice(0, 300),
        ok: one.ok,
      })),
      ends: reading.ends.slice(-12),
      ...(reading.background
        ? {
            background: reading.background.slice(-BACKGROUND_MOST).map((one) => ({
              kind: one.kind,
              id: one.id.slice(0, 200),
              until: one.until,
            })),
          }
        : {}),
    }
  }

  /** A lane's agent told its server now, as it is; nothing while not linked. */
  private tell(name: string): void {
    this.changing.delete(name)
    this.uplink?.doing(name, this.doingOn(name))
  }

  /**
   * A run's agent changed — a tool, a turn, a question up in its lane — told
   * its server a moment later with whatever else changed meanwhile: an agent
   * at work changes many times a second, and the server reads the last.
   */
  private changed(run: RunId): void {
    const name = [...this.runs].find(([, one]) => one === run)?.[0]
    if (!name) return
    const box = this.lanes.get(name)?.box
    if (box) this.touch(box)
    this.changing.add(name)
    this.telling ??= setTimeout(() => {
      this.telling = null
      for (const one of [...this.changing]) this.tell(one)
    }, TELL_MS)
    this.telling.unref?.()
  }

  /**
   * A tool a run's agent called, run by the server's Tade — where the
   * extensions and their keys are, so none is ever in a box — over the link.
   * Its text, or a throw in words the agent reads: not linked, a call that
   * cannot be carried, or the tool's own failure.
   */
  private async callUp(call: ExtensionCall): Promise<string> {
    const up = this.uplink
    if (!up)
      throw new Error(
        'this node is not linked to its server just now, so none of Tade’s tools can run for its agents: try again in a moment',
      )
    const lane = [...this.runs].find(([, run]) => run === call.run)?.[0]
    if (!lane) throw new Error(`${call.run} runs on no lane of this node`)
    const read = ToolCall.safeParse({
      lane,
      task: call.task,
      run: call.run,
      cwd: call.cwd,
      tool: call.tool,
      input: call.input,
      callId: call.callId,
    })
    if (!read.success)
      throw new Error(
        `that call cannot be carried to the server: ${read.error.issues[0]?.message ?? 'its shape is wrong'}`,
      )
    // One frame carries it, or it is not sent: a frame too large ends the link.
    if (JSON.stringify(read.data).length > CALL_MOST)
      throw new Error(
        `what was passed to ${call.tool} is too long to carry to the server: pass it less at a time`,
      )
    // Given up by its agent (`extension_cancelled`): the server told, so what the tool started there stops.
    const called = await up.call(read.data, call.signal)
    if (!called.ok) throw new Error(called.text)
    return called.text
  }

  /** A lane's terminal, for somebody at the far end; a string is why not. */
  async attach(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<NodeTerminal | string> {
    const found = this.lanes.get(lane)
    if (!found) return `there is no lane ${lane} on this node`
    await this.awake(found.box, 'attach')
    return found.open(mode, bytes, ended)
  }

  /**
   * A port on the loopback inside one of its boxes, carried both ways for
   * somebody at the far end (a preview, `reach.ts`); a string is why not.
   * Never the port the box's relay listens on: that is its way out, through
   * the proxy that attaches its route's credential, and nobody outside the box
   * may make calls on it.
   */
  async reach(
    id: string,
    port: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<NodeTerminal | string> {
    const held = this.boxes.get(id)
    const box = held?.box ?? this.found.get(id)?.box
    if (!box) return `there is no box ${id} on this node`
    if (port === (held?.port ?? this.opts.relayPort ?? RELAY_PORT))
      return `port ${port} is ${id}'s way out, which nothing outside it may reach`
    await this.awake(id, 'reach')
    return reachIn(box, port, bytes, ended)
  }

  /** Every box this node holds — started here, or found again — and its lanes. */
  held(): BoxHeld[] {
    const lanesIn = (id: string) =>
      [...this.lanes.values()]
        .filter((lane) => lane.box === id)
        .map((lane) => ({ lane: lane.name, alive: lane.alive }))
    return [
      ...[...this.boxes.entries()].map(([id, one]) => ({
        box: id,
        task: one.start.task,
        state: this.pausedIdle.has(id) ? ('paused' as const) : one.box.info.state,
        workdir: this.cwdOf(one),
        lanes: lanesIn(id),
      })),
      ...[...this.found.entries()].map(([id, one]) => ({
        box: id,
        task: one.box.info.task,
        state: one.box.info.state,
        lanes: lanesIn(id),
      })),
    ]
  }

  /** The box gone and its way out closed. Safe twice. */
  async stop(id: string): Promise<void> {
    // Carried on first: what is stopped below is asked of what runs in it.
    await this.awake(id, 'stop').catch((cause: Error) => this.say(`${id}: ${cause.message}`))
    const open = this.boxes.get(id)
    // An agent host its harness ran beside the box (`outside`), read before its folder goes.
    const host = hostIn(join(supervisionFolder(this.opts.home, id), 'run', 'durable'), (message) =>
      this.say(`${id}: ${message}`),
    )
    // Its lanes told first: stopping its runs ends their programs, and that
    // exit can reach a lane before `close` below does.
    for (const lane of this.lanes.values())
      if (lane.box === id) lane.stopping(`its box ${id} was stopped`)
    // Its runs stopped first, so each is written down as stopped rather than
    // as having ended when its lane is hung up below.
    await open?.supervision.close().catch((cause: Error) => this.say(`${id}: ${cause.message}`))
    // That host holds nothing of it now: ended, not left idling on — and
    // waited for, since it writes in its folder as it ends, which goes below.
    if (host !== null) await ended(host, (message) => this.say(`${id}: ${message}`))
    for (const [name, lane] of this.lanes) {
      if (lane.box !== id) continue
      lane.close(`its box ${id} was stopped`)
      this.lanes.delete(name)
      this.runs.delete(name)
      this.views.delete(name)
      this.tell(name)
    }
    const again = this.found.get(id)
    // Its lanes ended: views onto agents that are gone with their host.
    await open?.lanes
      .shutdown()
      .catch((cause: Error) => this.say(`${id}: its lanes could not be ended: ${cause.message}`))
    const box = open?.box ?? again?.box ?? (await this.provider.reopen(id))
    // The relay was started to outlive the command that started it, so a box
    // that contains nothing (`none`) would leave it running after the box is
    // gone. Ended by its own path, which is this box's and nobody else's.
    if (box) {
      await box
        .exec(['pkill', '-f', `${box.info.user.home}/.tade-relay.mjs`], { timeoutMs: 5_000 })
        .catch((cause: Error) =>
          (this.opts.trouble ?? ((m) => process.stderr.write(`${m}\n`)))(
            `the relay in ${id} could not be ended, and may outlive its box: ${cause.message}`,
          ),
        )
    }
    await box?.destroy()
    await this.proxy.close(open?.socket ?? join(egressFolder(this.opts.home, id), 'egress.sock'))
    await rm(egressFolder(this.opts.home, id), { recursive: true, force: true })
    // A box found again after a restart has no supervision held, and its folder still goes.
    await rm(supervisionFolder(this.opts.home, id), { recursive: true, force: true })
    // Its checkout: its branch was brought back to the project's repository by
    // the master before it asked for this (`Workbench.bringBack`) — and where
    // somebody's work in it was never committed, it is set aside, not lost.
    await this.dropCheckout(id)
    await rm(carriedFolder(this.opts.home, id), { recursive: true, force: true })
    await rm(outsideFolder(this.opts.home, id), { recursive: true, force: true })
    this.boxes.delete(id)
    this.found.delete(id)
    this.traces.delete(id)
    this.touched.delete(id)
    this.pausedIdle.delete(id)
    await this.keep(id)
  }

  /**
   * A stopped box's checkout removed, or, where it holds work nobody
   * committed (`uncommittedIn`), moved to `<home>/set-aside/` and said
   * where: stopping a box — one no task claims any more included
   * (`Nodes.sweep`) — never throws uncommitted work away. What was set aside
   * longer ago than `SET_ASIDE_KEPT_MS` goes first (`dropSetAside`).
   */
  private async dropCheckout(id: string): Promise<void> {
    await this.dropSetAside(Date.now())
    const dir = checkoutFolder(this.opts.home, id)
    if (!existsSync(dir)) return
    const holds = await uncommittedIn(dir)
    if (holds === null) {
      await rm(dir, { recursive: true, force: true })
      return
    }
    const aside = join(
      this.opts.home,
      'set-aside',
      `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    )
    await mkdir(join(this.opts.home, 'set-aside'), { recursive: true, mode: 0o700 })
    await rename(dir, aside)
    this.say(
      `${id} was stopped with ${holds} in its checkout, so the checkout was kept at ${aside}`,
    )
  }

  /**
   * Every checkout set aside longer ago than `SET_ASIDE_KEPT_MS` removed, and
   * said; one whose name does not say when it was set aside is left alone.
   * One that cannot be read or removed is said and never stops a box stopping.
   */
  private async dropSetAside(now: number): Promise<void> {
    const folder = join(this.opts.home, 'set-aside')
    if (!existsSync(folder)) return
    let names: string[]
    try {
      names = await readdir(folder)
    } catch (cause) {
      this.say(`what was set aside could not be listed: ${(cause as Error).message}`)
      return
    }
    for (const name of names) {
      const at = setAsideAt(name)
      if (at === null || now - at < SET_ASIDE_KEPT_MS) continue
      const days = Math.floor(SET_ASIDE_KEPT_MS / (24 * 60 * 60_000))
      try {
        await rm(join(folder, name), { recursive: true, force: true })
        this.say(
          `${join(folder, name)} was set aside more than ${days} days ago, so it was removed`,
        )
      } catch (cause) {
        this.say(
          `${join(folder, name)} was set aside more than ${days} days ago, and could not be removed: ${(cause as Error).message}`,
        )
      }
    }
  }

  /** The vendors whose subscriptions `harness` runs on, refused in its own words where it runs on none. */
  subscriptionsOf(harness: string): readonly string[] {
    return boxedHarness(harness, 'subscription', this.opts.harnesses).subscriptions ?? []
  }

  /**
   * The route a box for a server's start leaves by: the one it asked for
   * where this node holds its credential, or the one that has one
   * (`workingRoute`), said. Refused, in words and as a line its server tells,
   * where none has: an agent that could only fail is never started.
   */
  routeFor(start: {
    task: string
    person: string | null
    harness: string
    route: AskedRoute
  }): BoxRoute {
    // A harness that has no subscription, asked for one, is refused in its own words.
    if (start.route === 'subscription') this.subscriptionsOf(start.harness)
    const harness = (this.opts.harnesses ?? BOXED_HARNESSES)[start.harness]
    if (!harness) return { kind: start.route } as BoxRoute // refused by `start`, naming the harnesses there are
    const chosen = workingRoute(
      start.route,
      harness,
      start.person,
      this.opts.secret,
      this.opts.routes,
    )
    if ('wanting' in chosen) this.wanted(start, chosen.wanting, 'started')
    if (chosen.instead) this.say(`${start.task}: ${chosen.instead}`)
    return chosen.route
  }

  /**
   * An agent refused its start or launch, before anything ran, for want of a
   * credential its route needs: written as the proxy writes a refused call —
   * an `egress_refused` its server copies and tells, once until it launches —
   * and thrown in the same words, with what would mend it.
   */
  private wanted(
    spec: { task: string; person: string | null },
    wanting: Wanting,
    what: 'started' | 'launched',
  ): never {
    const again = this.wantingSaid.get(spec.task) === wanting.says
    this.wantingSaid.set(spec.task, wanting.says)
    this.write({
      type: 'egress_refused',
      task: spec.task,
      actor: `node:${this.name}`,
      for: spec.person,
      detail: {
        why: 'no credential',
        what,
        says: wanting.says.slice(0, 300),
        fix: wanting.fix.slice(0, 300),
        ...(again ? { again: true } : {}),
      },
    })
    throw new Error(
      `${spec.task}'s agent was not ${what}, since every model call it made would be refused: ${wanting.says}. To mend it, ${wanting.fix}`,
    )
  }

  /**
   * What a box's route wants before its agent can call a model, or null for
   * nothing — for a key route with no key, said with the person's
   * subscription it could have run on instead (`workingRoute`). One that has
   * that subscription here is moved onto it first (`insteadOf`), never refused.
   */
  private wantingOf(spec: BoxStart): Wanting | null {
    const wanting = wantingFor(spec.route, spec.person, this.opts.secret, this.opts.routes)
    if (!wanting || spec.route.kind === 'subscription') return wanting
    const other = this.workingOf(spec)
    return other && 'wanting' in other ? other.wanting : wanting
  }

  /**
   * A way to a model lent to a harness that runs outside any box — a server's
   * orchestrator, whose tools and conversation are the server's (`Lend` on
   * the wire): the first route the harness can be lent (`BoxedHarness.lent`)
   * that this node holds a key for, opened on its egress proxy as a box's way
   * out is, so the key is attached here and what it spends is written here;
   * and what the harness is started with to take it, at the server's carrier
   * (`base`) with the server's own key.
   * One per harness and person, opened again on every lend, since which keys
   * the node holds may have changed. Refused in words where there is none:
   * a subscription is never lent — it is its person's, used for the work they
   * asked for in a box, and the server's orchestrator is not that.
   */
  async lend(ask: Lend): Promise<NodeAnswer<'lend'>> {
    const { harness, person } = ask
    const boxed = (this.opts.harnesses ?? BOXED_HARNESSES)[harness]
    const can = boxed?.lent ?? []
    if (can.length === 0)
      throw new Error(
        `this node lends no way to a model to ${harness} running outside a box: on a server, sign its orchestrator in there with \`tade accounts sign-in --orchestrator\``,
      )
    const routes = this.opts.routes ?? ROUTES
    const route = can.find((kind) => {
      const credential = routes[kind]?.credential
      return (
        typeof credential === 'string' && keyFor(credential, person, this.opts.secret) !== undefined
      )
    })
    if (!route)
      throw new Error(
        `this node holds no ${can.map((kind) => LENT_TITLES[kind]).join(' or ')} for ${person ?? 'its owner'}${boxed?.subscriptions?.length ? `, and a subscription is used only for an agent in a box, never lent` : ''}`,
      )
    const id = `lent-${harness}-${person ?? 'owner'}`
    const socket = egressSocket(this.opts.home, id)
    await mkdir(egressFolder(this.opts.home, id), { recursive: true, mode: 0o700 })
    await this.proxy.close(socket)
    await this.proxy.open({
      socket,
      task: LENT_TASK,
      person,
      harness,
      routes: [route],
      allow: [],
      trace: () => null,
    })
    return { socket, route, env: routeEnv({ kind: route }, ask.base, ask.key) }
  }

  /**
   * A subscription's sign-in begun (`sign-in.ts`): a box of its own whose
   * only way out is a tunnel to the account's vendor, its sign-in program on a
   * terminal there, and the link it printed for a person to open — and, for a
   * device sign-in, the one-time code they enter there. The box is let go of
   * if nobody comes back (`SIGN_IN_HELD_MS`). `account` is what is signed in
   * to, as a harness offers it (`BoxedHarness.signIns`): `claude`, `chatgpt`.
   */
  async signIn(
    account: string,
    person: string | null,
  ): Promise<{ id: string; link: string; code?: string }> {
    const way = signInWayOf(account, this.opts.harnesses ?? BOXED_HARNESSES)
    if (!this.opts.keep)
      throw new Error('this node cannot keep a credential, so a sign-in here would come to nothing')
    // Before a box: what it writes must be something this node can keep current.
    if (way.home) this.credentialFor(way.vendor)
    const id = `signin-${randomBytes(6).toString('hex')}`
    const socket = egressSocket(this.opts.home, id)
    await mkdir(egressFolder(this.opts.home, id), { recursive: true, mode: 0o700 })
    const port = this.opts.relayPort ?? RELAY_PORT
    await this.proxy.open({
      socket,
      task: SIGN_IN_TASK,
      person,
      // As its usage would be filed, were there any: the program signing in, by its account.
      harness: account,
      // No model route: the vendor's sign-in hosts, tunnelled, and nothing else.
      routes: [],
      allow: [...way.hosts],
      trace: () => null,
    })
    let box: Sandbox | null = null
    try {
      // A program that writes its sign-in rather than printing it is given a
      // home of its own, the node's, which its box sees at the same path.
      const home = way.home ? signInHome(this.opts.home, id) : null
      if (home && way.home) {
        await mkdir(home, { recursive: true, mode: 0o700 })
        for (const [path, text] of Object.entries(way.home.files))
          await writeFile(join(home, path), text, { mode: 0o600 })
      }
      // A box that is never made, or whose way out never starts, is said in
      // words before the server stops waiting, and one made late is let go.
      const making = this.provider.create({
        id,
        task: SIGN_IN_TASK,
        env: {
          ...way.env,
          ...(home && way.home ? { [way.home.variable]: home } : {}),
          ...proxyEnv(port),
        },
        egress: { socket },
        limits: { cpus: 1, memoryBytes: 1024 * 1024 * 1024, pids: 256 },
        ...(home ? { shared: [{ path: home, writable: true }] } : {}),
      })
      const made = await within<Sandbox>(
        making.then(async (fresh) => {
          await this.relay(fresh, port).catch(async (cause: Error) => {
            await fresh.destroy().catch((err: Error) => {
              cause.message += ` (and its box could not be taken down: ${err.message})`
            })
            throw cause
          })
          return fresh
        }),
        this.opts.signInBoxMs ?? SIGN_IN_BOX_MS,
        `making the box to sign in to ${account} in (${this.provider.name})`,
        (late) => {
          if (late instanceof Error) this.say(`${id}, made too late: ${late.message}`)
          else
            late
              .destroy()
              .catch((err: Error) =>
                this.say(`${id}, made too late, could not be taken down: ${err.message}`),
              )
        },
      )
      box = made
      const one = new SigningIn({
        id,
        box: made,
        socket,
        way,
        account,
        person,
        // Wide, so a link of hundreds of characters is one line of it.
        terminal: made.terminal([...way.argv], { cols: 1000, rows: 50 }),
      })
      const timer = setTimeout(() => {
        this.endSignIn(id).catch((cause: Error) => this.say(`${id}: ${cause.message}`))
      }, SIGN_IN_HELD_MS)
      timer.unref?.()
      this.signingIn.set(id, { one, timer })
      const link = await one.until(
        (said) => linkIn(said, way.linkHosts),
        SIGN_IN_LINK_MS,
        'a link to sign in at',
      )
      if (!way.userCode) return { id, link }
      const code = await one.until(
        (said) => codeIn(said, link, way.userCode),
        SIGN_IN_LINK_MS,
        'a code to enter there',
      )
      return { id, link, code }
    } catch (cause) {
      // Why goes back while the server still waits: a teardown slower than
      // `SIGN_IN_DOWN_MS` goes on, and is said here if it fails.
      const down = this.endSignIn(id, box).then(
        () => null,
        (err: Error) => err.message,
      )
      const failed = await within(down, SIGN_IN_DOWN_MS, 'taking its box down', (late) => {
        if (late !== null) this.say(`${id}: its box could not be taken down: ${late}`)
      }).catch((err: Error) => err.message)
      if (failed !== null)
        (cause as Error).message += ` (and its box could not be taken down: ${failed})`
      throw cause
    }
  }

  /**
   * A sign-in finished, and what it signed in to kept as its person's
   * subscription to its vendor (`subscriptionSecret`): the name it is kept
   * under is the answer, never the credential. For a printed token, the code
   * the person was given is typed into the program and the token it prints is
   * kept; for a device sign-in, given no code, the program is waited for and
   * the file it wrote is kept (`signedInFile`). The box is gone afterwards
   * whichever way it went; one that did not sign in is begun again.
   */
  async signInCode(id: string, code?: string): Promise<{ kept: string }> {
    const held = this.signingIn.get(id)
    if (!held) throw new Error('nothing is signing in by that here: begin again')
    const { one } = held
    if (one.way.home) {
      if (code !== undefined)
        throw new Error(
          'this sign-in takes no code: its code is entered on the vendor’s page, and it finishes by itself',
        )
      try {
        return await this.signedInFile(one)
      } finally {
        await this.endSignIn(id)
      }
    }
    if (code === undefined || !SIGN_IN_CODE.test(code))
      throw new Error('that is not the shape of a sign-in code')
    const keep = this.opts.keep as NonNullable<NodeOptions['keep']>
    const program = one.way.argv.join(' ')
    const taken = this.opts.signInTakenMs ?? SIGN_IN_TAKEN_MS
    const tokenMs = this.opts.signInTokenMs ?? SIGN_IN_TOKEN_MS
    try {
      // Each stage is one the program was seen to reach, and each has a
      // deadline of its own, so a stall is said in seconds (`SignInStage`).
      one.moved('typed', taken)
      await one.type(code)
      const mark = one.count
      await one
        .until(() => (one.count > mark ? true : null), taken, 'any sign it took the code')
        .catch((cause: Error) => {
          if (one.ended !== undefined) throw cause
          throw new Error(
            `${program} did not take the code: nothing on its screen changed within ${Math.round(taken / 1000)} seconds of Enter. ${one.screen}`,
          )
        })
      one.moved('checking', tokenMs)
      const found = await one.until<{ token: string } | { refused: string }>(
        (said) => {
          const token = one.way.token?.exec(said)?.[0]
          if (token) return { token }
          const refused = one.way.refused?.exec(screenOf(one.since(mark)).join('\n'))
          return refused ? { refused: (refused[1] ?? refused[0]).trim() } : null
        },
        tokenMs,
        'a token',
      )
      if ('refused' in found)
        throw new Error(`${program} says the code was refused: ${found.refused} ${one.screen}`)
      one.moved('token')
      const name = subscriptionSecret(one.person, one.way.vendor)
      keep(name, found.token)
      one.moved('kept')
      return { kept: name }
    } finally {
      await this.endSignIn(id)
    }
  }

  /**
   * Where the sign-in `id` is (`SignInStage`), how long it has been there and
   * how long that stage may last: read while its code is being finished, so a
   * person sees each stage as it happens.
   */
  signInState(id: string): { stage: SignInStage; ms: number; within: number | null } {
    const held = this.signingIn.get(id)
    if (!held) throw new Error('nothing is signing in by that here: begin again')
    return held.one.stage
  }

  /**
   * A device sign-in's program waited for until it has finished, and the
   * sign-in it wrote in its home kept as one line — read by its vendor's
   * credential port first, so what is kept is a credential this node can keep
   * current, and nothing else.
   */
  private async signedInFile(one: SigningIn): Promise<{ kept: string }> {
    const home = one.way.home as NonNullable<SigningIn['way']['home']>
    const tokenMs = this.opts.signInTokenMs ?? SIGN_IN_TOKEN_MS
    one.moved('checking', tokenMs)
    await one.until(() => (one.ended === 0 ? true : null), tokenMs, 'it was signed in')
    const path = join(signInHome(this.opts.home, one.id), home.credential)
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
      throw new Error(
        `${one.way.argv.join(' ')} finished but wrote no ${home.credential}: begin again`,
      )
    }
    let line: string
    try {
      line = JSON.stringify(JSON.parse(text))
    } catch {
      throw new Error(`what ${one.way.argv.join(' ')} wrote in ${home.credential} is not JSON`)
    }
    one.moved('token')
    // Throws, in the vendor's words, where it is not a sign-in at all.
    this.credentialFor(one.way.vendor).current(line, Date.now())
    const name = subscriptionSecret(one.person, one.way.vendor)
    ;(this.opts.keep as NonNullable<NodeOptions['keep']>)(name, line)
    one.moved('kept')
    return { kept: name }
  }

  /** How this node keeps a vendor's refreshable subscription current, refused in words where it has no way. */
  private credentialFor(vendor: string): RefreshableCredential {
    const credential = (this.opts.subscriptions?.credentials ?? REFRESHABLE)[vendor]
    if (!credential)
      throw new Error(`this node has no way to keep a subscription to ${vendor} current`)
    return credential
  }

  /** A sign-in's program hung up, its box gone and its way out closed. Safe twice. */
  private async endSignIn(id: string, made?: Sandbox | null): Promise<void> {
    const held = this.signingIn.get(id)
    this.signingIn.delete(id)
    if (held) {
      clearTimeout(held.timer)
      held.one.close()
    }
    const box = held?.one.box ?? made ?? null
    if (box) {
      // Its relay outlives the command that started it (`stop` says why).
      await box
        .exec(['pkill', '-f', `${box.info.user.home}/.tade-relay.mjs`], { timeoutMs: 5_000 })
        .catch((cause: Error) =>
          this.say(
            `the relay in ${id} could not be ended, and may outlive its box: ${cause.message}`,
          ),
        )
      await box.destroy()
    }
    await this.proxy.close(egressSocket(this.opts.home, id))
    await rm(egressFolder(this.opts.home, id), { recursive: true, force: true })
    // And whatever it signed in to, which is kept by now or never will be.
    await rm(signInHome(this.opts.home, id), { recursive: true, force: true })
  }

  /** Where the master's copy of this journal ends, as it last said. */
  get pushed(): { after: number; h: string } {
    return { ...this.cursor }
  }

  /** The newest line of the node's journal. */
  get seq(): number {
    return this.journal.seq
  }

  /** Told of every line the node's journal takes from now on. Returns the way to stop. */
  onWritten(listener: (event: TadeEvent) => void): () => void {
    return this.journal.subscribe(listener)
  }

  /** Write a line in the node's journal, as the node itself: what it has to say about itself. */
  say(message: string): void {
    this.write({ type: 'warning', actor: `node:${this.name}`, detail: { message } })
  }

  /**
   * Every line the node's journal takes from now on — the proxy's, its agents'
   * supervisors', its own warnings — for whoever reports them (`reportLines`).
   * Returns the way to stop.
   */
  lines(listener: (event: TadeEvent) => void): () => void {
    return this.journal.subscribe(listener)
  }

  /** The node's journal, read: what the proxy wrote, for the node's own questions and tests. */
  read(types?: TadeEvent['type'][]): Promise<TadeEvent[]> {
    return this.journal.read(types ? { types } : {})
  }

  /**
   * One push of this node's journal to the master: the lines after where the
   * master's copy ends, as the master's `take` wants them. A refusal that says
   * where the copy ends moves the cursor there and is tried again next time; a
   * fork is said. Returns how many lines the master took.
   */
  async push(ms = 10_000): Promise<number> {
    const master = this.opts.master
    if (!master) return 0
    const pushed = await this.pushWith(async (given) => {
      const answer = await ask(master, { op: 'take', given }, ms)
      const taken = answer.taken as FeedAnswer | undefined
      if (!taken)
        throw new Error(`the master answered a push with ${JSON.stringify(answer).slice(0, 200)}`)
      return taken
    })
    return pushed.took
  }

  /**
   * One batch of this node's journal, given to the master by whatever reaches
   * it (`give`), from where the master's copy ends as it last said: the same
   * cursor and the same rules whichever way it travels. A refusal that says
   * where the copy ends moves the cursor there, to give from next time, and is
   * answered with its words; one that does not is thrown. Answers how many
   * lines the master took, and what it refused.
   */
  async pushWith(
    give: (given: Given) => Promise<FeedAnswer>,
    opts: { maxBytes?: number } = {},
  ): Promise<{ took: number; refused: string | null }> {
    const given = await this.feed.give({
      node: this.name,
      epoch: this.epoch,
      ...this.cursor,
      ...(opts.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
    })
    if ('forked' in given) throw new Error(`the node's journal cannot be pushed: ${given.forked}`)
    const taken = await give(given)
    if ('took' in taken) {
      this.cursor = { after: taken.held.seq, h: taken.held.h }
      return { took: taken.took, refused: null }
    }
    if (taken.want) {
      this.cursor = { after: taken.want.seq, h: taken.want.h }
      return { took: 0, refused: taken.refused }
    }
    throw new Error(`the master refused this node's journal: ${taken.refused}`)
  }

  // --- several nodes (design §11) ---

  /** What this node is and how full it is now (`NodeReport`), as its master is told it. */
  async report(): Promise<NodeReport> {
    const held = this.held()
    this.ownLabels ??= this.opts.ownLabels ?? new OwnLabels()
    const own = await this.ownLabels.now()
    const unsaid = own.unsaid.join('; ')
    if (unsaid !== this.labelsUnsaid) {
      this.labelsUnsaid = unsaid
      if (unsaid !== '') this.say(`some of this node's labels could not be worked out: ${unsaid}`)
    }
    return reportOf(this.opts.home, {
      provider: {
        name: this.provider.name,
        boundary: this.provider.capabilities.boundary,
        billing: this.provider.capabilities.billing,
      },
      labels: labelsTogether(this.opts.labels ?? [], own.labels),
      maxBoxes: this.opts.maxBoxes ?? MAX_BOXES,
      boxes: held.map((box) => ({
        box: box.box,
        task: box.task,
        working: box.lanes.some((lane) => lane.alive),
      })),
      environments: (await this.environments.held()).map((one) => one.environment),
      mirrors: await this.mirrors.held(),
      version: this.opts.version ?? '0.0.0',
      draining: this.drained,
    })
  }

  /** The report sent, where linked; one that cannot be made is said, and the next is tried all the same. */
  private async sendReport(): Promise<void> {
    const up = this.uplink
    if (!up) return
    try {
      up.report(await this.report())
    } catch (cause) {
      this.say(`what this node is could not be told its server: ${(cause as Error).message}`)
    }
  }

  /** Whether this node takes new boxes. */
  get draining(): boolean {
    return this.drained
  }

  /**
   * Drained — no new box is placed on it, and the boxes it holds work on — or
   * taken back into use. Kept in its home (`DRAIN_FILE`), so a node drained
   * for an upgrade and started again stays drained until somebody undrains it,
   * and told its master at once.
   */
  async drain(draining: boolean): Promise<void> {
    await setDraining(this.opts.home, draining)
    this.drained = draining
    void this.sendReport()
  }

  /** What every other node spent, as its master says it now: added to this node's budget. */
  ledger(elsewhere: Elsewhere): void {
    this.spentElsewhere = elsewhere
  }

  /**
   * A person's day, the month and optionally one turn as its master's config
   * says them now (`boxes.budgets`): what its proxy holds every box's next
   * call to. Until a master says, the node's own (`NodeOptions.limits`, else
   * `DEFAULT_LIMITS`).
   */
  limits(limits: SaidLimits): SaidLimits {
    this.proxy.limiting(limits)
    return limits
  }

  /**
   * A piece of a box's branch as a bundle of what its master lacks of it
   * (`have`), from `offset`: made at offset 0, kept until its last piece is
   * asked, and gone then. Nothing to carry is a size of 0.
   */
  async bundle(ask: { box: string; branch: string; have: string[]; offset: number }): Promise<{
    size: number
    sha: string
    offset: number
    base64: string
  }> {
    const workdir = this.workdirOf(ask.box)
    if (!workdir) throw new Error(`${ask.box} has no checkout on this node to carry a branch from`)
    let made = this.bundles.get(ask.box)
    if (ask.offset === 0 || !made) {
      if (made) await rm(made.file, { force: true })
      this.bundles.delete(ask.box)
      const file = join(this.opts.home, 'e', `${ask.box}.bundle`)
      const bundled = await makeBundle(workdir, [`refs/heads/${ask.branch}`], ask.have, file)
      if (!bundled.file) return { size: 0, sha: '', offset: 0, base64: '' }
      made = { file: bundled.file, size: bundled.size, sha: bundled.sha256 }
      this.bundles.set(ask.box, made)
    }
    if (ask.offset >= made.size)
      throw new Error(`${ask.box}'s bundle is ${made.size} bytes, not ${ask.offset}`)
    const base64 = await pieceOf(made.file, ask.offset)
    const last = ask.offset + Buffer.byteLength(base64, 'base64') >= made.size
    if (last) {
      this.bundles.delete(ask.box)
      await rm(made.file, { force: true })
    }
    return { size: made.size, sha: made.sha, offset: ask.offset, base64 }
  }

  /**
   * A piece of a file its agent made in a box — a test's recording, its trace
   * — from `offset`, by its path inside the box's checkout: read whole at
   * offset 0, refused past `TAKE_MOST`, and held until its last piece is
   * asked, or until another file of the same box is begun.
   */
  async take(ask: Take): Promise<NodeAnswer<'take'>> {
    const held = this.boxes.get(ask.box)
    if (!held) throw new Error(`there is no box ${ask.box} on this node`)
    const at = `${this.cwdOf(held)}/${ask.path}`
    let made = this.taking.get(ask.box)
    if (ask.offset === 0 || made?.path !== ask.path) {
      this.taking.delete(ask.box)
      if (ask.offset !== 0) throw new Error(`${ask.path} was not begun: ask for it from offset 0`)
      await this.awake(ask.box, 'take')
      const bytes = Buffer.from(
        await held.box.read(at).catch((cause: Error) => {
          throw new Error(`${ask.path} could not be read in ${ask.box}: ${cause.message}`)
        }),
      )
      if (bytes.length > TAKE_MOST)
        throw new Error(
          `${ask.path} is ${bytes.length} bytes, past the ${TAKE_MOST / 1024 ** 2} MiB a file taken out of a box may be`,
        )
      made = { path: ask.path, bytes, sha: createHash('sha256').update(bytes).digest('hex') }
      this.taking.set(ask.box, made)
    }
    if (ask.offset > made.bytes.length || (ask.offset === made.bytes.length && ask.offset > 0))
      throw new Error(`${ask.path} is ${made.bytes.length} bytes, not ${ask.offset}`)
    const piece = made.bytes.subarray(ask.offset, ask.offset + TAKE_PIECE)
    if (ask.offset + piece.length >= made.bytes.length) this.taking.delete(ask.box)
    return {
      size: made.bytes.length,
      sha: made.sha,
      offset: ask.offset,
      base64: piece.toString('base64'),
    }
  }

  /**
   * One page of a boxed agent's own work, out of its Pi Durable store beside
   * the host that writes it here (`run/durable` in the box's folder): the page
   * a local agent's record answers, so the server pages older history the way
   * a laptop does. A box this node does not hold is said, never answered empty;
   * a store not written yet is a page with nothing in it.
   */
  async work(ask: WorkAskBody): Promise<NodeAnswer<'work'>> {
    const held = this.boxes.get(ask.box)
    if (!held || held.start.task !== ask.task)
      throw new Error(`there is no box ${ask.box} for ${ask.task} on this node`)
    const store = storePath(join(supervisionFolder(this.opts.home, ask.box), 'run'), ask.task)
    const page = workInStore(store, {
      record: ask.record,
      before: ask.before,
      after: ask.after,
      limit: ask.limit,
    })
    return { page: fitWork(page, ask.after !== null) }
  }

  /** The tips of this node's mirror of a repository, as a start names it; none where it holds none. */
  async mirror(from: string): Promise<string[]> {
    const dir = mirrorFolder(this.opts.home, from)
    if (!existsSync(dir)) return []
    return tipsOf(dir, 'refs/heads/')
  }

  /**
   * A piece of a bundle of a repository for this node's mirror of it, which
   * is fetched into the mirror once its last piece is in and its hash holds:
   * how a node on another machine is handed a repository whose path is only
   * on its master's (`Mirrors.seeded`).
   */
  async seed(ask: {
    from: string
    sha: string
    total: number
    offset: number
    base64: string
  }): Promise<{
    have: number
    done: boolean
  }> {
    if (ask.total > BUNDLE_MOST) throw new Error('that repository is too large to carry')
    let assembly = this.seeding.get(ask.from)
    if (ask.offset === 0 || !assembly || assembly.sha256 !== ask.sha) {
      await assembly?.abandon()
      const name = createHash('sha256').update(ask.from).digest('hex').slice(0, 16)
      assembly = new Assembly(join(this.opts.home, 'e', `seed-${name}.bundle`), ask.total, ask.sha)
      this.seeding.set(ask.from, assembly)
    }
    try {
      await assembly.add(ask.offset, ask.base64)
      if (assembly.received < ask.total) return { have: assembly.received, done: false }
      const file = await assembly.done()
      this.seeding.delete(ask.from)
      try {
        await this.mirrors.seeded(ask.from, file)
      } finally {
        await rm(file, { force: true })
      }
      return { have: ask.total, done: true }
    } catch (cause) {
      this.seeding.delete(ask.from)
      await assembly.abandon().catch((also: unknown) => {
        throw alsoFailed(cause, also)
      })
      throw cause
    }
  }

  /**
   * Every box left as it is — they are the work — and the node's own things
   * closed. Its lanes are its own terminals and end with it, but each is only
   * a view: its agent goes on working in its agent host, and the node opened
   * again takes it back and opens a lane onto it again (`findAgain`).
   */
  async close(): Promise<void> {
    this.closed = true
    // Nothing more said to its server: what it would tell is told again by the node started next.
    this.uplink = null
    if (this.reporting) clearInterval(this.reporting)
    this.reporting = null
    if (this.idleLook) clearInterval(this.idleLook)
    this.idleLook = null
    if (this.telling) clearTimeout(this.telling)
    this.telling = null
    // A sign-in is held by this process's terminal, so it ends with it.
    for (const id of [...this.signingIn.keys()])
      await this.endSignIn(id).catch((cause: Error) => this.say(`${id}: ${cause.message}`))
    // Every agent let go of, none ended: their channels close before the journal they write to.
    for (const one of this.boxes.values()) {
      await one.supervision
        .detach()
        .catch((cause: Error) => this.say(`${one.start.id}: ${cause.message}`))
    }
    for (const [id, one] of this.boxes) {
      await one.lanes
        .detach()
        .catch((cause: Error) =>
          this.say(`${id}: its lanes could not be let go of: ${cause.message}`),
        )
    }
    await this.proxy.closeAll()
    await this.journal.close()
    this.index.close()
  }
}

/**
 * The pid of the agent host a box's harness beside it (`outside`) started on
 * the node, in `dir`, as its lock says; null where none was started.
 */
function hostIn(dir: string, trouble: (message: string) => void): number | null {
  let pid: number
  try {
    pid = Number(readFileSync(join(dir, 'host.lock'), 'utf8').trim())
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
      trouble(`its agent host's lock could not be read: ${(cause as Error).message}`)
    return null
  }
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/** How long an agent host told to end is waited for before its folder is taken away regardless. */
const HOST_ENDS_WITHIN_MS = 10_000

/**
 * A process told to end (`SIGTERM`, which an agent host takes as closing what
 * it holds), and waited for: it writes in its folder as it closes, so that
 * folder removed before it is gone can fail with ENOTEMPTY.
 */
async function ended(pid: number, trouble: (message: string) => void): Promise<void> {
  try {
    process.kill(pid, 'SIGTERM')
  } catch (cause) {
    // Gone already is what ending it was for.
    if ((cause as NodeJS.ErrnoException).code !== 'ESRCH')
      trouble(`its agent host could not be ended: ${(cause as Error).message}`)
    return
  }
  const end = Date.now() + HOST_ENDS_WITHIN_MS
  while (running(pid)) {
    if (Date.now() > end) {
      trouble(`its agent host ${pid} did not end within ${HOST_ENDS_WITHIN_MS / 1000}s`)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** Whether a process is still there. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function ensureNodeFile(home: string, name: string): Promise<NodeFile> {
  const path = join(home, 'node.json')
  let text: string | null = null
  try {
    text = await readFile(path, 'utf8')
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
  }
  if (text !== null) {
    const said = JSON.parse(text) as Partial<NodeFile>
    if (said.name !== name || !isEpoch(said.epoch)) {
      throw new Error(`${path} is another node's, or is not one: it was left as it is`)
    }
    return said as NodeFile
  }
  const file: NodeFile = {
    name,
    epoch: { id: randomBytes(8).toString('hex'), at: new Date().toISOString() },
  }
  await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  return file
}

/**
 * A page of work as JSON cut to `WORK_PAGE_BYTES` by its far end — the oldest
 * events of a page read back, the newest of one read on — so `earlier` or
 * `next` says where to carry on: a page is only ever shorter, never wrong. One
 * event alone past it is left out and the page says where it is.
 */
export function fitWork(
  page: { events: { n: number }[]; earlier: number | null; next: number; more: boolean },
  forth: boolean,
): string {
  const size = (one: unknown) => Buffer.byteLength(JSON.stringify(one))
  let events = page.events
  while (events.length > 1 && size({ ...page, events }) > WORK_PAGE_BYTES)
    events = forth
      ? events.slice(0, Math.ceil(events.length / 2))
      : events.slice(Math.floor(events.length / 2))
  if (size({ ...page, events }) > WORK_PAGE_BYTES) events = []
  if (events.length === page.events.length) return JSON.stringify(page)
  const first = events[0]?.n
  const last = events.at(-1)?.n
  return JSON.stringify(
    forth
      ? { ...page, events, next: last ?? page.next, more: true }
      : { ...page, events, earlier: first ?? page.earlier },
  )
}
