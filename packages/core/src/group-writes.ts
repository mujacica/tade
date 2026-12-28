import {
  answerAt,
  answeredKeys,
  answersFor,
  companyOf,
  type Grouped,
  groupOf,
  groupTitle,
  membersOf,
  sameAsGroup,
} from './groups.ts'
import { settingReach } from './reach.ts'
import { applySetting } from './settings-values.ts'

// What a change to a project group writes, and what the orchestrator may not do by one:
// making a group, putting projects in it, removing it. Apart from `groups.ts`, which the
// config's own readers start from and so may reach nothing that reads the config.

/** One key to write, or to take away where the value is undefined. */
export interface GroupWrite {
  path: string
  value: string | undefined
}

/**
 * The row a group is made by: an act and not a key of the file, so its path is a word
 * nobody says. The others are `groups.<name>` (removed, where it is written empty),
 * `groups.<name>.projects.<project>` (in it or not) and `projects.<name>.same_as_group`.
 */
export const NEW_GROUP = 'new_group'
const GROUP = /^groups\.([a-z0-9][a-z0-9-]*)$/
const MEMBER = /^groups\.([a-z0-9][a-z0-9-]*)\.projects\.([a-z0-9][a-z0-9-]*)$/
const JOINED = /^projects\.([a-z0-9][a-z0-9-]*)\.group$/
const SAME = /^projects\.([a-z0-9][a-z0-9-]*)\.same_as_group$/

/** A group's name out of what somebody called it: `Client A` is `client-a`. */
export function groupNameFrom(said: string): string {
  return said
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * The keys a change to which projects share what writes, or null where `path` is an
 * ordinary setting: a group made, a project in or out of one, a group removed, and the
 * answers a project shares with its group cleared. Throws what cannot be done, in words.
 * Removing a group takes every project out first and touches nothing else of theirs.
 */
export function groupWrites(config: Grouped, path: string, value: string): GroupWrite[] | null {
  const said = value.trim()
  if (path === NEW_GROUP) {
    const name = groupNameFrom(said)
    if (name === '') throw new Error('A group needs a name with a letter or a digit in it.')
    if (Object.hasOwn(config.groups, name)) throw new Error(`There is a group called ${name}.`)
    return [{ path: `groups.${name}.title`, value: said }]
  }
  const joined = JOINED.exec(path)?.[1]
  if (joined !== undefined) return moved(config, joined, said === '' ? null : said)
  const [, group, member] = MEMBER.exec(path) ?? []
  if (group !== undefined && member !== undefined) {
    if (/^(?:true|yes|y|on)$/i.test(said)) return moved(config, member, group)
    return groupOf(config, member) === group ? moved(config, member, null) : []
  }
  const removed = GROUP.exec(path)?.[1]
  if (removed !== undefined) {
    if (!Object.hasOwn(config.groups, removed))
      throw new Error(`There is no group called ${removed}.`)
    if (said !== '') throw new Error('Written empty, this removes the group; it holds no value.')
    if (config.groups[removed]?.company === true)
      throw new Error(
        `${groupTitle(config, removed)} is a company: take that away first, with \`tade companies clear ${removed}\`.`,
      )
    return [
      ...membersOf(config, removed).flatMap((project) => moved(config, project, null)),
      { path: `groups.${removed}`, value: undefined },
    ]
  }
  const same = SAME.exec(path)?.[1]
  if (same === undefined) return null
  if (said !== '') throw new Error('Written empty, this clears those answers; it holds no value.')
  return sameAsGroup(config, same).map((key) => ({
    path: `projects.${same}.${key}`,
    value: undefined,
  }))
}

/** A project's `group` written: into one there is, or out of the one it is in. */
function moved(config: Grouped, project: string, group: string | null): GroupWrite[] {
  if (!Object.hasOwn(config.projects, project))
    throw new Error(`There is no project called ${project}.`)
  if (group !== null && !Object.hasOwn(config.groups, group))
    throw new Error(`There is no group called ${group}.`)
  if (groupOf(config, project) === group) return []
  return [{ path: `projects.${project}.group`, value: group ?? undefined }]
}

/** The config with `writes` made to it, for asking what they change: nothing is written. */
export function withWrites<T extends Grouped>(config: T, writes: readonly GroupWrite[]): T {
  const after = {
    ...config,
    projects: structuredClone(config.projects),
    groups: structuredClone(config.groups),
  }
  for (const one of writes) applySetting(after, one.path, one.value)
  return after
}

/** The projects these writes may change an answer of. */
export function projectsMoved(writes: readonly GroupWrite[]): string[] {
  return [...new Set(writes.flatMap((one) => /^projects\.([^.]+)\./.exec(one.path)?.[1] ?? []))]
}

/**
 * A key these writes would change, or take out of the file, that no words reach
 * (`settingReach`), or null. **A group is not a way round one**: a project put into a
 * group whose worktree setup is a command would run it, so moving it is the person's,
 * exactly as writing the command is. Nor is it a way into a company or out of one, which
 * is where a project's code may be sent.
 */
export function neverMoved(config: Grouped, writes: readonly GroupWrite[]): string | null {
  const never = (path: string) => settingReach(path).reach === 'never'
  for (const { path } of writes) {
    if (never(path)) return path
    const group = GROUP.exec(path)?.[1]
    const held = answeredKeys(config.groups[group ?? ''] ?? {}).map((key) => `${path}.${key}`)
    const found = held.find(never)
    if (found !== undefined) return found
  }
  const after = withWrites(config, writes)
  for (const project of projectsMoved(writes)) {
    if (companyOf(config, project) !== companyOf(after, project)) return `projects.${project}.links`
    const [was, now] = [answersFor(config, project), answersFor(after, project)]
    for (const key of new Set([...answeredKeys(was), ...answeredKeys(now)]))
      if (
        never(`projects.${project}.${key}`) &&
        JSON.stringify(answerAt(was, key)) !== JSON.stringify(answerAt(now, key))
      )
        return `projects.${project}.${key}`
  }
  return null
}
