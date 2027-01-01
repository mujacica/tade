import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, writeSetting } from '@tade/core'
import { type CatalogueEntry, declared, type OAuthGrant, type OAuthStore } from '@tade/mcp-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  makeFileOAuthStore,
  planServerRemoval,
  removeServer,
  ServerRemovalRefused,
} from '../src/index.ts'

const CATALOGUE: CatalogueEntry[] = [
  {
    name: 'catalogued',
    title: 'Catalogued server',
    description: 'A server Tade knows.',
    workflow: [],
    transport: 'http',
    url: 'https://catalogue.invalid/mcp',
    variables: ['CATALOGUED_TOKEN'],
  },
]

const GRANT: OAuthGrant = {
  client: { client_id: 'client-1', redirect_uris: ['http://127.0.0.1/cb'] },
  tokens: { access_token: 'access-secret', refresh_token: 'refresh-secret' },
}

let home: string
let configPath: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tade-removal-'))
  configPath = join(home, 'config.yaml')
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

function custom(name = 'unsampled'): void {
  writeSetting(configPath, `mcp.servers.${name}`, {
    enabled: false,
    transport: 'http',
    url: 'https://unsampled.invalid/mcp',
    key_env: 'UNSAMPLED_TOKEN',
  })
}

async function held() {
  const loaded = await loadConfig(configPath)
  if (!loaded.ok) throw new Error('the test config did not load')
  return loaded.config
}

describe('tool server removal', () => {
  it('deletes a custom entry and every credential Tade kept, never its environment variable', async () => {
    custom()
    writeSetting(configPath, 'extensions.mcp-unsampled.key', 'pasted-secret')
    writeSetting(configPath, 'extensions.mcp-unsampled.oauth', '{"refresh_token":"refresh-secret"}')
    const store = makeFileOAuthStore({ home })
    const declaration = (await held()).mcp.servers.unsampled
    expect(declaration).toBeDefined()
    const server = {
      name: 'unsampled',
      transport: 'http',
      enabled: false,
      about: '',
      command: null,
      args: [],
      url: 'https://unsampled.invalid/mcp',
      env: {},
      header: {},
      auth: 'none',
      authName: null,
      variables: ['UNSAMPLED_TOKEN'],
      tools: [],
      scope: 'window',
      install: null,
    } as const
    await store.write(server, GRANT, 'u_1')
    process.env.UNSAMPLED_TOKEN = 'from-the-environment'
    try {
      const options = { configPath, catalogue: CATALOGUE, file: { store, user: 'u_1' } }
      const plan = await planServerRemoval(options, 'unsampled')
      expect(plan).toMatchObject({ from: 'yours', custom: true, on: false })
      expect(plan?.what).toBe(
        `the whole mcp.servers.unsampled entry in ${configPath}; the pasted key at extensions.mcp-unsampled.key; the kept OAuth grant at extensions.mcp-unsampled.oauth; the kept OAuth sign-in for user u_1; no environment variable, which is never deleted.`,
      )
      expect(plan?.what).not.toContain('pasted-secret')
      expect(plan?.what).not.toContain('refresh-secret')
      expect(JSON.stringify(plan)).not.toContain('access-secret')

      const applied: string[] = []
      const done = await removeServer(
        options,
        'unsampled',
        async (config, phase) => {
          const key = config.extensions['mcp-unsampled']?.key
          const grant = await store.read(server, 'u_1')
          applied.push(
            `${phase}: entry ${config.mcp.servers.unsampled ? 'kept' : 'gone'}, key ${key ? 'kept' : 'gone'}, grant ${grant ? 'kept' : 'gone'}`,
          )
        },
        { was: plan?.rev, customOnly: true },
      )
      expect(done.said).toContain('unsampled')
      // The entry is gone while sessions close, but every credential is still
      // there. Only the final config phase sees the config key gone; the file
      // grant is deleted after both applies, never before sessions close.
      expect(applied).toEqual([
        'sessions: entry gone, key kept, grant kept',
        'written: entry gone, key gone, grant kept',
      ])
      const after = await held()
      expect(after.mcp.servers.unsampled).toBeUndefined()
      expect(after.extensions['mcp-unsampled']).toMatchObject({})
      expect(after.extensions['mcp-unsampled']?.key).toBeUndefined()
      expect(after.extensions['mcp-unsampled']?.oauth).toBeUndefined()
      expect(await store.read(server, 'u_1')).toBeNull()
      expect(process.env.UNSAMPLED_TOKEN).toBe('from-the-environment')
      expect(await readFile(configPath, 'utf8')).not.toContain('pasted-secret')
    } finally {
      delete process.env.UNSAMPLED_TOKEN
    }
  })

  it('marks a credential’s presence in the public revision, never its value', async () => {
    custom()
    writeSetting(configPath, 'extensions.mcp-unsampled.key', 'first-secret')
    const options = { configPath, catalogue: CATALOGUE }
    const first = await planServerRemoval(options, 'unsampled')
    writeSetting(configPath, 'extensions.mcp-unsampled.key', 'second-secret')
    const second = await planServerRemoval(options, 'unsampled')
    expect(second?.rev).toBe(first?.rev)
    expect(JSON.stringify(second)).not.toContain('first-secret')
    expect(JSON.stringify(second)).not.toContain('second-secret')
    writeSetting(configPath, 'extensions.mcp-unsampled.key', undefined)
    expect((await planServerRemoval(options, 'unsampled'))?.rev).not.toBe(first?.rev)
    writeSetting(configPath, 'mcp.servers.unsampled.about', 'a non-secret change')
    expect((await planServerRemoval(options, 'unsampled'))?.rev).not.toBe(first?.rev)
  })

  it('revalidates the revision and refuses an enabled server before writing', async () => {
    custom()
    await expect(
      removeServer({ configPath, catalogue: CATALOGUE }, 'unsampled', async () => {}, {
        was: 'an-old-screen',
      }),
    ).rejects.toMatchObject({ kind: 'moved' })
    expect((await held()).mcp.servers.unsampled).toBeDefined()

    writeSetting(configPath, 'mcp.servers.unsampled.enabled', true)
    const enabled = await planServerRemoval({ configPath, catalogue: CATALOGUE }, 'unsampled')
    await expect(
      removeServer({ configPath, catalogue: CATALOGUE }, 'unsampled', async () => {}, {
        was: enabled?.rev,
      }),
    ).rejects.toMatchObject({ kind: 'not-offered' })
  })

  it('returns a catalogue-only decision to undecided without deleting kept credentials', async () => {
    writeSetting(configPath, 'mcp.servers.catalogued', { enabled: false })
    writeSetting(configPath, 'extensions.mcp-catalogued.key', 'catalogue-secret')
    const options = { configPath, catalogue: CATALOGUE }
    const plan = await planServerRemoval(options, 'catalogued')
    expect(plan).toMatchObject({ from: 'catalogue', custom: false })
    expect(plan?.what).toBe(
      `the mcp.servers.catalogued decision in ${configPath}, returning Catalogued server to undecided; its catalogue entry and any kept sign-in or pasted key, which stay; no environment variable, which is never deleted.`,
    )
    await expect(
      removeServer(options, 'catalogued', async () => {}, { customOnly: true }),
    ).rejects.toBeInstanceOf(ServerRemovalRefused)

    await removeServer(options, 'catalogued', async () => {}, { was: plan?.rev })
    const after = await held()
    expect(after.mcp.servers.catalogued).toBeUndefined()
    expect(after.extensions['mcp-catalogued']?.key).toBe('catalogue-secret')
    expect((await planServerRemoval(options, 'catalogued'))?.from).toBe('catalogue')
  })

  it('removes custom overrides and credentials from a server the catalogue still declares', async () => {
    writeSetting(configPath, 'mcp.servers.catalogued', {
      enabled: false,
      about: 'My override',
      key_env: 'MY_CATALOGUED_TOKEN',
    })
    writeSetting(configPath, 'extensions.mcp-catalogued.key', 'override-secret')
    const options = { configPath, catalogue: CATALOGUE }
    const plan = await planServerRemoval(options, 'catalogued')
    expect(plan).toMatchObject({ from: 'both', custom: true })
    expect(plan?.what).toBe(
      `the whole mcp.servers.catalogued entry in ${configPath}; the pasted key at extensions.mcp-catalogued.key; its catalogue entry, which stays; no environment variable, which is never deleted.`,
    )
    await removeServer(options, 'catalogued', async () => {}, { was: plan?.rev })
    const after = await held()
    expect(after.mcp.servers.catalogued).toBeUndefined()
    expect(after.extensions['mcp-catalogued']?.key).toBeUndefined()
    expect((await planServerRemoval(options, 'catalogued'))?.from).toBe('catalogue')
  })

  it('puts back the config and a grant when its store deletes and then reports failure', async () => {
    custom()
    writeSetting(configPath, 'extensions.mcp-unsampled.key', 'pasted-secret')
    const store = makeFileOAuthStore({ home })
    const declaration = declared({ servers: (await held()).mcp.servers }).find(
      (one) => one.declaration.name === 'unsampled',
    )?.declaration
    if (!declaration) throw new Error('the test server would not be declared')
    await store.write(declaration, GRANT, 'u_1')
    const failing: OAuthStore = {
      read: (server, user) => store.read(server, user),
      write: (server, grant, user) => store.write(server, grant, user),
      remove: async (server, user) => {
        await store.remove(server, user)
        throw new Error('the grant store went away')
      },
    }
    const before = await readFile(configPath, 'utf8')
    const phases: string[] = []
    await expect(
      removeServer(
        {
          configPath,
          catalogue: CATALOGUE,
          file: { store: failing, user: 'u_1' },
        },
        'unsampled',
        async (_config, phase) => {
          phases.push(phase)
        },
        { customOnly: true },
      ),
    ).rejects.toThrow('the grant store went away')
    // Sessions closed in the first phase and the final config was taken in
    // the second. Rollback therefore reapplies the original as `written`.
    expect(phases).toEqual(['sessions', 'written', 'written'])
    expect(await readFile(configPath, 'utf8')).toBe(before)
    expect(await store.read(declaration, 'u_1')).toEqual(GRANT)
  })

  it('puts the config bytes and applied config back when applying the removal fails', async () => {
    custom()
    const before = await readFile(configPath, 'utf8')
    const original = await held()
    const applied: unknown[] = []
    await expect(
      removeServer({ configPath, catalogue: CATALOGUE }, 'unsampled', async (config) => {
        applied.push(config.mcp.servers.unsampled)
        if (applied.length === 1) throw new Error('the server sessions would not close')
      }),
    ).rejects.toThrow('the server sessions would not close')
    expect(applied).toEqual([undefined, original.mcp.servers.unsampled])
    expect(await readFile(configPath, 'utf8')).toBe(before)
  })

  it('surfaces a rollback failure beside the removal failure', async () => {
    custom()
    let applies = 0
    const removal = removeServer({ configPath, catalogue: CATALOGUE }, 'unsampled', async () => {
      applies += 1
      throw new Error(applies === 1 ? 'the removal failed' : 'the rollback failed')
    })
    await expect(removal).rejects.toThrow(AggregateError)
    await expect(removal).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: 'the removal failed' }),
        expect.objectContaining({ message: 'the rollback failed' }),
      ],
    })
    expect(applies).toBe(2)
  })
})
