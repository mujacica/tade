import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import {
  type Begin,
  type Finish,
  type Finished,
  LINK_PROVIDERS,
  type LinkProvider,
  type ProviderContext,
} from './link-providers.ts'

// Sign in with Slack (OpenID Connect, docs.slack.dev/authentication/sign-in-with-slack, read 26
// December 2026): the Slack end of linking an account, proved rather than claimed. The browser is
// sent to `/openid/connect/authorize` with `team=<T>` — so after the first time it is a redirect
// with no Slack page in between — and its code is traded at `openid.connect.token` with the app's
// own client secret (`SLACK_TOKENS.clientSecret`, kept when the server made its app). The
// `id_token` it answers is read for who signed in, after its issuer, audience, expiry and nonce
// are checked; the access token beside it is dropped. Its own flow, apart from the bot's Allow:
// Slack refuses Sign in with Slack's scopes mixed with any other.
//
// **Unproven against real Slack** (Amir's rule: tests use the fake): whether adding `openid`,
// `email` and `profile` to a running app's manifest asks a workspace admin to approve it again.
// Until the app has them, Slack refuses the authorize step, and the link page links on the
// person's passkey and their word, said as unconfirmed (`button-unconfirmed`).

/** Slack's OpenID authorize page. */
export const SLACK_OPENID_AUTHORIZE = 'https://slack.com/openid/connect/authorize'
/** The issuer Slack's id_token names. */
export const SLACK_ISSUER = 'https://slack.com'

const INTAKE = (key: string) => `extensions.intake.${key}`

/** The claims of an id_token, read from its middle part: the token came from Slack over TLS. */
function claimsOf(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== 'string') throw new Error('Slack answered no id_token')
  const middle = idToken.split('.')[1]
  if (!middle) throw new Error('Slack’s id_token is not one')
  try {
    return JSON.parse(Buffer.from(middle, 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    throw new Error('Slack’s id_token could not be read')
  }
}

export interface SlackOpenIdOptions {
  /** Slack's Web API, where a test points it at the fake. */
  api?: string
  /** Slack's authorize page, where a test points it at the fake. */
  authorize?: string
  /** Now, in seconds since the epoch, for the id_token's expiry. */
  now?: () => number
}

export function slackOpenId(ctx: ProviderContext, opts: SlackOpenIdOptions = {}): LinkProvider {
  const client = () => ctx.secret(INTAKE(SLACK_TOKENS.clientId.key))
  const secret = () => ctx.secret(INTAKE(SLACK_TOKENS.clientSecret.key))
  const api = opts.api ?? 'https://slack.com/api/'
  return {
    name: 'slack',
    kind: 'identity',
    label: 'Sign in with Slack',
    async ready() {
      if (!(await client()) || !(await secret()))
        return 'the server keeps no client id and secret for its Slack app: make the app with Add to Slack on Setup, or keep them there'
      if (ctx.origin() === null)
        return 'the server has no public address for Slack to send a browser back to'
      return null
    },
    async begin(ask: Begin) {
      const id = await client()
      if (!id) throw new Error('the server keeps no client id for its Slack app')
      const team = 'identity' in ask.for ? ask.for.identity.split(':')[1] : undefined
      return `${opts.authorize ?? SLACK_OPENID_AUTHORIZE}?${new URLSearchParams({
        response_type: 'code',
        scope: 'openid email profile',
        client_id: id,
        redirect_uri: ask.back,
        state: ask.state,
        nonce: ask.nonce,
        ...(team ? { team } : {}),
      })}`
    },
    async finish(ask: Finish): Promise<Finished> {
      const id = await client()
      const key = await secret()
      if (!id || !key) throw new Error('the server keeps no client id and secret for its Slack app')
      let body: Record<string, unknown>
      try {
        const res = await ctx.fetch(`${api}openid.connect.token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: id,
            client_secret: key,
            code: ask.code,
            redirect_uri: ask.back,
            grant_type: 'authorization_code',
          }),
          signal: AbortSignal.timeout(10_000),
        })
        body = (await res.json()) as Record<string, unknown>
      } catch (cause) {
        throw new Error(
          `Slack could not be asked who signed in: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
      if (body.ok !== true)
        throw new Error(`Slack refused the sign-in: ${String(body.error ?? 'no reason given')}`)
      const claims = claimsOf(body.id_token)
      const now = opts.now?.() ?? Math.floor(Date.now() / 1000)
      if (claims.iss !== SLACK_ISSUER) throw new Error('the id_token is not Slack’s')
      const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
      if (!audience.includes(id)) throw new Error('the id_token is not for this server’s Slack app')
      if (typeof claims.exp !== 'number' || claims.exp <= now)
        throw new Error('the id_token ran out')
      if (claims.nonce !== ask.nonce) throw new Error('the id_token is not this sign-in’s')
      const team = claims['https://slack.com/team_id']
      const user = claims['https://slack.com/user_id']
      if (typeof team !== 'string' || typeof user !== 'string' || !team || !user)
        throw new Error('Slack did not say who signed in')
      // The address only where Slack says it verified it: anything else is nobody's word.
      const email =
        claims.email_verified === true && typeof claims.email === 'string'
          ? claims.email.trim()
          : ''
      return { identity: `slack:${team}:${user}`, confirmed: true, ...(email ? { email } : {}) }
    },
  }
}

LINK_PROVIDERS.set('slack', (ctx) => slackOpenId(ctx))
