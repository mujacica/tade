import type { AgentMark } from '@tade/core'
import { listedThere, type RemoteProject } from '../machines.ts'
import { type AgentPane, type AppState, markOf } from '../model.ts'

// What a project's tab says is happening in it, counted: the marks its agents
// wear, in the order a tab reads them and gives them up. One rule for a
// project here (`projectStandings`, out of the panes) and one on another
// machine (`remoteStanding`, out of the marks that machine drew), so the two
// tabs can never count differently — shared by every machine's view of itself
// (`machine-view.ts`), the side standing in a remote project, and the menus
// that list projects.

/**
 * What a project tab counts: every mark an agent can have, and queued work,
 * which is not an agent yet and so has no mark of its own.
 */
export type ProjectMark = AgentMark | 'queued'

/**
 * The order a project's marks are read in, and the order a tab short of room
 * gives them up in: what a decision is waiting on, then what went wrong, then
 * what is going, then what has not started, then what is sitting there.
 *
 * `done` is not in it: a tab says what is *not* finished, and says `✓` when
 * nothing is left. A count of what is finished beside a count of what is not
 * is two numbers to subtract in your head, four times a second.
 */
export const MARKS: readonly ProjectMark[] = [
  'needs-you',
  'failed',
  'working',
  'queued',
  'idle',
  'stopped',
  'parked',
]

/** What is happening in one project, as its tab says it. */
export interface ProjectStanding {
  /** How many of each. A mark with none of something is not drawn at all. */
  counts: Readonly<Record<ProjectMark, number>>
  /** Everything in it that is not finished, of every kind. */
  outstanding: number
  /**
   * Something here finished and nothing is left: the answer to "is everything
   * I asked for done in there?", which is the question a tab is here to save
   * you switching to ask.
   */
  settled: boolean
  /**
   * How many of the working have stalled (`AgentPane.stalled`): still counted
   * as working, but where every one of them has, the mark holds still
   * (`STALLED`) rather than turning. None on another machine, which sends its
   * marks and no flag.
   */
  stalled: number
}

export const noneYet = (): Record<ProjectMark, number> => ({
  working: 0,
  idle: 0,
  'needs-you': 0,
  failed: 0,
  done: 0,
  stopped: 0,
  parked: 0,
  queued: 0,
})

export function standingOf(counts: Record<ProjectMark, number>, stalled = 0): ProjectStanding {
  let outstanding = 0
  for (const mark of MARKS) outstanding += counts[mark]
  return { counts, outstanding, settled: outstanding === 0 && counts.done > 0, stalled }
}

/**
 * What a project on another machine says on its tab: the marks that machine
 * drew beside its agents (`RemoteAgent.counts`), counted the way a project
 * here is — only what its side lists (`listedThere`), and the finished, which
 * a tab says as `✓`: a server carrying another's journal holds hundreds of
 * stopped tasks, and a tab counting them says nothing about now. Undefined
 * where nothing there has been asked of it yet.
 */
export function remoteStanding(project: RemoteProject): ProjectStanding | undefined {
  if (project.agents.length === 0) return undefined
  const counts = noneYet()
  for (const agent of project.agents)
    if (listedThere(agent) || agent.mark === 'done') counts[agent.counts] += 1
  return standingOf(counts)
}

/**
 * What is happening in every project, in one pass over the panes.
 *
 * Derived and never kept: the panes are what status last said, so a tally held
 * anywhere would be a second answer to a question `deriveState` has already
 * answered, and wrong the moment an agent finished. One pass because this is
 * drawn every frame, for every project, whether or not you are in it.
 */
export function projectStandings(state: AppState): Map<string, ProjectStanding> {
  const tallies = new Map<string, Record<ProjectMark, number>>()
  const stalled = new Map<string, number>()
  for (const pane of state.panes) {
    const tally = tallies.get(pane.project) ?? noneYet()
    tallies.set(pane.project, tally)
    const mark = projectMark(pane)
    tally[mark] += 1
    if (mark === 'working' && pane.stalled === true)
      stalled.set(pane.project, (stalled.get(pane.project) ?? 0) + 1)
  }
  const standings = new Map<string, ProjectStanding>()
  for (const [project, counts] of tallies)
    standings.set(project, standingOf(counts, stalled.get(project) ?? 0))
  return standings
}

/**
 * What one task counts as. Queued work is what `markOf` cannot answer for — it
 * reads as stopped, which is why the queue draws its own glyph — so it is
 * named here: held, somebody has to decide about it, which is what `!` means
 * everywhere else and what `markOf` already says; paused, it has been set
 * aside, which is what `‖` means; otherwise it has not started.
 */
function projectMark(pane: AgentPane): ProjectMark {
  const mark = markOf(pane)
  if (!pane.queued || mark === 'needs-you') return mark
  return pane.queued.state.kind === 'paused' ? 'parked' : 'queued'
}
