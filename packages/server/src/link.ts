import { appendFile, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { threadKind } from '@tade/core/threads'
import type { Given, Taken } from '@tade/journal'
import type { Where } from '@tade/journal-index-core'
import {
  backlogFrom,
  followingFrom,
  followOpened,
  pageBack,
  travelling,
} from '@tade/protocol/backlog'
import {
  backlogMost,
  type ConversationId,
  type Item,
  type Opened,
  type Outcome,
  orchestratorOf,
  type StreamOf,
  TOOL_TYPE,
  TURN_TYPE,
  turnOf,
} from '@tade/protocol/frames'
import type { Glance } from '@tade/protocol/glance'
import type { LentTool, LentUse, LentUsed } from '@tade/protocol/lent'
import type { MachineSaid } from '@tade/protocol/machines'
import type {
  Called,
  FeedBatch,
  FeedTaken,
  LaneDoing,
  NodeReport,
  ToolCall,
} from '@tade/protocol/node'
import { DEVICES_READ_MOST, DevicesSaid, hereAsked } from '@tade/protocol/pages'
import type { PeekAsk, PeekNow } from '@tade/protocol/peek'
import {
  type PickAsk,
  type PlacePeople,
  type PlaceReport,
  type PlaceSession,
  type PlaceShare,
  type ReadAsk,
  type Readed,
  SHELL_READS,
} from '@tade/protocol/place'
import type { PushAsk } from '@tade/protocol/push-tokens'
import type {
  Asker,
  BackendCapabilities,
  Device,
  DeviceLine,
  Ended,
  Following,
  LinkBackend,
  NodeSession,
  Refusal,
  TerminalSide,
} from '@tade/protocol/serve'
import { SHELL_VERB, type ShellLook, type ShellWhyName } from '@tade/protocol/shells'
import type { ProjectStanding } from '@tade/protocol/standing'
import { SERVER_KEEPS, type ServerActs } from './acting.ts'
import {
  CONVERSATION_TYPES,
  type Conversations,
  canonicalConversation,
  conversationOf,
  partsOf,
} from './conversations.ts'
import { type Glances, NOBODY_GLANCING } from './glances.ts'
import type { Hub } from './hub.ts'
import type { LentTools } from './lent-tools.ts'
import { type Looks, NOBODY_LOOKING, NOBODY_PEEKING } from './looks.ts'
import { NO_NODE, type Nodes } from './nodes.ts'
import { NOBODY_PUSHING, type Pushes } from './pushes.ts'
import type { BoxLanes, ServerShells } from './shells.ts'
import { NOBODY_THINKING, type Turns } from './turns.ts'

// Tade Server's end of `tade/1` (design §8.4, §8.5): the protocol's
// `LinkBackend` over the server's journal, its conversations, its acts and its
// lanes. Everything a stream carries is a line of the one journal, read by
// cursor through `Journal.follow` — subscribe first, then the backlog, then
// deduplicated by seq — so a stream has no gap and no repeat whatever is
// written while it catches up.
//
// **The epoch is the home's** (`server.json`): it survives a restart and
// changes only when the journal's history is lost (`bumpEpoch`), so a device
// that comes back resumes rather than starting over (the pairing spike's
// §2.3 #3).
//
// **Who sees what** (§8.5): a user's orchestrator conversation is theirs
// alone; a task's agent conversation and its thread are everybody's who can
// see its project, which in personal mode is the one user. Whether they can is
// asked of `people.yaml` at every line (`sees`, `mayRead`), never once at the
// subscribe, so a grant taken away stops a stream already open.

/** Where the devices are told, one line each: linked, revoked. */
export const devicesPath = (home: string) => join(home, 'devices.jsonl')

/** A lane's terminal, as whatever runs lanes on the server hands one over. */
export interface Lanes {
  open(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string>
  /**
   * Every box and its lanes, as a node lists them (`Nodes.boxLanes`): what a
   * device's `shells` read lists. Absent, a test's lanes list none.
   */
  boxes?(): Promise<readonly BoxLanes[] | string>
}

/** Where a device's words were said, as a conversation marks them. */
export const SURFACE_OF: Record<Asker['kind'], string> = {
  local: 'local',
  browser: 'desk',
  phone: 'phone',
  node: 'node',
  desktop: 'desktop',
}

/** Why there are no terminals, where the server takes no nodes and nothing else runs lanes. */
export const NO_LANES = 'this server takes no nodes, and nothing else here runs lanes'

/**
 * Why a phone, a browser or an app is sent no lane's raw bytes: every device on
 * a server is remote, so it is shown its agents' screens as cleaned rows
 * (`shells`); only a person's own Tade window linked here (`local`) is.
 */
export const NOT_TERMINAL_HERE =
  'a Tade Server sends a lane’s raw bytes only to your own Tade window linked to it: here its terminals are cleaned rows (shells)'

/**
 * Why a server lists no orchestrators to choose between, and refuses a
 * company's conversation (`orchestrator:u_1~acme`): each person here has one
 * orchestrator, and no company keeps one of its own. A laptop with
 * `orchestrator.per_company` on does.
 */
export const NO_COMPANY_TALKS =
  'a Tade Server gives each person one orchestrator: no company has one of its own here'

/** The project a task is in: what comes before its first `/`. */
const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

interface Reading {
  where: Where
  keep: (event: TadeEvent) => boolean
}

/**
 * What a stream is, as a read of the journal: an index range, and what the
 * index cannot ask — a line about a task kept only while `sees` its project.
 */
export function readingOf(
  stream: StreamOf,
  user: string,
  sees: (project: string) => boolean = () => true,
): Reading | string {
  const seen = (event: TadeEvent) => event.task === null || sees(projectOf(event.task))
  switch (stream.kind) {
    case 'tasks':
      return { where: {}, keep: (event) => event.task !== null && seen(event) }
    case 'task':
      if (!sees(projectOf(stream.task))) return `${stream.task} is in a project you are not granted`
      return { where: { task: stream.task }, keep: seen }
    case 'usage':
      return { where: { types: ['usage'] }, keep: seen }
    case 'nodes':
      // What happened to the nodes: lost, back, drained. Where a task's box went is its own stream's.
      return { where: { types: ['node_lost', 'node_back', 'node_drained'] }, keep: () => true }
    case 'conversations':
      return {
        where: { types: CONVERSATION_TYPES },
        keep: (event) => {
          const conversation = conversationOf(event)
          if (conversation === null) return false
          const parts = partsOf(conversation)
          if (parts.kind === 'orchestrator') return parts.user === user
          // A thread that is no task's is its person's own Tade's: theirs alone.
          if (parts.kind === 'keyed') return event.for === user
          return sees(projectOf(parts.task))
        },
      }
    case 'conversation': {
      const conversation: ConversationId = canonicalConversation(stream.conversation)
      const parts = partsOf(conversation)
      if (parts.kind === 'orchestrator') {
        if (parts.user !== user)
          return 'a conversation with somebody else’s orchestrator is theirs alone'
        if (parts.talk !== null) return NO_COMPANY_TALKS
        // Its turns too, as they begin and end (`TURN_TYPE`), and the tools it
        // reached for (`TOOL_TYPE`), which carry no message.
        return {
          where: { for: user, types: [...CONVERSATION_TYPES, TURN_TYPE, TOOL_TYPE] },
          keep: (event) =>
            conversationOf(event) === conversation ||
            ((event.type === TURN_TYPE || event.type === TOOL_TYPE) &&
              event.detail.conversation === conversation),
        }
      }
      if (parts.kind === 'keyed') {
        // Said by the person or their Tade, in the person's own thread (`ThreadWords`).
        return {
          where: { for: user, types: CONVERSATION_TYPES },
          keep: (event) => conversationOf(event) === conversation,
        }
      }
      if (!sees(projectOf(parts.task))) return `${parts.task} is in a project you are not granted`
      return {
        where: { task: parts.task, types: CONVERSATION_TYPES },
        keep: (event) => conversationOf(event) === conversation && sees(projectOf(parts.task)),
      }
    }
  }
}

/** A journal line as a stream carries it: the words a person said are the message's, not the detail's. */
export function itemOf(event: TadeEvent, message: Item['message'], now?: Item['now']): Item {
  const { text: _text, digest: _digest, ...detail } = event.detail
  return {
    seq: event.seq,
    ts: event.ts,
    type: event.type,
    urgency: event.urgency,
    actor: event.actor ?? null,
    for: event.for ?? null,
    task: event.task,
    detail: event.type === 'said' ? detail : event.detail,
    ...(message === undefined ? {} : { message }),
    ...(now === undefined ? {} : { now }),
  }
}

export interface ServerBackendOptions {
  home: string
  epoch: () => string
  follow: (opts: {
    after: number
    where: Where
    deliver: (event: TadeEvent) => Promise<void>
    caught: (cursor: number) => void
  }) => { close(): void }
  /**
   * The newest lines after a cursor, and before another where one is given,
   * that a read matches, newest first, at most `limit`: where a bounded
   * backlog begins (`backlogFrom`), and a conversation read back (`pageBack`).
   */
  newest: (opts: {
    after: number
    before?: number
    where: Where
    limit: number
  }) => Promise<readonly TadeEvent[]>
  conversations: Conversations
  acts: ServerActs
  /**
   * A laptop's own Share sheet: its share handed to a person here as its
   * desk hands one (`ShareDoor.placePicks`). Absent, no place is told the people.
   */
  picks?: (place: { device: string; user: string }, ask: PickAsk) => Promise<PlacePeople>
  /** Whether `user` may see `project` now (`mayRead` over `people.yaml`); every project where not given. */
  sees?: (user: string, project: string) => boolean
  /** What runs lanes, where it is not the server's nodes: a test's. */
  lanes?: Lanes
  /** The devices a person linked here, as the server's own list has them (`devices` read). */
  devicesOf?: (user: string) => readonly Device[]
  /** The devices with a socket open now (`LinkServer.connected`), for whether each is live. */
  connected?: () => readonly string[]
  /** The nodes that dial in, which run agents in boxes and keep their lanes (`nodes.ts`). */
  nodes?: Nodes
  /** Its agents' lanes as cleaned rows, drawn here (`shells.ts`); absent, `shells` is false with why. */
  shells?: ServerShells
  /** Each user's orchestrator's turns, as their Tade tells them (`turns.ts`). */
  turns?: Turns
  /** Each user's projects' queued work, schedules and checks — and checkouts and notes — as their Tade reads them (`looks.ts`). */
  looks?: Looks
  /** What waits on each user and how their queues stand, as their Tade reads it (`glances.ts`). */
  glances?: Glances
  /** Where each user's phones are pushed, as their Tade keeps it (`pushes.ts`). */
  pushes?: Pushes
  /** The local Tades linked here that offer themselves as places on their owner's rail (`hub.ts`). */
  hub?: Hub
  /** What every machine this user may see is labelled with (`Server.machinesFor`). */
  machines?: (user: string) => Promise<readonly MachineSaid[] | string>
  /** What each person's own Tade here lends their linked machines of the MCP servers it holds (`lent-tools.ts`). */
  lent?: LentTools
  noted?: LinkBackend['noted']
  /**
   * Hold a batch of a node's journal (`Server.take`): what a node gives over
   * `tade/1`, as the local socket hands one in for a node on this machine.
   */
  take?: (given: Given) => Promise<Taken>
}

export class ServerBackend implements LinkBackend {
  readonly name = 'server'
  private readonly opts: ServerBackendOptions

  constructor(opts: ServerBackendOptions) {
    this.opts = opts
    if (opts.noted) this.noted = opts.noted
  }

  /**
   * Declared as things are when a device is welcomed: terminals are offered
   * while something runs lanes — a node linked now — and why not otherwise.
   */
  get capabilities(): BackendCapabilities {
    const nodes = this.opts.nodes
    const terminal = this.opts.lanes !== undefined || (nodes?.linked.length ?? 0) > 0
    return {
      says: true,
      acts: true,
      terminal,
      node: nodes !== undefined,
      turns: this.opts.turns !== undefined,
      // Its orchestrators' tool lines say what each answered, in one cleaned line (`Conversations.tool`).
      toolPreview: true,
      looks: this.opts.looks !== undefined,
      glances: this.opts.glances !== undefined,
      // The rail, the plan limits and today's spend ride on the glance its person's Tade says.
      places: this.opts.glances !== undefined,
      limits: this.opts.glances !== undefined,
      spend: this.opts.glances !== undefined,
      // And which machine each task is on — its laptops' tasks too, off their reports — and each task's check rows.
      machine: this.opts.glances !== undefined,
      checkRows: this.opts.glances !== undefined,
      // And the Inbox's own words for each row's item, off the same glance.
      inboxSays: this.opts.glances !== undefined,
      // And what its person's orchestrator left running, off the same glance.
      jobs: this.opts.glances !== undefined,
      // And each job's last line, and those that ended lately.
      jobsDetail: this.opts.glances !== undefined,
      // And what each option of an open question changes, off the same glance.
      asksSets: this.opts.glances !== undefined,
      // And what its person's strip says along the bottom, off the same glance.
      foot: this.opts.glances !== undefined,
      // And the tokens each model took today, off the same glance.
      models: this.opts.glances !== undefined,
      // And each agent row's figures and the queue's tree, off the same glance.
      figures: this.opts.glances !== undefined,
      // And what each task's work would collide with, off the same glance.
      conflicts: this.opts.glances !== undefined,
      // And what each queued piece's page says before it starts, off the same glance.
      queuedPages: this.opts.glances !== undefined,
      // And what was said when each task finished, off the same glance.
      finishSaid: this.opts.glances !== undefined,
      // And who started each, off the same glance.
      origin: this.opts.glances !== undefined,
      // And when each was made, off the same glance.
      createdAt: this.opts.glances !== undefined,
      waitingParts: this.opts.glances !== undefined,
      // And what each started one had waited on, off the same glance.
      taskWaits: this.opts.glances !== undefined,
      // Its agents' lanes as cleaned rows to any device (`shells.ts`), drawn here off their nodes' bytes.
      shells: this.opts.shells !== undefined,
      // No company has an orchestrator of its own here: each person has one.
      talks: false,
      pushes: this.opts.pushes !== undefined,
      // And a notice down the socket of a device that posts its own (the Mac
      // app): decided by its person's Tade on its beat, where pushes are, and
      // handed to `LinkServer.notify` (`server-tade.ts`'s `postsThere`).
      notices: this.opts.pushes !== undefined,
      peeks: this.opts.looks !== undefined,
      machines: this.opts.machines !== undefined,
      tools: this.opts.lent !== undefined,
      hub: this.opts.hub !== undefined,
      // Words go down to a laptop on the person's rail wherever the rail is.
      tells: this.opts.hub !== undefined,
      // And a look at a laptop's agent goes down wherever the rail is.
      views: this.opts.hub !== undefined,
      // And a read of a laptop's own halves, its agents' work, wherever the rail is.
      reads: this.opts.hub !== undefined,
      // And a laptop's shares are kept, and a reader's read of one goes down, wherever the rail is.
      shares: this.opts.hub !== undefined,
      // And its person hands one to somebody here from it, where shares are handed to people.
      picks: this.opts.hub !== undefined && this.opts.picks !== undefined,
      // And of the server's own agents' work, which its own Tade answers.
      work: true,
      // And the documents its agents wrote, which its own Tade answers too, in projects the person may read.
      documents: true,
      // And the files beside them that nobody handed over, marked (`DocumentSaid.loose`).
      looseDocuments: true,
      // And the pictures too, with each one's small preview, as its own Tade's gallery draws them.
      documentGallery: true,
      // And a film's and a PDF's own bytes, a part at a time.
      documentFiles: true,
      // And what each was when it was handed over before.
      documentVersions: true,
      // And everything a document's task handed over, and what each waiting row is about.
      handedOver: true,
      // A to-do list belongs to one machine, never this server's shared journal. A linked
      // laptop answers its own through the relay above; the server's own place says none.
      todos: false,
      todoParts: false,
      todoWork: false,
      todoKept: false,
      todoLeftOut: false,
      // What is said in a person's thread is on the thread's own stream here, never their orchestrator's.
      inThread: false,
      // And a conversation opened on its newest lines, and what came before them a page at a time.
      earlier: true,
      // And a task's newest commits, which its own Tade reads, in projects the person may read.
      commits: true,
      // And one file's diff in a task's work as hunks, read in its box, in projects the person may read.
      hunks: true,
      // And the TUI's colours on what those reads send, as its person's own Tade colours them (`spans`).
      spans: true,
      // And the few settings a device draws, as its person's own Tade holds them (`settings.ts`).
      settings: true,
      // And the threads, as its person's own Tade folds them (`threads.ts`): read and pressed there.
      threads: true,
      // And a channel as its messages, who may be asked there and who answers, by that same Tade.
      channelStream: true,
      // And how the work asked for in a thread goes, as that same Tade works it out.
      threadUpdates: true,
      // And what is new across its channels, and answers to it, by that same Tade.
      catchUp: true,
      // And what a project's work has come to and usage over a window, its person's own Tade's
      // reads of its own (`readsHere`'s tree and usage halves): reviews, checks, logs and
      // findings in projects the person may read; usage across what that Tade runs.
      trees: true,
      usage: true,
      // And the rest its Away's routes answer a page (`page-reads.ts`): the settings groups and
      // plain pages, notes, the slash list, a call's whole answer, the conversation found and
      // paged, what agents said, the extensions' sections and a document's comments — each read
      // by the person's own Tade; and their devices, which the server lists itself.
      plainPages: true,
      notes: true,
      skills: true,
      answers: true,
      chatFind: true,
      saidFind: true,
      lists: true,
      docComments: true,
      // A background job's command and output are one machine's, as its to-do list is.
      jobOpen: false,
      // Any document's own bytes, in a project the person may read, by their own Tade.
      documentDownloads: true,
      // A share is kept by the laptop that made it, and a server's links open at its own address.
      documentShares: false,
      linkAddress: false,
      // What a gate is doing on a task, read by the person's own Tade in a project they may read.
      gateLooks: true,
      devices: this.opts.devicesOf !== undefined,
      // A share is kept by the laptop that made it, and a server opens no project from a device.
      roots: false,
      // And a nudge when what a glance shows has moved, on its person's Tade's beat (`changed`).
      changed: this.opts.glances !== undefined,
      why: {
        talks: NO_COMPANY_TALKS,
        todos: 'a Tade Server’s people share one journal, so each machine keeps its own to-do list',
        jobOpen:
          'a Tade Server’s people share one journal, so a background job opens only on its own machine',
        documentShares: SERVER_KEEPS['document share'],
        shareEdits: SERVER_KEEPS['document share'],
        linkAddress: SERVER_KEEPS['link address'],
        inThread: 'a Tade Server keeps what was asked in a thread in the thread itself',
        roots: 'a Tade Server opens no project from a device: its owner adds one on its desk',
        ...(this.opts.devicesOf ? {} : { devices: 'this server lists no devices to a device' }),
        ...(this.opts.shells ? {} : { shells: 'this server shows its terminals to no device' }),
        ...(terminal ? {} : { terminal: nodes ? NO_NODE : NO_LANES }),
      },
      // No node yet is a wait, which a device decides by the code and not the words.
      ...(!terminal && nodes ? { codes: { terminal: 'no_node' as const } } : {}),
    }
  }

  node(asker: Asker, session: NodeSession): () => void {
    if (!this.opts.nodes) return () => {}
    return this.opts.nodes.join(asker, session)
  }

  /** A local Tade that offered itself: a place on its owner's rail while its socket is open (`Hub.join`). */
  place(place: { device: string; name: string; user: string }, session: PlaceSession): () => void {
    if (!this.opts.hub) return () => {}
    return this.opts.hub.join(place, session)
  }

  /** What every machine this user may see is labelled with: the server, its nodes, their own laptops. */
  async machines(asker: Asker): Promise<readonly MachineSaid[] | string> {
    if (!this.opts.machines) return 'this server says nothing of its machines'
    return this.opts.machines(asker.user)
  }

  /** The MCP servers this person's Tade here lends their machine now, or why none (`LentTools`). */
  async lentTools(asker: Asker): Promise<readonly LentTool[] | string> {
    if (!this.opts.lent) return 'this server lends no tools'
    return this.opts.lent.toolsFor(asker.user)
  }

  /** One call of a lent tool, by this person's own Tade here, asked again whether it lends. */
  async useLent(asker: Asker, use: LentUse, signal: AbortSignal): Promise<LentUsed> {
    if (!this.opts.lent) return { ok: false, text: 'this server lends no tools' }
    return this.opts.lent.use(asker.user, asker.device, use, signal)
  }

  /** What such a Tade said of itself, kept as its tile (`Hub.reported`). */
  placeReported(place: { device: string; name: string; user: string }, report: PlaceReport): void {
    this.opts.hub?.reported(place, report)
  }

  /** What such a Tade shares now, whole, kept here and held to the server's rules (`Hub.sharesPut`). */
  placeShares(
    place: { device: string; name: string; user: string },
    shares: readonly PlaceShare[],
  ): void {
    this.opts.hub?.sharesPut(place, shares)
  }

  /** The people one of such a Tade's shares may be handed to, or one of them picked, as its desk picks. */
  async placePicks(
    place: { device: string; name: string; user: string },
    ask: PickAsk,
  ): Promise<PlacePeople> {
    if (!this.opts.picks) throw new Error('this server hands no machine’s shares to its people')
    return this.opts.picks(place, ask)
  }

  noted?: LinkBackend['noted']

  /**
   * A node's journal, given over `tade/1`: held as its feed, and answered with
   * where the copy ends. `Peer` has already said the batch is this node's own.
   */
  async take(_node: { device: string; name: string }, batch: FeedBatch): Promise<FeedTaken> {
    if (!this.opts.take) return { refused: 'this server holds no node’s journal', want: null }
    const taken = await this.opts.take(batch)
    if ('took' in taken) return { took: taken.took, held: { seq: taken.held.seq, h: taken.held.h } }
    return {
      refused: taken.refused.slice(0, 300) || 'the batch was not taken',
      want: taken.want ? { seq: taken.want.seq, h: taken.want.h } : null,
    }
  }

  /** A tool a node's agent called, answered by whoever answers its agents' tools (`Nodes.call`). */
  async call(
    node: { device: string; name: string },
    call: ToolCall,
    signal?: AbortSignal,
  ): Promise<Called> {
    if (!this.opts.nodes) return { ok: false, text: 'this server runs no tools for nodes’ agents' }
    return this.opts.nodes.call(node.device, call, signal)
  }

  /** A node's word on one of its lanes' agents, kept as the last one (`Nodes.told`). */
  doing(node: { device: string; name: string }, lane: string, now: LaneDoing | null): void {
    this.opts.nodes?.told(node.device, lane, now)
  }

  /** What a node is and how full it is, as it reported it (`Nodes.reported`). */
  reported(node: { device: string; name: string }, report: NodeReport): void {
    void this.opts.nodes?.reported(node.device, node.name, report)
  }

  epoch(): string {
    return this.opts.epoch()
  }

  async devices(): Promise<DeviceLine[]> {
    const text = await readFile(devicesPath(this.opts.home), 'utf8').catch(
      (cause: NodeJS.ErrnoException) => {
        if (cause.code === 'ENOENT') return ''
        throw cause
      },
    )
    const lines: DeviceLine[] = []
    for (const one of text.split('\n')) {
      if (one.trim() === '') continue
      try {
        lines.push(JSON.parse(one) as DeviceLine)
      } catch {
        // A torn last line after a crash: the device it began is not linked, and polls again.
      }
    }
    return lines
  }

  /** Told before anybody is answered: on the disk, synced. */
  async tellDevice(line: DeviceLine): Promise<void> {
    const path = devicesPath(this.opts.home)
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
    const following = (from: number, opened?: Opened) =>
      this.opts.follow({
        after: from,
        where: reading.where,
        deliver: async (event) => {
          if (reading.keep(event)) deliver(await this.told(asker, event))
        },
        caught: (seq) => caught(seq, opened),
      })
    // Noted here, and the device told rather than left waiting for a `caught` that never comes.
    const failed = (cause: unknown) => {
      const why = `the journal could not be read: ${String(cause).slice(0, 160)}`
      this.noted?.({ type: 'refused', device: asker.device, why })
      refused?.(why)
    }
    if (newest !== undefined)
      return followOpened(after, newest, this.back(reading), following, cut, failed)
    const most = backlogMost(stream)
    if (most === null) return following(after)
    // A `tasks` or `usage` stream from null is the whole journal's: it begins at the newest `most`.
    const start = backlogFrom(after, most, async (limit) =>
      (await this.opts.newest({ after, where: reading.where, limit })).map((event) => {
        const kept = reading.keep(event)
        return { seq: event.seq, kept, bytes: kept ? travelling(event) : 0 }
      }),
    )
    return followingFrom(
      start,
      (from) => {
        if (from > after && after > 0) cut()
        return following(from)
      },
      failed,
    )
  }

  private readingFor(asker: Asker, stream: StreamOf): Reading | string {
    const sees = this.opts.sees
    return readingOf(stream, asker.user, sees ? (project) => sees(asker.user, project) : undefined)
  }

  /** A line as it is sent: its words, and where its task stands now, so the device has a `was` to act with. */
  private async told(asker: Asker, event: TadeEvent): Promise<Item> {
    const message = await this.opts.conversations.messageOf(event)
    return itemOf(event, message, this.opts.acts.nowOf(asker.user, event.task))
  }

  /** A conversation's lines read back through the index, newest first (`ReadBack`). */
  private back(reading: Reading) {
    return async (range: { after: number; before?: number; limit: number }) =>
      (await this.opts.newest({ ...range, where: reading.where })).map((event) => {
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
      for (const { event } of lines) items.push(await this.told(asker, event))
      return { items, earlier }
    } catch (cause) {
      const why = `the journal could not be read: ${String(cause).slice(0, 160)}`
      this.noted?.({ type: 'refused', device: asker.device, why })
      return why
    }
  }

  say(
    asker: Asker,
    conversation: ConversationId,
    text: string,
    key: string,
    _files?: readonly string[],
    /** Whom a picker chose to answer it, by id: that Tade checks each again. */
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string> {
    // A thread by its key — a topic, a channel's run, a task's filed in a channel — is
    // its person's Tade's to keep, as its window's Threads place takes it (`ThreadTalk`);
    // `thread:<task>`, as a Server has always said it, is the server's.
    const thread = conversation.startsWith('thread:') ? conversation.slice('thread:'.length) : null
    if (thread !== null && threadKind(thread) !== null)
      return this.opts.acts.threadSay(asker, thread, text, key, to)
    if (orchestratorOf(conversation)?.talk != null) return Promise.resolve(NO_COMPANY_TALKS)
    return this.opts.conversations.say(conversation, text, {
      user: asker.user,
      surface: SURFACE_OF[asker.kind],
      key,
      device: asker.device,
    })
  }

  /** A device's stop for its person's orchestrator's turn begun at `turn`: null where it stopped. */
  async interrupt(
    asker: Asker,
    conversation: ConversationId,
    turn: number,
  ): Promise<string | null> {
    if (orchestratorOf(conversation)?.talk != null) return NO_COMPANY_TALKS
    if (!this.opts.turns) return NOBODY_THINKING
    return this.opts.turns.interrupt(asker.user, conversation, turn)
  }

  async look(asker: Asker, project: string): Promise<ProjectStanding | string> {
    if (!this.opts.looks) return NOBODY_LOOKING
    return this.opts.looks.look(asker.user, project)
  }

  async peek(asker: Asker, ask: PeekAsk): Promise<PeekNow | string> {
    if (!this.opts.looks) return NOBODY_PEEKING
    return this.opts.looks.peek(asker.user, ask)
  }

  async glance(asker: Asker): Promise<Glance | string> {
    if (!this.opts.glances) return NOBODY_GLANCING
    return this.opts.glances.glance(asker.user)
  }

  async push(asker: Asker, ask: PushAsk): Promise<Outcome | string> {
    if (!this.opts.pushes) return NOBODY_PUSHING
    return this.opts.pushes.ask(asker.user, asker.device, ask)
  }

  act(asker: Asker, verb: string, body: unknown) {
    // An act on one of its agents' lanes: the server's own shells, never a held Tade's.
    if (verb === SHELL_VERB) {
      if (!this.opts.shells)
        return Promise.resolve({
          outcome: null,
          again: false,
          refused: 'this server shows its terminals to no device',
        })
      return this.opts.shells.act(asker, body)
    }
    // The protocol supplies the asker from the authenticated socket, never from the frame.
    return this.opts.acts.act({ ...asker, paired: true }, verb, body)
  }

  /** The person's words for a laptop on their rail, relayed down as theirs (`ServerActs.tellThere`). */
  tell(asker: Asker, place: string, text: string, key: string) {
    return this.opts.acts.tellThere(asker, place, text, key)
  }

  /** A look at one agent of a laptop on the person's own rail, relayed down (`ServerActs.viewThere`). */
  view(asker: Asker, place: string, task: string, seen: string | null) {
    return this.opts.acts.viewThere(asker, place, task, seen)
  }

  /** A read of a laptop's own halves on the person's own rail, relayed down (`ServerActs.readThere`). */
  read(asker: Asker, place: string, ask: ReadAsk) {
    // The person's devices are the server's own to list, whether or not their Tade runs here.
    if (place === 'here' && ask.name === 'devices')
      return Promise.resolve(this.devicesSaid(asker, ask))
    // Its agents' lanes, drawn here (`shells.ts`): never a held Tade's to answer.
    if (place === 'here' && SHELL_READS.includes(ask.name)) {
      if (!this.opts.shells)
        return Promise.resolve({
          body: null,
          refused: 'this server shows its terminals to no device',
        })
      return this.opts.shells.read(asker, ask)
    }
    return this.opts.acts.readThere(asker, place, ask)
  }

  /**
   * The person's devices linked here (`devices` read), as the server's own list has them: a name,
   * its kind in words and when it linked, never a key — and nobody else's, and never a node.
   * Revoking one is the desk's, so none is offered.
   */
  private devicesSaid(asker: Asker, ask: ReadAsk): Readed {
    if (!hereAsked(ask)) return { body: null, refused: 'that read was not one this server answers' }
    const live = new Set(this.opts.connected?.() ?? [])
    const mine = (this.opts.devicesOf?.(asker.user) ?? []).filter(
      (one) => one.kind !== 'node' && one.revoked !== true,
    )
    const said: DevicesSaid = {
      devices: mine.slice(0, DEVICES_READ_MOST).map((one) => ({
        id: one.id.slice(0, 64),
        label: one.label.slice(0, 200),
        from: `a ${one.kind} linked here`,
        pairedAt: one.linked.slice(0, 40),
        live: live.has(one.id),
        you: one.id === asker.device,
        readsOnly: null,
      })),
      more: Math.max(0, mine.length - DEVICES_READ_MOST),
      why: null,
    }
    return { body: JSON.stringify(DevicesSaid.parse(said)), refused: null }
  }

  /**
   * Whether this socket is sent a lane's raw bytes: only a person's own Tade
   * window linked here (`local`), which draws it as its own lane. A phone, a
   * browser or an app — remote, wherever it is — is shown cleaned rows instead.
   */
  terminalFor(asker: Asker): true | string {
    const caps = this.capabilities
    if (!caps.terminal) return caps.why.terminal ?? NO_LANES
    return asker.kind === 'local' ? true : NOT_TERMINAL_HERE
  }

  /** One of its agents' lanes followed as cleaned rows (`shells.ts`). */
  followShell(
    asker: Asker,
    shell: { id: string; since: number; from: string | null },
    look: (look: ShellLook) => Promise<void>,
    over: (why: ShellWhyName) => void,
  ): Following | string {
    if (!this.opts.shells) return 'this server shows its terminals to no device'
    return this.opts.shells.follow(asker, shell, look, over)
  }

  async terminal(
    asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string | Refusal> {
    // The project's grant is asked at the open, as it is for every stream line:
    // a lane's name must never reach a node for somebody who may not see it.
    // Asked again here, as at the welcome: never raw bytes to a remote device.
    if (asker.kind !== 'local') return NOT_TERMINAL_HERE
    if (this.opts.sees && !this.opts.sees(asker.user, projectOf(lane)))
      return `${lane} is in a project you are not granted`
    if (!this.opts.lanes && this.opts.nodes?.linked.length === 0)
      return { why: NO_NODE, code: 'no_node' }
    const lanes = this.opts.lanes ?? this.opts.nodes
    if (!lanes) return NO_LANES
    return lanes.open(lane, mode, bytes, ended)
  }
}
