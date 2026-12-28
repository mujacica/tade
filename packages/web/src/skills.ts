import { threadKind } from '@tade/core/pure'
import type { Reach } from './reach.ts'
import { inTime } from './request.ts'
import type { ServerOptions } from './serving.ts'

// What a page lists when a message begins with a slash (`next/trigger-list.js`): the skills the
// conversation being written to can use, then the commands that work there.
//
// Read when the list opens, never on a beat. The names and what they do come out of files in a
// repository, so they are cleaned by the window and drawn as text, and no path is among them.
// Listing calls nothing: a message carries only words, and the window looks the skill up again.

/** One skill as a page lists it: `word` is what goes after the slash, empty where it cannot. */
export interface SkillOut {
  word: string
  name: string
  about: string
  /** Whose it is, in words. */
  from: string
  /** Why it cannot be used now, or null. */
  off: string | null
}

/** What one conversation may be asked for by name. */
export interface SkillsOut {
  skills: SkillOut[]
  commands: { word: string; about: string }[]
  /** Why there are no skills, where there is a reason to give. */
  why: string | null
}

/** The window's half. */
export interface WebSkills {
  agent(task: string): Promise<SkillsOut>
  /** The conversation with Tade, or with another orchestrator by its id (`talks.ts`). */
  talk(whose?: string): Promise<SkillsOut>
  /** Whoever a line typed in a thread goes to: its agent, else its orchestrator. Absent, none. */
  thread?(thread: string): Promise<SkillsOut>
}

/** How long the window may take to look. */
export const SKILLS_MS = 6_000

const none = (why: string | null): SkillsOut => ({ skills: [], commands: [], why })

/** `task` null for the conversation with Tade. A task this device does not read has nothing to list. */
export async function skillsHere(
  task: string | null,
  reach: Reach,
  opts: Pick<ServerOptions, 'readingFor' | 'skills' | 'asking'>,
): Promise<SkillsOut> {
  if (task !== null && opts.readingFor(reach).agent(task).here !== true) return none(null)
  if (opts.skills === undefined || (task === null && opts.asking === undefined))
    return none('this machine lists no skills')
  const read = task === null ? opts.skills.talk(reach.talk) : opts.skills.agent(task)
  return inTime(read, SKILLS_MS, none('the machine took too long to look for them'))
}

/** A thread's, by its key: a thread no line goes to has nothing to list. */
export async function threadSkillsHere(
  thread: string | null,
  opts: Pick<ServerOptions, 'skills'>,
): Promise<SkillsOut> {
  if (thread === null || threadKind(thread) === null) return none(null)
  if (opts.skills?.thread === undefined) return none('this machine lists no skills in a thread')
  return inTime(
    opts.skills.thread(thread),
    SKILLS_MS,
    none('the machine took too long to look for them'),
  )
}

/** For an agent of another machine on the rail: this one's skills are never listed for it. */
export const SKILLS_THERE = none('its machine does not say them here')
