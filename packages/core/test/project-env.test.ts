import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { ConfigSchema } from '../src/config.ts'
import {
  commandsEnv,
  PROJECT_ENV_FILE,
  projectEnvAt,
  projectEnvIn,
  projectEnvOf,
  projectEnvTold,
  withoutValues,
} from '../src/project-env.ts'

// Every value here is made up.

const write = (folder: string, text: string) => {
  mkdirSync(join(folder, '.claude'), { recursive: true })
  writeFileSync(join(folder, PROJECT_ENV_FILE), text)
}
const sets = (env: object) => JSON.stringify({ permissions: { allow: ['x'] }, env })

describe('what a project’s own file sets', () => {
  it('is the strings in its env block, and nothing where it has none', () => {
    expect(projectEnvIn(sets({ API_TOKEN: 'made-up-1', PORT: 80 }))).toEqual({
      env: { API_TOKEN: 'made-up-1' },
      ignored: ['PORT'],
    })
    expect(projectEnvIn('{}')).toEqual({ env: {}, ignored: [] })
    expect(projectEnvIn('{"env": ["A"]}')).toEqual({ env: {}, ignored: [] })
    expect(projectEnvIn('[]')).toBeNull()
    expect(projectEnvIn('{ "env": ')).toBeNull()
  })

  it.each([
    'TADE_HOME',
    'CLAUDE_CONFIG_DIR',
    'ANTHROPIC_API_KEY',
    'PI_OFFLINE',
    'PATH',
    'Path',
    'HOME',
    'NODE_OPTIONS',
    'LD_PRELOAD',
    'DYLD_INSERT_LIBRARIES',
    'GIT_CONFIG_COUNT',
    'BASH_ENV',
    'not a name',
  ])('is never %s, which is named instead', (name) => {
    expect(projectEnvIn(sets({ [name]: 'made-up', FINE: 'y' }))).toEqual({
      env: { FINE: 'y' },
      ignored: [name],
    })
  })

  it('is read again each time, a worktree’s own over the project’s', () => {
    const [root, tree] = [tmp('tade-project-env-'), tmp('tade-project-env-')]
    const both = () => projectEnvAt([root, tree])
    expect(both()).toEqual({ env: {}, ignored: [], problems: [] })
    write(root, sets({ A: 'root', B: 'root' }))
    expect(both().env).toEqual({ A: 'root', B: 'root' })
    write(tree, sets({ B: 'tree' }))
    expect(both().env).toEqual({ A: 'root', B: 'tree' })
    write(root, sets({ A: 'edited' }))
    expect(both().env).toEqual({ A: 'edited', B: 'tree' })
  })

  it('says a file it could not read by its path, and never by what is in it', () => {
    const root = tmp('tade-project-env-')
    write(root, '{"env": {"API_TOKEN": "made-up-secret" oops')
    const { env, problems } = projectEnvAt([root])
    expect(env).toEqual({})
    expect(problems).toEqual([expect.stringContaining('is not valid JSON')])
    expect(problems.join()).toContain(join(root, PROJECT_ENV_FILE))
    expect(problems.join()).not.toContain('made-up')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says one it may not open',
    () => {
      const root = tmp('tade-project-env-')
      write(root, sets({ A: 'x' }))
      chmodSync(join(root, PROJECT_ENV_FILE), 0)
      expect(projectEnvAt([root]).problems).toEqual([expect.stringContaining('EACCES')])
    },
  )
})

describe('what a project’s commands run under', () => {
  const [shop, ledger] = [tmp('tade-shop-'), tmp('tade-ledger-')]
  write(shop, sets({ API_TOKEN: 'shop-made-up', SHARED: 'shop' }))
  write(ledger, sets({ API_TOKEN: 'ledger-made-up' }))
  const config = ConfigSchema.parse({
    accounts: { team: { harness: 'durable' } },
    projects: { shop: { root: shop, links: [{ account: 'team' }] }, ledger: { root: ledger } },
  })
  const env = { PATH: '/usr/bin', SHARED: 'machine', COMPANY_KEY: 'made-up' }

  it('has its own over the machine’s, in a linked project with nothing allowed', () => {
    expect(commandsEnv(config, 'shop', env).env).toEqual({
      PATH: '/usr/bin',
      SHARED: 'shop',
      API_TOKEN: 'shop-made-up',
    })
    expect(commandsEnv(config, 'ledger', env).env).toEqual({ ...env, API_TOKEN: 'ledger-made-up' })
  })

  it('has nothing of a folder no project here is', () => {
    const none = { env: {}, ignored: [], problems: [] }
    expect(projectEnvOf(config, 'here', shop)).toEqual(none)
    expect(projectEnvOf(null, 'shop', shop)).toEqual(none)
  })
})

describe('what is said of them', () => {
  it('is their names, and never a value', () => {
    const told = projectEnvTold({ env: { B: 'made-up', A: 'made-up' }, ignored: ['PATH'] })
    expect(told).toContain('A, B')
    expect(told).toContain('PATH, which Tade does not set')
    expect(told).not.toContain('made-up')
    expect(projectEnvTold({ env: {}, ignored: [] })).toBeUndefined()
  })

  it('writes a value printed by mistake as its name, the longest first', () => {
    const env = { LONG: 'made-up-secret-2', SHORT: 'made-up-secret', ON: 'true' }
    expect(withoutValues('made-up-secret-2 made-up-secret true', env)).toBe('$LONG $SHORT true')
  })
})
