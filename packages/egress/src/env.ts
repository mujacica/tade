import { RELAY_PORT } from './relay.ts'
import { subscriptionOf } from './subscriptions.ts'

// What a box's environment says about its way out. Every value here is safe
// to be in a box and to be written down: a base URL, and a placeholder where a
// harness insists on a key. No credential is ever in a box: a key route's key
// and a person's subscription (`SUBSCRIPTIONS`) are both attached by the
// node's proxy on the way out.

/** What a harness that insists on a key is given instead: the proxy strips it and attaches the real one. */
export const PLACEHOLDER = 'tade-egress-placeholder'

export type BoxRoute =
  /** An Anthropic key, through the proxy. */
  | { kind: 'anthropic' }
  /** An OpenRouter key, through the proxy. */
  | { kind: 'openrouter' }
  /** An OpenAI key, through the proxy. */
  | { kind: 'openai' }
  /**
   * The person's own subscription to `vendor` (`SUBSCRIPTIONS`): the vendor's
   * route through the proxy, which attaches the credential the node keeps for
   * them — Claude's `claude setup-token` token, or a ChatGPT access token the
   * node refreshed — and reads what each call used.
   */
  | { kind: 'subscription'; vendor: string }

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
  // The credential stays on the node: the harness has the vendor's route and a key that is not one.
  const held = subscriptionOf(route.vendor)
  return { [held.variables.base]: `${base}/${held.route}`, [held.variables.key]: key }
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
 * The tunnels a box may open: none of its route's own — every model call goes
 * through a route, where the proxy attaches its credential — and `also`, each
 * once: the server's `boxes.allow`, which a person writes and a box is started with.
 */
export function allowFor(_route: BoxRoute, also: readonly string[] = []): string[] {
  return [...new Set(also)]
}

/** The proxy routes a box on this route may use: its key route's, or its subscription's vendor's. */
export function routesFor(route: BoxRoute, git: readonly string[] = []): string[] {
  if (route.kind !== 'subscription') return [route.kind, ...git]
  return [subscriptionOf(route.vendor).route, ...git]
}

/**
 * The proxy route a box on this route reaches its model by: the key route
 * itself, or its subscription's vendor's (`SUBSCRIPTIONS`).
 */
export function proxyRouteOf(route: BoxRoute): string {
  return route.kind === 'subscription' ? subscriptionOf(route.vendor).route : route.kind
}
