import type { Machine, Machines, RemoteAgent, RemoteProject } from './machines.ts'

// Work asked to start on another machine, drawn as starting from the press
// until that machine says how it stands.
//
// The press crosses the link and back before anything there is known here, and
// a press that changes nothing for that long reads as one that missed. So the
// row says `starting` at once — **and nothing more than that**: its mark, its
// lane and what its project counts it as stay what that machine last said, so
// nothing is ever drawn as running that is not. A refusal takes it back with
// that machine's own reason said; a machine that is not linked draws none.
//
// Pure: `wire/starting-there.ts` holds what was asked.

/** One start asked of another machine. */
export interface StartAsked {
  machine: string
  /** Its task id there. */
  task: string
  /** `starting`, or `being made` for work not asked to start yet. */
  word: string
  /** How its row stood when it was asked, or null where it had none. */
  was: { mark: RemoteAgent['mark']; lane: RemoteAgent['lane'] } | null
  /** When that machine said yes, in this machine's clock; null while it has not. */
  answered: number | null
}

/** What came of a start, as a sentence: it was not started, and why; or that is not known. */
export interface Came {
  said: string
  how: 'no' | 'unknown'
}

/** A start that ended with nothing to show for it yet, on work its machine has said nothing of. */
export interface StartEnded {
  machine: string
  task: string
  came: Came
  /** When, in this machine's clock. */
  at: number
}

/** How long what came of it is said in its place, unless its machine reports the task first. */
export const ENDED_MS = 5 * 60_000
/** The most of them held at once, and the most of one refusal's words. */
export const ENDED_MOST = 20
const WHY_MOST = 200

/** What came of a start nothing can have come of, with its own machine's reason or the link's. */
export function notStarted(why: string): Came {
  const said = why.length > WHY_MOST ? `${why.slice(0, WHY_MOST)} …` : why
  return { how: 'no', said: `Not started. ${said}` }
}

/** What came of one whose answer never came: it may have been done. */
export function notKnown(machine: string): Came {
  return {
    how: 'unknown',
    said: `Not known whether it started: ${machine} never said what came of it`,
  }
}

/** What came of one that machine took, and has said nothing of since. */
export function notSeen(machine: string): Came {
  return { how: 'unknown', said: `${machine} took it, and has not reported it yet` }
}

/**
 * Whether a refusal is only of the name: whoever asked takes the next one
 * (`startThere`), so nothing is said of this one.
 */
export function nameTaken(why: string): boolean {
  return /already exists|used before/.test(why)
}

/** How long after its yes a machine may take to say the row moved, before the row is drawn as it says. */
export const ANSWERED_MS = 5_000

/** Whether a start is still only asked for: its row there says no different, and its answer is not old. */
export function stillAsked(one: StartAsked, machines: Machines, now: number): boolean {
  if (one.answered !== null && now - one.answered >= ANSWERED_MS) return false
  const row = rowOf(one, machines)
  if (row === null) return true
  const was = one.was ?? { mark: 'stopped', lane: 'none' }
  if (row.lane === 'running' && was.lane !== 'running') return false
  return row.mark === was.mark || row.mark === 'stopped' || row.mark === 'parked'
}

/** How a task there stands, as the machine last said: null where it says nothing of it. */
export function rowOf(
  one: { machine: string; task: string },
  machines: Machines,
): RemoteAgent | null {
  const machine = machines.remotes.find((each) => each.name === one.machine)
  for (const project of machine?.projects ?? []) {
    const row = project.agents.find((each) => each.id === one.task)
    if (row !== undefined) return row
  }
  return null
}

/** The machines, with each start asked for said on its row. The same object where there is none. */
export function withStarting(machines: Machines, asked: readonly StartAsked[]): Machines {
  if (asked.length === 0) return machines
  return {
    ...machines,
    remotes: machines.remotes.map((machine) => {
      const mine = asked.filter((one) => one.machine === machine.name)
      // A machine that cannot be heard from is drawn as of when it was.
      return mine.length === 0 || machine.link !== 'live' ? machine : saidOn(machine, mine)
    }),
  }
}

function saidOn(machine: Machine, asked: readonly StartAsked[]): Machine {
  const projects = machine.projects.map((project) => {
    const rows = project.agents.map((agent) => {
      const one = asked.find((each) => each.task === agent.id)
      return one === undefined ? agent : { ...agent, reason: one.word, starting: one.word }
    })
    const made = asked.filter(
      (one) =>
        projectOf(one.task) === project.name &&
        !project.agents.some((agent) => agent.id === one.task),
    )
    return { ...project, agents: [...rows, ...made.map(unknownRow)] }
  })
  return { ...machine, projects }
}

/** A row for work that machine has not said anything of: nothing may be asked of it yet. */
function unknownRow(one: StartAsked): RemoteAgent {
  return {
    id: one.task,
    name: one.task.split('/').at(-1) ?? one.task,
    title: null,
    mark: 'stopped',
    counts: 'stopped',
    queued: false,
    reason: one.word,
    movedAt: null,
    rev: null,
    approval: null,
    parked: false,
    lane: 'none',
    can: [],
    cannot: [],
    starting: one.word,
  }
}

/** The project a task id names. */
export function projectOf(task: string): RemoteProject['name'] {
  return task.split('/')[0] ?? task
}

/**
 * The start one of another machine's tool calls asks for, or null for one that
 * asks for none: work let go from its queue, an agent started, and a task made
 * to be started — which is being made until it is.
 */
export function startIn(
  method: string,
  params: Record<string, unknown>,
  pressed: boolean,
): { task: string; word: string } | null {
  const task = typeof params.task === 'string' ? params.task : null
  if (method === 'worker/start') return task === null ? null : { task, word: 'starting' }
  if (method === 'queue/change') {
    return task !== null && params.change === 'start' ? { task, word: 'starting' } : null
  }
  if (method !== 'task/create' || params.start != null) return null
  const { project, slug } = params
  if (typeof project !== 'string' || typeof slug !== 'string') return null
  return { task: `${project}/${slug}`, word: pressed ? 'starting' : 'being made' }
}
