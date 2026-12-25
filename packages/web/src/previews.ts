import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { request } from 'node:http'
import type { Duplex } from 'node:stream'
import { COMPANIONS } from './headers.ts'
import { header } from './request.ts'
import type { Route } from './routes.ts'
import { COOKIE, HOST_COOKIE } from './sessions.ts'

// An agent's dev server, opened from the person's own device (roam P3):
// `/p/<project>/<task>/<port>/…` is the address people open, and the page is
// served at an origin of its own — never the away view's — carried to
// `127.0.0.1:<port>`, WebSockets included, and nothing else is.
//
// **An origin of its own, by a port of its own** (`preview-origins.ts`): the
// away view's `/p/…` answers nothing of the dev server's. Asked by a navigation
// the guard lets through, it opens (or reuses) a listener for that agent and
// port alone, on a port the system hands out, and sends the browser there
// with a one-time grant (`ENTER_PATH`), held `GRANT_MS` and spent at that
// origin for a cookie of its own (`PREVIEW_COOKIE`, `HttpOnly`, no `Domain`).
// The grant is random and nothing else: it never carries the away view's
// cookie or token, and the address it is in is spent the moment it is
// followed. So script on a previewed page runs at
// `<scheme>://<host>:<its port>` and cannot read the away view's storage,
// its worker or its answers (no CORS), cannot read its cookie (`HttpOnly`)
// or its token (in the Desk's page alone), and every request it makes to the
// away view is `Sec-Fetch-Site: same-site` at best — which the guard refuses
// on everything but a navigation, and on a preview's own address too, so one
// agent's page cannot open another's. This is how a Tade Server previews a
// box (`packages/server/src/previews.ts`), with a port where it has a host,
// because a port needs no DNS.
//
// **Which door, which origin** (`previewDoor`): the preview is served on the
// kind of door the person came in by, never a wider one.
// - **This machine** (the loopback listener, a loopback `Host`): a port on the
//   loopback address the person used, `http://127.0.0.1:<port>/`.
// - **The home network** (its own TLS, the `.local` name): a port on the same
//   addresses, with the same certificate, `https://<name>.local:<port>/`.
// - **A `lan` bind**: a port on the very address the device reached, over the
//   plain http that door already is.
// - **The tailnet** (`tailscale serve` in front of loopback): a port on the
//   tailnet's own address (`tailnetAddress`), and the browser sent to
//   `http://<machine>.<tailnet>.ts.net:<port>/` straight over WireGuard, which
//   already encrypts that hop. Nothing in tailscaled is changed, so nothing
//   outlives the window.
// - **The public name, and any other proxy** (Caddy, `trusted_hosts`): a proxy
//   carries one port of its name, so there is no address of its own to send a
//   browser to — refused in words (`PROXIED`), which say nothing of the dev
//   server's port. A wildcard host per preview, as `boxes.previews` is on a
//   Tade Server, is the way it could come back.
//
// **Only a port that agent's lanes listen on, as the window last looked**
// (`WebPreviews.portsOf`, out of `listeningPorts` in status), and of those
// only the ones that look like a page (`devServerPorts`): a database, a
// debugger's socket or a port the system handed out is never carried, so a
// preview is never a way to reach whatever else listens on this machine. Asked
// when the grant is made and again on **every** request at the preview's
// origin, and a preview whose port is no longer held is closed. The look
// stands for `PORTS_MS`, so a server that stopped a moment ago may still be
// asked and answers nothing — said as that, never as somebody else's page.
//
// **Only the person's own device, ever**: the grant is made by a route of the
// acting table (`PREVIEW`), asked what acting asks — a session, a trusted
// origin, never paired in the clear, the passkey off this machine's door — and
// at the preview's origin the device it was made for is asked again on every
// request and every WebSocket: still paired, not revoked, its passkey login
// still holding where it was needed, acting still on. A `Host` that is not the
// preview's own is refused, so a name rebound to this machine reaches nothing.
// There is no other credential a preview opens for: no link that carries one,
// no share, no code — previews stay off a share. Its address is useless to
// anybody else, which is what makes it safe to see in a history or a
// screenshot.
//
// **What still crosses, said plainly**: a cookie belongs to a host and not to
// a port, so where the preview's host is the away view's the browser still
// sends the away view's cookie with it. Tade takes it, the token and every
// preview's own cookie out of what the dev server is sent, never lets the
// server set one of those names, and keeps it from saying what reaches every
// port of the name (`clear-site-data`, `strict-transport-security`). Two dev
// servers on one host share their own cookies, as they would at
// `localhost:<port>`. The page is still the agent's own code and what it
// loads, which runs as you on this machine already.
//
// **No handler does any work, and these are the ones that carry bytes**: no
// spawn, no file, no look of its own — a connection to loopback, with a
// deadline until the server answers, and nothing held past either end closing.

/** The first part of every preview's path. */
export const PREVIEW_PREFIX = '/p'

/** How long a dev server has to start answering: past it, the page is told so. */
export const PREVIEW_ANSWER_MS = 30_000

/** Where a preview's own origin spends a grant from the away view for its cookie. */
export const ENTER_PATH = '/.tade/enter'

/**
 * The first part of a preview origin's cookie's name: each one's is this and
 * its own id, because a cookie belongs to a host and every preview on a host
 * would otherwise read and write one jar entry.
 */
export const PREVIEW_COOKIE = 'tade_preview_'

/** Where one preview goes, read off the away view's address for it: the task and the port. */
export interface PreviewAt {
  /** `<project>/<task>`, as the window names it. */
  task: string
  port: number
  /** What is asked of the server: the rest of the path, from `/`, and the query, as sent. */
  rest: string
}

/** What one request at a preview's origin is carried to: the dev server's port, and the request's own path. */
export interface PreviewTo {
  port: number
  /** The path and query, as sent: the whole of a preview origin's path space is the dev server's. */
  rest: string
}

/** The window's half: which ports a task's lanes hold a page on, as it last looked. */
export interface WebPreviews {
  /** Its dev servers' ports (`devServerPorts`); empty where none, or where the look could not say. */
  portsOf(task: string): readonly number[]
}

/** One part of a task's name: not empty, not `.` or `..`, nothing a path would read. */
const part = (one: string): boolean =>
  one !== '' && one !== '.' && one !== '..' && !/[/\\\0\r\n]/.test(one)

/** A port as a path writes one: digits, no leading nought, in range. */
function portIn(text: string): number | null {
  if (!/^[1-9]\d{0,4}$/.test(text)) return null
  const port = Number(text)
  return port <= 65_535 ? port : null
}

/** One part of a path, decoded; null where it is not percent-encoding at all, which names nothing. */
function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text)
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
}

/** The path a task's preview of one port is at, with its last slash. */
export function previewPath(task: string, port: number): string {
  return `${PREVIEW_PREFIX}/${task.split('/').map(encodeURIComponent).join('/')}/${port}/`
}

/**
 * The preview route for a path in this table, whatever the method (a method
 * nobody navigates with is refused at the route, never a `405` that says it
 * exists); null where the path is not a preview's or the table has none,
 * which is acting off.
 */
export function previewRouteFor(
  path: string,
  routes: readonly Route[],
): { route: Route; params: Record<string, string> } | null {
  if (!isPreviewPath(path)) return null
  const route = routes.find((one) => one.previews === true)
  return route === undefined ? null : { route, params: {} }
}

/**
 * Whether a request is a browser opening a page — a tab, a link, the bar —
 * rather than a page fetching something: what the browser says
 * (`Sec-Fetch-Mode`), or, from one that says nothing, a `GET` that takes HTML.
 */
export function navigates(req: IncomingMessage): boolean {
  if ((req.method ?? 'GET') !== 'GET') return false
  const mode = header(req, 'sec-fetch-mode')
  if (mode !== null) return mode === 'navigate'
  return (header(req, 'accept') ?? '').includes('text/html')
}

/** Whether a path, as the listener decoded it, is a preview's. */
export function isPreviewPath(path: string): boolean {
  return path.startsWith(`${PREVIEW_PREFIX}/`)
}

/**
 * Where a request's URL goes, read off the URL **as sent** — the task's two
 * parts decoded, the port, and the rest left exactly as it came, because the
 * dev server is owed its own encoding. Null where it is not a preview's.
 */
export function previewAt(url: string): PreviewAt | null {
  const at = url.search(/[?#]/)
  const path = at === -1 ? url : url.slice(0, at)
  const query = at === -1 || url[at] === '#' ? '' : url.slice(at).replace(/#.*$/, '')
  const [empty, letter, project = '', name = '', port = '', ...more] = path.split('/')
  if (empty !== '' || `/${letter}` !== PREVIEW_PREFIX) return null
  const one = decoded(project)
  const two = decoded(name)
  if (one === null || two === null || !part(one) || !part(two)) return null
  const number = portIn(port)
  if (number === null) return null
  return { task: `${one}/${two}`, port: number, rest: `/${more.join('/')}${query}` }
}

/** Headers that are about one connection, never carried across one (RFC 9110 §7.6.1). */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/**
 * What a dev server's answer may not say, because a host's cookies, storage
 * and pinning are every port's of it — the away view's among them: wipe them
 * (`clear-site-data`), or pin the name to anything (`strict-transport-security`).
 */
const NEVER_ANSWERED = new Set(['clear-site-data', 'strict-transport-security'])

/** The away view's own cookies, in either spelling and any case, which a preview never sees or sets. */
const OURS = new Set([COOKIE, HOST_COOKIE, `__Secure-${COOKIE}`].map((one) => one.toLowerCase()))

/** Whether a cookie's name is Tade's: the away view's, or any preview origin's own. */
export function isOurCookie(name: string): boolean {
  const named = name.trim().toLowerCase()
  return OURS.has(named) || named.startsWith(PREVIEW_COOKIE)
}

/** A `Cookie` header with the away view's and every preview's own taken out; null where nothing is left. */
export function withoutOurCookie(cookie: string | undefined): string | null {
  if (cookie === undefined) return null
  const kept = cookie
    .split(';')
    .map((one) => one.trim())
    .filter((one) => one !== '' && !isOurCookie(one.split('=')[0] ?? ''))
  return kept.length === 0 ? null : kept.join('; ')
}

/** Where the dev server is, as it would name itself: what its own host checks expect. */
const upstreamOrigin = (port: number): string => `http://localhost:${port}`

/**
 * What the dev server is sent: the request's own headers, less what is about
 * this connection, less Tade's cookies and token, and with `Host`, `Origin`
 * and `Referer` as a browser at `localhost:<port>` would have sent them — so a
 * server that checks its host (Vite, webpack's) answers. `origin` is the
 * preview's own.
 */
export function previewRequestHeaders(
  headers: IncomingHttpHeaders,
  to: PreviewTo,
  origin: string,
  upgrade = false,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP.has(name)) continue
    if (name === 'cookie' || name === 'host' || name === 'x-tade-csrf') continue
    out[name] = value
  }
  const cookie = withoutOurCookie(
    Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie,
  )
  if (cookie !== null) out.cookie = cookie
  out.host = `localhost:${to.port}`
  if (typeof headers.origin === 'string' && headers.origin === origin) {
    out.origin = upstreamOrigin(to.port)
  }
  const referer = headers.referer
  if (typeof referer === 'string' && (referer === origin || referer.startsWith(`${origin}/`))) {
    out.referer = `${upstreamOrigin(to.port)}${referer.slice(origin.length) || '/'}`
  }
  if (upgrade) {
    out.connection = 'Upgrade'
    if (typeof headers.upgrade === 'string') out.upgrade = headers.upgrade
  }
  return out
}

/** A dev server's own `Location`, put at the preview's origin where it named itself. */
export function previewLocation(location: string, port: number): string {
  const self = new RegExp(
    `^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=/|$|\\?)`,
    'i',
  )
  const named = location.replace(self, '')
  if (named !== location) return named.startsWith('/') ? named : `/${named}`
  return location
}

/**
 * One `Set-Cookie` from a dev server, kept to its own host: never one of
 * Tade's names, and no `Domain`, so never another name's. Null where it is
 * dropped.
 */
export function previewCookie(line: string): string | null {
  const [pair = '', ...attributes] = line.split(';')
  const name = pair.split('=')[0]?.trim() ?? ''
  if (name === '' || isOurCookie(name)) return null
  const kept = attributes.filter((one) => one.split('=')[0]?.trim().toLowerCase() !== 'domain')
  return [pair.trim(), ...kept.map((one) => one.trim())].join('; ')
}

/**
 * What a preview's origin answers with of a dev server's own headers: all of
 * them but what is about the connection and what may not be said to the host,
 * its cookies kept to it and a `Location` that named the server put at the
 * preview. The page is the dev server's, so its policy is too. One thing is
 * added — the opener policy that keeps a preview out of a Desk it opens, and a
 * Desk out of a preview it opens.
 */
export function previewResponseHeaders(
  headers: IncomingHttpHeaders,
  port: number,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP.has(name) || NEVER_ANSWERED.has(name)) continue
    if (name === 'set-cookie') {
      const lines = (Array.isArray(value) ? value : [value])
        .map((one) => previewCookie(one))
        .filter((one): one is string => one !== null)
      if (lines.length > 0) out[name] = lines
      continue
    }
    if (name === 'location' && typeof value === 'string') {
      out[name] = previewLocation(value, port)
      continue
    }
    out[name] = value
  }
  out['cross-origin-opener-policy'] = 'same-origin-allow-popups'
  return out
}

/** Loopback, both spellings, for a server bound to either: never a name anything resolves. */
function loopback(
  _host: string,
  options: { all?: boolean } | number,
  done: (error: Error | null, address: unknown, family?: number) => void,
): void {
  const all = typeof options === 'object' && options.all === true
  if (all)
    done(null, [
      { address: '127.0.0.1', family: 4 },
      { address: '::1', family: 6 },
    ])
  else done(null, '127.0.0.1', 4)
}

/** Where every carried request goes: this machine, the port, and nothing a name could move. */
function upstream(to: PreviewTo, method: string, headers: Record<string, string | string[]>) {
  return request({
    host: 'localhost',
    port: to.port,
    method,
    path: to.rest,
    headers,
    // Both addresses are tried in turn (Node's `autoSelectFamily`, on by default).
    lookup: loopback as never,
    // Never pooled: each preview request is its own, ended with whichever end ends first.
    agent: false,
  })
}

/** Said where nothing answered: the port, and what to do, in the page's own words. */
export function previewTrouble(port: number, timedOut: boolean): string {
  return timedOut
    ? `The dev server on port ${port} took longer than ${PREVIEW_ANSWER_MS / 1000} seconds to answer. Try again, or look at the agent.`
    : `Nothing answers on port ${port} on this machine now. The agent's dev server may have stopped.`
}

/** A plain answer of Tade's own, with every companion header. */
export function plainAnswer(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, {
    ...COMPANIONS,
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** Carry one request at a preview's origin to the dev server, and its answer back. */
export function carryPreview(
  req: IncomingMessage,
  res: ServerResponse,
  to: PreviewTo,
  origin: string,
): void {
  const up = upstream(to, req.method ?? 'GET', previewRequestHeaders(req.headers, to, origin))
  let answered = false
  const deadline = setTimeout(() => {
    if (!answered) up.destroy(new PreviewTimeout())
  }, PREVIEW_ANSWER_MS)
  deadline.unref()
  up.on('response', (answer) => {
    answered = true
    clearTimeout(deadline)
    res.writeHead(
      answer.statusCode ?? 502,
      answer.statusMessage,
      previewResponseHeaders(answer.headers, to.port),
    )
    answer.pipe(res)
    answer.on('error', () => res.destroy())
  })
  up.on('error', (error) => {
    clearTimeout(deadline)
    if (!res.headersSent) {
      plainAnswer(
        res,
        error instanceof PreviewTimeout ? 504 : 502,
        previewTrouble(to.port, error instanceof PreviewTimeout),
      )
    } else res.destroy()
  })
  // Whoever leaves first ends both: nothing is held for a page that went.
  res.on('close', () => {
    clearTimeout(deadline)
    if (!res.writableFinished) up.destroy()
  })
  req.pipe(up)
}

/** The one error a deadline makes, told apart from a connection refused. */
class PreviewTimeout extends Error {
  constructor() {
    super('the dev server did not answer in time')
  }
}

/** The first line and headers of an answer written straight onto a socket. */
function head(status: number, message: string, headers: Record<string, string | string[]>): string {
  const lines = [`HTTP/1.1 ${status} ${message}`]
  for (const [name, value] of Object.entries(headers))
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`)
  return `${lines.join('\r\n')}\r\n\r\n`
}

/** The reason phrase of each status a refused upgrade is written with. */
const PHRASES: Readonly<Record<number, string>> = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
}

/** A refusal written onto a socket that asked to upgrade, which has no response to write it with. */
export function refuseUpgrade(socket: Duplex, status: number, text: string): void {
  if (socket.destroyed) return
  // Ended and then let go of: an upgraded socket is no server's to close later.
  socket.end(
    head(status, PHRASES[status] ?? 'Refused', {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(Buffer.byteLength(text)),
      connection: 'close',
    }) + text,
    () => socket.destroy(),
  )
}

/**
 * Carry a WebSocket (or any upgrade) at a preview's origin to the dev server:
 * the handshake asked of it, its answer written back as it gave it, and then
 * the bytes both ways until either end closes. `held` is told of the socket,
 * so closing the preview, or the away view, ends every tunnel it carries.
 */
export function carryPreviewUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  first: Buffer,
  to: PreviewTo,
  origin: string,
  held: Set<Duplex>,
): void {
  const up = upstream(to, req.method ?? 'GET', previewRequestHeaders(req.headers, to, origin, true))
  held.add(socket)
  socket.on('close', () => held.delete(socket))
  socket.on('error', () => socket.destroy())
  let answered = false
  const deadline = setTimeout(() => {
    if (!answered) up.destroy(new PreviewTimeout())
  }, PREVIEW_ANSWER_MS)
  deadline.unref()
  up.on('upgrade', (answer, tunnel, extra) => {
    answered = true
    clearTimeout(deadline)
    const headers: Record<string, string | string[]> = {}
    for (const [name, value] of Object.entries(answer.headers)) {
      if (value === undefined || NEVER_ANSWERED.has(name)) continue
      if (name === 'set-cookie') continue
      headers[name] = value
    }
    socket.write(head(101, answer.statusMessage || 'Switching Protocols', headers))
    if (extra.length > 0) socket.write(extra)
    if (first.length > 0) tunnel.write(first)
    tunnel.on('error', () => socket.destroy())
    socket.on('close', () => tunnel.destroy())
    tunnel.on('close', () => socket.destroy())
    tunnel.pipe(socket)
    socket.pipe(tunnel)
  })
  // The server would not upgrade: its own answer, as it gave it, and the socket closed.
  up.on('response', (answer) => {
    answered = true
    clearTimeout(deadline)
    const headers = previewResponseHeaders(answer.headers, to.port)
    headers.connection = 'close'
    socket.write(head(answer.statusCode ?? 502, answer.statusMessage ?? '', headers))
    answer.pipe(socket)
  })
  up.on('error', (error) => {
    clearTimeout(deadline)
    refuseUpgrade(socket, 502, previewTrouble(to.port, error instanceof PreviewTimeout))
  })
  socket.on('close', () => {
    clearTimeout(deadline)
    if (!answered) up.destroy()
  })
  up.end()
}
