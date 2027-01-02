import type {
  AgentMark,
  ConflictOn,
  DoneRule,
  Marked,
  PlanChoice,
  QueueState,
  TadeEvent,
  TaskSize,
  TaskState,
  WatchFinding,
  WatchLook,
} from '@tade/core'
import {
  channelOf,
  DEFAULT_PLACE,
  inPlan,
  isBelow,
  isChatLane,
  markOf,
  historyMatch as matchSaid,
  onPath,
  type PlaceKey,
  printable,
  searchStep,
  startSearch,
} from '@tade/core/pure'
import { TADE } from '@tade/core/tade-id'
import { cardInFront, type UnreadView } from './catch-up.ts'
import { parseCommand } from './commands.ts'
import type { Turn } from './grammar.ts'
import type { ScrollArea, Target } from './hits.ts'
import { type Spot, standingIn, whereYouWere } from './layout.ts'
import type { Place, ThereView } from './machines.ts'
import type { PanelOutcome } from './panels/outcome.ts'
import type { Panel } from './panels.ts'
import { type Offered, offeredBy, stillAnswered } from './pending.ts'
import { type QueueView, shownBy, WHOLE_QUEUE } from './queue-view.ts'
import { endOf, type Reach, scrollable } from './scroll.ts'
import { offsetAt, thumbOf } from './scrollbar.ts'
import { terminalSplitShown, typingLane } from './split.ts'
import { isOrchestratorTab, isTalkTab, orchestratorTabOf, talkingTo } from './talk-tab.ts'
import { emptyTranscript, fromTurn, onATurn, type Transcript, tadeDid } from './transcript.ts'

/** The plan slot's rotation: a subscription, or an API key by its provider id. */
export type PlanSlotChoice = PlanChoice | { apiKey: string }

// What the app is showing, as data.
//
// Everything that decides behaviour lives here and is pure: which pane has
// focus, whether a pane may take it, what the sidebar lists, what a key does.
// Drawing is a separate, thin layer, so the rules can be tested without a
// terminal attached.

/** The orchestrator strip is always present and cannot be closed. */
export const ORCHESTRATOR = 'orchestrator'

/** Nothing may steal focus while you have been typing this recently. */
export const FOCUS_GUARD_MS = 30_000

export interface AgentPane {
  task: string
  project: string
  /** The task's own name, which is what people say out loud. */
  name: string
  /** What the work is called, once the agent has said: shown in place of the name. */
  title: string | null
  /**
   * What was asked for, verbatim, as its task file has it. Not drawn — the
   * sidebar has room for a name — and what search matches a sentence against,
   * because "the agent on test coverage" is in nobody's name and in exactly
   * one of these.
   */
  intent?: string
  /** Its branch; empty until an agent that started without one changes something. */
  branch: string
  /** Lane whose screen this pane draws, when the agent has one. */
  lane: string | null
  state: TaskState
  /** Why it is in that state, as status says it. */
  reason?: string
  /** What its row says while a gate holds it, longest first (`gateRow`): the first that fits whole is drawn. */
  gate?: readonly string[]
  sizeChange?: string
  /** Something is waiting on a human here. */
  waiting: boolean
  /** What it is waiting for, when that is an approval; `id` is the request, where the look knew it. */
  approval: {
    tool: string
    summary: string
    id?: string
    /** Characters of it another machine did not send here. */
    notShown?: number
    /** Another machine did not send what it would run: `summary` is only the tool. */
    notSent?: boolean
  } | null
  /** Every live lane the task has: its agent, and any shells beside it. */
  lanes: { id: string; kind: string; title?: string }[]
  /** It finished, as the journal says: who said so, and what was done. */
  finished?: { by: string; summary: string } | null
  /** How it counts as finished, when a rule was chosen for it. */
  done?: DoneRule
  /** Who asked for it, as its task file says. */
  by?: string
  /** It is queued work: made, and waiting to start. Shown in the SMART QUEUE, not with agents. */
  queued?: QueuedView | null
  /** What it was planned to wait on, started or not: what draws it into its plan. */
  waitsOn?: readonly { task: string; why: string }[]
  /**
   * The change it is one repository's share of. Two unrelated streams in one
   * repository are two efforts, which is what the sidebar groups by when there
   * is more than one — and what makes them readable at all.
   */
  effort?: string
  /** The persona its agent is told as, by name: a quiet mark beside its row and its header. */
  persona?: string
  /** The ports its lanes listen on that a dev server likely serves a page on (`devServerPorts`). */
  servers?: readonly number[]
  /** What it would collide with, as the last look forecast it (`conflictsOn`). */
  conflicts?: readonly ConflictOn[]
  /** A running turn that has said nothing for a while, as status flags it (`deriveState`). */
  stalled?: boolean
}

/** Queued work, as the window shows it: where it stands, and what it is waiting to do. */
export interface QueuedView {
  state: QueueState
  after: readonly { task: string; why: string }[]
  prompt: string
  touches: readonly string[]
  /** Not before this moment, when it waits for one. */
  at: number | null
  /** Why it waits on this machine rather than the one it was asked on (`task_taken`'s `placed`). */
  placed?: string
  /** Planned size and model for work made by a schedule. */
  planned?: string
}

/** A schedule, as the SMART QUEUE shows it. */
export interface ScheduleView {
  id: string
  name: string
  project: string
  /** What was said to make it, verbatim. */
  said: string
  kind: 'agent' | 'ask' | 'watch'
  /** Where its runs land in the threads (`Schedule.posts`); absent, where they always did. */
  posts?: { place?: string; thread?: string }
  /** Size for future agents; null uses the route default, absent never makes agents. */
  size?: TaskSize | null
  /** The model on that route, before checking the selected credential. */
  model?: string
  /** What it does each time, in words. */
  does: string
  /** What its agent is told, or the orchestrator asked. */
  prompt: string
  /** When it runs, in words. */
  when: string
  /** It runs once, not again. */
  once: boolean
  /** Its next few runs. Empty once it has nothing left to run. */
  next: readonly number[]
  paused: boolean
  /** Who made it, as `TaskOrigin` says it; a watch is its extension's. */
  by: string
  missed: 'once' | 'skip'
  /** What it did each time it came due, newest first. */
  runs: readonly { due: number; ran: boolean; missed: number; task: string | null }[]
  /** For a watch: what it looks with, and what its looks found, newest first. */
  watch?: {
    /** `<extension>.<id>`. */
    id: string
    /** Who turned it on, as `TaskOrigin` says it: the schedule's own `by` is its extension. */
    turnedOnBy: string
    /** What each new finding becomes. */
    found: 'agent' | 'ask'
    /** The person made it loud: what it finds is pushed and rung, not only counted in its thread. */
    loud?: boolean
    /** At most this many acted on from one look. */
    most: number
    looks: readonly WatchLook[]
    findings: readonly WatchFinding[]
  }
}

/** One orchestrator's conversation on screen, and what is on its line. */
export type Talk = Pick<AppState, 'transcript' | 'attached' | 'question' | 'orchestratorDraft'>

/** A conversation with nothing said in it. */
export const emptyTalk = (): Talk => ({
  transcript: emptyTranscript(),
  attached: [],
  question: null,
  orchestratorDraft: '',
})

/** What is half written in one box of the Threads place. */
export interface BoxDraft {
  text: string
  attached: readonly string[]
}

export interface AppState {
  panes: AgentPane[]
  /**
   * Every project Tade has been told about, whether or not it has tasks yet.
   * A project with nothing in it still has to be somewhere you can go: that is
   * where the first task in it gets made.
   */
  known: string[]
  /**
   * What each project is called on screen, where that is not its name: the
   * whole of what a rename is, since its id is still its name everywhere else.
   */
  titles: Record<string, string>
  /**
   * The tabs along the top, in the order they were moved into — the shape
   * `order` has for the agents, written down beside it: where a tab sits is a
   * view, not a decision about work.
   */
  projectOrder: string[]
  /** The project whose tasks are down the side. */
  project: string | null
  /**
   * A project on another machine you are standing in, in front of `project`
   * while no agent here is (`elsewhereOf`, `machines.ts`). Never written down.
   */
  elsewhere: Place | null
  /**
   * The machine this face stands on, by the name it was linked under, or null
   * for this one: the top row draws its projects and the lower pane its
   * orchestrator, and no other machine's. A face's own (`faces.ts`), so a
   * phone and the Mac can stand on two machines. Moved only with the doors
   * that move you between machines (`onMachine`): going to a project there
   * (`goElsewhere`), and anything here coming in front of you.
   */
  machine: string | null
  /**
   * Standing on another machine, the moment of the newest line in this
   * machine's conversation when this face went there: what Tade says here
   * after it — a refusal, a notice — is said in the conversation in front
   * too, which is that machine's (`ServerTalks`), or it would be said where
   * nobody is looking. Null standing here.
   */
  standingSince: number | null
  /** Task id of the focused pane, or null when only the orchestrator is up. */
  focused: string | null
  /** The conversation with the orchestrator, step by step as it happens. */
  transcript: Transcript
  /** How many rows the conversation is scrolled back from its newest line. */
  transcriptScroll: number
  /**
   * A time on every line of the conversation, not only the first of each
   * stretch (`talk-times.ts`): the leader then `t` turns it on and off. The
   * window's own, for as long as it is open, as a fold is.
   */
  everyTime: boolean
  /**
   * Which orchestrator's conversation is in front (`talks.ts`), by its id: Tade's, or a
   * company's. A face's own, and it follows the project the face opens.
   */
  talking: string
  /** Every other orchestrator's conversation, by its id: the one in front is in the fields around this. */
  talks: Readonly<Record<string, Talk>>
  /** Pictures that go to the orchestrator with the next thing you say. */
  attached: string[]
  /** When you last typed into a pane, which is what holds focus still. */
  lastInputAt: number | null
  /**
   * When a key was last pressed or a click made anywhere in this window: the
   * sign somebody is here — what another machine is told as presence, what
   * holds a phone's notification back, and what "nobody is here" reads.
   * Wider than `lastInputAt`, which only typing into a pane sets: a person
   * talking to an orchestrator is here as much as one typing to an agent.
   */
  lastKeyAt: number | null
  /**
   * How many keys, and how much of the pointer short of only passing over,
   * have reached this window (`Keyboard.onInput`, `Mouse`): what something
   * the window does on its own across a wait compares, so a choice somebody
   * made meanwhile is never undone — a time can be the same for two presses,
   * a count cannot.
   */
  presses: number
  /** A question the resolver asked, waiting for you to pick one. */
  question: { question: string; candidates: string[] } | null
  /** How far back the focused agent's screen is scrolled, in lines; 0 follows its newest. */
  paneScroll: number
  /** How far down the ACTIONS tab is scrolled, in rows: a page, counted from the top. */
  actionsScroll: number
  /**
   * How far down the machine rail is scrolled, in rows from its top: only
   * ever more than none where it has more machines than the window has rows.
   */
  railScroll: number
  /** How far back the terminal in front is scrolled, in lines; 0 follows its newest. */
  terminalScroll: number
  /**
   * What is being dictated, or null when the line is closed. Typed today and
   * filled by a transcriber later: both feed the same sentence to the surface.
   */
  dictation: string | null
  /**
   * Whose words `dictation` is, while a box of the Threads place has the cursor: that channel's
   * or thread's key. Null where they are the orchestrator's, and wherever no line is open.
   */
  typingIn: string | null
  /**
   * What is half written in each channel's and thread's own box, by its key: kept while the
   * cursor is elsewhere. The text of the one being typed in is `dictation`; its pictures are here.
   */
  boxes: Readonly<Record<string, BoxDraft>>
  /**
   * The `/` menu's picked row, counted from the top of the commands that fit
   * what is typed, and the row its window starts at: the arrows and the wheel
   * move them, and both go back to the top whenever the line changes
   * (`setDictation`), since what fits changed with it.
   */
  menuPick: number
  menuTop: number
  /** Searching back through what you said, as ctrl+r does in a shell. */
  historySearch: { query: string; skip: number; draft: string; missing: boolean } | null
  /**
   * Keystrokes held back at an agent's prompt while they might still spell a
   * line addressed to Tade. Shown, so they are never simply missing.
   */
  held: string | null
  /** What Tade last said about something it did: in the conversation (`notice`) or a flash. */
  notice: string | null
  /** An acknowledgement, drawn for a moment where you are looking (`acknowledge`, `flash.ts`). */
  flash: { text: string; at: number } | null
  /**
   * You have moved focus yourself, so nothing may move it for you again. Until
   * then the first task is a better opening view than an empty pane.
   */
  chose: boolean
  /** What the pointer is over and what it is holding down, for hover and press. */
  hover: Target | null
  pressed: Target | null
  /** The control whose action is still running: drawn held down until it answers (`Router.run`). */
  busy: Target | null
  /**
   * Approvals answered here that no look has caught up with, by task, to the
   * request's id: the card goes when pressed (`answering`), and stays gone.
   */
  answered: Readonly<Record<string, string>>
  /** Sidebar sections folded shut. */
  folded: string[]
  /**
   * Sections you opened that would be shut on their own: the SMART QUEUE with
   * nothing in it, and anything else that comes to fold itself away when it
   * has nothing to say. The pair is a choice, and a section is in at most one
   * of them — what is in neither does what it does on its own.
   */
  opened: string[]
  /**
   * Agents that have finished are kept out of the list, until `H` beside
   * AGENTS puts them back. They are still there, and still `X`'s to close —
   * hiding one is a view, never a decision about it.
   */
  hidingDone: boolean
  /**
   * Agents taken off the list and still being removed behind it
   * (`Agents.removeAll`): drawn as `removing N…` beside AGENTS until the last
   * has gone, so a list that shrank at once is not one that is finished.
   */
  removing: number
  /**
   * Which list the side draws: the agents, or what waits on somebody
   * (DECISIONS, `@tade/core`'s `waitingItems`). A view, switched only by the
   * person: a list that flipped by itself when something arrived would move
   * under the pointer.
   */
  side: 'agents' | 'decisions' | 'threads'
  /** The DECISIONS item in the main pane, by its `Waiting.key`; null for none. */
  decision: string | null
  /**
   * The Threads place (THREADS.md §3.1): the place its list is on (a section's
   * or a channel's key, or null for every place), and the thread open in the
   * main pane by its key, or null for none. Where this face is looking.
   */
  /**
   * The Threads place: the place open, the thread open, and whether the pane
   * shows what is open's Automations (`a`) rather than its threads or lines.
   */
  threads: {
    place: string | null
    thread: string | null
    automations?: boolean
    /**
     * What the box chose for the next message in a channel: the model a new agent it asks
     * runs on. Kept only here, on this face; sent with that message, and dropped
     * where the channel is left.
     */
    draft?: { place: string; model?: string }
    /**
     * The line is the channel's though a thread is open beside it: a message was just sent there,
     * and the next one is another message rather than a reply. Entering the thread takes it back.
     */
    line?: 'channel'
    /** The channel's messages are drawn round the open thread's until somebody scrolls them. */
    reveal?: true
    /**
     * When the first line the person had not seen was said, as the thread was
     * opened: the `NEW` rule sits above it until they leave the thread,
     * though opening it is what settles its unread.
     */
    since?: number
    /** How each channel's threads are ordered, by its key, where it is not by activity. */
    sorts?: Readonly<Record<string, ThreadSort>>
    /** Several orchestrators, so a channel is somebody's and `/owner` is offered. */
    owned?: true
    /** The open thread's info shown under its head (`i`): who answers in it, and the agents it called. */
    info?: true
    /** The open thread on the pane's whole width (`w`) rather than beside its channel. */
    wide?: true
    /** When the open thread was opened: what came in its channel since is counted from it. */
    opened?: number
    /** The open thread is drawn from its first unread line until somebody scrolls it. */
    first?: true
    /** The threads of every channel as one list (`U`), or catching up on them, in the channel's place. */
    all?: UnreadView
  }
  /** How far the Threads place's middle list is scrolled, from its top. */
  listScroll: number
  /**
   * When the newest message of the channel was said as it was scrolled off its foot: what came
   * later is new. Read only while it is off it (`newestRead`).
   */
  listEnd?: number
  /** The DECISIONS items ticked to answer together, by key, in the order ticked. */
  ticked: string[]
  /**
   * What is typed in the Inbox card's answer box, by the item's key: kept
   * through Later and back, gone once it is answered (`inboxBoxIn`).
   */
  inboxWords: Readonly<Record<string, string>>
  /**
   * How the Inbox card takes the keyboard: `keys`, its own one-letter keys
   * (`INBOX_KEYS`), until you start typing words or press `a`; `box`, its
   * answer box, until escape; `later`, the Later choices up, one by number.
   */
  inboxMode: 'keys' | 'box' | 'later'
  /** The item whose folded words the card has unfolded, by key (`moreRows`), or null. */
  inboxMore: string | null
  /**
   * How each linked server is seen here, by its name: its tabs closed, and
   * agents hidden from the list by a row's `×` (`ThereView`, `shownThere`). A
   * view, remembered in `window.json`, never an act on the server.
   */
  there: Readonly<Record<string, ThereView>>
  /**
   * What the SMART QUEUE shows, by project. A project is a place you come back
   * to, so it comes back showing what you left it showing — the same courtesy
   * the pane you were on and the sections you folded already get. Keyed by
   * project name, with `''` for a window that has no project at all.
   */
  queueViews: Record<string, QueueView>
  /**
   * Watch failures somebody has read and hushed — the argument, and what hushing
   * may and may not take away, is `schedules-view.ts`'.
   */
  hushed: string[]
  /** The plan is drawn where an agent's screen would be, while no agent is in front. */
  showingPlan: boolean
  /**
   * The Plans screen where an agent's screen would be, while no agent is in
   * front: every plan, or — `effort` named — that one plan's own graph. Of no
   * project, because a plan reaches into as many as it needs.
   */
  plans: { effort: string | null } | null
  /** The schedule open where an agent's screen would be, while no agent is in front. */
  schedule: string | null
  /** Folders opened in the FILES tree, relative to the folder it is of. */
  expanded: string[]
  /** How many rows the sidebar is scrolled down. */
  scroll: number
  /**
   * How many columns the sidebar is scrolled across, where a chain of queued
   * work is drawn deeper than it is wide. Its own number and not a share of
   * the width, so the tree stays where you put it as the window resizes.
   */
  across: number
  /** How many columns the picture of a plan is scrolled across, where it is wider than its pane. */
  planAcross: number
  /**
   * How far down the page in the main pane is scrolled, where it draws one
   * rather than a lane — queued work, the plan, a schedule — counted from its
   * top, and which page that was (`pageOf`). The place is that page's and no
   * other's: every other page is at its top when it is come to.
   */
  page: { of: string; offset: number; end?: number }
  /**
   * How far down the command on an approval's card is scrolled, and which
   * request that was (`scrollKey`): the next one starts at its first line.
   */
  card: { of: string; offset: number }
  /** The panel floating over the window, if one is. */
  panel: Panel | null
  /** By task: the lane tab you chose, when it is not the agent. */
  viewing: Record<string, string>
  /**
   * By task: the pane shows what it has done instead of a lane. Absent means
   * a lane, as it always has — `viewing` is not overloaded with a sentinel,
   * which would collide the day somebody names a shell `actions`.
   */
  paneTab: Record<string, 'actions'>
  /**
   * By task: which check on the ACTIONS tab is open, showing what it printed.
   * One at a time — a page where every failure is unfolded is a page you
   * scroll rather than read.
   */
  openCheck: Record<string, string>
  /** Agents elsewhere that asked for you while you were looking at something else. */
  toasts: { task: string; at: number }[]
  /** The terminals open along the bottom, in every project. */
  terminals: TerminalTab[]
  /** Which tab of the bottom panel is in front: `orchestrator`, or a terminal's lane id. */
  bottom: string
  /** How the bottom panel is shown: at its size, filling the window, or folded to its tabs. */
  bottomMode: 'open' | 'max' | 'min'
  /** Where typing goes when no line is open: the agent in the middle, or the terminal below. */
  keyboard: 'pane' | 'terminal'
  /**
   * The leader was pressed in a lane with the keyboard, so the next key is the
   * window's rather than the lane's (`laneWithKeyboard`, `keyAction`).
   */
  leading: boolean
  /** Sizes you dragged the dividers to, over the ones the config gives. */
  sizes: { sidebarWidth?: number; stripHeight?: number; railWidth?: number; nextWidth?: number }
  /**
   * What is on the orchestrator's line, open or not: it belongs to the
   * orchestrator rather than to the focus, so moving away keeps it and coming
   * back finds it. `leaveLine` and `openLine` are the only two doors.
   */
  orchestratorDraft: string
  /** The machines whose orchestrator is on a turn there, as their links last said (`talk-tab.ts`). */
  talkBusy: readonly string[]
  /**
   * The hub this machine's own conversation is one with, where its turn is
   * running there now, or null: escape on the orchestrator's own line stops
   * it there (`remote-talk.ts`), since a turn runs where its input arrived.
   */
  turnThere: string | null
  /** A divider being dragged. */
  resizing: 'rail' | 'sidebar' | 'bottom' | 'split' | 'terminal-split' | 'next' | null
  /**
   * A scrollbar being dragged: which region's, where its track is on the
   * screen, what it was drawn from, and where in the thumb it was taken hold
   * of — so what it does next is a sum, not a jump to wherever the pointer is.
   */
  scrolling: {
    area: ScrollArea
    top: number
    rows: number
    total: number
    shown: number
    /** Rows between the top of the thumb and where it was pressed. */
    grab: number
    /** The bar lying down: its track is columns, and it is dragged by x. */
    across?: boolean
    /** What its scrolling is kept for (`Reach.of`). */
    of?: string
    /** When its newest message was said as it was taken hold of (`Reach.end`). */
    end?: number
  } | null
  /** A second lane shown with an agent's own, by task: a shell beside it, or below. */
  splits: Record<string, Split>
  /** A second terminal shown with the one in front of the bottom panel. */
  terminalSplit: Split | null
  /**
   * By project: the agents in the order you dragged them into. Any you have
   * not placed come after, in the order they came.
   */
  order: Record<string, string[]>
  /** By project: where you were standing in it — `whereYouWere` folds in the one you are in. */
  spots: Record<string, Spot>
  /** An agent being dragged to a new place in the list: where it would land if let go now. */
  reordering: { project: string; task: string; to: number } | null
  /** The keyboard is on the second half of a split, not the first. */
  splitFocus: boolean
  /** The plan-slot entry somebody moved to; null draws the tightest plan, or the first key. */
  planShown: PlanSlotChoice | null
}

/** Two lanes in one place: which is the second, which way it sits, and how much the first takes. */
export interface Split {
  lane: string
  direction: 'beside' | 'below'
  /** The first half's share, 0.2 to 0.8. */
  ratio: number
}

/** A terminal, as its tab shows it. */
export interface TerminalTab {
  id: string
  project: string
  name: string
  /**
   * It is an agent on another machine, typed into here (`remotes/<machine>/<n>`):
   * that agent's own lane, drawn in the pane when you press the agent, as an
   * agent here is — and so, like an agent's lane here, never a tab below.
   */
  agentThere?: true
}

/** The orchestrator's tab in the bottom panel, which cannot be closed. */
export const ORCHESTRATOR_TAB = 'orchestrator'

/**
 * How a channel is ordered: its messages in the order they were sent, as Slack's; or its threads
 * as a list, by latest reply, unread first, newest begun, or by name. `s` steps through them.
 */
export const THREAD_SORTS = ['sent', 'recent', 'unread', 'created', 'name'] as const
export type ThreadSort = (typeof THREAD_SORTS)[number]

/** The order after `sort`, as `s` and the heading's chip step through them. */
export function nextThreadSort(sort: ThreadSort | undefined): ThreadSort {
  const at = THREAD_SORTS.indexOf(sort ?? 'sent')
  return THREAD_SORTS[(at + 1) % THREAD_SORTS.length] as ThreadSort
}

/**
 * Standing on a machine (`AppState.machine`, null for this one): and the
 * orchestrator in front below, where one is, that machine's — the lower pane
 * draws no other. A terminal or a chat in front stays in front. Staying on the
 * machine you are on changes nothing, so a server's orchestrator somebody
 * asked for while standing here (`showTalk`) is not taken away by the next
 * click on an agent here.
 */
export function onMachine(state: AppState, machine: string | null): AppState {
  if (state.machine === machine) return state
  const bottom = isOrchestratorTab(state.bottom) ? orchestratorTabOf(machine) : state.bottom
  const standingSince = machine === null ? null : (state.transcript.entries.at(-1)?.at ?? 0)
  return { ...state, machine, standingSince, bottom }
}

/** Sections that start folded: the ones you look at on purpose, not all the time. */
export const FOLDED_AT_START = ['notes']

export function initialState(): AppState {
  return {
    panes: [],
    known: [],
    titles: {},
    projectOrder: [],
    project: null,
    elsewhere: null,
    machine: null,
    standingSince: null,
    focused: null,
    transcript: emptyTranscript(),
    talking: TADE,
    talks: {},
    transcriptScroll: 0,
    everyTime: false,
    paneScroll: 0,
    actionsScroll: 0,
    railScroll: 0,
    terminalScroll: 0,
    attached: [],
    typingIn: null,
    boxes: {},
    lastInputAt: null,
    lastKeyAt: null,
    presses: 0,
    question: null,
    dictation: null,
    menuPick: 0,
    menuTop: 0,
    historySearch: null,
    held: null,
    notice: null,
    flash: null,
    chose: false,
    hover: null,
    pressed: null,
    busy: null,
    answered: {},
    folded: [...FOLDED_AT_START],
    opened: [],
    hidingDone: false,
    removing: 0,
    side: 'agents',
    decision: null,
    threads: { place: null, thread: null },
    listScroll: 0,
    ticked: [],
    inboxWords: {},
    inboxMode: 'keys',
    inboxMore: null,
    there: {},
    queueViews: {},
    hushed: [],
    showingPlan: false,
    plans: null,
    schedule: null,
    expanded: [],
    scroll: 0,
    across: 0,
    planAcross: 0,
    page: { of: '', offset: 0 },
    card: { of: '', offset: 0 },
    panel: null,
    viewing: {},
    paneTab: {},
    openCheck: {},
    toasts: [],
    terminals: [],
    bottom: ORCHESTRATOR_TAB,
    bottomMode: 'open',
    keyboard: 'pane',
    leading: false,
    sizes: {},
    resizing: null,
    scrolling: null,
    splits: {},
    terminalSplit: null,
    order: {},
    spots: {},
    reordering: null,
    splitFocus: false,
    planShown: null,
    orchestratorDraft: '',
    talkBusy: [],
    turnThere: null,
  }
}

export interface TaskSnapshot {
  task: string
  state: TaskState
  reason?: string
  gate?: readonly string[]
  sizeChange?: string
  title?: string | null
  /** What was asked for, verbatim, as its task file has it. */
  intent?: string
  branch?: string
  lane?: string | null
  waiting?: boolean
  approval?: AgentPane['approval']
  lanes?: { id: string; kind: string; title?: string }[]
  finished?: { by: string; summary: string } | null
  done?: DoneRule
  by?: string
  queued?: QueuedView | null
  waitsOn?: readonly { task: string; why: string }[]
  /** What it was planned to change: what a plan made later is checked against. */
  touches?: readonly string[]
  /** The change it is one repository's share of, as its task file says. */
  effort?: string
  /** The persona its agent is told as, by name (`TaskFile.persona`): drawn as a quiet mark. */
  persona?: string
  servers?: readonly number[]
  conflicts?: readonly ConflictOn[]
  stalled?: boolean
}

/**
 * Replace what we know about tasks. Focus survives a refresh: losing your
 * place every time status is polled would make the app unusable.
 */
export function withTasks(state: AppState, tasks: TaskSnapshot[]): AppState {
  const answered = stillAnswered(state.answered, tasks)
  const panes = tasks.map((task) => ({
    task: task.task,
    project: task.task.split('/')[0] ?? task.task,
    name: task.task.split('/').at(-1) ?? task.task,
    title: task.title ?? null,
    ...(task.intent ? { intent: task.intent } : {}),
    branch: task.branch ?? '',
    lane: task.lane ?? null,
    state: task.state,
    ...(task.reason ? { reason: task.reason } : {}),
    ...(task.gate ? { gate: task.gate } : {}),
    ...(task.sizeChange ? { sizeChange: task.sizeChange } : {}),
    waiting: (task.waiting ?? false) && !(task.task in answered),
    approval: task.task in answered ? null : (task.approval ?? null),
    ...(task.waitsOn ? { waitsOn: task.waitsOn } : {}),
    lanes: task.lanes ?? (task.lane ? [{ id: task.lane, kind: 'agent' }] : []),
    ...(task.finished ? { finished: task.finished } : {}),
    ...(task.done ? { done: task.done } : {}),
    ...(task.by ? { by: task.by } : {}),
    ...(task.effort ? { effort: task.effort } : {}),
    ...(task.persona ? { persona: task.persona } : {}),
    ...(task.queued ? { queued: task.queued } : {}),
    ...(task.servers ? { servers: task.servers } : {}),
    ...(task.conflicts ? { conflicts: task.conflicts } : {}),
    ...(task.stalled ? { stalled: true } : {}),
  }))
  const focused = refocus(state, panes)
  const project =
    panes.find((pane) => pane.task === focused)?.project ??
    state.project ??
    panes[0]?.project ??
    null
  // Tabbing and a search walk you into another project without its tab, so
  // where you were is caught up with here, not at each place focus can move —
  // and an agent here put in front by any of them is leaving another machine.
  const elsewhere = focused === null ? state.elsewhere : null
  const moved = { ...state, panes, focused, project, answered, elsewhere }
  const next = focused === null ? moved : onMachine(moved, null)
  return { ...next, spots: whereYouWere(next) }
}

/** The projects from the config — the only place empty ones exist — and their names there. */
export function withProjects(
  state: AppState,
  names: readonly string[],
  titles: Readonly<Record<string, string>> = {},
): AppState {
  const known = [...names]
  return { ...state, known, titles: { ...titles }, project: state.project ?? known[0] ?? null }
}

/** The tabs in the order they were moved into (`moveProject`). */
export function withProjectOrder(state: AppState, order: readonly string[]): AppState {
  return { ...state, projectOrder: [...order] }
}

/**
 * Every project: the ones you moved where you moved them, then the rest as
 * your config lists them, then any a task belongs to that it does not name —
 * the shape `inOrder` gives the agents, for its reason. A project you never
 * moved keeps the place the config gave it: a preference nobody expressed is
 * never written over one they did.
 */
export function projects(state: AppState): string[] {
  const extra = new Set<string>()
  for (const pane of state.panes) if (!state.known.includes(pane.project)) extra.add(pane.project)
  const rest = [...state.known, ...[...extra].sort((a, b) => a.localeCompare(b))]
  const put = state.projectOrder.filter((name) => rest.includes(name))
  return [...put, ...rest.filter((name) => !put.includes(name))]
}

/**
 * Where a project would be moved one place that way, as the whole order: a
 * list half preference and half config is not one anything can be moved
 * through. Off either end is the order unchanged rather than a wrap — a tab
 * that jumped to the far side of a row is one nobody finds again.
 */
export function moveProject(state: AppState, project: string, by: -1 | 1): string[] {
  const order = projects(state)
  const at = order.indexOf(project)
  const to = at + by
  if (at < 0 || to < 0 || to >= order.length) return order
  const moved = order.filter((name) => name !== project)
  moved.splice(to, 0, project)
  return moved
}

/**
 * What a project is called on screen: the name it was given, or its own name.
 * One reading wherever a project is drawn as a label, because two would
 * disagree the moment somebody renamed one — while everywhere it is an *id* (a
 * task, a trailer, a path, a line of the journal) goes on using the name,
 * which is what makes a rename safe to offer at all. As text, because whoever
 * renamed it — the orchestrator can — typed it.
 */
export const shownProject = (state: { titles: Readonly<Record<string, string>> }, name: string) =>
  printable(state.titles[name] ?? name)

/**
 * Go to a project, and stand where you left it (`standingIn`).
 *
 * Focus follows, because a sidebar listing one project's tasks while the pane
 * shows another project's agent is two answers to "where am I" — and it follows
 * to the agent you were on here rather than to the top of the list, which was
 * somebody else's idea of where you were. The tab below comes with it; one that
 * is not this project's is the orchestrator's, the keyboard back on the pane.
 *
 * Arriving is `focusTask`, so coming back to an agent is the same act as
 * clicking it, its pane read from its newest line and not from wherever the
 * last project's was scrolled to. A plan or a schedule you had in front of you
 * instead stays behind, being as much one project's as an agent is — left
 * open, an empty project landed on `infra › plan  0 tasks`, which is nothing
 * anybody asked for — and the sidebar, another list, is read from its top and
 * its left.
 */
export function selectProject(state: AppState, project: string): AppState {
  const left = { ...state, spots: whereYouWere(state) }
  const stand = standingIn(left.spots[project], project, left)
  const arrived = stand.focused
    ? focusTask(left, stand.focused)
    : { ...left, focused: null, paneScroll: 0 }
  return onMachine(
    {
      ...arrived,
      project,
      elsewhere: null,
      bottom: stand.bottom ?? ORCHESTRATOR_TAB,
      ...(stand.bottom ? {} : { keyboard: 'pane' as const }),
      chose: true,
      scroll: 0,
      across: 0,
      showingPlan: false,
      plans: null,
      planAcross: 0,
      schedule: null,
    },
    null,
  )
}

/**
 * Every agent in the project in front of you, hidden or not. What the list is
 * drawn from, and what its count is out of: a list showing three of fourteen
 * has to know the fourteen to say so.
 */
export function agentsHere(state: AppState): AgentPane[] {
  // Queued work is not an agent yet: it waits in the SMART QUEUE until it starts.
  return state.panes.filter(
    (pane) => pane.project === (state.project ?? pane.project) && !pane.queued,
  )
}

/** The tasks down the side: the selected project's, in the order they come. */
export function tasksOf(
  state: AppState,
): Array<AgentPane & { focused: boolean; dragging: boolean }> {
  const here = agentsHere(state).filter(
    // Finished and hidden — except the one you are watching, because a list
    // that leaves out what is on the screen is a list that disagrees with it.
    (pane) => !(state.hidingDone && markOf(pane) === 'done' && pane.task !== state.focused),
  )
  const order = state.reordering
    ? { ...state.order, [state.reordering.project]: dragged(state, state.reordering) }
    : state.order
  return inOrder(here, order).map((pane) => ({
    ...pane,
    focused: pane.task === state.focused,
    dragging: pane.task === state.reordering?.task,
  }))
}

/** One group down the side: an effort, or the tasks in none. */
export interface EffortGroup {
  /**
   * Its name, or null for the tasks in no effort — which get no header at
   * all, because a heading that says "no effort" is noise in the common case
   * where nothing has one.
   */
  effort: string | null
  tasks: Array<AgentPane & { focused: boolean; dragging: boolean }>
}

/**
 * The tasks down the side, grouped by effort where there is more than one.
 *
 * Two unrelated streams in one repository — search performance and billing
 * emails, say — are one flat list of agents interleaved, which says nothing
 * about which is which. Two efforts is what says they are separate, so that is
 * what the list is grouped by, and only once there are two: with one effort or
 * none the side looks exactly as it looks today, which is the common case.
 *
 * Drawing only. `tasksOf` is unchanged and still decides the order, so what
 * you dragged is kept within each group.
 */
export function groupedTasks(state: AppState): EffortGroup[] {
  const tasks = tasksOf(state)
  const efforts: string[] = []
  for (const task of tasks) {
    if (task.effort && !efforts.includes(task.effort)) efforts.push(task.effort)
  }
  if (efforts.length < 2) return [{ effort: null, tasks }]
  const groups = efforts.map((effort) => ({
    effort,
    tasks: tasks.filter((task) => task.effort === effort),
  }))
  const rest = tasks.filter((task) => !task.effort)
  return rest.length > 0 ? [...groups, { effort: null, tasks: rest }] : groups
}

/** In what order the front of a path is listed: what needs deciding, then what starts soonest. */
const QUEUE_RANK: Readonly<Record<QueueState['kind'], number>> = {
  held: 0,
  ready: 1,
  waiting: 2,
  scheduled: 3,
  paused: 4,
}

/**
 * Queued work where the resolved path puts it: what it still waits on, how far
 * down the path it sits, and which queued work it hangs from.
 */
export interface QueueRow {
  pane: AgentPane & { queued: QueuedView; focused: boolean }
  /** How many things still have to happen before it. 0 is directly next. */
  depth: number
  /** The queued work it hangs from — the last of its waits — or null at the front of a path. */
  parent: string | null
  /** What the machine it is on said of it, drawn under its name in place of this machine's words. */
  says?: string
}

/**
 * What queued work is still behind, as the queue reads it now rather than as
 * it was planned: work that waits says what it waits on itself; work held or
 * ready is behind nothing — a decision, or room, is all it needs; work paused
 * or waiting for a clock is read from its plan, because pausing it hid what it
 * waits on.
 */
function stillAfter(
  pane: AgentPane & { queued: QueuedView },
  panes: readonly AgentPane[],
): string[] {
  const state = pane.queued.state
  if (state.kind === 'waiting') return [...state.on]
  if (state.kind === 'held' || state.kind === 'ready') return []
  return pane.queued.after
    .map((dep) => panes.find((one) => one.task === dep.task))
    .filter((one): one is AgentPane => one !== undefined && markOf(one) !== 'done')
    .map((one) => one.task)
}

/**
 * The project's queued work as the resolved tree has it: what comes next
 * first, and under each piece whatever waits on it, however deep. Work at the
 * front of a path is ordered by what needs deciding, then by what starts
 * soonest; the whole of one path is listed before the next one starts.
 */
export function queueTree(state: AppState): QueueRow[] {
  const here = state.panes.filter(
    (pane): pane is AgentPane & { queued: QueuedView } =>
      Boolean(pane.queued) && pane.project === (state.project ?? pane.project),
  )
  const byTask = new Map(here.map((pane) => [pane.task, pane]))
  const queued = new Set(byTask.keys())
  const after = new Map(here.map((pane) => [pane.task, stillAfter(pane, state.panes)]))
  const depths = new Map<string, number>()
  const depthOf = (task: string, seen: Set<string>): number => {
    const found = depths.get(task)
    if (found !== undefined) return found
    // A plan that waits on itself is a plan nobody can order: it stops here.
    if (seen.has(task)) return 0
    seen.add(task)
    const waits = after.get(task) ?? []
    // A wait on an agent already running is one hop, whatever it is doing.
    const at =
      waits.length === 0
        ? 0
        : 1 + Math.max(...waits.map((dep) => (queued.has(dep) ? depthOf(dep, seen) : 0)))
    depths.set(task, at)
    return at
  }
  for (const pane of here) depthOf(pane.task, new Set())

  const order = new Map(here.map((pane, i) => [pane.task, i]))
  const at = (pane: { queued: QueuedView }) =>
    pane.queued.state.kind === 'scheduled' ? pane.queued.state.at : (pane.queued.at ?? 0)
  const first = (a: string, b: string) => {
    const one = byTask.get(a)
    const two = byTask.get(b)
    if (!one || !two) return 0
    return (
      QUEUE_RANK[one.queued.state.kind] - QUEUE_RANK[two.queued.state.kind] ||
      at(one) - at(two) ||
      (order.get(a) ?? 0) - (order.get(b) ?? 0)
    )
  }
  // What it hangs from is the last of its waits: the deepest piece of queued
  // work it is behind. Waiting only on running agents puts it at the front.
  const under = new Map<string | null, string[]>()
  for (const pane of here) {
    const parent =
      (after.get(pane.task) ?? [])
        .filter((dep) => queued.has(dep) && dep !== pane.task)
        .sort(
          (a, b) =>
            (depths.get(b) ?? 0) - (depths.get(a) ?? 0) ||
            (order.get(a) ?? 0) - (order.get(b) ?? 0),
        )[0] ?? null
    under.set(parent, [...(under.get(parent) ?? []), pane.task])
  }
  for (const tasks of under.values()) tasks.sort(first)

  const rows: QueueRow[] = []
  const listed = new Set<string>()
  const walk = (task: string, parent: string | null) => {
    if (listed.has(task)) return
    const pane = byTask.get(task)
    if (!pane) return
    listed.add(task)
    rows.push({
      pane: { ...pane, focused: pane.task === state.focused },
      depth: depths.get(task) ?? 0,
      parent,
    })
    for (const child of under.get(task) ?? []) walk(child, task)
  }
  for (const task of under.get(null) ?? []) walk(task, null)
  // Work a ring of waits kept out of the walk is still work: it is listed too.
  for (const pane of [...here].sort((a, b) => first(a.task, b.task))) walk(pane.task, null)
  return rows
}

/**
 * The queued work the SMART QUEUE shows, in the resolved tree's order, as the
 * filter has it — and whatever you are looking at, filter or no filter: a list
 * that leaves out the thing in front of you is a list you cannot trust.
 */
export function queueRows(state: AppState): QueueRow[] {
  const view = queueViewOf(state)
  return queueTree(state).filter(
    (row) => row.pane.focused || shownBy(view, { queued: row.pane.queued, parent: row.parent }),
  )
}

/** What the SMART QUEUE shows in the project in front of you. */
export function queueViewOf(state: AppState): QueueView {
  return state.queueViews[state.project ?? ''] ?? WHOLE_QUEUE
}

/**
 * The same, changed: half of it at a time, since the scope and the switch are
 * two controls. The choice is that project's and outlives the window.
 */
export function showQueue(state: AppState, change: Partial<QueueView>): AppState {
  return {
    ...state,
    queueViews: {
      ...state.queueViews,
      [state.project ?? '']: { ...queueViewOf(state), ...change },
    },
  }
}

/**
 * The queued work in the project in front of you, as the filter shows it, in
 * the order the resolved tree puts it.
 */
export function queueOf(
  state: AppState,
): Array<AgentPane & { queued: QueuedView; focused: boolean }> {
  return queueRows(state).map((row) => row.pane)
}

/** How much queued work there is in the project in front of you, whatever the filter. */
export function queuedCount(state: AppState): number {
  return state.panes.filter(
    (pane) => pane.queued && pane.project === (state.project ?? pane.project),
  ).length
}

/**
 * Agents in the order you put them, project by project: the ones you dragged
 * where you dragged them, the rest after, in the order they came. Projects
 * keep the order they came in.
 */
export function inOrder<T extends { task: string; project: string }>(
  panes: readonly T[],
  order: Readonly<Record<string, readonly string[]>>,
): T[] {
  const first = new Map<string, number>()
  panes.forEach((pane, i) => {
    if (!first.has(pane.project)) first.set(pane.project, i)
  })
  const placed = (pane: T) => {
    const at = order[pane.project]?.indexOf(pane.task) ?? -1
    return at < 0 ? Number.MAX_SAFE_INTEGER : at
  }
  return panes
    .map((pane, i) => ({ pane, i }))
    .sort(
      (a, b) =>
        (first.get(a.pane.project) ?? 0) - (first.get(b.pane.project) ?? 0) ||
        placed(a.pane) - placed(b.pane) ||
        a.i - b.i,
    )
    .map((one) => one.pane)
}

/** A project's agents in the order they would have if the one being dragged were let go now. */
function dragged(state: AppState, move: { project: string; task: string; to: number }): string[] {
  const tasks = inOrder(
    state.panes.filter((pane) => pane.project === move.project),
    state.order,
  ).map((pane) => pane.task)
  const without = tasks.filter((task) => task !== move.task)
  const to = Math.max(0, Math.min(move.to, without.length))
  return [...without.slice(0, to), move.task, ...without.slice(to)]
}

/** Take hold of an agent to move it: it would land at place `to` in its project's list. */
export function dragAgent(state: AppState, task: string, to: number): AppState {
  const project = state.panes.find((pane) => pane.task === task)?.project
  if (!project) return state
  return { ...state, reordering: { project, task, to } }
}

/** Let go of the agent being moved: it stays where it was dropped, and is remembered there. */
export function dropAgent(state: AppState): AppState {
  const move = state.reordering
  if (!move) return state
  return {
    ...state,
    order: { ...state.order, [move.project]: dragged(state, move) },
    reordering: null,
  }
}

/**
 * Where focus goes after the tasks change.
 *
 * Once you have chosen, it stays where you put it — including on the
 * orchestrator, which is a real place to be and not merely the absence of a
 * pane. Before you have chosen anything, the first task is a better opening
 * view than an empty one. The distinction matters because this runs on a
 * timer: without it, tabbing to the orchestrator would last about two seconds.
 *
 * And falling back is always *within the project you are standing in*. Where
 * you are is a place, and closing an agent is not asking to be somewhere else
 * — but the fallback was the first pane there was, of any project, so closing
 * the last agent in one moved the window to whatever happened to be open in
 * the next. An empty project is a perfectly good place to be standing: with
 * nothing here to fall back to the answer is nothing, which is the same
 * `null` the orchestrator is, and `withTasks` then keeps the project you were
 * in. Only the person switches projects.
 */
function refocus(state: AppState, panes: AgentPane[]): string | null {
  // Before there is a project there is nothing to be inside, so everything
  // counts — which is the first look, where the first pane names the project.
  const here =
    state.project === null ? panes : panes.filter((pane) => pane.project === state.project)
  if (state.chose) {
    if (state.focused === null) {
      // Nothing in front of you is what a plan or a schedule you opened looks
      // like, and what an empty project looks like — and only the second of
      // those ends. An agent arriving in the project you are standing in is
      // the thing you were waiting for, so it goes in front of you: asking
      // the orchestrator for work and being left looking at the empty
      // project's own screen is the wrong end of the same bug. A project on
      // another machine is somewhere you went, like a plan.
      const went =
        state.showingPlan ||
        state.plans !== null ||
        state.schedule !== null ||
        state.elsewhere !== null ||
        state.machine !== null
      return went ? null : (here[0]?.task ?? null)
    }
    return panes.some((pane) => pane.task === state.focused)
      ? state.focused
      : (here[0]?.task ?? null)
  }
  return state.focused && panes.some((pane) => pane.task === state.focused)
    ? state.focused
    : (here[0]?.task ?? null)
}

export function focusTask(state: AppState, task: string): AppState {
  const pane = state.panes.find((one) => one.task === task)
  return pane
    ? onMachine(
        {
          ...state,
          focused: task,
          project: pane.project,
          elsewhere: null,
          chose: true,
          paneScroll: 0,
          // A different chain is a different picture: it is read from its front.
          planAcross: 0,
          showingPlan: false,
          plans: null,
          schedule: null,
        },
        null,
      )
    : state
}

/** The plan in front of you, where an agent's screen was: which work comes first, and what waits on what. */
export function showPlan(state: AppState): AppState {
  return onMachine(
    {
      ...state,
      focused: null,
      elsewhere: null,
      chose: true,
      showingPlan: true,
      plans: null,
      schedule: null,
      planAcross: 0,
    },
    null,
  )
}

/**
 * The Plans screen in front of you, where an agent's screen was: every plan,
 * or one plan's own graph. Read from its front, like any other picture.
 */
export function showPlans(state: AppState, effort: string | null = null): AppState {
  return onMachine(
    {
      ...state,
      focused: null,
      elsewhere: null,
      chose: true,
      showingPlan: false,
      plans: { effort },
      schedule: null,
      planAcross: 0,
    },
    null,
  )
}

/** A schedule in front of you, where an agent's screen was. */
export function openSchedule(state: AppState, id: string): AppState {
  return onMachine(
    {
      ...state,
      focused: null,
      elsewhere: null,
      chose: true,
      showingPlan: false,
      plans: null,
      schedule: id,
    },
    null,
  )
}

/**
 * The standing rules in the project in front of you — what AUTOMATIONS lists:
 * soonest first, then paused ones, then ones with nothing left to run.
 *
 * No filter of its own, and none to add. The queue's scope is a position in a
 * dependency tree, and a standing rule has no place in one: nothing waits on
 * it, it stands behind nothing, and it fires again whatever the queue is doing.
 * Which is the whole reason it stopped being listed among the queued work.
 */
export function schedulesShown(
  schedules: readonly ScheduleView[],
  state: AppState,
): ScheduleView[] {
  const rank = (one: ScheduleView) => (one.next.length === 0 ? 2 : one.paused ? 1 : 0)
  return schedules
    .filter((one) => one.project === (state.project ?? one.project))
    .map((one, i) => ({ one, i }))
    .sort(
      (a, b) =>
        rank(a.one) - rank(b.one) ||
        (a.one.next[0] ?? Number.POSITIVE_INFINITY) - (b.one.next[0] ?? Number.POSITIVE_INFINITY) ||
        a.i - b.i,
    )
    .map(({ one }) => one)
}

/**
 * The project's plan, as tasks and waits: every task something waits on, and
 * everything that waits, started or not. Work nothing waits on and that waits
 * on nothing is not part of a plan.
 */
export function planOf(state: AppState): Plan {
  const { here, waits } = planned(state)
  const inside = new Set(
    inPlan(
      here.map((pane) => pane.task),
      waits,
    ),
  )
  return { tasks: here.filter((pane) => inside.has(pane.task)), waits }
}

/** A plan, or a piece of one: the work in it, and what waits on what. */
export interface Plan {
  tasks: AgentPane[]
  waits: { from: string; to: string; why: string }[]
}

/** The project in front of you and every wait planned in it, started or not. */
function planned(state: AppState): {
  here: AgentPane[]
  waits: { from: string; to: string; why: string }[]
} {
  const here = state.panes.filter((pane) => pane.project === (state.project ?? pane.project))
  const waits = here.flatMap((pane) =>
    (pane.waitsOn ?? pane.queued?.after ?? []).map((dep) => ({
      from: dep.task,
      to: pane.task,
      why: dep.why,
    })),
  )
  return { here, waits }
}

/**
 * The whole dependency chain one piece of work sits on: everything it waits
 * on, however far back, everything that waits on it, however far forward, and
 * the waits between them. Its neighbours' neighbours are somebody else's path
 * and are left out — what is drawn is the path this work is on.
 */
export function chainOf(state: AppState, task: string): Plan {
  const { here, waits } = planned(state)
  const kept = onPath(task, waits)
  return {
    tasks: here.filter((pane) => kept.has(pane.task)),
    waits: waits.filter((wait) => kept.has(wait.from) && kept.has(wait.to)),
  }
}

/** Move focus along the sidebar, wrapping at both ends. */
/**
 * Move focus, counting the orchestrator as one of the things you can focus.
 *
 * It is where you type to Tade, so leaving it out of the cycle meant a window
 * with no tasks had nothing at all to type into — which is exactly the window
 * everybody sees first.
 */
export function focusBy(state: AppState, delta: number): AppState {
  // In Threads, what can be typed at are its boxes and the orchestrator's: no agent is in view.
  if (state.side === 'threads') return boxBy(state, delta, false)
  // `null` is the orchestrator, and it is always there. Being at it means its
  // line is open; the agent you were watching stays in view behind it. Agents
  // come in the order the list shows them.
  const ring: Array<string | null> = [
    ...inOrder(state.panes, state.order).map((pane) => pane.task),
    null,
  ]
  const here = state.dictation !== null ? null : state.focused
  const at = ring.indexOf(here)
  const next = (((Math.max(at, 0) + delta) % ring.length) + ring.length) % ring.length
  const focused = ring[next] ?? null
  if (focused === null) return openLine(state)
  const project = state.panes.find((pane) => pane.task === focused)?.project ?? state.project
  return { ...leaveLine({ ...state, spots: whereYouWere(state) }), focused, project }
}

/**
 * What an agent is shown as: what its work is called, once it has said, else
 * its name — as text, because the agent says what its title is, and an agent
 * that read a stranger's words can be talked into saying anything
 * (`printable`). Every surface that names one, the terminal's title included,
 * reads it here.
 */
export function shownName(pane: { name: string; title: string | null }): string {
  return printable(pane.title ?? pane.name)
}

/**
 * Which project a new agent belongs to, and what it is for.
 *
 * In order: a project named as the first word, the one you are looking at, or
 * the only one there is. Naming it is how you start work somewhere other than
 * where you are standing, and everything after the name is kept as said.
 */
export function whichProject(
  said: string,
  projects: readonly string[],
  current: string | null,
): { project: string | null; intent: string } {
  const { name, rest } = parseCommand(said)
  if (projects.includes(name)) return { project: name, intent: rest }
  const only = projects.length === 1 ? (projects[0] ?? null) : null
  const here = current && projects.includes(current) ? current : null
  return { project: here ?? only, intent: said.trim() }
}

/** Look at one of a task's lanes. */
export function viewLane(state: AppState, task: string, lane: string): AppState {
  const paneTab = { ...state.paneTab }
  // Clicking a lane's tab is leaving the actions tab: the two are one row of
  // tabs, and only one of them is in front.
  delete paneTab[task]
  return { ...focusTask(state, task), paneTab, viewing: { ...state.viewing, [task]: lane } }
}

/**
 * Show what a task has done — its commits, what is not committed, its review
 * and how its checks stand — in its pane, instead of a lane.
 */
export function viewActions(state: AppState, task: string): AppState {
  return {
    ...focusTask(state, task),
    paneTab: { ...state.paneTab, [task]: 'actions' },
    actionsScroll: 0,
  }
}

/** Whether the pane for this task is showing what it has done rather than a lane. */
export function showingActions(state: AppState, task: string | null): boolean {
  return task !== null && state.paneTab[task] === 'actions'
}

/**
 * Open a check on the ACTIONS tab, showing what it printed — or shut it, if it
 * is the one already open. Reading a failure is what the page is for, so it
 * happens here rather than in the conversation.
 */
export function toggleCheck(state: AppState, task: string, check: string): AppState {
  const open = state.openCheck[task] === check
  const openCheck = { ...state.openCheck }
  if (open) delete openCheck[task]
  else openCheck[task] = check
  return { ...state, openCheck }
}

/**
 * The lane a pane draws: the tab you chose while it is still alive, else the
 * agent. A shell you closed does not leave you looking at nothing.
 */
export function laneShown(state: AppState, pane: AgentPane): string | null {
  const chosen = state.viewing[pane.task]
  if (chosen && pane.lanes.some((lane) => lane.id === chosen)) return chosen
  return pane.lane
}

/**
 * The lane the pane draws for an agent on another machine: the terminal here
 * that is it (`Place.lane`), as an agent here is its own lane — or the one
 * that is another lane of its in front (`Place.tab`) — read live,
 * sized to the pane and typed into there. Null where none is open, where it
 * has gone, or where the panel below has it in front: one lane is drawn in one
 * place, and the pane falls back to its screen read over the link.
 */
export function laneThere(state: AppState): string | null {
  const place = state.focused === null ? state.elsewhere : null
  const lane = place?.agent === undefined ? undefined : (place.tab?.lane ?? place.lane)
  if (lane === undefined || state.bottom === lane) return null
  return state.terminals.some((one) => one.id === lane) ? lane : null
}

/** The lane in the pane, here or there: what is read into it, sized to it and watched. */
export function paneLane(state: AppState): string | null {
  const pane = state.panes.find((one) => one.task === state.focused)
  return pane ? laneShown(state, pane) : laneThere(state)
}

/**
 * The terminals, as the registry has them now. A tab whose terminal has gone
 * gives the front back to the orchestrator, and typing back to the agent.
 */
export function withTerminals(state: AppState, terminals: readonly TerminalTab[]): AppState {
  const gone =
    state.bottom !== ORCHESTRATOR_TAB &&
    !isTalkTab(state.bottom) &&
    !terminals.some((one) => one.id === state.bottom)
  return {
    ...state,
    terminals: [...terminals],
    ...(gone ? { bottom: orchestratorTabOf(state.machine), keyboard: 'pane' as const } : {}),
  }
}

/**
 * This project's terminals, and a terminal nobody's project has (`project: ''`),
 * in the order their tabs opened. Never a chat's lane: a chat is a
 * thread now, and threads are drawn in the Threads place alone.
 */
export function terminalsOf(state: AppState): TerminalTab[] {
  return state.terminals.filter(
    (tab) =>
      tab.agentThere !== true &&
      !isChatLane(tab.id) &&
      (tab.project === '' || tab.project === (state.project ?? tab.project)),
  )
}

/**
 * The tab in front, and only ever one `terminalsOf` keeps, whatever `bottom`
 * still names — the panel went on showing the terminal of the project you came
 * from, under a row of this project's tabs with none of them lit.
 */
export function activeTerminal(state: AppState): TerminalTab | null {
  return terminalsOf(state).find((terminal) => terminal.id === state.bottom) ?? null
}

/**
 * Put a terminal in front, with the keyboard in it: opening one is for typing
 * into. Unfolds the panel if it was folded, and closes the orchestrator's line.
 */
export function showTerminal(state: AppState, id: string): AppState {
  if (!state.terminals.some((terminal) => terminal.id === id)) return state
  return {
    ...leaveLine(state),
    bottom: id,
    keyboard: 'terminal',
    bottomMode: state.bottomMode === 'min' ? 'open' : state.bottomMode,
  }
}

/**
 * The orchestrator's tab in front, its line open to type on, and its conversation at the
 * newest line: opening it is for reading what it said last, as `showTalk` opens a server's.
 */
export function showOrchestrator(state: AppState): AppState {
  return {
    ...openLine(state),
    bottom: ORCHESTRATOR_TAB,
    keyboard: 'pane',
    bottomMode: state.bottomMode === 'min' ? 'open' : state.bottomMode,
    transcriptScroll: 0,
  }
}

/**
 * Drag a divider to a cell. The rail is as wide as the column you let go at,
 * and the sidebar as wide as the columns from the rail's edge to there
 * (`window.left`, the rail and its edge, none without one); the bottom panel
 * as tall as the rows from there to the buttons; the Inbox's UP NEXT as wide
 * as the columns from there to the window's right edge (`window.width`). `draw`
 * clamps them all to what the window can hold, and snaps the rail (`railWidthOf`).
 */
export function resizeTo(
  state: AppState,
  at: { x: number; y: number },
  window: { height: number; left?: number; width?: number },
): AppState {
  if (state.resizing === 'next' && window.width !== undefined) {
    const nextWidth = Math.max(1, window.width - 1 - at.x)
    return { ...state, sizes: { ...state.sizes, nextWidth } }
  }
  if (state.resizing === 'rail') {
    return { ...state, sizes: { ...state.sizes, railWidth: Math.max(1, at.x) } }
  }
  if (state.resizing === 'sidebar') {
    const sidebarWidth = Math.max(1, at.x - (window.left ?? 0))
    return { ...state, sizes: { ...state.sizes, sidebarWidth } }
  }
  if (state.resizing === 'bottom') {
    // Two rows at the foot are the rule and the buttons.
    const stripHeight = Math.max(1, window.height - 2 - at.y)
    return { ...state, bottomMode: 'open', sizes: { ...state.sizes, stripHeight } }
  }
  return state
}

/** Open or close a folder in the FILES tree. Closing one closes what is inside it too. */
export function toggleFolder(state: AppState, path: string): AppState {
  const expanded = state.expanded.includes(path)
    ? state.expanded.filter((open) => open !== path && !isBelow(open, path, 'posix'))
    : [...state.expanded, path]
  return { ...state, expanded }
}

/** Columns left of the first one in view, for a region that moves sideways. */
export function acrossOf(state: AppState, area: ScrollArea, total: number, shown: number): number {
  const most = Math.max(0, total - shown)
  if (area === 'plan') return Math.min(state.planAcross, most)
  if (area === 'sidebar') return Math.min(state.across, most)
  return 0
}

/**
 * Lines above the first one in view, for a region that scrolls. Each keeps it
 * its own way — a sidebar counts down from the top, a screen counts back from
 * the newest line — and a scrollbar is drawn from the one number they have in
 * common.
 *
 * `drawn` is where the last frame drew it (`Reach.at`), which is where a panel
 * following its keyboard is: the drawing brings the row into view from its
 * `scroll`, so the `scroll` is not on the screen, and a page key, a notch or
 * a grab on the thumb made from it started from somewhere nobody could see.
 * Everywhere else what is kept is what is drawn, and newer — a key read in the
 * same batch as the one before it lands where that one left it.
 */
export function offsetOf(
  state: AppState,
  area: ScrollArea,
  total: number,
  shown: number,
  drawn?: number,
  of?: string,
): number {
  const back = (lines: number) => Math.max(0, total - shown - lines)
  switch (area) {
    // Counted from the top, as the side is: the first machine is this one.
    case 'rail':
      return Math.max(0, Math.min(state.railScroll, total - shown))
    // Counted from the top, where the drawing put it: it follows the pick.
    case 'menu':
      return Math.max(0, Math.min(drawn ?? state.menuTop, total - shown))
    case 'sidebar':
      return Math.max(0, Math.min(state.scroll, total - shown))
    // A page rather than a screen: it counts down from the top, as the
    // sidebar does, because its first row is where you start reading.
    case 'actions':
      return Math.max(0, Math.min(state.actionsScroll, total - shown))
    case 'pane':
      return back(state.paneScroll)
    case 'terminal':
      return back(state.terminalScroll)
    case 'transcript':
      return back(state.transcriptScroll)
    case 'panel': {
      const panel = state.panel
      if (!panel || !('scroll' in panel)) return 0
      const follows = 'following' in panel && panel.following && drawn !== undefined
      return Math.max(0, Math.min(follows ? drawn : panel.scroll, Math.max(0, total - shown)))
    }
    case 'panel-side':
      return state.panel && 'listScroll' in state.panel
        ? Math.max(0, Math.min(state.panel.listScroll, Math.max(0, total - shown)))
        : 0
    // A picture of a chain is as tall as it is; it only ever moves sideways.
    case 'plan':
      return 0
    // Counted from the top, as the ACTIONS page is — and only on the page it
    // was kept for: anywhere else, a page starts where it starts.
    case 'page':
      return state.page.of === pageOf(state)
        ? Math.max(0, Math.min(state.page.offset, total - shown))
        : // A thread is a conversation: read from its newest line until somebody scrolls.
          // One with something new, from the first of it, where the drawing put that.
          state.side === 'threads' && state.threads.thread !== null
          ? Math.max(0, Math.min((state.threads.first && drawn) ?? total, total - shown))
          : 0
    // The same, for the request its bar was drawn for.
    case 'card':
      return state.card.of === of ? Math.max(0, Math.min(state.card.offset, total - shown)) : 0
    // A channel's messages are read from the newest, its threads as a list from the top.
    case 'list':
      // Where the drawing put it, round the thread just opened (`threads.reveal`).
      if (drawn !== undefined) return Math.max(0, Math.min(drawn, total - shown))
      if (state.threads.all) {
        const { scroll, follow } = state.threads.all
        return Math.max(0, Math.min((follow && drawn) ?? scroll, total - shown))
      }
      return streamed(state)
        ? back(state.listScroll)
        : Math.max(0, Math.min(state.listScroll, total - shown))
  }
}

/**
 * When the newest message somebody had at the foot of a conversation was said, while it is
 * scrolled off it: a channel's (`list`), or the open thread's (`page`). Undefined at the foot,
 * where nothing is new. Round the thread just opened, it is when that was opened.
 */
export function newestRead(state: AppState, area: 'list' | 'page'): number | undefined {
  if (area === 'page') {
    if (state.page.of === pageOf(state)) return state.page.end
    return state.side === 'threads' && state.threads.first ? state.threads.opened : undefined
  }
  if (state.threads.reveal) return state.threads.opened
  return state.listScroll > 0 ? state.listEnd : undefined
}

/** Going on up keeps what was newest as the foot was left; leaving it takes the last drawing's. */
function endKept(was: number | undefined, reach: Reach): { end?: number } {
  const end = was ?? reach.end
  return end === undefined ? {} : { end }
}

/**
 * Which page the main pane is on, as far as where it was scrolled to goes:
 * everything that decides what it draws, put together. Only ever compared,
 * so coming to another page — through whichever door, a blocking agent
 * raising itself included — finds it at its top, and no door has to remember
 * to put it there.
 */
export function pageOf(state: AppState): string {
  return JSON.stringify([
    state.project,
    state.focused,
    state.elsewhere,
    state.showingPlan,
    state.plans,
    state.schedule,
    // The Inbox's card is a page of its own: another card starts at its top.
    state.side === 'decisions' ? [state.decision, state.ticked.length > 1] : null,
    // So is a thread: another one starts at its newest line.
    state.side === 'threads' ? state.threads.thread : null,
    // And each card of Catch up, which is read from its top.
    ...(state.side === 'threads' && cardInFront(state.threads) !== null
      ? [state.threads.all?.catching?.card]
      : []),
  ])
}

/**
 * Take hold of a scrollbar, at a row of the window — or at a column of it,
 * for the one lying down. Grabbed on the thumb it moves with the pointer from
 * there; grabbed on the track the thumb comes to the pointer, which is what
 * every other scrollbar does.
 */
export function grabBar(
  state: AppState,
  bar: {
    area: ScrollArea
    total: number
    shown: number
    across?: boolean
    at?: number
    of?: string
    end?: number
  },
  track: { top: number; rows: number },
  y: number,
): AppState {
  const view = {
    total: bar.total,
    shown: bar.shown,
    rows: track.rows,
    offset:
      bar.across === true
        ? acrossOf(state, bar.area, bar.total, bar.shown)
        : offsetOf(state, bar.area, bar.total, bar.shown, bar.at, bar.of),
  }
  const thumb = thumbOf(view)
  const at = y - track.top
  const size = thumb?.size ?? 1
  const grab =
    thumb && at >= thumb.from && at < thumb.from + size
      ? at - thumb.from
      : Math.floor((size - 1) / 2)
  return scrollBarTo({ ...state, scrolling: { ...bar, ...track, grab } }, y)
}

/**
 * Drag the bar being held to a row of the window — or, lying down, to a column
 * of it — and move what it belongs to.
 */
export function scrollBarTo(state: AppState, y: number): AppState {
  const bar = state.scrolling
  if (!bar) return state
  const view = { total: bar.total, shown: bar.shown, rows: bar.rows, offset: 0 }
  const offset = offsetAt(view, y - bar.top - bar.grab)
  return atOffset(state, bar.area, offset, bar, bar.across === true)
}

/**
 * Scroll a region from where it is by `by` rows — or, `across`, by that many
 * columns — and never past either end.
 *
 * The one move every surface makes. A notch of the wheel, a key, a drag on
 * the bar: each works out where it means to land and lands there through
 * `atOffset`, so the three of them can never disagree about where the end is.
 * Which they used to: an agent's screen and a terminal had no end at all and
 * went on counting past the last line there was, so a flick past the bottom
 * bought a handful of notches that did nothing on the way back.
 *
 * `reach` is what the drawing said the region is. Nothing here lays anything
 * out to find that: the bar beside it carries the numbers already.
 */
export function scrollBy(
  state: AppState,
  area: ScrollArea,
  by: number,
  reach: Reach,
  across = false,
): AppState {
  if (by === 0 || !scrollable(reach)) return state
  const most = endOf(reach)
  const from = across
    ? acrossOf(state, area, reach.total, reach.shown)
    : offsetOf(state, area, reach.total, reach.shown, reach.at, reach.of)
  // A card is read row by row, and only what was drawn counts (`readOn`): one
  // move goes no further than the rows beside the ones last drawn, or a flick
  // would pass over rows nobody saw and leave a gap to go back for.
  const step = area === 'card' && reach.at !== undefined ? reach.shown : most
  const last = reach.at ?? 0
  const to = Math.max(0, last - step, Math.min(most, last + step, from + by))
  return to === from ? state : atOffset(state, area, to, reach, across)
}

/**
 * A panel's answer to a key, with the move it asked for made (`scrolled`):
 * through the one move, against what the body's bar was last drawn as, so a
 * page key and the wheel agree about where the end is and where the view is.
 */
export function panelMoved(state: AppState, outcome: PanelOutcome, reach: Reach): PanelOutcome {
  if (outcome.scroll === undefined || outcome.panel === null) return outcome
  const moved = scrollBy({ ...state, panel: outcome.panel }, 'panel', outcome.scroll, reach)
  const { scroll: _, ...rest } = outcome
  return { ...rest, panel: moved.panel }
}

/**
 * One step of a selection dragged past the top or the foot of a file being
 * typed in, on the edge's clock: the view moved through the one move, and the
 * line at the edge of the view it went towards, which the selection reaches.
 * `moved` is whether the view went anywhere. It once went on to the file's
 * last line, a screen past the last one drawn, so a drag back up spent steps
 * crawling the selection up a view that stood still.
 */
export function dragFileBy(
  state: AppState,
  rows: number,
  reach: Reach,
): { panel: Panel; line: number; moved: boolean } | null {
  const panel = state.panel
  if (panel?.kind !== 'file' || !panel.edit) return null
  const next = scrollBy(state, 'panel', rows, reach)
  const top = offsetOf(next, 'panel', reach.total, reach.shown)
  const foot = Math.min(top + reach.shown - 1, panel.edit.lines.length - 1)
  return {
    panel: next.panel ?? panel,
    line: Math.max(0, rows < 0 ? top : foot),
    moved: next !== state,
  }
}

/**
 * Put a region at an offset: `offset` lines above the first one in view, or
 * columns left of it.
 *
 * The other half of `offsetOf`, and the only writer. Where a region keeps its
 * place differs — a sidebar counts down from the top, a screen counts back
 * from its newest line — and this is the one place that difference is
 * written, as `offsetOf` is the one place it is read.
 */
export function atOffset(
  state: AppState,
  area: ScrollArea,
  offset: number,
  reach: Reach,
  across = false,
): AppState {
  if (across) {
    if (area === 'plan') return { ...state, planAcross: offset }
    if (area === 'sidebar') return { ...state, across: offset }
    return state
  }
  const back = Math.max(0, reach.total - reach.shown - offset)
  switch (area) {
    case 'rail':
      return { ...state, railScroll: offset }
    // The pick comes along, so it is never left out of view.
    case 'menu':
      return {
        ...state,
        menuTop: offset,
        menuPick: Math.max(offset, Math.min(state.menuPick, offset + Math.max(1, reach.shown) - 1)),
      }
    case 'sidebar':
      return { ...state, scroll: offset }
    case 'actions':
      return { ...state, actionsScroll: offset }
    case 'pane':
      return { ...state, paneScroll: back }
    case 'terminal':
      return { ...state, terminalScroll: back }
    case 'transcript':
      return { ...state, transcriptScroll: back }
    case 'panel':
      // A page being dragged by its bar is not following anything: what the
      // keyboard was last on must not pull it back under the pointer.
      return state.panel && 'scroll' in state.panel
        ? {
            ...state,
            panel: {
              ...state.panel,
              scroll: offset,
              ...('following' in state.panel ? { following: false } : {}),
            },
          }
        : state
    case 'panel-side':
      return state.panel && 'listScroll' in state.panel
        ? { ...state, panel: { ...state.panel, listScroll: offset } }
        : state
    case 'plan':
      return state
    case 'page':
      // At a conversation's end it is let go of again, so what is said next is still in view.
      return state.side === 'threads' && state.threads.thread !== null && back === 0
        ? { ...withoutFirst(state), page: { of: '', offset: 0 } }
        : {
            ...withoutFirst(state),
            page: { of: pageOf(state), offset, ...endKept(newestRead(state, area), reach) },
          }
    case 'card':
      return { ...state, card: { of: reach.of ?? '', offset } }
    case 'list': {
      if (state.threads.all) {
        const { follow: _follow, ...all } = state.threads.all
        return { ...state, threads: { ...state.threads, all: { ...all, scroll: offset } } }
      }
      const { reveal: _shown, ...threads } = state.threads
      const { listEnd: _end, ...rest } = state
      // Drawn round the thread just opened, it was off its foot only where the bar said so.
      const atFoot = state.threads.reveal && (reach.at ?? 0) >= reach.total - reach.shown
      const { end } = endKept(atFoot ? undefined : newestRead(state, area), reach)
      return {
        ...rest,
        threads,
        listScroll: streamed(state) ? back : offset,
        ...(end !== undefined && { listEnd: end }),
      }
    }
  }
}

/** The open thread, no longer held at its first unread line. */
export function withoutFirst(state: AppState): AppState {
  if (state.threads.first === undefined) return state
  const { first: _first, ...threads } = state.threads
  return { ...state, threads }
}

/**
 * The agents in the project in front of you that have finished: what `X`
 * closes, and what `H` hides. Read from every pane rather than from the list,
 * so hiding them never changes what `X` would close.
 */
export function doneTasks(state: AppState): AgentPane[] {
  return agentsHere(state).filter((pane) => markOf(pane) === 'done')
}

/** Show or hide the agents that have finished. */
export function toggleDone(state: AppState): AppState {
  return { ...state, hidingDone: !state.hidingDone }
}

/**
 * Whether a sidebar section is drawn open. Most are, unless you folded them;
 * one with nothing in it (`quiet`) is shut unless you opened it — which is how
 * the SMART QUEUE is there whether or not there is work waiting, and costs the
 * side a heading rather than a list of nothing.
 */
export function sectionOpen(state: AppState, section: string, quiet: boolean): boolean {
  if (state.opened.includes(section)) return true
  if (state.folded.includes(section)) return false
  return !quiet
}

/**
 * Fold or unfold a sidebar section.
 *
 * Only what differs from what the section does on its own is written down, so
 * folding one and opening it again leaves it following its own rule rather
 * than pinned to what it happened to be doing that minute.
 */
export function toggleSection(state: AppState, section: string, quiet = false): AppState {
  const want = !sectionOpen(state, section, quiet)
  const folded = state.folded.filter((name) => name !== section)
  const opened = state.opened.filter((name) => name !== section)
  if (want === !quiet) return { ...state, folded, opened }
  return want
    ? { ...state, folded, opened: [...opened, section] }
    : { ...state, folded: [...folded, section], opened }
}

/**
 * The tasks here waiting on you, across projects, in the order the tabs are:
 * the first of where `! N waiting` goes (`nextWaiting`, `there.ts`).
 */
export function waitingHere(state: AppState): string[] {
  return inOrder(state.panes, state.order)
    .filter((pane) => markOf(pane) === 'needs-you')
    .map((pane) => pane.task)
}

/** The project you are looking at, if you are looking at anything. */
export function focusedProject(state: AppState): string | null {
  return state.panes.find((pane) => pane.task === state.focused)?.project ?? null
}

/** Whether what is being typed is reaching for a command rather than words. */
export function noteTyping(state: AppState, at: number): AppState {
  return { ...state, lastInputAt: at }
}

/** An exchange Tade finished, into the conversation; `busy` while the orchestrator's turn goes on (`fromTurn`). */
export function addTurn(state: AppState, turn: Turn, busy = false): AppState {
  return { ...state, transcript: fromTurn(state.transcript, turn, busy) }
}

/**
 * Whether the conversation with the orchestrator is going on — a command
 * being chosen, or an answer coming — so the bottom panel should make room to read it.
 */
export function conversing(state: AppState): boolean {
  if (state.bottom !== ORCHESTRATOR_TAB) return false
  const listing = state.typingIn === null && (state.dictation?.startsWith('/') ?? false)
  // Not for typing: opening the line must not move everything above it. A
  // command being chosen needs the room for its list.
  return (
    listing ||
    onATurn(state.transcript) ||
    state.transcript.entries.some((entry) => entry.kind === 'tool' && entry.state === 'running')
  )
}

/**
 * Change the conversation. It follows the newest line — unless you have
 * scrolled back to read, which something arriving must not undo; saying
 * something yourself brings you back down.
 */
export function withTranscript(state: AppState, transcript: Transcript): AppState {
  const last = transcript.entries.at(-1)
  // A question from a thread arrives when its turn comes, not as you press enter here.
  const yours = last?.kind === 'you' && last.thread === undefined
  return {
    ...state,
    transcript,
    transcriptScroll: yours ? 0 : state.transcriptScroll,
  }
}

export function setQuestion(state: AppState, question: AppState['question']): AppState {
  return { ...state, question }
}

/**
 * Open, extend or close the dictation line.
 *
 * Closing it goes through `leaveLine`, so what was half-written is kept
 * whoever closes it — the one thing a window may never throw away.
 */
export function setDictation(state: AppState, dictation: string | null): AppState {
  if (dictation === null) return leaveLine(state)
  if (dictation === state.dictation) return state
  return { ...state, dictation, menuPick: 0, menuTop: 0 }
}

/**
 * The `/` menu's pick moved `by` rows among `total`, and its window moved only
 * as far as keeps the pick in it, `shown` rows tall.
 */
export function menuPicked(state: AppState, by: number, total: number, shown: number): AppState {
  if (total <= 0) return state
  const pick = Math.max(0, Math.min(total - 1, state.menuPick + by))
  const room = Math.max(1, shown)
  const top = Math.max(
    0,
    Math.min(total - room, Math.max(pick - room + 1, Math.min(state.menuTop, pick))),
  )
  return pick === state.menuPick && top === state.menuTop
    ? state
    : { ...state, menuPick: pick, menuTop: top }
}

/**
 * Leave the orchestrator's line, keeping what is on it.
 *
 * What you typed at Tade is the orchestrator's, not the focus's: moving to an
 * agent, a terminal, a picture's question or anywhere else may change where
 * the keyboard is and may never change what is on the line. So the text lives
 * in `orchestratorDraft` whether or not the line is open, and `dictation`
 * being null says only that it is closed.
 *
 * In the Threads place each channel and thread has a box of its own too (`openBox`), and the same
 * holds of them: what is half written in one stays in it (`boxes`).
 *
 * This, `openLine` and `openBox` are the only doors, because a half-written message
 * lost on the way to an agent is the same bug from the other side as one lost
 * to escape — and a rule each of a dozen call sites has to remember is a rule
 * half of them forgot.
 */
export function leaveLine(state: AppState): AppState {
  const { typingIn, dictation } = state
  if (typingIn === null)
    return { ...state, dictation: null, orchestratorDraft: dictation ?? state.orchestratorDraft }
  const left = { ...state, dictation: null, typingIn: null, historySearch: null }
  return dictation === null ? left : withBox(left, typingIn, { text: dictation })
}

/** Open the orchestrator's line, on whatever was last left on it. */
export function openLine(state: AppState): AppState {
  const at = state.typingIn === null ? state : { ...leaveLine(state), menuPick: 0, menuTop: 0 }
  return { ...at, dictation: at.dictation ?? at.orchestratorDraft }
}

const NO_DRAFT: BoxDraft = { text: '', attached: [] }

/** What is half written in a box of the Threads place, the cursor in it or not. */
export function boxDraft(
  state: Pick<AppState, 'boxes' | 'typingIn' | 'dictation'>,
  key: string,
): BoxDraft {
  const kept = state.boxes[key] ?? NO_DRAFT
  return state.typingIn === key && state.dictation !== null
    ? { ...kept, text: state.dictation }
    : kept
}

/** The state with part of a box's draft changed; an empty one is not kept. */
function withBox(state: AppState, key: string, part: Partial<BoxDraft>): AppState {
  const { [key]: was = NO_DRAFT, ...rest } = state.boxes
  const draft = { ...was, ...part }
  const empty = draft.text === '' && draft.attached.length === 0
  return { ...state, boxes: empty ? rest : { ...rest, [key]: draft } }
}

/**
 * The box of the Threads place in front, by its channel's or thread's key: the one `n` or enter
 * puts the cursor in. Null out of Threads, and where none is drawn: its Automations, and the
 * list of every channel's threads.
 */
export function boxInFront(state: Pick<AppState, 'side' | 'threads'>): string | null {
  if (state.threads.automations === true) return null
  return threadTypedInto(state) ?? channelTypedInto(state)
}

/** The cursor in a channel's or a thread's own box, on whatever was left in it. */
export function openBox(state: AppState, key: string): AppState {
  const { line: _line, ...threads } = state.threads
  const beside = key.startsWith('channel:') && threads.thread !== null
  const there: AppState = {
    ...state,
    threads: beside ? { ...threads, line: 'channel' } : threads,
    keyboard: 'pane',
    // A bottom panel over the whole window would be over the box.
    bottomMode: state.bottomMode === 'max' ? 'open' : state.bottomMode,
  }
  if (state.typingIn === key && state.dictation !== null) return there
  const left = leaveLine(there)
  return {
    ...left,
    typingIn: key,
    dictation: boxDraft(left, key).text,
    historySearch: null,
    menuPick: 0,
    menuTop: 0,
  }
}

/** The line opened by typing with no cursor anywhere: the box in front, else the orchestrator's. */
export function openFront(state: AppState): AppState {
  const key = state.dictation === null ? boxInFront(state) : null
  return key === null ? (state.dictation === null ? openLine(state) : state) : openBox(state, key)
}

/**
 * The cursor moved to the next box of the Threads place (`by` 1) or the one before: the channel's,
 * the open thread's where it is drawn `beside` it, then the orchestrator's.
 */
export function boxBy(state: AppState, by: number, beside: boolean): AppState {
  const front = boxInFront(state)
  const channel = channelOf((state.threads.place ?? DEFAULT_PLACE) as PlaceKey)
  const { thread } = state.threads
  const both = beside && front !== null && thread !== null && state.threads.all === undefined
  const ring: (string | null)[] = both
    ? [channel, thread, null]
    : front === null
      ? [null]
      : [front, null]
  // From no cursor at all, forward is the box in front and back is the orchestrator's.
  const at =
    state.dictation === null ? (by > 0 ? ring.indexOf(front) - 1 : 0) : ring.indexOf(state.typingIn)
  const next = ring[(((at + by) % ring.length) + ring.length) % ring.length] ?? null
  return next === null
    ? {
        ...openLine(state),
        bottom: talkingTo(state) === null ? ORCHESTRATOR_TAB : state.bottom,
        bottomMode: state.bottomMode === 'min' ? 'open' : state.bottomMode,
        keyboard: 'pane',
      }
    : openBox(state, next)
}

/**
 * The cursor where its box is: one whose channel or thread is no longer in front keeps its words,
 * and the cursor goes to the box that is there now — or to none, out of Threads and on a card,
 * whose keys are its answers.
 */
export function boxSettled(state: AppState): AppState {
  if (state.typingIn === null) return state
  const front = boxInFront(state)
  if (front === state.typingIn) return state
  const left = leaveLine(state)
  return front === null || (state.threads.thread === null && !front.startsWith('channel:'))
    ? left
    : openBox(left, front)
}

/** The pictures going with what is on the line, whoever's it is. */
export function attachedHere(state: AppState): readonly string[] {
  return state.typingIn === null ? state.attached : boxDraft(state, state.typingIn).attached
}

/** The pictures going with what is said in `key`'s box, or the orchestrator's for null. */
export function withAttached(
  state: AppState,
  key: string | null,
  paths: readonly string[],
): AppState {
  return key === null
    ? { ...state, attached: [...paths] }
    : withBox(state, key, { attached: paths })
}

/** Words refused, back in the box they were sent from, unless something else is written there now. */
export function wordsBack(state: AppState, key: string | null, said: string): AppState {
  if (state.typingIn === key && state.dictation !== null)
    return state.dictation === '' ? { ...state, dictation: said } : state
  if (key === null)
    return state.orchestratorDraft === '' ? { ...state, orchestratorDraft: said } : state
  return boxDraft(state, key).text === '' ? withBox(state, key, { text: said }) : state
}

/** What is on the orchestrator's own line, open or not. */
export function orchestratorWords(state: AppState): string {
  return (state.typingIn === null ? state.dictation : null) ?? state.orchestratorDraft
}

/**
 * Where words said now go: the thread or channel whose box has the cursor, or neither where it is
 * in the orchestrator's. Said with no cursor anywhere, as a phone's say is, the box in front's.
 */
export function typedInto(
  state: Pick<AppState, 'typingIn' | 'dictation' | 'side' | 'threads' | 'bottom'>,
): {
  thread: string | null
  channel: string | null
} {
  const key =
    state.dictation !== null ? state.typingIn : talkingTo(state) === null ? boxInFront(state) : null
  const channel = key?.startsWith('channel:') ? key : null
  return { thread: channel === null ? key : null, channel }
}

/** The line a search finds: the newest that contains it, or older ones for each ctrl+r again. */
export const historyMatch = matchSaid

/**
 * A key while searching back: typing narrows, ctrl+r looks further back,
 * enter or an arrow keeps what it found on the line, escape puts back what was
 * there. The line shows the match as it is found. Returns whether enter should
 * also send it. The rule is every composer's (`@tade/core`'s `said-history.ts`).
 */
export function searchKey(
  state: AppState,
  history: readonly string[],
  key: string | undefined,
  data: string,
): { state: AppState; send: boolean } {
  const search = state.historySearch
  if (!search) return { state, send: false }
  const step = searchStep(search, history, state.dictation ?? '', key, data)
  return {
    state: {
      ...state,
      historySearch: step.search,
      dictation: step.line,
    },
    send: step.send,
  }
}

/** Start searching back through what you said, keeping the line as it was to return to. */
export function startHistorySearch(state: AppState, history: readonly string[]): AppState {
  const started = startSearch(history, state.dictation ?? '')
  return { ...state, historySearch: started.search, dictation: started.line }
}

/** Show what is being held back at an agent's prompt. */
export function setHeld(state: AppState, held: string | null): AppState {
  return { ...state, held }
}

/**
 * Something Tade did or noticed, said in the conversation — where it stays,
 * rather than on a line the next one overwrote before it was read. What only
 * says a press was done is `acknowledge`'s.
 */
export function notice(state: AppState, notice: string | null, at: number): AppState {
  if (notice === null) return { ...state, notice }
  return { ...state, notice, transcript: tadeDid(state.transcript, notice, at) }
}

/**
 * React to something that happened. A pane that needs a human raises itself,
 * unless you are mid-sentence somewhere else: the app never pulls the screen
 * out from under you.
 */
export function onEvent(state: AppState, event: TadeEvent, now: number): AppState {
  const waiting = event.type === 'permission_request'
  const settled = event.type === 'permission_granted' || event.type === 'permission_denied'

  let next = state
  if (event.task && (waiting || settled)) {
    next = {
      ...next,
      panes: next.panes.map((pane) => (pane.task === event.task ? { ...pane, waiting } : pane)),
    }
  }

  // Somewhere you are not looking needs you: say so where you will see it,
  // without taking the screen.
  if (waiting && event.task && event.task !== state.focused) {
    next = {
      ...next,
      toasts: [...next.toasts.filter((t) => t.task !== event.task), { task: event.task, at: now }],
    }
  }
  if (settled && event.task)
    next = { ...next, toasts: next.toasts.filter((t) => t.task !== event.task) }
  if (!shouldRaise(next, event, now)) return next
  return { ...next, focused: event.task, notice: `${short(event.task ?? '')} needs you` }
}

/** Only something waiting on a human earns the screen, and only if you're idle. */
export function shouldRaise(state: AppState, event: TadeEvent, now: number): boolean {
  if (!event.task || event.urgency !== 'blocking') return false
  if (!state.panes.some((pane) => pane.task === event.task)) return false
  if (state.focused === event.task) return false
  if (state.lastInputAt !== null && now - state.lastInputAt < FOCUS_GUARD_MS) return false
  return true
}

export interface SidebarGroup {
  project: string
  tasks: Array<AgentPane & { focused: boolean }>
}

/** The sidebar: projects in name order, each with its tasks. */
export function sidebar(state: AppState): SidebarGroup[] {
  const groups = new Map<string, SidebarGroup>()
  for (const pane of state.panes) {
    const group = groups.get(pane.project) ?? { project: pane.project, tasks: [] }
    group.tasks.push({ ...pane, focused: pane.task === state.focused })
    groups.set(pane.project, group)
  }
  return [...groups.values()].sort((a, b) => a.project.localeCompare(b.project))
}

export type { AgentMark } from '@tade/core'
export { markOf } from '@tade/core/pure'

/** Which of the skin's tones each mark is drawn in. */
export const MARK_TONES: Readonly<Record<AgentMark, 'busy' | 'hint' | 'waiting' | 'bad' | 'done'>> =
  {
    working: 'busy',
    idle: 'hint',
    'needs-you': 'waiting',
    failed: 'bad',
    done: 'done',
    stopped: 'hint',
    parked: 'hint',
  }

/**
 * The spinner's frames: three dots walking round the edge of a braille cell,
 * all four rows of it, so they turn about its middle.
 *
 * The six-dot set it was (`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`) never lit the bottom row. Ghostty
 * draws braille itself, the cell's four rows edge to edge of the line, so
 * those turned in the top three quarters of it, above the name beside them;
 * a font's braille sits inside its letters and hid that. Round the whole cell
 * the two agree.
 */
export const SPINNER = '⠋⠙⠸⢰⣠⣄⡆⠇'

/** How long each frame of the spinner is shown: ten a second, and so ten frames a second while one turns. */
export const SPIN_MS = 100

/** Which spinner frame to show at a moment. */
export function spinner(now: number): string {
  return SPINNER[Math.floor(now / SPIN_MS) % SPINNER.length] ?? '⠋'
}

/**
 * The one character that shows what an agent is doing, by its shape as well
 * as its colour: colour is decoration, and eight dots in five colours are eight
 * identical dots to anyone who cannot tell the colours apart. Working turns.
 *
 * Queued work is not an agent and has no mark of its own — `markOf` reads it
 * as stopped — so it is named here beside them: the project tabs count it, and
 * two drawings of one vocabulary drift apart.
 */
export function markGlyph(mark: AgentMark | 'queued', now = 0): string {
  switch (mark) {
    case 'working':
      return spinner(now)
    case 'idle':
      return '●'
    case 'needs-you':
      return '!'
    case 'failed':
      return '✕'
    case 'done':
      return '✓'
    case 'parked':
      return '‖'
    case 'queued':
      return '◌'
    default:
      return '○'
  }
}

/**
 * A working agent that has said nothing for a while: the spinner's cell, full
 * and still. It is still working — `markOf` says so, and it keeps working's
 * tone — but it no longer turns, which is how the away view draws it too
 * (`.mk-stall`), where it is filed as stuck.
 */
export const STALLED = '⣿'

export function glyph(pane: Marked & { stalled?: boolean }, now = 0): string {
  const mark = markOf(pane)
  return mark === 'working' && pane.stalled === true ? STALLED : markGlyph(mark, now)
}

export function paneTitle(pane: AgentPane): string {
  const parts = [pane.project, pane.name]
  if (pane.lane) parts.push(pane.lane.split('/').at(-1) ?? '')
  return parts.filter(Boolean).join(' · ')
}

/** What the top-right of the window says. */
export function headline(state: AppState): string {
  const waiting = state.panes.filter((pane) => pane.waiting).length
  return waiting > 0 ? `${waiting} waiting` : ''
}

export type KeyAction =
  | { kind: 'focus-next' }
  | { kind: 'focus-previous' }
  | { kind: 'approve' }
  | { kind: 'deny' }
  | { kind: 'help' }
  | { kind: 'search' }
  | { kind: 'quit' }
  /** Stop the turn the orchestrator is on, and leave what you typed alone. */
  | { kind: 'interrupt' }
  /** Step off the orchestrator's line, which only ever happens with nothing on it. */
  | { kind: 'leave-line' }
  /** The Inbox card's box or its Later choices give the keyboard back to its keys. */
  | { kind: 'inbox-keys' }
  /** Throw away what you were about to send: the line, and the pictures with it. */
  | { kind: 'discard' }
  /** Put the keyboard on the orchestrator's line. */
  | { kind: 'orchestrator' }
  /** Do what a button of that name does. */
  | { kind: 'run'; action: string }
  /** Finish the command being typed on the orchestrator line. */
  | { kind: 'complete' }
  /** The agent in this place in the sidebar, counting from one. */
  | { kind: 'agent-number'; n: number }
  /** The project in this place along the top, counting from one. */
  | { kind: 'project-number'; n: number }
  /** The leader: the next key is the window's, in a lane with the keyboard or not. */
  | { kind: 'lead' }
  /** The machine rail folded to its boxes, or opened all the way out (the leader, then `0`). */
  | { kind: 'rail' }
  /** The leader pressed twice, or before a key the lane has after it: the lane is sent the key itself. */
  | { kind: 'lead-through' }
  /**
   * Search in a shell's lane, where whose the key is turns on its program:
   * Search when the program is `when` — at its prompt, or full screen — and
   * the key itself into the lane otherwise. Asked of the driver as the key
   * arrives (`WorkspaceDriver.fullScreen`), because nothing here can know.
   */
  | { kind: 'search-or-lane'; when: 'at-prompt' | 'full-screen' }
  | { kind: 'none' }

/**
 * Keys the shell claims. Everything it doesn't claim is typed into the focused
 * agent, so an agent's own keybindings keep working.
 */
/** Keys that do what a button does. */
const RUNS = new Set([
  'next-waiting',
  'new-agent',
  'new-terminal',
  'new-thread',
  'open-project',
  'extensions',
  'settings',
  'bottom-max',
  'reload',
  'plans',
])

/** `agent-3` and `project-2`, as the key names them. */
function numberAction(key: string): KeyAction | null {
  const match = /^(agent|project)-([1-9])$/.exec(key)
  if (!match) return null
  const n = Number(match[2])
  return match[1] === 'agent' ? { kind: 'agent-number', n } : { kind: 'project-number', n }
}

/** The agent in a place in the sidebar: the project in front's agents, in the order shown. */
export function focusNumber(state: AppState, n: number): AppState {
  const task = tasksOf(state)[n - 1]
  return task ? focusTask(state, task.task) : state
}

/** The project in a place along the top. */
export function projectNumber(state: AppState, n: number): AppState {
  const name = projects(state)[n - 1]
  return name ? selectProject(state, name) : state
}

/**
 * What escape means where you are. Exactly one of these, never two: "escape
 * closed the picker *and* stopped the model" is the bug this exists to make
 * impossible, so the precedence is written down once and read everywhere.
 *
 * A panel first, because it has the keyboard; then whatever you are typing
 * into that is not Tade's own line, because pi interrupts on escape and vim
 * leaves insert mode on it and a window that ate the key would break both;
 * then searching back through what you said, which escape ends; and only
 * then the orchestrator's turn. What is typed on the line is never touched by
 * any of them — losing a half-written message because you wanted to stop the
 * model is the worst version of this key.
 */
export type EscapeMeans =
  'panel' | 'lane' | 'search' | 'interrupt' | 'leave' | 'inbox-keys' | 'nothing'

export function escapeMeans(state: AppState): EscapeMeans {
  if (state.panel) return 'panel'
  // A terminal or an agent with the keyboard answers escape itself.
  if (state.dictation === null) {
    if (state.keyboard === 'terminal' && activeTerminal(state)) return 'lane'
    // The Inbox's card covers the agent, so escape is the window's there.
    if (state.focused !== null && !inboxInFront(state)) return 'lane'
  }
  // The card's box or its Later choices have the keyboard: escape gives it back to the card's keys.
  if (inboxInFront(state) && state.inboxMode !== 'keys' && inboxCardIn(state) !== null)
    return 'inbox-keys'
  if (state.historySearch) return 'search'
  // On another machine's orchestrator's tab, what is thinking is that one;
  // on this one's, its turn here, or one of the same conversation on the hub.
  const there = talkingTo(state)
  if (
    there === null
      ? onATurn(state.transcript) || state.turnThere !== null
      : state.talkBusy.includes(there)
  )
    return 'interrupt'
  // Stepping off the line, and only ever with nothing on it to lose: escape
  // backs out of where you are everywhere else, and here there is nothing for
  // it to back out of until the line is empty. With something typed it does
  // nothing at all, which is the whole point of the key.
  // A box of the Threads place shows what is left in it, so it is left with words in it too.
  if (state.dictation !== null && (state.typingIn !== null || !somethingTyped(state)))
    return 'leave'
  return 'nothing'
}

/**
 * The thread in front in the Threads place, by its key: the open one, else the one whose Catch up
 * card is in front, or null where neither is. One answer for which box is in front
 * (`boxInFront`) and for which thread a slash command is about (`wire/threads.ts`). Where a typed
 * line goes is the box with the cursor (`typedInto`).
 */
export function threadTypedInto(state: {
  side: string
  threads: { thread: string | null; line?: 'channel'; all?: UnreadView }
}): string | null {
  if (state.side !== 'threads' || state.threads.line === 'channel') return null
  return state.threads.thread ?? cardInFront(state.threads)
}

/**
 * The channel in front in the Threads place, by its key, whose box begins a thread: the open one,
 * where no thread is in front of it. Null over the list of every channel's threads: no channel is
 * in front there.
 */
export function channelTypedInto(state: Pick<AppState, 'side' | 'threads'>): string | null {
  if (threadTypedInto(state) !== null) return null
  if (state.side !== 'threads' || state.threads.all !== undefined) return null
  return channelOf((state.threads.place ?? DEFAULT_PLACE) as PlaceKey)
}

/** Whether the open channel is its messages in the order sent, rather than its threads as a list. */
export function streamed(state: Pick<AppState, 'threads'>): boolean {
  const place = channelOf((state.threads.place ?? DEFAULT_PLACE) as PlaceKey)
  return (state.threads.sorts?.[place] ?? 'sent') === 'sent'
}

/** Whether there is anything on the orchestrator's line to throw away. */
export function somethingTyped(state: AppState): boolean {
  if (state.dictation === null) return false
  return state.dictation !== '' || attachedHere(state).length > 0 || state.historySearch !== null
}

export function keyAction(key: string, state: AppState): KeyAction {
  // Cmd and a digit (`appKey`): the machine in that place down the rail, from
  // anywhere — a lane with the keyboard included, since no program in one is
  // ever sent Cmd by the terminal, and a key that worked only off the lane
  // would be one you had to think about before pressing.
  const stand = /^stand-([1-9])$/.exec(key)
  if (stand) return { kind: 'run', action: `stand-nth:${stand[1]}` }
  // A lane with the keyboard gets every key: nano's ctrl+k cuts a line, a
  // shell's tab completes, Claude Code's shift+tab changes its mode. The window
  // keeps two — the leader, after which one key means what it means everywhere
  // else; and Search, which is how anybody gets anywhere, except where a
  // full-screen program has the lane — and that is the whole of the rule,
  // rather than a list of what a lane may have.
  if (laneWithKeyboard(state) !== null) {
    // An agent is never a full-screen program somebody is editing in, so its
    // ctrl+k is Search, and the leader first is its own. A shell's turns on
    // what is running in it, which only the driver can say: Search at its
    // prompt and nano's cut inside nano, the leader first the other way round.
    if (key === 'search') {
      if (agentHasKeyboard(state))
        return state.leading ? { kind: 'lead-through' } : { kind: 'search' }
      return { kind: 'search-or-lane', when: state.leading ? 'full-screen' : 'at-prompt' }
    }
    if (!state.leading) return key === 'leader' ? { kind: 'lead' } : { kind: 'none' }
    if (key === 'leader') return { kind: 'lead-through' }
    // Escape after the leader is the way out of the lane: to Tade's own line.
    if (key === 'escape') return { kind: 'orchestrator' }
  }
  // Escape is only ever the window's where the window is what you are typing
  // at, and only ever one thing: `escapeMeans` says which.
  if (key === 'escape') {
    const means = escapeMeans(state)
    if (means === 'interrupt') return { kind: 'interrupt' }
    if (means === 'leave') return { kind: 'leave-line' }
    if (means === 'inbox-keys') return { kind: 'inbox-keys' }
    return { kind: 'none' }
  }
  // Typing a command, tab finishes it rather than moving on.
  if (key === 'tab' && (state.dictation?.startsWith('/') ?? false)) return { kind: 'complete' }
  if (key === 'tab') return { kind: 'focus-next' }
  if (key === 'shift+tab') return { kind: 'focus-previous' }
  // ctrl+c throws away what you were about to send, and quits once there is
  // nothing left to throw away — which is what the agent's own editor does
  // too, and why "press it again" needs no timer here: the second press has
  // nothing to clear, so it quits however long you took over it.
  if (key === 'ctrl+c') return somethingTyped(state) ? { kind: 'discard' } : { kind: 'quit' }
  if (key === 'search') return { kind: 'search' }
  if (key === 'orchestrator') return { kind: 'orchestrator' }
  // The leader where the window has the keyboard too: the keys that only ever
  // follow it — the rail's, and a machine by its place down it — are the same
  // wherever you are typing.
  if (key === 'leader') return state.leading ? { kind: 'none' } : { kind: 'lead' }
  if (key === 'rail') return state.leading ? { kind: 'rail' } : { kind: 'none' }
  // Every line's time in the conversation, or only each stretch's: after the
  // leader, so a `t` typed on the line is still a `t`.
  if (key === 'times')
    return state.leading ? { kind: 'run', action: 'transcript-times' } : { kind: 'none' }
  if (key === 'every-todo') return state.leading ? { kind: 'run', action: key } : { kind: 'none' }
  const machine = /^machine-([1-9])$/.exec(key)
  if (machine && state.leading) return { kind: 'run', action: `stand-nth:${machine[1]}` }
  if (key === 'keys') return { kind: 'run', action: key }
  // ctrl+j is pi's newline too (`tui.input.newLine`): with words on the line it
  // is theirs, and the Threads place only from a line with nothing on it.
  if (key === 'threads-tab')
    return somethingTyped(state) ? { kind: 'none' } : { kind: 'run', action: key }
  // alt+up and alt+down step through the threads with something unread, only
  // in the Threads place: anywhere else they are the line's.
  if (key === 'previous-unread' || key === 'next-unread')
    return state.side === 'threads' ? { kind: 'run', action: key } : { kind: 'none' }
  if (RUNS.has(key)) return { kind: 'run', action: key }
  const numbered = numberAction(key)
  if (numbered) return numbered
  if (approvalInFront(state) && key === 'a') return { kind: 'approve' }
  if (approvalInFront(state) && key === 'd') return { kind: 'deny' }
  return { kind: 'none' }
}

/**
 * The lane the keyboard is in — a terminal below, the half of a split it is
 * on, or the agent you are watching — or null where the window has it: a
 * panel open, the orchestrator's line, an approval card in front of the agent
 * (a card Tade drew, answered with `a` and `d`), or a pane with no lane in it.
 * The one reading of it: `keyAction` gives such a lane every key but the
 * leader and — outside a full-screen program — Search, and the strip
 * says how to reach the window from it.
 */
export function laneWithKeyboard(state: AppState): string | null {
  if (state.panel !== null || state.dictation !== null) return null
  const terminal = activeTerminal(state)
  if (state.keyboard === 'terminal' && terminal) {
    const split = terminalSplitShown(state)
    return split && state.splitFocus ? split.lane : terminal.id
  }
  // The Inbox's card is where the agent's screen would be: its box has the
  // keys, and an agent nobody can see is typed into by nobody.
  if (inboxInFront(state)) return null
  if (approvalInFront(state)) return null
  const pane = state.panes.find((one) => one.task === state.focused)
  if (pane) return typingLane(state, pane)
  return state.keyboard === 'pane' ? laneThere(state) : null
}

/**
 * Whether the lane with the keyboard is an agent's own — the agent you are
 * watching, a chat in the panel below, an agent on another machine — rather
 * than a shell, which may have a full-screen program in it. Another lane of an
 * agent's (a shell its pane has a tab for, a split's half) is a shell.
 */
export function agentHasKeyboard(state: AppState): boolean {
  const lane = laneWithKeyboard(state)
  if (lane === null) return false
  if (lane === laneThere(state)) return state.elsewhere?.tab === undefined
  if (isChatLane(lane)) return true
  return state.panes.some((pane) => pane.lane === lane && pane.task === state.focused)
}

/**
 * Whether an agent's approval card is in front of you, so that `a` and `d`
 * answer it: a key never decides something that is not on screen.
 *
 * Only while one is actually waiting, never while a line to Tade is being
 * typed, and never while a panel is open — it has the keyboard, and the ones
 * that ask something take the middle and fade the pane behind them. Asked by
 * `keyAction` and by the away panel's keys with nobody at the door
 * (`Away.decide`), so the two cannot come to disagree.
 */
/**
 * Whether the Inbox is where an agent's screen would be — its card, what is
 * ticked, or the mark with nothing chosen: the main pane is the Inbox's, so no
 * lane behind it has the keys.
 */
export function inboxInFront(state: AppState): boolean {
  // With nothing chosen the pane is the Inbox's too: the mark, never the agent behind it.
  // The Threads place is the same: the pane is a thread's, and no agent behind it is typed into.
  return state.side === 'decisions' || state.side === 'threads'
}

/**
 * The Inbox item whose answer box has the keyboard, by its key, or null: the
 * one card in front, on this machine — another machine's is answered there —
 * while nothing else has the keys (a panel, the orchestrator's line, a
 * terminal below). What it does with them is `wire/keyboard.ts`'s.
 */
export function inboxBoxIn(state: AppState): string | null {
  const key = inboxCardIn(state)
  // Another machine's card has no box here, but for a question it put
  // (`isAskedThere`'s shape, spelt here because `there.ts` reads this file).
  const there = key?.startsWith('there:') === true && !key.includes(':asked:')
  return key !== null && state.inboxMode === 'box' && !there ? key : null
}

/**
 * The Inbox item whose card has the keyboard in key mode (`INBOX_KEYS`), or
 * null: the card in front — this machine's or another's, which is stepped
 * through and opened but answered there — while its box does not have it.
 */
export function inboxKeysIn(state: AppState): string | null {
  const key = inboxCardIn(state)
  return key !== null && state.inboxMode !== 'box' ? key : null
}

/** The card in front with nothing else holding the keys (a panel, the line, a terminal), or null. */
function inboxCardIn(state: AppState): string | null {
  if (state.side !== 'decisions' || state.panel !== null || state.dictation !== null) return null
  if (state.keyboard === 'terminal' && activeTerminal(state)) return null
  if (state.ticked.length > 1 || state.decision === null) return null
  return state.decision
}

export function approvalInFront(state: AppState): boolean {
  if (state.panel !== null || state.dictation !== null) return false
  // The Inbox's card covers the agent's, so its approval card is not on screen.
  if (inboxInFront(state)) return false
  const focused = state.panes.find((pane) => pane.task === state.focused)
  // An answer still on its way keeps both, so a second press is told so rather than typed.
  return focused !== undefined && (focused.waiting || focused.task in state.answered)
}

/**
 * Why a key may not allow what the agent in front asks, or null where it may:
 * only the request whose card the last frame drew (`offered`) with its Allow
 * button, so a yes is never to something nobody could read — nor, where its
 * card scrolls, to something nobody has read to its end. A second press,
 * its card already answered and gone, is let through to be told so.
 */
export function notSeen(state: AppState, offered: Offered | null): string | null {
  const asked = offeredBy(state)
  if (asked === null) {
    const answered = state.focused !== null && state.focused in state.answered
    return answered ? null : CARD_NOT_DRAWN
  }
  if (offered?.task === asked.task && offered.request === asked.request) {
    return offered.unread ? CARD_NOT_READ : null
  }
  return showingActions(state, asked.task) ? CARD_BEHIND_ACTIONS : CARD_NOT_DRAWN
}

/** Said for the allow key where its card has rows nobody has seen yet. */
export const CARD_NOT_READ =
  'Not allowed yet: not all of what it wants to run has been shown. Turn the wheel over its card, or press page down, until you have seen all of it. Deny still works.'

/** Said for the allow key where the card it would answer is not drawn. */
export const CARD_NOT_DRAWN =
  'Not allowed: what it wants to run is not shown here. Make its pane wider or taller to see it. Deny still works.'

/** The same, where its ACTIONS tab is what covers the card. */
export const CARD_BEHIND_ACTIONS =
  'Not allowed: the ACTIONS tab covers what it wants to run. Open its agent tab to see it. Deny still works.'

/**
 * An agent with its approval card in front, for a, d or a press to answer:
 * what a toast's Show and a row in Search do. Off its ACTIONS tab, which
 * covers the card, even where no lane of it runs.
 */
export function openCard(state: AppState, task: string): AppState {
  const lane = state.panes.find((one) => one.task === task)?.lane
  const there = lane ? viewLane(state, task, lane) : focusTask(state, task)
  const { [task]: _actions, ...paneTab } = there.paneTab
  return {
    ...leaveLine(there),
    paneTab,
    keyboard: 'pane',
    splitFocus: false,
    toasts: there.toasts.filter((one) => one.task !== task),
  }
}

export function removeAttachment(state: AppState, path: string): AppState {
  return { ...state, attached: state.attached.filter((p) => p !== path) }
}

function short(task: string): string {
  return task.split('/').at(-1) ?? task
}
