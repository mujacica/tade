import type { ListPrice, PlanStanding, Priced, Runtime, TaskRunTime, TaskWorked } from '@tade/core'
import type {
  Answered,
  Askable,
  ChannelOwner,
  InboxPulse,
  ReactionState,
  TalkIn,
  ThreadArea,
  ThreadFold,
  ThreadLive,
  Todo,
  Waiting,
  WaitingInThread,
} from '@tade/core/pure'
import type { CursorStyle, LanePointing, LaneScrolling } from '@tade/drivers-core'
import type { Action } from './commands.ts'
import type { FileEntry } from './files.ts'
import type { LayoutPrefs } from './layout.ts'
import type { Linker } from './links.ts'
import type { Machines, RemoteScreen } from './machines.ts'
import type { ScheduleView } from './model.ts'
import type { PanelContext } from './panels/context.ts'
import type { AgentOffers, ThinkerOffers } from './panels/menu/state.ts'
import type { PlanRow } from './plans.ts'
import type { HeldLines } from './scroll.ts'
import type { Skin } from './skin.ts'
import type { ApiKeyRow, SpendView } from './spend.ts'
import type { TalkShown, TalkTab } from './talk-tab.ts'
import type { OrchestratorShown } from './talks.ts'
import type { CardRead } from './view/approval.ts'

// What the window is handed, as data.
//
// `view.ts` draws it and `panels/` draws the panel over it, but the shape of
// what they are given belongs to neither of them: `live.ts` fills most of it
// in without drawing anything, and a panel names a `Change` without knowing
// what a window looks like. Kept inside the drawing, it made a cycle out of
// two files that never call each other — `view` wants `drawPanel`, the panels
// wanted `Change` — and gave the polling a reason to import the renderer. So
// the contract lives here, on its own, and everything that has to name a
// piece of it reads this file.
//
// Types only. Nothing here runs and nothing here draws; a rule about any of
// it belongs in `model.ts`.

/**
 * What a harness lets a person ask of a running agent, and of a turn in
 * flight. They are declared beside the panels that read them, and named here
 * because the frame is what carries them.
 */
export type { AgentOffers, ThinkerOffers }

/**
 * What a lane's screen is like around its text: how many lines it holds,
 * where what you type lands — counted back from the last line captured, as
 * the driver reports it — and whose the scrolling is.
 */
export interface LaneView {
  lines: number
  /** How tall the lane really is, as its driver says. Absent where nothing has said yet. */
  rows?: number
  cursor: { back: number; column: number }
  /**
   * Who the wheel over it belongs to, as the driver found the program in it
   * has left its screen. Absent where nothing has said yet, which reads as
   * the window's, because that is what every lane was until one said
   * otherwise.
   */
  scrolling?: LaneScrolling
  /**
   * How much of the pointer the program in it asked for, as the driver found
   * it. Absent where nothing has said yet, which reads as nobody's, because
   * that is what every lane was until one asked.
   */
  pointing?: LanePointing
  /**
   * How its program wants the cursor drawn: shown or hidden, a block, an
   * underline or a bar, blinking or not. Absent where nothing has said, which
   * is a steady block, shown.
   */
  cursorStyle?: CursorStyle
  /** A command is running in it, as the driver found. Absent where it cannot say. */
  busy?: boolean
}

/** A short word or figure with its own colour, as the window is handed one. */
export interface MarkView {
  text: string
  tone?: 'quiet' | 'good' | 'warning' | 'bad'
}

/**
 * A row an extension keeps in the sidebar, as the window draws it: two rows,
 * like every other item down the side.
 *
 * `marks` are what it *is* and go beside the name; `figures` are what it
 * *counts* and go under it. One row for both made them fight for the columns a
 * name needs, and the name is the one column that cannot be abbreviated
 * without lying.
 */
export interface ListRowView {
  /** `<extension>.<list>`, so a click knows which list it came from. */
  section: string
  id: string
  title: string
  /** What it is called on its own, in front of the title: `#412`. */
  label?: string
  note?: string
  marks?: readonly MarkView[]
  /** The figures under it: what its checks and verdicts came to, what blocks it. */
  figures?: readonly MarkView[]
  /** Since when it has been whatever it is, and the word for that: `3h open`. */
  age?: { since: number; says: string }
  links?: readonly { title: string; url: string }[]
  /** What clicking it runs: one of the extension's own tools. */
  opens?: { tool: string; input?: Record<string, unknown> }
  /** The task it is about, when it is about one. */
  task?: string
  /**
   * The project whose work it is: the side draws it in that project and
   * nowhere else. Absent is "nobody can say", and such a row is drawn in every
   * project rather than in none.
   */
  project?: string
}

/** A section an extension keeps in the sidebar. */
export interface ListSectionView {
  id: string
  title: string
  rows: readonly ListRowView[]
  /** Why the rows are stale or absent. One quiet row says it. */
  problem: string | null
  /** When the rows last answered well, so a failed ask can be drawn as of then. */
  goodAt?: number
  /**
   * Whether its rows can be opened in a window of their own — the section's
   * own declaration, so a click knows before it asks. False is a section
   * clicked exactly as every section was before one could.
   */
  summarises?: boolean
}

/**
 * One row in full, once it has been asked for: the window a click opens.
 *
 * The window knows nothing about what is in it. A heading, marks under it,
 * named groups of marks, label-and-value facts, and links — a review, a Sentry
 * issue and a dependency all describe themselves in that.
 */
export interface RowSummaryView {
  title: string
  marks?: readonly MarkView[]
  groups?: readonly { label: string; marks: readonly MarkView[]; note?: string }[]
  facts?: readonly { label: string; value: string; tone?: MarkView['tone'] }[]
  links?: readonly { title: string; url: string }[]
}

/**
 * One thing an agent said or did, with what came either side of it, as the panel a search result
 * opens draws it (`panels/said`): each event already cleaned and made words on the thread that
 * read it, and which of them was found.
 */
export interface SaidView {
  /** Whose words: the agent's name, and its project. */
  agent: string
  project: string
  events: readonly {
    /** What it was, in a word: `told`, `said`, `thought`, `ran`, `got back`, `asked`. */
    as: string
    at: string | null
    text: string
  }[]
  /** Which of them is the one found; null where it is no longer in the record. */
  found: number | null
}

/** A commit on the branch, as the ACTIONS tab draws it. */
export interface CommitView {
  sha: string
  subject: string
  at: number
  /** The task its `Tade-Task:` trailer names; null where it carries none. */
  task: string | null
  /** What it touched, as git counted it. Null where that could not be read. */
  files: number | null
  added: number | null
  removed: number | null
}

/** One check, as the ACTIONS tab draws it: what it is, what ran, and what it said. */
export interface CheckView {
  id: string
  /**
   * Where it comes from (`checkKind`): the commit hook, the related tests, a
   * CI step, or the config's one test command. Absent from a view made before
   * it was said, which a reader takes as a CI step.
   */
  kind?: 'hook' | 'related' | 'ci' | 'command'
  /** What it checks, as the project says it. */
  title: string | null
  /** The command line, exactly as it runs. */
  run: string | null
  /** `passed`, `failed`, `running`, `queued`, `skipped`, `not run`. */
  state: string
  /** Merging waits on it. */
  required: boolean
  /**
   * Why it does not run here, in a few words: what the reading found, or that
   * somebody turned it off. Null is a check Tade runs on this machine, which
   * is the whole of how the page tells its two categories apart.
   */
  skip: string | null
  /**
   * What somebody said about running it here, over what the reading says —
   * `checks.run_here`. Null where nobody has said anything, which is what the
   * control on the row toggles between.
   */
  chosen: boolean | null
  /** Checks that must have passed first. */
  needs: readonly string[]
  /** One line, as the command said it last. Never invented. */
  summary: string | null
  /** How long it took — or, while it runs, when it started. */
  seconds: number | null
  startedAt: number | null
  /** When it finished. */
  at: number | null
  /** The commit it ran against. */
  commit: string | null
  /** It ran at an earlier commit, over the very bytes this one holds. */
  carried: boolean
  /** What its output said, read back from what it printed. */
  counts: readonly { label: string; count: number; tone: 'good' | 'bad' | 'quiet' }[]
  /** The files it named, and what about each. */
  places: readonly { path: string; at: string | null; note: string | null }[]
  /** Files it named beyond those. */
  more: number
  /** The last lines it printed, for reading a failure without leaving the page. */
  tail: readonly string[]
}

/**
 * What an agent has done, as the ACTIONS tab draws it: the commits that carry
 * its own trailer, what is not committed, the review it is out for and how
 * its project's checks stand at the commit in hand. Every field is a query
 * somebody else answered — nothing here is remembered, and drawing it reads
 * nothing.
 */
export interface ActionsView {
  task: string
  branch: string | null
  base: string | null
  ahead: number | null
  behind: number | null
  /** How many files are changed and not committed in the tree it works in. */
  dirty: number
  /**
   * It works in a checkout it shares with other agents, so which of those
   * files are its own cannot be told — which the page says, rather than
   * counting somebody else's work as this agent's.
   */
  shared: boolean
  /** The commit the checks are about. */
  commit: string | null
  /** Its own: the commits whose trailer names this task, newest first. */
  mine: readonly CommitView[]
  /** Everything else on the branch since it started, newest first. */
  others: readonly CommitView[]
  /**
   * The review this branch is out for, when a forge knows of one — the row the
   * extension keeps, as it keeps it, rather than a reading of the one drawn
   * down the side. Drawn in two rows here as it is there: what it is beside
   * its number, what its checks and verdicts came to underneath.
   */
  review: ListRowView | null
  checks: readonly CheckView[]
  /**
   * What the required checks add up to at this commit. `unknown` is a first
   * class answer: a check nobody ran is not a check that passed.
   */
  rollup: 'pass' | 'fail' | 'unknown'
  /**
   * What the related tests say beside an `unknown` rollup — "related tests
   * passed, full run pending" (`pendingWords`) — and never a green. Null where
   * they add nothing.
   */
  pending?: string | null
  /** Where the checks were read from, or what to do when there are none. */
  source: string
  /**
   * What the reading could not place as a check at all: somebody's action, an
   * install, a job that deploys. Drawn beside the checks that do not run here,
   * because that is what they are — and said rather than dropped, since a list
   * that quietly holds less than CI does is how a tick here comes to be read
   * as a tick there.
   */
  unread: readonly string[]
  /** A run going on in this worktree now, whoever started it; `since` null where its machine did not say. */
  running: { since: number | null; by: string; done: number; total: number } | null
  /** What this cannot say: no forge, no network, what a local run does not prove. */
  notes: readonly string[]
  /**
   * Where its machine sends how the checks stand and nothing else of the work
   * — a linked server's look — the sentence saying so, drawn once in place of
   * the branch, the commits and what is uncommitted, which are not known
   * rather than none. Absent everywhere else.
   */
  unsaid?: string
}

/**
 * A note down the side: what was said, and what is known beside it.
 *
 * `summary` is a headline somebody wrote when the note was taken — never a
 * reading of `text`, which is kept word for word and is the only thing nothing
 * could recover. A note taken before anybody wrote one has none, and is drawn
 * in its own words instead.
 */
export interface NoteShown {
  text: string
  at: string
  summary?: string
  /** A task id, a project name, or null when it is about everything. */
  scope?: string | null
  /** More tasks or projects the same words are about. */
  also?: readonly string[]
  /** Where it came from: `voice`, `window`, `cli`, `orchestrator`. */
  by?: string
}

/**
 * What a server said its project's checkout and notes hold (`peek`): CHANGES,
 * FILES, GIT and NOTES, for the agent `task` there or the project's own
 * checkout. A list is null where it was not read, never empty for that.
 */
export interface HereThere {
  machine: string
  project: string
  task: string | null
  changes: readonly Change[] | null
  base: string | null
  files: readonly FileEntry[] | null
  marks: Readonly<Record<string, string>>
  where: NonNullable<Frame['where']> | null
  notes: readonly NoteShown[]
}

/** A file the task has changed, as git sees it. */
export interface Change {
  path: string
  /** `M`odified, `A`dded, `D`eleted, `R`enamed, `?` untracked, `U`nmerged. */
  mark: string
  added: number | null
  removed: number | null
}

export interface Frame {
  width: number
  height: number
  /** The focused lane's screen, as captured. May carry ANSI. */
  screen: string
  /**
   * How far back that lane can be read, and where typing lands in it: what the
   * scrollbar beside it and the block on it are drawn from. Absent where
   * nothing has been read yet, and the pane draws neither.
   */
  paneScreen?: LaneView | null
  /**
   * How much of the command on the card in front the window's earlier frames
   * drew (`Painted`): its Allow is offered once that and this frame are all of it.
   */
  cardRead?: CardRead | null
  /** The orchestrator's own screen, when it is running where you can see it. */
  orchestrator?: string
  /**
   * The skills of the conversation the line goes to, as the `/` menu lists them after the
   * commands (`wire/slash-skills.ts`): the last list read, while the menu is open.
   */
  slashSkills?: readonly Action[]
  /** The `@` picker, while a name is being typed on a line that goes in a thread or a channel (`wire/mentions.ts`). */
  mention?: MentionShown
  /** Who can be asked where the line goes, once somebody typed an `@` on it: what its label is worked out from. */
  askable?: readonly Askable[]
  /**
   * The terminal in front of the bottom panel: its screen as captured, and —
   * while finding in it — its scrollback as plain text, the line found, and
   * what was looked for.
   */
  terminal?: {
    screen: string
    find?: { lines: readonly string[]; line: number | null; query: string } | null
    /** How far back it can be read, and where typing lands in it. */
    view?: LaneView | null
  }
  /**
   * The lines the window is holding of the two lane screens, by which of them
   * it is. The screen drawn is a cut of these, so this is how far back a
   * selection in one reaches once it has been scrolled: as far as the window
   * has read, and no further — nothing here invents a line nobody has seen.
   */
  held?: ReadonlyMap<'pane' | 'terminal', HeldLines>
  /**
   * The files of the focused agent's worktree, or of the project when there is
   * none: `null` until the folder has been read, and where it could not be.
   */
  files?: readonly FileEntry[] | null
  /** Why the checkout or an opened folder could not be read; null where all was read. */
  filesUnread?: string | null
  /** Why the checkout itself could not be read, without an opened folder's reason. */
  checkoutUnread?: string | null
  /** What git says about those files, by path: `M`, `A`, `D`, `R`, `U`, `!`. */
  fileMarks?: Readonly<Record<string, string>>
  /**
   * Where the work is: the project's repository, the branch in front of you,
   * and — for an agent — the branch it started from and the worktree it is in.
   * Paths as you would type them.
   */
  where?: {
    repo: string
    branch: string | null
    base: string | null
    worktree: string | null
    /** Where that is on this machine, in full: the worktree, or the repository. */
    path: string
    /** The same, from your home as you would type it: `~/src/checkout`. */
    shownPath?: string
    /** Where the agent's work came from — an issue, a trace — each opened by a click. */
    links?: readonly { title: string; url: string }[]
    /** The ports a dev server is serving a page on: the agent's, or with none in front every agent's here. */
    servers?: readonly number[]
  } | null
  /** What the focused agent has changed since it branched: `null` until git has answered. */
  changes?: readonly Change[] | null
  /**
   * How many rows CHANGES and FILES drew when they last had an answer. One that
   * has not looked at what is in front of you now holds that room under its `…`,
   * so NOTES below it stays where it was rather than jumping up and back down.
   */
  roomHeld?: { changes: number; files: number }
  /** What the focused agent has done, for the ACTIONS tab beside its screen. */
  actions?: ActionsView | null
  /** The sections extensions keep in the sidebar, as they last answered. */
  lists?: readonly ListSectionView[]
  /** The branch those changes are counted against. */
  base?: string | null
  /** Notes about this project and everything, oldest first: named by when they were said. */
  notes?: readonly NoteShown[]
  /**
   * Today's spend, in total and by task. Absent until the journal has been
   * read, which is unknown and drawn as nothing rather than as a nought.
   */
  spend?: Spend
  /**
   * No look at status has landed yet: which agents there are is unknown, not
   * none, and what is drawn from them says *looking…* rather than "none yet".
   */
  looking?: boolean
  /**
   * The person asked for less motion (`surfaces.window.reduce_motion`): what would
   * move only to be alive — the empty pane's mark — holds still. Spinners
   * still turn, because they say something is working.
   */
  reduceMotion?: boolean
  /**
   * How much of every sign-in's plan is used, as its harness last said — and
   * for the ones that cannot say, why not.
   *
   * All of them, whatever the strip has room to draw: which one it shows is the
   * window's to choose from these (`planShown`), and what is offered as
   * somewhere else to go is read from the ones it is not showing.
   *
   * Never money. A subscription is not charged per turn, so what is used up is
   * a share of a rolling window, and it is drawn as its own thing rather than
   * folded into a total that would then mean nothing.
   */
  plan?: readonly PlanStanding[]
  /**
   * API keys beside the plans: Tade's spend folded from the journal and the
   * provider's own cached figure, in separate fields and never one total.
   * The strip rotates through them in its plan slot; the Spend page and Away's
   * Usage list every one.
   */
  apiKeys?: readonly ApiKeyRow[]
  /**
   * What the agent you are looking at runs on, as configured, and how that
   * provider is paid for: `signed in`, `API key`, `env API key`.
   */
  route?: {
    harness: string
    model: string | null
    /** How hard new agents think, when a level was chosen. */
    thinking?: string | null
    provider: string | null
    credential?: string | null
  }
  /**
   * The sign-in the agent you are looking at runs as — its harness's own, or
   * an account added beside it; for a harness on another's sign-ins (Pi
   * Durable on Claude Code's) the one it borrows — and the fullest window of
   * that plan, as tade_limits reads it. Absent or null where its harness keeps
   * its own sign-ins out of Tade's reach, or nothing has been learned yet.
   */
  account?: {
    /** As every surface names it: `@personal`, `own sign-in`, `claude-code @work` for a borrowed one. */
    label: string
    /**
     * The fullest window: what is left of it, 0 to 100, and its length (`5h`,
     * `7d`). `atMost` where the reading is remembered rather than held now (at
     * most that much is left), and `ago` how long since it was said, where that
     * is long enough to say (`ACCOUNT_FRESH_MS`). Null where nothing has said
     * — never drawn as all of it left.
     */
    left: { percent: number; window: string; atMost?: true; ago?: number } | null
    /** Whether its harness can move it to another account: the chip is then a menu. */
    movable: boolean
  } | null
  /** What it says it actually runs on, and how full its context is. */
  vitals?: { model: string | null; thinking?: string | null; contextPercent: number | null } | null
  /**
   * What its harness lets a person ask of it. A control it does not offer is
   * not drawn; absent, everything is, as it always was.
   */
  offers?: AgentOffers | null
  /**
   * Other machines' Tades this one is an owner of, and what each last said
   * about its projects — folded into text by `machines.ts`. Absent where none
   * is configured, which draws the window as it always was.
   */
  machines?: Machines
  /**
   * The screen of the agent on another machine you are looking at, as its
   * server last said — read only while you look (`wire/server-agent.ts`).
   */
  remoteScreen?: RemoteScreen
  /**
   * What a project's checkout and notes hold on the server you are standing
   * in, for the agent in front there or the project's own checkout, as its
   * newest peek said — asked only while you stand there (`wire/server-here.ts`).
   */
  remoteHere?: HereThere
  /** The orchestrators to choose between here, where there are several (`talks.ts`). */
  orchestrators?: readonly OrchestratorShown[]
  /** Which of them a line typed in the open thread goes to, where there are several. */
  threadAsks?: string
  /** Each linked server's orchestrator, a tab beside this one's (`talk-tab.ts`). */
  talkTabs?: readonly TalkTab[]
  /** That machine's conversation, while its orchestrator's tab is in front (`wire/server-talk.ts`). */
  talk?: TalkShown
  /** The Spend panel's view, when it is open. */
  spendView?: SpendView | null
  /** What the open panel needs that the window does not: a menu, a diff, models. */
  panel?: Partial<
    Pick<
      PanelContext,
      | 'items'
      | 'changes'
      | 'ahead'
      | 'branch'
      | 'base'
      | 'diff'
      | 'comments'
      | 'commentTo'
      | 'choices'
      | 'modelTroubles'
      | 'settings'
      | 'accounts'
      | 'ownOff'
      | 'ownUsed'
      | 'updates'
      | 'updatesBusy'
      | 'lanesSurvive'
      | 'configPath'
      | 'budgetWarnings'
      | 'openRows'
      | 'browsing'
      | 'homeDir'
      | 'entries'
      | 'running'
      | 'backgroundJobs'
      | 'backgroundShown'
      | 'backgroundOpen'
      | 'searching'
      | 'viewing'
      | 'found'
      | 'terminalName'
      | 'extensions'
      | 'harnessExtensions'
      | 'servers'
      | 'extensionsRoot'
      | 'models'
      | 'modelsFrom'
      | 'modelTarget'
      | 'currentModel'
      | 'payers'
      | 'waits'
      | 'todos'
      | 'saidView'
      | 'shares'
      | 'written'
      | 'setup'
      | 'extensionView'
      | 'summary'
      | 'away'
      | 'domain'
      | 'connect'
      | 'bumpHistory'
      | 'settingHistory'
      | 'folderReports'
      | 'projectLinks'
      | 'groupShown'
    >
  >
  /** Tade's home, as you would type it, for showing where worktrees go. */
  home?: string
  /**
   * Who pays for the orchestrator's model: its provider, and what is wrong with
   * how it is paid for.
   *
   * `problem` is null in the ordinary case and nothing is drawn for it. The
   * strip used to say `signed in` there, which is the answer nobody needs: it
   * cost three columns to tell somebody that the thing they are talking to is
   * working. What belongs in a strip is what needs them — a provider with no
   * credential for it, which is a turn that will fail.
   */
  orchestratorAccount?: { provider: string | null; problem: string | null }
  /**
   * The anti-sleep hold: whether the machine is being held awake now, and why
   * it is not where it cannot be (`NO_HOLD_HERE`, a spawn that failed).
   *
   * `held` is what came of the setting rather than the setting itself, so the
   * button can never say the machine is awake because somebody asked for it.
   * Undefined is a frame nothing looked for it in — the goldens, a panel drawn
   * on its own — and draws as not held, which is what it is by default.
   */
  awake?: { held: boolean; problem: string | null }
  /** What the first run left out is still to be offered, and an agent has worked: one line says so. */
  setupRest?: boolean
  /**
   * The away view, for the strip's chip: whether anything is listening, and how
   * many paired devices have a page open on it. Read off the listener and its
   * streams, never the config — `enabled` with every bind refused is off.
   * Undefined is a frame nothing looked for it in and draws no chip at all.
   */
  remote?: { on: boolean; devices: number }
  /**
   * Updates, for the strip's chip: how many of the programs Tade runs, Tade
   * among them, the last check said could move forward with a command Tade
   * knows; the run going now, as steps ended of steps; and whether Tade itself
   * moved in this window and runs the old one until it reloads. Undefined is
   * nothing to say, and draws no chip.
   */
  updates?: { behind: number; running: { done: number; of: number } | null; reload: boolean }
  /** A picture is on the clipboard, and has not been taken or turned down. */
  clipboardImage?: boolean
  /** Extensions that need setting up, or are broken: a badge beside the Extensions button. */
  extensionsNeedYou?: number
  /** The second lane of a split pane, as captured. */
  splitScreen?: string
  /** The second terminal of a split bottom panel. */
  splitTerminal?: Frame['terminal']
  /** The window's own keys as set, for the shortcuts sheet. */
  bindings?: Readonly<Record<string, string>>
  /** The box with the cursor, as its editor draws it, rules included, while it is being typed in. */
  input?: {
    lines: string[]
    /** Where the pasted `@`s in the words on it are: they ask nobody (`quotedAfter`). */
    quoted?: readonly number[]
    /** Which of its rows of text the caret is on: what a box too short for them all shows. */
    caret?: number
  }
  /**
   * The Inbox card's answer box, as its editor draws it, for the item `key`:
   * its rows of text, none while it is empty; the rules above and below, with
   * what they say of rows scrolled out of view; and the caret an empty box
   * draws, empty where it does not have the keyboard (`inboxBoxIn`). Absent,
   * the card draws it empty.
   */
  /** How the card takes the keys (`AppState.inboxMode`): its foot and Later's choices read it. */
  inboxMode?: 'keys' | 'box' | 'later'
  /** The card whose folded words are unfolded (`AppState.inboxMore`), by its item's key. */
  inboxMore?: string | null
  /**
   * The Inbox's last answer (`Decisions.holding`): while `sending`, held and
   * not yet written, `u` takes it back; once sent, what was done, and `u`
   * hands it to Tade to undo. Said over the card that came after it.
   */
  inboxHeld?: { said: string; sending: boolean; until: number } | null
  /**
   * What was handed over with the document the card in front is about, but it
   * (`Decisions.filesOf`): each opened by a press, and what they were made from apart.
   */
  inboxFiles?: {
    key: string
    files: readonly { path: string; name: string; said: string }[]
    sources: readonly string[]
    said: string
  } | null
  inboxBox?: {
    key: string
    lines: readonly string[]
    rules: readonly [string, string]
    caret: string
    focused: boolean
  }
  /**
   * How many jobs the orchestrator left running in the background
   * (`wire/jobs.ts`): drawn in the strip while any is, pressed for the list
   * with a Stop each. Absent or 0 draws nothing.
   */
  background?: number
  /** What extensions keep in the status bar. */
  statuses?: readonly {
    extension: string
    text: string
    tone: 'quiet' | 'warning' | 'bad'
    viewable: boolean
  }[]
  /** The orchestrator's model, shown on its tab: undefined where the window has no orchestrator. */
  orchestratorModel?: string | null
  /** How hard the orchestrator thinks, as the config has it; null where nothing was chosen. */
  orchestratorThinking?: string | null
  /**
   * What its harness can be asked of a turn in flight, as `offer()` reads it.
   * Whether escape says it stops anything is read from here and never from
   * which harness it is.
   */
  orchestratorOffers?: ThinkerOffers | null
  /** Text extensions know how to open, made clickable wherever it is shown. */
  linkers?: readonly Linker[]
  now?: number
  /** The acknowledgement showing now (`flashing`), drawn in the rule over the foot. */
  flash?: string | null
  /** Something landed in the conversation while it was not in front (`unreadSince`). */
  unread?: boolean
  /**
   * How a moment is said: `18:00`. The machine's own time unless given, which
   * the screens tests do, so a screen does not change with the time zone.
   */
  clock?: (at: number) => string
  /** Every schedule, as the SMART QUEUE shows it. */
  schedules?: readonly ScheduleView[]
  /**
   * What waits on somebody (`waitingItems`), for DECISIONS and every count of
   * it: the one list the window, the away view and a place's badge all read.
   */
  waiting?: readonly Waiting[]
  /** The Inbox tile's pulse now (`inboxPulseAt`): something just arrived, or waits unseen. */
  inboxPulse?: InboxPulse | null
  /** What waited and was answered lately, and by whom (`answeredFrom`), newest first. */
  answered?: readonly Answered[]
  /**
   * The Threads place (`wire/threads.ts`): the area, every thread, and each
   * Inbox item's thread — or what it is doing while the journal is read.
   * Asked only while the place or the Inbox is open.
   */
  threads?: ThreadsFacts | { loading: string }
  /** What is still open of what was asked for in the project in front (`wire/todos.ts`); null until read. */
  todos?: readonly Todo[] | null
  /** How many to-dos are open on this machine, for the rail's To-do tile; null until read. */
  todosOpen?: number | null
  /**
   * Every plan, for the Plans screen (`wire/plans.ts`): asked only while it is
   * open, and null before the first look at the tasks, which is not *no plans*.
   */
  plans?: readonly PlanRow[] | null
  /** A moment with its date, for where a time alone would be ambiguous: `Mon 7 Sep 09:00`. */
  date?: (at: number) => string
  /** How to divide the window. Defaults when absent. */
  layout?: LayoutPrefs
  /** How to colour it. Plain unless told otherwise. */
  skin?: Skin
}

/**
 * What an agent's row is told it cost: its billed money and tokens, and the
 * three kinds that money is made of where the fold said (`Spend`).
 */
export interface TaskRun extends TaskRunTime {
  /** When the agent began the state it is in, which stops an idle row's clock. */
  stateSince: number | null
}

export interface TaskSpent {
  tokens: number
  usd: number
  usdExact?: number
  usdEstimated?: number
  usdListed?: number
  /** Of `tokens`, those a plan paid for; the rest are key-paid when money is shown. */
  tokensOnPlan?: number
  /** The current or latest run, carried to Away for its one row clock. */
  run?: TaskRun
  /** Every turn the journal says the task worked, plus the turn under way. */
  worked?: TaskWorked
}

export interface Spend {
  tokens: number
  usd: number
  hasCost: boolean
  /** What every turn would cost at list, whether a key or a plan paid for it. */
  usdAtList?: number
  /** Whether a published rate covered every turn, only some, or none. */
  listPrice?: ListPrice
  /** Who worked out the billed figure, marked the same way on every surface. */
  priced?: Priced
  /**
   * Whether work billed per token ran on something nothing here could price:
   * money spent whose amount nobody can say. Of a day with no figure, the one
   * the strip still says `—` about; a plan's turns alone are no bill at all.
   */
  unpricedBill?: boolean
  /**
   * Per agent: what its row draws, with the kinds of money it is made of
   * (`TaskSpent`) — over the task's whole life (`Live.spendByTask`), not the
   * day the rest of this is: the lane beside it says the whole conversation.
   */
  byTask: Readonly<Record<string, TaskSpent>>
  /** How long the agents have run today, all of them added together. */
  runtime?: Runtime
}

/** What the Threads place draws (`wire/threads.ts`): the area, the fold, and each Inbox item's thread. */
export interface ThreadsFacts {
  area: ThreadArea
  fold: ThreadFold
  /** Each Inbox item's thread, by the item's key: the `↳` under its row. */
  links: ReadonlyMap<string, WaitingInThread>
  /**
   * What the open thread's agent said, read from its own record (`wire/agent-words.ts`):
   * `words` null while the first look has not answered, which is not *said nothing*.
   * Absent where the open thread has no agent, or the window cannot read records.
   */
  said?: { thread: string; words: readonly AgentWord[] | null }
  /**
   * The words of the drawn thread's replies, by their line `n` in its own file (`said_back` keeps
   * only `n`, design §4.3): `words` null while the first look has not answered. Absent where the
   * window reads no thread files, and then a reply says it could not be read.
   */
  replies?: { thread: string; words: ReadonlyMap<number, string> | null }
  /**
   * When the person last looked at each thread (`thread_seen`), by its key: what
   * RECENT reads beside the lines they wrote. Absent, RECENT is what they wrote alone.
   */
  seen?: ReadonlyMap<string, number>
  /** How each topic's own agent stands now, where one is running; absent is not running. */
  agents?: ReadonlyMap<string, 'working' | 'idle'>
  /**
   * Each running topic agent's state word, in the agent rows' words
   * (`threadDoingOf`): `Thinking`, `Running the tests`, `Waits for you`, `Idle`. And, by its
   * task, what each agent a thread called is doing in the turn it is on.
   */
  doing?: ReadonlyMap<string, string>
  /**
   * What each topic, each channel and the draft runs on (`threadModelOf`), by its
   * key — `draft` for the draft — as its chip says it. Absent where nothing resolved one.
   */
  models?: ReadonlyMap<string, ThreadModelShown>
  /**
   * Where there are several orchestrators: each a channel may belong to, and whose each
   * thread is, by its key. Absent with one, and then nothing here says whose anything is.
   */
  owners?: { all: readonly ChannelOwner[]; of: ReadonlyMap<string, string> }
  /** The words of a channel's messages the journal keeps only by number, by their thread's key. */
  roots?: ReadonlyMap<string, string>
  /**
   * The words of the newest message in each thread of the list of every channel's, where the
   * journal keeps only its number: by `beginsKey`.
   */
  begins?: ReadonlyMap<string, string>
  /** The work made in the drawn thread, by task, as its card says it. */
  jobs?: ReadonlyMap<string, ThreadJobShown>
  /** The live message of each piece of work made in the drawn thread, by its task (`liveOf`). */
  live?: ReadonlyMap<string, ThreadLive>
  /** The mark under each message of the open channel and thread, by its line (`reactionOf`). */
  marks?: ReadonlyMap<number, ReactionState>
  /** How many each question in the open channel and thread waits behind, by its line; absent for none. */
  ahead?: ReadonlyMap<number, number>
  /** The threads an orchestrator is on now, by thread: answering in it, or from its main conversation. */
  talks?: ReadonlyMap<string, TalkIn>
  /** Somebody asked there has not answered yet, or work made there is going: something on screen turns. */
  thinking?: true
  /**
   * How each agent a thread called stands now (`Thread.agents`), by its task, in the agent rows'
   * marks — `gone` where nothing here knows it, `unknown` before the window's first look. Absent,
   * a thread's info says no state.
   */
  called?: ReadonlyMap<string, CalledState>
}

/** How an agent a thread called stands: `AgentMark`, `gone`, or `unknown` (`calledStateOf`). */
export type CalledState =
  'working' | 'idle' | 'needs-you' | 'failed' | 'done' | 'stopped' | 'parked' | 'gone' | 'unknown'

/** An agent a thread made, as its card says it: what is known of it now. */
export interface ThreadJobShown {
  title: string | null
  doing: string | null
  model: string | null
}

/** The `@` picker, while one is being typed: who fits, first the likeliest. */
export interface MentionShown {
  /** What was typed after the `@`. */
  q: string
  /** Null while who there is is being read. */
  who: readonly Askable[] | null
}

/** What a thread's own agent runs on, as its chip says it. */
export interface ThreadModelShown {
  /** `Opus 5.5`. */
  label: string
  /** Where it came from: the thread's own choice, its channel's, every thread's, or the default. */
  from: 'thread' | 'channel' | 'threads' | 'default'
  /** The account by name, or null for the harness's own sign-in. */
  account: string | null
  /** A change told while its agent was in a turn, applied after it. */
  pending: boolean
}

/** One thing an agent said, out of its own record: its number there, when (ms), its words cleaned. */
export interface AgentWord {
  n: number
  at: number
  says: string
}
