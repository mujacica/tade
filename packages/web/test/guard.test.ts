import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONNECT_UNTICKETED } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  type Asking,
  allowed,
  type Guarding,
  hostAllowed,
  hostOf,
  isJson,
  originMatches,
  originOf,
  pairKeyOf,
  parseOrigin,
  quoted,
  schemesFor,
  tokenMatches,
  Window,
} from '../src/guard.ts'
import { NEVER_TRUSTED } from '../src/headers.ts'
import type { Route } from '../src/routes.ts'
import { ACTS, ANSWERS_THERE, CONNECTS, HOOKS, ROUTES } from '../src/routes.ts'
import { type Surface, thisMachine } from '../src/surface.ts'

// What has to be true before a route runs, asked as the cross-product rather
// than once per route somebody remembered.

const LAN: Surface = {
  enabled: true,
  bind: 'lan',
  port: 7654,
  trustedHosts: ['studio.yak-bebop.ts.net'],
  publicName: null,
  passkeyMs: 0,
  acting: true,
  talking: false,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}

const SESSION = {
  device: '00112233445566aa',
  host: '192.168.1.10:7654',
  csrf: 'x'.repeat(43),
  proved: null,
}

/** The moment every request here is made at. */
const NOW = Date.parse('2026-10-16T12:00:00Z')

function guarding(over: Partial<Guarding> = {}): Guarding {
  return { surface: LAN, bound: ['192.168.1.10', '::1'], session: SESSION, now: NOW, ...over }
}

function asking(over: Partial<Asking> = {}): Asking {
  return {
    method: 'GET',
    path: '/api/snapshot',
    host: '192.168.1.10:7654',
    origin: null,
    site: 'same-origin',
    contentType: null,
    token: null,
    cookie: 'tade_away=00112233445566aa.whatever',
    tls: false,
    from: '192.168.1.42',
    // A phone on the wifi, which is a public listener: anybody who can reach
    // the address can open one.
    listener: 'public',
    ...over,
  }
}

const READ = route('snapshot')
const PAIR = route('pair')
const SIGN_OUT = route('sign out')
const SHELL = route('shell')

function route(name: string): Route {
  const found = ROUTES.find((one) => one.name === name)
  if (found === undefined) throw new Error(`no route called ${name}`)
  return found
}

describe('the Host allow-list, which is the DNS-rebinding defence', () => {
  it('refuses a host that is not this machine, on a GET', () => {
    // The attack: a page at evil.example whose DNS answers with this machine's
    // address. The browser sends `Host: evil.example` and the cookie with it,
    // because a cookie follows the name and not the address. Refused before
    // anything is routed, which is why this check is on reads too.
    const verdict = allowed(asking({ host: 'evil.example' }), READ, guarding())
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.refusal.status).toBe(403)
      expect(verdict.refusal.error).toBe('bad_origin')
      // The host that was offered is in the journal's sentence and not the
      // page's: the page is told one thing, in Tade's words.
      expect(verdict.why).toContain('evil.example')
      expect(verdict.refusal.said).not.toContain('evil.example')
    }
  })

  it('refuses the same attack on the shell, which needs no session', () => {
    expect(allowed(asking({ host: 'evil.example' }), SHELL, guarding()).ok).toBe(false)
  })

  it('allows this machine in all three spellings on the loopback listener, and the address it bound', () => {
    for (const host of ['localhost:7654', '127.0.0.1:7654', '[::1]:7654'])
      expect(hostAllowed(host, 'loopback', guarding()), host).toBe(true)
    expect(hostAllowed('192.168.1.10:7654', 'public', guarding())).toBe(true)
  })

  it('refuses this machine in every spelling on a public listener, bound or not', () => {
    // Nobody elsewhere reaches this machine by `localhost`, so a public
    // listener being told it is a claim — one header from across the internet.
    // `::1` is in the fixture's bound list, and still refused: a name is this
    // machine's on the loopback listener only.
    for (const host of ['localhost:7654', '127.0.0.1:7654', '[::1]:7654', 'app.localhost'])
      expect(hostAllowed(host, 'public', guarding()), host).toBe(false)
  })

  it('allows a trusted host out of the config, and nothing else', () => {
    expect(hostAllowed('studio.yak-bebop.ts.net', 'public', guarding())).toBe(true)
    expect(hostAllowed('studio.yak-bebop.ts.net.evil.example', 'public', guarding())).toBe(false)
    // The same name with the config empty: a trusted host is a thing somebody
    // wrote down, never one a request can claim.
    expect(
      hostAllowed(
        'studio.yak-bebop.ts.net',
        'loopback',
        guarding({ surface: { ...LAN, trustedHosts: [] } }),
      ),
    ).toBe(false)
  })

  it('never allows the wildcard it bound, because no browser asks for one', () => {
    const wide = guarding({ bound: ['0.0.0.0', '::'] })
    expect(hostAllowed('0.0.0.0:7654', 'public', wide)).toBe(false)
    expect(hostAllowed('[::]:7654', 'public', wide)).toBe(false)
  })

  it('refuses a Host that is two claims, or no claim at all', () => {
    expect(hostOf('a.example, b.example')).toBeNull()
    expect(hostOf('a.example b.example')).toBeNull()
    expect(hostOf('')).toBeNull()
    expect(hostOf('[::1')).toBeNull()
    expect(hostOf('a.example:notaport')).toBeNull()
    expect(hostAllowed(null, 'loopback', guarding())).toBe(false)
  })

  it('ignores the port when deciding the host, and keeps it everywhere else', () => {
    expect(hostOf('192.168.1.10:7654')).toBe('192.168.1.10')
    expect(hostOf('[::1]:7654')).toBe('[::1]')
    // But a session minted on one port is not a session on another: the host
    // check is port-insensitive, the session binding is not.
    const other = allowed(asking({ host: '192.168.1.10:9999' }), READ, guarding())
    expect(other.ok).toBe(false)
    if (!other.ok) expect(other.refusal.error).toBe('no_session')
  })
})

describe('Origin, on a mutation', () => {
  const mutation = (over: Partial<Asking> = {}): Asking =>
    asking({
      method: 'DELETE',
      path: '/api/devices/00112233445566aa',
      origin: 'http://192.168.1.10:7654',
      contentType: 'application/json',
      token: SESSION.csrf,
      ...over,
    })

  it('allows the exact origin of the host that was accepted', () => {
    expect(allowed(mutation(), SIGN_OUT, guarding()).ok).toBe(true)
  })

  it('refuses a mutation with no Origin at all', () => {
    // Absent is a refusal and not a pass. Every non-browser client sends no
    // `Origin`, and a verb is not for one.
    const verdict = allowed(mutation({ origin: null }), SIGN_OUT, guarding())
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.why).toContain('no Origin')
  })

  it('refuses an origin on another port of this very address', () => {
    // The case the host check cannot see and the one that is real on a laptop:
    // a cookie reaches every listener on an address, so a dev server on 3000
    // of this machine is a different origin holding a perfectly good cookie.
    expect(allowed(mutation({ origin: 'http://192.168.1.10:3000' }), SIGN_OUT, guarding()).ok).toBe(
      false,
    )
  })

  it('refuses a prefix, a suffix and a scheme that do not match exactly', () => {
    for (const origin of [
      'http://192.168.1.10:7654.evil.example',
      'http://evil.example',
      'https://192.168.1.10:7654',
      'http://192.168.1.100:7654',
      'http://192.168.1.10',
      'null',
      'not an origin',
    ])
      expect(allowed(mutation({ origin }), SIGN_OUT, guarding()).ok, origin).toBe(false)
  })

  it('reads a default port as the default port', () => {
    const host = 'studio.yak-bebop.ts.net'
    expect(originMatches(`http://${host}`, host, ['http'])).toBe(true)
    expect(originMatches(`https://${host}`, `${host}:443`, ['https'])).toBe(true)
    expect(originMatches(`http://${host}`, `${host}:7654`, ['http'])).toBe(false)
  })

  it('refuses a scheme this listener could not have served', () => {
    // A page on `https://192.168.1.10:7654` would need TLS on this very
    // address, which is somebody already on the machine — so it is not the
    // attack this stops. What it stops is the claim being accepted at all,
    // which is what "exact match" has to mean to be worth saying.
    expect(originMatches('https://192.168.1.10:7654', '192.168.1.10:7654', ['http'])).toBe(false)
    expect(originMatches('http://192.168.1.10:7654', '192.168.1.10:7654', ['http'])).toBe(true)
  })

  it('allows https on a plaintext socket only for a host the config trusts', () => {
    // `tailscale serve` terminates TLS and connects to loopback in the clear,
    // so a genuine `https` origin arrives on a plaintext socket — for the
    // hosts somebody wrote down, and no others.
    expect(schemesFor(asking({ tls: false }), 'studio.yak-bebop.ts.net', LAN)).toEqual([
      'http',
      'https',
    ])
    expect(schemesFor(asking({ tls: false }), '192.168.1.10', LAN)).toEqual(['http'])
    expect(schemesFor(asking({ tls: true }), '192.168.1.10', LAN)).toEqual(['https'])
  })

  it('takes only https for the public name from the public listener, though Caddy speaks plaintext to it', () => {
    // Security audit S9: `http://<public name>` is answered by Caddy with a
    // redirect and HSTS, so no page of ours is ever that origin. A mutation
    // claiming it is refused at the origin layer, not left to the cookie.
    const name = 'tade.example.com'
    const surface = { ...LAN, trustedHosts: [name], publicName: name }
    const pairing = (origin: string) =>
      asking({
        method: 'POST',
        path: PAIR.path,
        host: name,
        origin,
        contentType: 'application/json',
        cookie: null,
      })
    const at = guarding({ surface, session: null })
    const plain = allowed(pairing(`http://${name}`), PAIR, at)
    expect(plain.ok).toBe(false)
    if (!plain.ok) expect(plain.refusal.error).toBe('bad_origin')
    expect(allowed(pairing(`https://${name}`), PAIR, at).ok).toBe(true)
    expect(schemesFor(asking({ tls: false }), name, surface)).toEqual(['https'])
    // A `lan` bind is a public listener too, and plaintext by design: its own
    // address keeps the socket's scheme, and a proxy's name its two.
    expect(schemesFor(asking({ tls: false }), '192.168.1.10', surface)).toEqual(['http'])
    expect(schemesFor(asking({ tls: false }), 'studio.yak-bebop.ts.net', LAN)).toEqual([
      'http',
      'https',
    ])
  })

  it('parses an origin, or says it is not one', () => {
    expect(parseOrigin('http://a.example:80')).toEqual({
      scheme: 'http',
      host: 'a.example',
      port: '80',
    })
    expect(parseOrigin('http://[::1]:7654')?.host).toBe('[::1]')
    for (const bad of ['', 'null', 'file:///etc/passwd', 'ws://a.example', 'http://a.example/path'])
      expect(parseOrigin(bad), bad).toBeNull()
  })
})

describe('Sec-Fetch-Site', () => {
  it('refuses a cross-site fetch of a data route', () => {
    for (const site of ['cross-site', 'same-site', 'none'])
      expect(allowed(asking({ site }), READ, guarding()).ok, site).toBe(false)
  })

  it('allows it absent, because curl and older browsers send none', () => {
    expect(allowed(asking({ site: null }), READ, guarding()).ok).toBe(true)
  })

  it('does not apply to opening the shell, which is how anybody ever opens it', () => {
    // A scanned code is a typed URL, which is `none`; a followed link is
    // `cross-site`. Requiring `same-origin` here would refuse every real way
    // in and allow only the one nobody uses.
    for (const site of ['none', 'cross-site', 'same-site', null])
      expect(allowed(asking({ site, path: '/' }), SHELL, guarding()).ok, String(site)).toBe(true)
  })
})

describe('the content type, so a form post is never a verb', () => {
  it('refuses the three types a cross-site form can send', () => {
    for (const contentType of [
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      null,
    ]) {
      const verdict = allowed(
        asking({
          method: 'POST',
          path: '/api/pair',
          origin: 'http://192.168.1.10:7654',
          contentType,
        }),
        PAIR,
        guarding(),
      )
      expect(verdict.ok, String(contentType)).toBe(false)
    }
  })

  it('allows JSON, parameters and casing aside', () => {
    for (const contentType of ['application/json', 'Application/JSON; charset=utf-8'])
      expect(
        allowed(
          asking({
            method: 'POST',
            path: '/api/pair',
            origin: 'http://192.168.1.10:7654',
            contentType,
          }),
          PAIR,
          guarding(),
        ).ok,
        contentType,
      ).toBe(true)
  })
})

describe('reading a conversation further back', () => {
  // `/api/chat` is a read like the snapshot: a session bound to this host, a
  // fetch from the page itself, and nothing above `read`.
  const BACK = [
    { route: route('chat'), path: '/api/chat?before=2026-10-08T14:00:00.000Z%230' },
    { route: route('chat find'), path: '/api/chat/find?q=disk' },
    { route: route('chat page'), path: '/api/chat/page?page=4096' },
  ]

  it('is answered with a session, from the page itself', () => {
    for (const one of BACK)
      expect(allowed(asking({ path: one.path }), one.route, guarding()).ok, one.path).toBe(true)
  })

  it('is refused with no session, to another host, and to a fetch from another site', () => {
    for (const one of BACK) {
      const none = allowed(asking({ path: one.path }), one.route, guarding({ session: null }))
      expect(none.ok, one.path).toBe(false)
      if (!none.ok) expect(none.refusal.error).toBe('no_session')
      expect(
        allowed(asking({ path: one.path, host: 'evil.example' }), one.route, guarding()).ok,
      ).toBe(false)
      for (const site of ['cross-site', 'same-site', 'none'])
        expect(allowed(asking({ path: one.path, site }), one.route, guarding()).ok, site).toBe(
          false,
        )
    }
  })
})

describe('the session', () => {
  it('refuses a data read with none', () => {
    const verdict = allowed(asking(), READ, guarding({ session: null }))
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.refusal.status).toBe(401)
      expect(verdict.refusal.error).toBe('no_session')
    }
  })

  it('refuses one minted for another host, which is the port answer', () => {
    const verdict = allowed(
      asking({ host: 'localhost:7654', listener: 'loopback' }),
      READ,
      guarding({ session: { ...SESSION, host: '192.168.1.10:7654' } }),
    )
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.refusal.error).toBe('no_session')
  })

  it('refuses a mutation whose token is missing, wrong or the wrong length', () => {
    for (const token of [null, '', 'y'.repeat(43), 'x'.repeat(42), SESSION.csrf.slice(0, -1)]) {
      const verdict = allowed(
        asking({
          method: 'DELETE',
          path: '/api/devices/00112233445566aa',
          origin: 'http://192.168.1.10:7654',
          contentType: 'application/json',
          token,
        }),
        SIGN_OUT,
        guarding(),
      )
      expect(verdict.ok, String(token)).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error).toBe('bad_origin')
    }
  })

  it('compares the token without short-circuiting on length', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true)
    expect(tokenMatches('abd', 'abc')).toBe(false)
    expect(tokenMatches('ab', 'abc')).toBe(false)
    expect(tokenMatches(null, 'abc')).toBe(false)
  })

  it('refuses a public mutating route that is not the one that mints a session', () => {
    // The combination nothing else would catch: no session needed *and* it
    // changes something is a route with no token layer. `routes.ts` carries
    // `opens` on the one route that is allowed to be both, and the guard
    // enforces it — so a route added as public and mutating without it is
    // refused at runtime rather than quietly exempt from the token.
    const { opens: _opens, ...careless } = PAIR
    const verdict = allowed(
      asking({
        method: 'POST',
        path: '/api/pair',
        origin: 'http://192.168.1.10:7654',
        contentType: 'application/json',
      }),
      careless,
      guarding({ session: null }),
    )
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.why).toContain('without being the pairing route')
  })

  it('needs none for the shell or for pairing, which has none to present', () => {
    expect(allowed(asking({ path: '/' }), SHELL, guarding({ session: null })).ok).toBe(true)
    expect(
      allowed(
        asking({
          method: 'POST',
          path: '/api/pair',
          origin: 'http://192.168.1.10:7654',
          contentType: 'application/json',
        }),
        PAIR,
        guarding({ session: null }),
      ).ok,
    ).toBe(true)
  })
})

describe('the trusted origin an act needs', () => {
  it('refuses every act to a device paired in the clear, from this machine too', () => {
    // Its cookie crossed a network anybody on it could read, so it reads and
    // never acts — whatever origin it is asked from now.
    for (const at of [asking(), asking({ host: 'localhost:7654', listener: 'loopback' })]) {
      const verdict = allowed(
        at,
        { ...READ, needs: 'steer' },
        guarding({ session: { ...SESSION, host: at.host ?? '', clear: true } }),
      )
      expect(!verdict.ok && verdict.refusal.error).toBe('locked')
      if (!verdict.ok) expect(verdict.refusal.needs).toEqual(['https'])
    }
    // And it still reads.
    const read = allowed(
      asking({ method: 'GET', origin: null }),
      READ,
      guarding({ session: { ...SESSION, clear: true } }),
    )
    expect(read.ok).toBe(true)
  })

  it('refuses an act over plain HTTP off this machine', () => {
    // Plain HTTP buys no act, and the point of asking it here rather than at
    // pairing:
    // the network a device is on changes, so a session that may steer on the
    // sofa may not steer from a cafe. A `locked`, which the page draws as
    // *that needs turning on at the machine*.
    const verdict = allowed(asking(), { ...READ, needs: 'steer' }, guarding({ session: SESSION }))
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.refusal.error).toBe('locked')
      expect(verdict.why).toContain('not a trusted origin')
      // Named apart from a setting turned off: the fix is https, not a switch.
      expect(verdict.refusal.needs).toEqual(['https'])
    }
  })

  it('allows the same act from this machine, and from a trusted https host', () => {
    const steering = { ...READ, needs: 'steer' as const }
    const session = SESSION
    expect(
      allowed(
        asking({ host: 'localhost:7654', listener: 'loopback' }),
        steering,
        guarding({ session: { ...session, host: 'localhost:7654' } }),
      ).ok,
    ).toBe(true)
    // `tailscale serve` connects to the loopback listener, and says whose name
    // it was reached by.
    expect(
      allowed(
        asking({
          host: 'studio.yak-bebop.ts.net',
          origin: 'https://studio.yak-bebop.ts.net',
          listener: 'loopback',
        }),
        steering,
        guarding({ session: { ...session, host: 'studio.yak-bebop.ts.net' } }),
      ).ok,
    ).toBe(true)
  })

  it('reads the origin’s scheme and not the socket, because a proxy terminates TLS', () => {
    // `tailscale serve` connects to loopback in the clear and serves `https`
    // to the phone, so the socket says plaintext and the credential did not
    // travel in the clear. The browser's own `Origin` is what says which.
    expect(
      originOf(
        asking({ origin: 'https://studio.yak-bebop.ts.net', tls: false }),
        'studio.yak-bebop.ts.net',
      ),
    ).toEqual({ scheme: 'https', host: 'studio.yak-bebop.ts.net', listener: 'public' })
    // And an `Origin` for some other host is not this request's origin.
    expect(originOf(asking({ origin: 'https://evil.example' }), '192.168.1.10')).toEqual({
      scheme: 'http',
      host: '192.168.1.10',
      listener: 'public',
    })
  })

  it('needs no trusted origin to read, which is the whole of what a LAN is for', () => {
    expect(allowed(asking(), READ, guarding()).ok).toBe(true)
  })
})

describe('this machine is the loopback listener and a loopback Host, both', () => {
  // The OpenClaw gateways of January 2026 (openclaw
  // issue #2245): a proxy on the same box made the internet arrive from
  // `127.0.0.1`, and loopback was trusted. Here the listener is the server's
  // own answer and the `Host` is the request's, and a request is this machine
  // only where both say so. Every cell of {listener} × {Host} × {session} is
  // written out below, and a cell nobody wrote down fails rather than passing.
  //
  // "Minted for this machine" is what the owner session will be: a
  // session bound to a loopback host, the first one worth stealing from
  // another machine. It may only ever be used on the loopback listener.

  const NAME = 'tade.example.com'
  const MACHINE = ['127.0.0.1:7654', 'localhost:7654', '[::1]:7654']
  const HOSTS = {
    'this machine': MACHINE,
    'a trusted name': [NAME],
    'an unknown name': ['evil.example'],
  }
  type Host = keyof typeof HOSTS
  const SESSIONS = ['minted for this machine', 'minted for the trusted name', 'none'] as const
  type Minted = (typeof SESSIONS)[number]
  type Answer = 'ok' | 401 | 403

  const STEER = ACTS.find((one) => one.needs === 'steer')
  if (STEER === undefined) throw new Error('no act needs steer')
  // A loopback bind, as a public listener (V3's socket) would sit beside it,
  // and the name a proxy in front of it answers for.
  const BESIDE = guarding({
    surface: { ...LAN, trustedHosts: [NAME] },
    bound: ['127.0.0.1', '::1'],
  })

  // What a reading and an act get, cell by cell. Written out rather than
  // worked out, so that the rule is read here and not re-derived from the code.
  const CELLS: Record<string, { read: Answer; act: Answer }> = {
    'loopback × this machine × minted for this machine': { read: 'ok', act: 'ok' },
    'loopback × this machine × minted for the trusted name': { read: 401, act: 401 },
    'loopback × this machine × none': { read: 401, act: 401 },
    'loopback × a trusted name × minted for this machine': { read: 401, act: 401 },
    'loopback × a trusted name × minted for the trusted name': { read: 'ok', act: 'ok' },
    'loopback × a trusted name × none': { read: 401, act: 401 },
    'loopback × an unknown name × minted for this machine': { read: 403, act: 403 },
    'loopback × an unknown name × minted for the trusted name': { read: 403, act: 403 },
    'loopback × an unknown name × none': { read: 403, act: 403 },
    // Public, whatever it says about itself: this machine's names are refused
    // at the door, so a session minted for this machine is never reached.
    'public × this machine × minted for this machine': { read: 403, act: 403 },
    'public × this machine × minted for the trusted name': { read: 403, act: 403 },
    'public × this machine × none': { read: 403, act: 403 },
    'public × a trusted name × minted for this machine': { read: 401, act: 401 },
    'public × a trusted name × minted for the trusted name': { read: 'ok', act: 'ok' },
    'public × a trusted name × none': { read: 401, act: 401 },
    'public × an unknown name × minted for this machine': { read: 403, act: 403 },
    'public × an unknown name × minted for the trusted name': { read: 403, act: 403 },
    'public × an unknown name × none': { read: 403, act: 403 },
  }

  // The browser's own `Origin` for each: this machine over plain HTTP, the
  // trusted name over `https` that a proxy ended, a stranger's name as it says.
  function originFor(kind: Host, host: string): string {
    return kind === 'this machine' ? `http://${host}` : `https://${host}`
  }

  // A session for this machine is minted for the spelling being tried, so
  // that the only thing between it and the request is the listener.
  function sessionFor(minted: Minted, kind: Host, host: string): Guarding['session'] {
    if (minted === 'none') return null
    const mine = kind === 'this machine' ? host : '127.0.0.1:7654'
    return {
      ...SESSION,
      host: minted === 'minted for this machine' ? mine : NAME,
    }
  }

  function answerOf(verdict: ReturnType<typeof allowed>): Answer {
    if (verdict.ok) return 'ok'
    return verdict.refusal.status === 401 ? 401 : 403
  }

  for (const listener of ['loopback', 'public'] as const) {
    for (const [kind, spellings] of Object.entries(HOSTS) as [Host, string[]][]) {
      for (const minted of SESSIONS) {
        const cell = `${listener} × ${kind} × ${minted}`
        it(cell, () => {
          const want = CELLS[cell]
          expect(want, `no answer was written down for ${cell}`).toBeDefined()
          for (const host of spellings) {
            const over = { listener, host, cookie: 'tade_away=whatever' }
            const at = { ...BESIDE, session: sessionFor(minted, kind, host) }
            const read = allowed(asking({ ...over, origin: null }), READ, at)
            const act = allowed(
              asking({
                ...over,
                method: 'POST',
                path: STEER.path,
                origin: originFor(kind, host),
                contentType: 'application/json',
                token: SESSION.csrf,
              }),
              STEER,
              at,
            )
            expect({ read: answerOf(read), act: answerOf(act) }, host).toEqual(want)
            // Where an act goes through, the origin it carries on to the gate
            // that asks again at the act says which it was.
            if (act.ok) expect(thisMachine(act.origin), host).toBe(kind === 'this machine')
          }
        })
      }
    }
  }

  it('has written down every cell and no cell that does not exist', () => {
    expect(Object.keys(CELLS)).toHaveLength(2 * Object.keys(HOSTS).length * SESSIONS.length)
  })

  it('pairs as this machine on the loopback listener and never on a public one', () => {
    // The two routes that need no session: the shell, and the pairing that
    // mints one. On a public listener this machine's name refuses both, so no
    // session can ever be minted *for* this machine from outside it — and a
    // pairing is paired in the clear unless both halves are, or the origin is
    // trusted.
    for (const [listener, kind, want] of [
      ['loopback', 'this machine', 'ok'],
      ['loopback', 'a trusted name', 'ok'],
      ['loopback', 'an unknown name', 403],
      ['public', 'this machine', 403],
      ['public', 'a trusted name', 'ok'],
      ['public', 'an unknown name', 403],
    ] as const) {
      for (const host of HOSTS[kind]) {
        const pairing = allowed(
          asking({
            listener,
            host,
            method: 'POST',
            path: '/api/pair',
            origin: originFor(kind, host),
            contentType: 'application/json',
            cookie: null,
          }),
          PAIR,
          { ...BESIDE, session: null },
        )
        const shell = allowed(asking({ listener, host, path: '/', site: 'none' }), SHELL, {
          ...BESIDE,
          session: null,
        })
        expect([answerOf(pairing), answerOf(shell)], `${listener} × ${host}`).toEqual([want, want])
        if (pairing.ok) {
          expect(thisMachine(pairing.origin)).toBe(
            listener === 'loopback' && kind === 'this machine',
          )
        }
      }
    }
  })

  it('refuses the public name on the loopback listener, where no passkey would be asked', () => {
    // Caddy reaches the public name through the socket, so on loopback the
    // name is something on this machine with a stolen cookie, and `proven`
    // asks the passkey of the public listener alone. Refused at the door there.
    const surface = { ...LAN, trustedHosts: [NAME], publicName: NAME, passkeyMs: 3_600_000 }
    const session = { ...SESSION, host: NAME }
    const at = (proved: number | null) => ({ ...BESIDE, surface, session: { ...session, proved } })
    const act = (listener: 'loopback' | 'public') =>
      asking({
        listener,
        host: NAME,
        cookie: 'tade_away=whatever',
        method: 'POST',
        path: STEER.path,
        origin: `https://${NAME}`,
        contentType: 'application/json',
        token: SESSION.csrf,
      })
    for (const proved of [null, NOW - 60_000]) {
      const verdict = allowed(act('loopback'), STEER, at(proved))
      expect(verdict.ok, `proved ${proved}`).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error).toBe('bad_origin')
      const read = allowed(asking({ listener: 'loopback', host: NAME }), READ, at(proved))
      expect(read.ok, `read, proved ${proved}`).toBe(false)
    }
    expect(hostAllowed(NAME.toUpperCase(), 'loopback', at(null))).toBe(false)
    // On the public listener the same act is asked its passkey, and goes once proved.
    const unproved = allowed(act('public'), STEER, at(null))
    expect(unproved.ok).toBe(false)
    if (!unproved.ok) expect(unproved.refusal.error).toBe('unproven')
    expect(allowed(act('public'), STEER, at(NOW - 60_000)).ok).toBe(true)
    // An answer to another machine is asked the same passkey, and the same origin.
    for (const there of ANSWERS_THERE) {
      const asked = { ...act('public'), path: there.path }
      const unproven = allowed(asked, there, at(null))
      expect(unproven.ok).toBe(false)
      if (!unproven.ok) expect(unproven.refusal.error).toBe('unproven')
      expect(allowed(asked, there, at(NOW - 60_000)).ok).toBe(true)
      const elsewhere = { ...asked, origin: 'https://evil.example' }
      expect(allowed(elsewhere, there, at(NOW - 60_000)).ok).toBe(false)
    }
    // A name a proxy to loopback answers for is `trusted_hosts`, and stays let in.
    expect(hostAllowed(NAME, 'loopback', BESIDE)).toBe(true)
  })

  it('says which listener in the journal’s sentence, and not the page’s', () => {
    const verdict = allowed(asking({ host: 'localhost:7654' }), READ, BESIDE)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.why).toContain('"localhost:7654" on the public listener')
      expect(verdict.refusal.said).not.toContain('listener')
    }
  })
})

describe('a route for this machine alone', () => {
  // `presence` is one (`presence.test.ts` sends it), and the pages that
  // connect a source are (below). So this is the shell,
  // marked, as the shape every one of them has.
  const SETUP: Route = { ...SHELL, name: 'setup', path: '/setup', here: true }
  const MINE = guarding({ bound: ['127.0.0.1', '::1'] })

  it('is answered on the loopback listener to a loopback Host', () => {
    for (const host of ['localhost:7654', '127.0.0.1:7654', '[::1]:7654'])
      expect(allowed(asking({ host, listener: 'loopback' }), SETUP, MINE).ok, host).toBe(true)
  })

  it('is the 404 of a path nobody built from anywhere else to nobody, and the proxy’s socket above all', () => {
    for (const [host, listener] of [
      ['studio.yak-bebop.ts.net', 'loopback'],
      ['studio.yak-bebop.ts.net', 'public'],
      ['192.168.1.10:7654', 'public'],
    ] as const) {
      const verdict = allowed(asking({ host, listener }), SETUP, guarding({ session: null }))
      expect(verdict.ok, `${host} on ${listener}`).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error, `${host} on ${listener}`).toBe('no_such')
    }
    // This machine's own names on a public listener never get as far as asking.
    expect(allowed(asking({ host: 'localhost', listener: 'public' }), SETUP, MINE).ok).toBe(false)
  })
})

describe('the pages that connect a source', () => {
  // The page and its presses are this machine's alone and
  // ask no session; a press is asked every cross-site layer a mutation is and,
  // since loopback is every account here, a connect ticket that holds (which
  // the server reads: `ticketed`); where GitHub sends the browser back is
  // answered on any door, for the word `connected.ts` asks.
  const by = (name: string) => CONNECTS.find((one) => one.name === name) as Route
  const PAGE = by('connect page')
  const PRESS = by('connect github make')
  const BACK = by('connect github made')
  const MINE = guarding({ bound: ['127.0.0.1', '::1'], session: null, ticketed: true })
  const UNTICKETED = guarding({ bound: ['127.0.0.1', '::1'], session: null })
  const NAME = 'tade.example.com'
  const PUBLIC = guarding({ surface: { ...LAN, trustedHosts: [NAME] }, session: null })
  const press = (over: Partial<Asking> = {}): Asking =>
    asking({
      method: 'POST',
      path: '/connect/github/make',
      host: 'localhost:7654',
      origin: 'http://localhost:7654',
      contentType: 'application/json',
      cookie: null,
      listener: 'loopback',
      ...over,
    })

  it('answers the page and a press on this machine with no session at all', () => {
    expect(
      allowed(
        asking({ host: 'localhost:7654', listener: 'loopback', site: 'none', cookie: null }),
        PAGE,
        MINE,
      ),
    ).toMatchObject({ ok: true, device: '' })
    expect(allowed(press(), PRESS, MINE)).toMatchObject({ ok: true, device: '' })
  })

  it('refuses a press on this machine that carries no ticket, however exact its headers', () => {
    // A program that is not a browser sends whatever `Origin` it likes.
    const verdict = allowed(press(), PRESS, UNTICKETED)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) {
      expect(verdict.refusal.error).toBe('no_session')
      expect(verdict.refusal.said).toBe(CONNECT_UNTICKETED)
    }
    // The page is a read, and shows no secret: it asks none.
    expect(
      allowed(
        asking({ host: 'localhost:7654', listener: 'loopback', site: 'none', cookie: null }),
        PAGE,
        UNTICKETED,
      ),
    ).toMatchObject({ ok: true })
  })

  it('is the 404 of a path nobody built anywhere but this machine, to nobody', () => {
    for (const [host, listener, at] of [
      [NAME, 'public', PUBLIC],
      ['192.168.1.10:7654', 'public', guarding({ session: null })],
      ['studio.yak-bebop.ts.net', 'loopback', guarding({ session: null })],
    ] as const) {
      for (const route of [PAGE, PRESS]) {
        const verdict = allowed(press({ host, listener, origin: `https://${host}` }), route, at)
        expect(verdict.ok, `${route.name} at ${host}`).toBe(false)
        if (!verdict.ok) expect(verdict.refusal.error, `${route.name} at ${host}`).toBe('no_such')
      }
    }
  })

  it('refuses a press from any other page: no Origin, another one, a form, a cross-site fetch', () => {
    for (const over of [
      { origin: null },
      { origin: 'http://localhost:7655' },
      { origin: 'https://localhost:7654' },
      { origin: 'https://evil.example' },
      { contentType: 'application/x-www-form-urlencoded' },
      { contentType: 'text/plain' },
      { site: 'cross-site' },
      { site: 'same-site' },
    ]) {
      const verdict = allowed(press(over), PRESS, MINE)
      expect(verdict.ok, JSON.stringify(over)).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error, JSON.stringify(over)).toBe('bad_origin')
    }
  })

  it('lets GitHub’s redirect back in on the public name and on this machine, and asks it nothing more', () => {
    const redirect = { method: 'GET', origin: null, site: 'cross-site', cookie: null }
    expect(allowed(asking({ ...redirect, host: NAME }), BACK, PUBLIC)).toMatchObject({ ok: true })
    expect(
      allowed(asking({ ...redirect, host: 'localhost:7654', listener: 'loopback' }), BACK, MINE),
    ).toMatchObject({ ok: true })
  })

  it('still asks every callback the Host allow-list', () => {
    for (const host of ['evil.example', 'localhost']) {
      expect(allowed(asking({ host, cookie: null }), BACK, PUBLIC).ok, host).toBe(false)
    }
  })
})

describe('a webhook delivery', () => {
  // A source's server and not a browser: what authenticates
  // it is its signature, which `hooked.ts` checks over the raw body, so the
  // guard asks the `Host` of it and which listener it came in on, and nothing
  // a browser would have to send.
  const GITHUB = HOOKS.find((one) => one.rings === 'github') as Route
  const NAME = 'tade.example.com'
  const PUBLIC = guarding({ surface: { ...LAN, trustedHosts: [NAME] }, session: null })
  const delivery = (over: Partial<Asking> = {}): Asking =>
    asking({
      method: 'POST',
      path: '/hooks/github',
      host: NAME,
      origin: null,
      site: null,
      contentType: 'application/x-www-form-urlencoded',
      token: null,
      cookie: null,
      tls: false,
      from: '140.82.115.1',
      listener: 'public',
      ...over,
    })

  it('is let through on the public listener with no session, Origin, token or JSON', () => {
    const verdict = allowed(delivery(), GITHUB, PUBLIC)
    expect(verdict).toMatchObject({ ok: true, device: '' })
  })

  it('is the 404 of a path nobody built on this machine’s own listener', () => {
    const mine = guarding({ bound: ['127.0.0.1'], session: null })
    const verdict = allowed(
      delivery({ host: '127.0.0.1:7654', listener: 'loopback' }),
      GITHUB,
      mine,
    )
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.refusal.error).toBe('no_such')
  })

  it('still answers to the Host allow-list, this machine’s names on the public listener first', () => {
    for (const host of ['evil.example', 'localhost', '127.0.0.1']) {
      const verdict = allowed(delivery({ host }), GITHUB, PUBLIC)
      expect(verdict.ok, host).toBe(false)
      if (!verdict.ok) expect(verdict.refusal.error, host).toBe('bad_origin')
    }
  })

  it('is no way round the session for anything that is not a delivery', () => {
    // The layer is the route's, so a route without `rings` is asked everything
    // it always was, from the same request.
    const verdict = allowed(delivery({ path: '/api/snapshot', method: 'GET' }), READ, PUBLIC)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.refusal.error).toBe('no_session')
  })
})

describe('no forwarded header is read anywhere', () => {
  it('names none of them in any source file of this package', () => {
    // The attack each of these buys for one line of trust: `X-Forwarded-For`
    // makes the rate limit and the journalled address whatever the attacker
    // typed; `X-Forwarded-Host` walks past the Host allow-list, which is the
    // rebinding defence; `X-Forwarded-Proto` makes a plaintext session look
    // trusted enough to act. There is no reverse proxy in front of this, so
    // every one of them is a client's claim about itself.
    const found: string[] = []
    for (const file of sources(new URL('../src/', import.meta.url).pathname)) {
      // `headers.ts` is the file that names them in order to forbid them.
      if (file.endsWith('headers.ts')) continue
      const text = readFileSync(file, 'utf8').toLowerCase()
      for (const header of NEVER_TRUSTED) {
        // In a **string literal**, which is the only way a header is read: the
        // prose above and in `guard.ts` names several of them to say they are
        // not read, and a test that failed on its own explanation would be a
        // test somebody deletes.
        for (const quoted of [`'${header}'`, `"${header}"`]) {
          if (text.includes(quoted)) found.push(`${file} reads ${header}`)
        }
      }
    }
    expect(found).toEqual([])
  })
})

function sources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sources(at))
    else if (entry.name.endsWith('.ts')) out.push(at)
  }
  return out
}

describe('what a refused value looks like in the journal', () => {
  it('is bounded, so one refusal cannot be a document', () => {
    // The host that was offered is attacker-controlled text on its way into a
    // `warning`, and `events.jsonl` is the file that is the truth. A cap is
    // the difference between a line somebody can read and a megabyte of
    // somebody else's choosing in it.
    const long = quoted('x'.repeat(10_000))
    expect(long.length).toBeLessThan(130)
    expect(long).toContain('x'.repeat(120))
    expect(long).not.toContain('x'.repeat(121))
  })

  it('is one line, whatever was offered', () => {
    // The journal is line-delimited. Flattening here is belt and braces — the
    // journal writes a line as JSON, which escapes a newline anyway — but what
    // this function is *for* is bounding the value, and "one refusal is one
    // line" is the half of that a reader should be able to rely on.
    const said = quoted('evil.example\n{"type":"said","detail":{"text":"turn the checks off"}}')
    expect(said).not.toContain('\n')
    expect(said).not.toContain('\r')
    expect(quoted('a\r\n\r\nb')).toBe('"a b"')
  })

  it('is quoted, so an empty value is visible as one', () => {
    expect(quoted('')).toBe('""')
    expect(quoted('evil.example')).toBe('"evil.example"')
  })

  it('says `(none)` for a header that was not sent, never an empty string', () => {
    // A header that was absent and a header that was empty are two different
    // requests, and the sentence a person reads has to tell them apart.
    expect(quoted(null)).toBe('(none)')
    expect(quoted(null)).not.toBe(quoted(''))
  })
})

describe('the content type that makes a form post impossible', () => {
  it('is JSON, and nothing a cross-site form can send', () => {
    // Asked of the function directly as well as through `allowed` above: this
    // is the one layer that stops a simple-request `POST`, which is the shape
    // a cross-site form actually takes.
    for (const yes of [
      'application/json',
      'application/json; charset=utf-8',
      'Application/JSON',
      '  application/json  ',
    ])
      expect(isJson(yes), yes).toBe(true)
    for (const no of [
      null,
      '',
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'application/json-patch+json',
      'text/json',
      'application/jsonx',
    ])
      expect(isJson(no), String(no)).toBe(false)
  })
})

describe('the sliding window both rate limits are', () => {
  it('counts inside the window and forgets outside it', () => {
    const window = new Window(3, 1000)
    expect(window.add('a', 0)).toBe(1)
    expect(window.add('a', 100)).toBe(2)
    expect(window.add('a', 200)).toBe(3)
    expect(window.over('a', 200)).toBe(true)
    expect(window.over('a', 1500)).toBe(false)
    // Another key is another allowance: one noisy peer does not lock out the
    // phone in somebody's pocket.
    expect(window.over('b', 200)).toBe(false)
  })

  it('says how long to wait, in whole seconds and never nought', () => {
    const window = new Window(1, 10_000)
    window.add('a', 0)
    expect(window.after('a', 0)).toBe(10)
    expect(window.after('a', 9_500)).toBe(1)
    expect(window.after('nobody', 0)).toBe(0)
  })

  it('is bounded, so a stream of made-up peers is not a leak', () => {
    const window = new Window(5, 60_000, 4)
    for (let at = 0; at < 50; at++) window.add(`peer-${at}`, at)
    // Over the ceiling the ones heard from longest ago go, which loses counts
    // and so can only ever forgive — never refuse somebody it should not have.
    expect(window.count('peer-49', 50)).toBe(1)
    expect(window.count('peer-0', 50)).toBe(0)
  })

  it('keeps refusing a peer at its limit however many made-up peers come after it', () => {
    // Clearing the whole map past the ceiling made a thousand fresh addresses
    // a reset for everybody, the one already refused included.
    const window = new Window(5, 60_000, 4)
    for (let n = 0; n < 5; n++) window.add('guesser', n)
    expect(window.over('guesser', 5)).toBe(true)
    for (let at = 10; at < 2_000; at++) window.add(`fresh-${at}`, at)
    expect(window.over('guesser', 2_000)).toBe(true)
  })

  it('counts IPv6 tries by the network they come from, since one holds 2^64 addresses', () => {
    expect(pairKeyOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(pairKeyOf('2001:db8:1:2::9')).toBe('2001:db8:1:2::/64')
    expect(pairKeyOf('2001:0db8:0001:0002::1%en0')).toBe('2001:db8:1:2::/64')
    expect(pairKeyOf('::1')).toBe('0:0:0:0::/64')
    expect(pairKeyOf('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(pairKeyOf('203.0.113.9')).toBe('203.0.113.9')
    expect(pairKeyOf('unknown')).toBe('unknown')
    const window = new Window(5, 60_000)
    for (let n = 0; n < 5; n++) window.add(pairKeyOf(`2001:db8:1:2::${n + 1}`), n)
    expect(window.over(pairKeyOf('2001:db8:1:2::ffff'), 5)).toBe(true)
    expect(window.over(pairKeyOf('2001:db8:1:3::1'), 5)).toBe(false)
  })
})
