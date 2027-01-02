import { createHash, randomBytes } from 'node:crypto'
import {
  type AttachmentFile,
  attachmentOf,
  attachmentWanted,
  HANDED_ID,
  noAttachment,
} from './attachments.ts'
import { type Back, followOpened, pageBack, startOf, travelling } from './backlog.ts'
import { COMMITS_READ_MOST, type CommitsSaid } from './commits.ts'
import {
  DOCUMENT_CAPTIONS_PIECE,
  DOCUMENT_FILE_PIECE,
  DOCUMENT_READ_PIECE,
  DOCUMENT_TILE_PICTURES,
  DOCUMENT_TILE_WORDS,
  DOCUMENT_VERSIONS_PAGE,
  type DocumentCaptionsSaid,
  type DocumentFileSaid,
  type DocumentFilesSaid,
  type DocumentPieceSaid,
  type DocumentSaid,
  type DocumentSmallSaid,
  type DocumentsSaid,
  type DocumentTileSaid,
  type DocumentVersionSaid,
  type DocumentVersionsSaid,
} from './documents.ts'
import {
  backlogMost,
  type ConversationId,
  type InThread,
  type Item,
  type Opened,
  type Outcome,
  orchestratorOf,
  type StreamOf,
  TOOL_TYPE,
  TURN_TYPE,
  turnOf,
} from './frames.ts'
import type { Glance } from './glance.ts'
import { hunksFrom, noHunks } from './hunks.ts'
import type { LentTool, LentUse, LentUsed } from './lent.ts'
import type { MachineSaid } from './machines.ts'
import type { Called, FeedBatch, FeedTaken, LaneDoing, ToolCall } from './node.ts'
import { NOTICE_HAPPENINGS } from './notices.ts'
import {
  answerAsked,
  chatFindAsked,
  chatPageAsked,
  commentsAsked,
  DOCUMENT_DOWNLOAD_PIECE,
  type DocumentDownloadSaid,
  type DocumentShareRow,
  type DocumentShareSaid,
  documentDownloadAsked,
  documentShareAsked,
  linkAddressAsked,
  listsAsked,
  type MadeShare,
  notesAsked,
  type PlainSaid,
  plainAsked,
  ShareAct,
  type SharePeopleSaid,
  saidFindAsked,
  skillsAsked,
} from './pages.ts'
import type { PeekAsk, PeekNow } from './peek.ts'
import type {
  PickAsk,
  PlacePeople,
  PlaceReport,
  PlaceSession,
  PlaceShare,
  ReadAsk,
  Readed,
  Viewed,
} from './place.ts'
import {
  CATCH_UP_READS,
  CHANNEL_READS,
  READ_MOST,
  SHARE_VERB,
  THREAD_MODEL_READS,
  THREAD_READS,
} from './place.ts'
import type { PushAsk } from './push-tokens.ts'
import { ScriptedThreads } from './scripted-threads.ts'
import {
  type Asker,
  type DeviceLine,
  type Following,
  type LinkBackend,
  LinkServer,
  type NodeSession,
} from './serve.ts'
import { settingsAsked, settingsSaid } from './settings.ts'
import type { ProjectStanding } from './standing.ts'
import {
  fitTodosSaid,
  TODOS_READ_PAGE,
  type TodoSaid,
  type TodosSaid,
  type TodoWorkSaid,
} from './todos.ts'
import { treeAsked } from './trees.ts'
import { USAGE_BY, USAGE_WINDOWS, usageAsked } from './usage.ts'

// A `tade/1` backend held in memory, for tests: a journal that is a list, a
// handful of tasks with a revision each, one act (`park`), and one lane that
// echoes what is typed into it. It is what clients are held to in the client
// conformance suite, and it passes the server suite itself, which is how that
// suite is known to ask for nothing a server cannot do.
//
// Its state outlives the `LinkServer` in front of it, so a test can close one
// and open another on the same backend: a restart, with every device and every
// line kept and the epoch unchanged. `loseHistory` is the other case — a
// restore — which changes the epoch.

interface Follower {
  asker: Asker
  stream: StreamOf
  cursor: number
  deliver: (item: Item) => void
  live: boolean
}

/** Why a company's conversation it does not keep is refused. */
export const NO_SUCH_TALK = 'there is no such orchestrator here'

/** The one lane the scripted backend has. */
export const SCRIPTED_LANE = 'demo/echo/agent'

/** A picture's type by its name's ending, or null for a file that is no picture a device draws. */
function pictureType(name: string): string | null {
  const ending = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase()
  return ending === 'png'
    ? 'image/png'
    : ending === 'jpg' || ending === 'jpeg'
      ? 'image/jpeg'
      : ending === 'gif'
        ? 'image/gif'
        : ending === 'webp'
          ? 'image/webp'
          : null
}

export class ScriptedBackend implements LinkBackend {
  readonly name = 'scripted'
  readonly capabilities = {
    says: true,
    acts: true,
    terminal: true,
    node: true,
    turns: true,
    looks: true,
    queuePresses: true,
    glances: true,
    peeks: true,
    pushes: true,
    notices: true,
    machines: true,
    tools: true,
    hub: true,
    tells: true,
    views: true,
    reads: true,
    shares: true,
    picks: true,
    documents: true,
    looseDocuments: true,
    documentGallery: true,
    documentFiles: true,
    documentVersions: true,
    handedOver: true,
    todos: true,
    machine: true,
    checkRows: true,
    inboxSays: true,
    jobs: true,
    jobsDetail: true,
    asksSets: true,
    foot: true,
    talks: true,
    models: true,
    figures: true,
    conflicts: true,
    queuedPages: true,
    finishSaid: true,
    origin: true,
    createdAt: true,
    waitingParts: true,
    taskWaits: true,
    inThread: true,
    earlier: true,
    todoParts: true,
    todoWork: true,
    todoKept: true,
    todoLeftOut: true,
    attachments: true,
    hands: true,
    steerFiles: true,
    threadModels: true,
    threadOwners: true,
    channelStream: true,
    threadUpdates: true,
    catchUp: true,
    toolPreview: true,
    hunks: true,
    settings: true,
    threads: true,
    documentShares: true,
    shareEdits: true,
    documentDownloads: true,
    linkAddress: true,
    why: {
      cards: 'a scripted Tade keeps no accounts or projects of its own',
      linkEdits: 'a scripted Tade keeps no links of its own to change',
      threadCommands: 'a scripted Tade keeps a thread’s commands as words',
      groupPages: 'a scripted Tade keeps no groups of its own',
      menus: 'a scripted Tade builds no agent’s menu of its own',
      trees: 'a scripted Tade keeps no reviews, checks or findings of its own',
      usage: 'a scripted Tade folds no usage of its own',
      inbox: 'a scripted Tade folds no Inbox of its own',
      sides: 'a scripted Tade keeps no checkout of its own to open',
      plainPages: 'a scripted Tade keeps no settings groups or plain pages of its own',
      notes: 'a scripted Tade keeps no notes of its own',
      skills: 'a scripted Tade lists no skills of its own',
      answers: 'a scripted Tade keeps no orchestrator record to read an answer from',
      chatFind: 'a scripted Tade keeps no orchestrator record to search',
      saidFind: 'a scripted Tade keeps no index of what agents said',
      lists: 'a scripted Tade runs no extensions',
      devices: 'a scripted Tade lists no devices to a device',
      roots: 'a scripted Tade opens no project from a device',
      docComments: 'a scripted Tade keeps no comments on documents',
      jobOpen: 'a scripted Tade runs no background jobs of its own to open',
      gateLooks: 'a scripted Tade runs no gate to check finished work',
      changed: 'a scripted Tade says nothing when a glance moves: glance again',
    },
  }
  /** The documents its own Tade holds, as a test sets them: what `documents` and `document piece` read. */
  readonly documents = new Map<string, HeldDocument>()
  /** The to-do rows its own Tade holds, as a test sets them: what `todos` reads. */
  readonly todos: TodoSaid[] = []
  /** How many closed-project rows a capable read says it left out, as a test sets it. */
  todoLeftOut = 0
  /** Where each project stands past its tasks, as a test sets it: what `look` answers. */
  readonly standings = new Map<string, ProjectStanding>()
  /** What waits on the person, as a test sets it: what `glance` answers. Null is a Tade not running. */
  glanced: Glance | null = null
  /** What the server says of its own machine and its nodes, as a test sets it: `machines` adds each place's own. */
  readonly ownMachines: MachineSaid[] = [
    { name: 'scripted', kind: 'server', labels: ['os-linux', 'arch-x64'], live: true, asOf: null },
  ]
  /** What it lends a linked Tade, as a test sets it; null is lending none, said in words. */
  lent: LentTool[] | null = [
    {
      name: 'mcp_linear_search',
      server: 'linear',
      description: 'Search issues (from the MCP server linear, which nobody here wrote)',
      parameters: { type: 'object', properties: { words: { type: 'string' } } },
    },
  ]
  /** Each lent call it was asked, with whose device asked. */
  readonly used: { device: string; use: LentUse }[] = []
  /** What each project's checkout and notes hold, as a test sets it: what `peek` answers, about whichever agent it asked. */
  readonly peeked = new Map<string, PeekNow>()
  /** Each phone's push tokens, by device and what they are for: what `push` keeps, and a revoke drops. */
  readonly pushTokens = new Map<string, Map<string, string>>()
  /** The nodes linked in now, by device: what a test asks of each. */
  readonly nodes = new Map<string, NodeSession>()
  /** The local Tades linked in as places now, by device: what a test relays an act down. */
  readonly places = new Map<string, PlaceSession>()
  /** Whose each place is, by device: only its own user's words reach it. */
  private readonly placeUsers = new Map<string, string>()
  /** What each place reported of itself last, by device, past its link. */
  readonly placeReports = new Map<string, PlaceReport>()
  /** What each place shares, as it last put the whole list up, by device, past its link. */
  readonly placeShareLists = new Map<string, readonly PlaceShare[]>()
  /** The people using the server, as a test sets them: who a place's share may be handed to. */
  readonly people: { id: string; name: string }[] = []
  /** Each share a place handed to a person (`pick`), by device, share and person. */
  readonly picked: { device: string; share: string; to: string; until: string }[] = []
  /** Where set, every `pick` is refused in these words, as a server that cannot say would. */
  refusesPicks: string | null = null
  private epochId = randomBytes(6).toString('hex')
  private readonly lines: Item[] = []
  private readonly deviceLines: DeviceLine[] = []
  private readonly followers = new Set<Follower>()
  private readonly saids = new Map<string, { seq: number; text: string }>()
  private readonly acted = new Map<string, Outcome>()
  readonly tasks = new Map<string, { parked: boolean; rev: number }>()
  /** Each node's journal as given, by its name: the lines held, and the chain after the last. */
  readonly feeds = new Map<string, { seq: number; h: string; lines: string[] }>()
  /** What was typed into the lane, for a test to read. */
  typed = ''
  /**
   * Whether what is said to an orchestrator begins a turn that goes on until
   * it is stopped (`interrupt`), rather than one that answers and ends: a
   * test's orchestrator thinking.
   */
  thinking = false
  /**
   * The companies' orchestrators it keeps beside its own, by id: what a
   * company's conversation (`orchestrator:u_1~acme`) may name. A test lists
   * them on a glance (`Glance.talks`) as it sets `glanced`.
   */
  talks: string[] = ['acme']
  /**
   * The background jobs its orchestrator left running, as a test sets them:
   * what `quit` stops, by id. A test puts them on a glance (`Glance.jobs`) too.
   */
  readonly jobs = new Map<string, { what: string; kind: 'command' | 'helper'; at: string }>()
  /** Each orchestrator conversation's turn in flight, by the `seq` of the line that began it. */
  private readonly turns = new Map<string, number>()
  /** What each node last told of each of its lanes' agents, by lane (`doing`). */
  readonly doings = new Map<string, LaneDoing | null>()
  /** How a tool a node's agent calls is answered: by its name and words, unless a test says. */
  answerCalls: (call: ToolCall, signal?: AbortSignal) => Promise<string> = async (call) =>
    `${call.tool} said ${String(call.input.words)}`

  constructor() {
    for (const task of ['demo/one', 'demo/two']) {
      this.tasks.set(task, { parked: false, rev: 1 })
      this.write({ type: 'task_created', task, detail: { rev: 'r1' } })
    }
  }

  epoch(): string {
    return this.epochId
  }

  get seq(): number {
    return this.lines.at(-1)?.seq ?? 0
  }

  async devices(): Promise<DeviceLine[]> {
    return [...this.deviceLines]
  }

  async tellDevice(line: DeviceLine): Promise<void> {
    this.deviceLines.push(line)
    // A revoked phone is pushed nothing: its tokens and its choice go with it.
    if (line.kind === 'revoked') {
      this.pushTokens.delete(line.device)
      this.happenings.delete(line.device)
    }
  }

  /** Which transitions each device chose to be told about (`happenings`), by device: absent is every one. */
  readonly happenings = new Map<string, readonly string[]>()

  /** Where a phone's app is pushed, kept under the device that asked and nobody else. */
  async push(asker: Asker, ask: PushAsk): Promise<Outcome | string> {
    const held = this.pushTokens.get(asker.device) ?? new Map<string, string>()
    this.pushTokens.set(asker.device, held)
    if (ask.kind === 'forget') {
      const had = held.size > 0
      held.clear()
      this.happenings.delete(asker.device)
      return { did: had, rev: '', said: had ? 'will not be pushed' : 'was not being pushed' }
    }
    if (ask.kind === 'happenings') {
      const wants = NOTICE_HAPPENINGS.filter((what) => ask.wants.includes(what))
      const was = this.happenings.get(asker.device) ?? NOTICE_HAPPENINGS
      const again = was.length === wants.length && was.every((what, at) => what === wants[at])
      this.happenings.set(asker.device, wants)
      return { did: !again, rev: '', said: again ? 'is told as it was' : 'will be told those' }
    }
    const what =
      ask.kind === 'register'
        ? 'alert'
        : ask.kind === 'start'
          ? 'start'
          : `activity:${ask.task ?? ''}`
    if (ask.kind === 'ended') {
      const had = held.delete(what)
      return { did: had, rev: '', said: had ? 'that activity is let go' : 'no such activity' }
    }
    const again = held.get(what) === ask.token
    held.set(what, ask.token)
    return { did: !again, rev: '', said: again ? 'is pushed as it was' : 'will be pushed' }
  }

  /** Something happening on the server: a line on a task, as an agent's work would write. */
  happen(task = 'demo/two', urgency: Item['urgency'] = 'notable', words = ''): Item {
    const one = this.tasks.get(task)
    if (one) one.rev++
    const rev = `r${one?.rev ?? 0}`
    return this.write({
      type: 'task_named',
      task,
      urgency,
      detail: words === '' ? { rev } : { rev, words },
    })
  }

  /** The history was lost — a restore: a new epoch, and every cursor into the old one is stale. */
  loseHistory(): void {
    this.epochId = randomBytes(6).toString('hex')
  }

  private write(line: {
    type: string
    task?: string | null
    urgency?: Item['urgency']
    actor?: string | null
    for?: string | null
    detail?: Record<string, unknown>
    message?: Item['message']
  }): Item {
    const item: Item = {
      seq: this.seq + 1,
      ts: new Date().toISOString(),
      type: line.type,
      urgency: line.urgency ?? 'routine',
      actor: line.actor ?? 'system',
      for: line.for ?? 'u_1',
      task: line.task ?? null,
      detail: line.detail ?? {},
      ...(line.message ? { message: line.message } : {}),
    }
    this.lines.push(item)
    for (const follower of this.followers) this.offer(follower, item)
    return item
  }

  private offer(follower: Follower, item: Item): void {
    if (!follower.live || item.seq <= follower.cursor) return
    if (!matches(follower.stream, follower.asker, item)) return
    follower.cursor = item.seq
    follower.deliver(this.now(item))
  }

  /**
   * A line as it is sent: with where its task stands now (`Item.now`), as a
   * real server's Tade says it, so a client can echo it as `was`. The scripted
   * world has no project revisions.
   */
  private now(item: Item): Item {
    if (item.task === null) return item
    const task = this.tasks.get(item.task)
    return { ...item, now: { task: task === undefined ? null : `r${task.rev}`, project: null } }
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
    const not = this.notServed(asker, stream)
    if (not !== null) return not
    if (newest !== undefined)
      return followOpened(
        after,
        newest,
        this.back(asker, stream),
        (from, opened) =>
          this.following(asker, stream, from, deliver, (seq) => caught(seq, opened)),
        cut,
        (cause) => refused?.(String(cause)),
      )
    // A `tasks` or `usage` stream hands over at most its newest `most` lines before `caught`.
    const most = backlogMost(stream)
    const from =
      most === null
        ? after
        : startOf(
            after,
            most,
            this.lines
              .filter((item) => item.seq > after)
              .reverse()
              .map((item) => {
                const kept = matches(stream, asker, item)
                return { seq: item.seq, kept, bytes: kept ? travelling(item) : 0 }
              }),
            false,
          )
    if (from > after && after > 0) cut()
    return this.following(asker, stream, from, deliver, (seq) => caught(Math.max(after, seq)))
  }

  /** Why a stream is not served to this user; null where it is. */
  private notServed(asker: Asker, stream: StreamOf): string | null {
    if (stream.kind === 'nodes') return 'the scripted server has no nodes'
    if (stream.kind !== 'conversation') return null
    const whose = orchestratorOf(stream.conversation)
    if (whose !== null && whose.user !== asker.user)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    return whose?.talk != null && !this.talks.includes(whose.talk) ? NO_SUCH_TALK : null
  }

  /** Its lines read back, as a journal's index reads them (`ReadBack`). */
  private back(asker: Asker, stream: StreamOf) {
    return async (range: {
      after: number
      before?: number
      limit: number
    }): Promise<(Back & { item: Item })[]> =>
      this.lines
        .filter((item) => item.seq > range.after && item.seq < (range.before ?? Infinity))
        .reverse()
        .slice(0, range.limit)
        .map((item) => {
          const busy = turnOf(item)?.busy
          return {
            seq: item.seq,
            kept: matches(stream, asker, item),
            bytes: travelling(item),
            ...(busy === undefined ? {} : { busy }),
            item,
          }
        })
  }

  async page(
    asker: Asker,
    stream: StreamOf,
    before: number,
    most: number,
  ): Promise<{ items: Item[]; earlier: number | null } | string> {
    const not = this.notServed(asker, stream)
    if (not !== null) return not
    const { lines, earlier } = await pageBack(before, most, this.back(asker, stream))
    return { items: lines.map((one) => this.now(one.item)), earlier }
  }

  /** Every line after `from`, then `caught`, then live. */
  private following(
    asker: Asker,
    stream: StreamOf,
    from: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
  ): Following {
    const follower: Follower = { asker, stream, cursor: from, deliver, live: false }
    for (const item of this.lines) {
      if (item.seq <= follower.cursor || !matches(stream, asker, item)) continue
      follower.cursor = item.seq
      deliver(this.now(item))
    }
    caught(follower.cursor)
    follower.live = true
    this.followers.add(follower)
    return { close: () => this.followers.delete(follower) }
  }

  /** The files devices handed over (`hands`), by the id each was kept by: what a `say`'s `files` names. */
  readonly handed = new Map<string, { name: string; bytes: Uint8Array }>()

  async hand(
    _asker: Asker,
    file: { name: string; bytes: Uint8Array },
  ): Promise<string | { refused: string }> {
    if (file.bytes.length === 0) return { refused: 'that file is empty' }
    // By its name and its bytes, as a laptop keeps one (`keptFiles`): the same bytes under another
    // name are another file.
    const id = createHash('sha256')
      .update(file.name)
      .update('\0')
      .update(file.bytes)
      .digest('hex')
      .slice(0, 24)
    this.handed.set(id, file)
    return id
  }

  async say(
    asker: Asker,
    conversation: ConversationId,
    text: string,
    key: string,
    files?: readonly string[],
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string> {
    if (files?.some((id) => !this.handed.has(id))) return 'a file that came with it is not here'

    const whose = orchestratorOf(conversation)
    if (whose !== null && whose.user !== asker.user)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    if (whose?.talk != null && !this.talks.includes(whose.talk)) return NO_SUCH_TALK
    const before = this.saids.get(key)
    if (before)
      return before.text === text
        ? { seq: before.seq, again: true }
        : 'that key was used for other words'
    // Whoever may not be asked there refuses the words before they are written.
    const threaded = conversation.startsWith('thread:') ? conversation.slice(7) : null
    const cannot = threaded === null ? null : this.threads.refused(threaded, text, to)
    if (cannot !== null) return cannot
    // What came with it: each handed file named on the line, as a laptop names a page's (`Message.files`).
    const at = Date.now()
    const named: AttachmentFile[] = (files ?? []).map((id, which) => {
      const file = this.handed.get(id) as { name: string; bytes: Uint8Array }
      const type = pictureType(file.name)
      // A thread's file goes by the id it was handed over as, and is read back by it.
      if (threaded !== null) return { id, name: file.name, picture: type !== null }
      const line = `${at}-0-${which}`
      // Too small a server to make it small: the whole picture stands in for its thumbnail.
      if (type !== null)
        this.pictures.set(line, {
          type,
          bytes: file.bytes,
          thumb: { type, bytes: file.bytes, width: 1, height: 1 },
        })
      return { id: line, name: file.name, picture: type !== null }
    })
    const said = this.write({
      type: 'said',
      actor: asker.user,
      for: asker.user,
      detail: { conversation, surface: 'scripted', key },
      message: {
        conversation,
        role: 'person',
        author: asker.user,
        surface: 'scripted',
        text,
        ...(named.length === 0 ? {} : { files: named }),
      },
    })
    this.saids.set(key, { seq: said.seq, text })
    // Words in a thread are its lines too (`scripted-threads.ts`).
    if (threaded !== null) this.threads.said(threaded, text, named, to)
    if (!conversation.startsWith('orchestrator:')) return { seq: said.seq, again: false }
    if (this.turns.has(conversation)) return { seq: said.seq, again: false }
    const began = this.turn(asker.user, conversation, true)
    this.turns.set(conversation, began.seq)
    if (this.thinking) return { seq: said.seq, again: false }
    this.write({
      type: 'said_back',
      actor: `orchestrator:${asker.user}`,
      for: asker.user,
      detail: { conversation, surface: 'scripted' },
      message: {
        conversation,
        role: 'tade',
        author: `orchestrator:${asker.user}`,
        surface: 'scripted',
        text: `heard: ${text}`,
      },
    })
    this.turns.delete(conversation)
    this.turn(asker.user, conversation, false)
    return { seq: said.seq, again: false }
  }

  /**
   * A tool a user's orchestrator reached for, settled, as the line its
   * conversation carries (`TOOL_TYPE`): already cleaned and cut, since a
   * scripted server holds no orchestrator to clean one from.
   */
  toolCalled(
    user: string,
    line: {
      tool: string
      brief: string | null
      outcome: 'ok' | 'failed' | 'unknown'
      preview?: string | null
      took?: number
    },
  ): Item {
    const conversation = `orchestrator:${user}`
    return this.write({
      type: TOOL_TYPE,
      actor: conversation,
      for: user,
      detail: { conversation, ...line },
    })
  }

  /** Lines on a user's orchestrator's conversation, as its turns and tools write them. */
  conversed(
    user: string,
    lines: readonly { type: string; detail: Record<string, unknown> }[],
  ): void {
    for (const { type, detail } of lines)
      this.write({ type, actor: `orchestrator:${user}`, for: user, detail })
  }

  /** A turn of a user's orchestrator beginning or ending, as the line its conversation carries. */
  private turn(user: string, conversation: ConversationId, busy: boolean): Item {
    return this.write({
      type: TURN_TYPE,
      actor: `orchestrator:${user}`,
      for: user,
      detail: { conversation, busy },
    })
  }

  /** The turn begun at `turn` stopped, where it is the one in flight in this user's conversation. */
  async look(_asker: Asker, project: string): Promise<ProjectStanding | string> {
    return this.standings.get(project) ?? `there is no project called ${project} here`
  }

  async glance(_asker: Asker): Promise<Glance | string> {
    if (this.glanced === null) return 'nothing is running here that could say what waits on you'
    // The jobs a glance carries are those still running: a `quit` takes one off.
    if (this.glanced.jobs === undefined) return this.glanced
    return { ...this.glanced, jobs: this.glanced.jobs.filter((one) => this.jobs.has(one.id)) }
  }

  /** Its own machines, then each of this user's places that said its labels. */
  async machines(asker: Asker): Promise<readonly MachineSaid[] | string> {
    const places: MachineSaid[] = []
    for (const [device, report] of this.placeReports) {
      if (this.placeUsers.get(device) !== asker.user || report.labels === undefined) continue
      places.push({
        name: report.name,
        kind: 'laptop',
        labels: report.labels,
        live: this.places.has(device),
        asOf: null,
      })
    }
    return [...this.ownMachines, ...places]
  }

  /** What it lends, or why none: its own `lent`. */
  async lentTools(_asker: Asker): Promise<readonly LentTool[] | string> {
    return this.lent ?? 'this server lends no tools: its mcp.server_held is off'
  }

  /** A lent tool, run only where it lends it now, answered by its name and words. */
  async useLent(asker: Asker, use: LentUse): Promise<LentUsed> {
    this.used.push({ device: asker.device, use })
    if (!this.lent?.some((one) => one.name === use.tool))
      return { ok: false, text: `${use.tool} is not a tool this server lends` }
    return { ok: true, text: `${use.tool} said ${String(use.input.words)}` }
  }

  async peek(_asker: Asker, ask: PeekAsk): Promise<PeekNow | string> {
    const peeked = this.peeked.get(ask.project)
    return peeked ? { ...peeked, task: ask.task } : `there is no project called ${ask.project} here`
  }

  async interrupt(
    asker: Asker,
    conversation: ConversationId,
    turn: number,
  ): Promise<string | null> {
    const whose = orchestratorOf(conversation)
    if (whose === null || whose.user !== asker.user)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    if (whose.talk !== null && !this.talks.includes(whose.talk)) return NO_SUCH_TALK
    const now = this.turns.get(conversation)
    if (now === undefined) return 'nothing is in flight to stop'
    if (now !== turn) return 'that turn is over, and another has begun'
    this.turns.delete(conversation)
    this.turn(asker.user, conversation, false)
    return null
  }

  async act(
    asker: Asker,
    verb: string,
    body: unknown,
  ): Promise<{
    outcome: Outcome | null
    again: boolean
    refused: string | null
    made?: MadeShare
    there?: SharePeopleSaid
  }> {
    // The threads' verbs (`scripted-threads.ts`), each once per key.
    const threaded = this.threads.act(verb, body)
    if (threaded === 'malformed') return { outcome: null, again: false, refused: 'malformed' }
    if (threaded !== null) {
      const key = (body as { key: string }).key
      const before = this.acted.get(key)
      if (before) return { outcome: before, again: true, refused: null }
      this.acted.set(key, threaded)
      return { outcome: threaded, again: false, refused: null }
    }
    if (verb === 'quit') return this.quit(asker, body)
    if (verb === 'steer') return this.steer(body)
    if (verb === SHARE_VERB) return this.share(body)
    if (verb === 'todochange') return this.bringBack(body)
    const call = body as { task?: unknown; was?: unknown; key?: unknown; parked?: unknown } | null
    const fields = new Set(['task', 'was', 'key', 'rev', 'parked'])
    if (
      verb !== 'park' ||
      Object.keys(call ?? {}).some((field) => !fields.has(field)) ||
      typeof call?.task !== 'string' ||
      typeof call.was !== 'string' ||
      typeof call.key !== 'string' ||
      typeof call.parked !== 'boolean'
    )
      return { outcome: null, again: false, refused: 'malformed' }
    const before = this.acted.get(call.key)
    if (before) return { outcome: before, again: true, refused: null }
    const task = this.tasks.get(call.task)
    let outcome: Outcome
    if (!task) outcome = { did: false, rev: 'gone', said: 'there is no such task' }
    else if (call.was !== `r${task.rev}`)
      outcome = {
        did: false,
        rev: `r${task.rev}`,
        said: 'the task moved on since your screen showed it',
      }
    else {
      task.parked = call.parked
      task.rev++
      outcome = { did: true, rev: `r${task.rev}`, said: call.parked ? 'parked' : 'picked back up' }
      this.write({
        type: 'web_did',
        task: call.task,
        actor: asker.user,
        detail: { verb, device: asker.device, rev: outcome.rev },
      })
    }
    this.acted.set(call.key, outcome)
    return { outcome, again: false, refused: null }
  }

  /**
   * What a removal kept brought back (`todochange` with `back`), as the away view's verb table
   * reads it — `{machine: 'here', item, back, was, key, rev}` — and as a laptop's window does it
   * (`changeTodoAs`): a new task on the same to-do, nothing kept on the old one any more, no agent
   * started, once per key. Rewording one and leaving one until later are not scripted.
   */
  private bringBack(body: unknown): {
    outcome: Outcome | null
    again: boolean
    refused: string | null
  } {
    const call = body as Record<string, unknown> | null
    const fields = new Set(['machine', 'item', 'back', 'was', 'key', 'rev'])
    if (
      call === null ||
      typeof call !== 'object' ||
      Object.keys(call).some((field) => !fields.has(field)) ||
      call.machine !== 'here' ||
      typeof call.item !== 'string' ||
      typeof call.back !== 'string' ||
      typeof call.was !== 'string' ||
      typeof call.key !== 'string'
    )
      return { outcome: null, again: false, refused: 'malformed' }
    const before = this.acted.get(call.key)
    if (before) return { outcome: before, again: true, refused: null }
    const at = this.todos.findIndex((one) => one.task === call.item)
    const item = this.todos[at]
    if (item === undefined)
      return { outcome: null, again: false, refused: 'that one is not on the to-do list' }
    let outcome: Outcome
    if (call.was !== item.rev)
      outcome = { did: false, rev: item.rev, said: 'that one has moved on since it was drawn' }
    else {
      const old = [...(item.work ?? []), ...(item.followUps ?? [])].find(
        (one) => one.task === call.back && typeof one.kept === 'string',
      )
      if (old === undefined)
        return {
          outcome: null,
          again: false,
          refused: `nothing of ${call.back} is kept to bring back`,
        }
      const made: TodoWorkSaid = {
        task: `${old.task}-back`,
        project: old.project,
        stage: 'asked',
        summary: '',
        tested: null,
        reviewed: null,
        from: null,
      }
      const without = (works: TodoWorkSaid[] | undefined) =>
        (works ?? []).map((one) => (one === old ? { ...one, kept: null } : one))
      const rev = `${item.rev}.back`
      this.todos[at] = {
        ...item,
        rev,
        marks: item.marks.filter((mark) => mark !== 'work kept'),
        work: [...without(item.work), made],
        followUps: without(item.followUps),
      }
      outcome = { did: true, rev, said: `Back as ${made.task}.` }
    }
    this.acted.set(call.key, outcome)
    return { outcome, again: false, refused: null }
  }

  /** What each task's agent was told from a device (`steer`): its words and how many pictures went with them. */
  readonly steered: { task: string; said: string; pictures: number }[] = []

  /**
   * Tell a task's agent something (`steer`), as the away view's verb table reads it, with the
   * files a device handed over (`steerFiles`) by their ids: each one has to be kept here, or
   * nothing is said. Once per key.
   */
  private steer(body: unknown): {
    outcome: Outcome | null
    again: boolean
    refused: string | null
  } {
    const call = body as Record<string, unknown> | null
    const fields = new Set(['task', 'was', 'key', 'rev', 'said', 'now', 'files'])
    const files = call?.files
    if (
      call === null ||
      typeof call !== 'object' ||
      Object.keys(call).some((field) => !fields.has(field)) ||
      typeof call.task !== 'string' ||
      typeof call.was !== 'string' ||
      typeof call.key !== 'string' ||
      typeof call.said !== 'string' ||
      call.said.trim() === '' ||
      (files !== undefined &&
        (!Array.isArray(files) ||
          files.length === 0 ||
          files.some((id) => typeof id !== 'string' || !HANDED_ID.test(id))))
    )
      return { outcome: null, again: false, refused: 'malformed' }
    const before = this.acted.get(call.key)
    if (before) return { outcome: before, again: true, refused: null }
    const task = this.tasks.get(call.task)
    const ids = (files ?? []) as string[]
    let outcome: Outcome
    if (!task) outcome = { did: false, rev: 'gone', said: 'there is no such task' }
    else if (ids.some((id) => !this.handed.has(id)))
      outcome = { did: false, rev: `r${task.rev}`, said: 'a file that came with it is not here' }
    else {
      const pictures = ids.filter((id) => {
        const file = this.handed.get(id) as { name: string }
        return pictureType(file.name) !== null
      }).length
      this.steered.push({ task: call.task, said: call.said, pictures })
      outcome = { did: true, rev: `r${task.rev}`, said: 'told its agent' }
    }
    this.acted.set(call.key, outcome)
    return { outcome, again: false, refused: null }
  }

  /**
   * Stop one of its orchestrator's background jobs (`quit`), as the away
   * view's verb table reads it — `{machine: 'here', job, was, key, rev}` — and
   * as a laptop's window re-checks it (`BackgroundJobs.quitAs`): only one
   * still running, at `was` `running`; once per key.
   */
  /** The links made to its documents, by id, and what each key's making was answered with. */
  readonly shares = new Map<string, { task: string; document: string; row: DocumentShareRow }>()
  private readonly madeLinks = new Map<string, MadeShare>()
  /** Why no link can be made, as a test sets it: a machine whose shares are turned off says so. */
  sharesOff: string | null = null
  /** The linked server whose people a link may be handed to, as a test sets it; null is none. */
  sharesWith: { server: string; people: { id: string; name: string }[] } | null = {
    server: 'studio',
    people: [
      { id: 'u_2', name: 'Ana' },
      { id: 'u_3', name: 'Ben' },
    ],
  }
  /** Whom each link was handed to, by the link's id. */
  readonly handedTo = new Map<string, SharePeopleSaid['given']>()
  /** Where a copied link goes, as a test sets it; null is no linked Tade Server. */
  linkedAt: { base: string; m: string | null } | null = null

  private cannotShare(task: string, name: string): string | null {
    if (this.sharesOff !== null) return this.sharesOff
    return this.documents.has(`${task}\n${name}`) ? null : `${task} has no document called ${name}.`
  }

  /** The linked server's people for link `id` now, a handing's words (`said`) with them. */
  private peopleFor(id: string, said: string | null): SharePeopleSaid | undefined {
    if (this.sharesWith === null || !this.shares.has(id)) return undefined
    const { server, people } = this.sharesWith
    return { server, people, more: 0, given: this.handedTo.get(id) ?? [], said }
  }

  /** What a `people` press comes to: a look, or the link handed to one of them once. */
  private handOn(id: string, to: string | null): Outcome {
    const share = this.shares.get(id)
    if (share === undefined)
      return { did: false, rev: 'none', said: 'That link has expired or was revoked.' }
    if (this.sharesWith === null)
      return {
        did: false,
        rev: 'none',
        said: 'No Tade Server that hands shares to its people is linked.',
      }
    const { server, people } = this.sharesWith
    if (to === null) return { did: true, rev: id, said: `Read who uses ${server}.` }
    const person = people.find((one) => one.id === to)
    if (person === undefined)
      return { did: false, rev: id, said: 'That person does not use this server now.' }
    const given = this.handedTo.get(id) ?? []
    if (given.some((one) => one.to === to))
      return { did: true, rev: id, said: 'It is shared with them already.' }
    this.handedTo.set(id, [...given, { to, name: person.name, until: share.row.until }])
    return { did: true, rev: id, said: `Shared with ${person.name}.` }
  }

  /**
   * A document's link made, switched, handed on or taken back, each once per key: the link is on
   * the making's answer, and the linked server's people on a `people` press's, as they are now.
   */
  private share(body: unknown): {
    outcome: Outcome | null
    again: boolean
    refused: string | null
    made?: MadeShare
    there?: SharePeopleSaid
  } {
    const asked = ShareAct.safeParse(body)
    if (!asked.success) return { outcome: null, again: false, refused: 'malformed' }
    const act = asked.data
    const held = this.madeLinks.get(act.key)
    const before = this.acted.get(act.key)
    const there = (outcome: Outcome) => {
      if (act.press !== 'people') return {}
      const said = this.peopleFor(act.id, act.to === null ? null : outcome.said)
      return said === undefined ? {} : { there: said }
    }
    if (before)
      return {
        outcome: before,
        again: true,
        refused: null,
        ...(held ? { made: held } : {}),
        ...there(before),
      }
    let outcome: Outcome
    let made: MadeShare | undefined
    if (act.press === 'revoke')
      outcome = this.shares.delete(act.id)
        ? { did: true, rev: 'gone', said: 'That link opens nothing now.' }
        : { did: false, rev: 'none', said: 'That link has expired or was revoked.' }
    else if (act.press === 'set') {
      const share = this.shares.get(act.id)
      if (share !== undefined) share.row = { ...share.row, comments: act.comments }
      outcome =
        share === undefined
          ? { did: false, rev: 'none', said: 'That link has expired or was revoked.' }
          : {
              did: true,
              rev: act.id,
              said: act.comments ? 'Readers may comment.' : 'Read-only now.',
            }
    } else if (act.press === 'people') outcome = this.handOn(act.id, act.to)
    else {
      const cannot = this.cannotShare(act.task, act.document)
      if (cannot !== null) outcome = { did: false, rev: 'none', said: cannot }
      else {
        const id = randomBytes(8).toString('hex')
        made = { id, link: `https://scripted.test/s#${randomBytes(24).toString('base64url')}` }
        const at = Date.now()
        const row = {
          id,
          comments: act.comments ?? true,
          at: new Date(at).toISOString(),
          until: new Date(at + 7 * 86_400_000).toISOString(),
        }
        this.shares.set(id, { task: act.task, document: act.document, row })
        this.madeLinks.set(act.key, made)
        outcome = { did: true, rev: id, said: `A link to ${act.document} was made.` }
      }
    }
    this.acted.set(act.key, outcome)
    return {
      outcome,
      again: false,
      refused: null,
      ...(made ? { made } : {}),
      ...there(outcome),
    }
  }

  private quit(
    asker: Asker,
    body: unknown,
  ): { outcome: Outcome | null; again: boolean; refused: string | null } {
    const call = body as Record<string, unknown> | null
    const fields = new Set(['machine', 'job', 'was', 'key', 'rev'])
    if (
      call === null ||
      typeof call !== 'object' ||
      Object.keys(call).some((field) => !fields.has(field)) ||
      call.machine !== 'here' ||
      typeof call.job !== 'string' ||
      !/^j-[0-9a-f]{6}$/.test(call.job) ||
      typeof call.was !== 'string' ||
      typeof call.key !== 'string' ||
      typeof call.rev !== 'number'
    )
      return { outcome: null, again: false, refused: 'malformed' }
    const before = this.acted.get(call.key)
    if (before) return { outcome: before, again: true, refused: null }
    const running = this.jobs.get(call.job)
    let outcome: Outcome
    if (running === undefined || call.was !== 'running')
      outcome = {
        did: false,
        rev: running ? 'running' : 'ended',
        said: `${call.job} is not running any more.`,
      }
    else {
      this.jobs.delete(call.job)
      outcome = { did: true, rev: 'ended', said: `Stopped ${running.what || call.job}.` }
      this.write({
        type: 'job_stopped',
        actor: asker.user,
        detail: { job: call.job, by: asker.device },
      })
    }
    this.acted.set(call.key, outcome)
    return { outcome, again: false, refused: null }
  }

  node(asker: Asker, session: NodeSession): () => void {
    this.nodes.set(asker.device, session)
    return () => {
      if (this.nodes.get(asker.device) === session) this.nodes.delete(asker.device)
    }
  }

  /** A local Tade that offered itself as a place, held while its socket is open. */
  place(place: { device: string; user: string }, session: PlaceSession): () => void {
    this.places.set(place.device, session)
    this.placeUsers.set(place.device, place.user)
    return () => {
      if (this.places.get(place.device) === session) this.places.delete(place.device)
    }
  }

  /**
   * The asker's words for one of their own places, relayed down as theirs:
   * its answer, or why not. The plainest hub: no receipts of its own, since
   * the place keeps its own by the key.
   */
  async tell(
    asker: Asker,
    place: string,
    text: string,
    key: string,
  ): Promise<{ outcome: Outcome | null; again: boolean; refused: string | null }> {
    const session = this.places.get(place)
    if (!session || this.placeUsers.get(place) !== asker.user)
      return { outcome: null, again: false, refused: 'there is no such place on your rail' }
    if (!session.tell)
      return { outcome: null, again: false, refused: 'that Tade takes no words from here' }
    try {
      return await session.tell(text, key, asker.device)
    } catch (cause) {
      const why = cause instanceof Error ? cause.message : String(cause)
      return { outcome: null, again: false, refused: why.slice(0, 300) || 'not known' }
    }
  }

  /**
   * A look at one agent of the asker's own place, relayed down: its answer,
   * or why not. The plainest hub: nothing kept, since a look is a read.
   */
  async view(asker: Asker, place: string, task: string, seen: string | null): Promise<Viewed> {
    const session = this.places.get(place)
    if (!session || this.placeUsers.get(place) !== asker.user)
      return { agent: null, refused: 'there is no such place on your rail' }
    if (!session.view) return { agent: null, refused: 'that Tade shows no agent from here' }
    try {
      return await session.view(task, seen, asker.device)
    } catch (cause) {
      const why = cause instanceof Error ? cause.message : String(cause)
      return { agent: null, refused: why.slice(0, 300) || 'not known' }
    }
  }

  /** A read of the asker's own place, relayed down: its answer, or why not. Nothing kept. */
  async read(asker: Asker, place: string, ask: ReadAsk): Promise<Readed> {
    if (place === 'here') return this.readHere(ask, asker.device)
    const session = this.places.get(place)
    if (!session || this.placeUsers.get(place) !== asker.user)
      return { body: null, refused: 'there is no such place on your rail' }
    if (!session.read) return { body: null, refused: 'that Tade answers no read from here' }
    try {
      return await session.read(ask, asker.device)
    } catch (cause) {
      const why = cause instanceof Error ? cause.message : String(cause)
      return { body: null, refused: why.slice(0, 300) || 'not known' }
    }
  }

  /** Each file's diff in a task's work, as a test sets it, by `<task>\n<path>`: what `hunks` reads. */
  readonly diffs = new Map<string, string>()

  /**
   * Its own settings, as a test sets them, by path: what `settings` reads. Any
   * path may be set here; only `settings.ts`'s list is ever answered.
   */
  readonly settings = new Map<string, { value: string; fallback: string; was: string }>()

  /** Its threads and channels, as a test files them (`scripted-threads.ts`). */
  readonly threads = this.threadsHeld()

  private threadsHeld(): ScriptedThreads {
    const threads = new ScriptedThreads()
    threads.fileOf = (id) => {
      const file = this.handed.get(id)
      return file ? { id, name: file.name, picture: pictureType(file.name) !== null } : null
    }
    return threads
  }

  /**
   * The pictures said with a message, by id, as a test sets them (`attached`): the whole one and
   * the small one a machine would make of it, since this one decodes no picture.
   */
  readonly pictures = new Map<
    string,
    {
      type: string
      bytes: Uint8Array
      thumb: { type: string; bytes: Uint8Array; width: number; height: number }
    }
  >()

  /** A person's words to their own orchestrator, said with pictures: its line names them (`Message.files`). */
  attached(
    user: string,
    text: string,
    pictures: readonly {
      name: string
      type: string
      bytes: Uint8Array
      thumb: { type: string; bytes: Uint8Array; width: number; height: number }
    }[],
  ): Item {
    const at = Date.now()
    const files: AttachmentFile[] = pictures.map((one, which) => {
      const id = `${at}-0-${which}`
      this.pictures.set(id, { type: one.type, bytes: one.bytes, thumb: one.thumb })
      return { id, name: one.name, picture: true }
    })
    const conversation = `orchestrator:${user}` as const
    return this.write({
      type: 'said',
      actor: user,
      for: user,
      detail: { conversation, surface: 'scripted' },
      message: { conversation, role: 'person', author: user, surface: 'scripted', text, files },
    })
  }

  /**
   * What a person asked their orchestrator in a thread, as its conversation carries it: the words
   * that began the thread (`fresh`), or a line said in it.
   */
  askedInThread(user: string, text: string, inThread: InThread): Item {
    return this.write({
      type: inThread.fresh ? 'thread_started' : 'said',
      actor: user,
      for: user,
      detail: { conversation: `orchestrator:${user}`, thread: inThread.key },
      message: {
        conversation: `thread:${inThread.key}` as ConversationId,
        role: 'person',
        author: user,
        surface: 'scripted',
        text,
        inThread,
      },
    })
  }

  /**
   * A file a thread's line names, by the id it was handed over as: a picture drawn, standing in for
   * its own small one, and anything else whole and only to be saved, with no small one.
   */
  private threadFile(id: string, size: 'thumb' | 'whole') {
    const file = this.threads.namesFile(id) ? this.handed.get(id) : undefined
    const type = file === undefined ? null : pictureType(file.name)
    if (file === undefined || (type === null && size === 'thumb')) return undefined
    const sent = { type: type ?? 'application/octet-stream', bytes: file.bytes }
    return { ...sent, thumb: { ...sent, width: 1, height: 1 } }
  }

  /** An `attachment` read of its own: the small one in one piece, the whole one from `from`. */
  private readAttachment(ask: ReadAsk): Readed {
    const wanted = attachmentWanted(ask.task, ask.query)
    if (wanted === null || ask.n !== null)
      return { body: null, refused: 'that read was not one this machine answers' }
    const held =
      wanted.record === null
        ? (this.pictures.get(wanted.id) ?? this.threadFile(wanted.id, wanted.size))
        : undefined
    const said =
      held === undefined
        ? noAttachment(wanted, 'gone')
        : attachmentOf(wanted, wanted.size === 'thumb' ? held.thumb : held)
    return { body: JSON.stringify(said), refused: null }
  }

  /** Its own place's reads: the documents and to-do rows a test set, and the other scripted halves. */
  private readHere(ask: ReadAsk, by: string): Readed {
    if (ask.name === 'todos') return readTodosOf(this.todos, ask, this.todoLeftOut)
    if (ask.name === 'hunks') return readHunksOf(this.diffs, ask)
    if (ask.name === 'attachment') return this.readAttachment(ask)
    if (
      [...THREAD_READS, ...THREAD_MODEL_READS, ...CHANNEL_READS, ...CATCH_UP_READS].includes(
        ask.name,
      )
    )
      return this.threads.read(ask)
    if (ask.name === 'settings')
      return readSettingsOf(this.settings, ask, this.happenings.get(by) ?? NOTICE_HAPPENINGS)
    if (ask.name === 'link address')
      return linkAddressAsked(ask)
        ? { body: JSON.stringify(this.linkedAt ?? { base: null, m: null }), refused: null }
        : { body: null, refused: 'that read was not one this machine answers' }
    if (ask.name === 'document share') {
      const asked = documentShareAsked(ask)
      if (asked === null)
        return { body: null, refused: 'that read was not one this machine answers' }
      const said: DocumentShareSaid = {
        cannot: this.cannotShare(asked.task, asked.name),
        days: 7,
        comments: true,
        shares: [...this.shares.values()]
          .filter((one) => one.task === asked.task && one.document === asked.name)
          .map((one) => one.row)
          .reverse(),
        more: 0,
        ...(asked.picks ? { picks: this.sharesWith?.server ?? null } : {}),
      }
      return { body: JSON.stringify(said), refused: null }
    }
    return readDocumentsOf(this.documents, ask)
  }

  /** What a place said of itself last, kept past its link: what its tile is drawn from. */
  placeReported(place: { device: string }, report: PlaceReport): void {
    this.placeReports.set(place.device, report)
  }

  /** What a place shares, whole, kept past its link: the plainest keeping, as it came. */
  placeShares(place: { device: string }, shares: readonly PlaceShare[]): void {
    this.placeShareLists.set(place.device, [...shares])
  }

  /**
   * A place's `pick`, by the plainest rules a server's desk picks by: only a
   * share that place put up, only to somebody using the server who is not
   * its own person, once; for as long as the share lasts.
   */
  async placePicks(place: { device: string; user: string }, ask: PickAsk): Promise<PlacePeople> {
    if (this.refusesPicks !== null) throw new Error(this.refusesPicks)
    const share = this.placeShareLists.get(place.device)?.find((one) => one.id === ask.share)
    const people = this.people.filter((one) => one.id !== place.user)
    const person = people.find((one) => one.id === ask.to)
    const given = () =>
      this.picked
        .filter((one) => one.device === place.device && one.share === ask.share)
        .map((one) => ({
          to: one.to,
          name: this.people.find((who) => who.id === one.to)?.name ?? one.to,
          until: one.until,
        }))
    let said: string | null = null
    if (ask.to !== null) {
      if (share === undefined) said = 'That share has expired or was revoked.'
      else if (ask.to === place.user) said = 'That is you: a share is handed to somebody else.'
      else if (person === undefined) said = 'That person does not use this server now.'
      else if (given().some((one) => one.to === ask.to)) said = 'It is shared with them already.'
      else {
        this.picked.push({ device: place.device, share: share.id, to: ask.to, until: share.until })
        said = `Shared with ${person.name}.`
      }
    }
    return { people, more: 0, given: given(), said }
  }

  /**
   * A node's journal, held by the feed rules at their plainest: a batch follows
   * the copy exactly, with the chain its lines make (`sha256(h ‖ '\n' ‖ line)`),
   * or it is refused with where the copy ends.
   */
  async take(node: { device: string; name: string }, batch: FeedBatch): Promise<FeedTaken> {
    const held = this.feeds.get(node.name) ?? { seq: 0, h: '0'.repeat(64), lines: [] }
    const want = { seq: held.seq, h: held.h }
    if (batch.after !== held.seq || batch.h !== held.h)
      return {
        refused: `the batch follows line ${batch.after}, and the copy holds up to ${held.seq}`,
        want,
      }
    let h = held.h
    let seq = held.seq
    for (const line of batch.lines) {
      const at = (JSON.parse(line) as { seq?: unknown }).seq
      if (typeof at !== 'number' || at <= seq) return { refused: 'a line is out of order', want }
      h = createHash('sha256').update(h).update('\n').update(line).digest('hex')
      seq = at
    }
    if (batch.lines.length > 0 && (seq !== batch.to.seq || h !== batch.to.h))
      return { refused: 'the chain the batch says it ends at is not the one its lines make', want }
    this.feeds.set(node.name, { seq, h, lines: [...held.lines, ...batch.lines] })
    return { took: batch.lines.length, held: { seq, h } }
  }

  doing(_node: { device: string; name: string }, lane: string, now: LaneDoing | null): void {
    this.doings.set(lane, now)
  }

  /** A node's agent's tool, run only for a run its node said is on that lane. */
  async call(
    _node: { device: string; name: string },
    call: ToolCall,
    signal?: AbortSignal,
  ): Promise<Called> {
    if (this.doings.get(call.lane)?.run !== call.run)
      return { ok: false, text: `no node said ${call.run} runs on ${call.lane}` }
    try {
      return { ok: true, text: await this.answerCalls(call, signal) }
    } catch (cause) {
      return { ok: false, text: (cause as Error).message }
    }
  }

  async terminal(
    _asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: import('./serve.ts').Ended,
  ): Promise<import('./serve.ts').TerminalSide | string | import('./serve.ts').Refusal> {
    if (lane !== SCRIPTED_LANE) return `there is no lane ${lane}`
    queueMicrotask(() => bytes(new TextEncoder().encode(`$ ${mode}ing ${lane}\r\n`)))
    let open = true
    return {
      write: (data) => {
        if (!open) return
        const text = new TextDecoder().decode(data)
        this.typed += text
        bytes(new TextEncoder().encode(text))
        if (text.includes('\u0004')) {
          open = false
          ended('the lane exited')
        }
      },
      resize: () => {},
      close: () => {
        open = false
      },
    }
  }
}

/** Which lines a stream carries, in the scripted backend: by kind, and the user's own. */
function matches(stream: StreamOf, asker: Asker, item: Item): boolean {
  if (item.for !== null && item.for !== asker.user) return false
  switch (stream.kind) {
    case 'tasks':
      return item.task !== null
    case 'task':
      return item.task === stream.task
    case 'conversation':
      return (
        item.message?.conversation === stream.conversation ||
        // Asked in a thread, on the conversation of the orchestrator it asked (`askedInThread`).
        (item.message?.inThread !== undefined &&
          item.detail.conversation === stream.conversation) ||
        ((item.type === TURN_TYPE || item.type === TOOL_TYPE) &&
          item.detail.conversation === stream.conversation)
      )
    case 'conversations':
      return item.message !== undefined
    case 'usage':
      return item.type === 'usage'
    case 'nodes':
      return false
  }
}

/** A scripted server listening on loopback, which can be restarted over the same state. */
export class ScriptedServer {
  readonly backend = new ScriptedBackend()
  private server: LinkServer | null = null
  private readonly conversationDrops: number[] = []
  port = 0

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get link(): LinkServer {
    if (!this.server) throw new Error('the scripted server is not running')
    return this.server
  }

  /**
   * Drop successive conversation openings before `caught`, after each given number of lines.
   * Nought drops before the first line; several numbers include drops during reopening.
   */
  dropConversationAfter(...lines: number[]): void {
    this.conversationDrops.push(...lines)
  }

  /** Listen on loopback: a new port the first time, the same one after a restart. */
  async start(): Promise<void> {
    this.server = await LinkServer.open({
      backend: this.backend,
      dropConversation: ({ lines }) => {
        if (this.conversationDrops[0] !== lines) return false
        this.conversationDrops.shift()
        return true
      },
    })
    this.port = await this.server.listen(this.port)
  }

  async restart(): Promise<void> {
    await this.stop()
    await this.start()
  }

  async stop(): Promise<void> {
    await this.server?.close()
    this.server = null
  }
}

/**
 * A read of the to-do rows a test holds: `task` `here`, the query `from=N`,
 * one frame-bounded page at a time. What a stand-in for that Tade answers with
 * in any server's suite.
 */
export function readTodosOf(todos: readonly TodoSaid[], ask: ReadAsk, leftOut = 0): Readed {
  const query = new URLSearchParams(ask.query)
  const from = query.get('from') ?? '0'
  if (
    ask.name !== 'todos' ||
    ask.task !== 'here' ||
    ask.n !== null ||
    !/^\d{1,12}$/.test(from) ||
    [...query.keys()].some((key) => !['from', 'parts', 'work', 'kept', 'leftOut'].includes(key)) ||
    query.getAll('from').length > 1
  )
    return { body: null, refused: 'that read was not one this machine answers' }
  const at = Number(from)
  // A row's part, what came of it and what its removal kept, only where each is asked for (`todosAskOf`).
  const parts = query.get('parts') === '1'
  const work = query.get('work') === '1'
  const keeps = query.get('kept') === '1'
  const withLeftOut = query.get('leftOut') === '1'
  const works = (of: readonly TodoWorkSaid[] | undefined): TodoWorkSaid[] =>
    (of ?? []).map(({ kept: was, ...one }) => ({ ...one, ...(keeps ? { kept: was ?? null } : {}) }))
  const kept = todos
    .slice(at, at + TODOS_READ_PAGE)
    .map(({ part, work: came, followUps, until, ...row }) => ({
      ...row,
      ...(parts && part !== undefined ? { part } : {}),
      ...(work ? { work: works(came), followUps: works(followUps), until: until ?? null } : {}),
    }))
  const page: TodosSaid = {
    todos: kept,
    all: todos.length,
    from: at,
    next: at + kept.length < todos.length ? at + kept.length : null,
    ...(withLeftOut && leftOut > 0 ? { leftOut } : {}),
    why: null,
  }
  return { body: JSON.stringify(fitTodosSaid(page, READ_MOST)), refused: null }
}

/** A document a test holds: how it is said, its words, a picture made small, a film and its captions, or what it was. */
export interface HeldDocument {
  said: DocumentSaid
  words: string
  small?: DocumentSmallSaid
  film?: { bytes: Uint8Array; captions: string }
  /** Newest first. */
  versions?: { said: DocumentVersionSaid; words: string }[]
}

/**
 * A read of documents a test holds, by `<task>\n<name>`: listed by project and
 * read in pieces ending at a line's end, as a server's own Tade answers one.
 * What a stand-in for that Tade answers with, in any server's suite.
 */
export function readDocumentsOf(
  documents: ReadonlyMap<string, HeldDocument>,
  ask: ReadAsk,
): Readed {
  const query = new URLSearchParams(ask.query)
  // The files beside them are asked for (`documentsAskOf`), and never there otherwise.
  const loose = query.get('loose') === '1'
  if (ask.name === 'document tile' || ask.name === 'document small') {
    const name = query.get('name') ?? ''
    if (name === '' || name.split('/').some((part) => part === '' || part === '.' || part === '..'))
      return { body: null, refused: 'that read was not one this machine answers' }
    const one = documents.get(`${ask.task}\n${name}`)
    if (ask.name === 'document tile') {
      const tile: DocumentTileSaid =
        one === undefined
          ? { words: '', pictures: [], why: 'there is no such document' }
          : {
              words: one.words.slice(0, DOCUMENT_TILE_WORDS),
              // A folder's first pictures, by the numbers a test names them with.
              pictures: Array.from(
                { length: Math.min(one.said.set?.pictures ?? 0, DOCUMENT_TILE_PICTURES) },
                (_, n) => `${one.said.set?.name}/${n + 1}.png`,
              ),
              why: null,
            }
      return { body: JSON.stringify(tile), refused: null }
    }
    const small: DocumentSmallSaid = one?.small ?? {
      type: null,
      bytes: 0,
      data: '',
      width: null,
      height: null,
      why: one === undefined ? 'there is no such document' : 'it is not a picture',
    }
    return { body: JSON.stringify(small), refused: null }
  }
  if (ask.name === 'document download') {
    const asked = documentDownloadAsked(ask)
    const parts = asked?.name.split('/') ?? ['']
    if (asked === null || parts.some((part) => part === '' || part === '.' || part === '..'))
      return { body: null, refused: 'that read was not one this machine answers' }
    const one = documents.get(`${asked.task}\n${asked.name}`)
    const whole = one?.film?.bytes ?? new TextEncoder().encode(one?.words ?? '')
    const moved = one !== undefined && asked.file !== null && asked.file !== 'f1'
    const there = one !== undefined && !moved
    const piece = there ? whole.slice(asked.from, asked.from + DOCUMENT_DOWNLOAD_PIECE) : []
    const said: DocumentDownloadSaid = {
      from: asked.from,
      bytes: there ? whole.length : 0,
      data: Buffer.from(piece).toString('base64'),
      file: there ? 'f1' : '',
      why: moved ? 'it was written again' : there ? null : 'there is no such document',
    }
    return { body: JSON.stringify(said), refused: null }
  }
  if (ask.name === 'document file' || ask.name === 'document captions') {
    const name = query.get('name') ?? ''
    if (name === '' || name.split('/').some((part) => part === '' || part === '.' || part === '..'))
      return { body: null, refused: 'that read was not one this machine answers' }
    const film = documents.get(`${ask.task}\n${name}`)?.film
    const from = Number(query.get('from') ?? '0')
    const why = film === undefined ? 'there is no such document' : null
    if (ask.name === 'document captions') {
      const end = from + DOCUMENT_CAPTIONS_PIECE
      const said: DocumentCaptionsSaid = {
        words: film?.captions.slice(from, end) ?? '',
        from,
        next: end < (film?.captions.length ?? 0) ? end : null,
        why,
      }
      return { body: JSON.stringify(said), refused: null }
    }
    const moved = film !== undefined && !['', 'f1'].includes(query.get('file') ?? '')
    const piece = film?.bytes.slice(from, from + DOCUMENT_FILE_PIECE) ?? new Uint8Array()
    const said: DocumentFileSaid = {
      type: film === undefined || moved ? null : 'video/mp4',
      from,
      bytes: moved ? 0 : (film?.bytes.length ?? 0),
      data: moved ? '' : Buffer.from(piece).toString('base64'),
      file: film === undefined || moved ? '' : 'f1',
      why: moved ? 'it was written again' : why,
    }
    return { body: JSON.stringify(said), refused: null }
  }
  if (ask.name === 'document versions' || ask.name === 'document version') {
    const name = query.get('name') ?? ''
    if (name === '' || name.split('/').some((part) => part === '' || part === '.' || part === '..'))
      return { body: null, refused: 'that read was not one this machine answers' }
    const one = documents.get(`${ask.task}\n${name}`)
    const from = Number(query.get('from') ?? '0')
    const why = one === undefined ? 'there is no such document' : null
    if (ask.name === 'document versions') {
      const every = one?.versions ?? []
      const page = every.slice(from, from + DOCUMENT_VERSIONS_PAGE)
      const said: DocumentVersionsSaid = {
        versions: page.map((version) => version.said),
        all: every.length,
        now: every[0]?.words === one?.words && one !== undefined,
        refresh: true,
        from,
        next: from + page.length < every.length ? from + page.length : null,
        why,
      }
      return { body: JSON.stringify(said), refused: null }
    }
    const was = one?.versions?.find((version) => version.said.id === query.get('version'))
    const { loose: _loose, set: _set, ...standing } = one?.said ?? ({} as DocumentSaid)
    const said: DocumentPieceSaid = {
      document: one === undefined ? null : standing,
      words: was?.words ?? '',
      from,
      next: null,
      bytes: was?.words.length ?? 0,
      file: was === undefined ? '' : 'f1',
      why: why ?? (was === undefined ? 'that version is not kept any more' : null),
    }
    return { body: JSON.stringify(said), refused: null }
  }
  if (ask.name === 'document files') {
    const name = query.get('name') ?? ''
    if (name === '' || name.split('/').some((part) => part === '' || part === '.' || part === '..'))
      return { body: null, refused: 'that read was not one this machine answers' }
    const one = documents.get(`${ask.task}\n${name}`)?.said
    const rest = [...documents.values()].map((each) => each.said)
    const files =
      one === undefined
        ? []
        : [one, ...rest.filter((each) => each.task === one.task && each !== one)]
    const said: DocumentFilesSaid = {
      files,
      all: files.length,
      sources: 0,
      from: 0,
      next: null,
      why: one === undefined ? 'there is no such document' : null,
    }
    return { body: JSON.stringify(said), refused: null }
  }
  // The pictures' folders are said only where the gallery asks (`documentsAskOf`).
  const gallery = query.get('gallery') === '1'
  const plain = (one: DocumentSaid): DocumentSaid => {
    if (gallery || one.set === undefined) return one
    const { set: _set, ...rest } = one
    return rest
  }
  if (ask.name === 'documents') {
    // A picture is listed only where it is drawn small (`document small`): anywhere else it has no words.
    const all = [...documents.values()]
      .filter((one) => gallery || one.small === undefined)
      .map((one) => plain(one.said))
      .filter((one) => loose || one.loose !== true)
      .filter((one) => one.task.startsWith(`${ask.task}/`))
    const page: DocumentsSaid = {
      documents: all,
      all: all.length,
      waiting: all.filter((one) => one.waiting).length,
      from: 0,
      next: null,
      why: null,
    }
    return { body: JSON.stringify(page), refused: null }
  }
  if (ask.name === 'document piece') {
    const name = query.get('name') ?? ''
    if (name.split('/').some((part) => part === '..' || part === ''))
      return { body: null, refused: 'that read was not one this machine answers' }
    const held = documents.get(`${ask.task}\n${name}`)
    // A piece says how one stands, never the folder it stands for: that is the list's (`set`).
    const { loose: mark, set: _set, ...standing } = held?.said ?? {}
    const said = (mark && loose ? { ...standing, loose: true } : standing) as DocumentSaid
    const one = held && { ...held, said }
    const from = Number(query.get('from') ?? '0')
    if (one === undefined) {
      const none: DocumentPieceSaid = {
        document: null,
        words: '',
        from,
        next: null,
        bytes: 0,
        file: '',
        why: 'there is no such document',
      }
      return { body: JSON.stringify(none), refused: null }
    }
    // A piece of another writing than the one asked for is said, never joined onto the last.
    if (query.get('file') && query.get('file') !== 'f1') {
      const moved: DocumentPieceSaid = {
        document: one.said,
        words: '',
        from,
        next: null,
        bytes: 0,
        file: '',
        why: 'it was written again',
      }
      return { body: JSON.stringify(moved), refused: null }
    }
    const rest = one.words.slice(from)
    const end =
      rest.length <= DOCUMENT_READ_PIECE
        ? rest.length
        : rest.lastIndexOf('\n', DOCUMENT_READ_PIECE) + 1
    const piece: DocumentPieceSaid = {
      document: one.said,
      words: rest.slice(0, end),
      from,
      next: from + end < one.words.length ? from + end : null,
      bytes: one.words.length,
      file: 'f1',
      why: null,
    }
    return { body: JSON.stringify(piece), refused: null }
  }
  return { body: null, refused: 'that read was not one this machine answers' }
}

/**
 * A `commits` read of one task, as a server's own Tade answers it: `task`'s
 * twelve commits, `refunds: step 12` the newest, the newest
 * `COMMITS_READ_MOST` said and `more`; any other task's none; a query refused.
 * What a stand-in for that Tade answers with, in any server's suite.
 */
export function readCommitsOf(ask: ReadAsk, task: string): Readed {
  if (ask.name !== 'commits' || ask.query !== '')
    return { body: null, refused: 'that read was not one this machine answers' }
  const all =
    ask.task !== task
      ? []
      : Array.from({ length: 12 }, (_, at) => {
          const sha = createHash('sha1')
            .update(`${task}:${12 - at}`)
            .digest('hex')
          return {
            sha,
            short: sha.slice(0, 7),
            subject: `refunds: step ${12 - at}`,
            at: new Date(Date.UTC(2026, 11, 27, 9, 12 - at)).toISOString(),
          }
        })
  const said: CommitsSaid = {
    commits: all.slice(0, COMMITS_READ_MOST),
    more: all.length > COMMITS_READ_MOST,
    why: null,
  }
  return { body: JSON.stringify(said), refused: null }
}

/** A key's shape, as the machine's own cleaning finds one (`@tade/web`'s `screen.ts`), for a stand-in. */
const KEY_SHAPE =
  /\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sntry[su]_|AKIA|ASIA|AIza)[A-Za-z0-9_=+/-]{8,}/

/**
 * A `hunks` read of one file in a task's work, as a server's own Tade answers
 * it: the diff a test set (`<task>\n<path>`), as hunks, every line with a key's
 * shape withheld; a file with none an empty answer; a query it does not take
 * refused. What a stand-in for that Tade answers with, in any server's suite.
 */
export function readHunksOf(diffs: ReadonlyMap<string, string>, ask: ReadAsk): Readed {
  const query = new URLSearchParams(ask.query)
  const path = query.get('path') ?? ''
  const was = query.get('was')
  if (
    ask.name !== 'hunks' ||
    path === '' ||
    [...query.keys()].some((key) => key !== 'path' && key !== 'was')
  )
    return { body: null, refused: 'that read was not one this machine answers' }
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return {
      body: JSON.stringify(noHunks(path, was, 'that is not a file’s path inside its tree')),
      refused: null,
    }
  const diff = diffs.get(`${ask.task}\n${path}`) ?? ''
  const said = hunksFrom(diff, { path, was, cut: false }, (text) =>
    text
      .split('\n')
      .map((line) => (KEY_SHAPE.test(line) ? '…' : line))
      .join('\n'),
  )
  return { body: JSON.stringify(said), refused: null }
}

/** A unified diff of one file that gained these lines, as git writes one. */
export function diffAdding(path: string, lines: readonly string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    '',
  ].join('\n')
}

/**
 * A `settings` read, as a server's own Tade answers it: those of `settings.ts`'s
 * list a test set, each with its `was`, and nothing else it holds; a read that
 * names anything but the machine, or says anything in its query, refused.
 */
export function readSettingsOf(
  rows: ReadonlyMap<string, { value: string; fallback: string; was: string }>,
  ask: ReadAsk,
  happenings?: readonly string[],
): Readed {
  if (ask.name !== 'settings' || !settingsAsked(ask))
    return { body: null, refused: 'that read was not one this machine answers' }
  const said = settingsSaid(
    [...rows].map(([path, row]) => ({ path, ...row })),
    happenings,
  )
  return { body: JSON.stringify(said), refused: null }
}

/**
 * The Extensions page as a server's own Tade says it: a list of one that is on and one that is
 * off, and each one's own page, whose switch turns it off or opens what turning it on would do.
 */
function extensionsOf(query: string): PlainSaid {
  const at = new URLSearchParams(query).get('at') ?? ''
  const page = {
    page: 'extensions' as const,
    at,
    tabs: [],
    by: [],
    said: '',
    next: null,
    why: null,
    dropped: 0,
  }
  const row = {
    key: '',
    name: '',
    said: '',
    tone: '' as const,
    facts: [],
    long: '',
    cut: 0,
    url: '',
    to: null,
    file: null,
    presses: [],
  }
  const part = { key: '', title: '', said: '', blocks: [], rows: [], presses: [] }
  const all = [
    { at: 'extension/checks', name: 'Checks', said: 'Runs your tests and checks', on: true },
    { at: 'server/linear', name: 'Linear', said: 'Issues in Linear', on: false },
  ]
  const one = all.find((each) => at === `one/${each.at}`)
  if (one === undefined)
    return {
      ...page,
      at: '',
      parts: all.map((each) => ({
        ...part,
        key: each.on ? 'extensions' : 'off',
        title: each.on ? 'Extensions' : 'Off',
        list: true,
        rows: [
          {
            ...row,
            key: each.at,
            name: each.name,
            said: each.said,
            icon: each.on ? 'check' : 'globe',
            state: each.on ? 'On' : 'Off',
            to: { page: 'extensions' as const, at: `one/${each.at}` },
          },
        ],
      })),
    }
  const [kind = '', name = ''] = one.at.split('/')
  const press = { about: '', asks: [], sure: '', off: '', tade: '' }
  return {
    ...page,
    name: one.name,
    up: { at: '', words: 'Extensions' },
    parts: [
      {
        ...part,
        key: 'card',
        said: one.said,
        rows: [
          {
            ...row,
            key: 'switch',
            name: one.on ? 'On' : 'Off',
            switch: one.on,
            presses: [
              one.on
                ? {
                    ...press,
                    verb: 'tool',
                    words: 'Turn it off',
                    was: 'eon',
                    typed: { kind, name, on: false },
                    to: null,
                  }
                : {
                    ...press,
                    verb: 'enable',
                    words: 'Turn it on',
                    was: '',
                    typed: {},
                    to: { page: 'extensions' as const, at: `on/${one.at}` },
                  },
            ],
          },
        ],
      },
    ],
  }
}

/**
 * One of `pages.ts`'s reads, as a server's own Tade answers it, for a stand-in in any server's
 * suite: `notes` the notes a test set (each keyed as the window keys one), `plain` a settings
 * group of one row with its `was`, and the rest an answer of nothing that says so — never a key,
 * never a path. A read it does not take, or a query it would refuse, refused in words.
 */
export function readPagesOf(notes: readonly { text: string; at: string }[], ask: ReadAsk): Readed {
  const refused = { body: null, refused: 'that read was not one this machine answers' }
  const json = (said: unknown) => ({ body: JSON.stringify(said), refused: null })
  switch (ask.name) {
    case 'notes': {
      const asked = notesAsked(ask)
      if (asked === null) return refused
      const shown = notes
        .filter((one) => one.text.toLowerCase().includes(asked.find.toLowerCase()))
        .map((one) => ({
          key: `n${createHash('sha256').update(`${one.at}\n${one.text}`).digest('hex').slice(0, 16)}`,
          text: one.text,
          cut: 0,
          summary: null,
          scopes: [null],
          at: one.at,
          by: 'you',
          from: null,
        }))
      return json({ about: asked.about, projects: [], notes: shown, more: 0, why: null })
    }
    case 'plain': {
      const asked = plainAsked(ask)
      if (asked === null) return refused
      if (asked.page === 'extensions') return json(extensionsOf(asked.query))
      const press = {
        verb: 'set',
        words: 'Change',
        about: '',
        was: 's0agents',
        typed: { setting: 'agents.commit' },
        asks: [],
        sure: '',
        off: '',
        tade: '',
        to: null,
      }
      const row = {
        key: 'agents.commit',
        name: 'How agents commit',
        said: 'by path',
        tone: '',
        facts: [],
        long: '',
        cut: 0,
        url: '',
        to: null,
        file: null,
        presses: [],
        edit: { kind: 'line', value: 'by path', options: [], hint: '', press, sure: '', reset: '' },
      }
      return json({
        page: asked.page,
        at: new URLSearchParams(asked.query).get('at') ?? '',
        tabs: [],
        by: [],
        said: '',
        parts: [{ key: 'agents', title: 'Agents', said: '', blocks: [], rows: [row], presses: [] }],
        next: null,
        why: null,
        dropped: 0,
      })
    }
    case 'skills':
      return skillsAsked(ask) === null
        ? refused
        : json({ skills: [], commands: [], why: 'a stand-in lists no skills' })
    case 'answer': {
      const call = answerAsked(ask)
      return call === null
        ? refused
        : json({ call, says: 'not here', text: null, taken: 0, cut: 0 })
    }
    case 'chat find':
      return chatFindAsked(ask)
        ? json({ found: [], pages: [], next: null, to: null, why: null })
        : refused
    case 'chat page':
      return chatPageAsked(ask)
        ? json({ rows: [], older: null, newer: null, dropped: 0, why: null })
        : refused
    case 'said find':
      return saidFindAsked(ask) ? json({ found: [], behind: 0, why: null }) : refused
    case 'lists':
      return listsAsked(ask) === null ? refused : json({ sections: [], why: null })
    case 'comments': {
      const asked = commentsAsked(ask)
      return asked === null ? refused : json({ ...asked, sent: [], waiting: [], why: null })
    }
    default:
      return refused
  }
}

/**
 * A `tree` read, as a server's own Tade answers it for `task`'s twelve commits (`readCommitsOf`),
 * and a `usage` read of a window nothing ran in: for a stand-in in any server's suite. A tree's
 * checks are `unknown` with nothing run, a commit is one of the twelve, a log no run named is
 * said not there, findings have no judge, and a project's reviews say why there are none.
 */
export function readTreesOf(ask: ReadAsk, task: string): Readed {
  const refused = { body: null, refused: 'that read was not one this machine answers' }
  const json = (said: unknown) => ({ body: JSON.stringify(said), refused: null })
  if (ask.name === 'usage') {
    const asked = usageAsked(ask)
    if (asked === null) return refused
    const label = (id: string) => id
    return json({
      window: asked.window,
      by: asked.by,
      windows: USAGE_WINDOWS.map((id) => ({ id, label: label(id) })),
      bys: USAGE_BY.map((id) => ({ id, label: label(id) })),
      over: `in ${asked.window}`,
      tokens: 0,
      usd: 0,
      usdExact: 0,
      usdEstimated: 0,
      usdListed: 0,
      priced: 'none',
      hasCost: false,
      tokensUnpriced: 0,
      usdOnPlan: 0,
      onPlan: 'none',
      usdAtList: 0,
      listPrice: 'none',
      tokensAtListUnrated: 0,
      runtime: { ms: 0, runs: 0, running: false, workingMs: 0, workingUnknown: 0 },
      rows: [],
      more: 0,
      split: { cacheRead: 0, cacheWrite: 0, output: 0, input: 0, unsplit: 0, fromCache: null },
      days: [],
      hours: [],
      led: null,
      activity: {
        turns: 0,
        longestTurnMs: null,
        turnsTimed: 0,
        failedTurns: 0,
        stoppedTurns: 0,
        agents: 0,
        compactions: 0,
        questions: 0,
        messages: 0,
        commits: 0,
        added: 0,
        removed: 0,
      },
      plans: [],
      keys: [],
      budgets: [],
      why: null,
    })
  }
  if (ask.name !== 'tree') return refused
  const asked = treeAsked(ask)
  if (asked === null) return refused
  const rest = asked.rest
  switch (asked.kind) {
    case 'checks':
      if (rest.has('skip')) return refused
      return json({
        tree: null,
        checks: [],
        state: 'unknown',
        pending: '',
        unread: [],
        source: '',
        running: null,
        waiting: '',
        trouble: '',
        overruled: null,
        rev: 'c0',
        why: null,
      })
    case 'commit': {
      const sha = rest.get('sha') ?? ''
      const commits = JSON.parse(
        readCommitsOf({ ...ask, name: 'commits', query: '' }, task).body ?? '{}',
      ) as CommitsSaid
      const one = asked.task === task ? commits.commits.find((each) => each.sha === sha) : undefined
      return json({
        commit:
          one === undefined
            ? null
            : {
                sha: one.sha,
                at: one.at,
                subject: one.subject,
                task,
                files: 0,
                added: 0,
                removed: 0,
              },
        files: [],
        all: 0,
        added: 0,
        removed: 0,
        from: 0,
        why: one === undefined ? 'there is no such commit' : null,
      })
    }
    case 'log':
      return json({
        words: '',
        from: 0,
        skip: 0,
        next: null,
        before: null,
        bytes: null,
        mark: '',
        going: false,
        cut: 0,
        why: 'no run wrote that log',
      })
    case 'findings':
      return json({
        findings: [],
        all: 0,
        open: 0,
        from: 0,
        judge: 'none',
        read: null,
        part: '',
        trouble: '',
        why: 'nothing here reads changes',
      })
    case 'reviews':
      return json({
        reviews: [],
        more: 0,
        one: 'review',
        many: 'reviews',
        why: 'no forge is read here',
      })
    default:
      return refused
  }
}
