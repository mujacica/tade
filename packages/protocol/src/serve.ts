import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { Server as HttpServer, IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import type { Duplex } from 'node:stream'
import { type WebSocket, WebSocketServer } from 'ws'
import { HAND_MOST } from './attachments.ts'
import { fitPage } from './backlog.ts'
import {
  editsShare,
  NO_ALWAYS,
  NO_ASKS_SETS,
  NO_ATTACHMENTS_HERE,
  NO_CARDS_HERE,
  NO_CATCH_UP_HERE,
  NO_CHANGED,
  NO_CHANNEL_STREAM_HERE,
  NO_CHECK_ROWS,
  NO_COMMITS_HERE,
  NO_CONFLICTS,
  NO_CREATED_AT,
  NO_DOCUMENT_FILES,
  NO_DOCUMENT_GALLERY,
  NO_DOCUMENT_VERSIONS,
  NO_DOCUMENTS_HERE,
  NO_EARLIER,
  NO_FIGURES,
  NO_FINISH_SAID,
  NO_FOOT,
  NO_GLANCES,
  NO_GROUP_PAGES_HERE,
  NO_HANDED_OVER,
  NO_HANDS_HERE,
  NO_HUNKS_HERE,
  NO_IN_THREAD,
  NO_INBOX,
  NO_INBOX_SAYS,
  NO_JOBS,
  NO_JOBS_DETAIL,
  NO_LIMITS,
  NO_LINK_EDITS_HERE,
  NO_LOOKS,
  NO_LOOSE_DOCUMENTS,
  NO_MACHINE,
  NO_MACHINES,
  NO_MENUS_HERE,
  NO_MODELS,
  NO_NOTICES,
  NO_ORIGIN,
  NO_PAGE_HERE,
  NO_PEEKS,
  NO_PICKS,
  NO_PLACES,
  NO_PUSHES,
  NO_QUEUE_PRESSES,
  NO_QUEUED_PAGES,
  NO_READS,
  NO_SETTINGS_HERE,
  NO_SHARE_EDITS,
  NO_SHARES,
  NO_SIDES_HERE,
  NO_SPANS_HERE,
  NO_SPEND,
  NO_STEER_FILES_HERE,
  NO_TALKS,
  NO_TASK_WAITS,
  NO_TELLS,
  NO_THREAD_COMMANDS_HERE,
  NO_THREAD_MODELS_HERE,
  NO_THREAD_OWNERS_HERE,
  NO_THREAD_UPDATES_HERE,
  NO_THREADS_HERE,
  NO_TODO_KEPT,
  NO_TODO_LEFT_OUT,
  NO_TODO_PARTS,
  NO_TODO_WORK,
  NO_TODOS_HERE,
  NO_TOOL_PREVIEW_HERE,
  NO_TOOLS,
  NO_TREES_HERE,
  NO_TURNS,
  NO_USAGE_HERE,
  NO_VIEWS,
  NO_WAITING_PARTS,
  NO_WORK_HERE,
  NODE_DROPPED,
  ONLY_PHONES,
  PUSHED_KINDS,
  SESSION_REFUSED,
} from './client.ts'
import { documentsAskOf } from './documents.ts'
import {
  ACT_PATH,
  type ActedOnce,
  ActOnce,
  BYE_CODE,
  type Bye,
  type Capability,
  ClientFrame,
  type ConversationId,
  type DeviceKind,
  HELLO_MS,
  type Item,
  JOIN_MS,
  JOIN_PATH,
  JoinAsk,
  LEAVE_PATH,
  LINK_MS,
  LINK_PATH,
  LinkAsk,
  type LinkGiven,
  MAX_FRAME,
  NONCE_MS,
  type Opened,
  type Outcome,
  PROTOCOL,
  type Reason,
  SESSION_MS,
  type ServerFrame,
  SessionAsk,
  type StreamOf,
  sessionProof,
  streamOf,
  TOOL_TYPE,
  turnOf,
} from './frames.ts'
import { type Glance, glanceFor } from './glance.ts'
import { fingerprintOf, publicKeyOf, signedBy } from './keys.ts'
import { fitLent, type LentTool, type LentUse, type LentUsed } from './lent.ts'
import { fitMachines, type MachineSaid } from './machines.ts'
import {
  ATTACH_MS,
  type Called,
  type FeedBatch,
  type FeedTaken,
  type LaneDoing,
  NODE_ANSWERS,
  NODE_ASK_MS,
  type NodeAnswer,
  NodeRefused,
  type NodeReport,
  type NodeVerb,
  type ToolCall,
} from './node.ts'
import type { PostedNotice } from './notices.ts'
import { fitCalled } from './packed.ts'
import { type MadeShare, type SharePeopleSaid, shareAskOf } from './pages.ts'
import type { PeekAsk, PeekNow } from './peek.ts'
import {
  ATTACHMENT_READS,
  CARD_READS,
  CATCH_UP_READS,
  CHANNEL_READS,
  COMMIT_READS,
  DOCUMENT_FILE_READS,
  DOCUMENT_GALLERY_READS,
  DOCUMENT_READS,
  DOCUMENT_VERSION_READS,
  FILE_READS,
  GROUP_READS,
  HUNK_READS,
  isPageRead,
  MENU_READS,
  NotRelayed,
  PAGE_CAPS,
  PAGE_READS,
  type PageCap,
  type PickAsk,
  PLACE_PEOPLE_MOST,
  PLACE_SHARES_MOST,
  type PlacePeople,
  type PlaceReport,
  type PlaceSession,
  type PlaceShare,
  READ_MS,
  RELAY_MS,
  type ReadAsk,
  type Readed,
  type Relayed,
  SETTINGS_READS,
  SHARE_MS,
  SHARE_VERB,
  SHELL_READS,
  type ShareAsk,
  THREAD_MODEL_READS,
  THREAD_READS,
  TODOS_READS,
  TREE_READS,
  USAGE_READS,
  VIEW_MS,
  type Viewed,
} from './place.ts'
import type { PushAsk } from './push-tokens.ts'
import {
  NO_SHELLS_HERE,
  SHELL_FOLLOWS_MOST,
  SHELL_WHY_SAID,
  type ShellLook,
  type ShellWhyName,
  shellParts,
} from './shells.ts'
import { spansToldTo } from './spans.ts'
import type { ProjectStanding } from './standing.ts'
import { threadsToldTo } from './threads.ts'
import { todosAskOf } from './todos.ts'

// The server end of `tade/1`: the HTTP before a session, the one WebSocket per
// device after it, and the bookkeeping both need — link codes, devices,
// sessions — over a `LinkBackend` that holds what the protocol serves.
//
// **The backend is the port** (R1): the protocol's server end is written once,
// here, and whatever serves it — Tade Server over its journal, the scripted one
// over a list in memory — implements `LinkBackend` and passes the server
// conformance suite (`conformance.ts`) through this. Its words are the
// protocol's own (R2): `follow`, `say`, `act`, `terminal`, never a journal's
// or a harness's.
//
// What lives here rather than in a backend:
// - **Link codes** (the device-code flow, RFC 8628): a device brings its public
//   key and gets two codes, a secret it polls with and a short one a person
//   compares and approves. **Claimed before anything is checked**, so a wrong
//   passkey, a replay and a race all find nothing: one code, one attempt.
// - **Devices**, told to the backend line by line and read back at open, so a
//   restart keeps every device it had.
// - **Sessions**, in memory only and an hour long: a restart ends them, and a
//   device mints another by signing a fresh nonce, which its client does by
//   itself. Only digests of tokens are held. A socket ends with its session
//   unless the device hands it a newer one of its own (`renew`), so a session
//   lapsing never has to drop a link.
// - **Streams by cursor**, with the epoch check: a cursor of another epoch is
//   answered `resync` and the stream starts again from its start.
// - **Backpressure**: a socket that is behind loses `trace` lines first; one
//   far behind is closed with `bye('behind')` — never `closing`, which is the
//   server stopping — and its client resumes by cursor, so a `blocking` line
//   is never dropped. A `tasks` or `usage` stream's backlog is bounded by its
//   backend (`backlogMost`), so a sub from null cannot be what puts it there.

/** The place a read names to mean this server's own (`@tade/web`'s `HERE`). */
const HERE_PLACE = 'here'

/** Why a device that did not declare `todos` is offered or sent no to-do list. */
const NO_TODOS_DEVICE = 'this device did not say it reads the to-do list (todos)'
/** Why a device that did not declare `todoWork` is told nothing a removal kept: it is said on that work. */
const NO_TODO_WORK_DEVICE = 'this device did not say it reads what came of a to-do (todoWork)'
const NO_DOCUMENT_GALLERY_DEVICE =
  'this device did not say it draws the documents as a gallery (documentGallery)'
const NO_HANDED_OVER_DEVICE =
  'this device did not say it lists what a task handed over (handedOver)'
const NO_EARLIER_DEVICE =
  'this device did not say it reads a conversation’s earlier lines (earlier)'
const NOT_A_CONVERSATION = 'only a conversation is opened on its newest lines and read back'
const NO_SHARE_EDITS_DEVICE = 'this device did not say it changes a link already made (shareEdits)'
const NO_DOCUMENT_FILES_DEVICE = 'this device did not say it opens a film or a PDF (documentFiles)'
const NO_DOCUMENT_VERSIONS_DEVICE =
  'this device did not say it reads the versions of a document (documentVersions)'

/** A device as the server knows it. */

/** How many files one socket may be handing over at once, piece by piece. */
const HANDING_MOST = 4

export interface Device {
  id: string
  user: string
  kind: DeviceKind
  label: string
  /** Its public key: SPKI DER, base64url. */
  key: string
  linked: string
  revoked: boolean
}

/** One line of what is told about devices, in order: how a backend keeps them. */
export type DeviceLine =
  { kind: 'linked'; device: Device } | { kind: 'revoked'; device: string; at: string }

/** A stream being read, as a backend hands it back. */
export interface Following {
  close(): void
}

/** A lane's terminal, as a backend hands it over. */
export interface TerminalSide {
  /** Keys typed in; only called for `take`. */
  write(bytes: Uint8Array): void
  resize(cols: number, rows: number): void
  close(): void
  /**
   * Hold what comes back until `resume`, because the far end reads slower
   * than it comes; absent where nothing can be held, which then is not.
   */
  pause?(): void
  resume?(): void
  /**
   * Call `done` once what was written has gone on and more may be: at once
   * where nothing holds it, later where the far end takes it slower than it
   * is written. Absent where nothing can be held back.
   */
  sent?(done: () => void): void
}

/**
 * A terminal refused with a code a client decides by (`REASONS`), beside the
 * words people read: a plain string is a refusal with words alone.
 */
export interface Refusal {
  why: string
  code: Reason
}

/** A lane closing, and the code a client decides by where there is one (`REASONS`). */
export type Ended = (why: string, code?: Reason) => void

/**
 * A node, as the server holds it while its socket is open (`node.ts`): its
 * verbs asked and answered, and its lanes' terminals carried both ways.
 */
/** Hosts a server answers apart from everything else (`LinkServerOptions.aside`). */
export interface AsideHosts {
  /** Whether the request is for a host this answers: decided by its host alone. */
  takes(req: IncomingMessage): boolean
  request(req: IncomingMessage, res: ServerResponse): Promise<void>
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void
}

export interface NodeSession {
  readonly device: string
  /** One verb, answered as that verb's answer, or thrown with the node's own words. */
  ask<V extends NodeVerb>(verb: V, body: unknown, ms?: number): Promise<NodeAnswer<V>>
  /**
   * A lane's terminal at the node; `bytes` is handed what it shows. A string
   * is why not — the node's words, or that it did not answer within `ms`.
   */
  attach(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
    ms?: number,
  ): Promise<TerminalSide | string>
  /**
   * A port on the loopback inside one of the node's boxes, as a byte stream
   * each way (`reach`); `bytes` is handed what it sends. A string is why not —
   * the node's words, or that it did not answer within `ms`. Its `resize` does
   * nothing.
   */
  reach(
    box: string,
    port: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
    ms?: number,
  ): Promise<TerminalSide | string>
}

export {
  NO_GLANCES,
  NO_LOOKS,
  NO_MACHINES,
  NO_PEEKS,
  NO_PICKS,
  NO_READS,
  NO_SHARES,
  NO_TELLS,
  NO_TOOLS,
  NO_TURNS,
  NO_VIEWS,
}

/** What a backend says it lacks, by capability. */
const caps = (backend: LinkBackend): Partial<Record<Capability, string>> => backend.capabilities.why

/** Whether an act's body names files (a `steer`'s, `steerFiles`), whatever else it is. */
const namesFiles = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'files' in body

/** Who is asking: the device, what kind it is, and its user. */
export interface Asker {
  user: string
  device: string
  kind: DeviceKind
  /**
   * What the door this socket came in through decided of the request that
   * opened it (`DoorAt.said`), for a backend whose listener is somebody
   * else's — a laptop's Away, whose guard already read the request. Absent
   * wherever no door said anything.
   */
  door?: unknown
}

/**
 * The door one request came in at, as a server reached at more than one says
 * it (`LinkServerOptions.doorOf`): a laptop's Away answers at loopback, its
 * `.local` name and a public name, and each is its own door.
 */
export interface DoorAt {
  /** The origin a device names in its proof here, and the one a browser's socket may come from. */
  origin: string
  /**
   * What a session minted here is bound to: one is welcomed only on a socket
   * of the same door, so a session minted where nothing more is asked is never
   * carried to a door that asks a login.
   */
  bound: string
  /** Until when a device may hold a session minted here, where this door decides it (`loginUntil`). */
  loginUntil?: (device: Device) => number | null
  /**
   * `login`: a session `/v1/sessions` mints here lasts as long as the login
   * it was minted in, not `SESSION_MS` — a door where the signature itself is
   * the login (a laptop's Away off its own door, where a Face ID–locked device
   * key stands in for the passkey), so the person is not asked again hourly.
   */
  lasting?: 'login'
  /** What the door decided, carried on every `Asker` of a socket opened here. */
  said?: unknown
}

export interface BackendCapabilities {
  says: boolean
  acts: boolean
  terminal: boolean
  /** Whether it takes nodes: a device of kind `node` that says `node` in its hello is handed over (`LinkBackend.node`). */
  node?: boolean
  /** Whether it says its orchestrators' turns and stops one (`LinkBackend.interrupt`). */
  turns?: boolean
  /** Whether it says where a project's queued work, schedules and checks stand (`LinkBackend.look`). */
  looks?: boolean
  /** Whether it says what waits on the person and how each project's queue stands (`LinkBackend.glance`). */
  glances?: boolean
  /** Whether it says what a project's checkout and notes hold (`LinkBackend.peek`). */
  peeks?: boolean
  /** Whether it keeps a phone's push tokens (`LinkBackend.push`). */
  pushes?: boolean
  /**
   * Whether it decides notifications for a device that posts its own and hands
   * them to `LinkServer.notify` (`notices.ts`): only a device whose hello said
   * `notices` is told it may expect them.
   */
  notices?: boolean
  /** Whether it answers a `read` naming its own place (`work`): its own agents' work. */
  work?: boolean
  /**
   * Whether it answers a `read` naming its own place of the documents agents
   * wrote (`place.ts`'s `DOCUMENT_READS`), and puts the documents waiting on
   * the person on a glance (`Glance.documents`).
   */
  documents?: boolean
  /** Whether its `documents` read lists the files beside them too, marked (`DocumentSaid.loose`). */
  looseDocuments?: boolean
  /** Whether it lists the pictures too (`DocumentSaid.set`) and answers each one's small preview (`DOCUMENT_GALLERY_READS`). */
  documentGallery?: boolean
  /** Whether it lists all a document's task handed over (`document files`), and what a waiting row is about. */
  handedOver?: boolean
  /** Whether it answers a film's and a PDF's own bytes, and a film's captions (`DOCUMENT_FILE_READS`). */
  documentFiles?: boolean
  /** Whether it answers the versions kept of a document, and what each was (`DOCUMENT_VERSION_READS`). */
  documentVersions?: boolean
  /** Whether it answers its own place's to-do list (`TODOS_READS`) to a device whose hello says `todos`. */
  todos?: boolean
  /** Whether it answers a `read` naming its own place of one task's newest commits (`COMMIT_READS`). */
  commits?: boolean
  /** Whether it answers a `read` naming its own place of one file's diff as hunks (`HUNK_READS`). */
  hunks?: boolean
  /** Whether it answers a `read` naming its own place of the few settings a device draws (`SETTINGS_READS`). */
  settings?: boolean
  /** Whether it answers the threads' reads of its own place (`THREAD_READS`) and their verbs (`threads.ts`). */
  threads?: boolean
  /** Whether it answers Settings' card pages of its own place (`CARD_READS`) and their verbs (`cards`). */
  cards?: boolean
  /** Whether a link's model and thinking change from a device (`linkEdits`): with `cards` alone. */
  linkEdits?: boolean
  /** Whether a thread's commands said on it are carried out at the machine (`threadCommands`). */
  threadCommands?: boolean
  /** Whether it answers a group's own Settings page (`GROUP_READS`), beside its cards (`groupPages`). */
  groupPages?: boolean
  /**
   * Whether it opens the side's sections in place (`sides`): a project's own checkout's `hunks` and
   * `commits` by its name, the `file` read (`FILE_READS`), and each schedule's last thread on a look.
   */
  sides?: boolean
  /**
   * Whether it says which machine each task on a glance is on, and the other
   * places' tasks (`GlanceTask.machine`, `Glance.elsewhere`).
   */
  machine?: boolean
  /** Whether it puts each task's check rows on a glance (`GlanceTask.checkRows`). */
  checkRows?: boolean
  /** Whether it puts what the Inbox says of each row's item on a glance (`GlanceTask.says`). */
  inboxSays?: boolean
  /** Whether it puts what its orchestrator left running on a glance (`Glance.jobs`). */
  jobs?: boolean
  /** Whether it puts each job's last line and those that ended lately on it (`Glance.jobsEnded`). */
  jobsDetail?: boolean
  /** Whether it puts what each option of an open question changes on a glance (`GlanceAsked.sets`). */
  asksSets?: boolean
  /** Whether it puts what its strip says along the bottom on a glance (`Glance.foot`). */
  foot?: boolean
  /**
   * Whether it lists the orchestrators to choose between on a glance
   * (`Glance.talks`), and takes a company's conversation
   * (`orchestrator:u_1~acme`) in `say`, `interrupt` and its streams.
   */
  talks?: boolean
  /** Whether it puts tokens by model today on a glance (`Glance.models`). */
  models?: boolean
  /** Whether it puts agent figures and the queue's tree on a glance (`figures`, `tree`). */
  figures?: boolean
  /** Whether it puts what each task's work would collide with on a glance (`GlanceTask.conflicts`). */
  conflicts?: boolean
  /** Whether it puts what a queued piece's page says on a glance (`GlanceQueued.page`). */
  queuedPages?: boolean
  /** Whether it puts what was said when a task finished on a glance (`GlanceTask.finishSaid`). */
  finishSaid?: boolean
  /** Whether it puts who started each task on a glance (`GlanceTask.origin`). */
  origin?: boolean
  /** Whether it puts when each task was made on a glance (`GlanceTask.createdAt`). */
  createdAt?: boolean
  /** Whether it says a waiting row's question apart from the rest (`GlanceWaiting.asks`). */
  waitingParts?: boolean
  /** Whether it puts what each started task had waited on on a glance (`GlanceTask.waitsOn`). */
  taskWaits?: boolean
  /** Whether its orchestrators' lines say the thread they were asked in (`Message.inThread`). */
  inThread?: boolean
  /** Whether it opens a conversation on its newest lines and pages back (`follow`'s `newest`, `LinkBackend.page`). */
  earlier?: boolean
  /** Whether its own to-do rows say their part of the list (`TodoSaid.part`), beside `todos`. */
  todoParts?: boolean
  /** Whether its own to-do rows say what came of each, its follow-ups and its time (`TodoSaid.work`), beside `todos`. */
  todoWork?: boolean
  /** Whether that work says what removing it kept (`TodoWorkSaid.kept`), beside `todoWork`. */
  todoKept?: boolean
  /** Whether its to-do answers say how many closed-project items they left out (`TodosSaid.leftOut`). */
  todoLeftOut?: boolean
  /** Whether it puts the whole Inbox on a glance (`Glance.waiting`): every kind and group. */
  inbox?: boolean
  /** Whether it answers one agent's menu as its window builds it (`MENU_READS`, `menus`). */
  menus?: boolean
  /** Whether it answers what a project's work has come to — reviews, checks, logs, findings (`TREE_READS`, `trees`). */
  trees?: boolean
  /** Whether it answers usage over a window, grouped, as its Spend panel folds it (`USAGE_READS`, `usage`). */
  usage?: boolean
  /** Whether its `file`, `hunks` and `source` answers carry the TUI's colours (`spans.ts`, `spans`). */
  spans?: boolean
  /** Whether it answers its settings groups and plain pages (`plain`, `plainPages`). */
  plainPages?: boolean
  /** Whether it answers its notes (`notes`). */
  notes?: boolean
  /** Whether it answers the slash list (`skills`). */
  skills?: boolean
  /** Whether it answers one of its orchestrator's calls' whole answer (`answer`, `answers`). */
  answers?: boolean
  /** Whether it finds and pages its orchestrator's conversation (`chat find`, `chat page`, `chatFind`). */
  chatFind?: boolean
  /** Whether it finds what agents said across all of them (`said find`, `saidFind`). */
  saidFind?: boolean
  /** Whether it answers its extensions' sections (`lists`). */
  lists?: boolean
  /** Whether it answers its devices and its shares (`devices`, `shares`, `devices`). */
  devices?: boolean
  /** Whether it answers where a project may be opened from (`roots`). */
  roots?: boolean
  /** Whether it answers what was said about a document (`comments`, `docComments`). */
  docComments?: boolean
  /** Whether it opens one of its orchestrator's background jobs (`job`, `jobOpen`). */
  jobOpen?: boolean
  /** Whether a device may share a document: the `document share` read and the `share` act. */
  documentShares?: boolean
  /** Whether that act also switches a link already made and hands it on (`set`, `people`), and the read says where (`picks`). */
  shareEdits?: boolean
  /** Whether it sends any document's own bytes in parts (`document download`). */
  documentDownloads?: boolean
  /** Whether it says where a copied link goes (`link address`). */
  linkAddress?: boolean
  /** Whether it says what a gate is doing on a task (`gate looks`, `gate picture`, `GlanceTask.gate`). */
  gateLooks?: boolean
  /**
   * Whether it nudges a device when what a glance says has moved (`changed`): it calls the
   * function `LinkServer.changed` hands its embedder, and the server sends `changed` frames.
   */
  changed?: boolean
  /** Whether a look says a project's queue and the revision a new automation there is made at (`queuePresses`). */
  queuePresses?: boolean
  /**
   * Whether it names what went with a person's words on their `said` line (`Message.files`)
   * and answers the `attachment` read of its own place (`attachments.ts`).
   */
  attachments?: boolean
  /**
   * Whether it keeps a device's own files handed over in pieces (`hand`) and takes their ids on a
   * `say` (`LinkBackend.hand`, `files`): what its away view's `/api/ask/file` and a message's
   * `files` do for a page.
   */
  hands?: boolean
  /**
   * Whether its `steer` act takes `files`, the ids its `hand` kept, for the agent it tells
   * (`steerFiles`): only with `hands`.
   */
  steerFiles?: boolean
  /**
   * Whether its threads say their second shape (`threads.ts`'s `threadModels`
   * fields) and answer `thread search` and `recent threads`: only with `threads`.
   */
  threadModels?: boolean
  /** Whether its threads say whose each channel is (`threads.ts`'s `owners`) and take an `owner` change: only with `threads`. */
  threadOwners?: boolean
  /** Whether it answers a channel's messages and who may be asked there (`channelStream`): only with `threads`. */
  channelStream?: boolean
  /** Whether its threads say how their work goes (`threadUpdates`): only with `channelStream`. */
  threadUpdates?: boolean
  /** Whether it says what is new across its channels and takes answers to it (`catchUp`): only with `channelStream`. */
  catchUp?: boolean
  /**
   * Whether its orchestrator's tool lines carry the one cleaned line of what
   * each answered (`TOOL_TYPE`'s `preview`).
   */
  toolPreview?: boolean
  /**
   * Whether an approval may be answered for the rest of its task (`answer`'s
   * `always: 'task'`). No backend keeps such a rule yet, so none says it.
   */
  always?: boolean
  /** Whether it puts the places the person talks to Tade at on a glance (`Glance.places`). */
  places?: boolean
  /** Whether it puts how each sign-in's plan stands on a glance (`Glance.limits`). */
  limits?: boolean
  /** Whether it puts today's API spend on a glance (`Glance.spend`). */
  spend?: boolean
  /** Whether it says what its machines are labelled with (`LinkBackend.machines`), and reads a place's `labels`. */
  machines?: boolean
  /**
   * Whether it lends the MCP servers it holds to its people's linked local
   * Tades (`LinkBackend.lentTools`, `LinkBackend.useLent`). Whether it does
   * *now* — its `mcp.server_held` — is asked at each call, never here.
   */
  tools?: boolean
  /**
   * Whether it is a hub (`place.ts`): a local Tade that says `hub` in its
   * hello is handed over as a place (`LinkBackend.place`), and what it reports
   * of itself is held (`LinkBackend.placeReported`).
   */
  hub?: boolean
  /**
   * Whether, as a hub, it relays the person's words down to a place
   * (`LinkBackend.tell`): only to one whose hello said `tells`.
   */
  tells?: boolean
  /**
   * Whether, as a hub, it relays a look at one agent down to a place
   * (`LinkBackend.view`): only to one whose hello said `views`.
   */
  views?: boolean
  /**
   * Whether, as a hub, it relays a read of a place's own halves down to it
   * (`LinkBackend.read`): only to one whose hello said `reads`.
   */
  reads?: boolean
  /**
   * Whether, as a hub, it keeps a place's shares and relays a reader's read
   * of one down to it (`LinkBackend.placeShares`, `PlaceSession.share`): only
   * with one whose hello said `shares`.
   */
  shares?: boolean
  /**
   * Whether, as a hub that keeps shares, it answers a place's `pick` with its
   * people and makes a pick asked for (`LinkBackend.placePicks`).
   */
  picks?: boolean
  /**
   * Whether it shows its terminals as cleaned rows (`shells.ts`): the `shells`
   * and `shell lines` reads (`LinkBackend.read`), a terminal followed
   * (`LinkBackend.followShell`), and the `shell` verb on `act`.
   */
  shells?: boolean
  /** A sentence for each it lacks (R3). */
  why: Partial<Record<Capability, string>>
  /** Why it lacks one, as a code a client decides by where there is one (`REASONS`). */
  codes?: Partial<Record<Capability, Reason>>
}

export interface LinkBackend {
  readonly name: string
  readonly capabilities: BackendCapabilities
  /** The journal's epoch now. A cursor of any other is answered `resync`. */
  epoch(): string
  /** What was told about devices, oldest first. */
  devices(): Promise<DeviceLine[]>
  /** Keep one more line about devices, before anybody is answered. */
  tellDevice(line: DeviceLine): Promise<void>
  /**
   * Follow a stream for one user: every line after `after` (a `seq`) that
   * this user may see, then every new one, each once and in order; `caught`
   * once the backlog is over. A string is why it will not.
   *
   * **A `tasks` or `usage` stream's backlog is bounded** (`backlogMost`,
   * `backlogFrom`): at most that many lines before `caught`, the newest. Where
   * the bound passes over lines after a cursor the device gave (`after` above
   * nought), `cut` is called before any line, and the device is told `resync`.
   * Where the stream cannot go on after it was handed back — the start of that
   * backlog could not be read — `refused` says why, and the device is told so
   * rather than left waiting for a `caught` that never comes.
   *
   * **With `newest`, only on a conversation and only where
   * `capabilities.earlier`** (`followOpened`): from null it begins at that many
   * of its newest lines, and `caught` says how it was opened; a cursor goes on
   * as ever, with no `opened`, unless more than `BACKLOG_MOST` lines came after
   * it, which is `cut` and then the newest.
   */
  follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number, opened?: Opened) => void,
    cut: () => void,
    refused?: (why: string) => void,
    newest?: number,
  ): Following | string
  /**
   * The newest `most` lines of a conversation this user may see before the line
   * `before`, oldest first, and where the next page begins (`pageBack`), or why
   * not, in words. Only where `capabilities.earlier`.
   */
  page?(
    asker: Asker,
    stream: StreamOf,
    before: number,
    most: number,
  ): Promise<{ items: Item[]; earlier: number | null } | string>
  /**
   * Say into a conversation, once per key: the journal's `seq` for it, and whether it was said before.
   * `files`, where the device handed some over first (`hands`), are their kept ids; `to`, on a
   * thread, whom a picker chose to answer (`channelStream`).
   */
  say(
    asker: Asker,
    conversation: ConversationId,
    text: string,
    key: string,
    files?: readonly string[],
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string>
  /**
   * Keep one file a device hands over, whole (`hands`): its name as the device calls it and its
   * bytes, put together from its `hand` pieces here. The id it was kept by, the same file twice the
   * same id; or why not, in words. Only where `capabilities.hands`.
   */
  hand?(
    asker: Asker,
    file: { name: string; bytes: Uint8Array },
  ): Promise<string | { refused: string }>
  /**
   * Stop the turn in flight in one of this user's orchestrator conversations:
   * the one whose turn line (`TURN_TYPE`) is `turn`. Null where it stopped; a
   * string is why not — no turn in flight, another one, nobody holding the
   * conversation, a harness that cannot stop mid-turn. Absent on a backend
   * whose streams carry no turn lines, which refuses it in words.
   */
  interrupt?(asker: Asker, conversation: ConversationId, turn: number): Promise<string | null>
  /**
   * Where one of this user's projects stands past its tasks — its queued work,
   * schedules and checks, each with the revision its verbs echo — or why not,
   * in words. Only where `capabilities.looks`; cut to fit a frame by whoever
   * answers (`fitStanding`).
   */
  look?(asker: Asker, project: string): Promise<ProjectStanding | string>
  /**
   * What waits on this user and how each of their projects' queues stands —
   * every unfinished task and queued piece, each with the revision its verbs
   * echo — or why not, in words. Only where `capabilities.glances`; cut to fit
   * a frame by whoever answers (`fitGlance`).
   */
  glance?(asker: Asker): Promise<Glance | string>
  /**
   * Every machine this user may see and what each is labelled with: the
   * server, its nodes, their own linked local Tades (`machines.ts`) — or why
   * not, in words. Only where `capabilities.machines`; cut to a frame here.
   */
  machines?(asker: Asker): Promise<readonly MachineSaid[] | string>
  /**
   * The tools of the MCP servers it holds that it lends this person's linked
   * machine now, or why none, in words — `mcp.server_held` off, their Tade not
   * running. Only a device linked as `local` reaches it; cut to a frame here.
   * Only where `capabilities.tools`.
   */
  lentTools?(asker: Asker): Promise<readonly LentTool[] | string>
  /**
   * One call of a lent tool, run by this person's Tade here through its
   * broker, gated at the moment of the call: its answer, or a throw whose
   * words the agent there reads. Only a device linked as `local` reaches it.
   */
  useLent?(asker: Asker, use: LentUse, signal: AbortSignal): Promise<LentUsed>
  /**
   * What one of this user's projects' checkout and notes hold for the agent
   * named, or the project's own checkout — CHANGES, FILES, GIT and NOTES — or
   * why not, in words. Only where `capabilities.peeks`; cut to fit a frame by
   * whoever answers (`fitPeek`).
   */
  peek?(asker: Asker, ask: PeekAsk): Promise<PeekNow | string>
  /**
   * Where this phone's app is pushed (`push-tokens.ts`): kept under
   * `asker.device` and nobody else, and dropped once that device is revoked —
   * what it came to, or why not in words. Only a device linked as a phone
   * reaches it. Only where `capabilities.pushes`.
   */
  push?(asker: Asker, ask: PushAsk): Promise<Outcome | string>
  /**
   * Run one verb, as the device's session: no verb asks for a passkey of its
   * own (the two doors), so whoever reached the socket logged in already.
   */
  act(
    asker: Asker,
    verb: string,
    body: unknown,
  ): Promise<{
    outcome: Outcome | null
    again: boolean
    refused: string | null
    /** The link a `share` made, this once; on no other verb's answer. */
    made?: MadeShare
    /** The linked server's people, on a `share`'s `people` press alone. */
    there?: SharePeopleSaid
  }>
  /**
   * A lane's terminal; `bytes` is handed what it shows. A string is why not,
   * and a `Refusal` why not with a code a client decides by.
   */
  terminal(
    asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string | Refusal>
  /**
   * Whether this socket is offered `terminal`, where that is the backend's to
   * decide per socket rather than once: a laptop's Away offers a lane's raw
   * bytes only at its own door, which its door decided (`Asker.door`), never a
   * device's word. A sentence is why not. Absent, `capabilities.terminal` stands.
   */
  terminalFor?(asker: Asker): true | string
  /**
   * One terminal followed (`shells`): `look` each time it changes, from
   * `from` (`record:rev`) or the whole of it for null, until `over` once —
   * closed, unreadable, or the keyboard this device took let go of because
   * acting was turned off. `look` returns a promise the next waits on, so a
   * slow device is sent fewer looks and never a queue of old ones. A string is
   * why it will not. Only where `capabilities.shells`.
   */
  followShell?(
    asker: Asker,
    shell: { id: string; since: number; from: string | null },
    look: (look: ShellLook) => Promise<void>,
    over: (why: ShellWhyName) => void,
  ): Following | string
  /**
   * A node dialled in and was welcomed as one: what the backend asks of it
   * from now on, until the function it hands back is called — the socket
   * ended. Only where `capabilities.node`.
   */
  node?(asker: Asker, session: NodeSession): () => void
  /**
   * A batch of a node's own journal, to hold as a feed: what was taken, or
   * refused with where to give from again. Only a device linked as a node
   * reaches it, and only with a batch named for that node (`Peer`), so a
   * backend never takes one node's lines as another's. Only where
   * `capabilities.node`.
   */
  take?(node: { device: string; name: string }, batch: FeedBatch): Promise<FeedTaken>
  /**
   * A tool one of a node's agents called, run where the server's Tade is: its
   * answer, or a throw whose words the agent reads. Only a device linked as a
   * node reaches it. Only where `capabilities.node`.
   */
  call?(
    node: { device: string; name: string },
    call: ToolCall,
    /** Aborted where the node says its agent gave the call up (`uncall`). */
    signal?: AbortSignal,
  ): Promise<Called>
  /**
   * A node's word on one of its lanes' agents, as its supervision has it now;
   * null where no run is on the lane — its agent ended. Only a device linked
   * as a node reaches it. Only where `capabilities.node`.
   */
  doing?(node: { device: string; name: string }, lane: string, now: LaneDoing | null): void
  /**
   * What a node is and how full it is, as it reports every 10 s (`NodeReport`):
   * what the backend's router places by. Only a device linked as a node
   * reaches it. Only where `capabilities.node`.
   */
  reported?(node: { device: string; name: string }, report: NodeReport): void
  /**
   * A local Tade dialled in and offered itself as a place (`hub`): what the
   * backend relays its owner's acts down with from now on, until the function
   * it hands back is called — the socket ended. Only a device linked as
   * `local` that said `hub` reaches it. Only where `capabilities.hub`.
   */
  place?(place: { device: string; name: string; user: string }, session: PlaceSession): () => void
  /**
   * What such a local Tade says of itself, as it moves and on every link
   * (`PlaceReport`): what the backend draws its tile from, and keeps past the
   * link. Only where `capabilities.hub`.
   */
  placeReported?(place: { device: string; name: string; user: string }, report: PlaceReport): void
  /**
   * What such a local Tade shares now, whole (`PlaceShare`, at most
   * `PLACE_SHARES_MOST`): what the backend keeps past the link, so a reader's
   * link names something while that Tade sleeps. Only where
   * `capabilities.hub` and `capabilities.shares`, from a place whose hello said `shares`.
   */
  placeShares?(
    place: { device: string; name: string; user: string },
    shares: readonly PlaceShare[],
  ): void
  /**
   * The server's people for one of such a Tade's own shares, or one of them
   * picked for it by the rules its desk picks by (`place.ts`'s `PickAsk`):
   * as `place.user`, and only ever a share of that device's. Rejects with why
   * in words. Only where `capabilities.picks`, for a place that keeps shares here.
   */
  placePicks?(
    place: { device: string; name: string; user: string },
    ask: PickAsk,
  ): Promise<PlacePeople>
  /**
   * The asker's own words for the orchestrator of a place on their rail,
   * relayed down to it as theirs, once per key: that Tade's answer, or a
   * refusal in words. Only where `capabilities.hub` and `capabilities.tells`.
   */
  tell?(
    asker: Asker,
    place: string,
    text: string,
    key: string,
  ): Promise<{ outcome: Outcome | null; again: boolean; refused: string | null }>
  /**
   * A look at one agent of a place on the asker's own rail, relayed down to
   * it: that Tade's own answer about the agent, cleaned there, or why there is
   * none in words. A read: nothing is claimed or kept. Only where
   * `capabilities.hub` and `capabilities.views`.
   */
  view?(asker: Asker, place: string, task: string, seen: string | null): Promise<Viewed>
  /**
   * One read of a place on the asker's own rail, by name (`READS`), relayed
   * down to it: the JSON its own route answers, made and cleaned there, or
   * why there is none in words. A read: nothing is claimed or kept. Only
   * where `capabilities.hub` and `capabilities.reads`.
   */
  read?(asker: Asker, place: string, ask: ReadAsk): Promise<Readed>
  /**
   * Something about a device the journal should say: linked, revoked, refused,
   * or a terminal act. Typing carries a count of keys, never their bytes.
   */
  noted?(
    what:
      | {
          type: 'linked' | 'revoked' | 'refused'
          device: string | null
          why?: string
        }
      | {
          type: 'terminal'
          user: string
          device: string
          lane: string
          act: 'open' | 'take' | 'type'
          keys?: number
        },
  ): void
}

/** Which of the link routes a request is at, for `admit`. */
export type LinkDoor = 'ask' | 'poll'

/** How often a device is told to poll for its code: RFC 8628's default. */
export const POLL_INTERVAL_S = 5

export interface LinkServerOptions {
  backend: LinkBackend
  /**
   * The server's origin as devices name it in their proofs and the desk is
   * served from; where none is said, the loopback address it listens on.
   */
  origin?: string
  /** Where a person approves a code: `${approveAt}#${code}`. */
  approveAt?: string
  /** Every origin a browser's socket may come from; the server's own always. */
  origins?: readonly string[]
  /**
   * Whether a request from this address may go on, or how many seconds it
   * should wait. The link routes ask: `ask` for asking for a code and for the
   * desk's challenge and approve, which a guesser would hammer; `poll` for a
   * device waiting with its unguessable code, which must never spend the
   * allowance the person's approve needs — polls once counted beside asks, and
   * a device polling as it was told locked its own person out in ten seconds.
   */
  admit?: (address: string, door: LinkDoor) => true | { after: number }
  /**
   * The client's address a proxy gave for this connection, where one did — the
   * PROXY header on a socket only Caddy can open (`another`). Behind Caddy the
   * socket's own address is loopback for everybody, so `admit` would count one
   * allowance for the whole internet, and one guesser would spend the person's.
   */
  peerOf?: (socket: object) => string | undefined
  /** Routes the backend serves beside these: the desk, approving, revoking. True where it answered. */
  route?: (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>
  /**
   * What this server answers apart from everything else, by the request's
   * host: a preview's own origin (`@tade/server`'s `Previews`). Asked before
   * any route, the protocol's own included, and before any upgrade, so
   * nothing of the desk's or the protocol's is ever served at a host it takes.
   */
  aside?: AsideHosts
  clock?: () => number
  helloMs?: number
  sessionMs?: number
  /**
   * For a test: whether to drop the socket while a conversation's backlog is opening.
   * Asked before its first line (`lines` nought) and after each line, never after `caught`.
   * True closes the socket after the lines already written; the client can then open again.
   */
  dropConversation?: (opening: {
    id: string
    conversation: ConversationId
    lines: number
  }) => boolean
  /**
   * Until when a device may hold a session where something beside its key
   * decides it — a browser's passkey login, which lasts `passkey_hours` on a
   * Tade Server — or null where its key alone does. No session is minted past
   * it, and none at all once it has passed (`SESSION_REFUSED.login`), so a
   * browser whose login ran out signs nothing in until the person's passkey
   * logs it in again. Asked at every session, so a login is read as it is now.
   */
  loginUntil?: (device: Device) => number | null
  /**
   * The door a request reached the server at (`DoorAt`), for a server reached
   * at more than one, as a laptop's Away is. Asked only of a request its
   * embedding listener already held to its own door; where absent, every
   * request is at the one `origin`.
   */
  doorOf?: (req: IncomingMessage) => DoorAt
  /**
   * A device asked for a code (`/v1/devices/link`): told once it is waiting,
   * with the request it came on, for a server whose person approves somewhere
   * other than a desk — a laptop's window, by `claim`.
   */
  asked?: (code: string, ask: LinkAsk, req: IncomingMessage) => void
}

const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
const sameDigest = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** RFC 8628 §6.1: no vowels and no look-alikes, so a code reads aloud and is never a word. */
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'
const userCode = () =>
  Array.from(
    { length: 8 },
    (_, i) => (i === 4 ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)],
  ).join('')

interface Pending {
  ask: LinkAsk
  user: string
  fingerprint: string
  /** Digest of the secret the device polls with. */
  polls: string
  until: number
}

/** The most nonces one device may have outstanding: a client each, with room to spare. */
const NONCES_HELD = 16

/** Bytes buffered on a socket past which trace lines are dropped. */
const BEHIND = 1 << 20
/** How far behind a socket may be before a terminal's next look waits: a few looks, never a queue. */
const SHELL_BEHIND = 256 << 10
/** Past which the socket is closed with `bye('behind')`, to resume by cursor. */
export const FAR_BEHIND = 16 << 20

/** The least time between two `changed` nudges to one socket: a device glances at most once a second for them. */
export const CHANGED_MS = 1_000

export class LinkServer {
  readonly http: HttpServer
  /** Servers answering as `http` does, on sockets of their own (`another`). */
  private readonly others: HttpServer[] = []
  private readonly opts: LinkServerOptions
  private readonly backend: LinkBackend
  private readonly clock: () => number
  private readonly wss: WebSocketServer
  private readonly byId = new Map<string, Device>()
  private readonly pendingCodes = new Map<string, Pending>()
  /** The join tokens minted and not yet shown, by digest: when each lapses (`mintJoinToken`). */
  private readonly joinTokens = new Map<string, number>()
  private readonly approved = new Map<
    string,
    { device: string; user: string; until: number; label?: string }
  >()
  /** The names of nodes being enrolled now, so two at once are never both given one (`nodeNameFree`). */
  private readonly naming = new Set<string>()
  /**
   * Codes claimed and not yet decided, by the digest their device polls with,
   * each until it lapses. Claiming takes a code out before the passkey is looked
   * at, and enrolling writes to disk before `approved` has it: a poll in between
   * is still waiting, never told its code is gone while the approval goes through.
   */
  private readonly deciding = new Map<string, number>()
  /**
   * Each device's outstanding nonces, by nonce, each good until it is used or lapses. More than
   * one, because one device is often more than one client at once — a local window, and a
   * `tade server say` in a terminal beside it — and with one each, the second to ask took the
   * first's away, which its client could only read as the device being revoked.
   */
  private readonly nonces = new Map<string, Map<string, number>>()
  private readonly sessions = new Map<
    string,
    { device: string; user: string; at: number; until: number; bound: string }
  >()
  /**
   * When each device's last session was refused for its signature, until it is given one: what
   * tells a node that is running and refused from one that is not running at all. Only devices
   * this server knows, so it holds no more than they are.
   */
  private readonly refused = new Map<string, number>()
  private readonly peers = new Set<Peer>()
  private origin: string

  private constructor(opts: LinkServerOptions, devices: DeviceLine[]) {
    this.opts = opts
    this.backend = opts.backend
    this.clock = opts.clock ?? Date.now
    this.origin = opts.origin ?? 'http://127.0.0.1'
    for (const line of devices) {
      if (line.kind === 'linked') this.byId.set(line.device.id, { ...line.device })
      else {
        const one = this.byId.get(line.device)
        if (one) one.revoked = true
      }
    }
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME })
    this.http = this.answering()
  }

  /** An HTTP server that answers every route and the socket, as this one does. */
  private answering(): HttpServer {
    const server = createServer((req, res) => {
      this.request(req, res).catch((cause: unknown) => {
        if (!res.headersSent) send(res, 500, { why: 'the server failed answering this' })
        else res.end()
        this.backend.noted?.({ type: 'refused', device: null, why: String(cause).slice(0, 200) })
      })
    })
    server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head))
    return server
  }

  /**
   * Another server answering exactly as `http` does, for the caller to listen
   * with — the socket Caddy reaches, which reads a PROXY header first — and
   * closed with this one.
   */
  another(): HttpServer {
    const server = this.answering()
    this.others.push(server)
    return server
  }

  /** Open over a backend, with every device it was told of. */
  static async open(opts: LinkServerOptions): Promise<LinkServer> {
    return new LinkServer(opts, await opts.backend.devices())
  }

  /** Listen; the port it got. */
  listen(port: number, host = '127.0.0.1'): Promise<number> {
    return new Promise((resolve, reject) => {
      this.http.once('error', reject)
      this.http.listen(port, host, () => {
        const address = this.http.address()
        const got = typeof address === 'object' && address !== null ? address.port : port
        if (this.opts.origin === undefined) this.origin = `http://${host}:${got}`
        resolve(got)
      })
    })
  }

  /** The origin devices name in their proofs: the one said, or the loopback address it listens on. */
  get originNow(): string {
    return this.origin
  }

  /**
   * Answer one request another listener accepted and has already held to its
   * own door — a laptop's Away (`@tade/app`'s `away-link.ts`) — exactly as
   * `http` would: every route, the rate limit and the backend's own.
   */
  answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    return this.request(req, res).catch((cause: unknown) => {
      if (!res.headersSent) send(res, 500, { why: 'the server failed answering this' })
      else res.end()
      this.backend.noted?.({ type: 'refused', device: null, why: String(cause).slice(0, 200) })
    })
  }

  /** Take the socket of an upgrade another listener accepted and held to its own door, as `http` would. */
  take(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.upgrade(req, socket, head)
  }

  /**
   * The devices with a socket open now, each once: what an embedder asks
   * whether to let go of. A socket the server has said `bye` to is not one,
   * though its close may wait on a reader that has stopped reading.
   */
  connected(): string[] {
    const out = new Set<string>()
    for (const peer of this.peers) if (peer.device !== null && !peer.over) out.add(peer.device.id)
    return [...out]
  }

  /**
   * The devices with a socket open now that post their own notifications: a
   * hello that said `notices`, at a backend that decides them. What the
   * backend's beat decides for, as it decides for a phone's push token.
   */
  /**
   * What a glance would say has moved, for `user`'s devices (every one where null): each socket
   * whose hello said `changed` is nudged at once, or once `CHANGED_MS` has passed since its last.
   * The backend's own decision, on its beat; never a frame's. How many sockets will hear it.
   */
  changed(user: string | null = null): number {
    let told = 0
    for (const peer of this.peers) {
      if (peer.device === null || peer.over || !peer.nudged) continue
      if (user !== null && peer.device.user !== user) continue
      peer.nudge()
      told++
    }
    return told
  }

  noticed(): string[] {
    const out = new Set<string>()
    for (const peer of this.peers)
      if (peer.device !== null && !peer.over && peer.postsNotices) out.add(peer.device.id)
    return [...out]
  }

  /**
   * One notification for a device to post itself, down every socket it holds
   * that said `notices` (`notices.ts`): the backend's own decision, never asked
   * for by a frame. How many sockets it went down — nought for a device with
   * none open now, which a beat reads as not sent, so nothing is marked told.
   */
  notify(device: string, notice: PostedNotice): number {
    let sent = 0
    for (const peer of this.peers) {
      if (peer.device?.id !== device || peer.over || !peer.postsNotices) continue
      peer.out({ t: 'notice', notice })
      sent++
    }
    return sent
  }

  /**
   * The replies in `threads`, all the notification `device` posted last said, were read on another
   * device: told down every socket it holds that posts and reads `catchUp`. How many it went down.
   */
  clear(device: string, threads: readonly string[]): number {
    let sent = 0
    for (const peer of this.peers) {
      if (peer.device?.id !== device || peer.over || !peer.clearsNotices) continue
      peer.out({ t: 'clear', threads: threads.slice(0, 200) })
      sent++
    }
    return sent
  }

  /**
   * When this device last asked for a session and was refused it for its signature — its key, or
   * the origin it signed for, is not this server's — while it has been given none since; null
   * for none.
   */
  refusedAt(device: string): number | null {
    return this.refused.get(device) ?? null
  }

  /** Every device a user has, revoked ones included. */
  devicesOf(user: string): Device[] {
    return [...this.byId.values()].filter((one) => one.user === user)
  }

  /** What a person is shown before approving a code; null for none. */
  pendingCode(code: string): { label: string; kind: DeviceKind; fingerprint: string } | null {
    const one = this.pendingCodes.get(code)
    if (!one || this.clock() >= one.until) return null
    // A node is shown the name it will be given, which is not always the one it asked for.
    const label = one.ask.kind === 'node' ? this.nodeNameFree(one.ask.label) : one.ask.label
    return { label, kind: one.ask.kind, fingerprint: one.fingerprint }
  }

  /**
   * The name a node asking to be called `asked` is given: that, or — where a
   * linked node is called so already, or one is being enrolled under it — the
   * first of `asked-2`, `asked-3`, … that no node has. The fleet, the ledger
   * and a node's own journal all know a node by its name, so two answering to
   * one would be counted as one; and `tade node` calls every node `node`
   * unless told otherwise. A revoked node's name is free again.
   */
  private nodeNameFree(asked: string): string {
    const taken = new Set(this.naming)
    for (const one of this.byId.values())
      if (one.kind === 'node' && !one.revoked) taken.add(one.label)
    if (!taken.has(asked)) return asked
    for (let n = 2; ; n++) {
      const suffix = `-${n}`
      const name = `${asked.slice(0, 63 - suffix.length)}${suffix}`
      if (!taken.has(name)) return name
    }
  }

  /**
   * Take a code out, before anything about the approval is checked: whatever
   * comes of it, the code is gone. Its fingerprint, for the act the approval
   * must be bound to; null where there was no such code.
   */
  claim(code: string): {
    fingerprint: string
    /**
     * The approval decided: the device enrolled for whoever approved it —
     * `by`, the user whose passkey proved the approval, since every device is
     * one user's (design §8.4) — or nobody's where it was not approved.
     */
    finish: (approved: boolean, by?: string) => Promise<Device | null>
  } | null {
    const one = this.pendingCodes.get(code)
    this.pendingCodes.delete(code)
    if (!one || this.clock() >= one.until) return null
    this.deciding.set(one.polls, one.until)
    return {
      fingerprint: one.fingerprint,
      finish: async (yes, by) => {
        try {
          return await this.decide(by === undefined ? one : { ...one, user: by }, yes)
        } finally {
          this.deciding.delete(one.polls)
        }
      },
    }
  }

  private async decide(one: Pending, yes: boolean): Promise<Device | null> {
    if (!yes) {
      this.backend.noted?.({
        type: 'refused',
        device: null,
        why: 'a link code was not approved',
      })
      return null
    }
    return this.enrol(one.user, one.ask, one.polls)
  }

  /** A device enrolled directly: a browser that proved a passkey, or a test. */
  async enrol(user: string, ask: LinkAsk, polls: string | null = null): Promise<Device> {
    const key = publicKeyOf(ask.key)
    if (!key.ok) throw new Error(key.why)
    const label = ask.kind === 'node' ? this.nodeNameFree(ask.label) : ask.label
    const device: Device = {
      id: randomBytes(8).toString('hex'),
      user,
      kind: ask.kind,
      label,
      key: ask.key,
      linked: new Date(this.clock()).toISOString(),
      revoked: false,
    }
    if (ask.kind === 'node') this.naming.add(label)
    try {
      await this.backend.tellDevice({ kind: 'linked', device })
    } finally {
      this.naming.delete(label)
    }
    this.byId.set(device.id, device)
    if (polls !== null)
      this.approved.set(polls, {
        device: device.id,
        user,
        until: this.clock() + LINK_MS,
        // Said only where it is not what the device asked for, which an older device cannot read.
        ...(label !== ask.label ? { label } : {}),
      })
    this.backend.noted?.({ type: 'linked', device: device.id })
    return device
  }

  /** A session for a device, as if it had signed for one: for a browser that has just proved a passkey. */
  sessionFor(device: string): { token: string; until: string } {
    const one = this.byId.get(device)
    if (!one || one.revoked) throw new Error('no such device')
    return this.mintSession(one, null, this.door())
  }

  /** Revoke a device: told first, then every session it holds and every socket it has ends now. */
  async revoke(device: string): Promise<boolean> {
    const one = this.byId.get(device)
    if (!one || one.revoked) return false
    await this.backend.tellDevice({
      kind: 'revoked',
      device,
      at: new Date(this.clock()).toISOString(),
    })
    one.revoked = true
    for (const [key, session] of this.sessions)
      if (session.device === device) this.sessions.delete(key)
    for (const peer of this.peers) if (peer.device?.id === device) peer.bye('revoked')
    this.backend.noted?.({ type: 'revoked', device })
    return true
  }

  /**
   * Who a session token is, still; null where it is not one. For the backend's
   * own routes. `bound` is the door it was minted at (`DoorAt.bound`): an
   * embedder that takes a session at a door of its own asks it is that one.
   */
  sessionOf(token: string): { device: Device; at: number; until: number; bound: string } | null {
    const session = this.sessions.get(digest(token))
    if (!session || this.clock() >= session.until) return null
    const device = this.byId.get(session.device)
    return device && !device.revoked
      ? { device, at: session.at, until: session.until, bound: session.bound }
      : null
  }

  /** End every socket and stop listening. */
  async close(): Promise<void> {
    for (const peer of this.peers) peer.bye('closing')
    await new Promise<void>((resolve) => this.wss.close(() => resolve()))
    for (const server of [this.http, ...this.others]) {
      server.closeAllConnections()
      // One that never listened answers with an error, and is closed all the same.
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  private mintSession(
    device: Device,
    through: number | null,
    door: DoorAt,
  ): { token: string; until: string } {
    const token = randomBytes(32).toString('base64url')
    // Never past the device's login, where one decides it: the session ends with it.
    const login = this.loginOf(device, door)
    const until =
      through !== null
        ? through
        : Math.min(this.clock() + (this.opts.sessionMs ?? SESSION_MS), login ?? Infinity)
    for (const [key, session] of this.sessions)
      if (this.clock() >= session.until) this.sessions.delete(key)
    this.sessions.set(digest(token), {
      device: device.id,
      user: device.user,
      // When it was minted: off a laptop's own door, the moment the device
      // proved itself, which its login is measured from (`proven`).
      at: this.clock(),
      until,
      bound: door.bound,
    })
    return { token, until: new Date(until).toISOString() }
  }

  /** Until when a device may hold a session at a door: the door's own word, or the server's. */
  private loginOf(device: Device, door: DoorAt): number | null {
    const own = door.loginUntil ?? this.opts.loginUntil
    return own?.(device) ?? null
  }

  /** The door a request came in at: the embedder's answer, or the one origin. */
  private door(req?: IncomingMessage): DoorAt {
    const said = req === undefined ? undefined : this.opts.doorOf?.(req)
    return said ?? { origin: this.origin, bound: this.origin }
  }

  // --- HTTP ---

  private async request(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (this.opts.aside?.takes(req)) return this.opts.aside.request(req, res)
    const url = new URL(req.url ?? '/', this.origin)
    const path = url.pathname
    const post = req.method === 'POST'
    const address = this.opts.peerOf?.(req.socket) ?? req.socket.remoteAddress ?? ''
    if (post && (path.startsWith('/v1/devices/link') || path === JOIN_PATH) && this.opts.admit) {
      const door: LinkDoor = path === '/v1/devices/link/poll' ? 'poll' : 'ask'
      const admitted = this.opts.admit(address, door)
      if (admitted !== true)
        return send(
          res,
          429,
          { why: door === 'poll' ? 'slow_down' : 'too many tries from here; wait a minute' },
          { 'retry-after': String(admitted.after) },
        )
    }
    if (post && path === '/v1/devices/link') return this.linkAsk(req, res)
    if (post && path === JOIN_PATH) return this.join(req, res)
    if (post && path === '/v1/devices/link/poll') return this.linkPoll(req, res)
    if (post && path === '/v1/sessions/challenge') return this.challenge(req, res)
    if (post && path === '/v1/sessions') return this.session(req, res)
    if (post && path === LEAVE_PATH) return this.leave(req, res)
    if (post && path === ACT_PATH) return this.actOnce(req, res)
    if (this.opts.route && (await this.opts.route(req, res, url))) return
    send(res, 404, { why: 'no such route' })
  }

  private async linkAsk(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parsed = LinkAsk.safeParse(await bodyOf(req))
    if (!parsed.success) return send(res, 400, { why: 'malformed' })
    const key = publicKeyOf(parsed.data.key)
    if (!key.ok) return send(res, 400, { why: key.why })
    if (parsed.data.kind === 'browser')
      return send(res, 400, { why: 'a browser signs in with a passkey at the desk' })
    for (const [code, one] of this.pendingCodes)
      if (this.clock() >= one.until) this.pendingCodes.delete(code)
    for (const [polls, until] of this.deciding)
      if (this.clock() >= until) this.deciding.delete(polls)
    if (this.pendingCodes.size >= 32) return send(res, 429, { why: 'too many codes waiting' })
    let code = userCode()
    while (this.pendingCodes.has(code)) code = userCode()
    const secret = randomBytes(20).toString('base64url')
    const fingerprint = fingerprintOf(parsed.data.key)
    this.pendingCodes.set(code, {
      ask: parsed.data,
      user: this.ownerOf(),
      fingerprint,
      polls: digest(secret),
      until: this.clock() + LINK_MS,
    })
    const given: LinkGiven = {
      device_code: secret,
      user_code: code,
      approve: `${this.opts.approveAt ?? `${this.origin}/link`}#${code}`,
      fingerprint,
      interval: POLL_INTERVAL_S,
      expires_in: LINK_MS / 1000,
    }
    send(res, 201, given)
    this.opts.asked?.(code, parsed.data, req)
  }

  /**
   * A one-time token a node may join with (`POST /v1/devices/join`), in place
   * of a code a person approves: the person minted it, so that was the
   * approval. Kept as a digest, in memory only — a server that restarts has
   * none, and a new one is minted — and taken by the first join that shows it.
   */
  mintJoinToken(ms = JOIN_MS): { token: string; until: string } {
    const now = this.clock()
    for (const [held, until] of this.joinTokens) if (now >= until) this.joinTokens.delete(held)
    if (this.joinTokens.size >= 32)
      throw new Error('32 join tokens are waiting already: use one first')
    const token = `tj_${randomBytes(24).toString('base64url')}`
    this.joinTokens.set(digest(token), now + ms)
    return { token, until: new Date(now + ms).toISOString() }
  }

  private async join(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parsed = JoinAsk.safeParse(await bodyOf(req))
    if (!parsed.success) return send(res, 400, { why: 'malformed' })
    const key = publicKeyOf(parsed.data.key)
    if (!key.ok) return send(res, 400, { why: key.why })
    const held = digest(parsed.data.token)
    const until = this.joinTokens.get(held)
    // Taken whatever comes of it, so a token is shown once.
    this.joinTokens.delete(held)
    if (until === undefined || this.clock() >= until)
      return send(res, 410, {
        why: 'that join token was used, has lapsed, or was never minted here',
      })
    const device = await this.enrol(this.ownerOf(), {
      key: parsed.data.key,
      label: parsed.data.label,
      kind: 'node',
    })
    send(res, 201, {
      device: device.id,
      user: device.user,
      ...(device.label !== parsed.data.label ? { label: device.label } : {}),
    })
  }

  /** Personal mode: a device is its one user's, the owner's, until team mode says whose. */
  private ownerOf(): string {
    return 'u_1'
  }

  private async linkPoll(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const secret = (await bodyOf(req))?.device_code
    if (typeof secret !== 'string' || secret.length > 64)
      return send(res, 400, { why: 'malformed' })
    const polls = digest(secret)
    const yes = this.approved.get(polls)
    if (yes && this.clock() < yes.until) {
      this.approved.delete(polls) // answered once
      return send(res, 200, {
        device: yes.device,
        user: yes.user,
        ...(yes.label !== undefined ? { label: yes.label } : {}),
      })
    }
    for (const one of this.pendingCodes.values())
      if (sameDigest(one.polls, polls) && this.clock() < one.until)
        return send(res, 428, { why: 'authorization_pending' })
    const deciding = this.deciding.get(polls)
    if (deciding !== undefined && this.clock() < deciding)
      return send(res, 428, { why: 'authorization_pending' })
    send(res, 410, { why: 'expired_or_refused' })
  }

  private async challenge(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = (await bodyOf(req))?.device
    const device = typeof id === 'string' ? this.byId.get(id) : undefined
    if (!device || device.revoked) return send(res, 404, { why: SESSION_REFUSED.device })
    const nonce = randomBytes(32).toString('base64url')
    const now = this.clock()
    const held = this.nonces.get(device.id) ?? new Map<string, number>()
    for (const [one, until] of held) if (now >= until) held.delete(one)
    // Bounded, so asking again and again holds no more: the oldest goes first.
    while (held.size >= NONCES_HELD) held.delete(held.keys().next().value as string)
    held.set(nonce, now + NONCE_MS)
    this.nonces.set(device.id, held)
    send(res, 200, { nonce })
  }

  private async session(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const door = this.door(req)
    const minted = this.mintFrom(await bodyOf(req), door.lasting ?? 'session', door)
    if ('refused' in minted) return send(res, minted.status, { why: minted.refused })
    send(res, 201, { token: minted.token, until: new Date(minted.until).toISOString() })
  }

  /**
   * A session from a device's fresh proof — `/v1/sessions`' body — or why
   * not, in its words and status. **The one place a session is minted from a
   * proof**: `/v1/sessions` answers with it, and a server's Away
   * (`@tade/web`'s `linked-door.ts`) sets its cookie from it, so the passkey
   * login, the nonce and the signature are asked once, the same way, for both.
   */
  mintFrom(
    ask: unknown,
    lasting: 'session' | 'login' = 'session',
    door: DoorAt = this.door(),
  ): { token: string; until: number } | { refused: string; status: number } {
    const parsed = SessionAsk.safeParse(ask)
    if (!parsed.success) return { refused: 'malformed', status: 400 }
    const { device: id, nonce, signature } = parsed.data
    const device = this.byId.get(id)
    const held = this.nonces.get(id)
    const until = held?.get(nonce)
    held?.delete(nonce) // taken, whatever comes of it
    if (held?.size === 0) this.nonces.delete(id)
    // Said apart, because only a device that is gone is the end of its client: a nonce lost to a
    // restart, or lapsed, is asked for again.
    if (!device || device.revoked) return { refused: SESSION_REFUSED.device, status: 404 }
    if (until === undefined || this.clock() >= until)
      return { refused: SESSION_REFUSED.nonce, status: 401 }
    if (!signedBy(device.key, sessionProof(door.origin, id, nonce), signature)) {
      this.refused.set(id, this.clock())
      return { refused: SESSION_REFUSED.signature, status: 401 }
    }
    this.refused.delete(id)
    // A key that signs is not a login: a browser's ran out, and only its passkey mints again.
    const login = this.loginOf(device, door)
    if (login !== null && this.clock() >= login)
      return { refused: SESSION_REFUSED.login, status: 401 }
    // A page's cookie lasts its passkey login (`lasting: 'login'`): the page
    // cannot read it to mint again, and every request asks it again here, so
    // a revoke still ends it at the next one.
    const minted = this.mintSession(device, lasting === 'login' ? login : null, door)
    return { token: minted.token, until: Date.parse(minted.until) }
  }

  /** One session dropped, as signing out of a page does: the device keeps its link. */
  endSession(token: string): void {
    this.sessions.delete(digest(token))
  }

  /**
   * A device giving its own link up: revoked now, exactly as the desk revokes
   * one — told, every session and socket of it ended, and said in the
   * journal. Its session is the whole proof, since leaving only takes access
   * away; one that is not a session is refused and nothing changes.
   */
  private async leave(req: IncomingMessage, res: ServerResponse): Promise<void> {
    await bodyOf(req)
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const held = token === undefined ? null : this.sessionOf(token)
    if (held === null) return send(res, 401, { why: 'no_session' })
    await this.revoke(held.device.id)
    send(res, 200, { left: held.device.id })
  }

  /**
   * One act without the socket (`ACT_PATH`): a notification's action. Its
   * session is the whole of who it is, held to the door it was minted at as
   * a socket's `hello` is, so one minted where nothing more is asked is never
   * an act where a login is; then the backend's own `act`, exactly as a
   * socket's — the same verb table, key and `was` — with the door's word on
   * its `Asker`. Nothing about it is a second way in: what may not open a
   * socket here may not act here either.
   */
  private async actOnce(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await bodyOf(req)
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const held = token === undefined ? null : this.sessionOf(token)
    const door = this.door(req)
    if (held === null || held.bound !== door.bound) return send(res, 401, { why: 'no_session' })
    const parsed = ActOnce.safeParse(body)
    if (!parsed.success) return send(res, 400, { why: 'malformed' })
    const asker: Asker = {
      user: held.device.user,
      device: held.device.id,
      kind: held.device.kind,
      ...(door.said === undefined ? {} : { door: door.said }),
    }
    const { steerFiles, hands } = this.backend.capabilities
    // A device's files for an agent are taken only where its welcome would say so (`steerFiles`).
    if (
      parsed.data.verb === 'steer' &&
      namesFiles(parsed.data.body) &&
      !(steerFiles === true && hands === true && this.backend.hand !== undefined)
    )
      return send(res, 200, {
        outcome: null,
        again: false,
        refused: caps(this.backend).steerFiles ?? NO_STEER_FILES_HERE,
      })
    const shares = parsed.data.verb === SHARE_VERB
    if (shares && this.backend.capabilities.documentShares !== true)
      return send(res, 200, {
        outcome: null,
        again: false,
        refused: caps(this.backend).documentShares ?? NO_PAGE_HERE.documentShares,
      })
    if (
      editsShare(parsed.data.verb, parsed.data.body) &&
      this.backend.capabilities.shareEdits !== true
    )
      return send(res, 200, {
        outcome: null,
        again: false,
        refused: caps(this.backend).shareEdits ?? NO_SHARE_EDITS,
      })
    const acted: ActedOnce =
      shares || this.backend.capabilities.acts
        ? await this.backend.act(asker, parsed.data.verb, parsed.data.body)
        : {
            outcome: null,
            again: false,
            refused: this.backend.capabilities.why.acts ?? 'no acts here',
          }
    send(res, 200, acted)
  }

  // --- the socket ---

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.opts.aside?.takes(req)) return void this.opts.aside.upgrade(req, socket, head)
    const url = new URL(req.url ?? '/', this.origin)
    if (url.pathname !== LINK_PATH) return void socket.destroy()
    // A browser always says where its page came from; only the desk's own may open the socket.
    // Local Tade and nodes send none. The session in the first frame is what decides; this is
    // defence in depth against another site's page.
    const origin = req.headers.origin
    const door = this.door(req)
    const allowed = new Set([door.origin, ...(this.opts.origins ?? [])])
    if (origin !== undefined && !allowed.has(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n')
      return void socket.destroy()
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.serve(ws, door))
  }

  private serve(ws: WebSocket, door: DoorAt): void {
    const peer = new Peer(ws, this.backend, this.clock, door.said, this.opts.dropConversation)
    this.peers.add(peer)
    const helloBy = setTimeout(() => peer.bye('no_session'), this.opts.helloMs ?? HELLO_MS)
    ws.on('close', () => {
      clearTimeout(helloBy)
      peer.end()
      this.peers.delete(peer)
    })
    ws.on('error', () => peer.end())
    ws.on('message', (data, binary) => {
      if (binary) return peer.typed(data as Buffer)
      let frame: ClientFrame
      try {
        frame = ClientFrame.parse(JSON.parse(String(data)))
      } catch {
        return peer.bye('malformed')
      }
      if (peer.device === null) {
        clearTimeout(helloBy)
        if (frame.t !== 'hello') return peer.bye('no_session')
        const session = this.sessions.get(digest(frame.session))
        const device = session ? this.byId.get(session.device) : undefined
        // Minted at another door is no session here: never carried past a login this door asks.
        if (!session || !device || device.revoked || session.bound !== door.bound)
          return peer.bye('no_session')
        if (this.clock() >= session.until) return peer.bye('expired')
        return peer.welcome(device, session.until, {
          place: frame.caps.hub === true,
          tells: frame.caps.tells === true,
          views: frame.caps.views === true,
          reads: frame.caps.reads === true,
          shares: frame.caps.shares === true,
          startSizes: frame.caps.startSizes === true,
          asks: frame.caps.asks === true,
          reasons: frame.caps.reasons === true,
          documents: frame.caps.documents === true,
          looseDocuments: frame.caps.looseDocuments === true,
          documentGallery: frame.caps.documentGallery === true,
          documentFiles: frame.caps.documentFiles === true,
          documentVersions: frame.caps.documentVersions === true,
          handedOver: frame.caps.handedOver === true,
          todos: frame.caps.todos === true,
          vitals: frame.caps.vitals === true,
          places: frame.caps.places === true,
          limits: frame.caps.limits === true,
          spend: frame.caps.spend === true,
          machine: frame.caps.machine === true,
          checkRows: frame.caps.checkRows === true,
          inboxSays: frame.caps.inboxSays === true,
          jobs: frame.caps.jobs === true,
          jobsDetail: frame.caps.jobsDetail === true,
          asksSets: frame.caps.asksSets === true,
          foot: frame.caps.foot === true,
          talks: frame.caps.talks === true,
          models: frame.caps.models === true,
          figures: frame.caps.figures === true,
          conflicts: frame.caps.conflicts === true,
          queuedPages: frame.caps.queuedPages === true,
          finishSaid: frame.caps.finishSaid === true,
          origin: frame.caps.origin === true,
          createdAt: frame.caps.createdAt === true,
          waitingParts: frame.caps.waitingParts === true,
          taskWaits: frame.caps.taskWaits === true,
          gateLooks: frame.caps.gateLooks === true,
          inThread: frame.caps.inThread === true,
          earlier: frame.caps.earlier === true,
          todoParts: frame.caps.todoParts === true,
          todoWork: frame.caps.todoWork === true,
          todoKept: frame.caps.todoKept === true,
          todoLeftOut: frame.caps.todoLeftOut === true,
          shareEdits: frame.caps.shareEdits === true,
          inbox: frame.caps.inbox === true,
          queuePresses: frame.caps.queuePresses === true,
          attachments: frame.caps.attachments === true,
          threadModels: frame.caps.threadModels === true,
          threadOwners: frame.caps.threadOwners === true,
          channelStream: frame.caps.channelStream === true,
          threadUpdates: frame.caps.threadUpdates === true,
          catchUp: frame.caps.catchUp === true,
          notices: frame.caps.notices === true,
          toolPreview: frame.caps.toolPreview === true,
          answers: frame.caps.answers === true,
          sides: frame.caps.sides === true,
          spans: frame.caps.spans === true,
          changed: frame.caps.changed === true,
        })
      }
      if (frame.t === 'hello') return peer.bye('malformed')
      if (frame.t === 'renew') {
        // Only a session of this same device moves this socket's end; anything else ends it.
        const session = this.sessions.get(digest(frame.session))
        const device = session ? this.byId.get(session.device) : undefined
        if (
          !session ||
          !device ||
          device.revoked ||
          device.id !== peer.device.id ||
          session.bound !== door.bound
        )
          return peer.bye('no_session')
        if (this.clock() >= session.until) return peer.bye('expired')
        return peer.renew(session.until)
      }
      void peer.frame(frame).catch((cause: unknown) => {
        // The backend threw rather than answering: said, and the device redials and resumes.
        this.backend.noted?.({
          type: 'refused',
          device: peer.device?.id ?? null,
          why: String(cause).slice(0, 200),
        })
        peer.bye('closing')
      })
    })
  }
}

/** One device's socket. */
class Peer {
  device: Device | null = null
  private readonly ws: WebSocket
  private readonly backend: LinkBackend
  private readonly clock: () => number
  private readonly dropConversation: LinkServerOptions['dropConversation']
  private readonly following = new Map<string, Following>()
  private readonly lanes = new Map<
    number,
    { side: TerminalSide; mode: 'watch' | 'take'; lane: string }
  >()
  /** Lanes this socket's node carries for the server, by the channel the server gave each. */
  private readonly nodeLanes = new Map<number, NodeLane>()
  private readonly attaching = new Map<number, (refused: string | null) => void>()
  /** Channels handed out to a terminal still being opened. */
  private readonly reserved = new Set<number>()
  /** Which of `following` are terminals (`follow`), counted against `SHELL_FOLLOWS_MOST`. */
  private readonly shellIds = new Set<string>()
  private readonly asking = new Map<
    string,
    { verb: NodeVerb; resolve: (body: unknown) => void; reject: (error: Error) => void }
  >()
  private asked = 0
  /** Tool calls this socket's node made that are still running, by the call's id: what `uncall` stops. */
  private readonly calls = new Map<string, AbortController>()
  /** Lent tools this socket's local Tade called that are still running: stopped when it goes. */
  private readonly uses = new Map<string, AbortController>()
  private left: (() => void) | null = null
  /** What a backend holds of this socket's local Tade as a place, let go of when it ends. */
  private placeLeft: (() => void) | null = null
  /** Whether this socket's hello offered it as a place (`hub`). */
  private offersPlace = false
  /** Whether this socket's hello said it takes words for its orchestrator (`tells`). */
  private offersTells = false
  /** Whether this socket's hello said it posts its own notifications (`notices`). */
  private offersNotices = false
  /** Older clients read a tool line's `call` as unknown detail; sent only to one that reads answers. */
  private readsAnswers = false
  /** Whether this socket's hello said it reads a `changed` nudge, and when it was last sent one. */
  private offersChanged = false
  private changedAt = 0
  private changedDue: ReturnType<typeof setTimeout> | null = null
  /** Whether this socket's hello said it answers a look at one of its agents (`views`). */
  private offersViews = false
  /** Whether this socket's hello said it answers a read of its own halves (`reads`). */
  private offersReads = false
  /** Whether this socket's hello said it puts its shares up and answers a reader (`shares`). */
  private offersShares = false
  /** The shares this socket's place has put up since its last whole list, while it says `more`. */
  private sharesComing: PlaceShare[] = []
  /** Older clients read size choices on a strict `looked` frame as malformed. */
  private readsStartSizes = false
  /** Older clients read the questions on a strict `glanced` frame as malformed (`asks`). */
  private readsAsks = false
  /** Older clients read the documents on a strict `glanced` frame as malformed (`documents`). */
  private readsDocuments = false
  /** Whether its device reads the files beside the documents (`looseDocuments`), which no other is told of. */
  private readsLooseDocuments = false
  /** Whether its device reads the gallery (`documentGallery`): the pictures, a set, and the two reads. */
  private readsDocumentGallery = false
  /** Whether its device opens a film or a PDF (`documentFiles`), by the two reads no other is answered. */
  private readsDocumentFiles = false
  /** Whether its device reads the versions of a document (`documentVersions`), which no other is answered. */
  private readsDocumentVersions = false
  /** Whether its device lists what a task handed over (`handedOver`), and reads `GlanceWaiting.about`. */
  private readsHandedOver = false
  /** Whether its device reads the machine's to-do list (`todos`), which no other is sent. */
  private readsTodos = false
  /** Older clients read an agent's vitals on a strict `glanced` frame's task as malformed (`vitals`). */
  private readsVitals = false
  /** Older clients read the places, plan limits and spend on a strict `glanced` frame as malformed. */
  private readsPlaces = false
  private readsLimits = false
  private readsSpend = false
  /** Older clients read a task's machine, other places' tasks and check rows on a strict `glanced` frame as malformed. */
  private readsMachine = false
  private readsCheckRows = false
  private readsInboxSays = false
  private readsJobs = false
  private readsJobsDetail = false
  private readsAsksSets = false
  private readsFoot = false
  private readsTalks = false
  private readsModels = false
  private readsFigures = false
  private readsConflicts = false
  private readsQueuedPages = false
  private readsFinishSaid = false
  private readsOrigin = false
  private readsCreatedAt = false
  private readsWaitingParts = false
  private readsTaskWaits = false
  /** Older clients read a row's gate words on a strict `glanced` frame, and a `gate looks` read, as malformed (`gateLooks`). */
  private readsGateLooks = false
  /** Older clients read `Message.inThread` as malformed (`inThread`). */
  private readsInThread = false
  /** Whether its hello says it opens a conversation on its newest lines (`earlier`). */
  private readsEarlier = false
  /** Older clients read `TodoSaid.part` as malformed, and an older Tade refuses to be asked it (`todoParts`). */
  private readsTodoParts = false
  /** Older clients read `TodoSaid.work` as malformed, and an older Tade refuses to be asked it (`todoWork`). */
  private readsTodoWork = false
  /** Older clients read `TodoWorkSaid.kept` as malformed, and an older Tade refuses to be asked it (`todoKept`). */
  private readsTodoKept = false
  /** Older clients read `TodosSaid.leftOut` as malformed, and an older Tade refuses to be asked it. */
  private readsTodoLeftOut = false
  /** Older clients read `DocumentShareSaid.picks` as malformed (`shareEdits`). */
  private readsShareEdits = false
  /** Whether its device reads the whole Inbox on a glance (`inbox`), which no other is sent. */
  private readsInbox = false
  /** Whether its device reads a look's whole-project presses (`queuePresses`), which no other is sent. */
  private readsQueuePresses = false
  /** Whether its device reads what went with a message (`Message.files`), which no other is sent. */
  private readsAttachments = false
  /** Whether its device reads threads' second shape (`threadModels`), which no other is sent. */
  private readsThreadModels = false
  /** Whether its device reads whose a channel is (`threadOwners`), which no other is sent. */
  private readsThreadOwners = false
  /** Whether its device reads a channel as its messages (`channelStream`), which no other is sent. */
  private readsChannelStream = false
  /** Whether its device reads how a thread's work goes (`threadUpdates`), which no other is sent. */
  private readsThreadUpdates = false
  /** Whether its device reads what is new across the channels (`catchUp`), which no other is sent. */
  private readsCatchUp = false
  /** Older clients read a `code` on a strict `refused` or `closed` frame as malformed (`reasons`). */
  private readsReasons = false
  private readsToolPreview = false
  /** Older clients read a schedule's `thread` on a strict `looked` frame as malformed (`sides`). */
  private readsSides = false
  /** Older clients read `spans` and `language` on a strict answer as malformed (`spans`). */
  private readsSpans = false
  /** Verbs relayed down to this socket's local Tade and not yet answered, by the frame's id. */
  private readonly relaying = new Map<
    string,
    { resolve: (relayed: Relayed) => void; reject: (error: Error) => void }
  >()
  private relayed = 0
  /** Looks relayed down to this socket's local Tade and not yet answered, by the frame's id. */
  private readonly viewing = new Map<
    string,
    { resolve: (viewed: Viewed) => void; reject: (error: Error) => void }
  >()
  /** Reads relayed down to this socket's local Tade and not yet answered, by the frame's id. */
  private readonly reading = new Map<
    string,
    { resolve: (readed: Readed) => void; reject: (error: Error) => void }
  >()
  /** Readers' reads of a share relayed down to this socket's local Tade and not yet answered. */
  private readonly sharing = new Map<
    string,
    { resolve: (readed: Readed) => void; reject: (error: Error) => void }
  >()
  private expiry: ReturnType<typeof setTimeout> | null = null
  private ended = false
  /** Whether this socket is over: said `bye` to, or closed. */
  get over(): boolean {
    return this.ended
  }
  /** Trace lines this socket was too far behind to be sent. */
  dropped = 0

  /** What the embedding listener's door decided of the request that opened this socket. */
  private readonly door: unknown

  constructor(
    ws: WebSocket,
    backend: LinkBackend,
    clock: () => number,
    door: unknown,
    dropConversation: LinkServerOptions['dropConversation'],
  ) {
    this.ws = ws
    this.backend = backend
    this.clock = clock
    this.door = door
    this.dropConversation = dropConversation
  }

  private get asker(): Asker {
    const device = this.device as Device
    return {
      user: device.user,
      device: device.id,
      kind: device.kind,
      ...(this.door === undefined ? {} : { door: this.door }),
    }
  }

  out(frame: ServerFrame): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(frame))
  }

  bye(why: Bye): void {
    if (this.ended) return
    this.out({ t: 'bye', why })
    this.ws.close(BYE_CODE, why)
    this.end()
  }

  /** Close after what is already written; the socket's `close` event ends the peer. */
  private dropSocket(): void {
    if (this.ended || this.ws.readyState !== this.ws.OPEN) return
    // A newest-lines backlog can still be inside `follow`: ending the peer here could close
    // its placeholder before the real follower replaces it. The close event comes afterwards.
    this.ws.close(BYE_CODE, 'closing')
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    if (this.expiry) clearTimeout(this.expiry)
    if (this.changedDue !== null) clearTimeout(this.changedDue)
    for (const one of this.following.values()) one.close()
    this.following.clear()
    for (const lane of this.lanes.values()) lane.side.close()
    this.lanes.clear()
    // A node gone: every question it had not answered fails, and every lane it carried ends.
    for (const one of this.asking.values()) one.reject(new Error('the node’s link dropped'))
    this.asking.clear()
    for (const done of this.attaching.values()) done(NODE_DROPPED)
    this.attaching.clear()
    for (const lane of this.nodeLanes.values()) {
      letGo(lane)
      lane.ended(NODE_DROPPED, 'node_dropped')
    }
    this.nodeLanes.clear()
    // And every tool it had called is given up, as its `uncall` gives one up:
    // the node has rejected them, so nothing would read what they came to.
    for (const giving of this.calls.values()) giving.abort()
    this.calls.clear()
    for (const using of this.uses.values()) using.abort()
    this.uses.clear()
    this.left?.()
    this.left = null
    // A local Tade gone: every verb relayed to it and not answered may have
    // been done there, so it is not known — never not done.
    for (const one of this.relaying.values())
      one.reject(new Error('the link to that Tade dropped before it answered'))
    this.relaying.clear()
    for (const one of this.viewing.values())
      one.reject(new Error('the link to that Tade dropped before it answered'))
    this.viewing.clear()
    for (const one of this.reading.values())
      one.reject(new Error('the link to that Tade dropped before it answered'))
    this.reading.clear()
    for (const one of this.sharing.values())
      one.reject(new Error('the link to that Tade dropped before it answered'))
    this.sharing.clear()
    this.placeLeft?.()
    this.placeLeft = null
  }

  welcome(
    device: Device,
    until: number,
    offers: {
      place: boolean
      tells: boolean
      views: boolean
      reads?: boolean
      shares?: boolean
      startSizes?: boolean
      asks?: boolean
      reasons?: boolean
      documents?: boolean
      looseDocuments?: boolean
      documentGallery?: boolean
      documentFiles?: boolean
      documentVersions?: boolean
      handedOver?: boolean
      todos?: boolean
      vitals?: boolean
      places?: boolean
      limits?: boolean
      spend?: boolean
      machine?: boolean
      checkRows?: boolean
      inboxSays?: boolean
      jobs?: boolean
      jobsDetail?: boolean
      asksSets?: boolean
      foot?: boolean
      talks?: boolean
      models?: boolean
      figures?: boolean
      conflicts?: boolean
      /** Whether it puts what a queued piece's page says on a glance (`GlanceQueued.page`). */
      queuedPages?: boolean
      finishSaid?: boolean
      origin?: boolean
      createdAt?: boolean
      waitingParts?: boolean
      taskWaits?: boolean
      gateLooks?: boolean
      inThread?: boolean
      earlier?: boolean
      todoParts?: boolean
      todoWork?: boolean
      todoKept?: boolean
      todoLeftOut?: boolean
      shareEdits?: boolean
      inbox?: boolean
      queuePresses?: boolean
      attachments?: boolean
      threadModels?: boolean
      threadOwners?: boolean
      channelStream?: boolean
      threadUpdates?: boolean
      catchUp?: boolean
      notices?: boolean
      toolPreview?: boolean
      sides?: boolean
      spans?: boolean
      changed?: boolean
      answers?: boolean
    } = {
      place: false,
      tells: false,
      views: false,
    },
  ): void {
    this.device = device
    this.offersPlace = offers.place
    this.offersTells = offers.tells
    this.offersViews = offers.views
    this.offersReads = offers.reads === true
    this.offersShares = offers.shares === true
    this.offersChanged = offers.changed === true
    this.readsStartSizes = offers.startSizes === true
    this.readsAsks = offers.asks === true
    this.readsDocuments = offers.documents === true
    this.readsLooseDocuments = offers.looseDocuments === true
    this.readsDocumentGallery = offers.documentGallery === true
    this.readsDocumentFiles = offers.documentFiles === true
    this.readsDocumentVersions = offers.documentVersions === true
    this.readsHandedOver = offers.handedOver === true
    this.readsTodos = offers.todos === true
    this.readsVitals = offers.vitals === true
    this.readsPlaces = offers.places === true
    this.readsLimits = offers.limits === true
    this.readsSpend = offers.spend === true
    this.readsMachine = offers.machine === true
    this.readsCheckRows = offers.checkRows === true
    this.readsInboxSays = offers.inboxSays === true
    this.readsJobs = offers.jobs === true
    this.readsJobsDetail = offers.jobsDetail === true
    this.readsAsksSets = offers.asksSets === true
    this.readsFoot = offers.foot === true
    this.readsTalks = offers.talks === true
    this.readsModels = offers.models === true
    this.readsFigures = offers.figures === true
    this.readsConflicts = offers.conflicts === true
    this.readsQueuedPages = offers.queuedPages === true
    this.readsFinishSaid = offers.finishSaid === true
    this.readsOrigin = offers.origin === true
    this.readsCreatedAt = offers.createdAt === true
    this.readsWaitingParts = offers.waitingParts === true
    this.readsTaskWaits = offers.taskWaits === true
    this.readsGateLooks = offers.gateLooks === true
    this.readsInThread = offers.inThread === true
    this.readsEarlier = offers.earlier === true
    this.readsTodoParts = offers.todoParts === true
    this.readsTodoWork = offers.todoWork === true
    this.readsTodoKept = offers.todoKept === true
    this.readsTodoLeftOut = offers.todoLeftOut === true
    this.readsShareEdits = offers.shareEdits === true
    this.readsInbox = offers.inbox === true
    this.readsQueuePresses = offers.queuePresses === true
    this.readsAttachments = offers.attachments === true
    this.readsThreadModels = offers.threadModels === true
    this.readsThreadOwners = offers.threadOwners === true
    this.readsChannelStream = offers.channelStream === true
    this.readsThreadUpdates = offers.threadUpdates === true
    this.readsCatchUp = offers.catchUp === true
    this.readsReasons = offers.reasons === true
    this.readsToolPreview = offers.toolPreview === true
    this.readsAnswers = offers.answers === true
    this.readsSides = offers.sides === true
    this.readsSpans = offers.spans === true
    this.offersNotices = offers.notices === true
    const caps = this.backend.capabilities
    this.expireAt(until)
    this.out({
      t: 'welcome',
      v: PROTOCOL,
      user: device.user,
      device: device.id,
      epoch: this.backend.epoch(),
      until: new Date(until).toISOString(),
      caps: {
        streams: true,
        says: caps.says,
        acts: caps.acts,
        terminal: this.offersTerminal === true,
        shells: this.showsShells,
        node: this.isNode,
        turns: caps.turns === true && this.backend.interrupt !== undefined,
        looks: caps.looks === true && this.backend.look !== undefined,
        glances: caps.glances === true && this.backend.glance !== undefined,
        places: this.saysOnGlance('places'),
        limits: this.saysOnGlance('limits'),
        spend: this.saysOnGlance('spend'),
        machine: this.saysOnGlance('machine'),
        checkRows: this.saysOnGlance('checkRows'),
        inboxSays: this.saysOnGlance('inboxSays'),
        jobs: this.saysOnGlance('jobs'),
        jobsDetail: this.saysOnGlance('jobs') && this.saysOnGlance('jobsDetail'),
        asksSets: this.saysOnGlance('asksSets'),
        foot: this.saysOnGlance('foot'),
        talks: this.saysOnGlance('talks'),
        models: this.saysOnGlance('models'),
        figures: this.saysOnGlance('figures'),
        conflicts: this.saysOnGlance('conflicts'),
        queuedPages: this.saysOnGlance('queuedPages'),
        finishSaid: this.saysOnGlance('finishSaid'),
        origin: this.saysOnGlance('origin'),
        createdAt: this.saysOnGlance('createdAt'),
        waitingParts: this.saysOnGlance('waitingParts'),
        taskWaits: this.saysOnGlance('taskWaits'),
        inThread: this.saysInThread,
        earlier: this.saysEarlier,
        todoParts: this.saysTodoParts,
        todoWork: this.saysTodoWork,
        todoKept: this.saysTodoKept,
        todoLeftOut: this.saysTodoLeftOut,
        shareEdits: this.saysShareEdits,
        inbox: this.saysOnGlance('inbox'),
        menus: this.readsOwnMenus,
        trees: this.readsOwn('trees'),
        usage: this.readsOwn('usage'),
        spans: this.colours,
        ...Object.fromEntries(PAGE_CAPS.map((cap) => [cap, this.readsPage(cap)])),
        changed:
          this.backend.capabilities.changed === true &&
          this.backend.capabilities.glances === true &&
          !this.isNode,
        queuePresses: this.saysQueuePresses,
        machines: caps.machines === true && this.backend.machines !== undefined,
        tools: this.lendsTools,
        peeks: caps.peeks === true && this.backend.peek !== undefined,
        pushes: this.takesPushes,
        notices: this.postsNotices,
        renew: true,
        background: true,
        turnExternal: true,
        hub: this.isPlace,
        tells: this.relaysTells,
        views: this.relaysViews,
        reads: this.relaysReads,
        shares: this.keepsShares,
        picks: this.takesPicks,
        work: this.readsOwnWork,
        documents: this.readsOwnDocuments,
        looseDocuments: this.listsLooseDocuments,
        documentGallery: this.drawsDocumentGallery,
        documentFiles: this.sendsDocumentFiles,
        documentVersions: this.keepsDocumentVersions,
        handedOver: this.listsHandedOver,
        todos: this.saysTodos,
        commits: this.readsOwnCommits,
        hunks: this.readsOwnHunks,
        settings: this.readsOwnSettings,
        cards: this.readsOwnCards,
        linkEdits: this.editsOwnLinks,
        threadCommands: this.takesThreadCommands,
        groupPages: this.readsOwnGroups,
        sides: this.readsOwnSides,
        threads: this.readsOwnThreads,
        attachments: this.readsOwnAttachments,
        hands: this.takesHands,
        steerFiles: this.takesSteerFiles,
        threadModels: this.saysThreadModels,
        threadOwners: this.saysThreadOwners,
        channelStream: this.saysChannelStream,
        threadUpdates: this.saysThreadUpdates,
        catchUp: this.saysCatchUp,
        toolPreview: this.saysToolPreview,
        always: caps.always === true && caps.acts,
        holds: true,
      },
      why: {
        ...(this.isNode
          ? {}
          : {
              node:
                device.kind !== 'node'
                  ? 'only a device linked as a node is asked to run boxes'
                  : 'this server takes no nodes',
            }),
        ...(this.isPlace
          ? {}
          : {
              hub:
                this.backend.capabilities.hub !== true || this.backend.place === undefined
                  ? 'this server holds no local Tade as a place on its rail'
                  : 'only a local Tade that offers itself is a place on this server’s rail',
            }),
        ...(this.relaysTells ? {} : { tells: NO_TELLS }),
        ...(this.relaysViews ? {} : { views: NO_VIEWS }),
        ...(this.relaysReads ? {} : { reads: NO_READS }),
        ...(this.keepsShares ? {} : { shares: NO_SHARES }),
        ...(this.takesPicks ? {} : { picks: caps.why.picks ?? NO_PICKS }),
        ...(this.readsOwnWork ? {} : { work: NO_WORK_HERE }),
        ...(this.readsOwnDocuments ? {} : { documents: caps.why.documents ?? NO_DOCUMENTS_HERE }),
        ...(this.listsLooseDocuments
          ? {}
          : { looseDocuments: caps.why.looseDocuments ?? NO_LOOSE_DOCUMENTS }),
        ...(this.drawsDocumentGallery
          ? {}
          : {
              documentGallery:
                caps.why.documentGallery ?? caps.why.documents ?? NO_DOCUMENT_GALLERY,
            }),
        ...(this.sendsDocumentFiles
          ? {}
          : {
              documentFiles: caps.why.documentFiles ?? caps.why.documents ?? NO_DOCUMENT_FILES,
            }),
        ...(this.keepsDocumentVersions
          ? {}
          : {
              documentVersions:
                caps.why.documentVersions ?? caps.why.documents ?? NO_DOCUMENT_VERSIONS,
            }),
        ...(this.listsHandedOver
          ? {}
          : { handedOver: caps.why.handedOver ?? caps.why.documents ?? NO_HANDED_OVER }),
        ...(this.saysTodos
          ? {}
          : {
              todos: this.readsOwnTodos ? NO_TODOS_DEVICE : (caps.why.todos ?? NO_TODOS_HERE),
            }),
        ...(this.readsOwnCommits ? {} : { commits: caps.why.commits ?? NO_COMMITS_HERE }),
        ...(this.readsOwnHunks ? {} : { hunks: caps.why.hunks ?? NO_HUNKS_HERE }),
        ...(this.readsOwnSettings ? {} : { settings: caps.why.settings ?? NO_SETTINGS_HERE }),
        ...(this.readsOwnCards ? {} : { cards: caps.why.cards ?? NO_CARDS_HERE }),
        ...(this.editsOwnLinks ? {} : { linkEdits: caps.why.linkEdits ?? NO_LINK_EDITS_HERE }),
        ...(this.takesThreadCommands
          ? {}
          : { threadCommands: caps.why.threadCommands ?? NO_THREAD_COMMANDS_HERE }),
        ...(this.readsOwnGroups ? {} : { groupPages: caps.why.groupPages ?? NO_GROUP_PAGES_HERE }),
        ...(this.readsOwnSides ? {} : { sides: caps.why.sides ?? NO_SIDES_HERE }),
        ...(this.showsShells ? {} : { shells: caps.why.shells ?? NO_SHELLS_HERE }),
        ...(this.offersTerminal === true
          ? {}
          : { terminal: this.offersTerminal || (caps.why.terminal ?? 'no terminals here') }),
        ...(this.readsOwnThreads ? {} : { threads: caps.why.threads ?? NO_THREADS_HERE }),
        ...(this.readsOwnAttachments
          ? {}
          : { attachments: caps.why.attachments ?? NO_ATTACHMENTS_HERE }),
        ...(this.saysThreadModels
          ? {}
          : { threadModels: caps.why.threadModels ?? NO_THREAD_MODELS_HERE }),
        ...(this.saysThreadOwners
          ? {}
          : { threadOwners: caps.why.threadOwners ?? NO_THREAD_OWNERS_HERE }),
        ...(this.saysChannelStream
          ? {}
          : { channelStream: caps.why.channelStream ?? NO_CHANNEL_STREAM_HERE }),
        ...(this.saysThreadUpdates
          ? {}
          : { threadUpdates: caps.why.threadUpdates ?? NO_THREAD_UPDATES_HERE }),
        ...(this.saysCatchUp ? {} : { catchUp: caps.why.catchUp ?? NO_CATCH_UP_HERE }),
        ...(this.takesHands ? {} : { hands: caps.why.hands ?? NO_HANDS_HERE }),
        ...(this.takesSteerFiles
          ? {}
          : { steerFiles: caps.why.steerFiles ?? caps.why.hands ?? NO_STEER_FILES_HERE }),
        ...(this.saysToolPreview
          ? {}
          : { toolPreview: caps.why.toolPreview ?? NO_TOOL_PREVIEW_HERE }),
        ...(caps.always === true && caps.acts ? {} : { always: caps.why.always ?? NO_ALWAYS }),
        ...(this.saysOnGlance('places') ? {} : { places: caps.why.places ?? NO_PLACES }),
        ...(this.saysOnGlance('limits') ? {} : { limits: caps.why.limits ?? NO_LIMITS }),
        ...(this.saysOnGlance('spend') ? {} : { spend: caps.why.spend ?? NO_SPEND }),
        ...(this.saysOnGlance('machine') ? {} : { machine: caps.why.machine ?? NO_MACHINE }),
        ...(this.saysOnGlance('checkRows')
          ? {}
          : { checkRows: caps.why.checkRows ?? NO_CHECK_ROWS }),
        ...(this.saysOnGlance('inboxSays')
          ? {}
          : { inboxSays: caps.why.inboxSays ?? NO_INBOX_SAYS }),
        ...(this.saysOnGlance('jobs') ? {} : { jobs: caps.why.jobs ?? NO_JOBS }),
        ...(this.saysOnGlance('jobs') && this.saysOnGlance('jobsDetail')
          ? {}
          : { jobsDetail: caps.why.jobsDetail ?? NO_JOBS_DETAIL }),
        ...(this.saysOnGlance('asksSets') ? {} : { asksSets: caps.why.asksSets ?? NO_ASKS_SETS }),
        ...(this.saysOnGlance('foot') ? {} : { foot: caps.why.foot ?? NO_FOOT }),
        ...(this.saysOnGlance('talks') ? {} : { talks: caps.why.talks ?? NO_TALKS }),
        ...(this.saysOnGlance('models') ? {} : { models: caps.why.models ?? NO_MODELS }),
        ...(this.saysOnGlance('figures') ? {} : { figures: caps.why.figures ?? NO_FIGURES }),
        ...(this.saysOnGlance('conflicts')
          ? {}
          : { conflicts: caps.why.conflicts ?? NO_CONFLICTS }),
        ...(this.saysOnGlance('queuedPages')
          ? {}
          : { queuedPages: caps.why.queuedPages ?? NO_QUEUED_PAGES }),
        ...(this.saysOnGlance('finishSaid')
          ? {}
          : { finishSaid: caps.why.finishSaid ?? NO_FINISH_SAID }),
        ...(this.saysOnGlance('origin') ? {} : { origin: caps.why.origin ?? NO_ORIGIN }),
        ...(this.saysOnGlance('createdAt')
          ? {}
          : { createdAt: caps.why.createdAt ?? NO_CREATED_AT }),
        ...(this.saysOnGlance('waitingParts')
          ? {}
          : { waitingParts: caps.why.waitingParts ?? NO_WAITING_PARTS }),
        ...(this.saysOnGlance('taskWaits')
          ? {}
          : { taskWaits: caps.why.taskWaits ?? NO_TASK_WAITS }),
        ...(this.saysInThread ? {} : { inThread: caps.why.inThread ?? NO_IN_THREAD }),
        ...(this.saysEarlier ? {} : { earlier: caps.why.earlier ?? NO_EARLIER }),
        ...(this.saysTodoParts
          ? {}
          : {
              todoParts:
                caps.why.todoParts ??
                (this.readsOwnTodos && !this.readsTodos
                  ? NO_TODOS_DEVICE
                  : (caps.why.todos ?? NO_TODO_PARTS)),
            }),
        ...(this.saysTodoWork
          ? {}
          : {
              todoWork:
                caps.why.todoWork ??
                (this.readsOwnTodos && !this.readsTodos
                  ? NO_TODOS_DEVICE
                  : (caps.why.todos ?? NO_TODO_WORK)),
            }),
        ...(this.saysTodoKept
          ? {}
          : {
              todoKept:
                caps.why.todoKept ??
                (!this.readsOwnTodos
                  ? (caps.why.todos ?? NO_TODO_KEPT)
                  : !this.readsTodos
                    ? NO_TODOS_DEVICE
                    : this.saysTodoWork && !this.readsTodoWork
                      ? NO_TODO_WORK_DEVICE
                      : NO_TODO_KEPT),
            }),
        ...(this.saysTodoLeftOut
          ? {}
          : {
              todoLeftOut:
                caps.why.todoLeftOut ??
                (this.readsOwnTodos && !this.readsTodos
                  ? NO_TODOS_DEVICE
                  : (caps.why.todos ?? NO_TODO_LEFT_OUT)),
            }),
        ...(this.saysShareEdits
          ? {}
          : {
              shareEdits:
                caps.why.shareEdits ??
                (this.readsPage('documentShares') ? null : caps.why.documentShares) ??
                NO_SHARE_EDITS,
            }),
        ...(this.saysOnGlance('inbox') ? {} : { inbox: caps.why.inbox ?? NO_INBOX }),
        ...(this.readsOwnMenus ? {} : { menus: caps.why.menus ?? NO_MENUS_HERE }),
        ...(this.readsOwn('trees') ? {} : { trees: caps.why.trees ?? NO_TREES_HERE }),
        ...(this.readsOwn('usage') ? {} : { usage: caps.why.usage ?? NO_USAGE_HERE }),
        ...(this.colours ? {} : { spans: caps.why.spans ?? NO_SPANS_HERE }),
        ...Object.fromEntries(
          PAGE_CAPS.filter((cap) => !this.readsPage(cap)).map((cap) => [
            cap,
            caps.why[cap] ?? NO_PAGE_HERE[cap],
          ]),
        ),
        ...(this.backend.capabilities.changed === true && !this.isNode
          ? {}
          : { changed: caps.why.changed ?? NO_CHANGED }),
        ...(this.saysQueuePresses
          ? {}
          : { queuePresses: caps.why.queuePresses ?? NO_QUEUE_PRESSES }),
        // A backend that cannot say a project's checkout says so, whatever it wrote (R3).
        ...(caps.peeks === true && this.backend.peek !== undefined ? {} : { peeks: NO_PEEKS }),
        ...(this.takesPushes
          ? {}
          : {
              pushes: PUSHED_KINDS.has(device.kind) ? (caps.why.pushes ?? NO_PUSHES) : ONLY_PHONES,
            }),
        ...(this.postsNotices
          ? {}
          : {
              notices:
                caps.notices === true
                  ? 'only a device whose hello says notices is sent one to post'
                  : (caps.why.notices ?? NO_NOTICES),
            }),
        ...(caps.machines === true && this.backend.machines !== undefined
          ? {}
          : { machines: NO_MACHINES }),
        ...(this.lendsTools
          ? {}
          : {
              tools:
                device.kind === 'local' ? NO_TOOLS : 'only a linked Tade is lent a server’s tools',
            }),
        ...caps.why,
      },
    })
    if (this.isNode && this.backend.node) this.left = this.backend.node(this.asker, this.session())
    if (this.isPlace && this.backend.place)
      this.placeLeft = this.backend.place(
        { device: device.id, name: device.label, user: device.user },
        this.placeSession(),
      )
  }

  /** Whether this socket is lent the server's tools: a local Tade, at a backend that lends them. */
  private get lendsTools(): boolean {
    return (
      this.device?.kind === 'local' &&
      this.backend.capabilities.tools === true &&
      this.backend.lentTools !== undefined &&
      this.backend.useLent !== undefined
    )
  }

  /**
   * A local Tade linked as one, that offered itself in its hello, at a server
   * that is a hub: the only device an `act` is ever relayed down to.
   */
  private get isPlace(): boolean {
    return (
      this.offersPlace &&
      this.device?.kind === 'local' &&
      this.backend.capabilities.hub === true &&
      this.backend.place !== undefined
    )
  }

  /**
   * Whether words go down this socket and come up it for a place
   * (`tells`): a backend that relays them, and — for a local Tade — one
   * that offered itself and said it takes them. A phone or a browser is
   * told whether it may send one up.
   */
  private get relaysTells(): boolean {
    const relays =
      this.backend.capabilities.hub === true &&
      this.backend.capabilities.tells === true &&
      this.backend.tell !== undefined
    if (!relays) return false
    return this.device?.kind === 'local' ? this.isPlace && this.offersTells : true
  }

  /**
   * Whether a look at one agent goes down this socket and comes up it for a
   * place (`views`): a backend that relays one, and — for a local Tade — one
   * that offered itself and said it answers them. A phone or a browser is
   * told whether it may ask one.
   */
  private get relaysViews(): boolean {
    const relays =
      this.backend.capabilities.hub === true &&
      this.backend.capabilities.views === true &&
      this.backend.view !== undefined
    if (!relays) return false
    return this.device?.kind === 'local' ? this.isPlace && this.offersViews : true
  }

  /**
   * Whether a read of a place's own halves goes down this socket and comes up
   * it (`reads`): a backend that relays one, and — for a local Tade — one
   * that offered itself and said it answers them. A phone or a browser is
   * told whether it may ask one.
   */
  private get relaysReads(): boolean {
    const relays =
      this.backend.capabilities.hub === true &&
      this.backend.capabilities.reads === true &&
      this.backend.read !== undefined
    if (!relays) return false
    return this.device?.kind === 'local' ? this.isPlace && this.offersReads : true
  }

  /**
   * Whether this socket's place keeps its shares here and is relayed a
   * reader's read of one (`shares`): a place that said it, at a backend that
   * keeps them. Only ever a place: a phone or a browser reads a share as
   * anybody does, through the server's own reader's door.
   */
  private get keepsShares(): boolean {
    return (
      this.isPlace &&
      this.offersShares &&
      this.backend.capabilities.shares === true &&
      this.backend.placeShares !== undefined
    )
  }

  /**
   * Whether this socket's place is answered its server's people and may pick
   * one for a share of its own (`picks`): a place that keeps its shares here,
   * at a backend that answers it.
   */
  private get takesPicks(): boolean {
    return (
      this.keepsShares &&
      this.backend.capabilities.picks === true &&
      this.backend.placePicks !== undefined
    )
  }

  /** A reader's read of a share relayed down this socket, answered by its own id, never waited on past `ms`. */
  private shareDown(ask: ShareAsk, by: string, ms: number): Promise<Readed> {
    return new Promise<Readed>((resolve, reject) => {
      if (this.ended || this.ws.readyState !== this.ws.OPEN)
        return reject(new NotRelayed('that Tade is not linked right now'))
      const id = `s${++this.relayed}`
      const timer = setTimeout(() => {
        this.sharing.delete(id)
        reject(new Error(`that Tade did not answer a reader within ${Math.round(ms / 1000)}s`))
      }, ms)
      this.sharing.set(id, {
        resolve: (readed) => {
          clearTimeout(timer)
          resolve(readed)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.out({ t: 'share', id, ask, by })
    })
  }

  /**
   * Whether a `read` naming this server's own place is answered (`work`): a
   * backend that reads its own agents' work, for any device that is not a
   * node. Nothing is relayed: the server's own Tade answers it.
   */
  /**
   * Whether this socket is sent notifications to post itself (`notices.ts`):
   * its hello said it posts them, at a backend that decides them. Never a
   * node, which is no person's screen.
   */
  get postsNotices(): boolean {
    return (
      this.offersNotices &&
      this.device !== null &&
      this.device.kind !== 'node' &&
      this.backend.capabilities.notices === true
    )
  }

  /**
   * Whether this socket's device may say where its app is pushed: a phone, or
   * a desktop app linked from away (THREADS.md §7.10), to a backend that keeps
   * tokens. Never a `local` one, which is a Tade on a Server or the Mac app at
   * its own loopback, told down its open socket instead (`notices`).
   */
  private get takesPushes(): boolean {
    return (
      this.device !== null &&
      PUSHED_KINDS.has(this.device.kind) &&
      this.backend.capabilities.pushes === true &&
      this.backend.push !== undefined
    )
  }

  private get readsOwnWork(): boolean {
    return (
      this.backend.capabilities.work === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether its glance carries `what`: only where it glances at all. */
  private saysOnGlance(
    what:
      | 'places'
      | 'limits'
      | 'spend'
      | 'machine'
      | 'checkRows'
      | 'inboxSays'
      | 'jobs'
      | 'jobsDetail'
      | 'asksSets'
      | 'foot'
      | 'talks'
      | 'models'
      | 'figures'
      | 'conflicts'
      | 'queuedPages'
      | 'finishSaid'
      | 'origin'
      | 'createdAt'
      | 'waitingParts'
      | 'taskWaits'
      | 'inbox',
  ): boolean {
    const caps = this.backend.capabilities
    return caps.glances === true && this.backend.glance !== undefined && caps[what] === true
  }

  /** Whether it answers a read of its own documents, and says them on a glance (`documents`). */
  private get readsOwnDocuments(): boolean {
    return (
      this.backend.capabilities.documents === true &&
      this.backend.read !== undefined &&
      !this.isNode
    )
  }

  /** Whether its `documents` read lists the files beside them (`looseDocuments`), before a hello is counted. */
  private get listsLooseDocuments(): boolean {
    return this.readsOwnDocuments && this.backend.capabilities.looseDocuments === true
  }

  /** Whether it draws its documents as Away's gallery (`documentGallery`), before a hello is counted. */
  private get drawsDocumentGallery(): boolean {
    return this.readsOwnDocuments && this.backend.capabilities.documentGallery === true
  }

  /** Whether it sends a film's and a PDF's own bytes (`documentFiles`), before a hello is counted. */
  private get sendsDocumentFiles(): boolean {
    return this.readsOwnDocuments && this.backend.capabilities.documentFiles === true
  }

  /** Whether it reads the versions of a document (`documentVersions`), before a hello is counted. */
  private get keepsDocumentVersions(): boolean {
    return this.readsOwnDocuments && this.backend.capabilities.documentVersions === true
  }

  /** Whether it lists what a document's task handed over (`handedOver`), before a hello is counted. */
  private get listsHandedOver(): boolean {
    return this.readsOwnDocuments && this.backend.capabilities.handedOver === true
  }

  /** Whether its own to-do list can be read (`todos`), before its device's hello is counted. */
  private get readsOwnTodos(): boolean {
    return (
      this.backend.capabilities.todos === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether this device is offered and answered its own to-do list (`todos`). */
  private get saysTodos(): boolean {
    return this.readsOwnTodos && this.readsTodos
  }

  /** Whether its own to-do rows say their part of the list (`todoParts`), to a device offered them. */
  private get saysTodoParts(): boolean {
    return this.saysTodos && this.backend.capabilities.todoParts === true
  }

  /** Whether its own to-do rows say what came of each (`todoWork`), to a device offered them. */
  private get saysTodoWork(): boolean {
    return this.saysTodos && this.backend.capabilities.todoWork === true
  }

  /** Whether that work says what removing it kept (`todoKept`), to a device that reads the work it is on. */
  private get saysTodoKept(): boolean {
    return this.saysTodoWork && this.readsTodoWork && this.backend.capabilities.todoKept === true
  }

  /** Whether its to-do answers use the closed-project rule and say what they left out. */
  private get saysTodoLeftOut(): boolean {
    return this.saysTodos && this.readsTodoLeftOut && this.backend.capabilities.todoLeftOut === true
  }

  /** Whether a link already made is switched and handed on (`shareEdits`), where it shares at all. */
  private get saysShareEdits(): boolean {
    return this.readsPage('documentShares') && this.backend.capabilities.shareEdits === true
  }

  /** Whether its orchestrators' lines say the thread they were asked in (`inThread`). */
  private get saysInThread(): boolean {
    return this.backend.capabilities.inThread === true
  }

  /** Whether a conversation opens on its newest lines and is read back a page at a time (`earlier`). */
  private get saysEarlier(): boolean {
    return this.backend.capabilities.earlier === true && this.backend.page !== undefined
  }

  /** Why this device may not open `stream` on its newest lines or page it back; null where it may. */
  private notEarlier(stream: StreamOf): string | null {
    if (!this.saysEarlier) return caps(this.backend).earlier ?? NO_EARLIER
    if (!this.readsEarlier) return NO_EARLIER_DEVICE
    return stream.kind === 'conversation' ? null : NOT_A_CONVERSATION
  }

  /** Whether it answers a read of its own task's newest commits (`commits`). */
  private get readsOwnCommits(): boolean {
    return (
      this.backend.capabilities.commits === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it answers a read of one file's diff in its own task's work as hunks (`hunks`). */
  private get readsOwnHunks(): boolean {
    return (
      this.backend.capabilities.hunks === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it answers a read of the few settings a device draws (`settings`). */
  private get readsOwnSettings(): boolean {
    return (
      this.backend.capabilities.settings === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it opens the side's sections in place: a project's checkout by its name, and a file (`sides`). */
  private get readsOwnSides(): boolean {
    return (
      this.backend.capabilities.sides === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it shows its terminals as cleaned rows (`shells`): to any device but a node. */
  private get showsShells(): boolean {
    const caps = this.backend.capabilities
    return (
      caps.shells === true &&
      this.backend.read !== undefined &&
      this.backend.followShell !== undefined &&
      caps.acts &&
      !this.isNode
    )
  }

  /**
   * Whether this socket is offered a lane's raw bytes (`terminal`): the backend's
   * word for this socket where it decides per socket, its capability otherwise.
   * Decided once, at the welcome, and asked again at every `open`.
   */
  private get offersTerminal(): true | string {
    const caps = this.backend.capabilities
    if (!caps.terminal) return caps.why.terminal ?? 'no terminals here'
    if (this.backend.terminalFor === undefined) return true
    return this.backend.terminalFor(this.asker)
  }

  /** Whether it answers a group's own Settings page, beside the cards it shows (`groupPages`). */
  private get readsOwnGroups(): boolean {
    return this.readsOwnCards && this.backend.capabilities.groupPages === true
  }

  /** Whether a thread's commands said on it are carried out there, beside its threads (`threadCommands`). */
  private get takesThreadCommands(): boolean {
    return this.readsOwnThreads && this.backend.capabilities.threadCommands === true
  }

  /** Whether a link's model and thinking change from a device, beside the cards it shows (`linkEdits`). */
  private get editsOwnLinks(): boolean {
    return this.readsOwnCards && this.backend.capabilities.linkEdits === true
  }

  /** Whether its look says a project's queue and its schedules' revision (`queuePresses`). */
  private get saysQueuePresses(): boolean {
    const caps = this.backend.capabilities
    return caps.looks === true && this.backend.look !== undefined && caps.queuePresses === true
  }

  /** Whether it answers one of `pages.ts`'s reads of its own, by the capability it is said under. */
  private readsPage(cap: PageCap): boolean {
    return (
      this.backend.capabilities[cap] === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether this socket is nudged when a glance moves (`changed`): its hello said it, the backend says it. */
  get nudged(): boolean {
    return (
      this.offersChanged &&
      this.backend.capabilities.changed === true &&
      this.backend.capabilities.glances === true &&
      !this.isNode
    )
  }

  /** Tell this socket a glance moved: at once, or once `CHANGED_MS` has passed since the last. */
  nudge(): void {
    if (!this.nudged || this.over || this.changedDue !== null) return
    const wait = this.changedAt + CHANGED_MS - Date.now()
    if (wait <= 0) {
      this.changedAt = Date.now()
      this.out({ t: 'changed' })
      return
    }
    this.changedDue = setTimeout(() => {
      this.changedDue = null
      if (this.over) return
      this.changedAt = Date.now()
      this.out({ t: 'changed' })
    }, wait)
    this.changedDue.unref?.()
  }

  /** Whether it answers a read of its own trees (`trees`) or usage (`usage`): from any device but a node. */
  private readsOwn(what: 'trees' | 'usage'): boolean {
    return (
      this.backend.capabilities[what] === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it answers one of its own agents' menus as its window builds it (`menus`). */
  private get readsOwnMenus(): boolean {
    return (
      this.backend.capabilities.menus === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it answers a read of Settings' card pages, the accounts and the projects (`cards`). */
  private get readsOwnCards(): boolean {
    return (
      this.backend.capabilities.cards === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** Whether it names what went with a message and answers the `attachment` read (`attachments`). */
  /**
   * A line as this device is told it: what went with a message (`Message.files`) only where
   * this server answers for it and the device's hello reads it, since an older one reads the
   * field as malformed. So is the thread a question was asked in (`Message.inThread`); and the
   * words that began a thread are on a conversation for a device that reads it alone, so to any
   * other this is null and nothing is sent.
   */
  private toldOf(item: Item): Item | null {
    if (item.type === TOOL_TYPE) {
      // What a tool answered, in its one line, and the key its whole answer is read by: each only
      // to a device whose hello reads it, at a server that says it.
      const preview = this.readsToolPreview && this.saysToolPreview
      const call = this.readsAnswers && this.readsPage('answers')
      const { preview: said, call: key, took, ...detail } = item.detail
      return {
        ...item,
        detail: {
          ...detail,
          ...(preview && Object.hasOwn(item.detail, 'preview') ? { preview: said } : {}),
          // How long it ran (#109), beside its answer's line and to the same devices.
          ...(preview && typeof took === 'number' ? { took } : {}),
          ...(call && typeof key === 'string' ? { call: key } : {}),
        },
      }
    }
    if (item.message === undefined) return item
    const { files, inThread, ...message } = item.message
    if (files === undefined && inThread === undefined) return item
    const asked = this.readsInThread && this.saysInThread
    if (inThread !== undefined && !asked && item.type === 'thread_started') return null
    const named = this.readsAttachments && this.readsOwnAttachments
    return {
      ...item,
      message: {
        ...message,
        ...(named && files !== undefined ? { files } : {}),
        ...(asked && inThread !== undefined ? { inThread } : {}),
      },
    }
  }

  /** Whether its orchestrator's tool lines say what each answered, in one line (`toolPreview`). */
  private get saysToolPreview(): boolean {
    return this.backend.capabilities.toolPreview === true
  }

  /** Whether it takes a device's own files (`hands`): kept by its backend, never by a node. */
  private get takesHands(): boolean {
    return (
      this.backend.capabilities.hands === true && this.backend.hand !== undefined && !this.isNode
    )
  }

  /** Whether its `steer` act takes a device's files for the agent (`steerFiles`): only beside `hands`. */
  private get takesSteerFiles(): boolean {
    return this.takesHands && this.backend.capabilities.steerFiles === true
  }

  /** The pieces of each file being handed over, by its key: put together until its last piece. */
  private handing = new Map<string, { name: string; pieces: Buffer[]; held: number }>()

  private get readsOwnAttachments(): boolean {
    return (
      this.backend.capabilities.attachments === true &&
      this.backend.read !== undefined &&
      !this.isNode
    )
  }

  /** Whether its threads say their second shape and answer search and recent (`threadModels`). */
  private get saysThreadModels(): boolean {
    return this.readsOwnThreads && this.backend.capabilities.threadModels === true
  }

  /** Whether its threads say whose each channel is (`threadOwners`). */
  private get saysThreadOwners(): boolean {
    return this.readsOwnThreads && this.backend.capabilities.threadOwners === true
  }

  /** Whether it answers a channel's messages and who may be asked there (`channelStream`). */
  private get saysChannelStream(): boolean {
    return this.readsOwnThreads && this.backend.capabilities.channelStream === true
  }

  /** Whether its threads say how their work goes (`threadUpdates`). */
  private get saysThreadUpdates(): boolean {
    return this.saysChannelStream && this.backend.capabilities.threadUpdates === true
  }

  /** Whether it says what is new across its channels (`catchUp`). */
  private get saysCatchUp(): boolean {
    return this.saysChannelStream && this.backend.capabilities.catchUp === true
  }

  /** Whether this socket is told a notification it posted was read elsewhere (`clear`). */
  get clearsNotices(): boolean {
    return this.postsNotices && this.readsCatchUp && this.saysCatchUp
  }

  /** Whether its reads carry the TUI's colours (`spans`): from any device but a node. */
  private get colours(): boolean {
    return (
      this.backend.capabilities.spans === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** A read's answer with its colours, or without them for a device whose hello did not say `spans`. */
  private spansTold(name: string, body: string | null): string | null {
    return spansToldTo(name, body, this.readsSpans)
  }

  /** What of a threads read this device's hello said it reads (`threadsToldTo`). */
  private threadsTold(name: string, body: string | null): string | null {
    if (body === null) return null
    return threadsToldTo(name, body, {
      threadModels: this.readsThreadModels && this.saysThreadModels,
      threadOwners: this.readsThreadOwners && this.saysThreadOwners,
      channelStream: this.readsChannelStream && this.saysChannelStream,
      threadUpdates: this.readsThreadUpdates && this.saysThreadUpdates,
      catchUp: this.readsCatchUp && this.saysCatchUp,
      attachments: this.readsAttachments && this.readsOwnAttachments,
    })
  }

  /** Whether it answers the threads' reads of its own place (`threads`). */
  private get readsOwnThreads(): boolean {
    return (
      this.backend.capabilities.threads === true && this.backend.read !== undefined && !this.isNode
    )
  }

  /** A read relayed down this socket, answered by its own id, never waited on past `ms`. */
  private readDown(ask: ReadAsk, by: string, ms: number): Promise<Readed> {
    return new Promise<Readed>((resolve, reject) => {
      if (this.ended || this.ws.readyState !== this.ws.OPEN)
        return reject(new NotRelayed('that Tade is not linked right now'))
      // A name its hello does not know would end its link: refused here, in words.
      if (!this.readsGateLooks && isPageRead(ask.name) && PAGE_READS[ask.name] === 'gateLooks')
        return reject(new NotRelayed(NO_PAGE_HERE.gateLooks))
      const id = `d${++this.relayed}`
      const timer = setTimeout(() => {
        this.reading.delete(id)
        reject(new Error(`that Tade did not answer a read within ${Math.round(ms / 1000)}s`))
      }, ms)
      this.reading.set(id, {
        resolve: (readed) => {
          clearTimeout(timer)
          resolve(readed)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      // That Tade is asked a to-do's part, what came of it, what was kept and the closed-project
      // count only where its hello knows the word; what it does not know is left off the query.
      const query = new URLSearchParams(ask.query)
      const known =
        this.readsTodoParts && this.readsTodoWork && this.readsTodoKept && this.readsTodoLeftOut
          ? ask
          : todosAskOf(
              ask,
              this.readsTodoParts && query.get('parts') === '1',
              this.readsTodoWork && query.get('work') === '1',
              this.readsTodoKept && query.get('kept') === '1',
              this.readsTodoLeftOut && query.get('leftOut') === '1',
            )
      this.out({ t: 'read', id, ask: known, by })
    })
  }

  /** A look relayed down this socket, answered by its own id, never waited on past `ms`. */
  private viewDown(task: string, seen: string | null, by: string, ms: number): Promise<Viewed> {
    return new Promise<Viewed>((resolve, reject) => {
      if (this.ended || this.ws.readyState !== this.ws.OPEN)
        return reject(new NotRelayed('that Tade is not linked right now'))
      const id = `v${++this.relayed}`
      const timer = setTimeout(() => {
        this.viewing.delete(id)
        reject(new Error(`that Tade did not answer a look within ${Math.round(ms / 1000)}s`))
      }, ms)
      this.viewing.set(id, {
        resolve: (viewed) => {
          clearTimeout(timer)
          resolve(viewed)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.out({ t: 'view', id, task, seen, by })
    })
  }

  /** What the backend holds of this local Tade while its socket is open. */
  private placeSession(): PlaceSession {
    const relay = (word: string, frame: (id: string) => ServerFrame, ms: number) =>
      new Promise<Relayed>((resolve, reject) => {
        if (this.ended || this.ws.readyState !== this.ws.OPEN)
          return reject(new NotRelayed('that Tade is not linked right now'))
        const id = `r${++this.relayed}`
        const timer = setTimeout(() => {
          this.relaying.delete(id)
          reject(new Error(`that Tade did not answer ${word} within ${Math.round(ms / 1000)}s`))
        }, ms)
        this.relaying.set(id, {
          resolve: (relayed) => {
            clearTimeout(timer)
            resolve(relayed)
          },
          reject: (error) => {
            clearTimeout(timer)
            reject(error)
          },
        })
        this.out(frame(id))
      })
    return {
      device: (this.device as Device).id,
      act: (verb, body, by, ms = RELAY_MS, owner) =>
        relay(verb, (id) => ({ t: 'act', id, verb, body, by, owner }), ms),
      // Only to a place that said it takes words: an older one would end its socket on the frame.
      ...(this.relaysTells
        ? {
            tell: (text: string, key: string, by: string, ms = RELAY_MS) =>
              relay('what was said', (id) => ({ t: 'tell', id, text, key, by }), ms),
          }
        : {}),
      // Only to a place that said it answers a look: an older one would end its socket on the frame.
      ...(this.relaysViews
        ? {
            view: (task: string, seen: string | null, by: string, ms = VIEW_MS) =>
              this.viewDown(task, seen, by, ms),
          }
        : {}),
      // Only to a place that said it answers a read: an older one would end its socket on the frame.
      ...(this.relaysReads
        ? { read: (ask: ReadAsk, by: string, ms = READ_MS) => this.readDown(ask, by, ms) }
        : {}),
      // Only to a place that said it answers a reader: an older one would end its socket on the frame.
      ...(this.keepsShares
        ? { share: (ask: ShareAsk, by: string, ms = SHARE_MS) => this.shareDown(ask, by, ms) }
        : {}),
    }
  }

  /**
   * A session minted since the welcome: the socket now ends with it, and
   * everything on it — streams, terminals, a node's lanes — carries on.
   */
  renew(until: number): void {
    this.expireAt(until)
    this.out({ t: 'renewed', until: new Date(until).toISOString() })
  }

  private expireAt(until: number): void {
    if (this.expiry) clearTimeout(this.expiry)
    this.expiry = setTimeout(() => this.bye('expired'), Math.max(0, until - this.clock()))
  }

  /** A node linked as one, at a server that takes nodes. */
  private get isNode(): boolean {
    return this.device?.kind === 'node' && this.backend.capabilities.node === true
  }

  /** What the backend holds of this node while its socket is open. */
  private session(): NodeSession {
    const device = (this.device as Device).id
    return {
      device,
      ask: <V extends NodeVerb>(verb: V, body: unknown, ms = NODE_ASK_MS) =>
        new Promise<NodeAnswer<V>>((resolve, reject) => {
          if (this.ended) return reject(new Error('the node’s link dropped'))
          const id = `n${++this.asked}`
          const timer = setTimeout(() => {
            this.asking.delete(id)
            reject(new Error(`the node did not answer ${verb} within ${Math.round(ms / 1000)}s`))
          }, ms)
          this.asking.set(id, {
            verb,
            resolve: (answer) => {
              clearTimeout(timer)
              resolve(answer as NodeAnswer<V>)
            },
            reject: (error) => {
              clearTimeout(timer)
              reject(error)
            },
          })
          this.out({ t: 'ask', id, verb, body })
        }),
      attach: (lane, mode, bytes, ended, ms = ATTACH_MS) =>
        this.carry((channel) => ({ t: 'attach', channel, lane, mode }), lane, bytes, ended, ms),
      reach: (box, port, bytes, ended, ms = ATTACH_MS) =>
        this.carry(
          (channel) => ({ t: 'reach', channel, box, port }),
          `port ${port} in ${box}`,
          bytes,
          ended,
          ms,
        ),
    }
  }

  /**
   * A channel to the node opened by `opening` — a lane's terminal or a port
   * in a box — carried until either end lets go; a string is why not.
   */
  private async carry(
    opening: (channel: number) => Extract<ServerFrame, { t: 'attach' | 'reach' }>,
    what: string,
    bytes: (data: Uint8Array) => void,
    ended: Ended,
    ms: number,
  ): Promise<TerminalSide | string> {
    if (this.ended) return 'the node’s link dropped'
    const channel = this.freeChannel()
    if (channel === null) return 'too many terminals open'
    let timer: ReturnType<typeof setTimeout> | undefined
    const refused = await new Promise<string | null>((resolve) => {
      this.attaching.set(channel, resolve)
      this.nodeLanes.set(channel, { bytes, ended, held: false, unsent: 0, waiting: [] })
      this.out(opening(channel))
      // A node that never says is let go of, and told to let go too, should it open it later.
      timer = setTimeout(() => {
        if (this.attaching.get(channel) !== resolve) return
        this.out({ t: 'detach', channel })
        resolve(`the node did not open ${what} within ${Math.round(ms / 1000)}s`)
      }, ms)
    })
    clearTimeout(timer)
    this.attaching.delete(channel)
    if (refused !== null) {
      this.nodeLanes.delete(channel)
      return refused
    }
    const lane = this.nodeLanes.get(channel) as NodeLane
    return {
      write: (data) => {
        if (!this.nodeLanes.has(channel) || this.ws.readyState !== this.ws.OPEN) return
        // A frame at most `MAX_FRAME` whole, channel byte included, whatever was handed;
        // each counted until the socket has taken it, so `sent` waits on a slow link too.
        for (const piece of piecesOf(data)) {
          lane.unsent++
          this.ws.send(withChannel(channel, piece), () => {
            lane.unsent--
            goOn(lane)
          })
        }
      },
      sent: (done) => {
        if (this.nodeLanes.get(channel) !== lane) return done()
        lane.waiting.push(done)
        goOn(lane)
      },
      resize: (cols, rows) => {
        if (this.nodeLanes.has(channel)) this.out({ t: 'resize', channel, cols, rows })
      },
      close: () => {
        if (!this.nodeLanes.delete(channel)) return
        letGo(lane)
        this.out({ t: 'detach', channel })
      },
      pause: () => {
        if (this.nodeLanes.has(channel)) this.out({ t: 'pause', channel })
      },
      resume: () => {
        if (this.nodeLanes.has(channel)) this.out({ t: 'resume', channel })
      },
    }
  }

  /** A channel no terminal on this socket holds, whichever way its bytes go. */
  private freeChannel(): number | null {
    for (let channel = 1; channel <= 255; channel++)
      if (!this.lanes.has(channel) && !this.nodeLanes.has(channel) && !this.reserved.has(channel))
        return channel
    return null
  }

  /** A node's answer, read as its verb's before the backend believes it. */
  private answer(frame: Extract<ClientFrame, { t: 'answer' }>): void {
    const one = this.asking.get(frame.id)
    if (!one) return
    this.asking.delete(frame.id)
    if (!frame.ok) {
      one.reject(new NodeRefused(frame.why ?? `the node would not ${one.verb}`))
      return
    }
    const read = NODE_ANSWERS[one.verb].safeParse(frame.body)
    if (!read.success) {
      one.reject(new Error(`the node answered ${one.verb} with something that is not its answer`))
      return
    }
    one.resolve(read.data)
  }

  async frame(frame: ClientFrame): Promise<void> {
    switch (frame.t) {
      case 'sub':
        return this.sub(frame.id, frame.stream, frame.from, frame.newest)
      case 'page':
        return this.page(frame)
      case 'unsub': {
        this.following.get(frame.id)?.close()
        this.following.delete(frame.id)
        return
      }
      case 'say': {
        if (!this.backend.capabilities.says)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: this.backend.capabilities.why.says ?? 'no says here',
          })
        if (frame.files !== undefined && !this.takesHands)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: caps(this.backend).hands ?? NO_HANDS_HERE,
          })
        if (frame.to !== undefined && !this.saysChannelStream)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: caps(this.backend).channelStream ?? NO_CHANNEL_STREAM_HERE,
          })
        if (frame.to !== undefined && !frame.conversation.startsWith('thread:'))
          return this.out({
            t: 'refused',
            id: frame.id,
            why: 'only a message in a thread names who it asks',
          })
        const said = await this.backend.say(
          this.asker,
          frame.conversation,
          frame.text,
          frame.key,
          frame.files,
          frame.to,
        )
        if (typeof said === 'string') return this.out({ t: 'refused', id: frame.id, why: said })
        return this.out({
          t: 'said',
          id: frame.id,
          at: { epoch: this.backend.epoch(), seq: said.seq },
          again: said.again,
        })
      }
      case 'hand': {
        if (!this.takesHands || !this.backend.hand)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: caps(this.backend).hands ?? NO_HANDS_HERE,
          })
        const piece = Buffer.from(frame.data, 'base64')
        const was = this.handing.get(frame.key)
        // A piece from where the file was held to: one sent again (a lost answer) is kept once.
        const held = was?.held ?? 0
        if (frame.from > held) {
          this.handing.delete(frame.key)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: 'a piece of that file went missing: hand it over again',
          })
        }
        const fresh = piece.subarray(Math.max(0, held - frame.from))
        const now = {
          name: frame.name,
          pieces: [...(was?.pieces ?? []), fresh],
          held: held + fresh.length,
        }
        if (now.held > HAND_MOST) {
          this.handing.delete(frame.key)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: 'that file is too large to hand over',
          })
        }
        if (!frame.last) {
          // At most a few files are handed over at once: an abandoned one is let go.
          if (!this.handing.has(frame.key) && this.handing.size >= HANDING_MOST) {
            const oldest = this.handing.keys().next().value
            if (oldest !== undefined) this.handing.delete(oldest)
          }
          this.handing.set(frame.key, now)
          return this.out({ t: 'handed', id: frame.id, held: now.held, file: null })
        }
        this.handing.delete(frame.key)
        const kept = await this.backend.hand(this.asker, {
          name: frame.name,
          bytes: new Uint8Array(Buffer.concat(now.pieces)),
        })
        if (typeof kept !== 'string')
          return this.out({
            t: 'refused',
            id: frame.id,
            why: kept.refused.slice(0, 300) || 'not kept',
          })
        return this.out({ t: 'handed', id: frame.id, held: now.held, file: kept })
      }
      case 'interrupt': {
        if (!this.backend.capabilities.turns || !this.backend.interrupt)
          return this.out({ t: 'refused', id: frame.id, why: caps(this.backend).turns ?? NO_TURNS })
        const why = await this.backend.interrupt(this.asker, frame.conversation, frame.turn)
        if (why !== null)
          return this.out({ t: 'refused', id: frame.id, why: why.slice(0, 300) || 'not stopped' })
        return this.out({ t: 'interrupted', id: frame.id })
      }
      case 'look': {
        if (!this.backend.capabilities.looks || !this.backend.look)
          return this.out({ t: 'refused', id: frame.id, why: caps(this.backend).looks ?? NO_LOOKS })
        const looked = await this.backend.look(this.asker, frame.project)
        if (typeof looked === 'string')
          return this.out({ t: 'refused', id: frame.id, why: looked.slice(0, 300) || 'not said' })
        // Each schedule's last thread only to a device that said it reads one (`sides`).
        const said = this.readsSides
          ? looked
          : {
              ...looked,
              schedules: looked.schedules.map(({ thread: _thread, ...one }) => one),
            }
        // A project's queue and its schedules' revision only to a device that reads them (`queuePresses`).
        const { queue: _queue, schedulesRev: _schedules, ...older } = said
        const pressed = this.readsQueuePresses && this.saysQueuePresses ? said : older
        const { startSizes: _sizes, ...legacy } = pressed
        return this.out({
          t: 'looked',
          id: frame.id,
          standing: this.readsStartSizes ? pressed : legacy,
        })
      }
      case 'glance': {
        if (!this.backend.capabilities.glances || !this.backend.glance)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: caps(this.backend).glances ?? NO_GLANCES,
          })
        const glanced = await this.backend.glance(this.asker)
        if (typeof glanced === 'string')
          return this.out({ t: 'refused', id: frame.id, why: glanced.slice(0, 300) || 'not said' })
        // Each field an older device would read as malformed goes only to one whose hello reads it.
        const glance = glanceFor(glanced, {
          asks: this.readsAsks,
          documents: this.readsDocuments && this.readsOwnDocuments,
          vitals: this.readsVitals,
          places: this.readsPlaces && this.saysOnGlance('places'),
          limits: this.readsLimits && this.saysOnGlance('limits'),
          spend: this.readsSpend && this.saysOnGlance('spend'),
          machine: this.readsMachine && this.saysOnGlance('machine'),
          checkRows: this.readsCheckRows && this.saysOnGlance('checkRows'),
          inboxSays: this.readsInboxSays && this.saysOnGlance('inboxSays'),
          jobs: this.readsJobs && this.saysOnGlance('jobs'),
          jobsDetail:
            this.readsJobs &&
            this.readsJobsDetail &&
            this.saysOnGlance('jobs') &&
            this.saysOnGlance('jobsDetail'),
          asksSets: this.readsAsksSets && this.saysOnGlance('asksSets'),
          foot: this.readsFoot && this.saysOnGlance('foot'),
          talks: this.readsTalks && this.saysOnGlance('talks'),
          models: this.readsModels && this.saysOnGlance('models'),
          figures: this.readsFigures && this.saysOnGlance('figures'),
          conflicts: this.readsConflicts && this.saysOnGlance('conflicts'),
          queuedPages: this.readsQueuedPages && this.saysOnGlance('queuedPages'),
          finishSaid: this.readsFinishSaid && this.saysOnGlance('finishSaid'),
          origin: this.readsOrigin && this.saysOnGlance('origin'),
          createdAt: this.readsCreatedAt && this.saysOnGlance('createdAt'),
          waitingParts: this.readsWaitingParts && this.saysOnGlance('waitingParts'),
          taskWaits: this.readsTaskWaits && this.saysOnGlance('taskWaits'),
          gateLooks: this.readsGateLooks && this.readsPage('gateLooks'),
          inbox: this.readsInbox && this.saysOnGlance('inbox'),
          about: this.readsHandedOver && this.listsHandedOver,
        })
        return this.out({ t: 'glanced', id: frame.id, glance })
      }
      case 'machines': {
        if (!this.backend.capabilities.machines || !this.backend.machines)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: caps(this.backend).machines ?? NO_MACHINES,
          })
        const said = await this.backend.machines(this.asker)
        if (typeof said === 'string')
          return this.out({ t: 'refused', id: frame.id, why: said.slice(0, 300) || 'not said' })
        return this.out({ t: 'machined', id: frame.id, machines: fitMachines(said) })
      }
      case 'tools': {
        if (!this.lendsTools || !this.backend.lentTools)
          return this.out({
            t: 'refused',
            id: frame.id,
            why:
              this.device?.kind === 'local'
                ? (caps(this.backend).tools ?? NO_TOOLS)
                : 'only a linked Tade is lent a server’s tools',
          })
        const lent = await this.backend.lentTools(this.asker)
        if (typeof lent === 'string')
          return this.out({ t: 'refused', id: frame.id, why: lent.slice(0, 300) || 'not said' })
        return this.out({ t: 'tooled', id: frame.id, tools: fitLent(lent, MAX_FRAME - 512) })
      }
      case 'use':
        return this.use(frame)
      case 'peek': {
        if (!this.backend.capabilities.peeks || !this.backend.peek)
          return this.out({ t: 'refused', id: frame.id, why: caps(this.backend).peeks ?? NO_PEEKS })
        const peeked = await this.backend.peek(this.asker, frame.ask)
        if (typeof peeked === 'string')
          return this.out({ t: 'refused', id: frame.id, why: peeked.slice(0, 300) || 'not said' })
        return this.out({ t: 'peeked', id: frame.id, peek: peeked })
      }
      case 'push': {
        if (!this.takesPushes || !this.backend.push)
          return this.out({
            t: 'refused',
            id: frame.id,
            why:
              this.device !== null && PUSHED_KINDS.has(this.device.kind)
                ? (caps(this.backend).pushes ?? NO_PUSHES)
                : ONLY_PHONES,
          })
        const pushed = await this.backend.push(this.asker, frame.ask)
        if (typeof pushed === 'string')
          return this.out({ t: 'refused', id: frame.id, why: pushed.slice(0, 300) || 'not said' })
        return this.out({ t: 'pushed', id: frame.id, outcome: pushed })
      }
      case 'act': {
        // A share only where the welcome said a device may, and by its own switch rather than acting's.
        const shares = frame.verb === SHARE_VERB
        if (shares && !this.readsPage('documentShares'))
          return this.out({
            t: 'acted',
            id: frame.id,
            outcome: null,
            again: false,
            refused: caps(this.backend).documentShares ?? NO_PAGE_HERE.documentShares,
          })
        // A link already made changed only by a device that said it does, where the welcome said so.
        if (editsShare(frame.verb, frame.body) && !(this.readsShareEdits && this.saysShareEdits))
          return this.out({
            t: 'acted',
            id: frame.id,
            outcome: null,
            again: false,
            refused: this.saysShareEdits
              ? NO_SHARE_EDITS_DEVICE
              : (caps(this.backend).shareEdits ?? NO_SHARE_EDITS),
          })
        if (!shares && !this.backend.capabilities.acts)
          return this.out({
            t: 'acted',
            id: frame.id,
            outcome: null,
            again: false,
            refused: this.backend.capabilities.why.acts ?? 'no acts here',
          })
        // Files for an agent only where the welcome said it takes them: never half a steer.
        if (frame.verb === 'steer' && namesFiles(frame.body) && !this.takesSteerFiles)
          return this.out({
            t: 'acted',
            id: frame.id,
            outcome: null,
            again: false,
            refused: caps(this.backend).steerFiles ?? NO_STEER_FILES_HERE,
          })
        const acted = await this.backend.act(this.asker, frame.verb, frame.body)
        return this.out({ t: 'acted', id: frame.id, ...acted })
      }
      case 'follow':
        return this.followShell(frame)
      case 'open':
        return this.open(frame.id, frame.lane, frame.mode)
      case 'close': {
        const lane = this.lanes.get(frame.channel)
        this.lanes.delete(frame.channel)
        lane?.side.close()
        return
      }
      case 'resize':
        return this.lanes.get(frame.channel)?.side.resize(frame.cols, frame.rows)
      case 'answer':
        if (this.isNode) this.answer(frame)
        return
      case 'attached':
        if (this.isNode) this.attaching.get(frame.channel)?.(frame.refused)
        return
      case 'detached': {
        const lane = this.isNode ? this.nodeLanes.get(frame.channel) : undefined
        if (!lane) return
        this.nodeLanes.delete(frame.channel)
        letGo(lane)
        // Ended before it was said to be open: it opened and has gone, which
        // is an answer, and the one opening it hears why straight after.
        this.attaching.get(frame.channel)?.(null)
        lane.ended(frame.why)
        return
      }
      case 'give':
        return this.give(frame)
      case 'call':
        return this.call(frame)
      case 'uncall':
        // Only this socket's own calls: another's id is nothing here.
        if (this.isNode) this.calls.get(frame.id)?.abort()
        return
      case 'doing': {
        const device = this.device as Device
        if (this.isNode)
          this.backend.doing?.({ device: device.id, name: device.label }, frame.lane, frame.now)
        return
      }
      case 'report': {
        const device = this.device as Device
        if (this.isNode && frame.report)
          this.backend.reported?.({ device: device.id, name: device.label }, frame.report)
        // Only its own: a place's report is what this device says of itself, never another's.
        if (this.isPlace && frame.place)
          this.backend.placeReported?.(
            { device: device.id, name: device.label, user: device.user },
            frame.place,
          )
        return
      }
      case 'tell': {
        if (!this.relaysTells || this.device?.kind === 'local' || !this.backend.tell)
          return this.out({
            t: 'told',
            id: frame.id,
            outcome: null,
            again: false,
            refused: caps(this.backend).tells ?? NO_TELLS,
          })
        const told = await this.backend.tell(this.asker, frame.place, frame.text, frame.key)
        return this.out({ t: 'told', id: frame.id, ...told })
      }
      case 'view': {
        if (!this.relaysViews || this.device?.kind === 'local' || !this.backend.view)
          return this.out({
            t: 'viewed',
            id: frame.id,
            agent: null,
            refused: caps(this.backend).views ?? NO_VIEWS,
          })
        const viewed = await this.backend.view(this.asker, frame.place, frame.task, frame.seen)
        return this.out({
          t: 'viewed',
          id: frame.id,
          agent: viewed.agent,
          refused: viewed.refused === null ? null : viewed.refused.slice(0, 300),
        })
      }
      case 'read': {
        // The machine's own to-do list, only to a device whose hello said `todos`.
        if (frame.place === HERE_PLACE && TODOS_READS.includes(frame.ask.name)) {
          if (!this.saysTodos || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.readsOwnTodos
                ? NO_TODOS_DEVICE
                : (caps(this.backend).todos ?? NO_TODOS_HERE),
            })
          const ask = todosAskOf(
            frame.ask,
            this.readsTodoParts && this.saysTodoParts,
            this.readsTodoWork && this.saysTodoWork,
            this.readsTodoKept && this.saysTodoKept,
            this.readsTodoLeftOut && this.saysTodoLeftOut,
          )
          const readed = await this.backend.read(this.asker, frame.place, ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: readed.body,
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // The server's own documents, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && DOCUMENT_READS.includes(frame.ask.name)) {
          if (!this.readsOwnDocuments || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).documents ?? NO_DOCUMENTS_HERE,
            })
          const gallery = this.readsDocumentGallery && this.drawsDocumentGallery
          // A small preview only for a device that draws the gallery (`documentGallery`).
          if (DOCUMENT_GALLERY_READS.includes(frame.ask.name) && !gallery)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.drawsDocumentGallery
                ? NO_DOCUMENT_GALLERY_DEVICE
                : (caps(this.backend).documentGallery ?? NO_DOCUMENT_GALLERY),
            })
          // A film's and a PDF's own bytes only to a device that opens them (`documentFiles`).
          if (
            DOCUMENT_FILE_READS.includes(frame.ask.name) &&
            !(this.readsDocumentFiles && this.sendsDocumentFiles)
          )
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.sendsDocumentFiles
                ? NO_DOCUMENT_FILES_DEVICE
                : (caps(this.backend).documentFiles ?? NO_DOCUMENT_FILES),
            })
          // What one was before only to a device that reads versions (`documentVersions`).
          if (
            DOCUMENT_VERSION_READS.includes(frame.ask.name) &&
            !(this.readsDocumentVersions && this.keepsDocumentVersions)
          )
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.keepsDocumentVersions
                ? NO_DOCUMENT_VERSIONS_DEVICE
                : (caps(this.backend).documentVersions ?? NO_DOCUMENT_VERSIONS),
            })
          // What its task handed over only to a device that lists it (`handedOver`).
          if (
            frame.ask.name === 'document files' &&
            !(this.readsHandedOver && this.listsHandedOver)
          )
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.listsHandedOver
                ? NO_HANDED_OVER_DEVICE
                : (caps(this.backend).handedOver ?? NO_HANDED_OVER),
            })
          // The files beside them only for a device that reads their mark (`looseDocuments`), and
          // the pictures only for one that draws the gallery (`documentGallery`).
          const ask = documentsAskOf(
            frame.ask,
            this.readsLooseDocuments && this.listsLooseDocuments,
            gallery,
          )
          const readed = await this.backend.read(this.asker, frame.place, ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // A task's newest commits, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && COMMIT_READS.includes(frame.ask.name)) {
          if (!this.readsOwnCommits || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).commits ?? NO_COMMITS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // One file's diff in a task's work as hunks, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && HUNK_READS.includes(frame.ask.name)) {
          if (!this.readsOwnHunks || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).hunks ?? NO_HUNKS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // A picture said with a message, small or whole, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && ATTACHMENT_READS.includes(frame.ask.name)) {
          if (!this.readsOwnAttachments || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).attachments ?? NO_ATTACHMENTS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // The places, a place's threads and a thread's lines, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && THREAD_MODEL_READS.includes(frame.ask.name)) {
          if (!this.saysThreadModels || !this.readsThreadModels || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.saysThreadModels
                ? 'this device did not say it reads threads’ second shape (threadModels)'
                : (caps(this.backend).threadModels ?? NO_THREAD_MODELS_HERE),
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, this.threadsTold(frame.ask.name, readed.body)),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        if (frame.place === HERE_PLACE && CHANNEL_READS.includes(frame.ask.name)) {
          if (!this.saysChannelStream || !this.readsChannelStream || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.saysChannelStream
                ? 'this device did not say it reads a channel’s messages (channelStream)'
                : (caps(this.backend).channelStream ?? NO_CHANNEL_STREAM_HERE),
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.threadsTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        if (frame.place === HERE_PLACE && CATCH_UP_READS.includes(frame.ask.name)) {
          if (!this.saysCatchUp || !this.readsCatchUp || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: this.saysCatchUp
                ? 'this device did not say it reads what is new across channels (catchUp)'
                : (caps(this.backend).catchUp ?? NO_CATCH_UP_HERE),
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.threadsTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        if (frame.place === HERE_PLACE && THREAD_READS.includes(frame.ask.name)) {
          if (!this.readsOwnThreads || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).threads ?? NO_THREADS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            // Each field an older device would read as malformed goes only to one whose hello reads it.
            body: this.spansTold(frame.ask.name, this.threadsTold(frame.ask.name, readed.body)),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // A file in a checkout, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && FILE_READS.includes(frame.ask.name)) {
          if (!this.readsOwnSides || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).sides ?? NO_SIDES_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // The rest of what a device reads of its own place (`pages.ts`), each by its own capability.
        if (frame.place === HERE_PLACE && isPageRead(frame.ask.name)) {
          const cap = PAGE_READS[frame.ask.name]
          if (!this.readsPage(cap) || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend)[cap] ?? NO_PAGE_HERE[cap],
            })
          const ask = shareAskOf(frame.ask, this.readsShareEdits && this.saysShareEdits)
          const readed = await this.backend.read(this.asker, frame.place, ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: readed.body,
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // What its own projects' work has come to, and its usage over a window: from any device but a node.
        const own =
          frame.place !== HERE_PLACE
            ? null
            : TREE_READS.includes(frame.ask.name)
              ? ('trees' as const)
              : USAGE_READS.includes(frame.ask.name)
                ? ('usage' as const)
                : null
        if (own !== null) {
          if (!this.readsOwn(own) || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend)[own] ?? (own === 'trees' ? NO_TREES_HERE : NO_USAGE_HERE),
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // A group's own Settings page, which its own Tade answers beside its cards: from any device but a node.
        // One of its own agents' menus, as its window builds it: from any device but a node.
        if (frame.place === HERE_PLACE && MENU_READS.includes(frame.ask.name)) {
          if (!this.readsOwnMenus || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).menus ?? NO_MENUS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        if (frame.place === HERE_PLACE && GROUP_READS.includes(frame.ask.name)) {
          if (!this.readsOwnGroups || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).groupPages ?? NO_GROUP_PAGES_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // Settings' card pages, the accounts and the projects, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && CARD_READS.includes(frame.ask.name)) {
          if (!this.readsOwnCards || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).cards ?? NO_CARDS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // The few settings a device draws, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && SETTINGS_READS.includes(frame.ask.name)) {
          if (!this.readsOwnSettings || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).settings ?? NO_SETTINGS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // Its own terminals, cleaned (`shells`): from any device but a node.
        if (frame.place === HERE_PLACE && SHELL_READS.includes(frame.ask.name)) {
          if (!this.showsShells || !this.backend.read)
            return this.out({
              t: 'readed',
              id: frame.id,
              body: null,
              refused: caps(this.backend).shells ?? NO_SHELLS_HERE,
            })
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: readed.body,
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        // The server's own agents' work, which its own Tade answers: from any device but a node.
        if (frame.place === HERE_PLACE && this.readsOwnWork && this.backend.read) {
          const readed = await this.backend.read(this.asker, frame.place, frame.ask)
          return this.out({
            t: 'readed',
            id: frame.id,
            body: this.spansTold(frame.ask.name, readed.body),
            refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
          })
        }
        if (
          (frame.ask.name === 'todos' && !this.readsTodos) ||
          !this.relaysReads ||
          this.device?.kind === 'local' ||
          !this.backend.read
        )
          return this.out({
            t: 'readed',
            id: frame.id,
            body: null,
            refused:
              frame.ask.name === 'todos' && !this.readsTodos
                ? NO_TODOS_DEVICE
                : (caps(this.backend).reads ?? NO_READS),
          })
        const readed = await this.backend.read(
          this.asker,
          frame.place,
          // No share is pressed on another place's links, so none is asked where one may be handed on.
          shareAskOf(
            todosAskOf(
              frame.ask,
              this.readsTodoParts,
              this.readsTodoWork,
              this.readsTodoKept,
              this.readsTodoLeftOut,
            ),
            false,
          ),
        )
        return this.out({
          t: 'readed',
          id: frame.id,
          body: this.spansTold(frame.ask.name, readed.body),
          refused: readed.refused === null ? null : readed.refused.slice(0, 300) || 'not said',
        })
      }
      case 'shares': {
        // Only its own, from a place that said it puts them up: never another's.
        if (!this.keepsShares) return
        const device = this.device as Device
        // Never more than a place may keep: what comes past it is not gathered.
        const room = PLACE_SHARES_MOST - this.sharesComing.length
        this.sharesComing.push(...frame.shares.slice(0, Math.max(0, room)))
        if (frame.more) return
        const whole = this.sharesComing
        this.sharesComing = []
        this.backend.placeShares?.(
          { device: device.id, name: device.label, user: device.user },
          whole,
        )
        return
      }
      case 'pick': {
        // Only a place that keeps its shares here, and only ever as its own person.
        if (!this.takesPicks || !this.backend.placePicks)
          return this.out({
            t: 'refused',
            id: frame.id,
            why: this.isPlace ? (caps(this.backend).picks ?? NO_PICKS) : 'only a linked Tade picks',
          })
        const device = this.device as Device
        let people: PlacePeople
        try {
          people = await this.backend.placePicks(
            { device: device.id, name: device.label, user: device.user },
            frame.ask,
          )
        } catch (cause) {
          const why = cause instanceof Error ? cause.message : String(cause)
          return this.out({ t: 'refused', id: frame.id, why: why.slice(0, 300) || 'not said' })
        }
        // Never past what a frame may carry: the rest of the people counted, not dropped.
        return this.out({
          t: 'people',
          id: frame.id,
          people: {
            ...people,
            people: people.people.slice(0, PLACE_PEOPLE_MOST),
            more: people.more + Math.max(0, people.people.length - PLACE_PEOPLE_MOST),
            given: people.given.slice(0, PLACE_PEOPLE_MOST),
          },
        })
      }
      case 'shared': {
        // Only an answer to a reader's read relayed down this very socket: another id is nothing here.
        const one = this.keepsShares ? this.sharing.get(frame.id) : undefined
        if (!one) return
        this.sharing.delete(frame.id)
        one.resolve({ body: frame.body, refused: frame.refused })
        return
      }
      case 'readed': {
        // Only an answer to a read relayed down this very socket: another id is nothing here.
        const one = this.isPlace ? this.reading.get(frame.id) : undefined
        if (!one) return
        this.reading.delete(frame.id)
        one.resolve({ body: frame.body, refused: frame.refused })
        return
      }
      case 'viewed': {
        // Only an answer to a look relayed down this very socket: another id is nothing here.
        const one = this.isPlace ? this.viewing.get(frame.id) : undefined
        if (!one) return
        this.viewing.delete(frame.id)
        one.resolve({ agent: frame.agent, refused: frame.refused })
        return
      }
      case 'told':
      case 'acted': {
        // Only an answer to what was relayed down this very socket: another id is nothing here.
        const one = this.isPlace ? this.relaying.get(frame.id) : undefined
        if (!one) return
        this.relaying.delete(frame.id)
        one.resolve({ outcome: frame.outcome, again: frame.again, refused: frame.refused })
        return
      }
      case 'pause': {
        const lane = this.isNode ? this.nodeLanes.get(frame.channel) : undefined
        if (lane) lane.held = true
        return
      }
      case 'resume': {
        const lane = this.isNode ? this.nodeLanes.get(frame.channel) : undefined
        if (!lane) return
        lane.held = false
        goOn(lane)
        return
      }
      case 'hello':
      case 'renew':
        return
    }
  }

  /**
   * A node's journal, given: only from a device linked as a node, only its own
   * — the batch names the node as it was linked — and only to a backend that
   * holds feeds. What the backend could not do is refused in its words, so the
   * node says it and gives again on its next connect.
   */
  private async give(frame: Extract<ClientFrame, { t: 'give' }>): Promise<void> {
    const device = this.device as Device
    const take = this.backend.take
    if (!this.isNode || !take)
      return this.out({
        t: 'refused',
        id: frame.id,
        why: this.isNode
          ? 'this server holds no node’s journal'
          : 'only a device linked as a node gives its journal',
      })
    if (frame.batch.node !== device.label)
      return this.out({
        t: 'refused',
        id: frame.id,
        why: `a node gives only its own journal, and this one was linked as ${device.label}`.slice(
          0,
          300,
        ),
      })
    try {
      const taken = await take.call(
        this.backend,
        { device: device.id, name: device.label },
        frame.batch,
      )
      return this.out({ t: 'taken', id: frame.id, taken })
    } catch (cause) {
      const why = (cause instanceof Error ? cause.message : String(cause)).trim().slice(0, 300)
      return this.out({ t: 'refused', id: frame.id, why: why || 'the batch was not taken' })
    }
  }

  /**
   * A lent tool a local Tade's agent called, run by the backend: only from a
   * device linked as `local`, and answered with what the server's Tade said,
   * or — where it threw — its words as a failed call, which the agent reads.
   * Stopped where the socket ends first.
   */
  private async use(frame: Extract<ClientFrame, { t: 'use' }>): Promise<void> {
    const useLent = this.backend.useLent
    if (!this.lendsTools || !useLent)
      return this.out({
        t: 'refused',
        id: frame.id,
        why:
          this.device?.kind === 'local'
            ? (caps(this.backend).tools ?? NO_TOOLS)
            : 'only a linked Tade is lent a server’s tools',
      })
    let used: LentUsed
    const using = new AbortController()
    this.uses.set(frame.id, using)
    try {
      used = await useLent.call(this.backend, this.asker, frame.use, using.signal)
    } catch (cause) {
      used = { ok: false, text: cause instanceof Error ? cause.message : String(cause) }
    } finally {
      if (this.uses.get(frame.id) === using) this.uses.delete(frame.id)
    }
    return this.out({ t: 'used', id: frame.id, used: { ok: used.ok, text: fitCalled(used.text) } })
  }

  /**
   * A tool a node's agent called, run by the backend: only from a device
   * linked as a node, and answered with whatever the backend's Tade said, or
   * — where it threw — with its words as a failed call, which the agent reads.
   */
  private async call(frame: Extract<ClientFrame, { t: 'call' }>): Promise<void> {
    const device = this.device as Device
    const call = this.backend.call
    if (!this.isNode || !call)
      return this.out({
        t: 'refused',
        id: frame.id,
        why: this.isNode
          ? 'this server runs no tools for its nodes’ agents'
          : 'only a device linked as a node calls a tool for its agents',
      })
    let called: Called
    const giving = new AbortController()
    this.calls.set(frame.id, giving)
    try {
      called = await call.call(
        this.backend,
        { device: device.id, name: device.label },
        frame.call,
        giving.signal,
      )
    } catch (cause) {
      called = { ok: false, text: cause instanceof Error ? cause.message : String(cause) }
    } finally {
      if (this.calls.get(frame.id) === giving) this.calls.delete(frame.id)
    }
    return this.out({
      t: 'called',
      id: frame.id,
      called: { ok: called.ok, text: fitCalled(called.text) },
    })
  }

  /** A conversation's lines before the ones a device holds, each as its stream would have told it. */
  private async page(frame: Extract<ClientFrame, { t: 'page' }>): Promise<void> {
    const { id } = frame
    const refused = (why: string) =>
      this.out({ t: 'refused', id, why: why.slice(0, 300) || 'not read' })
    const stream = streamOf(frame.stream)
    if (stream === null) return refused(`no stream ${frame.stream}`)
    const not = this.notEarlier(stream)
    if (not !== null || this.backend.page === undefined) return refused(not ?? NO_EARLIER)
    // Its stream is told `resync` when it is next followed; a line of the old history is nowhere here.
    if (frame.before.epoch !== this.backend.epoch())
      return refused('this Tade’s history began again since: follow the conversation again')
    const read = await this.backend.page(this.asker, stream, frame.before.seq, frame.most)
    if (typeof read === 'string') return refused(read)
    const items = read.items.flatMap((item) => this.toldOf(item) ?? [])
    return this.out({ t: 'paged', id, ...fitPage({ items, earlier: read.earlier }) })
  }

  private sub(
    id: string,
    name: string,
    from: { epoch: string; seq: number } | null,
    newest?: number,
  ): void {
    const stream = streamOf(name)
    if (stream === null) {
      this.out({ t: 'refused', id, why: `no stream ${name}` })
      return
    }
    const not = newest === undefined ? null : this.notEarlier(stream)
    if (not !== null) {
      this.out({ t: 'refused', id, why: not })
      return
    }
    this.following.get(id)?.close()
    const epoch = this.backend.epoch()
    let after = from?.seq ?? 0
    if (from !== null && from.epoch !== epoch) {
      this.out({ t: 'resync', sub: id, epoch })
      after = 0
    }
    // A turn's own line handed over since it was looked for says more than `opened` does.
    let turned = false
    const conversation = stream.kind === 'conversation' ? stream.conversation : null
    let lines = 0
    let opening = conversation !== null && this.dropConversation !== undefined
    const drop = (): boolean => {
      if (!opening || conversation === null) return false
      if (this.dropConversation?.({ id, conversation, lines }) !== true) return false
      opening = false
      this.dropSocket()
      return true
    }
    if (drop()) return
    const followed = this.backend.follow(
      this.asker,
      stream,
      after,
      (item) => {
        // Behind: trace goes first; far behind, the socket closes and its client resumes by cursor.
        // Said as `behind`, so a client tells a slow reader from a server stopping (`BYES`).
        if (this.ws.bufferedAmount > FAR_BEHIND) return this.bye('behind')
        if (this.ws.bufferedAmount > BEHIND && item.urgency === 'trace') {
          this.dropped++
          return
        }
        if (turnOf(item) !== null) turned = true
        const told = this.toldOf(item)
        if (told !== null) {
          this.out({ t: 'ev', sub: id, at: { epoch, seq: item.seq }, item: told })
          if (opening) {
            lines++
            drop()
          }
        }
      },
      (seq, opened) => {
        opening = false
        this.out({
          t: 'caught',
          sub: id,
          at: { epoch, seq },
          ...(opened === undefined
            ? {}
            : { opened: { ...opened, turn: turned ? null : opened.turn } }),
        })
      },
      // Its cursor was further back than the backlog a stream hands over: what
      // the device holds has a hole, so it is told to forget it, as for an epoch.
      () => this.out({ t: 'resync', sub: id, epoch }),
      (why) => {
        // Only while this is still the sub of that id: one closed or replaced since is not told.
        if (this.following.get(id) !== followed) return
        this.following.delete(id)
        this.out({ t: 'refused', id, why: why.slice(0, 300) || 'not followed' })
      },
      newest,
    )
    if (typeof followed === 'string') {
      this.out({ t: 'refused', id, why: followed })
      return
    }
    // Ended while it was handing the backlog over — too far behind, say — so nothing will close it later.
    if (this.ended) {
      followed.close()
      return
    }
    this.following.set(id, followed)
  }

  /**
   * One terminal followed (`shells`): each look as a `shell` frame — cut into
   * frames of one `rev` where it is longer than one — the next asked for only
   * once the socket has sent the last, and `over` once. Held among the
   * socket's follows, so `unsub` and the socket's end let go of it.
   */
  private followShell(frame: Extract<ClientFrame, { t: 'follow' }>): void {
    const { id } = frame
    const over = (why: ShellWhyName) => {
      if (!this.following.delete(id)) return
      this.out({ t: 'over', id, why, said: SHELL_WHY_SAID[why] })
    }
    if (!this.showsShells || !this.backend.followShell) {
      this.out({ t: 'refused', id, why: caps(this.backend).shells ?? NO_SHELLS_HERE })
      return
    }
    if (this.following.has(id)) {
      this.out({ t: 'refused', id, why: 'that id is following something already' })
      return
    }
    if (this.shellFollows() >= SHELL_FOLLOWS_MOST) {
      this.out({ t: 'over', id, why: 'too_many', said: SHELL_WHY_SAID.too_many })
      return
    }
    const placeholder: Following = { close: () => {} }
    this.following.set(id, placeholder)
    this.shellIds.add(id)
    const look = async (one: ShellLook) => {
      if (this.following.get(id) === undefined) return
      const parts = shellParts(one, MAX_FRAME - 1024)
      for (const [n, part] of parts.entries())
        this.out({ t: 'shell', id, look: part, more: n < parts.length - 1 })
      await this.sent()
    }
    const followed = this.backend.followShell(
      this.asker,
      { id: frame.shell, since: frame.since, from: frame.from },
      look,
      over,
    )
    if (typeof followed === 'string') {
      this.following.delete(id)
      this.shellIds.delete(id)
      this.out({ t: 'refused', id, why: followed.slice(0, 300) || 'not said' })
      return
    }
    if (this.following.get(id) !== placeholder || this.ended) {
      followed.close()
      return
    }
    this.following.set(id, {
      close: () => {
        this.shellIds.delete(id)
        followed.close()
      },
    })
  }

  /** How many terminals this socket follows now. */
  private shellFollows(): number {
    let n = 0
    for (const one of this.shellIds) if (this.following.has(one)) n += 1
    return n
  }

  /** Once what was sent so far has left, as far as the socket can tell: never long. */
  private sent(): Promise<void> {
    if (this.ws.bufferedAmount < SHELL_BEHIND) return Promise.resolve()
    return new Promise((resolve) => {
      const check = () => {
        if (this.ended || this.ws.bufferedAmount < SHELL_BEHIND) resolve()
        else setTimeout(check, 50).unref?.()
      }
      check()
    })
  }

  /** A code, for a device whose hello said it reads one (`reasons`); nothing for any other. */
  private coded(code: Reason | undefined): { code?: Reason } {
    return code !== undefined && this.readsReasons ? { code } : {}
  }

  private async open(id: string, lane: string, mode: 'watch' | 'take'): Promise<void> {
    const caps = this.backend.capabilities
    const offered = this.offersTerminal
    if (offered !== true)
      return this.out({
        t: 'refused',
        id,
        why: offered,
        ...this.coded(caps.codes?.terminal),
      })
    const channel = this.freeChannel()
    if (channel === null) return this.out({ t: 'refused', id, why: 'too many terminals open' })
    // What the lane shows before it is handed over — its screen so far — is
    // held until the device has been told the channel, then sent in order.
    let early: Uint8Array[] | null = []
    let endedEarly: { why: string; code?: Reason } | null = null
    const send = (data: Uint8Array) => {
      if (this.ws.readyState === this.ws.OPEN) this.ws.send(withChannel(channel, data))
    }
    this.reserved.add(channel)
    const side = await this.backend
      .terminal(
        this.asker,
        lane,
        mode,
        (data) => {
          if (early) return void early.push(Uint8Array.from(data))
          if (this.lanes.has(channel)) send(data)
        },
        (why, code) => {
          if (early) {
            endedEarly ??= { why, ...(code !== undefined ? { code } : {}) }
            return
          }
          if (!this.lanes.delete(channel)) return
          this.out({ t: 'closed', channel, why, ...this.coded(code) })
        },
      )
      .finally(() => this.reserved.delete(channel))
    if (this.ended) {
      if (typeof side !== 'string' && !('code' in side)) side.close()
      return
    }
    if (typeof side === 'string') return this.out({ t: 'refused', id, why: side })
    if ('code' in side)
      return this.out({ t: 'refused', id, why: side.why, ...this.coded(side.code) })
    this.lanes.set(channel, { side, mode, lane })
    this.out({ t: 'opened', id, channel, lane, mode })
    this.backend.noted?.({
      type: 'terminal',
      user: this.asker.user,
      device: this.asker.device,
      lane,
      act: mode === 'take' ? 'take' : 'open',
    })
    const held = early
    early = null
    for (const data of held) send(data)
    if (endedEarly !== null && this.lanes.delete(channel)) {
      const { why, code } = endedEarly
      this.out({ t: 'closed', channel, why, ...this.coded(code) })
    }
  }

  /** Bytes typed into a lane — only one this socket took — or a lane a node carries, showing. */
  typed(data: Buffer): void {
    const carried = this.nodeLanes.get(data[0] ?? 0)
    if (carried) {
      carried.bytes(data.subarray(1))
      return
    }
    const lane = this.lanes.get(data[0] ?? 0)
    if (lane?.mode !== 'take') return
    const bytes = data.subarray(1)
    lane.side.write(bytes)
    this.backend.noted?.({
      type: 'terminal',
      user: this.asker.user,
      device: this.asker.device,
      lane: lane.lane,
      act: 'type',
      keys: keysTyped(bytes),
    })
  }
}

// The same count Away keeps for a shell act: a character each, and an escape
// sequence for an arrow, a function key or an Alt-letter one. Only the number
// crosses the backend port, never the bytes that were typed.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape a key begins with
const ONE_KEY = /\x1b\[[0-?]*[ -/]*[@-~]|\x1bO.|\x1b[^[O]|[\s\S]/gu

function keysTyped(data: Uint8Array): number {
  return new TextDecoder().decode(data).match(ONE_KEY)?.length ?? 0
}

/**
 * A channel a node carries for the server: what it sends handed to `bytes`,
 * and what is written to it held back (`sent`) while the node said `pause`
 * or the socket has not yet taken all of it.
 */
interface NodeLane {
  bytes: (data: Uint8Array) => void
  ended: Ended
  held: boolean
  /** Pieces handed to the socket that it has not yet written. */
  unsent: number
  /** Whoever waits on `sent`, told once it is neither held nor unsent. */
  waiting: (() => void)[]
}

/** Those waiting on a lane told to go on, once nothing holds it back. */
function goOn(lane: NodeLane): void {
  if (lane.held || lane.unsent > 0) return
  const waiting = lane.waiting.splice(0)
  for (const done of waiting) done()
}

/** A lane gone: nothing will be held back on it again, so nobody waits on it. */
function letGo(lane: NodeLane): void {
  for (const done of lane.waiting.splice(0)) done()
}

/** The most bytes one binary frame carries after its channel: a frame is `MAX_FRAME` whole. */
export const CARRIED_MOST = MAX_FRAME - 1

/** Bytes in pieces a binary frame each can carry, in order; the bytes themselves where they fit. */
export function piecesOf(data: Uint8Array): Uint8Array[] {
  if (data.length <= CARRIED_MOST) return [data]
  const pieces: Uint8Array[] = []
  for (let at = 0; at < data.length; at += CARRIED_MOST)
    pieces.push(data.subarray(at, at + CARRIED_MOST))
  return pieces
}

/** A terminal's bytes as a binary frame: the channel first. */
function withChannel(channel: number, data: Uint8Array): Buffer {
  const frame = Buffer.allocUnsafe(data.length + 1)
  frame[0] = channel
  frame.set(data, 1)
  return frame
}

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > MAX_FRAME) return null
  }
  try {
    const got: unknown = JSON.parse(text || '{}')
    return typeof got === 'object' && got !== null && !Array.isArray(got)
      ? (got as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function send(
  res: ServerResponse,
  status: number,
  out: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(JSON.stringify(out))
}

export { bodyOf }
