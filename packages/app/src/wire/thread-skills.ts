import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { skillFor } from './web-skills.ts'

// The skills a line typed in a thread may call by name, from a page (`threads-screen.js`): those of
// whoever the line goes to, as `ThreadTalk.say` sends it: the agent that answers in the thread, or
// the orchestrator whose it is.
// The page lists them by the same rule; this is the look again at the act, so a message only ever
// calls a skill of the conversation it reaches (`web-skills.ts`).

export interface ThreadSkillsDeps {
  /** A task's agent's skills, or a topic's agent's, by its id (`Workbench.agentSkills`). */
  agent(task: string): Promise<SkillsHere>
  /** Who answers in the thread: an agent, by its id, or null for its orchestrator (`Thread.with`). */
  answers(thread: string): Promise<string | null>
  /** The skills of the orchestrator whose thread it is (`talkSkills`). */
  talk(thread: string): Promise<SkillsHere>
}

/** Whose skills a thread's line calls: its agent's, else its orchestrator's. */
export async function threadSkills(thread: string, deps: ThreadSkillsDeps): Promise<SkillsHere> {
  const agent = await deps.answers(thread)
  return agent === null ? deps.talk(thread) : deps.agent(agent)
}

/** What goes with a line typed in a thread: the skill it calls, none, or why it cannot go. */
export function threadSkillFor(
  thread: string,
  said: string,
  deps: ThreadSkillsDeps,
): Promise<{ skill?: SkillSaid } | { refused: string }> {
  return skillFor(said, () => threadSkills(thread, deps))
}
