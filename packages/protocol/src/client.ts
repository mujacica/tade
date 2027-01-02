import type {
  Capability,
  ClientFrame,
  ConversationId,
  Cursor,
  Item,
  Opened,
  Outcome,
  Reason,
  ServerFrame,
  Session,
} from './frames.ts'
import type { Glance } from './glance.ts'
import type { LentTools, LentUse, LentUsed } from './lent.ts'
import type { MachinesNow } from './machines.ts'
import type {
  Called,
  FeedBatch,
  FeedTaken,
  LaneDoing,
  NodeReport,
  NodeVerb,
  ToolCall,
} from './node.ts'
import type { MadeShare, SharePeopleSaid } from './pages.ts'
import type { PeekAsk, PeekNow } from './peek.ts'
// Types only, like every import here: `place.ts` is zod, and the desk's browser loads this file alone.
import type {
  PageCap as PageCapName,
  PickAsk,
  PlaceHandler,
  PlacePeople,
  PlaceReport,
  PlaceShare,
  ReadAsk,
  Readed,
  Relayed,
  Viewed,
} from './place.ts'
import type { PushAsk } from './push-tokens.ts'
import type { ProjectStanding } from './standing.ts'

/**
 * `frames.ts`'s `LEAVE_PATH`, said again: a value from there would load
 * `frames.ts` → `node.ts` → this file in a cycle, and `ATTACH_MS` came out NaN.
 * `test/linked.test.ts` holds the two equal.
 */
export const LEAVE_AT = '/v1/devices/leave'

// A `tade/1` client: what local Tade, the desk and a node hold to talk to a
// server. It imports nothing but types, and needs only the platform's own
// `WebSocket` and `fetch`, so the very same file runs in Node and — with its
// types stripped as it is served — in the desk's browser.
//
// What it keeps for its caller:
//
// - **A session.** Minted by signing the server's nonce with the device's key
//   (the caller's `sign`, so the key never passes through here), renewed before
//   it lapses on the open socket (`renew`) — by dialling again with a new one,
//   at a server that cannot — and minted again whenever the
//   server says `expired` or `no_session` — which is what a restarted server
//   says, because sessions live in its memory. Streams resume by cursor, so a
//   redial loses nothing.
// - **Streams by cursor.** Every subscription remembers the cursor after the
//   last line it was handed, and on every reconnect asks again from there, so a
//   dropped socket or a restarted server costs exactly the lines it missed. A
//   `resync` (the server's history was lost) is handed to the caller, whose copy
//   is then stale, and the stream starts again from its start.
// - **What was said and acted while away.** A say or an act made while the
//   socket is down waits with its idempotency key and is sent once it is back;
//   one in flight when the socket dropped is sent again with the same key, and
//   the server answers the first answer again rather than doing it twice.
// - **Revoked is the end.** A revoked device stops, and says so, rather than
//   trying again for ever.

/**
 * Why `/v1/sessions` (or its challenge) refused, as the server says it in `why`. Only `device` —
 * the server no longer knows this device, or it was revoked — is the end. A nonce that lapsed or
 * was lost (a server restart between challenge and session) and a signature it would not take
 * are asked again with a fresh challenge, because a 401 is not a revocation. `login` is a
 * browser whose passkey login is older than `passkey_hours` (`LinkServerOptions.loginUntil`):
 * its key still holds, and only the person's passkey gives it a session again.
 */
export const SESSION_REFUSED = {
  device: 'no such device',
  nonce: 'stale_nonce',
  signature: 'bad_signature',
  login: 'login_lapsed',
} as const

/**
 * What the link says while its device's passkey login has run out (`SESSION_REFUSED.login`):
 * the `why` of its `offline`, which the desk reads to put the passkey in front of the person.
 */
export const LOGIN_LAPSED = 'this browser’s passkey login ran out: sign in with your passkey again'

/** Why a turn is not stopped where a server says no turns (its welcome lacks `turns`). */
export const NO_TURNS = 'this server says no turns of its orchestrator, so it stops none'

/** Why a project's queued work, schedules and checks are not asked where a server says none. */
export const NO_LOOKS =
  'this server does not say where a project’s queued work, schedules and checks stand'

/** Why a server is not asked what waits on the person: its welcome does not say `glances`. */
export const NO_GLANCES = 'this server does not say what waits on you or how its queues stand'

/** Why a server is not asked what its machines are labelled: its welcome does not say `machines`. */
export const NO_MACHINES =
  'this server does not say what its machines are labelled with: it is older than labels'

/** Why a server is not asked for the tools it holds: its welcome does not say `tools`. */
export const NO_TOOLS =
  'this server lends no MCP servers to its machines: it is older than server-held tools'

/** Why a project's checkout and notes are not asked where a server's welcome does not say `peeks`. */
export const NO_PEEKS = 'this server does not say what a project’s checkout and notes hold'

/** Why a server is not asked where to push: its welcome does not say `pushes` (`push-tokens.ts`). */
export const NO_PUSHES = 'this server sends no pushes to a phone’s app'

/** Why a device that is no app is refused a `push`: only a phone's or a desktop's app is pushed to. */
export const ONLY_PHONES =
  'only a phone’s or a desktop’s app is pushed to: link it as a phone or a desktop'

/** The device kinds an app is pushed to (`push-tokens.ts`): a phone, and a desktop app linked from away. */
export const PUSHED_KINDS: ReadonlySet<string> = new Set(['phone', 'desktop'])

/** Why a device is sent no `notice`: its machine's welcome does not say `notices`. */
export const NO_NOTICES = 'this machine sends no notifications down an open socket'

/** Why words are not taken for a place where a server's welcome does not say `tells`. */
export const NO_TELLS = 'this server relays nothing said to another machine’s Tade'

/** Why an agent of another place is not looked at where a server's welcome does not say `views`. */
export const NO_VIEWS = 'this server relays no look at another machine’s agents'

/**
 * The most of a read's answer, in bytes as it rides in a frame: `place.ts`'s `READ_MOST`, said again because
 * this file imports types only, and held equal by `test/linked.test.ts`.
 */
export const READ_ANSWER_MOST = 56 * 1024

/** Why another place's halves are not read where a server's welcome does not say `reads`. */
export const NO_READS = 'this server relays no read of another machine’s agents’ work'

/** Why a place's shares are not kept on a server whose welcome does not say `shares`. */
export const NO_SHARES = 'this server keeps no machine’s shares and relays no reader to one'

/** Why a place is told none of the server's people where its welcome does not say `picks`. */
export const NO_PICKS = 'this server hands no machine’s shares to its people'

/**
 * How long a place waits on its server's people: `place.ts`'s `PICK_MS`, said again because this
 * file imports types only, and held equal by `test/place-shares.test.ts`.
 */
export const PICKS_WAIT_MS = 15_000

/**
 * The most shares one `shares` frame carries: `place.ts`'s `SHARES_PER_FRAME`, said again because
 * this file imports types only, and held equal by `test/linked.test.ts`.
 */
export const SHARES_FRAME_MOST = 50
/**
 * Why a server closes a terminal whose node's link dropped under it: a link
 * going, not the lane ending, which the device reads as such (`closed`).
 */
export const NODE_DROPPED = 'the node’s link dropped'

/** Why a server's own task's commits are not read: its welcome does not say `commits`. */
export const NO_COMMITS_HERE =
  'that Tade is older than this device and sends none of a task’s commits: update it'

/**
 * Why an approval is not answered for the rest of its task: no machine keeps
 * a rule for one task — an approval is allowed once, or denied, and the only
 * standing yes is the machine's own `approvals.auto_allow`, set there.
 */
export const NO_ALWAYS =
  'this machine allows an approval once or denies it: it keeps no rule for one task'

/** Why a server's own task's diff is not read as hunks: its welcome does not say `hunks`. */
export const NO_HUNKS_HERE =
  'that Tade is older than this device and sends no file’s diff as hunks: update it'

/** Why a server's own settings are not read: its welcome does not say `settings`. */
export const NO_SETTINGS_HERE =
  'that Tade is older than this device and says none of its settings: update it'

/** Why a server's accounts and projects are not read: its welcome does not say `cards`. */
export const NO_CARDS_HERE =
  'that Tade is older than this device and shows its accounts and projects only on its Away page: update it'

/** Why a link's model and thinking are not changed from a device: the server's welcome does not say `linkEdits`. */
export const NO_LINK_EDITS_HERE =
  'that Tade is older than this device and changes a link’s model only on its own Settings: update it'

/** Why a thread's commands are words there: the server's welcome does not say `threadCommands`. */
export const NO_THREAD_COMMANDS_HERE =
  'that Tade takes a thread’s commands only at its own window: update it, or use the presses'

/** Why a group's own settings are not read: the server's welcome does not say `groupPages`. */
export const NO_GROUP_PAGES_HERE =
  'that Tade changes what a group shares only on its own Settings: update it'

/** Why a project's checkout is not opened in place: the server's welcome does not say `sides`. */
export const NO_SIDES_HERE =
  'that Tade is older than this device and opens no file or project diff in place: update it'

/** Why a file's lines come uncoloured: the server's welcome does not say `spans`. */
export const NO_SPANS_HERE =
  'that Tade is older than this device and sends no file’s colours: its lines are drawn plain'

/** Why a server's threads are not read: its welcome does not say `threads`. */
export const NO_THREADS_HERE =
  'that Tade is older than this device and keeps no threads it can show: update it'

/** Why no picture said with a message is named or read: the server's welcome does not say `attachments`. */
export const NO_ATTACHMENTS_HERE =
  'that Tade is older than this device and names no picture said with a message: update it'

/** Why a server takes no files a device hands over (`hands`). */
export const NO_HANDS_HERE = 'this machine keeps no files a device hands over'

/** Why a server's `steer` takes no files for the agent: its welcome does not say `steerFiles`. */
export const NO_STEER_FILES_HERE =
  'that Tade takes words alone for a running agent: send a picture to it in a thread, or update it'

/** Why no thread model, search or recent threads: the server's welcome does not say `threadModels`. */
export const NO_THREAD_MODELS_HERE =
  'that Tade is older than this device and says no thread’s model, search or recent threads: update it'

/** Why nothing says whose a channel is: the server's welcome does not say `threadOwners`. */
export const NO_THREAD_OWNERS_HERE =
  'that Tade is older than this device and does not say whose a channel is: update it'

/** Why no channel's messages, nor who may be asked there: the server's welcome does not say `channelStream`. */
export const NO_CHANNEL_STREAM_HERE =
  'that Tade is older than this device and shows no channel’s messages: update it'

/** Why no thread says how its work goes: the server's welcome does not say `threadUpdates`. */
export const NO_THREAD_UPDATES_HERE =
  'that Tade is older than this device and does not say how the work in a thread goes: update it'

/** Why nothing says what is new across the channels: the server's welcome does not say `catchUp`. */
export const NO_CATCH_UP_HERE =
  'that Tade is older than this device and does not say what is new across its channels: update it'

/** Why a glance says nothing of what a finished task's agent said: the welcome does not say `finishSaid`. */
export const NO_FINISH_SAID =
  'that Tade is older than this device and does not say what was said when a task finished: update it'

/** Why a glance does not say who started a task: the server's welcome does not say `origin`. */
export const NO_ORIGIN =
  'that Tade is older than this device and does not say who started a task: update it'

/** Why a waiting row's words are not apart: the server's welcome does not say `waitingParts`. */
export const NO_WAITING_PARTS =
  'that Tade is older than this device and says a question and the words round it as one: update it'

/** Why a glance does not say when a task was made: the server's welcome does not say `createdAt`. */
export const NO_CREATED_AT =
  'that Tade is older than this device and does not say when a task was made: update it'

/** Why a glance does not say what a started task had waited on: the server's welcome does not say `taskWaits`. */
export const NO_TASK_WAITS =
  'that Tade is older than this device and says what a task waits on only while it is queued: update it'

/** Why no line says which thread it was asked in: the server's welcome does not say `inThread`. */
export const NO_IN_THREAD =
  'that Tade is older than this device and does not say which thread a question was asked in: update it'

/** Why a conversation is not opened on its newest lines: the server's welcome does not say `earlier`. */
export const NO_EARLIER =
  'that Tade is older than this device and sends a conversation only whole: update it'

/** Why no to-do row says its part of the list: the server's welcome does not say `todoParts`. */
export const NO_TODO_PARTS =
  'that Tade is older than this device and does not say which part of the list a to-do is in: update it'

/** Why no to-do row says what came of it: the server's welcome does not say `todoWork`. */
export const NO_TODO_WORK =
  'that Tade is older than this device and does not say what came of a to-do: update it'

/** Why no to-do's work says what its removal kept: the server's welcome does not say `todoKept`. */
export const NO_TODO_KEPT =
  'that Tade is older than this device and does not say what removing an agent kept: update it'

/** Why no to-do answer says how many closed-project items were left out (`todoLeftOut`). */
export const NO_TODO_LEFT_OUT =
  'that Tade is older than this device and does not say how many to-dos closed projects left out: update it'

/** Why a link already made is not switched or handed on: the server's welcome does not say `shareEdits`. */
export const NO_SHARE_EDITS =
  'that Tade is older than this device and only makes links and takes them back: update it, or change one on its Away page'

/** Whether an act is one of a share's presses on a link already made, which `shareEdits` says. */
export function editsShare(verb: string, body: unknown): boolean {
  if (verb !== 'share' || typeof body !== 'object' || body === null) return false
  const { press } = body as { press?: unknown }
  return press === 'set' || press === 'people'
}

/** Why a tool line carries no preview: the server's welcome does not say `toolPreview`. */
export const NO_TOOL_PREVIEW_HERE =
  'that Tade is older than this device and says no line of what a tool answered: update it'

/** Why a glance carries no machine on a task: the server's welcome does not say `machine`. */
export const NO_MACHINE =
  'that Tade is older than this device and says no task’s machine: update it'

/** Why a glance carries no check rows: the server's welcome does not say `checkRows`. */
export const NO_CHECK_ROWS =
  'that Tade is older than this device and says only how a task’s checks add up: update it'

/** Why a glance carries no Inbox words on a row: the server's welcome does not say `inboxSays`. */
export const NO_INBOX_SAYS =
  'that Tade is older than this device and says no Inbox words on a glance: update it'

/** Why a glance carries no background jobs: the server's welcome does not say `jobs`. */
export const NO_JOBS =
  'that Tade is older than this device and says nothing of what its orchestrator left running: update it'

/** Why a glance carries no job's last line and no ended jobs: the welcome does not say `jobsDetail`. */
export const NO_JOBS_DETAIL =
  'that Tade is older than this device and says neither what its background jobs last printed nor which ended: update it'

/** Why a glance lists no orchestrators to choose between: the server's welcome does not say `talks`. */
export const NO_TALKS =
  'that Tade is older than this device and lets you talk only to its own orchestrator: update it'

/** Why a glance carries no agent figures or queue tree: the server's welcome does not say `figures`. */
export const NO_FIGURES =
  'that Tade is older than this device and says only each agent’s mark and its queue’s order: update it'

/** Why a glance says no task's collisions: the server's welcome does not say `conflicts`. */
export const NO_CONFLICTS =
  'that Tade is older than this device and says nothing of which work would collide: update it'

/** Why a glance says nothing of a queued piece's own page: the server's welcome does not say `queuedPages`. */
export const NO_QUEUED_PAGES =
  'that Tade is older than this device and says no more of queued work than why it waits: update it'

/** Why an agent's menu is not read: the server's welcome does not say `menus`. */
export const NO_MENUS_HERE =
  'that Tade is older than this device and builds no agent’s menu for it: update it, or use the presses here'

/** Why a tree is not read — reviews, checks, a log, findings, a commit: the server's welcome does not say `trees`. */
export const NO_TREES_HERE =
  'that Tade is older than this device and reads no reviews, check logs or findings for it: update it, or read them on its Away page'

/** Why usage over a window is not read: the server's welcome does not say `usage`. */
export const NO_USAGE_HERE =
  'that Tade is older than this device and says only today’s spend: update it, or read Usage on its Away page'

/** `place.ts`'s `PAGE_READS`, said again as values: this file imports nothing from there but types. */
const PAGE_READ_CAPS: Readonly<Record<string, PageCapName>> = {
  plain: 'plainPages',
  notes: 'notes',
  skills: 'skills',
  answer: 'answers',
  'chat find': 'chatFind',
  'chat page': 'chatFind',
  'said find': 'saidFind',
  lists: 'lists',
  devices: 'devices',
  shares: 'devices',
  roots: 'roots',
  comments: 'docComments',
  job: 'jobOpen',
  'document share': 'documentShares',
  'document download': 'documentDownloads',
  'link address': 'linkAddress',
  'gate looks': 'gateLooks',
  'gate picture': 'gateLooks',
}

/** Why a device is sent no `changed`: its machine does not say when a glance moves. */
export const NO_CHANGED =
  'that Tade does not say when what a glance shows has moved: this device glances every few seconds instead'

/** Why one of `pages.ts`'s reads is not answered, by its capability: that Tade is older than the device. */
export const NO_PAGE_HERE: Readonly<Record<PageCapName, string>> = {
  plainPages:
    'that Tade is older than this device and reads no settings group or plain page for it: update it, or use its Away page',
  notes: 'that Tade is older than this device and lists no notes for it: update it',
  skills: 'that Tade is older than this device and lists no skills for it: update it',
  answers:
    'that Tade is older than this device and reads no call’s whole answer for it: update it, or open it on its Away page',
  chatFind:
    'that Tade is older than this device and searches none of its conversation for it: update it',
  saidFind:
    'that Tade is older than this device and searches no agent’s conversation for it: update it',
  lists:
    'that Tade is older than this device and shows none of its extensions’ sections to it: update it',
  devices:
    'that Tade is older than this device and lists no devices or shares for it: update it, or use its Away page',
  roots: 'that Tade opens no project from a device',
  docComments:
    'that Tade is older than this device and reads no comments on a document for it: update it',
  jobOpen:
    'that Tade is older than this device and opens no background job for it: update it, or open it on its Away page',
  documentShares:
    'that Tade is older than this device and shares no document for it: update it, or share it on its Away page',
  documentDownloads:
    'that Tade is older than this device and sends no document whole: update it, or download it on its Away page',
  linkAddress:
    'that Tade is older than this device and does not say where its links go: copy this device’s own address for it',
  gateLooks:
    'that Tade is older than this device and does not say what a check of finished work is doing: update it',
}

/** Why a look says no project's queue or schedules' revision: the server's welcome does not say `queuePresses`. */
export const NO_QUEUE_PRESSES =
  'that Tade is older than this device and says no project’s queue to pause or automation to make from here: update it'

/** Why a glance carries no whole Inbox: the server's welcome does not say `inbox`. */
export const NO_INBOX =
  'that Tade is older than this device and says only its questions, approvals and documents: update it'

/** Why a glance carries no tokens by model: the server's welcome does not say `models`. */
export const NO_MODELS =
  'that Tade is older than this device and says nothing of the tokens each model took today: update it'

/** Why a glance carries no strip: the server's welcome does not say `foot`. */
export const NO_FOOT =
  'that Tade is older than this device and says nothing of what its strip shows: update it'

/** Why a glance's questions carry no option's changes: the server's welcome does not say `asksSets`. */
export const NO_ASKS_SETS =
  'that Tade is older than this device and does not say what an option changes: answer that question where the changes are shown, or update it'

/** Why a server's own documents are not read: its welcome does not say `documents`. */
export const NO_DOCUMENTS_HERE =
  'that Tade is older than this device and sends none of its documents: update it'

/** Why the documents are not drawn as a gallery: the server's welcome does not say `documentGallery`. */
export const NO_DOCUMENT_GALLERY =
  'that Tade is older than this device and draws no small preview of a document: update it'

/** Why a film or a PDF is not opened: the server's welcome does not say `documentFiles`. */
export const NO_DOCUMENT_FILES =
  'that Tade is older than this device and sends no film or PDF: update it'

/** Why no version of a document is read: the server's welcome does not say `documentVersions`. */
export const NO_DOCUMENT_VERSIONS =
  'that Tade is older than this device and keeps no version of a document: update it'

/** Why what a task handed over is not listed: the server's welcome does not say `handedOver`. */
export const NO_HANDED_OVER =
  'that Tade is older than this device and lists no files beside a document: update it'

/** Why no file beside the documents is listed: the server's welcome does not say `looseDocuments`. */
export const NO_LOOSE_DOCUMENTS =
  'that Tade is older than this device and lists only the documents its agents handed over: update it'

/** Why a server's own to-do list is not read: its welcome does not say `todos`. */
export const NO_TODOS_HERE =
  'that Tade is older than this device and sends none of its to-do list: update it'

/** Why a glance carries no places: that Tade's welcome does not say `places`. */
export const NO_PLACES = 'that Tade does not say which places you talk to it at: update it'

/** Why a glance carries no plan limits: that Tade's welcome does not say `limits`. */
export const NO_LIMITS = 'that Tade does not say how its sign-ins’ plans stand: update it'

/** Why a glance carries no spend: that Tade's welcome does not say `spend`. */
export const NO_SPEND = 'that Tade does not say what it spent today: update it'

/** Why an agent's work on a server is not read from here: it is older than the `work` read. */
export const NO_WORK_HERE =
  'that Tade Server is older than this machine and sends none of its agents’ history: update it to 0.6.0'

/** The constructor of a WebSocket, as the platform has it. */
export type SocketMaker = new (url: string) => WebSocket

export type LinkState = 'connecting' | 'open' | 'offline' | 'revoked' | 'closed'

export interface ClientOptions {
  /** The server: `https://next.tade.example`, or `http://127.0.0.1:7480` on one machine. */
  url: string
  device: string
  /** Sign a session proof with the device's own key. */
  sign: (text: string) => string | Promise<string>
  /** The server's origin, as the proof names it; the URL's own unless said. */
  origin?: string
  caps?: Partial<Record<Capability, boolean>>
  why?: Partial<Record<Capability, string>>
  WebSocket?: SocketMaker
  fetch?: typeof fetch
  /** How long to wait before the next try, by how many have failed in a row. */
  backoff?: (attempt: number) => number
  /** Told whenever the link changes state. */
  onState?: (state: LinkState, why: string | null) => void
  /** How long before a session lapses it is renewed. */
  renewBeforeMs?: number
  clock?: () => number
  /**
   * For a node: what it does when its server asks (`node.ts`). With one, the
   * hello says `node`, and a server that takes nodes asks this device to run
   * boxes and carry their lanes' terminals.
   */
  node?: NodeHandler
  /**
   * For a local Tade: itself as a place on its server's rail (`place.ts`).
   * With one, the hello says `hub`, and a server that is a hub is told what it
   * reports and relays its owner's acts down to it.
   */
  place?: PlaceHandler
  /** How long `open` waits for the server to say a terminal opened, or why not. */
  openMs?: number
  /** For a node: how long it gives itself to open a lane it was asked for before it says it could not. */
  nodeOpenMs?: number
  /** How long one dial may take — a session minted, the socket opened and welcomed — before it is given up and tried again. */
  dialMs?: number
  /**
   * Told when the server says what a glance shows has moved (`changed`): glance again. With one,
   * the hello says `changed`; a device still glances now and then, since a nudge may be missed.
   */
  onChanged?: () => void
}

/**
 * How long one dial may take before it is given up and tried again. A dial
 * with no deadline waited for ever: on ipax (14 Dec) the node dialled while its
 * server was being restarted, and stayed `connecting` with no line after it —
 * no boxes reopened, nothing started — until somebody restarted the node.
 */
export const DIAL_MS = 20_000

/**
 * Where the backoff starts after the server refused a hello as `malformed` or
 * `version`: far enough along that the default waits its longest (30 s), so a
 * server that cannot read this Tade yet is asked twice a minute, not hammered.
 */
const REFUSED_ATTEMPT = 7

/**
 * How long a device waits for a terminal to open: longer than the server's
 * whole path to a node (where the lane is, then `ATTACH_MS`), so it is the
 * server's words that arrive, and never silence.
 */
export const OPEN_MS = 30_000

/** How long a node may take to open a lane it holds before it says it could not. A lane gone is answered at once. */
export const NODE_OPEN_MS = 10_000

/** A lane's terminal at a node, as it hands one over to be carried. */
export interface NodeTerminal {
  /** Keys typed at the far end; only for `take`. */
  write(bytes: Uint8Array): void
  resize(cols: number, rows: number): void
  close(): void
  /**
   * Send nothing more until `resume`: the server's far end reads slower than
   * this sends (`pause`). Absent where it cannot hold back, which then does not.
   */
  pause?(): void
  resume?(): void
  /**
   * Call `done` once what was written has gone on and more may be: at once
   * where nothing holds it, later where what it is written into takes it
   * slower than the server sends. Until then the server is told to `pause`
   * the channel. Absent where nothing can be held back.
   */
  sent?(done: () => void): void
}

/**
 * What a node may say to its server unasked, while it is linked: a tool one of
 * its agents called, for the server to run (`call`), and one lane's agent as
 * its supervision has it now (`doing`, null where its agent ended).
 */
export interface NodeUplink {
  /** Aborting `signal` tells the server its agent gave the call up (`uncall`). */
  call(call: ToolCall, signal?: AbortSignal): Promise<Called>
  doing(lane: string, now: LaneDoing | null): void
  /** What the node is and how full it is now (`NodeReport`). */
  report(report: NodeReport): void
}

/** What a node does when its server asks. */
export interface NodeHandler {
  /**
   * Linked, and welcomed as a node: told every time, so whatever it tells the
   * server of its lanes it tells again from the start on a new socket.
   */
  linked?(up: NodeUplink): void
  /** One verb: its answer, or a throw whose message is the node's own words. */
  ask(verb: NodeVerb, body: unknown): Promise<unknown>
  /** A lane's terminal: `bytes` is handed what it shows; a string is why not. */
  attach(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<NodeTerminal | string>
  /**
   * A port on the loopback inside one of its boxes, as a byte stream each way
   * (`reach`): `bytes` is handed what it sends; a string is why not. A node
   * with none refuses every `reach` in words.
   */
  reach?(
    box: string,
    port: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<NodeTerminal | string>
}

/**
 * The most bytes a node puts in one binary frame after its channel: the
 * server reads no frame past `MAX_FRAME` (64 KiB) whole, and ends the socket
 * on one. Written out rather than imported, since this file imports types only.
 */
const NODE_PIECE = 64 * 1024 - 1

/** What a stream hands its reader. */
export interface StreamReader {
  /** Each line, once and in order. */
  item(item: Item, at: Cursor): void
  /** The backlog is over; what follows is live. */
  caught?(at: Cursor, opened?: Opened): void
  /** The server lost the history this stream's copy was of: forget it; the stream starts again. */
  resync?(epoch: string): void
  /** The server would not serve it, and why. The subscription ends. */
  refused?(why: string): void
}

export interface Subscription {
  readonly stream: string
  /** Where it resumes from: just after the last line it handed over. */
  readonly cursor: Cursor | null
  close(): void
}

export interface Said {
  at: Cursor
  again: boolean
}

export interface Acted {
  outcome: Outcome | null
  again: boolean
  refused: string | null
  /** The link a `share` made, this once; absent on every other answer. */
  made?: MadeShare
  /** The linked server's people, on a `share`'s `people` press; absent on every other answer. */
  there?: SharePeopleSaid
}

export interface Terminal {
  readonly channel: number
  readonly lane: string
  readonly mode: 'watch' | 'take'
  /** Keys typed into the lane; only with `take`. */
  write(bytes: Uint8Array): void
  resize(cols: number, rows: number): void
  close(): void
}

export interface TerminalReader {
  bytes(data: Uint8Array): void
  /**
   * The lane is closed to this device: `dropped` where it was the link going
   * rather than anything the server said, so the lane may well still be there.
   */
  closed?(why: string, dropped?: boolean): void
}

interface Sub {
  id: string
  stream: string
  cursor: Cursor | null
  reader: StreamReader
  /** How many of its newest lines a conversation opens on, at a server that says `earlier`. */
  newest?: number
  /** Being opened on its newest lines, and not yet told what is before them (`caught`'s `opened`). */
  opening?: boolean
  closed: boolean
}

interface Pending {
  frame: ClientFrame
  resolve: (frame: ServerFrame) => void
  reject: (error: Error) => void
}

/**
 * A terminal the server would not open: its words, and the code a client
 * decides by (`REASONS`) — absent where the server is older than codes, or
 * the refusal has none.
 */
export class TerminalRefused extends Error {
  readonly code: Reason | undefined
  constructor(why: string, code?: Reason) {
    super(why)
    this.name = 'TerminalRefused'
    this.code = code
  }
}

/**
 * Whether a lane was closed because its node's link dropped: by the frame's
 * code, and only from a server older than codes, which sends none, by its
 * words (`NODE_DROPPED`).
 */
export function nodeDropped(frame: { why: string; code?: Reason }): boolean {
  return frame.code !== undefined ? frame.code === 'node_dropped' : frame.why === NODE_DROPPED
}

/** Why a link stopped for good. */
export class LinkEnded extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'LinkEnded'
  }
}

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** A key nobody else will mint: what makes a say or an act safe to send twice. */
export function newKey(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

export class LinkClient {
  private readonly opts: ClientOptions
  private readonly clock: () => number
  private socket: WebSocket | null = null
  private session: Session | null = null
  private state: LinkState = 'closed'
  private attempt = 0
  private stopped = false
  private retry: ReturnType<typeof setTimeout> | null = null
  /** The dial under way's deadline (`DIAL_MS`), cleared once it is welcomed or has failed. */
  private dialing: ReturnType<typeof setTimeout> | null = null
  private renewal: ReturnType<typeof setTimeout> | null = null
  private next = 0
  private readonly subs = new Map<string, Sub>()
  private readonly pending = new Map<string, Pending>()
  private readonly terminals = new Map<number, TerminalReader>()
  private readonly opening = new Map<string, Pending & { reader: TerminalReader }>()
  /** Terminals whose opener stopped waiting: closed if the server opens one after all. */
  private readonly late = new Set<string>()
  /** Lanes this node carries for its server, by the channel the server gave each. */
  private readonly carried = new Map<number, NodeTerminal>()
  /** Lanes still being opened, by channel: how each is given up on when the server lets go first. */
  private readonly unwanted = new Map<number, () => void>()
  /** Batches of this node's journal given and not yet answered: never sent again, since a node gives from the server's cursor. */
  private readonly giving = new Map<
    string,
    { resolve: (taken: FeedTaken) => void; reject: (error: Error) => void }
  >()
  /** Tool calls this node's agents made, sent and not yet answered. */
  private readonly calling = new Map<
    string,
    { resolve: (called: Called) => void; reject: (error: Error) => void }
  >()
  /** Lent tools called and not yet answered: never sent again, since one may have run. */
  private readonly using = new Map<
    string,
    { resolve: (used: LentUsed) => void; reject: (error: Error) => void }
  >()
  private welcomed: Extract<ServerFrame, { t: 'welcome' }> | null = null
  private waiters: Array<() => void> = []

  constructor(opts: ClientOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
  }

  /** What the server said of itself and this device when the socket opened; null until it has. */
  get welcome(): Extract<ServerFrame, { t: 'welcome' }> | null {
    return this.welcomed
  }

  get status(): LinkState {
    return this.state
  }

  /** Start, and keep, the link. */
  connect(): void {
    this.stopped = false
    if (this.socket === null && this.retry === null) void this.dial()
  }

  /** Resolves once the socket is open and welcomed. */
  ready(): Promise<void> {
    if (this.state === 'open') return Promise.resolve()
    if (this.state === 'revoked') return Promise.reject(new LinkEnded('this device was revoked'))
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  /**
   * Read a stream after a cursor, or from its start — or, a conversation with
   * `newest`, from that many of its newest lines, where the server says
   * `earlier`; an older one is asked nothing new and sends it whole, its
   * `caught` with no `opened`.
   */
  subscribe(
    stream: string,
    from: Cursor | null,
    reader: StreamReader,
    opts: { newest?: number } = {},
  ): Subscription {
    const sub: Sub = { id: this.id('s'), stream, cursor: from, reader, ...opts, closed: false }
    this.subs.set(sub.id, sub)
    this.send(this.subFrame(sub))
    return {
      stream,
      get cursor() {
        return sub.cursor
      },
      close: () => {
        if (sub.closed) return
        sub.closed = true
        this.subs.delete(sub.id)
        this.send({ t: 'unsub', id: sub.id })
      },
    }
  }

  private subFrame(sub: Sub): ClientFrame {
    const newest = this.welcomed?.caps.earlier === true ? sub.newest : undefined
    sub.opening = newest !== undefined && sub.cursor === null
    return {
      t: 'sub',
      id: sub.id,
      stream: sub.stream,
      from: sub.cursor,
      ...(newest === undefined ? {} : { newest }),
    }
  }

  /**
   * A conversation's lines before `before`, oldest first, at most `most`, and
   * where to ask from next (null at its start): `before` is the `earlier` its
   * `caught` or its last page said. Rejects with why where there is none.
   */
  async page(
    stream: string,
    before: Cursor,
    most: number,
  ): Promise<{ items: Item[]; earlier: number | null }> {
    // Never to a server that does not say it takes one: an older one would end the socket.
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.earlier !== true)
      throw new Error(welcome.why.earlier ?? NO_EARLIER)
    const answer = await this.request({ t: 'page', id: this.id('e'), stream, before, most })
    if (answer.t === 'paged') return { items: answer.items, earlier: answer.earlier }
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a page with ${answer.t}`)
  }

  /**
   * Refuse, before it is sent, a company orchestrator's conversation
   * (`orchestrator:u_1~acme`) to a server whose welcome does not say `talks`:
   * an older one reads the frame as malformed and ends the socket.
   */
  private mayTalkTo(conversation: ConversationId): void {
    const welcome = this.welcomed
    if (!conversation.startsWith('orchestrator:') || !conversation.includes('~')) return
    if (welcome !== null && welcome.caps.talks !== true)
      throw new Error(welcome.why.talks ?? NO_TALKS)
  }

  /** Say something into a conversation. Waits while offline; safe to send again with the same key. */
  async say(
    conversation: ConversationId,
    text: string,
    key: string = newKey(),
    /** On a thread, whom a picker chose to answer: only where the welcome says `channelStream`. */
    to?: readonly string[],
  ): Promise<Said> {
    // A company's conversation never to a server that does not say it keeps one: an older one would end the socket.
    this.mayTalkTo(conversation)
    if (to !== undefined && this.welcomed !== null && this.welcomed.caps.channelStream !== true)
      throw new Error(this.welcomed.why.channelStream ?? NO_CHANNEL_STREAM_HERE)
    const answer = await this.request({
      t: 'say',
      id: this.id('y'),
      conversation,
      text,
      key,
      ...(to === undefined ? {} : { to: [...to] }),
    })
    if (answer.t === 'said') return { at: answer.at, again: answer.again }
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a say with ${answer.t}`)
  }

  /**
   * Stop the turn in flight in a conversation of this user's orchestrator: the
   * one its stream's turn line (`TURN_TYPE`) at `turn` began. Resolves once it
   * stopped, and rejects with the server's words where it did not — that turn
   * ended, another began, or nothing there can stop one.
   */
  async interrupt(conversation: ConversationId, turn: number): Promise<void> {
    // Never to a server that does not say it takes one: an older one would end the socket.
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.turns !== true)
      throw new Error(welcome.why.turns ?? NO_TURNS)
    this.mayTalkTo(conversation)
    const answer = await this.request({ t: 'interrupt', id: this.id('i'), conversation, turn })
    if (answer.t === 'interrupted') return
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a stop with ${answer.t}`)
  }

  /**
   * Where one project's queued work, schedules and checks stand on the server,
   * each with the revision its verbs echo as `was` (`standing.ts`). Rejects with
   * why where it does not say, and without asking a server whose welcome does
   * not say `looks`.
   */
  async look(project: string): Promise<ProjectStanding> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.looks !== true)
      throw new Error(welcome.why.looks ?? NO_LOOKS)
    const answer = await this.request({ t: 'look', id: this.id('l'), project })
    if (answer.t === 'looked') return answer.standing
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a look with ${answer.t}`)
  }

  /**
   * What a project's checkout and notes hold on the server, for the agent in
   * front of you there or the project's own checkout (`peek.ts`). Rejects with
   * why where it does not say, and without asking a server whose welcome does
   * not say `peeks`.
   */
  async peek(ask: PeekAsk): Promise<PeekNow> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.peeks !== true)
      throw new Error(welcome.why.peeks ?? NO_PEEKS)
    const answer = await this.request({ t: 'peek', id: this.id('k'), ask })
    if (answer.t === 'peeked') return answer.peek
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a peek with ${answer.t}`)
  }

  /**
   * Where this phone's app is pushed (`push-tokens.ts`): kept beside this
   * device on the server and dropped when it is revoked. Rejects with why
   * where it is not kept, and without asking a server whose welcome does not
   * say `pushes`.
   */
  async push(ask: PushAsk): Promise<Outcome> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.pushes !== true)
      throw new Error(welcome.why.pushes ?? NO_PUSHES)
    const answer = await this.request({ t: 'push', id: this.id('p'), ask })
    if (answer.t === 'pushed') return answer.outcome
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a push with ${answer.t}`)
  }

  /**
   * What waits on the person and how each project's queue stands on the
   * server (`glance.ts`), each task with the revision its verbs echo. Rejects
   * with why where it does not say, and without asking a server whose welcome
   * does not say `glances`.
   */
  async glance(): Promise<Glance> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.glances !== true)
      throw new Error(welcome.why.glances ?? NO_GLANCES)
    const answer = await this.request({ t: 'glance', id: this.id('g') })
    if (answer.t === 'glanced') return answer.glance
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a glance with ${answer.t}`)
  }

  /**
   * What each machine the server knows of is labelled with (`machines.ts`):
   * the server, its nodes and this person's linked local Tades. Rejects
   * without asking a server whose welcome does not say `machines`.
   */
  async machines(): Promise<MachinesNow> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.machines !== true)
      throw new Error(welcome.why.machines ?? NO_MACHINES)
    const answer = await this.request({ t: 'machines', id: this.id('m') })
    if (answer.t === 'machined') return answer.machines
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a question about its machines with ${answer.t}`)
  }

  /**
   * The tools of the MCP servers the server holds that it lends this
   * person's machine (`lent.ts`). Rejects with why where it lends none —
   * `mcp.server_held` off there — and without asking a server whose welcome
   * does not say `tools`.
   */
  async lentTools(): Promise<LentTools> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.tools !== true)
      throw new Error(welcome.why.tools ?? NO_TOOLS)
    const answer = await this.request({ t: 'tools', id: this.id('t') })
    if (answer.t === 'tooled') return answer.tools
    if (answer.t === 'refused') throw new Error(answer.why)
    throw new Error(`the server answered a question about its tools with ${answer.t}`)
  }

  /**
   * One call of a lent tool, run by the server's broker: its answer, or a
   * failed one in the server's words. Only while linked, and never sent again
   * on a new socket — a link that drops before the answer rejects it, since
   * the tool may have run, and a tool is never run twice.
   */
  useLent(use: LentUse): Promise<LentUsed> {
    if (this.state !== 'open')
      return Promise.reject(
        new Error('the server is not linked right now, so its tools cannot be called'),
      )
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.tools !== true)
      return Promise.reject(new Error(welcome.why.tools ?? NO_TOOLS))
    const id = this.id('u')
    return new Promise<LentUsed>((resolve, reject) => {
      this.using.set(id, { resolve, reject })
      this.raw({ t: 'use', id, use })
    })
  }

  /**
   * Ask for one of the away view's verbs. `body` carries its own `key`. No verb
   * asks for a passkey of its own: the device's session is the whole of it.
   */
  async act(verb: string, body: unknown): Promise<Acted> {
    // `place.ts`'s `SHARE_VERB`, said again: an older Tade is never asked for a link.
    const welcome = this.welcomed
    if (verb === 'share' && welcome !== null && welcome.caps.documentShares !== true)
      return {
        outcome: null,
        again: false,
        refused: welcome.why.documentShares ?? NO_PAGE_HERE.documentShares,
      }
    if (welcome !== null && editsShare(verb, body) && welcome.caps.shareEdits !== true)
      return { outcome: null, again: false, refused: welcome.why.shareEdits ?? NO_SHARE_EDITS }
    const answer = await this.request({ t: 'act', id: this.id('a'), verb, body })
    if (answer.t === 'acted')
      return {
        outcome: answer.outcome,
        again: answer.again,
        refused: answer.refused,
        ...(answer.made === undefined ? {} : { made: answer.made }),
        ...(answer.there === undefined ? {} : { there: answer.there }),
      }
    if (answer.t === 'refused') return { outcome: null, again: false, refused: answer.why }
    throw new Error(`the server answered an act with ${answer.t}`)
  }

  /**
   * The person's own words for the orchestrator of another place on their
   * rail (`place.ts`'s `tell`), relayed down by the server and handed over
   * there as theirs, once per `key`: that Tade's answer, or a refusal in its
   * words. Rejects without asking a server whose welcome does not say `tells`.
   */
  /**
   * A look at one agent of another place on the person's rail (`place.ts`'s
   * `view`), relayed down by the server and answered by that Tade with its own
   * screen and conversation of it, cleaned there: its answer, or why there is
   * none in words. `seen` is the conversation's `rev` already held, so its
   * turns come only when they moved. Rejects without asking a server whose
   * welcome does not say `views`.
   */
  async view(place: string, task: string, seen: string | null = null): Promise<Viewed> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.views !== true)
      throw new Error(welcome.why.views ?? NO_VIEWS)
    const answer = await this.request({ t: 'view', id: this.id('v'), place, task, seen })
    if (answer.t === 'viewed') return { agent: answer.agent, refused: answer.refused }
    if (answer.t === 'refused') return { agent: null, refused: answer.why }
    throw new Error(`the server answered a look at another place with ${answer.t}`)
  }

  /**
   * A read of another place on the person's rail by name (`place.ts`'s
   * `READS`), relayed down by the server and answered by that Tade with the
   * JSON its own route answers: its body, or why there is none in words.
   * Rejects without asking a server whose welcome does not say `reads`.
   */
  async read(place: string, ask: ReadAsk): Promise<Readed> {
    const welcome = this.welcomed
    // The server's own documents are its `documents`, its agents' work its `work`;
    // another place's, a relayed `reads`.
    const own = place === 'here'
    // `place.ts`'s `DOCUMENT_READS`, said again: this file imports nothing of zod's.
    const gallery = own && (ask.name === 'document tile' || ask.name === 'document small')
    const files = own && (ask.name === 'document file' || ask.name === 'document captions')
    const versions = own && (ask.name === 'document versions' || ask.name === 'document version')
    const handed = own && ask.name === 'document files'
    const documents =
      own &&
      (ask.name === 'documents' ||
        ask.name === 'document piece' ||
        gallery ||
        files ||
        versions ||
        handed)
    if (welcome !== null && documents && welcome.caps.documents !== true)
      throw new Error(welcome.why.documents ?? NO_DOCUMENTS_HERE)
    if (welcome !== null && gallery && welcome.caps.documentGallery !== true)
      throw new Error(welcome.why.documentGallery ?? NO_DOCUMENT_GALLERY)
    if (welcome !== null && files && welcome.caps.documentFiles !== true)
      throw new Error(welcome.why.documentFiles ?? NO_DOCUMENT_FILES)
    if (welcome !== null && versions && welcome.caps.documentVersions !== true)
      throw new Error(welcome.why.documentVersions ?? NO_DOCUMENT_VERSIONS)
    if (welcome !== null && handed && welcome.caps.handedOver !== true)
      throw new Error(welcome.why.handedOver ?? NO_HANDED_OVER)
    // `place.ts`'s `TODOS_READS`, said again.
    const todos = own && ask.name === 'todos'
    if (welcome !== null && todos && welcome.caps.todos !== true)
      throw new Error(welcome.why.todos ?? NO_TODOS_HERE)
    // `place.ts`'s `COMMIT_READS`, said again.
    const commits = own && ask.name === 'commits'
    if (welcome !== null && commits && welcome.caps.commits !== true)
      throw new Error(welcome.why.commits ?? NO_COMMITS_HERE)
    // `place.ts`'s `HUNK_READS`, said again.
    const hunks = own && ask.name === 'hunks'
    if (welcome !== null && hunks && welcome.caps.hunks !== true)
      throw new Error(welcome.why.hunks ?? NO_HUNKS_HERE)
    // `place.ts`'s `SETTINGS_READS`, said again.
    const settings = own && ask.name === 'settings'
    if (welcome !== null && settings && welcome.caps.settings !== true)
      throw new Error(welcome.why.settings ?? NO_SETTINGS_HERE)
    // `place.ts`'s `THREAD_READS`, said again.
    const threads =
      own && (ask.name === 'places' || ask.name === 'threads' || ask.name === 'thread')
    if (welcome !== null && threads && welcome.caps.threads !== true)
      throw new Error(welcome.why.threads ?? NO_THREADS_HERE)
    // `place.ts`'s `FILE_READS`, said again.
    const sides = own && ask.name === 'file'
    if (welcome !== null && sides && welcome.caps.sides !== true)
      throw new Error(welcome.why.sides ?? NO_SIDES_HERE)
    // `place.ts`'s `CARD_READS`, said again.
    const cards = own && (ask.name === 'accounts' || ask.name === 'projects')
    if (welcome !== null && cards && welcome.caps.cards !== true)
      throw new Error(welcome.why.cards ?? NO_CARDS_HERE)
    // `place.ts`'s `GROUP_READS`, said again.
    const group = own && ask.name === 'group'
    if (welcome !== null && group && welcome.caps.groupPages !== true)
      throw new Error(welcome.why.groupPages ?? NO_GROUP_PAGES_HERE)
    // `place.ts`'s `MENU_READS`, said again.
    const menu = own && ask.name === 'menu'
    if (welcome !== null && menu && welcome.caps.menus !== true)
      throw new Error(welcome.why.menus ?? NO_MENUS_HERE)
    // `place.ts`'s `TREE_READS` and `USAGE_READS`, said again.
    const tree = own && ask.name === 'tree'
    if (welcome !== null && tree && welcome.caps.trees !== true)
      throw new Error(welcome.why.trees ?? NO_TREES_HERE)
    const usage = own && ask.name === 'usage'
    if (welcome !== null && usage && welcome.caps.usage !== true)
      throw new Error(welcome.why.usage ?? NO_USAGE_HERE)
    // `place.ts`'s `PAGE_READS`, each by its own capability, said again.
    // A gate's looks are asked of a linked place too, through a server that must know their names.
    const pageCap =
      own || ask.name === 'gate looks' || ask.name === 'gate picture'
        ? PAGE_READ_CAPS[ask.name]
        : undefined
    const page = pageCap !== undefined
    if (welcome !== null && pageCap !== undefined && welcome.caps[pageCap] !== true)
      throw new Error(welcome.why[pageCap] ?? NO_PAGE_HERE[pageCap])
    if (
      welcome !== null &&
      !page &&
      !files &&
      !cards &&
      !group &&
      !menu &&
      !tree &&
      !usage &&
      !documents &&
      !todos &&
      !commits &&
      !hunks &&
      !settings &&
      !threads &&
      (own ? welcome.caps.work !== true : welcome.caps.reads !== true)
    )
      throw new Error(own ? (welcome.why.work ?? NO_WORK_HERE) : (welcome.why.reads ?? NO_READS))
    const answer = await this.request({ t: 'read', id: this.id('d'), place, ask })
    if (answer.t === 'readed') return { body: answer.body, refused: answer.refused }
    if (answer.t === 'refused') return { body: null, refused: answer.why }
    throw new Error(`the server answered a read of another place with ${answer.t}`)
  }

  async tell(place: string, text: string, key: string): Promise<Acted> {
    const welcome = this.welcomed
    if (welcome !== null && welcome.caps.tells !== true)
      throw new Error(welcome.why.tells ?? NO_TELLS)
    const answer = await this.request({ t: 'tell', id: this.id('w'), place, text, key })
    if (answer.t === 'told')
      return { outcome: answer.outcome, again: answer.again, refused: answer.refused }
    if (answer.t === 'refused') return { outcome: null, again: false, refused: answer.why }
    throw new Error(`the server answered words for another place with ${answer.t}`)
  }

  /**
   * Give the server a batch of this node's own journal: what it took, or where
   * it wants the next batch from. Only while linked, and never kept to send
   * later — a batch that went unanswered is given again from wherever the
   * server says its copy ends — so a dropped link rejects it.
   */
  give(batch: FeedBatch): Promise<FeedTaken> {
    if (this.state !== 'open')
      return Promise.reject(new Error('a node gives its journal only while linked'))
    const id = this.id('g')
    return new Promise<FeedTaken>((resolve, reject) => {
      this.giving.set(id, { resolve, reject })
      this.raw({ t: 'give', id, batch })
    })
  }

  /**
   * A tool one of this node's agents called, run by the server's Tade: its
   * answer, or a throw with the server's words where it would not run it.
   * Only while linked; a link that drops before the answer rejects it, and
   * the agent is told so — a tool is never run twice by sending it again.
   *
   * A call its agent gives up (`signal`) is said to the server (`uncall`), so
   * what the tool started there stops; its answer still comes, and is the
   * call's. One given up before it was sent is never sent.
   */
  call(call: ToolCall, signal?: AbortSignal): Promise<Called> {
    if (this.state !== 'open')
      return Promise.reject(new Error('a node calls a tool for its agents only while linked'))
    if (signal?.aborted)
      return Promise.reject(new Error('the call was given up before it was sent'))
    const id = this.id('c')
    const giveUp = () => {
      if (this.calling.has(id) && this.state === 'open') this.raw({ t: 'uncall', id })
    }
    signal?.addEventListener('abort', giveUp, { once: true })
    return new Promise<Called>((resolve, reject) => {
      this.calling.set(id, { resolve, reject })
      this.raw({ t: 'call', id, call })
    }).finally(() => signal?.removeEventListener('abort', giveUp))
  }

  /** One lane's agent as this node supervises it now, told its server; nothing while not linked. */
  doing(lane: string, now: LaneDoing | null): void {
    if (this.state !== 'open') return
    // An older server ends the socket on a field it does not take.
    const caps = this.welcomed?.caps
    let reading = now
    if (reading?.background && caps?.background !== true) {
      const { background: _, ...rest } = reading
      reading = rest
    }
    if (
      reading &&
      caps?.turnExternal !== true &&
      reading.ends.some((end) => end.external !== undefined)
    ) {
      reading = { ...reading, ends: reading.ends.map(({ external: _, ...end }) => end) }
    }
    this.raw({ t: 'doing', lane, now: reading })
  }

  /** What this node is and how full it is, told its server; nothing while not linked. */
  report(report: NodeReport): void {
    if (this.state === 'open') this.raw({ t: 'report', report })
  }

  /**
   * What this local Tade says of itself as a place, told a server that took
   * it as one (`hub`); nothing while not linked, or to a server that is no
   * hub — an older one would end the socket on it. Sent as it is given: it is
   * cut to fit a frame before it gets here (`linked.ts`'s `clientOf`), since
   * `fitPlaceReport` is `place.ts`'s, and a value from there is zod in the
   * desk's browser.
   */
  reportPlace(report: PlaceReport): void {
    if (this.state !== 'open' || this.welcomed?.caps.hub !== true) return
    this.raw({ t: 'report', place: report })
  }

  /**
   * This local Tade's live shares, whole, put on a server that keeps them
   * (`shares` in its welcome): in as many frames as it takes, each but the
   * last saying `more`, so the server holds the list the last one ends.
   * Nothing while not linked, or to a server that keeps none.
   */
  sharePlace(shares: readonly PlaceShare[]): void {
    if (this.state !== 'open' || this.welcomed?.caps.shares !== true) return
    let at = 0
    do {
      const part = shares.slice(at, at + SHARES_FRAME_MOST)
      at += SHARES_FRAME_MOST
      this.raw({ t: 'shares', shares: part, more: at < shares.length })
    } while (at < shares.length)
  }

  /**
   * The server's people for one of this local Tade's own shares, or one of
   * them picked for it (`pick`, answered `people`): rejects with the server's
   * words, without asking a server whose welcome does not say `picks`, and
   * past `ms` — given up then, so it is never sent again on a new socket.
   */
  async pickPlace(ask: PickAsk, ms = PICKS_WAIT_MS): Promise<PlacePeople> {
    const welcome = this.welcomed
    if (this.state !== 'open' || welcome?.caps.picks !== true)
      throw new Error(welcome?.why.picks ?? NO_PICKS)
    const id = this.id('p')
    const timer = setTimeout(() => {
      const one = this.pending.get(id)
      this.pending.delete(id)
      one?.reject(new Error(`the server did not answer within ${Math.round(ms / 1000)}s`))
    }, ms)
    try {
      const answer = await this.request({ t: 'pick', id, ask })
      if (answer.t === 'people') return answer.people
      if (answer.t === 'refused') throw new Error(answer.why)
      throw new Error(`the server answered a pick with ${answer.t}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Watch a lane's terminal, or take its keyboard. */
  open(lane: string, mode: 'watch' | 'take', reader: TerminalReader): Promise<Terminal> {
    if (this.state !== 'open')
      return Promise.reject(new Error('a terminal opens only while linked'))
    const frame: ClientFrame = { t: 'open', id: this.id('t'), lane, mode }
    const ms = this.opts.openMs ?? OPEN_MS
    return new Promise<Terminal>((resolve, reject) => {
      // A server that never says is not waited on for ever; one that opens it
      // after all is told to close it (`answered`).
      const timer = setTimeout(() => {
        if (!this.opening.delete(frame.id)) return
        this.late.add(frame.id)
        reject(new Error(`the server did not open ${lane} within ${Math.round(ms / 1000)}s`))
      }, ms)
      this.opening.set(frame.id, {
        frame,
        reader,
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
        resolve: (answer) => {
          clearTimeout(timer)
          if (answer.t === 'refused') return reject(new TerminalRefused(answer.why, answer.code))
          if (answer.t !== 'opened') return reject(new Error(`the server answered ${answer.t}`))
          const channel = answer.channel
          this.terminals.set(channel, reader)
          resolve({
            channel,
            lane: answer.lane,
            mode: answer.mode,
            write: (bytes) => {
              const out = new Uint8Array(bytes.length + 1)
              out[0] = channel
              out.set(bytes, 1)
              this.socket?.send(out)
            },
            resize: (cols, rows) => this.send({ t: 'resize', channel, cols, rows }),
            close: () => {
              this.terminals.delete(channel)
              this.send({ t: 'close', channel })
            },
          })
        },
      })
      this.send(frame)
    })
  }

  /** Stop for good: the socket closed, every wait rejected. */
  async close(): Promise<void> {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    if (this.renewal) clearTimeout(this.renewal)
    this.endDial()
    this.retry = null
    const socket = this.socket
    this.socket = null
    if (socket && socket.readyState <= 1) socket.close(1000, 'closing')
    this.fail(new LinkEnded('the link was closed'))
    this.setState('closed', null)
  }

  // --- the session, over HTTPS ---

  /** The session `bearer` last minted, apart from the socket's own. */
  private forRequests: Session | null = null

  /**
   * A session token for this device's own HTTP requests to the server — its
   * API and MCP server, `Authorization: Bearer` — signed for with the device's
   * key as the socket's is, and minted again a minute before it ends — or now,
   * `fresh`, where the server refused the last one (a restart ends every
   * session). Needs no socket. Throws `LinkEnded` where the server no longer
   * knows the device.
   */
  async bearer(fresh = false): Promise<string> {
    const held = this.forRequests
    if (!fresh && held && Date.parse(held.until) - 60_000 > this.clock()) return held.token
    const session = await this.mint()
    if (session === null) throw new LinkEnded('the server no longer knows this device')
    this.forRequests = session
    return session.token
  }

  /**
   * Give this device's link up at the server (`LEAVE_PATH`): it is revoked
   * there now, as the desk would revoke it, and every socket of it ends.
   * `left` once the server said so; `gone` where it already knows no such
   * device — revoked before, or never linked there — which is the same end.
   * Throws where the server could not be asked or would not let it go: an
   * older one has no such route, and is said to be.
   */
  async leave(): Promise<'left' | 'gone'> {
    let token: string
    try {
      token = await this.bearer(true)
    } catch (cause) {
      if (cause instanceof LinkEnded) return 'gone'
      throw cause
    }
    const fetcher = this.opts.fetch ?? globalThis.fetch
    const response = await fetcher(new URL(LEAVE_AT, this.opts.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: '{}',
    })
    // Read as text, whatever it is: only the server's own `why` is said from it.
    const said = await response.text()
    if (response.status === 200) return 'left'
    if (response.status === 404)
      throw new Error(
        'it is older than letting a machine go from the machine; revoke it at the desk',
      )
    const why = /"why":"([^"\\]{1,200})"/.exec(said)?.[1]
    throw new Error(
      `it would not let this machine go (${response.status}${why !== undefined ? `: ${why}` : ''})`,
    )
  }

  private origin(): string {
    return this.opts.origin ?? new URL(this.opts.url).origin
  }

  private async post(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<{ status: number; json: unknown }> {
    const fetcher = this.opts.fetch ?? globalThis.fetch
    const response = await fetcher(new URL(path, this.opts.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    })
    const json: unknown = await response.json().catch(() => null)
    return { status: response.status, json }
  }

  /**
   * A new session, signed by the device. Null only where the server says it no longer knows the
   * device (`SESSION_REFUSED.device`); any other refusal throws, and the dial is tried again.
   */
  private async mint(signal?: AbortSignal): Promise<Session | null> {
    const device = this.opts.device
    const asked = await this.post('/v1/sessions/challenge', { device }, signal)
    if (gone(asked)) return null
    const nonce = (asked.json as { nonce?: unknown } | null)?.nonce
    if (asked.status !== 200 || typeof nonce !== 'string')
      throw new Error(`the server would not hand out a session challenge (${asked.status})`)
    const signature = await this.opts.sign(proofOf(this.origin(), device, nonce))
    const minted = await this.post('/v1/sessions', { device, nonce, signature }, signal)
    if (gone(minted)) return null
    if (minted.status === 401 && whyOf(minted) === SESSION_REFUSED.nonce)
      throw new Error('the server’s session nonce lapsed or was lost; asking for a fresh one')
    if (minted.status === 401 && whyOf(minted) === SESSION_REFUSED.login)
      throw new Error(LOGIN_LAPSED)
    const session = minted.json as Session | null
    if (minted.status !== 201 || typeof session?.token !== 'string')
      throw new Error(`the server would not mint a session (${minted.status})`)
    return session
  }

  // --- the socket ---

  private socketUrl(): string {
    const url = new URL('/v1/link', this.opts.url)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    return url.toString()
  }

  private async dial(): Promise<void> {
    this.retry = null
    if (this.stopped) return
    this.setState('connecting', null)
    // One deadline over the whole dial: the session's requests are aborted,
    // and a socket not yet welcomed is closed, which drops it and dials again.
    const ms = this.opts.dialMs ?? DIAL_MS
    const late = `the server did not answer within ${ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`}`
    const gaveUp = new AbortController()
    this.endDial()
    this.dialing = setTimeout(() => {
      this.dialing = null
      gaveUp.abort()
      const socket = this.socket
      if (socket !== null && this.welcomed === null) {
        this.droppedFor = late
        socket.close()
      }
    }, ms)
    try {
      this.session = await this.mint(gaveUp.signal)
    } catch (cause) {
      this.endDial()
      return this.later(gaveUp.signal.aborted ? late : words(cause))
    }
    if (this.stopped) return this.endDial()
    if (this.session === null) {
      this.endDial()
      return this.revoked('the server no longer knows this device')
    }
    const Maker = this.opts.WebSocket ?? (globalThis.WebSocket as SocketMaker)
    let socket: WebSocket
    try {
      socket = new Maker(this.socketUrl())
    } catch (cause) {
      this.endDial()
      return this.later(words(cause))
    }
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    const session = this.session
    socket.onopen = () =>
      this.raw({
        t: 'hello',
        v: 'tade/1',
        session: session.token,
        caps: {
          startSizes: true,
          // It reads a glance's open questions (`Glance.asked`).
          asks: true,
          // And the documents waiting on the person, and each task's vitals, on a glance.
          documents: true,
          vitals: true,
          // And the files beside them that nobody handed over, marked and read only (`looseDocuments`).
          looseDocuments: true,
          // And the pictures too, with each one's small preview, as Away's gallery (`documentGallery`).
          documentGallery: true,
          // And a film's and a PDF's own bytes, a part at a time (`documentFiles`).
          documentFiles: true,
          // And the versions kept of a document, and what each was (`documentVersions`).
          documentVersions: true,
          // And everything a document's task handed over, and what a waiting question is about (`handedOver`).
          handedOver: true,
          // And the machine's to-do list, a page at a time (`todos`).
          todos: true,
          // And the places, the plan limits and today's spend on a glance.
          places: true,
          limits: true,
          spend: true,
          // And which machine each task is on, other places' tasks, and each task's check rows.
          machine: true,
          checkRows: true,
          // And what the Inbox says of each row's item.
          inboxSays: true,
          // And what the orchestrator left running in the background.
          jobs: true,
          // And each job's last line, and those that ended lately (`Glance.jobsEnded`).
          jobsDetail: true,
          // And what the strip says along the bottom.
          foot: true,
          // And the orchestrators to choose between, and the tokens each model took today.
          talks: true,
          models: true,
          // And each agent row's figures and each queued piece's place in the tree.
          figures: true,
          // And what each task's work would collide with, the window's ⇄ (`GlanceTask.conflicts`).
          conflicts: true,
          // And what each queued piece's own page says before it starts (`GlanceQueued.page`).
          queuedPages: true,
          // And what was said when each task finished (`GlanceTask.finishSaid`).
          finishSaid: true,
          // And who started each (`GlanceTask.origin`).
          origin: true,
          // And when each was made (`GlanceTask.createdAt`).
          createdAt: true,
          // And each waiting row's question apart from the rest (`GlanceWaiting.asks`).
          waitingParts: true,
          // And what each had waited on before it started (`GlanceTask.waitsOn`).
          taskWaits: true,
          // And what each row says while a gate holds it (`GlanceTask.gate`), and, where this is
          // another machine's place, that it knows the reads of `gate-looks.ts`.
          gateLooks: true,
          // And which thread a question was asked in, with the words that began one (`inThread`).
          inThread: true,
          // And a conversation opened on its newest lines, and the pages before them (`earlier`).
          earlier: true,
          // And which part of the list each to-do is in (`TodoSaid.part`).
          todoParts: true,
          // And what came of each, its follow-ups and when it comes back (`TodoSaid.work`).
          todoWork: true,
          // And what removing each piece of that work kept (`TodoWorkSaid.kept`).
          todoKept: true,
          // And how many to-dos closed projects left out (`TodosSaid.leftOut`).
          todoLeftOut: true,
          // And the linked server a document's link may be handed on at (`DocumentShareSaid.picks`).
          shareEdits: true,
          // And the whole Inbox, every kind and group, with the answers each card offers (`inbox`).
          inbox: true,
          // And a project's queue and its schedules' revision on a look (`queuePresses`).
          queuePresses: true,
          // And what went with a message: its files on the line, and the `attachment` read.
          attachments: true,
          // And threads' second shape: models, sort keys, search and recent (`threadModels`).
          threadModels: true,
          // And whose each channel is, where there are several orchestrators (`threadOwners`).
          threadOwners: true,
          // And a channel's messages, who may be asked there and who answers (`channelStream`).
          channelStream: true,
          // And how the work asked for in a thread goes (`threadUpdates`).
          threadUpdates: true,
          // And what is new across the channels, and catching up on it (`catchUp`).
          catchUp: true,
          // And the one line of what each of the orchestrator's tools answered (`toolPreview`).
          toolPreview: true,
          // And each schedule's last thread on a look (`sides`).
          sides: true,
          // And the TUI's colours on a file's lines and a diff's (`spans`).
          spans: true,
          // And a nudge when what a glance shows has moved, where it is told of one (`changed`).
          ...(this.opts.onChanged ? { changed: true } : {}),
          // And the key a tool line's whole answer is read by (`answers`).
          answers: true,
          // It reads a `code` on `refused` and `closed` (`REASONS`).
          reasons: true,
          ...(this.opts.caps ?? { streams: true, says: true, acts: true, terminal: true }),
          ...(this.opts.node ? { node: true } : {}),
          ...(this.opts.place ? { hub: true } : {}),
          ...(this.opts.place?.tell ? { tells: true } : {}),
          ...(this.opts.place?.view ? { views: true } : {}),
          ...(this.opts.place?.read ? { reads: true } : {}),
          ...(this.opts.place?.share ? { shares: true } : {}),
        },
        why: this.opts.why ?? {},
      })
    socket.onmessage = (message) => this.heard(message.data)
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.socket = null
      this.dropped()
    }
    socket.onerror = () => {}
  }

  /** Why the socket that is closing was closed here, where it says more than that it dropped. */
  private droppedFor: string | null = null

  /** The dial under way is over, welcomed or failed: its deadline goes. */
  private endDial(): void {
    if (this.dialing) clearTimeout(this.dialing)
    this.dialing = null
  }

  private dropped(): void {
    this.endDial()
    const why = this.droppedFor ?? 'the link dropped'
    this.droppedFor = null
    if (this.renewal) clearTimeout(this.renewal)
    this.welcomed = null
    for (const [channel, reader] of this.terminals) {
      this.terminals.delete(channel)
      // A link that is not ended — revoked, refused, closed here — dials again.
      reader.closed?.('the link dropped', !this.stopped)
    }
    for (const [id, one] of this.opening) {
      this.opening.delete(id)
      one.reject(new Error('the link dropped'))
    }
    for (const [id, one] of this.giving) {
      this.giving.delete(id)
      one.reject(new Error('the link dropped before the server said what it took'))
    }
    for (const [id, one] of this.calling) {
      this.calling.delete(id)
      one.reject(new Error('the link to the server dropped before the tool answered'))
    }
    for (const [id, one] of this.using) {
      this.using.delete(id)
      one.reject(
        new Error('the link to the server dropped before the tool answered, so it may have run'),
      )
    }
    // Nobody is watching what this node carried any more: let each go, and the lane runs on.
    for (const [channel, side] of this.carried) {
      this.carried.delete(channel)
      side.close()
    }
    if (this.state === 'revoked' || this.stopped) return
    this.later(why)
  }

  private later(why: string): void {
    if (this.stopped || this.state === 'revoked') return
    this.setState('offline', why)
    const wait = (this.opts.backoff ?? ((n) => Math.min(30_000, 250 * 2 ** n)))(this.attempt++)
    this.retry = setTimeout(() => void this.dial(), wait)
  }

  private revoked(why: string): void {
    this.stopped = true
    this.setState('revoked', why)
    this.fail(new LinkEnded(why))
  }

  private fail(error: Error): void {
    for (const [id, one] of this.giving) {
      this.giving.delete(id)
      one.reject(error)
    }
    for (const [id, one] of this.calling) {
      this.calling.delete(id)
      one.reject(error)
    }
    for (const [id, one] of this.using) {
      this.using.delete(id)
      one.reject(error)
    }
    for (const [id, one] of this.pending) {
      this.pending.delete(id)
      one.reject(error)
    }
    for (const [id, one] of this.opening) {
      this.opening.delete(id)
      one.reject(error)
    }
  }

  private setState(state: LinkState, why: string | null): void {
    if (this.state === state) return
    this.state = state
    this.opts.onState?.(state, why)
  }

  private raw(frame: ClientFrame): void {
    this.socket?.send(JSON.stringify(frame))
  }

  /** Send now if open; otherwise what matters is sent on the next welcome. */
  private send(frame: ClientFrame): void {
    if (this.state === 'open') this.raw(frame)
  }

  private request(frame: Extract<ClientFrame, { id: string }>): Promise<ServerFrame> {
    if (this.state === 'revoked') return Promise.reject(new LinkEnded('this device was revoked'))
    return new Promise((resolve, reject) => {
      this.pending.set(frame.id, { frame, resolve, reject })
      this.send(frame)
    })
  }

  private id(kind: string): string {
    this.next++
    return `${kind}${this.next}`
  }

  private heard(data: unknown): void {
    if (typeof data !== 'string') {
      const bytes = new Uint8Array(data as ArrayBuffer)
      const carried = this.carried.get(bytes[0] ?? 0)
      if (carried) {
        carried.write(bytes.subarray(1))
        return
      }
      const reader = this.terminals.get(bytes[0] ?? 0)
      reader?.bytes(bytes.subarray(1))
      return
    }
    let frame: ServerFrame
    try {
      frame = JSON.parse(data) as ServerFrame
    } catch {
      return
    }
    switch (frame.t) {
      case 'welcome':
        this.welcome_(frame)
        return
      case 'renewed':
        this.renewLater(Date.parse(frame.until))
        return
      case 'ev': {
        const sub = this.subs.get(frame.sub)
        if (!sub || sub.closed) return
        sub.cursor = frame.at
        sub.reader.item(frame.item, frame.at)
        return
      }
      case 'caught': {
        const sub = this.subs.get(frame.sub)
        if (!sub || sub.closed) return
        sub.cursor = frame.at
        sub.opening = false
        sub.reader.caught?.(frame.at, frame.opened)
        return
      }
      case 'resync': {
        const sub = this.subs.get(frame.sub)
        if (!sub || sub.closed) return
        sub.cursor = null
        sub.opening = sub.newest !== undefined && this.welcomed?.caps.earlier === true
        sub.reader.resync?.(frame.epoch)
        return
      }
      case 'refused': {
        const giving = this.giving.get(frame.id)
        if (giving) {
          this.giving.delete(frame.id)
          giving.reject(new Error(frame.why))
          return
        }
        const calling = this.calling.get(frame.id)
        if (calling) {
          this.calling.delete(frame.id)
          calling.reject(new Error(frame.why))
          return
        }
        const using = this.using.get(frame.id)
        if (using) {
          this.using.delete(frame.id)
          using.reject(new Error(frame.why))
          return
        }
        const sub = this.subs.get(frame.id)
        if (sub) {
          this.subs.delete(frame.id)
          sub.closed = true
          sub.reader.refused?.(frame.why)
          return
        }
        this.answered(frame.id, frame)
        return
      }
      case 'changed':
        this.opts.onChanged?.()
        return
      case 'said':
      case 'interrupted':
      case 'paged':
      case 'looked':
      case 'glanced':
      case 'machined':
      case 'tooled':
      case 'peeked':
      case 'pushed':
      case 'acted':
      case 'told':
      case 'viewed':
      case 'readed':
      case 'people':
        this.answered(frame.id, frame)
        return
      case 'opened':
        this.answered(frame.id, frame)
        return
      case 'taken': {
        const giving = this.giving.get(frame.id)
        this.giving.delete(frame.id)
        giving?.resolve(frame.taken)
        return
      }
      case 'used': {
        const using = this.using.get(frame.id)
        this.using.delete(frame.id)
        using?.resolve(frame.used)
        return
      }
      case 'called': {
        const calling = this.calling.get(frame.id)
        this.calling.delete(frame.id)
        calling?.resolve(frame.called)
        return
      }
      case 'closed': {
        const reader = this.terminals.get(frame.channel)
        this.terminals.delete(frame.channel)
        // A lane its node stopped carrying has not ended: its box runs on, and
        // it is opened again once the link is back. A server closing ended its
        // node's socket before this device's, and so said this to every
        // terminal just before its `bye` (ipax, 25 Dec).
        reader?.closed?.(frame.why, nodeDropped(frame) || undefined)
        return
      }
      case 'bye':
        this.bye(frame.why)
        return
      case 'ask':
        void this.asked(frame)
        return
      case 'attach':
        void this.attach(frame)
        return
      case 'reach':
        void this.reach(frame)
        return
      case 'detach': {
        const side = this.carried.get(frame.channel)
        this.carried.delete(frame.channel)
        side?.close()
        this.unwanted.get(frame.channel)?.()
        return
      }
      case 'resize':
        this.carried.get(frame.channel)?.resize(frame.cols, frame.rows)
        return
      case 'pause':
        this.carried.get(frame.channel)?.pause?.()
        return
      case 'resume':
        this.carried.get(frame.channel)?.resume?.()
        return
      case 'act':
        void this.relayed(frame)
        return
      case 'tell':
        void this.toldDown(frame)
        return
      case 'view':
        void this.viewedDown(frame)
        return
      case 'read':
        void this.readDown(frame)
        return
      case 'share':
        void this.sharedDown(frame)
        return
    }
  }

  /**
   * A verb the server relayed down to this local Tade: run by its own table,
   * and answered in its words. A device that is no place runs nothing.
   */
  private async relayed(frame: Extract<ServerFrame, { t: 'act' }>): Promise<void> {
    const place = this.opts.place
    const refused = (why: string) =>
      this.raw({
        t: 'acted',
        id: frame.id,
        outcome: null,
        again: false,
        refused: why.trim().slice(0, 300) || 'not done',
      })
    if (!place) return refused('this device runs no verb its server relays')
    try {
      const owner = this.welcomed?.caps.hub === true && frame.owner === true ? true : undefined
      const done = await place.act(frame.verb, frame.body, frame.by, owner)
      this.raw({
        t: 'acted',
        id: frame.id,
        outcome: done.outcome,
        again: done.again,
        refused: done.refused === null ? null : done.refused.trim().slice(0, 300) || 'not done',
      })
    } catch (cause) {
      refused(words(cause))
    }
  }

  /**
   * A look at one of this local Tade's agents its server relayed down for the
   * person: answered by its own place with what its away view would answer,
   * cleaned there. A device that shows none answers with why.
   */
  private async viewedDown(frame: Extract<ServerFrame, { t: 'view' }>): Promise<void> {
    const view = this.opts.place?.view
    const answer = (viewed: Viewed) =>
      this.raw({
        t: 'viewed',
        id: frame.id,
        agent: viewed.agent,
        refused: viewed.refused === null ? null : viewed.refused.trim().slice(0, 300) || 'not said',
      })
    if (!view) return answer({ agent: null, refused: 'this device shows its server no agent' })
    try {
      answer(await view(frame.task, frame.seen, frame.by))
    } catch (cause) {
      answer({ agent: null, refused: words(cause) })
    }
  }

  /**
   * A read of this local Tade's own halves its server relayed down for the
   * person: answered by its own place with what its route would answer,
   * cleaned there. A device that answers none says why.
   */
  private async readDown(frame: Extract<ServerFrame, { t: 'read' }>): Promise<void> {
    const read = this.opts.place?.read
    const answer = (readed: Readed) =>
      this.raw({
        t: 'readed',
        id: frame.id,
        body: readed.body,
        refused: readed.refused === null ? null : readed.refused.trim().slice(0, 300) || 'not said',
      })
    if (!read) return answer({ body: null, refused: 'this device answers its server no read' })
    try {
      const readed = await read(frame.ask, frame.by)
      // Past a frame is refused here, in words, rather than sent and read there as malformed.
      answer(
        readed.body !== null &&
          new TextEncoder().encode(JSON.stringify(readed.body)).length > READ_ANSWER_MOST
          ? { body: null, refused: 'that answer is too long to carry; ask for less of it' }
          : readed,
      )
    } catch (cause) {
      answer({ body: null, refused: words(cause) })
    }
  }

  /**
   * A reader's read of one of this local Tade's shares its server relayed
   * down: answered by its own place with what its reader's door answers for
   * that share alone. A device that keeps no shares there says why.
   */
  private async sharedDown(frame: Extract<ServerFrame, { t: 'share' }>): Promise<void> {
    const share = this.opts.place?.share
    const answer = (readed: Readed) =>
      this.raw({
        t: 'shared',
        id: frame.id,
        body: readed.body,
        refused: readed.refused === null ? null : readed.refused.trim().slice(0, 300) || 'not said',
      })
    if (!share)
      return answer({ body: null, refused: 'this device shares nothing through its server' })
    try {
      const readed = await share(frame.ask, frame.by)
      // Past a frame is refused here, in words, rather than sent and read there as malformed.
      answer(
        readed.body !== null &&
          new TextEncoder().encode(JSON.stringify(readed.body)).length > READ_ANSWER_MOST
          ? { body: null, refused: 'that answer is too long to carry; ask for less of it' }
          : readed,
      )
    } catch (cause) {
      answer({ body: null, refused: words(cause) })
    }
  }

  /**
   * The person's words its server relayed down for this local Tade's
   * orchestrator: handed over by its own place, and answered in its words. A
   * device that takes none hands nothing over.
   */
  private async toldDown(frame: Extract<ServerFrame, { t: 'tell' }>): Promise<void> {
    const tell = this.opts.place?.tell
    const answer = (told: Relayed) =>
      this.raw({
        t: 'told',
        id: frame.id,
        outcome: told.outcome,
        again: told.again,
        refused: told.refused === null ? null : told.refused.trim().slice(0, 300) || 'not said',
      })
    if (!tell)
      return answer({
        outcome: null,
        again: false,
        refused: 'this device takes no words from its server',
      })
    try {
      answer(await tell(frame.text, frame.key, frame.by))
    } catch (cause) {
      answer({ outcome: null, again: false, refused: words(cause) })
    }
  }

  /** The server asked this node to do something: its answer, or why not, in the node's words. */
  private async asked(frame: Extract<ServerFrame, { t: 'ask' }>): Promise<void> {
    const node = this.opts.node
    if (!node)
      return this.raw({
        t: 'answer',
        id: frame.id,
        ok: false,
        body: null,
        why: 'this device is not a node',
      })
    try {
      const body = await node.ask(frame.verb, frame.body)
      this.raw({ t: 'answer', id: frame.id, ok: true, body: body ?? null, why: null })
    } catch (cause) {
      const why = words(cause).trim().slice(0, 300) || `could not ${frame.verb}`
      this.raw({ t: 'answer', id: frame.id, ok: false, body: null, why })
    }
  }

  /** The server opened one of this node's lanes on a channel: carried until either end lets go. */
  private attach(frame: Extract<ServerFrame, { t: 'attach' }>): Promise<void> {
    const node = this.opts.node
    return this.carry(
      frame.channel,
      frame.lane,
      (bytes, ended) =>
        node ? node.attach(frame.lane, frame.mode, bytes, ended) : 'this device is not a node',
      // Keys reach a lane only where the server asked to take it.
      frame.mode === 'take',
    )
  }

  /** The server reached a port in one of this node's boxes on a channel: carried until either end lets go. */
  private reach(frame: Extract<ServerFrame, { t: 'reach' }>): Promise<void> {
    const node = this.opts.node
    return this.carry(
      frame.channel,
      `port ${frame.port} in ${frame.box}`,
      (bytes, ended) =>
        !node
          ? 'this device is not a node'
          : node.reach
            ? node.reach(frame.box, frame.port, bytes, ended)
            : 'this node reaches no port in its boxes',
      true,
    )
  }

  /** One channel the server asked this node to open, carried until either end lets go. */
  private async carry(
    channel: number,
    what: string,
    open: (
      bytes: (data: Uint8Array) => void,
      ended: (why: string) => void,
    ) => Promise<NodeTerminal | string> | string,
    writes: boolean,
  ): Promise<void> {
    const socket = this.socket
    // Open from the moment it is asked for: what the lane shows at once (its
    // screen so far) goes before `attached`, and the server takes it.
    let open_ = true
    // Said to be open yet: until it is, a lane that ends — one whose program
    // had already gone — waits to say so until `attached` has been sent, so
    // the server hears that it opened and then why it ended, in that order.
    let said = false
    let endedEarly: string | null = null
    const detached = (why: string) => {
      if (this.socket === socket) this.raw({ t: 'detached', channel, why: why.slice(0, 300) })
    }
    const ms = this.opts.nodeOpenMs ?? NODE_OPEN_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const opening = Promise.resolve()
      .then(() =>
        open(
          (data) => {
            if (!open_ || this.socket !== socket || socket === null) return
            // In pieces a frame each can carry: the server ends the socket on a larger one.
            for (let at = 0; at < data.length || at === 0; at += NODE_PIECE) {
              const piece = data.subarray(at, at + NODE_PIECE)
              const out = new Uint8Array(piece.length + 1)
              out[0] = channel
              out.set(piece, 1)
              socket.send(out)
              if (data.length === 0) break
            }
          },
          (why) => {
            if (!open_) return
            open_ = false
            this.carried.delete(channel)
            if (said) detached(why)
            else endedEarly = why
          },
        ),
      )
      .catch((cause: unknown) => words(cause).slice(0, 300) || 'it would not open')
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`${what} did not open within ${Math.round(ms / 1000)}s`), ms)
      this.unwanted.set(channel, () => resolve('the server let go of it'))
    })
    const side = await Promise.race([opening, late])
    clearTimeout(timer)
    this.unwanted.delete(channel)
    if (typeof side === 'string') {
      open_ = false
      // One that opens after it was given up on is let go of at once.
      void opening.then((one) => typeof one !== 'string' && one.close())
      if (this.socket === socket) this.raw({ t: 'attached', channel, refused: side })
      return
    }
    if (this.socket !== socket) {
      open_ = false
      side.close()
      return
    }
    if (!open_) {
      // It has gone: what it last showed went already; now that it opened, and why it ended.
      side.close()
      said = true
      this.raw({ t: 'attached', channel, refused: null })
      if (endedEarly !== null) detached(endedEarly)
      return
    }
    said = true
    // Writes not yet gone on, and whether the server was told to hold back for them.
    let unsent = 0
    let holding = false
    this.carried.set(channel, {
      write: (bytes) => {
        if (!writes) return
        side.write(bytes)
        // Only a server that says it holds is told to: one that does not ends the socket on `pause`.
        if (!side.sent || this.welcomed?.caps.holds !== true) return
        unsent++
        side.sent(() => {
          unsent--
          if (unsent > 0 || !holding) return
          holding = false
          if (this.socket === socket && open_) this.raw({ t: 'resume', channel })
        })
        if (unsent === 0 || holding) return
        holding = true
        this.raw({ t: 'pause', channel })
      },
      resize: (cols, rows) => side.resize(cols, rows),
      close: () => {
        open_ = false
        side.close()
      },
      pause: () => side.pause?.(),
      resume: () => side.resume?.(),
    })
    this.raw({ t: 'attached', channel, refused: null })
  }

  private answered(id: string, frame: ServerFrame): void {
    const opening = this.opening.get(id)
    if (opening) {
      this.opening.delete(id)
      opening.resolve(frame)
      return
    }
    if (this.late.delete(id)) {
      // Opened after its opener gave up: nobody reads it, so it is let go of.
      if (frame.t === 'opened') this.send({ t: 'close', channel: frame.channel })
      return
    }
    const one = this.pending.get(id)
    if (!one) return
    this.pending.delete(id)
    one.resolve(frame)
  }

  private welcome_(frame: Extract<ServerFrame, { t: 'welcome' }>): void {
    this.endDial()
    this.welcomed = frame
    this.attempt = 0
    this.setState('open', null)
    // Every stream again, from where each got to; every say and act not yet answered, with its key.
    for (const sub of this.subs.values()) {
      // Dropped while it was opening: from its cursor it would never hear what is before its
      // newest lines, so what it was handed is forgotten and it is opened again.
      if (sub.opening === true && sub.cursor !== null) {
        sub.cursor = null
        sub.reader.resync?.(frame.epoch)
      }
      this.raw(this.subFrame(sub))
    }
    for (const one of this.pending.values()) this.raw(one.frame)
    this.renewLater(Date.parse(frame.until))
    // A node is told it is linked, and tells its server what it holds again.
    if (frame.caps.node && this.opts.node?.linked) {
      // Outside this frame's handling, so the link stays up whatever it does:
      // a throw there is a promise nobody awaited, which is reported
      // (`watchProcess`) rather than lost.
      const { linked } = this.opts.node
      void Promise.resolve().then(() =>
        linked({
          call: (call, signal) => this.call(call, signal),
          doing: (lane, now) => this.doing(lane, now),
          report: (report) => this.report(report),
        }),
      )
    }
    // A local Tade a hub took as a place is told so, and reports itself again from the start.
    if (frame.caps.hub && this.opts.place?.linked) {
      const { linked } = this.opts.place
      void Promise.resolve().then(() =>
        linked({
          report: (report) => this.reportPlace(report),
          ...(frame.caps.shares === true
            ? { shares: (shares: readonly PlaceShare[]) => this.sharePlace(shares) }
            : {}),
          ...(frame.caps.picks === true
            ? { picks: (ask: PickAsk, ms?: number) => this.pickPlace(ask, ms) }
            : {}),
          tells: frame.caps.tells === true,
          machines: frame.caps.machines === true,
        }),
      )
    }
    const waiters = this.waiters
    this.waiters = []
    for (const wake of waiters) wake()
  }

  /**
   * A new session before this one lapses: the server ends a socket with its session (`bye
   * expired`), and a node's link dropping ends every lane it carries and every tool call it has
   * in flight, so where the server says `renew` the new one is minted over HTTPS and handed over on
   * the open socket, and nothing drops (`renewed` sets the next).
   */
  private renewLater(until: number): void {
    if (this.renewal) clearTimeout(this.renewal)
    const wait = Math.max(1_000, until - this.clock() - (this.opts.renewBeforeMs ?? 5 * 60_000))
    this.renewal = setTimeout(() => void this.renew(), wait)
  }

  /**
   * Where the server cannot renew on an open socket (an older one, its welcome without `renew`),
   * or a session could not be minted, the socket is closed instead: it is redialled, dialling
   * mints its own session and backs off where it must, and streams resume by cursor.
   */
  private async renew(): Promise<void> {
    const socket = this.socket
    if (!socket) return
    const redial = (why: string | null = null) => {
      if (this.socket !== socket) return
      this.droppedFor = why
      socket.close(1000, 'renewing')
    }
    if (this.welcomed?.caps.renew !== true) return redial()
    let session: Session | null
    try {
      session = await this.mint()
    } catch (cause) {
      // Said as why the link is offline for its redial, which mints again and backs off.
      return redial(`its session could not be renewed: ${words(cause)}`)
    }
    if (session === null) {
      this.revoked('the server no longer knows this device')
      return redial()
    }
    if (this.socket !== socket || this.stopped) return
    this.session = session
    this.raw({ t: 'renew', session: session.token })
  }

  private bye(why: string): void {
    if (why === 'revoked') {
      this.revoked('this device was revoked at the server')
      return
    }
    if (why === 'malformed' || why === 'version') {
      // Not the end: what one side cannot read is almost always the two sides
      // on different builds, and the server is upgraded after. On 17 Dec a
      // laptop whose hello said `tells` was refused by an older ipax, stopped
      // for good, and stayed "signed out" after ipax was upgraded and would
      // have welcomed it. So it is said, and dialled again at the slowest pace;
      // what was in flight is refused, never sent again into the same refusal.
      const said = `the server ended the link: ${why} — this Tade and the server may be on different versions; trying again`
      this.droppedFor = said
      this.attempt = Math.max(this.attempt, REFUSED_ATTEMPT)
      this.fail(new Error(said))
      return
    }
    // expired, no_session: the close that follows redials, with a new session.
    // closing (the server stopping), behind (this socket read too slowly) and
    // any word a newer server says: the close that follows redials, and every
    // stream resumes by its cursor.
  }
}

/** What the server said in `why`, where it said anything. */
function whyOf(answer: { json: unknown }): unknown {
  return (answer.json as { why?: unknown } | null)?.why
}

/** The server says it no longer knows this device: revoked, or never linked here. */
function gone(answer: { status: number; json: unknown }): boolean {
  return answer.status === 404 && whyOf(answer) === SESSION_REFUSED.device
}

/**
 * `sessionProof` (`frames.ts`), said again here so this file imports nothing
 * at load and a browser can be served it as it is; a test holds the two to the
 * same words.
 */
export function proofOf(origin: string, device: string, nonce: string): string {
  return `tade/1 session\n${origin}\n${device}\n${nonce}`
}
