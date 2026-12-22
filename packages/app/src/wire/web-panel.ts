import { networkInterfaces } from 'node:os'
import {
  DEVICES_SEEN_BY_AGENTS,
  type Health,
  LAN_IS_PLAINTEXT_SHORT,
  NETWORK_CA_IS_HERE_SHORT,
  PUBLIC_IS_THE_INTERNET_SHORT,
  routesOf,
  TAILNET_IS_YOURS_SHORT,
} from '@tade/core'
import {
  blocksFor,
  codeFor,
  type Device,
  noPairingSaid,
  type PairingAsk,
  pairingUrl,
  type Surface,
  type Tickets,
} from '@tade/web'
import type { AwayDevice, AwayView } from '../panels/away/view.ts'
import { onSection } from '../panels/settings/page.ts'
import type { Panel } from '../panels.ts'

// What the pairing panel draws, and where a phone should go to reach this
// machine.
//
// **Pure, and that is the whole reason it is a file.** `Away` holds a server, a
// ticket store, a set of streams and a device list; the panel is a *fact about
// all of them at one moment*, and a function of what it is handed can be read
// against the four goldens (`test/screens/scenarios/away.ts`) without a
// listener, a socket or a clock.
//
// Nothing here remembers anything: the view is rebuilt every frame, which is
// the rule the whole window follows and matters most here — a ticket's
// remaining seconds, an address that stopped being reachable and a device that
// just connected are each stale the moment they are stored.

/** Everything the panel is a fact about, at one moment. */
export interface PanelFacts {
  surface: Surface
  /** What is actually bound, which a config cannot say. */
  bound: readonly string[]
  /** Whether anything is listening at all. */
  listening: boolean
  /** The socket Caddy connects to while the public listener is up, and why not where it is not. */
  publicAt: string | null
  publicTrouble: string | null
  /**
   * The home network's door while it is up: `name:port`, and the page that
   * serves its certificate. Absent or null where it is not.
   */
  network?: { at: string; ca: string } | null
  /**
   * The tailnet as last asked (`tailnet.ts`): its name while `tailscale serve`
   * puts the away view on it, or why not. Absent is never asked.
   */
  tailnet?: { name: string | null; why: string | null }
  /** The public listener's certificate and version (`web-public.ts`). */
  health: readonly Health[]
  /** The ticket outstanding, if one is, and when it was minted. */
  ticket: { url: string; at: number } | null
  /** The device at the door, and when it started asking. */
  asking: { ask: PairingAsk; at: number } | null
  devices: readonly Device[]
  /** Which devices have a stream open right now. */
  live: ReadonlySet<string>
  streams: number
  problem: string | null
  now: number
}

/** What this machine is called in a sentence: the one a person is sitting at. */
export const MACHINE = process.platform === 'darwin' ? 'this Mac' : 'this machine'

/** How long a ticket is good for, and how long somebody has to answer the door. */
const TICKET_MS = 90_000
const ASKING_MS = 60_000

/** What the panel draws. Facts every frame, never remembered. */
export function awayView(facts: PanelFacts): AwayView {
  const code = facts.ticket === null ? null : codeFor(facts.ticket.url)
  return {
    // What is *listening*, never what the config says: a bind that failed is
    // a config that says yes and a machine that says no.
    listening: facts.listening,
    bind: facts.surface.bind,
    bound: facts.bound,
    reachable: facts.surface.bind === 'lan' ? routesOf(networkInterfaces()) : ['localhost'],
    machine: MACHINE,
    local: localOf(facts),
    remote: remoteOf(facts),
    ticket:
      facts.ticket === null
        ? null
        : {
            url: facts.ticket.url,
            secondsLeft: left(facts.ticket.at + TICKET_MS, facts.now),
          },
    code: code === null ? [] : blocksFor(code),
    asking:
      facts.asking === null
        ? null
        : {
            label: facts.asking.ask.label,
            from: whereFrom(facts.asking.ask.from, facts.asking.ask.host, MACHINE),
            // The address itself only where it is somebody else's: a stranger's
            // is the thing to check, and this machine's is noise.
            address: local(facts.asking.ask.from) ? '' : bare(facts.asking.ask.from),
            secondsLeft: left(facts.asking.at + ASKING_MS, facts.now),
            seconds: ASKING_MS / 1000,
          },
    devices: deviceViews(facts),
    streams: facts.streams,
    lan: LAN_IS_PLAINTEXT_SHORT,
    internet: PUBLIC_IS_THE_INTERNET_SHORT,
    agents: DEVICES_SEEN_BY_AGENTS,
    problem: facts.problem,
    public: publicOf(facts),
    network: networkOf(facts),
    tailnet: tailnetOf(facts),
    ...(pairingUrl(facts.surface) === null ? { cannotPair: noPairingSaid(facts.surface) } : {}),
  }
}

/** This laptop's own door, read from the socket rather than the configured port. */
export function localOf(facts: PanelFacts): AwayView['local'] {
  if (!facts.listening) return null
  const port = facts.bound.map((one) => /:(\d+)$/.exec(one)?.[1]).find((one) => one !== undefined)
  if (port === undefined) return null
  return { url: `http://localhost:${port}`, loopback: `http://127.0.0.1:${port}` }
}

/** The phone's HTTPS door, and the pairing and passkey it asks for. */
export function remoteOf(facts: PanelFacts): AwayView['remote'] {
  if (!facts.listening) return null
  const pairing = pairingUrl(facts.surface)
  const why = facts.tailnet?.why ?? null
  const setup =
    why === 'Tailscale is not on this machine'
      ? 'Install Tailscale and sign in with HTTPS, or turn on Settings › Away view › Home network'
      : (why ?? 'Set up Tailscale with HTTPS, or turn on Settings › Away view › Home network')
  if (pairing === null) return { url: null, said: setup }
  let url: URL
  try {
    url = new URL(pairing)
  } catch (err) {
    if (err instanceof TypeError) return { url: null, said: `${setup} — ${err.message}` }
    throw err
  }
  // localhost is this laptop's card, never a phone's: on a phone it names the phone.
  if (url.protocol !== 'https:') return { url: null, said: setup }
  const access = 'pairing and a passkey are required'
  if (facts.surface.tailnet === url.hostname)
    return { url: url.origin, said: `Tailscale · ${access}` }
  const network = facts.surface.network
  if (network !== null && network !== undefined && url.host === `${network.name}:${network.port}`) {
    return { url: url.origin, said: `Home network · ${access}` }
  }
  if (facts.surface.publicName === url.hostname) {
    return { url: url.origin, said: `Public name · ${access}` }
  }
  return { url: url.origin, said: `Trusted HTTPS name · ${access}` }
}

/**
 * The home network's door as the panel says it: up, with who that lets in, or
 * on in the config and not up, with where the warning is — never silent about
 * a door the person was told is there. Null where it is off.
 */
export function networkOf(facts: PanelFacts): AwayView['network'] {
  const wanted = facts.surface.network ?? null
  if (wanted === null || !facts.listening) return null
  const up = facts.network ?? null
  if (up === null) {
    return {
      at: `${wanted.name}:${wanted.port}`,
      up: false,
      ca: null,
      said: 'not listening: what went wrong is in the conversation',
    }
  }
  return { at: up.at, up: true, ca: up.ca, said: NETWORK_CA_IS_HERE_SHORT }
}

/**
 * Which https a phone is sent to, said once: the tailnet's name, where
 * Tailscale serves it and nothing is installed on the phone; otherwise why not,
 * so the `.local` door's certificate is never the answer without a reason.
 * Null while nothing listens or nobody asked.
 */
export function tailnetOf(facts: PanelFacts): AwayView['tailnet'] {
  const tailnet = facts.tailnet ?? null
  if (tailnet === null || !facts.listening) return null
  if (tailnet.name !== null && facts.surface.tailnet === tailnet.name) {
    return { name: tailnet.name, said: TAILNET_IS_YOURS_SHORT }
  }
  return tailnet.why === null ? null : { name: null, said: tailnet.why }
}

/**
 * The public listener as the panel says it: up, with what its health look
 * found, or set and not up, with why — never silent about a name the person
 * set and nothing answering on it. What another machine of the person's is
 * told of it too (`web-machine.ts`).
 */
export function publicOf(facts: PanelFacts): AwayView['public'] {
  const name = facts.surface.publicName
  if (name === null || !facts.listening) return null
  if (facts.publicAt === null) {
    return {
      name,
      up: false,
      lines: [{ said: facts.publicTrouble ?? 'nothing listens for Caddy', loud: true }],
    }
  }
  return { name, up: true, lines: facts.health }
}

/**
 * Where the code is drawn now: the panel, the Away page of Settings, or
 * nowhere. Settings draws it only on that page and not in a search, where the
 * rows are every page's and a code among them would be nobody's.
 */
export function codeShownOn(panel: Panel | null): 'panel' | 'settings' | null {
  if (panel?.kind === 'away') return 'panel'
  const page = panel?.kind === 'settings' && onSection(panel, 'away')
  return page ? 'settings' : null
}

/**
 * Where a device came from, in words a person can check against what they are
 * holding: this machine, `your network`, `Tailscale`, or `outside your
 * network` — never only an address, which was `::1 · reached localhost:7654`
 * and meant *this Mac* to nobody.
 *
 * **A loopback address that reached a name other than this machine's came
 * through a proxy** — `tailscale serve` connects from `127.0.0.1` — so it is
 * said as the name it came through rather than as this machine, which would be
 * exactly the wrong reassurance.
 */
export function whereFrom(address: string, host: string, machine: string): string {
  const at = bare(address)
  if (local(at)) {
    const name = hostname(host)
    return name === '' || local(name) || name === 'localhost' ? machine : `through ${name}`
  }
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(at) || /^fd7a:115c:a1e0:/i.test(at)) {
    return 'Tailscale'
  }
  const near =
    /^(10\.|192\.168\.|169\.254\.)/.test(at) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(at) ||
    /^f[cde][0-9a-f]{2}:/i.test(at)
  return near ? 'your network' : 'outside your network'
}

/** An address as the socket gives it, without the IPv4-in-IPv6 prefix. */
function bare(address: string): string {
  return address.replace(/^::ffff:/i, '')
}

/** Whether an address or a name is this machine's own loopback. */
function local(address: string): boolean {
  const at = bare(address)
  return at === '::1' || at.startsWith('127.') || at === 'localhost'
}

/** The name out of a `Host`: no port, no brackets. */
function hostname(host: string): string {
  const bracketed = host.match(/^\[([^\]]*)\]/)
  if (bracketed) return bracketed[1] ?? ''
  const colon = host.lastIndexOf(':')
  return colon === -1 || host.indexOf(':') !== colon ? host : host.slice(0, colon)
}

/** Seconds left until a deadline, and never a negative number. */
function left(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000))
}

/**
 * The devices, as the list draws them: who, from where, when, its passkey,
 * and whether it is connected now. Every one is the person's own, so there is
 * nothing about what it may do — only why one reads and does nothing, where
 * that is so.
 */
export function deviceViews(facts: PanelFacts, machine: string = MACHINE): AwayDevice[] {
  return facts.devices
    .filter((one) => one.revoked === null)
    .map((one) => ({
      id: one.id,
      label: one.label,
      // An old machine link was minted over SSH; the address it was minted
      // from is a shell's, not a place to name.
      from: one.owner ? 'over SSH' : whereFrom(one.from, one.host, machine),
      owner: one.owner,
      ...(one.passkey === null ? {} : { passkey: one.passkey.proved, passkeyMade: one.passkey.at }),
      ...readsOnlyOf(one, facts.surface),
      pairedAt: one.pairedAt,
      live: facts.live.has(one.id),
    }))
}

/**
 * Why a device reads and acts on nothing, where it does: paired in the clear
 * (`Device.clear`), whatever is trusted later — or bound to the public name,
 * which asks for a passkey before anything above `read` (`proven`), and with
 * none: it missed the minutes after pairing in which one is made. The host it
 * is bound to is the listener it paired on: the public listener refuses this
 * machine's own names, and the loopback one is never asked.
 */
function readsOnlyOf(one: Device, surface: Surface): Pick<AwayDevice, 'readsOnly'> {
  if (one.clear) return { readsOnly: 'in the clear' }
  if (one.passkey !== null || surface.passkeyMs <= 0 || surface.publicName === null) return {}
  const host = one.host.toLowerCase().replace(/:443$/, '')
  return host === surface.publicName ? { readsOnly: 'no passkey' } : {}
}

/**
 * A fresh code to scan, for the address a phone would reach this on.
 *
 * Beside `pairingUrl` because it is nothing but that URL with a ticket on it,
 * and the one rule worth having in one place: **the outstanding one is
 * cleared first**, so there is never a second live code for a phone that was
 * shown the first — a code somebody photographed and walked away from is a
 * credential, and only the one on the screen should be claimable.
 *
 * Nothing where the address cannot be worked out: a code that scans perfectly
 * and goes nowhere is worse than none, and the panel says why instead.
 */
export function mintPairing(tickets: Tickets, surface: Surface, now: number): void {
  const base = pairingUrl(surface)
  if (base === null) return
  tickets.clear()
  tickets.mint(base, now)
}

/**
 * A code wherever one is drawn and none is outstanding: the page opened, or the
 * one it showed ran out or was claimed. Asked on every frame that draws the
 * code, so nobody presses `New code` to see the first one. In memory only, as
 * every ticket is — never journaled, never on a frame the orchestrator reads.
 */
export function keepCode(
  tickets: Tickets,
  surface: Surface,
  listening: boolean,
  now: number,
): void {
  if (listening && tickets.outstanding(now).length === 0) mintPairing(tickets, surface, now)
}
