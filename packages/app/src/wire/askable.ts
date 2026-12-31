import {
  type Askable,
  type Config,
  mayHearTask,
  orchestratorFor,
  orchestratorName,
  orchestratorsOf,
  TADE,
  type Whose,
} from '@tade/core'

// Who can be mentioned in a thread: every orchestrator, every agent, and the thread's own — those
// that may not answer there with why not, so a picker shows them and a send refuses them in the
// same words. A channel belongs to one orchestrator, and only what that one may hear of is asked
// in it: an answer there is written where that one reads.

export interface AskableIn {
  config: Config
  /** Whose the thread, or the channel a new one goes in, is. */
  owner: string
  /** The agents there are, by task, each with how it stands. */
  agents: readonly { task: string; state: string | null }[]
  /** The thread's own agent, where it has had one. */
  own: { id: string; state: string | null } | null
  /** Who answered in the thread or was called from it, by id. */
  inThread: ReadonlySet<string>
  whose?: Whose | undefined
}

/** What Tade's own orchestrator is mentioned by. */
const TADE_SAYS = 'tade'
/** What a thread's own agent is mentioned by. */
const OWN_SAYS = 'agent'

const projectOf = (task: string): string => task.slice(0, task.indexOf('/'))

export function askableIn({ config, owner, agents, own, inThread, whose }: AskableIn): Askable[] {
  const orchestrators = orchestratorsOf(config).map(
    (id): Askable => ({
      id,
      kind: 'orchestrator',
      name: orchestratorName(config, id),
      says: id === TADE ? TADE_SAYS : id,
      project: null,
      state: null,
      inThread: inThread.has(id),
      why: id === owner ? null : 'answers only in its own channels',
    }),
  )
  const taken = new Set([...orchestrators.map((one) => one.says.toLowerCase()), OWN_SAYS])
  const nameOf = (task: string) => task.slice(task.indexOf('/') + 1)
  const times = new Map<string, number>()
  for (const { task } of agents) {
    const name = nameOf(task).toLowerCase()
    times.set(name, (times.get(name) ?? 0) + 1)
  }
  const out = [...orchestrators]
  if (own !== null)
    out.push({
      id: own.id,
      kind: 'agent',
      name: 'This thread’s agent',
      says: OWN_SAYS,
      project: null,
      state: own.state,
      inThread: true,
      why: null,
    })
  for (const { task, state } of agents) {
    const name = nameOf(task)
    const alone = times.get(name.toLowerCase()) === 1 && !taken.has(name.toLowerCase())
    out.push({
      id: task,
      kind: 'agent',
      name,
      says: alone ? name : task,
      project: projectOf(task),
      state,
      inThread: inThread.has(task),
      why: mayHearTask(config, owner, task, whose)
        ? null
        : `works for ${orchestratorName(config, orchestratorFor(config, projectOf(task)))}, so ask it in one of its channels`,
    })
  }
  return out
}
