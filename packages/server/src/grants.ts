import { IDENTITY, type Level, type People, type Person, PROJECT, USER_ID } from './home.ts'
import { activeUser, type Mode, may } from './people.ts'

// Grants on a Tade Server (design §7.1 "members, within their projects and
// channels", §17 phase 6): who may see and start work in which project, and
// which projects work begun in a platform's channel may go in. Pure over
// `people.yaml`; written by `Team`, beside a `grant_changed` line.
//
// **A project nobody restricted is everybody's, by their role.** A team of
// three should not have to grant every project before anybody can work, so a
// project with no entry under `grants.projects` is read by every user and
// started in by every member, admin and the owner. Naming a project there
// restricts it: from then on it is the owner's, its admins' and the users the
// entry names alone, each no further than their role reaches — a viewer
// granted `start` still only reads, because a grant narrows a role and never
// widens it.
//
// **Personal mode has one user**, who reaches every project; grants kept from
// a team are kept and read again when it is a team's once more.
//
// **A channel with no entry may start work in any project its speaker may.**
// One with an entry starts work only in the projects it names, whoever speaks
// there — so a busy `#general` cannot start work in `payments` by accident.

/** How far `user` reaches into `project` now: null for not at all. */
export function levelIn(people: People, mode: Mode, user: string, project: string): Level | null {
  const person = activeUser(people, mode, user)
  if (person === null) return null
  const ceiling: Level = may(person.role, 'start') ? 'start' : 'read'
  if (mode === 'personal' || person.role === 'owner' || person.role === 'admin') return ceiling
  const restricted = people.grants?.projects?.[project]
  if (restricted === undefined) return ceiling
  const granted = restricted[user]
  if (granted === undefined) return null
  return granted === 'start' && ceiling === 'start' ? 'start' : 'read'
}

/** Whether `user` may see `project` now. */
export function mayRead(people: People, mode: Mode, user: string, project: string): boolean {
  return levelIn(people, mode, user, project) !== null
}

/**
 * Why `user` may not start work in `project` begun where it was (`channel`:
 * `<integration>:<place>`, or null for anywhere else), in words; null where
 * they may. Read at the moment a box is made, never from what a request says.
 */
export function startRefusal(
  people: People,
  mode: Mode,
  user: string,
  project: string,
  channel: string | null = null,
): string | null {
  const person = activeUser(people, mode, user)
  if (person === null) return `${user} does not use this server now, so nothing starts for them`
  const level = levelIn(people, mode, user, project)
  if (level === null) return `${user} has no grant on ${project}: an admin grants one`
  if (level === 'read')
    return may(person.role, 'start')
      ? `${user} may only read ${project}: an admin grants start`
      : `a ${person.role} only reads, so nothing starts for ${user}`
  if (mode === 'team' && channel !== null) {
    const allowed = people.grants?.channels?.[channel]
    if (allowed !== undefined && !allowed.includes(project))
      return `${channel} starts work in ${allowed.length ? allowed.join(', ') : 'no project'}, not in ${project}`
  }
  return null
}

/** The manager who may change grants, or why not: somebody using a team's server who may manage people. */
function manager(people: People, mode: Mode, by: string): Person {
  if (mode !== 'team')
    throw new Error('this server is personal, so its one user reaches every project already')
  const asker = activeUser(people, mode, by)
  if (!asker) throw new Error(`${by} does not use this server`)
  if (!may(asker.role, 'manage')) throw new Error(`a ${asker.role} may not change grants`)
  return asker
}

/**
 * A user's grant on a project set (`level`), or taken away (null). The
 * first grant on a project restricts it; taking the last away leaves it
 * restricted to nobody but its owner and admins, which `open` undoes.
 */
export function setGrant(
  people: People,
  mode: Mode,
  by: string,
  project: string,
  user: string,
  level: Level | null,
): { people: People; from: Level | null } {
  manager(people, mode, by)
  if (!PROJECT.test(project)) throw new Error(`${JSON.stringify(project)} is not a project's name`)
  if (!USER_ID.test(user)) throw new Error(`${JSON.stringify(user)} is not a user's id`)
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (target.role === 'owner' || target.role === 'admin')
    throw new Error(
      `${user} is ${target.role === 'owner' ? 'the owner' : 'an admin'}, and reaches every project already`,
    )
  const projects = { ...(people.grants?.projects ?? {}) }
  const entry = { ...(projects[project] ?? {}) }
  const from = entry[user] ?? null
  if (level === null) delete entry[user]
  else entry[user] = level
  projects[project] = entry
  return { people: { ...people, grants: { ...people.grants, projects } }, from }
}

/** A project made everybody's by their role again: its restriction and every grant on it gone. */
export function openProject(
  people: People,
  mode: Mode,
  by: string,
  project: string,
): { people: People; was: boolean } {
  manager(people, mode, by)
  const projects = { ...(people.grants?.projects ?? {}) }
  if (projects[project] === undefined) return { people, was: false }
  delete projects[project]
  return { people: { ...people, grants: { ...people.grants, projects } }, was: true }
}

/** The projects a channel may start work in set, or (null) any project its speaker may. */
export function setChannel(
  people: People,
  mode: Mode,
  by: string,
  channel: string,
  projects: readonly string[] | null,
): People {
  manager(people, mode, by)
  if (!IDENTITY.test(channel))
    throw new Error(`${JSON.stringify(channel)} is not <integration>:<its place>, as slack:C0123`)
  for (const one of projects ?? [])
    if (!PROJECT.test(one)) throw new Error(`${JSON.stringify(one)} is not a project's name`)
  const channels = { ...(people.grants?.channels ?? {}) }
  if (projects === null) delete channels[channel]
  else channels[channel] = [...new Set(projects)]
  return { ...people, grants: { ...people.grants, channels } }
}

/** Everything a user is named in under grants taken away: what erasing them leaves of the grants. */
export function withoutUser(people: People, user: string): People {
  if (!people.grants?.projects) return people
  const projects = Object.fromEntries(
    Object.entries(people.grants.projects).map(([project, entry]) => {
      const { [user]: _gone, ...rest } = entry
      return [project, rest]
    }),
  )
  return { ...people, grants: { ...people.grants, projects } }
}

/**
 * Why a device's verb may not run for `user` now, in words; null where it may
 * (design §7.1, §8.4: a verb is an act, never a read). Somebody taken off, or
 * whom the server's mode makes nobody, acts on nothing; a viewer only reads;
 * a verb about a task needs a start grant on its project. Read at the act from
 * `people.yaml` as it is then, never from anything the device says of itself.
 */
export function actRefusal(
  people: People,
  mode: Mode,
  user: string,
  task: string | null,
): string | null {
  const person = activeUser(people, mode, user)
  if (person === null)
    return `${user} does not use this server now, so nothing their devices ask for runs`
  if (!may(person.role, 'start'))
    return `a ${person.role} only reads, so this device acts on nothing`
  const project = task === null ? '' : (task.split('/')[0] ?? '')
  if (project !== '' && levelIn(people, mode, user, project) !== 'start')
    return `${user} may not start or steer work in ${project}: an admin grants start`
  return null
}

/**
 * Why `user` may not tell a task's agent something (a steer), in words; null
 * where they may: what `actRefusal` asks, and the task theirs — its file's
 * `for`, absent being the owner's (design §4.4: another member steers through
 * their own orchestrator, never into somebody else's agent).
 */
export function steerRefusal(
  people: People,
  mode: Mode,
  owner: string,
  user: string,
  task: { id: string; for?: string | undefined },
): string | null {
  const refused = actRefusal(people, mode, user, task.id)
  if (refused !== null) return refused
  if ((task.for ?? owner) !== user)
    return `${task.id} is ${task.for ?? owner}'s, so only they steer its agent: ask through your own Tade`
  return null
}
