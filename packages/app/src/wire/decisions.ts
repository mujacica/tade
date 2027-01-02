import { randomUUID } from 'node:crypto'
import {
  type Addressed,
  type Answered,
  type Asked,
  type AskedDocument,
  alwaysAllowChange,
  answeredFrom,
  answeredSince,
  approvesDocument,
  askedIn,
  askedOpen,
  CAPPED_KEY,
  type CappedWatch,
  cappedWatches,
  type Document,
  dismissable,
  documentOf,
  followedOf,
  followUpQuestion,
  GUEST_KEY,
  type InboxAttention,
  type InboxAttentionLevel,
  type InboxPulse,
  inboxAttention,
  inboxDismissedIn,
  inboxHandedIn,
  inboxLaterIn,
  inboxPulseAt,
  inboxSeenIn,
  isReminder,
  LATER_CHOICES,
  LATER_WORDS,
  LEFTOVERS_KEY,
  type LeftoverList,
  laterUntil,
  leftoverListsIn,
  markOf,
  openLeftovers,
  orchestratorName,
  overridesFrom,
  overrunQuestion,
  proposalsIn,
  REMINDER_KEY,
  remindersIn,
  type SetChange,
  seenMark,
  setsAt,
  setsRev,
  TADE,
  type TadeEvent,
  TaskSize,
  type Thread,
  WAITING_GROUPS,
  type Waiting,
  type WaitingInThread,
  type WaitingTask,
  waitingAddressed,
  waitingCounts,
  waitingDocuments,
  waitingItems,
} from '@tade/core'
import { modelQuestion } from '@tade/core/model-suggestions'
import { surfaceQuestion } from '@tade/core/surface-questions'
import {
  type AskCall,
  byOf,
  chatRev,
  cleanText,
  type DismissCall,
  dismissRev,
  documentKind,
  documentRev,
  type From,
  type HandCall,
  type InboxIn,
  itemRev,
  type LaterCall,
  type LeftoversCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type PlaceActed,
  pathRootsVersion,
  type QuestionCall,
  questionRev,
  type SeenCall,
  sharesAnswer,
  type TaskIn,
  type WebActing,
  type WebSharing,
} from '@tade/web'
import { waitingPlaces } from '@tade/web/threads-out'
import { askedDocument, changeTodo, confirmTodo, triageDocument } from '@tade/workbench'
import { laneReasonOut } from '../away.ts'
import { handedLine, handedSays, proposalsStanding, waitingTasksOf } from '../decisions.ts'
import type { Frame } from '../frame.ts'
import type { Machines } from '../machines.ts'
import { type AppState, leaveLine } from '../model.ts'
import type { NoticeFacts } from '../notices.ts'
import type { PanelAsked } from '../panels/file/state.ts'
import { orchestratorTabOf, showTalk } from '../talk-tab.ts'
import { askedThere, isAskedThere, isThere, itemThere, waitingItemsThere } from '../there.ts'
import {
  DECISIONS_ACTIONS,
  threadOf,
  threadTakes,
  waitingAnswers,
  waitingTitle,
  wordsFor,
} from '../view/decisions.ts'
import { type Actions, type Menus, notify, type Subject, type Wiring, why } from './context.ts'
import { applyPressed, type PressedDoors } from './inbox-sets.ts'
import type { LeftoversRequest } from './leftovers.ts'
import { answerModelAdvice, setModelFromInbox } from './model-inbox.ts'
import { showAgent } from './opening.ts'
import type { ProposalRequest } from './proposals.ts'
import type { ThereDoor } from './server-agent.ts'
import { askStartSize, sizeItems, taskStartSizes } from './start-size.ts'
import {
  alreadyDecided,
  documentName,
  documentsHeld,
  documentsListed,
  handedOver,
  readDocumentBrief,
} from './web-documents.ts'

const startsProposal = (item: Waiting): boolean =>
  item.kind === 'proposal' && waitingAnswers(item)[0] === 'Start'

// DECISIONS: what waits on somebody, held once a beat for every surface that
// counts it — the side's list, this machine's tile on the away view's rail
// (`Place.inbox`), and what handing some to the orchestrator says.
//
// **The fold is `@tade/core`'s `waitingItems`, and this only feeds it**: the
// away projection's own task rows (`waitingTasksOf`) and the queue's
// whole-journal lines (`QUEUE_READS`, which carry every proposal, document,
// question and look) — never the window's 500-line tail, which would forget a
// proposal on a busy afternoon.
//
// **Answering goes through the away view's own acts** (`WebActing`), as the
// keyboard (`{ how: 'local' }`): an approval, a yes/no or a form in a lane, a
// document. So a press here and a press on a phone are one door, checked
// against the same row and written down the same way.

/** How long the files listed for the card in front stand before they are looked for again. */
const FILES_LOOK_MS = 60_000

const KIND_SAID = {
  videos: 'film',
  pages: 'page',
  text: 'document',
  tables: 'table',
  pictures: 'picture',
}
/** What a file handed over is, in the TUI's word for it. */
function kindSaid(path: string): string {
  if (/\.pdf$/i.test(path)) return 'PDF'
  const kind = documentKind(path)
  return kind === null ? 'file' : KIND_SAID[kind]
}

/**
 * How long an answer on the card is held before it is written: `u` takes it
 * back in that time, and nothing has reached anybody (the design's undo-send).
 */
export const UNDO_HOLD_MS = 5_000

/** How long what was done stays over the card once sent, `u` handing it to Tade to undo. */
const UNDO_SAID_MS = 30_000
/** At most four document files read for briefs at once, however long the Inbox is. */
const BRIEF_READS = 4

/** A pulse as one comparable word: its kind and its half, or empty for none. */
const pulseKey = (pulse: InboxPulse | null): string =>
  pulse === null ? '' : `${pulse.kind}:${pulse.bright ? 'bright' : 'dim'}`

/** The keyboard, as the acts name who asked. */
const HERE = { how: 'local' } as const

export interface DecisionsDeps {
  /** The away projection's task rows, as the beat built them (`Away.taskRows`). */
  rows(): readonly TaskIn[]
  /** The acts, as this window's own away view would be handed them (`Away.serverActing`). */
  acting(): WebActing
  /** A task's revision as the rows have it: what an act's `was` is compared with. */
  revOf(task: string): string | null
  /** A proposal decided, through the queue's own doors (`decideProposal`). */
  decideProposal(req: ProposalRequest): Promise<string>
  /** One agent's leftovers decided in one call (`decideLeftovers`); absent where nothing holds the queue. */
  decideLeftovers?(req: LeftoversRequest): Promise<string>
  /** Which orchestrator a project or a task is (`orchestratorFor`): Tade's unless said. */
  idFor?(about: string | null): string
  /** Something an orchestrator has not heard yet: it goes with the next thing said to it. */
  note(text: string, id: string): void
  /** Tell an orchestrator now, after whatever turn it is on. */
  tell(text: string, id: string, facts?: NoticeFacts): Promise<void>
  /** Put an orchestrator's conversation in front, for words that go to it. */
  front?(id: string): void
  /** Send an Inbox hand-over as the person's own line, leaving the composer alone. */
  say(text: string, id: string): void
  /** The same hand-over from a paired device, through Away's own asking door. */
  ask?(call: AskCall, from: From): Promise<Outcome>
  /** Say something to a task's running agent; `now`, read at once (`steerAgent`). */
  steer(task: string, message: string, opts?: { now?: boolean }): Promise<void>
  /**
   * The linked machines, less what is hidden here: their agents that ask or
   * failed are listed beside this machine's (`waitingItemsThere`). None where
   * the window links nothing.
   */
  machines?(): Machines
  /** Where an agent there is opened (`there.ts`); null where the window links nothing. */
  there?(): ThereDoor | null
  /**
   * One of the away view's verbs carried to a linked machine (`placeAct`):
   * how a question put there is answered from here, recorded there as the
   * person's. Absent where the window links nothing.
   */
  actThere?(machine: string, verb: string, body: Record<string, unknown>): Promise<PlaceActed>
  /** How long an answer on the card is held before it is sent (`UNDO_HOLD_MS`); 0 sends at once. */
  holdMs?: number
  /**
   * What applying an option's changes needs (`tade_ask`'s `sets`, `applyPressed`):
   * the page's write and the queue's watches. Absent, a press on one is refused.
   */
  pressed?(): PressedDoors
  /**
   * Where each Inbox item's card is in the threads, by its key (`Threads.links`):
   * what a page's row links to. Null while the threads are read; absent, no row says.
   */
  threadLinks?(): {
    links: ReadonlyMap<string, WaitingInThread>
    byKey: ReadonlyMap<string, Thread>
  } | null
  /** A bounded local read for a document's brief; injectable for tests. */
  readBrief?(one: Document): Promise<string | null>
  /** Every credential value the window knows, for cleaning that read. */
  known?(): readonly string[]
  /** An item's address on the clipboard, and said (`wire/links.ts`). */
  copyLink?(of: Addressed): Promise<void>
  /**
   * Shares (`web-shares.ts`): each live one whose reader left comments is one
   * item, and Send to agent or Dismiss is answered through the same half the
   * Desk's press reaches. Absent, there are none.
   */
  sharing?: WebSharing
}

export class Decisions implements Subject {
  private readonly wire: Wiring
  private readonly deps: DecisionsDeps
  private readonly briefReader: (one: Document) => Promise<string | null>
  /** The last local read of each document, keyed by its Waiting key and handoff. */
  private readonly briefs = new Map<string, { at: string; text: string | null }>()
  private readonly readingBriefs = new Set<string>()
  private readonly briefQueue: { one: Document; key: string }[] = []
  private readonly queuedBriefs = new Set<string>()
  private kept: {
    rows: readonly TaskIn[]
    events: readonly TadeEvent[]
    size: number
    minute: number
    shares: number
    capped: string
    waiting: Waiting[]
  } | null = null
  /** What waits, folded from decision records rather than away rows, and what from. */
  private tadeKept: {
    events: readonly TadeEvent[]
    size: number
    minute: number
    shares: number
    panes: AppState['panes']
    pending: unknown
    world: unknown
    waiting: Waiting[]
  } | null = null
  /** How many times a share's line was written: a reader's comment folds the list again. */
  private sharesSeen = 0
  /** This machine's items and the linked machines', as last put together. */
  private both: { here: Waiting[]; machines: Machines | undefined; listed: Waiting[] } | null = null
  /** Item revisions already handed from this window, so a double press is one send. */
  private readonly handed = new Set<string>()
  /**
   * What was handed and Tade has not settled yet, and whether a turn of its
   * has begun since: only a turn that heard them can leave them unsettled.
   */
  private readonly withTade = new Map<string, { keys: readonly string[]; begun: boolean }>()
  /**
   * Where a document is read: the window's own file panel (`Files.openFile`),
   * handed in by the window that has one; null with no screen.
   */
  reads: ((path: string) => void) | null = null
  /** What was written as seen this window, so a look is one line and never a line a frame. */
  private readonly written = new Set<string>()
  /** Where the Inbox's call for your eye stands (`inboxAttention`), stepped once a look. */
  private attention: InboxAttention | null = null
  /** The pulse the last frame drew, as `pulseKey` says it. */
  private drawnPulse = ''
  /**
   * The card's last answer: held (`timer` set) until `UNDO_HOLD_MS` is over,
   * then sent; once sent, what it did, kept for `UNDO_SAID_MS` so `u` can hand
   * it to Tade to undo. `items` are what it answered and how, for that.
   */
  private holding: {
    said: string
    items: readonly { item: Waiting; answer: string }[]
    send: () => Promise<string>
    timer: ReturnType<typeof setTimeout> | null
    until: number
    done: string | null
  } | null = null

  constructor(wire: Wiring, deps: DecisionsDeps) {
    this.wire = wire
    this.deps = deps
    this.briefReader =
      deps.readBrief ?? ((one) => readDocumentBrief(wire.opts.home, one, deps.known?.() ?? []))
    deps.sharing?.store.onChange(() => {
      this.sharesSeen += 1
    })
  }

  private events(): readonly TadeEvent[] {
    return this.wire.live?.queueFacts().events ?? []
  }

  /**
   * Every document, from the very fold the Inbox and what is told again (`undecided.ts`) are made
   * of: what `tade_documents` answers from, so the three cannot disagree. Null with nothing held.
   */
  async documents(): Promise<readonly Document[] | null> {
    return documentsListed(this.wire.live ?? null)
  }

  /** What is said of a document named by its item's key that is decided already; null for anything else. */
  private decidedAlready(key: string): string | null {
    const one = documentsHeld(this.events()).findLast(
      (doc) => `doc:${doc.task}:${doc.path}` === key,
    )
    return one?.triaged ? alreadyDecided(one.triaged, this.wire.now()) : null
  }

  /** What agents left, as lists, in the projects open here: one in a closed project waits on nobody. */
  private leftovers(events: readonly TadeEvent[]): LeftoverList[] {
    const projects = this.wire.opts.config?.projects
    return leftoverListsIn(events).filter(
      (one) => projects === undefined || Object.hasOwn(projects, one.project),
    )
  }

  /**
   * The proposals still put to somebody (`proposalsStanding`): one whose task
   * finished, went, was picked up or is in a project not open here waits on
   * nobody, and Start or Leave on it could only fail.
   */
  private proposals(
    rows: readonly Pick<TaskIn, 'id' | 'parked'>[],
    events: readonly TadeEvent[],
  ): ReturnType<typeof proposalsIn> {
    const live = this.wire.live
    const finished = live?.queueFacts().finished
    return proposalsStanding(proposalsIn(events), {
      rows,
      looked: live?.hasLooked === true && rows.length > 0,
      open: (project) => {
        const projects = this.wire.opts.config?.projects
        return projects === undefined || Object.hasOwn(projects, project)
      },
      finished: (task) => finished?.has(task) === true,
    })
  }

  /**
   * Everything that waits, less an answer held on the card (`hold`): it is
   * answered as far as the person is concerned, and back if it is taken back.
   */
  waiting(): Waiting[] {
    return this.withoutHeld(this.folded())
  }

  /** The same effective rows for the list, the away projection and every count. */
  private withoutHeld(all: Waiting[]): Waiting[] {
    const held = this.holding
    // A sent answer stays out until a look says it went, or its say-and-undo
    // window ends. While the send is in flight (`done` null), it stays out too.
    const heldHere =
      held !== null && (held.timer !== null || held.done === null || this.wire.now() <= held.until)
    const keys = new Set(heldHere ? held.items.map((one) => one.item.key) : [])
    // The agent pane's own approval press keeps its optimistic answer in
    // `state.answered`, rather than in DECISIONS' `holding`. It is the same
    // answer for the list and the title, and `unanswered` puts it back.
    const answered = this.wire.state.answered
    if (keys.size === 0 && Object.keys(answered).length === 0) return all
    return all.filter(
      (one) =>
        !keys.has(one.key) &&
        !(one.kind === 'approval' && one.task !== null && one.task in answered),
    )
  }

  /** Everything that waits, folded once per beat and per minute (an age moves with the clock). */
  private folded(): Waiting[] {
    const rows = this.deps.rows()
    const events = this.events()
    const minute = Math.floor(this.wire.now() / 60_000)
    const kept = this.kept
    if (
      kept &&
      kept.rows === rows &&
      kept.events === events &&
      kept.size === events.length &&
      kept.minute === minute &&
      kept.shares === this.sharesSeen &&
      kept.capped === this.cappedKey()
    ) {
      return kept.waiting
    }
    const documents = documentsHeld(events)
    const waiting = this.fold(waitingTasksOf(rows), rows, events, this.readBriefs(documents))
    const capped = this.cappedKey()
    this.kept = {
      rows,
      events,
      size: events.length,
      minute,
      shares: this.sharesSeen,
      capped,
      waiting,
    }
    return waiting
  }

  /** What each open question's words were found to name, by its id (`askedDocument`): null for nothing. */
  private readonly named = new Map<string, AskedDocument | null>()
  /** The questions whose look failed and was said already. */
  private readonly namedFailed = new Set<string>()

  /**
   * The open questions, each tied to the document its words name. One asked since is tied in its
   * own line; an older one only wrote where it is, so that is looked for once, off the frame. A
   * look that failed is not one that found nothing: it is said once, and the next fold looks again.
   */
  private tied(asked: Asked[]): Asked[] {
    return asked.map((one) => {
      if (one.document || one.about || !askedOpen(one)) return one
      const found = this.named.get(one.id)
      if (found) return { ...one, document: found }
      const words = `${one.question}\n${one.details ?? ''}`
      if (found === undefined && /[\\/]documents[\\/]/.test(words)) {
        this.named.set(one.id, null)
        void askedDocument(this.wire.opts.home, one.task, words)
          .then((document) => {
            if (document === null) return
            this.named.set(one.id, document)
            this.forget()
            this.wire.draw()
          })
          .catch((err: unknown) => {
            // The item is drawn without it meanwhile.
            this.named.delete(one.id)
            if (this.namedFailed.has(one.id)) return
            this.namedFailed.add(one.id)
            notify(this.wire, `Could not look for the document a question names: ${why(err)}`)
            this.wire.draw()
          })
      }
      return one
    })
  }

  /** `waitingItems` over the decision records, with the tasks it is handed. */
  private fold(
    tasks: readonly WaitingTask[],
    rows: readonly Pick<TaskIn, 'id' | 'parked'>[],
    events: readonly TadeEvent[],
    documentText?: ReadonlyMap<string, string>,
  ): Waiting[] {
    return withAlways(
      waitingItems({
        tasks,
        documents: documentsHeld(events),
        ...(documentText ? { documentText } : {}),
        proposals: this.proposals(rows, events),
        leftovers: this.leftovers(events),
        asked: this.tied(askedIn(events)),
        seen: inboxSeenIn(events),
        handed: inboxHandedIn(events),
        later: inboxLaterIn(events),
        dismissed: inboxDismissedIn(events),
        guests: this.deps.sharing?.store.live() ?? [],
        capped: this.capped(),
        reminders: remindersIn(events),
        gated: this.wire.live?.queueFacts().gated ?? new Set(),
        now: this.wire.now(),
      }),
      this.wire.live?.pending ?? [],
      this.wire.opts.config?.approvals,
    )
  }

  /**
   * The watches paused past their hourly cap (`cappedWatches`): read off the
   * schedules as kept, since a pause is a line in `schedules.jsonl` rather
   * than one the queue's events carry, so the fold is keyed on them too.
   */
  private capped(): CappedWatch[] {
    return cappedWatches(this.wire.opts.client.schedules?.() ?? [])
  }

  private cappedKey(): string {
    return this.capped()
      .map((one) => `${one.schedule}@${one.at ?? 0}`)
      .join(',')
  }

  /** The folds dropped: a line this subject wrote, or a read that landed, changes what waits. */
  private forget(): void {
    this.kept = null
    this.tadeKept = null
  }

  /** What waits on the orchestrator, for what tells it again (`undecided.ts`) on every beat. */
  forOrchestrator(): Waiting[] {
    return this.fromRecords('orchestrator')
  }

  /** What waits on the person, for the hourly thread archive, without building away collections. */
  forThreads(): Waiting[] {
    return this.fromRecords('person')
  }

  /**
   * **Never through the away view's rows** (`deps.rows`, `Away.taskRows`):
   * asking for them builds the away collections, and a beat that asked every
   * two seconds built them with nobody looking — reading every check record
   * on a quiet machine. The same fold over the decision records instead, its
   * tasks read off what the window already holds: its panes and their marks,
   * the approvals pending, the last look's checks and the parks it saw. No
   * document is read for a brief either: nobody draws one here.
   */
  private fromRecords(owner: 'person' | 'orchestrator'): Waiting[] {
    const live = this.wire.live
    const events = this.events()
    const minute = Math.floor(this.wire.now() / 60_000)
    const panes = this.wire.state.panes
    const pending = live?.pending ?? []
    const world = live?.world ?? null
    const kept = this.tadeKept
    const all =
      kept &&
      kept.events === events &&
      kept.size === events.length &&
      kept.minute === minute &&
      kept.shares === this.sharesSeen &&
      kept.panes === panes &&
      kept.pending === pending &&
      kept.world === world
        ? kept.waiting
        : (() => {
            const overrides = overridesFrom(live?.overrideLines ?? [])
            const tasks = panes.map((pane): WaitingTask => {
              const approval = pending.find((one) => one.task === pane.task) ?? null
              const checks = live?.seenActions(pane.task) ?? null
              return {
                task: pane.task,
                title: pane.title,
                mark: markOf(pane),
                // As the page's row says it: a yes/no's clause is its first words alone.
                ...(pane.reason ? { reason: laneReasonOut(pane.reason) } : {}),
                // The tool's name and never its command: nothing here lets one out.
                approval: approval && {
                  id: approval.requestId,
                  tool: approval.tool,
                  command: null,
                  since: approval.at || null,
                },
                stalled: pane.stalled === true,
                red: checks?.rollup === 'fail' && !overrides.some((one) => one.task === pane.task),
                since: live?.stateSince(pane.task) ?? null,
              }
            })
            const parks = (world?.projects ?? []).flatMap((project) =>
              project.tasks.map((task) => ({ id: task.id, parked: task.parked === true })),
            )
            // A look older than a proposal cannot say its task went: a leftover's
            // task is made, parked, as it is reported, and listed at the next look.
            const lookedAt = world === null ? Number.NaN : Date.parse(world.generatedAt)
            const listed = new Set(parks.map((one) => one.id))
            for (const one of proposalsIn(events))
              if (!listed.has(one.proposal.task) && !(one.proposal.at <= lookedAt))
                parks.push({ id: one.proposal.task, parked: true })
            const waiting = this.fold(tasks, parks, events)
            this.tadeKept = {
              events,
              size: events.length,
              minute,
              shares: this.sharesSeen,
              panes,
              pending,
              world,
              waiting,
            }
            return waiting
          })()
    const waiting = all.filter((one) => one.owner === owner)
    const held = this.holding
    if (held === null || held.timer === null) return waiting
    const keys = new Set(held.items.map((one) => one.item.key))
    return waiting.filter((one) => !keys.has(one.key))
  }

  /** What was handed over with the document the card in front is about, as last listed. */
  private files: (NonNullable<Frame['inboxFiles']> & { at: number }) | null = null

  /**
   * The files handed over with the document of the card in front, but that one: listed once as it
   * comes to the front and again now and then, off the frame. Null until they are.
   */
  private filesOf(item: Waiting | undefined): Frame['inboxFiles'] {
    const doc = item && (documentOf(item) ?? item.aboutDocument)
    if (!item || !doc || isThere(doc.task)) return null
    const { key } = item
    const held = this.files?.key === key ? this.files : null
    if (held !== null && this.wire.now() - held.at < FILES_LOOK_MS) return held
    const next = { ...(held ?? { key, files: [], sources: [], said: '' }), at: this.wire.now() }
    this.files = next
    const { home } = this.wire.opts
    void handedOver(home, documentsHeld(this.events()), doc.task, documentName(home, doc))
      .then(({ files, sources }) => ({
        files: files
          .filter(({ one }) => one.path !== doc.path)
          .map(({ one, set }) => {
            const name = documentName(home, one)
            if (!set) return { path: one.path, name, said: kindSaid(one.path) }
            return { path: one.path, name: set.name || name, said: `${set.pictures} pictures` }
          }),
        sources: sources.map((one) => documentName(home, one)),
        said: '',
      }))
      .catch((err: unknown) => ({
        files: [],
        sources: [],
        said: `its other files could not be listed: ${why(err)}`,
      }))
      .then((got) => {
        if (this.files === next) this.files = { ...next, ...got }
        this.wire.draw()
      })
    return next
  }

  /** Start the bounded local reads, and answer the pieces already read. */
  private readBriefs(documents: readonly Document[]): ReadonlyMap<string, string> {
    const text = new Map<string, string>()
    for (const one of waitingDocuments(documents, this.wire.now())) {
      if (one.state !== 'written') continue
      const key = `doc:${one.task}:${one.path}`
      const held = this.briefs.get(key)
      if (held?.at === one.at) {
        if (held.text !== null) text.set(key, held.text)
        continue
      }
      if (this.readingBriefs.has(key) || this.queuedBriefs.has(key)) continue
      if (this.readingBriefs.size >= BRIEF_READS) {
        this.queuedBriefs.add(key)
        this.briefQueue.push({ one, key })
        continue
      }
      this.startBrief(one, key)
    }
    return text
  }

  /** One read at a time per slot, with the rest waiting their turn. */
  private startBrief(one: Document, key: string): void {
    this.readingBriefs.add(key)
    void this.briefReader(one)
      .then((read) => {
        this.briefs.set(key, {
          at: one.at,
          text: read === null ? null : cleanText(read, this.deps.known?.() ?? []).text,
        })
      })
      .catch((err: unknown) => {
        // The metadata fallback stays on the card, and the failed look is said
        // rather than read as a document with nothing to say.
        this.briefs.set(key, { at: one.at, text: null })
        notify(this.wire, `Could not read the brief for ${one.task}: ${why(err)}`)
      })
      .finally(() => {
        this.readingBriefs.delete(key)
        const next = this.briefQueue.shift()
        if (next) {
          this.queuedBriefs.delete(next.key)
          this.startBrief(next.one, next.key)
        }
        this.forget()
        this.both = null
        this.wire.draw()
      })
  }

  /**
   * What the window's Inbox lists: this machine's, and each linked machine's
   * agents that ask or failed, group by group. Only the list: this machine's
   * count on the away view's rail, what it hands the away view and what it
   * writes down as seen stay this machine's own (`waiting`).
   */
  listed(): Waiting[] {
    const here = this.waiting()
    const machines = this.deps.machines?.()
    const both = this.both
    if (both && both.here === here && both.machines === machines) return both.listed
    const there = machines === undefined ? [] : waitingItemsThere(machines)
    const listed =
      there.length === 0
        ? here
        : this.withoutHeld(
            [...here, ...there].sort(
              (a, b) => WAITING_GROUPS.indexOf(a.group) - WAITING_GROUPS.indexOf(b.group),
            ),
          )
    this.both = { here, machines, listed }
    return listed
  }

  /** What waits on the person here: this machine's tile on the rail, and the toggle's count. */
  count(): number {
    return waitingCounts(this.waiting()).total
  }

  /** What waits on the person on linked machines, through the same held-answer filter. */
  countThere(machines?: Machines): number {
    const there = machines ?? this.deps.machines?.()
    return there === undefined ? 0 : waitingCounts(this.withoutHeld(waitingItemsThere(there))).total
  }

  /**
   * What was answered this week, newest first: the whole journal's, and the
   * tail's yes/nos. All of it, never the newest few — the surfaces draw the
   * person's first and count Tade's own (`mine`), so nothing is cut silently.
   */
  answered(): Answered[] {
    const whole = this.events()
    const seqs = new Set(whole.map((one) => one.seq))
    const tail = (this.wire.live?.events ?? []).filter((one) => !seqs.has(one.seq))
    const lines = [...whole, ...tail].sort((a, b) => a.seq - b.seq)
    const answered = answeredFrom(lines, answeredSince(this.wire.now()))
    // What followed each of the person's, read off the same lines (`followedOf`).
    const followed = followedOf(answered, lines, this.wire.now())
    return answered.map((one) => {
      const came = followed.get(one)
      return came === undefined ? one : { ...one, followed: came }
    })
  }

  private sent: {
    whole: readonly TadeEvent[]
    size: number
    tail: readonly TadeEvent[]
    answered: Answered[]
  } | null = null

  /** `answered`, once a beat: the away view asks for it once per device. */
  private answeredNow(): Answered[] {
    const whole = this.events()
    const tail = this.wire.live?.events ?? []
    const sent = this.sent
    if (sent && sent.whole === whole && sent.size === whole.length && sent.tail === tail) {
      return sent.answered
    }
    const answered = this.answered()
    this.sent = { whole, size: whole.length, tail, answered }
    return answered
  }

  /** The Inbox's words as the away view last carried them, by what they were and the keys cleaned out. */
  private cleanedWords: { rule: string; words: Map<string, string> } | null = null

  /**
   * `cleanText` for one answer: what the last one carried is handed back, and only words it did
   * not are read again. What this one does not ask for is let go of with it. Every phone and page
   * asks each beat, of the same few hundred questions.
   */
  private cleaning(known: readonly string[]): (text: string) => string {
    const rule = JSON.stringify([pathRootsVersion(), known])
    const was = this.cleanedWords?.rule === rule ? this.cleanedWords.words : null
    const words = new Map<string, string>()
    this.cleanedWords = { rule, words }
    return (text) => {
      const kept = words.get(text) ?? was?.get(text)
      const clean = kept ?? cleanText(text, known).text
      words.set(text, clean)
      return clean
    }
  }

  /**
   * The fold as the away view carries it (`inbox-out.ts`): every word through
   * the away view's own cleaning (`cleanText`, with every key known here),
   * and a document named as the page's document rows name it, never by path.
   */
  forAway(known: readonly string[]): InboxIn {
    const clean = this.cleaning(known)
    const docs = documentsHeld(this.events())
    // And the questions a linked machine put, each marked with it: answered from
    // the page by the same `question` verb, which carries them there.
    const machines = this.deps.machines?.()
    // Where each row's card is in the threads, as the Threads place folds them.
    const links = this.deps.threadLinks?.() ?? null
    // A page names no task by this window's id for one there: the machine is
    // said in front of its project instead.
    const asked =
      machines === undefined
        ? []
        : waitingItemsThere(machines).flatMap((one) => {
            const far = askedThere(one.asked)
            if (far === null) return []
            const project = one.project ? `${far.machine} · ${one.project}` : far.machine
            return [{ ...one, task: null, project }]
          })
    return {
      waiting: this.withoutHeld([...this.waiting(), ...asked]).map((one) => {
        const doc =
          one.kind === 'document'
            ? docs.findLast((each) => `doc:${each.task}:${each.path}` === one.key)
            : undefined
        const { aboutDocument: on, ...rest } = one
        // One nobody handed over yet is named where it is in its task's folder.
        const about =
          on && (docs.findLast((each) => each.task === on.task && each.path === on.path) ?? on)
        return {
          ...rest,
          ...this.askedBy(one),
          says: clean(one.says),
          ...(one.asks === undefined ? {} : { asks: clean(one.asks) }),
          ...(one.more === undefined ? {} : { more: clean(one.more) }),
          options: one.options.map(clean),
          ...(one.brief ? { brief: clean(one.brief) } : {}),
          ...(one.pageTitle ? { pageTitle: clean(one.pageTitle) } : {}),
          doc: doc ? documentName(this.wire.opts.home, doc) : null,
          ...(about
            ? { about: { task: about.task, name: documentName(this.wire.opts.home, about) } }
            : {}),
          handed: one.handed ? { ...one.handed, said: clean(one.handed.said) } : null,
          ...filedThread(links, one.key),
        }
      }),
      answered: this.answeredNow().map((one) => ({
        ...one,
        ...this.askedBy(one),
        says: clean(one.says),
        answer: clean(one.answer),
        said: one.said === null ? null : clean(one.said),
      })),
    }
  }

  /** What the orchestrator that asked is called, where there are several to tell apart. */
  private askedBy(one: Pick<Waiting, 'with'>): { from?: string } {
    return one.with === undefined ? {} : { from: orchestratorName(this.wire.opts.config, one.with) }
  }

  /**
   * One step of the Inbox's call for your eye (`inboxAttention`), over this
   * machine's own items — another machine's are that machine's to call for.
   * Answers what just arrived worth ringing for; the pulse goes in the frame.
   */
  attend(looking: boolean, level: InboxAttentionLevel): Waiting[] {
    const step = inboxAttention(this.attention, {
      items: this.waiting(),
      now: this.wire.now(),
      looking,
      level,
    })
    this.attention = step.next
    this.settle()
    return step.ring
  }

  /**
   * The card in front gone from the list — answered on a phone, by Tade, or
   * by its agent — is replaced by the first that waits on the person, or by
   * none: its answer box would otherwise keep the keys for a card nobody sees.
   */
  private settle(): void {
    const { side, decision } = this.wire.state
    if (side !== 'decisions' || decision === null) return
    const listed = this.listed()
    if (listed.some((one) => one.key === decision)) return
    const first = listed.find((one) => one.owner === 'person')?.key ?? null
    this.wire.put({ ...this.wire.state, decision: first })
  }

  /** Whether the tile's pulse at `now` is not the one last drawn: a frame is owed. */
  pulseMoved(now: number): boolean {
    return pulseKey(inboxPulseAt(this.attention, now)) !== this.drawnPulse
  }

  facts(): Partial<Frame> {
    const waiting = this.listed()
    const inboxPulse = inboxPulseAt(this.attention, this.wire.now())
    this.drawnPulse = pulseKey(inboxPulse)
    if (this.wire.state.side !== 'decisions') return { waiting, inboxPulse }
    this.look(this.waiting())
    // Kept by the lines it is folded from (`answeredNow`): folding the week's
    // answers again every frame was ~30 ms of each while DECISIONS was open.
    return {
      waiting,
      answered: this.answeredNow(),
      inboxPulse,
      inboxHeld: this.heldNow(),
      inboxFiles: this.filesOf(waiting.find((one) => one.key === this.wire.state.decision)),
    }
  }

  /** The held answer as the card draws it, or null once it has said its piece. */
  private heldNow(): Frame['inboxHeld'] {
    const held = this.holding
    if (held === null) return null
    const sending = held.timer !== null || held.done === null
    if (!sending && this.wire.now() > held.until) return null
    return { said: held.done ?? held.said, sending, until: held.until }
  }

  /**
   * Hold an answer for `UNDO_HOLD_MS` before it is written: what it is, said
   * over the next card with `u` to take it back. A second answer sends the
   * one held first, so two are never held at once. Hidden from the list and
   * the counts meanwhile by stepping the card on; the item itself still
   * waits, so taken back it is simply there again.
   */
  private hold(
    said: string,
    items: { item: Waiting; answer: string }[],
    send: () => Promise<string>,
  ): void {
    void this.release()
    const ms = this.deps.holdMs ?? UNDO_HOLD_MS
    const timer = setTimeout(() => void this.release(), ms)
    this.holding = { said, items, send, timer, until: this.wire.now() + ms, done: null }
    // Nothing held: it goes now, and `u` still hands it to Tade to undo.
    if (ms === 0) this.sending = this.release()
  }

  /** The answer going now, where nothing is held: what an act that awaits its own answer waits on. */
  private sending: Promise<void> = Promise.resolve()

  /** The held answer, sent now: what it did is said, and stays a while for `u`. */
  private async release(): Promise<void> {
    const held = this.holding
    if (held === null || held.timer === null) return
    clearTimeout(held.timer)
    held.timer = null
    let done: string
    try {
      done = await held.send()
    } catch (err) {
      done = `${held.said}: ${why(err)}`
      notify(this.wire, done)
      // A refusal was not an answer: put the item back in every projection.
      if (this.holding === held) this.holding = null
    }
    if (this.holding === held) {
      held.done = done
      held.until = this.wire.now() + UNDO_SAID_MS
    }
    await this.wire.live?.refresh()
    this.wire.draw()
  }

  /**
   * `u`: an answer still held is never sent, and its item is in front again;
   * one already sent is handed to Tade with what was answered, to undo what
   * it can — nothing that reached an agent is unsaid by Tade alone.
   */
  private undo(): void {
    const held = this.holding
    if (held === null) {
      notify(this.wire, 'Nothing to undo.')
      this.wire.draw()
      return
    }
    this.holding = null
    if (held.timer !== null) {
      clearTimeout(held.timer)
      const first = held.items[0]?.item.key ?? null
      this.wire.put({
        ...this.wire.state,
        side: 'decisions',
        ...(first !== null ? { decision: first, inboxMode: 'keys' as const } : {}),
      })
      notify(this.wire, `Taken back: ${held.said}. Nothing was sent.`)
      this.wire.draw()
      return
    }
    // Each orchestrator is told of its own, and the last one's conversation comes in front.
    for (const id of new Set(held.items.map((one) => this.whose(one.item)))) {
      const lines = held.items
        .filter((one) => this.whose(one.item) === id)
        .map(
          (one) =>
            `- "${waitingTitle(one.item)}" (${one.item.task ?? 'Tade'}): answered "${one.answer}"`,
        )
      this.deps.note(
        [
          'The person changed their mind about what they just answered in the Inbox, and asked you to undo it:',
          ...lines,
          'Undo what you can — tell the agent it was told by mistake, put back what was queued or recorded — and say in a line what you undid and what could not be.',
        ].join('\n'),
        id,
      )
      this.deps.front?.(id)
    }
    this.wire.put({ ...showTalk(this.wire.state, orchestratorTabOf(null)), panel: null })
    notify(this.wire, 'Handed to Tade to undo: say on the line what you want instead.')
    this.wire.draw()
  }

  /**
   * Write down what is in view as seen: the list drawn on a screen. Frames are
   * made only for a face, so a window with no screen (`tade serve`) sees
   * nothing. One line per look that showed something new, never a line a frame.
   */
  private look(waiting: readonly Waiting[]): void {
    const fresh = waiting
      .filter((one) => !one.seen && one.owner === 'person')
      .map(seenMark)
      .filter((mark) => !this.written.has(mark))
    if (fresh.length === 0) return
    for (const mark of fresh) this.written.add(mark)
    void this.wire.opts.client.log
      .append({ type: 'inbox_seen', detail: { items: fresh, surface: 'window', by: 'you' } })
      .catch((err: unknown) => {
        for (const mark of fresh) this.written.delete(mark)
        notify(this.wire, `Could not write down what you looked at: ${why(err)}`)
      })
  }

  /** Which orchestrator an item is: whoever asked it, else whoever's its project is. */
  whose(item: Pick<Waiting, 'project' | 'task' | 'with'>): string {
    return item.with ?? this.deps.idFor?.(item.task ?? (item.project || null)) ?? TADE
  }

  /** Whose words about all of these go to: one orchestrator, or null where they are of more. */
  private oneWhose(items: readonly Waiting[]): string | null {
    const all = [...new Set(items.map((one) => this.whose(one)))]
    return all.length === 1 ? (all[0] ?? TADE) : null
  }

  /**
   * What is asked of the document at `path`, for the file panel to draw over it (`askedRows`):
   * the card in front, or in a thread the question drawn there, where it is about that one. Null
   * for any other file.
   */
  askedOn(path: string): PanelAsked | null {
    const { side, decision } = this.wire.state
    const about = (one: Waiting) => (documentOf(one) ?? one.aboutDocument)?.path === path
    const item =
      side === 'threads'
        ? this.listed().find((one) => one.asked !== null && about(one))
        : side === 'decisions' && decision !== null
          ? this.item(decision)
          : undefined
    if (item === undefined || item.owner === 'later' || !about(item)) return null
    const changes = item.sets?.some((one) => one.length > 0) || item.setsThere !== undefined
    return {
      key: item.key,
      rev: item.rev,
      question: waitingTitle(item),
      // What an option changes in the settings is said on its card: there it is pressed.
      answers: changes ? [] : waitingAnswers(item),
      recommended: item.recommended,
    }
  }

  /** An answer pressed over its document: the card's own press, and only on what was drawn. */
  answerOn(asked: PanelAsked, n: number): Promise<void> | undefined {
    const now = this.item(asked.key)
    if (now?.rev === asked.rev) return this.pick(`${n} ${asked.key}`)
    notify(this.wire, 'What it asks has changed: read its card again.')
    this.wire.draw()
    return undefined
  }

  private item(key: string): Waiting | undefined {
    const shown = this.listed().find((one) => one.key === key)
    if (shown !== undefined) return shown
    // An action already pressed may still need its row to finish sending. That
    // read is not the person's projection: the held answer stays out of lists.
    const here = this.folded().find((one) => one.key === key)
    if (here !== undefined) return here
    const machines = this.deps.machines?.()
    return machines === undefined
      ? undefined
      : waitingItemsThere(machines).find((one) => one.key === key)
  }

  /** The items not already handed at this revision, claimed before any await. */
  private claim(items: readonly Waiting[], id: string): Waiting[] {
    const waiting = new Map(
      this.waiting()
        .filter((one) => one.owner !== 'later' && this.whose(one) === id && itemThere(one) === null)
        .map((one) => [one.key, one]),
    )
    const fresh: Waiting[] = []
    for (const one of items) {
      const current = waiting.get(one.key)
      if (current === undefined || current.handed != null) continue
      const claim = JSON.stringify([id, current.key, current.rev, current.since])
      if (this.handed.has(claim)) continue
      this.handed.add(claim)
      fresh.push(current)
    }
    return fresh
  }

  /** Write the hand down after its items have been claimed, and fold it back in. */
  private recordHand(
    items: readonly Waiting[],
    said: string,
    surface: 'window' | 'away',
    by: string,
    id: string,
  ): void {
    const going = items.map((one) => one.key)
    if (going.length === 0) return
    this.withTade.set(id, { keys: going, begun: false })
    void this.wire.opts.client.log
      .append({
        type: 'inbox_handed',
        detail: { keys: going, said, surface, by },
      })
      .then(() => this.refreshed())
      .catch((err: unknown) =>
        notify(this.wire, `Could not write down what you handed to Tade: ${why(err)}`),
      )
  }

  /**
   * The person's words went to Tade (`OrchestratorDeps.sent`): the items named
   * with them are written down as handed (`inbox_handed`), once per item and
   * revision. The returned text is Tade's material for the turn, under its own
   * heading; null tells the asking door not to send a duplicate turn, and
   * `already` that nothing is left to settle: its document was decided.
   */
  handedWith(
    said: string,
    device: string | null,
    keys: readonly string[] = [],
    id: string = TADE,
  ): string | { already: string } | null {
    const chosen = keys.flatMap((key) => {
      const one = this.item(key)
      return one ? [one] : []
    })
    const fresh = this.claim(chosen, id)
    if (fresh.length === 0) {
      const already = keys.map((key) => this.decidedAlready(key)).find((one) => one !== null)
      return already ? { already } : null
    }
    this.recordHand(
      fresh,
      said,
      device === null ? 'window' : 'away',
      device === null ? 'you' : `device ${device}`,
      id,
    )
    return handedSays(fresh)
  }

  /**
   * The orchestrator moved (`over: false`) or ended a turn (`over: true`).
   * A turn that began after a hand and ended with any of it unsettled gives
   * it back to the person (`inbox_back`): it is theirs again, marked so.
   */
  turned(over: boolean, id: string = TADE): void {
    const held = this.withTade.get(id)
    if (held === undefined) return
    if (!over) {
      if (!held.begun) this.withTade.set(id, { ...held, begun: true })
      return
    }
    if (!held.begun) return
    this.withTade.delete(id)
    void this.wire.live
      ?.refresh()
      .then(async () => {
        const waiting = new Map(this.waiting().map((one) => [one.key, one]))
        const gated = this.wire.live?.queueFacts().gated ?? new Set<string>()
        const left = held.keys.filter((key) => waiting.has(key))
        // On a task a gate holds it is never given back: what Tade failed to
        // do is Tade's to deal with, so it is told again, and the item stays
        // with it until the gate is settled (`waitingItems`' `gated`).
        const kept = left.filter((key) => {
          const task = waiting.get(key)?.task
          return task !== null && task !== undefined && gated.has(task)
        })
        const back = left.filter((key) => !kept.includes(key))
        if (kept.length > 0) {
          const tasks = kept.map((key) => waiting.get(key)?.task ?? key).join(', ')
          await this.deps
            .tell(
              `The person handed you ${tasks}, held by a gate, and your turn ended without settling it. It stays with you, not them: settle it as they said, or as you judge where they left it to you (done_gate_send_back or done_gate_overrule), or say plainly what stops you.`,
              id,
            )
            .catch((err: unknown) => notify(this.wire, `Could not tell Tade: ${why(err)}`))
        }
        if (back.length === 0) return
        return this.wire.opts.client.log
          .append({
            type: 'inbox_back',
            detail: { keys: back, why: 'Tade’s turn ended and left it unsettled' },
          })
          .then(() => {
            notify(
              this.wire,
              `Tade left ${back.length === 1 ? 'one' : back.length} you handed it unsettled: back in your Inbox.`,
            )
            return this.refreshed()
          })
      })
      .catch((err: unknown) => notify(this.wire, `Could not give back what Tade left: ${why(err)}`))
  }

  /** The fold read again now, and drawn: a line this subject wrote changes what waits. */
  private async refreshed(): Promise<void> {
    this.forget()
    await this.wire.live?.refresh()
    this.wire.draw()
  }

  actions(): Actions {
    const put = (next: Partial<typeof this.wire.state>) => {
      this.wire.put({ ...this.wire.state, ...next })
      this.wire.draw()
    }
    const openAgent = (key: string): void => {
      const task = this.item(key)?.task
      if (!task) return
      showAgent(this.wire, task, this.deps.there?.() ?? null)
      put({ side: 'agents' })
    }
    return {
      [DECISIONS_ACTIONS.agents]: () => put({ side: 'agents', scroll: 0 }),
      [DECISIONS_ACTIONS.agent]: openAgent,
      [DECISIONS_ACTIONS.decisions]: () => {
        const first = this.listed().find((one) => one.owner === 'person')
        put({
          side: 'decisions',
          scroll: 0,
          decision: this.wire.state.decision ?? first?.key ?? null,
        })
      },
      [DECISIONS_ACTIONS.choose]: (key) =>
        put({ side: 'decisions', decision: key, inboxMode: 'keys' }),
      // The command: DECISIONS down the side, the oldest that waits in front.
      '/decisions': () => {
        const first = this.listed().find((one) => one.owner === 'person')
        put({ side: 'decisions', scroll: 0, decision: first?.key ?? null })
      },
      [DECISIONS_ACTIONS.tick]: (key) => {
        const ticked = this.wire.state.ticked
        put({
          ticked: ticked.includes(key) ? ticked.filter((one) => one !== key) : [...ticked, key],
        })
      },
      [DECISIONS_ACTIONS.untick]: () => put({ ticked: [] }),
      // Its address — a document's own, else the item's — and never another machine's here.
      [DECISIONS_ACTIONS.link]: (key) => {
        const item = this.item(key)
        if (item === undefined || key.startsWith('there:')) return
        const named = (task: string, path: string) =>
          documentName(this.wire.opts.home, { task, path })
        void this.deps.copyLink?.(waitingAddressed(item, named))
      },
      [DECISIONS_ACTIONS.open]: (key) => {
        const item = this.item(key)
        // A document's card opens the document: its agent is the doors' Open agent.
        const doc = item ? (documentOf(item) ?? item.aboutDocument ?? null) : null
        if (doc !== null && this.reads !== null && !isThere(doc.task)) {
          const held = documentsHeld(this.events()).findLast(
            (one) => one.task === doc.task && one.path === doc.path,
          )
          // One its question names that nobody handed over was there when it was asked (`askedDocument`).
          if (held === undefined ? item?.aboutDocument : held.state === 'written') {
            this.reads(doc.path)
            return
          }
        }
        openAgent(key)
      },
      [DECISIONS_ACTIONS.more]: (key) =>
        put({ inboxMore: this.wire.state.inboxMore === key ? null : key }),
      [DECISIONS_ACTIONS.file]: (path) => this.reads?.(path),
      [DECISIONS_ACTIONS.hand]: () => this.hand(),
      // Later: its choices up on the card, picked by number; pressed again, put away.
      [DECISIONS_ACTIONS.later]: () => {
        const key = this.wire.state.decision
        const item = key === null ? undefined : this.item(key)
        if (!item) return
        if (itemThere(item) !== null) {
          notify(this.wire, 'That one is on another machine: leave it for later there.')
          this.wire.draw()
          return
        }
        put({ inboxMode: this.wire.state.inboxMode === 'later' ? 'keys' : 'later' })
      },
      [DECISIONS_ACTIONS.laterFor]: (rest) => this.leaveForLater(rest),
      [DECISIONS_ACTIONS.unlater]: (key) => this.backFromLater(key),
      [DECISIONS_ACTIONS.recommended]: (key) => {
        const item = this.item(key)
        if (!item) return
        if (item.recommended === null || waitingAnswers(item)[item.recommended] === undefined) {
          notify(this.wire, 'Tade recommends nothing here: pick one by its number.')
          this.wire.draw()
          return
        }
        return this.pick(`${item.recommended} ${key}`)
      },
      [DECISIONS_ACTIONS.step]: (by) => {
        const key = this.wire.state.decision
        const theirs = this.listed().filter((one) => one.owner === 'person')
        const at = theirs.findIndex((one) => one.key === key)
        const to = theirs[at === -1 ? 0 : at + (by === '-1' ? -1 : 1)]
        if (to) put({ decision: to.key, inboxMode: 'keys' })
      },
      [DECISIONS_ACTIONS.pick]: (rest) => this.pick(rest),
      [DECISIONS_ACTIONS.say]: (rest) => this.said(rest),
      [DECISIONS_ACTIONS.sayNow]: (rest) => this.said(rest, true),
      // The answer box pressed: the keyboard leaves the line and a terminal for it,
      // and the card leaves key mode — the caret is in the box at once, as typing
      // a word puts it there. Another machine's card is answered there: no box,
      // but for a question it put, whose words are carried to it.
      [DECISIONS_ACTIONS.box]: () => {
        const card = this.wire.state.decision
        put({
          ...leaveLine(this.wire.state),
          keyboard: 'pane',
          panel: null,
          // A question there is answered in words from here, carried to it.
          ...(card !== null && (!card.startsWith('there:') || isAskedThere(card))
            ? { inboxMode: 'box' as const }
            : {}),
        })
      },
      [DECISIONS_ACTIONS.digit]: (rest) => this.digit(rest),
      [DECISIONS_ACTIONS.undo]: () => this.undo(),
      [DECISIONS_ACTIONS.thread]: (key) => this.takeThread(key),
    }
  }

  /**
   * `Y`: every recommendation the card's thread lists (`threadTakes`), as one
   * held answer — never an approval. The card goes on to what is after them.
   */
  private takeThread(key: string): void {
    const item = this.item(key)
    if (!item) return
    const takes = threadTakes(threadOf(this.listed(), item))
    if (takes.length === 0) {
      notify(this.wire, 'There is not more than one recommendation here to take: y takes this one.')
      this.wire.draw()
      return
    }
    const keys = new Set(takes.map((one) => one.item.key))
    const theirs = this.listed().filter((one) => one.owner === 'person' && !keys.has(one.key))
    const at = this.listed().findIndex((one) => one.key === key)
    const following =
      theirs.find((one) => this.listed().findIndex((each) => each.key === one.key) > at) ??
      theirs.at(-1) ??
      null
    const said = takes.map((one) => one.answer).join(' · ')
    this.hold(`${takes.length} answered: ${said}`, takes, async () => {
      const out: string[] = []
      for (const one of takes) {
        const n = waitingAnswers(one.item).indexOf(one.answer)
        try {
          out.push(await this.answer(one.item, n, one.answer))
        } catch (err) {
          out.push(`${one.item.task ?? one.item.key}: ${why(err)}`)
        }
      }
      return out.join(' · ')
    })
    this.wire.put({
      ...this.wire.state,
      decision: following?.key ?? null,
      inboxMode: 'keys',
    })
    this.wire.draw()
  }

  /**
   * Send items now, as the person's own line. The claim and the journal line
   * happen before the door is called, so a second press cannot start another
   * turn; the composer and its unsent files are never read or cleared.
   */
  private sendHand(
    items: readonly Waiting[],
    id: string,
    words?: string,
    from: { surface: 'window' | 'away'; by: string } = { surface: 'window', by: 'you' },
  ): boolean {
    const fresh = this.claim(items, id)
    if (fresh.length === 0) {
      const already = items.map((one) => this.decidedAlready(one.key)).find((one) => one !== null)
      notify(this.wire, already ?? 'That one is already with Tade.')
      this.wire.draw()
      return false
    }
    const said = words ?? handedLine(fresh)
    this.recordHand(fresh, said, from.surface, from.by, id)
    // One item's agent goes in front behind the line to Tade, with its machine
    // and project too. A batch has no one agent to select.
    const task = fresh.length === 1 ? fresh[0]?.task : null
    if (task) showAgent(this.wire, task, this.deps.there?.() ?? null)
    this.deps.note(handedSays(fresh), id)
    this.deps.front?.(id)
    this.wire.put({
      ...showTalk(this.wire.state, orchestratorTabOf(null)),
      ticked: [],
      panel: null,
    })
    this.deps.say(said, id)
    notify(this.wire, `Handed ${fresh.length === 1 ? 'it' : fresh.length} to Tade.`)
    this.wire.draw()
    return true
  }

  /** The items handed to the orchestrator: the ticked ones, or the one in front. */
  private hand(): void {
    const keys =
      this.wire.state.ticked.length > 0 ? this.wire.state.ticked : [this.wire.state.decision]
    const chosen = keys.flatMap((key) => {
      const one = key ? this.item(key) : undefined
      return one ? [one] : []
    })
    // One on a linked machine is that machine's orchestrator's, not this one's.
    const items = chosen.filter((one) => itemThere(one) === null)
    if (items.length === 0) {
      if (chosen.length > 0) {
        notify(
          this.wire,
          'That one is on another machine: open its agent there, or tell Tade there.',
        )
        this.wire.draw()
      }
      return
    }
    const id = this.oneWhose(items)
    if (id === null) {
      notify(
        this.wire,
        'Those are for different orchestrators: hand each company’s to its own, a batch at a time.',
      )
      this.wire.draw()
      return
    }
    this.sendHand(items, id)
  }

  menus(): Menus {
    return {
      'proposal-size': {
        title: () => 'Start on which size?',
        items: sizeItems,
        choose: ({ key }, item) => this.pick(`0 ${key}`, TaskSize.parse(item)),
      },
    }
  }

  /** The nth answer an item offers, or `*` for every ticked one that offers it. */
  private async pick(rest: string, size?: TaskSize): Promise<void> {
    const space = rest.indexOf(' ')
    const n = Number(rest.slice(0, space))
    const key = rest.slice(space + 1)
    const keys = key === '*' ? this.wire.state.ticked : [key]
    const items = keys.flatMap((one) => {
      const found = this.item(one)
      // Dismissed one at a time: a press shared by the ticked ones is never this.
      return found && !(key === '*' && dismissable(found)) ? [found] : []
    })
    // One item in front: held for `UNDO_HOLD_MS` before it is written, the next in front.
    const one = key === '*' ? undefined : items[0]
    const picked = one === undefined ? undefined : waitingAnswers(one)[n]
    if (n === 0 && size === undefined && items.some(startsProposal)) {
      if (one?.task) {
        const { choices, current } = await taskStartSizes(this.wire, one.task)
        askStartSize(this.wire, { for: 'proposal', key }, choices, current)
      } else {
        notify(this.wire, 'Start proposals individually to choose a size for each.')
        this.wire.draw()
      }
      return
    }
    if (one !== undefined && picked !== undefined) {
      const following = this.nextAfter(key)
      this.hold(picked, [{ item: one, answer: picked }], async () => {
        const done = await this.answer(one, n, picked, size)
        // Answering a document goes to its agent, under the card that is in front now.
        if (one.kind === 'document' && one.task) {
          showAgent(this.wire, one.task, this.deps.there?.() ?? null)
        }
        return done
      })
      this.wire.put({
        ...this.wire.state,
        ticked: this.wire.state.ticked.filter((each) => each !== key),
        ...(this.wire.state.decision !== key ? {} : { decision: following, inboxMode: 'keys' }),
      })
      this.wire.draw()
      await this.sending
      return
    }
    const said: string[] = []
    // What comes after it, read before it is answered: once answered it may
    // already be out of the list, with nothing to come after.
    const following = key === '*' ? null : this.nextAfter(key)
    for (const item of items) {
      const answer = waitingAnswers(item)[n]
      if (answer === undefined) continue
      try {
        said.push(await this.answer(item, n, answer))
        // Answering a document goes to its agent. The next card stays in front;
        // the machine, project and agent underneath it move together.
        if (key !== '*' && item.kind === 'document' && item.task) {
          showAgent(this.wire, item.task, this.deps.there?.() ?? null)
        }
      } catch (err) {
        said.push(`${item.task ?? item.key}: ${why(err)}`)
      }
    }
    // What comes after the one answered is in front at once: answering is a
    // step through the list, never back to an empty pane.
    this.wire.put({
      ...this.wire.state,
      ticked: this.wire.state.ticked.filter((one) => !keys.includes(one)),
      // Nothing after it: no card, so nothing is left holding the keys for one.
      ...(this.wire.state.decision !== key ? {} : { decision: following, inboxMode: 'keys' }),
    })
    if (said.length > 0) notify(this.wire, said.join(' · '))
    await this.wire.live?.refresh()
    this.wire.draw()
  }

  /**
   * Left for later by the nth of `LATER_CHOICES` (`<n> <key>`), from the
   * card: written down (`laterWrite`), and the next one is in front.
   */
  private async leaveForLater(rest: string): Promise<void> {
    const space = rest.indexOf(' ')
    const choice = LATER_CHOICES[Number(rest.slice(0, space)) - 1]
    const key = rest.slice(space + 1)
    const item = this.item(key)
    if (choice === undefined || !item || itemThere(item) !== null) return
    const following = this.nextAfter(key)
    try {
      await this.laterWrite(item, choice, 'window', 'you')
    } catch (err) {
      notify(this.wire, `Could not leave it for later: ${why(err)}`)
      this.wire.draw()
      return
    }
    this.wire.put({
      ...this.wire.state,
      inboxMode: 'keys',
      ...(this.wire.state.decision === key ? { decision: following } : {}),
    })
    notify(this.wire, `Later: ${LATER_WORDS[choice].toLowerCase()}. It comes back by itself.`)
    await this.refreshed()
  }

  /** Back from LATER now, from the card: at the top of what waits on the person. */
  private async backFromLater(key: string): Promise<void> {
    const item = this.item(key)
    if (!item || item.owner !== 'later') return
    try {
      await this.laterWrite(item, 'back', 'window', 'you')
    } catch (err) {
      notify(this.wire, `Could not bring it back: ${why(err)}`)
      this.wire.draw()
      return
    }
    this.wire.put({ ...this.wire.state, decision: key, inboxMode: 'keys' })
    await this.refreshed()
  }

  /**
   * One `inbox_later` line: the item, the `rev` it is at — so a change
   * brings it back early — and when it comes back (`laterUntil`), or `0` for
   * back now. The one writer, for the card and for a device alike.
   */
  private async laterWrite(
    item: Waiting,
    when: (typeof LATER_CHOICES)[number] | 'back',
    surface: 'window' | 'away',
    by: string,
  ): Promise<void> {
    const until = when === 'back' ? 0 : laterUntil(when, this.wire.now())
    // A reminder is put off on the to-do list it is on: gone from here until then, like there.
    if (isReminder(item) && until !== null && until > 0) {
      const id = item.key.slice(REMINDER_KEY.length)
      await changeTodo(this.wire.opts.client.log, { item: id, until, by })
      return
    }
    await this.wire.opts.client.log.append({
      type: 'inbox_later',
      task: item.task,
      detail: { key: item.key, rev: item.rev, until, surface, by },
    })
  }

  /**
   * Inbox items looked at on a paired device (the `seen` verb), written as a
   * look here writes them (`inbox_seen`), `surface: 'away'`. Each is read
   * again: one gone, changed since it was drawn, or not the person's is
   * passed over rather than refused — a look at the old one is no look at it.
   */
  async seenAs(call: SeenCall, by: string): Promise<Outcome> {
    const waiting = new Map(this.waiting().map((one) => [one.key, one]))
    const fresh = call.items.flatMap((one) => {
      const item = waiting.get(one.item)
      if (item === undefined || item.owner !== 'person' || item.seen) return []
      if (itemRev(item.rev) !== one.was) return []
      const mark = seenMark(item)
      return this.written.has(mark) ? [] : [mark]
    })
    if (fresh.length > 0) {
      for (const mark of fresh) this.written.add(mark)
      try {
        await this.wire.opts.client.log.append({
          type: 'inbox_seen',
          detail: { items: fresh, surface: 'away', by },
        })
      } catch (err) {
        for (const mark of fresh) this.written.delete(mark)
        throw err
      }
      await this.refreshed()
    }
    return { did: fresh.length > 0, rev: call.was, said: '' }
  }

  /**
   * An item left for later, or brought back, from a paired device (the
   * `later` verb): the item read again here, by its key, and refused where it
   * no longer waits or has changed since the page drew it.
   */
  async laterAs(call: LaterCall, by: string): Promise<Outcome> {
    const item = this.waiting().find((one) => one.key === call.item)
    if (item === undefined) throw new NotThere('that one is not waiting any more')
    const now = itemRev(item.rev)
    if (now !== call.was) throw new Moved('that one has changed since it was drawn', now)
    if (call.when === 'back' && item.owner !== 'later')
      throw new NotOffered('that one is not left for later')
    if (call.when !== 'back' && item.owner !== 'person')
      throw new NotOffered('only what waits on you can be left for later')
    await this.laterWrite(item, call.when, 'away', by)
    await this.refreshed()
    const said =
      call.when === 'back'
        ? 'Back in your Inbox.'
        : `Later: ${LATER_WORDS[call.when].toLowerCase()}. It comes back by itself.`
    return { did: true, rev: now, said }
  }

  /**
   * One `inbox_dismissed` line, for the card and for a device alike: the item
   * out of the Inbox until its agent has moved again. Nothing else is touched.
   */
  private async dismissWrite(
    item: Waiting,
    surface: 'window' | 'away' | 'orchestrator',
    by: string,
    because?: string,
  ): Promise<void> {
    await this.wire.opts.client.log.append({
      type: 'inbox_dismissed',
      task: item.task,
      detail: { key: item.key, rev: item.rev, surface, by, ...(because ? { why: because } : {}) },
    })
    await this.refreshed()
  }

  /** A reminder ticked off the to-do list from the Inbox: the same tick the list writes. */
  private async tickReminder(item: Waiting, by: string): Promise<void> {
    await confirmTodo(this.wire.opts.client.log, {
      item: item.key.slice(REMINDER_KEY.length),
      confirmed: true,
      by,
    })
    await this.refreshed()
  }

  /**
   * A stopped agent's item the person handed over, put away by the orchestrator that has it
   * (`tade_inbox_dismiss`): only while it is with it, and never one a gate holds or that asks
   * something, each of which has its own way to be settled.
   */
  async dismissHanded(task: string, because: string, id: string): Promise<string> {
    const item = this.waiting().find(
      (one) => one.key === `blocked:${task}` || one.key === `stuck:${task}`,
    )
    if (item === undefined)
      return `${task} has no stopped agent waiting in the Inbox: nothing to do`
    if (item.handed === null || item.owner !== 'orchestrator' || this.whose(item) !== id)
      throw new Error(
        `${task} is with the person, not you: only what they handed you is yours to put away`,
      )
    if (this.wire.live?.queueFacts().gated?.has(task))
      throw new Error(`${task} is held by a gate: settle the gate instead`)
    if (!dismissable({ ...item, owner: 'person' }))
      throw new Error(`${task} waits for an answer: give it one instead`)
    await this.dismissWrite(item, 'orchestrator', 'orchestrator', because)
    return `${task} is out of the Inbox until its agent moves again. Its agent, files and branch are as they were.`
  }

  /**
   * A failed, stuck or blocked item dismissed from a paired device (the `dismiss`
   * verb): read again here by its key, and refused where it is gone, cannot be
   * dismissed, or its agent has moved since the page drew it.
   */
  async dismissAs(call: DismissCall, by: string): Promise<Outcome> {
    const item = this.waiting().find((one) => one.key === call.item)
    if (item === undefined) throw new NotThere('that one is not waiting any more')
    const reminder = isReminder(item)
    if (!reminder && !dismissable(item))
      throw new NotOffered('that one waits for an answer: it cannot be dismissed')
    const now = dismissRev(item)
    if (now !== call.was) throw new Moved('that one has changed since it was drawn', now)
    if (reminder) {
      await this.tickReminder(item, by)
      return { did: true, rev: now, said: 'Ticked off.' }
    }
    await this.dismissWrite(item, 'away', by)
    return { did: true, rev: now, said: 'Dismissed.' }
  }

  /**
   * Hand one item to its orchestrator from a device (the `hand` verb). The
   * item and its revision are read again here; the words are made here too,
   * so the app never has to put its unsent composer into the request.
   */
  async handAs(call: HandCall, from: From): Promise<Outcome> {
    const item = this.waiting().find((one) => one.key === call.item)
    if (item === undefined) {
      const already = this.decidedAlready(call.item)
      if (already !== null) return { did: false, rev: call.was, said: already }
      throw new NotThere('that one is not waiting any more')
    }
    const now = itemRev(item.rev)
    if (now !== call.was) throw new Moved('that one has changed since it was drawn', now)
    if (item.owner === 'later')
      throw new NotOffered('that one is left for later: bring it back first')
    if (itemThere(item) !== null)
      throw new NotOffered('that one belongs to another machine: hand it to Tade there')
    const id = this.whose(item)
    if (from.how === 'local') {
      const did = this.sendHand([item], id, undefined, {
        surface: 'window',
        by: byOf(from),
      })
      return {
        did,
        rev: now,
        said: did ? 'Handed to Tade.' : 'That one is already with Tade.',
      }
    }
    const ask = this.deps.ask
    if (ask === undefined) throw new NotOffered('nothing here can talk to the orchestrator')
    const came = await ask(
      {
        was: chatRev({ busy: false }),
        said: handedLine([item]),
        inbox: [item.key],
        ...(id === TADE ? {} : { to: id }),
      },
      from,
    )
    return { ...came, rev: now }
  }

  /**
   * One agent's leftovers decided from a paired device (the `leftovers` verb), as the window's own
   * **Start each** and **Leave all** decide them (`answer`): the item read again here by its key,
   * refused where it no longer waits or its list changed since the page drew it, and carried out
   * through the same door (`decideLeftovers`), as the person's.
   */
  async leftoversAs(call: LeftoversCall, by: string): Promise<Outcome> {
    const item = this.waiting().find((one) => one.key === `${LEFTOVERS_KEY}${call.task}`)
    if (item === undefined) throw new NotThere(`nothing ${call.task} left is waiting any more`)
    const now = itemRev(item.rev)
    if (now !== call.was) throw new Moved('that list has changed since it was drawn', now)
    const decide = this.deps.decideLeftovers
    if (decide === undefined) throw new NotOffered('nothing here holds the queue')
    const list = leftoverListsIn(this.events()).find((one) => one.from === call.task)
    const open = list ? openLeftovers(list) : []
    if (open.length === 0) throw new NotThere(`nothing ${call.task} left is waiting any more`)
    const start = call.decision === 'start'
    const said = await decide({
      task: call.task,
      ...(start ? { start: open.map((one) => ({ items: [one.n] })) } : {}),
      because: start ? 'started from the Inbox' : 'left from the Inbox',
      by: 'you',
    })
    notify(this.wire, `${by}: ${said}`)
    await this.refreshed()
    return { did: true, rev: now, said }
  }

  /** The key of what waits on the person after `key` — or before it, where it was the last — or null. */
  private nextAfter(key: string): string | null {
    const theirs = this.listed().filter((one) => one.owner === 'person')
    const at = theirs.findIndex((one) => one.key === key)
    if (at < 0) return null
    return (theirs[at + 1] ?? theirs[at - 1])?.key ?? null
  }

  /** Carry one answer out through the door its kind has, and say what came of it. */
  private async answer(item: Waiting, n: number, answer: string, size?: TaskSize): Promise<string> {
    const acting = this.deps.acting()
    const task = item.task ?? ''
    const was = () => {
      const rev = this.deps.revOf(task)
      if (rev === null) throw new Error(`${task} is not in view any more`)
      return rev
    }
    // A question another machine put is answered there, as the person's.
    const far = askedThere(item.asked)
    if (far !== null) {
      const picked = n < item.options.length ? n : null
      // The card drew what that option changes there, so it is answered at that machine's revision of it.
      const at = picked === null ? undefined : item.setsThere?.[picked]?.was
      return this.answerThere(far, picked, answer, at)
    }
    // A question with its own options is answered by those options, and
    // whoever asked is told; a document it is about is decided by the same
    // answer. A document question without options falls through to Accept or
    // Reject below, which also answers that question.
    if (item.asked !== null && (item.kind !== 'document' || item.options.length > 0)) {
      const question = { id: item.asked, task: item.task, says: item.says }
      const picked = n < item.options.length ? n : null
      const settled = await this.settleDocument(item, answer)
      // The card drew what this option changes, so pressing it applies exactly that.
      const changes = setsAt(item, picked)
      return this.answerQuestion(question, picked, answer, 'you', settled, false, changes)
    }
    if (item.kind === 'approval') {
      // Always allow: the rule the card showed written first, as theirs, then this one allowed.
      const applied = n === 2 ? await this.alwaysAllow(item, 'you') : ''
      const done = await acting.answer(
        { task, was: was(), approval: item.rev, allow: n !== 1 },
        HERE,
      )
      return `${task}: ${done.said}${applied ? `. ${applied}` : ''}`
    }
    if (item.kind === 'document') {
      // Accept and Reject are document triage, not invented agent options.
      // Where a question had no options, the same press answers it as well.
      const decision = n === 0 ? 'approve' : 'nothing'
      if (item.asked !== null) {
        const settled = await this.decideDocument(item, decision, '')
        return this.answerQuestion(
          { id: item.asked, task: item.task, says: item.says },
          null,
          answer,
          'you',
          settled,
        )
      }
      return this.decideDocument(item, decision, '')
    }
    // A reader's comments on something shared: sent to the task's agent, or put
    // away, up to the last one this card was drawn with (`rev`).
    if (item.kind === 'guest') {
      const sharing = this.deps.sharing
      if (sharing === undefined) throw new Error('shares are not kept here')
      const id = item.key.slice(GUEST_KEY.length)
      const press = n === 0 ? 'send' : 'dismiss'
      const done = await sharesAnswer({ press, id, upTo: item.rev }, '', sharing, '')
      if (done.cannot !== null) throw new Error(done.cannot)
      this.forget()
      return press === 'send' ? `${task}: the reader’s comments were sent` : 'Dismissed.'
    }
    // One agent's leftovers: every open item its own agent, or all left, in one call.
    if (item.key.startsWith(LEFTOVERS_KEY)) {
      const decide = this.deps.decideLeftovers
      if (decide === undefined) throw new Error('nothing here holds the queue')
      const list = leftoverListsIn(this.events()).find((one) => one.from === task)
      const open = list ? openLeftovers(list) : []
      if (open.length === 0) {
        this.forget()
        return `nothing ${task} left is waiting any more`
      }
      return decide({
        task,
        ...(n === 0 ? { start: open.map((one) => ({ items: [one.n] })) } : {}),
        because: n === 0 ? 'started from the Inbox' : 'left from the Inbox',
        by: 'you',
      })
    }
    if (item.kind === 'proposal') {
      // Gone since it was drawn — finished, removed, picked up, its project
      // closed: nothing to decide, and the list drops it on this redraw.
      const standing = this.proposals(this.deps.rows(), this.events()).find(
        (one) => one.proposal.task === task && one.settled === null,
      )
      if (standing === undefined) {
        this.forget()
        return `${task} is not waiting any more: nothing to decide`
      }
      return this.deps.decideProposal({
        task,
        decision: n === 0 ? 'start' : 'leave',
        because: n === 0 ? 'started from the Inbox' : 'left from the Inbox',
        by: 'you',
        ...(n === 0 && size ? { size } : {}),
      })
    }
    // A watch paused past its hourly cap: resumed by this press, as theirs.
    if (item.key.startsWith(CAPPED_KEY)) {
      const id = item.key.slice(CAPPED_KEY.length)
      const kept = await this.wire.opts.client.changeSchedule({ id, change: 'resume', by: 'you' })
      this.forget()
      return `${kept?.name ?? id} is back on`
    }
    if (isReminder(item)) {
      await this.tickReminder(item, 'you')
      return 'ticked off'
    }
    if (dismissable(item)) {
      // Read the row itself, not the optimistic projection: this send is the
      // reason it is hidden, and an agent that moved has something new to say.
      const still = this.folded().find((one) => one.key === item.key)
      if (still === undefined) return `${task} is not waiting any more`
      if (dismissRev(still) !== dismissRev(item))
        throw new Error('it has changed since you pressed Dismiss: look again')
      await this.dismissWrite(still, 'window', 'you')
      return `${task}: dismissed`
    }
    throw new Error('this one is answered by opening it, or by handing it to Tade')
  }

  /**
   * A document decided through the away view's own act (`decide`): closed with
   * nothing to do, or answered in words the orchestrator acts on and records
   * once (`document_answered`, `tade/document-decisions-flow`).
   */
  private async decideDocument(
    item: Waiting,
    decision: 'answer' | 'approve' | 'nothing',
    said: string,
  ): Promise<string> {
    const one = documentsHeld(this.events()).findLast(
      (doc) => `doc:${doc.task}:${doc.path}` === item.key,
    )
    if (!one) throw new Error('that document is not waiting any more')
    const task = item.task ?? ''
    const done = await this.deps.acting().decide(
      {
        project: item.project,
        was: documentRev({ at: Date.parse(one.at) || 0, decided: one.triaged }),
        task,
        name: documentName(this.wire.opts.home, one),
        decision,
        said,
      },
      HERE,
    )
    return `${task}: ${done.said}`
  }

  /**
   * The document a question was about, decided by the person's answer to it:
   * written down as theirs (`triageDocument`, what `tade_document_triage`
   * writes), with their words as `said`, so it leaves the Inbox with nothing
   * more to do. The question's answer has told whoever asked already, so the
   * line says it came of a question (`via: 'answer'`) and is not told again.
   * A document decided meanwhile is left as it was. Answers the sentence
   * whoever asked is told beside the answer, or '' where nothing was recorded.
   */
  private async settleDocument(item: Waiting, words: string): Promise<string> {
    const doc = documentOf(item)
    if (doc === null || isThere(doc.task)) return ''
    const one = documentsHeld(this.events()).findLast(
      (each) => each.task === doc.task && each.path === doc.path,
    )
    if (one === undefined || one.triaged !== null) return ''
    // An answer that approves it approves it (`approvesDocument`): work queued
    // to wait on that approval starts on it, with no second step and no line
    // of theirs to type again.
    const approved = approvesDocument(words)
    try {
      await triageDocument(
        { log: this.wire.opts.client.log },
        {
          task: doc.task,
          path: doc.path,
          decided: words,
          said: words,
          by: 'person',
          via: 'answer',
          ...(approved ? { approved: true } : {}),
        },
      )
      return approved
        ? ` That approves the document ${doc.task} produced, ${doc.path}: it is recorded already as their approval, and work queued to wait on it starts on it — do not record it with tade_document_triage again, carry out the rest.`
        : ` That decides the document ${doc.task} produced, ${doc.path}: it is recorded already, so do not record it with tade_document_triage again — carry it out. Where it approves the document after all, record that with approved and their answer as said: their Inbox answer counts as their words.`
    } catch (err) {
      notify(
        this.wire,
        `${doc.task}: answered, but its document could not be marked decided: ${why(err)}`,
      )
      return ''
    }
  }

  /**
   * The card's answer box sent (`DECISIONS_ACTIONS.say`): `<key>`, a line
   * break, and the words. A question or a document is answered with them
   * through the same doors a pressed option goes through, and the next one
   * comes in front; anything else is handed to Tade, whose keyboard then says
   * the words as the person's own line (`wordsFor`). Words that could not go
   * stay in the box, and why is said.
   */
  private async said(rest: string, now = false): Promise<void> {
    const cut = rest.indexOf('\n')
    const key = cut < 0 ? rest : rest.slice(0, cut)
    const words = cut < 0 ? '' : rest.slice(cut + 1).trim()
    const item = this.item(key)
    if (words === '') return
    if (!item) {
      notify(this.wire, 'That one is not waiting any more.')
      this.wire.draw()
      return
    }
    if (wordsFor(key) === 'hand') {
      if (isThere(item.task ?? '')) return
      if (this.sendHand([item], this.whose(item), words)) {
        this.wire.put({ ...this.wire.state, inboxWords: withoutWords(this.wire.state, key) })
      }
      return
    }
    const following = this.nextAfter(key)
    // Held, as a pressed answer is: the box empties and the next is in front.
    this.hold(`“${words}”`, [{ item, answer: words }], () => this.sayWords(item, words, now))
    this.wire.put({
      ...this.wire.state,
      inboxWords: withoutWords(this.wire.state, key),
      ...(this.wire.state.decision === key ? { decision: following, inboxMode: 'keys' } : {}),
    })
    this.wire.draw()
    await this.sending
  }

  /** The person's own words, carried out as the answer to an item: a question's, or a document's. */
  private async sayWords(item: Waiting, words: string, now = false): Promise<string> {
    const far = askedThere(item.asked)
    if (far !== null) return this.answerThere(far, null, words)
    const said =
      item.asked !== null
        ? await this.answerQuestion(
            { id: item.asked, task: item.task, says: item.says },
            null,
            words,
            'you',
            await this.settleDocument(item, words),
            now,
          )
        : await this.decideDocument(item, 'answer', words)
    if (item.kind === 'document' && item.task) {
      showAgent(this.wire, item.task, this.deps.there?.() ?? null)
    }
    return said
  }

  /**
   * A digit pressed at the card's empty answer box (`DECISIONS_ACTIONS.digit`):
   * the answer it numbers, where there is one, and otherwise the first thing
   * typed in the box, as any other character would be.
   */
  private digit(rest: string): Promise<void> | void {
    const space = rest.indexOf(' ')
    const d = rest.slice(0, space)
    const key = rest.slice(space + 1)
    const item = this.item(key)
    const n = Number(d) - 1
    if (item && waitingAnswers(item)[n] !== undefined) return this.pick(`${n} ${key}`)
    // Another machine's is answered there; a digit it does not offer is typed, as a word.
    if (item && itemThere(item) !== null && !isAskedThere(item.key)) return
    const words = this.wire.state.inboxWords
    this.wire.put({
      ...this.wire.state,
      inboxMode: 'box',
      inboxWords: { ...words, [key]: `${words[key] ?? ''}${d}` },
    })
    this.wire.draw()
  }

  /**
   * A question put with `tade_ask`, answered from a paired device (the
   * `question` verb): the same as a pick here, written down as `by` — the
   * device — so the trace says who answered. The option is read again off the
   * journal by its number, never taken from the page's words.
   */
  async answerAsked(call: QuestionCall, by: string): Promise<Outcome> {
    // One a linked machine put, from this machine's Inbox on a phone: carried
    // there, where the option is read again and the answer is the person's.
    const far = askedThere(call.id)
    if (far !== null) {
      return {
        did: true,
        rev: 'answered',
        said: await this.answerThere(far, call.picked, call.words),
      }
    }
    const asked = askedIn(this.events()).find((one) => one.id === call.id)
    if (asked === undefined) throw new NotThere(`there is no question ${call.id} here`)
    const changes = setsAt(asked, call.picked)
    // An option that changes settings is answered at what it changes (`setsRev`):
    // a device that never drew the changes sends `open`, and applies nothing.
    if (questionRev(asked) === 'open' && changes.length > 0 && call.was !== setsRev(changes)) {
      throw new NotOffered(
        call.was === 'open'
          ? 'That option changes settings this device does not show: answer it where they are shown — the window, or an updated app.'
          : 'What that option changes is not what this screen showed: look again.',
      )
    }
    const now = questionRev(asked)
    if (now !== (changes.length > 0 ? 'open' : call.was)) {
      throw new Moved(
        asked.withdrawn
          ? `that question was withdrawn: ${asked.withdrawn.why}`
          : `that question was answered already: ${asked.answered?.answer ?? ''}`,
        now,
      )
    }
    const answer = call.picked === null ? call.words.trim() : asked.options[call.picked]
    if (answer === undefined || answer === '') {
      throw new NotOffered(`that question offers no answer ${(call.picked ?? 0) + 1}`)
    }
    const question = { id: asked.id, task: asked.task, says: asked.question }
    // The document it is about, decided by the same answer (`settleDocument`).
    const item = this.waiting().find((one) => one.asked === asked.id)
    const settled = item ? await this.settleDocument(item, answer) : ''
    const told = await this.answerQuestion(
      question,
      call.picked,
      answer,
      by,
      settled,
      false,
      changes,
    )
    // An option that changed settings says what it changed, as the window's own press does.
    const at = told.indexOf(' · ')
    const changed = changes.length > 0 && at >= 0 ? told.slice(at + 3) : ''
    return {
      did: true,
      rev: 'answered',
      said: modelQuestion(call.id) ? told : `Answered: ${answer}${changed ? ` · ${changed}` : ''}`,
    }
  }

  /**
   * An approval's **Always allow**, pressed: the change to `approvals.auto_allow`
   * its card showed (`alwaysAllowChange`), applied as `by`'s own act through the
   * same doors and checks as an option's `sets` (`applyPressed`) — refused,
   * with nothing written, where the list moved since it was drawn. Says what
   * was done; allowing the call itself is the caller's, after this.
   */
  private async alwaysAllow(item: Waiting, by: string): Promise<string> {
    const always = item.always
    if (always === undefined) throw new NotOffered('this approval offers no Always allow here')
    const doors = this.deps.pressed?.()
    if (doors === undefined) throw new NotOffered('nothing here changes settings from the Inbox')
    return applyPressed(
      doors,
      { id: item.key, option: `Always allow ${always.tool}` },
      [always.change],
      by,
    )
  }

  /**
   * Always allow from a paired device (`answer`'s `always`): the approval read
   * again here by its task and id, and applied only at the change that device
   * drew (`setsRev`), so one that never drew it writes nothing.
   */
  async alwaysAs(
    call: { task: string; approval: string; was: string },
    by: string,
  ): Promise<string> {
    const item = this.waiting().find(
      (one) => one.kind === 'approval' && one.task === call.task && one.rev === call.approval,
    )
    if (item === undefined) throw new Moved('that approval is not waiting any more', 'gone')
    if (item.always === undefined || setsRev([item.always.change]) !== call.was)
      throw new NotOffered('What Always allow changes is not what this screen showed: look again.')
    return this.alwaysAllow(item, by)
  }

  /**
   * A question put on a linked machine, answered from this Inbox: the
   * `question` verb carried there with `place` (`placeAct`), which that
   * machine runs through its own acts, `was` check and receipts and writes
   * down as the person's — this window's device there, `device <id>`. By an
   * option's number, read again there, or in the person's own words.
   */
  private async answerThere(
    far: { machine: string; id: string },
    picked: number | null,
    words: string,
    /** What the card drew that option as changing there (`setsThere`'s `was`); `open` where nothing. */
    was = 'open',
  ): Promise<string> {
    const carry = this.deps.actThere
    if (carry === undefined) throw new Error(`${far.machine} is not linked from this window`)
    const acted = await carry(far.machine, 'question', {
      machine: 'here',
      id: far.id,
      picked,
      words: picked === null ? words : '',
      was,
      key: randomUUID().replace(/-/g, ''),
      rev: 0,
    })
    this.both = null
    if (acted.kind === 'did') return acted.outcome.said
    throw new Error(acted.said)
  }

  /** Answer a question put with `tade_ask`, written down as `by`'s, and tell whoever asked. */
  private async answerQuestion(
    item: { id: string; task: string | null; says: string },
    n: number | null,
    answer: string,
    by: string,
    /** What else the answer settled, said after it: a document it decided. */
    also = '',
    /** Its agent reads it now rather than at its turn's next boundary (ctrl+enter, ctrl+s). */
    now = false,
    /** The settings the pressed option changes, as its card drew them (`sets`). */
    changes: readonly SetChange[] = [],
  ): Promise<string> {
    const id = item.id
    if (modelQuestion(id)) {
      return answerModelAdvice(
        this.wire,
        (path, value, who) => setModelFromInbox(this.wire, this.deps.acting(), path, value, who),
        id,
        n,
        by,
      )
    }
    // Applied first, as theirs: refused or stale, the question stays open and nothing is answered.
    let applied = ''
    if (changes.length > 0) {
      const doors = this.deps.pressed?.()
      if (doors === undefined) throw new NotOffered('nothing here changes settings from the Inbox')
      applied = await applyPressed(doors, { id, option: answer }, changes, by)
    }
    const asker = askedIn(this.events()).find((one) => one.id === id)
    await this.wire.opts.client.log.append({
      type: 'question_answered',
      task: item.task,
      detail: {
        id,
        answer,
        picked: n,
        by,
        ...(changes.length > 0 ? { applied: changes.length } : {}),
        // Whose the question was, or the orchestrator that asked never reads that it is answered.
        ...(asker?.with ? { with: asker.with } : {}),
      },
    })
    // Their Tade Server's own question: the server links the account or takes the request on
    // as it hears this line, so the orchestrator is not handed it to act on a second time.
    if (surfaceQuestion(id)) return `Tade Server: ${answer}`
    // Tade's own about work that runs long: carried out as this line is heard (`overrun.ts`).
    if (overrunQuestion(id)) return `${item.task ?? 'Tade'}: ${answer}`
    // What an agent left, past how deep follow-ups go: their press decides the list itself.
    if (followUpQuestion(id) && n !== null && item.task) {
      const list = leftoverListsIn(this.events()).find((one) => one.from === item.task)
      const open = list ? openLeftovers(list) : []
      if (open.length === 0) return `nothing ${item.task} left is waiting any more`
      const decide = this.deps.decideLeftovers
      if (decide === undefined) throw new Error('nothing here holds the queue')
      return decide({
        task: item.task,
        ...(n === 0 ? { start: open.map((one) => ({ items: [one.n] })) } : {}),
        because: n === 0 ? 'started from the Inbox' : 'left from the Inbox',
        by: 'you',
      })
    }
    const said = `The person answered "${item.says}" from the Inbox: ${answer}.${applied ? ` Their press applied it, as theirs — do not change it again: ${applied}` : ''}`
    const to = this.whose({
      project: '',
      task: item.task,
      ...(asker?.with ? { with: asker.with } : {}),
    })
    if (asker?.by === 'agent' && asker.about === null && item.task) {
      // Told to its agent, and the orchestrator hears it either way; an agent
      // that could not be told is the orchestrator's to deal with, said why.
      const task = item.task
      await this.deps
        .steer(task, said, now ? { now: true } : {})
        .then(() => this.deps.note(`${said}${also}`, to))
        .catch((err: unknown) =>
          this.deps.note(
            `${said}${also} It could not be told to ${task}'s agent (${why(err)}): tell it.`,
            to,
          ),
        )
    } else {
      // The orchestrator asked, or passed it on: it is waiting on this, so now.
      await this.deps.tell(`${said}${also}`, to, { theirs: true })
    }
    // What the press changed, said back with it: the setting, was → now.
    return `${item.task ?? 'Tade'}: ${answer}${applied ? ` · ${applied}` : ''}`
  }
}

/** What is typed in the Inbox's answer boxes, without what was in the one for `key`. */
function withoutWords(state: AppState, key: string): AppState['inboxWords'] {
  if (!(key in state.inboxWords)) return state.inboxWords
  const { [key]: _, ...rest } = state.inboxWords
  return rest
}

/**
 * Where an Inbox row links in the threads: only an item filed into a channel
 * (`waitingPlaces`), never a task's own conversation or a question's.
 */
function filedThread(
  links: {
    links: ReadonlyMap<string, WaitingInThread>
    byKey: ReadonlyMap<string, Thread>
  } | null,
  key: string,
): { thread?: { thread: string; places: readonly string[] } } {
  const link = links?.links.get(key)
  const filed = link ? waitingPlaces(link, links?.byKey.get(link.thread)) : null
  return filed === null ? {} : { thread: filed }
}

/**
 * Each approval of this machine's with its **Always allow**, where one is
 * offered (`alwaysAllowChange`): read off the supervisor's own pending
 * request, by the id the item carries, for its tier, and the config as it is.
 */
function withAlways(
  items: Waiting[],
  pending: readonly { requestId: string; tool: string; tier: string }[],
  approvals: { mode: string; auto_allow: readonly string[] } | undefined,
): Waiting[] {
  if (approvals === undefined || pending.length === 0) return items
  return items.map((item) => {
    if (item.kind !== 'approval') return item
    const one = pending.find((each) => each.requestId === item.rev)
    const always = one ? alwaysAllowChange(one, approvals) : null
    return always === null ? item : { ...item, always }
  })
}
