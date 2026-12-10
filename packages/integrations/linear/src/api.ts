import { IntegrationRefused, IntegrationUnreachable } from '@tade/integrations-core'

// Linear's GraphQL API, as much of it as the integration calls, over `fetch`,
// and the app's own token.
//
// **The token is the app's, not a person's** (`actor=app`): Tade answers in an
// agent session as itself. Either a token handed over as it is
// (`TADE_LINEAR_TOKEN`), or the app's client id and secret, traded for one with
// the client-credentials grant and traded again before it runs out, or once
// when Linear says it is no good — so nothing has to be written back, which a
// refresh token that replaces itself would need.
//
// **Any GraphQL error is a refusal in Linear's own word** (`IntegrationRefused`):
// the first error's `extensions.code`, else its `extensions.type`, else its
// message — whatever it is. Nothing branches on which word it was but a rate
// limit, because Linear publishes no table of them.
//
// **A rate limit is HTTP 400 with `RATELIMITED`, not 429** (Linear's own
// rate-limiting page; a 429 is taken the same way), and says when it clears in
// `X-RateLimit-Requests-Reset` / `-Complexity-Reset`, in epoch milliseconds,
// with no `Retry-After`. The later of the two is waited, up to `RETRIES` times
// and never longer than `LONGEST_WAIT_MS` a wait; past either, it is a refusal
// (`ratelimited`) somebody hears about.

export const LINEAR_GRAPHQL = 'https://api.linear.app/graphql'
export const LINEAR_TOKEN = 'https://api.linear.app/oauth/token'

/**
 * What the app asks of the workspace: to read and write, to be delegated
 * issues and to be mentioned (Linear's agent scopes, which only an `actor=app`
 * install may ask for).
 */
export const AGENT_SCOPES = ['read', 'write', 'app:assignable', 'app:mentionable'] as const

/** How many times a call Linear rate-limited is tried again. */
export const RETRIES = 3

/** The longest one wait for Linear's reset may be; past it, the call is refused. */
export const LONGEST_WAIT_MS = 30_000

/** How long one call may take before Linear counts as unreachable. */
export const CALL_MS = 10_000

/** How long before a client-credentials token runs out it is traded for the next. */
export const RENEW_BEFORE_MS = 3_600_000

/** The app's token, as it was handed over, or the app's own credentials to mint one with. */
export type LinearAuth = { token: string } | { clientId: string; clientSecret: string }

export interface LinearApiOptions {
  /** Where Linear's GraphQL API is; Linear's own unless a test points it at a fake. */
  graphql?: string
  /** Where a token is minted; Linear's own unless a test points it at a fake. */
  token?: string
  fetch?: typeof fetch
  /** How a reset is waited, for a test that counts rather than sleeps. */
  sleep?: (ms: number) => Promise<void>
  clock?: () => number
}

type Json = Record<string, unknown>

const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

/** Linear's word for an answer that carried errors: the first one's code, type or message. */
function wordOf(body: Json | null, status: number): string | null {
  const first = obj(Array.isArray(body?.errors) ? body.errors[0] : null)
  if (first === null) return status >= 400 ? `http_${status}` : null
  const extensions = obj(first.extensions)
  for (const said of [extensions?.code, extensions?.type, first.message])
    if (typeof said === 'string' && said.trim() !== '') return said.trim()
  return `http_${status}`
}

/** Whether a word is Linear saying slow down, in either spelling its material uses. */
const limited = (word: string) => /^rate[\s_-]?limited$/i.test(word)

/** Whether a word is Linear saying the token is no good. */
const unauthorised = (word: string, status: number) =>
  status === 401 || /^authentication[\s_-]?error$/i.test(word)

export class LinearApi {
  private readonly auth: LinearAuth
  private readonly graphql: string
  private readonly tokenUrl: string
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly clock: () => number
  private held: { token: string; until: number } | null
  private minting: Promise<string> | null = null
  /** Every wait a rate limit made, in ms, newest last. */
  readonly waited: number[] = []
  /** How many tokens were minted: a test reads that one was traded again. */
  minted = 0

  constructor(auth: LinearAuth, opts: LinearApiOptions = {}) {
    this.auth = auth
    this.graphql = opts.graphql ?? LINEAR_GRAPHQL
    this.tokenUrl = opts.token ?? LINEAR_TOKEN
    this.fetch = opts.fetch ?? fetch
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.clock = opts.clock ?? Date.now
    this.held = 'token' in auth ? { token: auth.token, until: Number.POSITIVE_INFINITY } : null
  }

  /** The token to call with: the one held, or a new one where it is about to run out. */
  private token(again = false): Promise<string> {
    const auth = this.auth
    if ('token' in auth) return Promise.resolve(auth.token)
    if (!again && this.held && this.held.until - this.clock() > RENEW_BEFORE_MS)
      return Promise.resolve(this.held.token)
    this.minting ??= this.mint(auth).finally(() => {
      this.minting = null
    })
    return this.minting
  }

  private async mint(auth: { clientId: string; clientSecret: string }): Promise<string> {
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
      scope: AGENT_SCOPES.join(','),
    })
    let res: Response
    try {
      res = await this.fetch(this.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(CALL_MS),
      })
    } catch (cause) {
      throw new IntegrationUnreachable('linear', `oauth/token: ${words(cause)}`)
    }
    const body = await jsonOf(res, 'oauth/token')
    const token = typeof body?.access_token === 'string' ? body.access_token : null
    if (!res.ok || token === null) {
      const said =
        typeof body?.error === 'string' && body.error !== '' ? body.error : `http_${res.status}`
      throw new IntegrationRefused('linear', 'oauth/token', said)
    }
    const seconds = typeof body?.expires_in === 'number' ? body.expires_in : 0
    this.held = {
      token,
      // A token that says nothing of when it runs out is traded again within the hour.
      until: this.clock() + (seconds > 0 ? seconds * 1000 : RENEW_BEFORE_MS + 60_000),
    }
    this.minted += 1
    return token
  }

  /**
   * One GraphQL operation, named as Linear's own documentation names it: its
   * `data` where Linear answered without errors, a refusal in its word where
   * it did not.
   */
  async call(name: string, query: string, variables: Json = {}): Promise<Json> {
    let renewed = false
    for (let attempt = 0; ; attempt++) {
      const token = await this.token()
      let res: Response
      try {
        res = await this.fetch(this.graphql, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query, variables, operationName: name }),
          signal: AbortSignal.timeout(CALL_MS),
        })
      } catch (cause) {
        throw new IntegrationUnreachable('linear', `${name}: ${words(cause)}`)
      }
      const body = await jsonOf(res, name)
      const said = wordOf(body, res.status)
      if (said === null) return obj(body?.data) ?? {}
      if (limited(said) || res.status === 429) {
        const resets = ['x-ratelimit-requests-reset', 'x-ratelimit-complexity-reset']
          .map((header) => Number(res.headers.get(header) ?? ''))
          .filter((at) => Number.isFinite(at) && at > 0)
        const ms = Math.max(1_000, ...resets.map((at) => at - this.clock()))
        if (attempt >= RETRIES || ms > LONGEST_WAIT_MS)
          throw new IntegrationRefused('linear', name, 'ratelimited')
        this.waited.push(ms)
        await this.sleep(ms)
        continue
      }
      // A minted token Linear will not take any more is traded once for the next.
      if (unauthorised(said, res.status) && !renewed && !('token' in this.auth)) {
        renewed = true
        this.held = null
        await this.token(true)
        continue
      }
      throw new IntegrationRefused('linear', name, said)
    }
  }
}

/** A body Linear answered, read: one that is not JSON is Linear not answering as itself. */
async function jsonOf(res: Response, doing: string): Promise<Json | null> {
  try {
    return obj(await res.json())
  } catch {
    throw new IntegrationUnreachable('linear', `${doing} answered HTTP ${res.status} with no JSON`)
  }
}

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
