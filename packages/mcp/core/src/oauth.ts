import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto'
import { McpError, type ServerDeclaration } from './port.ts'

// Sign-in for a hosted MCP server: authorization code with PKCE, dynamic
// client registration, and refresh.
//
// Re-written for Tade from Junior's working client —
// getsentry/junior@f6836eb:packages/junior/src/chat/mcp/oauth-provider.ts,
// oauth.ts, token-refresh.ts and auth-store.ts — which is tied to its Redis
// state, its plugin catalogue and its per-thread auth sessions. Nothing here
// is copied; what is kept is the shape of the flow and two decisions that
// were worth keeping:
//
//   **A public client, so PKCE is the whole of the secret.** The client
//   registers with `token_endpoint_auth_method: "none"` and no secret of its
//   own: there is nothing in Tade's process worth stealing, and the code
//   verifier is what proves the callback came back to the same client that
//   started the sign-in.
//
//   **A refresh is one at a time, per person and server.** Two calls that
//   both find an expired token must not both refresh: the second would
//   rotate the refresh token out from under the first and strand it
//   (Junior's token-refresh.ts takes a lock for exactly this). Here the
//   in-flight refresh is shared instead of locked, which is the same promise
//   without a store to lock in.
//
// Tade's own rules hold throughout. A token is a secret, kept where this
// Tade keeps secrets — `config.yaml` on one person's machine, `users/<id>/`
// on a team server, through the `OAuthStore` port below — and never in the
// journal, a lane's spec or telemetry. `fetch`, the clock and the randomness
// are handed in, so the whole flow is tested against a server written down
// in the test and never against the network.

/** What a token endpoint answered, in the words the OAuth RFCs use. */
export interface OAuthTokens {
  access_token: string
  refresh_token?: string
  token_type?: string
  scope?: string
  /** When the access token stops being accepted, in ms since the epoch. */
  expires_at?: number
}

/** A client registration, from dynamic client registration or a person's own. */
export interface OAuthClient {
  client_id: string
  client_secret?: string
  /**
   * The redirect URIs the registration is bound to, as the server answered
   * them. A client registered for one callback is not used for another: the
   * authorization server would refuse the redirect, so a new one is
   * registered instead.
   */
  redirect_uris?: readonly string[]
}

/** The authorization server's own description of itself (RFC 8414). */
export interface OAuthServerMetadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint?: string
  scopes_supported?: readonly string[]
  code_challenge_methods_supported?: readonly string[]
  grant_types_supported?: readonly string[]
}

/** Everything one person's sign-in with one server left behind. */
export interface OAuthGrant {
  /** The client this Tade registered as, kept so the next sign-in reuses it. */
  client?: OAuthClient
  /** What the authorization server said about itself, kept so discovery is not repeated. */
  metadata?: OAuthServerMetadata
  tokens?: OAuthTokens
  /**
   * A sign-in under way: what its callback is checked against. Kept beside
   * the grant rather than in memory so a callback that arrives after a
   * restart still finds its verifier.
   */
  pending?: { state: string; verifier: string; redirect_uri: string; at: number }
}

/**
 * Where a person's sign-in with one server is kept.
 *
 * On one person's Tade it is `config.yaml`, like every key; on a team server
 * it is that person's alone, under `users/<id>/`. Whichever it is, the store
 * is the only reader and the only writer of the grant — the transport asks
 * here, and nobody else holds a copy.
 */
export interface OAuthStore {
  read(server: ServerDeclaration, user?: string): Promise<OAuthGrant | null>
  write(server: ServerDeclaration, grant: OAuthGrant, user?: string): Promise<void>
  /** Delete the whole kept grant, not just its tokens, for one server and user. */
  remove(server: ServerDeclaration, user?: string): Promise<void>
}

/** What the flow needs from the world, handed in rather than imported. */
export interface OAuthFlowOptions {
  fetch: typeof fetch
  now?: () => number
  /** 32 random bytes, for the verifier and the state. The tests hand in a fixed one. */
  random?: (bytes: number) => Uint8Array
  /** What the client registers itself as. */
  clientName?: string
}

/** How long before an access token's expiry it is treated as already gone. */
const EXPIRY_SLACK_MS = 60_000

/** A sign-in's state and verifier are single-use and short-lived. */
const PENDING_MS = 10 * 60_000

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

/** A PKCE pair: the verifier stays here, the S256 challenge goes to the server. */
export function pkce(random: (bytes: number) => Uint8Array = nodeRandomBytes): {
  verifier: string
  challenge: string
} {
  const verifier = base64url(random(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}

/** What a client registers itself as: a public client, authorization code and refresh. */
export function clientMetadata(redirectUri: string, clientName = 'Tade') {
  return {
    client_name: clientName,
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

/** The well-known address for a document about `url`, with the path inserted (RFC 8414 §3.1). */
function wellKnown(url: string, name: string): string {
  const at = new URL(url)
  const path = at.pathname.replace(/\/$/, '')
  return `${at.origin}/.well-known/${name}${path}`
}

/**
 * A JSON document out of an answer, or a refusal that says what came back
 * instead. A body that is not JSON is not a document, and reading it as an
 * empty one would send a person hunting for a sign-in page that a broken
 * answer hid.
 */
async function jsonOf(url: string, response: Response): Promise<Record<string, unknown>> {
  let read: unknown
  try {
    read = await response.json()
  } catch {
    throw new McpError('refused', `${url} answered ${response.status} with a body that is not JSON`)
  }
  if (read === null || typeof read !== 'object' || Array.isArray(read)) {
    throw new McpError(
      'refused',
      `${url} answered ${response.status} with something that is not a document`,
    )
  }
  return read as Record<string, unknown>
}

function stringOf(read: Record<string, unknown>, key: string): string | undefined {
  const value = read[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function stringsOf(read: Record<string, unknown>, key: string): readonly string[] | undefined {
  const value = read[key]
  return Array.isArray(value) && value.every((one) => typeof one === 'string')
    ? (value as string[])
    : undefined
}

/** The authorization server's metadata, read out of what it published. Null where it did not. */
function metadataOf(read: Record<string, unknown>): OAuthServerMetadata | null {
  const issuer = stringOf(read, 'issuer')
  const authorization = stringOf(read, 'authorization_endpoint')
  const token = stringOf(read, 'token_endpoint')
  if (!issuer || !authorization || !token) return null
  return {
    issuer,
    authorization_endpoint: authorization,
    token_endpoint: token,
    ...(stringOf(read, 'registration_endpoint')
      ? { registration_endpoint: stringOf(read, 'registration_endpoint') }
      : {}),
    ...(stringsOf(read, 'scopes_supported')
      ? { scopes_supported: stringsOf(read, 'scopes_supported') }
      : {}),
    ...(stringsOf(read, 'code_challenge_methods_supported')
      ? { code_challenge_methods_supported: stringsOf(read, 'code_challenge_methods_supported') }
      : {}),
    ...(stringsOf(read, 'grant_types_supported')
      ? { grant_types_supported: stringsOf(read, 'grant_types_supported') }
      : {}),
  }
}

/**
 * Where the server's sign-in is, discovered rather than guessed.
 *
 * The resource metadata (RFC 9728) names the authorization servers; their
 * metadata (RFC 8414) names the endpoints. A server that publishes neither
 * is one Tade cannot sign into, and says so rather than sending a person to
 * an address somebody typed into a document.
 */
export async function discover(
  server: ServerDeclaration,
  options: Pick<OAuthFlowOptions, 'fetch'>,
): Promise<OAuthServerMetadata> {
  if (!server.url) {
    throw new McpError('unavailable', `${server.name} answers somewhere, and nothing says where`)
  }
  const { fetch } = options
  const asked: string[] = []
  /** Why an address that answered was skipped, kept for the message below. */
  const skipped: string[] = []
  const get = async (url: string): Promise<Record<string, unknown> | null> => {
    asked.push(url)
    const response = await fetch(url, { headers: { accept: 'application/json' } }).catch(
      (err: unknown) => {
        // A look that failed is not a look that found nothing: it is said as
        // that, with the address it failed at.
        throw new McpError(
          'unavailable',
          `${server.name}'s sign-in could not be looked up at ${url}: ${err instanceof Error ? err.message : String(err)}`,
        )
      },
    )
    if (!response.ok) return null
    return jsonOf(url, response).catch((err: unknown) => {
      // A well-known address that answers something that is not a document
      // does not publish one: the next address is tried, and the reason is
      // kept rather than dropped, so the message below says why nowhere
      // answered. Anything else is thrown, as it was said.
      if (err instanceof McpError && err.trouble === 'refused') {
        skipped.push(err.message)
        return null
      }
      throw err
    })
  }

  // The resource's own document first: it is the one that says which
  // authorization server this resource trusts, which is not always the host
  // the resource answers on.
  const resource = await get(wellKnown(server.url, 'oauth-protected-resource'))
  const servers = resource ? stringsOf(resource, 'authorization_servers') : undefined
  const issuers = servers && servers.length > 0 ? servers : [new URL(server.url).origin]
  for (const issuer of issuers) {
    for (const name of ['oauth-authorization-server', 'openid-configuration']) {
      const read = await get(wellKnown(issuer, name))
      const found = read ? metadataOf(read) : null
      if (found) return found
    }
  }
  throw new McpError(
    'unavailable',
    `${server.name} does not publish where its sign-in is (tried ${asked.join(', ')}${skipped.length > 0 ? `; ${skipped.join('; ')}` : ''})`,
  )
}

/**
 * Register this Tade as a client, or answer the registration already kept.
 *
 * Dynamic client registration is tried only where the server publishes an
 * endpoint for it; a server that does not is one a person registers a client
 * with by hand, and the failure says that rather than pretending to try.
 */
export async function register(
  server: ServerDeclaration,
  metadata: OAuthServerMetadata,
  redirectUri: string,
  options: Pick<OAuthFlowOptions, 'fetch' | 'clientName'>,
): Promise<OAuthClient> {
  if (!metadata.registration_endpoint) {
    throw new McpError(
      'unsupported',
      `${server.name} takes no dynamic client registration: a client id has to be written down for it`,
    )
  }
  const response = await options
    .fetch(metadata.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(clientMetadata(redirectUri, options.clientName)),
    })
    .catch((err: unknown) => {
      throw new McpError(
        'unavailable',
        `${server.name} could not be registered: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  const read = await jsonOf(metadata.registration_endpoint, response)
  const id = stringOf(read, 'client_id')
  if (!response.ok || !id) {
    throw new McpError(
      'refused',
      `${server.name} would not register this Tade (${response.status})`,
    )
  }
  const secret = stringOf(read, 'client_secret')
  const redirects = stringsOf(read, 'redirect_uris')
  return {
    client_id: id,
    ...(secret ? { client_secret: secret } : {}),
    ...(redirects ? { redirect_uris: redirects } : {}),
  }
}

/** Whether a kept client may be used for this callback address. */
function allows(client: OAuthClient, redirectUri: string): boolean {
  return !client.redirect_uris || client.redirect_uris.includes(redirectUri)
}

/** The address a person's browser is sent to, with the PKCE challenge on it. */
export function authorizationUrl(
  metadata: OAuthServerMetadata,
  input: {
    client: OAuthClient
    redirectUri: string
    state: string
    challenge: string
    scope?: string
  },
): string {
  const url = new URL(metadata.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.client.client_id)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('state', input.state)
  url.searchParams.set('code_challenge', input.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (input.scope) url.searchParams.set('scope', input.scope)
  return url.toString()
}

/** How a token request proves which client is asking. */
function clientProof(client: OAuthClient, body: URLSearchParams): Record<string, string> {
  // A public client proves itself with its id in the body; one the server
  // gave a secret to uses it, and the secret never travels in a URL.
  if (client.client_secret) {
    return {
      authorization: `Basic ${Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64')}`,
    }
  }
  body.set('client_id', client.client_id)
  return {}
}

/** A token endpoint's answer, read defensively: an unknown shape is a refusal said in words. */
async function tokensOf(
  server: ServerDeclaration,
  url: string,
  response: Response,
  now: () => number,
): Promise<OAuthTokens> {
  const read = await jsonOf(url, response)
  const access = stringOf(read, 'access_token')
  if (!response.ok || !access) {
    const said = stringOf(read, 'error_description') ?? stringOf(read, 'error')
    throw new McpError(
      'refused',
      `${server.name} would not give a token (${response.status})${said ? `: ${said}` : ''}`,
    )
  }
  const refresh = stringOf(read, 'refresh_token')
  const expires = Number(read.expires_in)
  return {
    access_token: access,
    ...(refresh ? { refresh_token: refresh } : {}),
    ...(stringOf(read, 'token_type') ? { token_type: stringOf(read, 'token_type') } : {}),
    ...(stringOf(read, 'scope') ? { scope: stringOf(read, 'scope') } : {}),
    ...(Number.isFinite(expires) && expires > 0 ? { expires_at: now() + expires * 1000 } : {}),
  }
}

/** Swap an authorization code for tokens, with the verifier that started the sign-in. */
export async function exchange(
  server: ServerDeclaration,
  metadata: OAuthServerMetadata,
  input: { client: OAuthClient; code: string; verifier: string; redirectUri: string },
  options: Pick<OAuthFlowOptions, 'fetch' | 'now'>,
): Promise<OAuthTokens> {
  const now = options.now ?? Date.now
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  })
  const response = await options
    .fetch(metadata.token_endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        ...clientProof(input.client, body),
      },
      body: body.toString(),
    })
    .catch((err: unknown) => {
      throw new McpError(
        'unavailable',
        `${server.name} could not be asked for a token: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  return tokensOf(server, metadata.token_endpoint, response, now)
}

/** Trade a refresh token for a new access token. The server may rotate the refresh token. */
export async function refresh(
  server: ServerDeclaration,
  metadata: OAuthServerMetadata,
  input: { client: OAuthClient; refreshToken: string },
  options: Pick<OAuthFlowOptions, 'fetch' | 'now'>,
): Promise<OAuthTokens> {
  const now = options.now ?? Date.now
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
  })
  const response = await options
    .fetch(metadata.token_endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        ...clientProof(input.client, body),
      },
      body: body.toString(),
    })
    .catch((err: unknown) => {
      throw new McpError(
        'unavailable',
        `${server.name} could not be asked to refresh: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  const tokens = await tokensOf(server, metadata.token_endpoint, response, now)
  // A server that rotates nothing keeps the old refresh token; one that does
  // sends a new one. Either way the kept grant holds the live one.
  return { ...tokens, refresh_token: tokens.refresh_token ?? input.refreshToken }
}

/** Whether an access token is still worth sending. */
export function live(tokens: OAuthTokens | undefined, now: () => number = Date.now): boolean {
  if (!tokens?.access_token) return false
  if (tokens.expires_at === undefined) return true
  return tokens.expires_at - now() > EXPIRY_SLACK_MS
}

/** The same state, compared without leaking how much of it matched. */
function sameState(given: string, kept: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(kept)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Start a sign-in: discover, register if there is no client kept, and answer
 * the address the person's browser is sent to. The verifier and state are
 * written down before the browser goes anywhere, so the callback can be
 * checked against them.
 */
export async function beginSignIn(input: {
  server: ServerDeclaration
  store: OAuthStore
  user?: string
  /** Where the authorization server sends the person back to. */
  redirectUri: string
  scope?: string
  options?: OAuthFlowOptions
}): Promise<{ url: string; state: string }> {
  const { server, store, user, redirectUri } = input
  const options = input.options ?? { fetch }
  const now = options.now ?? Date.now
  const random = options.random ?? nodeRandomBytes
  const kept = (await store.read(server, user)) ?? {}
  const metadata = kept.metadata ?? (await discover(server, options))
  // A client is bound to the redirect URIs it registered with: one kept from
  // another callback address is registered again rather than sent a redirect
  // the server would refuse.
  const client =
    kept.client && allows(kept.client, redirectUri)
      ? kept.client
      : await register(server, metadata, redirectUri, options)
  const pair = pkce(random)
  const state = bytesToHex(random(16))
  await store.write(
    server,
    {
      ...kept,
      client,
      metadata,
      pending: { state, verifier: pair.verifier, redirect_uri: redirectUri, at: now() },
    },
    user,
  )
  return {
    url: authorizationUrl(metadata, {
      client,
      redirectUri,
      state,
      challenge: pair.challenge,
      ...(input.scope ? { scope: input.scope } : {}),
    }),
    state,
  }
}

/**
 * Finish a sign-in from its callback: the state must be the one that was
 * written down, and the code is swapped with the verifier beside it. A
 * callback that matches nothing kept is refused rather than exchanged — a
 * state somebody else started is a login CSRF, and the answer to it is no.
 */
export async function finishSignIn(input: {
  server: ServerDeclaration
  store: OAuthStore
  user?: string
  code: string
  state: string
  options?: OAuthFlowOptions
}): Promise<OAuthTokens> {
  const { server, store, user } = input
  const options = input.options ?? { fetch }
  const now = options.now ?? Date.now
  const kept = await store.read(server, user)
  const pending = kept?.pending
  if (!kept || !pending) {
    throw new McpError('refused', `${server.name} has no sign-in under way to finish`)
  }
  if (!sameState(input.state, pending.state)) {
    throw new McpError('refused', `${server.name} answered a sign-in that was not started here`)
  }
  if (now() - pending.at > PENDING_MS) {
    throw new McpError('refused', `${server.name}'s sign-in took too long: start it again`)
  }
  if (!kept.metadata || !kept.client) {
    throw new McpError('unavailable', `${server.name}'s sign-in lost where it was going`)
  }
  const tokens = await exchange(
    server,
    kept.metadata,
    {
      client: kept.client,
      code: input.code,
      verifier: pending.verifier,
      redirectUri: pending.redirect_uri,
    },
    options,
  )
  const { pending: _used, ...rest } = kept
  await store.write(server, { ...rest, tokens }, user)
  return tokens
}

/** In-flight refreshes, by person and server, so two calls share one. */
const refreshing = new Map<string, Promise<OAuthTokens>>()

/**
 * Refresh a kept grant, once at a time for this person and server.
 *
 * Two calls that both find an expired token must not both refresh: the
 * second would rotate the refresh token out from under the first and strand
 * it. Sharing the in-flight promise is the same promise Junior's
 * token-refresh.ts keeps with a lock, without a store to lock in. The grant
 * is read again before it is written, so a sign-in that finished while the
 * refresh was away is not overwritten by it.
 */
async function refreshKept(input: {
  server: ServerDeclaration
  store: OAuthStore
  user?: string
  kept: OAuthGrant
  options: OAuthFlowOptions
}): Promise<OAuthTokens> {
  const { server, store, user, kept, options } = input
  const tokens = kept.tokens
  if (!tokens?.refresh_token || !kept.metadata || !kept.client) {
    throw new McpError(
      'refused',
      `${server.name}'s sign-in has expired and cannot be refreshed: sign in again`,
    )
  }
  const key = `${user ?? ''}:${server.name}`
  const already = refreshing.get(key)
  if (already) return already
  const mine = refresh(
    server,
    kept.metadata,
    { client: kept.client, refreshToken: tokens.refresh_token },
    options,
  )
    .then(async (next) => {
      const latest = (await store.read(server, user)) ?? kept
      await store.write(server, { ...latest, tokens: next }, user)
      return next
    })
    .finally(() => {
      refreshing.delete(key)
    })
  refreshing.set(key, mine)
  return mine
}

/**
 * The access token to send, refreshing it first where it has expired.
 *
 * Null where nobody has signed in: that is not an error here, it is the
 * answer the page turns into "sign in". An expired token is refreshed first;
 * one with nothing to refresh it is sent anyway, where there is one to send.
 */
export async function accessToken(input: {
  server: ServerDeclaration
  store: OAuthStore
  user?: string
  options?: OAuthFlowOptions
}): Promise<string | null> {
  const { server, store, user } = input
  const options = input.options ?? { fetch }
  const now = options.now ?? Date.now
  const kept = await store.read(server, user)
  const tokens = kept?.tokens
  if (!tokens) return null
  if (live(tokens, now)) return tokens.access_token
  if (tokens.refresh_token && kept?.metadata && kept.client) {
    return (await refreshKept({ server, store, user, kept, options })).access_token
  }
  // An expired token with nothing to refresh it is sent anyway, where there
  // is one to send: the server's refusal is the honest answer, and the caller
  // turns it into "sign in again".
  return tokens.access_token || null
}

/**
 * The access token again, whether or not it has expired: what a server that
 * refused the one it was sent needs. Null where nobody has signed in.
 */
export async function renewAccess(input: {
  server: ServerDeclaration
  store: OAuthStore
  user?: string
  options?: OAuthFlowOptions
}): Promise<string | null> {
  const { server, store, user } = input
  const options = input.options ?? { fetch }
  const kept = await store.read(server, user)
  if (!kept?.tokens || (!kept.tokens.access_token && !kept.tokens.refresh_token)) return null
  return (await refreshKept({ server, store, user, kept, options })).access_token
}

/** Forget a sign-in: the tokens, and the pending one if there is one. */
export async function forgetSignIn(
  server: ServerDeclaration,
  store: OAuthStore,
  user?: string,
): Promise<void> {
  const kept = await store.read(server, user)
  if (!kept) return
  const { tokens: _tokens, pending: _pending, ...rest } = kept
  await store.write(server, rest, user)
}
