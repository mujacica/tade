import { type Attached, subscriptionSecret } from '@tade/egress'

// A person's subscription the node holds and keeps current (design §10.2 step
// 5): Claude's `claude setup-token` token, which no refresh rotates and is
// attached as kept, and ChatGPT's refreshable `auth.json`. The decided answer
// to whose it is to refresh: **the node's, and only the node's**.
// It keeps each vendor's own credential under its person's name
// (`subscriptionSecret`), refreshes it here when its access token is about to
// end, keeps what the refresh gave in its place, and hands the egress proxy
// the current access token for each call (`ProxyOptions.subscription`). No
// box ever holds a refresh token, so no box's refresh rotates one and signs
// the others out.
//
// A vendor's credential is a port (R1): how to read one and how to refresh
// it, by vendor, in one registry (`REFRESHABLE`); a test hands in its own.

/** How a vendor's refreshable credential is read and kept current. */
export interface RefreshableCredential {
  /**
   * What a call attaches, where the kept credential is still good at `now`;
   * null where it must be refreshed first. Throws, in words, where what is
   * kept is not this vendor's credential at all.
   */
  current(kept: string, now: number): Attached | null
  /** The credential refreshed at the vendor: what is kept in its place, as one line. */
  refresh(kept: string, fetch: typeof globalThis.fetch, now: number): Promise<string>
}

/** How long before its access token ends a credential is refreshed. */
export const REFRESH_AHEAD_MS = 5 * 60_000

/** Codex's own interval, for a credential whose access token does not say when it ends. */
export const CODEX_REFRESH_EVERY_MS = 8 * 24 * 60 * 60_000

/** Where Codex refreshes a ChatGPT sign-in, and the client it signed in as. */
export const CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token'
export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'

/** A JWT's claims, or null where it is not one. Read, never verified: it is the vendor's to check. */
export function claimsOf(jwt: string): Record<string, unknown> | null {
  const part = jwt.split('.')[1]
  if (!part) return null
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null
  } catch (err) {
    // Not JSON is not a JWT; anything else is not ours to pass over.
    if (err instanceof SyntaxError) return null
    throw err
  }
}

interface CodexAuth {
  tokens: { id_token?: string; access_token: string; refresh_token: string; account_id?: string }
  last_refresh?: string
  [other: string]: unknown
}

function codexAuth(kept: string): CodexAuth {
  let auth: unknown
  try {
    auth = JSON.parse(kept)
  } catch {
    throw new Error('the Codex sign-in kept here is not JSON: sign in again')
  }
  const tokens = (auth as { tokens?: Record<string, unknown> } | null)?.tokens
  if (typeof tokens?.access_token !== 'string' || typeof tokens.refresh_token !== 'string')
    throw new Error('the Codex sign-in kept here has no ChatGPT tokens: sign in again')
  return auth as CodexAuth
}

/** The ChatGPT account a Codex sign-in is for: its own word, or its access token's. */
function accountOf(auth: CodexAuth): string | null {
  if (auth.tokens.account_id) return auth.tokens.account_id
  const said = claimsOf(auth.tokens.access_token)?.['https://api.openai.com/auth'] as
    | { chatgpt_account_id?: unknown }
    | undefined
  return typeof said?.chatgpt_account_id === 'string' ? said.chatgpt_account_id : null
}

/**
 * Codex signed in to ChatGPT: `auth.json`, its `tokens` refreshed at OpenAI's
 * token endpoint as Codex itself does, and the account it is for sent beside
 * the access token as Codex sends it.
 */
export function codexCredential(at: string = CODEX_TOKEN_URL): RefreshableCredential {
  return {
    current(kept, now) {
      const auth = codexAuth(kept)
      const exp = claimsOf(auth.tokens.access_token)?.exp
      const good =
        typeof exp === 'number'
          ? exp * 1000 - REFRESH_AHEAD_MS > now
          : now - Date.parse(auth.last_refresh ?? '') < CODEX_REFRESH_EVERY_MS
      if (!good) return null
      const account = accountOf(auth)
      return {
        token: auth.tokens.access_token,
        ...(account ? { headers: { 'chatgpt-account-id': account } } : {}),
      }
    },
    async refresh(kept, fetch, now) {
      const auth = codexAuth(kept)
      const res = await fetch(at, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: CODEX_CLIENT_ID,
          grant_type: 'refresh_token',
          refresh_token: auth.tokens.refresh_token,
          scope: 'openid profile email',
        }),
        signal: AbortSignal.timeout(30_000),
      })
      if (!res.ok)
        throw new Error(
          `OpenAI refused to refresh the Codex sign-in (${res.status}): sign in to Codex again`,
        )
      let got: Record<string, unknown> | null
      try {
        got = (await res.json()) as Record<string, unknown> | null
      } catch (cause) {
        throw new Error(
          `OpenAI answered a refresh of the Codex sign-in with something that is not JSON: ${(cause as Error).message}`,
        )
      }
      if (typeof got?.access_token !== 'string')
        throw new Error('OpenAI answered a refresh of the Codex sign-in with no access token')
      const tokens = { ...auth.tokens, access_token: got.access_token }
      if (typeof got.refresh_token === 'string') tokens.refresh_token = got.refresh_token
      if (typeof got.id_token === 'string') tokens.id_token = got.id_token
      return JSON.stringify({ ...auth, tokens, last_refresh: new Date(now).toISOString() })
    },
  }
}

/**
 * Claude on a Pro or Max plan: the year-long token `claude setup-token` printed,
 * attached as it is kept. Nothing refreshes it — it ends when its year does, or
 * its person revokes it, and the vendor's 401 then says so (`refusedSubscription`).
 */
export function claudeCredential(): RefreshableCredential {
  return {
    current(kept) {
      const token = kept.trim()
      if (!/^sk-ant-oat\d\d-[A-Za-z0-9_-]{20,}$/.test(token))
        throw new Error(
          'the Claude sign-in kept here is not a claude setup-token token: sign in again',
        )
      return { token }
    },
    async refresh() {
      throw new Error('a Claude setup-token token is never refreshed: sign in to Claude again')
    },
  }
}

/** Each vendor whose subscription the node attaches and keeps current, by `SUBSCRIPTIONS`' name. */
export const REFRESHABLE: Readonly<Record<string, RefreshableCredential>> = {
  anthropic: claudeCredential(),
  openai: codexCredential(),
}

export interface SubscriptionsOptions {
  /** A credential by name (`NodeOptions.secret`). */
  secret: (name: string) => string | undefined
  /** Where a refreshed credential is kept in place of the old (`NodeOptions.keep`). */
  keep?: (name: string, value: string) => void
  credentials?: Readonly<Record<string, RefreshableCredential>>
  fetch?: typeof globalThis.fetch
  now?: () => number
}

/** The node's subscriptions, each made current when a call needs it. */
export class Subscriptions {
  private readonly opts: SubscriptionsOptions
  /** A refresh going on, by the name it is kept under: one at a time, whoever asks. */
  private readonly refreshing = new Map<string, Promise<Attached>>()
  /**
   * What a refresh replaced and what it gave, by name: where the old one is
   * still what the node reads — its environment wins over what it keeps —
   * the new one is used rather than refreshing a rotated token again.
   */
  private readonly replaced = new Map<string, { was: string; now: string }>()

  constructor(opts: SubscriptionsOptions) {
    this.opts = opts
  }

  /** What a call on `person`'s subscription to `vendor` attaches; undefined where they have none here. */
  async attach(vendor: string, person: string | null): Promise<Attached | undefined> {
    const name = subscriptionSecret(person, vendor)
    const read = this.opts.secret(name)
    if (read === undefined) return undefined
    const swapped = this.replaced.get(name)
    const kept = swapped && swapped.was === read ? swapped.now : read
    const credential = (this.opts.credentials ?? REFRESHABLE)[vendor]
    if (!credential)
      throw new Error(`this node has no way to keep a subscription to ${vendor} current`)
    const now = (this.opts.now ?? Date.now)()
    const current = credential.current(kept, now)
    if (current) return current
    const going = this.refreshing.get(name)
    if (going) return going
    const refreshed = this.refresh(name, kept, credential, now).finally(() =>
      this.refreshing.delete(name),
    )
    this.refreshing.set(name, refreshed)
    return refreshed
  }

  private async refresh(
    name: string,
    kept: string,
    credential: RefreshableCredential,
    now: number,
  ): Promise<Attached> {
    const keep = this.opts.keep
    // A refresh rotates the refresh token: one whose answer cannot be kept loses the sign-in.
    if (!keep)
      throw new Error('this node cannot keep a credential, so it cannot refresh a subscription')
    const fresh = await credential.refresh(kept, this.opts.fetch ?? globalThis.fetch, now)
    keep(name, fresh)
    this.replaced.set(name, { was: this.opts.secret(name) ?? kept, now: fresh })
    const current = credential.current(fresh, now)
    if (!current) throw new Error('a subscription just refreshed is already out of date')
    return current
  }
}
