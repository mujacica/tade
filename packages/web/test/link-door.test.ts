import { describe, expect, it } from 'vitest'
import type { Asking, Guarding } from '../src/guard.ts'
import { isLinkPath, LINK_PATHS, linkDoor, originAt } from '../src/link-door.ts'
import type { Surface } from '../src/surface.ts'

// The door a `tade/1` request is at on a laptop's Away (`link-door.ts`): what
// reaches the protocol at all, asked as a table, as the guard is. The
// protocol's own layers — the device key, the signed nonce, the session bound
// to its door — are its conformance suite's (`away-link.test.ts`).

const SURFACE: Surface = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  // The public name is a trusted host too, as `surfaceOf` makes it.
  trustedHosts: ['studio.yak-bebop.ts.net', 'tade.example.com'],
  publicName: 'tade.example.com',
  passkeyMs: 12 * 3_600_000,
  acting: true,
  talking: true,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}

function guarding(over: Partial<Guarding> = {}): Guarding {
  return { surface: SURFACE, bound: ['127.0.0.1'], session: null, now: 0, ...over }
}

/** A device on this machine, at its loopback listener: no `Origin`, JSON, nothing else. */
function asking(over: Partial<Asking> = {}): Asking {
  return {
    method: 'POST',
    path: '/v1/devices/link',
    host: '127.0.0.1:7654',
    origin: null,
    site: null,
    contentType: 'application/json',
    token: null,
    cookie: null,
    tls: false,
    from: '127.0.0.1',
    listener: 'loopback',
    ...over,
  }
}

describe('the door of tade/1 at a laptop’s Away', () => {
  it('lets a device on this machine in, at the origin it signs, as this machine’s own door', () => {
    const door = linkDoor(asking(), guarding(), false)
    expect(door).toMatchObject({ ok: true, at: 'http://127.0.0.1:7654', here: true })
  })

  it('refuses a rebinding Host, and this machine’s names on a listener anybody reaches', () => {
    expect(linkDoor(asking({ host: 'evil.example:7654' }), guarding(), false).ok).toBe(false)
    const outside = asking({ listener: 'public', host: 'localhost:7654', from: '203.0.113.9' })
    expect(linkDoor(outside, guarding(), false).ok).toBe(false)
  })

  it('refuses a page on another site, or another port of this one, on a POST and on the socket', () => {
    for (const origin of ['https://evil.example', 'http://127.0.0.1:9999']) {
      expect(linkDoor(asking({ origin }), guarding(), false).ok).toBe(false)
      expect(linkDoor(asking({ origin, method: 'GET' }), guarding(), true).ok).toBe(false)
    }
    // This page's own origin may open the socket, as the Desk opens a server's.
    const own = asking({ origin: 'http://127.0.0.1:7654', method: 'GET', contentType: null })
    expect(linkDoor(own, guarding(), true).ok).toBe(true)
  })

  it('refuses what a browser says came from elsewhere, and anything that is not JSON', () => {
    expect(linkDoor(asking({ site: 'cross-site' }), guarding(), false).ok).toBe(false)
    expect(linkDoor(asking({ site: 'same-site' }), guarding(), false).ok).toBe(false)
    for (const contentType of [null, 'text/plain', 'application/x-www-form-urlencoded'])
      expect(linkDoor(asking({ contentType }), guarding(), false).ok).toBe(false)
    // The socket carries no body, so it is asked no content type.
    expect(linkDoor(asking({ contentType: null, method: 'GET' }), guarding(), true).ok).toBe(true)
  })

  it('refuses plain http off this machine: a key linked in the clear could never act', () => {
    const wifi = asking({
      listener: 'public',
      host: '192.168.1.10:7654',
      from: '192.168.1.42',
    })
    const lan = guarding({ surface: { ...SURFACE, bind: 'lan' }, bound: ['192.168.1.10'] })
    const door = linkDoor(wifi, lan, false)
    expect(door.ok).toBe(false)
    expect(door.ok === false && door.refusal.error).toBe('locked')
    expect(door.ok === false && door.refusal.needs).toEqual(['https'])
  })

  it('lets the public name in, as https and not this machine’s door', () => {
    const named = asking({ listener: 'public', host: 'tade.example.com', from: '203.0.113.9' })
    expect(linkDoor(named, guarding(), false)).toMatchObject({
      ok: true,
      at: 'https://tade.example.com',
      here: false,
    })
    // An `http` page claiming the public name is one somebody else made.
    const plain = { ...named, origin: 'http://tade.example.com' }
    expect(linkDoor(plain, guarding(), false).ok).toBe(false)
  })

  it('lets a browser on this machine in at its own address as this machine’s door', () => {
    const own = asking({ listener: 'public', host: '192.168.1.10:7654', from: '192.168.1.10' })
    const lan = guarding({
      surface: { ...SURFACE, bind: 'lan' },
      bound: ['192.168.1.10'],
      own: ['192.168.1.10', '127.0.0.1'],
    })
    expect(linkDoor(own, lan, false)).toMatchObject({ ok: true, here: true })
  })

  it('names the protocol’s routes and its one socket, and nothing else', () => {
    expect([...LINK_PATHS].every((path) => path.startsWith('/v1/'))).toBe(true)
    expect(isLinkPath('/v1/link', '/v1/link')).toBe(true)
    expect(isLinkPath('/v1/devices/join', '/v1/link')).toBe(false)
    expect(isLinkPath('/api/snapshot', '/v1/link')).toBe(false)
  })

  it('writes an origin as a browser and URL.origin do', () => {
    expect(originAt('https', 'Tade.Example.com:443')).toBe('https://tade.example.com')
    expect(originAt('http', '127.0.0.1:80')).toBe('http://127.0.0.1')
    expect(originAt('http', '127.0.0.1:7654')).toBe('http://127.0.0.1:7654')
  })
})
