import { CONNECT_UNTICKETED } from '@tade/core'
import { type ErrorKind, type Refusal, refuse } from './errors.ts'
import type { Route } from './routes.ts'
import {
  type Listener,
  loopbackHost,
  networkHost,
  type Origin,
  type Surface,
  sameHost,
  thisMachine,
  trusted,
} from './surface.ts'

// Everything that has to be true before a route runs, in one pure function.
//
// **Pure on purpose, and it is the most load-bearing decision in this file.**
// A guard that reads `req` is a guard you can only test by making a request,
// which means the attacks it is for — a rebinding `Host`, a cross-site
// `Origin`, a form post dressed as a verb — get tested at most once each, for
// the one route somebody remembered. This takes a description of a request and
// answers; `test/guard.test.ts` runs the whole cross-product, and `server.ts`
// has one call site, so there is no route that skipped a layer.
//
// The layers, in the order they are asked, and each stops something different:
//
// 1. **`Host`** — the DNS-rebinding defence, on *every* request, `GET`
//    included. An attacker's page at `evil.example` whose DNS answers with this
//    machine's address sends `Host: evil.example`; refused here, so rebinding
//    never reaches a route. This is the one that has to be first: it is also
//    the check that decides what "the expected origin" even is for the two
//    below. And it is asked **of the listener too**: this machine's own names
//    are only ever an answer on the loopback listener (`thisMachine`).
// 2. **`Origin`** — scheme, host and port, all three, on every mutation. A
//    *missing* `Origin` on a mutation is a refusal, not a pass, because "the
//    header was absent" is what every non-browser client sends and a verb is
//    not for one.
// 3. **`Sec-Fetch-Site`** — where the browser itself says the request came
//    from. Absent is allowed (older browsers, `curl`); present and not
//    `same-origin` is refused, which catches the same-site subdomain case the
//    `Origin` check cannot see. **Not on a document navigation**: opening the
//    shell by scanning a code is a typed URL, which is `none`, and following a
//    link to it is `cross-site`, so requiring `same-origin` there would refuse
//    every real way in.
// 4. **`Content-Type: application/json`** — so no HTML form post can ever be a
//    verb. A simple-request `POST` with `text/plain` is the shape that tries.
// 5. **The token** — a per-session value in a header a form cannot set.
// 6. **The session** — present, not expired, not revoked, and minted for
//    *this* host.
// 7. **The origin, for an act** — anything above `read` needs a trusted origin
//    and a session that was not paired in the clear (`Device.clear`). Every
//    paired device is the person's own, so there is no scope to ask beyond it.
// 8. **The door** (decided 16 Dec). **On this machine's own** (`thisMachine`)
//    nothing more is asked: the away view is the terminal. **Anywhere else** a
//    session *is* a passkey login: everything but logging in (`LOGGING_IN`)
//    needs a proof younger than `passkey_hours` (`proven`), so a device that
//    has not proven itself — or a session copied off a phone — reads nothing
//    and does nothing, and once it has, it is the terminal until that runs out.
//    **A phone's Face ID–locked device key is that proof too** (decided 26
//    Dec): a `tade/1` session it signed is proved when it was signed, for that
//    device alone (`away-link.ts`'s `doorAt`).
//
// **A native client's session rides `Authorization: Bearer`** (`bearerIn`,
// `sessions.ts`), the `tade/1` session its device key minted, and it is asked
// every layer above but the two that exist because a browser sends a cookie
// it did not choose to: an `Origin` may be absent (a native client sends
// none; a browser's must still match), and the CSRF token is not asked —
// nothing attaches an `Authorization` header on its own, and no page can set
// one cross-site without a preflight nothing here answers, so the header is
// its own proof of intent. In return it reaches a verb and nothing else
// (`bearerOnly`): no page, stream, sign-out or passkey ceremony is a native
// client's, and a request carrying the header is never read for a cookie.
//
// A webhook delivery is never this listener's: it is a Tade Server's (design
// §16), whose own door checks its signature. The pages that connect a source
// (`CONNECTS`) are asked the first three and the fourth, and in place of a
// session on this machine's own door, a press carries a connect ticket
// (`connect-tickets.ts`), since loopback is every account here; where a source
// sends the browser back the one-time word is (`connected.ts`).
//
// All of them, because each fails differently and the cost of all of them is
// this file. And **nothing here reads a forwarded header** (`NEVER_TRUSTED`,
// `headers.ts`): the address is the socket's and the host is `Host`.

/** A request, as everything deciding about it needs to see it. */
export interface Asking {
  method: string
  /** The path, already split from the query. */
  path: string
  /** The `Host` header, verbatim, or null where there was none. */
  host: string | null
  /** The `Origin` header, verbatim, or null. */
  origin: string | null
  /** `Sec-Fetch-Site`, or null where the browser did not send one. */
  site: string | null
  /** The `Content-Type`, verbatim. */
  contentType: string | null
  /** The CSRF token the request carried, out of its own header. */
  token: string | null
  /** The cookie header, verbatim. */
  cookie: string | null
  /**
   * Whether the request carried an `Authorization` header at all: its session
   * is then a native client's (`bearerIn`) and never a cookie's. Absent is no.
   */
  bearer?: boolean
  /** A share's token, out of its own header (`SHARE_HEADER`); absent or null for none. */
  share?: string | null
  /**
   * Whether the connection itself was TLS.
   *
   * The **socket's** answer, never a header's: `encrypted` on the socket, which
   * a client cannot claim. Behind `tailscale serve` this is false and the
   * origin is `https` — which is why the trusted-origin rule reads the
   * `Origin`/`Host` pair against a configured host list and not this flag.
   */
  tls: boolean
  /** The peer's address, as the socket gives it. Never a header's claim. */
  from: string
  /**
   * Whether the connection is a proxy's — Caddy's socket — whose `from` is
   * what its PROXY header said: never this machine's own door (`ownDoor`).
   * Absent is no, for a test's request that came off no socket.
   */
  relayed?: boolean
  /**
   * Which listener accepted the socket, as the server that accepted it says.
   *
   * Set where each server is created (`serverFor`), never read off the request:
   * not the peer's address, which is `127.0.0.1` for everything that came
   * through a proxy on this box, and not the `Host`, which is a header.
   */
  listener: Listener
}

/**
 * What the guard concluded: the session's device, or a refusal. A reader's
 * request (`reading`) has no device and names the one share it may read.
 */
export type Verdict =
  | { ok: true; device: string; origin: Origin; share?: string }
  | { ok: false; refusal: Refusal; why: string }

/** What a guard needs to know beyond the request itself. */
export interface Guarding {
  surface: Surface
  /**
   * The addresses actually bound, so the allow-list is what is listened on —
   * and on a `lan` bind the addresses its wildcards answer on, which are this
   * machine's own as its interfaces say at this request (`routesOf`).
   */
  bound: readonly string[]
  /** The session behind this cookie, or null. Already checked for expiry. */
  session: Session | null
  /** The moment of the request, which a passkey's proof is measured against. */
  now: number
  /**
   * Every address this machine has, loopback included, as its interfaces say
   * **at this request** (`ownDoor`): a connection from one of them is from this
   * machine. Absent is none, so nothing off loopback's listener is ever here.
   */
  own?: readonly string[]
  /**
   * Whether the request's token is a connect ticket that holds
   * (`connectTicketHolds`), read by the server for a connect press alone:
   * what a press on this machine's own door is asked in place of a session.
   */
  ticketed?: boolean
  /**
   * The live share the request's token opens (`SHARE_HEADER`), looked up by
   * the server at this request for a reader's route alone: null where the
   * token opens nothing — expired, revoked, never made, or shares turned off.
   */
  share?: { id: string; comments: boolean } | null
}

/** A session, as the guard reads one. Minting and storing it is `sessions.ts`. */
export interface Session {
  device: string
  /**
   * The exact `Host` this session was minted for.
   *
   * A mismatch is a `401`, not a silent accept, and it is the honest half of
   * the answer to cookies not being isolated by port (`COOKIES_IGNORE_PORTS`):
   * a cookie that reached here from another listener on this address does not
   * match the host it was minted for, so it is not a session.
   */
  host: string
  csrf: string
  /** When this device last used its passkey, or null for never (`proven`). */
  proved: number | null
  /**
   * Paired in the clear (`Device.clear`): it reads and never acts. Absent is
   * no, for a session made anywhere but the device list.
   */
  clear?: boolean
}

/**
 * What a session on the remote door may ask before its passkey login
 * (`allowed`): where its passkey stands, the login itself, and leaving. Nothing
 * of the work — a device that has not proven itself reads nothing. Here rather
 * than in `routes.ts`, which reads `asked.ts`, whose `devices.ts` reads this
 * file: a value from there would close that loop at load.
 */
export const LOGGING_IN: ReadonlySet<string> = new Set([
  'devices',
  'sign out',
  'passkey challenge',
  'passkey answer',
])

/**
 * Whether a request is past the passkey: on this machine's own door there is
 * nothing to prove; anywhere else, a proof younger than `passkey_hours` — the
 * login, which is the whole of a remote session.
 *
 * **The listener and the `Host`, never a header's claim** (`thisMachine`):
 * which socket accepted the request is the one fact about it nobody outside
 * can claim, and on it only this machine's own names are this machine. A proof
 * from the future — a line somebody wrote by hand — proves nothing, and a
 * setting of nought proves nothing either: there is no remote session without
 * a login.
 */
export function proven(
  origin: Origin,
  proved: number | null,
  surface: Surface,
  now: number,
): boolean {
  if (thisMachine(origin)) return true
  return proved !== null && proved <= now && now - proved < surface.passkeyMs
}

/**
 * Whether this `Host` is one of ours, which decides whether anything else is
 * asked at all.
 *
 * Compared **port-insensitively** against the addresses actually bound plus the
 * three spellings of this machine plus whatever the config trusts — so the
 * allow-list is a fact about this listener rather than a list somebody has to
 * keep in step with it. An IPv6 literal arrives in brackets and is compared
 * without them.
 *
 * **This machine's names are ours only on the loopback listener.** Nobody
 * anywhere else reaches this machine by `localhost` — a browser elsewhere that
 * types it reaches *its own* machine — so on a public listener one is a claim,
 * and the request is refused before it can be anything, a session minted for
 * this machine above all. A browser on this very machine using a `lan` bind or
 * the home network's name reaches it at the address the network knows it by,
 * and is this machine's own door there by its connection's peer (`ownDoor`).
 */
export function hostAllowed(
  host: string | null,
  listener: Listener,
  guarding: Guarding,
  tls = false,
): boolean {
  if (host === null || host === '') return false
  const bare = hostOf(host)
  if (bare === null) return false
  if (loopbackHost(bare)) return listener === 'loopback'
  // **The home network's name is its own TLS listener's alone** — the one
  // listener here that ends TLS itself, so `tls` is that socket's and nobody's
  // claim. On any plain listener the name is somebody saying it, and it is not
  // in `trustedHosts`, so no `X-Forwarded` trick or proxy can make it `https`.
  if (networkHost(bare, guarding.surface)) return tls && listener === 'public'
  // **The public name is the public listener's alone**, the mirror of the
  // rule above. Caddy reaches it through the socket (`listeners.ts`), so on
  // the loopback listener the name is a claim made by something already on
  // this machine, and its passkeys are bound to the name's own door. A proxy to loopback is `trusted_hosts`, never `public`.
  const named = guarding.surface.publicName
  if (listener === 'loopback' && named !== null && sameHost(named, bare)) return false
  const allowed = [...guarding.bound, ...guarding.surface.trustedHosts]
  // `0.0.0.0` and `::` are what was *bound*, never what a browser asks for: a
  // request that named either is a request nobody's browser made. What a phone
  // names is one of the addresses a wildcard answers on, which `bound` holds,
  // and which is an allowed host and nothing more: the listener is public.
  return allowed.some((one) => one !== '0.0.0.0' && one !== '::' && sameHost(one, bare))
}

/**
 * The host out of a `Host` header, without its port.
 *
 * Null where the value is not one host — a header with a comma in it is two
 * claims, which is a request worth refusing rather than picking from.
 */
export function hostOf(header: string): string | null {
  const value = header.trim()
  if (value === '' || /[,\s]/.test(value)) return null
  if (value.startsWith('[')) {
    const close = value.indexOf(']')
    if (close === -1) return null
    const rest = value.slice(close + 1)
    if (rest !== '' && !/^:\d{1,5}$/.test(rest)) return null
    return value.slice(0, close + 1)
  }
  const colon = value.indexOf(':')
  if (colon === -1) return value
  if (!/^:\d{1,5}$/.test(value.slice(colon))) return null
  return value.slice(0, colon)
}

/**
 * The origin this request is for, as a scheme and a host.
 *
 * The scheme is the `Origin` header's where there is one, because that is the
 * browser's own statement of which origin the page is, and the connection's
 * otherwise. A page on `https://studio.ts.net` reaches a loopback listener
 * through a proxy that terminated the TLS, so the socket is plaintext and the
 * origin is not — and it is the origin that decides whether the credential
 * travelled in the clear.
 */
export function originOf(asking: Asking, host: string, guarding?: Guarding): Origin {
  const stated = asking.origin === null ? null : parseOrigin(asking.origin)
  const listener = asking.listener
  const here = guarding !== undefined && ownDoor(asking, host, guarding) ? { here: true } : {}
  if (stated !== null && sameHost(stated.host, host)) {
    return { scheme: stated.scheme, host: stated.host, listener, ...here }
  }
  return { scheme: asking.tls ? 'https' : 'http', host, listener, ...here }
}

/**
 * Whether a request on a listener anybody can reach is a browser on **this
 * machine**, at one of its own names — the home network's `.local` name, or an
 * address a `lan` bind answers on — so its door is the terminal's (`thisMachine`),
 * as the loopback listener's is (decided 16 Dec: "on local device it just works").
 *
 * **The peer, never a header.** The connection's own address must be loopback
 * or one of this machine's interfaces as they are at this request (`own`): a
 * TCP handshake cannot be finished from another machine with this machine's
 * address. **Never a proxy's connection**, which is what makes the peer worth
 * believing: Caddy's socket is `relayed` whatever its PROXY header says, and a
 * name a proxy serves — the public name, anything in `trusted_hosts` — is
 * never this door even where its connection is from here, because a proxy on
 * this box connects from here for whoever is outside. The `Host` only ever
 * narrows it, to a name nothing but this machine's own listeners answer.
 */
export function ownDoor(asking: Asking, host: string, guarding: Guarding): boolean {
  if (asking.listener !== 'public' || asking.relayed === true) return false
  const surface = guarding.surface
  if (surface.publicName !== null && sameHost(surface.publicName, host)) return false
  if (surface.trustedHosts.some((one) => sameHost(one, host))) return false
  const named =
    (asking.tls && networkHost(host, surface)) ||
    guarding.bound.some((one) => one !== '0.0.0.0' && one !== '::' && sameHost(one, host))
  if (!named) return false
  // Loopback is among them as its interface says it (`lo0`), so a listener
  // handed no interfaces — a test standing in for a far device — has nobody here.
  const from = bareAddress(asking.from)
  return (guarding.own ?? []).some((one) => bareAddress(one) === from)
}

/** An address as a socket says it, without an IPv4-mapped prefix or a zone. */
function bareAddress(address: string): string {
  return address
    .toLowerCase()
    .replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
    .replace(/%.*$/, '')
}

/** An `Origin` header, or null for anything that is not one absolute origin. */
export function parseOrigin(value: string): { scheme: string; host: string; port: string } | null {
  if (value === 'null' || value === '') return null
  const matched = /^(https?):\/\/(\[[0-9a-fA-F:.]+]|[^/:?#]+)(?::(\d{1,5}))?$/.exec(value.trim())
  if (matched === null) return null
  return { scheme: matched[1] ?? '', host: matched[2] ?? '', port: matched[3] ?? '' }
}

/**
 * Whether the `Origin` is exactly the origin of the `Host` that was accepted:
 * scheme, host and port, all three.
 *
 * **The port is where this earns its place.** A cookie reaches every listener
 * on an address, so a page served by something else on another port of this
 * machine is a *different origin* holding a perfectly good session cookie. The
 * host alone would let it through, and on a laptop running other dev servers
 * that is not a hypothetical.
 *
 * **The scheme is checked against how the request actually arrived**, which
 * takes a little care rather than a comparison with the socket: `tailscale
 * serve` terminates TLS and connects to loopback in the clear, so a perfectly
 * good `https` origin arrives on a plaintext socket. So the rule is: the
 * socket's own scheme, plus `https` for a host the config trusts — which is
 * exactly the set of hosts a proxy may be terminating for. Anything else is a
 * scheme this listener could not have served.
 */
export function originMatches(origin: string, host: string, schemes: readonly string[]): boolean {
  const stated = parseOrigin(origin)
  if (stated === null) return false
  if (!schemes.includes(stated.scheme)) return false
  const bare = hostOf(host)
  if (bare === null) return false
  if (!sameHost(stated.host, bare)) return false
  const wanted = portOf(host)
  const sent = stated.port === '' ? defaultPort(stated.scheme) : stated.port
  return wanted === null ? sent === defaultPort(stated.scheme) : sent === wanted
}

/**
 * The schemes this listener could have served this request as.
 *
 * The socket's own, and `https` for a host somebody wrote into
 * `trusted_hosts` — the one case where what reached the socket and what the
 * browser saw are honestly different.
 *
 * **The public name on the public listener is `https` and nothing else**
 * (security audit S9). Caddy ends TLS and speaks plaintext to the socket, so
 * the socket's own scheme is `http` — but no page of ours is ever served as
 * `http://<public name>`: Caddy answers that with a redirect and HSTS. An
 * `http` origin for it is a page somebody else made, so it is refused at the
 * origin layer rather than left to the cookie and `Sec-Fetch-Site` to stop.
 * Only the public name: a `lan` bind is a public listener too, and plaintext
 * by design, so its own addresses keep the socket's scheme.
 */
export function schemesFor(asking: Asking, host: string, surface: Surface): string[] {
  const named = surface.publicName
  if (asking.listener === 'public' && named !== null && sameHost(named, host)) return ['https']
  const own = asking.tls ? 'https' : 'http'
  const proxied = surface.trustedHosts.some((one) => sameHost(one, host))
  return proxied && own !== 'https' ? [own, 'https'] : [own]
}

function portOf(host: string): string | null {
  const value = host.trim()
  const at = value.startsWith('[') ? value.indexOf(']') + 1 : value.indexOf(':')
  if (at <= 0 || value[at] !== ':') return null
  return value.slice(at + 1)
}

function defaultPort(scheme: string): string {
  return scheme === 'https' ? '443' : '80'
}

/**
 * The one question every request is asked.
 *
 * Order matters and is the order above: `Host` first so that what counts as
 * "this origin" is settled, then the cross-site layers for a mutation, then
 * who this is, then what they may do. A refusal carries two sentences — the
 * page's (`refusal.said`) and the journal's (`why`) — and `why` is the only
 * place the host that was offered or the check that failed is ever written.
 */
export function allowed(asking: Asking, route: Route, guarding: Guarding): Verdict {
  if (!hostAllowed(asking.host, asking.listener, guarding, asking.tls)) {
    return no(
      'bad_origin',
      `host offered: ${quoted(asking.host)} on the ${asking.listener} listener`,
    )
  }
  const host = hostOf(asking.host ?? '')
  if (host === null) return no('bad_origin', `host offered: ${quoted(asking.host)}`)
  // A native client says no `Origin`, so its scheme is the best this listener
  // could have served it as (`readScheme`): `https` at the public name, whose
  // proxy ends TLS before this socket, as a `tade/1` request's is (`linkDoor`).
  const stated = originOf(asking, host, guarding)
  const origin =
    asking.bearer === true && asking.origin === null
      ? { ...stated, scheme: readScheme(asking, host, guarding) }
      : stated
  // **A route for this machine alone is a path nobody built anywhere else**,
  // so it is the `404` an absent path is and never a `403` that says it exists.
  // Asked of the listener and the `Host` both (`thisMachine`): the proxy's
  // socket never gets as far as one, whatever it is told.
  // **A paired device is the one exception**, because every one is the
  // person's own: asked before anything that would say the path exists, so
  // nobody at all still meets the `404`, and a device is then asked
  // everything below an act of its is, whatever the route needs.
  // **A reader's door** (`shared.ts`): no session and no device, one share.
  if (route.shares === true) return reading(asking, route, origin, host, guarding)
  const away = route.here === true && !thisMachine(origin)
  if (away && guarding.session === null) {
    return no('no_such', `${route.name} is answered on this machine alone`)
  }
  // **Off this machine's door a connect page or press is a paired device's**
  // (let through above for a session alone), so it is
  // asked everything below that any act of a device is — the session, its token,
  // an exact `Origin`, a trusted origin and the passkey — rather than the
  // sessionless door's few layers, which stand in for a session only here.
  if (route.connects !== undefined && !away) {
    return connecting(asking, route, origin, guarding.ticketed === true)
  }

  // **Not on a document navigation**, and this is the correction somebody will
  // otherwise make twice. A person who scans the pairing code is a *typed URL*,
  // which browsers send as `Sec-Fetch-Site: none`; one who follows a link from
  // anywhere is `cross-site`. Requiring `same-origin` on the shell would refuse
  // every real way of opening it and allow only the one nobody uses. On
  // everything else — every `fetch` the page makes, including the pairing POST
  // — `same-origin` is what the browser sends, so the check is exact there and
  // catches the same-site subdomain case `Origin` cannot see.
  const navigation = (route.public === true || route.connects === 'page') && !route.mutates
  // **A preview is this origin's, or a typed address's** (`none`, which only the
  // browser's own bar, a bookmark or the home screen sends): never another
  // site's, and never a sibling's — `same-site` is a page on another port of
  // this very name, which `SameSite=Strict` lets the cookie go with: a
  // preview's own origin is one (`preview-origins.ts`), and must not open one
  // agent's dev server from another's.
  const typed = route.previews === true && asking.site === 'none'
  if (
    !navigation &&
    !typed &&
    asking.site !== null &&
    asking.site !== '' &&
    asking.site !== 'same-origin'
  ) {
    return no('bad_origin', `Sec-Fetch-Site said ${quoted(asking.site)}`)
  }

  if (route.mutates) {
    // A native client's verb sends no `Origin`; a browser always does, and is held to it.
    if (asking.origin === null && !(asking.bearer === true && route.verb !== undefined)) {
      return no('bad_origin', 'a mutation with no Origin header')
    }
    if (
      asking.origin !== null &&
      !originMatches(asking.origin, asking.host ?? '', schemesFor(asking, host, guarding.surface))
    ) {
      return no('bad_origin', `origin offered: ${quoted(asking.origin)}`)
    }
    if (!isJson(asking.contentType)) {
      return no('bad_origin', `content type offered: ${quoted(asking.contentType)}`)
    }
  }

  // A route that needs no session: the shell, the pairing page, and the one
  // request that *mints* a session and so has none to present. It is not an
  // exemption from the guard — everything above still applied: a `Host` in the
  // allow-list, an exact `Origin` on the mutation, `Sec-Fetch-Site` where the
  // browser sent one, JSON only, the rate limit, the one-use ticket, and — the
  // authorisation nothing remote can obtain — the keypress at the machine.
  //
  // **A public route is exempt from the token layer by construction, not by
  // choice**: a CSRF token is a value out of a session, and there is no session
  // here to take one from. `routes.ts` carries `opens` so that
  // `test/routes.test.ts` can assert the one route it is true of, and that no
  // route is ever public and mutating without being that one.
  if (route.public === true) {
    // **A public route that mutates must say it is the one that mints a
    // session.** Otherwise "no session needed" and "changes something" is a
    // route with no token layer and nobody having decided that — so the marker
    // is enforced here rather than only asserted in a test, and a route added
    // as public and mutating without it is refused instead of quietly exempt.
    if (route.mutates && route.opens !== true) {
      return no(
        'bad_origin',
        `${route.name} is public and mutating without being the pairing route`,
      )
    }
    return { ok: true, device: '', origin }
  }

  const session = guarding.session
  if (session === null) return no('no_session', 'no session, or one that is no longer valid')
  if (!sameOriginHost(session.host, asking.host ?? '')) {
    return no('no_session', `session was minted for ${quoted(session.host)}`)
  }

  if (asking.bearer === true && route.verb === undefined) {
    return no('no_session', `${route.name} with a bearer session, which acts by a verb alone`)
  }
  if (asking.bearer !== true && route.mutates && !tokenMatches(asking.token, session.csrf)) {
    return no('bad_origin', 'the session token was missing or wrong')
  }

  // Re-asked here and not only at pairing, because the network a device is on
  // changes. A session that may read keeps reading over plain HTTP; anything
  // above `read` needs an origin whose credential did not travel in the clear.
  // A route that is this machine's own (`MACHINE`), asked by a device off its door
  // (`away`), is asked what acting is, whatever it needs.
  // **A read cannot say its scheme** (no `Origin` on a navigation), so the
  // connect page is asked it by listener and host: `https` where the `Host` is
  // one the config trusts, which is what a proxy ends TLS for.
  const acts = route.needs !== 'read' || away
  const what = route.needs === 'read' ? route.name : route.needs
  const read =
    route.connects === 'page' || route.previews === true
      ? { ...origin, scheme: readScheme(asking, host, guarding) }
      : origin
  // **Paired in the clear, it never acts** (`Device.clear`): its credential
  // crossed a network anybody on it could read, and the origin it is asked
  // from now does not make that cookie a secret again.
  if (acts && session.clear === true) {
    return no('locked', `${what} from a device paired in the clear`, ['https'])
  }
  // `https` is named, because this `locked` and a setting turned off are two
  // different fixes and the page could not tell them apart (`Refusal.needs`).
  if (acts && !trusted(read, guarding.surface)) {
    return no(
      'locked',
      `${what} from ${origin.scheme}://${origin.host}, which is not a trusted origin`,
      ['https'],
    )
  }

  // **And off this machine's door, the passkey login** — asked at every request
  // but logging in itself, like the origin, because a login runs out while a
  // page stays open. Reading asks it too: no login, no session.
  if (
    !LOGGING_IN.has(route.name) &&
    !proven(origin, session.proved, guarding.surface, guarding.now)
  ) {
    return no('unproven', `${route.name} from ${origin.host} with no passkey login lately`)
  }

  // A preview's page is served over the scheme it was read over, which a
  // navigation's missing `Origin` cannot say (`readScheme`).
  return { ok: true, device: session.device, origin: route.previews === true ? read : origin }
}

/**
 * A connect page, a press on it, or a source sending the browser back.
 *
 * **No session, and every cross-site layer that can apply — and a ticket.**
 * The page and its presses were already held to this machine's own door above
 * (`here`), which from anywhere else is a person over SSH. So no *page* may
 * drive them from a browser here: a press is a mutation, so its `Origin` must
 * be this one exactly, its body JSON, and its `Sec-Fetch-Site` same-origin
 * where sent. But a program that is not a browser sends whatever headers it
 * likes, and loopback is every account on this machine, so a press also
 * carries a connect ticket (`connect-tickets.ts`) — what only somebody running
 * as you, or holding your SSH key, was handed. The page itself and a callback
 * are top-level navigations — typed, or GitHub's redirect — so they are asked
 * nothing more, as the shell is not, and the page shows no secret; a callback
 * is answered only for the one-time word a press minted for that very host,
 * which `connected.ts` asks.
 */
function connecting(asking: Asking, route: Route, origin: Origin, ticketed: boolean): Verdict {
  if (route.connects === 'press') {
    if (asking.site !== null && asking.site !== '' && asking.site !== 'same-origin') {
      return no('bad_origin', `Sec-Fetch-Site said ${quoted(asking.site)}`)
    }
    if (asking.origin === null) return no('bad_origin', 'a press with no Origin header')
    const host = hostOf(asking.host ?? '') ?? ''
    if (!originMatches(asking.origin, asking.host ?? '', [asking.tls ? 'https' : 'http'])) {
      return no('bad_origin', `origin offered: ${quoted(asking.origin)} for ${quoted(host)}`)
    }
    if (!isJson(asking.contentType)) {
      return no('bad_origin', `content type offered: ${quoted(asking.contentType)}`)
    }
    if (!ticketed) {
      return {
        ok: false,
        refusal: { ...refuse('no_session'), said: CONNECT_UNTICKETED },
        why: 'a connect press with no ticket that holds',
      }
    }
  }
  return { ok: true, device: '', origin }
}

/**
 * A reader's request: the one door that opens **one thing and nothing else**.
 *
 * Every one is a `fetch` the reader's page makes, so `Sec-Fetch-Site` is
 * `same-origin` wherever a browser sent it, and the comment — the one that
 * writes — is asked an exact `Origin` and JSON as every mutation is. In place
 * of a session, the share its token opens, looked up at this request: none is
 * the `404` of a path nobody built, so a dead link and a made-up one look the
 * same. A read-only link is `locked` for the comment. Nothing here is a
 * device: no session, token, passkey or trusted origin is asked or given, and
 * the verdict names the share and no device, so nothing past the reader's own
 * routes can be reached by it — those are the only routes that read `share`.
 */
function reading(
  asking: Asking,
  route: Route,
  origin: Origin,
  host: string,
  guarding: Guarding,
): Verdict {
  const share = guarding.share ?? null
  if (asking.site !== null && asking.site !== '' && asking.site !== 'same-origin') {
    return no('bad_origin', `Sec-Fetch-Site said ${quoted(asking.site)}`)
  }
  if (route.mutates) {
    if (asking.origin === null) return no('bad_origin', 'a comment with no Origin header')
    if (
      !originMatches(asking.origin, asking.host ?? '', schemesFor(asking, host, guarding.surface))
    ) {
      return no('bad_origin', `origin offered: ${quoted(asking.origin)}`)
    }
    if (!isJson(asking.contentType)) {
      return no('bad_origin', `content type offered: ${quoted(asking.contentType)}`)
    }
  }
  if (share === null) return no('no_such', `${route.name} with a token that opens no share`)
  if (route.mutates && !share.comments) {
    return no('locked', `${route.name} on a share that is read-only`)
  }
  return { ok: true, device: '', origin, share: share.id }
}

/** The scheme a request with no `Origin` was made over: the best this listener could have served it as. */
function readScheme(asking: Asking, host: string, guarding: Guarding): string {
  if (asking.origin !== null) return originOf(asking, host).scheme
  return schemesFor(asking, host, guarding.surface).includes('https') ? 'https' : 'http'
}

function no(error: ErrorKind, why: string, needs?: readonly string[]): Verdict {
  return { ok: false, refusal: refuse(error, needs === undefined ? {} : { needs }), why }
}

/** A session's host against the one offered, port and all. */
function sameOriginHost(minted: string, offered: string): boolean {
  return minted.toLowerCase() === offered.trim().toLowerCase()
}

/** Whether a content type is JSON, parameters and casing aside. */
export function isJson(value: string | null): boolean {
  if (value === null) return false
  const type = value.split(';')[0]?.trim().toLowerCase()
  return type === 'application/json'
}

/**
 * The token, compared without leaking its length or its prefix through timing.
 *
 * Both are the same length by construction (`mintCsrf`), so the length check
 * refuses rather than short-circuiting a comparison of unequal strings.
 */
export function tokenMatches(presented: string | null, expected: string): boolean {
  if (presented === null || presented.length !== expected.length) return false
  let same = 0
  for (let at = 0; at < expected.length; at++) {
    same |= presented.charCodeAt(at) ^ expected.charCodeAt(at)
  }
  return same === 0
}

/** A value as it goes into a `warning`: quoted, bounded, and on one line. */
export function quoted(value: string | null): string {
  if (value === null) return '(none)'
  return JSON.stringify(value.replace(/[\r\n]+/g, ' ').slice(0, 120))
}

/**
 * How many refusals from one peer are one line in the journal.
 *
 * A refusal is cheap and correct — a port scanner on the wifi gets three of
 * them and nobody needs to know — so nothing is written until a peer is past
 * the threshold inside the window. What is worth a line is *a sustained
 * attempt*, which is the thing a person could act on.
 */
export const REFUSALS_BEFORE_SAYING = 3
export const REFUSAL_WINDOW_MS = 60_000

/** How many pairing attempts one address gets, and over how long. */
export const PAIR_TRIES = 5
export const PAIR_WINDOW_MS = 10 * 60_000

/**
 * A count per key inside a sliding window, which is both rate limits.
 *
 * Bounded by construction: a key whose window has run out is dropped on the
 * next look, and past `keys` keys the ones heard from longest ago are dropped
 * — **those still under their allowance first**, so a stream of made-up peers
 * from many addresses churns among themselves and never wipes the count of a
 * peer that is at its limit. It used to clear the whole map, which made a
 * thousand fresh addresses a reset for everybody. Dropping only ever loses
 * counts, so the worst it does is forgive; it cannot make Tade refuse somebody
 * it should not.
 */
export class Window {
  private readonly seen = new Map<string, number[]>()
  private readonly most: number
  private readonly ms: number
  private readonly keys: number

  constructor(most: number, ms: number, keys = 1024) {
    this.most = most
    this.ms = ms
    this.keys = keys
  }

  /** How many times this key has been counted inside the window, including now. */
  add(key: string, now: number): number {
    const kept = (this.seen.get(key) ?? []).filter((at) => now - at < this.ms)
    kept.push(now)
    // Last in the map's order, which is the order heard from.
    this.seen.delete(key)
    this.seen.set(key, kept)
    this.forget(now)
    return kept.length
  }

  /** How many times, without counting this look. */
  count(key: string, now: number): number {
    return (this.seen.get(key) ?? []).filter((at) => now - at < this.ms).length
  }

  /** Whether this key is over its allowance. */
  over(key: string, now: number): boolean {
    return this.count(key, now) >= this.most
  }

  /** When this key's oldest count falls out of the window, in seconds. */
  after(key: string, now: number): number {
    const oldest = (this.seen.get(key) ?? []).filter((at) => now - at < this.ms)[0]
    if (oldest === undefined) return 0
    return Math.max(1, Math.ceil((this.ms - (now - oldest)) / 1000))
  }

  private forget(now: number): void {
    for (const [key, times] of this.seen) {
      if (times.every((at) => now - at >= this.ms)) this.seen.delete(key)
    }
    for (const under of [true, false]) {
      for (const [key, times] of this.seen) {
        if (this.seen.size <= this.keys) return
        if (!under || times.filter((at) => now - at < this.ms).length < this.most) {
          this.seen.delete(key)
        }
      }
    }
  }
}

/**
 * Who a pairing try is counted against: the address, or for IPv6 its /64.
 *
 * One phone's network is a /64, and whoever holds one can pick from 2^64
 * addresses in it — so counted per address, the limit is no limit for anybody
 * with IPv6. An IPv4 address mapped into IPv6 is its IPv4 address. Anything
 * that is not an address is itself.
 */
export function pairKeyOf(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)
  if (mapped?.[1] !== undefined) return mapped[1]
  const bare = address.split('%')[0] ?? ''
  if (!/^[0-9a-f:]+$/i.test(bare) || !bare.includes(':')) return address
  const halves = bare.split('::')
  if (halves.length > 2) return address
  const head = halves[0] === '' ? [] : (halves[0] ?? '').split(':')
  const tail = halves.length === 2 && halves[1] !== '' ? (halves[1] ?? '').split(':') : []
  const missing = 8 - head.length - tail.length
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return address
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(':')}::/64`
}
