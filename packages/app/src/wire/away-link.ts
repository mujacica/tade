import { appendFile, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type EventFilter, LAPTOP_USER, TADE, type TadeEvent } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import type { FrozenTade } from '@tade/extensions-core'
import { type AttachmentFile, FILES_MOST } from '@tade/protocol/attachments'
import {
  type Back,
  backlogFrom,
  followingFrom,
  followOpened,
  pageBack,
  type ReadBack,
  travelling,
} from '@tade/protocol/backlog'
import {
  backlogMost,
  ConversationId,
  type InThread,
  type Item,
  MAX_FRAME,
  type Opened,
  type Outcome,
  orchestratorConversation,
  orchestratorOf,
  type StreamOf,
  TOOL_TYPE,
  TURN_TYPE,
  turnOf,
} from '@tade/protocol/frames'
import { fitGlance, type Glance } from '@tade/protocol/glance'
import { publicKeyOf } from '@tade/protocol/keys'
import { menuAsked } from '@tade/protocol/menus'
import { fitPeek, type PeekAsk, PeekNow } from '@tade/protocol/peek'
import {
  ATTACHMENT_READS,
  CARD_READS,
  CATCH_UP_READS,
  CHANNEL_READS,
  COMMIT_READS,
  DOCUMENT_READS,
  FILE_READS,
  GROUP_READS,
  HUNK_READS,
  isPageRead,
  MENU_READS,
  PAGE_CAPS,
  PAGE_READS,
  READ_MOST,
  type ReadAsk,
  type Readed,
  SETTINGS_READS,
  SHARE_VERB,
  SHELL_READS,
  THREAD_MODEL_READS,
  THREAD_READS,
  TODOS_READS,
  TREE_READS,
  USAGE_READS,
} from '@tade/protocol/place'
import type { PushAsk } from '@tade/protocol/push-tokens'
import {
  type Asker,
  type BackendCapabilities,
  type Device,
  type DeviceLine,
  type DoorAt,
  type Ended,
  type Following,
  type LinkBackend,
  LinkServer,
  type TerminalSide,
} from '@tade/protocol/serve'
import { SHELL_VERB, type ShellLook, type ShellWhyName } from '@tade/protocol/shells'
import type { ProjectStanding } from '@tade/protocol/standing'
import { Conversations } from '@tade/server/conversations'
import {
  type Device as AwayDevice,
  cleanText,
  isRelayed,
  type LinkAt,
  type LinkCarried,
  type Places,
  pairKeyOf,
  peerOf,
  SHELL_PAGE,
  type ShellCursor,
  type Snapshot,
  thisMachine,
  type WebLink,
  type WebServer,
  Window,
} from '@tade/web'
import { type GlanceBeside, glanceOf } from './away-glance.ts'
import { menuSaid } from './menu-reads.ts'
import { askedOf } from './thread-asked.ts'

// The laptop's Away speaking `tade/1` (`@tade/protocol`), so Tade Mobile has
// one protocol whichever machine it talks to (decided 26 Dec). **The protocol's
// own server answers it** — `LinkServer`, embedded behind Away's listener, not
// a second implementation — over a backend that is this machine: its journal
// for the streams, Away's own carries for every act and every message
// (`WebServer.linkAct`, `linkAsk`: the same table, re-checks, receipts and
// journal lines a page's press gets), and Away's own projection for a glance.
//
// **The door is `@tade/web`'s** (`link-door.ts`): Away's listener holds every
// request to the `Host`, the origin and the trusted-origin rule before it is
// handed here, and says which door it came in at. What is here decides the
// rest the way the protocol does everywhere — a device key, a signed nonce, a
// session — and the two things that are this machine's own:
//
// - **Linking asks the person at this machine** (`asked` → the AWAY panel's
//   Approve, `claim`), as pairing does, and a code nobody answers lapses. A
//   device is enrolled as the person's own (`u_1`, one person per laptop).
// - **A session is bound to its door** (`DoorAt.bound`): on this machine's own
//   (`here`) nothing more is asked, as the guard says of every route; anywhere
//   else the signature is the login (guard layer 8), and only a phone's
//   Face ID–locked device key may sign one (`standsIn`, decided 26 Dec).
//
// **A `tade/1` device is a device of Away's** while it is linked
// (`awayDevice`): the window's device list has it, so its words arm as a paired
// phone's do and the AWAY panel lists and revokes it, and revoking it there
// ends its sockets (`revoke`).
//
// **A project's standing and checkout** (`look`, `peek`) are read by the very
// readers a Tade Server's own Tade answers with (`standing-said.ts`,
// `peek-said.ts`), over this window's own doors. **The turn** is a line on the
// person's conversation as it begins and ends (`TURN_TYPE`, written by Away as
// the orchestrator moves, `turnLine`), and `interrupt` names the line it began
// with, carried as a page's `stop` (`WebServer.linkStop`).
//
// **Tade's replies are a server's** (`@tade/server`'s `Conversations`): while
// the protocol is open here each settled reply of the orchestrator's is written
// to the person's conversation file, cleaned as the Away page cleans it, and a
// `said_back` line carrying its `n` — never its words — is what a stream
// carries, as `role: 'tade'`.
//
// **Its terminals, two ways** (decided 30 Dec). At this machine's own door — the
// Mac app on this Mac, which the door decided (`thisMachine`), never the device —
// `terminal`: a lane's own bytes on a channel, every act the window has, as the
// window's own keyboard. From anywhere else `shells`: the drawn rows with every
// key and credential taken out (`shells.ts`), followed a look at a time, and the
// `shell` verb through the page's own `carryShell` — one gate, one receipt, one
// `web_did` line counting keys. What it does not offer, it says in words (R3):
// nodes and places (a laptop is not a hub).

/** The person a laptop's devices are enrolled as: a laptop has one. */
export { LAPTOP_USER }

/** Where a laptop keeps what was told about its `tade/1` devices, under its home. */
export const LINK_DEVICES_FILE = 'link-devices.jsonl'

/** How many code asks one address may make in a window, as pairing allows (`PAIR_TRIES`). */
const ASKS = 5
const ASKS_MS = 10 * 60_000

/** What a laptop's Away offers over `tade/1`, and why not where it does not. */
export const LAPTOP_CAPABILITIES: BackendCapabilities = {
  says: true,
  acts: true,
  // A lane's own bytes, at this machine's own door alone (`terminalFor`).
  terminal: true,
  glances: true,
  // The rail, the plan limits and today's spend ride on the glance, off the same projection.
  places: true,
  limits: true,
  spend: true,
  // Which machine each task is on, the linked servers' tasks, and each task's checks as rows.
  machine: true,
  checkRows: true,
  // And the Inbox's own words for each row's item, the ones its pushes carry.
  inboxSays: true,
  // And what its orchestrator left running in the background, for a phone's count.
  jobs: true,
  // And each job's last line, and those that ended lately with how (`Glance.jobsEnded`).
  jobsDetail: true,
  // And what each option of an open question changes, so a phone answers one that changes settings.
  asksSets: true,
  // And the whole Inbox — every kind, group and owner, with the answers each card offers — off
  // the very fold the page's Inbox draws (`Glance.waiting`).
  inbox: true,
  // And one agent's menu, as the page's own route answers it (`linkMenu`): the window's list.
  menus: true,
  // And what its strip says along the bottom, off the projection its page's foot bar draws.
  foot: true,
  // And the orchestrators to choose between — Tade's and a company's each — and the tokens each model took.
  talks: true,
  models: true,
  // Each agent row's figures and each queued piece's place in the tree, off the same snapshot.
  figures: true,
  // And what each task's work would collide with, the window's ⇄, off the same snapshot.
  conflicts: true,
  // And what each queued piece's page says before it starts, off the same snapshot.
  queuedPages: true,
  // And what was said when each task finished, as its card's row on the page says it.
  finishSaid: true,
  // And who started each task, as the page's row says it.
  origin: true,
  // And when each was made, which the page's team panel orders its agents by.
  createdAt: true,
  // And each waiting row's question apart from the words round it, which its card draws large.
  waitingParts: true,
  // And what each started one had waited on, which the page's plan draws its chain from.
  taskWaits: true,
  // And a conversation opened on its newest lines, and what came before them a page at a time.
  earlier: true,
  // And what each of its orchestrator's tools answered, in the one line its Away page draws.
  toolPreview: true,
  turns: true,
  looks: true,
  // And on a look, a project's queue and its schedules' revision, as its desk and its New automation
  // page compare them (`queueRev`, `schedulesRev`): a device pauses one and makes one from there.
  queuePresses: true,
  peeks: true,
  why: {},
}

/** Why a socket from anywhere but this machine's own door is offered no lane's raw bytes. */
export const NOT_TERMINAL_AWAY =
  'a laptop sends a lane’s raw bytes only to this machine itself: from anywhere else its terminals are cleaned rows (shells)'
const NOT_SHELLS = 'this machine shows its terminals only on its own screen'

/** What this backend offers: the laptop's, less a look, a peek, pushes or documents nobody wired. */
function capabilitiesOf(deps: AwayLinkDeps): BackendCapabilities {
  return {
    ...LAPTOP_CAPABILITIES,
    looks: deps.look !== undefined,
    queuePresses: deps.look !== undefined,
    // Its lane's own bytes at its own door, and its terminals as cleaned rows anywhere (`shells.ts`).
    terminal: deps.shells !== undefined,
    shells: deps.shells !== undefined,
    peeks: deps.peek !== undefined,
    pushes: deps.push !== undefined,
    // A notice down the socket of a device that posts its own — the Mac app on
    // this Mac — decided on the window's beat beside its pushes (`web-push.ts`).
    notices: deps.push !== undefined,
    documents: deps.read !== undefined,
    // And the files beside them that nobody handed over, marked, as its Documents screen lists them.
    looseDocuments: deps.read !== undefined,
    // And the pictures too, with each one's small preview, as its Documents gallery draws them.
    documentGallery: deps.read !== undefined,
    // And a film's and a PDF's own bytes, a part at a time, as its player and its PDF reader ask them.
    documentFiles: deps.read !== undefined,
    documentVersions: deps.read !== undefined,
    // And everything a document's task handed over, and the document a waiting question is about.
    handedOver: deps.read !== undefined,
    todos: deps.read !== undefined,
    // And which part of the list each is in, as its To-do page groups them.
    todoParts: deps.read !== undefined,
    // And what came of each, its follow-ups and when it comes back, as its opened to-do draws them.
    todoWork: deps.read !== undefined,
    // And what removing each piece of it kept, which its page's own press brings back (`todochange`).
    todoKept: deps.read !== undefined,
    // And the closed-project rule, with the count its list leaves out.
    todoLeftOut: deps.read !== undefined,
    // And which thread a question was asked in, where the window holds the threads (`Threads.askedIn`).
    inThread: deps.inThread !== undefined,
    commits: deps.read !== undefined,
    hunks: deps.read !== undefined,
    // And the side's sections in place: a project's own checkout by its name, and a file (`file-reads.ts`).
    sides: deps.read !== undefined,
    // And one of its own agents' work, as its Away page reads it (`readsHere`'s work half): what the
    // Mac app and a phone draw an agent's conversation from, where a laptop streams no agent's.
    work: deps.read !== undefined,
    // And the few settings a device draws, each with the `was` its `set` takes (`setting-reads.ts`).
    settings: deps.read !== undefined,
    // And the threads, as its Threads place folds them, where the window holds them (`thread-reads.ts`).
    threads: deps.read !== undefined && deps.threadSay !== undefined,
    // And the companies' orchestrators, where the window says which there are.
    talks: deps.talks !== undefined,
    // And what went with a message, named on its line and read small or whole (`attachments.ts`).
    attachments: deps.read !== undefined && deps.files !== undefined,
    // And a device's own pictures and files, handed over in pieces and named on its words (`hands`).
    hands: deps.hands === true,
    // And those files with words for a running agent, copied where it works and named to it (`steerFiles`).
    steerFiles: deps.hands === true,
    // And Settings' Accounts, Projects and Groups, as its Away's own routes answer them (`card-reads.ts`).
    cards: deps.read !== undefined && deps.cards === true,
    // And a link's model and thinking changed where it stands, through the same half (`relink`).
    linkEdits: deps.read !== undefined && deps.cards === true,
    // And a group's own Settings page, its rows pressed through `set` (`group-reads.ts`).
    groupPages: deps.read !== undefined && deps.cards === true,
    // And what a project's work has come to — reviews, checks and their logs, findings, a commit —
    // as its Away's `/api/tree/:kind` answers the page (`tree-reads.ts`).
    trees: deps.read !== undefined,
    // And what its agents used over a window, grouped, as its Usage page folds it (`usage-reads.ts`).
    usage: deps.read !== undefined,
    // And the TUI's colours on a file's lines, a diff's and a file opened to edit (`spans.ts`).
    spans: deps.read !== undefined,
    // And the rest of what its Away's own routes answer a page (`page-reads.ts`): its settings
    // groups and plain pages, notes, the slash list, a call's answer, its conversation found and
    // paged, what agents said, its extensions' sections, its devices and shares, where a project
    // opens from, and what was said on a document.
    ...pagesOf(deps.read !== undefined ? (deps.pages ?? {}) : {}),
    // And a link already made switched and handed on, where it makes them (`share-act.ts`).
    shareEdits: deps.read !== undefined && deps.pages?.documentShares === true,
    // And a nudge when what a glance shows has moved, on the beat that projects it (`changed`).
    changed: deps.read !== undefined,
    // And threads' second shape — models, sort keys, search, recent — where the window resolves it.
    threadModels:
      deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true,
    // And a thread's own commands said on it, carried out as the window's line carries them out.
    threadCommands: deps.read !== undefined && deps.threadSay !== undefined,
    // And whose each channel is, where the machine has several orchestrators.
    threadOwners:
      deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true,
    // And a channel's messages, who may be asked there and who answers (`channelStream`).
    channelStream:
      deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true,
    // And what is new across its channels, and answers to it (`catchUp`).
    catchUp: deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true,
    // And how the work asked for in a thread goes (`threadUpdates`).
    threadUpdates:
      deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true,
    why: {
      ...LAPTOP_CAPABILITIES.why,
      ...(deps.shells === undefined ? { terminal: NOT_SHELLS, shells: NOT_SHELLS } : {}),
      ...(deps.talks === undefined ? { talks: NOT_TALKS } : {}),
      ...(deps.read === undefined || deps.files === undefined
        ? { attachments: NOT_ATTACHMENTS }
        : {}),
      ...(deps.inThread === undefined ? { inThread: NOT_THREADS } : {}),
      ...(deps.hands === true ? {} : { hands: NOT_HANDS, steerFiles: NOT_HANDS }),
      ...(deps.read !== undefined && deps.cards === true
        ? {}
        : { cards: NOT_CARDS, linkEdits: NOT_CARDS, groupPages: NOT_CARDS }),
      ...(deps.look === undefined ? { looks: NOT_LOOKED, queuePresses: NOT_LOOKED } : {}),
      ...(deps.read === undefined || deps.threadSay === undefined
        ? { threads: NOT_THREADS, threadCommands: NOT_THREADS }
        : {}),
      ...(deps.read !== undefined && deps.threadSay !== undefined && deps.threadModels === true
        ? {}
        : {
            threadModels: NOT_THREAD_MODELS,
            threadOwners: NOT_THREAD_OWNERS,
            channelStream: NOT_CHANNELS,
            threadUpdates: NOT_CHANNELS,
            catchUp: NOT_CHANNELS,
          }),
      ...(deps.peek === undefined ? { peeks: NOT_PEEKED } : {}),
      ...Object.fromEntries(
        PAGE_CAPS.filter((cap) => deps.read === undefined || deps.pages?.[cap] !== true).map(
          (cap) => [cap, NOT_HELD[cap]],
        ),
      ),
      ...(deps.read !== undefined && deps.pages?.documentShares === true
        ? {}
        : { shareEdits: NOT_HELD.documentShares }),
      ...(deps.read === undefined
        ? {
            documents: NOT_DOCUMENTS,
            looseDocuments: NOT_DOCUMENTS,
            documentGallery: NOT_DOCUMENTS,
            documentFiles: NOT_DOCUMENTS,
            documentVersions: NOT_DOCUMENTS,
            handedOver: NOT_DOCUMENTS,
            todos: NOT_TODOS,
            todoParts: NOT_TODOS,
            todoWork: NOT_TODOS,
            todoKept: NOT_TODOS,
            todoLeftOut: NOT_TODOS,
            commits: NOT_COMMITS,
            hunks: NOT_HUNKS,
            trees: NOT_TREES,
            usage: NOT_USAGE,
            changed: NOT_NUDGED,
            spans: NOT_SPANS,
            sides: NOT_SIDES,
            settings: NOT_SETTINGS,
            work: NOT_WORK,
          }
        : {}),
    },
  }
}

const NOT_CHANNELS = 'this machine shows no channel’s messages to a device'
const NOT_DOCUMENTS = 'this machine shows the documents its agents wrote on its Away page'
const NOT_TODOS = 'this machine shows its to-do list on its Away page'
const NOT_COMMITS = 'this machine shows a task’s commits on its Away page'
const NOT_WORK = 'this machine shows its agents’ work on its Away page'
const NOT_TREES = 'this machine shows its reviews, checks and findings on its Away page'
const NOT_NUDGED = 'this machine says nothing when what a glance shows moves: glance again'

/** Each of `pages.ts`'s capabilities, said where the window holds its half, or why not. */
function pagesOf(
  held: Partial<Record<(typeof PAGE_CAPS)[number], boolean>>,
): Partial<Record<(typeof PAGE_CAPS)[number], boolean>> {
  return Object.fromEntries(PAGE_CAPS.map((cap) => [cap, held[cap] === true]))
}

/** Why a laptop says none of a page's reads it holds no half for, by its capability. */
const NOT_HELD: Readonly<Record<(typeof PAGE_CAPS)[number], string>> = {
  plainPages: 'this machine shows its settings and plain pages on its Away page',
  notes: 'this machine shows its notes on its Away page',
  skills: 'this machine lists no skills to a device',
  answers: 'this machine keeps no record of its orchestrator’s calls to read an answer from',
  chatFind: 'this machine keeps no record of its conversation to search',
  saidFind: 'this machine keeps no index of what its agents said',
  lists: 'this machine runs no extensions that keep sections down its side',
  devices: 'this machine shows its devices and shares on its Away page',
  roots: 'this machine opens no project from a device',
  docComments: 'this machine shows the comments on its documents on its Away page',
  jobOpen: 'this machine opens its background jobs only on its own screens',
  documentShares: 'this machine keeps no share links',
  documentDownloads: 'this machine sends its documents whole on its Away page',
  linkAddress: 'this machine does not say where its links go: copy its own address',
  gateLooks: 'this machine shows its checks of finished work only on its own screens',
}
const NOT_USAGE = 'this machine shows what its agents used on its Away page'

/** An agent's work, its words in pieces and a search of it (`reads.ts`): what a welcome's `work` says. */
const WORK_READS: readonly ReadAsk['name'][] = ['work', 'work text', 'work find']
const NOT_HUNKS = 'this machine shows a file’s diff on its Away page'
const NOT_SIDES = 'this machine opens a file and its checkout’s diff only on its Away page'
const NOT_SPANS = 'this machine colours a file’s lines only on its own screens'
const NOT_SETTINGS = 'this machine shows its settings on its Away page'
const NOT_THREADS = 'this machine shows no threads to a device'
const NOT_THREAD_MODELS =
  'this machine says no thread’s model, search or recent threads to a device'
const NOT_THREAD_OWNERS = 'this machine does not say whose a channel is to a device'
const NOT_TALKS = 'this machine lets a device talk only to Tade’s own orchestrator'
const NOT_ATTACHMENTS = 'this machine shows the pictures said with a message on its Away page'
const NOT_HANDS = 'this machine takes a device’s files on its Away page'
const NOT_CARDS = 'this machine shows its accounts and projects only on its Away page'

const NOT_LOOKED = 'this machine says where its projects stand on its Away page'
const NOT_PEEKED = 'this machine says what a checkout holds on its Away page'

/** What a frame may carry of one peek: room left for the frame's own words. */
const PEEK_ROOM = MAX_FRAME - 1024

/** What the backend reads of this machine's journal: the window's own store. */
export interface JournalDoor {
  read(filter: EventFilter): Promise<TadeEvent[]>
  subscribe(fn: (event: TadeEvent) => void, filter: EventFilter): () => void
}

export interface AwayLinkDeps {
  home: string
  /**
   * How long a login off this machine's door lasts (`Surface.passkeyMs`),
   * read at every session: what a phone's enclave key signs in for, as a
   * passkey's proof would. Nought is no login, and no session minted away.
   */
  passkeyMs: () => number
  /** The journal's epoch: this machine's, which a fold or a restore begins again (`machine-file.ts`). */
  epoch: () => string
  journal: JournalDoor
  /**
   * Write a line to this machine's journal: Tade's replies, as `said_back`
   * (`reply`). Absent, a reply is refused in words rather than kept.
   */
  append?: (input: EventInput) => Promise<TadeEvent>
  /** Away's server, while it listens: what every act and message is carried by. */
  server: () => WebServer | null
  /** This machine's projection as Away holds it, for a glance; null before the window has looked. */
  own: () => Snapshot | null
  /**
   * What a glance reads beside the projection (`away-glance.ts`): each task's
   * last look at its checks, and each linked server's newest glance. Absent,
   * a glance carries neither check rows nor another machine's tasks.
   */
  beside?: GlanceBeside
  /** Where one of this machine's projects stands past its tasks (`standing-said.ts`), or why not. */
  look?: (project: string) => Promise<ProjectStanding | string>
  /** What one of its projects' checkouts and notes hold (`peek-said.ts`), or why not. */
  peek?: (ask: PeekAsk) => Promise<PeekNow | string>
  /**
   * One read of this machine's own halves (`readsHere`): what its Away's own
   * route answers a paired phone: the documents agents wrote (`DOCUMENT_READS`),
   * and its own agents' work (`WORK_READS`), with commits, hunks and settings.
   */
  read?: (ask: ReadAsk, by?: string) => Promise<Readed>
  /**
   * Words a device said in a thread (`ThreadTalk.typed`, from `thread-reads.ts`):
   * null once said, or why not. Absent, this machine keeps no threads a device
   * reads, and its welcome says `threads` false.
   */
  threadSay?: (
    thread: string,
    text: string,
    key: string,
    device: string,
    /** Whom a picker chose to answer it, by id. */
    to?: readonly string[],
  ) => Promise<string | null>
  /** Whether its away view keeps files a device hands over (`WebAsking.keep`): what `hands` says. */
  hands?: boolean
  /** Whether the threads say their second shape and answer search and recent (`threadModels`). */
  threadModels?: boolean
  /** Whether the window holds Settings' card pages, the accounts and the projects, for a device (`cards`). */
  cards?: boolean
  /**
   * Which of `pages.ts`'s reads the window holds a half for (`page-reads.ts`): each said in the
   * welcome where it does, and why not where it does not. Absent, none of them.
   */
  pages?: Partial<Record<(typeof PAGE_CAPS)[number], boolean>>
  /**
   * What went with a person's words to an orchestrator (`web.ts`'s `saidFiles`, off the
   * conversation the window holds): each file's id, name and whether it is a picture, for the
   * `said` line's `Message.files`. Absent, or none found, and the line names none.
   */
  files?: (event: TadeEvent) => readonly AttachmentFile[]
  /**
   * The thread a line asked the orchestrator `id` in (`Threads.askedIn`), its names cleaned, for
   * the line's `Message.inThread`; null where that orchestrator may not hear of it. Absent, no
   * line says one, and the words that began a thread are on no conversation.
   */
  inThread?: (event: TadeEvent, id: string) => Promise<InThread | null>
  /**
   * The companies' orchestrators there are now (`Orchestrators.listed`, the
   * page's `you.talks`), by id: what a company's conversation
   * (`orchestrator:u_1~acme`) may name. Absent, or none listed, and only Tade's own is here.
   */
  talks?: () => readonly { id: string | null }[] | undefined
  /**
   * Where a phone's app is pushed (`web-push.ts`'s `asked`): kept under its
   * device id among Away's own subscriptions, so a revoke here drops it.
   */
  push?: (device: string, ask: PushAsk) => Promise<Outcome | string>
  /**
   * A device asked for a code: the person at this machine is asked, and the
   * answer comes back through `approve`. Its label is the device's own words.
   */
  asked: (
    code: string,
    ask: { label: string; kind: string; from: string; host: string; here: boolean },
  ) => void
  /** Something worth a line in the journal: linked, revoked, refused, a terminal opened, taken or typed in. */
  noted?: LinkBackend['noted']
  /**
   * This machine's terminals (`web-shells.ts`'s `Shells`): followed as cleaned
   * rows from anywhere, and a lane's own bytes at its own door. Absent, its
   * welcome says neither `shells` nor `terminal`.
   */
  shells?: LinkShells
  clock?: () => number
}

/** What `tade/1` reads of this machine's terminals: the window's own `Shells`, and its lanes' bytes. */
export interface LinkShells {
  follow(
    id: string,
    since: number,
    cursor: ShellCursor | null,
    signal: AbortSignal,
    device?: string,
  ): ReturnType<import('@tade/web').WebShells['follow']>
  older(
    id: string,
    since: number,
    before: number,
  ): ReturnType<import('@tade/web').WebShells['older']>
  /** A lane's own bytes, by its name: what it shows now, then every byte after (`TerminalSide`). */
  lane(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string>
}

/**
 * The backend: this machine, as `tade/1` reads it.
 *
 * Every read is the journal's; every change is Away's own carry; nothing here
 * keeps a tally or a second record of what a device did.
 */
export class AwayBackend implements LinkBackend {
  readonly name = 'laptop'
  readonly capabilities: BackendCapabilities
  private readonly deps: AwayLinkDeps
  readonly noted?: LinkBackend['noted']
  /** The person's conversation as a server keeps it: Tade's words in its file, `said_back` in the journal. */
  private readonly conversations: Conversations | null

  constructor(deps: AwayLinkDeps) {
    this.deps = deps
    this.capabilities = capabilitiesOf(deps)
    if (deps.noted) this.noted = deps.noted
    this.conversations = deps.append ? new Conversations(deps.home, deps.append) : null
  }

  /**
   * One of the orchestrator's replies, settled, said back into the person's
   * conversation: cleaned by the Away page's own rule (`cleanText`), so no key
   * is ever written, then a server's `reply`. Nothing for a reply cleaning left empty.
   */
  async reply(
    text: string,
    known: readonly string[],
    talk: string | null = null,
  ): Promise<TadeEvent | null> {
    if (this.conversations === null) throw new Error('nothing here writes the journal')
    const clean = cleanText(text, known).text
    if (clean.trim() === '') return null
    const conversation = orchestratorConversation(LAPTOP_USER, talk)
    return this.conversations.reply(conversation, clean, {
      author: `orchestrator:${LAPTOP_USER}`,
      for: LAPTOP_USER,
      surface: 'local',
    })
  }

  /**
   * A tool the orchestrator reached for, settled, said on the person's
   * conversation as a server says it (`Conversations.tool`): its name, the
   * arguments that say which call, cleaned and cut to a row, how it went, and
   * what it answered as one cleaned line (`preview`) — never the answer itself.
   */
  async tool(
    call: {
      tool: string
      named?: string
      input?: unknown
      state: string
      result?: string
      at?: number
      done?: number
    },
    known: readonly string[],
    places: Places,
    talk: string | null = null,
  ): Promise<TadeEvent | null> {
    if (this.conversations === null) throw new Error('nothing here writes the journal')
    return this.conversations.tool(LAPTOP_USER, call, known, places, talk)
  }

  /** Whether a company's orchestrator of that id is here now (`AwayLinkDeps.talks`). */
  private talkHere(talk: string): boolean {
    return (this.deps.talks?.() ?? []).some((one) => one.id === talk)
  }

  epoch(): string {
    return this.deps.epoch()
  }

  async devices(): Promise<DeviceLine[]> {
    const text = await readFile(join(this.deps.home, LINK_DEVICES_FILE), 'utf8').catch(
      (cause: NodeJS.ErrnoException) => {
        if (cause.code === 'ENOENT') return ''
        throw cause
      },
    )
    const lines: DeviceLine[] = []
    const all = text.split('\n')
    for (const [at, one] of all.entries()) {
      if (one.trim() === '') continue
      const line = parsed(one)
      if (!('torn' in line)) lines.push(line)
      // A torn last line after a crash: the device it began is not linked, and
      // polls again. Anywhere else a line that will not read is said.
      else if (at < all.length - 1)
        this.noted?.({
          type: 'refused',
          device: null,
          why: `line ${at + 1} of ${LINK_DEVICES_FILE} could not be read: ${line.torn}`,
        })
    }
    return lines
  }

  /** Told before anybody is answered: on the disk, `0600`, synced. */
  async tellDevice(line: DeviceLine): Promise<void> {
    const path = join(this.deps.home, LINK_DEVICES_FILE)
    await appendFile(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
    const handle = await open(path, 'r')
    try {
      await handle.datasync()
    } finally {
      await handle.close()
    }
  }

  follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number, opened?: Opened) => void,
    cut: () => void,
    refused?: (why: string) => void,
    newest?: number,
  ): Following | string {
    const reading = this.readingFor(asker, stream)
    if (typeof reading === 'string') return reading
    const most = backlogMost(stream)
    // Where the backlog, or its bounded start, could not be read: noted here, and the device told rather than left waiting.
    const failed = (cause: unknown) => {
      const why = `the journal could not be read: ${String(cause).slice(0, 160)}`
      this.noted?.({ type: 'refused', device: asker.device, why })
      refused?.(why)
    }
    if (newest !== undefined)
      return followOpened(
        after,
        newest,
        this.back(reading),
        (from, opened) =>
          this.following(asker, reading, from, deliver, (seq) => caught(seq, opened), failed),
        cut,
        failed,
      )
    if (most === null) return this.following(asker, reading, after, deliver, caught, failed)
    // A `tasks` or `usage` stream from null is every such line this machine
    // ever wrote — 384 MB on 26 Dec — so it begins at the newest `most`.
    const start = backlogFrom(after, most, async (limit) =>
      (await this.deps.journal.read({ ...reading.where, since: after, limit }))
        .reverse()
        .map((event) => {
          const kept = reading.keep(event)
          return { seq: event.seq, kept, bytes: kept ? travelling(event) : 0 }
        }),
    )
    return followingFrom(
      start,
      (from) => {
        if (from > after && after > 0) cut()
        return this.following(asker, reading, from, deliver, caught, failed)
      },
      failed,
    )
  }

  /** A stream as a read of this journal, for this person; a string is why it is not served. */
  private readingFor(asker: Asker, stream: StreamOf): LaptopReading | string {
    if (stream.kind === 'conversation') {
      const talk = orchestratorOf(stream.conversation)?.talk ?? null
      if (talk !== null && !this.talkHere(talk)) return NO_SUCH_TALK
    }
    return laptopReading(stream, asker.user)
  }

  /** A conversation's lines read back through the index, newest first, never the whole journal. */
  private back(reading: LaptopReading): ReadBack<LineBack> {
    return async ({ after, before, limit }) =>
      (
        await this.deps.journal.read({
          ...reading.where,
          since: after,
          ...(before === undefined ? {} : { before }),
          limit,
        })
      )
        .reverse()
        .map((event) => {
          const kept = reading.keep(event)
          const busy = turnOf(event)?.busy
          return {
            seq: event.seq,
            kept,
            bytes: kept ? travelling(event) : 0,
            ...(busy === undefined ? {} : { busy }),
            event,
          }
        })
  }

  async page(
    asker: Asker,
    stream: StreamOf,
    before: number,
    most: number,
  ): Promise<{ items: Item[]; earlier: number | null } | string> {
    const reading = this.readingFor(asker, stream)
    if (typeof reading === 'string') return reading
    try {
      const { lines, earlier } = await pageBack(before, most, this.back(reading))
      const items: Item[] = []
      for (const { event } of lines) {
        const item = await this.itemOf(event)
        if (item !== null) items.push(item)
      }
      return { items, earlier }
    } catch (cause) {
      const why = `the journal could not be read: ${String(cause).slice(0, 160)}`
      this.noted?.({ type: 'refused', device: asker.device, why })
      return why
    }
  }

  /** `follow` from a cursor already settled: every line after it, then live. */
  private following(
    asker: Asker,
    reading: LaptopReading,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
    failed: (cause: unknown) => void,
  ): Following {
    // A reply's words are read from its file, so each line waits on the one
    // before it: in order, and `caught` only once the backlog was handed over.
    let tail: Promise<unknown> = Promise.resolve()
    const inOrder = (then: () => Promise<void> | void) => {
      tail = tail.then(then).catch((cause: unknown) =>
        this.noted?.({
          type: 'refused',
          device: asker.device,
          why: `a reply's words could not be read: ${String(cause).slice(0, 160)}`,
        }),
      )
    }
    return followJournal(this.deps.journal, {
      after,
      where: reading.where,
      keep: reading.keep,
      deliver: (event) =>
        inOrder(async () => {
          const item = await this.itemOf(event)
          if (item !== null) deliver(item)
        }),
      caught: (seq) => inOrder(() => caught(seq)),
      // The backlog itself: noted, and the device told, as the start's is.
      failed,
    })
  }

  /** A journal line as this backend sends it; null for one that began a thread it cannot say. */
  private async itemOf(event: TadeEvent): Promise<Item | null> {
    const message =
      event.type === 'said_back' && this.conversations !== null
        ? await this.conversations.messageOf(event)
        : undefined
    const inThread = await this.askedIn(event)
    if (event.type === 'thread_started' && event.task === null && inThread === null) return null
    return laptopItem(event, message, this.deps.files?.(event), inThread)
  }

  /** The thread a line asked an orchestrator in; one that cannot be looked up is noted, and says none. */
  private async askedIn(event: TadeEvent): Promise<InThread | null> {
    const id = askedTalk(event)
    if (id === null || this.deps.inThread === undefined) return null
    try {
      return await this.deps.inThread(event, id)
    } catch (cause) {
      const why = `where a question was asked could not be read: ${String(cause).slice(0, 160)}`
      this.noted?.({ type: 'refused', device: 'here', why })
      return null
    }
  }

  async say(
    asker: Asker,
    conversation: string,
    text: string,
    key: string,
    files?: readonly string[],
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string> {
    // Words in a thread: the window's Threads place takes them as theirs (`ThreadTalk.typed`).
    if (conversation.startsWith('thread:') && this.deps.threadSay !== undefined) {
      const thread = conversation.slice('thread:'.length)
      const heard = this.hearThreadSaid(thread, key)
      try {
        if (files !== undefined && files.length > 0) {
          // With files: carried as a page's words in a thread are, each file looked up by its id first.
          const server = this.deps.server()
          const door = doorOf(asker)
          if (server === null || door === null) return 'this machine’s Away is not listening'
          const carried = await server.linkThread(
            awayDevice(asker),
            { thread, text, key, files, ...(to ? { to } : {}) },
            door,
          )
          if (carried.refused !== null) return carried.refused
          if (carried.outcome?.did !== true) return carried.outcome?.said ?? 'not said'
        } else {
          const refused = await this.deps.threadSay(thread, text, key, linkedId(asker.device), to)
          if (refused !== null) return refused
        }
        // The same key again writes no new line (`ThreadWords.say`): the one it wrote first is the answer.
        let seq: number | { seq: number } | null
        try {
          seq = await Promise.race([heard.line, this.threadSaidBefore(thread, key)])
        } catch (err) {
          // The words were taken; only whether they were said before could not be read: said so.
          return `said, though the journal could not be read to say where: ${err instanceof Error ? err.message : String(err)}`.slice(
            0,
            300,
          )
        }
        if (seq !== null && typeof seq === 'object') return { seq: seq.seq, again: true }
        const line = seq ?? (await heard.line)
        return line === null
          ? 'said, though nothing here wrote it down'
          : { seq: line, again: false }
      } finally {
        heard.stop()
      }
    }
    const whose = orchestratorOf(conversation)
    if (whose === null || whose.user !== asker.user) {
      return conversation.startsWith('orchestrator:')
        ? 'a conversation with somebody else’s orchestrator is theirs alone'
        : 'on a laptop, an agent is told something by `steer`, and a thread is the server’s'
    }
    // A company's orchestrator, as the page's `?o=` reaches it (`webAsking`'s `to`).
    const talk = whose.talk
    if (talk !== null && !this.talkHere(talk)) return NO_SUCH_TALK
    const server = this.deps.server()
    const door = doorOf(asker)
    if (server === null || door === null) return 'this machine’s Away is not listening'
    // The line the words are written down as (`theirSaid`), heard as it is
    // written: a device's stream of the conversation carries that line, so
    // `said` must name it. Listened for before the words go, so it cannot be missed.
    const heard = this.hearSaid(text, talk)
    try {
      const carried = await server.linkAsk(
        awayDevice(asker),
        {
          text,
          key,
          ...(talk === null ? {} : { to: talk }),
          ...(files === undefined ? {} : { files }),
        },
        door,
      )
      if (carried.refused !== null) return carried.refused
      if (carried.outcome?.did !== true) return carried.outcome?.said ?? 'not said'
      // Said before: the line the first time wrote, which is the newest with these words.
      const seq = carried.again ? await this.saidBefore(text, talk) : await heard.line
      return seq === null
        ? 'said, though nothing here wrote it down'
        : { seq, again: carried.again }
    } finally {
      heard.stop()
    }
  }

  /**
   * A device's stop for the turn begun at the line `turn`: only the one in
   * flight now, by the newest turn line, so a press on a turn that ended — or
   * on one before the turn now — stops nothing. Null where it stopped.
   */
  /** A device's own file (`hands`): kept as its away view keeps a page's (`WebServer.linkHand`). */
  async hand(
    asker: Asker,
    file: { name: string; bytes: Uint8Array },
  ): Promise<string | { refused: string }> {
    const server = this.deps.server()
    if (server === null) return { refused: 'this machine’s Away is not listening' }
    const kept = await server.linkHand(awayDevice(asker), file)
    return 'id' in kept ? kept.id : kept
  }

  async interrupt(
    asker: Asker,
    conversation: ConversationId,
    turn: number,
  ): Promise<string | null> {
    const whose = orchestratorOf(conversation)
    if (whose === null || whose.user !== asker.user)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    const talk = whose.talk
    if (talk !== null && !this.talkHere(talk)) return NO_SUCH_TALK
    // The newest turn line of this conversation: each orchestrator's turns are its own.
    const lines = await this.deps.journal.read({ types: [TURN_TYPE], limit: TURNS_READ })
    const newest = lines.findLast((one) => turnConversation(one) === conversation)
    if (newest === undefined || turnOf(newest)?.busy !== true) return 'nothing is in flight to stop'
    if (newest.seq !== turn) return 'that turn is over, and another has begun'
    const server = this.deps.server()
    const door = doorOf(asker)
    if (server === null || door === null) return 'this machine’s Away is not listening'
    const carried = await server.linkStop(awayDevice(asker), door, talk ?? undefined)
    if (carried.refused !== null) return carried.refused
    if (carried.outcome?.did !== true) return carried.outcome?.said || 'not stopped'
    return null
  }

  async look(_asker: Asker, project: string): Promise<ProjectStanding | string> {
    if (this.deps.look === undefined) return NOT_LOOKED
    try {
      const looked = await this.deps.look(project)
      if (typeof looked !== 'string' && looked.project !== project)
        return `${project} was not what it answered about`
      return looked
    } catch (err) {
      return `it could not say where ${project} stands: ${(err as Error).message}`.slice(0, 300)
    }
  }

  async peek(_asker: Asker, ask: PeekAsk): Promise<PeekNow | string> {
    if (this.deps.peek === undefined) return NOT_PEEKED
    try {
      const peeked = await this.deps.peek(ask)
      if (typeof peeked === 'string') return peeked
      if (peeked.project !== ask.project || peeked.task !== ask.task)
        return `${ask.task ?? ask.project} was not what it answered about`
      // Read against the schema before it is sent: a frame a client cannot
      // parse ends its socket, which is worse than a peek said in words.
      const fitted = PeekNow.safeParse(fitPeek(peeked, PEEK_ROOM))
      if (fitted.success) return fitted.data
      const issue = fitted.error.issues[0]
      return `it could not say what ${ask.project}’s checkout holds: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.slice(
        0,
        300,
      )
    } catch (err) {
      return `it could not say what ${ask.project}’s checkout holds: ${(err as Error).message}`.slice(
        0,
        300,
      )
    }
  }

  /**
   * This machine's Tade as a device reads it now, copied once (`ExtensionWorkbench.frozen`):
   * the glance, each project's standing and the newest lines of the person's
   * own streams, each as this backend would send it — the same fold, the same
   * cleaning, so a gate's copy is what a phone would have read. What could not
   * be said stays a sentence, as `glance` and `look` say it.
   */
  async frozen(projects: readonly string[], most = FROZEN_LINES): Promise<FrozenTade> {
    const asker: Asker = { user: LAPTOP_USER, device: 'frozen', kind: 'phone' }
    const glance = await this.glance(asker)
    const standings: Record<string, ProjectStanding | string> = {}
    for (const project of projects) standings[project] = await this.look(asker, project)
    const tasks = laptopReading({ kind: 'tasks' }, LAPTOP_USER)
    const talk = laptopReading(
      { kind: 'conversation', conversation: `orchestrator:${LAPTOP_USER}` },
      LAPTOP_USER,
    )
    const lines: Item[] = []
    for (const reading of [tasks, talk]) {
      if (typeof reading === 'string') continue
      const events = await this.deps.journal.read({ ...reading.where, limit: most })
      for (const event of events) {
        if (!reading.keep(event)) continue
        const item = await this.itemOf(event)
        if (item !== null) lines.push(item)
      }
    }
    const seen = new Set<number>()
    return {
      at: this.deps.clock?.() ?? Date.now(),
      glance,
      standings,
      lines: lines
        .filter((one) => !seen.has(one.seq) && seen.add(one.seq))
        .sort((a, b) => a.seq - b.seq),
    }
  }

  async glance(_asker: Asker): Promise<Glance | string> {
    const said = glanceOf(this.deps.own(), this.deps.beside)
    return typeof said === 'string' ? said : fitGlance(said, MAX_FRAME - 1024)
  }

  /**
   * A read of this machine's own documents (`documents`, `document piece`),
   * answered as its Away's `/api/documents` answers a paired phone, or of a
   * task's newest commits (`commits`), as its Desk lists them, or of one
   * file's diff as hunks (`hunks`), as its side reads it, or of one of its
   * agents' work (`work`), as its Away page reads it. Nothing else is read here.
   */
  async read(asker: Asker, place: string, ask: ReadAsk): Promise<Readed> {
    const commits = COMMIT_READS.includes(ask.name)
    const hunks = HUNK_READS.includes(ask.name)
    const settings = SETTINGS_READS.includes(ask.name)
    const todos = TODOS_READS.includes(ask.name)
    const work = WORK_READS.includes(ask.name)
    const threads =
      THREAD_READS.includes(ask.name) ||
      THREAD_MODEL_READS.includes(ask.name) ||
      CHANNEL_READS.includes(ask.name) ||
      CATCH_UP_READS.includes(ask.name)
    const attachment = ATTACHMENT_READS.includes(ask.name)
    const cards = CARD_READS.includes(ask.name) || GROUP_READS.includes(ask.name)
    const files = FILE_READS.includes(ask.name)
    const trees = TREE_READS.includes(ask.name)
    const usage = USAGE_READS.includes(ask.name)
    const page = isPageRead(ask.name)
    // One agent's menu: the page's own answer for this device, never the halves' `read`.
    if (place === 'here' && MENU_READS.includes(ask.name)) return this.menu(asker, ask)
    // Its terminals: the page's own `/api/shells` and `/api/shell/lines`, at this socket's door.
    if (place === 'here' && SHELL_READS.includes(ask.name)) {
      if (this.deps.shells === undefined) return { body: null, refused: NOT_SHELLS }
      return this.shellRead(asker, ask)
    }
    if (
      place !== 'here' ||
      !(
        commits ||
        hunks ||
        settings ||
        todos ||
        work ||
        threads ||
        attachment ||
        cards ||
        files ||
        trees ||
        usage ||
        page ||
        DOCUMENT_READS.includes(ask.name)
      )
    )
      return {
        body: null,
        refused:
          'a laptop answers only a read of its own agents’ work, documents, to-do list, a task’s commits, a file’s diff or a file, its reviews, checks and findings, its usage, its settings and pages, its accounts and projects or its threads here',
      }
    if (isPageRead(ask.name)) {
      const cap = PAGE_READS[ask.name]
      if (this.deps.read === undefined || this.deps.pages?.[cap] !== true)
        return { body: null, refused: NOT_HELD[cap] }
    }
    // Settings' card pages, where the window holds them for a device (`card-reads.ts`).
    if (cards && (this.deps.read === undefined || this.deps.cards !== true))
      return { body: null, refused: NOT_CARDS }
    // A picture said with a message, where the window names them for a device.
    if (attachment && (this.deps.read === undefined || this.deps.files === undefined))
      return { body: null, refused: NOT_ATTACHMENTS }
    // The threads, where the window holds them for a device (`thread-reads.ts`).
    if (threads && (this.deps.read === undefined || this.deps.threadSay === undefined))
      return { body: null, refused: NOT_THREADS }
    if (this.deps.read === undefined)
      return {
        body: null,
        refused: todos
          ? NOT_TODOS
          : work
            ? NOT_WORK
            : commits
              ? NOT_COMMITS
              : hunks
                ? NOT_HUNKS
                : files
                  ? NOT_SIDES
                  : trees
                    ? NOT_TREES
                    : usage
                      ? NOT_USAGE
                      : settings
                        ? NOT_SETTINGS
                        : NOT_DOCUMENTS,
      }
    // The device that asked, as its pushes are kept: whose own choices a `settings` read says.
    return this.deps.read(ask, linkedId(asker.device))
  }

  /**
   * One agent's menu (`menu`), as this machine's Away answers the page's
   * `/api/agent/:project/:task/menu` for the same device (`linkMenu`): the window's list, cut to
   * what that device may ask with acting as it stands now, held to the protocol's schema.
   */
  private async menu(asker: Asker, ask: ReadAsk): Promise<Readed> {
    if (!menuAsked(ask))
      return { body: null, refused: 'that read was not one this machine answers' }
    const server = this.deps.server()
    if (server === null) return { body: null, refused: 'this machine’s Away is not listening' }
    const said = menuSaid(await server.linkMenu(awayDevice(asker), ask.task))
    const body = JSON.stringify(said)
    return new TextEncoder().encode(JSON.stringify(body)).length <= READ_MOST
      ? { body, refused: null }
      : { body: null, refused: 'that agent’s menu is too long to carry to a device' }
  }

  async push(asker: Asker, ask: PushAsk): Promise<Outcome | string> {
    if (this.deps.push === undefined) return 'this machine sends no pushes to a phone’s app'
    return this.deps.push(linkedId(asker.device), ask)
  }

  async act(asker: Asker, verb: string, body: unknown): Promise<LinkCarried> {
    const server = this.deps.server()
    const door = doorOf(asker)
    if (server === null || door === null) {
      return { outcome: null, again: false, refused: 'this machine’s Away is not listening' }
    }
    // An act on a terminal: the page's own `carryShell`, at this socket's door.
    if (verb === SHELL_VERB) {
      if (this.deps.shells === undefined)
        return { outcome: null, again: false, refused: NOT_SHELLS }
      return server.linkShell(awayDevice(asker), body, door)
    }
    // A document's link made, changed or taken back: the page's own Share, by its own switch.
    if (verb === SHARE_VERB) {
      if (this.deps.pages?.documentShares !== true)
        return { outcome: null, again: false, refused: NOT_HELD.documentShares }
      return server.linkShare(awayDevice(asker), body, door)
    }
    return server.linkAct(awayDevice(asker), verb, body, door)
  }

  /**
   * Whether this socket is offered a lane's own bytes: only one welcomed at this
   * machine's own door (`thisMachine`), which the door decided of the request
   * that opened it — never anything the device said of itself.
   */
  terminalFor(asker: Asker): true | string {
    if (this.deps.shells === undefined) return NOT_SHELLS
    const door = doorOf(asker)
    return door !== null && thisMachine(door.origin) ? true : NOT_TERMINAL_AWAY
  }

  /**
   * A lane's own bytes, for a socket at this machine's own door: what it shows,
   * then every byte, and keys typed on a `take` go to it as the window's own
   * keyboard's do. Each open, take and typing is a journal line counting keys
   * (`LinkServer`'s `noted`), as a Tade Server writes for its own.
   */
  async terminal(
    asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string> {
    const offered = this.terminalFor(asker)
    if (offered !== true) return offered
    const shells = this.deps.shells
    if (shells === undefined) return NOT_SHELLS
    return shells.lane(lane, mode, bytes, ended)
  }

  /**
   * One terminal followed for a device, as the away page's stream follows it
   * (`shell-follow.ts`): the window's own `Shells.follow`, the next look asked
   * for only once the last has gone, until it is over.
   */
  followShell(
    asker: Asker,
    shell: { id: string; since: number; from: string | null },
    look: (look: ShellLook) => Promise<void>,
    over: (why: ShellWhyName) => void,
  ): Following | string {
    const shells = this.deps.shells
    if (shells === undefined) return NOT_SHELLS
    const stop = new AbortController()
    const device = linkedId(asker.device)
    void (async () => {
      let cursor = cursorFrom(shell.from)
      while (!stop.signal.aborted) {
        const got = await shells.follow(shell.id, shell.since, cursor, stop.signal, device)
        if (stop.signal.aborted) return
        if (got.why !== null) return over(got.why)
        const { why: _why, ...frame } = got
        cursor = { record: frame.record, rev: frame.rev }
        await look(frame)
      }
    })().catch((cause: unknown) => {
      this.noted?.({
        type: 'refused',
        device: asker.device,
        why: `a terminal could not be followed: ${String(cause).slice(0, 160)}`,
      })
      if (!stop.signal.aborted) over('unread')
    })
    return { close: () => stop.abort() }
  }

  /** The `shells` and `shell lines` reads: what the page's own routes answer, at this socket's door. */
  private async shellRead(asker: Asker, ask: ReadAsk): Promise<Readed> {
    const server = this.deps.server()
    const door = doorOf(asker)
    const shells = this.deps.shells
    if (server === null || door === null || shells === undefined)
      return { body: null, refused: 'this machine’s Away is not listening' }
    if (ask.name === 'shells') {
      const body = JSON.stringify(server.linkShells(awayDevice(asker), door))
      return fitted(body, 'there are too many terminals to list to a device')
    }
    const query = new URLSearchParams(ask.query)
    const id = query.get('id') ?? ''
    const since = Number(query.get('since') ?? '')
    const before = Number(query.get('before') ?? '')
    if (id === '' || !Number.isSafeInteger(since) || !Number.isSafeInteger(before) || before < 0)
      return {
        body: null,
        refused: 'a shell lines read names its terminal by id, since and before',
      }
    const older = await shells.older(id, since, before)
    // A page further back that does not fit a frame is fewer lines of it, its end kept.
    let lines = older.lines.slice(-SHELL_PAGE)
    for (;;) {
      const body = JSON.stringify({
        ...older,
        from: older.from + (older.lines.length - lines.length),
        lines,
      })
      if (lines.length === 0 || fitted(body, '').body !== null) return fitted(body, 'too long')
      lines = lines.slice(Math.ceil(lines.length / 4))
    }
  }

  /**
   * The `said` line a thread's words with this key wrote before, where they did: a device that
   * sends the same act again is answered with it at once, never kept waiting for a line that is
   * not written twice. Never resolves where there is none, so the new line is what answers; a
   * journal that could not be read rejects, and the device is told why.
   */
  private threadSaidBefore(thread: string, key: string): Promise<{ seq: number } | null> {
    return this.deps.journal.read({ types: ['said'] }).then((lines) => {
      const found = lines.find(
        (event) => event.detail.thread === thread && event.detail.key === key,
      )
      return found === undefined ? new Promise<never>(() => {}) : { seq: found.seq }
    })
  }

  /** The `said` line a thread's words are written down as, by their key: null where none came in `SAID_MS`. */

  private hearThreadSaid(
    thread: string,
    key: string,
  ): { line: Promise<number | null>; stop: () => void } {
    let stop = () => {}
    const line = new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), SAID_MS)
      const unsubscribe = this.deps.journal.subscribe(
        (event) => {
          if (event.detail.thread !== thread || event.detail.key !== key) return
          clearTimeout(timer)
          resolve(event.seq)
        },
        { types: ['said'] },
      )
      stop = () => {
        clearTimeout(timer)
        unsubscribe()
      }
    })
    return { line, stop }
  }

  /**
   * The next `said` line with these words, as the journal writes it, or null
   * where none is written within `SAID_MS` — a turn that wrote nothing is
   * said, never waited on for ever.
   */
  private hearSaid(
    text: string,
    talk: string | null = null,
  ): { line: Promise<number | null>; stop: () => void } {
    let stop = () => {}
    const line = new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), SAID_MS)
      const unsubscribe = this.deps.journal.subscribe(
        (event) => {
          if (event.detail.text !== text || saidTalk(event) !== talk) return
          clearTimeout(timer)
          resolve(event.seq)
        },
        { types: ['said'] },
      )
      stop = () => {
        clearTimeout(timer)
        unsubscribe()
        resolve(null)
      }
    })
    return { line, stop: () => stop() }
  }

  /** The newest `said` line with these words: what a key said again names. */
  private async saidBefore(text: string, talk: string | null = null): Promise<number | null> {
    const lines = await this.deps.journal.read({ types: ['said'], limit: 500 })
    return lines.findLast((one) => one.detail.text === text && saidTalk(one) === talk)?.seq ?? null
  }
}

/** How many of the newest lines of each stream a frozen copy holds: a long backlog, as a phone meets one. */
export const FROZEN_LINES = 2_000

/** How long a message's own line is waited for once it was carried. */
const SAID_MS = 5_000

/** How many of the newest turn lines a stop reads for its conversation's: every orchestrator writes them. */
const TURNS_READ = 200

/** Why a company's conversation that is not here is refused: no such orchestrator, or one per company is off. */
export const NO_SUCH_TALK = 'there is no such orchestrator on this machine now'

/**
 * Whose a `said` line was said to: a company's orchestrator by its id, or
 * null for Tade's — the line's `with` (`forOrchestrator`), which is `@tade`
 * for Tade's own where there are several and absent where there is one.
 */
export function saidTalk(event: Pick<TadeEvent, 'detail'>): string | null {
  const said = event.detail.with
  return typeof said === 'string' && said !== TADE ? said : null
}

/**
 * The orchestrator a line said in a thread asked, by its id (`TADE` for Tade's own), or null for a
 * note, a line for an agent alone and anything not said in a thread. A `said` line names whose it
 * is; the words that began a thread name only whom they ask, and an agent's id has a `/`. One
 * begun for a task is that task's line, on its stream as it always was.
 */
export function askedTalk(event: TadeEvent): string | null {
  const { to } = event.detail
  const id =
    event.type === 'said'
      ? (saidTalk(event) ?? TADE)
      : event.task === null && Array.isArray(to)
        ? to.find((one) => typeof one === 'string' && !one.includes('/'))
        : undefined
  return typeof id === 'string' && askedOf(event, id) ? id : null
}

/** The conversation a turn or tool line is of; absent on none. */
function turnConversation(event: Pick<TadeEvent, 'detail'>): string | null {
  return typeof event.detail.conversation === 'string' ? event.detail.conversation : null
}

/**
 * One line of the devices file, or why it will not read — a torn write after
 * a crash, which the caller says where it is anything but the last line.
 */
function parsed(line: string): DeviceLine | { torn: string } {
  try {
    return JSON.parse(line) as DeviceLine
  } catch (cause) {
    return { torn: String(cause).slice(0, 120) }
  }
}

/** A follow's `from` (`record:rev`), as the page's stream reads its `Last-Event-ID`. */
function cursorFrom(from: string | null): ShellCursor | null {
  const [record = '', rev = ''] = (from ?? '').split(':')
  return from === null || !/^\d+$/.test(rev) ? null : { record, rev: Number(rev) }
}

/** A read's JSON where it fits a frame, or `why` in words. */
function fitted(body: string, why: string): Readed {
  return new TextEncoder().encode(JSON.stringify(body)).length <= READ_MOST
    ? { body, refused: null }
    : { body: null, refused: why }
}

/** What the door said, carried on the socket's `Asker`; null where nothing did. */
function doorOf(asker: Asker): LinkAt | null {
  const door = asker.door as LinkAt | undefined
  return door !== undefined && typeof door.at === 'string' ? door : null
}

/**
 * A `tade/1` device as one of Away's own, for as long as its socket is
 * welcomed: the person's own, never in the clear (the door asked a trusted
 * origin), and no cookie — its session is the protocol's.
 */
export function awayDevice(asker: Asker): AwayDevice {
  return {
    id: linkedId(asker.device),
    label: `${asker.kind} over tade/1`,
    digest: '',
    host: '',
    csrf: '',
    until: Number.POSITIVE_INFINITY,
    pairedAt: 0,
    clear: false,
    from: 'tade/1',
    revoked: null,
    owner: false,
    passkey: null,
  }
}

/**
 * The id a `tade/1` device goes by among Away's devices: its own, which the
 * protocol mints as sixteen hex digits, as Away's are (`/^[0-9a-f]{16}$/`).
 */
export function linkedId(device: string): string {
  return device
}

/** One stream's read of this machine's journal: an index range, and what the index cannot ask. */
export interface LaptopReading {
  where: EventFilter
  keep: (event: TadeEvent) => boolean
}

/** A journal line read back for a conversation (`ReadBack`), the line itself beside how it counts. */
type LineBack = Back & { event: TadeEvent }

/** A stream, as a read of this machine's journal; a string is why it is not served. */
export function laptopReading(stream: StreamOf, user: string): LaptopReading | string {
  switch (stream.kind) {
    case 'tasks':
      return { where: {}, keep: (event) => event.task !== null }
    case 'task':
      return { where: { task: stream.task }, keep: () => true }
    case 'usage':
      return { where: { types: ['usage'] }, keep: () => true }
    case 'nodes':
      return 'a laptop holds no nodes'
    case 'conversations':
    case 'conversation': {
      // A thread's conversation (`thread/<key>`): what was said in it and what Tade said back,
      // read from the journal; a reply's words are the thread's to read (`thread` read).
      if (stream.kind === 'conversation' && stream.conversation.startsWith('thread:')) {
        const thread = stream.conversation.slice('thread:'.length)
        return {
          where: { types: ['said', 'said_back'] },
          keep: (event) => event.detail.thread === thread,
        }
      }
      const whose = stream.kind === 'conversation' ? orchestratorOf(stream.conversation) : null
      if (stream.kind === 'conversation' && (whose === null || whose.user !== user)) {
        return stream.conversation.startsWith('orchestrator:')
          ? 'a conversation with somebody else’s orchestrator is theirs alone'
          : 'a laptop keeps its agents’ conversations in their lanes, read on its Away page'
      }
      // What was said to Tade, by the person here or on a device of theirs,
      // and what Tade said back (`said_back`, `AwayBackend.reply`). A
      // company's orchestrator's is its own: what was said to it (`with`), and
      // its replies, turns and tools on its own conversation.
      const talk = whose?.talk ?? null
      const conversation = orchestratorConversation(user, talk)
      const mine = (event: TadeEvent) =>
        event.type === 'said'
          ? saidTalk(event) === talk
          : event.type === 'thread_started'
            ? askedTalk(event) === (talk ?? TADE)
            : event.detail.conversation === conversation
      if (stream.kind === 'conversations') {
        // Every one of the person's orchestrators' conversations.
        const any = (event: TadeEvent) =>
          event.type === 'said' ||
          (event.type === 'thread_started' && askedTalk(event) !== null) ||
          (typeof event.detail.conversation === 'string' &&
            orchestratorOf(event.detail.conversation)?.user === user)
        return { where: { types: ['said', 'said_back', 'thread_started'] }, keep: any }
      }
      const ours = mine
      // And on the conversation itself, its turns as they begin and end
      // (`TURN_TYPE`) and the tools it reached for (`TOOL_TYPE`), which carry
      // no message, as a server's stream does. And the words that began a thread by asking it,
      // which only a device that reads `inThread` is sent (`serve.ts`'s `toldOf`).
      return {
        where: { types: ['said', 'said_back', 'thread_started', TURN_TYPE, TOOL_TYPE] },
        keep: ours,
      }
    }
  }
}

/**
 * A journal line as a stream carries it: a `said` line's words are its
 * message, never its detail; a `said_back` line's are read from its file
 * (`message`, a server's `messageOf`).
 */
export function laptopItem(
  event: TadeEvent,
  message?: Item['message'],
  /** What went with a person's words to an orchestrator: on its message, where any went. */
  files: readonly AttachmentFile[] = [],
  /** The thread it asked an orchestrator in. */
  inThread: InThread | null = null,
): Item {
  const user = LAPTOP_USER
  const sent = files.length === 0 ? {} : { files: files.slice(0, FILES_MOST) }
  // Said in a thread: its words are that thread's conversation's message.
  const thread = typeof event.detail.thread === 'string' ? `thread:${event.detail.thread}` : null
  const began = event.type === 'thread_started' && inThread !== null
  if (
    (event.type === 'said' || began) &&
    thread !== null &&
    ConversationId.safeParse(thread).success
  ) {
    const { text: words, typedAt: _typed, key: _key, ...rest } = event.detail
    // The words that began it are its message, as a line's are: never on its detail too.
    const { said, title: _title, ...started } = rest
    const text = began ? said : words
    const detail = began ? started : rest
    const device =
      event.detail.surface === 'device' ||
      (began && typeof event.detail.by === 'string' && event.detail.by.startsWith('device '))
    return {
      seq: event.seq,
      ts: event.ts,
      type: event.type,
      urgency: event.urgency,
      actor: event.actor ?? null,
      for: event.for ?? null,
      task: event.task,
      detail,
      message: {
        conversation: thread as ConversationId,
        role: 'person',
        author: user,
        surface: device ? 'phone' : 'local',
        text: typeof text === 'string' ? text : null,
        ...(inThread === null ? {} : { inThread }),
      },
    }
  }
  if (event.type === 'said') {
    const { text, typedAt: _typed, ...detail } = event.detail
    const device = typeof detail.device === 'string' ? detail.device : null
    // Said to a company's orchestrator, where there are several: its conversation, not Tade's.
    const conversation = orchestratorConversation(user, saidTalk(event))
    return {
      seq: event.seq,
      ts: event.ts,
      type: event.type,
      urgency: event.urgency,
      actor: event.actor ?? null,
      for: event.for ?? null,
      task: event.task,
      detail: { ...detail, conversation },
      message: {
        conversation,
        role: 'person',
        author: user,
        surface: device === null ? 'local' : 'phone',
        text: typeof text === 'string' ? text : null,
        ...sent,
      },
    }
  }
  return {
    seq: event.seq,
    ts: event.ts,
    type: event.type,
    urgency: event.urgency,
    actor: event.actor ?? null,
    for: event.for ?? null,
    task: event.task,
    detail: event.detail,
    ...(message === undefined ? {} : { message }),
  }
}

/**
 * Following this machine's journal as `LinkBackend.follow` must: every line
 * after a cursor, then every new one, **each once and in order**, `caught`
 * once between them.
 *
 * **Subscribed before the backlog is read**, so nothing appended while it is
 * read falls between the two; what was heard meanwhile is handed over after
 * the backlog, past the newest line already given, so a line in both is given
 * once. A backlog that could not be read ends the stream (`failed`) rather
 * than saying `caught` over a hole.
 */
export function followJournal(
  journal: JournalDoor,
  opts: {
    after: number
    where: EventFilter
    keep: (event: TadeEvent) => boolean
    deliver: (event: TadeEvent) => void
    caught: (cursor: number) => void
    failed?: (cause: unknown) => void
  },
): Following {
  let high = opts.after
  let closed = false
  let held: TadeEvent[] | null = []
  const give = (event: TadeEvent) => {
    if (closed || event.seq <= high) return
    high = event.seq
    if (opts.keep(event)) opts.deliver(event)
  }
  const stop = journal.subscribe((event) => {
    if (held === null) give(event)
    else held.push(event)
  }, opts.where)
  journal.read({ ...opts.where, since: opts.after }).then(
    (backlog) => {
      if (closed) return
      for (const event of backlog) give(event)
      opts.caught(high)
      const waiting = held ?? []
      held = null
      for (const event of waiting) give(event)
    },
    (cause: unknown) => {
      if (closed) return
      closed = true
      stop()
      opts.failed?.(cause)
    },
  )
  return {
    close: () => {
      closed = true
      held = null
      stop()
    },
  }
}

/** A code waiting on the person at this machine: what the AWAY panel draws, and how it is answered. */
export interface LinkAsking {
  code: string
  label: string
  kind: string
  from: string
  host: string
  /** Whether it asked at this machine's own door (`thisMachine`): the Mac app on this Mac. */
  here: boolean
  fingerprint: string
  at: number
}

/**
 * `tade/1` at this machine's Away: the protocol's server over this backend,
 * and the port Away's listener hands what its door let through (`WebLink`).
 */
export class AwayLink {
  readonly server: LinkServer
  readonly backend: AwayBackend
  private readonly clock: () => number

  private constructor(server: LinkServer, backend: AwayBackend, clock: () => number) {
    this.server = server
    this.backend = backend
    this.clock = clock
  }

  static async open(deps: AwayLinkDeps): Promise<AwayLink> {
    const backend = new AwayBackend(deps)
    const clock = deps.clock ?? Date.now
    const asks = new Window(ASKS, ASKS_MS)
    const server = await LinkServer.open({
      backend,
      clock,
      // The door Away's listener placed the request at (`link-door.ts`): its
      // origin is what a device signs, and a session is bound to it.
      doorOf: (req) => {
        const at = (req as { linkAt?: LinkAt }).linkAt
        if (at === undefined) return { origin: 'http://127.0.0.1', bound: 'nowhere' }
        return doorAt(at, deps.passkeyMs(), clock)
      },
      // A guesser at the code is held to pairing's own allowance, per network;
      // a device polling with its unguessable secret never spends it.
      admit: (address, door) => {
        if (door === 'poll') return true
        const key = pairKeyOf(address)
        if (asks.over(key, clock())) return { after: Math.max(1, asks.after(key, clock())) }
        asks.add(key, clock())
        return true
      },
      peerOf: (socket) => peerOf(socket),
      asked: (code, ask, req) => {
        const at = (req as { linkAt?: LinkAt }).linkAt
        deps.asked(code, {
          label: ask.label,
          kind: ask.kind,
          from:
            (isRelayed(req.socket) ? peerOf(req.socket) : undefined) ??
            req.socket.remoteAddress ??
            'unknown',
          host: at?.origin.host ?? '',
          here: at !== undefined && thisMachine(at.origin),
        })
      },
    })
    return new AwayLink(server, backend, clock)
  }

  /** What Away's listener hands the protocol: its requests, and its socket, at the door it placed them. */
  web(): WebLink {
    return {
      socket: '/v1/link',
      answer: (req, res, door) => {
        ;(req as { linkAt?: LinkAt }).linkAt = door
        return this.server.answer(req, res)
      },
      take: (req, socket, head, door) => {
        ;(req as { linkAt?: LinkAt }).linkAt = door
        this.server.take(req, socket, head)
      },
      // A native client's session on Away's own routes (`bearerSession`):
      // the protocol's, at the door it was minted at and nowhere else, and
      // proved when it was minted — the signature its enclave key gave.
      sessionOf: (token, door) => {
        const held = this.server.sessionOf(token)
        if (held === null || held.bound !== boundAt(door)) return null
        const { user, id, kind, label } = held.device
        return {
          device: { ...awayDevice({ user, device: id, kind }), label },
          proved: held.at,
          until: held.until,
        }
      },
    }
  }

  /** The person's yes or no at the machine, for one code: the device, or null where it was not let in. */
  async approve(code: string, yes: boolean): Promise<Device | null> {
    const claimed = this.server.claim(code)
    if (claimed === null) throw new Error('that code is not waiting any more')
    return claimed.finish(yes, LAPTOP_USER)
  }

  /**
   * The app that started this Tade, let in by its key with no code: it asked
   * over the pipe only it holds (`packages/cli/src/parent.ts`), and no route
   * reaches this. Asked again it is the device it was. Null for a key the
   * person took off the devices, which only a code they approve brings back.
   */
  letIn(key: string, label: string): Promise<Device | null> {
    const next = this.letting.then(async () => {
      const was = this.server.devicesOf(LAPTOP_USER).filter((one) => one.key === key)
      const live = was.find((one) => !one.revoked)
      if (live) return live
      if (was.length > 0) return null
      return this.server.enrol(LAPTOP_USER, { key, label, kind: 'local' })
    })
    // One after another, so a key asked twice at once is never two devices.
    this.letting = next.catch(() => {})
    return next
  }

  private letting: Promise<unknown> = Promise.resolve()

  /** What one waiting code is, for the person to compare before saying yes. */
  pending(code: string): { label: string; kind: string; fingerprint: string } | null {
    return this.server.pendingCode(code)
  }

  /** The devices linked now, as Away's device list holds them. */
  devices(): AwayDevice[] {
    return this.server
      .devicesOf(LAPTOP_USER)
      .filter((one) => !one.revoked)
      .map((one) => ({
        ...awayDevice({ user: one.user, device: one.id, kind: one.kind }),
        label: one.label,
        pairedAt: Date.parse(one.linked) || 0,
      }))
  }

  /** Revoke one: told, then every session it holds and every socket it has ends now. */
  revoke(device: string): Promise<boolean> {
    return this.server.revoke(device)
  }

  /** The devices with a socket open now. */
  connected(): string[] {
    return this.server.connected()
  }

  close(): Promise<void> {
    return this.server.close()
  }

  /** Now, by the link's clock. */
  now(): number {
    return this.clock()
  }
}

/**
 * The door one request is at, as the protocol binds a session to it.
 *
 * **This machine's own door asks nothing more**, so a session minted there is
 * bound to it alone. **Anywhere else the signature is the login** (guard
 * layer 8, decided 26 Dec: "a Face ID–locked device key may stand in for the
 * passkey re-check"): a session minted there lasts `passkey_hours` from the
 * signature that minted it, as a passkey's proof does, and only a key that
 * may stand in signs one (`standsIn`) — every other device is told its login
 * lapsed (`SESSION_REFUSED.login`), as one with no passkey is.
 *
 * What makes the signature a login is the phone's: its key is made in the
 * Secure Enclave, released only by Face ID for each signature, and never
 * leaves it. Nothing a request carries proves that, so what this machine holds
 * to is the rest of it: **the key was bound at the Approve pressed at this
 * machine** — the first pairing's proof, where the desk's passkey stands on a
 * Server — and it is the only key that device ever signs with; none is added
 * or swapped from away, and revoking the device ends its sessions and its key.
 */
export function doorAt(at: LinkAt, passkeyMs: number, clock: () => number): DoorAt {
  const here = thisMachine(at.origin)
  if (here) return { origin: at.at, bound: boundAt(at), said: at }
  return {
    origin: at.at,
    bound: boundAt(at),
    loginUntil: (device) => (passkeyMs > 0 && standsIn(device) ? clock() + passkeyMs : 0),
    lasting: 'login',
    said: at,
  }
}

/** What a session minted at a door is bound to: one is welcomed only there (`DoorAt.bound`). */
export function boundAt(at: LinkAt): string {
  return `${thisMachine(at.origin) ? 'here' : 'away'} ${at.at}`
}

/**
 * Whether a device's key may stand in for the passkey off this machine's
 * door: **a phone's P-256 key**, which is what the Secure Enclave makes and
 * Tade Mobile links with. A laptop's or a node's Ed25519 key lives in a file
 * an agent can read, so its signature is no login; it is this machine's door's.
 */
export function standsIn(device: Pick<Device, 'kind' | 'key' | 'revoked'>): boolean {
  if (device.revoked || device.kind !== 'phone') return false
  const key = publicKeyOf(device.key)
  return key.ok && key.key.asymmetricKeyType === 'ec'
}
