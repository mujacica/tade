import type { Config, GroupConfig, ProjectConfig } from './config.ts'

// Project groups: settings several projects share, written once.
//
// A project is in one group or none, and says which itself (`projects.<name>.group`),
// so it can never be in two. **Each setting is answered by the project where it
// says, then by its group, then by the machine**, leaf by leaf: a project with a
// budget of its own still takes the group's push mode, and a project saying only
// `checks.before` still takes the group's `checks.on_red`.
//
// **`answersFor` is the one place that is decided.** The machine's answer is laid
// under it by the resolver of each setting (`workspaceFor`, `pushFor`, `checksFor`,
// `accountFor`, …), and nothing else reads what a project said: `Config` types a
// project without the keys a group can answer, so a reader that skips the group
// does not compile. What a project itself wrote is `ownAnswers`, which is for
// drawing and writing settings and never for deciding what applies.
//
// A budget or a limit on agents is **each project's own default**, never a total
// the group shares: nothing here adds two projects up.

/** What a project or a group can answer: every group key but what is the group's own. */
export type Answers = Omit<GroupConfig, 'title' | 'company' | 'tade_reaches' | 'orchestrator'> &
  Pick<ProjectConfig, 'checks'>

/** As much of a config as says what a project's answers are. */
export type Grouped = Pick<Config, 'projects' | 'groups'>

/** What a project wrote itself, without its group: to draw and to write, never to decide by. */
export function ownAnswers(config: Pick<Config, 'projects'>, project: string): Answers {
  if (!Object.hasOwn(config.projects, project)) return {}
  const {
    root: _root,
    title: _title,
    brief: _brief,
    group: _group,
    links: _links,
    share: _share,
    allow: _allow,
    other_folders: _folders,
    builds: _builds,
    ...own
  } = config.projects[project] as ProjectConfig
  return own
}

/** The group a project is in, by name, or null. */
export function groupOf(config: Grouped, project: string | null): string | null {
  if (project === null || !Object.hasOwn(config.projects, project)) return null
  const name = config.projects[project]?.group
  return name !== undefined && Object.hasOwn(config.groups, name) ? name : null
}

/** What a group is called on screen: its title, or its name. */
export function groupTitle(config: Pick<Config, 'groups'>, group: string): string {
  return config.groups[group]?.title ?? group
}

/** The projects in a group, in the order they are written. */
export function membersOf(config: Grouped, group: string): string[] {
  return Object.keys(config.projects).filter((name) => groupOf(config, name) === group)
}

/**
 * What a project answers before the machine is asked: its own answers with its
 * group's under them, a key inside `checks`, `budget`, `prepare` or `accounts` at
 * a time. A list is one answer: a project's replaces the group's.
 */
export function answersFor(config: Grouped, project: string | null | undefined): Answers {
  if (project === null || project === undefined) return {}
  const own = ownAnswers(config, project)
  const group = groupOf(config, project)
  if (group === null) return own
  return laidOver(sharedBy(config, group), own) as Answers
}

/** What a group answers for its projects, without what is only its own: its name, and what makes it a company. */
export function sharedBy(config: Pick<Config, 'groups'>, group: string): Answers {
  const {
    title: _title,
    company: _company,
    tade_reaches: _reaches,
    orchestrator: _orchestrator,
    ...shared
  } = config.groups[group] ?? {}
  return shared
}

/** The company a project is in: its group, where the person marked that as one. Null for none. */
export function companyOf(config: Grouped, project: string | null): string | null {
  const group = groupOf(config, project)
  return group !== null && config.groups[group]?.company === true ? group : null
}

function laidOver(under: object, over: object): Record<string, unknown> {
  const out: Record<string, unknown> = { ...under }
  for (const [key, said] of Object.entries(over)) {
    if (said === undefined) continue
    const below = out[key]
    out[key] = isBlock(said) && isBlock(below) ? laidOver(below, said) : said
  }
  return out
}

function isBlock(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Every project as an extension is told of it: where it is, how it is checked, and whether Tade is named there. */
export function projectsTold(
  config: Grouped,
): Record<
  string,
  { root: string; test_command?: string } & Pick<
    ProjectConfig,
    'links' | 'allow' | 'no_attribution'
  >
> {
  return Object.fromEntries(
    Object.entries(config.projects).map(([name, { root, links, allow }]) => {
      const { test_command, no_attribution } = answersFor(config, name)
      // A company's project goes only where it links, so with none it links nobody.
      const linked = links ?? (companyOf(config, name) === null ? undefined : [])
      return [
        name,
        {
          root,
          ...(test_command === undefined ? {} : { test_command }),
          ...(linked === undefined ? {} : { links: linked }),
          ...(allow === undefined ? {} : { allow }),
          ...(no_attribution === undefined ? {} : { no_attribution }),
        },
      ]
    }),
  )
}

/** The value at a dotted key of what somebody answered, or undefined. */
export function answerAt(answers: object, key: string): unknown {
  let at: unknown = answers
  for (const part of key.split('.')) {
    if (!isBlock(at) || !Object.hasOwn(at, part)) return undefined
    at = (at as Record<string, unknown>)[part]
  }
  return at
}

/** Every dotted key somebody answered: `push`, `checks.before`, `accounts.durable`. */
export function answeredKeys(answers: object, at = ''): string[] {
  return Object.entries(answers).flatMap(([key, said]) =>
    said === undefined ? [] : isBlock(said) ? answeredKeys(said, `${at}${key}.`) : [`${at}${key}`],
  )
}

/**
 * Where a project's answer to `key` is written (`projects.app.sync`,
 * `groups.client.sync`), or null where neither says and the machine answers: what a
 * sentence names when it says which setting did something.
 */
export function answeredAt(config: Grouped, project: string, key: string): string | null {
  if (answerAt(ownAnswers(config, project), key) !== undefined) return `projects.${project}.${key}`
  const group = groupOf(config, project)
  if (group === null || answerAt(config.groups[group] ?? {}, key) === undefined) return null
  return `groups.${group}.${key}`
}

/**
 * The keys a project answers itself with exactly what its group answers: what it is
 * offered to clear, so the group's applies. Never cleared for anybody unasked.
 */
export function sameAsGroup(config: Grouped, project: string): string[] {
  const group = groupOf(config, project)
  if (group === null) return []
  const own = ownAnswers(config, project)
  const shared = sharedBy(config, group)
  return answeredKeys(shared).filter((key) => {
    const said = answerAt(own, key)
    return said !== undefined && JSON.stringify(said) === JSON.stringify(answerAt(shared, key))
  })
}
