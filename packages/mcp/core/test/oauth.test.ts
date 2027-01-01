import { createHash } from 'node:crypto'
import {
  accessToken,
  beginSignIn,
  discover,
  exchange,
  finishSignIn,
  forgetSignIn,
  live,
  McpError,
  type OAuthGrant,
  type OAuthStore,
  pkce,
  register,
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
function memory(): OAuthStore & { grant: OAuthGrant | null; writes: number } {
  const held = { grant: null as OAuthGrant | null, writes: 0 }
  return {
    get grant() {
      return held.grant
    },
    set grant(value: OAuthGrant | null) {
      held.grant = value
    },
    get writes() {
      return held.writes
    },
    async read() {
      return held.grant
    },
    async write(_server, grant) {
      held.grant = grant
      held.writes += 1
    },
    async remove() {
      held.grant = null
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

  it('falls back past a non-document resource answer and incomplete authorization metadata', async () => {
    const asked: string[] = []
    const fetching: typeof fetch = async (input) => {
      const url = String(input)
      asked.push(url)
      if (url === 'https://auth.invalid/.well-known/oauth-protected-resource/mcp') {
        return Response.json(['not', 'a', 'document'])
      }
      if (url === 'https://auth.invalid/.well-known/oauth-authorization-server') {
        return Response.json({
          issuer: 'https://auth.invalid',
          authorization_endpoint: 'https://auth.invalid/authorize',
        })
      }
      if (url === 'https://auth.invalid/.well-known/openid-configuration') {
        return Response.json(METADATA)
      }
      return new Response('not found', { status: 404 })
    }

    expect(await discover(SERVER, { fetch: fetching })).toEqual(METADATA)
    expect(asked).toEqual([
      'https://auth.invalid/.well-known/oauth-protected-resource/mcp',
      'https://auth.invalid/.well-known/oauth-authorization-server',
      'https://auth.invalid/.well-known/openid-configuration',
    ])
  })

  it('refuses to guess where a server without an address signs in', async () => {
    let asked = false
    const fetching: typeof fetch = async () => {
      asked = true
      throw new Error('must not be asked')
    }
    await expect(discover({ ...SERVER, url: null }, { fetch: fetching })).rejects.toMatchObject({
      trouble: 'unavailable',
      message: 'hosted answers somewhere, and nothing says where',
    })
    expect(asked).toBe(false)
  })

  it('says which discovery lookup failed, rather than treating it as absent metadata', async () => {
    const fetching: typeof fetch = async () => {
      throw new Error('offline')
    }
    await expect(discover(SERVER, { fetch: fetching })).rejects.toMatchObject({
      trouble: 'unavailable',
      message: expect.stringContaining(
        'could not be looked up at https://auth.invalid/.well-known/oauth-protected-resource/mcp: offline',
      ),
    })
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

describe('registration', () => {
  it('refuses dynamic registration where the server publishes no endpoint', async () => {
    const fetching: typeof fetch = async () => {
      throw new Error('must not be asked')
    }
    const metadata = {
      issuer: METADATA.issuer,
      authorization_endpoint: METADATA.authorization_endpoint,
      token_endpoint: METADATA.token_endpoint,
    }
    await expect(
      register(SERVER, metadata, 'http://127.0.0.1/cb', { fetch: fetching }),
    ).rejects.toMatchObject({
      trouble: 'unsupported',
      message: expect.stringContaining('a client id has to be written down for it'),
    })
  })

  it('says when the registration endpoint cannot be reached', async () => {
    const fetching: typeof fetch = async () => {
      throw new Error('offline')
    }
    await expect(
      register(SERVER, METADATA, 'http://127.0.0.1/cb', { fetch: fetching }),
    ).rejects.toMatchObject({
      trouble: 'unavailable',
      message: 'hosted could not be registered: offline',
    })
  })

  it('refuses a registration the server answers no to', async () => {
    const fetching: typeof fetch = async () =>
      Response.json({ error: 'invalid_client_metadata' }, { status: 400 })
    await expect(
      register(SERVER, METADATA, 'http://127.0.0.1/cb', { fetch: fetching }),
    ).rejects.toMatchObject({
      trouble: 'refused',
      message: 'hosted would not register this Tade (400)',
    })
  })
})

describe('a token request', () => {
  it('uses Basic authentication for a confidential client and keeps its secret out of the form', async () => {
    const seen: { headers: Headers; body: URLSearchParams }[] = []
    const fetching: typeof fetch = async (_input, init) => {
      seen.push({
        headers: new Headers(init?.headers),
        body: new URLSearchParams(String(init?.body ?? '')),
      })
      return Response.json({ access_token: 'access-1' })
    }

    const tokens = await exchange(
      SERVER,
      METADATA,
      {
        client: { client_id: 'client-1', client_secret: 'secret' },
        code: 'code-1',
        verifier: 'verifier-1',
        redirectUri: 'http://127.0.0.1/cb',
      },
      { fetch: fetching, now },
    )

    expect(tokens.access_token).toBe('access-1')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.headers.get('authorization')).toBe('Basic Y2xpZW50LTE6c2VjcmV0')
    expect(seen[0]?.body.get('grant_type')).toBe('authorization_code')
    expect(seen[0]?.body.get('code')).toBe('code-1')
    expect(seen[0]?.body.get('code_verifier')).toBe('verifier-1')
    expect(seen[0]?.body.get('redirect_uri')).toBe('http://127.0.0.1/cb')
    expect(seen[0]?.body.get('client_id')).toBeNull()
    expect(seen[0]?.body.toString()).not.toContain('secret')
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
      scope: 'mcp.read',
      options: { fetch: scripted.fetch, now, random },
    })
    const url = new URL(begun.url)
    expect(url.origin + url.pathname).toBe('https://auth.invalid/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('client-1')
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4311/callback')
    expect(url.searchParams.get('scope')).toBe('mcp.read')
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

  it('refuses a callback whose sign-in took too long, without asking for a token', async () => {
    const scripted = server()
    const store = memory()
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1/cb',
      options: { fetch: scripted.fetch, now: () => NOW - 600_001, random },
    })
    const before = scripted.asked.length

    await expect(
      finishSignIn({
        server: SERVER,
        store,
        code: 'code-1',
        state: begun.state,
        options: { fetch: scripted.fetch, now, random },
      }),
    ).rejects.toMatchObject({
      trouble: 'refused',
      message: "hosted's sign-in took too long: start it again",
    })
    expect(scripted.asked.length).toBe(before)
    expect(store.grant?.tokens).toBeUndefined()
  })

  it('refuses a pending sign-in whose client and discovery metadata are gone', async () => {
    const scripted = server()
    const store = memory()
    store.grant = {
      pending: {
        state: 'state',
        verifier: 'verifier',
        redirect_uri: 'http://127.0.0.1/cb',
        at: NOW,
      },
    }

    await expect(
      finishSignIn({
        server: SERVER,
        store,
        code: 'code-1',
        state: 'state',
        options: { fetch: scripted.fetch, now, random },
      }),
    ).rejects.toMatchObject({
      trouble: 'unavailable',
      message: "hosted's sign-in lost where it was going",
    })
    expect(scripted.asked).toEqual([])
  })

  it('keeps a pending sign-in after a token lookup failure, so the callback can be retried', async () => {
    const scripted = server()
    const store = memory()
    const begun = await beginSignIn({
      server: SERVER,
      store,
      redirectUri: 'http://127.0.0.1/cb',
      options: { fetch: scripted.fetch, now, random },
    })
    scripted.challenge = challengeOf(begun.url)
    let fail = true
    const fetching: typeof fetch = async (input, init) => {
      if (fail && String(input) === METADATA.token_endpoint) {
        fail = false
        throw new Error('offline')
      }
      return scripted.fetch(input, init)
    }
    const options = { fetch: fetching, now, random }

    await expect(
      finishSignIn({ server: SERVER, store, code: 'code-1', state: begun.state, options }),
    ).rejects.toMatchObject({
      trouble: 'unavailable',
      message: 'hosted could not be asked for a token: offline',
    })
    expect(store.grant?.pending?.state).toBe(begun.state)
    expect(store.grant?.tokens).toBeUndefined()

    expect(
      await finishSignIn({ server: SERVER, store, code: 'code-1', state: begun.state, options }),
    ).toMatchObject({ access_token: 'access-1' })
    expect(store.grant?.pending).toBeUndefined()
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

describe('a live token', () => {
  it('is present, and expires within the refresh slack rather than at the exact expiry', () => {
    expect(live(undefined, now)).toBe(false)
    expect(live({ access_token: '' }, now)).toBe(false)
    expect(live({ access_token: 'access-1' }, now)).toBe(true)
    expect(live({ access_token: 'access-1', expires_at: NOW + 60_000 }, now)).toBe(false)
    expect(live({ access_token: 'access-1', expires_at: NOW + 60_001 }, now)).toBe(true)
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

  it('renews nothing where there is no grant or no usable token in it', async () => {
    const scripted = server()
    const store = memory()
    const options = { fetch: scripted.fetch, now }
    expect(await renewAccess({ server: SERVER, store, options })).toBeNull()

    store.grant = { tokens: { access_token: '' } }
    expect(await renewAccess({ server: SERVER, store, options })).toBeNull()
    expect(scripted.asked).toEqual([])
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

  it('keeps the old grant after a failed refresh and lets a later call retry', async () => {
    const scripted = server()
    const store = memory()
    const signedIn = await signed(scripted, store)
    store.grant = {
      ...store.grant,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_at: NOW - 1000 },
    }
    let fail = true
    const fetching: typeof fetch = async (input, init) => {
      if (fail && String(input) === METADATA.token_endpoint) {
        fail = false
        throw new Error('offline')
      }
      return scripted.fetch(input, init)
    }
    const options = { ...signedIn, fetch: fetching }

    await expect(accessToken({ server: SERVER, store, options })).rejects.toMatchObject({
      trouble: 'unavailable',
      message: 'hosted could not be asked to refresh: offline',
    })
    expect(store.grant?.tokens?.access_token).toBe('access-1')

    expect(await accessToken({ server: SERVER, store, options })).toBe('access-2')
    expect(scripted.refreshes).toBe(1)
    expect(store.grant?.tokens?.access_token).toBe('access-2')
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

describe('forgetting a sign-in', () => {
  it('writes nothing where there is no grant', async () => {
    const store = memory()
    await forgetSignIn(SERVER, store)
    expect(store.grant).toBeNull()
    expect(store.writes).toBe(0)
  })

  it('removes tokens and the pending callback, but keeps the client and discovery', async () => {
    const store = memory()
    const client = { client_id: 'client-1', redirect_uris: ['http://127.0.0.1/cb'] }
    store.grant = {
      client,
      metadata: METADATA,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1' },
      pending: {
        state: 'state',
        verifier: 'verifier',
        redirect_uri: 'http://127.0.0.1/cb',
        at: NOW,
      },
    }

    await forgetSignIn(SERVER, store)

    expect(store.grant).toEqual({ client, metadata: METADATA })
    expect(store.writes).toBe(1)
  })
})
