import { DocumentSourceRefused } from '@tade/integrations-core'

// Confluence Cloud's REST API v2, as much of it as the knowledge layer calls,
// over `fetch` (design §5.5, phase 7): one site, read as one Atlassian account
// with an API token, so exactly the spaces and pages that account may read.
//
// **Basic auth, `email:api_token`**, which is how Atlassian says a script
// outside its marketplace reaches Cloud: no app to install, nothing for a
// self-hosted server to register. The token is only ever in the header — never
// in a path, an error or a word said back — because a refusal is written down
// and said to a person.
//
// **Ten requests a second, ASSUMED.** Atlassian publishes no per-second figure
// for v2: its limits are a cost per request against a points budget per hour,
// varying by plan and endpoint. Ten is a pace that keeps a reconcile of a few
// thousand pages well inside what a person's own browsing costs, and a `429`
// past it is waited out by its `Retry-After`, a few times and never long, then
// refused in the word `rate_limited`.
//
// **Any error is a refusal in Confluence's own word** (`DocumentSourceRefused`):
// the first of the body's `errors[].code`, else its `code` or `message` when
// that is a word, else `http_<status>`. A `404` is `NotFound` — a page this
// account may not read answers exactly as one that was never there.

/** Atlassian publishes no per-second limit for v2 (ASSUMED; its limits are cost-based): ten keeps well inside it. */
export const CONFLUENCE_PER_SECOND = 10

/** How many times a call Confluence rate-limited is tried again. */
export const RETRIES = 3

/** The longest one wait for Confluence's `Retry-After` may be; past it, the call is refused. */
export const LONGEST_WAIT_MS = 30_000

/** How long one call may take before Confluence counts as not answering. */
export const CALL_MS = 20_000

export type Json = Record<string, unknown>

export const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

/**
 * A Confluence Cloud site as Tade keeps it — `https://acme.atlassian.net`, no
 * path — from however it was said: `acme`, `acme.atlassian.net`, a link into
 * it. Null for anything that is not one, and for `http:`, since the account's
 * token goes in every request's header.
 */
export function confluenceSite(said: string): string | null {
  const trimmed = said.trim().replace(/\/+$/, '')
  if (trimmed === '') return null
  if (/^[a-z0-9][a-z0-9-]*$/i.test(trimmed)) return `https://${trimmed.toLowerCase()}.atlassian.net`
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch (unread) {
    if (!(unread instanceof TypeError)) throw unread
    return null
  }
  if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password)
    return null
  return url.origin
}

export interface ConfluenceApiOptions {
  /** The site: `https://acme.atlassian.net`, or however `confluenceSite` reads it. */
  site: string
  /** The Atlassian account the token is for. */
  email: string
  /** That account's API token. */
  token: string
  /** Where the API is; the site's own `/wiki/api/v2` unless a test points it at a fake. */
  base?: string
  fetch?: typeof fetch
  /** Requests a second; ten unless said. */
  perSecond?: number
  /** How a wait is waited, for a test that counts rather than sleeps. */
  sleep?: (ms: number) => Promise<void>
  clock?: () => number
}

/** Confluence said the thing is not there for this account: deleted, or not readable by it. */
export class NotFound extends Error {
  constructor(path: string) {
    super(`confluence has nothing at ${path} for this account`)
    this.name = 'NotFound'
  }
}

export class ConfluenceApi {
  readonly site: string
  private readonly base: string
  private readonly auth: string
  private readonly fetchImpl: typeof fetch
  readonly perSecond: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly clock: () => number
  /** When the next request may start: each waits its turn behind the one before. */
  private next = 0

  constructor(opts: ConfluenceApiOptions) {
    const site = confluenceSite(opts.site)
    if (site === null) throw new Error(`"${opts.site}" is not a Confluence Cloud site`)
    this.site = site
    this.base = (opts.base ?? `${site}/wiki/api/v2`).replace(/\/$/, '')
    this.auth = `Basic ${Buffer.from(`${opts.email}:${opts.token}`).toString('base64')}`
    this.fetchImpl = opts.fetch ?? fetch
    this.perSecond = opts.perSecond ?? CONFLUENCE_PER_SECOND
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.clock = opts.clock ?? Date.now
  }

  /**
   * The path, under the API, that a listing's `_links.next` names — which
   * Confluence gives from the site's root (`/wiki/api/v2/pages?cursor=…`). One
   * that leads anywhere but this API is refused rather than followed: the
   * account's token would go with it.
   */
  nextPath(next: unknown): string | null {
    if (typeof next !== 'string' || next === '') return null
    const base = new URL(this.base)
    let url: URL
    try {
      url = new URL(next, `${base.origin}/`)
    } catch (unread) {
      if (!(unread instanceof TypeError)) throw unread
      throw new DocumentSourceRefused('confluence', 'following a listing', 'unreadable_next')
    }
    if (url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname}/`))
      throw new DocumentSourceRefused('confluence', 'following a listing', 'unreadable_next')
    return `${url.pathname.slice(base.pathname.length)}${url.search}`
  }

  /** One call: its turn waited, a rate limit waited out, an error thrown in Confluence's word. */
  async call(
    method: 'GET' | 'POST',
    path: string,
    body?: Json,
    signal?: AbortSignal,
  ): Promise<Json> {
    const doing = `${method} ${path.replace(/\?.*$/, '')}`
    for (let tried = 0; ; tried++) {
      await this.turn()
      signal?.throwIfAborted()
      const timeout = AbortSignal.timeout(CALL_MS)
      const res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          authorization: this.auth,
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }).catch((cause: unknown) => {
        if (signal?.aborted) throw cause
        throw new DocumentSourceRefused(
          'confluence',
          doing,
          timeout.aborted ? 'timed_out' : 'unreachable',
        )
      })
      const text = await res.text()
      let parsed: Json | null = null
      try {
        parsed = obj(JSON.parse(text))
      } catch (unread) {
        // A body that is not JSON — Atlassian's edge answers some errors in
        // HTML — is said below, as `unreadable` or the status.
        if (!(unread instanceof SyntaxError)) throw unread
        parsed = null
      }
      if (res.ok && parsed !== null) return parsed
      const word = wordOf(parsed)
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'))
        const wait = Number.isFinite(after) && after >= 0 ? after * 1000 : 1000
        if (tried < RETRIES && wait <= LONGEST_WAIT_MS) {
          await this.sleep(wait)
          continue
        }
        throw new DocumentSourceRefused('confluence', doing, 'rate_limited')
      }
      if (res.status === 404) throw new NotFound(path.replace(/\?.*$/, ''))
      throw new DocumentSourceRefused(
        'confluence',
        doing,
        word ?? (res.ok ? 'unreadable' : `http_${res.status}`),
      )
    }
  }

  /** Waits until this request's turn: one every `1 / perSecond` seconds. */
  private async turn(): Promise<void> {
    const gap = 1000 / this.perSecond
    const now = this.clock()
    const at = Math.max(now, this.next)
    this.next = at + gap
    if (at > now) await this.sleep(at - now)
  }
}

/**
 * The word an error body says it in: Atlassian's v2 shape is
 * `{ errors: [{ status, code, title }] }`, and some of its older answers are
 * `{ code, message }`. Only a bounded word is taken — never a sentence, which
 * is the service's prose and not something a rule can be written against.
 */
function wordOf(body: Json | null): string | null {
  const first = obj(Array.isArray(body?.errors) ? body.errors[0] : null)
  for (const said of [first?.code, body?.code, body?.message]) {
    if (typeof said === 'string' && /^[A-Za-z][\w.-]{0,63}$/.test(said)) return said
  }
  return null
}

/** When Confluence says a page's current version was made, in ms; NaN where it did not say. */
export function editedOf(page: Json): number {
  const version = obj(page.version)
  return typeof version?.createdAt === 'string' ? Date.parse(version.createdAt) : Number.NaN
}
