import {
  calledIn,
  readSkill,
  type SkillSaid,
  type SkillsHere,
  skillCalled,
} from '@tade/harnesses-core'
import { cleanText, type SkillsOut, type WebSkills } from '@tade/web'

// The skills a message from a page may call by name: what the page lists after a slash, and what
// goes with the message when one is called.
//
// **Looked up here, at the act, and never taken from the page.** A page sends words, so a
// message can only ever call a skill the conversation it is said to has.

/** How much of what a skill does is said beside its name. */
const ABOUT_MOST = 240

/** What goes with a message: the skill it calls, nothing where it calls none, or why it cannot go. */
export async function skillFor(
  said: string,
  read: (() => Promise<SkillsHere> | undefined) | undefined,
): Promise<{ skill?: SkillSaid } | { refused: string }> {
  if (read === undefined || calledIn(said) === null) return {}
  let here: SkillsHere | undefined
  try {
    here = await read()
  } catch (err) {
    // Whether it calls one is not known, so it is not sent as though it called none.
    const why = cleanText(err instanceof Error ? err.message : String(err), []).text
    return { refused: `The skills here could not be looked up: ${why}. Nothing was sent.` }
  }
  const one = skillCalled(here?.skills ?? [], said)
  if (one === null) return {}
  const no = (why: string) => ({
    refused: `/${one.word} cannot be used: ${why}. Nothing was sent.`,
  })
  if (one.off !== null) return no(one.off)
  try {
    return { skill: await readSkill(one) }
  } catch (err) {
    // A file that went since is the disk's own error, which names its path.
    const gone = (err as NodeJS.ErrnoException).code !== undefined || !(err instanceof Error)
    return no(gone ? 'its file could not be read' : err.message)
  }
}

/** What a page lists. A skill's words are a repository's: cleaned as an agent's are, and one line. */
export function webSkills(deps: {
  agent: (task: string) => Promise<SkillsHere>
  talk: (whose?: string) => Promise<SkillsHere>
  /** Whoever a thread's line goes to (`thread-skills.ts`); absent where this window holds no threads. */
  thread?: ((thread: string) => Promise<SkillsHere>) | undefined
  /**
   * The commands a line in that thread may be, carried out at the machine (`Threads.commandFrom`),
   * in the window's own words (`threadCommandsFor`); none where absent.
   */
  threadCommands?: (thread: string) => SkillsOut['commands']
  known: () => readonly string[]
}): WebSkills {
  const out = (here: SkillsHere, commands: SkillsOut['commands']): SkillsOut => {
    const known = deps.known()
    const line = (text: string) => {
      const clean = cleanText(text, known).text.replace(/\s+/g, ' ').trim()
      return clean.length > ABOUT_MOST ? `${clean.slice(0, ABOUT_MOST - 1).trimEnd()}…` : clean
    }
    const skills = here.skills.map((one) => ({
      word: one.word,
      name: line(one.name),
      about: line(one.about),
      from: one.whose,
      off: one.off,
    }))
    return { skills, commands, why: here.why }
  }
  const threadOut =
    (read: (thread: string) => Promise<SkillsHere>) =>
    async (key: string): Promise<SkillsOut> =>
      out(await read(key), deps.threadCommands?.(key) ?? [])
  return {
    // A message to an agent is never one of the window's commands.
    agent: async (task) => out(await deps.agent(task), []),
    // The page signs Tade's own in, and no other.
    talk: async (whose) => out(await deps.talk(whose), whose === undefined ? [SIGN_IN] : []),
    // A thread's line may be one of the thread's own commands, carried out at the machine.
    ...(deps.thread === undefined ? {} : { thread: threadOut(deps.thread) }),
  }
}

/** The one command the page carries out itself (`sign-in.js`); the rest only say where to go. */
const SIGN_IN = { word: 'login', about: 'Sign the orchestrator in' }
