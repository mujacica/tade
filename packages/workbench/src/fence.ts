import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { type Config, expandHome } from '@tade/core'
import { fenceSaid, searchFenceFor } from '@tade/core/search-fence'
import { WORKER_ENV } from '@tade/harnesses-core'

// Each agent's search fence (`@tade/core`'s `search-fence.ts` has the why), as
// the environment its harness is started with: worked out here because only
// Tade knows the projects, and handed over rather than sniffed by the harness.

/**
 * A folder as `pwd -P` will say it, which is what the fence is compared with
 * in the shell: `/tmp` is `/private/tmp` on a Mac. A folder that is not there
 * is fenced as written — nothing can search it until it is.
 */
async function real(path: string): Promise<string> {
  return realpath(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return resolve(path)
    throw err
  })
}

/** The environment that declares a task's agent's fence: `WORKER_ENV.fence`. */
export async function fenceEnv(
  config: Pick<Config, 'projects'>,
  task: string,
  cwd: string,
  home = homedir(),
): Promise<Record<string, string>> {
  const projects: Record<string, string> = {}
  for (const [name, one] of Object.entries(config.projects)) {
    projects[name] = await real(expandHome(one.root))
  }
  const project = task.includes('/') ? (task.split('/')[0] ?? null) : null
  const realHome = await real(home)
  const entries = searchFenceFor({
    home: realHome,
    projects,
    project: project && projects[project] !== undefined ? project : null,
    own: [await real(cwd)],
  })
  return { [WORKER_ENV.fence]: fenceSaid(entries) }
}
