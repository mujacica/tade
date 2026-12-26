import { refuse } from './errors.ts'
import {
  type Asking,
  type Guarding,
  hostAllowed,
  hostOf,
  originMatches,
  originOf,
  quoted,
  schemesFor,
  type Verdict,
} from './guard.ts'
import { type Origin, thisMachine, trusted } from './surface.ts'

// The laptop's Away speaking `tade/1` (`@tade/protocol`), so a native client
// — Tade Mobile — has one protocol whichever machine it talks to (decided 26
// Dec: "the laptop's Away also speaks tade/1"). The protocol is answered by
// the protocol's own server (`LinkServer`, embedded: `away-link.ts`); what is
// here is **the door**: which of its requests reach it at all, asked of the
// same request description and the same facts the guard asks of every other
// route, so it is a table test and not a socket (`test/link-door.test.ts`).
//
// **Why it is a door of its own and not rows in `routes.ts`.** Every route
// there is a browser's: a cookie session, a CSRF token in a header, an exact
// `Origin` on a mutation, `Sec-Fetch-Site`. A `tade/1` device is no browser —
// it holds a device key, signs a nonce for a session, and presents the session
// in its first frame, so there is no cookie a page elsewhere could ride and no
// form that could post. Five of the guard's eight layers are about a browser
// carrying a credential it did not choose to send; asked of a device that
// sends none, they would refuse it for being what it is. So the layers that
// stand here are the ones that are about *where* the request is, and the
// credential's own layers are the protocol's:
//
// 1. **`Host`**, on every request and the upgrade — `hostAllowed`, the
//    rebinding defence and the listener rule, exactly as the guard's first.
// 2. **`Origin`, where a browser sent one**: a page on another site that
//    reaches this listener is refused, on a POST and on the socket. Absent is
//    a device, which is what a device sends.
// 3. **`Sec-Fetch-Site`, where sent**: `same-origin` or nothing.
// 4. **Only an origin a credential may not travel the clear from**
//    (`trusted`): this machine's own door, or `https` the config trusts.
//    Linking is pairing — a device's key becomes a credential here — so it
//    is asked where pairing is (`httpsName`'s rule): a code asked for over
//    plain http on the wifi is a device that could never be trusted to act.
// 5. **The session**: the protocol's — a nonce signed by a device's key,
//    minted for **this door** (`DoorAt.bound`), so one minted on this
//    machine's own door, where nothing more is asked, is never a session at
//    the public name.
// 6. **A person's yes at the machine**, for linking: the code is approved in
//    the window (`asked`), or by `tade web link` there. No code is ever
//    approved from away.
// 7. **The login, off this machine's door** (guard layer 8): a session
//    minted at a public door lasts only while the device's login does
//    (`loginUntil`). No login stands in for a passkey there yet — a Face
//    ID–locked device key is the next task's (`tade/enclave-key-sessions`) —
//    so until it does a session is minted on this machine's own door alone,
//    and elsewhere a device is told its login lapsed (`away-link.ts`'s `doorAt`).
//
// What a device may do once in is what every paired device may: the verbs,
// talking, its streams — each re-asked at the act exactly as a page's are
// (`acted.ts`, `asked.ts`), never widened for being a socket.

/** The protocol's paths, and the one socket. */
export const LINK_PATHS: ReadonlySet<string> = new Set([
  '/v1/devices/link',
  '/v1/devices/link/poll',
  '/v1/sessions/challenge',
  '/v1/sessions',
  '/v1/devices/leave',
])

/** Whether this path is the protocol's, at this listener: its routes, or its socket. */
export function isLinkPath(path: string, socket: string): boolean {
  return LINK_PATHS.has(path) || path === socket
}

/**
 * The door one `tade/1` request is at: where the guard's own layers say it
 * came in, or why it may not come in at all.
 *
 * `upgrade` for the socket, which a browser opens with an `Origin` and a
 * device without one; a POST otherwise. Nothing here reads a session — the
 * protocol does — so a request that passes is a request the protocol may
 * still refuse, and nothing that fails ever reaches it.
 */
export function linkDoor(
  asking: Asking,
  guarding: Guarding,
  upgrade: boolean,
): { ok: true; origin: Origin; at: string; here: boolean } | Extract<Verdict, { ok: false }> {
  if (!hostAllowed(asking.host, asking.listener, guarding, asking.tls)) {
    return no(`host offered: ${quoted(asking.host)} on the ${asking.listener} listener`)
  }
  const host = hostOf(asking.host ?? '')
  if (host === null) return no(`host offered: ${quoted(asking.host)}`)
  // A device sends no `Origin`, so the scheme is the best this listener could
  // have served the request as, the way a navigation's is read (`readScheme`):
  // `https` at the public name, whose proxy ends TLS before this socket, and at
  // a name the config trusts a proxy for.
  const stated = originOf(asking, host, guarding)
  const origin =
    asking.origin === null && schemesFor(asking, host, guarding.surface).includes('https')
      ? { ...stated, scheme: 'https' }
      : stated
  // A page elsewhere — a browser always says where it came from. The socket
  // is opened with `GET`, so its `Origin` is held to the same exact match a
  // mutation's is: another port of this very name is another origin.
  if (
    asking.origin !== null &&
    !originMatches(asking.origin, asking.host ?? '', schemesFor(asking, host, guarding.surface))
  ) {
    return no(`origin offered: ${quoted(asking.origin)}`)
  }
  if (asking.site !== null && asking.site !== '' && asking.site !== 'same-origin') {
    return no(`Sec-Fetch-Site said ${quoted(asking.site)}`)
  }
  // A POST is JSON, as every one of the protocol's is: a form cannot be one.
  if (!upgrade && !isJsonType(asking.contentType)) {
    return no(`content type offered: ${quoted(asking.contentType)}`)
  }
  if (!trusted(origin, guarding.surface)) {
    return {
      ok: false,
      refusal: refuse('locked', { needs: ['https'] }),
      why: `tade/1 from ${origin.scheme}://${origin.host}, which is not a trusted origin`,
    }
  }
  return {
    ok: true,
    origin,
    // What a device names in its proof: the origin it reached, as a browser
    // and `URL.origin` say it — the port only where it is not the scheme's own.
    at: originAt(origin.scheme, asking.host ?? host),
    here: thisMachine(origin),
  }
}

/** An origin as `URL.origin` writes it: lower case, and no default port. */
export function originAt(scheme: string, host: string): string {
  const bare = host.trim().toLowerCase()
  const own = scheme === 'https' ? ':443' : ':80'
  return `${scheme}://${bare.endsWith(own) ? bare.slice(0, -own.length) : bare}`
}

/** Whether a content type is JSON, parameters and casing aside. */
function isJsonType(value: string | null): boolean {
  return value !== null && value.split(';')[0]?.trim().toLowerCase() === 'application/json'
}

function no(why: string): Extract<Verdict, { ok: false }> {
  return { ok: false, refusal: refuse('bad_origin'), why }
}
