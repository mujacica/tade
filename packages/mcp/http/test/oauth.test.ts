import { createHash } from 'node:crypto'
import {
  McpError,
  type OAuthGrant,
  type OAuthStore,
  type ServerDeclaration,
  type TransportContext,
} from '@tade/mcp-core'
import { describe, expect, it } from 'vitest'
import { makeHttpTransport } from '../src/index.ts'

// The HTTP transport with a server whose sign-in is a browser flow: the token
// comes from the store the context hands over, a refusal refreshes it once,
// and a server with nobody signed in says so with the address to sign in at.
// Everything here is written down — the OAuth server and the MCP server are
// both tables behind one `fetch`, and nothing reaches the network.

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
  variables: [],
  tools: [],
  scope: 'window',
  install: null,
}

const CALLBACK = 'http://127.0.0.1:4311/callback'

function memory(): OAuthStore & { grant: OAuthGrant | null } {
  const held = { grant: null as OAuthGrant | null }
  return {
    get grant() {
      return held.grant
    },
    set grant(value: OAuthGrant | null) {
      held.grant = value
    },
    async read() {
      return held.grant
    },
    async write(_server, grant) {
      held.grant = grant
    },
    async remove() {
      held.grant = null
    },
  }
}

/** Both servers, scripted: the OAuth one and the MCP one behind one fetch. */
function makeServers(options: { token?: string; refuse?: string[] } = {}) {
  const seen: { url: string; authorization: string | null; body: string }[] = []
  let refreshes = 0
  let challenge: string | null = null
  const asking: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const authorization = headers.get('authorization')
    const body = String(init?.body ?? '')
    seen.push({ url, authorization, body })
    if (url === 'https://mcp.invalid/.well-known/oauth-protected-resource/mcp') {
      return Response.json({
        resource: 'https://mcp.invalid/mcp',
        authorization_servers: ['https://mcp.invalid'],
      })
    }
    if (url === 'https://mcp.invalid/.well-known/oauth-authorization-server') {
      return Response.json({
        issuer: 'https://mcp.invalid',
        authorization_endpoint: 'https://mcp.invalid/authorize',
        token_endpoint: 'https://mcp.invalid/token',
        registration_endpoint: 'https://mcp.invalid/register',
      })
    }
    if (url === 'https://mcp.invalid/register') {
      return Response.json({ client_id: 'client-1' })
    }
    if (url === 'https://mcp.invalid/token') {
      const params = new URLSearchParams(body)
      if (params.get('grant_type') === 'authorization_code') {
        const verifier = params.get('code_verifier') ?? ''
        const sent = Buffer.from(createHash('sha256').update(verifier).digest()).toString(
          'base64url',
        )
        if (sent !== challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({
          access_token: options.token ?? 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 3600,
        })
      }
      refreshes += 1
      return Response.json({
        access_token: 'access-2',
        refresh_token: 'refresh-1',
        expires_in: 3600,
      })
    }
    if (url === 'https://mcp.invalid/mcp') {
      // The MCP server: it takes the token it was given, and refuses one on
      // the list of refused tokens.
      const token = authorization?.replace(/^Bearer /, '') ?? ''
      if (!token || (options.refuse ?? []).includes(token)) {
        return new Response('that token is not one of ours', { status: 401 })
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      const asked = JSON.parse(body) as { id?: number; method?: string }
      if (asked.method === 'initialize') {
        return Response.json({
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
        return Response.json({
          jsonrpc: '2.0',
          id: asked.id,
          result: {
            tools: [{ name: 'search', description: 'Find.', inputSchema: { type: 'object' } }],
          },
        })
      }
      return new Response(null, { status: 202 })
    }
    throw new Error(`the scripted servers were asked something they do not answer: ${url}`)
  }
  return {
    fetch: asking,
    seen,
    get refreshes() {
      return refreshes
    },
    set challenge(value: string | null) {
      challenge = value
    },
    /** The authorization header the MCP server was sent, per request to it. */
    get tokens() {
      return seen
        .filter((one) => one.url === 'https://mcp.invalid/mcp')
        .map((one) => one.authorization)
    },
  }
}

function context(
  scripted: ReturnType<typeof makeServers>,
  store: OAuthStore,
  extra: Partial<TransportContext> = {},
): TransportContext {
  return {
    home: '/nonexistent',
    credential: null,
    env: {},
    oauth: { store, callbackUrl: CALLBACK },
    fetch: scripted.fetch,
    now: () => 1_000_000_000_000,
    deadlineMs: 1_000,
    ...extra,
  }
}

/** A grant with a live token in it, as a finished sign-in leaves one. */
function signed(token = 'access-1'): OAuthGrant {
  return {
    client: { client_id: 'client-1' },
    metadata: {
      issuer: 'https://mcp.invalid',
      authorization_endpoint: 'https://mcp.invalid/authorize',
      token_endpoint: 'https://mcp.invalid/token',
      registration_endpoint: 'https://mcp.invalid/register',
    },
    tokens: { access_token: token, refresh_token: 'refresh-1', expires_at: 1_000_000_003_600_000 },
  }
}

describe('ready()', () => {
  it('says a server needs signing in where nobody has, and dials nothing', async () => {
    const scripted = makeServers()
    const said = await makeHttpTransport().ready(SERVER, context(scripted, memory()))
    expect(said).toBe('hosted needs you to sign in first')
    expect(scripted.seen).toEqual([])
  })

  it('says nothing where a grant is kept', async () => {
    const scripted = makeServers()
    const store = memory()
    store.grant = signed()
    expect(await makeHttpTransport().ready(SERVER, context(scripted, store))).toBeNull()
    expect(scripted.seen).toEqual([])
  })

  it('says where the sign-in is kept is not said, where no reach was handed over', async () => {
    const scripted = makeServers()
    const ctx = context(scripted, memory())
    delete ctx.oauth
    const said = await makeHttpTransport().ready(SERVER, ctx)
    expect(said).toContain('nothing says where that sign-in is kept')
  })
})

describe('open()', () => {
  it('says a sign-in is needed, with the address to sign in at', async () => {
    const scripted = makeServers()
    const store = memory()
    const said = await makeHttpTransport()
      .open(SERVER, context(scripted, store))
      .catch((err: unknown) => err)
    expect(said).toBeInstanceOf(McpError)
    expect((said as McpError).trouble).toBe('unavailable')
    expect((said as Error).message).toBe('hosted needs you to sign in first')
    const signin = (said as McpError).signin
    expect(signin).toContain('https://mcp.invalid/authorize?')
    expect(signin).toContain('client_id=client-1')
    expect(signin).toContain('code_challenge_method=S256')
    // The verifier was written down before the browser would go anywhere.
    expect(store.grant?.pending?.verifier).toBeTruthy()
    expect(signin).not.toContain(store.grant?.pending?.verifier ?? 'none')
  })

  it('sends the signed-in token as a Bearer header, and nowhere else', async () => {
    const scripted = makeServers()
    const store = memory()
    store.grant = signed()
    const session = await makeHttpTransport().open(SERVER, context(scripted, store))
    const tools = await session.listTools()
    expect(tools.map((one) => one.name)).toEqual(['search'])
    expect(scripted.tokens.every((one) => one === 'Bearer access-1')).toBe(true)
    await session.close()
  })

  it('refreshes a refused token once and asks again with the new one', async () => {
    const scripted = makeServers({ refuse: ['access-1'] })
    const store = memory()
    store.grant = signed()
    const session = await makeHttpTransport().open(SERVER, context(scripted, store))
    const tools = await session.listTools()
    expect(tools.map((one) => one.name)).toEqual(['search'])
    expect(scripted.refreshes).toBe(1)
    expect(scripted.tokens).toContain('Bearer access-2')
    // The new token is kept, so the next session does not refresh again.
    expect(store.grant?.tokens?.access_token).toBe('access-2')
    await session.close()
  })

  it('refuses in words where a refused token cannot be refreshed', async () => {
    const scripted = makeServers({ refuse: ['access-1', 'access-2'] })
    const store = memory()
    store.grant = {
      client: { client_id: 'client-1' },
      metadata: signed().metadata,
      tokens: { access_token: 'access-1' },
    }
    const said = await makeHttpTransport()
      .open(SERVER, context(scripted, store))
      .catch((err: unknown) => err)
    expect((said as McpError).trouble).toBe('refused')
    expect((said as Error).message).toBe('hosted refused the signed-in token: sign in again')
    expect((said as McpError).signin).toContain('https://mcp.invalid/authorize?')
  })
})

describe('a bearer with a scheme of its own', () => {
  it('sends the word the vendor names before the credential', async () => {
    const scripted = makeServers()
    const server: ServerDeclaration = {
      ...SERVER,
      auth: 'bearer',
      authScheme: 'Sentry-Bearer',
    }
    const ctx = context(scripted, memory(), { credential: 'user-token' })
    delete ctx.oauth
    const session = await makeHttpTransport().open(server, ctx)
    await session.listTools()
    expect(scripted.tokens.every((one) => one === 'Sentry-Bearer user-token')).toBe(true)
    await session.close()
  })
})
