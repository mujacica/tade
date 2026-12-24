import type { AgentMark, QueueState, TaskSize } from '@tade/core'
import { whereYouWere } from './layout.ts'
import type { MachineDetail } from './machine-there.ts'
import { type AppState, focusTask, onMachine, selectProject } from './model.ts'
import type { StartSizeChoice } from './start-size.ts'

// The linked Tade Servers' projects, as the window draws them.
//
// A server is folded into these shapes by `servers.ts`, out of the lines
// whatever speaks `tade/1` handed the window — the one place anything a server
// sent is read, every string reduced to text there — and these are the shapes
// the top row, the side and the strip draw: a machine, its projects and their
// agents, and its orchestrator's conversation.
//
// **A server that stopped answering is drawn from what it last said**, with
// when that was (`asOf`), never as nothing: an empty list reads as "nothing is
// running there" about a server whose agents are working perfectly well.

/** How a machine's link stands, in the one word the window draws it by. */
export type MachineLink = 'linking' | 'live' | 'down' | 'ended'

/** One agent there, as its row is drawn here. */
export interface RemoteAgent {
  /** The server's own id for it: what tells two rows apart, never drawn. */
  id: string
  name: string
  title: string | null
  /** The mark its newest line says, or `stopped` for one that says none. */
  mark: AgentMark
  /** What its project's tab counts it as: its mark, or queued work's own. */
  counts: AgentMark | 'queued'
  /** It is queued work there, waiting to start. */
  queued: boolean
  /**
   * What queued work there is told when it starts, how many characters of it
   * were not sent, what it waits for, each with why, and the moment it starts
   * not before where it was given one, and how it stands there now by that
   * machine's own queue rule — where the server's `look` said. Absent is not
   * said, never told nothing.
   */
  told?: {
    words: string
    cut: number
    after: readonly { task: string; why: string }[]
    at?: number
    state?: QueueState
  }
  /** Its state as a clause, in this window's words about what the server said. */
  reason: string
  /** When it last moved, in **this** machine's clock. Null where the server did not say. */
  movedAt: number | null
  /**
   * What an act on it must still find true there (its `was`), echoed and
   * never read. Null where the server sent none, which no act can be made
   * without.
   */
  rev: string | null
  /** Whether somebody set it aside there. */
  parked: boolean
  /** First-start choices resolved on that server; absent when it did not offer them. */
  startSizes?: { current: TaskSize; choices: readonly StartSizeChoice[] }
  /**
   * What it runs on, as that machine's lines said: the harness its box was
   * started with, and the model its newest call went to. Absent where nothing
   * said either, and each null where that one was not said. With how full its
   * context is, as the newest reading its node wrote since its box was started
   * (`context_said`): absent where none has been.
   */
  runsOn?: { harness: string | null; model: string | null; context?: number }
  /** The verbs the server may be asked of it now; nothing else is offered. */
  can: readonly string[]
  /** The ones it may not, each with its sentence why, as text. */
  cannot: readonly { verb: string; why: string }[]
}

export interface RemoteProject {
  name: string
  title: string | null
  agents: readonly RemoteAgent[]
  /** Tasks the server holds and did not send: said, never dropped. */
  more: number
  /**
   * What an act on the whole project must still find true there (its `was`),
   * echoed and never read. Null where the server sent none, which no act on
   * it can be made without.
   */
  rev: string | null
  /** The verbs the server may be asked of the whole project now. */
  can: readonly string[]
  /** The ones it may not, each with its sentence why, as text. */
  cannot: readonly { verb: string; why: string }[]
  /**
   * Its own checkout's checks, as the server's look says them: what the
   * required ones add up to, whether a run is going, and each one as it last
   * ran. Absent where the server has not answered a look or could not read
   * them — which is not *none*.
   */
  checks?: ProjectChecks
}

/** A project's own checkout's checks there, as its server said them (`RemoteProject.checks`). */
export interface ProjectChecks {
  rollup: 'pass' | 'fail' | 'unknown'
  running: boolean
  checks: readonly { id: string; required: boolean; state: string; at: number | null }[]
}

export interface Machine {
  /** What it is called here: the name it was linked under (`tade server link`). */
  name: string
  link: MachineLink
  /** How far its stream had got as last heard, which an act echoes as `rev`. Null before anything. */
  rev: number | null
  /** Why it is down or refused, as text. Null while it is up. */
  said: string | null
  /** When it was last heard from, in this machine's clock. Null before anything. */
  asOf: number | null
  /** Whether it has ever said anything: rows to draw, link up or not. */
  heard: boolean
  projects: readonly RemoteProject[]
  /**
   * The person's conversation with their orchestrator there: null before the
   * server said whose it is.
   */
  talk: RemoteTalk | null
  /** What else it said about its work: its schedules (`machine-there.ts`). */
  detail: MachineDetail
}

/** A machine that has said nothing beyond its projects, or nothing at all. */
export const NO_DETAIL: MachineDetail = {}

/** One line of a server's conversation with its orchestrator, as text. */
export interface RemoteLine {
  /** Its own place in that conversation: what tells two lines apart, never drawn. */
  id: string
  /** When, in **this** machine's clock. Null where it did not say. */
  at: number | null
  /** Who said it: the person, their orchestrator, or anybody else. */
  kind: 'asked' | 'reply' | 'tade'
  /** The words, a line break kept where the server had one. */
  text: string
}

/** A server's conversation with its orchestrator, and where its turn stands. */
export interface RemoteTalk {
  /** Oldest first. */
  lines: readonly RemoteLine[]
  /** The turn a stop names: its newest turn line, as the server sent it. Null before one. */
  rev: string | null
  /** A turn is in flight there. */
  busy: boolean
  /** Lines it has and did not draw. */
  more: number
}

/**
 * The screen of an agent on a server: its conversation, as the server
 * streamed it (`serverScreen`).
 */
export interface RemoteScreen {
  /** Its task there. */
  task: string
  /** Its newest rows, oldest first, as text. Empty where `why` says. */
  lines: readonly string[]
  /** When the newest of them was said, in **this** machine's clock. Null where it did not say. */
  at: number | null
  /** Rows above these that are not drawn. */
  above: number
  /** Why there are no rows, in this window's words. Null where there are. */
  why: string | null
}

/** Every machine the window draws: this one's name in a sentence, and the linked servers. */
export interface Machines {
  /** This machine's name, as every surface gives it (`hereName`): `machine.name`, or `laptop`. */
  here: string
  remotes: readonly Machine[]
}

/** Where you are standing when it is on another machine: the remote, and its project there. */
export interface Place {
  machine: string
  project: string
  /** The agent there you are looking at, by its task id there, or none. */
  agent?: string
  /**
   * The terminal here that is that agent (`remotes/<machine>/<n>`), drawn in
   * the pane in place of its screen read over the link (`laneThere`).
   */
  lane?: string
  /**
   * Another of that agent's lanes in front of the pane — the shell its pane
   * has a tab for — by its id there, and the terminal here that is it.
   */
  tab?: { there: string; lane: string }
}

// ── Standing there ───────────────────────────────────────────────────────────

/**
 * Stand in a project on another machine: the side lists its agents and the
 * pane says how it stands. Where you were here is kept, as leaving any project
 * keeps it (`whereYouWere`), and nothing here is in front — the keyboard goes
 * to the line you talk to Tade on, as in a project with no agents.
 */
export function goElsewhere(state: AppState, place: Place): AppState {
  return onMachine(
    {
      ...state,
      spots: whereYouWere(state),
      elsewhere: place,
      focused: null,
      chose: true,
      paneScroll: 0,
      scroll: 0,
      across: 0,
      showingPlan: false,
      plans: null,
      schedule: null,
    },
    place.machine,
  )
}

/**
 * Open an agent by moving the whole selection with it: this machine or the
 * linked one, then its project, then the agent. `task` is its id on that
 * machine, without the row's machine prefix (`there.ts` splits that off).
 * Every opener goes through here so none can leave the rail or project tab
 * standing somewhere else.
 */
export function selectAgent(
  state: AppState,
  task: string,
  machine: string | null = null,
): AppState {
  if (machine === null) return focusTask(state, task)
  return goElsewhere(state, {
    machine,
    project: task.split('/')[0] ?? '',
    agent: task,
  })
}

/**
 * Stand on another machine itself, in none of its projects: its tabs along the
 * top with none lit, its orchestrator the one below, and nothing of this
 * machine's down the side or in the pane — the side and the pane are that
 * machine's with nothing chosen on it (`seenThere`). The door a box down the
 * rail opens where the machine has no project to stand in (`standOn`), so
 * choosing a machine is never refused for want of one. Where you were here is
 * kept, as `goElsewhere` keeps it.
 */
export function goToMachine(state: AppState, machine: string): AppState {
  return onMachine(
    {
      ...state,
      spots: whereYouWere(state),
      elsewhere: null,
      focused: null,
      chose: true,
      paneScroll: 0,
      scroll: 0,
      across: 0,
      showingPlan: false,
      plans: null,
      schedule: null,
    },
    machine,
  )
}

/**
 * Standing on another machine and in none of its projects (`goToMachine`):
 * that machine's name, or null where you are here or in a project there.
 */
export function machineAlone(state: AppState): string | null {
  return state.machine !== null && state.focused === null && state.elsewhere === null
    ? state.machine
    : null
}

/**
 * The project on another machine in front of you, or null where it is this
 * machine's. An agent here in front is always in front — one that asked for
 * you and was raised, say — so standing elsewhere is never a second focus.
 */
export function elsewhereOf(state: AppState): Place | null {
  return state.focused === null ? state.elsewhere : null
}

/**
 * How a machine's link stands, in the words the rail says it with under its
 * name (`view/rail.ts`), or null while it is up — there is nothing to say,
 * and the line says what is on it instead. Never the link's mark (`○`, `✕`):
 * that is drawn under the machine's box, in a column of its own.
 */
export function linkLine(machine: Machine, clock: (at: number) => string): string | null {
  if (machine.link === 'live') return null
  if (machine.link === 'ended') return 'signed out'
  const asOf = machine.asOf === null ? '' : ` as of ${clock(machine.asOf)}`
  // Linking again after it was heard: what is drawn is the copy, as old as that.
  if (machine.link === 'linking') return `linking…${asOf}`
  return asOf === '' ? 'down' : `down ·${asOf}`
}

/**
 * The mark a machine wears where its name is drawn: nothing while it is up,
 * because there is nothing to say; `◌` while it is first linking, `○` down
 * and `✕` signed out — each a shape of its own, for the reason every mark is.
 */
export function machineMark(machine: Machine): string {
  if (machine.link === 'live') return ''
  if (machine.link === 'linking') return '◌'
  return machine.link === 'down' ? '○' : '✕'
}

/**
 * How long ago an agent there last moved: from now while the link is up, and
 * from the moment it was last heard from while it is not — a row of ages that
 * kept counting with nothing behind them would be guessing.
 */
export function ageThere(agent: RemoteAgent, machine: Machine, now: number): number | null {
  if (agent.movedAt === null) return null
  const at = machine.link === 'live' ? now : (machine.asOf ?? now)
  return Math.max(0, at - agent.movedAt)
}

// ── What of a machine is listed ──────────────────────────────────────────────

/**
 * Whether an agent there is listed in this window: it is working, waiting on a
 * person — asking, failed, or at its prompt — queued, or parked. Stopped and
 * finished work is not drawn here at all, not even as a count: it is the
 * server's history, which its own desk shows, and a server that took over
 * another's journal carries hundreds of task files its old Tade ran — each
 * stopped, each once drawn as work not started. The orchestrator is told them
 * as one number (`machinesTold`).
 *
 * By its mark and nothing else, never by how long ago it moved: a mark is what
 * the server said, and an age would make the list a question of the clock.
 */
export function listedThere(agent: RemoteAgent): boolean {
  if (agent.queued || agent.parked || agent.startSizes !== undefined) return true
  return (
    agent.mark === 'parked' ||
    agent.mark === 'working' ||
    agent.mark === 'needs-you' ||
    agent.mark === 'failed' ||
    agent.mark === 'idle'
  )
}

/**
 * How a person chose to see one machine in this window, written down per
 * machine in `window.json` (`RememberedWindow.there`): a view, never an act on
 * the server, which keeps every one of these tasks whatever is chosen here.
 */
export interface ThereView {
  /** Its project tabs are folded into its name on the top row. */
  closed?: boolean
  /** Agents there put out of this window's list (a row's `×`), by their ids there. */
  hidden?: readonly string[]
  /**
   * Projects there put out of this window (Hide here, on a project's tab), by
   * their names there: no tab, no row, nothing in its name's menu but the way
   * back. The server keeps the project, its agents and its queue.
   */
  projects?: readonly string[]
  /**
   * Where you last stood on it: its project, and the agent there you had open.
   * Switching to another machine never clears it, and coming back stands here
   * again as far as it is still there (`standOn`), as a project here keeps its
   * spot (`whereYouWere`).
   */
  at?: { project: string; agent?: string }
}

const SHOWN = new WeakMap<
  RemoteProject,
  { view: ThereView | undefined; agents: readonly RemoteAgent[] }
>()

/**
 * The agents of a project there this window lists (`listedThere`), less the
 * ones hidden here. One asking for a person is listed even where it was
 * hidden: hiding is about what was there when it was hidden, and a question
 * asked since is news. The same array for the same project and view, because
 * the side is kept from frame to frame by identity (`view/last-frame.ts`).
 */
export function shownThere(
  project: RemoteProject,
  view: ThereView | undefined,
): readonly RemoteAgent[] {
  const was = SHOWN.get(project)
  if (was !== undefined && was.view === view) return was.agents
  const hidden = new Set(view?.hidden ?? [])
  const agents = project.agents.filter(
    (agent) => listedThere(agent) && (agent.mark === 'needs-you' || !hidden.has(agent.id)),
  )
  SHOWN.set(project, { view, agents })
  return agents
}

/** How many agents of a machine are hidden here: what its menu offers to show again. */
export function hiddenThere(state: AppState, machine: string): number {
  return state.there[machine]?.hidden?.length ?? 0
}

/** How many projects of a machine are hidden here: what its menu offers to show again. */
export function hiddenProjectsThere(state: AppState, machine: string): number {
  return state.there[machine]?.projects?.length ?? 0
}

const LEFT = new WeakMap<Machines, { there: AppState['there']; machines: Machines }>()

/**
 * The machines less the projects hidden here (`ThereView.projects`): what the
 * top row, the side and a server's menu draw. The same object for the same
 * machines and views, and the machines themselves where nothing is hidden,
 * because the drawing is kept from frame to frame by identity.
 */
export function withoutHidden(machines: Machines, there: AppState['there']): Machines {
  const was = LEFT.get(machines)
  if (was !== undefined && was.there === there) return was.machines
  const hides = machines.remotes.some((one) => (there[one.name]?.projects?.length ?? 0) > 0)
  const left: Machines = !hides
    ? machines
    : {
        ...machines,
        remotes: machines.remotes.map((machine) => {
          const hidden = new Set(there[machine.name]?.projects ?? [])
          return hidden.size === 0
            ? machine
            : { ...machine, projects: machine.projects.filter((one) => !hidden.has(one.name)) }
        }),
      }
  LEFT.set(machines, { there, machines: left })
  return left
}

/**
 * A project there put out of this window; the server is asked nothing. Where
 * you were standing in it, you are back in the project here you came from.
 */
export function hideProjectThere(state: AppState, machine: string, project: string): AppState {
  const hidden = viewing(state, machine, (view) =>
    (view.projects ?? []).includes(project)
      ? view
      : { ...view, projects: [...(view.projects ?? []), project] },
  )
  const there = state.elsewhere
  return there?.machine === machine && there.project === project ? backHere(hidden) : hidden
}

/**
 * Stand on a machine, as its box down the rail is pressed: this one (`null`),
 * back in the project here you came from; a server, in the project there you
 * are already in, or else its first, or — where it has none to stand in, down
 * or new or with every one hidden here — on the machine itself
 * (`goToMachine`), where its orchestrator is still somebody to talk to. The
 * same state where you already stand on it, and for a machine that is not
 * linked here at all.
 */
export function standOn(
  state: AppState,
  machine: string | null,
  machines: Machines | undefined,
): AppState {
  if (machine === null) return state.machine === null ? state : backHere(state)
  if (state.machine === machine) return state
  const there = machines?.remotes.find((one) => one.name === machine)
  if (there === undefined) return state
  // Where you last stood there, as far as it is still there: the agent, else
  // its project, else the machine's first project.
  const at = state.there[machine]?.at
  const kept = at && there.projects.find((one) => one.name === at.project)
  if (kept) {
    const agent = at.agent && kept.agents.some((one) => one.id === at.agent) ? at.agent : undefined
    return goElsewhere(state, { machine, project: kept.name, ...(agent ? { agent } : {}) })
  }
  const project = there.projects[0]
  return project === undefined
    ? goToMachine(state, machine)
    : goElsewhere(state, { machine, project: project.name })
}

/** Back in the project here you came from, standing where you were in it. */
function backHere(state: AppState): AppState {
  return state.project === null
    ? onMachine({ ...state, elsewhere: null, chose: true }, null)
    : selectProject(state, state.project)
}

/** Every project of a machine hidden here, drawn again. */
export function unhideProjectsThere(state: AppState, machine: string): AppState {
  return viewing(state, machine, ({ projects: _projects, ...view }) => view)
}

/**
 * A machine forgotten here (`tade server unlink`): how it was seen goes with
 * it, and where you were standing on it, you are back here.
 */
export function forgetThere(state: AppState, machine: string): AppState {
  const gone = viewing(state, machine, () => ({}))
  return state.elsewhere?.machine === machine ? backHere(gone) : gone
}

/**
 * Where you stand on another machine, written into its view (`ThereView.at`):
 * the project and agent in front of you there, after any write that moved
 * them. Every door into another machine's project — the rail, a row, the
 * Inbox, a key — ends in `elsewhere`, so this is the one place it is kept, and
 * leaving for another machine leaves it as it was. The same state where
 * nothing moved, since a frame is kept by identity.
 */
export function keptThere(state: AppState): AppState {
  const place = state.elsewhere
  if (place === null) return state
  const was = state.there[place.machine]?.at
  if (was?.project === place.project && was.agent === place.agent) return state
  const at = { project: place.project, ...(place.agent ? { agent: place.agent } : {}) }
  return viewing(state, place.machine, (view) => ({ ...view, at }))
}

/** One machine's view with a change made, the rest of the machines' views as they were. */
function viewing(
  state: AppState,
  machine: string,
  change: (view: ThereView) => ThereView,
): AppState {
  const next = change(state.there[machine] ?? {})
  const { [machine]: _was, ...rest } = state.there
  const kept = Object.keys(next).length === 0 ? rest : { ...rest, [machine]: next }
  return { ...state, there: kept }
}

/** An agent there put out of this window's list; the server is asked nothing. */
export function hideThere(state: AppState, machine: string, task: string): AppState {
  return viewing(state, machine, (view) =>
    (view.hidden ?? []).includes(task) ? view : { ...view, hidden: [...(view.hidden ?? []), task] },
  )
}

/** Every agent of a machine hidden here, listed again. */
export function unhideThere(state: AppState, machine: string): AppState {
  return viewing(state, machine, ({ hidden: _hidden, ...view }) => view)
}

/** A machine's project tabs folded into its name, or drawn again. */
export function toggleClosedThere(state: AppState, machine: string): AppState {
  return viewing(state, machine, ({ closed, ...view }) =>
    closed ? view : { ...view, closed: true },
  )
}

/** The machine and project a place names, as the frame has them now, or null where either has gone. */
export function placeIn(
  machines: Machines | undefined,
  place: Place,
): { machine: Machine; project: RemoteProject | null } | null {
  const machine = machines?.remotes.find((one) => one.name === place.machine)
  if (machine === undefined) return null
  return { machine, project: machine.projects.find((one) => one.name === place.project) ?? null }
}
