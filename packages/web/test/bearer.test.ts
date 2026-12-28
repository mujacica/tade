import { describe, expect, it } from 'vitest'
import { type Asking, allowed, type Guarding } from '../src/guard.ts'
import type { Route } from '../src/routes.ts'
import { ACTS, ROUTES } from '../src/routes.ts'
import { bearerIn } from '../src/sessions.ts'
import type { Surface } from '../src/surface.ts'

// A native client's session — `Authorization: Bearer`, the `tade/1` session a
// phone's enclave key signed — asked of the guard as a table. It is asked every
// layer a cookie is but the two a browser's cookie needs (an `Origin` on a
// verb, the CSRF token), reaches a verb and nothing else, and is held to the
// passkey layer by when its key signed it (`proved`).

const NAME = 'mac.example.com'
const NOW = Date.parse('2026-12-26T12:00:00Z')
const SURFACE: Surface = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  trustedHosts: [NAME],
  publicName: NAME,
  passkeyMs: 12 * 3_600_000,
  acting: true,
  talking: true,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}
const PARK = ACTS.find((one) => one.verb === 'park') as Route
const SNAPSHOT = ROUTES.find((one) => one.name === 'snapshot') as Route
const SIGN_OUT = ROUTES.find((one) => one.name === 'sign out') as Route

/** A session the phone's key signed a minute ago, as `bearerNow` hands one to the guard. */
function guarding(proved: number | null = NOW - 60_000): Guarding {
  return {
    surface: SURFACE,
    bound: ['127.0.0.1'],
    session: { device: '00112233445566aa', host: NAME, csrf: '', proved, clear: false },
    now: NOW,
  }
}

/** A notification's action at the public name, through Caddy: no Origin, no cookie, no token. */
function asking(over: Partial<Asking> = {}): Asking {
  return {
    method: 'POST',
    path: PARK.path,
    host: NAME,
    origin: null,
    site: null,
    contentType: 'application/json',
    token: null,
    cookie: null,
    bearer: true,
    tls: false,
    from: '203.0.113.9',
    relayed: true,
    listener: 'public',
    ...over,
  }
}

describe('a native client’s bearer session at Away’s guard', () => {
  it('acts by a verb with no Origin and no token, off this machine’s door, once its key signed in', () => {
    const verdict = allowed(asking(), PARK, guarding())
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect(verdict.device).toBe('00112233445566aa')
      // The public name is `https` behind its proxy, which is a trusted origin to act from.
      expect(verdict.origin.scheme).toBe('https')
    }
  })

  it('is refused for a login its key signed longer ago than passkey_hours, or never', () => {
    for (const proved of [NOW - SURFACE.passkeyMs, null, NOW + 60_000]) {
      const verdict = allowed(asking(), PARK, guarding(proved))
      expect(verdict.ok, `proved ${proved}`).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error).toBe('unproven')
    }
  })

  it('reaches a verb and nothing else: no read, no page, no sign-out', () => {
    for (const route of [SNAPSHOT, SIGN_OUT]) {
      const method = route.mutates ? 'POST' : 'GET'
      const verdict = allowed(asking({ method, path: route.path }), route, guarding())
      expect(verdict.ok, route.name).toBe(false)
      // A read is no session; a mutation that is no verb is asked its `Origin` first.
      if (!verdict.ok) expect(['no_session', 'bad_origin']).toContain(verdict.refusal.error)
    }
    const withOrigin = asking({ path: SIGN_OUT.path, origin: `https://${NAME}` })
    const out = allowed(withOrigin, SIGN_OUT, guarding())
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.refusal.error).toBe('no_session')
  })

  it('is no session at all without one, and holds a browser’s Origin to the host exactly', () => {
    expect(allowed(asking(), PARK, { ...guarding(), session: null }).ok).toBe(false)
    const foreign = allowed(asking({ origin: 'https://evil.example' }), PARK, guarding())
    expect(foreign.ok).toBe(false)
    if (!foreign.ok) expect(foreign.refusal.error).toBe('bad_origin')
    expect(allowed(asking({ site: 'cross-site' }), PARK, guarding()).ok).toBe(false)
    expect(allowed(asking({ contentType: 'text/plain' }), PARK, guarding()).ok).toBe(false)
    expect(allowed(asking({ host: 'evil.example' }), PARK, guarding()).ok).toBe(false)
  })

  it('is minted for one host: a session from another name is no session here', () => {
    const elsewhere = { ...guarding(), session: { ...guarding().session!, host: 'other.example' } }
    const verdict = allowed(asking(), PARK, elsewhere)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.refusal.error).toBe('no_session')
  })

  it('leaves a cookie’s verb asking its Origin and its token as before', () => {
    const cookie = asking({ bearer: false, cookie: 'tade_away=x' })
    const verdict = allowed(cookie, PARK, guarding())
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.refusal.error).toBe('bad_origin')
  })
})

describe('the bearer header', () => {
  it('is one token in the shape a tade/1 session is minted in, or nothing', () => {
    const token = 'A'.repeat(43)
    expect(bearerIn(`Bearer ${token}`)).toBe(token)
    for (const header of [
      null,
      '',
      token,
      `bearer ${token}`,
      `Bearer ${token} ${token}`,
      `Bearer ${'A'.repeat(20)}`,
      `Bearer ${'A'.repeat(42)}=`,
      `Basic ${token}`,
    ])
      expect(bearerIn(header), String(header)).toBeNull()
  })
})
