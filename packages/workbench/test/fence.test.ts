import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, fenceIn } from '@tade/core'
import { WORKER_ENV } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { fenceEnv } from '../src/fence.ts'

// The search fence Tade declares for one agent: every other project's folder,
// by its real path, which is what the shell compares with (`pwd -P`).

describe('an agent’s search fence', () => {
  it('fences every other project by its real path, and never its own', async () => {
    const root = realpathSync(tmp('tade-fence-env-'))
    const home = join(root, 'home')
    const mine = join(root, 'mine')
    const theirs = join(root, 'theirs')
    for (const dir of [home, mine, theirs]) mkdirSync(dir)
    // A project named through a link is fenced where the link lands.
    symlinkSync(theirs, join(root, 'link'))
    const config = ConfigSchema.parse({
      projects: { mine: { root: mine }, theirs: { root: join(root, 'link') } },
    })
    const env = await fenceEnv(config, 'mine/task', mine, home)
    const paths = fenceIn(env[WORKER_ENV.fence]).map((one) => one.path)
    expect(paths).toEqual([
      '/',
      home,
      join(home, 'Library', 'CloudStorage'),
      join(home, 'Library', 'Mobile Documents'),
      theirs,
    ])
  })

  it('fences a project that is not there yet as written, and a task of no project fences all of them', async () => {
    const root = realpathSync(tmp('tade-fence-env-'))
    const home = join(root, 'home')
    mkdirSync(home)
    const gone = join(root, 'not-cloned-yet')
    const config = ConfigSchema.parse({ projects: { later: { root: gone } } })
    // A chat's task names no project: none of them is its own.
    const env = await fenceEnv(config, 'chat', home, home)
    expect(fenceIn(env[WORKER_ENV.fence]).map((one) => one.path)).toContain(gone)
  })
})
