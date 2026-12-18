import { randomBytes } from 'node:crypto'
import type { Device } from './devices.ts'
import { hostOf, proven } from './guard.ts'
import { networkHost, type Origin, type Surface, sameHost, thisMachine } from './surface.ts'
import { ALGORITHMS, relyingParty, userIdOf } from './webauthn.ts'

// A passkey per device, and the login it is off this machine's door: the
// challenges this machine sets, what a device is offered, and what the page is
// told about where it stands. **Made at pairing, a passkey is how a remote
// device logs in** (decided 16 Dec): with none proved lately it reads nothing
// and does nothing (`proven`, `guard.ts`); on this machine's own door nothing is
// asked.
//
// **Made once, in the minutes after pairing, and never later** (`ENROL_MS`).
// A passkey is only worth what stood behind making it, and the one moment
// something did is the pairing: a code shown at the machine, claimed seconds
// ago. Later, the only thing standing behind a request is the session — which
// is exactly the credential a passkey is there to doubt — so a session copied
// off a phone that never made one could make its own and act. A device that
// let the minutes pass, or paired before this asked, can do nothing off this
// machine's door until it pairs again, and `PASSKEY_BEFORE_ACTING` says so
// where the hours are set.
//
// **One per device, and its own.** The user id is the device's id, so two of
// the person's devices sharing one keychain make two passkeys rather than the
// second quietly replacing the first, which iOS does for one relying party and
// one user — and the first device could then never prove itself again.
//
// **Every door but this machine's asks** (`proven`, `guard.ts`), and **every
// https name offers one** (`asks`, the spike's piece 3): the public name, a
// name in `trusted_hosts` (a tailnet's, through `tailscale serve`), and the
// home network's `.local` name on its own TLS listener. A passkey's relying
// party is a name, which an address never is, and it needs a secure context,
// which plain http on a network never is — so a plain `lan` bind and a bare
// address are doors nobody logs in at, and the page says so (`offered`).

/** How long after pairing a device may make its passkey. */
export const ENROL_MS = 15 * 60_000

/** How long a challenge this machine set may be answered. */
export const CHALLENGE_MS = 5 * 60_000

/** How many answers that did not hold one device gets, and over how long. */
export const PROVE_TRIES = 5
export const PROVE_WINDOW_MS = 10 * 60_000

/** How long the browser is told to wait for the person, in milliseconds. */
const ASK_MS = 120_000

/** The two ceremonies: making the passkey, and using it. */
export type Ceremony = 'create' | 'get'

/** A challenge this machine set, as it is checked when it is answered. */
export interface Challenge {
  ceremony: Ceremony
  /** 32 random bytes, base64url, exactly as handed out. */
  challenge: string
  until: number
  /** The `Origin` it was set for, exactly. The answer must be made there. */
  origin: string
  rpId: string
  /**
   * The one thing it was set for, where it was set for one: a Tade Server
   * desk's login, a link code or an invitation.
   */
  act?: string
}

/**
 * The challenges outstanding: **one per device**, taken on its answer whatever
 * came of it.
 *
 * In memory, like a pairing ticket and for its reason: a window that restarts
 * has set none, and the page asks for another. Asking again replaces the one
 * before, so two answers in flight cannot both find one; the map is keyed by
 * a device that holds a session, so it is as long as the device list.
 */
export class Challenges {
  private readonly held = new Map<string, Challenge>()

  /** A new challenge for this device, replacing any it had. */
  set(
    device: string,
    ceremony: Ceremony,
    origin: string,
    rpId: string,
    now: number,
    act?: string,
  ): Challenge {
    for (const [id, one] of this.held) if (now >= one.until) this.held.delete(id)
    const challenge: Challenge = {
      ceremony,
      challenge: randomBytes(32).toString('base64url'),
      until: now + CHALLENGE_MS,
      origin,
      rpId,
      ...(act === undefined ? {} : { act }),
    }
    this.held.set(device, challenge)
    return challenge
  }

  /**
   * The one this device was set, **taken** — before anything about the answer
   * is looked at — or null where there is none or it ran out.
   */
  take(device: string, now: number): Challenge | null {
    const one = this.held.get(device) ?? null
    this.held.delete(device)
    return one === null || now >= one.until ? null : one
  }

  clear(): void {
    this.held.clear()
  }
}

/**
 * Whether a request is where a passkey can be made and used: off this
 * machine's own door, with the hours above nought, on a host that is a name
 * served over https — the public name, a trusted host, or the home network's
 * own name.
 *
 * **Not the scheme**, which a read cannot say: a browser sends no `Origin` on a
 * same-origin `GET`, so `/api/devices` arriving through Caddy's plaintext
 * socket reads as `http` while the page is `https`. So the host decides: each
 * of those three is a name somebody serves https for — Caddy, a proxy named on
 * purpose, this machine's own TLS (`hostAllowed` lets the `.local` name in on
 * nothing else). The two passkey routes are mutations, whose `Origin` is the
 * page's own, and ask `https` themselves (`passkeyed.ts`).
 */
export function asks(origin: Origin, surface: Surface): boolean {
  return surface.passkeyMs > 0 && !thisMachine(origin) && httpsName(origin, surface)
}

/**
 * Whether a request names a host somebody serves https for, so a passkey could
 * be made there at all: a name and never an address, and one of the three —
 * the public name on the public listener (Caddy's socket), a trusted host (a
 * proxy named on purpose), or the home network's own name on its TLS listener.
 * What pairing asks (`paired.ts`), whatever the hours say.
 */
export function httpsName(origin: Origin, surface: Surface): boolean {
  if (!relyingParty(origin.host)) return false
  if (origin.listener === 'public' && networkHost(origin.host, surface)) return true
  // The public name is the public listener's alone (`hostAllowed`).
  const named = surface.publicName
  if (named !== null && sameHost(named, origin.host)) return origin.listener === 'public'
  return surface.trustedHosts.some((one) => sameHost(one, origin.host))
}

/** Which ceremony this device may begin now, or null for neither. */
export function ceremonyFor(device: Device, now: number): Ceremony | null {
  if (device.passkey !== null) return 'get'
  return now < device.pairedAt + ENROL_MS ? 'create' : null
}

/** The relying party for a device: the host its session is bound to, without a port. */
export function rpIdOf(device: Device): string {
  return (hostOf(device.host) ?? '').toLowerCase()
}

/**
 * What the page is told about this device's passkey, on `/api/devices`.
 *
 * A drawing hint: what decides is `proven` at every request.
 * Moments as ISO strings, so the page compares them with its own clock and the
 * machine's word for when is the one it draws.
 */
export interface PasskeyStanding {
  /**
   * Whether this door asks for a passkey login: every door but this machine's
   * own (`proven`). Where it does and none is proven, the page draws the login
   * and nothing else.
   */
  asks: boolean
  /** Whether a passkey can be made or used at this address at all (`asks` here). */
  offered: boolean
  /** Whether this device has made one. */
  made: boolean
  /**
   * Whether its last login holds now, by **this machine's** clock — the page
   * draws from this and never from its own, because a phone's clock is
   * somebody else's. A login that runs out while a page is open is said by
   * the request it refuses (`unproven`), which asks this again.
   */
  proven: boolean
  /** Until when the last login holds, or null: words, never the decision. */
  until: string | null
  /** Until when it may still make one, or null where it may not. */
  makeBy: string | null
  /** The setting, in hours, so the page can say how long a login lasts. */
  hours: number
}

export function passkeyStanding(
  device: Device,
  origin: Origin,
  surface: Surface,
  now: number,
): PasskeyStanding {
  const door = !thisMachine(origin)
  const offered = asks(origin, surface)
  const passkey = device.passkey
  const enrolBy = device.pairedAt + ENROL_MS
  return {
    asks: door,
    offered,
    made: passkey !== null,
    proven: door && passkey !== null && proven(origin, passkey.proved, surface, now),
    until:
      door && passkey !== null && passkey.proved <= now
        ? new Date(passkey.proved + surface.passkeyMs).toISOString()
        : null,
    makeBy: offered && passkey === null && now < enrolBy ? new Date(enrolBy).toISOString() : null,
    hours: surface.passkeyMs / 3_600_000,
  }
}

/**
 * What `navigator.credentials.create()` is handed, as JSON the page turns into
 * bytes (`passkey.js`).
 *
 * `attestation: 'none'` because nothing here reads which make of authenticator
 * it is; `userVerification: 'required'` because a tap is not a person; a
 * resident key *preferred*, which is what a passkey is and what a security key
 * may decline. No `authenticatorAttachment`: a phone's own, a security key and
 * another phone are all the person's.
 */
export function creationOptions(device: Device, challenge: Challenge): Record<string, unknown> {
  const name = device.label.trim() === '' ? 'this device' : device.label.slice(0, 64)
  return {
    challenge: challenge.challenge,
    rp: { id: challenge.rpId, name: 'Tade' },
    user: { id: userIdOf(device.id), name, displayName: name },
    pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
    timeout: ASK_MS,
    attestation: 'none',
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  }
}

/** What `navigator.credentials.get()` is handed: this device's passkey and no other. */
export function requestOptions(device: Device, challenge: Challenge): Record<string, unknown> {
  const passkey = device.passkey
  return {
    challenge: challenge.challenge,
    rpId: challenge.rpId,
    allowCredentials:
      passkey === null
        ? []
        : [
            {
              type: 'public-key',
              id: passkey.id,
              ...(passkey.transports.length === 0 ? {} : { transports: [...passkey.transports] }),
            },
          ],
    userVerification: 'required',
    timeout: ASK_MS,
  }
}
