import type { BoxRoute } from './env.ts'
import { ROUTES, type Route } from './routes.ts'
import { subscriptionOf, subscriptionSecret } from './subscriptions.ts'

// Whether a box's model calls have a credential to leave with, asked the way
// the proxy asks at the moment of a call — so a node can ask it before it
// launches an agent that could only fail, and say so in the proxy's words.
//
// On ipax, 12 Dec 2026, five agents were reopened in boxes made for the
// Anthropic key route on a node with no Anthropic key: every call was a 503
// for two hours, and their server saw lanes running and steers accepted.

/** Why a box's model calls are refused for want of a credential, and what would mend it. */
export interface Wanting {
  /** The refusal, as the proxy says it after `tade egress: `. */
  says: string
  /** What would mend it, as an instruction to whoever holds the node. */
  fix: string
}

const whose = (person: string | null) => person ?? 'its owner'

/**
 * A key route's key for a box or a lend working for `person` (design §7.1,
 * §7.3): their own key where they keep one (`<credential>:<person>`, BYOK),
 * the organisation's (`<credential>`) otherwise. The owner — `null` — has the
 * organisation's alone. The one reader of a person's key: the proxy attaches
 * what this answers, and asking before a start answers the same.
 */
export function keyFor(
  credential: string,
  person: string | null,
  secret: (name: string) => string | undefined,
): string | undefined {
  return (person ? secret(`${credential}:${person}`) : undefined) ?? secret(credential)
}

/** A key route with no key on the node. */
export function noKey(route: string): Wanting {
  return {
    says: `the ${route} route has no key on this node`,
    fix: `give this node a key for the ${route} route`,
  }
}

/** A subscription's route with no subscription held for the person. */
export function noSubscription(route: string, vendor: string, person: string | null): Wanting {
  return {
    says: `the ${route} route has no subscription for ${whose(person)} on this node`,
    fix: `sign ${whose(person)} in to their ${vendor} subscription on the server's setup`,
  }
}

/** A subscription held, which could not be made current. */
export function unusableSubscription(route: string, vendor: string, why: string): Wanting {
  return {
    says: `the ${route} route's subscription could not be used: ${why}`,
    fix: `sign in to the ${vendor} subscription again on the server's setup`,
  }
}

/**
 * A key the proxy attached, refused by the route's provider (a 401): revoked,
 * mistyped or for another account. The key is read at each call, so a new
 * one reaches the box's next call with nothing made again.
 */
export function refusedKey(route: string, provider: string): Wanting {
  return {
    says: `the ${route} route's key on this node was refused by ${provider}: it is wrong or has been revoked`,
    fix: `give this node a new key for the ${route} route`,
  }
}

/**
 * A subscription's current access token the proxy attached, refused by its
 * vendor (a 401) although it was made current: the sign-in itself is gone.
 */
export function refusedSubscription(route: string, vendor: string): Wanting {
  return {
    says: `the ${route} route's subscription was refused by ${vendor}: its sign-in has been revoked`,
    fix: `sign in to the ${vendor} subscription again on the server's setup`,
  }
}

/**
 * A long-lived token a subscription's binary was handed, refused by its
 * vendor — expired or revoked. The proxy only tunnels such a box's calls and
 * cannot see it, so its harness says so (`signedOut`); and the token is in
 * the box's environment, fixed when the box was made, so a new one reaches
 * its agent only in a box made again.
 */
export function refusedToken(vendor: string, person: string | null): Wanting {
  const held = subscriptionOf(vendor)
  const name = subscriptionSecret(person, vendor)
  const give =
    held.held === 'token'
      ? held.given.replace('%s', name)
      : `sign ${whose(person)} in to their ${vendor} subscription again on the server's setup`
  return {
    says: `${whose(person)}'s ${vendor} subscription token was refused by ${vendor}: it has expired or been revoked`,
    fix: `${give}, then start the task again, since its box was made with the token that was refused`,
  }
}

/**
 * What a box on `route`, for `person`, wants before a model call can leave,
 * or null where nothing: a key route's key, read by its name; a subscription
 * the proxy attaches, kept on the node for the person; or the long-lived token
 * a subscription's binary is handed, which a route carries. Whether a held
 * subscription can be made current is the call's to find out, not this.
 */
export function wantingFor(
  route: BoxRoute,
  person: string | null,
  secret: (name: string) => string | undefined,
  routes: Readonly<Record<string, Route>> = ROUTES,
): Wanting | null {
  if (route.kind === 'subscription') {
    const held = subscriptionOf(route.vendor)
    if (held.held === 'token')
      return route.token ? null : noSubscription(route.vendor, route.vendor, person)
    return secret(subscriptionSecret(person, route.vendor))
      ? null
      : noSubscription(held.route, route.vendor, person)
  }
  const one = routes[route.kind]
  if (one?.kind !== 'model' || typeof one.credential !== 'string') return null
  return keyFor(one.credential, person, secret) ? null : noKey(route.kind)
}

/** The vendor a key route's calls go to, which is the subscription that can stand in for it. */
export function providerOf(
  route: string,
  routes: Readonly<Record<string, Route>> = ROUTES,
): string | null {
  return routes[route]?.provider ?? null
}
