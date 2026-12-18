import type { Frame } from '../frame.ts'
import { type Machine, type MachineLink, machineMark } from '../machines.ts'
import { type AppState, markGlyph, ORCHESTRATOR_TAB, projects, shownProject } from '../model.ts'
import { type TalkTab, talkTab, talkTabsOf } from '../talk-tab.ts'
import { onATurn } from '../transcript.ts'
import { type ProjectStanding, projectStandings, remoteStanding } from './standing.ts'

// Every machine the window draws, this one included, as one shape.
//
// This machine's projects live in `AppState` and a linked server's in
// `frame.machines`, and the top row and the strip used to read each of the two
// its own way: this machine's tabs out of the panes, a server's out of what it
// sent, this orchestrator's tab out of the transcript and each server's out of
// the tabs its subject folded. So "the projects of this Mac" was a different
// kind of thing from "the projects of vps", and a window that stands on one
// machine at a time — the rail down the left — would have had two of
// everything to choose between. Here they are one: a `MachineView` per
// machine, this one first, that the top row, the side and the strip read.
//
// Pure, and built afresh in each region that reads it, never kept: a region is
// kept from frame to frame by what it read of `state` and `frame`
// (`view/last-frame.ts`), and a view handed from one region to another would
// let the second skip reading what it draws from. Its projects are worked out
// only when asked for, so a region that wants the orchestrator's tab — the
// strip — reads nothing of the panes.

/** One machine, as everything that draws a machine reads it. */
export interface MachineView {
  /**
   * What it is called: the name a server was linked under, or this machine's
   * name in a sentence (`this Mac`). This machine's tabs carry no name of
   * their own along the top; the name is for whatever names machines.
   */
  name: string
  /** It is the machine this window runs on. */
  here: boolean
  /** How its link stands; this machine's is always `live`. */
  link: MachineLink
  /** The mark it wears where its name is drawn (`machineMark`); none here, or while up. */
  mark: string
  /** What the server said, for what only a server has; null for this machine. */
  remote: Machine | null
  /** Its projects, in the order their tabs are drawn, each with what it says. */
  readonly projects: readonly ProjectView[]
  /**
   * Its orchestrator's tab in the lower pane, wearing what it is doing: the
   * one its subject folded, or — before it has — one made from what the
   * server said, with nothing unread. Every machine has an orchestrator, and
   * standing on one whose tab nobody folded yet is no reason to draw none.
   * Null only where neither can say.
   */
  talk: TalkTab | null
}

/** One project of a machine, as its tab draws it. */
export interface ProjectView {
  /** What it is chosen by on its machine: its name there. */
  name: string
  /** What its tab calls it. */
  shown: string
  /** What is happening in it, or undefined where nothing has been asked of it yet. */
  standing: ProjectStanding | undefined
}

/** The conversation's tab has something in it nobody has seen: a shape no agent's mark has. */
export const UNREAD = '•'

/** Every machine: this one first, then each linked server in the order it was linked. */
export function machineViews(state: AppState, frame: Frame): readonly MachineView[] {
  const remotes = frame.machines?.remotes ?? []
  return [hereView(state, frame), ...remotes.map((machine) => remoteView(machine, frame))]
}

/** This machine, out of the window's own state. */
export function hereView(state: AppState, frame: Frame): MachineView {
  const now = frame.now ?? 0
  // The thing you talk to says it is working the way a project's tab says its
  // agents are, and something said while you looked elsewhere takes the same
  // place: what it is doing outranks what it did.
  const turn = onATurn(state.transcript)
    ? markGlyph('working', now)
    : frame.unread === true
      ? UNREAD
      : null
  const name = frame.machines?.here ?? 'this machine'
  const said = (called: string) => (turn === null ? called : `${called} ${turn}`)
  const view = {
    name,
    here: true,
    link: 'live' as const,
    mark: '',
    remote: null,
    talk: {
      tab: ORCHESTRATOR_TAB,
      label: said('orchestrator'),
      named: said(name),
      mark: turn ?? '',
    },
  }
  return withProjects(view, () => {
    const standings = projectStandings(state)
    return projects(state).map((project) => ({
      name: project,
      shown: shownProject(state, project),
      standing: standings.get(project),
    }))
  })
}

/** A linked server, out of what it said and the tab its subject folded for it. */
export function remoteView(machine: Machine, frame: Pick<Frame, 'talkTabs' | 'now'>): MachineView {
  const tab = talkTab(machine.name)
  const view = {
    name: machine.name,
    here: false,
    link: machine.link,
    mark: machineMark(machine),
    remote: machine,
    talk:
      frame.talkTabs?.find((one) => one.tab === tab) ??
      talkTabsOf({ here: '', remotes: [machine] }, [], frame.now ?? 0)[0] ??
      null,
  }
  return withProjects(view, () =>
    machine.projects.map((project) => ({
      name: project.name,
      shown: project.title ?? project.name,
      standing: remoteStanding(project),
    })),
  )
}

/** What every other machine's agents add up to, by what the title says of them. */
export interface CountedThere {
  working: number
  waiting: number
  failed: number
  /** Every agent counted at all, whatever it is doing. */
  agents: number
}

/**
 * The agents on every linked machine, counted the way their tabs count them
 * (`remoteStanding`: what its side lists, and the finished): what the
 * window's title and the tab's bar add to this machine's own. An agent there
 * that wants you wants you as much as one here, and a bar that stayed clear
 * because the one asking was on vps is the bar saying nothing is.
 */
export function countedThere(remotes: readonly Machine[]): CountedThere {
  const counted: CountedThere = { working: 0, waiting: 0, failed: 0, agents: 0 }
  for (const machine of remotes)
    for (const { standing } of remoteView(machine, {}).projects) {
      if (standing === undefined) continue
      counted.working += standing.counts.working
      counted.waiting += standing.counts['needs-you']
      counted.failed += standing.counts.failed
      counted.agents += standing.outstanding + standing.counts.done
    }
  return counted
}

/** What is happening in each of a machine's projects, by name, where anything is. */
export function standingsOf(view: MachineView): Map<string, ProjectStanding> {
  const standings = new Map<string, ProjectStanding>()
  for (const project of view.projects)
    if (project.standing !== undefined) standings.set(project.name, project.standing)
  return standings
}

/**
 * A machine's view with its projects worked out the first time they are read,
 * and kept for the view's life: reading a machine's tab costs nothing of its
 * projects. A getter, so they read as the data they are.
 */
function withProjects(
  view: Omit<MachineView, 'projects'>,
  make: () => readonly ProjectView[],
): MachineView {
  let made: readonly ProjectView[] | null = null
  return {
    ...view,
    get projects(): readonly ProjectView[] {
      if (made === null) made = make()
      return made
    },
  }
}

/**
 * The machine a face stands on (`AppState.machine`), out of every machine:
 * this one where it names none — or names one no longer linked, since a
 * window standing on nothing draws nothing anybody can use.
 */
export function chosenView(
  views: readonly MachineView[],
  machine: string | null,
): MachineView | undefined {
  return (
    (machine === null ? undefined : views.find((one) => !one.here && one.name === machine)) ??
    views.find((one) => one.here)
  )
}
