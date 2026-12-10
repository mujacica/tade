// A subscription, by its vendor: how a box on one reaches its models (design
// §7.1, §10.2 step 5). Data, one entry per vendor, like a route: the proxy and
// `boxEnv` never branch on a vendor's name, only on what its entry declares.
//
// Two ways, because the vendors' own credentials are two shapes:
//
// - **`token`**: the vendor's binary takes a long-lived token of its own that
//   no refresh rotates — Claude Code's `claude setup-token` — so the box is
//   handed it in `variable` and tunnels to `allow`, and the harness's own
//   usage is the record. Never a copied `.credentials.json`: a box refreshing
//   one rotates the refresh token and signs every other box on the account out.
// - **`proxy`**: the vendor's credential is refreshable and nothing else —
//   Codex's `auth.json` — so it stays on the node, which is the only thing that
//   refreshes it, and the box reaches the vendor through `route`, where the
//   proxy attaches a current access token on the way out. No box ever holds a
//   refresh token, and no refresh signs another box out.

export type Subscription =
  | {
      held: 'token'
      /** The variable the vendor's binary reads its token from. */
      variable: string
      /** The tunnels a box on it may open, as `host:port`. */
      allow: readonly string[]
      /** How a person gives a node their token, in words: `%s` is the name it is kept under. */
      given: string
    }
  | {
      held: 'proxy'
      /** The proxy route the box reaches the vendor by, whose credential is this subscription. */
      route: string
      /** The variable its harness reads the route's base URL from, and the one it is handed the proxy's placeholder key in. */
      variables: { base: string; key: string }
    }

export const SUBSCRIPTIONS: Readonly<Record<string, Subscription>> = {
  anthropic: {
    held: 'token',
    variable: 'CLAUDE_CODE_OAUTH_TOKEN',
    allow: ['api.anthropic.com:443'],
    given: 'run claude setup-token and give it to the node as %s',
  },
  // Codex signed in to ChatGPT: its Responses API at `chatgpt.com/backend-api/codex`,
  // reached as a provider of Codex's own configuration with a placeholder key,
  // as the `openai` key route is, at another path.
  openai: {
    held: 'proxy',
    route: 'chatgpt',
    variables: { base: 'OPENAI_BASE_URL', key: 'OPENAI_API_KEY' },
  },
}

/** A vendor's subscription, refused in words where there is none. */
export function subscriptionOf(vendor: string): Subscription {
  const one = SUBSCRIPTIONS[vendor]
  if (!one)
    throw new Error(
      `there is no subscription to ${vendor} a box can run on: there is ${Object.keys(SUBSCRIPTIONS).join(', ')}`,
    )
  return one
}

/**
 * The name a person's subscription is kept under on the node. Anthropic's is
 * `subscription` and `subscription:<person>`, as it always was; every other
 * vendor's is `subscription.<vendor>`, and `:<person>` after it.
 */
export function subscriptionSecret(person: string | null, vendor = 'anthropic'): string {
  const base = vendor === 'anthropic' ? 'subscription' : `subscription.${vendor}`
  return person ? `${base}:${person}` : base
}
