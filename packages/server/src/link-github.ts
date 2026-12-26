import { GITHUB_APP, GITHUB_APP_IN } from '@tade/core'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import {
  type Begin,
  type Finish,
  type Finished,
  LINK_PROVIDERS,
  type LinkProvider,
  type ProviderContext,
} from './link-providers.ts'

// Connect GitHub and Connect Linear (account-linking design §4.3): a person on a Tade Server
// signs in to the service once, the server reads who they are with the token that comes back,
// links `github:<login>` or `linear:<org>:<user>` to them, and drops the token. Nothing of the
// service's is kept: a GitHub App user token runs out in eight hours anyway, and what the server
// does on GitHub it does as its App. Both are entries in the one registry (`link-providers.ts`).
//
// **GitHub** signs people in with the server's own GitHub App (`github.com/login/oauth/
// authorize`, its client id and secret kept when the server made it, or pasted on Setup ›
// GitHub for an App made before: GitHub's "Generate a new client secret"). Its login is what the
// start gate asks the App about (`start-gate.ts`), so a member with none was refused every
// change, with no way to link one: this is that way. **Linear** signs them in with the same app
// the server is an agent as, as the user this time (`actor=user`, scope `read`), and asks for
// `viewer { id organization { id } }`, the two halves `LinearIntegration.who` names people by.

const GITHUB_AUTHORIZE = 'https://github.com/login/oauth/authorize'
const GITHUB_TOKEN = 'https://github.com/login/oauth/access_token'
const GITHUB_API = 'https://api.github.com'
const LINEAR_AUTHORIZE = 'https://linear.app/oauth/authorize'
const LINEAR_TOKEN = 'https://api.linear.app/oauth/token'
const LINEAR_API = 'https://api.linear.app/graphql'

const IN = (key: string) => `extensions.${GITHUB_APP_IN}.${key}`

/** Where each service is, where a test points them at a fake. */
export interface ServiceUrls {
  authorize?: string
  token?: string
  api?: string
}

/** JSON from a service, or what it said wrong in words. */
async function json(ctx: ProviderContext, url: string, init: RequestInit, what: string) {
  let res: Response
  try {
    res = await ctx.fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })
  } catch (cause) {
    throw new Error(
      `${what} could not be reached: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
  const body = (await res.json().catch((cause: unknown) => {
    throw new Error(`${what} answered HTTP ${res.status} with no JSON: ${String(cause)}`)
  })) as Record<string, unknown> | null
  if (!res.ok || body === null)
    throw new Error(
      `${what} answered HTTP ${res.status}${body?.error ? `: ${String(body.error)}` : ''}`,
    )
  return body
}

export function githubConnect(ctx: ProviderContext, urls: ServiceUrls = {}): LinkProvider {
  const client = () => ctx.secret(IN(GITHUB_APP.clientId.key))
  const secret = () => ctx.secret(IN(GITHUB_APP.clientSecret.key))
  return {
    name: 'github',
    kind: 'identity',
    label: 'Connect GitHub',
    async ready() {
      if (!(await client()) || !(await secret()))
        return 'the server keeps no client id and secret for its GitHub App: make the App on Setup › GitHub, or generate a client secret on GitHub and keep it there'
      if (ctx.origin() === null)
        return 'the server has no public address for GitHub to send a browser back to'
      return null
    },
    async begin(ask: Begin) {
      const id = await client()
      if (!id) throw new Error('the server keeps no client id for its GitHub App')
      return `${urls.authorize ?? GITHUB_AUTHORIZE}?${new URLSearchParams({
        client_id: id,
        redirect_uri: ask.back,
        state: ask.state,
        allow_signup: 'false',
      })}`
    },
    async finish(ask: Finish): Promise<Finished> {
      const id = await client()
      const key = await secret()
      if (!id || !key)
        throw new Error('the server keeps no client id and secret for its GitHub App')
      const traded = await json(
        ctx,
        urls.token ?? GITHUB_TOKEN,
        {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({
            client_id: id,
            client_secret: key,
            code: ask.code,
            redirect_uri: ask.back,
          }),
        },
        'GitHub',
      )
      if (typeof traded.access_token !== 'string')
        throw new Error(
          `GitHub refused the sign-in: ${String(traded.error_description ?? traded.error ?? 'no token')}`,
        )
      // Read once, then dropped: the login is all that is kept.
      const me = await json(
        ctx,
        `${urls.api ?? GITHUB_API}/user`,
        {
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${traded.access_token}`,
          },
        },
        'GitHub',
      )
      if (typeof me.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(me.login))
        throw new Error('GitHub did not say who signed in')
      return { identity: `github:${me.login}`, confirmed: true }
    },
  }
}

export function linearConnect(ctx: ProviderContext, urls: ServiceUrls = {}): LinkProvider {
  const client = () => ctx.secret(IN(LINEAR_AGENT.clientId.key))
  const secret = () => ctx.secret(IN(LINEAR_AGENT.clientSecret.key))
  return {
    name: 'linear',
    kind: 'identity',
    label: 'Connect Linear',
    async ready() {
      if (!(await client()) || !(await secret()))
        return 'the server keeps no client id and secret for its Linear app: connect Linear on Setup'
      if (ctx.origin() === null)
        return 'the server has no public address for Linear to send a browser back to'
      return null
    },
    async begin(ask: Begin) {
      const id = await client()
      if (!id) throw new Error('the server keeps no client id for its Linear app')
      return `${urls.authorize ?? LINEAR_AUTHORIZE}?${new URLSearchParams({
        client_id: id,
        redirect_uri: ask.back,
        response_type: 'code',
        scope: 'read',
        actor: 'user',
        state: ask.state,
      })}`
    },
    async finish(ask: Finish): Promise<Finished> {
      const id = await client()
      const key = await secret()
      if (!id || !key)
        throw new Error('the server keeps no client id and secret for its Linear app')
      const traded = await json(
        ctx,
        urls.token ?? LINEAR_TOKEN,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: id,
            client_secret: key,
            code: ask.code,
            redirect_uri: ask.back,
            grant_type: 'authorization_code',
          }),
        },
        'Linear',
      )
      if (typeof traded.access_token !== 'string') throw new Error('Linear refused the sign-in')
      const asked = await json(
        ctx,
        urls.api ?? LINEAR_API,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${traded.access_token}`,
          },
          body: JSON.stringify({ query: '{ viewer { id organization { id } } }' }),
        },
        'Linear',
      )
      // GraphQL answers 200 with `errors` for a query it would not answer: said in Linear's words.
      if (Array.isArray(asked.errors) && asked.errors.length > 0) {
        const first = asked.errors[0] as { message?: unknown } | undefined
        throw new Error(
          `Linear would not say who signed in: ${typeof first?.message === 'string' ? first.message : 'no reason given'}`,
        )
      }
      const viewer = (
        asked.data as { viewer?: { id?: unknown; organization?: { id?: unknown } } } | undefined
      )?.viewer
      const user = viewer?.id
      const org = viewer?.organization?.id
      if (typeof user !== 'string' || typeof org !== 'string' || !user || !org)
        throw new Error('Linear did not say who signed in')
      return { identity: `linear:${org}:${user}`, confirmed: true }
    },
  }
}

LINK_PROVIDERS.set('github', (ctx) => githubConnect(ctx))
LINK_PROVIDERS.set('linear', (ctx) => linearConnect(ctx))
