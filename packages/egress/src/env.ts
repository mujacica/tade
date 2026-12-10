import { RELAY_PORT } from './relay.ts'

// What a box's environment says about its way out. Every value here is safe
// to be in a box: a base URL, a placeholder where a harness insists on a key,
// and — for a subscription box only — the harness's own long-lived token,
// which is the account's and not Tade's (egress spike, correction 5).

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
   * Claude Code on the person's subscription: `claude setup-token`'s year-long
   * token, never a copied `.credentials.json` (a box refreshing that rotates the
   * refresh token and signs every other agent on the account out). The proxy
   * only tunnels to `api.anthropic.com:443`, and the harness's own usage is the
   * record.
   */
  | { kind: 'subscription'; token: string }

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
    env.CLAUDE_CODE_OAUTH_TOKEN = route.token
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
  return route.kind === 'subscription' ? ['api.anthropic.com:443'] : []
}

/** The proxy routes a box on this route may use. */
export function routesFor(route: BoxRoute, git: readonly string[] = []): string[] {
  return [...(route.kind === 'subscription' ? [] : [route.kind]), ...git]
}
