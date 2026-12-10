import { appsKept, type Config, runProgram } from '@tade/core'
import { forgeAt } from '@tade/status'
import type { BoxedRepo } from '@tade/workbench/boxed'

// A boxed agent's commits, where the server's GitHub App pushes them (Tade
// Server design §8.3): **by the App's bot, with the person as co-author** and
// the task as a trailer, so what goes out is the App's and still says whose
// it is and what it was for.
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
  /** Why it is made as the person after all, where something could not be asked: said, never thrown. */
  warning: string | null
}

/**
 * The checkout a box is made with, as the App's where the App pushes: its
 * bot as the author, and `Co-authored-by:` the person whose name and address
 * the project's repository gives, then `Tade-Task:`. Unchanged otherwise.
 */
export async function asTheApp(
  repo: BoxedRepo,
  task: string,
  how: {
    config: Pick<Config, 'extensions'>
    env: Readonly<Record<string, string | undefined>>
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
    const trailers = [
      ...(repo.author ? [`Co-authored-by: ${repo.author.name} <${repo.author.email}>`] : []),
      `Tade-Task: ${task}`,
    ].filter((one) => TRAILER.test(one))
    return { repo: { ...repo, author, trailers }, warning: null }
  } catch (err) {
    return {
      repo,
      warning: `${task}'s commits are made as you, not as the GitHub App: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}
