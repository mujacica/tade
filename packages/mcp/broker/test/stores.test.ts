import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OAuthGrant, ServerDeclaration } from '@tade/mcp-core'
import { afterEach, describe, expect, it } from 'vitest'
import { makeConfigOAuthStore, makeFileOAuthStore } from '../src/stores.ts'

// Where a sign-in is kept: the file store (a team server's, per user) and the
// config store (one person's Tade, in config.yaml like every key). Both are
// tested against a real directory and a written-down config, never a network.

const SERVER: ServerDeclaration = {
  name: 'hosted',
  transport: 'http',
  enabled: true,
  about: 'A hosted server.',
  command: null,
  args: [],
  url: 'https://mcp.invalid/mcp',
  env: {},
  header: {},
  auth: 'oauth',
  authName: null,
  variables: ['HOSTED_TOKEN'],
  tools: [],
  scope: 'window',
  install: null,
}

const GRANT: OAuthGrant = {
  client: {
    client_id: 'client-1',
    client_secret: 'secret-1',
    redirect_uris: ['http://127.0.0.1/cb'],
  },
  metadata: {
    issuer: 'https://mcp.invalid',
    authorization_endpoint: 'https://mcp.invalid/authorize',
    token_endpoint: 'https://mcp.invalid/token',
    registration_endpoint: 'https://mcp.invalid/register',
  },
  tokens: {
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    expires_at: 1_000_000_003_600_000,
  },
  pending: { state: 'state-1', verifier: 'verifier-1', redirect_uri: 'http://127.0.0.1/cb', at: 5 },
}

const homes: string[] = []
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

async function home(): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), 'tade-oauth-'))
  homes.push(made)
  return made
}

describe('the file store', () => {
  it('keeps a grant per user, under users/<id>/', async () => {
    const root = await home()
    const store = makeFileOAuthStore({ home: root })
    await store.write(SERVER, GRANT, 'u_1')
    const path = join(root, 'users', 'u_1', 'mcp', 'hosted.json')
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1' },
    })
    // Kept from other people, like the config file is.
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await store.read(SERVER, 'u_1')).toEqual(GRANT)
    // Another user's is not this one's.
    expect(await store.read(SERVER, 'u_2')).toBeNull()
  })

  it('keeps one person’s grant at mcp/<server>.oauth.json where there is no user', async () => {
    const root = await home()
    const store = makeFileOAuthStore({ home: root })
    await store.write(SERVER, GRANT)
    expect(await store.read(SERVER)).toEqual(GRANT)
    expect(await readFile(join(root, 'mcp', 'hosted.oauth.json'), 'utf8')).toContain('access-1')
  })

  it('reads a file that will not parse as no grant, never a throw', async () => {
    const root = await home()
    const store = makeFileOAuthStore({ home: root })
    await store.write(SERVER, GRANT, 'u_1')
    const path = join(root, 'users', 'u_1', 'mcp', 'hosted.json')
    const { writeFile } = await import('node:fs/promises')
    await writeFile(path, 'not json at all')
    expect(await store.read(SERVER, 'u_1')).toBeNull()
    await writeFile(path, JSON.stringify({ tokens: { access_token: 42 }, client: 'nope' }))
    expect(await store.read(SERVER, 'u_1')).toBeNull()
  })

  it('removes the whole grant for one user and no other', async () => {
    const root = await home()
    const store = makeFileOAuthStore({ home: root })
    await store.write(SERVER, GRANT, 'u_1')
    await store.write(SERVER, GRANT, 'u_2')
    await store.remove(SERVER, 'u_1')
    expect(await store.read(SERVER, 'u_1')).toBeNull()
    expect(await store.read(SERVER, 'u_2')).toEqual(GRANT)
  })

  it('refuses a user id that would walk out of the directory', async () => {
    const root = await home()
    const store = makeFileOAuthStore({ home: root })
    await expect(store.write(SERVER, GRANT, '../other')).rejects.toThrow('not a user')
  })
})

describe('the config store', () => {
  /** A config as the write door left it, which is what a read then loads. */
  function door() {
    const written = new Map<string, string | undefined>()
    const write = (path: string, key: string, value: string | undefined) => {
      expect(path).toBe('/home/config.yaml')
      written.set(key, value)
    }
    const settings = () => {
      const block: Record<string, unknown> = {}
      for (const [key, value] of written) {
        if (value === undefined) continue
        const at = key.split('.')
        if (at[0] !== 'extensions' || at[1] !== 'mcp-hosted') continue
        const name = at[2]
        if (name) block[name] = value
      }
      return { 'mcp-hosted': block }
    }
    return { written, write, settings }
  }

  it('writes the access token as the server’s key, and the rest beside it', async () => {
    const root = await home()
    const { written, write, settings } = door()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: {},
    })
    await store.write(SERVER, GRANT)
    expect(written.get('extensions.mcp-hosted.key')).toBe('access-1')
    const beside = JSON.parse(written.get('extensions.mcp-hosted.oauth') ?? '{}')
    expect(beside.refresh_token).toBe('refresh-1')
    expect(beside.client).toEqual({
      client_id: 'client-1',
      client_secret: 'secret-1',
      redirect_uris: ['http://127.0.0.1/cb'],
    })
    // The access token is not written twice.
    expect(JSON.stringify(beside)).not.toContain('access-1')

    // Read back out of what was written, as the next look at the page would.
    const read = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: {},
    })
    expect(await read.read(SERVER)).toEqual(GRANT)
  })

  it('lets the environment win over what is written', async () => {
    const root = await home()
    const { write, settings } = door()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: { HOSTED_TOKEN: 'from-the-environment' },
    })
    await store.write(SERVER, GRANT)
    const read = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: { HOSTED_TOKEN: 'from-the-environment' },
    })
    expect((await read.read(SERVER))?.tokens?.access_token).toBe('from-the-environment')
  })

  it('reads a key somebody pasted by hand as a sign-in that needs no refresh', async () => {
    const root = await home()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      settings: { 'mcp-hosted': { key: 'pasted-by-hand' } },
      env: {},
    })
    expect(await store.read(SERVER)).toEqual({
      tokens: { access_token: 'pasted-by-hand' },
    })
  })

  it('reads a grant that will not parse as the key alone, never a throw', async () => {
    const root = await home()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      settings: { 'mcp-hosted': { key: 'access-1', oauth: '{not json' } },
      env: {},
    })
    expect(await store.read(SERVER)).toEqual({ tokens: { access_token: 'access-1' } })
  })

  it('refuses a user: on a team server a person’s token is theirs alone', async () => {
    const root = await home()
    const store = makeConfigOAuthStore({ home: root, configPath: '/home/config.yaml', env: {} })
    await expect(store.read(SERVER, 'u_1')).rejects.toThrow('per user')
    await expect(store.write(SERVER, GRANT, 'u_1')).rejects.toThrow('per user')
  })

  it('removes the key and the whole grant, not merely its tokens', async () => {
    const root = await home()
    const { written, write, settings } = door()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: {},
    })
    await store.write(SERVER, GRANT)
    written.clear()
    await store.remove(SERVER)
    expect(written.get('extensions.mcp-hosted.key')).toBeUndefined()
    expect(written.get('extensions.mcp-hosted.oauth')).toBeUndefined()
  })

  it('takes a sign-in away by writing nothing', async () => {
    const root = await home()
    const { written, write, settings } = door()
    const store = makeConfigOAuthStore({
      home: root,
      configPath: '/home/config.yaml',
      write,
      settings: settings(),
      env: {},
    })
    await store.write(SERVER, GRANT)
    await store.write(SERVER, {})
    expect(written.get('extensions.mcp-hosted.key')).toBeUndefined()
    expect(written.get('extensions.mcp-hosted.oauth')).toBeUndefined()
  })
})
