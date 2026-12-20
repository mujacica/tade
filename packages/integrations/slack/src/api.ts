import { IntegrationRefused, IntegrationUnreachable } from '@tade/integrations-core'

// Slack's Web API, as much of it as the integration calls, over `fetch`.
//
// **Any `ok: false` is a refusal in Slack's own word** (`IntegrationRefused`),
// whatever the word is. Nothing here branches on which word it was but
// `ratelimited`: the names Slack's documentation does not give (what
// `agents.sessions.setStatus` answers without a `thread_ts`, say) are unknown
// until a real workspace answers, and a different real name must break
// nothing, so there is no table of them to be wrong.
//
// **A 429 is waited out**, by Slack's own `Retry-After` in seconds, up to
// `RETRIES` times and never longer than `LONGEST_WAIT_MS` a wait: past either,
// it is a refusal (`ratelimited`) somebody hears about, never a sleep nobody
// asked for. Every wait is counted (`waited`), so a test can read it.
//
// **Every body is a form**, which every method takes; `blocks` goes as JSON
// inside it, as Slack documents. JSON bodies are taken only by write methods.

/** How many times a call rate-limited by Slack is tried again. */
export const RETRIES = 3

/** The longest one wait for Slack's `Retry-After` may be; past it, the call is refused. */
export const LONGEST_WAIT_MS = 30_000

/** How long one call may take before Slack counts as unreachable. */
export const CALL_MS = 10_000

export interface SlackApiOptions {
  /** Where Slack's Web API is; Slack's own unless a test points it at a fake. */
  url?: string
  fetch?: typeof fetch
  /** How a `Retry-After` is waited, for a test that counts rather than sleeps. */
  sleep?: (ms: number) => Promise<void>
}

export const SLACK_API = 'https://slack.com/api/'

/** One argument of a call: a form field, or something sent as JSON inside one. */
export type SlackArg =
  string | number | boolean | readonly unknown[] | Record<string, unknown> | undefined

export class SlackApi {
  private readonly url: string
  private readonly fetch: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  /** Every wait a 429 made, in ms, newest last. */
  readonly waited: number[] = []

  constructor(opts: SlackApiOptions = {}) {
    this.url = opts.url ?? SLACK_API
    this.fetch = opts.fetch ?? fetch
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /**
   * The scopes a token was granted, as Slack says them on every answer
   * (`x-oauth-scopes`), asked with `auth.test`: what an app made before a
   * scope was added lacks is read here, before a press is refused for it.
   * Throws as `call` does where the token is not taken.
   */
  async scopes(token: string): Promise<string[]> {
    let res: Response
    try {
      res = await this.fetch(`${this.url}auth.test`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(CALL_MS),
      })
    } catch (cause) {
      throw new IntegrationUnreachable(
        'slack',
        `auth.test: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    const body = (await res.json().catch((cause: unknown) => {
      throw new IntegrationUnreachable(
        'slack',
        `auth.test answered HTTP ${res.status} with no JSON: ${String(cause)}`,
      )
    })) as Record<string, unknown>
    if (body.ok !== true)
      throw new IntegrationRefused('slack', 'auth.test', String(body.error ?? `http_${res.status}`))
    return (res.headers.get('x-oauth-scopes') ?? '')
      .split(',')
      .map((one) => one.trim())
      .filter(Boolean)
  }

  /** Call one method with one token: Slack's answer where it is `ok`, a refusal where it is not. */
  async call(
    method: string,
    token: string,
    args: Readonly<Record<string, SlackArg>> = {},
  ): Promise<Record<string, unknown>> {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries(args)) {
      if (value === undefined) continue
      form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.fetch(`${this.url}${method}`, {
          method: 'POST',
          // No token is a method that authenticates with its form (`oauth.v2.access`'s client id and secret).
          headers: {
            ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
            'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(CALL_MS),
        })
      } catch (cause) {
        throw new IntegrationUnreachable(
          'slack',
          `${method}: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after') ?? '1')
        const ms = Math.max(0, Number.isFinite(after) ? after : 1) * 1000
        await res.body?.cancel()
        if (attempt >= RETRIES || ms > LONGEST_WAIT_MS)
          throw new IntegrationRefused('slack', method, 'ratelimited')
        this.waited.push(ms)
        await this.sleep(ms)
        continue
      }
      let body: Record<string, unknown>
      try {
        body = (await res.json()) as Record<string, unknown>
      } catch {
        throw new IntegrationUnreachable(
          'slack',
          `${method} answered HTTP ${res.status} with no JSON`,
        )
      }
      if (body.ok === true) return body
      const said =
        typeof body.error === 'string' && body.error !== '' ? body.error : `http_${res.status}`
      throw new IntegrationRefused('slack', method, said)
    }
  }

  /**
   * Answer a slash command at its `response_url`, as JSON: no token, since the
   * URL is the credential. Any 2xx is taken; anything else is refused in what
   * Slack answered (ASSUMED: its documentation names no error words for it).
   */
  async respond(url: string, body: Record<string, unknown>): Promise<void> {
    let res: Response
    try {
      res = await this.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CALL_MS),
      })
    } catch (cause) {
      throw new IntegrationUnreachable(
        'slack',
        `response_url: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    if (res.ok) {
      await res.body?.cancel()
      return
    }
    let said: string
    try {
      said = (await res.text()).trim()
    } catch (cause) {
      throw new IntegrationUnreachable(
        'slack',
        `response_url answered HTTP ${res.status}, and what it said could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    throw new IntegrationRefused(
      'slack',
      'response_url',
      said.slice(0, 100) || `http_${res.status}`,
    )
  }
}
