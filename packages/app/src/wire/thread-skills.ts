import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { skillFor } from './web-skills.ts'

// The skills a line typed in a thread may call by name. Listed (`/` typed), they are those of the
// agent the thread is of, else its orchestrator's; called, they are those of the first the line
// asks, looked up again at the act, so a message only ever calls a skill of the conversation it
// reaches (`web-skills.ts`).

export interface ThreadSkillsDeps {
  /** A task's agent's skills, or a topic's agent's, by its id (`Workbench.agentSkills`). */
  agent(task: string): Promise<SkillsHere>
  /** The agent a thread is of, by its id, or null for none (`agentOfThread`). */
  agentIn(thread: string): Promise<string | null>
  /** Whom the line asks, by id, as `ThreadTalk` will ask them; empty where it is refused. */
  asks(thread: string, said: string, to?: readonly string[]): Promise<readonly string[]>
  /** The skills of the orchestrator whose thread it is (`talkSkills`). */
  talk(thread: string): Promise<SkillsHere>
}

/** The skills a thread lists: its agent's, else its orchestrator's. */
export async function threadSkills(thread: string, deps: ThreadSkillsDeps): Promise<SkillsHere> {
  const agent = await deps.agentIn(thread)
  return agent === null ? deps.talk(thread) : deps.agent(agent)
}

/** What goes with a line typed in a thread: the skill it calls, none, or why it cannot go. */
export function threadSkillFor(
  thread: string,
  said: string,
  deps: ThreadSkillsDeps,
  to?: readonly string[],
): Promise<{ skill?: SkillSaid } | { refused: string }> {
  return skillFor(said, async () => {
    const [first] = await deps.asks(thread, said, to)
    if (first === undefined) return threadSkills(thread, deps)
    return first.includes('/') ? deps.agent(first) : deps.talk(thread)
  })
}
