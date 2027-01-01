import {
  type Askable,
  type Config,
  mayHearTask,
  ORCH_NAMES,
  orchestratorName,
  type Whose,
} from '@tade/core'

// Who can be mentioned in a thread: the orchestrator it is of, the agents that one may hear of,
// and the thread's own. Nobody else is listed, not even with why not: a channel belongs to one
// orchestrator, and another company's names are never shown in it.

export interface AskableIn {
  config: Config
  /** Whose the thread, or the channel a new one goes in, is. */
  owner: string
  /** The agents there are, by task, each with how it stands. */
  agents: readonly { task: string; state: string | null }[]
  /** The thread's own agent, or the one it would get: `state` null where there is none yet. */
  own: { id: string; state: string | null } | null
  /** Who answered in the thread or was called from it, by id. */
  inThread: ReadonlySet<string>
  whose?: Whose | undefined
}

/** What an orchestrator is mentioned by: its own name, where that can be typed after an `@`. */
function saysOf(config: Config, id: string): string {
  const name = orchestratorName(config, id).trim().replace(/\s+/g, '-').toLowerCase()
  return /^\w[\w.-]*$/.test(name) && name !== OWN_SAYS ? name : id.replace(/^@/, '')
}

/** What a thread's own agent is mentioned by. */
const OWN_SAYS = 'agent'

const projectOf = (task: string): string => task.slice(0, task.indexOf('/'))

export function askableIn({ config, owner, agents, own, inThread, whose }: AskableIn): Askable[] {
  const orchestrator: Askable = {
    id: owner,
    kind: 'orchestrator',
    name: orchestratorName(config, owner),
    says: saysOf(config, owner),
    project: null,
    state: null,
    inThread: inThread.has(owner),
    why: null,
  }
  const heard = agents.filter(({ task }) => mayHearTask(config, owner, task, whose))
  const taken = new Set([orchestrator.says, owner.replace(/^@/, ''), ...ORCH_NAMES, OWN_SAYS])
  const nameOf = (task: string) => task.slice(task.indexOf('/') + 1)
  const times = new Map<string, number>()
  for (const { task } of heard) {
    const name = nameOf(task).toLowerCase()
    times.set(name, (times.get(name) ?? 0) + 1)
  }
  const out = [orchestrator]
  if (own !== null)
    out.push({
      id: own.id,
      kind: 'agent',
      name: own.state === null ? 'A new agent' : 'This thread’s agent',
      says: OWN_SAYS,
      project: null,
      state: own.state,
      inThread: own.state !== null,
      why: null,
    })
  for (const { task, state } of heard) {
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
      why: null,
    })
  }
  return out
}
