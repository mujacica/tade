import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { defineExtension, section } from '@earendil-works/pi-durable'
import { SKILL_MOST, type SkillFound } from '@tade/harnesses-core'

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

const headOf = (text: string) => /^---\n([\s\S]*?)\n---/.exec(text.replace(/\r\n/g, '\n'))?.[1]

/** The frontmatter of a `SKILL.md`, as far as this reads it; null for one without. */
export function skillOf(text: string, path: string, folder: string): Skill | null {
  const head = headOf(text)
  if (!head) return null
  const field = (key: string) => {
    const line = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(head)?.[1]?.trim() ?? ''
    // Written over several lines, as YAML folds them: said on one.
    if (/^[>|][+-]?$/.test(line)) {
      const under = new RegExp(`^${key}:.*\\n((?:[ \\t]+.*(?:\\n|$)|\\n)+)`, 'm').exec(head)?.[1]
      return (under ?? '').replace(/\s+/g, ' ').trim()
    }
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

/** How much of a `SKILL.md` is read to list it: its frontmatter, never its body. */
const HEAD_BYTES = 16 * 1024

/**
 * Every skill a person may invoke in a conversation: those of the projects it works in, those Tade
 * launched it with, and the account's own (`<its folder>/skills`). The first two are what its
 * prompt names, in the prompt's order. Read off this thread, a file's head at a time.
 */
export async function skillsToCall(where: {
  cwds: readonly string[]
  tade: readonly string[]
  account: string
  /** Told of a folder that is there and could not be read: the rest are found all the same. */
  trouble: (why: string) => void
}): Promise<SkillFound[]> {
  const project = where.cwds.map(async (cwd) => {
    const roots = [join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills')]
    const dirs = (await Promise.all(roots.map((root) => foldersIn(root, where.trouble)))).flat()
    return lookedAt(dirs, 'project', cwd)
  })
  const found = await Promise.all([
    ...project,
    lookedAt(where.tade, 'tade', null),
    foldersIn(where.account, where.trouble).then((dirs) => lookedAt(dirs, 'account', null)),
  ])
  // A folder may be the account's and a project's at once: its files are the account's, once.
  const mine = new Set((found.at(-1) ?? []).map((one) => one.path))
  return found.flat().filter((one) => one.from === 'account' || !mine.has(one.path))
}

const isMissing = (err: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')

async function foldersIn(root: string, trouble: (why: string) => void): Promise<string[]> {
  try {
    return (await readdir(root)).sort().map((name) => join(root, name))
  } catch (err) {
    // No skills there is the ordinary case.
    if (!isMissing(err)) trouble(`could not look for skills in ${root}: ${String(err)}`)
    return []
  }
}

/** The skills in these folders, each name once. */
async function lookedAt(
  dirs: readonly string[],
  from: SkillFound['from'],
  cwd: string | null,
): Promise<SkillFound[]> {
  const found = await Promise.all(dirs.map((dir) => lookAt(dir, from, cwd)))
  const names = new Set<string>()
  return found.filter(
    (one): one is SkillFound =>
      one !== null && !names.has(one.name) && names.add(one.name) !== null,
  )
}

async function lookAt(
  dir: string,
  from: SkillFound['from'],
  cwd: string | null,
): Promise<SkillFound | null> {
  const path = join(dir, 'SKILL.md')
  const folder = basename(dir)
  try {
    const file = await stat(path)
    if (!file.isFile()) return null
    const text = await headIn(path)
    const skill = skillOf(text, path, folder)
    if (skill === null) return null
    const off =
      file.size > SKILL_MOST
        ? 'its file is too long to send with a message'
        : /^user-invocable:\s*false\s*$/m.test(headOf(text) ?? '')
          ? 'its file says it is not to be called by name'
          : null
    return { name: skill.name, folder, about: skill.description, path, from, cwd, off }
  } catch (err) {
    if (isMissing(err)) return null
    return { name: folder, folder, about: '', path, from, cwd, off: 'its file could not be read' }
  }
}

async function headIn(path: string): Promise<string> {
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await file.close()
  }
}

// Every response reads the whole conversation again, and calls made in one run at the same time.
// Measured over a day: 1.05 calls a response, 136k tokens read again for each call.
export const PREAMBLE = [
  'You are a coding agent, working in the folder named under <cwd> on the task you are given.',
  'Read before you change anything. Make the change the task asks for and no other; keep to the style of the code around it.',
  'Use read, write and edit for files and bash for everything else: git, tests, searches (prefer rg).',
  'Make calls that do not need each other’s results together, in one response: the files to read, the searches, the checks. They run at the same time, and every further response reads this whole conversation again.',
  'When you have finished, say what you did in a few lines. When you need a decision from the person, ask and stop.',
  'Work you are asked to do in this folder may share it with other agents: never throw away changes you did not make.',
].join('\n')

/**
 * What the person's own Claude Code folder tells an agent, as Claude Code would have loaded it:
 * its CLAUDE.md, its skills, and the skills of the plugins it has on. Its settings, hooks and
 * MCP servers are Claude Code's own, which only carries the requests here.
 */
export interface FolderTold {
  guide: { file: string; text: string } | null
  skills: Skill[]
  /** What Claude Code remembers there about the project worked in, where it remembers anything. */
  memory?: { file: string; text: string }
}

/** As much of a memory's index as Claude Code itself loads: the rest is said to be there. */
export const MEMORY_LINES = 200
export const MEMORY_CHARS = 25_000

/**
 * The checkout a folder belongs to: itself, or the project's own where it is a worktree of it.
 * Claude Code files what it remembers under the project's checkout, and an agent in a worktree
 * looked under its own path would find nothing.
 */
export function checkoutOf(cwd: string): string {
  const link = join(cwd, '.git')
  // A `.git` that is a folder, or none: it is its own checkout.
  if (!statSync(link, { throwIfNoEntry: false })?.isFile()) return cwd
  const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(link, 'utf8'))?.[1]?.trim()
  const root =
    gitdir && /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(cwd, gitdir))?.[1]
  return root || cwd
}

/** Where Claude Code keeps what it remembers about the project at `cwd`, in the folder `dir`. */
export function memoryFile(dir: string, cwd: string): string {
  const checkout = checkoutOf(cwd)
  // Claude Code files it under the real path; one that is gone, under the path as it was given.
  const root = existsSync(checkout) ? realpathSync(checkout) : checkout
  return join(dir, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'), 'memory', 'MEMORY.md')
}

/** A memory's index, cut on a line where it is long, saying so. */
function indexOf(text: string): string {
  const lines = text.split('\n')
  const kept: string[] = []
  let chars = 0
  for (const line of lines.slice(0, MEMORY_LINES)) {
    chars += line.length + 1
    if (chars > MEMORY_CHARS) break
    kept.push(line)
  }
  const left = lines.length - kept.length
  return left === 0 ? text : [...kept, `(${left} more lines are in the file)`].join('\n')
}

/**
 * Read `dir`; what is there and could not be read is said through `trouble`. With `cwd`, what
 * Claude Code remembers there about that project too: this account's memory and nobody else's.
 */
export function folderTold(dir: string, trouble: (said: string) => void, cwd?: string): FolderTold {
  const read = (path: string): string | null => {
    try {
      return readFileSync(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        trouble(`could not read ${path}: ${(err as Error).message}`)
      return null
    }
  }
  const json = (path: string): Record<string, unknown> => {
    const text = read(path)
    if (text === null) return {}
    try {
      const value: unknown = JSON.parse(text)
      return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
    } catch (err) {
      trouble(`could not read ${path}: ${(err as Error).message}`)
      return {}
    }
  }
  const path = join(dir, 'CLAUDE.md')
  const text = read(path)?.trim()
  const on = json(join(dir, 'settings.json')).enabledPlugins as Record<string, unknown> | undefined
  const installed = json(join(dir, 'plugins', 'installed_plugins.json')).plugins as
    | Record<string, unknown>
    | undefined
  const plugins = Object.entries(installed ?? {}).flatMap(([name, copies]) =>
    on?.[name] === true && Array.isArray(copies)
      ? copies.flatMap(({ scope, installPath }: Record<string, unknown>) =>
          scope === 'user' && typeof installPath === 'string' ? [join(installPath, 'skills')] : [],
        )
      : [],
  )
  const file = cwd === undefined ? null : memoryFile(dir, cwd)
  const memory = file === null ? undefined : read(file)?.trim()
  return {
    guide: text ? { file: path, text } : null,
    skills: skillsIn([join(dir, 'skills'), ...plugins]),
    ...(file !== null && memory ? { memory: { file, text: indexOf(memory) } } : {}),
  }
}

export interface PromptParts {
  cwd: string
  /** The guide in the person's own folder, before the project's, which has the last word. */
  own?: { file: string; text: string } | null
  guide: { file: string; text: string } | null
  /** What the person's own Claude Code remembers about this project (`FolderTold.memory`). */
  memory?: { file: string; text: string }
  /** The project's own variables, by name (`projectEnvTold`). */
  variables?: string
  skills: readonly Skill[]
}

/** What the agent is told, gathered once at the lane's start so every request says the same. */
export function promptParts(
  cwd: string,
  extraSkills: readonly string[],
  told: FolderTold | null = null,
): PromptParts {
  const skills = skillsIn(
    [join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills')],
    extraSkills,
  )
  return withFolder({ cwd, guide: guideIn(cwd), skills }, told)
}

/** `parts`, and what the person's own folder tells beside them. */
export function withFolder(parts: PromptParts, told: FolderTold | null): PromptParts {
  if (!told) return parts
  return {
    ...parts,
    own: told.guide,
    ...(told.memory ? { memory: told.memory } : {}),
    skills: withSkills(parts.skills, told),
  }
}

/** `skills`, then the person's own of any other name. */
export function withSkills(skills: readonly Skill[], told: FolderTold | null): Skill[] {
  const more = (told?.skills ?? []).filter((one) => !skills.some((had) => had.name === one.name))
  return [...skills, ...more]
}

/** The person's own guide, as a request says it. */
export function ownGuideText(told: Pick<FolderTold, 'guide'> | null): string | undefined {
  return told?.guide ? `From ${told.guide.file}:\n\n${told.guide.text}` : undefined
}

/**
 * What is remembered about the project, as a request says it: an index whose files the agent
 * opens itself. Without it an agent worked out again a macOS build fault that was written down
 * there with its fix.
 */
export function memoryText(memory: PromptParts['memory']): string | undefined {
  if (!memory) return undefined
  return [
    `From ${memory.file}: what was written down about this project in earlier conversations. Each line points at a file beside it. Read the ones your work touches before you work the same thing out again. It may be out of date, so check what it names; and where it differs from what you are told about this task — where you work, your branch, when you commit — what you are told about this task stands.`,
    memory.text,
  ].join('\n\n')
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
      section('user_guide', () => ownGuideText({ guide: parts.own ?? null })),
      section('project_guide', () =>
        parts.guide ? `From ${parts.guide.file}:\n\n${parts.guide.text}` : undefined,
      ),
      section('project_memory', () => memoryText(parts.memory)),
      section('project_variables', () => parts.variables),
      section('skills', () => skillsText(parts.skills)),
    ],
  })
}
