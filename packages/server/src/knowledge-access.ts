import type { Rights } from '@tade/forges-core'
import { mayRead } from './grants.ts'
import type { People, Role } from './home.ts'
import { activeIn, activeUser, type Mode } from './people.ts'
import { githubLogins } from './start-gate.ts'

// What one user of a team's server may read of its knowledge (design §13.1:
// "a user sees knowledge only of repositories and documents they can read …
// answers cite only what the asker may see", §14.3 #6). The answers' gather
// is handed the answer as a predicate (`Readable`), so nothing they may not
// read is ever an excerpt, a citation or an edge.
//
// - **A repository** (`owner/name`) is theirs to read where their linked
//   GitHub account may read it — the forge's word, asked as the App — and,
//   where one of the server's projects is checked out from it, where they
//   may read at least one such project (`grants.ts`). No linked account is no
//   repository; a forge that could not say is not a yes.
// - **A project's notes**, and its tasks', where they may read the project.
// - **Documents** (Notion) come through one internal connection shared with
//   the whole team, and are everybody's on the server.
//   A repository's own docs (README, `docs/`, ADRs) are the repository's,
//   read as it is (`gather`'s `mayReadHit`).
//
// Personal mode and the owner read everything: the owner holds the App that
// made every mirror, and a personal server has nobody else.

/** What the asker may read: the answers' `Readable`, said again so the server needs no answers package. */
export interface Readable {
  repo(repo: string): boolean
  project(project: string): boolean
  documents?(system: string): boolean
}

/** A repository the index holds, and the server's projects checked out from it. */
export interface RepoFacts {
  repo: string
  projects: readonly string[]
}

const READS = new Set(['read', 'write', 'admin'])

/** What `user` may read now; null for everything. Asks the forge once per repository and login. */
export async function readableFor(opts: {
  people: People
  mode: Mode
  owner: string
  user: string
  repos: readonly RepoFacts[]
  rights(repo: string, login: string): Promise<Rights>
}): Promise<Readable | null> {
  const { people, mode, user } = opts
  if (mode !== 'team' || user === opts.owner) return null
  if (activeUser(people, mode, user) === null)
    return { repo: () => false, project: () => false, documents: () => false }
  const logins = githubLogins(people, user)
  const repos = new Set<string>()
  for (const one of opts.repos) {
    if (one.projects.length > 0 && !one.projects.some((p) => mayRead(people, mode, user, p)))
      continue
    for (const login of logins) {
      const rights = await opts.rights(one.repo, login)
      if (rights.kind === 'known' && READS.has(rights.can)) {
        repos.add(one.repo.toLowerCase())
        break
      }
    }
  }
  return {
    repo: (repo) => repos.has(repo.toLowerCase()),
    project: (project) => mayRead(people, mode, user, project),
    documents: () => true,
  }
}

/** One person's row of Records' "Who may read what": `readableFor`'s rule, said without asking the forge. */
export interface WhoReads {
  id: string
  name: string | null
  role: Role
  /** Why they read everything, where they do (personal mode, the owner); null otherwise. */
  all: string | null
  /** The server's projects whose notes and tasks they may read: every one where `all`. */
  projects: string[]
  /** The projects they may not read: restricted, and they are not named on them. */
  not: string[]
  /** The GitHub accounts whose rights decide which repositories they read; none is no repository. */
  github: string[]
  /** Whether the team's documents (Notion) are theirs to read. */
  documents: boolean
}

/**
 * Who may read what of the server's knowledge, for everybody using it now
 * (Records, the Server spike's §3.4): the same rule as `readableFor`, but a
 * repository is said as whose GitHub rights decide it rather than asked of the
 * forge, so the page costs no request. Somebody taken off reads nothing, and
 * is not listed. Pure.
 */
export function whoReadsWhat(opts: {
  people: People
  mode: Mode
  owner: string
  projects: readonly string[]
}): WhoReads[] {
  const { people, mode } = opts
  const projects = [...new Set(opts.projects)].sort()
  return activeIn(people, mode).map((person) => {
    const base = { id: person.id, name: person.name ?? null, role: person.role }
    if (mode !== 'team' || person.id === opts.owner)
      return {
        ...base,
        all:
          mode !== 'team'
            ? 'the server is personal, and its one user reads everything'
            : 'the owner reads everything: theirs is the App that made every mirror',
        projects,
        not: [],
        github: githubLogins(people, person.id),
        documents: true,
      }
    const reads = projects.filter((project) => mayRead(people, mode, person.id, project))
    return {
      ...base,
      all: null,
      projects: reads,
      not: projects.filter((project) => !reads.includes(project)),
      github: githubLogins(people, person.id),
      documents: true,
    }
  })
}

/**
 * A forge's answers kept for `ms` (ten minutes unless said), so an answer
 * costs no request per repository per question. `cannot tell` is never kept:
 * the next question asks again.
 */
export function rightsKept(
  rights: (repo: string, login: string) => Promise<Rights>,
  ms = 10 * 60_000,
  clock: () => number = Date.now,
): (repo: string, login: string) => Promise<Rights> {
  const kept = new Map<string, { at: number; rights: Rights }>()
  return async (repo, login) => {
    const key = `${repo.toLowerCase()}:${login.toLowerCase()}`
    const now = clock()
    const had = kept.get(key)
    if (had && now - had.at < ms) return had.rights
    const asked = await rights(repo, login)
    if (asked.kind === 'known') {
      if (kept.size >= 4_096) kept.clear()
      kept.set(key, { at: now, rights: asked })
    }
    return asked
  }
}
