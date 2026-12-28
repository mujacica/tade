import { fileURLToPath } from 'node:url'
import { type Config, expandHome, lastingNode } from '@tade/core'
import { sharedBuildsFor } from '@tade/core/shared-builds'
import { WORKER_ENV } from '@tade/harnesses-core'

// A project's shared build folder (`@tade/core`'s `shared-builds.ts` has the
// why), as the environment its agents are started with: the variables each
// declared tool reads (`CARGO_TARGET_DIR`), and the tools for its harness's
// shell (`WORKER_ENV.builds`). Read when an agent starts, so an agent already
// working keeps the folder it was handed.

/** The program a locked build runs through. */
export const BUILD_LOCK_PATH = fileURLToPath(new URL('./build-lock.ts', import.meta.url))

/** The environment that hands a task's agent its project's shared build folder; nothing where there is none. */
export function buildsEnv(
  config: Pick<Config, 'projects'>,
  home: string,
  task: string,
): Record<string, string> {
  const project = task.includes('/') ? (task.split('/')[0] ?? '') : ''
  const shared = config.projects[project]?.builds?.shared
  if (!shared) return {}
  const { env, handed } = sharedBuildsFor({
    home,
    shared: expandHome(shared),
    node: lastingNode(),
    script: BUILD_LOCK_PATH,
    task,
  })
  return { ...env, [WORKER_ENV.builds]: JSON.stringify(handed) }
}
