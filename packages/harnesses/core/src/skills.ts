import { readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

// A skill a person invokes by name: `/add-thing the export button`, typed to an agent or to the
// orchestrator.
//
// No harness here runs one itself. Pi Durable hands a message to its model as words, and Claude
// Code only carries the requests, with its slash commands off. A model may notice a skill's name
// among those it was told of, or may not. So Tade sends the skill with the words: `withSkill` puts
// the whole of its file under them, and `withoutSkill` takes it off again wherever a person reads
// what they said. The name is looked up at the machine as the message is said, never taken from a
// page, and only among the skills that conversation has.

/** A skill as a harness found it on the disk. */
export interface SkillFound {
  /** As its own file names it. Somebody else's words: shown as text, never typed for anybody. */
  name: string
  /** The folder it is in, which names it where its own name cannot be typed. */
  folder: string
  /** What it does, in its own words. */
  about: string
  /** Its `SKILL.md`. */
  path: string
  /** Whose it is: the project's, the account's the conversation runs as, or handed over by Tade. */
  from: 'project' | 'account' | 'tade'
  /** For a project's, which of the folders asked about it was found in. */
  cwd: string | null
  /** Why it cannot be invoked, or null. */
  off: string | null
}

/** One a person can type: `word` after a slash, and whose it is in words. */
export interface Invocable extends SkillFound {
  /** Empty for one whose name cannot be typed, which is always `off`. */
  word: string
  whose: string
}

/** The skills of one conversation, or why there are none to offer. */
export interface SkillsHere {
  skills: Invocable[]
  why: string | null
}

/** A skill as it goes with a message. */
export interface SkillSaid {
  name: string
  path: string
  text: string
}

/** The longest file that goes with a message. */
export const SKILL_MOST = 256 * 1024

const WORD = /^[A-Za-z0-9][\w.-]{0,63}$/

/**
 * What each is typed as. The first of a name has it plain and any other has whose it is in front
 * (`harbor:deploy`), so one word is never two skills. `taken` are words that mean something else.
 */
export function invocable(
  found: readonly SkillFound[],
  whose: (one: SkillFound) => { key: string; said: string },
  taken: Iterable<string> = [],
): Invocable[] {
  const used = new Set([...taken].map((one) => one.toLowerCase()))
  return found.map((one) => {
    const { key, said } = whose(one)
    const plain = [one.name, one.folder].find((name) => WORD.test(name))
    if (plain === undefined) {
      const off = one.off ?? 'its name cannot be typed after a slash'
      return { ...one, word: '', whose: said, off }
    }
    const word = [plain, `${key}:${plain}`].find((name) => !used.has(name.toLowerCase()))
    if (word === undefined) {
      return { ...one, word: '', whose: said, off: one.off ?? 'another skill here has its name' }
    }
    used.add(word.toLowerCase())
    return { ...one, word, whose: said }
  })
}

/** The word a message calls by, or null: `/word`, first in it. A path has a second slash. */
export function calledIn(said: string): string | null {
  return /^\s*\/([^\s/]+)(?=\s|$)/.exec(said)?.[1] ?? null
}

/** The skill a message calls, or null: a word that is no skill's is only words. */
export function skillCalled(skills: readonly Invocable[], said: string): Invocable | null {
  const word = calledIn(said)?.toLowerCase()
  if (word === undefined) return null
  return skills.find((one) => one.word.toLowerCase() === word) ?? null
}

/** Whose a skill is: the word that tells it apart from another of its name, and how it is said. */
export function skillOwner(
  one: SkillFound,
  projectAt: (cwd: string) => string,
  account: string | null,
): { key: string; said: string } {
  if (one.from === 'tade') return { key: 'tade', said: 'Tade' }
  if (one.from === 'account')
    return { key: 'account', said: account === null ? 'your account' : `account ${account}` }
  const project = projectAt(one.cwd ?? '')
  return { key: project, said: project }
}

/** The whole of a skill's file but its frontmatter. Throws where it cannot go with a message. */
export async function readSkill(one: Pick<SkillFound, 'name' | 'path'>): Promise<SkillSaid> {
  const file = await stat(one.path)
  if (!file.isFile()) throw new Error('its file could not be read')
  if (file.size > SKILL_MOST) throw new Error('its file is too long')
  const text = await readFile(one.path, 'utf8')
  return {
    name: one.name,
    path: one.path,
    text: text.replace(/^---\r?\n[\s\S]*?\r?\n---[^\S\n]*(?:\r?\n|$)/, '').trim(),
  }
}

const INVOKED = 'The person invoked this skill by the name above.'
const inTag = (text: string) => text.replace(/["<>\r\n]/g, ' ')

/**
 * Words as the model is sent them: with the skill they call under them, where they call one. Every
 * message goes through here, because `withoutSkill` hides what is under `INVOKED` from a person:
 * words that hold that sentence themselves, a comment from outside among them, have it broken, so
 * nothing but a skill Tade read is ever hidden.
 */
export function withSkill(said: string, skill?: SkillSaid): string {
  const words = said.replaceAll(INVOKED, INVOKED.replace(' by the ', ' by  the '))
  if (skill === undefined) return words
  return [
    words,
    '',
    `<skill name="${inTag(skill.name)}" location="${inTag(skill.path)}">`,
    `${INVOKED} Follow it now, for what they ask. Paths in it are relative to ${dirname(skill.path)}.`,
    '',
    skill.text,
    '</skill>',
  ].join('\n')
}

const CARRIED = new RegExp(
  `\\n\\n<skill name="[^"\\n]*" location="[^"\\n]*">\\n${INVOKED}[\\s\\S]*\\n</skill>(?=\\n\\n\\[picture: |\\s*$)`,
)

/** What was said, without the skill `withSkill` put under it. */
export function withoutSkill(text: string): string {
  return text.includes(INVOKED) ? text.replace(CARRIED, '') : text
}
