import { describe, expect, it } from 'vitest'
import { type Asking, allowed, type Guarding, LOGGING_IN, proven } from '../src/guard.ts'
import { type Route, routesFor } from '../src/routes.ts'
import type { Origin, Surface } from '../src/surface.ts'

// The two doors (decided 16 Dec), as the cross-product over every route there
// is: **on this machine's own door** nothing is asked past `Host`, `Origin` and
// the token — the away view is the terminal; **anywhere else** a session is a
// passkey login (`proven`, the eighth layer of `allowed`): proven, it is the
// terminal too, every route; not, it reaches nothing but logging in and
// leaving. `guard.test.ts` holds the seven layers before it, and
// `passkey.test.ts` is the same gate over a real socket.

const NOW = Date.parse('2026-10-16T12:00:00Z')
const HOUR = 3_600_000
const NAME = 'tade.example.com'
const TAILNET = 'studio.yak-bebop.ts.net'
const CSRF = 'x'.repeat(43)

/** Everything on, so the table is every route a listener could build. */
const SURFACE: Surface = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  trustedHosts: [NAME, TAILNET],
  publicName: NAME,
  passkeyMs: 12 * HOUR,
  acting: true,
  talking: true,
  installing: false,
  keepsView: false,
  pushing: true,
  pushDetails: false,
}

const EVERY = routesFor(SURFACE)

/** One door: where a request arrives and what its page's origin is. */
interface Door {
  host: string
  origin: string
  listener: Origin['listener']
}

const LOOPBACK: Door = {
  host: '127.0.0.1:7654',
  origin: 'http://127.0.0.1:7654',
  listener: 'loopback',
}
const PUBLIC: Door = { host: NAME, origin: `https://${NAME}`, listener: 'public' }
/** `tailscale serve` on this box: the loopback listener, and not this machine's own door. */
const PROXIED: Door = { host: TAILNET, origin: `https://${TAILNET}`, listener: 'loopback' }

/** A request for `route` from a page at `door`, as a browser on it makes one. */
function asking(route: Route, door: Door): Asking {
  return {
    method: route.method,
    path: route.path,
    host: door.host,
    origin: route.mutates ? door.origin : null,
    site: 'same-origin',
    contentType: route.mutates ? 'application/json' : null,
    token: route.mutates ? CSRF : null,
    cookie: 'tade_away=00112233445566aa.whatever',
    tls: false,
    from: '192.168.1.42',
    listener: door.listener,
  }
}

function guarding(door: Door, proved: number | null): Guarding {
  return {
    surface: SURFACE,
    bound: ['127.0.0.1'],
    session: { device: '00112233445566aa', host: door.host, csrf: CSRF, proved },
    now: NOW,
    // A connect press on this machine's own door carries a ticket, not a session.
    ticketed: true,
  }
}

/** A door nobody needs a session for: the shell, pairing, a source sending the browser back. */
const sessionless = (route: Route) => route.public === true || route.connects === 'back'

describe('the loopback door', () => {
  it('lets a session do every route, with no passkey made or used', () => {
    for (const route of EVERY) {
      const verdict = allowed(asking(route, LOOPBACK), route, guarding(LOOPBACK, null))
      expect(verdict.ok, `${route.method} ${route.path}`).toBe(true)
    }
  })

  it('still asks Host, Origin and the token', () => {
    const act = EVERY.find((one) => one.verb === 'park') as Route
    const at = asking(act, LOOPBACK)
    const door = guarding(LOOPBACK, null)
    expect(allowed({ ...at, host: 'evil.example:7654' }, act, door).ok).toBe(false)
    expect(allowed({ ...at, origin: 'http://127.0.0.1:9999' }, act, door).ok).toBe(false)
    expect(allowed({ ...at, origin: null }, act, door).ok).toBe(false)
    expect(allowed({ ...at, token: 'y'.repeat(43) }, act, door).ok).toBe(false)
    expect(allowed(at, act, { ...door, session: null }).ok).toBe(false)
  })
})

describe('a remote door, logged in with the passkey', () => {
  for (const [when, proved] of [
    ['a minute ago', NOW - 60_000],
    ['eleven hours ago', NOW - 11 * HOUR],
  ] as const) {
    it(`lets a session proved ${when} do every route`, () => {
      for (const route of EVERY) {
        const verdict = allowed(asking(route, PUBLIC), route, guarding(PUBLIC, proved))
        expect(verdict.ok, `${route.method} ${route.path}`).toBe(true)
      }
    })
  }
})

describe('a remote door, not logged in', () => {
  const doors = { 'the public name': PUBLIC, 'a tailnet name through a proxy': PROXIED }
  const unproven = {
    never: null,
    'thirteen hours ago': NOW - 13 * HOUR,
    'from the future': NOW + HOUR,
  }
  for (const [where, door] of Object.entries(doors)) {
    for (const [when, proved] of Object.entries(unproven)) {
      it(`reaches nothing but logging in, on ${where}, proved ${when}`, () => {
        for (const route of EVERY) {
          const verdict = allowed(asking(route, door), route, guarding(door, proved))
          const name = `${route.method} ${route.path}`
          if (sessionless(route) || LOGGING_IN.has(route.name)) {
            expect(verdict.ok, name).toBe(true)
            continue
          }
          expect(verdict.ok, name).toBe(false)
          if (!verdict.ok) {
            expect(verdict.refusal.error, name).toBe('unproven')
            expect(verdict.refusal.status, name).toBe(403)
          }
        }
      })
    }
  }

  it('may read where its passkey stands, log in, and leave — and nothing else', () => {
    expect([...LOGGING_IN].sort()).toEqual([
      'devices',
      'passkey answer',
      'passkey challenge',
      'sign out',
    ])
    // Nothing of the work: a read is as closed as an act.
    for (const name of ['snapshot', 'stream', 'chat', 'agent', 'plain', 'park', 'set']) {
      const route = EVERY.find((one) => one.name === name || one.verb === name) as Route
      expect(allowed(asking(route, PUBLIC), route, guarding(PUBLIC, null)).ok, name).toBe(false)
    }
  })

  it('is asked after the origin, so it never says more than that would', () => {
    // A device on a plaintext origin, or paired in the clear, hears that —
    // not that a passkey would help.
    const act = EVERY.find((one) => one.verb === 'park') as Route
    const clear = allowed(asking(act, PUBLIC), act, {
      ...guarding(PUBLIC, null),
      session: { device: '00112233445566aa', host: NAME, csrf: CSRF, proved: null, clear: true },
    })
    expect(!clear.ok && clear.refusal.error).toBe('locked')
    // The public name is https alone (`schemesFor`, S9), so a plaintext origin
    // for it is refused at the origin itself, before any session is asked.
    const plain = allowed(
      { ...asking(act, PUBLIC), origin: `http://${NAME}` },
      act,
      guarding(PUBLIC, null),
    )
    expect(!plain.ok && plain.refusal.error).toBe('bad_origin')
  })
})

describe('proven', () => {
  it('is this machine’s own door by the listener and the Host, never a name alone', () => {
    const here: Origin = { scheme: 'http', host: '127.0.0.1', listener: 'loopback' }
    expect(proven(here, null, SURFACE, NOW)).toBe(true)
    expect(proven({ ...here, host: 'localhost' }, null, SURFACE, NOW)).toBe(true)
    // The loopback listener with another name is a proxy's, and asks.
    expect(
      proven({ scheme: 'https', host: TAILNET, listener: 'loopback' }, null, SURFACE, NOW),
    ).toBe(false)
    // A loopback name on the public listener is refused at the Host, and asks here too.
    expect(proven({ ...here, listener: 'public' }, null, SURFACE, NOW)).toBe(false)
  })

  it('proves nothing with the setting at nought: no remote session without a login', () => {
    const at: Origin = { scheme: 'https', host: NAME, listener: 'public' }
    expect(proven(at, NOW - 1, { ...SURFACE, passkeyMs: 0 }, NOW)).toBe(false)
    expect(proven(at, NOW - 1, SURFACE, NOW)).toBe(true)
  })
})
