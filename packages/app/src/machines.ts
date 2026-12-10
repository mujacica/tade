import type { AgentMark } from '@tade/core'
import { whereYouWere } from './layout.ts'
import type { MachineDetail } from './machine-there.ts'
import type { AppState } from './model.ts'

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
   * were not sent, and what it waits for, each with why — where the server's
   * `look` said. Absent is not said, never told nothing.
   */
  told?: { words: string; cut: number; after: readonly { task: string; why: string }[] }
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
  /** `this Mac`, `this machine`. */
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
  return {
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
  }
}

/**
 * The project on another machine in front of you, or null where it is this
 * machine's. An agent here in front is always in front — one that asked for
 * you and was raised, say — so standing elsewhere is never a second focus.
 */
export function elsewhereOf(state: AppState): Place | null {
  return state.focused === null ? state.elsewhere : null
}

/** A machine's link in the words its heading says it with, and the shorter ones for a narrow side. */
export function linkWords(
  machine: Machine,
  clock: (at: number) => string,
): { note: string; brief: string } {
  if (machine.link === 'live') return { note: `on ${machine.name}`, brief: machine.name }
  if (machine.link === 'ended')
    return { note: `✕ ${machine.name} · signed out`, brief: '✕ signed out' }
  if (machine.link === 'down' && machine.asOf !== null) {
    const at = clock(machine.asOf)
    return { note: `○ ${machine.name} · as of ${at}`, brief: `○ as of ${at}` }
  }
  if (machine.link === 'down') return { note: `○ ${machine.name} · down`, brief: '○ down' }
  return { note: `${machine.name} · linking…`, brief: 'linking…' }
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

/** The machine and project a place names, as the frame has them now, or null where either has gone. */
export function placeIn(
  machines: Machines | undefined,
  place: Place,
): { machine: Machine; project: RemoteProject | null } | null {
  const machine = machines?.remotes.find((one) => one.name === place.machine)
  if (machine === undefined) return null
  return { machine, project: machine.projects.find((one) => one.name === place.project) ?? null }
}
