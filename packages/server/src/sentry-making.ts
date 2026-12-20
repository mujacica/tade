// Sentry with one paste (`server-setup-simple.md` §2.3): an organisation auth
// token with org:write, pasted once. With it the server makes its own
// internal integration in that organisation — its webhook to this server's
// `/hooks/sentry`, issue events, and the scopes the Sentry tools read with —
// and keeps what Sentry hands back: the client secret its deliveries are
// signed with, and the integration's own token, which agents read issues with.
// The organisation token itself is used once and never kept.
//
// Sentry's API, as documented: `POST /api/0/sentry-apps/` with
// `organization`, `isInternal: true`, `webhookUrl`, `events` and `scopes`
// makes an internal integration and answers its `slug` and `clientSecret`;
// `GET /api/0/sentry-apps/<slug>/api-tokens/` lists the token an internal
// integration is given when it is made. **Unproven until made against real
// Sentry** (tests use a fake): that the token Sentry makes with an internal
// integration is listed there at once.

/** A refusal in a person's words, for under the press. */
export class SentryRefused extends Error {}

/** What making the integration leaves to keep. */
export interface SentryMade {
  slug: string
  org: string
  /** What Sentry signs this server's deliveries with. */
  clientSecret: string
  /** The integration's own token, which the Sentry tools read issues with. */
  token: string
}

/** What the integration may read: issues and events, the project they are in, and the organisation. */
export const SENTRY_SCOPES = ['event:read', 'project:read', 'org:read'] as const

/** The events it is sent: an issue made, resolved, assigned or come back. */
export const SENTRY_EVENTS = ['issue'] as const

export interface SentryMakingOptions {
  origin: () => string
  fetch?: typeof fetch
  /** Sentry's address: sentry.io, or a self-hosted one. */
  url?: string
}

/**
 * Make this server's internal integration in `org` with an organisation token
 * (`sntrys_…` or `sntryu_…`), and answer what to keep. Throws `SentryRefused`.
 */
export async function makeSentryIntegration(
  opts: SentryMakingOptions,
  org: string,
  token: string,
): Promise<SentryMade> {
  const origin = opts.origin()
  if (!origin.startsWith('https://'))
    throw new SentryRefused(
      'Sentry sends its webhooks to a public https address: give this server a name first (Address)',
    )
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(org))
    throw new SentryRefused(
      'that is not an organisation slug: the part of its address after /organizations/',
    )
  if (!/^sntry[su]_\S{20,}$/.test(token))
    throw new SentryRefused(
      'that is not a Sentry auth token: make one under Settings › Auth Tokens with org:write, starting sntrys_',
    )
  const base = (opts.url ?? 'https://sentry.io').replace(/\/+$/, '')
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  const ask = async <T>(what: string, path: string, init?: RequestInit): Promise<T> => {
    let status = 0
    let text = ''
    try {
      const answer = await doFetch(`${base}/api/0${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(15_000),
      })
      status = answer.status
      text = await answer.text()
    } catch (cause) {
      throw new SentryRefused(`Sentry could not be reached to ${what}: ${(cause as Error).message}`)
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch (cause) {
      throw new SentryRefused(
        `Sentry's answer to ${what} was not JSON (${status}): ${(cause as Error).message}`,
      )
    }
    if (status >= 200 && status < 300) return body as T
    const detail = (body as { detail?: unknown } | null)?.detail
    throw new SentryRefused(
      `Sentry would not ${what} (${status}${typeof detail === 'string' ? `: ${detail}` : ''})${
        status === 401 || status === 403 ? ': the token needs org:write in that organisation' : ''
      }`,
    )
  }
  const made = await ask<{ slug?: unknown; clientSecret?: unknown }>(
    'make the integration',
    '/sentry-apps/',
    {
      method: 'POST',
      body: JSON.stringify({
        name: `Tade (${new URL(origin).hostname})`,
        organization: org,
        isInternal: true,
        webhookUrl: `${origin}/hooks/sentry`,
        events: [...SENTRY_EVENTS],
        scopes: [...SENTRY_SCOPES],
        verifyInstall: false,
      }),
    },
  )
  const slug = typeof made.slug === 'string' ? made.slug : ''
  const clientSecret = typeof made.clientSecret === 'string' ? made.clientSecret : ''
  if (!slug || !clientSecret)
    throw new SentryRefused('Sentry made the integration but handed back no slug or client secret')
  const tokens = await ask<Array<{ token?: unknown }>>(
    'give the integration’s token',
    `/sentry-apps/${encodeURIComponent(slug)}/api-tokens/`,
  )
  const own = tokens.map((one) => one.token).find((one): one is string => typeof one === 'string')
  if (!own) throw new SentryRefused('Sentry made the integration but listed no token for it')
  return { slug, org, clientSecret, token: own }
}
