import { randomUUID } from 'node:crypto'
import {
  afterGates,
  CATCH_UP_SAYS,
  type CatchUpAct,
  type ChannelOwner,
  catchUpWrites,
  channelIdFor,
  channelOf,
  channelOwners,
  chatNumberOf,
  DEFAULT_PLACE,
  FOLLOW_KINDS,
  type FollowKind,
  foldOf,
  GATE_READS,
  HERE,
  mayHearPlace,
  mayHearThread,
  newestLine,
  type OldChatThread,
  orchestratorAbout,
  orchestratorOfThread,
  ownerId,
  ownerSaid,
  PLACE_LINES,
  type PlaceKey,
  type Places,
  perCompany,
  placeKey,
  placesFrom,
  postsElsewhere,
  type QuietThread,
  readTo,
  type ScheduleHome,
  STOPPED_READS,
  TADE,
  type TadeEvent,
  type TalkIn,
  THREAD_READS,
  type Thread,
  type ThreadAsked,
  type ThreadFold,
  ThreadFolder,
  type ThreadKey,
  threadAgentOf,
  threadArea,
  threadIs,
  threadKind,
  type Waiting,
  waitingThreads,
} from '@tade/core'
import type { SkillSaid } from '@tade/harnesses-core'
import { NotThere } from '@tade/web'
import {
  answered,
  type CardUp,
  type CatchingUp,
  cardInFront,
  caughtFrom,
  listed,
  putUp,
  settled,
  type UnreadView,
  undone,
} from '../catch-up.ts'
import { automationName, everyOf, parseCommand } from '../commands.ts'
import type { AgentWord, Frame, ThreadsFacts } from '../frame.ts'
import {
  type AppState,
  boxDraft,
  channelTypedInto,
  nextThreadSort,
  ORCHESTRATOR_TAB,
  openBox,
  openSchedule,
  projects,
  streamed,
  threadTypedInto,
  withoutFirst,
} from '../model.ts'
import { channelOwnerItems, type MenuSubject, menuPanel } from '../panels/menu/state.ts'
import { ownerPicked, type PromptPanel, promptPanel } from '../panels/small/state.ts'
import type { AskedLine, InThread } from '../transcript.ts'
import { AUTOMATIONS_ACTIONS } from '../view/automations.ts'
import { calledName } from '../view/channel-stream.ts'
import { firstUnreadAt, newestSaid } from '../view/thread-list.ts'
import { DRAFT_MODEL, placeOpen, sortOf, THREADS_ACTIONS } from '../view/threads.ts'
import { beginsKey } from '../view/unread-threads.ts'
import { type AgentWords, agentWordsThrough } from './agent-words.ts'
import {
  type Actions,
  flash,
  type Menus,
  notify,
  type Prompts,
  type Subject,
  type Wiring,
  why,
} from './context.ts'
import { askedLines, inThread, saidBy } from './thread-asked.ts'
import type { ThreadFileWords } from './thread-file-words.ts'

/** What `/notify` was told: `all`, `asks`, `off` (or `none`, `mute`), or `channel` (`''`); null for anything else. */
export function notifyNamed(text: string): '' | 'all' | 'asks' | 'none' | null {
  const word = text.trim().toLowerCase()
  if (word === 'all' || word === 'every' || word === 'every reply') return 'all'
  if (word === 'asks' || word === 'ask' || word === 'only when it asks') return 'asks'
  if (word === 'off' || word === 'none' || word === 'mute') return 'none'
  if (word === 'channel' || word === 'as its channel') return ''
  return null
}

/** The commands about a thread a device may type in one (`commandFrom`): those of `commands.ts`'s `threadActions`. */
const THREAD_COMMANDS: ReadonlySet<string> = new Set([
  '/task',
  '/agent',
  '/link',
  '/move',
  '/summary',
  '/pin',
  '/mute',
  '/notify',
  '/fresh',
  '/rename',
  '/archive',
  '/channel',
  '/owner',
  '/every',
  '/watch',
])

/** What `/notify` says it did. */
const NOTIFY_TOLD: Record<'' | 'all' | 'asks' | 'none', string> = {
  '': 'It tells you as its channel does.',
  all: 'It tells you of every reply.',
  asks: 'It tells you only when it asks.',
  none: 'Muted: its questions still reach the Inbox.',
}

// The Threads place (THREADS.md §3): what is said about one subject, kept in
// one place, and every project a section with a default thread of its own.
//
// **A fold, kept, and never a store.** The threads are `@tade/core`'s
// `ThreadFolder` over the whole journal's thread lines (`THREAD_READS`), read
// once with the journal's own reader a page a turn and added to as the beat
// brings lines — a new line costs a route and a push, never the journal again.
// Where they live is the fold of the place lines (`placesFrom`), which only a
// person writes. Nothing here is remembered that the journal does not say.
//
// **What the person tells is a journal line, written here**: a channel made,
// renamed, archived; a thread pinned, muted, followed, linked, seen; a topic
// started. Each through the one door (`log.append`), with `by` saying whose,
// so a channel the orchestrator made is never read as the person's.
//
// **Asked while somebody looks, a push needs a task's route, or the hourly
// archive sweeps**: the place open, the Inbox's links, a subscribed phone, or
// that sweep. Nothing is read for anybody else, and the first read waits for
// the window to be up (`Live.start`), never the first frame.

/** How many lines of the journal one turn of the event loop reads. */
const PAGE = 2_000

/** How often what each thread runs on and how its agent stands are asked again, at most. */
export const FIGURES_MS = 2_000

/** How long after a read that failed it is tried again: never once a frame against a broken journal. */
export const READ_AGAIN_MS = 30_000

/** How long after a key somebody is taken to be looking at the thread they have open. */
const LOOKING_MS = 2 * 60_000

/** How many of a channel's messages have their words read from their threads' files, the newest. */
const ROOTS_READ = 100

/** A turn of the event loop, so a key or a frame is answered between two pages. */
const aTurn = () => new Promise<void>((resolve) => setImmediate(resolve))
/** How many of the history's lines are folded before keys and frames have their turn. */
const FOLDED_A_TURN = 2_000

/** Every kind of line the place reads, thread lines and place lines alike. */
const READS: readonly string[] = [
  ...new Set<string>([...THREAD_READS, ...PLACE_LINES, ...STOPPED_READS]),
]
/** Runs beginning and ending: kept for work made in a thread alone, a few of some 60,000 lines. */
const RUNS: ReadonlySet<string> = new Set(STOPPED_READS)
const READ: ReadonlySet<string> = new Set(READS)
/** And whether a gate holds a finish, so it is said where its gate let go of it. */
const READ_FIRST: readonly string[] = [...new Set([...READS, ...GATE_READS])]

/** What the Threads place hands the frame. */
export type ThreadsShown = ThreadsFacts

export interface ThreadsDeps {
  /** What waits (`Decisions.waiting`): each thread counts what in it waits on the person. */
  waiting(): readonly Waiting[]
  /** The same waiting, from decision records alone (`Decisions.forThreads`), for the archive. */
  archiveWaiting(): readonly Waiting[]
  /**
   * Start an agent on the person's words, as `+ New agent` does (`Agents.startAsked`):
   * what `/task` makes before saying the thread is its. Absent, `/task` says it cannot.
   */
  startTask?(req: { project: string; words: string; by: string; asked: string }): Promise<{
    id: string
  }>
  /**
   * Ask the orchestrator for a summary of a thread (`ThreadTalk.summarise`):
   * what `/summary` does, and it files the summary itself. Absent, `/summary` says it cannot.
   */
  summarise?(thread: string): Promise<unknown>
  /**
   * Start a topic's own agent, or bring back the one it had, told `prompt` (`threadAgentIn`):
   * what `/agent` from a device does. What it did, in words; absent, it says it cannot.
   */
  startAgent?(thread: string, prompt: string): Promise<string>
  /**
   * Start a topic's own agent fresh, told only the thread (`freshThreadAgent`):
   * what `/fresh` does. Answers what it did, in words; absent, `/fresh` says it cannot.
   */
  fresh?(thread: string): Promise<string>
  /**
   * What an agent said, out of its own record (`agent-words.ts`); absent, read through the
   * window's door to agents' records, and null where it has none.
   */
  words?: AgentWords | null
  /**
   * The words of a thread's replies, out of its own file (`thread-file-words.ts`): what a
   * `said_back` keeps only by its number. Absent or null, a reply says it could not be read.
   */
  replies?: ThreadFileWords | null
  /**
   * The chats from before threads (`oldChats`), each a thread in `#general`
   * under Older (THREADS-FLOW.md §4.8). Read once, beside the journal; absent,
   * there are none.
   */
  oldChats?(): Promise<readonly OldChatThread[]>
  /**
   * Make a schedule (`Schedules.set`), as the person: what `/every`, `/watch`
   * and the Automations tab's buttons make, posting where they were said.
   * Absent, they say they cannot. Answers with what it made, in words.
   */
  schedule?(req: AutomationRequest): Promise<string>
  /**
   * Begin a thread in a channel with what was typed there (`ThreadTalk.start`): written, and whoever
   * it mentions asked. Its key. Absent, nothing can be sent in a channel.
   */
  begin?(req: {
    channel: string
    text: string
    model?: string
    /** Whom it asks, by id, where the line says (`whoAnswers`'s `picked`); absent, its words do. */
    to?: readonly string[]
    skill?: SkillSaid
  }): Promise<string>
  /** Ask again what nobody in a thread could answer (`ThreadTalk.retry`). */
  retry?(thread: string): Promise<void>
  /** A thread's own file, read once for the words of the message it hangs from. */
  wordsIn?(thread: string): Promise<readonly { n: number; text: string }[]>
  /** What is known now of the work made in the drawn thread. */
  beside?(thread: Thread): Pick<ThreadsShown, 'jobs' | 'live'>
  /** How many an orchestrator answers before a question put to it, by the question's line. */
  ahead?(to: string, line: number): number
  /** The threads an orchestrator is on now, and what it does there (`ThreadTalk.atWork`). */
  talks?(): ReadonlyMap<string, TalkIn>
  /** The mark under each message of a channel and of the open thread, by its line (`marksOf`). */
  marks?(
    threads: readonly Thread[],
    channel: PlaceKey,
    open: Thread | undefined,
  ): NonNullable<ThreadsShown['marks']>
  /** Stop the agents of topics about to be another orchestrator's, those that run. */
  letGo?(threads: readonly string[]): Promise<void>
  /**
   * What each topic, each channel and the draft runs on, and how each topic's
   * agent stands (`thread-more.ts`, the lanes): what the chips and rows say.
   * Absent, they say nothing of either.
   */
  figures?(
    fold: ThreadsShown['fold'],
    channels: readonly string[],
    draft: string | null,
  ): {
    models: ThreadsShown['models']
    agents: ThreadsShown['agents']
    doing?: ThreadsShown['doing']
    called?: ThreadsShown['called']
  }
}

/** A schedule `/every` or `/watch` asks for: the part of `ScheduleRequest` they say. */
export interface AutomationRequest {
  name: string
  project: string
  said: string
  by: 'you'
  when?: { every: string; times?: string[]; on?: string[] }
  ask?: string
  watch?: string
  found?: 'ask'
  posts: { place?: string; thread?: string }
}

/**
 * Where an automation made in a place or a thread posts (THREADS.md §3.7): in
 * a thread, into that thread; in a place, a thread of its own each run there.
 */
export function postsHere(where: string): { place?: string; thread?: string } {
  return placeKey(where) !== null ? { place: where, thread: 'new' } : { thread: where }
}

export class Threads implements Subject {
  private readonly wire: Wiring
  private readonly deps: ThreadsDeps
  /**
   * Run another subject's action by name, as a press does (`Router.run`): set by
   * the window once its router is made, after this; `/` opens Find through it.
   */
  run: ((action: string) => Promise<void> | void) | null = null
  /** Open a file said with words in a thread, by its id: the window's, as it opens any file. */
  opensFile: ((id: string) => Promise<void>) | null = null
  /** Whether an open thread is drawn beside its channel, and so read while the line is the channel's: the window's own width. */
  beside: () => boolean = () => false
  /** The words of messages the journal keeps only by number, by thread: read once, since a message never changes. */
  private roots: ReadonlyMap<string, string> = new Map()
  private readonly rootsAsked = new Set<string>()
  private begins: ReadonlyMap<string, string> = new Map()
  private readonly beginsAsked = new Set<string>()
  /** Every line read and heard, oldest first: what the places are folded from. */
  private lines: TadeEvent[] = []
  private folder: ThreadFolder | null = null
  /** The lines heard while the history was being read and folded. */
  private early: TadeEvent[] = []
  private places: Places | null = null
  /** How many place lines the places were last folded from. */
  private placeLines = -1
  private reading: Promise<void> | null = null
  private failed: string | null = null
  /** When the last read failed (ms), so the next waits `READ_AGAIN_MS`. */
  private failedAt = Number.NEGATIVE_INFINITY
  private kept: {
    seq: number
    placeLines: number
    waiting: readonly Waiting[]
    projects: string
    minute: number
    shown: ThreadsShown
  } | null = null

  private readonly words: AgentWords | null
  /** The chats from before threads, as read once; none until then, and none where the read failed. */
  private chats: readonly OldChatThread[] = []
  private chatsRead: 'no' | 'reading' | 'read' = 'no'
  /** When the old chats were last read and failed (ms), so the next waits `READ_AGAIN_MS`. */
  private chatsFailedAt = Number.NEGATIVE_INFINITY

  constructor(wire: Wiring, deps: ThreadsDeps) {
    this.wire = wire
    this.deps = deps
    this.words = deps.words !== undefined ? deps.words : agentWordsThrough(wire, wire.opts.work)
  }

  /**
   * Whether a line is this Tade's person's (THREADS.md §3.6): on a team's
   * Tade Server the owner's Tade reads the whole journal (`journalFor`), but
   * its places and threads are the owner's alone — another member's channels,
   * topics and Slack threads are theirs. A line naming nobody is the owner's,
   * as every line a laptop carried over is; on a laptop every line is.
   */
  private mine(event: TadeEvent): boolean {
    const scope = this.wire.opts.client.scope
    return scope === null || event.for == null || event.for === scope.user
  }

  /** A line heard from the journal as it is written: added when the history has been read. */
  heard(event: TadeEvent): void {
    if (!READ.has(event.type) || !this.mine(event)) return
    if (this.folder === null) {
      // Written while the history is being folded: kept, and added once it has been.
      if (this.reading !== null) this.early.push(event)
      return
    }
    if (RUNS.has(event.type) && !(event.task && this.folder.madeHere(event.task))) return
    // Heard twice where it was written here (`told`, then the subscription): held once, in order.
    const before = this.lines.findLastIndex((one) => one.seq <= event.seq)
    if (this.lines[before]?.seq === event.seq) return
    this.lines.splice(before + 1, 0, event)
    this.folder.add(event)
    this.settle()
    // Said in the thread somebody is looking at now: seen as it is drawn, never a dot beside it.
    if (event.type !== 'said_back' || event.detail.thread !== this.drawn()) return
    const { lastKeyAt } = this.wire.state
    if (lastKeyAt !== null && this.wire.now() - lastKeyAt < LOOKING_MS) this.seen()
  }

  /** The thread on screen, by its key: the one the line is in, or drawn beside its channel. */
  drawn(): string | null {
    const { side, threads } = this.wire.state
    // A card is not its thread drawn: what is said there while it is in front is not seen on it.
    const typed = threads.thread === null ? null : threadTypedInto(this.wire.state)
    if (typed !== null) return typed
    return side === 'threads' && this.beside() && threads.wide !== true
      ? this.wire.state.threads.thread
      : null
  }

  /**
   * The chats from before threads, read once and folded in when they come; a
   * read that failed is said at the machine and tried again after
   * `READ_AGAIN_MS`, and until then they are not drawn — never drawn as none
   * having been there, which the note says.
   */
  private readChats(): void {
    const read = this.deps.oldChats
    if (read === undefined || this.chatsRead !== 'no') return
    if (this.wire.now() - this.chatsFailedAt < READ_AGAIN_MS) return
    this.chatsRead = 'reading'
    void read().then(
      (chats) => {
        this.chats = chats
        this.chatsRead = 'read'
        this.kept = null
        this.wire.draw()
      },
      (err: unknown) => {
        this.chatsRead = 'no'
        this.chatsFailedAt = this.wire.now()
        this.wire.note(
          new Error(`threads: the chats from before threads could not be read: ${why(err)}`),
        )
      },
    )
  }

  /** The whole journal's thread lines, read a page a turn; once, and again only after a failure. */
  private read(): void {
    this.readChats()
    if (this.reading !== null || this.folder !== null) return
    if (this.wire.now() - this.failedAt < READ_AGAIN_MS) return
    const client = this.wire.opts.client
    this.reading = (async () => {
      const lines: TadeEvent[] = []
      const made = new Set<string>()
      try {
        await aTurn()
        for await (const page of client.eventPages({ types: READ_FIRST as never }, PAGE)) {
          for (const line of page) {
            if (!this.mine(line)) continue
            if (line.type === 'conversation_attached' && line.task) made.add(line.task)
            if (RUNS.has(line.type) && !made.has(line.task ?? '')) continue
            lines.push(line)
          }
          await aTurn()
        }
      } catch (err) {
        this.early = []
        this.failed = `could not read the threads from the journal: ${why(err)}`
        this.failedAt = this.wire.now()
        this.reading = null
        this.wire.draw()
        return
      }
      this.failed = null
      const said = this.wire.live?.afterGates(lines) ?? afterGates(lines, this.wire.now())
      await aTurn()
      this.lines = said.events.filter((line) => READ.has(line.type))
      const places = placesFrom(this.lines)
      const folder = new ThreadFolder(places, this.schedules())
      for (const [at, line] of this.lines.entries()) {
        if (at % FOLDED_A_TURN === 0) await aTurn()
        folder.add(line)
      }
      this.places = places
      this.placeLines = this.countPlaceLines()
      this.folder = folder
      for (const line of this.early.splice(0)) this.heard(line)
      this.wire.draw()
    })()
  }

  private countPlaceLines(): number {
    return placeLinesIn(this.lines).n
  }

  /**
   * The schedules, so a finding is homed in its schedule's project. One that
   * cannot be read leaves its findings in no channel and says why: a finding
   * in the wrong place is worse said than silent.
   */
  private schedules(): ScheduleHome[] {
    try {
      return this.wire.opts.client.schedules().map((one) => ({
        id: one.id,
        project: one.project,
        name: one.name,
        does: one.does.kind,
        ...(one.posts ? { posts: one.posts } : {}),
      }))
    } catch (err) {
      this.wire.note(
        new Error(
          `threads: the schedules could not be read, so their findings are in no channel until filed: ${why(err)}`,
        ),
      )
      return []
    }
  }

  /**
   * The places as told now, for a device's read and verbs (`thread-reads.ts`),
   * or null while the journal is being read.
   */
  placesTold(): Places | null {
    return this.placesNow()
  }

  /** What an agent said, as the last look at its record found it (`AgentWords.of`); null not read yet, or nothing reads records here. */
  wordsOf(agent: string): readonly AgentWord[] | null {
    return this.words?.of(agent) ?? null
  }

  /** The places as told now: folded again only when a place line came in. */
  private placesNow(): Places | null {
    if (this.folder === null) return null
    const count = this.countPlaceLines()
    if (this.places === null || count !== this.placeLines) {
      this.places = placesFrom(this.lines)
      this.placeLines = count
      this.folder.tell(this.places)
    }
    return this.places
  }

  /**
   * Every thread, the area and the Inbox's links, folded once per line, place
   * line, Inbox change and minute (unread and Older move with the clock); null
   * while the journal is being read.
   */
  /** Whose a thread is, by the orchestrator's id (`orchestratorOfThread`): who answers in it. */
  whose(thread: string): string {
    const { config, client } = this.wire.opts
    if (!perCompany(config)) return TADE
    return orchestratorOfThread(config, this.whichIs(thread), client.owners)
  }

  /** Who said the line `seq`, where it was read; null where it was not. */
  whoSaid(seq: number): string | null {
    const event = this.lines.findLast((one) => one.seq === seq)
    return event === undefined ? null : saidBy(event)
  }

  /** What was said in the threads an orchestrator may hear of, for its record read back. */
  async asked(id: string): Promise<AskedLine[]> {
    const shown = await this.ready()
    const { config, client } = this.wire.opts
    return askedLines(this.lines, shown, {
      thread: (key) => this.hears(id, key),
      place: (key) => mayHearPlace(config, id, key, client.owners),
    })
  }

  /** The thread the line `seq` asked an orchestrator in; null for one it may not hear of. */
  async askedIn(id: string, thread: string, seq: number): Promise<InThread | null> {
    const shown = await this.ready()
    if (!this.hears(id, thread)) return null
    const { config, client } = this.wire.opts
    return inThread(thread, seq, shown, (place) => mayHearPlace(config, id, place, client.owners))
  }

  /** Whether an orchestrator may hear of a thread (`mayHearThread`). */
  hears(id: string, thread: string): boolean {
    const { config, client } = this.wire.opts
    return mayHearThread(config, id, this.whichIs(thread), client.owners)
  }

  /** A thread as whose it is is asked: with its project and home, as the fold has them. */
  private whichIs(key: string): ThreadAsked {
    const one = this.shown()?.fold.byKey.get(key)
    if (one) return { key, project: one.project, home: one.home }
    const is = threadIs(key)
    return { key, project: is.startsWith('here') ? null : (is.split('/')[0] ?? null) }
  }

  /** Whether a project's schedule may post in a place or a thread (`postsElsewhere`). */
  private mayPost(where: string, project: string): boolean {
    const { config, client } = this.wire.opts
    return !postsElsewhere(config, { project, posts: postsHere(where) }, client.owners)
  }

  /** Whether a project's work may be made in a thread: where several orchestrators are, its own one's. */
  private mayTake(thread: string, project: string): boolean {
    const { config } = this.wire.opts
    return !perCompany(config) || orchestratorAbout(config, project) === this.whose(thread)
  }

  /** The topics a line would take from one orchestrator and give another, by their keys. */
  private changesHands(type: string, detail: Record<string, unknown>): string[] {
    if (type !== 'place_owned' && type !== 'thread_moved') return []
    const { config, client } = this.wire.opts
    if (!perCompany(config)) return []
    const { owners } = client
    const idOf = (owner: string | null | undefined) => ownerId(config, owner ?? null)
    if (type === 'place_owned') {
      const place = placeKey(detail.place)
      if (place === null || idOf(owners.place(place)) === idOf(ownerSaid(detail.owner))) return []
      return owners.homedIn(place)
    }
    if (type !== 'thread_moved' || typeof detail.thread !== 'string') return []
    const into = typeof detail.into === 'string' ? owners.place(detail.into) : null
    return idOf(owners.topic(detail.thread)) === idOf(into) ? [] : [detail.thread]
  }

  shown(): ThreadsShown | null {
    this.read()
    const folder = this.folder
    const places = this.placesNow()
    if (folder === null || places === null) return null
    const waiting = this.deps.waiting()
    const open = projects(this.wire.state)
    const key = open.join('\n')
    const minute = Math.floor(this.wire.now() / 60_000)
    const kept = this.kept
    if (
      kept !== null &&
      kept.seq === folder.seq &&
      kept.placeLines === this.placeLines &&
      kept.waiting === waiting &&
      kept.projects === key &&
      kept.minute === minute
    ) {
      return kept.shown
    }
    const fold = folder.finish({
      places,
      projects: open,
      waiting,
      chats: this.chats,
      now: this.wire.now(),
    })
    const shown: ThreadsShown = {
      area: threadArea(fold, places),
      fold,
      links: waitingThreads(waiting, fold),
    }
    this.kept = {
      seq: folder.seq,
      placeLines: this.placeLines,
      waiting,
      projects: key,
      minute,
      shown,
    }
    return shown
  }

  /**
   * The fold alone, for what reads the threads with nobody looking: nothing a page is drawn from is
   * built. `asks` is called only once there is something to fold: what waits is not free to work out.
   */
  private foldUnseen(asks: () => readonly Waiting[]): ThreadFold | null {
    this.read()
    const places = this.placesNow()
    if (this.folder === null || places === null) return null
    return this.folder.finish({
      places,
      waiting: this.kept?.waiting ?? asks(),
      chats: this.chats,
      now: this.wire.now(),
    })
  }

  /** `ready`, for an act nobody is looking at (`unansweredSaid`): the fold, and no page's collections. */
  async readyUnseen(): Promise<ThreadFold> {
    const asks = () => this.deps.archiveWaiting()
    const first = this.foldUnseen(asks)
    if (first !== null) return first
    if (this.reading !== null) await this.reading
    const fold = this.foldUnseen(asks)
    if (fold === null) throw new Error(this.failed ?? 'the threads could not be read')
    return fold
  }

  /**
   * The quiet threads for the hourly archive, as the core's rule reads them.
   * Out of the kept fold, with only what moved since worked out again; no
   * area, Inbox links or figures are built, and what waits comes from decision
   * records rather than the away view's collections, counted beside the fold so
   * what a page draws as waiting is not changed by it.
   */
  forArchive(): QuietThread[] | null {
    let waits: readonly Waiting[] | null = null
    const asks = () => {
      waits ??= this.deps.archiveWaiting()
      return waits
    }
    const fold = this.foldUnseen(asks)
    const places = this.placesNow()
    if (fold === null || this.folder === null || places === null) return null
    const pins = new Set(places.pinned)
    // Only a channel pin protects its threads, as the area's pinned places did; a project pin does not.
    const pinned = new Set(places.channels.filter((one) => pins.has(one.key)).map((one) => one.key))
    const waitingIn = this.folder.waitingIn(asks())
    // Only what a channel shows can go quiet in one: a project's own tasks and findings are in
    // none, and archiving each of them wrote 29,360 lines nobody could see into one journal.
    const filed = fold.threads.filter((one) => one.channels.length > 0)
    return filed.map((one) => ({
      key: one.key,
      home: one.home,
      last: one.last,
      pinned: one.pinned,
      archived: one.archived,
      waiting: waitingIn.get(one.key) ?? 0,
      channelPinned: pinned.has(one.home),
    }))
  }

  /**
   * The thread a task's lines go to, without finishing the whole fold for a
   * push. Null until the journal's routing lines have been read: a guessed
   * task thread could send a reply into the wrong conversation.
   */
  threadOfTask(task: string): ThreadKey | null {
    this.read()
    return this.folder?.threadOfTask(task) ?? null
  }

  facts(): Partial<Frame> {
    const state = this.wire.state
    // Asked only while the place is open or the Inbox draws its links: never for nobody.
    if (state.side !== 'threads' && state.side !== 'decisions') return {}
    const shown = this.shown()
    if (shown === null) return { threads: { loading: this.failed ?? 'reading the threads…' } }
    const said = this.saidIn()
    const replies = this.repliesIn(shown)
    return {
      threads: {
        ...this.figured(shown),
        ...(said === null ? {} : { said }),
        ...(replies === null ? {} : { replies }),
      },
    }
  }

  /**
   * The fold with what the side and the rows read beside it: when each thread
   * was last seen (RECENT), what each runs on and how each agent stands. The
   * figures are asked once per fold and draft, never once per frame.
   */
  private figured(shown: ThreadsShown): ThreadsShown {
    const seen = new Map<string, number>()
    for (const [key, told] of this.places?.threads ?? [])
      if (told.lookedAt !== undefined) seen.set(key, told.lookedAt)
    const draft = this.wire.state.threads.draft
    const draftKey = draft ? `${draft.place}\n${draft.model ?? ''}` : null
    const at = Math.floor(this.wire.now() / FIGURES_MS)
    if (
      this.figures?.shown !== shown ||
      this.figures.draft !== draftKey ||
      this.figures.at !== at
    ) {
      const channels = [...shown.area.channels, ...shown.area.archived].map((one) => one.key)
      const got = this.deps.figures?.(
        shown.fold,
        channels,
        draft ? `${draft.model ?? ''}\0${draft.place}` : null,
      )
      const all = this.ownersNow()
      const owners = all && {
        all,
        of: new Map(shown.fold.threads.map((one) => [one.key, this.whose(one.key)])),
      }
      this.figures = { shown, draft: draftKey, at, got: got ?? null, owners }
    }
    const got = this.figures.got
    const roots = this.rootsIn(shown)
    const begins = this.beginsIn(shown)
    const open = drawnThread(this.wire.state)
    const thread = open === null ? undefined : shown.fold.byKey.get(open)
    if (got !== null && thread !== undefined && got.thread !== open) {
      got.thread = open
      got.beside = this.deps.beside?.(thread) ?? {}
    }
    const place = placeOpen(this.wire.state) as PlaceKey
    const on = `${place}\n${open ?? ''}`
    if (got !== null && this.deps.marks && got.marks?.on !== on)
      got.marks = { on, of: this.deps.marks(shown.fold.threads, place, thread) }
    const here = shown.fold.threads.filter((one) =>
      one.channels.includes(placeOpen(this.wire.state) as PlaceKey),
    )
    const shownNow = thread === undefined || here.includes(thread) ? here : [...here, thread]
    const asked = shownNow.flatMap((one) => one.asks.filter((ask) => ask.failed === undefined))
    const talks = this.deps.talks?.()
    const turns =
      asked.length > 0 ||
      shownNow.some((one) => talks?.has(one.key)) ||
      [...(got?.agents ?? [])].some(([, how]) => how === 'working') ||
      shownNow.some((one) => one.agents.some((task) => got?.called?.get(task) === 'working'))
    const ahead = new Map<number, number>()
    for (const ask of asked) {
      const waits = ask.to.includes('/') ? 0 : (this.deps.ahead?.(ask.to, ask.seq) ?? 0)
      if (waits > 0) ahead.set(ask.seq, waits)
    }
    return {
      ...shown,
      seen,
      ...(roots.size > 0 ? { roots } : {}),
      ...(begins === null ? {} : { begins }),
      ...(turns ? { thinking: true as const } : {}),
      ...(ahead.size > 0 ? { ahead } : {}),
      ...(talks && talks.size > 0 ? { talks } : {}),
      ...(thread !== undefined ? (got?.beside ?? {}) : {}),
      ...(got?.marks ? { marks: got.marks.of } : {}),
      ...(got?.models ? { models: got.models } : {}),
      ...(got?.agents ? { agents: got.agents } : {}),
      ...(got?.doing ? { doing: got.doing } : {}),
      ...(got?.called ? { called: got.called } : {}),
      ...(this.figures.owners ? { owners: this.figures.owners } : {}),
    }
  }

  /**
   * The words of the open channel's messages that the journal keeps only by number — what Tade said
   * in a thread it began — read from each thread's file once, and never in the frame.
   */
  private rootsIn(shown: ThreadsShown): ReadonlyMap<string, string> {
    const read = this.deps.wordsIn
    const place = placeOpen(this.wire.state) as PlaceKey
    if (read === undefined || this.wire.state.side !== 'threads') return this.roots
    const all = this.wire.state.threads.all
    const rows = new Set(all === undefined ? [] : listed(all, shown))
    const need = shown.fold.threads.filter(
      (one) =>
        (one.channels.includes(place) || rows.has(one)) &&
        one.root?.says === '' &&
        one.root.n !== undefined &&
        !this.rootsAsked.has(one.key),
    )
    if (need.length === 0) return this.roots
    const asked = need.slice(0, ROOTS_READ)
    for (const one of asked) this.rootsAsked.add(one.key)
    void Promise.all(
      asked.map(async (one): Promise<[string, string]> => {
        const words = await read(one.key).catch((err: unknown) => {
          // Asked again the next time its channel is drawn afresh; its title stands meanwhile.
          this.rootsAsked.delete(one.key)
          this.wire.note(err)
          return []
        })
        return [one.key, words.find((word) => word.n === one.root?.n)?.text ?? '']
      }),
    ).then((found) => {
      this.roots = new Map([...this.roots, ...found.filter(([, text]) => text !== '')])
      this.wire.draw()
    })
    return this.roots
  }

  /**
   * How the newest message of each thread in the list of every channel's begins, where the journal
   * keeps only its number: read from its file once for each message, and never in the frame.
   */
  private beginsIn(shown: ThreadsShown): ReadonlyMap<string, string> | null {
    const read = this.deps.wordsIn
    const { side, threads } = this.wire.state
    if (read === undefined || side !== 'threads' || !threads.all || threads.all.catching)
      return null
    const need = listed(threads.all, shown).flatMap((one) => {
      const last = newestSaid(one)
      if (last === null || last.says !== '' || last.n === undefined) return []
      const at = beginsKey(one.key, last.n)
      return this.beginsAsked.has(at) ? [] : [{ at, thread: one.key, n: last.n }]
    })
    if (need.length === 0) return this.begins
    const asked = need.slice(0, ROOTS_READ)
    for (const one of asked) this.beginsAsked.add(one.at)
    void Promise.all(
      asked.map(async ({ at, thread, n }): Promise<[string, string]> => {
        const words = await read(thread).catch((err: unknown) => {
          this.wire.note(err)
          return []
        })
        return [at, words.find((word) => word.n === n)?.text ?? '']
      }),
    ).then((found) => {
      this.begins = new Map([...this.begins, ...found.filter(([, text]) => text !== '')])
      this.wire.draw()
    })
    return this.begins
  }

  private figures: {
    shown: ThreadsShown
    draft: string | null
    at: number
    got: {
      models: ThreadsShown['models']
      agents: ThreadsShown['agents']
      doing?: ThreadsShown['doing']
      called?: ThreadsShown['called']
      beside?: Pick<ThreadsShown, 'jobs' | 'live'>
      marks?: { on: string; of: NonNullable<ThreadsShown['marks']> }
      thread?: string | null
    } | null
    owners: NonNullable<ThreadsShown['owners']> | null
  } | null = null

  /**
   * What the open thread's agent said, as the last look at its record found it: only for the
   * thread somebody has open, and never a record read in the frame (`AgentWords.of`).
   */
  private saidIn(): ThreadsShown['said'] | null {
    const key = this.wire.state.side === 'threads' ? this.wire.state.threads.thread : null
    if (this.words === null || key === null) return null
    const agent = agentOfThread(key)
    if (agent === null) return null
    return { thread: key, words: this.words.of(agent) }
  }

  /** The drawn thread's replies' words, where any of its lines keeps only its number. */
  private repliesIn(shown: ThreadsShown): ThreadsShown['replies'] | null {
    const key = drawnThread(this.wire.state)
    const replies = this.deps.replies ?? null
    if (replies === null || key === null) return null
    const lines = shown.fold.byKey.get(key)?.lines ?? []
    if (!lines.some((one) => one.says === '' && one.n !== undefined)) return null
    return { thread: key, words: replies.of(key) }
  }

  /** Write one told line as the person, and fold it in at once. */
  private tell(type: string, detail: Record<string, unknown>): Promise<TadeEvent> {
    return this.told(type, detail, 'you')
  }

  /**
   * Write one told line, as `by` — the person, or the orchestrator
   * (`thread-talk.ts`) — through the door every button here goes through,
   * and fold it in at once.
   */
  async told(
    type: string,
    detail: Record<string, unknown>,
    by: string,
    task: string | null = null,
  ): Promise<TadeEvent> {
    // An agent that heard one orchestrator's words never carries on for another: stopped before
    // the line that gives its thread on, so its next start is a new conversation (`threadAgentIn`).
    const moved = this.changesHands(type, detail)
    if (moved.length > 0) await this.deps.letGo?.(moved)
    const event = await this.wire.opts.client.log.append({
      type: type as never,
      task,
      detail: { ...detail, by },
    })
    // The subscription hears it too; a line already added is never added twice.
    this.heard(event)
    this.wire.draw()
    return event
  }

  /**
   * The threads once the journal has been read, for an act that must check
   * against them (`thread-talk.ts`); a read that failed is thrown in its words.
   */
  async ready(): Promise<ThreadsShown> {
    const first = this.shown()
    if (first !== null) return first
    // The one read in flight, which ends either way: a page a turn, then the fold or the failure.
    if (this.reading !== null) await this.reading
    const shown = this.shown()
    if (shown === null) throw new Error(this.failed ?? 'the threads could not be read')
    return shown
  }

  /**
   * The thread drawn, else the channel open — `#general` where none was chosen. Over the list of
   * every channel's threads it is the row the keys are on, or its card's: never the channel behind
   * it, so '' where there is neither.
   */
  private current(): string {
    const { all } = this.wire.state.threads
    const behind = all === undefined ? placeOpen(this.wire.state) : null
    return (
      this.drawn() ??
      behind ??
      cardInFront(this.wire.state.threads) ??
      (all?.catching ? '' : (all?.pick ?? ''))
    )
  }

  /** The list of every channel's threads, or a card, in front: nothing else of the place open. */
  private look(all: UnreadView): void {
    const { sorts, owned, wide, place } = this.wire.state.threads
    this.wire.put({
      ...this.wire.state,
      side: 'threads',
      threads: {
        place,
        thread: null,
        ...(sorts ? { sorts } : {}),
        ...(owned ? { owned } : {}),
        ...(wide ? { wide } : {}),
        all,
      },
    })
    this.wire.draw()
  }

  /** One answer at a time: a second press before the first is written was at a card already answered. */
  private answering = false

  /** The card in front, moved on where its thread was read, muted or archived somewhere else. */
  private settle(): void {
    const { all } = this.wire.state.threads
    if (this.answering || !all?.catching?.card) return
    const shown = this.shown()
    if (shown === null) return
    const now = settled(all.catching, shown.fold)
    if (now === all.catching) return
    const { threads } = this.wire.state
    this.wire.put({
      ...this.wire.state,
      threads: { ...threads, all: { ...all, catching: now } },
    })
  }

  /**
   * Catching up, `write` done and then where `next` says it goes — unless the person went
   * somewhere else meanwhile.
   */
  private async go(
    write: (catching: CatchingUp, card: CardUp | null) => Promise<string>,
    next: (catching: CatchingUp, said: string) => CatchingUp,
  ): Promise<void> {
    const was = this.wire.state.threads.all?.catching
    if (was === undefined || this.wire.state.threads.thread !== null || this.answering) return
    this.answering = true
    try {
      const said = await write(was, was.card)
      const { all, thread } = this.wire.state.threads
      if (all?.catching === was && thread === null) this.look({ ...all, catching: next(was, said) })
    } finally {
      this.answering = false
    }
  }

  /** A card's answer: only the card that was drawn where it was pressed, named by its last line. */
  private answer(answer: 'read' | 'kept', pressed: string): Promise<void> {
    return this.go(
      async (_was, card) => {
        if (card === null || (pressed !== '' && pressed !== `${card.upTo} ${card.thread}`))
          return ''
        const { thread, from, upTo } = card
        const act: CatchUpAct =
          answer === 'read' ? { act: 'read', thread, upTo } : { act: 'keep', thread, from }
        return (await this.catchUp(act)).said
      },
      (was, said) => {
        const fold = this.shown()?.fold
        return said === '' || fold === undefined ? was : answered(was, answer, fold, said)
      },
    )
  }

  /** The last answer taken back, its card in front again; or *Mark all as read*. */
  private async takeBack(): Promise<void> {
    const { all, thread } = this.wire.state.threads
    if (all === undefined || thread !== null) return
    if (all.catching) {
      const last = all.catching.done.at(-1)
      if (last === undefined) return
      return this.go(
        async () => {
          if (last.answer === 'read')
            await this.catchUp({ act: 'keep', thread: last.thread, from: last.from })
          return CATCH_UP_SAYS.undone
        },
        (was, said) => {
          const fold = this.shown()?.fold
          return fold === undefined ? was : undone(was, fold, said)
        },
      )
    }
    if (all.marked === undefined) return
    const { said } = await this.catchUp({ act: 'undo', id: all.marked.id })
    const now = this.wire.state.threads.all
    flash(this.wire, said)
    if (now === undefined) return
    const { marked: _marked, ...rest } = now
    this.wire.put({ ...this.wire.state, threads: { ...this.wire.state.threads, all: rest } })
    this.wire.draw()
  }

  /**
   * The list as a thread is opened over it, or the cards: the list keeps its rows where they stood,
   * and a card whose thread is opened is read by that, so the next one waits behind it.
   */
  private under(all: UnreadView, thread: string): UnreadView {
    const shown = this.shown()
    if (shown === null) return all
    const { catching } = all
    if (catching)
      return catching.card?.thread === thread
        ? { ...all, catching: answered(catching, 'opened', shown.fold) }
        : all
    return {
      ...all,
      pick: thread,
      follow: true,
      held: all.held ?? listed(all, shown).map((one) => one.key),
    }
  }

  private open(next: Partial<typeof this.wire.state.threads>): void {
    const state = this.wire.state
    // Choosing a place or a thread shows its threads or lines; only `a` shows its Automations.
    // Leaving a draft drops it, unwritten (design §3.1): only `newDraft` makes one.
    const moved = next.place !== undefined || next.thread !== undefined
    const {
      automations: _shown,
      draft: _draft,
      since: _since,
      owned: _owned,
      line: _line,
      reveal: _reveal,
      first: _first,
      all: list,
      ...kept
    } = state.threads
    const merged = { ...(moved ? kept : state.threads), ...next }
    const { automations, ...rest } = merged
    // The `NEW` rule: above the first line not yet seen in the thread being opened,
    // read before opening it writes `thread_seen`, and kept until the thread is left.
    const opening =
      next.thread !== undefined && next.thread !== null && next.thread !== state.threads.thread
    const since = opening ? this.firstUnseen(next.thread as string) : undefined
    // A channel chosen leaves the list of every channel's; a thread is opened over it.
    const fold = list?.catching ? this.shown()?.fold : undefined
    const all =
      list === undefined || next.place !== undefined
        ? undefined
        : opening
          ? this.under(list, next.thread as string)
          : moved && next.thread === null && list.catching && fold
            ? { ...list, catching: putUp(list.catching, fold) }
            : list
    // The same thread entered again, from beside it, is still at its first unread line.
    const again = next.thread !== undefined && next.thread !== null && !opening
    const { since: stood, first } = state.threads
    const threads = {
      ...rest,
      ...(all ? { all } : {}),
      ...(again && stood !== undefined ? { since: stood } : {}),
      ...(since !== undefined || ((again || !moved) && first) ? { first: true as const } : {}),
      ...(automations === true ? { automations } : {}),
      ...(since !== undefined ? { since } : {}),
      ...(opening ? { reveal: true as const, opened: this.wire.now() } : {}),
      ...(perCompany(this.wire.opts.config) ? { owned: true as const } : {}),
    }
    if (!opening && since === undefined && state.threads.since !== undefined && !moved)
      threads.since = state.threads.since
    this.wire.put({
      ...state,
      side: 'threads',
      threads,
      // Read before and opened again with something new: from there, not where it was left.
      ...(since !== undefined ? { page: { of: '', offset: 0 } } : {}),
      scroll: next.place !== undefined ? 0 : state.scroll,
      // Another channel is read from its newest message.
      listScroll:
        next.place !== undefined && next.place !== state.threads.place ? 0 : state.listScroll,
    })
    this.seen()
    this.wire.draw()
  }

  /** When the first line not yet seen in a thread was said, or undefined where all of it was. */
  private firstUnseen(key: string): number | undefined {
    const thread = this.shown()?.fold.byKey.get(key)
    return thread === undefined ? undefined : (firstUnreadAt(thread) ?? undefined)
  }

  /**
   * The cursor in a channel's own box, whose every message begins a thread: `n`, `N`, New thread. The thread
   * open there stays beside it. Nothing is written until the first send.
   */
  newDraft(place?: string): void {
    // A project is no channel: from its page a new thread goes in the one that project is drawn in.
    const into = place && place !== '' ? channelOf(place as PlaceKey) : placeOpen(this.wire.state)
    const state = this.wire.state
    const { automations: _a, since: _s, first: _f, all: _l, draft, ...kept } = state.threads
    const stays = into === placeOpen(state)
    this.wire.put(
      openBox(
        {
          ...state,
          side: 'threads',
          ...(stays ? {} : { listScroll: 0 }),
          threads: {
            ...kept,
            place: into,
            thread: stays ? kept.thread : null,
            line: 'channel',
            draft: draft?.place === into ? draft : { place: into },
          },
        },
        into,
      ),
    )
    this.wire.draw()
  }

  /**
   * A message sent in the open channel, or on an unsent new thread's page: the thread it begins is
   * written, titled by its first words, and whoever it mentions asked (`begin`). It opens beside
   * its channel, and the line stays the channel's, so the next message is another one. Null where
   * the line is no channel's, or it is a command, so it goes where it would.
   */
  async sendDraft(
    text: string,
    skill?: SkillSaid,
    to?: readonly string[],
    /** The channel whose box it was written in. */
    channel: string | null = channelTypedInto(this.wire.state),
  ): Promise<string | null> {
    const words = text.trim()
    if (channel === null || (words.startsWith('/') && skill === undefined)) return null
    // What is attached in its box begins a thread with no words too.
    if (words === '' && boxDraft(this.wire.state, channel).attached.length === 0) return null
    const draft = this.wire.state.threads.draft
    const chosen = draft?.place === channel ? draft : undefined
    if (this.deps.begin === undefined) throw new Error('This window starts no threads.')
    const thread = await this.deps.begin({
      channel,
      text: words,
      ...(chosen?.model ? { model: chosen.model } : {}),
      ...(to ? { to } : {}),
      ...(skill ? { skill } : {}),
    })
    this.open({ place: channel, thread })
    this.wire.put({
      ...this.wire.state,
      threads: { ...this.wire.state.threads, line: 'channel' },
    })
    this.wire.draw()
    return thread
  }

  /** A thread just begun, open in its channel with the cursor in its box: what is typed next is said there. */
  begun(place: string, thread: string): void {
    this.open({ place, thread })
    this.wire.put(openBox(this.wire.state, thread))
    this.wire.draw()
  }

  /** The model the next message's own agent runs on, chosen on the box: '' as its channel. */
  draftModel(model: string): void {
    const state = this.wire.state
    const place = channelTypedInto(state) ?? placeOpen(state)
    this.wire.put({
      ...state,
      threads: { ...state.threads, draft: { place, ...(model ? { model } : {}) } },
    })
    this.wire.draw()
  }

  /** What the person looked at, written once a look: `thread_seen` up to its newest line. */
  private seen(): void {
    const key = this.wire.state.threads.thread ?? this.drawn()
    if (key === null) return
    const thread = this.shown()?.fold.byKey.get(key)
    if (thread === undefined || thread.unread === 0) return
    void this.tell('thread_seen', { ...readTo(thread), surface: 'window' }).catch((err: unknown) =>
      this.wire.note(err),
    )
  }

  /**
   * One answer of Catch up, or *Mark all as read*, or their Undo (`catchUpWrites`): the journal's
   * line written as whoever pressed it, and what to say. Throws, in words, what is refused.
   */
  async catchUp(act: CatchUpAct, by = 'you'): Promise<{ did: boolean; said: string }> {
    const { fold } = await this.ready()
    const writes = catchUpWrites(act, fold, this.places?.seenAll)
    if (writes.does === 'refuses') throw new NotThere(writes.why)
    if (writes.does === 'writes') await this.told(writes.type, writes.detail, by)
    return { did: writes.does === 'writes', said: writes.said }
  }

  actions(): Actions {
    const act = (doing: () => Promise<void>) =>
      doing().catch((err: unknown) => {
        notify(this.wire, why(err))
        this.wire.draw()
      })
    const buttons: Actions = {
      [THREADS_ACTIONS.side]: () => this.open({}),
      // `/threads #releases`: a channel. Never a project to narrow it to — threads are project-agnostic.
      '/threads': (rest) => {
        const named = (rest.trim().split(/\s+/)[0] ?? '').replace(/^#/, '')
        const channel = this.places?.channels.find((one) => one.id === named || one.name === named)
        this.open({ place: channel ? channel.key : null, thread: null })
      },
      [THREADS_ACTIONS.place]: (place) =>
        this.open({ place: place === '' ? null : place, thread: null }),
      [THREADS_ACTIONS.thread]: (thread) => this.open({ thread }),
      [THREADS_ACTIONS.file]: (id) =>
        act(async () => {
          if (this.opensFile === null) throw new Error('This window opens no files.')
          await this.opensFile(id)
        }),
      // From a thread to what it was opened from; from a card to the list; from the list to the channel.
      [THREADS_ACTIONS.back]: () => {
        const { thread, all } = this.wire.state.threads
        if (thread !== null || all === undefined) this.open({ thread: null })
        else if (all.catching) {
          const { catching: _catching, ...list } = all
          this.look(list)
        } else this.open({ place: this.wire.state.threads.place, thread: null })
      },
      [THREADS_ACTIONS.all]: () => this.look({ pick: null, scroll: 0 }),
      [THREADS_ACTIONS.pick]: (thread) => {
        const { all } = this.wire.state.threads
        if (all) this.look({ ...all, pick: thread, follow: true })
      },
      [THREADS_ACTIONS.catchUp]: () =>
        act(async () => {
          const shown = await this.ready()
          const list = this.wire.state.threads.all ?? { pick: null, scroll: 0 }
          const none: CatchingUp = { order: [], at: 0, card: null, done: [] }
          this.look({ ...list, catching: caughtFrom(shown) ?? none })
        }),
      [THREADS_ACTIONS.read]: (card) => act(() => this.answer('read', card)),
      [THREADS_ACTIONS.keep]: (card) => act(() => this.answer('kept', card)),
      [THREADS_ACTIONS.undo]: () => act(() => this.takeBack()),
      [THREADS_ACTIONS.readAll]: () =>
        act(async () => {
          const { all, thread } = this.wire.state.threads
          if (all === undefined || thread !== null) return
          const shown = await this.ready()
          const id = randomUUID()
          const { did, said } = await this.catchUp({ act: 'all', upTo: newestLine(shown.fold), id })
          if (did) this.look({ pick: null, scroll: 0, marked: { id, said } })
          else {
            flash(this.wire, said)
            this.wire.draw()
          }
        }),
      [THREADS_ACTIONS.reply]: () => {
        const thread = threadTypedInto(this.wire.state)
        if (thread === null) return
        this.wire.put(openBox(this.wire.state, thread))
        this.wire.draw()
      },
      // The automation a thread's tag names, among the schedules.
      [THREADS_ACTIONS.automation]: (id) => {
        this.wire.put({ ...openSchedule(this.wire.state, id), side: 'agents' })
        this.wire.draw()
      },
      // From an Inbox row: the thread its card is in.
      [THREADS_ACTIONS.fromItem]: (key) => {
        const link = this.shown()?.links.get(key)
        if (link === undefined) {
          notify(this.wire, 'That item is in no thread here.')
          this.wire.draw()
          return
        }
        // Where it is filed: the first channel that holds it.
        const thread = this.shown()?.fold.byKey.get(link.thread)
        this.open({ place: thread?.channels[0] ?? null, thread: link.thread })
      },
      [THREADS_ACTIONS.info]: () => {
        const { info: _was, ...rest } = this.wire.state.threads
        const shown = this.wire.state.threads.info === true
        this.wire.put({ ...this.wire.state, threads: shown ? rest : { ...rest, info: true } })
        this.wire.draw()
      },
      [THREADS_ACTIONS.wide]: () => {
        const { wide, ...rest } = this.wire.state.threads
        this.wire.put({ ...this.wire.state, threads: wide ? rest : { ...rest, wide: true } })
        this.wire.draw()
      },
      // The work started in the open thread: its agent, or which of them.
      [THREADS_ACTIONS.agents]: () => {
        const key = this.wire.state.threads.thread
        if (key === null) return
        const jobs = this.shown()?.fold.byKey.get(key)?.jobs ?? []
        const [only] = jobs
        if (only === undefined) notify(this.wire, 'No work was started in this thread.')
        else if (jobs.length === 1) return this.run?.(`show-agent:${only.task}`)
        else
          this.wire.put({
            ...this.wire.state,
            panel: menuPanel({ kind: 'thread-agents', thread: key }, 'Open agent', null),
          })
        this.wire.draw()
      },
      // Back to where new messages land: the thread's own, or the channel's beside it.
      [THREADS_ACTIONS.newest]: (which) => {
        const { state } = this.wire
        const thread =
          (which || (this.current().startsWith('channel:') ? 'channel' : 'thread')) === 'thread'
        const { reveal: _reveal, ...threads } = state.threads
        this.wire.put(
          thread
            ? { ...withoutFirst(state), page: { of: '', offset: 0 } }
            : { ...state, threads, listScroll: streamed(state) ? 0 : state.listScroll },
        )
        this.wire.draw()
      },
      [THREADS_ACTIONS.pin]: (key) =>
        act(async () => {
          const target = key || this.current()
          if (!target) return
          const pinned = this.places?.pinned.includes(target) === true
          const field = placeKey(target) === null ? { thread: target } : { place: target }
          await this.tell(pinned ? 'place_unpinned' : 'place_pinned', field)
          notify(this.wire, pinned ? 'Unpinned.' : 'Pinned to the top of Threads.')
        }),
      [THREADS_ACTIONS.mute]: (key) =>
        act(async () => {
          const target = key || this.current()
          if (!target) return
          if (placeKey(target) !== null) {
            const muted = this.places?.channels.find((one) => one.key === target)?.muted === true
            await this.tell(muted ? 'place_unmuted' : 'place_muted', { place: target })
            notify(this.wire, muted ? 'Unmuted.' : 'Muted: its questions still reach the Inbox.')
            return
          }
          const muted = this.kept?.shown.fold.byKey.get(target)?.muted === true
          await this.tell(muted ? 'thread_unmuted' : 'thread_muted', { thread: target })
          notify(this.wire, muted ? 'Unmuted.' : 'Muted: its questions still reach the Inbox.')
        }),
      [THREADS_ACTIONS.follow]: (key) =>
        act(async () => {
          const target = key || this.current()
          if (!target || placeKey(target) !== null) return
          const followed = this.shown()?.fold.byKey.get(target)?.followed === true
          await this.tell(followed ? 'thread_unfollowed' : 'thread_followed', { thread: target })
        }),
      [THREADS_ACTIONS.archive]: (key) =>
        act(async () => {
          const target = key || this.current()
          if (!target) return
          // An archived thread comes back: archiving takes it off the list, never out of reach.
          if (
            placeKey(target) === null &&
            this.shown()?.fold.byKey.get(target)?.archived === true
          ) {
            await this.tell('thread_restored', { thread: target })
            notify(this.wire, 'Back in its channel.')
            return
          }
          if (placeKey(target) !== null) {
            if (placeKey(target) === DEFAULT_PLACE)
              throw new Error('#general is renamed, never archived.')
            await this.tell('place_archived', { place: target })
            this.open({ place: null, thread: null })
            return
          }
          await this.tell('thread_archived', { thread: target })
          this.open({ thread: null })
        }),
      [THREADS_ACTIONS.newChannel]: () => this.askChannel(),
      [THREADS_ACTIONS.newChannelFor]: (owner) => this.askChannel('', owner),
      [THREADS_ACTIONS.owner]: (key, from) => {
        const channel = key || this.channelNow()
        if (channel === null || this.ownersNow() === null) return
        this.wire.put({
          ...this.wire.state,
          panel: menuPanel(
            { kind: 'channel-owner', channel },
            'Belongs to',
            from ? { row: from.row, col: from.col, control: true } : null,
          ),
        })
        this.wire.draw()
      },
      // A draft, never a form (design §3.1): the first thing sent in it makes the thread.
      [THREADS_ACTIONS.newThread]: () => this.newDraft(),
      [THREADS_ACTIONS.newIn]: (place) => this.newDraft(place),
      // `N`: the line on a channel you name.
      'threads-new-named': () => this.ask('thread-new-in', 'Message a channel', '#CHANNEL'),
      [THREADS_ACTIONS.retry]: (thread) =>
        act(async () => {
          if (this.deps.retry === undefined) throw new Error('This window asks nothing again.')
          await this.deps.retry(thread)
        }),
      [THREADS_ACTIONS.sort]: (place) => {
        const state = this.wire.state
        const key = place || placeOpen(state)
        const sorts = { ...state.threads.sorts, [key]: nextThreadSort(sortOf(state, key)) }
        if (sorts[key] === 'sent') delete sorts[key]
        this.wire.put({ ...state, listScroll: 0, threads: { ...state.threads, sorts } })
        this.wire.draw()
      },
      // `/`: Find, narrowed to threads — titles and words, archived ones included (`is:thread`).
      [THREADS_ACTIONS.search]: () => this.run?.('search:is:thread '),
      // `M` and the chip: what its agent runs on (`new-threads.ts`'s `thread-model` menu).
      [THREADS_ACTIONS.model]: (key, from) => {
        const { thread, draft } = this.wire.state.threads
        const target =
          key || thread || (draft || channelTypedInto(this.wire.state) ? DRAFT_MODEL : '')
        if (target === '' || (target !== DRAFT_MODEL && !target.startsWith('topic:'))) {
          notify(
            this.wire,
            'Only a thread of its own has a model: a task’s agent runs on its task’s.',
          )
          this.wire.draw()
          return
        }
        this.wire.put({
          ...this.wire.state,
          panel: menuPanel(
            { kind: 'thread-model', thread: target },
            'Model for this thread',
            from ? { row: from.row, col: from.col, control: true } : null,
          ),
        })
        this.wire.draw()
      },
      [THREADS_ACTIONS.rename]: () => {
        const target = this.current()
        const place = this.wire.state.threads.place
        // Over the list of every channel's threads, or a card, the channel behind is not in front.
        const over = this.wire.state.threads.all !== undefined
        if (!over && this.wire.state.threads.thread === null && place?.startsWith('channel:')) {
          const name = this.places?.channels.find((one) => one.key === place)?.name ?? ''
          this.ask('channel-rename', 'Rename channel', 'NAME', name, place)
          return
        }
        if (target === '') return
        const title = this.kept?.shown.fold.byKey.get(target)?.title ?? ''
        this.ask('thread-rename', 'Rename thread', 'TITLE', title, target)
      },
      [THREADS_ACTIONS.link]: () => {
        const target = this.wire.state.threads.thread
        if (target === null) return
        this.ask('thread-link', 'Show this thread in', '#CHANNEL', '', target)
      },
      // `/move`, asked for a place: about the thread named, or the open one.
      [THREADS_ACTIONS.move]: (key) => {
        const target = key || threadTypedInto(this.wire.state)
        if (!target?.startsWith('topic:')) return
        this.ask('thread-move', 'Move this thread to', '#CHANNEL', '', target)
      },
      // `a`, and the chips: the open place's or thread's Automations, and back to its threads.
      [AUTOMATIONS_ACTIONS.toggle]: () => {
        const { threads } = this.wire.state
        if (threads.place === null && threads.thread === null) {
          notify(this.wire, 'Open a place or a thread first: its Automations are what posts there.')
          this.wire.draw()
          return
        }
        this.open({ automations: threads.automations !== true })
      },
      [AUTOMATIONS_ACTIONS.every]: (where) => {
        const target = where || this.automationsWhere()
        if (target === null) return
        this.ask('automation-every', 'Every', 'WHEN AND WHAT', '', target)
      },
      [AUTOMATIONS_ACTIONS.watch]: (where) => {
        const target = where || this.automationsWhere()
        if (target === null) return
        this.ask('automation-watch', 'Watch', 'WATCH', '', target)
      },
      [THREADS_ACTIONS.followRule]: () => {
        const place = this.wire.state.threads.place
        if (!place?.startsWith('channel:')) return
        this.ask('channel-follow', 'This channel follows', 'RULE', 'task tade release-*', place)
      },
    }
    return { ...buttons, ...this.commands(buttons, act) }
  }

  /**
   * The slash commands about the thread open (`commands.ts`'s `threadActions`):
   * each the act its button is, so a command and a press write the one line.
   * What is said after the word is what it is for; said with nothing, the ones
   * that need words ask for them as the button does.
   */
  private commands(buttons: Actions, act: (doing: () => Promise<void>) => Promise<void>): Actions {
    const press = (name: string) => buttons[name]?.('')
    // The answer a button's prompt would have given, with the words already said.
    const answer = (purpose: PromptPanel['purpose'], text: string, target?: string) =>
      act(async () => {
        const panel = { ...promptPanel(purpose, '', ''), ...(target ? { target } : {}) }
        await this.prompts()[purpose]?.(panel, text, undefined)
      })
    return {
      '/pin': () => press(THREADS_ACTIONS.pin),
      '/mute': () => press(THREADS_ACTIONS.mute),
      '/archive': () => press(THREADS_ACTIONS.archive),
      '/rename': (rest) => {
        if (rest.trim() === '') return press(THREADS_ACTIONS.rename)
        const place = this.wire.state.threads.place
        const { all } = this.wire.state.threads
        if (!all && threadTypedInto(this.wire.state) === null && place?.startsWith('channel:'))
          return answer('channel-rename', rest, place)
        const target = this.current()
        return target === '' ? undefined : answer('thread-rename', rest, target)
      },
      '/channel': (rest) =>
        rest.trim() === ''
          ? press(THREADS_ACTIONS.newChannel)
          : // Whose it is is asked where it could be more than one's: the name said, and theirs picked.
            this.ownersNow() !== null
            ? this.askChannel(rest)
            : answer('channel-new', rest),
      '/owner': (rest) => {
        const channel = this.channelNow()
        if (rest.trim() === '') return press(THREADS_ACTIONS.owner)
        return act(async () => {
          const there = (this.ownersNow() ?? []).filter((one) => !one.gone)
          const said = rest.trim().toLowerCase()
          const owner =
            there.find((one) => one.id.toLowerCase() === said || one.name.toLowerCase() === said) ??
            null
          if (channel === null || owner === null)
            throw new Error(`Whose is it? ${there.map((one) => one.name).join(', ')}.`)
          await this.giveChannel(channel, owner.id)
        })
      },
      // The Automations tab's buttons, with the words already said: the one schedule either way.
      '/every': (rest) => {
        const where = this.automationsWhere()
        if (where === null) return
        if (rest.trim() === '') return buttons[AUTOMATIONS_ACTIONS.every]?.(where)
        return answer('automation-every', rest, where)
      },
      '/watch': (rest) => {
        const where = this.automationsWhere()
        if (where === null) return
        if (rest.trim() === '') return buttons[AUTOMATIONS_ACTIONS.watch]?.(where)
        return answer('automation-watch', rest, where)
      },
      '/link': (rest) => {
        const target = threadTypedInto(this.wire.state)
        if (target === null) return
        if (rest.trim() === '') return press(THREADS_ACTIONS.link)
        const subject = subjectOf(rest)
        if (subject === null) return answer('thread-link', rest, target)
        return act(async () => {
          await this.tell('thread_linked', { thread: target, subject })
          notify(this.wire, `Linked to ${subject}.`)
        })
      },
      '/move': (rest) =>
        act(async () => {
          const target = threadTypedInto(this.wire.state)
          if (target === null) return
          if (!target.startsWith('topic:'))
            throw new Error(
              "Only a topic moves: a task's thread is its project's. /link shows it in another place.",
            )
          const into = this.placeNamed(rest)
          if (into === null) throw new Error('Move it where? /move #releases.')
          const from = this.kept?.shown.fold.byKey.get(target)?.home ?? null
          await this.tell('thread_moved', { thread: target, from, into })
          this.open({ place: into, thread: target })
        }),
      // The bell (design §7.3): every reply, only when it asks, or off — the lines tade/1's
      // `notify` change writes (`thread-reads.ts`), so a phone and the keyboard leave the same.
      '/notify': (rest) =>
        act(async () => {
          const target = threadTypedInto(this.wire.state)
          if (target === null) return
          const when = notifyNamed(rest)
          if (when === null)
            throw new Error(
              'Tell it when: /notify all · /notify asks · /notify off · /notify channel',
            )
          const thread = this.shown()?.fold.byKey.get(target)
          const told = this.placesTold()?.threads.get(target)?.notify ?? ''
          if (when === 'none') {
            if (!thread?.muted) await this.tell('thread_muted', { thread: target })
          } else {
            if (told !== when) await this.tell('thread_notify', { thread: target, notify: when })
            if (thread?.muted) await this.tell('thread_unmuted', { thread: target })
            if (when === 'all' && !thread?.followed)
              await this.tell('thread_followed', { thread: target })
          }
          notify(this.wire, NOTIFY_TOLD[when])
        }),
      '/fresh': () =>
        act(async () => {
          const target = threadTypedInto(this.wire.state)
          if (target === null) return
          if (!target.startsWith('topic:'))
            throw new Error('Only a topic has an agent of its own to start fresh.')
          if (this.deps.fresh === undefined) throw new Error('This window starts no agent fresh.')
          notify(this.wire, await this.deps.fresh(target))
          this.wire.draw()
        }),
      '/summary': () =>
        act(async () => {
          const target = threadTypedInto(this.wire.state)
          if (target === null) return
          if (this.deps.summarise === undefined) throw new Error('This window has no orchestrator.')
          notify(this.wire, 'Asked the orchestrator for a summary of this thread.')
          this.wire.draw()
          await this.deps.summarise(target)
        }),
      '/task': (rest) =>
        act(async () => {
          const target = threadTypedInto(this.wire.state)
          if (target === null) return
          const words = rest.trim()
          if (words === '') throw new Error('Say what it should do: /task what it should do')
          if (this.deps.startTask === undefined) throw new Error('This window starts no agents.')
          const thread = this.kept?.shown.fold.byKey.get(target)
          // In somebody's channel, one of theirs: its lines are drawn there, and they answer in it.
          const theirs = projects(this.wire.state).filter((one) => this.mayTake(target, one))
          const project =
            thread?.project ??
            [this.wire.state.project, ...theirs].find((one) => one && theirs.includes(one)) ??
            null
          if (project === null) throw new Error('No project to start it in: open one first.')
          const { id } = await this.deps.startTask({
            project,
            words,
            by: 'you',
            asked: `thread:${target}:${randomUUID()}`,
          })
          // The task is this thread's from now on: its lines are drawn here (`threadOf`).
          const event = await this.wire.opts.client.log.append({
            type: 'conversation_attached',
            task: id,
            detail: { integration: 'tade', thread: target, place: thread?.home ?? null, by: 'you' },
          })
          this.heard(event)
          notify(this.wire, `${id} is working on it, in this thread.`)
          this.wire.draw()
        }),
    }
  }

  /**
   * A thread's slash command from a device (away's box, a phone over `tade/1`), about the thread
   * it was typed in rather than what is open here: the act the window's own command is
   * (`commands`), written as `device <id>` — so `/owner northwind` in a thread on a phone gives
   * its channel as the keyboard's does, and is never words for the model. What it did, in words;
   * null where the line is no thread command, which then goes on as words. A command that needs
   * more than was said says how it goes, as the window's line does.
   */
  /** Whether a word is one of a thread's own commands (`commandFrom`). */
  isCommand(word: string): boolean {
    return THREAD_COMMANDS.has(word.toLowerCase())
  }

  async commandFrom(
    thread: string,
    line: string,
    device: string,
    key: string,
  ): Promise<string | null> {
    const { name, rest } = parseCommand(line)
    const word = name.toLowerCase()
    if (!THREAD_COMMANDS.has(word)) return null
    const by = `device ${device}`
    const tell = (type: string, detail: Record<string, unknown>) => this.told(type, detail, by)
    const shown = await this.ready()
    const one = shown.fold.byKey.get(thread)
    if (one === undefined) throw new Error(`There is no thread ${thread} here.`)
    const home = one.home
    const said = rest.trim()
    const ask = (how: string) => {
      throw new Error(`Say what it is for: ${how}`)
    }
    switch (word) {
      case '/pin': {
        const pinned = this.places?.pinned.includes(thread) === true
        await tell(pinned ? 'place_unpinned' : 'place_pinned', { thread })
        return pinned ? 'Unpinned.' : 'Pinned to the top of Threads.'
      }
      case '/mute':
        await tell(one.muted ? 'thread_unmuted' : 'thread_muted', { thread })
        return one.muted ? 'Unmuted.' : 'Muted: its questions still reach the Inbox.'
      case '/archive':
        await tell(one.archived ? 'thread_restored' : 'thread_archived', { thread })
        return one.archived
          ? 'Back in its channel.'
          : 'Archived: out of the list, still found by search.'
      case '/rename':
        if (said === '') ask('/rename what it is called')
        await tell('thread_renamed', { thread, title: said })
        return `Renamed ${said}.`
      case '/move': {
        if (!thread.startsWith('topic:'))
          throw new Error(
            "Only a topic moves: a task's thread is its project's. /link shows it in another place.",
          )
        const into = this.placeNamed(said)
        if (into === null) ask('/move #releases')
        await tell('thread_moved', { thread, from: home, into })
        return `Moved to ${said.startsWith('#') ? said : `#${said}`}.`
      }
      case '/link': {
        const subject = subjectOf(said)
        if (subject !== null) {
          await tell('thread_linked', { thread, subject })
          return `Linked to ${subject}.`
        }
        const into = this.placeNamed(said)
        if (into === null) ask('/link #releases · /link pr 612')
        await tell('thread_linked', { thread, into })
        return `Shown in ${said.startsWith('#') ? said : `#${said}`} too.`
      }
      case '/notify': {
        const when = notifyNamed(said)
        if (when === null) ask('/notify all · /notify asks · /notify off · /notify channel')
        const told = this.placesTold()?.threads.get(thread)?.notify ?? ''
        if (when === 'none') {
          if (!one.muted) await tell('thread_muted', { thread })
        } else {
          if (told !== when) await tell('thread_notify', { thread, notify: when })
          if (one.muted) await tell('thread_unmuted', { thread })
          if (when === 'all' && !one.followed) await tell('thread_followed', { thread })
        }
        return NOTIFY_TOLD[when as keyof typeof NOTIFY_TOLD]
      }
      case '/summary':
        if (this.deps.summarise === undefined) throw new Error('This machine has no orchestrator.')
        void this.deps.summarise(thread).catch((err: unknown) => this.wire.note(err))
        return 'Asked the orchestrator for a summary of this thread.'
      case '/fresh':
        if (!thread.startsWith('topic:'))
          throw new Error('Only a topic has an agent of its own to start fresh.')
        if (this.deps.fresh === undefined) throw new Error('This machine starts no agent fresh.')
        return this.deps.fresh(thread)
      case '/owner': {
        const there = (this.ownersNow() ?? []).filter((each) => !each.gone)
        if (there.length === 0)
          throw new Error('Every channel here is Tade’s: there is one orchestrator.')
        const owner = there.find(
          (each) =>
            each.id.toLowerCase() === said.toLowerCase() ||
            each.name.toLowerCase() === said.toLowerCase(),
        )
        if (owner === undefined)
          throw new Error(`Whose is it? ${there.map((each) => each.name).join(', ')}.`)
        if (home === DEFAULT_PLACE)
          throw new Error('#general is always Tade’s: make a channel for a company.')
        const channel = this.places?.channels.find((each) => each.key === home)
        if ((channel?.owner ?? TADE) === owner.id) return `It is ${owner.name}’s already.`
        await tell('place_owned', { place: home, owner: owner.id === TADE ? null : owner.id })
        return `${owner.name} answers in #${channel?.name ?? home} from now on.`
      }
      case '/channel': {
        const taken = (this.places?.channels ?? []).map((each) => each.id)
        const id = channelIdFor(said, taken)
        if (id === null) ask('/channel releases')
        const named = said.replace(/^#+/, '')
        await tell('place_made', { place: `channel:${id}`, name: named, said })
        return `Made #${named}.`
      }
      case '/every': {
        const every = everyOf(said)
        if (every === null) ask('/every fri 16:00 summarise merged PRs · /every 2h check the build')
        if (this.deps.schedule === undefined) throw new Error('This machine makes no schedules.')
        return this.deps.schedule({
          name: automationName(every?.what ?? said),
          project: this.automationProject(thread, true),
          said,
          by: 'you',
          when: every?.when,
          ask: every?.what,
          posts: postsHere(thread),
        })
      }
      case '/watch': {
        const watch = said.split(/\s+/)[0] ?? ''
        if (!/^[a-z0-9-]+\.[a-z0-9-]+$/.test(watch)) ask('/watch sentry.new-errors')
        if (this.deps.schedule === undefined) throw new Error('This machine makes no schedules.')
        return this.deps.schedule({
          name: `${watch} in ${one.title || thread}`,
          project: this.automationProject(thread),
          said,
          by: 'you',
          watch,
          found: 'ask',
          posts: postsHere(thread),
        })
      }
      case '/task': {
        if (said === '') ask('/task what it should do')
        if (this.deps.startTask === undefined) throw new Error('This machine starts no agents.')
        // Its project's, else the first of this thread's orchestrator's that is open.
        const theirs = projects(this.wire.state).filter((each) => this.mayTake(thread, each))
        const project = one.project ?? theirs[0] ?? null
        if (project === null) throw new Error('No project to start it in: open one first.')
        // Said once however often it arrives: its key is the device's act's own.
        const { id } = await this.deps.startTask({
          project,
          words: said,
          by,
          asked: `thread:${thread}:${key}`,
        })
        const event = await this.wire.opts.client.log.append({
          type: 'conversation_attached',
          task: id,
          detail: { integration: 'tade', thread, place: home, by },
        })
        this.heard(event)
        return `${id} is working on it, in this thread.`
      }
      default: {
        // `/agent`: a topic's own agent, started or brought back on what was said.
        if (threadAgentOf(thread) === null)
          throw new Error('Only a topic has an agent of its own: /agent works in a topic.')
        if (said === '') ask('/agent what it should do')
        if (this.deps.startAgent === undefined)
          throw new Error('This machine starts no thread agents.')
        return this.deps.startAgent(thread, said)
      }
    }
  }

  /** What an automation made now posts into: the thread open, else the place open. */
  private automationsWhere(): string | null {
    const { place, thread } = this.wire.state.threads
    return threadTypedInto(this.wire.state) ?? thread ?? place
  }

  /**
   * The project an automation posting into `where` works in: a thread's, a
   * section's — else, for one that only asks, nobody's (`here`, THREADS-FLOW.md
   * §4.6), and for a watch, which looks at a repository, the project in front,
   * else the first open (§3.7).
   */
  private automationProject(where: string, asks = false): string {
    const own = this.kept?.shown.fold.byKey.get(where)?.project ?? null
    if (own === null && asks) return HERE
    const theirs = projects(this.wire.state).filter((one) => this.mayPost(where, one))
    const project =
      own ?? [this.wire.state.project, ...theirs].find((one) => one && theirs.includes(one)) ?? null
    if (project === null) throw new Error('No project for it to work in: open one first.')
    return project
  }

  /** Make the schedule `/every` or `/watch` asked for, and say what was made. */
  private async automate(req: Omit<AutomationRequest, 'by'>): Promise<void> {
    if (this.deps.schedule === undefined) throw new Error('This window makes no schedules.')
    const made = await this.deps.schedule({ ...req, by: 'you' })
    notify(this.wire, made)
  }

  /** A channel as somebody typed it, by id or name; null where it names none (channels only). */
  private placeNamed(text: string): PlaceKey | null {
    const named = text.trim().replace(/^#/, '')
    if (named === '') return null
    const channel = this.places?.channels.find((one) => one.id === named || one.name === named)
    const key = placeKey(named.startsWith('channel:') ? named : `channel:${named}`)
    return (
      channel?.key ??
      (key !== null && this.places?.channels.some((one) => one.key === key) ? key : null)
    )
  }

  /** Whom a channel may belong to, any gone one a channel still names included; null with one orchestrator. */
  private ownersNow(): ChannelOwner[] | null {
    return channelOwners(
      this.wire.opts.config,
      (this.places?.channels ?? []).map((one) => one.owner),
    )
  }

  /** The channel open, or the one the open thread is homed in; null where it is in none. */
  private channelNow(): string | null {
    const thread = this.wire.state.threads.thread
    return thread === null
      ? placeOpen(this.wire.state)
      : (this.shown()?.fold.byKey.get(thread)?.home ?? null)
  }

  /** A new channel's name, and whose it is where there are several orchestrators. */
  private askChannel(text = '', owner?: string): void {
    const owners = this.ownersNow()?.filter((one) => !one.gone)
    this.wire.put({
      ...this.wire.state,
      panel: {
        ...promptPanel('channel-new', 'New channel', 'NAME', text.trim()),
        ...(owners ? { owners } : {}),
        ...(owners && owner ? { owner } : {}),
      },
    })
    this.wire.draw()
  }

  /** Whose a channel is, from now on (`place_owned`): what was said in it before stays where it was. */
  private async giveChannel(channel: string, owner: string): Promise<void> {
    // Folded up to the last line first: a channel made a moment ago is one too.
    this.shown()
    const one = this.places?.channels.find((each) => each.key === channel)
    const to = this.ownersNow()?.find((each) => each.id === owner && !each.gone)
    if (one === undefined || to === undefined) throw new Error('That channel is not here any more.')
    if (channel === DEFAULT_PLACE)
      throw new Error('#general is always Tade’s: make a channel for a company.')
    if ((one.owner ?? TADE) === owner) {
      notify(this.wire, `It is ${to.name}’s already.`)
      this.wire.draw()
      return
    }
    await this.tell('place_owned', { place: channel, owner: owner === TADE ? null : owner })
    notify(this.wire, `${to.name} answers in #${one.name} from now on.`)
    this.wire.draw()
  }

  /** A menu where it was pressed. */
  private menu(subject: MenuSubject, title: string, from?: { row: number; col: number }): void {
    this.wire.put({
      ...this.wire.state,
      panel: menuPanel(
        subject,
        title,
        from ? { row: from.row, col: from.col, control: true } : null,
      ),
    })
    this.wire.draw()
  }

  menus(): Menus {
    return {
      // Newest first: the one just started is the one most often looked for.
      'thread-agents': {
        title: () => 'Open agent',
        items: ({ thread }) => {
          const live = this.figures?.got?.beside?.live
          const jobs = this.shown()?.fold.byKey.get(thread)?.jobs ?? []
          return [...jobs].reverse().map((job) => ({
            id: job.task,
            label: calledName(job.task, null),
            note: live?.get(job.task)?.says ?? '',
          }))
        },
        choose: async (_subject, task) => {
          await this.run?.(`show-agent:${task}`)
        },
      },
      'channel-owner': {
        title: () => 'Belongs to',
        items: ({ channel }) => {
          this.shown()
          const one = this.places?.channels.find((each) => each.key === channel)
          return channelOwnerItems(this.ownersNow() ?? [], one?.owner ?? TADE)
        },
        choose: async ({ channel }, owner) => this.giveChannel(channel, owner),
      },
    }
  }

  private ask(
    purpose: Parameters<typeof promptPanel>[0],
    title: string,
    label: string,
    text = '',
    target?: string,
  ): void {
    this.wire.put({
      ...this.wire.state,
      panel: { ...promptPanel(purpose, title, label, text), ...(target ? { target } : {}) },
    })
    this.wire.draw()
  }

  prompts(): Prompts {
    const done = () => {
      this.wire.put({ ...this.wire.state, panel: null })
      this.wire.draw()
    }
    return {
      'channel-new': async (panel, text) => {
        const taken = (this.places?.channels ?? []).map((one) => one.id)
        const id = channelIdFor(text, taken)
        if (id === null) throw new Error('A channel needs a name with a letter or a digit in it.')
        const name = text.trim().replace(/^#+/, '')
        const owner = panel.owners ? ownerPicked(panel) : TADE
        await this.tell('place_made', {
          place: `channel:${id}`,
          name,
          said: text,
          ...(owner === TADE ? {} : { owner }),
        })
        done()
        this.open({ place: `channel:${id}`, thread: null })
      },
      'channel-rename': async (panel, text) => {
        const name = text.trim().replace(/^#+/, '')
        if (!panel.target || name === '') throw new Error('A channel needs a name.')
        await this.tell('place_renamed', { place: panel.target, name })
        done()
      },
      'channel-follow': async (panel, text) => {
        if (!panel.target) return
        const rule = followRuleOf(text)
        if (rule === null) {
          throw new Error(
            `Say a kind (${FOLLOW_KINDS.join(', ')}), then the projects or *, then a match: task tade release-*`,
          )
        }
        await this.tell('place_follows', { place: panel.target, rule })
        done()
      },
      // `N`: a draft in the channel named; nothing is written until its first send.
      'thread-new-in': async (_panel, text) => {
        const into = this.placeNamed(text)
        if (into === null) throw new Error('Name a channel: #general, #releases.')
        done()
        this.newDraft(into)
      },
      'thread-rename': async (panel, text) => {
        const title = text.trim()
        if (!panel.target || title === '') throw new Error('A thread needs a title.')
        await this.tell('thread_renamed', { thread: panel.target, title })
        done()
      },
      'thread-move': async (panel, text) => {
        if (!panel.target) return
        const into = this.placeNamed(text)
        if (into === null) throw new Error('Move it where? #releases.')
        const from = this.kept?.shown.fold.byKey.get(panel.target)?.home ?? null
        await this.tell('thread_moved', { thread: panel.target, from, into })
        done()
      },
      // `/every fri 16:00 what to do`, and Every…: Tade asked that each time, posting here.
      'automation-every': async (panel, text) => {
        if (!panel.target) return
        const every = everyOf(text)
        if (every === null)
          throw new Error(
            'Say when, then what: /every fri 16:00 summarise merged PRs · /every 2h check the build · /every weekday 09:00 …',
          )
        await this.automate({
          name: automationName(every.what),
          project: this.automationProject(panel.target, true),
          said: text.trim(),
          when: every.when,
          ask: every.what,
          posts: postsHere(panel.target),
        })
        done()
      },
      // `/watch sentry.new-errors`, and Watch…: a watch turned on, telling here what it finds.
      'automation-watch': async (panel, text) => {
        if (!panel.target) return
        const watch = text.trim().split(/\s+/)[0] ?? ''
        if (!/^[a-z0-9-]+\.[a-z0-9-]+$/.test(watch))
          throw new Error('Say which watch: /watch sentry.new-errors · /watch review.checks-failed')
        const thread = this.kept?.shown.fold.byKey.get(panel.target)
        const here = thread?.title ?? panel.target.slice(panel.target.indexOf(':') + 1)
        await this.automate({
          name: `${watch} in ${here}`,
          project: this.automationProject(panel.target),
          said: text.trim(),
          watch,
          found: 'ask',
          posts: postsHere(panel.target),
        })
        done()
      },
      'thread-link': async (panel, text) => {
        if (!panel.target) return
        const into = this.placeNamed(text)
        if (into === null) throw new Error('Name a channel: #general, #releases.')
        await this.tell('thread_linked', { thread: panel.target, into })
        done()
      },
    }
  }
}

/**
 * The agent whose whole conversation a thread draws: a task's own thread's, a legacy chat's
 * `task:chats/<n>` too. Any other thread draws what was said in it: a task made there answers in
 * it and works in its own conversation, and a thread's own agent's replies are lines of it.
 */
export function agentOfThread(key: string | null): string | null {
  return key?.startsWith('task:') ? key.slice('task:'.length) : null
}

/** The chat from before threads a thread is, `task:chats/5` → `chats/5`; null for any other thread. */
export function oldChatOfThread(key: string | null): string | null {
  if (key === null || !key.startsWith('task:')) return null
  const task = key.slice('task:'.length)
  return task.split('/').length === 2 && chatNumberOf(task) !== null ? task : null
}

/** The thread whose replies' words are drawn now: the one open in the Threads place, or on a card. */
function drawnThread(state: Pick<AppState, 'side' | 'threads'>): string | null {
  return state.side === 'threads' ? (state.threads.thread ?? cardInFront(state.threads)) : null
}

/** The lines that are what the person told about places. */
const TOLD_PLACES: ReadonlySet<string> = new Set(
  PLACE_LINES.filter((one) => one !== 'conversation_attached'),
)

/** How many of them there are: asked at every look, so only what was added is counted. */
const placeLinesIn = foldOf(
  () => ({ n: 0 }),
  (state, line) => {
    if (TOLD_PLACES.has(line.type)) state.n++
  },
)

/**
 * A follow rule as somebody typed it: a kind, the projects or `*` for every
 * one, and a match — `task tade,tade-mobile release-*`. Null where it is none.
 */
export function followRuleOf(
  text: string,
): { kind: FollowKind; projects: string[]; match: string | null } | null {
  const [kind, projectsWord, match] = text.trim().split(/\s+/)
  const known = FOLLOW_KINDS.find((one) => one === kind)
  if (known === undefined) return null
  const projects =
    projectsWord === undefined || projectsWord === '*'
      ? []
      : projectsWord.split(',').filter((one) => one !== '')
  return { kind: known, projects, match: match ?? null }
}

/**
 * What `/link` was told to link to, where it is a subject rather than a place:
 * `pr 612`, `sentry TADE-1A`, `linear ENG-4`, `doc plan`, or already `pr:612`.
 * Null for anything else, which is a place.
 */
export function subjectOf(text: string): string | null {
  const said = text.trim()
  const match = /^(pr|sentry|linear|doc)(?::|\s+)(\S.*)$/i.exec(said)
  if (match === null) return null
  const kind = (match[1] as string).toLowerCase()
  const what = (match[2] as string).trim().replace(/^#/, '')
  return what === '' ? null : `${kind}:${what}`
}

/** Whether a key the person typed names a thread. */
export const isThreadKey = (key: string): boolean => threadKind(key) !== null
