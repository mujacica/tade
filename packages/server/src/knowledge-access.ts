import type { Rights } from '@tade/forges-core'
import { mayRead } from './grants.ts'
import type { People } from './home.ts'
import { activeUser, type Mode } from './people.ts'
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
