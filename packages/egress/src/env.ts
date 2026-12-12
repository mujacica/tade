import { RELAY_PORT } from './relay.ts'
import { subscriptionOf } from './subscriptions.ts'

// What a box's environment says about its way out. Every value here is safe
// to be in a box and to be written down: a base URL, and a placeholder where a
// harness insists on a key. A subscription whose vendor's binary takes a
// long-lived token of its own (`SUBSCRIPTIONS`) is handed that token — the
// account's and not Tade's (egress spike, correction 5) — as one of the box's
// secrets (`routeSecrets`, `SandboxSpec.secrets`), which no file on the node
// holds. A refreshable credential is never in a box at all.

/** What a harness that insists on a key is given instead: the proxy strips it and attaches the real one. */
export const PLACEHOLDER = 'tade-egress-placeholder'

export type BoxRoute =
  /** Claude Code on an Anthropic key, through the proxy. */
  | { kind: 'anthropic' }
  /** Claude Code on OpenRouter's Anthropic API, through the proxy. */
  | { kind: 'openrouter' }
  /** Codex on an OpenAI key, through the proxy (`[model_providers.tade]`, env_key `OPENAI_API_KEY`). */
  | { kind: 'openai' }
  /**
   * The person's own subscription to `vendor`, used through that vendor's
   * binary (`SUBSCRIPTIONS`): Claude Code's `claude setup-token` year-long
   * `token`, tunnelled to `api.anthropic.com:443` with the harness's own usage
   * the record; or — for a vendor whose credential is refreshable, Codex's —
   * no token at all, the vendor's route through the proxy, which attaches a
   * current access token the node refreshed.
   */
  | { kind: 'subscription'; vendor: string; token?: string }

export interface BoxEnvOptions {
  route: BoxRoute
  /** Forges reached through the proxy's git route, as `https://<host>/` → `/<route>/`. */
  git?: Readonly<Record<string, string>>
  port?: number
}

/**
 * The box's way out and nothing else: every program in it that honours the
 * proxy variables goes through its relay, and telemetry, error reports and
 * update checks have no route. What a box with no model route — one that
 * signs a person in, and ends — is given.
 */
export function proxyEnv(port: number = RELAY_PORT): Record<string, string> {
  const base = `http://127.0.0.1:${port}`
  return {
    HTTPS_PROXY: base,
    https_proxy: base,
    HTTP_PROXY: base,
    http_proxy: base,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    // Telemetry, error reports and update checks are not the work, and have no route.
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }
}

/**
 * The variables that point a harness at a route and nothing else: its base
 * URL at `base` — where the proxy, or something carrying calls to it, is —
 * and `key` wherever a harness insists on one, which the proxy strips. A box's
 * is `PLACEHOLDER`; a harness lent its node's route outside any box is handed
 * a key of the lender's own, which is not a credential anywhere else.
 */
export function routeEnv(route: BoxRoute, base: string, key = PLACEHOLDER): Record<string, string> {
  if (route.kind === 'anthropic')
    return { ANTHROPIC_BASE_URL: `${base}/anthropic`, ANTHROPIC_API_KEY: key }
  // OpenRouter's own instructions for Claude Code: the token as a bearer and the key empty.
  if (route.kind === 'openrouter')
    return {
      ANTHROPIC_BASE_URL: `${base}/openrouter/api`,
      ANTHROPIC_AUTH_TOKEN: key,
      ANTHROPIC_API_KEY: '',
    }
  if (route.kind === 'openai') return { OPENAI_BASE_URL: `${base}/openai/v1`, OPENAI_API_KEY: key }
  const held = subscriptionOf(route.vendor)
  // Its token is a secret (`routeSecrets`), and it needs nothing else.
  if (held.held === 'token') return {}
  // The token stays on the node: the harness has the vendor's route and a key that is not one.
  return { [held.variables.base]: `${base}/${held.route}`, [held.variables.key]: key }
}

/**
 * What a box on this route is handed beside its environment and never in it
 * (`SandboxSpec.secrets`): a token subscription's token, under the variable
 * its vendor's binary reads. None on any other route.
 */
export function routeSecrets(route: BoxRoute): Record<string, string> {
  if (route.kind !== 'subscription') return {}
  const held = subscriptionOf(route.vendor)
  if (held.held !== 'token') return {}
  if (!route.token) throw new Error(`a subscription to ${route.vendor} is used with its token`)
  return { [held.variable]: route.token }
}

export function boxEnv(opts: BoxEnvOptions): Record<string, string> {
  const base = `http://127.0.0.1:${opts.port ?? RELAY_PORT}`
  const env = { ...proxyEnv(opts.port), ...routeEnv(opts.route, base) }
  // git's own `url.<base>.insteadOf`, given in the environment so no file in
  // the box has to say it: `git push https://github.com/…` goes to the route.
  const rewrites = Object.entries(opts.git ?? {})
  if (rewrites.length > 0) {
    env.GIT_CONFIG_COUNT = String(rewrites.length)
    rewrites.forEach(([forge, name], i) => {
      env[`GIT_CONFIG_KEY_${i}`] = `url.${base}/${name}/.insteadOf`
      env[`GIT_CONFIG_VALUE_${i}`] = forge
    })
  }
  return env
}

/**
 * The tunnels a box on this route may open: its route's own — a subscription
 * box its vendor's, a key route's box none — and then `also`, each once. `also`
 * is the server's `boxes.allow`, which a person writes and a box is started with.
 */
export function allowFor(route: BoxRoute, also: readonly string[] = []): string[] {
  const held = route.kind === 'subscription' ? subscriptionOf(route.vendor) : null
  return [...new Set([...(held?.held === 'token' ? held.allow : []), ...also])]
}

/** The proxy routes a box on this route may use. */
export function routesFor(route: BoxRoute, git: readonly string[] = []): string[] {
  if (route.kind !== 'subscription') return [route.kind, ...git]
  const held = subscriptionOf(route.vendor)
  return [...(held.held === 'proxy' ? [held.route] : []), ...git]
}

/**
 * Who writes down what a box on this route spent: the proxy, which reads
 * every call through a route; or the harness, whose own record is all there
 * is of a subscription tunnelled past the proxy.
 */
export function spentByOf(route: BoxRoute): 'egress' | 'harness' {
  return route.kind === 'subscription' && subscriptionOf(route.vendor).held === 'token'
    ? 'harness'
    : 'egress'
}
