import { appsKept, type Config, noAttributionFor, runProgram } from '@tade/core'
import { taskOnDesk } from '@tade/server/desk-tasks'
import type { StartRepo } from '@tade/server/start-gate'
import { forgeAt } from '@tade/status'
import type { BoxedRepo } from '@tade/workbench/boxed'

// A boxed agent's commits, where the server's GitHub App pushes them (Tade
// Server design §8.3): **by the App's bot, with the person as co-author** and
// the task as a trailer, so what goes out is the App's and still says whose
// it is and what it was for — and, where the server has a public origin, the
// task's page on its desk as `Tade-Session:`, where its conversation is read.
//
// Asked once, when the box is made, of the project's own repository on this
// machine — never of the box. Where the project is not on GitHub, no App is
// connected, somebody is signed in here (who pushes as themselves, as always),
// or the App may not change code in the repository, the checkout is made as
// before: by the person, and nothing is added.

/** What a forge is handed to run `git` and `gh` with: never throws, like every exec here. */
async function exec(
  command: string,
  args: readonly string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const ran = await runProgram(command, args, {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    timeoutMs: options.timeoutMs ?? 30_000,
  })
  return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
}

/** One trailer as the node's protocol accepts it: a token, `: `, one line. */
const TRAILER = /^[A-Za-z][A-Za-z0-9-]{0,40}: [^\n\r\0]{1,300}$/

export interface AsTheApp {
  repo: BoxedRepo
  /**
   * Why it is made as the person after all, where something could not be
   * asked, or why it names no co-author: said, never thrown.
   */
  warning: string | null
}

/** Who asked for a box's work: their entry in `people.yaml`, and whether they are its owner. */
export interface Asker {
  name?: string
  email?: string
  owner: boolean
}

/**
 * Whom the App's commits name as co-author: the person who asked, by the
 * name and address `people.yaml` keeps for them — never the checkout's git
 * identity, which is whoever set up the server's machine, not whoever asked.
 * Only the owner falls back to it, where people.yaml keeps no address for
 * them (a personal server's one user, as `OWNER` writes it, has none): the
 * machine is theirs. Anybody else without one is named by nobody, which the
 * caller says, rather than by somebody else.
 */
export function coAuthor(
  asker: Asker,
  checkout: BoxedRepo['author'],
): { name: string; email: string } | null {
  if (asker.email) return { name: asker.name ?? asker.email, email: asker.email }
  return asker.owner ? (checkout ?? null) : null
}

/**
 * The checkout a box is made with, as the App's where the App pushes: its
 * bot as the author, and `Co-authored-by:` the person who asked (`coAuthor`),
 * `Tade-Session:` the task's page on the desk (`taskOnDesk`) where `origin` is
 * an `https://` one anybody else could open, then `Tade-Task:`, always the
 * last. Unchanged otherwise.
 */
export async function asTheApp(
  repo: BoxedRepo,
  task: string,
  how: {
    config: Pick<Config, 'extensions'> & Parameters<typeof noAttributionFor>[0]
    env: Readonly<Record<string, string | undefined>>
    /** Who asked for the work, as `people.yaml` keeps them: its co-author. */
    asker: Asker
    /** Where the server's desk is reached (`LinkServer.originNow`); null where it listens for nobody. */
    origin?: string | null
    fetch?: typeof fetch
    exec?: typeof exec
  },
): Promise<AsTheApp> {
  // An address, not a folder here: there is no checkout to read a remote out of.
  if (/^[a-z]+:\/\//.test(repo.from)) return { repo, warning: null }
  const apps = appsKept(how.config.extensions, how.env)
  if (apps.length === 0) return { repo, warning: null }
  const place = await forgeAt(repo.from, {
    exec: how.exec ?? exec,
    ...(how.fetch ? { fetch: how.fetch } : {}),
    env: how.env,
    apps,
  })
  if ('problem' in place || !place.forge.capabilities.apps) return { repo, warning: null }
  try {
    const push = await place.forge.appPush(place.repo)
    if (push === null) return { repo, warning: null }
    const author = await place.forge.appAuthor()
    const by = coAuthor(how.asker, repo.author)
    // With no attribution the App and who asked are all a commit says.
    const plain = noAttributionFor(how.config, task.split('/')[0] ?? '')
    const trailers = [
      ...(by ? [`Co-authored-by: ${by.name} <${by.email}>`] : []),
      // A loopback origin is a link nobody who reads the commit can open, so none is written.
      ...(!plain && how.origin?.startsWith('https://')
        ? [`Tade-Session: ${taskOnDesk(how.origin, task)}`]
        : []),
      // Last, as every commit in Tade ends: git reads only the last paragraph's trailers.
      ...(plain ? [] : [`Tade-Task: ${task}`]),
    ].filter((one) => TRAILER.test(one))
    return {
      repo: { ...repo, author, trailers },
      warning: by
        ? null
        : `${task}'s commits name no co-author: people.yaml keeps no address for whoever asked`,
    }
  } catch (err) {
    return {
      repo,
      warning: `${task}'s commits are made as you, not as the GitHub App: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

/**
 * The repository a box's task works in, as its forge names it, and how to ask
 * what somebody may do there — as the server's GitHub App where one is kept,
 * which is how a Tade Server asks whether its user may write there at the
 * moment a change starts (`@tade/server`'s `start-gate.ts`). Null for a
 * repository on no forge (a folder with no remote); a problem, in words, for
 * one whose forge could not be placed, which refuses the start.
 */
export async function rightsAt(
  repo: BoxedRepo,
  how: {
    config: Pick<Config, 'extensions'>
    env: Readonly<Record<string, string | undefined>>
    fetch?: typeof fetch
    exec?: typeof exec
  },
): Promise<StartRepo> {
  if (/^[a-z]+:\/\//.test(repo.from))
    return { problem: `${repo.from} is an address, not a checkout whose remote names its forge` }
  const place = await forgeAt(repo.from, {
    exec: how.exec ?? exec,
    ...(how.fetch ? { fetch: how.fetch } : {}),
    env: how.env,
    apps: appsKept(how.config.extensions, how.env),
  })
  if ('problem' in place) {
    // No remote at all is a repository on no forge: nothing there to ask about.
    return /no remote|has no remote/i.test(place.problem) ? null : { problem: place.problem }
  }
  return { name: place.repo, rights: (login) => place.forge.rights(place.repo, login) }
}
