import {
  ACTING_IS_NOT_YOU,
  ACTING_IS_NOT_YOU_SHORT,
  AWAY_IS_WHILE_OPEN,
  COOKIES_IGNORE_PORTS,
  DEVICES_AND_AGENTS,
  DEVICES_SEEN_BY_AGENTS,
  HTTPONLY_IS_NOT_XSS,
  LAN_CANNOT_PAIR,
  LAN_IS_PLAINTEXT,
  NETWORK_CA_IS_HERE,
  PUBLIC_IS_THE_INTERNET,
  PUSH_GOES_THROUGH_A_STRANGER,
  PUSH_IS_WHILE_OPEN,
  PUSH_NEEDS_A_GESTURE,
  PUSH_SAYS_NOTHING,
  passkeyHoursOf,
} from '@tade/core'
import { type Reach, reachFor } from './reach.ts'

// The sentences about the away view are **declared in `@tade/core`'s `away.ts`**
// and
// re-exported here, so this package still has exactly one spelling of each and
// everything that said `from './surface.ts'` still does.
//
// They moved because four of them belong on a *control* — the one that turns a
// LAN bind on, the one that lets a paired device act, and the one that lists
// the devices that have been let in —
// and a control's words are a `Setting`'s `means`, which lives in the domain.
// `@tade/core` cannot import this package: the arrow goes the other way. So
// the choice was a second spelling of each sentence beside each control, or
// one spelling in the domain. A second spelling is the exact failure these
// sentences exist to prevent.
export {
  ACTING_IS_NOT_YOU,
  ACTING_IS_NOT_YOU_SHORT,
  AWAY_IS_WHILE_OPEN,
  COOKIES_IGNORE_PORTS,
  DEVICES_AND_AGENTS,
  DEVICES_SEEN_BY_AGENTS,
  HTTPONLY_IS_NOT_XSS,
  LAN_CANNOT_PAIR,
  LAN_IS_PLAINTEXT,
  NETWORK_CA_IS_HERE,
  PUBLIC_IS_THE_INTERNET,
  PUSH_GOES_THROUGH_A_STRANGER,
  PUSH_IS_WHILE_OPEN,
  PUSH_NEEDS_A_GESTURE,
  PUSH_SAYS_NOTHING,
}

// What the away view is turned on as, and the sentences about it that are true
// however it is turned on.
//
// `surfaces.web` is read here and nowhere else, so the server, the pairing
// panel and whatever draws a control all get the same answer about what is on.
// Pure: the config block in, the shape of the listener out. Nothing here binds
// anything.
//
// **The sentences are the load-bearing part of this file**, and they are
// re-exported from `@tade/core` rather than written here (see below). Three of
// them are corrections to claims that are easy to make and wrong — a LAN being
// private, a cookie prefix isolating ports, a machine's own agents being held
// out by a file mode — and each is said once so that no control, README line
// or commit message can quietly say the comfortable version instead.

/** How Tade listens: this machine alone, or every interface. */
export type Bind = 'loopback' | 'lan'

/** The away view as it is turned on. */
export interface Surface {
  enabled: boolean
  bind: Bind
  port: number
  /**
   * Hosts beyond this machine's own that may reach it: the public name first,
   * then `trusted_hosts`.
   */
  trustedHosts: readonly string[]
  /**
   * The name this machine answers the internet by, through Caddy, or null.
   *
   * Set, there is a second listener — the Unix socket Caddy connects to — and
   * it is `public` whatever a request on it says about itself. The name is
   * also the first of `trustedHosts`, because Caddy ends TLS for it: that is
   * what makes its `https` origin one a device may act from, and the address
   * a pairing code carries.
   */
  publicName: string | null
  /**
   * The home network's door (`surfaces.web.network`): every interface, over
   * https on `port + 1`, at this machine's own `.local` name with a certificate
   * from a CA it made (`certificates.ts`) — or null for none.
   *
   * Null while the away view is off, while the setting is, and where this
   * machine has no name a phone could reach it by (`localNameOf`). The name is
   * a host this listener alone answers to, and only over its own TLS: it is
   * never one of `trustedHosts`, so no proxy, and no plain listener, can claim
   * it. Absent is none.
   */
  network?: Network | null
  /**
   * This machine's tailnet name (`<machine>.<tailnet>.ts.net`), where
   * `tailscale serve` puts the away view on it with Tailscale's own
   * certificate (`tailnet.ts`) — or null for none. Absent is none.
   *
   * Set, it is among `trustedHosts` (a proxy's name, so never this machine's
   * own door) and it is where a pairing code goes; and the home network's
   * `.local` door is not opened, because nothing would need its certificate.
   */
  tailnet?: string | null
  /**
   * How long a passkey login lasts off this machine's door, in milliseconds
   * (`surfaces.web.passkey_hours`): never under an hour while the away view is
   * on (`passkeyHoursOf`), and nought only while it is off — when no login
   * holds at all.
   *
   * **Asked of every door but this machine's own** (`proven`, `guard.ts`): the
   * loopback listener with a loopback `Host` is the terminal; anything else is
   * a device that logs in with its passkey, and is the terminal until this runs
   * out.
   */
  passkeyMs: number
  /**
   * Whether a paired device may change anything at all.
   *
   * **Read twice, and the two readings are different questions.** At start-up
   * it decides whether the acting routes are in the table at all
   * (`routesFor`), so with it off a crafted call is the same `404` as a path
   * nobody built — read-only by absence rather than by a flag. At every act it
   * is read again, so turning it off takes authority away now rather than at
   * the next restart. On its own it is not enough: the request still needs a
   * trusted origin, and off this machine's door a passkey login.
   */
  acting: boolean
  /**
   * Whether a paired device may talk to the orchestrator.
   *
   * **Read twice like `acting`, and for the same two reasons**: at start-up it
   * decides whether the asking route is in the table at all (`routesFor`), and
   * at every turn it is read again so turning it off takes authority away now.
   * It is a *fourth* decision and not a reading of `acting`: a verb is a target
   * plus the state it expects, and this is free text to a model that holds
   * tools. One switch for both would be a yes to a question nobody was asked.
   */
  talking: boolean
  /**
   * Whether a device may install the shell and open it with nothing to ask.
   *
   * **Read twice like the two above, and the second reading is the one that
   * can take it away.** At start-up it decides what `/sw.js` answers with: the
   * worker that precaches the shell, or the one that removes itself. There is
   * no third answer and in particular no `404`, because a `404` on a worker's
   * script leaves the installed one exactly where it was (w3c/ServiceWorker
   * issue 204, closed as *will not do* in 2017). So turning it off is a thing
   * the device has to be **told**, and it is told the next time it reaches
   * this machine.
   *
   * It grants nothing. The shell carries no data at all — it is the same bytes
   * for a paired device and for one that has never paired — and
   * every value on the page still comes from a route that needs a session.
   */
  installing: boolean
  /**
   * Whether a device may keep a few counts on its own disk.
   *
   * Narrowed under `installing` rather than standing beside it: what this is
   * for is the *cold* open, with nothing to ask, and there is no cold open
   * without a shell to open. A setting that could be on while nothing could
   * read it is a setting Tade accepts and ignores.
   */
  keepsView: boolean
  /**
   * Whether a device that installed the shell may be sent a notification.
   *
   * **Narrowed under `installing` like `keepsView`, and read at the beat
   * rather than at start-up.** A notification is not a route: nothing is built
   * with the listener for it, so both directions take effect at the next beat
   * — which is why this is the one away-view capability whose setting is
   * honestly `live`. What makes it small is what a notification carries
   * (`PUSH_SAYS_NOTHING`), where it goes (`PUSH_GOES_THROUGH_A_STRANGER`) and
   * that this window is the only thing that sends one
   * (`PUSH_IS_WHILE_OPEN`).
   *
   * It grants nothing on its own: each phone still has to allow notifications
   * in its own browser (`PUSH_NEEDS_A_GESTURE`), which nothing here can press.
   */
  pushing: boolean
  /**
   * Whether a notification may name the work it is about.
   *
   * Narrowed under `pushing` for the reason `keepsView` is narrowed under
   * `installing`: a key that could be on while nothing could be sent is a
   * setting Tade accepts and ignores.
   */
  pushDetails: boolean
}

/** The home network's door: the name it answers to and the port it listens on. */
export interface Network {
  /** `<host>.local`, lowercase. */
  name: string
  port: number
}

/** The `surfaces.web` block, as the one reader of it sees it. */
export interface WebConfig {
  enabled: boolean
  /** The Mac app's loopback alone, with `enabled` off (`THIS_MAC_IS_LOOPBACK`). Absent is off. */
  this_mac?: boolean
  bind: Bind
  port: number
  trusted_hosts: readonly string[]
  public: string
  /** Absent is off: a block written before this key, or a test's. */
  network?: boolean
  passkey_hours: number
  acting: boolean
  orchestrator: boolean
  install: boolean
  offline: boolean
  push: boolean
  push_details: boolean
}

/** Off, on this machine, on the port nothing else wanted, changing nothing. */
export const OFF: Surface = {
  enabled: false,
  bind: 'loopback',
  port: 7654,
  trustedHosts: [],
  publicName: null,
  network: null,
  passkeyMs: 0,
  acting: false,
  talking: false,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}

/**
 * The surface a config says, and it only ever *narrows* what is turned on.
 *
 * A `lan` bind with `enabled: false` is off, not "on the network and waiting":
 * two decisions, and the one that decides whether anything listens is read
 * first. `acting` and `talking` are narrowed the same way and for the same
 * reason — a config that says a device may act and that nothing is listening
 * says, together, that nothing may act. Nothing here can turn anything on
 * that the file did not.
 *
 * `localName` is this machine's own `.local` name (`localNameOf`), handed in
 * by whoever read the host name, so this stays pure; with none there is no
 * home network door, whatever the setting says.
 */
export function surfaceOf(
  web: WebConfig,
  localName: string | null = null,
  tailnetName: string | null = null,
): Surface {
  // **The Mac app's door alone** (`surfaces.web.this_mac`, THREADS.md §6.3):
  // with the away view off, this machine's loopback listener on the port the
  // app looks for, and nothing that reaches past this machine — no `lan`, no
  // home network, no tailnet, no public name, no trusted hosts, whatever the
  // keys beside it say. Only narrows: every name is dropped before the rest
  // of this reads it. The capabilities stay the config's, because a device
  // let in here is the person's own, as one let in at the terminal is.
  if (!web.enabled && web.this_mac === true) {
    return surfaceOf(
      { ...web, enabled: true, bind: 'loopback', network: false, public: '', trusted_hosts: [] },
      null,
      null,
    )
  }
  const named = web.public === '' ? [] : [web.public.toLowerCase()]
  // Only in front of this machine's own listener: a `lan` bind is somebody
  // asking for every interface, and is left as it is asked.
  const tailnet =
    web.enabled && web.bind === 'loopback' && tailnetName !== null
      ? tailnetName.toLowerCase()
      : null
  // The port after the away view's own, so it never meets the loopback
  // listener's: a wildcard and a loopback bind of one port collide on Linux.
  // **Only where the tailnet is not**: a phone there trusts the https with
  // nothing installed, so a door whose certificate it would have to install
  // is the fallback and not a second way in (19 Dec).
  const network =
    web.enabled &&
    web.network === true &&
    localName !== null &&
    web.port < 65535 &&
    tailnet === null
      ? { name: localName, port: web.port + 1 }
      : null
  return {
    enabled: web.enabled,
    bind: web.enabled ? web.bind : 'loopback',
    port: web.port,
    trustedHosts: web.enabled
      ? [...new Set([...named, ...(tailnet === null ? [] : [tailnet]), ...web.trusted_hosts])]
      : [],
    publicName: web.enabled ? (named[0] ?? null) : null,
    network,
    tailnet,
    passkeyMs: web.enabled ? passkeyHoursOf(web.passkey_hours) * 3_600_000 : 0,
    acting: web.enabled && web.acting,
    talking: web.enabled && web.orchestrator,
    installing: web.enabled && web.install,
    // Two keys deep, because a view kept on a phone's disk is read by the
    // shell on that phone and there is no shell without the first one.
    keepsView: web.enabled && web.install && web.offline,
    // Two keys deep for the same reason: a notification is delivered to a
    // service worker, and there is no worker without the shell that registers
    // one.
    pushing: web.enabled && web.install && web.push,
    // Three keys deep, and the third is this one's own: details that could be
    // on while nothing could be sent is a setting Tade accepts and ignores.
    pushDetails: web.enabled && web.install && web.push && web.push_details,
  }
}

/**
 * Away as a Tade Server serves it at its own address (`linked-door.ts`): its
 * one host — the server's, which Caddy ends TLS for, so a trusted origin — and
 * every capability a person's own device has, since every device of theirs is
 * theirs (26 Nov): acting, the orchestrator, the installed shell, notifications.
 * Nothing of this machine's is listened on (`bind` loopback, never bound): the
 * server's port is the one door, and a passkey login is its own (`passkey_hours`).
 */
export function linkedSurface(host: string, passkeyHours: number, port: number): Surface {
  return {
    enabled: true,
    bind: 'loopback',
    port,
    trustedHosts: [host.toLowerCase()],
    publicName: null,
    network: null,
    tailnet: null,
    passkeyMs: passkeyHoursOf(passkeyHours) * 3_600_000,
    acting: true,
    talking: true,
    installing: true,
    keepsView: true,
    pushing: false,
    pushDetails: false,
  }
}

/**
 * A name on the home network: the first label of `hostname`, with `.local` —
 * or null where that label is not a name a certificate can carry.
 *
 * Pure: the name in. Which name to hand it is `localNameHere`'s
 * (`local-name.ts`): on a Mac, Bonjour's local host name, which the host name
 * need not be; elsewhere the host name, which is what Avahi answers.
 */
export function localNameOf(hostname: string): string | null {
  const first = hostname.trim().toLowerCase().split('.')[0] ?? ''
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(first)) return null
  if (first === 'localhost') return null
  return `${first}.local`
}

/** Whether `host` is the home network's door's own name. */
export function networkHost(host: string, surface: Surface): boolean {
  return surface.network != null && sameHost(surface.network.name, host)
}

/**
 * The addresses to listen on, which is two of them for `lan` and not one.
 *
 * `::` with `ipv6Only: false` accepts IPv4-mapped connections on many systems
 * and not all, so which addresses are served would be a property of the
 * machine rather than of the setting. Two listeners sharing one handler is
 * explicit, and explicit is the whole point of a setting that decides who can
 * reach you.
 */
export function listenOn(surface: Surface): readonly string[] {
  if (!surface.enabled) return []
  return surface.bind === 'lan' ? ['0.0.0.0', '::'] : ['127.0.0.1', '::1']
}

/**
 * Which of Tade's listeners accepted a connection: the one only this machine
 * can open, or one anybody who can reach it can.
 *
 * **Decided by which server accepted the socket, and never by an address in the
 * request** — not the `Host`, and not the peer either. A peer of `127.0.0.1` is
 * what *every* request through a proxy on the same box looks like, which is how
 * the OpenClaw gateways of January 2026 (openclaw issue #2245) handed the
 * internet a loopback session. A wildcard bind is `public` although this
 * machine can connect to it too: a server that anybody can reach cannot tell
 * this machine from anybody by anything it was told.
 */
export type Listener = 'loopback' | 'public'

/** The listener a server bound to this address is. */
export function listenerAt(address: string): Listener {
  return loopbackHost(address) ? 'loopback' : 'public'
}

/** Where a request came from, as every gate that re-asks about it is told. */
export interface Origin {
  scheme: string
  host: string
  /** Which listener accepted the socket. The server's own answer, never the request's. */
  listener: Listener
  /**
   * Whether this is a browser on this machine at one of its own names on a
   * listener anybody can reach: its connection came from this machine (the
   * socket's peer, `ownDoor`) and the `Host` is this machine's own —
   * never a name a proxy serves. Decided by the guard (`ownDoor`); absent is no.
   */
  here?: boolean
}

/**
 * Whether a request is from this machine: **both** that the loopback listener
 * accepted it **and** that it names a loopback host.
 *
 * Either alone is not enough, and each half stops something the other cannot.
 * The listener without the host is a proxy on this box: Caddy or `tailscale
 * serve` connect to loopback for whoever is outside, and they say whose name
 * they were reached by. The host without the listener is the request that
 * *says* `Host: localhost` from across the internet, which costs one header.
 * A request on a public listener is public whatever it says about itself
 * (`hostAllowed` refuses this machine's names there), so a session minted for
 * this machine can only ever be used from this machine.
 */
export function thisMachine(origin: Origin): boolean {
  if (origin.listener === 'loopback') return loopbackHost(origin.host)
  // **Or a browser on this machine at its `.local` name or its own address**
  // (`Origin.here`): the peer of a socket nothing relayed, asked of this
  // machine's interfaces at the request — never Caddy's socket, never a name a
  // proxy serves, never a header.
  return origin.here === true
}

/**
 * Whether an origin is one a device may ever *act* from, as against read.
 *
 * `https` anywhere, or this machine itself (`thisMachine`). That is the W3C
 * secure-contexts line and it is used here for a different purpose: not what
 * the browser will let the page do, but whether the credential travelling on
 * the request was readable by anybody between the phone and here. Plain HTTP
 * across a network is readable, so a session on one may read and may never act.
 *
 * **Re-asked at the act, never only at pairing**, because the network a device
 * is on changes and a phone that paired on the sofa is on cellular an hour
 * later. The host must also be one the config trusts: an `https` origin Tade
 * was never told about is somebody else's name resolving here.
 */
export function trusted(origin: Origin, surface: Surface = OFF): boolean {
  if (thisMachine(origin)) return true
  if (origin.scheme !== 'https') return false
  // The home network's name is allowed only on its own TLS listener
  // (`hostAllowed`), so `https` on it is this machine's own TLS.
  if (origin.listener === 'public' && networkHost(origin.host, surface)) return true
  return surface.trustedHosts.some((one) => sameHost(one, origin.host))
}

/**
 * What a route does, by kind: `read`, or one of the acts.
 *
 * **Not a list a device holds.** Every paired device is the person's own
 * (decided 26 Nov) and may do every one of them. What a kind still decides is
 * whether a request is an act — and an act is asked a trusted origin
 * (`trusted`) and a session that was not paired in the clear (`Device.clear`);
 * every request off this machine's door, a passkey login (`proven`) — and
 * which table a setting builds it in: `steer`, `agents` and `projects` are
 * `ACTS` (`surfaces.web.acting`) and `ask` is `ASKS` (`orchestrator`). A route's
 * kind is declared in the route table (`routes.ts`), and `test/routes.test.ts`
 * asserts no route in `ROUTES` is more than `read`.
 */
export const SCOPES = ['read', 'steer', 'ask', 'agents', 'projects'] as const
export type Scope = (typeof SCOPES)[number]

/** Whether a host is this machine, in any of its three spellings. */
export function loopbackHost(host: string): boolean {
  const bare = host.toLowerCase().replace(/^\[|]$/g, '')
  if (bare === 'localhost' || bare.endsWith('.localhost')) return true
  if (bare === '::1' || bare === '0:0:0:0:0:0:0:1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare)
}

/** Two host names being the same one, case and IPv6 brackets aside. */
export function sameHost(a: string, b: string): boolean {
  return a.toLowerCase().replace(/^\[|]$/g, '') === b.toLowerCase().replace(/^\[|]$/g, '')
}

/** A device's reading: every paired device reads everything (`reach.ts`). */
export function reachOf(device: { id: string }, place?: string): Reach {
  return reachFor(device.id, place)
}
