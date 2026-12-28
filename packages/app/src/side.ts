import type { FileEntry } from './files.ts'
import type { ActionsView, Change, Frame, NoteShown, TaskSpent } from './frame.ts'
import type { Target } from './hits.ts'
import { schedulesOf } from './machine-there.ts'
import {
  elsewhereOf,
  type Machine,
  machineAlone,
  type Place,
  type ProjectChecks,
  placeIn,
  type RemoteProject,
  type RemoteScreen,
  shownThere,
  type ThereView,
} from './machines.ts'
import { type AgentPane, type AppState, pageOf, type ScheduleView } from './model.ts'
import type { AgentOffers, MenuSubject } from './panels/menu/state.ts'
import { paneOf, queuedOf, refOf, scheduleOf, there } from './there.ts'
import type { Drawn } from './ui.ts'

// A project on a linked Tade Server, drawn by this machine's own views.
//
// **There is no remote layout.** The server says what a window would draw the
// project from: its `AgentPane`s, what each spent, its schedules, what changed
// in its checkout, its files, its notes, where its work is, and the header of
// the agent in front of you. Standing in that project, the side and the pane
// are drawn by `renderSidebar` and `renderMain` exactly as for a project here,
// out of a state and a frame in which that project *is* the one here
// (`seenThere`) — so an agent there and an agent here are the same rows, the
// same header and the same controls.
//
// **The machine is in the ids of what you press, and nowhere in the drawing.**
// The drawing is handed that machine's ids as they are there, because they are
// also its text (`after tade/fix`), and every target it hands back is carried
// to that machine on the way out (`thereTarget`): a task id becomes
// `@machine␟id` (`there.ts`), which the one place a press becomes an act reads
// with `refOf`. What the pointer is on comes back the other way
// (`hereTarget`), so a row lights under the pointer as one here does.
//
// **Everything here was written on another machine**, and is reduced to text
// (`printable`) before any of it reaches a view.

/** What one project there says of itself, folded for this machine's views. */
export interface SideThere {
  project: string
  looking: boolean
  panes: readonly AgentPane[]
  /** By task id there; null where it has not read its journal yet. */
  spent: Readonly<Record<string, TaskSpent>> | null
  changes: readonly Change[] | null
  base: string | null
  files: readonly FileEntry[] | null
  marks: Readonly<Record<string, string>>
  where: NonNullable<Frame['where']> | null
  notes: readonly NoteShown[]
  schedules: readonly ScheduleView[]
  /** The header of the agent in front of you there: what it runs on, as its own header says. */
  agent: {
    task: string
    route: NonNullable<Frame['route']>
    vitals: Frame['vitals']
    offers: AgentOffers | null
  } | null
  /** What the agent in front has done, as its ACTIONS tab draws it there; null where not asked or not looked at. */
  actions: ActionsView | null
}

/** The lane a pane there is drawn with: the terminal here that is it, or none yet. */
export const NO_LANE_THERE = 'there'

/**
 * The state and the frame the side and the pane are drawn from while you stand
 * in a project on another machine: that project, as if it were this machine's
 * — or null where you are standing here.
 *
 * Its panes are that machine's (`SideShown`), the agent in front of you is the
 * one you pressed there, and its lane is the terminal here that is it
 * (`Place.lane`), which the frame's screen already is. What is this window's
 * own — the folds, the scroll, the pointer, the panel — is kept, with what the
 * pointer is on read back into that machine's ids (`hereTarget`).
 */
export function seenThere(
  state: AppState,
  frame: Frame,
): { state: AppState; frame: Frame; machine: string; place: Place | null } | null {
  const place = elsewhereOf(state)
  if (place === null) {
    const alone = machineAlone(state)
    return alone === null ? null : seenOnMachine(state, frame, alone)
  }
  const found = placeIn(frame.machines, place)
  // Drawn from what the server said — its agents, its queued work, its
  // schedules — through the same views, every other section as not looked at.
  const side = found?.project
    ? projected(found.machine, found.project, state.there[found.machine.name])
    : null
  const panes =
    side === null || !found?.project ? [] : lanedPanes(side, found.project, place.agent, place.lane)
  const focused =
    place.agent !== undefined && panes.some((pane) => pane.task === place.agent)
      ? place.agent
      : null
  const title = found?.project?.title
  const opened = state.schedule === null ? null : refOf(state.schedule)
  const standing: AppState = {
    ...state,
    ...frontOf(state, place, focused),
    panes,
    project: place.project,
    elsewhere: null,
    focused,
    titles: title ? { ...state.titles, [place.project]: title } : state.titles,
    schedule: opened?.machine === place.machine ? opened.id : null,
    hover: hereOf(state.hover, place.machine),
    pressed: hereOf(state.pressed, place.machine),
  }
  // Where the page in front was scrolled to is kept for the page the window
  // is on (`pageOf`, which counts where you stand there). Drawn from a state in
  // which that project is the one here, the page is another by that reckoning,
  // so it is handed the offset under its own name — or every page there was
  // drawn at its top, whatever the wheel, the keys or the bar asked for.
  const seen: AppState =
    state.page.of === pageOf(state)
      ? { ...standing, page: { of: pageOf(standing), offset: state.page.offset } }
      : standing
  // What the agent in front runs on, as that machine's header says it — or,
  // from a Tade there too old to say, as its row in the projection does —
  // never this machine's own route, which is about agents here. Its row says
  // the harness its box was started with and the model its newest call went
  // to (`RemoteAgent.runsOn`): what it says it runs on, as a local agent's
  // vitals are, and how full its context is, as its node last read it —
  // unknown until one has.
  const runsOn = found?.project?.agents.find((one) => one.id === focused)?.runsOn
  const agent =
    side?.agent?.task === focused && focused !== null
      ? side.agent
      : focused !== null
        ? {
            task: focused,
            route: { harness: runsOn?.harness ?? 'agent', model: null, provider: null },
            vitals:
              runsOn?.model || runsOn?.context !== undefined
                ? { model: runsOn.model, contextPercent: runsOn.context ?? null }
                : null,
            offers: null,
          }
        : null
  // Until a terminal here is the agent there, its lane is its screen as that
  // machine last read it (`wire/remote-agent.ts`), drawn where its lane is.
  const read =
    focused !== null &&
    place.lane === undefined &&
    place.tab === undefined &&
    frame.remoteScreen?.task === focused
      ? frame.remoteScreen
      : null
  // What its checkout and notes hold, as that machine's newest peek said it
  // about exactly what is in front of you (`wire/server-here.ts`): an answer
  // about another agent, or none yet, is `…`, as one here is before git answers.
  const here =
    frame.remoteHere?.machine === place.machine &&
    frame.remoteHere.project === place.project &&
    frame.remoteHere.task === focused
      ? frame.remoteHere
      : null
  const seenFrame: Frame = {
    ...frame,
    ...(read === null ? {} : screenOf(read, state.paneScroll)),
    looking: side === null ? true : side.looking,
    spend: frame.spend
      ? { ...frame.spend, byTask: side?.spent ?? {} }
      : side?.spent
        ? { tokens: 0, usd: 0, hasCost: false, byTask: side.spent }
        : undefined,
    changes: here?.changes ?? side?.changes ?? null,
    base: here?.base ?? side?.base ?? null,
    files: here?.files ?? side?.files ?? null,
    fileMarks: here?.marks ?? side?.marks ?? {},
    where: here?.where ?? side?.where ?? null,
    notes: here?.notes ?? side?.notes ?? [],
    schedules: side?.schedules ?? [],
    lists: [],
    actions:
      focused === null
        ? null
        : side?.actions?.task === focused
          ? side.actions
          : found?.project
            ? checksPage(found.machine.name, found.project, focused)
            : null,
    route: agent?.route ?? frame.route,
    vitals: agent?.vitals ?? null,
    offers: agent?.offers ?? null,
  }
  return { state: seen, frame: seenFrame, machine: place.machine, place }
}

/**
 * The side and the pane while you stand on another machine in none of its
 * projects (`goToMachine`): that machine's, with nothing chosen on it — no
 * project, no agent, none of this machine's rows. What only a project there
 * could say — its checkout, its notes, its schedules — is not looked at,
 * never this machine's, and a machine not yet heard from is still being
 * looked for rather than empty.
 */
function seenOnMachine(
  state: AppState,
  frame: Frame,
  machine: string,
): { state: AppState; frame: Frame; machine: string; place: null } {
  const found = frame.machines?.remotes.find((one) => one.name === machine)
  const seen: AppState = {
    ...state,
    panes: [],
    project: null,
    elsewhere: null,
    focused: null,
    schedule: null,
    hover: hereOf(state.hover, machine),
    pressed: hereOf(state.pressed, machine),
  }
  const seenFrame: Frame = {
    ...frame,
    looking: found === undefined || !found.heard,
    spend: frame.spend ? { ...frame.spend, byTask: {} } : undefined,
    changes: null,
    base: null,
    files: null,
    fileMarks: {},
    where: null,
    notes: [],
    schedules: [],
    lists: [],
    actions: null,
    vitals: null,
    offers: null,
  }
  return { state: seen, frame: seenFrame, machine, place: null }
}

/**
 * A screen read over the link, as the text its lane is drawn from: its rows
 * under how many older ones are not drawn, or — where it has none — why, so an
 * empty screen says its reason rather than being a blank pane.
 */
function screenLines(read: RemoteScreen): readonly string[] {
  if (read.lines.length === 0) {
    return read.why === null ? [''] : [`${read.why.charAt(0).toUpperCase()}${read.why.slice(1)}.`]
  }
  if (read.above <= 0) return read.lines
  const rows = read.above === 1 ? '1 earlier row is' : `${read.above} earlier rows are`
  return [`… ${rows} not drawn`, ...read.lines]
}

/** More rows than any pane is tall: what of a screen read over the link is handed to the drawing. */
const ROOM = 500

/**
 * A screen read over the link as the pane draws a lane: its text cut to end
 * `back` rows above its newest, as a lane here is cut out of the lines held of
 * it (`wire/held.ts`), and a view of it as deep as all its rows — so the bar
 * beside it and the wheel over it move through every row, as a local agent's.
 * It has no cursor (a column of -1 is no cell) and the window scrolls it.
 * The same object for the same screen and offset.
 */
function screenOf(read: RemoteScreen, back: number): Pick<Frame, 'screen' | 'paneScreen'> {
  const of = SCREENS.get(read) ?? new Map<number, Pick<Frame, 'screen' | 'paneScreen'>>()
  SCREENS.set(read, of)
  const was = of.get(back)
  if (was !== undefined) return was
  const lines = screenLines(read)
  const end = Math.max(0, lines.length - Math.max(0, back))
  const cut = lines.slice(Math.max(0, end - ROOM), end)
  const made = {
    screen: cut.join('\n'),
    paneScreen: {
      lines: lines.length,
      cursor: { back: 0, column: -1 },
      scrolling: 'window' as const,
    },
  }
  if (of.size > 64) of.clear()
  of.set(back, made)
  return made
}

const SCREENS = new WeakMap<RemoteScreen, Map<number, Pick<Frame, 'screen' | 'paneScreen'>>>()

// What is derived here is drawn every frame, and a region is kept from the
// last frame only where what it read is the same (`view/last-frame.ts`): a
// side folded afresh each time, panes and all, is a sidebar drawn again from
// nothing on every frame a lane prints. So the same inputs hand back the same
// objects — keyed on what they are made of, which is never changed in place.

const PROJECTED = new WeakMap<
  Machine,
  WeakMap<RemoteProject, { view: ThereView | undefined; side: SideThere }>
>()

/** `fromProjection`, the same object for the same machine, project and view of it as folded. */
function projected(
  machine: Machine,
  project: RemoteProject,
  view: ThereView | undefined,
): SideThere {
  const of = PROJECTED.get(machine) ?? new WeakMap()
  PROJECTED.set(machine, of)
  const was = of.get(project)
  if (was !== undefined && was.view === view) return was.side
  const side = fromProjection(machine, project, view)
  of.set(project, { view, side })
  return side
}

const PAGES = new WeakMap<ProjectChecks, Map<string, ActionsView>>()

/**
 * The ACTIONS tab of an agent on a machine that sends how its project's own
 * checkout's checks stand and nothing else of the work — a linked server's
 * look (`RemoteProject.checks`): those checks and Run all, which is that
 * server's `check` (`pressOnServer`), and its branch and commits said not sent
 * rather than drawn as none. Null where the project carries no checks, which
 * leaves the tab saying nothing is known. The same object for the same inputs.
 */
function checksPage(machine: string, project: RemoteProject, task: string): ActionsView | null {
  const said = project.checks
  if (said === undefined) return null
  const of = PAGES.get(said) ?? new Map<string, ActionsView>()
  PAGES.set(said, of)
  const was = of.get(task)
  if (was !== undefined) return was
  const checks = said.checks.map((one) => ({
    id: one.id,
    title: null,
    run: null,
    state: one.state === 'pass' ? 'passed' : one.state === 'fail' ? 'failed' : one.state,
    required: one.required,
    skip: null,
    chosen: null,
    needs: [],
    summary: null,
    seconds: null,
    startedAt: null,
    at: one.at,
    commit: null,
    carried: false,
    counts: [],
    places: [],
    more: 0,
    tail: [],
  }))
  const going = (state: string) => state === 'running' || state === 'queued'
  const page: ActionsView = {
    task,
    branch: null,
    base: null,
    ahead: null,
    behind: null,
    dirty: 0,
    shared: true,
    commit: null,
    mine: [],
    others: [],
    review: null,
    checks,
    rollup: said.rollup,
    pending: null,
    source: `${machine} has named no check of ${project.name}’s checkout.`,
    unread: [],
    running: said.running
      ? {
          since: null,
          by: machine,
          done: checks.filter((one) => !going(one.state)).length,
          total: checks.length,
        }
      : null,
    notes: [],
    unsaid: `${project.name}’s checkout’s checks, as ${machine} says them: its branch and commits are not sent here.`,
  }
  of.set(task, page)
  return page
}

const LANED = new WeakMap<SideThere, { agent?: string; lane?: string; panes: AgentPane[] }>()

/**
 * The side's panes, the agent in front with its lane here, the same array for
 * the same three. The agent you are looking at is listed even where the side
 * would not list it — stopped, finished, hidden here — because a list that
 * leaves out what is on the screen is a list that disagrees with it, as `H`
 * keeps the agent in front here.
 */
function lanedPanes(
  side: SideThere,
  project: RemoteProject,
  agent?: string,
  lane?: string,
): AgentPane[] {
  const was = LANED.get(side)
  if (was !== undefined && was.agent === agent && was.lane === lane) return was.panes
  const looked = side.panes.some((pane) => pane.task === agent)
    ? null
    : project.agents.find((one) => one.id === agent)
  const listed = looked
    ? [...side.panes, looked.queued ? queuedOf(looked, project) : paneOf(looked, project)]
    : side.panes
  const panes = listed.map((pane) => (pane.task === agent ? withLane(pane, lane) : pane))
  LANED.set(side, { agent, lane, panes })
  return panes
}

/**
 * Which of the agent there's tabs is in front, in the ids the drawing is
 * handed: the ACTIONS tab where this window shows it for that agent (kept
 * under its id carried to the machine, as the press set it), and the lane
 * there whose terminal here is in the pane (`Place.tab`) — and nothing this
 * window holds for a task of its own that happens to have the same id.
 */
function frontOf(
  state: AppState,
  place: Place,
  focused: string | null,
): Pick<AppState, 'paneTab' | 'viewing'> {
  const tab = focused === null ? undefined : state.paneTab[there(place.machine, focused)]
  const lane = place.tab?.there
  const mine = focused !== null && (focused in state.paneTab || focused in state.viewing)
  if (focused === null || (tab === undefined && lane === undefined && !mine)) {
    return { paneTab: state.paneTab, viewing: state.viewing }
  }
  // The same objects for the same inputs, as everything else drawn from here is.
  const was = FRONTS.get(state.paneTab)
  if (was?.viewing === state.viewing && was.focused === focused && was.lane === lane) {
    return was.out
  }
  const { [focused]: _tab, ...paneTab } = state.paneTab
  const { [focused]: _lane, ...viewing } = state.viewing
  const out = {
    paneTab: tab === undefined ? paneTab : { ...paneTab, [focused]: tab },
    viewing: lane === undefined ? viewing : { ...viewing, [focused]: lane },
  }
  FRONTS.set(state.paneTab, { viewing: state.viewing, focused, lane, out })
  return out
}

const FRONTS = new WeakMap<
  AppState['paneTab'],
  {
    viewing: AppState['viewing']
    focused: string
    lane: string | undefined
    out: Pick<AppState, 'paneTab' | 'viewing'>
  }
>()

/** A pane there with the terminal here that is its agent as its lane. */
function withLane(pane: AgentPane, lane: string | undefined): AgentPane {
  const id = lane ?? NO_LANE_THERE
  const agent = pane.lanes.find((one) => one.kind === 'agent')
  const lanes = agent
    ? pane.lanes.map((one) => (one === agent ? { ...one, id } : one))
    : [{ id, kind: 'agent' }, ...pane.lanes]
  return { ...pane, lane: id, lanes }
}

function hereOf(target: Target | null, machine: string): Target | null {
  return target === null ? null : hereTarget(target, machine)
}

/** An id there, carried: `@machine␟id`. Empty stays empty. */
function carried(id: string, machine: string): string {
  return id === '' || refOf(id).machine !== null ? id : there(machine, id)
}

/** An id carried back: the id there, where it is this machine's. */
function uncarried(id: string, machine: string): string {
  const ref = refOf(id)
  return ref.machine === machine ? ref.id : id
}

/**
 * The actions whose name ends in the id of a task or a schedule there
 * (`close-task:<id>`): carried to that machine like a row's own id. The rest
 * name nothing of the project's and are this window's own.
 */
const ID_ACTIONS = [
  'close-task',
  'model',
  'thinking',
  'split',
  'checks-run',
  'schedule-open',
  'schedule-pause',
  'schedule-resume',
  'schedule-run',
  'schedule-remove',
  'schedule-hush',
  'queue-start',
  'queue-pause',
  'queue-resume',
  'queue-wait',
  'queue-remove',
] as const

/** Open project, pressed in a pane drawn from another machine: said, never this one's folders. */
export const OPEN_PROJECT_THERE = 'open-project-there'

/**
 * The actions that mean the agent in front of you, and what each is for one
 * there: the card's answer to its approval, and opening its lane — which,
 * there, is a terminal here that is it. And the one control of an empty pane
 * there that would otherwise be this machine's: Open project.
 */
const FOCUSED_THERE: Readonly<Record<string, string>> = {
  approve: 'remote-allow',
  deny: 'remote-deny',
  'open-agent': 'remote-attach',
  // The empty pane's Open project, standing on that machine: a project there
  // is opened there, never out of this machine's folders (`wire/projects.ts`).
  // The top row draws no `+` there for the same reason (`view/top.ts`).
  'open-project': OPEN_PROJECT_THERE,
}
const FOCUSED_HERE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FOCUSED_THERE).map(([here, there]) => [there, here]),
)

/**
 * A row's `×` there puts it out of this window's list (`there-hide:`) and asks
 * the server nothing: removing a task on a server is its menu's Remove, asked
 * there, and a task its Tade no longer holds — every one a server carried over
 * from another's journal — could never be removed at all, so a `×` meaning
 * that was a `×` that did nothing.
 */
const CLOSE_HERE = 'close-task'
const CLOSE_THERE = 'there-hide'

function actionCarried(name: string, move: (id: string) => string, out: boolean): string {
  const focused = (out ? FOCUSED_THERE : FOCUSED_HERE)[name]
  if (focused !== undefined) return focused
  const cut = name.indexOf(':')
  if (cut < 0) return name
  const head = name.slice(0, cut)
  if (head === (out ? CLOSE_HERE : CLOSE_THERE)) {
    return `${out ? CLOSE_THERE : CLOSE_HERE}:${move(name.slice(cut + 1))}`
  }
  if (!(ID_ACTIONS as readonly string[]).includes(head)) return name
  return `${head}:${move(name.slice(cut + 1))}`
}

function subjectCarried(subject: MenuSubject, move: (id: string) => string): MenuSubject {
  switch (subject.kind) {
    case 'task':
    case 'account':
    case 'thinking':
    case 'lane':
      return { ...subject, task: move(subject.task) }
    case 'change':
      return subject.task === null ? subject : { ...subject, task: move(subject.task) }
    case 'schedule':
      return { ...subject, id: move(subject.id) }
    default:
      return subject
  }
}

function targetMoved(target: Target, move: (id: string) => string, out: boolean): Target {
  switch (target.kind) {
    case 'task':
    case 'task-menu':
    case 'pane-tab':
    case 'check':
    case 'lane':
      return { ...target, task: move(target.task) }
    case 'change':
      return target.task === null ? target : { ...target, task: move(target.task) }
    case 'action':
      return { ...target, name: actionCarried(target.name, move, out) }
    case 'menu':
      return { ...target, subject: subjectCarried(target.subject, move) }
    default:
      return target
  }
}

/** A request there is opened as that machine's (`remote-request:`), on a page that only reads. */
const OPEN_HERE = 'intake-open:'
const OPEN_THERE = 'remote-request:'

/**
 * What a press on a file, a change, the branch or a note there is for: a word
 * in the strip (`wire/server-here.ts`), never this machine's own file, branch
 * or note of the same name — the paths, the branch and the notes drawn there
 * are that machine's, and a click here would open or change this one's. The
 * target rides in the name, so what the pointer is on comes back exactly.
 */
export const THERE_ONLY = 'there-only:'

/** Whether a target names something of a checkout's or a note's, which only its own machine opens. */
function onlyThere(target: Target): boolean {
  switch (target.kind) {
    case 'file':
    case 'change':
    case 'branch':
    case 'note':
    case 'place':
      return true
    case 'menu':
      return ['file', 'change', 'branch', 'note'].includes(target.subject.kind)
    case 'action':
      return target.name === 'open-path' || target.name.startsWith('forget-note:')
    default:
      return false
  }
}

/** A target drawn from a project there, carried to that machine: what a press on it is for. */
export function thereTarget(target: Target, machine: string): Target {
  if (target.kind === 'action' && target.name.startsWith(OPEN_HERE)) {
    return { ...target, name: `${OPEN_THERE}${machine} ${target.name.slice(OPEN_HERE.length)}` }
  }
  if (onlyThere(target)) return { kind: 'action', name: `${THERE_ONLY}${JSON.stringify(target)}` }
  return targetMoved(target, (id) => carried(id, machine), true)
}

/** A target carried to a machine, back as that machine's own drawing named it. */
export function hereTarget(target: Target, machine: string): Target {
  const opened = `${OPEN_THERE}${machine} `
  if (target.kind === 'action' && target.name.startsWith(opened)) {
    return { ...target, name: `${OPEN_HERE}${target.name.slice(opened.length)}` }
  }
  // Only `thereTarget` names one, out of a target it was handed: always one to read back.
  if (target.kind === 'action' && target.name.startsWith(THERE_ONLY)) {
    return JSON.parse(target.name.slice(THERE_ONLY.length)) as Target
  }
  return targetMoved(target, (id) => uncarried(id, machine), false)
}

/** What each drawing was carried to, so a region handed back unchanged is carried once. */
const CARRIED = new WeakMap<Drawn, { machine: string; drawn: Drawn }>()

/**
 * A region drawn from a project there, with every target in it carried to
 * that machine (`thereTarget`): the rows are untouched — they are the rows a
 * project here would have — and only what a press on them is for moves.
 */
export function carriedTo(drawn: Drawn, machine: string): Drawn {
  const was = CARRIED.get(drawn)
  if (was?.machine === machine) return was.drawn
  const out: Drawn = {
    ...drawn,
    hits: drawn.hits.map((hit) => ({ ...hit, target: thereTarget(hit.target, machine) })),
  }
  CARRIED.set(drawn, { machine, drawn: out })
  return out
}

/**
 * What a machine's projection says of one of its projects, as the side would
 * have answered it: its agents and its queued work by their ids there, and its
 * schedules — and of its checkout and its notes nothing, which is unknown and
 * drawn as not looked at, never as empty, until that machine's peek about
 * what is in front of you says them (`HereThere`, read in `seenThere`).
 */
function fromProjection(
  machine: Machine,
  project: RemoteProject,
  view: ThereView | undefined,
): SideThere {
  // Only what is running, queued or parked there (`shownThere`): its history
  // is the server's own desk's to show, never a row of this window's.
  const shown = shownThere(project, view)
  return {
    project: project.name,
    looking: !machine.heard,
    panes: shown.map((agent) => (agent.queued ? queuedOf(agent, project) : paneOf(agent, project))),
    spent: null,
    changes: null,
    base: null,
    files: null,
    marks: {},
    where: null,
    notes: [],
    schedules: schedulesOf(machine.detail)
      .filter((one) => one.project === project.name)
      .map((one) => scheduleOf(one, machine.name)),
    agent: null,
    actions: null,
  }
}
