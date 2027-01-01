// How the window is divided, and where you were when you closed it.
//
// Sizes come from the config rather than from keys, because every key the
// window claims is a key the focused agent never receives — `[` and `]` would
// be a nice way to resize a sidebar and a terrible way to lose a bracket.
//
// What is remembered across a restart is which agent you were watching. Coming
// back to the pane you left is the part people notice; coming back to a
// sidebar that is two columns wider is not.
//
// Pure: preferences and a terminal size in, concrete rows and columns out.

import type { ThereView } from './machines.ts'
import type { QueueScope, QueueView } from './queue-view.ts'

export interface LayoutPrefs {
  /** Columns for the projects list. */
  sidebarWidth?: number
  /** Rows for the bottom panel — orchestrator and terminals — including its tabs. */
  stripHeight?: number
  /**
   * The conversation with the orchestrator is going on: the bottom panel is at
   * least tall enough to read it, however small it was dragged, and goes back
   * to its size when it is over.
   */
  grow?: boolean
  /** Filling the window above the buttons, or folded to its row of tabs. */
  bottom?: 'open' | 'max' | 'min'
  /**
   * The rail is drawn down the left (`view/rail.ts`): while a Tade Server is
   * linked or anything waits on you (`railShown`), since with one machine and
   * nothing waiting there is nothing to choose.
   */
  rail?: boolean
  /** Columns for the rail, as dragged to; snapped and clamped by `railWidthOf`. */
  railWidth?: number
  /** Columns for the Inbox's UP NEXT beside the card, as dragged to. */
  nextWidth?: number
}

export interface Layout {
  /**
   * Columns for the machine rail, its edge not counted, or 0 where none is
   * drawn. It runs down beside the sidebar and the pane only, which start
   * `railWidth + 1` columns in; the bottom panel and the buttons are below
   * it, the whole width (`stripWidth`).
   */
  railWidth: number
  /**
   * Columns for the bottom panel and the buttons: the whole window, the rail
   * never beside them. What the orchestrator's line wraps at and a terminal
   * there is made, because it is what they are drawn in — a line wrapped
   * wider than it is drawn has its last characters cut off the right.
   */
  stripWidth: number
  /** Columns for the projects list. */
  sidebarWidth: number
  stripHeight: number
  /** What is left for the agent's own screen. */
  mainWidth: number
  /**
   * Columns the Inbox's UP NEXT wants beside the card: as dragged, else as wide
   * as the Inbox list is (`sidebarWidth`), so the card has the rest. Shared out
   * against the card where it is drawn (`decisionColumns`).
   */
  nextWidth: number
  bodyHeight: number
}

// The sidebar's default is the width it was dragged to and lived at for months
// (43, out of the window.json of the person who uses this most): a tab of task
// names wide enough to read whole. A size somebody dragged still wins.
export const DEFAULTS = { sidebarWidth: 43, stripHeight: 9 }

/** How many rows a conversation going on gets, at least, where the window has them. */
export const CONVERSATION_ROWS = 16

/**
 * How long the bottom panel stays grown once the conversation stops going on,
 * with nobody on its line: long enough to start reading the answer.
 */
export const GROWN_HOLD_MS = 5_000

/**
 * When the conversation was last seen going on, while the bottom panel is
 * still grown for it, or `null` once it is not.
 *
 * It grows the moment one goes on and stays grown while the orchestrator's tab
 * is in front and its line is open, or for `GROWN_HOLD_MS` after: the answer
 * somebody is reading used to collapse from sixteen rows to nine the instant
 * it finished. Leaving the tab gives the room back at once. Opening the line
 * alone never grows it — that would move everything above it — so what is
 * held is the conversation that was already going on, never a new one.
 */
export function grownSince(
  since: number | null,
  now: number,
  at: { going: boolean; there: boolean; open: boolean },
): number | null {
  if (at.going) return now
  if (since === null || !at.there) return null
  return at.open || now - since < GROWN_HOLD_MS ? since : null
}

/**
 * Rows the window spends on itself: the project tabs and the rule under them,
 * and the rule and buttons at the foot. Counted here rather than in the
 * drawing, because a frame that does not add up to the terminal's height
 * corrupts the whole screen.
 */
export const CHROME = 4

/** Below these the region stops being readable and starts being decoration. */
export const MINIMUM = { sidebar: 12, strip: 4, main: 20, body: 1 }

/** A dragged sidebar stops here: past it the pane is what gets squeezed. */
export const SIDEBAR_MOST = 80

/**
 * The machine rail's widths: the boxes alone, where each machine's name and
 * the line under it start, where its counted marks join the name, and the
 * most it is ever given — past that nothing it draws is cut.
 */
export const RAIL = { boxes: 6, named: 14, counted: 22, most: 26, always: 100 } as const

/**
 * Rows the window's own buttons take at the rail's foot: a rule, a blank row,
 * one row each, and a blank row over the orchestrator's tab (`railFoot`).
 */
export const RAIL_FOOT = 6

/**
 * Whether the window's own buttons are glued to the foot of the rail rather
 * than drawn along the bottom row: wherever there is a rail, and room under at
 * least one tile of it for them.
 */
export function railHoldsButtons(railWidth: number, bodyHeight: number): boolean {
  return railWidth > 0 && bodyHeight >= RAIL_FOOT + 3
}

/**
 * Whether the rail is drawn: a server linked, several orchestrators here to choose
 * between, anything waiting on the person, or the Inbox or Threads open. The one
 * answer the drawing and the lanes are sized by.
 */
export function railShown(
  servers: number,
  waiting: number,
  inboxOpen: boolean,
  several = false,
): boolean {
  return servers > 0 || several || waiting > 0 || inboxOpen
}

/**
 * The rail at the width somebody wants: between the boxes and `named` it
 * snaps back to the boxes, because a name cut to three letters says less than
 * the letter in its box already does.
 */
export function railWidthOf(wanted: number | undefined): number {
  const width = Math.round(wanted ?? RAIL.boxes)
  return width < RAIL.named ? RAIL.boxes : Math.min(width, RAIL.most)
}

/**
 * The rail folded to its boxes, or opened all the way out from them: the one
 * key for it (the leader, then `0`). A rail dragged to anywhere past the
 * boxes is open, and folds.
 */
export function railToggled(wanted: number | undefined): number {
  return railWidthOf(wanted) > RAIL.boxes ? RAIL.boxes : RAIL.most
}

/**
 * Fit the preferences to the terminal actually in front of you.
 *
 * A preference is a wish, not an instruction: a 40-column sidebar in an
 * 80-column terminal leaves no room for the thing you are trying to watch, so
 * every dimension is clamped against what is left rather than honoured blindly.
 */
export function resolveLayout(
  prefs: LayoutPrefs,
  frame: { width: number; height: number },
): Layout {
  // The rail and its edge come off the left of the sidebar and the pane,
  // and only ever the boxes' width where the window is too narrow for more.
  // From `RAIL.always` columns the rail is drawn whatever is going on: the
  // window's own buttons — Settings, Extensions, the awake hold — are glued to
  // its foot (`view/rail.ts`), which keeps the row along the bottom for the
  // figures. Narrower, seven columns off the pane leave it under fifty, and the
  // buttons go back on the bottom row (`renderFoot`'s `buttons`).
  const wantedRail =
    prefs.rail === true || frame.width >= RAIL.always ? railWidthOf(prefs.railWidth) : 0
  const railWidth =
    wantedRail > RAIL.boxes && frame.width - wantedRail - 1 < MINIMUM.sidebar + MINIMUM.main + 1
      ? RAIL.boxes
      : wantedRail
  const left = railWidth > 0 ? railWidth + 1 : 0
  const width = Math.max(MINIMUM.sidebar + MINIMUM.main + 1, frame.width - left)
  const height = Math.max(MINIMUM.strip + MINIMUM.body + CHROME, frame.height)

  // Unasked, the bottom panel takes no more than a third: it is context, not the
  // view. Dragged or maximised, it takes what you gave it, leaving the agent
  // its title and a few rows; folded, it is only its tabs.
  const most = Math.max(MINIMUM.strip, height - CHROME - 4)
  const stripHeight =
    prefs.bottom === 'min'
      ? 1
      : prefs.bottom === 'max'
        ? most
        : prefs.stripHeight !== undefined
          ? clamp(prefs.stripHeight, MINIMUM.strip, most)
          : clamp(
              DEFAULTS.stripHeight,
              MINIMUM.strip,
              Math.max(MINIMUM.strip, Math.floor(height / 3)),
            )
  const room =
    prefs.grow && prefs.bottom !== 'min'
      ? Math.min(CONVERSATION_ROWS, Math.floor(height * 0.45))
      : 0
  const bodyHeight = height - Math.max(stripHeight, room) - CHROME

  // Unasked, the sidebar is `DEFAULTS.sidebarWidth`, given up only to leave the
  // pane its room below: task names are the one thing in it that must stay
  // readable, and a share of the window drew them cut on every laptop.
  const wanted = prefs.sidebarWidth ?? DEFAULTS.sidebarWidth
  const widest = Math.min(SIDEBAR_MOST, width - MINIMUM.main - 1)
  const sidebarWidth = clamp(wanted, MINIMUM.sidebar, Math.max(MINIMUM.sidebar, widest))
  return {
    railWidth,
    stripWidth: left + width,
    sidebarWidth,
    stripHeight: Math.max(stripHeight, room),
    mainWidth: width - sidebarWidth - 1,
    // Unasked, UP NEXT is as wide as the list beside it, the same width the
    // sidebar's default was chosen for: the card gets the rest.
    nextWidth: prefs.nextWidth ?? sidebarWidth,
    bodyHeight,
  }
}

/**
 * Where you were standing in a project: the agent whose pane was in front of
 * you, and the tab in the panel below it.
 *
 * A project is a place you come back to, and coming back to it should put you
 * where you left it — which is one question with one answer whether you came
 * back by clicking its tab a second later or by opening Tade again tomorrow.
 * So it is one shape, read by both, rather than the window keeping its own
 * idea of where you were beside the file's. What differs between the two is
 * only how much of it survives, and that is `worthKeeping`'s to say.
 */
export interface Spot {
  /** The task whose pane was in front, or `null` where no agent was. */
  focused: string | null
  /**
   * The tab in front below: a terminal of that project, or the orchestrator's.
   * Only ever for as long as the window is open — see `worthKeeping`.
   */
  bottom?: string
}

/**
 * Where you were in every project, counting the one you are standing in now.
 *
 * The spot for the project you are in is not kept anywhere — it is the focus
 * and the tab themselves — so this is what folds it in, and what everything
 * that wants the whole answer reads. The rule is here once and read wherever
 * a project is left: its tab (`selectProject`), tabbing past its last agent
 * (`focusBy`), the beat every state passes through (`withTasks`), which is
 * what catches a jump out of a project that went through neither door, and
 * the write on the way out of the window, since closing Tade in a project is
 * leaving it too.
 *
 * Standing in a project on another machine (`elsewhere`), or on that machine
 * in none of its projects (`machine`, `goToMachine`), is not standing in this
 * one: the spot here was kept as you left it, and nothing in front now is
 * where you were in it.
 */
export function whereYouWere(state: {
  project: string | null
  focused: string | null
  bottom: string
  spots: Readonly<Record<string, Spot>>
  elsewhere?: object | null
  machine?: string | null
}): Record<string, Spot> {
  const away = Boolean(state.elsewhere) || Boolean(state.machine)
  if (!state.project || (away && state.focused === null)) return { ...state.spots }
  return {
    ...state.spots,
    [state.project]: { focused: state.focused, bottom: state.bottom },
  }
}

/**
 * Where to stand on arriving in a project: the spot you left it on, as far as
 * it is still there.
 *
 * The other door, and the one that has to be careful, because everything a
 * spot names can have gone since. Everything falls back the way the window
 * fell back before any of this, which is what keeps a remembered place from
 * ever being worse than no memory at all: an agent that has finished and been
 * closed, was stopped, or went with its task is not somewhere to stand, and
 * neither is a plan or a schedule you had open, since those stay behind in
 * the project they are of — all of them come back to the first agent, exactly
 * as a project you have never been in opens on it. Only a project with no
 * agents at all comes back to the orchestrator, because there is nothing else
 * there. So there is no arriving at an empty pane, and none of it depends on
 * the spot being right.
 *
 * Given everything there is rather than what is in that project, because what
 * counts as being in it is the same question both halves answer and is worth
 * answering once. `bottom: null` is the orchestrator's tab, left for the
 * caller to name: which tab that is, is the model's word and not this file's.
 */
export function standingIn(
  spot: Spot | undefined,
  project: string,
  here: {
    panes: readonly { task: string; project: string }[]
    terminals: readonly { id: string; project: string }[]
  },
): { focused: string | null; bottom: string | null } {
  const agents = here.panes.filter((pane) => pane.project === project)
  const focused =
    agents.find((pane) => pane.task === spot?.focused)?.task ?? agents[0]?.task ?? null
  const kept = here.terminals.some((one) => one.id === spot?.bottom && one.project === project)
  return { focused, bottom: kept ? (spot?.bottom ?? null) : null }
}

/**
 * The spots as they are worth writing down: where you were, and not which tab.
 *
 * A terminal is a lane of the window's own, and under a driver whose lanes
 * cannot outlive it — `detach: false`, which `pty` is and which is the default
 * — closing Tade ends every one of them. So a tab written down is a tab that
 * can never be found again, and a file that kept one would be promising
 * something Tade cannot do, which is worse than not offering it. Which tab you
 * were on is remembered for as long as the window is open, which is exactly as
 * long as the terminal it names is there to go back to.
 */
export function worthKeeping(spots: Readonly<Record<string, Spot>>): Record<string, Spot> {
  return Object.fromEntries(
    Object.entries(spots).map(([project, spot]) => [project, { focused: spot.focused }]),
  )
}

/**
 * What is worth writing down when the window closes: which pane you were on,
 * the sizes you dragged the dividers to, the order you dragged agents into,
 * and the view choices you made in the sidebar's headings. The config says
 * what a window starts at; a divider you moved is you saying otherwise, and
 * losing that on every restart would be asking you to say it again.
 *
 * Every one of these is a view, never a decision about the work: hiding a
 * finished agent does not close it, and folding a section does not empty it.
 * That is why they live here rather than in the config — nothing reads them
 * but the window that drew them, and they are one person's, on one machine.
 */
export interface RememberedWindow {
  /** What was half written in each channel's and thread's box, and on the orchestrator's line (''). */
  drafts?: Readonly<Record<string, { text: string; attached: readonly string[] }>>
  /** The task whose pane had focus. */
  focused: string | null
  sidebarWidth?: number
  /** The machine rail as wide as it was dragged, or folded and opened to. */
  railWidth?: number
  stripHeight?: number
  /** The Inbox's UP NEXT as wide as it was dragged. */
  nextWidth?: number
  /** `H` beside AGENTS was on: the finished agents are kept out of the list. */
  hidingDone?: boolean
  /** The sidebar sections you folded shut, by id. */
  folded?: string[]
  /** The ones you opened that fold themselves away — the SMART QUEUE with nothing in it. */
  opened?: string[]
  /** By project, the agents in the order they were dragged into. */
  order?: Record<string, string[]>
  /**
   * The project tabs in the order they were moved into. Written down beside
   * the agents' order and for the same reason: where a tab sits is a view, and
   * a project closed and opened again would otherwise come back at the end of
   * a row somebody had arranged.
   */
  projectOrder?: string[]
  /**
   * By project, what the SMART QUEUE was showing — only where that is not the
   * whole of it, exactly as a dragged size is only written when it was dragged.
   */
  queueViews?: Record<string, QueueView>
  /** By project, where you were standing in it — the pane, never the tab (`worthKeeping`). */
  spots?: Record<string, Spot>
  /** By linked server, how it is seen here (`ThereView`): only where that is not the default. */
  there?: Record<string, ThereView>
}

/**
 * Read back what was remembered. Hand-checked rather than schema-parsed, and
 * null on anything unfamiliar: a layout file is a convenience, and refusing to
 * open the window because of one would be absurd.
 */
export function asRemembered(value: unknown): RememberedWindow | null {
  // `typeof [] === 'object'`, and an array is not a remembered window.
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const size = (key: string) =>
    typeof raw[key] === 'number' && Number.isFinite(raw[key]) && (raw[key] as number) > 0
      ? { [key]: Math.round(raw[key] as number) }
      : {}
  const order: Record<string, string[]> = {}
  if (typeof raw.order === 'object' && raw.order !== null && !Array.isArray(raw.order)) {
    for (const [project, tasks] of Object.entries(raw.order)) {
      if (Array.isArray(tasks)) order[project] = tasks.filter((task) => typeof task === 'string')
    }
  }
  // Absent and empty are different answers: nothing written means the window
  // starts folded where it always did, and an empty list means you opened
  // every one of them and that is how you want it back.
  const names = (key: string) =>
    Array.isArray(raw[key])
      ? (raw[key] as unknown[]).filter((name): name is string => typeof name === 'string')
      : null
  const folded = names('folded')
  const opened = names('opened')
  const projectOrder = names('projectOrder')
  // A spot is only as good as what is still in it, and `standingIn` is what
  // checks that — so what is asked of the file is only that it has the shape.
  const spots: Record<string, Spot> = {}
  if (typeof raw.spots === 'object' && raw.spots !== null && !Array.isArray(raw.spots)) {
    for (const [project, value] of Object.entries(raw.spots)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
      const spot = value as Record<string, unknown>
      spots[project] = { focused: typeof spot.focused === 'string' ? spot.focused : null }
    }
  }
  // The one place a *word* of the queue's is checked here rather than its
  // shape: a scope nobody offers is not a view, and reading it back as one
  // would leave a project showing something no control could undo. The words
  // are `QUEUE_SCOPES`', and `layout.test.ts` holds this list to that one, so
  // a scope added there and not here fails at the commit.
  //
  // A file written before the schedules got a section of their own has a
  // `timed` beside its scope. It is ignored rather than refused: a key with no
  // control behind it is not a view, and throwing the row away would lose the
  // scope that was written with it.
  const queueViews: Record<string, QueueView> = {}
  if (
    typeof raw.queueViews === 'object' &&
    raw.queueViews !== null &&
    !Array.isArray(raw.queueViews)
  ) {
    for (const [project, value] of Object.entries(raw.queueViews)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
      const view = value as { scope?: unknown }
      const scope: QueueScope | null =
        view.scope === 'all' ? 'all' : view.scope === 'next' ? 'next' : null
      if (scope === null) continue
      queueViews[project] = { scope }
    }
  }
  const there = thereViews(raw.there)
  const drafts: Record<string, { text: string; attached: readonly string[] }> = {}
  if (typeof raw.drafts === 'object' && raw.drafts !== null && !Array.isArray(raw.drafts)) {
    for (const [box, value] of Object.entries(raw.drafts)) {
      if (typeof value !== 'object' || value === null) continue
      const { text, attached } = value as Record<string, unknown>
      if (typeof text !== 'string' || !Array.isArray(attached)) continue
      drafts[box] = {
        text,
        attached: attached.filter((path): path is string => typeof path === 'string'),
      }
    }
  }
  return {
    ...(Object.keys(drafts).length > 0 ? { drafts } : {}),
    focused: typeof raw.focused === 'string' ? raw.focused : null,
    ...size('sidebarWidth'),
    ...size('railWidth'),
    ...size('stripHeight'),
    ...size('nextWidth'),
    ...(typeof raw.hidingDone === 'boolean' ? { hidingDone: raw.hidingDone } : {}),
    ...(folded ? { folded } : {}),
    ...(opened ? { opened } : {}),
    ...(Object.keys(order).length > 0 ? { order } : {}),
    // A project in here that has since been closed is dropped where the order
    // is read (`projects`), not here: it may be opened again this afternoon,
    // and a place thrown away on the way in is one nobody can get back.
    ...(projectOrder && projectOrder.length > 0 ? { projectOrder } : {}),
    ...(Object.keys(spots).length > 0 ? { spots } : {}),
    ...(Object.keys(queueViews).length > 0 ? { queueViews } : {}),
    ...(Object.keys(there).length > 0 ? { there } : {}),
  }
}

/**
 * Each linked server's view as written, by its shape: a machine no longer
 * linked keeps its row, since it may be linked again this afternoon, and a
 * field of the wrong shape is left out rather than the whole machine's.
 */
function thereViews(value: unknown): Record<string, ThereView> {
  const out: Record<string, ThereView> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  for (const [machine, one] of Object.entries(value)) {
    if (typeof one !== 'object' || one === null || Array.isArray(one)) continue
    const raw = one as Record<string, unknown>
    const hidden = Array.isArray(raw.hidden)
      ? raw.hidden.filter((task): task is string => typeof task === 'string')
      : []
    const projects = Array.isArray(raw.projects)
      ? raw.projects.filter((project): project is string => typeof project === 'string')
      : []
    const at = atOf(raw.at)
    const view: ThereView = {
      ...(raw.closed === true ? { closed: true } : {}),
      ...(hidden.length > 0 ? { hidden } : {}),
      ...(projects.length > 0 ? { projects } : {}),
      ...(at ? { at } : {}),
    }
    if (Object.keys(view).length > 0) out[machine] = view
  }
  return out
}

/** Where you last stood on a machine, as written: a project, and its agent where one was open. */
function atOf(value: unknown): ThereView['at'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.project !== 'string' || raw.project === '') return undefined
  return typeof raw.agent === 'string' && raw.agent !== ''
    ? { project: raw.project, agent: raw.agent }
    : { project: raw.project }
}

/**
 * The sizes of the two halves of a split, as `splitView` lays them out — the
 * divider, and the second half's bar, taking their row or column.
 *
 * Here rather than beside the lane that asks for it: it is geometry, it is a
 * pure function of a size and a ratio, and a second reading of it anywhere
 * would drift — a screen cut to the wrong number of rows is a screen that
 * jumps when the look catches up with the wheel.
 */
export function halvesOf(
  whole: { cols: number; rows: number },
  split: { direction: 'beside' | 'below'; ratio: number } | null,
): { first: { cols: number; rows: number }; second: { cols: number; rows: number } } {
  if (!split) return { first: whole, second: whole }
  if (split.direction === 'beside' && whole.cols >= 24) {
    const first = Math.max(
      10,
      Math.min(whole.cols - 11, Math.round((whole.cols - 1) * split.ratio)),
    )
    return {
      first: { cols: first, rows: whole.rows },
      second: { cols: whole.cols - 1 - first, rows: Math.max(1, whole.rows - 1) },
    }
  }
  const first = Math.max(1, Math.min(whole.rows - 2, Math.round((whole.rows - 1) * split.ratio)))
  return {
    first: { cols: whole.cols, rows: first },
    second: { cols: whole.cols, rows: Math.max(1, whole.rows - 1 - first) },
  }
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(Math.round(value), low), Math.max(low, high))
}
