import type { UsageShape } from './usage.ts'

// A route is a few lines of data (egress spike, "How it generalises"): where
// it goes, which credential it carries and how, what of the box's own it
// strips, and how a response says what it used. One registry, by name; the
// proxy never branches on a route's name, only on what the route declares.
//
// The design (§12) drew routes as a port with packages of their own. They are
// data, not behaviour: every model API here is "forward the bytes, attach a
// header, read usage", and a new provider is a new entry, never new code.

export interface ModelRoute {
  kind: 'model'
  /** Who runs the model, as `usage` rows name the provider. */
  provider: string
  /** Where requests go: the route's path after `/<route>` is appended. */
  upstream: string
  /**
   * The name the node's secrets know the key by; or a person's subscription
   * to a vendor (`SUBSCRIPTIONS`), whose current access token the node hands
   * the proxy for the box's person (`ProxyOptions.subscription`) and whose
   * calls are a plan's, not money. Neither ever reaches a box.
   */
  credential: string | { subscription: string }
  /** Headers the box sends that are its placeholder, never forwarded. */
  strip: readonly string[]
  /** How the key is attached: `%s` is the key. */
  attach: { header: string; format: string }
  /** How a response says what it used. */
  usage: UsageShape
  /**
   * The session header for a provider that routes by it: OpenRouter keeps a
   * session on one provider (its cache) by `session_id` in the body or
   * `x-session-id`, the body winning. The proxy sends the header, so the body
   * stays byte for byte, and never `provider.order`, which would override it.
   */
  session?: { header: string; most: number }
  /** How the error a box's harness reads is shaped, for a refusal. */
  errors: 'anthropic' | 'openai'
}

export interface GitRoute {
  kind: 'git'
  provider: string
  upstream: string
  credential: string
  strip: readonly string[]
  /** The user name a token goes with in Basic auth: `x-access-token` for a GitHub App. */
  user: string
}

export type Route = ModelRoute | GitRoute

export const ROUTES: Readonly<Record<string, Route>> = {
  anthropic: {
    kind: 'model',
    provider: 'anthropic',
    upstream: 'https://api.anthropic.com',
    credential: 'anthropic',
    strip: ['x-api-key', 'authorization'],
    attach: { header: 'x-api-key', format: '%s' },
    usage: 'anthropic',
    errors: 'anthropic',
  },
  // OpenRouter's Anthropic Messages API is at `<proxy>/openrouter/api`, and
  // its chat completions at `<proxy>/openrouter/api/v1`. One route, two
  // shapes, told apart by path.
  openrouter: {
    kind: 'model',
    provider: 'openrouter',
    upstream: 'https://openrouter.ai',
    credential: 'openrouter',
    strip: ['x-api-key', 'authorization'],
    attach: { header: 'authorization', format: 'Bearer %s' },
    usage: 'anthropic',
    session: { header: 'x-session-id', most: 256 },
    errors: 'anthropic',
  },
  openai: {
    kind: 'model',
    provider: 'openai',
    upstream: 'https://api.openai.com',
    credential: 'openai',
    strip: ['authorization'],
    attach: { header: 'authorization', format: 'Bearer %s' },
    usage: 'openai-responses',
    errors: 'openai',
  },
  // Claude on its person's Pro or Max plan: the Messages API, with the
  // person's `claude setup-token` token attached here as a bearer — the way
  // Claude Code sends it — from the credential the node holds, never the box's.
  claude: {
    kind: 'model',
    provider: 'anthropic',
    upstream: 'https://api.anthropic.com',
    credential: { subscription: 'anthropic' },
    strip: ['x-api-key', 'authorization'],
    attach: { header: 'authorization', format: 'Bearer %s' },
    usage: 'anthropic',
    errors: 'anthropic',
  },
  // ChatGPT's backend, as Codex reaches it, on its person's subscription: the
  // access token and the account it is for, attached here from the credential
  // the node holds and refreshes, never the box's. Its Responses API is at
  // `/backend-api/codex/responses`, which pi-ai's own provider asks for whole.
  chatgpt: {
    kind: 'model',
    provider: 'openai',
    upstream: 'https://chatgpt.com',
    credential: { subscription: 'openai' },
    strip: ['authorization', 'chatgpt-account-id'],
    attach: { header: 'authorization', format: 'Bearer %s' },
    usage: 'openai-responses',
    errors: 'openai',
  },
  github: {
    kind: 'git',
    provider: 'github',
    upstream: 'https://github.com',
    credential: 'github',
    strip: ['authorization'],
    user: 'x-access-token',
  },
}

/**
 * How a model route's response is read on this path: OpenRouter's chat
 * completions are OpenAI's shape though the route's own is Anthropic's.
 */
export function usageShapeFor(route: ModelRoute, path: string): UsageShape {
  if (/\/chat\/completions$/.test(path.split('?')[0] ?? '')) return 'openai-chat'
  if (/\/responses$/.test(path.split('?')[0] ?? '')) return 'openai-responses'
  return route.usage
}

/** The routes with their upstreams moved, for a node that reaches them through something else, and for tests. */
export function withUpstreams(
  routes: Readonly<Record<string, Route>>,
  upstreams: Readonly<Record<string, string>>,
): Record<string, Route> {
  const out: Record<string, Route> = {}
  for (const [name, route] of Object.entries(routes)) {
    out[name] = upstreams[name] ? { ...route, upstream: upstreams[name] as string } : route
  }
  return out
}
