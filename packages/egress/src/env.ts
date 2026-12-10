import { RELAY_PORT } from './relay.ts'
import { subscriptionOf } from './subscriptions.ts'

// What a box's environment says about its way out. Every value here is safe
// to be in a box: a base URL, a placeholder where a harness insists on a key,
// and — for a subscription whose vendor's binary takes a long-lived token of
// its own (`SUBSCRIPTIONS`) — that token, which is the account's and not
// Tade's (egress spike, correction 5). A refreshable credential is never here.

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

export function boxEnv(opts: BoxEnvOptions): Record<string, string> {
  const base = `http://127.0.0.1:${opts.port ?? RELAY_PORT}`
  const env = proxyEnv(opts.port)
  const route = opts.route
  if (route.kind === 'anthropic') {
    env.ANTHROPIC_BASE_URL = `${base}/anthropic`
    env.ANTHROPIC_API_KEY = PLACEHOLDER
  } else if (route.kind === 'openrouter') {
    // OpenRouter's own instructions for Claude Code: the token as a bearer and the key empty.
    env.ANTHROPIC_BASE_URL = `${base}/openrouter/api`
    env.ANTHROPIC_AUTH_TOKEN = PLACEHOLDER
    env.ANTHROPIC_API_KEY = ''
  } else if (route.kind === 'openai') {
    env.OPENAI_BASE_URL = `${base}/openai/v1`
    env.OPENAI_API_KEY = PLACEHOLDER
  } else {
    const held = subscriptionOf(route.vendor)
    if (held.held === 'token') {
      if (!route.token) throw new Error(`a subscription to ${route.vendor} is used with its token`)
      env[held.variable] = route.token
    } else {
      // The token stays on the node: the box has the vendor's route and a placeholder.
      env[held.variables.base] = `${base}/${held.route}`
      env[held.variables.key] = PLACEHOLDER
    }
  }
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

/** The tunnels a box on this route may open. */
export function allowFor(route: BoxRoute): string[] {
  if (route.kind !== 'subscription') return []
  const held = subscriptionOf(route.vendor)
  return held.held === 'token' ? [...held.allow] : []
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
