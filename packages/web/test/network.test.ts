import { readFile } from 'node:fs/promises'
import { request as plainRequest } from 'node:http'
import { request as tlsRequest } from 'node:https'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { derOf } from '../src/certificates.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { allowed, hostAllowed } from '../src/guard.ts'
import { CA_PAGE, CA_PATH } from '../src/network-listener.ts'
import { NETWORK_TLS_DIR } from '../src/network-tls.ts'
import { asks } from '../src/passkeys.ts'
import { routeFor } from '../src/routes.ts'
import { webServer } from '../src/server.ts'
import type { ServerOptions, WebServer } from '../src/serving.ts'
import {
  LAN_CANNOT_PAIR,
  localNameOf,
  type Surface,
  surfaceOf,
  trusted,
  type WebConfig,
} from '../src/surface.ts'
import { noPairingSaid, pairingUrl, Tickets } from '../src/tickets.ts'
import {
  type Answer,
  ask,
  BASE,
  forgetProjectors,
  homeFor,
  type Running,
  reading,
  said,
} from './harness.ts'

// The home network's door (`surfaces.web.network`, the spike's piece 3 and the
// 16 Dec "always on the network"): https at this machine's `.local` name on a
// listener of its own, the certificate over plain http on the same port and
// nothing else there, passkeys on every https name, and a plain `lan` bind
// that pairs nothing and says why.
//
// The listener binds **loopback** here (`networkAt`): no test may put a port
// on the network of whoever runs it, and the listener is `public` whatever it
// is bound to, because that is fixed where it is made.

const NAME = 'studio.local'

const servers: WebServer[] = []

afterEach(async () => {
  for (const one of servers.splice(0)) await one.close()
  forgetProjectors()
})

/**
 * A server with the home network's door on, bound to loopback, and where it
 * came up — started here rather than by the harness's `start`, which knows
 * nothing of `networkAt`.
 */
async function onTheHomeNetwork(
  over: Partial<Surface> = {},
  extra: Partial<Pick<ServerOptions, 'interfaces'>> = {},
) {
  const home = await homeFor('network')
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...BASE, network: { name: NAME, port: 0 }, passkeyMs: 12 * 3_600_000, ...over },
    readingFor: reading,
    tickets,
    confirm: async () => ({ let: true }),
    networkAt: ['127.0.0.1'],
    // **A phone, not this machine**: every request here comes from loopback,
    // which is this machine's own address, so the machine's interfaces are
    // none and the door is a far device's (`ownDoor`). `ownDoor`'s own tests
    // hand it this machine's.
    interfaces: () => ({}),
    ...extra,
  })
  servers.push(server)
  const bound = await server.listen()
  const host = bound.find((address) => address.startsWith('127.0.0.1')) ?? ''
  const one = { server, home, tickets, host, origin: `http://${host}` } as unknown as Running
  const at = server.network
  if (at === null) throw new Error('the home network listener did not come up')
  const port = Number(at.split(':')[1])
  const ca = await readFile(join(one.home, NETWORK_TLS_DIR, 'ca.pem'), 'utf8')
  return { one, at, port, ca }
}

/** One request over TLS to 127.0.0.1, naming `servername` and trusting `ca` alone. */
function overTls(
  port: number,
  ca: string,
  path: string,
  over: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((done, failed) => {
    const req = tlsRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: over.method ?? 'GET',
        servername: NAME,
        ca: [ca],
        agent: false,
        headers: { host: `${NAME}:${port}`, ...over.headers },
      },
      (res) => {
        let text = ''
        res.on('data', (chunk) => {
          text += chunk
        })
        // Flattened as the harness's `ask` does: a repeated header joined.
        const headers = Object.fromEntries(
          Object.entries(res.headers).map(([name, value]) => [
            name,
            Array.isArray(value) ? value.join(', ') : (value ?? ''),
          ]),
        )
        res.on('end', () => done({ status: res.statusCode ?? 0, headers, text }))
      },
    )
    req.on('error', failed)
    if (over.body !== undefined) req.write(over.body)
    req.end()
  })
}

/** One plain http request to 127.0.0.1, bytes and all. */
function overPlain(
  port: number,
  path: string,
  method = 'GET',
): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  return new Promise((done, failed) => {
    const req = plainRequest(
      { host: '127.0.0.1', port, path, method, agent: false, headers: { host: `${NAME}:${port}` } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        )
      },
    )
    req.on('error', failed)
    req.end()
  })
}

/** Pair over the home network's https, as a phone that scanned the code would. */
async function pairThere(one: Running, port: number, ca: string) {
  const origin = `https://${NAME}:${port}`
  const ticket = one.tickets.mint(`${origin}/pair`, Date.now())
  const answer = await overTls(port, ca, '/api/pair', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: ticket.value, label: 'iPhone' }),
  })
  const cookie = (answer.headers['set-cookie'] ?? '').split(';')[0] ?? ''
  return { answer, cookie }
}

describe('the home network’s door', () => {
  it('serves the away view over https at this machine’s .local name', async () => {
    const { port, ca } = await onTheHomeNetwork()
    const shell = await overTls(port, ca, '/', { headers: { 'sec-fetch-site': 'none' } })
    expect(shell.status).toBe(200)
  })

  it('answers that name alone: an address, or this machine’s own names, are refused there', async () => {
    const { port, ca } = await onTheHomeNetwork()
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `elsewhere.local:${port}`]) {
      const answer = await overTls(port, ca, '/', { headers: { host, 'sec-fetch-site': 'none' } })
      expect(answer.status, host).toBe(403)
    }
  })

  it('is no name at all on a plain listener: nothing can claim it is this machine’s https', async () => {
    const { one } = await onTheHomeNetwork()
    const loopback = Number(one.host.split(':')[1])
    const answer = await ask(one, '/', {
      headers: { host: `${NAME}:${loopback}`, 'sec-fetch-site': 'none' },
    })
    expect(answer.status).toBe(403)
  })

  it('pairs a phone there, not in the clear, and offers it a passkey to log in with', async () => {
    const { one, port, ca } = await onTheHomeNetwork()
    const paired = await pairThere(one, port, ca)
    expect(paired.answer.status).toBe(201)
    expect(said(paired.answer).clear).toBe(false)
    // `__Host-` on https: Tade's own TLS, so the cookie is Secure.
    expect(paired.cookie.startsWith('__Host-tade_away=')).toBe(true)
    const devices = await overTls(port, ca, '/api/devices', { headers: { cookie: paired.cookie } })
    expect(devices.status).toBe(200)
    const passkey = (said(devices).you as { passkey: Record<string, unknown> }).passkey
    expect(passkey.asks).toBe(true)
    expect(passkey.offered).toBe(true)
    expect(passkey.proven).toBe(false)
    expect(typeof passkey.makeBy).toBe('string')
    // And before the login, it reads nothing.
    const snapshot = await overTls(port, ca, '/api/snapshot', {
      headers: { cookie: paired.cookie },
    })
    expect(snapshot.status).toBe(403)
    expect(said(snapshot).error).toBe('unproven')
  })
})

describe('plain http on the same port', () => {
  it('serves the certificate a phone installs, and the page that says how, by its fingerprint', async () => {
    const { one, port, ca } = await onTheHomeNetwork()
    const crt = await overPlain(port, CA_PATH)
    expect(crt.status).toBe(200)
    expect(crt.headers['content-type']).toBe('application/x-x509-ca-cert')
    expect(crt.body.equals(derOf(ca))).toBe(true)
    const page = await overPlain(port, CA_PAGE)
    expect(page.status).toBe(200)
    expect(page.headers['content-security-policy']).toBe("default-src 'none'")
    const fingerprint = one.server.networkCa?.fingerprint ?? ''
    expect(fingerprint).not.toBe('')
    expect(page.body.toString()).toContain(fingerprint)
    expect(one.server.networkCa?.page).toBe(`http://${NAME}:${port}${CA_PAGE}`)
  })

  it('answers no route of the away view’s: everything else goes to https, at our own name', async () => {
    const { port } = await onTheHomeNetwork()
    for (const path of ['/', '/pair', '/api/devices', '/api/snapshot']) {
      const answer = await overPlain(port, path)
      expect(answer.status, path).toBe(308)
      expect(answer.headers.location, path).toBe(`https://${NAME}:${port}${path}`)
      expect(answer.headers['set-cookie'], path).toBeUndefined()
    }
    // Nothing is posted over it.
    expect((await overPlain(port, '/api/pair', 'POST')).status).toBe(405)
  })
})

describe('passkeys on any https name', () => {
  const surface: Surface = {
    ...BASE,
    passkeyMs: 3_600_000,
    trustedHosts: ['studio.yak-bebop.ts.net'],
    network: { name: NAME, port: 7655 },
  }

  it('offers one at a tailnet name a proxy ends TLS for, and at the home network’s name', () => {
    // `tailscale serve` connects to the loopback listener for the tailnet name.
    expect(
      asks({ scheme: 'https', host: 'studio.yak-bebop.ts.net', listener: 'loopback' }, surface),
    ).toBe(true)
    expect(asks({ scheme: 'https', host: NAME, listener: 'public' }, surface)).toBe(true)
  })

  it('offers none at an address, on this machine’s own door, or at a name nobody serves https for', () => {
    expect(asks({ scheme: 'http', host: '192.168.1.20', listener: 'public' }, surface)).toBe(false)
    expect(asks({ scheme: 'http', host: 'localhost', listener: 'loopback' }, surface)).toBe(false)
    expect(asks({ scheme: 'http', host: 'other.local', listener: 'public' }, surface)).toBe(false)
  })

  it('trusts the home network’s name only as its own TLS listener', () => {
    expect(trusted({ scheme: 'https', host: NAME, listener: 'public' }, surface)).toBe(true)
    expect(trusted({ scheme: 'http', host: NAME, listener: 'public' }, surface)).toBe(false)
    const guarding = { surface, bound: [], session: null, now: 0 }
    expect(hostAllowed(`${NAME}:7655`, 'public', guarding, true)).toBe(true)
    expect(hostAllowed(`${NAME}:7655`, 'public', guarding, false)).toBe(false)
    expect(hostAllowed(`${NAME}:7655`, 'loopback', guarding, true)).toBe(false)
    // Through the guard whole: a plain request naming it is refused at the door.
    const route = routeFor('GET', '/api/devices')
    if (route === null) throw new Error('no devices route')
    const plain = allowed(
      {
        method: 'GET',
        path: '/api/devices',
        host: `${NAME}:7655`,
        origin: `https://${NAME}:7655`,
        site: null,
        contentType: null,
        token: null,
        cookie: null,
        tls: false,
        from: '192.168.1.30',
        listener: 'public',
      },
      route.route,
      guarding,
    )
    expect(plain.ok).toBe(false)
  })
})

describe('the setting', () => {
  const web: WebConfig = {
    enabled: true,
    bind: 'loopback',
    port: 7654,
    trusted_hosts: [],
    public: '',
    network: true,
    passkey_hours: 12,
    acting: true,
    orchestrator: true,
    install: true,
    offline: true,
    push: true,
    push_details: true,
  }

  it('is the port after the away view’s, at this machine’s .local name', () => {
    expect(surfaceOf(web, NAME).network).toEqual({ name: NAME, port: 7655 })
  })

  it('is nothing while the away view is off, while it is off itself, or with no name', () => {
    expect(surfaceOf({ ...web, enabled: false }, NAME).network).toBeNull()
    expect(surfaceOf({ ...web, network: false }, NAME).network).toBeNull()
    expect(surfaceOf(web, null).network).toBeNull()
    expect(surfaceOf(web).network).toBeNull()
  })

  it('names this machine by its host name’s first label, as Bonjour does', () => {
    expect(localNameOf('MK7PQ3XVFW.fritz.box')).toBe('mk7pq3xvfw.local')
    expect(localNameOf('studio')).toBe('studio.local')
    expect(localNameOf('Amirs-MacBook-Pro.local')).toBe('amirs-macbook-pro.local')
    expect(localNameOf('localhost')).toBeNull()
    expect(localNameOf('')).toBeNull()
    expect(localNameOf('bad_name.lan')).toBeNull()
  })

  it('carries the code to the https name, and says in one line why a plain lan bind carries none', () => {
    expect(pairingUrl(surfaceOf(web, NAME))).toBe(`https://${NAME}:7655/pair`)
    // A public name or a tailnet's still comes first: it works off this wifi.
    expect(pairingUrl(surfaceOf({ ...web, public: 'tade.example.com' }, NAME))).toBe(
      'https://tade.example.com/pair',
    )
    expect(pairingUrl(surfaceOf({ ...web, network: false }, NAME))).toBe(
      'http://localhost:7654/pair',
    )
    const plain = surfaceOf({ ...web, network: false, bind: 'lan' }, NAME)
    expect(pairingUrl(plain)).toBeNull()
    expect(noPairingSaid(plain)).toBe(LAN_CANNOT_PAIR)
    expect(LAN_CANNOT_PAIR).not.toContain('\n')
    // On the network too, a lan bind is no reason for no code.
    expect(pairingUrl(surfaceOf({ ...web, bind: 'lan' }, NAME))).toBe(`https://${NAME}:7655/pair`)
  })
})
