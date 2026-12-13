import { IntegrationRefused, IntegrationUnreachable } from '@tade/integrations-core'

// Jira Cloud's REST API (v3), as much of it as a conversation on an issue
// calls, over `fetch` and an API token of the account Tade is on the site
// (design phase 7): Basic `email:token`, the way Atlassian's own guide for a
// script says. A token is the one install a self-hosted server can make
// alone — an OAuth app is Atlassian's to list — so the account is one the
// owner makes for Tade, and what it may see is what that account is let see.
//
// **Any error is a refusal in Jira's own word** (`IntegrationRefused`): Jira
// keeps no codes, only `errorMessages` and per-field `errors`, so its word is
// the first message it gave, bounded — else `http_<status>`. Nothing branches
// on which word it was but a missing thing (`404`, `NotFound`) and a rate
// limit, which is waited out by its `Retry-After`, a few times and never long.
//
// **The token never leaves the one header**: not in an error, not in a line
// said, not in a URL.

export type Json = Record<string, unknown>

export const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

/** How many times a call Jira rate-limited is tried again. */
export const RETRIES = 3

/** The longest one wait for Jira's `Retry-After` may be; past it, the call is refused. */
export const LONGEST_WAIT_MS = 30_000

/** How long one call may take before Jira counts as not answering. */
export const CALL_MS = 20_000

/** The most of a refusal's own words carried as its word. */
const WORD_MOST = 200

export interface JiraApiOptions {
  fetch?: typeof fetch
  /** How a wait is waited, for a test that counts rather than sleeps. */
  sleep?: (ms: number) => Promise<void>
}

/** Jira has nothing at that path for this account: deleted, or never visible to it. */
export class NotFound extends Error {
  constructor(path: string) {
    super(`jira has nothing at ${path} for this account`)
    this.name = 'NotFound'
  }
}

/** A site as Tade keeps it: `https://acme.atlassian.net`, with nothing after the host. */
export function siteOf(said: string): string {
  const trimmed = said.trim().replace(/\/+$/, '')
  const withScheme = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  if (!URL.canParse(withScheme)) throw new Error(`"${said}" is not a Jira site`)
  const url = new URL(withScheme)
  // Plain http only for a fake on this machine: a token never crosses a network in the clear.
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw new Error(`a Jira site is reached over https, not ${url.protocol}`)
  return `${url.protocol}//${url.host}`
}

export class JiraApi {
  readonly site: string
  private readonly auth: string
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>

  constructor(site: string, email: string, token: string, opts: JiraApiOptions = {}) {
    if (email.trim() === '' || token.trim() === '')
      throw new Error('Jira needs the email of the account Tade is, and an API token of it')
    this.site = siteOf(site)
    this.auth = `Basic ${Buffer.from(`${email.trim()}:${token.trim()}`).toString('base64')}`
    this.fetch = opts.fetch ?? fetch
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** One call: a rate limit waited out, an error thrown in Jira's word, `204` as an empty answer. */
  async call(method: 'GET' | 'POST' | 'PUT', path: string, body?: Json): Promise<Json> {
    const doing = `${method} ${path.split('?')[0]}`
    for (let tried = 0; ; tried++) {
      const timeout = AbortSignal.timeout(CALL_MS)
      const res = await this.fetch(`${this.site}/rest/api/3${path}`, {
        method,
        headers: {
          authorization: this.auth,
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: timeout,
      }).catch(() => {
        throw new IntegrationUnreachable(
          'jira',
          `${doing} ${timeout.aborted ? 'timed out' : 'could not connect'}`,
        )
      })
      const text = await res.text()
      if (res.ok && text.trim() === '') return {}
      let parsed: Json | null = null
      try {
        parsed = obj(JSON.parse(text))
      } catch (unread) {
        // Not JSON is said below, as `unreadable` or the status.
        if (!(unread instanceof SyntaxError)) throw unread
      }
      if (res.ok && parsed !== null) return parsed
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'))
        const wait = Number.isFinite(after) && after >= 0 ? after * 1000 : 1000
        if (tried < RETRIES && wait <= LONGEST_WAIT_MS) {
          await this.sleep(wait)
          continue
        }
        throw new IntegrationRefused('jira', doing, 'rate_limited')
      }
      if (res.status === 404) throw new NotFound(path.split('?')[0] as string)
      throw new IntegrationRefused(
        'jira',
        doing,
        wordOf(parsed) ?? (res.ok ? 'unreadable' : `http_${res.status}`),
      )
    }
  }
}

/** Jira's own first word for why: its first `errorMessages`, else its first field error. */
function wordOf(body: Json | null): string | null {
  if (body === null) return null
  const messages = Array.isArray(body.errorMessages) ? body.errorMessages : []
  const fields = Object.values(obj(body.errors) ?? {})
  const first = [...messages, ...fields].find(
    (one): one is string => typeof one === 'string' && one.trim() !== '',
  )
  return first === undefined ? null : first.trim().slice(0, WORD_MOST)
}
