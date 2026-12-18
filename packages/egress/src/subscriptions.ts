// A subscription, by its vendor: how a box on one reaches its models (design
// §7.1, §10.2 step 5). Data, one entry per vendor, like a route: the proxy and
// `boxEnv` never branch on a vendor's name, only on what its entry declares.
//
// **The credential stays on the node.** Every vendor's is kept there under its
// person's name (`subscriptionSecret`) — Claude's year-long `claude setup-token`
// token, Codex's refreshable `auth.json` — and the box's agent reaches the
// vendor through `route`, where the proxy attaches the current token on the way
// out and reads what each call used. No box holds a token, and no refresh in a
// box rotates one and signs every other box on the account out.

export interface Subscription {
  /** The proxy route the box reaches the vendor by, whose credential is this subscription. */
  route: string
  /** The variable a harness reads the route's base URL from, and the one it is handed the proxy's placeholder key in. */
  variables: { base: string; key: string }
}

export const SUBSCRIPTIONS: Readonly<Record<string, Subscription>> = {
  // Claude on a Pro or Max plan: the Messages API with the person's
  // `claude setup-token` token as a bearer, attached by the proxy.
  anthropic: {
    route: 'claude',
    variables: { base: 'ANTHROPIC_BASE_URL', key: 'ANTHROPIC_AUTH_TOKEN' },
  },
  // ChatGPT: the Responses API the ChatGPT backend serves Codex,
  // reached with a placeholder key, as the `openai` key route is, at another path.
  openai: {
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
