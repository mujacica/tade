import { threadAgentOf } from '@tade/core/pure'
import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { skillFor } from './web-skills.ts'

// The skills a line typed in a thread may call by name, from a page (`threads-screen.js`): those of
// whoever the line goes to, as `ThreadTalk.typed` sends it — a task's thread to its agent, a topic
// with an agent of its own to that agent, and any other thread to the orchestrator whose it is.
// The page lists them by the same rule; this is the look again at the act, so a message only ever
// calls a skill of the conversation it reaches (`web-skills.ts`).

export interface ThreadSkillsDeps {
  /** A task's agent's skills, or a topic's agent's, by its id (`Workbench.agentSkills`). */
  agent(task: string): Promise<SkillsHere>
  /** Whether the topic has an agent of its own, running or not (`threadAgentsKnown`). */
  hasAgent(thread: string): Promise<boolean>
  /** The skills of the orchestrator whose thread it is (`talkSkills`). */
  talk(thread: string): Promise<SkillsHere>
}

/** Whose skills a thread's line calls: its agent's, else its orchestrator's. */
export async function threadSkills(thread: string, deps: ThreadSkillsDeps): Promise<SkillsHere> {
  if (thread.startsWith('task:')) return deps.agent(thread.slice('task:'.length))
  const own = threadAgentOf(thread)
  if (own !== null && (await deps.hasAgent(thread))) return deps.agent(own)
  return deps.talk(thread)
}

/** What goes with a line typed in a thread: the skill it calls, none, or why it cannot go. */
export function threadSkillFor(
  thread: string,
  said: string,
  deps: ThreadSkillsDeps,
): Promise<{ skill?: SkillSaid } | { refused: string }> {
  return skillFor(said, () => threadSkills(thread, deps))
}
