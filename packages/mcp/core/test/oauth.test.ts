import { createHash } from 'node:crypto'
import {
  accessToken,
  beginSignIn,
  discover,
  finishSignIn,
  live,
  McpError,
  type OAuthGrant,
  type OAuthStore,
  pkce,
  renewAccess,
  type ServerDeclaration,
} from '@tade/mcp-core'
import { describe, expect, it } from 'vitest'

// The sign-in flow, against a server written down here: discovery, dynamic
// client registration, authorization code with PKCE, and refresh. Nothing in
// this file reaches the network — `fetch` is the seam, and the OAuth server
// behind it is a table that also checks the PKCE verifier it is handed.

const SERVER: ServerDeclaration = {
  name: 'hosted',
  transport: 'http',
  enabled: true,
  about: 'A hosted server.',
  command: null,
  args: [],
  url: 'https://auth.invalid/mcp',
  env: {},
  header: {},
  auth: 'oauth',
  authName: null,
  variables: [],
  tools: [],
  scope: 'window',
  install: null,
}

const METADATA = {
  issuer: 'https://auth.invalid',
  authorization_endpoint: 'https://auth.invalid/authorize',
  token_endpoint: 'https://auth.invalid/token',
  registration_endpoint: 'https://auth.invalid/register',
  code_challenge_methods_supported: ['S256'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
}

/** The grant as a test keeps it: in a map, which is what a store is for. */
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
  }
}

/** A scripted OAuth server: what it was asked, and what it answers. */
function server(options: { publishes?: boolean; rotates?: boolean; rubbish?: boolean } = {}) {
  const asked: { url: string; body: URLSearchParams | null }[] = []
  let registrations = 0
  let refreshes = 0
  // The challenge the browser was sent, as the test read it off the URL: the
  // token endpoint checks the verifier against it, which is the whole point
  // of PKCE.
  let challenge: string | null = null
  const asking: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const body =
      typeof init?.body === 'string' && init.body.includes('=')
        ? new URLSearchParams(init.body)
        : null
    asked.push({ url, body })
    if (url === 'https://auth.invalid/.well-known/oauth-protected-resource/mcp') {
      return Response.json({
        resource: 'https://auth.invalid/mcp',
        authorization_servers: ['https://auth.invalid'],
      })
    }
    if (url === 'https://auth.invalid/.well-known/oauth-authorization-server') {
      if (options.rubbish) {
        return new Response('<html>not a document</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return options.publishes === false
        ? new Response('no', { status: 404 })
        : Response.json(METADATA)
    }
    if (url === 'https://auth.invalid/register') {
      registrations += 1
      // The server answers the client metadata it was sent, redirect URIs
      // among them: a registration is bound to them.
      const sent = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris?: string[] }
      return Response.json({
        client_id: `client-${registrations}`,
        redirect_uris: sent.redirect_uris ?? [],
      })
    }
    if (url === 'https://auth.invalid/token') {
      if (body?.get('grant_type') === 'authorization_code') {
        const verifier = body.get('code_verifier') ?? ''
        const sent = Buffer.from(createHash('sha256').update(verifier).digest()).toString(
          'base64url',
        )
        if (!challenge || sent !== challenge) {
          return Response.json({ error: 'invalid_grant' }, { status: 400 })
        }
        return Response.json({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          token_type: 'Bearer',
          expires_in: 3600,
        })
      }
      if (body?.get('grant_type') === 'refresh_token') {
        refreshes += 1
        if (
          body.get('refresh_token') !== 'refresh-1' &&
          body.get('refresh_token') !== 'refresh-2'
        ) {
          return Response.json({ error: 'invalid_grant' }, { status: 400 })
        }
        return Response.json({
          access_token: `access-${refreshes + 1}`,
          ...(options.rotates ? { refresh_token: 'refresh-2' } : {}),
          expires_in: 3600,
        })
      }
      return Response.json({ error: 'unsupported_grant_type' }, { status: 400 })
    }
    // A well-known address it does not publish answers 404, as a real server
    // does; anything else is a mistake in the test.
    if (url.includes('/.well-known/')) return new Response('not found', { status: 404 })
    throw new Error(`the scripted server was asked something it does not answer: ${url}`)
  }
  return {
    fetch: asking,
    asked,
    get registrations() {
      return registrations
    },
    get refreshes() {
      return refreshes
    },
    set challenge(value: string | null) {
      challenge = value
    },
  }
}

/** A fixed source of randomness, so a test says exactly what was sent. */
const random = (bytes: number) => new Uint8Array(bytes).fill(7)

const NOW = 1_000_000_000_000
const now = () => NOW

/** The challenge off a sign-in URL, as the server would read it in a browser. */
function challengeOf(url: string): string {
  const challenge = new URL(url).searchParams.get('code_challenge')
  if (!challenge) throw new Error('the sign-in URL carried no challenge')
  return challenge
}

describe('pkce', () => {
  it('sends the S256 of the verifier, and never the verifier itself', () => {
    const pair = pkce(random)
    const expected = Buffer.from(createHash('sha256').update(pair.verifier).digest()).toString(
      'base64url',
    )
    expect(pair.challenge).toBe(expected)
    expect(pair.challenge).not.toBe(pair.verifier)
  })
})

describe('discovery', () => {
  it('reads the resource metadata first, then the authorization server’s own', async () => {
    const scripted = server()
    const found = await discover(SERVER, { fetch: scripted.fetch })
    expect(found.token_endpoint).toBe('https://auth.invalid/token')
    expect(scripted.asked.map((one) => one.url)).toEqual([
      'https://auth.invalid/.well-known/oauth-protected-resource/mcp',
      'https://auth.invalid/.well-known/oauth-authorization-server',
    ])
  })

  it('says why an address that answered was skipped, not just that it was', async () => {
    const scripted = server({ rubbish: true })
    const said = await discover(SERVER, { fetch: scripted.fetch }).catch((err: unknown) => err)
    expect((said as McpError).trouble).toBe('unavailable')
    expect((said as Error).message).toContain('does not publish where its sign-in is')
    expect((said as Error).message).toContain('not JSON')
  })

  it('says so in words where a server publishes nothing', async () => {
    const scripted = server({ publishes: false })
    const said = await discover(SERVER, { fetch: scripted.fetch }).catch((err: unknown) => err)
    expect(said).toBeInstanceOf(McpError)
    expect((said as McpError).trouble).toBe('unavailable')
    expect((said as Error).message).toContain('does not publish where its sign-in is')
  })
})

describe('a sign-in', () => {
  it('registers a client, and hands back an address with the challenge on it', async () => {
    const scripted = server()
    const store = memory()
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1:4311/callback',
      options: { fetch: scripted.fetch, now, random },
    })
    const url = new URL(begun.url)
    expect(url.origin + url.pathname).toBe('https://auth.invalid/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('client-1')
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4311/callback')
    expect(url.searchParams.get('state')).toBe(begun.state)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toBeTruthy()
    // The verifier is written down before the browser goes anywhere, and the
    // verifier itself never leaves this machine.
    expect(store.grant?.pending?.verifier).toBeTruthy()
    expect(begun.url).not.toContain(store.grant?.pending?.verifier ?? 'none')
    expect(scripted.registrations).toBe(1)
  })

  it('reuses the client it registered, rather than registering again', async () => {
    const scripted = server()
    const store = memory()
    const options = { fetch: scripted.fetch, now, random }
    await beginSignIn({ server: SERVER, store, redirectUri: 'http://127.0.0.1/cb', options })
    await beginSignIn({ server: SERVER, store, redirectUri: 'http://127.0.0.1/cb', options })
    expect(scripted.registrations).toBe(1)
  })

  it('registers again for a callback address the kept client is not bound to', async () => {
    const scripted = server()
    const store = memory()
    const options = { fetch: scripted.fetch, now, random }
    await beginSignIn({ server: SERVER, store, redirectUri: 'http://127.0.0.1/cb', options })
    const again = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'https://server.invalid/oauth/callback',
      options,
    })
    expect(scripted.registrations).toBe(2)
    expect(new URL(again.url).searchParams.get('client_id')).toBe('client-2')
  })

  it('finishes only against the state that was written down', async () => {
    const scripted = server()
    const store = memory()
    const options = { fetch: scripted.fetch, now, random }
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1/cb',
      options,
    })
    scripted.challenge = challengeOf(begun.url)
    const wrong = await finishSignIn({
      server: SERVER,
      store,
      code: 'code-1',
      state: 'somebody-else’s-state',
      options,
    }).catch((err: unknown) => err)
    expect(wrong).toBeInstanceOf(McpError)
    expect((wrong as McpError).trouble).toBe('refused')
    expect(store.grant?.tokens).toBeUndefined()

    const tokens = await finishSignIn({
      server: SERVER,
      store,
      code: 'code-1',
      state: begun.state,
      options,
    })
    expect(tokens.access_token).toBe('access-1')
    expect(store.grant?.tokens?.refresh_token).toBe('refresh-1')
    // A sign-in under way is single-use: finishing it clears the pending one.
    expect(store.grant?.pending).toBeUndefined()
  })

  it('refuses a callback for a sign-in that was never started', async () => {
    const scripted = server()
    const store = memory()
    const said = await finishSignIn({
      server: SERVER,
      store,
      code: 'code-1',
      state: 'anything',
      options: { fetch: scripted.fetch, now, random },
    }).catch((err: unknown) => err)
    expect((said as McpError).trouble).toBe('refused')
    expect((said as Error).message).toContain('no sign-in under way')
  })

  it('refuses a code whose verifier does not match the challenge', async () => {
    const scripted = server()
    const store = memory()
    const options = { fetch: scripted.fetch, now, random }
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1/cb',
      options,
    })
    // A challenge the verifier was not made from: the server says no.
    scripted.challenge = 'not-the-challenge'
    const said = await finishSignIn({
      server: SERVER,
      store,
      code: 'code-1',
      state: begun.state,
      options,
    }).catch((err: unknown) => err)
    expect((said as McpError).trouble).toBe('refused')
    expect(store.grant?.tokens).toBeUndefined()
  })
})

describe('the token to send', () => {
  const signed = async (scripted: ReturnType<typeof server>, store: OAuthStore) => {
    const options = { fetch: scripted.fetch, now, random }
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1/cb',
      options,
    })
    scripted.challenge = challengeOf(begun.url)
    await finishSignIn({ server: SERVER, store, code: 'code-1', state: begun.state, options })
    return options
  }

  it('is null where nobody has signed in', async () => {
    const scripted = server()
    expect(
      await accessToken({
        server: SERVER,
        store: memory(),
        options: { fetch: scripted.fetch, now },
      }),
    ).toBeNull()
  })

  it('is the signed-in token while it is live, and asks for nothing', async () => {
    const scripted = server()
    const store = memory()
    const options = await signed(scripted, store)
    const before = scripted.asked.length
    expect(await accessToken({ server: SERVER, store, options })).toBe('access-1')
    expect(scripted.asked.length).toBe(before)
  })

  it('refreshes an expired token, and keeps what the server answered', async () => {
    const scripted = server()
    const store = memory()
    const options = await signed(scripted, store)
    store.grant = {
      ...store.grant,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_at: NOW - 1000 },
    }
    expect(await accessToken({ server: SERVER, store, options })).toBe('access-2')
    expect(scripted.refreshes).toBe(1)
    expect(store.grant?.tokens?.access_token).toBe('access-2')
    expect(live(store.grant?.tokens, now)).toBe(true)
  })

  it('shares one refresh between two calls that both find it expired', async () => {
    const scripted = server()
    const store = memory()
    const options = await signed(scripted, store)
    store.grant = {
      ...store.grant,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_at: NOW - 1000 },
    }
    const both = await Promise.all([
      accessToken({ server: SERVER, store, options }),
      accessToken({ server: SERVER, store, options }),
    ])
    expect(both).toEqual(['access-2', 'access-2'])
    expect(scripted.refreshes).toBe(1)
  })

  it('keeps the old refresh token where the server rotates nothing', async () => {
    const scripted = server()
    const store = memory()
    const options = await signed(scripted, store)
    store.grant = {
      ...store.grant,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_at: NOW - 1000 },
    }
    await accessToken({ server: SERVER, store, options })
    expect(store.grant?.tokens?.refresh_token).toBe('refresh-1')
  })

  it('keeps the new refresh token where the server rotates it', async () => {
    const scripted = server({ rotates: true })
    const store = memory()
    const options = await signed(scripted, store)
    store.grant = {
      ...store.grant,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_at: NOW - 1000 },
    }
    await accessToken({ server: SERVER, store, options })
    expect(store.grant?.tokens?.refresh_token).toBe('refresh-2')
  })

  it('refreshes on demand, where a server refused a token that had not expired', async () => {
    const scripted = server()
    const store = memory()
    const options = await signed(scripted, store)
    expect(await renewAccess({ server: SERVER, store, options })).toBe('access-2')
    expect(scripted.refreshes).toBe(1)
  })

  it('says so where an expired token cannot be refreshed', async () => {
    const scripted = server()
    const store = memory()
    store.grant = {
      tokens: { access_token: 'access-1', expires_at: NOW - 1000 },
    }
    // Nothing to refresh with: the token is sent anyway, and the server's
    // refusal is the honest answer.
    expect(
      await accessToken({ server: SERVER, store, options: { fetch: scripted.fetch, now } }),
    ).toBe('access-1')
    const said = await renewAccess({
      server: SERVER,
      store,
      options: { fetch: scripted.fetch, now },
    }).catch((err: unknown) => err)
    expect((said as McpError).trouble).toBe('refused')
    expect((said as Error).message).toContain('sign in again')
  })
})
