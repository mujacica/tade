import { randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Server as NetServer } from 'node:net'
import { join } from 'node:path'
import { passkeyHoursOf } from '@tade/core/away'
import { loadConfig, parseConfig } from '@tade/core/config-file'
import type { EventInput } from '@tade/core/event-input'
import type { EventType, TadeEvent } from '@tade/core/events'
import { HOOK_SOURCES, type HookSource } from '@tade/core/hooks'
import { OwnLabels } from '@tade/core/machine-labels'
import { refusalOf } from '@tade/core/refused'
import { findSecret } from '@tade/core/secrets'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import { capOf } from '@tade/core/stuck'
import {
  DEFAULT_INDEX,
  DEFAULT_SAID_INDEX,
  type Given,
  HeldFeeds,
  Journal,
  type JournalOptions,
  openIndex,
  openSaidIndex,
  type Taken,
} from '@tade/journal'
import type { JournalIndex, SaidHit, SaidIndex } from '@tade/journal-index-core'
import { type ConversationId, TURN_TYPE } from '@tade/protocol/frames'
import type { MachineSaid } from '@tade/protocol/machines'
import type { ReadAsk, Readed } from '@tade/protocol/place'
import { LinkServer } from '@tade/protocol/serve'
import type { ShellsSaid } from '@tade/protocol/shells'
import { carriedOf, heldIn, noReporter, type Reporter } from '@tade/telemetry'
import {
  HookDoor,
  type LinkedDoor,
  linkedTokenIn,
  loopbackHost,
  pairKeyOf,
  bodyOf as refusalBody,
  type WebActing,
  type WebHooks,
  Window,
} from '@tade/web'
import { listenProxied } from '@tade/web/listeners'
import type { PlaceSource } from '@tade/web/places'
import { peerOf } from '@tade/web/proxied'
import { type HomeLock, lockHome } from '@tade/workbench/lock'
import { readTaskFile } from '@tade/workbench/tasks'
import { parseDocument } from 'yaml'
import { ServerActs, type Standing, signInDoor, type ThreadsHeld } from './acting.ts'
import { API_PREFIX, Api, type HeldTasks } from './api.ts'
import { AUDIT_KINDS, AUDITED, type Audited, type AuditKind, audited } from './audit.ts'
import { Connect } from './connect.ts'
import { CONVERSATION_TYPES, Conversations } from './conversations.ts'
import { Desk } from './desk.ts'
import type { HeldInbox } from './desk-intake.ts'
import { ShareDoor } from './desk-shares.ts'
import { taskOnDesk } from './desk-tasks.ts'
import { canonicalText, Environments } from './environments.ts'
import { blankedFor, eraseFiles, exportFiles, readBundle } from './erasure.ts'
import { Glances } from './glances.ts'
import { governAsk } from './govern-asks.ts'
import { actRefusal, mayRead, steerRefusal } from './grants.ts'
import {
  bumpEpoch,
  ensurePeople,
  ensureServerFile,
  indexPath,
  isActor,
  journalDir,
  machinesDir,
  makeHome,
  type People,
  type ServerFile,
  saidPath,
  socketPath,
  USER_ID,
} from './home.ts'
import { Hub } from './hub.ts'
import { Lending, type NodeAsk } from './lending.ts'
import { LentTools } from './lent-tools.ts'
import { Pushes } from './pushes.ts'
import './link-github.ts'
import './link-slack.ts'
import { BOUND_LINES, LANDING_LINES } from './bound.ts'
import { type Lanes, ServerBackend } from './link.ts'
import { mcpProvider, mcpProviderName, mcpProviders } from './link-mcp.ts'
import { type LinkProvider, providersFor } from './link-providers.ts'
import { Looks } from './looks.ts'
import { mcpSignIns } from './mcp-oauth.ts'
import { Nodes } from './nodes.ts'
import { ServerNotes } from './notes.ts'
import { PREVIEW_LINES, Previews } from './previews.ts'
import type { OpenProject } from './project-fetch.ts'
import { Recordings } from './recordings.ts'
import { restartSelf } from './restart.ts'
import { finishedBefore, sweepTranscripts } from './retention.ts'
import { type SaidAsked, ServerSaid } from './said.ts'
import { type Interrupted, SelfUpdate, type SelfUpdateOptions } from './self-update.ts'
import type { HeldSettings } from './settings.ts'
import type { SetupOptions } from './setup.ts'
import { SharePicks } from './share-picks.ts'
import { ServerShells } from './shells.ts'
import { shownRoute } from './shown.ts'
import { localNode, SignIns } from './sign-in.ts'
import { listen, type Parked, type Queued } from './socket.ts'
import { decideStart, type StartAsk } from './start-gate.ts'
import {
  INBOX_TYPES,
  type Review,
  SURFACE_TYPES,
  Surfaces,
  TURN_SURFACE_TYPES,
} from './surfaces.ts'
import { Team } from './team.ts'
import { joinUrl, peopleAsk } from './team-asks.ts'
import { Turns } from './turns.ts'
import { restartHow, SERVER_UNIT_NAME, unitHere } from './unit.ts'

// `tade server`'s core: a Tade home with people in it, held by one process.
//
// It holds the home as the window does (`tade.lock`), so there is one writer of
// its journal; opens the journal's index through the registry (`openIndex`),
// the nodes' journals it holds as feeds (`HeldFeeds`) and the journal itself
// over both; keeps who it is and its epoch across restarts (`server.json`) and
// who uses it (`people.yaml`); and listens on a local socket for lines other
// processes on this machine hand the writer. Everything else the server does —
// orchestrators, the protocol, sandboxes — is built on these.

/** What `tade server run` serves today, said first in its log. */
export const SERVES =
  'the journal in sealed segments with one writer, its index, the nodes’ journals held as feeds, notes per user, every conversation, tade/1 with the desk, its API and MCP server, and nodes that link in to run the agents its queue starts, in boxes'

/** What it does not serve yet, said beside it, because a person reading the log is deciding whether it is enough. */
export const NOT_YET = 'Not served yet: an orchestrator for anybody but the owner.'

/** Where the server listens for devices unless said: loopback, behind the tunnel (§10.6). */
export const LINK_PORT = 7480

/** How long a secret a source delivered is shown on the Setup page: Notion's Resend gives another. */
export const OFFERED_FOR_MS = 60 * 60_000

/**
 * What the Tade that holds intake does about one request when the person at
 * this machine asks (`holdIntake`): the three acts `whyNotAct` rules on, each
 * answering with Tade's own sentence (`said`) and the tasks it changed.
 */
export interface HeldIntake {
  /** Every request by where it stands (`inboxFrom`), and each source's grant as the config says now: the desk's Intake. */
  read(): Promise<HeldInbox>
  approve(ask: { item: string; start: boolean }): Promise<Record<string, unknown>>
  /** `why` is the person's own reason, for the journal; never said back to the source. */
  refuse(ask: { item: string; why: string | null }): Promise<Record<string, unknown>>
  retry(ask: { item: string }): Promise<Record<string, unknown>>
}

/**
 * A user's Away as their Tade serves it (`holdAway`): Away's own handler, told
 * the request is the server's public listener's, since a server's address is
 * never this machine's own door.
 */
export type AwayHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  listener: 'loopback' | 'public',
) => Promise<void>

/** How long a held Tade may take to answer Away before the server says it is unavailable. */
const AWAY_ANSWER_MS = 10_000

/** A plain answer for a held Tade that let go, threw, or did not answer in time. */
function awayUnavailable(res: ServerResponse): void {
  if (!res.headersSent)
    res.writeHead(503, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    })
  if (!res.writableEnded)
    res.end('Away is unavailable: the Tade serving it is down or did not answer.')
}

const unavailableAway: AwayHandler = async (_req, res) => awayUnavailable(res)

/** Answer through one held Tade, with a deadline and a warning where it failed. */
async function answerAway(
  away: AwayHandler,
  req: IncomingMessage,
  res: ServerResponse,
  listener: 'loopback' | 'public',
  ms: number,
  tell: (message: string) => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const expired = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms)
  })
  const outcome = await Promise.race([
    Promise.resolve()
      .then(() => away(req, res, listener))
      .then(
        () => 'answered' as const,
        (cause: unknown) => {
          tell(`Away's held Tade failed: ${String(cause).slice(0, 200)}`)
          return 'failed' as const
        },
      ),
    expired,
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer)
  })
  if (outcome === 'answered') return
  if (outcome === 'timeout') tell(`Away's held Tade did not answer within ${ms}ms`)
  awayUnavailable(res)
}

/**
 * Which of Away's doors a request on the server's port is
 * (`@tade/web`'s `Listener`): **this machine's own** only where its socket is
 * TCP from a loopback address and its `Host` names loopback — a browser on the
 * server's own machine, which is its terminal (16 Dec: "on local device it
 * just works"). Everything else is the public door, Caddy's socket above all,
 * whose peer is Caddy and never the person: a passkey login there.
 */
export function awayListener(req: IncomingMessage): 'loopback' | 'public' {
  const peer = req.socket.remoteAddress ?? ''
  const tcpLoopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1'
  const host = (req.headers.host ?? '').toLowerCase()
  const named = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  return tcpLoopback && loopbackHost(named ?? '') ? 'loopback' : 'public'
}

/**
 * Whether a path is Away's on a server's address: its page, its worker, its
 * files and its own `/api/…` — never the server's `/api/v1/…`, its desk's
 * `/v1/…` and `/desk/…`, nor the desk's pages that have not moved in yet.
 * The away view's old addresses (`/pair`, `/next`, `/draw`) are Away's again.
 */
export function awayAt(path: string): boolean {
  // Not `/pair`: a server's Away has one way in, its own login (`desk.js`'s
  // sign-in page, which hands the page its cookie), never a pairing code.
  if (path === '/' || path === '/sw.js' || path === '/next') return true
  if (path === '/draw' || path === '/draw/') return true
  if (path.startsWith('/assets/')) return true
  return path.startsWith('/api/') && !path.startsWith(API_PREFIX)
}

export interface LinkOptions {
  /** 7480 unless said; nought for any free port, which a test asks for. */
  port?: number
  host?: string
  /** The origin devices and the desk reach it at: `https://next.tade.example`. Loopback unless said. */
  origin?: string
  /** Other origins the desk may be served from. */
  origins?: readonly string[]
  /**
   * The Unix socket Caddy reaches the server at, beside `host`:`port`, in a
   * directory only Caddy's group can open (`publicDirProblem`). Each connection
   * on it carries the client's address in a PROXY header, which is what the
   * link routes' allowance counts by — on loopback Caddy is everybody, so one
   * guesser would spend the person's. Not up is a server that does not start.
   */
  public?: string
  /** What runs lanes, for a test; the nodes that link in otherwise. */
  lanes?: Lanes
  /** How long a held Tade may take to answer Away; a test asks for a short deadline. */
  awayTimeoutMs?: number
  /**
   * The wizard's steps on the desk (`setup.ts`): this machine's node's home,
   * where its model keys go (null where the server knows of none), the forge
   * that makes a GitHub App, and what tries a model key and makes a tunnel.
   * A wizard with no node and no forge unless said; its sign-ins go to this
   * machine's node while it is linked, unless a test hands in its own.
   */
  setup?: {
    nodeHome?: string | null
    forge?: SetupOptions['forge']
    fetch?: typeof fetch
    signIns?: SignIns
    /** Slack's Web API, where a test hands the fake's (`slack-making.ts`). */
    slackApi?: string
  }
}

export interface ServerOptions {
  home: string
  /** The journal index by its registry name; SQLite unless said. */
  index?: string
  /** A made index, for a test: used as it is, and closed with the server. */
  makeIndex?: () => JournalIndex
  /** A made index of what was said, for a test: used as it is, and closed with the server. */
  makeSaidIndex?: () => SaidIndex
  /** Listen on the local socket; on unless a test says not. */
  socket?: boolean
  /** Listen for devices over tade/1, and serve the desk. Off unless said. */
  link?: LinkOptions
  /** The journal's batch, segment size and ring, for a test. */
  journal?: Pick<JournalOptions, 'batch' | 'maxSegmentBytes' | 'ring'>
  clock?: () => number
  version?: string
  /**
   * The services a person signs in to just in time (`connect.ts`): providers to use in place
   * of the registry's own, by name — a test's, against a fake — and how they fetch.
   */
  links?: { providers?: readonly LinkProvider[]; fetch?: typeof fetch }
  /**
   * Where what could not even be written down is said: the journal refusing a
   * warning about the journal. Standard error unless said, which is the log
   * `tade server run` writes and systemd keeps.
   */
  trouble?: (message: string) => void
  /**
   * Where its own work is timed — a doorbell rung, a box started — and gone
   * on with where a request carried a trace (`@tade/telemetry`). The one
   * `tade server run` opens from the home's config; sends nothing unless said.
   */
  report?: Reporter
  /**
   * How the server updates and restarts itself (`self-update.ts`), for a test:
   * what reads how Tade is installed, runs its command and asks systemd. The
   * machine's own unless said; `look` is required for one to update at all.
   */
  selfUpdate?: Partial<SelfUpdateOptions>
}

/** How often the nodes are looked over for one silent past `LOST_MS`. */
const LOOK_LOST_MS = 10_000

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** The node's unit beside the server's (`@tade/node`'s `UNIT_NAME`), started again first after an update. */
const NODE_UNIT_NAME = 'tade-node.service'

/**
 * How the server updates and restarts itself on this machine (`self-update.ts`):
 * Tade's own look at how it was installed, `systemd-run` from outside its unit
 * (`restartSelf`) only under the install's unit, and the node beside it started
 * again first after an update. A test hands in its own for any of them.
 */
function selfUpdateOf(server: Server, given: Partial<SelfUpdateOptions> = {}): SelfUpdateOptions {
  const cgroup = () => readFileSync('/proc/self/cgroup', 'utf8')
  let restarter: Promise<(() => Promise<void>) | null> | null = null
  // `unitHere` answers null for no `/proc` (not Linux); anything else it throws is said.
  const unit = () => {
    try {
      return unitHere(cgroup)
    } catch (cause) {
      server
        .selfUpdateParts()
        .trouble(`which unit runs the server could not be read: ${words(cause)}`)
      return null
    }
  }
  const how = restartHow(unit(), unit() === SERVER_UNIT_NAME ? (process.env.USER ?? '') : '')
  return {
    ...server.selfUpdateParts(),
    look: async (ask) => {
      const { lookAtTade } = await import('@tade/workbench/programs')
      return lookAtTade({ ask })
    },
    restarter: () => {
      restarter ??= restartSelf(unit(), SERVER_UNIT_NAME)
      return restarter
    },
    restartNode: async () => {
      if (unit() !== SERVER_UNIT_NAME) return
      const { restartUnit, runProgram } = await import('@tade/core')
      await restartUnit(NODE_UNIT_NAME, (command, args) =>
        runProgram(command, args, { timeoutMs: 10_000 }),
      )
    },
    restartBy: how.run
      ? `start it again as root on its machine with \`${how.run}\``
      : 'it was started by hand (`tade server run`), so stop it and start it again the same way',
    ...given,
  }
}

/**
 * A boxed agent's own lines, written by its supervisor on its node
 * (`@tade/node`'s `supervised.ts`), that this journal says again as its own
 * (`Server.sayAgain`): how it stands — on a turn, done with one, asking,
 * failed — and that it finished, which the queue's waits, close when
 * done and a person's Tade read. Not `run_started`, which `box_started` is
 * here, nor `run_exited`, which the server's Tade writes itself when the node
 * says its agent ended; not `usage`, which is heard beside them (`AGENT_SPENT`)
 * and caught up whole; and never a line per tool it called.
 */
const AGENT_SAID: ReadonlySet<TadeEvent['type']> = new Set<TadeEvent['type']>([
  'turn_started',
  'turn_done',
  'permission_request',
  'permission_granted',
  'permission_denied',
  'failed',
  'task_done',
])

/**
 * What a boxed agent spent — and the server's orchestrator on a way the node
 * lent it — which the node's egress proxy, or a subscription's own figure,
 * writes there and nowhere else (`supervised.ts`: spend is counted once). The
 * server's Spend, `/tade-next budget` and a task's cost in its thread fold
 * this journal's own lines, so a line kept only in the node's copy was money
 * no total showed. Heard as it is taken, by the agent, like `AGENT_SAID`, but
 * dated when the node wrote it (`Journal.carry`), never when this server heard
 * it: spend folds by day, and a line given late — after a link outage — or one
 * a node held before servers heard usage at all (13a81908), caught up by
 * `catchUpSpent`, is money spent then, not today.
 */
const AGENT_SPENT: TadeEvent['type'] = 'usage'

/**
 * How full a boxed agent's context is, which its node writes each time the
 * figure moves (`supervised.ts`'s `sayContext`): a person's Tade draws a
 * server agent's header from this journal's lines alone, so a reading kept
 * only in the node's copy was a meter no header there could show. Heard as it
 * is taken, like `AGENT_SAID`, and never caught up (`catchUp`): it is a
 * reading the next turn says again, and only the newest of `AGENT_SAID` is
 * caught up, which this — said just after a turn ends — would stand in for.
 */
const AGENT_READ: TadeEvent['type'] = 'context_said'

/** Whether a node's line is the agent's own, heard as the agent's (`hear`). */
const agentOwn = (type: TadeEvent['type']) =>
  AGENT_SAID.has(type) || type === AGENT_SPENT || type === AGENT_READ

/**
 * A node's line as this journal writes it (`Server.hear`): by the node, as its
 * actor, with the node named — or an agent's own line by that agent, with its
 * run and where in the node's journal it was (`nodeSeq`).
 */
function heardAs(node: string, event: TadeEvent): EventInput & { detail: TadeEvent['detail'] } {
  const said = agentOwn(event.type)
  const actor =
    said && event.actor === `agent:${event.task}` && isActor(event.actor)
      ? event.actor
      : `node:${node}`
  return {
    type: event.type,
    task: event.task,
    actor,
    ...(said && typeof event.run === 'string' ? { run: event.run } : {}),
    ...(typeof event.for === 'string' ? { for: event.for } : {}),
    detail: { ...event.detail, node, ...(said ? { nodeSeq: event.seq } : {}) },
  } as EventInput & { detail: TadeEvent['detail'] }
}

/** The lines that say whether a task's box is up (`catchUp`). */
const BOX_LINES = ['box_started', 'box_reopened', 'box_stopped', 'task_removed'] as const

export class Server {
  readonly home: string
  private identityNow: ServerFile
  /**
   * Who uses it and in which mode, changed (`team.ts`): invitations, roles,
   * linked accounts, and `tade server mode` (design §7.1, §7.2).
   */
  readonly team: Team
  readonly journal: Journal
  readonly feeds: HeldFeeds
  readonly notes: ServerNotes
  readonly index: JournalIndex
  /** Every conversation: the orchestrators', the agents', the tasks' threads (§8.5). */
  readonly conversations: Conversations
  /**
   * Every conversation read into the index of what was said, and searched
   * there inside what a person may see (`said.ts`); null where it could not
   * be opened, which the journal says.
   */
  said: ServerSaid | null = null
  /** The nodes linked in over tade/1, which run agents in boxes and keep their lanes. */
  readonly nodes: Nodes
  /**
   * This machine's node's way to a model, lent to the owner's orchestrator
   * (`lending.ts`): what Setup › Models kept is the node's, for its boxes,
   * and the orchestrator runs here.
   */
  readonly lending: Lending
  /** This machine's node, once the server listens for devices (`localNode`); why not before. */
  private localNodeAsk: () => Promise<NodeAsk | string> = async () =>
    'this server takes no devices (--no-listen), so no node is linked to it'
  /** Each user's orchestrator's turns, said on their conversation and stopped from a device. */
  readonly turns: Turns
  /**
   * Ports in tasks' boxes offered as previews, served at their own origins
   * behind the desk's sign-in (`previews.ts`, design §14.3 #9).
   */
  readonly previews: Previews
  /** What tasks' agents' tests recorded in their boxes, kept with the tasks (`recordings.ts`). */
  readonly recordings: Recordings
  /**
   * What `config.yaml` said when it last changed (`configNow`): `boxes.previews`,
   * and `surfaces.web.passkey_hours`, how long a browser's passkey login lasts.
   */
  private configRead: { mtime: number; previews: string; passkeyHours: number } = {
    mtime: -1,
    previews: '',
    passkeyHours: 12,
  }
  /** Every key `config.yaml` and the environment have held while this server ran (`knownKeys`). */
  private keysRead: { mtime: number; keys: readonly string[] } | null = null
  /**
   * Where people talk to their Tade from outside it — Slack, and Linear next —
   * over the integrations handed to it (`surfaces.add`, design §8.1).
   */
  readonly surfaces: Surfaces
  /** Signing people in to a service just in time, with a button, then carrying on (`connect.ts`). */
  readonly connect: Connect
  /**
   * Its projects' environments (design §14.2): blueprints proposed and
   * applied, built on a node, named in every box start that can use one.
   */
  readonly environments: Environments
  /** Each project's repository on this machine, as the owner's Tade has them (`holdProjects`). */
  private projectsHeld: () => Readonly<Record<string, { root?: string }>> = () => ({})
  /** Each user's projects' queued work, schedules and checks, as their Tade reads them. */
  readonly looks = new Looks({
    // A project restricted to others is not looked at or peeked into for this user (`grants.ts`).
    mayRead: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
  })
  /** What waits on each user and how their queues stand, as their Tade reads it. */
  readonly glances = new Glances({
    // A project restricted to others is not named, counted or queued for this user (`grants.ts`).
    mayRead: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
    // The rail is this server's and the person's own laptops, as the desk draws it (R2).
    places: (user) => this.placesFor(user),
  })
  /** Where each user's phones are pushed, as their Tade here keeps it (`pushes.ts`). */
  readonly pushes = new Pushes()
  /** The MCP servers each user's Tade here lends their linked machines, while `mcp.server_held` is on. */
  readonly lent = new LentTools()
  /** Where its own work is timed; nowhere unless `tade server run` said. */
  readonly report: Reporter
  /**
   * The server updating itself and starting again (`self-update.ts`): the
   * desk's Settings › Updates and its owner's or an admin's orchestrator.
   */
  readonly selfUpdate: SelfUpdate
  /** What each user's Tade runs in the server's own process, which a restart would end. */
  private readonly interruptsHeld = new Map<string, () => Interrupted[]>()
  private people: People
  private link: LinkServer | null = null
  private desk: Desk | null = null
  /** The acts devices ask for, once it listens for them. */
  private acts: ServerActs | null = null
  /** Its agents' lanes, drawn for devices as cleaned rows while it listens (`shells.ts`). */
  private shells: ServerShells | null = null
  /** The local Tades linked here as places on their owners' rails (`hub.ts`), once devices are listened for. */
  private hub: Hub | null = null
  /** Shares: a laptop's links opened here, and one handed to a person here (`desk-shares.ts`). */
  shareDoor!: ShareDoor
  /** What the machine this server runs on is labelled with, looked at every so often (`machine-labels.ts`). */
  private readonly ownLabels = new OwnLabels()
  /** The API and the MCP server (`api.ts`), once it listens for devices. */
  private api: Api | null = null
  /**
   * The doorbells, as the user's own Tade answers them (`holdHooks`): which
   * secret each source signs with, which of its watches a delivery is for,
   * and waking them. None held is every source the `404` of a path nobody built.
   */
  private hooks: WebHooks | null = null
  /**
   * The secret a source delivered before the door held one (Notion's
   * verification token), for the owner's Setup page: in memory, for
   * `OFFERED_FOR_MS`, and only ever shown — a person pasting it makes it the
   * secret, never its arriving.
   */
  private readonly offeredSecrets = new Map<HookSource, { token: string; at: number }>()
  /**
   * A task's pull request, as the user's own Tade reads it off the forge
   * (`holdReviews`); none held is none found, and nothing is linked.
   */
  private reviews: ((task: string) => Promise<Review | null>) | null = null
  private intake: HeldIntake | null = null
  /**
   * How each user's own Tade answers for its tasks and projects (`holdTasks`),
   * for the API and for the platform's command (`/tade-next projects`) alike.
   */
  private readonly tasksHeld = new Map<string, HeldTasks>()
  /**
   * How each user's own Tade changes their queued work (`holdQueue`), for the
   * owner's `tade queue` on this machine, asked over the socket.
   */
  private readonly settingsHeld = new Map<string, HeldSettings>()
  private readonly queuesHeld = new Map<string, (ask: Queued) => Promise<Record<string, unknown>>>()
  /** How each user's own Tade parks their tasks (`holdPark`), for the owner's `tade task park`. */
  private readonly parksHeld = new Map<string, (ask: Parked) => Promise<Record<string, unknown>>>()
  /** The port devices reach it on, once it listens. */
  port: number | null = null
  private readonly lock: HomeLock
  private readonly trouble: (message: string) => void
  private listener: NetServer | null = null
  private compaction: NodeJS.Timeout | null = null
  private closing: Promise<void> | null = null

  private constructor(parts: {
    home: string
    identity: ServerFile
    people: People
    journal: Journal
    feeds: HeldFeeds
    index: JournalIndex
    lock: HomeLock
    trouble: (message: string) => void
    report: Reporter
    selfUpdate?: Partial<SelfUpdateOptions>
    links?: ServerOptions['links']
  }) {
    this.home = parts.home
    this.identityNow = parts.identity
    this.people = parts.people
    this.journal = parts.journal
    this.feeds = parts.feeds
    this.index = parts.index
    this.lock = parts.lock
    this.trouble = parts.trouble
    this.report = parts.report
    this.nodes = new Nodes({
      append: (input) => this.append(input),
      report: parts.report,
      // What the nodes spent, heard as this journal's own lines: each node is handed the others'.
      usage: (after) => this.journal.read({ types: ['usage'], since: after }),
    })
    // A team's boxes have walls: no node running `none` takes one (design §7.1).
    this.nodes.boundaryFrom(() => (this.identityNow.mode === 'team' ? 'userspace-kernel' : 'none'))
    this.team = new Team({
      home: parts.home,
      people: () => this.people,
      setPeople: (people) => {
        this.people = people
      },
      identity: () => this.identityNow,
      setIdentity: (file) => {
        this.identityNow = file
      },
      append: (input) => this.append(input),
      unbounded: () => this.nodes.unbounded(),
    })
    this.lending = new Lending({ node: () => this.localNodeAsk() })
    this.environments = new Environments({
      home: parts.home,
      append: (input) => this.append(input),
      read: (types) => this.readEverywhere(types),
      projects: () => this.projectsHeld(),
      nodes: this.nodes,
    })
    this.notes = new ServerNotes(parts.home, () => this.people)
    this.conversations = new Conversations(parts.home, (input) => this.append(input))
    this.turns = new Turns((input) => this.append(input), parts.trouble)
    this.selfUpdate = new SelfUpdate(selfUpdateOf(this, parts.selfUpdate))
    this.previews = new Previews({
      domain: () => this.previewsAt(),
      urlOf: (host) => previewUrl(this.link?.originNow ?? null, host),
      lines: async () =>
        (
          await this.journal.range({
            where: { types: [...PREVIEW_LINES] },
            order: 'desc',
            limit: 10_000,
          })
        ).reverse(),
      append: (input) => this.append(input),
      reach: (task, port, bytes, ended) => this.nodes.reach(task, port, bytes, ended),
      mayRead: (user, task) => this.mayRead(user, task),
      deskOf: (task) => taskOnDesk(this.link?.originNow ?? '', task),
      trouble: parts.trouble,
    })
    this.recordings = new Recordings({
      home: parts.home,
      take: (task, path) => this.nodes.take(task, path),
      append: (input) => this.append(input),
      lines: async () =>
        (
          await this.journal.range({
            where: { types: ['recording_kept'] },
            order: 'desc',
            limit: 10_000,
          })
        ).reverse(),
    })
    // Asking for a sign-in just in time (`connect.ts`): the providers made from what the config
    // keeps now, read when a button is minted or pressed, never held from a start.
    const links = parts.links
    this.connect = new Connect({
      // And every tool server that signs in through a browser, one provider each (`link-mcp.ts`).
      providers: () =>
        providersFor(
          {
            origin: () => this.link?.originNow ?? null,
            secret: (path) => this.secretAt(path),
            fetch: links?.fetch ?? fetch,
          },
          [...this.toolServers, ...(links?.providers ?? [])],
        ),
      origin: () => this.link?.originNow ?? null,
      people: () => this.people,
      active: (user) => this.team.user(user) !== null,
      mode: () => this.identityNow.mode,
      link: (user, identity, by, how) => this.team.link(user, identity, by, how),
      verified: (user, email) => this.team.verifiedEmail(user, email),
      trouble: parts.trouble,
    })
    this.connect.resumers.set('message', async (resume, user) => {
      if (resume.kind === 'message') await this.surfaces.linked(resume.id, user)
    })
    // A turn that needed a tool server's sign-in: its orchestrator told it may go on.
    this.connect.resumers.set('turn', async (resume, user, pending) => {
      if (resume.kind !== 'turn') return
      const tell = this.turnTellers.get(user)
      if (!tell) throw new Error(`${user}’s Tade is not running to carry its turn on`)
      const label = this.connect.labelOf(pending.provider)
      const title = label?.replace(/^Connect /, '') ?? pending.provider.replace(/^mcp:/, '')
      await tell(
        `${title} is connected now: the person signed in to it. Go on with what you were doing when it needed the sign-in.`,
      )
    })
    // A task its gate refused for want of this sign-in: started again by its user's Tade.
    this.connect.resumers.set('task', async (resume, user) => {
      if (resume.kind !== 'task') return
      const start = this.starters.get(user)
      if (!start) throw new Error(`${user}’s Tade is not running to start ${resume.task} again`)
      await start(resume.task)
    })
    this.surfaces = new Surfaces({
      // A first speaker nobody linked is offered a private Link-your-account button (`connect.ts`).
      linkButton: (provider, whose, resume) => this.connect.button(provider, whose, resume),
      // A team's access requests (phase 4): every admin and the owner approve, and an approval
      // is an invitation carrying the account they asked from, sent to them as its link.
      access: {
        approvers: () =>
          this.team
            .active()
            .filter((one) => one.role === 'owner' || one.role === 'admin')
            .map((one) => one.id),
        approve: async (by, identity, name) => {
          const made = await this.team.approve(by, { identity, ...(name ? { name } : {}) })
          const origin = this.link?.originNow
          if (!origin) throw new Error('the server has no address to send them to')
          return { join: joinUrl(origin, made.secret) }
        },
      },
      // Their accounts for the app's own page: a tool server counts as linked where its grant is kept.
      accounts: (user) =>
        this.connect.accounts(user, async (provider) => {
          if (!provider.startsWith('mcp:')) return false
          const rows = await mcpSignIns({ home: this.home, user })
          return rows.some((one) => `mcp:${one.name}` === provider && one.signedIn === true)
        }),
      append: (input) => this.append(input),
      subscribe: (listener, types) => this.journal.subscribe(listener, { types: [...types] }),
      conversations: this.conversations,
      turns: this.turns,
      act: (asker, verb, body) =>
        this.acts
          ? this.acts.act(asker, verb, body)
          : Promise.resolve({
              outcome: null,
              again: false,
              refused: 'this server takes no devices (--no-listen), so nothing acts for one',
            }),
      was: (user, task) => this.acts?.nowOf(user, task)?.task ?? null,
      // A reply in a bound channel's thread, said in the person's Tade thread as their phone's are.
      threadSay: (asker, thread, text, key) =>
        this.acts
          ? this.acts.threadSay(asker, thread, text, key)
          : Promise.resolve('this server takes no devices (--no-listen), so no thread hears it'),
      people: () => this.people,
      mode: () => this.identityNow.mode,
      redeemLink: (code, identity) => this.team.redeem(code, identity),
      offerLink: (identity, email, name) => this.team.offer(identity, email, name),
      linkByEmail: (identity, email) => this.team.linkByEmail(identity, email),
      link: (user, identity, by) => this.team.link(user, identity, by),
      // Who kept the integration's bot token on the desk last, an owner or an admin: read from
      // the journal's `config_changed`, never kept. A token from the environment is the owner's.
      connectedBy: async (integration) => {
        const token = CONNECTED_BY[integration]
        if (!token) return null
        const lines = await this.journal.range({
          where: { types: ['config_changed'] },
          order: 'desc',
          limit: 2_000,
        })
        const kept = lines.find((one) => one.detail.path === token && one.detail.now !== '')
        const by = kept?.actor ?? null
        const person = by ? this.people.users.find((one) => one.id === by) : undefined
        return person && (person.role === 'owner' || person.role === 'admin') ? person.id : null
      },
      // Whether a press on one of its buttons ever came through the door: a `hook_rung` line
      // for an interactive payload, read back so a restart knows Slack's Interactivity URL works.
      pressesHeard: (integration) =>
        integration === 'slack' ? this.slackPressed() : Promise.resolve(true),
      doings: (listener) =>
        this.nodes.onTold((lane, now) => {
          if (lane.endsWith('/agent')) listener(lane.slice(0, -'/agent'.length), now)
        }),
      lines: (types, task) =>
        this.journal.range({ where: { types, task }, order: 'asc', limit: 10_000 }),
      // A command's answer (`/tade-next status`) reads the newest of the journal, never a model.
      recent: (types) => this.journal.range({ where: { types }, order: 'desc', limit: 2_000 }),
      origin: () => this.link?.originNow ?? null,
      reviewOf: (task) => this.reviews?.(task) ?? Promise.resolve(null),
      // `/tade-next projects` names what the user's own Tade has, not what this journal saw begin.
      projects: (user) => this.tasksHeld.get(user)?.projects() ?? null,
      // A blueprint waiting for the owner, put to them on a platform as the desk's card is.
      blueprints: {
        proposal: async (project, id) => {
          const { was, open } = await this.environments.proposals(project)
          const one = open.find((proposal) => proposal.id === id)
          return one
            ? {
                project,
                id,
                text: canonicalText(one.text) ?? one.text,
                by: one.by,
                why: one.why,
                was,
              }
            : null
        },
        apply: (project, id, was, by, surface) =>
          this.environments.apply(project, id, was, by, surface),
        dismiss: (project, id, by) => this.environments.dismiss(project, id, by),
        // Every one still waiting, for a platform held after it was proposed.
        waiting: async () => {
          const out = []
          for (const project of Object.keys(this.projectsHeld())) {
            const { was, open } = await this.environments.proposals(project)
            for (const one of open)
              out.push({
                project,
                id: one.id,
                text: canonicalText(one.text) ?? one.text,
                by: one.by,
                why: one.why,
                was,
              })
          }
          return out
        },
      },
      trouble: parts.trouble,
    })
  }

  /** Which server this is, its journal's epoch, and its mode as it is now. */
  get identity(): ServerFile {
    return this.identityNow
  }

  /** The protocol's server end, once it listens. */
  get linked(): LinkServer | null {
    return this.link
  }

  /** Where the owner's setup link was written, while the owner has no passkey; null after. */
  get setupWaiting(): string | null {
    return this.desk?.waitingForOwner ?? null
  }

  /** The users the server has; in personal mode, its owner. */
  get users(): People {
    return this.people
  }

  /**
   * Whether a press on one of Slack's buttons ever came through the door —
   * its Interactivity URL, `/hooks/slack/interactive` — verified: a
   * `hook_rung` line of `block_actions`, read from the journal, so a restart
   * still knows. Until one has, no button is offered there that a press could
   * not bring back.
   */
  async slackPressed(): Promise<boolean> {
    const lines = await this.journal.range({
      where: { types: ['hook_rung'] },
      order: 'desc',
      limit: 5_000,
    })
    return lines.some(
      (one) =>
        one.detail.source === 'slack' &&
        one.detail.verified === true &&
        one.detail.event === 'block_actions',
    )
  }

  /**
   * Why a box may not be made for `task` in `user`'s Tade now, in words; null
   * where it may (`start-gate.ts`, design §7.2): their grant on its project,
   * the channel it was begun in, and — a change in a team — whether they may
   * write to its repository, asked of the forge (`repo`) only where it must
   * be. On a team's server the decision is a journal line, either way.
   */
  async startRefused(user: string, task: string, repo: StartAsk['repo']): Promise<string | null> {
    const file = await readTaskFile(this.home, task)
    const [attached] = await this.journal.range({
      where: { types: ['conversation_attached'], task },
      order: 'desc',
      limit: 1,
    })
    const integration = attached?.detail.integration
    const place = attached?.detail.place
    const channel =
      typeof integration === 'string' && typeof place === 'string'
        ? `${integration}:${place}`
        : null
    const decided = await decideStart({
      people: this.people,
      mode: this.identityNow.mode,
      owner: this.owner,
      user,
      task,
      kind: file?.kind,
      channel,
      repo,
    })
    if (decided.line) await this.append(decided.line)
    // A refusal a sign-in answers is a Connect button for that person, on the thread the task
    // was begun in, and the task waits for it (`connect.ts`): their link asks the gate again.
    if (decided.refused !== null && decided.needs)
      await this.askToConnect(decided.needs, user, task, decided.refused)
    return decided.refused
  }

  /** The tool servers that sign in through a browser, as Connect providers (`link-mcp.ts`). */
  private toolServers: LinkProvider[] = []

  /** Each user's Tade's way to tell its orchestrator something, for a turn a sign-in carries on. */
  private readonly turnTellers = new Map<string, (text: string) => Promise<void>>()

  /**
   * A user's Tade's tool servers that sign in through a browser, and how to tell its orchestrator
   * a sign-in is done: what a Connect button for one carries a paused turn on with. The way to let go.
   */
  holdToolSignIns(user: string, tell: (text: string) => Promise<void>): () => void {
    this.turnTellers.set(user, tell)
    void mcpProviders({ home: this.home, user, origin: () => this.link?.originNow ?? null }).then(
      (made) => {
        const names = new Set(made.map((one) => one.name))
        this.toolServers = [...this.toolServers.filter((one) => !names.has(one.name)), ...made]
      },
      (cause: unknown) =>
        this.trouble(
          `the tool servers that sign in through a browser could not be read: ${words(cause)}`,
        ),
    )
    return () => {
      if (this.turnTellers.get(user) === tell) this.turnTellers.delete(user)
    }
  }

  /**
   * A call in `user`'s Tade found their sign-in to a tool server missing (`onSignIn`): a private
   * Connect button on the thread their turn came from, carrying the turn on once they sign in.
   * Said once per server while a button is out; false where none could be shown.
   */
  async needsToolSignIn(user: string, server: string, title: string): Promise<boolean> {
    const provider = mcpProviderName(server)
    if (this.connect.buttons.waiting(provider, { user }) > 0) return false
    if (!this.toolServers.some((one) => one.name === provider))
      this.toolServers.push(
        mcpProvider(server, title, { home: this.home, origin: () => this.link?.originNow ?? null }),
      )
    const url = this.connect.button(
      provider,
      { user },
      { kind: 'turn', user, conversation: `orchestrator:${user}` },
    )
    if (url === null) return false
    return this.surfaces.askToConnectTurn(user, url, title)
  }

  /**
   * Who starts a task again once the sign-in its gate asked for is done: each user's own Tade,
   * while it holds the server (`holdStarts`). None, and the person is told to ask again.
   */
  private readonly starters = new Map<string, (task: string) => Promise<void>>()

  /** A user's Tade starting their tasks again once a sign-in answers the gate; the way to let go. */
  holdStarts(user: string, start: (task: string) => Promise<void>): () => void {
    this.starters.set(user, start)
    return () => {
      if (this.starters.get(user) === start) this.starters.delete(user)
    }
  }

  /**
   * A Connect button for `user`, carrying `task` on once they sign in: shown to them alone on
   * the thread the task was begun in (`Surfaces.askToConnect`), or in the owner's own words
   * where it was begun nowhere a platform holds. A provider the server cannot sign anybody in
   * to is said to the owner as what to set up, never shown as a button that cannot work.
   */
  private async askToConnect(provider: string, user: string, task: string, why: string) {
    const ready = await this.connect.ready(provider)
    if (ready !== null) {
      await this.append({
        type: 'warning',
        actor: 'system',
        for: this.owner,
        detail: {
          message: `${user} was refused ${task} for want of a sign-in to ${provider}, which this server cannot offer: ${ready}`,
        },
      })
      return
    }
    const url = this.connect.button(provider, { user }, { kind: 'task', task })
    if (url === null) return
    await this.surfaces.askToConnect(task, user, url, provider, why)
  }

  /**
   * The audit (design §13.1): the journal's lines that changed who may do
   * what, what the server let somebody do, and what it forgot, oldest first,
   * by whom or about whom where asked. Read through the index, a page at a time.
   */
  async audit(ask: { after?: number; user?: string; limit?: number } = {}): Promise<Audited[]> {
    const limit = Math.min(Math.max(1, ask.limit ?? 200), 5_000)
    const page = (where: { for?: string; actor?: string }) =>
      this.journal.range({
        where: { types: AUDITED, ...where },
        order: 'asc',
        ...(ask.after !== undefined ? { after: ask.after } : {}),
        limit,
      })
    const lines = ask.user
      ? [...(await page({ for: ask.user })), ...(await page({ actor: ask.user }))]
      : await page({})
    const seen = new Set<number>()
    return audited(lines.filter((one) => !seen.has(one.seq) && seen.add(one.seq))).slice(0, limit)
  }

  /**
   * A page of the audit, newest first, for the desk's Records: the lines before
   * `before`, of one kind (`AUDIT_KINDS`) where asked, by or about one person
   * where asked. `older` is where the next page begins, null where none is
   * left; a page of `refused` may hold fewer lines than asked and still have
   * more behind it, because refusal is read off each line.
   */
  async auditPage(
    ask: { before?: number; user?: string; kind?: AuditKind; limit?: number } = {},
  ): Promise<{ lines: Audited[]; older: number | null }> {
    const limit = Math.min(Math.max(1, ask.limit ?? 60), 1_000)
    const types = ask.kind ? AUDIT_KINDS[ask.kind] : AUDITED
    const page = (where: { for?: string; actor?: string }) =>
      this.journal.range({
        where: { types, ...where },
        order: 'desc',
        ...(ask.before !== undefined ? { before: ask.before } : {}),
        limit,
      })
    const pages = ask.user
      ? [await page({ for: ask.user }), await page({ actor: ask.user })]
      : [await page({})]
    const seen = new Set<number>()
    const newest = pages
      .flat()
      .filter((one) => !seen.has(one.seq) && seen.add(one.seq))
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit)
    const more = pages.some((one) => one.length === limit)
    const lines = audited(newest).reverse()
    return {
      lines: ask.kind === 'refused' ? lines.filter((one) => one.refused) : lines,
      older: more && newest.length > 0 ? newest.at(-1)!.seq : null,
    }
  }

  /** Every line of these kinds, oldest first, a page of the index at a time. */
  private async everyLine(types: readonly EventType[]): Promise<TadeEvent[]> {
    const lines: TadeEvent[] = []
    let after = 0
    for (;;) {
      const page = await this.journal.range({ where: { types }, order: 'asc', after, limit: 5_000 })
      lines.push(...page)
      if (page.length < 5_000) return lines
      after = page.at(-1)!.seq
    }
  }

  /** The journal's chain walked again and held to what its segments say: what an audit trusts. */
  verifyChain(): ReturnType<Journal['files']['verifyChain']> {
    return this.journal.files.verifyChain()
  }

  /**
   * Everything of `user`'s written out to `to` (design §6.3 *Export*): asked
   * by themselves or whoever may manage people (`by`). Every line for them or
   * by them, their folder and their tasks' files; `user_exported` says how
   * much, never where.
   */
  async exportUser(
    by: string,
    user: string,
    to: string,
  ): Promise<{ lines: number; files: number }> {
    if (by !== user && !this.team.may(by, 'manage'))
      throw new Error(`${by} may not export anybody else's`)
    if (!this.people.users.some((one) => one.id === user))
      throw new Error(`${user} does not use this server`)
    const lines: TadeEvent[] = []
    for (const where of [{ for: user }, { actor: user }] as const) {
      let after = 0
      for (;;) {
        const page = await this.journal.range({ where, order: 'asc', after, limit: 5_000 })
        lines.push(...page)
        if (page.length < 5_000) break
        after = page.at(-1)!.seq
      }
    }
    const seen = new Set<number>()
    const theirs = lines
      .filter((one) => !seen.has(one.seq) && seen.add(one.seq))
      .sort((a, b) => a.seq - b.seq)
    const done = await exportFiles(this.home, this.people, user, theirs, to)
    await this.append({ type: 'user_exported', actor: by, for: user, detail: done })
    return done
  }

  /**
   * Everything of `user`'s, for the desk's Export (`desk-records.ts`): written
   * out as `exportUser` writes it, into a folder of the server's own that is
   * read back whole and removed, so nothing of it stays here.
   */
  async exportBundle(
    by: string,
    user: string,
  ): Promise<{
    user: string
    lines: number
    files: number
    bundle: Record<string, { text: string } | { base64: string }>
  }> {
    const to = join(this.home, 'exports', randomBytes(8).toString('hex'))
    try {
      const done = await this.exportUser(by, user, to)
      return { user, ...done, bundle: await readBundle(to) }
    } finally {
      await rm(to, { recursive: true, force: true })
    }
  }

  /**
   * A user taken off, erased (design §6.3 *Erasure*, team mode only): their
   * words blanked in every segment of the journal and in every task's files,
   * their folder and devices gone, a new epoch begun so every copy of the
   * journal starts its streams again, and then their entry in people.yaml.
   * `user_erased` says what was rewritten — each segment's sha256 before and
   * after, and the chain — so the chain stays auditable. Never a setting.
   */
  erase(by: string, user: string): Promise<Record<string, unknown>> {
    return this.team.erase(by, user, async () => {
      const redacted = await this.journal.redact((event) => blankedFor(user, event))
      const files = await eraseFiles(this.home, user)
      // Nothing they said is found by a search once they are gone.
      await this.said?.forgetPerson(user)
      let devices = 0
      for (const device of this.link?.devicesOf(user) ?? []) {
        if (device.revoked) continue
        if (await this.link?.revoke(device.id)) devices++
      }
      this.identityNow = await bumpEpoch(this.home)
      return {
        blanked: redacted.segments.reduce((sum, one) => sum + one.edited, 0),
        segments: redacted.segments,
        ...(redacted.chain ? { chain: redacted.chain } : {}),
        messages: files.messages,
        torn: files.torn,
        tasks: files.tasks,
        folder: files.folder,
        devices,
        epoch: this.identityNow.epoch.id,
      }
    })
  }

  /**
   * The words of tasks finished `transcripts.keep_days` ago or more, deleted
   * (design §6.3 *Retention*), and `retention_swept` saying how many where
   * any went. Run at the start and twice a day after (`retentionEvery`).
   */
  async sweepRetention(now: number = Date.now()): Promise<{ tasks: number; files: number }> {
    const loaded = await loadConfig(join(this.home, 'config.yaml'))
    const keepDays = loaded.ok ? loaded.config.transcripts.keep_days : 90
    const done: TadeEvent[] = []
    let after = 0
    for (;;) {
      const page = await this.journal.range({
        where: { types: ['task_done'] },
        order: 'asc',
        after,
        limit: 5_000,
      })
      done.push(...page)
      if (page.length < 5_000) break
      after = page.at(-1)!.seq
    }
    const due = finishedBefore(done, now, keepDays)
    const swept = await sweepTranscripts(this.home, due)
    // Words let go of are not found by a search either.
    for (const task of due) await this.said?.forgetTask(task)
    if (swept.files > 0)
      await this.append({
        type: 'retention_swept',
        actor: 'system',
        detail: { ...swept, keep_days: keepDays },
      })
    return swept
  }

  /**
   * What one person finds in past conversations with these words, newest
   * first: their own with their orchestrator, and every task's in a project
   * they may read now (`said.ts`). Null where search is off, which the journal
   * said when it opened.
   */
  async findSaid(user: string, asked: SaidAsked): Promise<SaidHit[] | null> {
    if (this.said === null) return null
    return this.said.search(
      user,
      (project) => mayRead(this.people, this.identityNow.mode, user, project),
      asked,
    )
  }

  /**
   * Whether a person using the server now may read a task: a role that reads,
   * and the task theirs (`TaskFile.for`, absent the owner's) — the rule the
   * API reads a task by.
   */
  async mayRead(user: string, task: string): Promise<boolean> {
    if (!this.team.may(user, 'read')) return false
    const file = await readTaskFile(this.home, task)
    return file !== null && (file.for ?? this.owner) === user
  }

  /** `boxes.previews` as the server's `config.yaml` says now (`configNow`). */
  private previewsAt(): string {
    return this.configNow().previews
  }

  /**
   * What the server's `config.yaml` says now of what is asked on every request
   * — a preview's host, a browser's session: read again only when the file
   * changed, and a file that does not parse keeps what was read before. A
   * server with no config serves no previews and keeps the default login; one
   * it cannot read is said.
   */
  /**
   * A credential the config keeps at a setting path, the environment first (`findSecret`), or
   * null: what a sign-in provider reads its client id and secret by, at the moment it asks.
   */
  private async secretAt(path: string): Promise<string | null> {
    const loaded = await loadConfig(join(this.home, 'config.yaml'))
    if (!loaded.ok) return null
    const parts = path.split('.')
    const key = parts.pop() as string
    let settings: unknown = loaded.config
    for (const part of parts) settings = (settings as Record<string, unknown> | undefined)?.[part]
    const variables = Object.values(SLACK_TOKENS).find((one) => one.key === key)?.env ?? []
    const found = findSecret({
      settings: settings as Record<string, unknown> | undefined,
      key,
      env: process.env,
      variables: [...variables],
    })
    const value = found?.value.trim() ?? ''
    return value === '' ? null : value
  }

  private configNow(): { previews: string; passkeyHours: number } {
    const path = join(this.home, 'config.yaml')
    let mtime: number
    try {
      mtime = statSync(path).mtimeMs
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT')
        return { previews: '', passkeyHours: 12 }
      throw err
    }
    if (mtime !== this.configRead.mtime) {
      const read = parseConfig(readFileSync(path, 'utf8'), path)
      this.configRead = read.ok
        ? {
            mtime,
            previews: read.config.boxes.previews,
            passkeyHours: read.config.surfaces.web.passkey_hours,
          }
        : { ...this.configRead, mtime }
    }
    return this.configRead
  }

  /**
   * Every key the server holds, for what it shows to be cleaned of exactly:
   * each credential its `config.yaml` keeps and every variable of its
   * environment named like one (`heldIn`) — the list its reporter scrubs
   * what it sends with (`heldBy`, the CLI's `telemetry.ts`), as Away cleans
   * with the keys its Tade knows (`knownHere`). The file is read again only
   * when it changed, and a key once held stays on the list — a key taken out
   * of the file was a key, and may still be in what was said — while a file
   * that cannot be read keeps the last answer.
   */
  knownKeys(): readonly string[] {
    const path = join(this.home, 'config.yaml')
    let mtime = -1
    try {
      mtime = statSync(path).mtimeMs
    } catch (err) {
      // No config is the environment's keys alone, and every one held before.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    if (this.keysRead !== null && this.keysRead.mtime === mtime) return this.keysRead.keys
    const read = mtime === -1 ? null : parseDocument(readFileSync(path, 'utf8'))
    // A config mid-write is not a reason to show a key: the last answer, and asked again next time.
    if (read !== null && read.errors.length > 0)
      return this.keysRead?.keys ?? heldIn(null, process.env)
    const now = heldIn(read?.toJS() ?? null, process.env)
    this.keysRead = { mtime, keys: [...new Set([...(this.keysRead?.keys ?? []), ...now])] }
    return this.keysRead.keys
  }

  /** Where a task's recording plays: its task's page on the desk, at the recording. */
  recordingOnDesk(task: string, id: string): string {
    return `${taskOnDesk(this.link?.originNow ?? '', task)}#recording-${id}`
  }

  /** The one user who owns it. */
  get owner(): string {
    return this.people.users.find((one) => one.role === 'owner')!.id
  }

  /**
   * Open the server's home and hold it. Refused while another process holds
   * it (`HomeBusyError`), and everything it opened is let go of again where
   * any step fails.
   */
  static async open(opts: ServerOptions): Promise<Server> {
    const unnarrowed = await makeHome(opts.home)
    const lock = await lockHome(opts.home)
    const opened: Array<() => Promise<unknown>> = [() => lock.release()]
    try {
      const clock = opts.clock ?? Date.now
      const { file: identity, made } = await ensureServerFile(opts.home, clock())
      const people = await ensurePeople(opts.home)
      const said: string[] = []
      if (unnarrowed) said.push(unnarrowed)
      let index: JournalIndex
      if (opts.makeIndex) index = opts.makeIndex()
      else {
        const name = opts.index ?? DEFAULT_INDEX
        try {
          index = openIndex(name, { path: indexPath(opts.home) })
        } catch (cause) {
          // Derived and always safe to delete: one that will not open is built again.
          for (const end of ['', '-wal', '-shm'])
            await rm(`${indexPath(opts.home)}${end}`, { force: true })
          index = openIndex(name, { path: indexPath(opts.home) })
          said.push(
            `the journal's index would not open (${cause instanceof Error ? cause.message : String(cause)}), so it was built again`,
          )
        }
      }
      opened.unshift(() => index.close())
      const feeds = new HeldFeeds({ root: machinesDir(opts.home), index, clock })
      opened.unshift(() => feeds.close())
      await feeds.openAll()
      const trouble = opts.trouble ?? ((message: string) => process.stderr.write(`${message}\n`))
      const journal = await Journal.open({
        dir: journalDir(opts.home),
        trouble,
        index,
        held: (origin) => feeds.filesOf(origin),
        clock,
        ...opts.journal,
      })
      opened.unshift(() => journal.close())
      feeds.heardBy(journal)
      const server = new Server({
        home: opts.home,
        identity,
        people,
        journal,
        feeds,
        index,
        lock,
        trouble,
        report: opts.report ?? noReporter(),
        ...(opts.selfUpdate ? { selfUpdate: opts.selfUpdate } : {}),
        ...(opts.links ? { links: opts.links } : {}),
      })
      for (const message of said)
        await journal.append({ type: 'warning', actor: 'system', detail: { message } })
      await journal.append({
        type: 'tade_opened',
        actor: 'system',
        detail: {
          server: identity.id,
          epoch: identity.epoch.id,
          new: made,
          mode: identity.mode,
          pid: process.pid,
          version: opts.version ?? null,
          index: index.name,
          segments: journal.segments.length,
          nodes: (await feeds.list()).length,
          users: people.users.length,
        },
      })
      server.conversations.remember(
        await journal.range({ where: { types: CONVERSATION_TYPES }, order: 'desc', limit: 5_000 }),
      )
      // Which turns were open when it last stopped: the newest line of each, oldest first.
      server.turns.remember(
        (
          await journal.range({ where: { types: [TURN_TYPE] }, order: 'desc', limit: 1_000 })
        ).reverse(),
      )
      // What was said on Slack and the rest, and which threads are tasks', oldest first.
      server.surfaces.remember(
        (
          await journal.range({ where: { types: SURFACE_TYPES }, order: 'desc', limit: 5_000 })
        ).reverse(),
      )
      // Every person's channels and what each is bound to on a platform (`bound.ts`): told, so read whole.
      // Where runs and findings landed is only the newest's business, so those are read as the rest are.
      server.surfaces.remember(
        await journal.read({ types: BOUND_LINES.filter((one) => !LANDING_LINES.includes(one)) }),
      )
      server.surfaces.remember(
        (
          await journal.range({ where: { types: LANDING_LINES }, order: 'desc', limit: 5_000 })
        ).reverse(),
      )
      // Which proposals kept on the desk have a question open in the owner's Inbox.
      server.surfaces.remember(
        (
          await journal.range({ where: { types: INBOX_TYPES }, order: 'desc', limit: 2_000 })
        ).reverse(),
      )
      // Which threads a turn left drawn working, if it stopped mid-turn: idle once it is over.
      server.surfaces.remember(
        (
          await journal.range({ where: { types: TURN_SURFACE_TYPES }, order: 'desc', limit: 1_000 })
        ).reverse(),
      )
      server.surfaces.start()
      opened.unshift(() => server.surfaces.close())
      server.said = await openSaid(server, opts, (one) => journal.follow(one), trouble)
      opened.unshift(async () => server.said?.close())
      if (opts.link) await server.listenForDevices(opts.link, clock)
      if (opts.socket !== false) {
        server.listener = await listen(socketPath(opts.home), {
          // The server's identity as it is now, not as it opened: an erasure begins a new epoch.
          hello: async () => ({
            server: server.identity.id,
            epoch: server.identity.epoch,
            seq: journal.seq,
            pid: process.pid,
          }),
          append: async (event) => {
            const written = await server.append(event)
            return { seq: written.seq }
          },
          take: async (given) => ({ taken: await server.take(given) }),
          link: async (ask) => server.linkIdentity(ask.user ?? server.owner, ask.identity),
          // Who uses the server, as its owner asks on its machine (`tade server people`, `mode`).
          people: (ask) => peopleAsk(server, ask),
          govern: (ask) => governAsk(server, ask),
          queue: (ask) => server.changeQueued(server.owner, ask),
          park: (ask) => server.parkAsked(server.owner, ask),
          joinToken: async () => {
            const link = server.link
            if (link === null)
              throw new Error('this server takes no devices (--no-listen), so no node can join it')
            return link.mintJoinToken()
          },
          nodes: async () => ({ nodes: server.nodes.nodes() }),
          drain: async (node, draining) => {
            await server.nodes.drain(node, draining)
            return { node, draining }
          },
          intakeApprove: async (ask) => server.actOnIntake('approve', ask),
          intakeRefuse: async (ask) => server.actOnIntake('refuse', ask),
          intakeRetry: async (ask) => server.actOnIntake('retry', ask),
          ownerLink: async () => {
            if (server.desk === null)
              throw new Error(
                'this server takes no devices (--no-listen), so it serves no desk to make a passkey at',
              )
            return server.desk.ownerLink()
          },
          enrol: async (ask) => {
            const link = server.link
            if (link === null)
              throw new Error(
                'this server takes no devices (--no-listen), so no node can link to it',
              )
            const device = await link.enrol(server.owner, ask)
            // The origin its proofs are checked against, which behind Caddy is the public name and
            // not the loopback address the node dials: a node that signed for the address it
            // dialled was refused every session (`bad_signature`).
            return {
              device: device.id,
              user: device.user,
              // What it is called here, which is not what it asked where a node has that name already.
              label: device.label,
              port: server.port,
              origin: link.originNow,
            }
          },
        })
      }
      server.compactLater()
      server.sweepLater()
      server.environmentsLater()
      return server
    } catch (cause) {
      // What would not let go is said beside why it was being let go of, never instead.
      const left: unknown[] = []
      for (const close of opened) await close().catch((also: unknown) => left.push(also))
      if (left.length === 0) throw cause
      throw new AggregateError(
        [cause, ...left],
        `${words(cause)}; and letting go of what was opened failed too: ${left.map(words).join('; ')}`,
      )
    }
  }

  /** The local Tades linked here as places (`hub.ts`); null before devices are listened for. */
  get hubNow(): Hub | null {
    return this.hub
  }

  /**
   * Which of one person's own linked local Tades say they carry every one of
   * `needs`, by name, as each last said: the laptops a refusal for want of a
   * node can point at, since work there is started by that Tade (`needs.ts`).
   */
  laptopsWith(user: string, needs: readonly string[]): string[] {
    const laptops = this.hub?.machinesOf(user, this.link?.devicesOf(user) ?? []) ?? []
    return laptops
      .filter((one) => needs.every((label) => one.labels.includes(label)))
      .map((one) => one.name)
  }

  /**
   * What every machine one person may see is labelled with (`tade/1`'s
   * `machines`): this server's own machine, worked out where it runs
   * (`machine-labels.ts`); its nodes, as each last reported, for whoever may
   * start work here — the same rule as Boxes & nodes; and their own linked
   * local Tades, as each last said.
   */
  async machinesFor(user: string): Promise<readonly MachineSaid[] | string> {
    if (!this.team.may(user, 'read')) return 'you do not use this server now'
    const own = await this.ownLabels.now()
    const out: MachineSaid[] = [
      {
        name: serverNameOf(this.link?.originNow ?? null),
        kind: 'server',
        labels: own.labels,
        live: true,
        asOf: null,
      },
    ]
    if (this.team.may(user, 'start') || this.team.may(user, 'manage'))
      for (const node of this.nodes.labelled())
        out.push({
          name: node.name,
          kind: 'node',
          labels: [...node.labels],
          live: node.linked,
          asOf: node.heardAt,
        })
    out.push(...(this.hub?.machinesOf(user, this.link?.devicesOf(user) ?? []) ?? []))
    return out
  }

  /**
   * One person's rail (the `hub` source, `hub.ts`): this server, then each of
   * their own linked local Tades that offered itself, drawn from its last
   * report. Null before devices are listened for.
   */
  placesFor(user: string): PlaceSource | null {
    const hub = this.hub
    if (hub === null) return null
    return hub.placesFor(user, {
      here: () => ({ name: serverNameOf(this.link?.originNow ?? null), inbox: null }),
      known: () => this.link?.devicesOf(user) ?? [],
    })
  }

  /**
   * Serve `tade/1` and the desk: devices, sessions, streams, says, acts and
   * terminals over the journal (`link.ts`), the desk's passkey routes beside
   * them (`desk.ts`).
   */
  private async listenForDevices(opts: LinkOptions, clock: () => number): Promise<void> {
    const port = opts.port ?? LINK_PORT
    const host = opts.host ?? '127.0.0.1'
    const tell = (message: string) =>
      void this.journal
        .append({ type: 'warning', actor: 'system', detail: { message } })
        .catch((cause: unknown) =>
          this.trouble(`${message} (and the journal would not take it: ${words(cause)})`),
        )
    // The local Tades linked here that offer themselves as places (R2), each one's last word kept.
    const hub = await Hub.open({ home: this.home, clock, tell })
    this.hub = hub
    const acts = await ServerActs.open({
      home: this.home,
      epoch: () => this.identity.epoch.id,
      append: (input) => this.append(input),
      tell,
      clock,
      refuses: (user, task) => actRefusal(this.people, this.identityNow.mode, user, task),
      owner: (user) => this.people.users.some((one) => one.id === user && one.role === 'owner'),
      // A document of a project restricted to others is not read for this user (`grants.ts`).
      sees: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
      places: (user) => this.placesFor(user),
      // The server's own door for a tool server's browser sign-in, the one the
      // desk's Setup row presses (`mcp-oauth.ts`): begun for the asking user,
      // and refused in words while the server has no public name a callback
      // can come back to. The same door a held Tade's Away Tool servers page
      // begins through (`server-tade.ts`).
      signIn: signInDoor(this.home, () => this.link?.originNow ?? null),
    })
    this.acts = acts
    const writeNote = (input: EventInput) =>
      void this.journal
        .append(input)
        .catch((cause: unknown) =>
          this.trouble(`the journal would not take a ${input.type} line: ${words(cause)}`),
        )
    const note = (
      type: 'web_paired' | 'web_revoked' | 'web_denied' | 'web_proved',
      detail: Record<string, unknown>,
    ) => writeNote({ type, actor: 'system', for: this.owner, detail })
    // Its agents' lanes as cleaned rows to any device (`shells.ts`): drawn here off their nodes'
    // bytes, each act kept in the one receipts every act is, and asked of `people.yaml` each time.
    // Devices filter agent rows out of their Terminals lists and counts.
    const lanes = opts.lanes
    const shells = new ServerShells({
      boxes: () =>
        lanes === undefined ? this.nodes.boxLanes() : (lanes.boxes?.() ?? Promise.resolve([])),
      open: (lane, mode, bytes, ended) => (lanes ?? this.nodes).open(lane, mode, bytes, ended),
      sees: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
      refuses: (user, task) => actRefusal(this.people, this.identityNow.mode, user, task),
      known: () => this.knownKeys(),
      append: (input) => this.append(input),
      receipts: acts.kept,
      now: clock,
      trouble: tell,
    })
    this.shells = shells
    const backend = new ServerBackend({
      home: this.home,
      epoch: () => this.identity.epoch.id,
      follow: (one) => {
        const follower = this.journal.follow({
          after: one.after,
          where: one.where,
          deliver: one.deliver,
          caught: one.caught,
        })
        return { close: () => follower.close() }
      },
      newest: ({ after, before, where, limit }) =>
        this.journal.range({
          where,
          order: 'desc',
          after,
          ...(before === undefined ? {} : { before }),
          limit,
        }),
      conversations: this.conversations,
      // A task's lines and its conversations only to whoever may see its project now.
      sees: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
      turns: this.turns,
      looks: this.looks,
      glances: this.glances,
      pushes: this.pushes,
      acts,
      ...(opts.lanes ? { lanes: opts.lanes } : {}),
      nodes: this.nodes,
      shells,
      hub,
      // The person's devices, as this server's own list has them, and which have a socket now.
      devicesOf: (user) => this.link?.devicesOf(user) ?? [],
      connected: () => this.link?.connected() ?? [],
      // A laptop's own Share sheet picks somebody here through the very door the desk does.
      picks: (place, ask) => this.shareDoor.placePicks(place, ask),
      machines: (user) => this.machinesFor(user),
      lent: this.lent,
      // A node's journal, given over tade/1: held as its feed, as the local socket hands one in.
      take: (given) => this.take(given),
      noted: (what) => {
        if (what.type === 'terminal') {
          const task = what.lane.endsWith('/agent') ? what.lane.slice(0, -'/agent'.length) : null
          writeNote({
            type: 'web_did',
            actor: what.user,
            for: what.user,
            task,
            lane: what.lane,
            detail: {
              device: what.device,
              tool: `shell ${what.act}`,
              about: what.lane,
              ...(what.keys === undefined ? {} : { keys: what.keys }),
              state: what.act === 'open' ? 'opened' : what.act === 'take' ? 'taken' : 'typed',
              why: 'done',
            },
          })
          return
        }
        // A device revoked is no place on anybody's rail, here or on disk.
        if (what.type === 'revoked' && what.device !== null) hub.forget(what.device)
        note(
          what.type === 'linked'
            ? 'web_paired'
            : what.type === 'revoked'
              ? 'web_revoked'
              : 'web_denied',
          {
            device: what.device,
            code: 'link',
            ...(what.why ? { why: what.why } : {}),
          },
        )
      },
    })
    // Ten tries a minute from one address (its /64 for IPv6), as pairing at the away view is held:
    // asking for a code and the desk's challenge and approve — refused ones counted, so a guesser
    // who keeps on stays shut out. Behind Caddy the address is the one the PROXY header on its own
    // socket gives (`public`); through a tunnel to loopback, every request is from one address.
    const tries = new Window(10, 60_000)
    // Polls apart from those, with a device's unguessable code: a minute holds five seconds' polls
    // from twelve devices at once (`POLL_INTERVAL_S`), and only an admitted poll counts, so one
    // that waited what Retry-After said gets in, while a loop is held to a poll a second.
    const polls = new Window(60, 60_000)
    // The doorbells (design §8.6) — Sentry's issues, and GitHub's, Slack's and
    // Linear's deliveries: the away view's own door (`HookDoor`), so one delivery is checked, answered and rung exactly as it
    // is there — one door for every source, never a second copy of the checks —
    // and only ever wakes a watch of the Tade that holds them, which reads the
    // source itself. A source nobody holds a secret for is a path nobody built.
    const hookDoor = new HookDoor({
      hooks: {
        secret: (source) => this.hooks?.secret(source) ?? null,
        match: (address) => this.hooks?.match(address) ?? Promise.resolve([]),
        wake: (schedules, item) => this.hooks?.wake(schedules, item),
        // Notion's verification token, delivered before any secret is held:
        // kept in memory for the owner's Setup page, never written anywhere.
        offered: (source, token) => {
          this.offeredSecrets.set(source, { token, at: clock() })
        },
      },
      now: clock,
      tell: (told) =>
        void this.journal
          .append({ ...told, actor: 'system', for: this.owner } as EventInput)
          .catch((cause: unknown) =>
            this.trouble(`the journal would not take a ${told.type} line: ${words(cause)}`),
          ),
      answer: (res, refusal) => {
        res.writeHead(refusal.status, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          ...(refusal.after === undefined ? {} : { 'retry-after': String(refusal.after) }),
        })
        res.end(JSON.stringify(refusalBody(refusal)))
      },
      json: (res, body) => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify(body))
      },
      // A Slack message over HTTP, once the door verified it: the surfaces
      // read it as they would off a socket (`Surfaces.delivered`).
      delivered: (source, raw) => this.surfaces.delivered(source, raw.toString('utf8')),
    })
    // Shares (roam P6's server half): a linked laptop's links opened at this
    // server's address, and one handed to a person here by picking them.
    const shares = new ShareDoor({
      hub: () => this.hub,
      picks: new SharePicks({ home: this.home, clock, warn: tell }),
      signedIn: (req) => {
        const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(req.headers.authorization ?? '')?.[1]
        const user = token ? (this.link?.sessionOf(token)?.device.user ?? null) : null
        return user !== null && this.team.user(user) !== null ? user : null
      },
      devicesOf: (user) => this.link?.devicesOf(user) ?? [],
      people: () => this.team.active(),
      origin: () => this.link?.originNow ?? '',
      clock,
    })
    this.shareDoor = shares
    // The API and the MCP server (design §6.1, §14.2): a device's session acts
    // as its person, through the very verbs, conversations and reads the desk uses.
    const api = new Api({
      sessionOf: (token) => this.link?.sessionOf(token) ?? null,
      act: (asker, verb, body) => acts.act(asker, verb, body),
      projectRev: (user, project) => acts.projectRev(user, project),
      say: (conversation, text, from) => this.conversations.say(conversation, text, from),
      taskFile: (task) => readTaskFile(this.home, task),
      steerRefused: (user, task) =>
        steerRefusal(this.people, this.identityNow.mode, this.owner, user, task),
      made: async (key, by) => {
        const made = await this.journal.range({
          where: { types: ['task_created'] },
          order: 'desc',
          limit: 5_000,
        })
        return made.find((one) => one.detail.asked === key && one.detail.by === by)?.task ?? null
      },
      reviewOf: (task) => this.reviews?.(task) ?? Promise.resolve(null),
      origins: () => [...(this.link ? [this.link.originNow] : []), ...(opts.origins ?? [])],
      may: (user, act) => this.team.may(user, act),
      owner: () => this.owner,
    })
    this.api = api
    let desk: Desk | null = null
    const link = await LinkServer.open({
      backend,
      ...(opts.origin ? { origin: opts.origin } : {}),
      ...(opts.origins ? { origins: opts.origins } : {}),
      peerOf,
      admit: (address, door) => {
        const key = pairKeyOf(address)
        const now = clock()
        if (door === 'poll') {
          if (polls.over(key, now)) return { after: polls.after(key, now) }
          polls.add(key, now)
          return true
        }
        return tries.add(key, now) <= 10 ? true : { after: tries.after(key, now) }
      },
      route: async (req, res, url) => {
        const source = hookSourceOf(req.method, url.pathname)
        if (source !== null) {
          // The ingress of everything a doorbell wakes, timed — and, where the
          // sender began a trace and said so, gone on with as part of it. The
          // headers are anybody's, so `carriedOf` reads them or takes none.
          const carried = carriedOf(req.headers)
          const span = this.report.doing({
            name: `POST /hooks/${source}`,
            op: 'http.server',
            attributes: { 'http.request.method': 'POST', 'app.hook.source': source },
            ...(carried ? { from: carried } : {}),
          })
          try {
            await hookDoor.ring(source, req, res)
            span.about({ 'http.response.status_code': res.statusCode })
          } catch (cause) {
            span.wrong(cause)
            throw cause
          } finally {
            span.end()
          }
          return true
        }
        // What a task's box showed — its previews and recordings — for the desk's task page.
        if (
          await shownRoute(req, res, url, {
            userOf: (asked) => {
              const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(
                asked.headers.authorization ?? '',
              )?.[1]
              const user = token ? (this.link?.sessionOf(token)?.device.user ?? null) : null
              return user !== null && this.team.may(user, 'read') ? user : null
            },
            mayRead: (user, task) => this.mayRead(user, task),
            previews: this.previews,
            recordings: this.recordings,
          })
        )
          return true
        if (await shares.route(req, res, url)) return true
        if (await api.route(req, res, url)) return true
        // Away, where a user's Tade serves it here (`holdAway`): its page at
        // `/`, its files and its own `/api/…`, for whoever the session is.
        const away = awayAt(url.pathname) ? this.awayFor(req, url.pathname) : null
        if (away !== null) {
          await answerAway(
            away,
            req,
            res,
            awayListener(req),
            opts.awayTimeoutMs ?? AWAY_ANSWER_MS,
            tell,
          )
          return true
        }
        return desk ? desk.route(req, res, url) : false
      },
      // A preview's host is its own origin, taken before any route of the desk's or the protocol's.
      aside: this.previews,
      // A browser holds a session only inside its passkey login (`Desk.loginUntil`); until the
      // desk is up, none — every other device's key alone decides.
      loginUntil: (device) =>
        desk ? desk.loginUntil(device) : device.kind === 'browser' ? 0 : null,
      clock,
    })
    this.link = link
    this.port = await link.listen(port, host)
    if (opts.public !== undefined) {
      const up = await listenProxied(link.another(), opts.public, tell, {
        who: 'the server',
        fix: 'the install makes it with --caddy',
      })
      if (typeof up === 'string') {
        await link.close()
        throw new Error(up)
      }
    }
    this.localNodeAsk = () =>
      localNode(
        opts.setup?.nodeHome ?? null,
        (device) => this.nodes.of(device),
        (device) => link.refusedAt(device),
        clock,
      )
    desk = await Desk.open({
      home: this.home,
      origin: link.originNow,
      link: () => link,
      clock,
      // Away at this address, while a Tade serves it: its sign-in is the desk's `/pair`.
      away: () => this.aways.size > 0,
      // The person's rail: this server, then their own linked local Tades (R2).
      places: (user) => this.placesFor(user),
      // A browser's passkey login lasts the server's `passkey_hours`, read as the file says now.
      passkeyMs: () => passkeyHoursOf(this.configNow().passkeyHours) * 3_600_000,
      setup: {
        nodeHome: opts.setup?.nodeHome ?? null,
        // Signing in to a subscription, in a box on this machine's node while it is linked.
        signIns: opts.setup?.signIns ?? new SignIns({ node: () => this.localNodeAsk(), clock }),
        // What the owner's orchestrator runs on, or why nothing: said in the models step.
        orchestrator: () => this.lending.said(),
        // Setup's first step: nothing runs here until a node links, and why this machine's has not.
        nodes: async () => {
          const linked = this.nodes.linked.length
          if (linked > 0) return { linked, why: null }
          const here = await this.localNodeAsk()
          return { linked, why: typeof here === 'string' ? here : null }
        },
        // Where a Cloudflare tunnel delivers to: this listener, on loopback.
        serves: `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${this.port}`,
        ...(opts.setup?.forge ? { forge: opts.setup.forge } : {}),
        ...(opts.setup?.fetch ? { fetch: opts.setup.fetch } : {}),
        ...(opts.setup?.slackApi ? { slackApi: opts.setup.slackApi } : {}),
        mode: () => this.identity.mode,
        append: (input) => this.append(input),
        // Who pressed Add to Slack, linked to whoever Slack says allowed it.
        link: (user, identity, actor) => this.team.link(user, identity, actor),
        offered: (source) => {
          const kept = this.offeredSecrets.get(source)
          return kept && clock() - kept.at < OFFERED_FOR_MS ? kept.token : null
        },
        slackPressed: () => this.slackPressed(),
        // Each project's environment, its proposals and the owner's Apply (design §14.2).
        environments: this.environments,
        projects: () => Object.keys(this.projectsHeld()),
        // An agent put to work on a project's environment, by the owner's own Tade.
        setupAgent: (project) => {
          if (!this.environmentSetup)
            throw new Error('your Tade on the server is not running to put an agent to work')
          return this.environmentSetup(project)
        },
        // A project opened on this server, by the owner's own Tade.
        projectOpener: () => this.openProject,
      },
      // Whose a passkey may be, and who uses the server: its people pages (design §7.1).
      team: this.team,
      people: () => this.users,
      // The server's own settings, where its user's Tade runs: the window's rows and one write.
      settings: (user) => this.settingsHeld.get(user) ?? null,
      // Settings › Updates: the server updating itself and starting again (`self-update.ts`).
      updates: this.selfUpdate,
      // A row's history: the `config_changed` lines of the journal that user's Tade reads (`journalFor`).
      settingLines: (user) =>
        this.journal.read({
          types: ['config_changed'],
          ...(user === this.owner ? {} : { for: user }),
        }),
      // Each user's own Tade: open while it holds their settings, and started again by its holder.
      tades: {
        running: (user) => this.settingsHeld.has(user),
        restarts: () => this.tadesAgain,
      },
      // Intake (`desk-intake.ts`): the Tade holding it, whose acts the socket's go through too,
      // and each answer written down as whoever pressed it.
      intake: {
        held: () => this.intake,
        owner: () => this.owner,
        answered: (one) => this.intakeAnswered(one),
      },
      // Grants' who-and-when: every `grant_changed` line, folded into each row.
      grantLines: () => this.everyLine(['grant_changed']),
      // Records (`desk-records.ts`): the audit a page at a time, its chain, Keeping's last
      // sweep, and export and erasure as whoever pressed.
      records: {
        page: (ask) => this.auditPage(ask),
        verify: () => this.verifyChain(),
        swept: async () => {
          const [last] = await this.journal.range({
            where: { types: ['retention_swept'] },
            order: 'desc',
            limit: 1,
          })
          return last ? { at: last.ts, detail: last.detail } : null
        },
        exportUser: (by, user) => this.exportBundle(by, user),
        erase: (by, user) => this.erase(by, user),
      },
      // Grants (`desk-grants.ts`): the projects the owner's Tade has, beside any a grant names.
      projects: () => Object.keys(this.projectsHeld()),
      // What somebody nobody linked asked, put to the owner here as well as in their DM.
      proposals: {
        waiting: (user) => this.surfaces.waiting(user),
        answer: (user, id, yes) => this.surfaces.answer(user, id, yes),
      },
      // The history: every task the journal says is finished, newest first.
      finished: (limit) =>
        this.journal.range({ where: { types: ['task_done'] }, order: 'desc', limit }),
      sees: (user, project) => mayRead(this.people, this.identityNow.mode, user, project),
      // Past conversations, as one person may see them (`said.ts`).
      findSaid: (user, asked) => this.findSaid(user, asked),
      // The Inbox's Node lost: each lost node's boxes and where they went.
      lost: () => this.nodes.lost(),
      // Boxes & nodes: the fleet as it stands, Drain as whoever pressed, and each project's environment.
      fleet: {
        now: () => this.nodes.fleetNow(),
        drain: (node, draining, by) => this.nodes.drain(node, draining, by),
      },
      environment: (project) => this.environments.stateOf(project),
      rebuild: (project, by) => this.environments.again(project, by),
      // The link page's button, the sign-in it starts and the service's return (`connect.ts`).
      connect: this.connect,
      // A tool server's sign-in finished at its own door: whatever its button carried, carried on.
      mcpFinished: (user, server) =>
        void this.connect
          .credentialKept(user, mcpProviderName(server))
          .catch((cause: unknown) =>
            this.trouble(
              `what waited on ${user}’s sign-in to ${server} did not carry on: ${words(cause)}`,
            ),
          ),
      noted: (what) => note(what.type, what.detail),
    })
    this.desk = desk
  }

  /**
   * A user's own Tade answers the doorbells (`/hooks/<source>`): the secrets,
   * which of its watches a delivery is for, and waking them. Returns the way to
   * let go. One holder at a time — the owner's, in personal mode — so a
   * delivery wakes one Tade's watches and never two.
   */
  holdHooks(hooks: WebHooks): () => void {
    this.hooks = hooks
    return () => {
      if (this.hooks === hooks) this.hooks = null
    }
  }

  /**
   * A user's own Tade approves, refuses or retries a request from outside,
   * asked over the local socket (`tade server intake approve|refuse|retry`):
   * only the server's own Unix user reaches it, and no device does
   * (`LOCAL_ONLY_ACTS`). Returns the way to let go.
   */
  holdIntake(acts: HeldIntake): () => void {
    this.intake = acts
    return () => {
      if (this.intake === acts) this.intake = null
    }
  }

  /**
   * One person's act on a request from outside, through the Tade that holds
   * intake, and `intake_answered` written as `by` once it is done — over the
   * socket, the owner; a server with none says so.
   */
  async actOnIntake<Act extends 'approve' | 'refuse' | 'retry'>(
    act: Act,
    ask: Parameters<HeldIntake[Act]>[0],
    by: string = this.owner,
  ): Promise<Record<string, unknown>> {
    const held = this.intake
    if (held === null)
      throw new Error('no Tade is holding this server’s intake yet: try again in a moment')
    const done = await (held[act] as (one: typeof ask) => Promise<Record<string, unknown>>)(ask)
    const started = act === 'approve' && (ask as { start?: boolean }).start === true
    await this.intakeAnswered({
      by,
      act: started ? 'start' : act,
      item: ask.item,
      tasks: Array.isArray(done.tasks) ? done.tasks.map(String) : [],
    })
    return done
  }

  /**
   * Who answered a request from outside, written down once the act is done:
   * the held Tade's own lines say what became of the work, never who pressed
   * (`intake_answered`). The reason a refusal gave is the person's words, and
   * is not in it.
   */
  async intakeAnswered(one: {
    by: string
    act: 'approve' | 'start' | 'refuse' | 'retry'
    item: string
    tasks: readonly string[]
  }): Promise<void> {
    await this.append({
      type: 'intake_answered',
      actor: one.by,
      detail: { act: one.act, item: one.item, tasks: [...one.tasks] },
    })
  }

  /**
   * A user's own Tade reads a task's pull request off the forge it holds, for
   * the surfaces to link where the task was asked for (Slack's plan, Linear's
   * session, design §8.2). Answers the way to let go.
   */
  holdReviews(reviewOf: (task: string) => Promise<Review | null>): () => void {
    this.reviews = reviewOf
    return () => {
      if (this.reviews === reviewOf) this.reviews = null
    }
  }

  /**
   * A user's own Tade answers the API and the MCP server (`api.ts`), and the
   * platform's command, how its tasks stand and which projects it has.
   * Answers the way to let go.
   */
  holdTasks(user: string, tasks: HeldTasks): () => void {
    this.tasksHeld.set(user, tasks)
    const unheld = this.api?.hold(user, tasks) ?? (() => {})
    return () => {
      if (this.tasksHeld.get(user) === tasks) this.tasksHeld.delete(user)
      unheld()
    }
  }

  /**
   * The owner's Tade says which projects there are and where each one's
   * repository is, which the environments are built from. Answers the way to
   * let go.
   */
  /**
   * The owner's own Tade puts an agent to work out a project's environment
   * when the desk's Setup asks (`environmentSetupStart`). Answers the way to
   * let go; none held is a Setup that says so.
   */
  holdEnvironmentSetup(start: (project: string) => Promise<string>): () => void {
    this.environmentSetup = start
    return () => {
      if (this.environmentSetup === start) this.environmentSetup = null
    }
  }

  /**
   * The owner's own Tade opens a project when the desk's Setup asks
   * (`Projects.openAt`). Answers the way to let go; none held is a Setup that says so.
   */
  holdProjectOpener(open: OpenProject): () => void {
    this.openProject = open
    return () => {
      if (this.openProject === open) this.openProject = null
    }
  }

  private openProject: OpenProject | null = null

  private environmentSetup: ((project: string) => Promise<string>) | null = null

  /**
   * Whatever opens each user's own Tade (`ServerTades`) starts one again when
   * the desk's People or You asks. Answers the way to let go.
   */
  holdTades(again: (user: string) => Promise<void>): () => void {
    this.tadesAgain = again
    return () => {
      if (this.tadesAgain === again) this.tadesAgain = null
    }
  }

  private tadesAgain: ((user: string) => Promise<void>) | null = null

  holdProjects(projects: () => Readonly<Record<string, { root?: string }>>): () => void {
    this.projectsHeld = projects
    return () => {
      if (this.projectsHeld === projects) this.projectsHeld = () => ({})
    }
  }

  /**
   * Every line of these types in the server's journal and in each node's it
   * holds as a feed, oldest first in each: what a fold over a node's own
   * lines (`environment_built`) reads.
   */
  private async readEverywhere(types: readonly TadeEvent['type'][]): Promise<TadeEvent[]> {
    const origins: Array<string | undefined> = [
      undefined,
      ...(await this.feeds.list()).map((one) => one.node),
    ]
    const out: TadeEvent[] = []
    for (const origin of origins) {
      let after: number | undefined
      for (;;) {
        const page = await this.journal.range({
          where: { types, ...(origin ? { origin } : {}) },
          order: 'asc',
          limit: 5_000,
          ...(after !== undefined ? { after } : {}),
        })
        out.push(...page)
        if (page.length < 5_000) break
        after = page.at(-1)?.seq
      }
    }
    return out
  }

  /**
   * A user's own Tade answers the desk's Settings (`settings.ts`): its own
   * page's rows, and the one write they go through. Answers the way to let go.
   */
  holdSettings(user: string, settings: HeldSettings): () => void {
    this.settingsHeld.set(user, settings)
    return () => {
      if (this.settingsHeld.get(user) === settings) this.settingsHeld.delete(user)
    }
  }

  /**
   * A user's own Tade says what it runs in the server's own process — its
   * terminals, an agent not in a box — which a restart would end
   * (`self-update.ts`). Answers the way to let go.
   */
  holdInterrupts(user: string, what: () => Interrupted[]): () => void {
    this.interruptsHeld.set(user, what)
    return () => {
      if (this.interruptsHeld.get(user) === what) this.interruptsHeld.delete(user)
    }
  }

  /**
   * What a restart of the server would interrupt now: every orchestrator's
   * turn in flight, every tool a boxed agent waits on here, and what each
   * user's Tade runs in this process. Agents in boxes are on the nodes, and
   * keep working.
   */
  interrupts(): Interrupted[] {
    const out: Interrupted[] = []
    for (const conversation of this.turns.busy()) {
      const user = conversation.slice('orchestrator:'.length)
      out.push({ kind: 'turn', what: `${this.called(user)}’s Tade, mid-answer` })
    }
    for (const call of this.nodes.calling())
      out.push({ kind: 'call', what: `${call.task}’s ${call.tool}, which its agent waits on` })
    for (const [user, what] of this.interruptsHeld) {
      try {
        out.push(...what())
      } catch (cause) {
        out.push({
          kind: 'agent',
          what: `whatever ${this.called(user)}’s Tade runs here (${words(cause)})`,
        })
      }
    }
    return out
  }

  /** What a person is called, as Records calls them. */
  private called(user: string): string {
    const person = this.people.users.find((one) => one.id === user)
    return person?.name ?? (person?.role === 'owner' ? 'the owner' : user)
  }

  /** Words said in a person's conversation with their Tade, by the server; everybody's where nobody is named. */
  private async tellPeople(text: string, to?: string): Promise<void> {
    const users = to === undefined ? this.users.users.map((one) => one.id) : [to]
    for (const user of users)
      await this.conversations
        .reply(`orchestrator:${user}` as ConversationId, text, {
          author: 'system',
          for: user,
          surface: 'server',
        })
        .catch((cause: unknown) =>
          this.trouble(`what the server said to ${user} was not written down: ${words(cause)}`),
        )
  }

  /** What `selfUpdateOf` reaches of a server: the parts of it a self-update speaks through. */
  selfUpdateParts() {
    return {
      append: (input: EventInput) => this.append(input),
      lastLine: async () =>
        (
          await this.journal.range({
            where: { types: ['server_updated'] },
            order: 'desc',
            limit: 1,
          })
        )[0] ?? null,
      interrupts: () => this.interrupts(),
      tell: (text: string, to?: string) => this.tellPeople(text, to),
      nameOf: (user: string) => this.called(user),
      trouble: this.trouble,
    }
  }

  /**
   * A user's own Tade changes their queued work for them, asked over the
   * socket — `tade queue` by whoever is the server's Unix user, which is the
   * owner at the shell — with every check its other doors go through. Answers
   * the way to let go.
   */
  holdQueue(user: string, change: (ask: Queued) => Promise<Record<string, unknown>>): () => void {
    this.queuesHeld.set(user, change)
    return () => {
      if (this.queuesHeld.get(user) === change) this.queuesHeld.delete(user)
    }
  }

  /** A change to a user's queued work, by their own Tade here; refused in words where it is not running. */
  changeQueued(user: string, ask: Queued): Promise<Record<string, unknown>> {
    const change = this.queuesHeld.get(user)
    if (!change)
      return Promise.reject(
        new Error(
          'your Tade on the server is not running, so nothing can change its queue until it is',
        ),
      )
    return change(ask)
  }

  /**
   * A user's own Tade parks their tasks or picks them back up, asked over the
   * socket — `tade task park|unpark` by the owner at the shell, as `holdQueue`
   * is `tade queue`. Answers the way to let go.
   */
  holdPark(user: string, park: (ask: Parked) => Promise<Record<string, unknown>>): () => void {
    this.parksHeld.set(user, park)
    return () => {
      if (this.parksHeld.get(user) === park) this.parksHeld.delete(user)
    }
  }

  /** A user's task parked or picked back up, by their own Tade here; refused in words where it is not running. */
  parkAsked(user: string, ask: Parked): Promise<Record<string, unknown>> {
    const park = this.parksHeld.get(user)
    if (!park)
      return Promise.reject(
        new Error(
          'your Tade on the server is not running, so nothing can park or pick up its tasks until it is',
        ),
      )
    return park(ask)
  }

  /**
   * Somebody on a platform is a user from now on (`people.yaml`): asked over
   * the local socket, so only whoever is already the server's Unix user — who
   * can read its whole home — links anybody (`tade server people link`).
   */
  linkIdentity(user: string, identity: string): Promise<{ already: boolean }> {
    return this.team.link(user, identity)
  }

  /**
   * A user's own Tade holds the server (`@tade/cli`'s `server-tade.ts`): their
   * devices' acts are its verbs from now on, and `standing` is where its tasks
   * stand on every line their devices are sent (`Item.now`). Returns the way to
   * let go, for when it closes. Nothing to hold where the server takes no devices.
   */
  holdActs(user: string, acting: WebActing, standing?: Standing): () => void {
    return this.acts?.hold(user, acting, standing) ?? (() => {})
  }

  /**
   * A user's Tade serves its own Away (`@tade/web`'s `webServer`, its
   * `linked` door this server's sessions) at the server's own address
   * (design: Away replaces the desk at `/`, 23 Dec): every request a session
   * of theirs makes for one of Away's paths is handed to it, as a laptop's own
   * listener would answer it. Returns the way to let go, for when it closes.
   */
  holdAway(user: string, away: AwayHandler): () => void {
    this.aways.set(user, away)
    return () => {
      if (this.aways.get(user) === away) this.aways.delete(user)
    }
  }

  /**
   * What a user's Away is handed to admit their devices (`@tade/web`'s
   * `LinkedDoor`): this server's own sessions, theirs alone. A session is
   * minted by `LinkServer.mintFrom` — the checks `/v1/sessions` asks — and
   * lasts its passkey login, since a page cannot read its cookie to mint again;
   * every request asks it again, so a revoke ends it at the next. Null before
   * the server listens. With the server's origin and `passkey_hours` as they
   * are now, and the person's own linked browsers, for whom Away projects.
   */
  awayDoor(user: string): {
    door: LinkedDoor
    devices: () => { id: string; label: string; until: number }[]
    origin: string
    passkeyHours: number
  } | null {
    const link = this.link
    if (link === null) return null
    const theirs = (token: string) => {
      const held = link.sessionOf(token)
      return held !== null && held.device.user === user ? held : null
    }
    const live = new Map<string, number>()
    const door: LinkedDoor = {
      sessionOf: (token) => {
        const held = theirs(token)
        if (held === null) return null
        live.set(held.device.id, Math.max(live.get(held.device.id) ?? 0, held.until))
        return {
          device: {
            id: held.device.id,
            label: held.device.label,
            kind: held.device.kind,
            user: held.device.user,
            revoked: held.device.revoked,
          },
          until: held.until,
        }
      },
      mint: async (ask) => {
        // Theirs alone: a device of somebody else's is refused before a nonce is spent on it.
        const device =
          typeof (ask as { device?: unknown })?.device === 'string'
            ? link.devicesOf(user).find((one) => one.id === (ask as { device: string }).device)
            : undefined
        if (device === undefined || device.kind === 'node')
          return { refused: 'device', status: 404 }
        const minted = link.mintFrom(ask, 'login')
        if (!('refused' in minted)) live.set(device.id, minted.until)
        return minted
      },
      end: (token) => link.endSession(token),
    }
    const devices = () => {
      const now = Date.now()
      const out: { id: string; label: string; until: number }[] = []
      for (const one of link.devicesOf(user)) {
        const until = live.get(one.id)
        if (until === undefined || until <= now || one.revoked || one.kind === 'node') {
          live.delete(one.id)
          continue
        }
        out.push({ id: one.id, label: one.label, until })
      }
      return out
    }
    return {
      door,
      devices,
      origin: link.originNow,
      passkeyHours: this.configNow().passkeyHours,
    }
  }

  /** Each user's Away, while their Tade holds the server (`holdAway`). */
  private readonly aways = new Map<string, AwayHandler>()

  /**
   * Whose Away answers a request: the session its cookie carries, by its
   * user's (`LINKED_COOKIE`); with none — the page itself, its files, a
   * first visit — the owner's, which hands out nothing but the page and its
   * refusals. A signed-in user whose Tade let go gets “unavailable”, never
   * another user's data; only the owner's shell may carry a member's first
   * pages while that member's Tade is down. Null with no session and no
   * owner's Away, and the desk answers as before.
   */
  private awayFor(req: IncomingMessage, path: string): AwayHandler | null {
    const token = linkedTokenIn(req.headers.cookie ?? null)
    const user = token === null ? null : (this.link?.sessionOf(token)?.device.user ?? null)
    const own = user === null ? undefined : this.aways.get(user)
    if (own !== undefined) return own
    if (user !== null) {
      if (user !== this.owner && !path.startsWith('/api/'))
        return this.aways.get(this.owner) ?? unavailableAway
      return unavailableAway
    }
    return this.aways.get(this.owner) ?? null
  }

  /**
   * A user's Tade answers reads of its own agents' work, older history and
   * all (`tade/1`'s `read` naming this place, the `work` capability): its away
   * view's own halves, as a laptop's answers for itself.
   */
  holdReads(user: string, reads: (ask: ReadAsk, by: string) => Promise<Readed>): () => void {
    return this.acts?.holdReads(user, reads) ?? (() => {})
  }

  /** The agents' lanes a user's devices are listed now (`shells` read), as a phone of theirs reads them. */
  async shellsFor(user: string): Promise<ShellsSaid> {
    if (this.shells === null)
      return { shells: [], why: 'off', acts: false, opens: false, mode: 'cleaned' }
    return this.shells.list({ user, device: '' })
  }

  /**
   * A user's Tade keeps their threads here (`ServerActs.holdThreads`): the words
   * said in a thread that is no task's, and its thread verbs. The function
   * handed back lets go.
   */
  holdThreads(user: string, threads: ThreadsHeld): () => void {
    return this.acts?.holdThreads(user, threads) ?? (() => {})
  }

  /**
   * Write one line. Its actor and owner are checked, because the journal is
   * what "whose was this" is read from: an actor is somebody a line may name,
   * and a line is for a user this server has.
   */
  append(input: EventInput): Promise<TadeEvent> {
    if (input.actor != null && !isActor(input.actor)) {
      return Promise.reject(
        new Error(`${JSON.stringify(input.actor)} is not somebody a line may say caused it`),
      )
    }
    if (input.for != null) {
      if (!USER_ID.test(input.for) || !this.people.users.some((one) => one.id === input.for)) {
        return Promise.reject(
          new Error(`${JSON.stringify(input.for)} is not somebody who uses this server`),
        )
      }
    }
    return this.journal.append(input)
  }

  /** Take a batch of a node's journal, and write down what was set aside where anything was. */
  async take(given: Given): Promise<Taken> {
    // Before the batch is held, so what it carries is said by `sayAgain` and not twice.
    await this.caughtUp(given.node)
    const taken = await this.feeds.take(given)
    if ('took' in taken && taken.took > 0) await this.sayAgain(given)
    if (taken.setAside) {
      await this.journal.append({
        type: 'feed_forked',
        actor: `node:${given.node}`,
        detail: {
          node: given.node,
          epoch: given.epoch.id,
          kept: taken.setAside,
          why:
            'refused' in taken
              ? taken.refused
              : 'the node began a new epoch; its old one is kept beside it',
        },
      })
    }
    return taken
  }

  /**
   * What of a node's lines its server must hear as its own: a box's model
   * calls refused for want of a credential — the first for its task, never a
   * retry — and their mending; that its agent was told to carry on after the
   * node restarted under it mid-turn (`agent_continued`, `supervised.ts`), which
   * is how anybody here hears why it went quiet and started again; and its
   * agent's own lines (`AGENT_SAID`) — its
   * turns, what it asked, that it finished — and what it spent (`AGENT_SPENT`).
   * Everything a person's Tade reads or follows is this journal's own, never a
   * node's copy, so a refusal kept
   * only there was how five agents on ipax failed every call for two hours
   * with nobody told, and turns and `task_done` kept only there were how five
   * read as working for a day after all of them had stopped, one finished,
   * and the queue behind them never started (13 Dec 2026).
   */
  private async sayAgain(given: Given): Promise<void> {
    for (const line of given.lines) {
      // Taken, so the feed has read every line as an event already.
      const event = JSON.parse(line) as TadeEvent
      if (!event?.task || typeof event.detail !== 'object' || event.detail === null) continue
      const wanted = event.type === 'egress_refused' ? refusalOf(event) : null
      // A cap or a budget Tade's own way out held it to: the first of each, never every retry
      // (`times` is the proxy's own count of the ones it bounded). Copied only for credentials,
      // a task stopped at its call cap read as a broken conversation for hours (ipax, 24 Dec).
      const capped = event.type === 'egress_refused' && capOf(event) !== null && !event.detail.times
      const said = agentOwn(event.type)
      const told = event.type === 'egress_mended' || event.type === 'agent_continued'
      if (!said && !told && !capped && (!wanted || wanted.again)) continue
      await this.hear(given.node, event)
    }
  }

  /**
   * One of a node's lines written in this journal: by the node, as its actor,
   * with the node named — or an agent's own line by that agent, with its run
   * and where in the node's journal it was (`nodeSeq`), which is what
   * `caughtUp` reads to know it was heard. What an agent spent keeps the
   * node's time (`AGENT_SPENT`).
   */
  private async hear(node: string, event: TadeEvent): Promise<void> {
    if (event.type === AGENT_SPENT) return this.heardSpent(node, [event])
    await this.journal
      .append(heardAs(node, event))
      .catch((cause: unknown) =>
        this.trouble(
          `${node}'s ${event.type} for ${event.task} could not be written in the server's journal: ${words(cause)}`,
        ),
      )
  }

  /**
   * A node's usage lines written here as `hear` writes any of its agent's own,
   * each dated when the node wrote it. One whose time is not a time — which a
   * fed line should never be — is dated now rather than not counted at all.
   */
  private async heardSpent(node: string, events: readonly TadeEvent[]): Promise<void> {
    const dated = (one: TadeEvent) => !Number.isNaN(Date.parse(one.ts))
    const carried = events.filter(dated).map(
      (one): TadeEvent => ({
        ...heardAs(node, one),
        seq: 0,
        ts: one.ts,
        urgency: one.urgency,
        task: one.task,
        lane: null,
        run: typeof one.run === 'string' ? one.run : null,
      }),
    )
    const trouble = (cause: unknown) =>
      this.trouble(
        `${events.length} of ${node}'s usage lines (${events[0]?.task} first) could not be written in the server's journal: ${words(cause)}`,
      )
    if (carried.length > 0) await this.journal.carry(carried).catch(trouble)
    for (const one of events.filter((one) => !dated(one)))
      await this.journal.append(heardAs(node, one)).catch(trouble)
  }

  /** The nodes whose held lines have been looked over since this server opened (`caughtUp`). */
  private readonly caught = new Map<string, Promise<void>>()

  /**
   * Once per node a run of this server: each agent whose box is up, as this
   * journal last said, told where its node last said it stands, where that is
   * a line this journal has not heard — one a server older than `AGENT_SAID`
   * held without saying, or one a crash between `take` and `sayAgain` left
   * unsaid. Only its newest such line, never its history: a turn told again
   * with today's time would be counted as worked today.
   */
  private caughtUp(node: string): Promise<void> {
    const was = this.caught.get(node)
    if (was) return was
    const run = this.catchUp(node).catch((cause: unknown) =>
      this.trouble(
        `what ${node}'s agents last said could not be looked over for the server's journal: ${words(cause)}`,
      ),
    )
    this.caught.set(node, run)
    return run
  }

  private async catchUp(node: string): Promise<void> {
    const boxes = await this.journal.read({ types: [...BOX_LINES] })
    const up = new Map<string, TadeEvent>()
    for (const line of boxes) {
      if (!line.task) continue
      if (line.type === 'box_started' || line.type === 'box_reopened') up.set(line.task, line)
      else up.delete(line.task)
    }
    for (const task of up.keys()) {
      // Its finish first, where turns came after it: the queue's waits and
      // close when done read `task_done` whatever its newest line is.
      await this.catchUpOne(node, task, ['task_done'])
      await this.catchUpOne(node, task, [...AGENT_SAID])
    }
    await this.catchUpSpent(node)
  }

  /**
   * Every usage line the node holds that this journal has not heard — one it
   * held before servers heard usage (13a81908), or one a crash between `take`
   * and `sayAgain` left unsaid — for any task, its box up or not: unlike a
   * turn, each is money, and a total that left one out is short. Heard by its
   * `nodeSeq`, so none is counted twice, and dated when it was spent (`hear`).
   */
  private async catchUpSpent(node: string): Promise<void> {
    const heard = new Set<number>()
    for await (const page of this.journal.pages({ types: [AGENT_SPENT] })) {
      for (const one of page) {
        if (one.detail.node === node && typeof one.detail.nodeSeq === 'number')
          heard.add(one.detail.nodeSeq)
      }
    }
    const size = 500
    for (let after = 0; ; ) {
      const page = await this.journal.range({
        where: { origin: node, types: [AGENT_SPENT] },
        order: 'asc',
        after,
        limit: size,
      })
      const unheard = page.filter(
        (one) =>
          !heard.has(one.seq) && one.task && typeof one.detail === 'object' && one.detail !== null,
      )
      if (unheard.length > 0) await this.heardSpent(node, unheard)
      if (page.length < size) return
      after = page.at(-1)!.seq
    }
  }

  /** The newest of these lines the node holds for a task, said here where it has not been. */
  private async catchUpOne(node: string, task: string, types: TadeEvent['type'][]): Promise<void> {
    const [there] = await this.journal.range({
      where: { origin: node, task, types },
      order: 'desc',
      limit: 1,
    })
    if (!there) return
    const [here] = await this.journal.read({ task, types, limit: 1 })
    const heard = here?.detail.node === node && typeof here.detail.nodeSeq === 'number'
    if (heard && (here.detail.nodeSeq as number) >= there.seq) return
    // Something newer said here than anything the node held is left as it stands.
    if (here !== undefined && !heard && Date.parse(here.ts) > Date.parse(there.ts)) return
    await this.hear(node, there)
  }

  /**
   * Compact sealed segments now and then, at the lowest priority anything
   * here has: never in the way of an append. What goes wrong is a warning.
   */
  private compactLater(): void {
    const run = () => {
      void this.journal.compactSealed().catch((cause: unknown) =>
        this.journal
          .append({
            type: 'warning',
            actor: 'system',
            detail: {
              message: `the journal's sealed segments were not compacted: ${words(cause)}`,
            },
          })
          .catch((also: unknown) =>
            this.trouble(
              `the journal's sealed segments were not compacted (${words(cause)}), and the journal would not take a warning saying so: ${words(also)}`,
            ),
          ),
      )
    }
    const first = setTimeout(run, 60_000)
    first.unref()
    this.compaction = setInterval(run, 60 * 60_000)
    this.compaction.unref()
    this.compactionFirst = first
  }

  private compactionFirst: NodeJS.Timeout | null = null

  /**
   * The nodes' boxes no task claims any more stopped once their grace is
   * over (`Nodes.sweep`), looked at hourly. What goes wrong is a warning.
   */
  private sweepLater(): void {
    const run = () => {
      void this.nodes.sweep(Date.now()).catch((cause: unknown) =>
        this.journal
          .append({
            type: 'warning',
            actor: 'system',
            detail: { message: `the boxes no task claims could not be looked at: ${words(cause)}` },
          })
          .catch((also: unknown) =>
            this.trouble(
              `the boxes no task claims could not be looked at (${words(cause)}), and the journal would not take a warning saying so: ${words(also)}`,
            ),
          ),
      )
    }
    // And what holds words past its time (`transcripts.keep_days`), let go of in the same look.
    const retain = () => {
      void this.sweepRetention().catch((cause: unknown) =>
        this.journal
          .append({
            type: 'warning',
            actor: 'system',
            detail: {
              message: `finished tasks' transcripts could not be let go of: ${words(cause)}`,
            },
          })
          .catch((also: unknown) =>
            this.trouble(
              `finished tasks' transcripts could not be let go of (${words(cause)}), and the journal would not take a warning saying so: ${words(also)}`,
            ),
          ),
      )
    }
    this.sweeping = setInterval(() => {
      run()
      retain()
    }, 60 * 60_000)
    this.sweeping.unref()
    // A node silent past a minute is lost, and its tasks start again elsewhere (design §11).
    this.lostLook = setInterval(() => {
      void this.nodes
        .sweepLost()
        .catch((cause: unknown) =>
          this.trouble(`the nodes could not be looked over for one lost: ${words(cause)}`),
        )
    }, LOOK_LOST_MS)
    this.lostLook.unref()
  }

  private sweeping: NodeJS.Timeout | null = null
  private lostLook: NodeJS.Timeout | null = null

  /**
   * The environments looked at hourly (`Environments.look`): proposals written
   * as files journalled, a repository's own blueprint proposed, and what is
   * due built. Looked at again each time from what is there, so a server that
   * was down for a week builds once, not once per week missed.
   */
  private environmentsLater(): void {
    const run = () => {
      void this.environments.look((message) => {
        void this.journal
          .append({ type: 'warning', actor: 'system', detail: { message } })
          .catch((also: unknown) =>
            this.trouble(
              `${message}, and the journal would not take a warning saying so: ${words(also)}`,
            ),
          )
      })
    }
    const first = setTimeout(run, 60_000)
    first.unref()
    this.environmentsFirst = first
    this.looking = setInterval(run, 60 * 60_000)
    this.looking.unref()
  }

  private looking: NodeJS.Timeout | null = null
  private environmentsFirst: NodeJS.Timeout | null = null

  /** Let go of everything, in the reverse of how it was opened, and the home last. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      await this.surfaces.close()
      await this.lending.close()
      if (this.compaction) clearInterval(this.compaction)
      if (this.looking) clearInterval(this.looking)
      if (this.environmentsFirst) clearTimeout(this.environmentsFirst)
      if (this.compactionFirst) clearTimeout(this.compactionFirst)
      if (this.sweeping) clearInterval(this.sweeping)
      if (this.lostLook) clearInterval(this.lostLook)
      this.previews.end()
      await this.link?.close()
      this.shells?.stop()
      const listener = this.listener
      if (listener) await new Promise<void>((resolve) => listener.close(() => resolve()))
      await rm(socketPath(this.home), { force: true })
      await this.journal
        .append({ type: 'tade_closing', actor: 'system', detail: { server: this.identity.id } })
        .catch((cause: unknown) =>
          this.trouble(
            `the journal would not take the line saying the server closed: ${words(cause)}`,
          ),
        )
      // What it was reading of the journal into the index of what was said, before the journal.
      await this.said?.close()
      try {
        await this.journal.close()
        await this.feeds.close()
        await this.index.close()
      } finally {
        await this.lock.release()
      }
    })()
    return this.closing
  }
}

/**
 * The config key an integration's own token is kept at by the desk: who wrote
 * it last is who connected it (`connectedBy`).
 */
const CONNECTED_BY: Readonly<Record<string, string>> = {
  slack: `extensions.intake.${SLACK_TOKENS.bot.key}`,
}

/**
 * Which doorbell a request rings: a POST to `/hooks/<source>`, or none. Slack's
 * app sends its button presses and its slash command to paths of their own
 * (`slackManifest`), and they ring Slack's: one secret signs all three.
 */
export function hookSourceOf(method: string | undefined, path: string): HookSource | null {
  if (method !== 'POST' || !path.startsWith('/hooks/')) return null
  const named = path.slice('/hooks/'.length)
  if (named === 'slack/interactive' || named === 'slack/commands') return 'slack'
  return (HOOK_SOURCES as readonly string[]).includes(named) ? (named as HookSource) : null
}

/**
 * A preview's address at `host`: served on the listener the server's own
 * origin is, so `https://<host>/` behind a tunnel or Caddy, and the same
 * scheme and port as the origin where it is served plainly (a server on this
 * machine alone, or a test).
 */
export function previewUrl(origin: string | null, host: string): string {
  const at = origin ? new URL(origin) : null
  if (!at || at.protocol === 'https:') return `https://${host}/`
  return `${at.protocol}//${host}${at.port ? `:${at.port}` : ''}/`
}

/** What this server is called on its own tile: its address's first name, or what it is where it has none. */
export function serverNameOf(origin: string | null): string {
  const host = origin !== null && URL.canParse(origin) ? new URL(origin).hostname : ''
  const first = host.split('.')[0] ?? ''
  return first === '' || /^\d+$/.test(first) ? 'this server' : first
}

/**
 * The index of what was said, read from the journal and followed (`said.ts`):
 * one that will not open is built again, being derived, and one that still
 * will not leaves search off, said in the journal, rather than the server shut.
 */
async function openSaid(
  server: Server,
  opts: ServerOptions,
  follow: (one: Parameters<Journal['follow']>[0]) => { close(): void },
  trouble: (message: string) => void,
): Promise<ServerSaid | null> {
  const open = () =>
    opts.makeSaidIndex?.() ?? openSaidIndex(DEFAULT_SAID_INDEX, { path: saidPath(opts.home) })
  let index: SaidIndex
  try {
    index = open()
  } catch (first) {
    for (const end of ['', '-wal', '-shm'])
      await rm(`${saidPath(opts.home)}${end}`, { force: true })
    try {
      index = open()
    } catch (again) {
      await server.append({
        type: 'warning',
        actor: 'system',
        detail: {
          message: `past conversations cannot be searched: the index of what was said would not open (${words(first)}), nor once made again (${words(again)})`,
        },
      })
      return null
    }
  }
  return ServerSaid.start({
    index,
    follow,
    messageOf: (event) => server.conversations.messageOf(event),
    epoch: () => server.identity.epoch.id,
    known: () => server.knownKeys(),
    trouble,
  })
}
