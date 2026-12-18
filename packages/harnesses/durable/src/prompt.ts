import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineExtension, section } from '@earendil-works/pi-durable'

// What a durable agent is told before anything else.
//
// Pi Durable brings no prompt of its own, and pi-claude-code turns off Claude Code's — its
// CLAUDE.md, its skills, its own instructions — because Claude Code only carries the requests.
// So without this an agent on Opus here knows less about the project than the same model in a
// Claude Code lane, and the trial would be measuring that rather than the harness. It is given
// what Claude Code would have loaded: the project's guide, and the project's skills by name.

/** The project's own guide, as the agent's harness would read it: `AGENTS.md`, else `CLAUDE.md`. */
export function guideIn(cwd: string): { file: string; text: string } | null {
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    const path = join(cwd, file)
    if (!existsSync(path)) continue
    try {
      return { file, text: readFileSync(path, 'utf8').trim() }
    } catch {
      // A guide that cannot be read is left out, never a failed start.
    }
  }
  return null
}

/** A skill as its `SKILL.md` names it: its frontmatter's name and description. */
export interface Skill {
  name: string
  description: string
  path: string
}

/** The frontmatter of a `SKILL.md`, as far as this reads it; null for one without. */
export function skillOf(text: string, path: string, folder: string): Skill | null {
  const head = /^---\n([\s\S]*?)\n---/.exec(text)?.[1]
  if (!head) return null
  const field = (key: string) => {
    const line = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(head)?.[1]?.trim() ?? ''
    return line.replace(/^["']|["']$/g, '')
  }
  const description = field('description')
  if (!description) return null
  return { name: field('name') || folder, description, path }
}

/** Every skill in these folders of skill folders, and in these skill folders themselves. */
export function skillsIn(roots: readonly string[], folders: readonly string[] = []): Skill[] {
  const found: Skill[] = []
  const look = (dir: string, folder: string) => {
    const path = join(dir, 'SKILL.md')
    try {
      const skill = skillOf(readFileSync(path, 'utf8'), path, folder)
      if (skill && !found.some((one) => one.name === skill.name)) found.push(skill)
    } catch {
      // Not a skill.
    }
  }
  for (const root of roots) {
    let names: string[] = []
    try {
      names = readdirSync(root).sort()
    } catch {
      continue
    }
    for (const name of names) look(join(root, name), name)
  }
  for (const dir of folders) look(dir, dir.split('/').filter(Boolean).at(-1) ?? dir)
  return found
}

export const PREAMBLE = [
  'You are a coding agent, working in the folder named under <cwd> on the task you are given.',
  'Read before you change anything. Make the change the task asks for and no other; keep to the style of the code around it.',
  'Use read, write and edit for files and bash for everything else: git, tests, searches (prefer rg).',
  'When you have finished, say what you did in a few lines. When you need a decision from the person, ask and stop.',
  'Work you are asked to do in this folder may share it with other agents: never throw away changes you did not make.',
].join('\n')

export interface PromptParts {
  cwd: string
  guide: { file: string; text: string } | null
  skills: readonly Skill[]
}

/** What the agent is told, gathered once at the lane's start so every request says the same. */
export function promptParts(cwd: string, extraSkills: readonly string[]): PromptParts {
  return {
    cwd,
    guide: guideIn(cwd),
    skills: skillsIn([join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills')], extraSkills),
  }
}

export function skillsText(skills: readonly Skill[]): string | undefined {
  if (skills.length === 0) return undefined
  return [
    'Each skill is a recipe for one kind of change. Read the file before doing what it covers.',
    ...skills.map((one) => `- ${one.name}: ${one.description} (${one.path})`),
  ].join('\n')
}

/** The sections, in order: who it is, where it works, the project's guide, its skills. */
export function promptExtension(parts: PromptParts) {
  return defineExtension({
    name: 'tade-prompt',
    sections: [
      section('preamble', () => PREAMBLE, { tag: false }),
      section('cwd', () => parts.cwd),
      section('project_guide', () =>
        parts.guide ? `From ${parts.guide.file}:\n\n${parts.guide.text}` : undefined,
      ),
      section('skills', () => skillsText(parts.skills)),
    ],
  })
}
