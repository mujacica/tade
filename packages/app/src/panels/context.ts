import type { SettingGroup } from '@tade/core'
import type { FolderReport, JobShown, ReloadJob } from '@tade/core/pure'
import type { BumpHistory } from '../bump-history.ts'
import type { LineComment } from '../comments.ts'
import type { ParsedDiff } from '../diff.ts'
import type { Change, RowSummaryView, SaidView, Spend } from '../frame.ts'
import type { ScrollArea } from '../hits.ts'
import type { Machines } from '../machines.ts'
import type { AgentPane } from '../model.ts'
import type { Panel } from '../panels.ts'
import type { SearchEntry } from '../search.ts'
import type { Skin } from '../skin.ts'
import type { SpendView } from '../spend.ts'
import type { Drawn, Pointer } from '../ui.ts'
import type { ViewedFile } from '../viewer.ts'
import type { AwayView } from './away/view.ts'
import { away } from './away/view.ts'
import type { JobOpenView } from './background/open.ts'
import { background } from './background/view.ts'
import type { CommentChoice } from './comment.ts'
import { diff } from './diff/view.ts'
import type { SetupFieldView } from './extensions/setup.ts'
import type { ExtensionView, McpServerOffer, WrittenToolView } from './extensions/state.ts'
import { extensionSetup, extensions, extensionView } from './extensions/view.ts'
import type { InlineRow } from './file/inline.ts'
import { fileView } from './file/view.ts'
import type { MenuItem } from './menu/state.ts'
import { menu } from './menu/view.ts'
import type { ModelChoice, Payer } from './models/state.ts'
import { models } from './models/view.ts'
import type { OpenRowView } from './project/state.ts'
import { openProject } from './project/view.ts'
import { saidRead } from './said/view.ts'
import { search } from './search/view.ts'
import type { AccountShown } from './settings/accounts.ts'
import type { ConnectView } from './settings/connect.ts'
import type { HistoryShown } from './settings/detail.ts'
import type { DomainView } from './settings/domain.ts'
import type { GroupShown, LinksShown } from './settings/links.ts'
import type { Choice, UpdatesShown } from './settings/state.ts'
import { settings } from './settings/view.ts'
import {
  closeDone,
  confirm,
  confirmRemove,
  find,
  forgetServer,
  keysSheet,
  prompt,
  quit,
  reload,
  removeServer,
} from './small/view.ts'
import { spend } from './spend/view.ts'
import { rowSummary } from './summary/view.ts'
import type { TodosView } from './todos/state.ts'
import { todos } from './todos/view.ts'
import type { WaitsView } from './waits/state.ts'
import { waits } from './waits/view.ts'

// What a panel is handed, and which drawing answers which panel.
//
// The model of what a panel holds and what a key does to it is in `panels.ts`
// and in each panel's own `state.ts`; this is the contract the drawing half is
// written against, and the one dispatch over it. Each panel's two files sit
// together under `panels/<name>/`, so a change to one panel is a change to one
// folder rather than to two shared files.

export interface PanelContext {
  width: number
  height: number
  skin: Skin
  pointer: Pointer
  /**
   * Which of the panel's scrollbars is being dragged, so that one is drawn
   * lit. A panel with two of them — a list and what it is showing — lights
   * the one in your hand, not both.
   */
  scrolling?: ScrollArea | null
  /** Tade's home, as you would type it: where worktrees are made. */
  home: string
  /** A moment with its date, the way the window says one: `Mon 7 Sep 09:00`. */
  date: (at: number) => string
  route: { harness: string; model: string | null; provider: string | null } | null
  /** Where the money went, for the window and grouping the Spend panel is on. */
  spend: SpendView | null
  /** Other machines, for the Spend page's row each (`Frame.machines`). Absent where there are none. */
  machines?: Machines
  /** What this machine spent today, by task: its own row among the machines. */
  today?: Spend
  /** The tasks, for giving each spend row its state. */
  panes: readonly AgentPane[]
  /** The project you are in: its tasks are named short. */
  project: string | null
  /** A task's menu, as it stands. */
  items: readonly MenuItem[]
  /** What a task has changed, for the question before removing it. */
  changes: readonly Change[]
  /** The frame's moment, which every age on a panel is counted to. */
  now: number
  /** Commits the task's branch has that its base does not. */
  ahead: number | null
  branch: string | null
  base: string | null
  /**
   * What git says about the file the panel is showing, once it has said: the
   * patch the diff panel draws, and the counts in the file panel's heading.
   */
  diff: ParsedDiff | null
  /**
   * The comments kept on the review a diff panel is showing: those on the file
   * in front of you, and how many there are in all — which is what Send sends.
   */
  comments?: {
    here: readonly LineComment[]
    total: number
    /** The file is a document a task produced: a comment is on a passage of it. */
    passages?: boolean
    /** Send opens an agent again where it left off: one they go to has stopped (`sendSays`). */
    reopens?: boolean
  } | null
  /** Who a comment can go to: Tade, then the agent whose change it is, then the rest. */
  commentTo?: readonly CommentChoice[]
  /** Models an agent can be started on. */
  choices: readonly Choice[]
  /** What is wrong with an account's list of models, marked as its choices are: never read, or old. */
  modelTroubles?: readonly { harness: string; account?: string | null; said: string }[]
  /** Every setting, grouped, as it is now. */
  settings: readonly SettingGroup[]
  /** Recorded task size bumps and detector fires; absent until the journal answers. */
  bumpHistory?: BumpHistory | 'unavailable' | null
  /** What was done to the setting whose detail is open, out of the journal. */
  settingHistory?: HistoryShown | null
  /**
   * What the chosen project's agents reached for outside it (`folder-reports.ts`), drawn under its
   * rows on Settings › Projects with Allow and Block; absent where it has no links or none is read yet.
   */
  folderReports?: readonly FolderReport[] | 'unavailable' | null
  /** The chosen project's links on Settings › Projects, with Change, Remove and Add (`settings/links.ts`). */
  projectLinks?: LinksShown | null
  /** The chosen group's Company block on Settings › Project groups (`settings/links.ts`). */
  groupShown?: GroupShown | null
  /** Every account agents can run as, each harness's own sign-in first. */
  accounts: readonly AccountShown[]
  /** The harness's own sign-in is turned off (`workers.own_sign_in`), so none of them is it. */
  ownOff?: boolean
  /** That what nobody named an account for runs as the own sign-in (`ownUsedSaid`), or null. */
  ownUsed?: string | null
  /**
   * What the Updates page knows: what is installed here and, once somebody
   * has asked, what is current. Null until the page has looked.
   */
  updates: UpdatesShown | null
  /** A check is going: the network half, which only ever runs because it was pressed. */
  updatesBusy: boolean
  /**
   * Whether agents outlive this window — `capabilities.detach`, never the
   * driver's name. It is what decides whether reloading to pick up a new Tade
   * stops the work or leaves it running.
   */
  lanesSurvive: boolean
  /** The config file, as you would type its path. */
  configPath: string
  /** Projects over or near their budget today. */
  budgetWarnings: number
  /** The Open project list, with what is known about each row. */
  openRows: readonly OpenRowView[]
  /** The folder being browsed, as you would type it. */
  browsing: string | null
  /** Your home directory, which paths are shown relative to. */
  homeDir: string
  /** What search shows for the query as it stands. */
  entries: readonly SearchEntry[]
  /** Search is still looking inside files for the text typed. */
  searching: boolean
  /**
   * The file the viewer is showing, once read: its source coloured line by
   * line, and — for Markdown — laid out at the width `fileViewSize` gives.
   */
  viewing: {
    file: ViewedFile
    source: readonly string[]
    formatted: readonly string[] | null
    /** The same lines with no colour: what a find looks through and a caret counts in. */
    text: readonly string[]
    /**
     * The rows it is drawn as with git's answer laid into them, once git has
     * said — null while nobody has asked, or where there is nothing to lay in.
     * Worked out beside the lines and not per frame: a row list is a pass over
     * the whole file, and the file is drawn four times a second.
     */
    inline: readonly InlineRow[] | null
  } | null
  /** The window's other keys as set: `surfaces.window.keys`. */
  bindings: Readonly<Record<string, string>>
  /**
   * Terminals that closing or reloading would end (`reloadStopsOf`): never an
   * agent, which keeps working in its host and opens again where it was.
   */
  running: number
  /** The background jobs a reload stops, read live while its confirmation is open. */
  backgroundJobs?: readonly ReloadJob[]
  /** What the background modal lists (`@tade/core`'s `jobsShown`), read live while it is open. */
  backgroundShown?: readonly JobShown[]
  /** The background job opened in it, as far as it has been read (`wire/job-open.ts`). */
  backgroundOpen?: JobOpenView | null
  /** How many lines of the terminal being searched match. */
  found: number
  /** What the terminal being searched is called. */
  terminalName: string
  /** The extensions this window runs with. */
  extensions: readonly ExtensionView[]
  /** Extensions and servers each harness loads itself, which Tade only lists. */
  harnessExtensions: readonly { name: string; where: string }[]
  /** Every off MCP server, decided or not, together in one group. */
  servers: readonly McpServerOffer[]
  /** The tools Tade wrote for itself, on or off. */
  written: readonly WrittenToolView[]
  /**
   * The extension view being shown, once it has been asked for: its page, and
   * what it declared about itself, so the tabs and the window row are drawn
   * from the extension's own answer rather than from anything sniffed.
   */
  extensionView: {
    title: string
    markdown: string
    tabs: readonly { id: string; title: string }[]
    windowed: boolean
  } | null
  /**
   * The row being read in front of you, once the extension that keeps it has
   * said what it is. Null while it is being asked, and when the ask failed —
   * the panel's own `problem` is the reason, because a reason that lives in the
   * facts goes the moment the facts are asked for again.
   */
  summary: RowSummaryView | null
  /** The extension being set up: its state, its guide and its fields. */
  setup: {
    title: string
    state: string
    problem: string | null
    guide: readonly string[]
    links: readonly { title: string; url: string }[]
    fields: readonly SetupFieldView[]
  } | null
  /** Where your own extensions go, as you would type it. */
  extensionsRoot: string
  /** Models to choose from, for the model panel. */
  models: readonly ModelChoice[]
  /**
   * Whose models those are, and — where it had none to offer — that harness's
   * own words for why; `asking` while what it runs is being asked again and
   * the list is what it said last. Null before any picker has been opened.
   */
  modelsFrom: { harness: string; why: string | null; asking?: boolean; trouble?: string } | null
  /** What the model panel is choosing for, as it is called: `the orchestrator`, `agent-1`. */
  modelTarget: string
  /** The model it is on now. */
  currentModel: string | null
  /**
   * What pays for each provider's models in that list, by provider, in words:
   * a subscription and whose, or which key. Absent where nobody looked.
   */
  payers?: Readonly<Record<string, Payer>>
  /** What queued work could wait on, for the waits panel; null where nothing is open on it. */
  waits?: WaitsView | null
  /** The to-do list in the open panel's scope; null where it is not open. */
  todos?: TodosView | null
  /** What an agent said or did, read in place, for the panel a search result opens; null while it is read. */
  saidView?: SaidView | null
  /**
   * What the away view is: what is listening, the code, who is asking, and
   * every paired device. Null where the window was built without one, which
   * is what `--safe` and a test with no away wiring look like.
   */
  away: AwayView | null
  /** The records the public name needs, drawn under its row in Settings; null where nothing looks. */
  domain: DomainView | null
  /**
   * The live links this machine handed out (`@tade/core`'s `shares.ts`), drawn
   * under Settings › Shares' switch with a Revoke each; absent where none are kept.
   */
  shares?: readonly SharesShown[] | null
  /**
   * Where the guided pages that connect a source answer, drawn on Settings ›
   * Intake; null where nothing serves them to ask, which is `--safe`.
   */
  connect: ConnectView | null
}

/** A panel, and anything that opens out of it and may reach past its edge. */
export interface PanelDrawing {
  panel: Drawn
  /** Drawn over the panel, at a place relative to its top-left corner. */
  popups: { drawn: Drawn; row: number; col: number }[]
}

export function drawPanel(panel: Panel, ctx: PanelContext): PanelDrawing {
  switch (panel.kind) {
    case 'away':
      return { panel: away(panel, ctx), popups: [] }
    case 'spend':
      return { panel: spend(panel, ctx), popups: [] }
    case 'menu':
      return { panel: menu(panel, ctx), popups: [] }
    case 'confirm-remove':
      return { panel: confirmRemove(panel, ctx), popups: [] }
    case 'close-done':
      return { panel: closeDone(panel, ctx), popups: [] }
    case 'diff':
      return { panel: diff(panel, ctx), popups: [] }
    case 'settings':
      return settings(panel, ctx)
    case 'open-project':
      return { panel: openProject(panel, ctx), popups: [] }
    case 'search':
      return { panel: search(panel, ctx), popups: [] }
    case 'file':
      return { panel: fileView(panel, ctx), popups: [] }
    case 'prompt':
      return { panel: prompt(panel, ctx), popups: [] }
    case 'confirm':
      return { panel: confirm(panel, ctx), popups: [] }
    case 'forget-server':
      return { panel: forgetServer(panel, ctx), popups: [] }
    case 'remove-server':
      return { panel: removeServer(panel, ctx), popups: [] }
    case 'find':
      return { panel: find(panel, ctx), popups: [] }
    case 'keys':
      return keysSheet(panel, ctx)
    case 'quit':
      return { panel: quit(panel, ctx), popups: [] }
    case 'reload':
      return { panel: reload(panel, ctx), popups: [] }
    case 'extensions':
      return { panel: extensions(panel, ctx), popups: [] }
    case 'extension-setup':
      return { panel: extensionSetup(panel, ctx), popups: [] }
    case 'extension-view':
      return { panel: extensionView(panel, ctx), popups: [] }
    case 'row-summary':
      return { panel: rowSummary(panel, ctx), popups: [] }
    case 'model':
      return { panel: models(panel, ctx), popups: [] }
    case 'waits':
      return { panel: waits(panel, ctx), popups: [] }
    case 'said':
      return { panel: saidRead(panel, ctx), popups: [] }
    case 'background':
      return { panel: background(panel, ctx), popups: [] }
    case 'todos':
      return { panel: todos(panel, ctx), popups: [] }
  }
}

/** One live link as Settings › Shares lists it. */
export interface SharesShown {
  id: string
  title: string
  /** Days it still opens anything, rounded down; nought is under a day. */
  daysLeft: number
  comments: boolean
  /** A reader's comments waiting in the Inbox. */
  waiting: number
}
