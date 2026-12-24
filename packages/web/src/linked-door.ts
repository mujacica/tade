import { createHash, timingSafeEqual } from 'node:crypto'
import type { Device } from './devices.ts'
import type { Session } from './guard.ts'
import type { PasskeyStanding } from './passkeys.ts'
import type { Surface } from './surface.ts'

// Away served by a Tade Server itself, at its own `/` (`places.ts`: one page
// for every machine). **One login, the server's own**: a browser there is a
// device linked to the server, logged in with its passkey, and its tade/1
// session — the one a desk's page mints from its device key inside that login
// (`/v1/sessions`) — is what the page's requests carry, in a cookie, because
// an `EventSource` cannot send `Authorization` (decided 24 Dec, over Spike C's
// WebSocket shape: one transport everywhere, the same as a laptop's Away).
//
// **The cookie holds the session token itself**: opaque, 256 random bits the
// server keeps only as a digest. It is not a second credential, never outlives
// the session, and a revoke ends it, since every request asks the server's own
// sessions whether it still is one (`LinkedDoor.sessionOf`). It is set only by
// the one door that mints a session (`/api/session`, the same proof and the
// same `mintSession` as `/v1/sessions`) and is never in a body a page reads.
//
// What a session is to Away's guard is a `Session` and a `Device` made from the
// server's device, so every layer the guard asks of a paired phone's cookie it
// asks of this: the exact `Host`, `Sec-Fetch-Site`, an exact `Origin` and JSON
// on a mutation, and the per-session CSRF value on every mutation. A session
// is only ever minted inside a live passkey login and never outlives it
// (`mintSession`), so the passkey layer (`proven`) holds while it does: its
// proof is the request itself, never Away's own window, which is not the
// server's `passkey_hours`.

/** The cookie's name: `__Host-`, so it is pinned to this origin exactly and must be `Secure`. */
export const LINKED_COOKIE = '__Host-tade_session'

/** The cookie's name over plain http on loopback, where `Secure` cannot be: a test's, a dev box's. */
export const LINKED_COOKIE_PLAIN = 'tade_session'

/** Who a session is, as the server that holds it answers (`LinkServer.sessionOf`). */
export interface LinkedSession {
  device: { id: string; label: string; kind: string; user: string; revoked: boolean }
  /** When the session ends, in this machine's clock: never past the passkey login it was minted in. */
  until: number
}

/** What a Tade Server hands its Away to admit its own devices by their tade/1 session. */
export interface LinkedDoor {
  /** Who a session token is, still; null where it is not one, ran out, or its device was revoked. */
  sessionOf(token: string): LinkedSession | null
  /**
   * Mint a session from a fresh proof — the body `/v1/sessions` takes — by the
   * very same checks and `mintSession`: its token and when it ends, or why not
   * in the word `/v1/sessions` refuses with.
   */
  mint(
    ask: unknown,
    origin: string,
  ): Promise<{ token: string; until: number } | { refused: string; status: number }>
  /** Drop one session, as signing out does: its cookie answers nothing from the next request. */
  end(token: string): void
}

/** The token a request's cookie carries, where it carries one in the session's shape. */
export function linkedTokenIn(cookie: string | null): string | null {
  if (cookie === null) return null
  for (const part of cookie.split(';')) {
    const at = part.indexOf('=')
    if (at < 0) continue
    const name = part.slice(0, at).trim()
    if (name !== LINKED_COOKIE && name !== LINKED_COOKIE_PLAIN) continue
    const value = part.slice(at + 1).trim()
    return /^[A-Za-z0-9_-]{32,128}$/.test(value) ? value : null
  }
  return null
}

/**
 * The CSRF value of one session: a digest of its token under its own label,
 * so it is per session, needs nothing kept beside the session, and says
 * nothing of the token it is made from.
 */
export function linkedCsrf(token: string): string {
  return createHash('sha256').update(`tade linked csrf\n${token}`).digest('base64url').slice(0, 32)
}

/** Whether a CSRF value offered is this session's, in constant time. */
export function linkedCsrfMatches(offered: string | null, token: string): boolean {
  if (offered === null) return false
  const want = Buffer.from(linkedCsrf(token))
  const got = Buffer.from(offered)
  return got.length === want.length && timingSafeEqual(got, want)
}

/**
 * The session and the device Away's guard and routes read, out of a tade/1
 * session: the device's own id and name, bound to the host it was asked at,
 * whose CSRF value is this session's (`linkedCsrf`), never paired in the
 * clear, and proven while the session holds. A node's session is never one, nor a lapsed one.
 */
export function linkedAsAway(
  token: string,
  session: LinkedSession,
  host: string,
  now: number,
): { session: Session; device: Device } | null {
  if (session.device.revoked || session.device.kind === 'node' || session.until <= now) return null
  const csrf = linkedCsrf(token)
  const proved = now
  return {
    session: { device: session.device.id, host, csrf, proved, clear: false },
    device: {
      id: session.device.id,
      label: session.device.label,
      digest: '',
      host,
      csrf,
      until: session.until,
      pairedAt: 0,
      clear: false,
      from: 'linked',
      revoked: null,
      owner: false,
      passkey: null,
    },
  }
}

/**
 * The `Set-Cookie` that carries a session: `__Host-` and `Secure` over https,
 * `HttpOnly`, `SameSite=Strict`, `Path=/`, and a `Max-Age` never past the
 * session's end. Over plain http on loopback alone the plain name, which a
 * `Secure` cookie could not be.
 */
export function linkedCookie(token: string, untilMs: number, now: number, secure: boolean): string {
  const age = Math.max(0, Math.floor((untilMs - now) / 1000))
  const parts = [
    `${secure ? LINKED_COOKIE : LINKED_COOKIE_PLAIN}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${age}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** The `Set-Cookie`s that remove it, under both names. */
export function linkedCookieCleared(secure: boolean): string[] {
  const names = secure ? [LINKED_COOKIE, LINKED_COOKIE_PLAIN] : [LINKED_COOKIE_PLAIN]
  return names.map(
    (name) =>
      `${name}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${name === LINKED_COOKIE || secure ? '; Secure' : ''}`,
  )
}

/**
 * Where a server's own device's passkey stands, as `/api/devices` says it: the
 * door asks, and a login holds until its session ends — the server's passkey
 * made it, so the page never draws Away's own enrolment for it.
 */
export function linkedStanding(until: number, surface: Surface): PasskeyStanding {
  return {
    asks: true,
    offered: true,
    made: true,
    proven: true,
    until: new Date(until).toISOString(),
    makeBy: null,
    hours: surface.passkeyMs / 3_600_000,
  }
}
