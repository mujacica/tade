import { randomBytes } from 'node:crypto'
import {
  Agent,
  type ClientRequestArgs,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { Duplex } from 'node:stream'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { AsideHosts, TerminalSide } from '@tade/protocol/serve'

// A preview of a port in a task's box (design §14.3 #9, phase 7): the dev
// server an agent started for UI work, served to the people who may read its
// task, behind the desk's sign-in, at `https://<id>.<boxes.previews>/`.
//
// **Its own origin, never the desk's.** What a box serves is the agent's
// work, which may be anything — so it is never served where the desk's pages,
// the protocol's routes or `/mcp` are. A preview's host is taken before any
// of them (`AsideHosts`, asked first by `LinkServer`), and nothing of the
// desk's is answered there; a page a box serves cannot read the desk's
// storage or open its socket, whose origin check names the desk alone.
//
// **Behind the desk's sign-in, by a handoff.** The desk holds its session in
// the page, never a cookie, so a preview's origin cannot be signed in by it
// directly. The desk asks for an entry (`enter`), which is a one-time code
// held `ENTER_MS`, and sends the browser to `<preview>/.tade/enter?code=…`;
// the code is spent there for a cookie of that host alone (no `Domain`),
// `HttpOnly`, which every request to the preview must carry and which is taken
// out of what the box is sent. Whether its person may still read the task is
// asked again on every request, so somebody taken off is off at once. A
// session is held in memory: a restarted server is entered again from the desk.
//
// **Carried by `reach`, a connection at a time**, which runs a dialer in the
// box through the provider's `program` (`@tade/node`'s `reach.ts`) — so a
// preview works on whichever provider the node runs, gVisor, Firecracker or
// any other that passes the sandbox suite. Connections are kept alive by a
// pool per preview, because a dev server's page is hundreds of requests and
// each new connection is a process started in the box. The box is sent
// `Host: localhost:<port>`, which is what a dev server checks its host
// against, and is told the real one in `X-Forwarded-Host`; an `Origin` that is
// the preview's own is sent as the loopback's too, and any other as it came.
//
// **What is open is a fold over the journal** (`previewsOf`): `preview_opened`
// until `preview_closed`, or until its task's box stops — the port's server
// went with it. Nothing is a table of the server's own.

/** A preview's id: its host's first label, so a letter first and nothing a name could not be. */
export const PREVIEW_ID = /^p[a-z0-9]{11}$/

/** Where a preview's host spends a code from the desk for its cookie. */
export const ENTER_PATH = '/.tade/enter'

/** How long a code from the desk holds: as long as a browser takes to follow a link. */
export const ENTER_MS = 60_000

/** How long a preview's cookie holds before it is entered from the desk again. */
export const PREVIEW_SESSION_MS = 12 * 60 * 60_000

/** The most previews a task may hold open at once. */
export const PREVIEWS_PER_TASK = 8

/** The cookie a preview's host is signed in by. */
const COOKIE = 'tade_preview'

/** How many connections into a box one preview keeps open at most. */
const CONNECTIONS = 6

/** What is said where no previews are served, as the setting that would. */
export const NO_PREVIEWS =
  'this server serves no previews: its person names where in Settings, boxes.previews, as preview.example.com, and points that name’s wildcard at the server'

/** A preview, as the journal says it is open. */
export interface Preview {
  id: string
  task: string
  port: number
  label: string | null
  /** The host it was opened at: `<id>.<boxes.previews>` as the setting was then. */
  host: string
  url: string
  /** Whose task it is, as its line says; null the owner's. */
  for: string | null
  /** When it was opened, as the journal's time. */
  opened: string
}

/**
 * Every preview the journal says is open, by id: opened, and neither closed
 * nor gone with its task's box since. Lines in journal order.
 */
export function previewsOf(lines: readonly TadeEvent[]): Map<string, Preview> {
  const open = new Map<string, Preview>()
  for (const line of lines) {
    if (line.type === 'preview_opened' && line.task) {
      const d = line.detail
      if (typeof d.preview !== 'string' || typeof d.port !== 'number') continue
      if (typeof d.host !== 'string' || typeof d.url !== 'string') continue
      open.set(d.preview, {
        id: d.preview,
        task: line.task,
        port: d.port,
        label: typeof d.label === 'string' ? d.label : null,
        host: d.host,
        url: d.url,
        for: line.for ?? null,
        opened: line.ts,
      })
    } else if (line.type === 'preview_closed' && typeof line.detail.preview === 'string') {
      open.delete(line.detail.preview)
    } else if (line.type === 'box_stopped' && line.task) {
      for (const [id, one] of open) if (one.task === line.task) open.delete(id)
    }
  }
  return open
}

/** The lines `previewsOf` reads. */
export const PREVIEW_LINES = ['preview_opened', 'preview_closed', 'box_stopped'] as const

export interface PreviewsOptions {
  /** `boxes.previews` as it reads now; empty is no previews. */
  domain(): string
  /** The address a preview's host is served at: `https://<host>/` unless a test says otherwise. */
  urlOf?: (host: string) => string
  /** Every line `previewsOf` reads, in journal order. */
  lines(): Promise<TadeEvent[]>
  append(input: EventInput): Promise<unknown>
  /** A port in a task's box, carried both ways (`Nodes.reach`); a string is why not. */
  reach(
    task: string,
    port: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string>
  /** Whether a person using the server now may read a task: its own, and a role that reads. */
  mayRead(user: string, task: string): Promise<boolean>
  /** The task's page on the desk, which a refused request is sent back to. */
  deskOf(task: string): string
  clock?: () => number
  /** Where what went wrong with no request left to say it to is said: the server's trouble. */
  trouble?: (words: string) => void
}

/** A preview's host spent for its cookie, and the person it lets in. */
interface Entered {
  preview: string
  user: string
  until: number
}

/** A port a preview may be of: never a privileged one, which a dev server never is. */
const PORT_FLOOR = 1024

export class Previews implements AsideHosts {
  private readonly opts: PreviewsOptions
  private readonly clock: () => number
  /** Codes the desk handed out, waiting to be spent once (`enter`). */
  private readonly codes = new Map<string, Entered>()
  /** Cookies spent codes became, by their value. */
  private readonly sessions = new Map<string, Entered>()
  /** One pool of connections into a box per preview. */
  private readonly agents = new Map<string, Agent>()
  /** What the journal said was open, and when it was read. */
  private known: { at: number; open: Map<string, Preview> } | null = null

  constructor(opts: PreviewsOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
  }

  /** Every preview open now, read off the journal at most once a second. */
  async open(): Promise<Map<string, Preview>> {
    const now = this.clock()
    if (this.known && now - this.known.at < 1_000) return this.known.open
    const open = previewsOf(await this.opts.lines())
    this.known = { at: now, open }
    for (const [id, agent] of this.agents)
      if (!open.has(id)) {
        agent.destroy()
        this.agents.delete(id)
      }
    return open
  }

  /** The previews open of one task, oldest first. */
  async of(task: string): Promise<Preview[]> {
    return [...(await this.open()).values()].filter((one) => one.task === task)
  }

  /**
   * A port in a task's box offered as a preview, or the one already open of
   * it: its address, behind the desk's sign-in. Throws, in words its agent or
   * person reads, where previews are not served, the port is not one, or the
   * task holds as many as it may.
   */
  async offer(ask: {
    task: string
    port: number
    label?: string
    for?: string | null
  }): Promise<Preview> {
    const domain = this.opts.domain()
    if (!domain) throw new Error(NO_PREVIEWS)
    if (!Number.isInteger(ask.port) || ask.port < PORT_FLOOR || ask.port > 65_535)
      throw new Error(`a preview is of a port from ${PORT_FLOOR} to 65535, not ${ask.port}`)
    const label = ask.label?.trim().slice(0, 80) || null
    const open = await this.of(ask.task)
    const same = open.find((one) => one.port === ask.port && one.host.endsWith(`.${domain}`))
    if (same) return same
    if (open.length >= PREVIEWS_PER_TASK)
      throw new Error(
        `${ask.task} has ${open.length} previews open, the most a task may: close one with its id first`,
      )
    const id = `p${randomBytes(8).toString('hex').slice(0, 11)}`
    const host = `${id}.${domain}`
    const url = this.urlOf(host)
    await this.opts.append({
      type: 'preview_opened',
      task: ask.task,
      actor: 'system',
      ...(ask.for ? { for: ask.for } : {}),
      detail: { preview: id, port: ask.port, host, url, ...(label ? { label } : {}) },
    })
    this.known = null
    const made = (await this.open()).get(id)
    if (!made) throw new Error(`the preview of port ${ask.port} was written and is not open`)
    return made
  }

  /** A preview taken down, and why; false where none is open by that id. */
  async close(id: string, why: string, task?: string): Promise<boolean> {
    const one = (await this.open()).get(id)
    if (!one || (task !== undefined && one.task !== task)) return false
    await this.opts.append({
      type: 'preview_closed',
      task: one.task,
      actor: 'system',
      ...(one.for ? { for: one.for } : {}),
      detail: { preview: id, why: why.slice(0, 200) },
    })
    this.known = null
    this.agents.get(id)?.destroy()
    this.agents.delete(id)
    return true
  }

  /**
   * Where the desk sends a person's browser to open a preview: its entry with
   * a code good once, for `ENTER_MS`. Throws, in words, where the preview is
   * not open or is not one this person may read.
   */
  async enter(user: string, id: string): Promise<string> {
    const one = (await this.open()).get(id)
    if (!one || !(await this.opts.mayRead(user, one.task)))
      throw new Error(`there is no preview ${id} of yours open`)
    const now = this.clock()
    for (const [code, held] of this.codes) if (held.until <= now) this.codes.delete(code)
    const code = randomBytes(24).toString('base64url')
    this.codes.set(code, { preview: id, user, until: now + ENTER_MS })
    return `${one.url.replace(/\/+$/, '')}${ENTER_PATH}?code=${code}`
  }

  /** Every connection into a box let go of, and every entry forgotten: the server is closing. */
  end(): void {
    for (const agent of this.agents.values()) agent.destroy()
    this.agents.clear()
    this.codes.clear()
    this.sessions.clear()
  }

  // --- the preview's own host ---

  takes(req: IncomingMessage): boolean {
    return this.idOf(req) !== null
  }

  async request(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = this.idOf(req)
    const one = id ? (await this.open()).get(id) : undefined
    if (!id || !one)
      return page(res, 404, 'This preview is not open', 'It was closed, or its box stopped.')
    const url = new URL(req.url ?? '/', 'http://preview')
    if (url.pathname === ENTER_PATH) return this.entered(one, url, res)
    const user = await this.signedIn(req, one)
    if (!user)
      return page(
        res,
        401,
        'Open this preview from its task',
        'A preview is opened from its task’s page on the desk, signed in.',
        this.opts.deskOf(one.task),
      )
    const agent = this.agentFor(one)
    const upstream = httpRequest({
      agent,
      method: req.method,
      path: req.url ?? '/',
      headers: forwarded(req, one, this.secure(one)),
    })
    upstream.on('response', (answer) => {
      const headers = withoutHop(answer.headers)
      headers['x-robots-tag'] = 'noindex'
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage ?? '', headers)
      answer.pipe(res)
    })
    upstream.on('error', (cause) => {
      if (res.headersSent) return void res.destroy()
      page(res, 502, 'The preview did not answer', cause.message)
    })
    // A browser that left takes its request into the box with it.
    res.on('close', () => {
      if (!res.writableFinished) upstream.destroy()
    })
    req.pipe(upstream)
  }

  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    void this.upgraded(req, socket, head).catch((cause: unknown) => {
      socket.destroy()
      this.opts.trouble?.(`a preview's socket could not be carried into its box: ${String(cause)}`)
    })
  }

  private async upgraded(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => {})
    const id = this.idOf(req)
    const one = id ? (await this.open()).get(id) : undefined
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`)
    }
    if (!one) return refuse('404 Not Found')
    if (!(await this.signedIn(req, one))) return refuse('401 Unauthorized')
    const inside = await this.reached(one)
    if (typeof inside === 'string') return refuse('502 Bad Gateway')
    // The request line and its headers as the box's server is to read them, then the two piped.
    const headers = forwarded(req, one, this.secure(one), true)
    const lines = [`${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1`]
    for (const [name, value] of Object.entries(headers)) {
      for (const each of Array.isArray(value) ? value : [value])
        if (each !== undefined) lines.push(`${name}: ${each}`)
    }
    inside.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length > 0) inside.write(head)
    socket.pipe(inside).pipe(socket)
    inside.on('error', () => socket.destroy())
  }

  /** A code from the desk spent for this host's cookie, and the browser sent on to the preview. */
  private entered(one: Preview, url: URL, res: ServerResponse): void {
    const code = url.searchParams.get('code') ?? ''
    const held = this.codes.get(code)
    this.codes.delete(code)
    const now = this.clock()
    if (!held || held.preview !== one.id || held.until <= now) {
      page(
        res,
        401,
        'Open this preview from its task',
        'That link was used already, or it ran out: open the preview again from its task on the desk.',
        this.opts.deskOf(one.task),
      )
      return
    }
    for (const [token, session] of this.sessions)
      if (session.until <= now) this.sessions.delete(token)
    const token = randomBytes(32).toString('base64url')
    this.sessions.set(token, { preview: one.id, user: held.user, until: now + PREVIEW_SESSION_MS })
    const secure = this.secure(one) ? '; Secure' : ''
    res.writeHead(303, {
      location: '/',
      'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PREVIEW_SESSION_MS / 1000}${secure}`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    res.end()
  }

  /** The person a request to a preview's host is signed in as, while they may still read its task; null otherwise. */
  private async signedIn(req: IncomingMessage, one: Preview): Promise<string | null> {
    const token = cookieOf(req.headers.cookie, COOKIE)
    const session = token ? this.sessions.get(token) : undefined
    if (!session || session.preview !== one.id) return null
    if (session.until <= this.clock()) {
      this.sessions.delete(token as string)
      return null
    }
    return (await this.opts.mayRead(session.user, one.task)) ? session.user : null
  }

  /** The preview a request's host names, under the name previews are served at now; null otherwise. */
  private idOf(req: IncomingMessage): string | null {
    const domain = this.opts.domain()
    if (!domain) return null
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')
    if (!host.endsWith(`.${domain}`)) return null
    const id = host.slice(0, -domain.length - 1)
    return PREVIEW_ID.test(id) ? id : null
  }

  private urlOf(host: string): string {
    return this.opts.urlOf ? this.opts.urlOf(host) : `https://${host}/`
  }

  private secure(one: Preview): boolean {
    return one.url.startsWith('https:')
  }

  /** A connection into the preview's port, as a stream; a string is why not. */
  private async reached(one: Preview): Promise<Duplex | string> {
    const stream = new ReachedSocket()
    const side = await this.opts.reach(
      one.task,
      one.port,
      (data) => stream.came(Buffer.from(data)),
      () => stream.push(null),
    )
    if (typeof side === 'string') return side
    stream.carried(side)
    return stream
  }

  /** The pool of connections into a preview's box, made once per preview. */
  private agentFor(one: Preview): Agent {
    let agent = this.agents.get(one.id)
    if (!agent) {
      agent = new ReachAgent(() => this.reached(one))
      this.agents.set(one.id, agent)
    }
    return agent
  }
}

/**
 * A pool of connections into one preview's port: each made by `reach`, and
 * kept for the next request, since each new one is a process in the box.
 */
class ReachAgent extends Agent {
  private readonly reach: () => Promise<Duplex | string>

  constructor(reach: () => Promise<Duplex | string>) {
    super({ keepAlive: true, maxSockets: CONNECTIONS })
    this.reach = reach
  }

  override createConnection(
    _options: ClientRequestArgs,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    void this.reach().then(
      (stream) =>
        typeof stream === 'string'
          ? callback?.(new Error(stream), undefined as unknown as Duplex)
          : callback?.(null, stream),
      (cause: Error) => callback?.(cause, undefined as unknown as Duplex),
    )
    return undefined
  }

  // A reached connection is no TCP socket: kept as it is, with nothing to set on it.
  override keepSocketAlive(): boolean {
    return true
  }

  override reuseSocket(): void {}
}

/**
 * A connection into a box as a stream an HTTP client takes for a socket: what
 * it is handed by `reach` is pushed in, what is written goes to it, and the
 * socket calls a client makes of a TCP one are taken and do nothing.
 *
 * **What comes back is held back at the node, not here**: once the buffer
 * is full — the browser reads slower than the box sends — the side is paused,
 * and resumed when the browser has read it, so a large download through a
 * preview is never in the server's memory whole. **What goes in is held back
 * the same way**: a write is done only once the side has sent it on, so an
 * upload into a port that reads slower than the browser sends waits in the
 * browser, not here.
 */
export class ReachedSocket extends Duplex {
  private side: TerminalSide | null = null
  /** Whether the side was told to hold back, and not yet to go on. */
  private held = false

  /** What came back from the box, and the side held back once the buffer is full. */
  came(data: Buffer): void {
    if (this.push(data) || this.held) return
    this.held = true
    this.side?.pause?.()
  }

  /** The side it is carried over, opened: told at once if it is to hold back already. */
  carried(side: TerminalSide): void {
    this.side = side
    if (this.held) side.pause?.()
  }

  override _read(): void {
    if (!this.held) return
    this.held = false
    this.side?.resume?.()
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error | null) => void,
  ): void {
    const side = this.side
    side?.write(new Uint8Array(chunk))
    if (side?.sent) side.sent(() => done())
    else done()
  }

  override _final(done: (error?: Error | null) => void): void {
    this.side?.close()
    done()
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    this.side?.close()
    this.side = null
    done(error)
  }

  setKeepAlive(): this {
    return this
  }

  setNoDelay(): this {
    return this
  }

  setTimeout(): this {
    return this
  }

  ref(): this {
    return this
  }

  unref(): this {
    return this
  }
}

/** Headers that are about one connection, never carried across a proxy. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

function withoutHop(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const kept: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers))
    if (value !== undefined && !HOP.has(name)) kept[name] = value
  return kept
}

/**
 * A request's headers as the box's server is sent them: the preview's cookie
 * taken out, its host the port's own on the loopback, the real one said
 * beside it — and, for an upgrade, the two headers that ask for it.
 */
function forwarded(
  req: IncomingMessage,
  one: Preview,
  secure: boolean,
  upgrade = false,
): Record<string, string | string[]> {
  const headers = withoutHop(req.headers)
  const cookie = withoutCookie(req.headers.cookie, COOKIE)
  if (cookie) headers.cookie = cookie
  else delete headers.cookie
  headers.host = `localhost:${one.port}`
  headers['x-forwarded-host'] = req.headers.host ?? one.host
  headers['x-forwarded-proto'] = secure ? 'https' : 'http'
  // A dev server that checks Origin against its host (webpack-dev-server's
  // socket, Next's `allowedDevOrigins`) is told the preview's own origin as
  // the loopback's, as its host is; any other origin is sent as it came, so
  // the check still refuses a page that is not the preview's.
  const own = `${secure ? 'https' : 'http'}://${req.headers.host ?? one.host}`.toLowerCase()
  if (typeof req.headers.origin === 'string' && req.headers.origin.toLowerCase() === own)
    headers.origin = `http://localhost:${one.port}`
  if (upgrade) {
    headers.connection = 'Upgrade'
    headers.upgrade = String(req.headers.upgrade ?? 'websocket')
  }
  return headers
}

/** One cookie's value out of a `Cookie` header; null where it is not there. */
export function cookieOf(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

/** A `Cookie` header with one cookie taken out; empty where nothing is left. */
export function withoutCookie(header: string | undefined, name: string): string {
  return (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part.slice(0, part.indexOf('=')).trim() !== name)
    .join('; ')
}

/** A page of the preview host's own, which runs nothing and links only back to the desk. */
function page(
  res: ServerResponse,
  status: number,
  title: string,
  said: string,
  back?: string,
): void {
  const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const link = back ? `<p><a href="${safe(back)}">Open its task on the desk</a></p>` : ''
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  res.end(
    `<!doctype html><meta charset="utf-8"><title>${safe(title)}</title><h1>${safe(title)}</h1><p>${safe(said)}</p>${link}`,
  )
}
