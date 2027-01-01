import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createSecure } from 'node:https'
import type { Duplex } from 'node:stream'
import type { NetworkAddress } from '@tade/core'
import type { NetworkTls } from './certificates.ts'
import { type Device, DevicesUnread, readDevices } from './devices.ts'
import { type Asking, hostOf, proven } from './guard.ts'
import {
  carryPreview,
  carryPreviewUpgrade,
  ENTER_PATH,
  navigates,
  PREVIEW_COOKIE,
  plainAnswer,
  previewPath,
  refuseUpgrade,
} from './previews.ts'
import { codeOf } from './request.ts'
import { loopbackHost, networkHost, type Origin, type Surface, sameHost } from './surface.ts'

// Each preview's own origin (`previews.ts` has the argument): a listener per
// agent and port, on a port the system hands out, on the door the person came
// in by (`previewDoor`), entered by a one-time grant the away view makes
// (`enter`) and spent here for a cookie of this origin's own.
//
// **Everything is asked again at every request**: the `Host` is the
// preview's own, the cookie is one this origin made, the device it was made
// for is still paired and its passkey login still holds where it needed one,
// acting is still on, and the agent's lanes still hold the port. A preview
// whose port is gone is closed, and so is every one when the away view is.
//
// **Held in memory alone**: a grant, a session and a listener are this
// window's, so a restarted window is entered again from `/p/…`.

/** How long a grant from the away view holds: as long as a browser takes to follow a redirect. */
export const GRANT_MS = 60_000

/** How long a preview's cookie holds before it is entered from `/p/…` again. */
export const PREVIEW_SESSION_MS = 12 * 60 * 60_000

/** The most preview origins open at once: past it, the one used longest ago is closed. */
export const PREVIEW_ORIGINS_MOST = 16

/** What a door that carries one port of its name is told, with nothing of the dev server's port in it. */
export const PROXIED =
  'This preview opens at an address of its own, which this name cannot carry. Open it on this machine, at home, or over the tailnet.'

/** Where a preview's origin listens and what a browser names it by. */
export interface PreviewDoor {
  scheme: 'http' | 'https'
  /** The host a browser is sent to, as a URL writes it (an IPv6 address in brackets). */
  host: string
  /** The addresses its listener binds, the first of them first. */
  bind: readonly string[]
  /** Whether it ends TLS itself, with the home network's certificate. */
  tls: boolean
}

/** What a door is asked about, beside the request the guard read. */
export interface DoorFacts {
  surface: Surface
  interfaces: Readonly<Record<string, readonly NetworkAddress[] | undefined>>
  /** Where the home network's listener binds (`NETWORK_AT`, or a test's). */
  networkAt: readonly string[]
  /** The address the request's socket arrived at, where it had one. */
  local: string | undefined
}

/** An address as a URL's host writes it. */
const asHost = (address: string): string => (address.includes(':') ? `[${address}]` : address)

/** An address as a socket says it, with an IPv4 one mapped into IPv6 taken back out. */
const unmapped = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '')

/**
 * The tailnet's own address on this machine: Tailscale's IPv4, in
 * `100.64.0.0/10`; null where no interface has one.
 */
export function tailnetAddress(
  interfaces: Readonly<Record<string, readonly NetworkAddress[] | undefined>>,
): string | null {
  for (const each of Object.values(interfaces))
    for (const one of each ?? []) {
      const parts = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(one.address)
      const second = Number(parts?.[1] ?? -1)
      if (second >= 64 && second <= 127) return one.address
    }
  return null
}

/**
 * The door a preview's origin opens on, for a request the guard let through:
 * the kind the person came in by (`previews.ts` has each), or why there is
 * none. Read off the listener, the socket and the `Host` the guard already
 * held to this listener's own, never off anything else a request says.
 */
export function previewDoor(asking: Asking, facts: DoorFacts): PreviewDoor | { refusal: string } {
  const host = hostOf(asking.host ?? '')
  if (host === null) return { refusal: PROXIED }
  const { surface } = facts
  if (asking.listener === 'loopback') {
    if (loopbackHost(host)) {
      const six = host.startsWith('[') || host.includes(':')
      const address = six ? '::1' : '127.0.0.1'
      return { scheme: 'http', host: asHost(address), bind: [address], tls: false }
    }
    if (surface.tailnet != null && sameHost(surface.tailnet, host)) {
      const address = tailnetAddress(facts.interfaces)
      if (address === null) {
        return {
          refusal: 'This machine has no tailnet address now, so the preview has nowhere to open.',
        }
      }
      return { scheme: 'http', host: surface.tailnet, bind: [address], tls: false }
    }
    return { refusal: PROXIED }
  }
  if (asking.tls && networkHost(host, surface) && surface.network != null) {
    return { scheme: 'https', host: surface.network.name, bind: facts.networkAt, tls: true }
  }
  const local = facts.local === undefined ? null : unmapped(facts.local)
  if (
    surface.bind === 'lan' &&
    !asking.tls &&
    asking.relayed !== true &&
    local !== null &&
    sameHost(local, host)
  ) {
    return { scheme: 'http', host: asHost(local), bind: [local], tls: false }
  }
  return { refusal: PROXIED }
}

export interface PreviewOriginsOptions {
  home: string
  surface: Surface
  now: () => number
  /** The ports an agent's lanes hold a page on, as the window last looked (`WebPreviews.portsOf`). */
  ports: (task: string) => readonly number[]
  /** Whether acting is still on, read at every request (`WebActing.unlocked`). */
  unlocked: () => boolean
  /** The home network's certificate, where its listener came up. */
  tls: () => NetworkTls | null
  warn: (message: string, where: string) => void
}

/** One preview's own origin: its listeners, and what it carries to. */
interface Opened {
  /** Its cookie's own part (`PREVIEW_COOKIE`). */
  id: string
  key: string
  task: string
  /** The dev server's port. */
  port: number
  /** `<scheme>://<host>:<its own port>`. */
  origin: string
  /** The `Host` a browser sends it, the one it answers. */
  host: string
  secure: boolean
  servers: Server[]
  /** Every WebSocket it carries, ended with it. */
  tunnels: Set<Duplex>
  /** Its address on the away view, where a request with no session here is sent to be entered again. */
  back: string
  used: number
}

/** A device let into one preview's origin, and from where the away view let it. */
interface Let {
  opened: string
  device: string
  /** The away view's origin the grant was made at, which its passkey is asked about. */
  from: Origin
  until: number
}

export class PreviewOrigins {
  private readonly opts: PreviewOriginsOptions
  private readonly open = new Map<string, Opened>()
  /** Grants the away view made, waiting to be spent once, with the path each leads to. */
  private readonly grants = new Map<string, Let & { rest: string }>()
  /** The cookies spent grants became, by their value. */
  private readonly sessions = new Map<string, Let>()
  /** Listeners coming up, by key, so two grants asked at once open one origin. */
  private readonly opening = new Map<string, Promise<Opened | string>>()
  /** How many times the away view closed them all: a listener that came up across one is shut. */
  private closes = 0

  constructor(opts: PreviewOriginsOptions) {
    this.opts = opts
  }

  /**
   * Where the away view sends a browser for one task's port: that preview's
   * origin, opened on this door if it was not, with a grant good once for
   * `GRANT_MS`. `back` is the away view's address for it.
   */
  async enter(ask: {
    task: string
    port: number
    rest: string
    device: string
    from: Origin
    door: PreviewDoor
    back: string
  }): Promise<string | { refusal: string }> {
    const now = this.opts.now()
    this.sweep()
    for (const [grant, held] of this.grants) if (held.until <= now) this.grants.delete(grant)
    const key = [ask.door.scheme, ask.door.host, ask.door.bind.join(','), ask.task, ask.port].join(
      '|',
    )
    let opened = [...this.open.values()].find((one) => one.key === key)
    if (opened === undefined) {
      let coming = this.opening.get(key)
      if (coming === undefined) {
        coming = this.listen(key, ask.task, ask.port, ask.door, ask.back)
        this.opening.set(key, coming)
        const done = () => this.opening.delete(key)
        void coming.then(done, done)
      }
      const made = await coming
      if (typeof made === 'string') return { refusal: made }
      opened = made
    }
    opened.back = ask.back
    opened.used = now
    const grant = randomBytes(24).toString('base64url')
    this.grants.set(grant, {
      opened: opened.id,
      device: ask.device,
      from: ask.from,
      until: now + GRANT_MS,
      rest: ask.rest,
    })
    return `${opened.origin}${ENTER_PATH}?grant=${grant}`
  }

  /** Every preview origin closed, every grant and session forgotten: the away view is closing. */
  async close(): Promise<void> {
    this.closes += 1
    const all = [...this.open.values()]
    this.open.clear()
    this.grants.clear()
    this.sessions.clear()
    await Promise.all(all.map((one) => this.shut(one)))
  }

  /** Every preview whose port its agent's lanes no longer hold, closed. */
  private sweep(): void {
    for (const one of [...this.open.values()])
      if (!this.opts.ports(one.task).includes(one.port)) this.forget(one)
  }

  /** One preview origin opened: its listeners up on the door, or why not. */
  private async listen(
    key: string,
    task: string,
    port: number,
    door: PreviewDoor,
    back: string,
  ): Promise<Opened | string> {
    if (this.open.size >= PREVIEW_ORIGINS_MOST) {
      const oldest = [...this.open.values()].sort((a, b) => a.used - b.used)[0]
      if (oldest !== undefined) this.forget(oldest)
    }
    const tls = door.tls ? this.opts.tls() : null
    if (door.tls && tls === null)
      return 'The home network’s certificate is not here, so the preview has nowhere to open.'
    const id = randomBytes(6).toString('hex')
    const opened: Opened = {
      id,
      key,
      task,
      port,
      origin: '',
      host: '',
      secure: door.scheme === 'https',
      servers: [],
      tunnels: new Set(),
      back,
      used: this.opts.now(),
    }
    const closes = this.closes
    let at = 0
    for (const address of door.bind) {
      const server = this.serverFor(opened, tls)
      const failed = await listening(server, address, at)
      if (failed !== null) {
        server.close()
        // The first address is the one the browser is sent to; another is only more of it.
        if (at === 0) return `Tade could not open a port for this preview (${failed}).`
        this.opts.warn(
          `a preview could not listen on ${address}:${at} as well — ${failed}`,
          'preview',
        )
        continue
      }
      if (at === 0) {
        const bound = server.address() as { port: number } | string | null
        at = bound !== null && typeof bound !== 'string' ? bound.port : 0
      }
      opened.servers.push(server)
    }
    if (closes !== this.closes) {
      await this.shut(opened)
      return 'Tade is closing.'
    }
    opened.host = `${door.host}:${at}`.toLowerCase()
    opened.origin = `${door.scheme}://${door.host}:${at}`
    this.open.set(id, opened)
    return opened
  }

  /** The server for one preview's origin on one address: plain, or the home network's TLS. */
  private serverFor(opened: Opened, tls: NetworkTls | null): Server {
    const handle = (req: IncomingMessage, res: ServerResponse) => {
      void this.request(opened, req, res).catch((error: unknown) => {
        this.opts.warn(
          `a preview's request could not be answered: ${String(error).slice(0, 200)}`,
          'preview',
        )
        if (!res.headersSent) plainAnswer(res, 500, 'Something went wrong here.')
        else res.destroy()
      })
    }
    const server =
      tls === null ? createServer(handle) : createSecure({ key: tls.key, cert: tls.cert }, handle)
    server.headersTimeout = 10_000
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      socket.on('error', () => socket.destroy())
      void this.upgrade(opened, req, socket, head).catch((error: unknown) => {
        this.opts.warn(
          `a preview's socket could not be carried: ${String(error).slice(0, 200)}`,
          'preview',
        )
        socket.destroy()
      })
    })
    return server
  }

  private async request(opened: Opened, req: IncomingMessage, res: ServerResponse): Promise<void> {
    // A name rebound to this machine is not this preview, whatever it carries.
    if (!this.ours(opened, req)) return plainAnswer(res, 404, 'Not found.')
    const url = req.url ?? '/'
    const query = url.indexOf('?')
    if ((query === -1 ? url : url.slice(0, query)) === ENTER_PATH)
      return this.spend(opened, req, res)
    if (!(await this.signedIn(opened, req))) {
      if (!navigates(req)) return plainAnswer(res, 401, 'Open this preview from its agent.')
      // Entered again from the away view, which asks for whatever is missing.
      res.writeHead(302, {
        location: `${opened.back}${url.slice(1)}`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      res.end()
      return
    }
    if (!this.held(opened)) {
      // Closed once it has said so: closing first would hang up on the answer.
      res.on('close', () => this.forget(opened))
      return plainAnswer(res, 404, 'This agent no longer serves a page there.')
    }
    opened.used = this.opts.now()
    carryPreview(req, res, { port: opened.port, rest: url }, opened.origin)
  }

  private async upgrade(
    opened: Opened,
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    if (!this.ours(opened, req)) return refuseUpgrade(socket, 404, 'Not found.')
    if (!(await this.signedIn(opened, req)))
      return refuseUpgrade(socket, 401, 'Open this preview from its agent.')
    if (!this.held(opened)) {
      socket.on('close', () => this.forget(opened))
      return refuseUpgrade(socket, 404, 'Not found.')
    }
    if (!this.open.has(opened.id)) return refuseUpgrade(socket, 503, 'This preview was closed.')
    carryPreviewUpgrade(
      req,
      socket,
      head,
      { port: opened.port, rest: req.url ?? '/' },
      opened.origin,
      opened.tunnels,
    )
  }

  /** A grant spent for this origin's cookie, and the browser sent on to the page it was for. */
  private spend(opened: Opened, req: IncomingMessage, res: ServerResponse): void {
    const grant = new URL(req.url ?? '/', 'http://preview').searchParams.get('grant') ?? ''
    const held = this.grants.get(grant)
    this.grants.delete(grant)
    const now = this.opts.now()
    if (held === undefined || held.opened !== opened.id || held.until <= now) {
      // Followed again, or late: the away view makes another, asking what it asks.
      res.writeHead(302, {
        location: opened.back,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      res.end()
      return
    }
    for (const [token, session] of this.sessions)
      if (session.until <= now) this.sessions.delete(token)
    const token = randomBytes(32).toString('base64url')
    this.sessions.set(token, {
      opened: opened.id,
      device: held.device,
      from: held.from,
      until: now + PREVIEW_SESSION_MS,
    })
    const secure = opened.secure ? '; Secure' : ''
    res.writeHead(303, {
      location: held.rest,
      'set-cookie': `${PREVIEW_COOKIE}${opened.id}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PREVIEW_SESSION_MS / 1000}${secure}`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    res.end()
  }

  /** Whether a request names this preview's own origin. */
  private ours(opened: Opened, req: IncomingMessage): boolean {
    return (req.headers.host ?? '').trim().toLowerCase() === opened.host
  }

  /** Whether the agent's lanes still hold the port. */
  private held(opened: Opened): boolean {
    return this.opts.ports(opened.task).includes(opened.port)
  }

  /**
   * Whether a request carries this origin's cookie, for a device that may
   * still: paired and not revoked, its term not run out, its passkey login
   * holding off this machine's door, and acting still on.
   */
  private async signedIn(opened: Opened, req: IncomingMessage): Promise<boolean> {
    const token = cookieIn(req.headers.cookie, `${PREVIEW_COOKIE}${opened.id}`)
    const session = token === null ? undefined : this.sessions.get(token)
    const now = this.opts.now()
    if (session === undefined || session.opened !== opened.id) return false
    if (session.until <= now) {
      this.sessions.delete(token as string)
      return false
    }
    if (!this.opts.unlocked()) return false
    let devices: readonly Device[]
    try {
      devices = (await readDevices(this.opts.home)).devices
    } catch (error) {
      // A list that could not be read lets nothing through.
      if (error instanceof DevicesUnread) return false
      throw error
    }
    const device = devices.find((one) => one.id === session.device)
    if (device === undefined || device.revoked !== null || device.owner) return false
    if (!Number.isFinite(device.until) || now >= device.until) return false
    return proven(session.from, device.passkey?.proved ?? null, this.opts.surface, now)
  }

  /** A preview closed now: its grants and sessions forgotten, its listeners and sockets ended. */
  private forget(opened: Opened): void {
    if (!this.open.delete(opened.id)) return
    for (const [grant, held] of this.grants)
      if (held.opened === opened.id) this.grants.delete(grant)
    for (const [token, held] of this.sessions)
      if (held.opened === opened.id) this.sessions.delete(token)
    void this.shut(opened)
  }

  private async shut(opened: Opened): Promise<void> {
    for (const tunnel of opened.tunnels) tunnel.destroy()
    opened.tunnels.clear()
    await Promise.all(
      opened.servers.map(
        (server) =>
          new Promise<void>((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
      ),
    )
  }
}

/** One cookie's value out of a `Cookie` header, the last of its name; null where it is not there. */
function cookieIn(header: string | undefined, name: string): string | null {
  let found: string | null = null
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) found = part.slice(at + 1).trim()
  }
  return found
}

/** Listen on one address, on `port` or one the system hands out; the error's code, or null once listening. */
export function listening(server: Server, host: string, port: number): Promise<string | null> {
  return new Promise((done) => {
    const failed = (error: unknown) => done(codeOf(error))
    server.once('error', failed)
    server.listen({ host, port, ipv6Only: host.includes(':') }, () => {
      server.removeListener('error', failed)
      done(null)
    })
  })
}

/** The away view's address for one task's preview, at the origin it was asked at. */
export function previewBack(origin: string, task: string, port: number): string {
  return `${origin}${previewPath(task, port)}`
}
