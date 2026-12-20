import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, writeSetting } from '@tade/core'
import type { ServerDeclaration } from '@tade/mcp-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { brokered, makeSignInDoor, type SignInDoor } from '../src/index.ts'

// The sign-in door end to end, against a fake authorization server that is
// really listening: discovery, dynamic client registration, the browser sent
// to the authorization address, the callback on the door's own loopback
// listener, the code swapped with its verifier, and the grant kept in
// `config.yaml` — where the broker's store reads it again at once, so a server
// that said "needs you to sign in first" says nothing once the door has
// finished, without anything being built again.
//
// The authorization server and the MCP server behind it are one real http
// server on loopback; the only thing scripted is what it answers. The PKCE
// check is real: the token endpoint hashes the verifier it is sent and
// compares it with the challenge the authorization endpoint was given.

/** A fake authorization server and MCP server, on one loopback origin. */
async function fakeServer(): Promise<{
  origin: string
  close: () => Promise<void>
  registrations: number
  tokens: string[]
}> {
  let registrations = 0
  const tokens: string[] = []
  /** The PKCE challenge each outstanding code was issued with, and its redirect. */
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const body = (): Promise<string> =>
      new Promise((resolve) => {
        let read = ''
        req.on('data', (chunk) => (read += chunk))
        req.on('end', () => resolve(read))
      })
    void (async () => {
      if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return json({ resource: `${origin}/mcp`, authorization_servers: [origin] })
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
        })
      }
      if (url.pathname === '/register' && req.method === 'POST') {
        registrations += 1
        const sent = JSON.parse(await body()) as { redirect_uris?: string[] }
        return json({ client_id: `client-${registrations}`, redirect_uris: sent.redirect_uris })
      }
      if (url.pathname === '/authorize') {
        const redirect = url.searchParams.get('redirect_uri') ?? ''
        const state = url.searchParams.get('state') ?? ''
        const challenge = url.searchParams.get('code_challenge') ?? ''
        if (!redirect || !state || !challenge) return json({ error: 'invalid_request' }, 400)
        const code = `code-${codes.size + 1}`
        codes.set(code, { challenge, redirect })
        res.writeHead(302, { location: `${redirect}?code=${code}&state=${state}` })
        return res.end()
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const params = new URLSearchParams(await body())
        if (params.get('grant_type') === 'authorization_code') {
          const code = params.get('code') ?? ''
          const kept = codes.get(code)
          const verifier = params.get('code_verifier') ?? ''
          const sent = Buffer.from(createHash('sha256').update(verifier).digest()).toString(
            'base64url',
          )
          if (!kept || kept.challenge !== sent || kept.redirect !== params.get('redirect_uri')) {
            return json({ error: 'invalid_grant' }, 400)
          }
          codes.delete(code)
          return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
        }
        if (params.get('grant_type') === 'refresh_token') {
          return json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 })
        }
        return json({ error: 'unsupported_grant_type' }, 400)
      }
      if (url.pathname === '/mcp') {
        const authorization = req.headers.authorization ?? ''
        tokens.push(authorization)
        if (!/^Bearer access-[12]$/.test(authorization)) {
          res.writeHead(401, { 'content-type': 'text/plain' })
          return res.end('that token is not one of ours')
        }
        if (req.method === 'DELETE') {
          res.writeHead(204)
          return res.end()
        }
        const asked = JSON.parse(await body()) as { id?: number; method?: string }
        if (asked.method === 'initialize') {
          return json({
            jsonrpc: '2.0',
            id: asked.id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              serverInfo: { name: 'hosted', version: '1' },
            },
          })
        }
        if (asked.method === 'tools/list') {
          return json({
            jsonrpc: '2.0',
            id: asked.id,
            result: {
              tools: [{ name: 'search', description: 'Find.', inputSchema: { type: 'object' } }],
            },
          })
        }
        res.writeHead(202)
        return res.end()
      }
      res.writeHead(404)
      res.end()
    })().catch(() => {
      res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const at = server.address() as { port: number }
  return {
    origin: `http://127.0.0.1:${at.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    get registrations() {
      return registrations
    },
    tokens,
  }
}

const SERVER = (origin: string): ServerDeclaration => ({
  name: 'hosted',
  transport: 'http',
  enabled: true,
  about: 'A hosted server.',
  command: null,
  args: [],
  url: `${origin}/mcp`,
  env: {},
  header: {},
  auth: 'oauth',
  authName: null,
  variables: [],
  tools: [],
  scope: 'window',
  install: null,
})

describe('the sign-in door', () => {
  let home: string
  let configPath: string
  let fake: Awaited<ReturnType<typeof fakeServer>>
  let door: SignInDoor | null = null
  const opened: string[] = []

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'tade-door-'))
    configPath = join(home, 'config.yaml')
    fake = await fakeServer()
    opened.length = 0
  })

  afterEach(async () => {
    await door?.close()
    door = null
    await fake.close()
    await rm(home, { recursive: true, force: true })
  })

  /** A door whose browser is a fetch that follows the redirect to the callback. */
  const makeDoor = (over: Partial<Parameters<typeof makeSignInDoor>[0]> = {}) =>
    makeSignInDoor({
      home,
      configPath,
      open: async (url) => {
        opened.push(url)
        await fetch(url)
      },
      ...over,
    })

  /**
   * A door whose browser goes nowhere, and a way to wait until the flow has
   * been begun — the pending grant written — before a callback is answered by
   * hand. Without the wait, a callback can arrive before there is a sign-in
   * under way to answer, which is a different refusal than the one under test.
   */
  const makeHandDoor = () => {
    let markOpen: () => void = () => {}
    const begun = new Promise<void>((resolve) => {
      markOpen = resolve
    })
    const made = makeSignInDoor({
      home,
      configPath,
      open: (url) => {
        opened.push(url)
        markOpen()
      },
    })
    return { door: made, begun }
  }

  it('signs a server in end to end and the broker sees the token at once', async () => {
    const written: [string, string][] = []
    // The one door a key is written by, as the window hands it: the write
    // itself, and the change recorded beside it.
    const write = (path: string, key: string, value: string | undefined): void => {
      written.push([key, value ?? ''])
      writeSetting(path, key, value)
    }
    door = makeDoor({ write })
    await door.listen()
    const broker = brokered({
      servers: {
        hosted: { enabled: true, transport: 'http', url: `${fake.origin}/mcp`, auth: 'oauth' },
      },
      home,
      oauth: {
        store: 'config',
        configPath,
        write,
        callbackUrl: (server) => door?.callbackUrl(server) ?? '',
      },
    })
    const declaration = broker.servers.find((one) => one.declaration.name === 'hosted')?.declaration
    if (!declaration) throw new Error('the server was not declared')
    const extension = broker.extensions.find((one) => one.name === 'mcp-hosted')
    const ctx = { env: {}, secret: () => null } as never
    // Before: the store holds no grant, and the row says so.
    expect(await extension?.ready?.(ctx)).toBe('hosted needs you to sign in first')
    expect(await door.signIns([declaration])).toEqual({ hosted: false })

    await door.connect(declaration)

    // The browser was sent to the authorization address, and came back.
    expect(opened).toHaveLength(1)
    expect(opened[0]).toContain(`${fake.origin}/authorize`)
    expect(opened[0]).toContain('code_challenge=')
    // The grant is kept in config.yaml, the access token as the server's key.
    const kept = await loadConfig(configPath)
    expect(kept.ok).toBe(true)
    if (!kept.ok) return
    const settings = kept.config.extensions['mcp-hosted'] as Record<string, unknown>
    expect(settings.key).toBe('access-1')
    const beside = JSON.parse(String(settings.oauth)) as {
      refresh_token?: string
      client?: { client_id?: string }
    }
    expect(beside.refresh_token).toBe('refresh-1')
    expect(beside.client?.client_id).toBe('client-1')
    // Every write went through the one door a key is written by.
    expect(written.map(([key]) => key)).toContain('extensions.mcp-hosted.key')
    expect(written.map(([key]) => key)).toContain('extensions.mcp-hosted.oauth')

    // The broker sees the token at once, from the same store it read before:
    // nothing was built again, and the file is read fresh. What the row says
    // moves off "needs you to sign in first" to the ordinary "nothing has
    // asked it what it offers yet" — the tools themselves reach the next load,
    // as any server's do.
    const afterConnect = await extension?.ready?.(ctx)
    expect(afterConnect).not.toContain('sign in')
    expect(await door.signIns([declaration])).toEqual({ hosted: true })

    // And the token reaches the server: the warm-up asks what it offers.
    await broker.warm()
    expect(fake.tokens).toContain('Bearer access-1')
    const cache = JSON.parse(await readFile(join(home, 'mcp', 'hosted.json'), 'utf8')) as {
      tools?: { name: string }[]
    }
    expect(cache.tools?.map((one) => one.name)).toEqual(['search'])
    await broker.close()
  })

  it('reuses the client it registered, on the same callback address', async () => {
    door = makeDoor()
    await door.listen()
    const declaration = SERVER(fake.origin)
    await door.connect(declaration)
    await door.connect(declaration)
    expect(fake.registrations).toBe(1)
    expect(opened).toHaveLength(2)
  })

  it('refuses a callback whose state was not started here', async () => {
    const hand = makeHandDoor()
    door = hand.door
    await door.listen()
    const declaration = SERVER(fake.origin)
    // The rejection is held from the moment the connect is made: a promise
    // left unheld across an await is reported as one nobody will read.
    const connecting = door.connect(declaration)
    const refused = expect(connecting).rejects.toThrow('was not started here')
    await hand.begun
    const answered = await fetch(`${door.callbackUrl(declaration)}?code=code-1&state=not-the-state`)
    expect(answered.status).toBe(400)
    await refused
    // Nothing was kept: no token was asked for.
    expect(await door.signIns([declaration])).toEqual({ hosted: false })
  })

  it('says where the authorization server refused', async () => {
    const hand = makeHandDoor()
    door = hand.door
    await door.listen()
    const declaration = SERVER(fake.origin)
    const connecting = door.connect(declaration)
    const refused = expect(connecting).rejects.toThrow('would not sign in: No thanks')
    await hand.begun
    const answered = await fetch(
      `${door.callbackUrl(declaration)}?error=access_denied&error_description=No+thanks`,
    )
    expect(answered.status).toBe(200)
    await refused
  })

  it('gives up a sign-in whose callback never comes', async () => {
    door = makeDoor({ waitMs: 50, open: () => {} })
    await door.listen()
    await expect(door.connect(SERVER(fake.origin))).rejects.toThrow('was not finished')
  })

  it('answers nothing where no sign-in is under way', async () => {
    door = makeDoor()
    await door.listen()
    const answered = await fetch(`${door.callbackUrl(SERVER(fake.origin))}?code=x&state=y`)
    expect(answered.status).toBe(404)
  })

  it('refuses a second sign-in of the same server while one is under way', async () => {
    const hand = makeHandDoor()
    door = hand.door
    await door.listen()
    const declaration = SERVER(fake.origin)
    const first = door.connect(declaration)
    const givenUp = expect(first).rejects.toThrow('given up on')
    await hand.begun
    await expect(door.connect(declaration)).rejects.toThrow('already has a sign-in under way')
    await door.close()
    await givenUp
    door = null
  })
})
