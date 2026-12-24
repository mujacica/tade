import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { request } from 'node:http'
import type { Duplex } from 'node:stream'
import { COMPANIONS } from './headers.ts'
import { header } from './request.ts'
import type { Route } from './routes.ts'
import { COOKIE, HOST_COOKIE } from './sessions.ts'

// An agent's dev server, opened from the person's own device (roam P3):
// `/p/<project>/<task>/<port>/…` is carried to `127.0.0.1:<port>`, WebSockets
// included, and nothing else is.
//
// **Only a port that agent's lanes listen on, as the window last looked**
// (`WebPreviews.portsOf`, out of `listeningPorts` in status), and of those
// only the ones that look like a page (`devServerPorts`): a database, a
// debugger's socket or a port the system handed out is never carried, so a
// preview is never a way to reach whatever else listens on this machine. The
// look stands for `PORTS_MS`, so a server that stopped a moment ago may still
// be asked and answers nothing — said as that, never as somebody else's page.
//
// **Only the person's own device, ever**: a preview is a route of the acting
// table (`PREVIEWS`), asked what acting asks — a session, a trusted origin,
// never paired in the clear, the passkey off this machine's door — and there
// is no other credential a preview opens for: no link that carries one, no
// share, no code. Its address is useless to anybody else, which is what makes
// it safe to see in a history or a screenshot.
//
// **What it is not, said plainly**: a preview is served at the away view's own
// address, so the page it serves runs where the Desk runs. Tade takes the
// session's cookie and its token out of what the server is sent, keeps the
// server's answer from setting, clearing or reaching the away view's own
// cookie, storage or worker scope, and leads a page's absolute paths back into
// its own preview (`previewReferred`) — but script on that page is script on
// this origin, and could ask the away view what the person can. That is the
// agent's own code and what it loads, which runs as you on this machine
// already; a page you would not run here is one not to open. A Tade Server
// previews a box at an origin of its own (`packages/server/src/previews.ts`).
//
// **No handler does any work, and this is the one that carries bytes**: no
// spawn, no file, no look of its own — a connection to loopback, with a
// deadline until the server answers, and nothing held past either end closing.

/** The first part of every preview's path. */
export const PREVIEW_PREFIX = '/p'

/** How long a dev server has to start answering: past it, the page is told so. */
export const PREVIEW_ANSWER_MS = 30_000

/** Where one preview goes: the task, the port, and what is asked of it. */
export interface PreviewAt {
  /** `<project>/<task>`, as the window names it. */
  task: string
  port: number
  /** The preview's own path, without its last slash: `/p/<project>/<task>/<port>`. */
  prefix: string
  /** What is asked of the server: the rest of the path, from `/`, and the query, as sent. */
  rest: string
  /** Whether the path stopped at the port, so a page's relative links need the slash first. */
  bare: boolean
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
 * The preview route for a path in this table, whatever the method (the
 * method is the dev server's); null where the path is not a preview's or the
 * table has none, which is acting off.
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
  const task = `${one}/${two}`
  const number = portIn(port)
  if (number === null) return null
  return {
    task,
    port: number,
    prefix: previewPath(task, number).slice(0, -1),
    rest: `/${more.join('/')}${query}`,
    bare: more.length === 0,
  }
}

/**
 * The preview a page asking for something outside it came from, read off its
 * `Referer`: its prefix, where that page was a preview **on this very host**,
 * and null otherwise. The away view's own documents send no `Referer` at all
 * (`no-referrer`, `COMPANIONS`), so a request that names a preview as where it
 * came from was made by a preview's page — a dev server's `/src/main.ts` or
 * `/_next/…`, written from its root — and is led back into that preview.
 */
export function previewReferred(referer: string | null, host: string | null): string | null {
  if (referer === null || host === null || !URL.canParse(referer)) return null
  const from = new URL(referer)
  if (from.host.toLowerCase() !== host.trim().toLowerCase()) return null
  return previewAt(from.pathname)?.prefix ?? null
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
 * What a dev server's answer may not say to the away view's origin: wipe its
 * storage and its session (`clear-site-data`), widen a worker's scope past its
 * own preview (`service-worker-allowed`), or pin the name to anything
 * (`strict-transport-security`).
 */
const NEVER_ANSWERED = new Set([
  'clear-site-data',
  'service-worker-allowed',
  'strict-transport-security',
])

/** The away view's own cookies, in either spelling and any case, which a preview never sees or sets. */
const OURS = new Set([COOKIE, HOST_COOKIE, `__Secure-${COOKIE}`].map((one) => one.toLowerCase()))

/** A `Cookie` header with the away view's own taken out; null where nothing is left. */
export function withoutOurCookie(cookie: string | undefined): string | null {
  if (cookie === undefined) return null
  const kept = cookie
    .split(';')
    .map((one) => one.trim())
    .filter((one) => one !== '' && !OURS.has(one.split('=')[0]?.trim().toLowerCase() ?? ''))
  return kept.length === 0 ? null : kept.join('; ')
}

/** Where the dev server is, as it would name itself: what its own host checks expect. */
const upstreamOrigin = (port: number): string => `http://localhost:${port}`

/**
 * What the dev server is sent: the request's own headers, less what is about
 * this connection, less the away view's cookie and token, and with `Host`,
 * `Origin` and `Referer` as a browser at `localhost:<port>` would have sent
 * them — so a server that checks its host (Vite, webpack's) answers.
 */
export function previewRequestHeaders(
  headers: IncomingHttpHeaders,
  at: PreviewAt,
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
  out.host = `localhost:${at.port}`
  if (typeof headers.origin === 'string' && headers.origin === origin) {
    out.origin = upstreamOrigin(at.port)
  }
  if (typeof headers.referer === 'string') {
    const referer = headers.referer
    const ours = `${origin}${at.prefix}`
    if (referer === ours || referer.startsWith(`${ours}/`) || referer.startsWith(`${ours}?`)) {
      out.referer = `${upstreamOrigin(at.port)}${referer.slice(ours.length) || '/'}`
    } else if (referer.startsWith(`${origin}/`)) {
      delete out.referer
    }
  }
  if (upgrade) {
    out.connection = 'Upgrade'
    if (typeof headers.upgrade === 'string') out.upgrade = headers.upgrade
  }
  return out
}

/** A dev server's own `Location`, put back under its preview where it named itself or its root. */
export function previewLocation(location: string, at: PreviewAt): string {
  const self = new RegExp(
    `^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${at.port}(?=/|$|\\?)`,
    'i',
  )
  const named = location.replace(self, '')
  if (named !== location) return `${at.prefix}${named.startsWith('/') ? named : `/${named}`}`
  if (location.startsWith('/') && !location.startsWith('//')) return `${at.prefix}${location}`
  return location
}

/**
 * One `Set-Cookie` from a dev server, kept to its own preview: never one of
 * the away view's names, no `Domain` (so never another port's or name's), and
 * its `Path` under the preview's. Null where it is dropped.
 */
export function previewCookie(line: string, at: PreviewAt): string | null {
  const [pair = '', ...attributes] = line.split(';')
  const name = pair.split('=')[0]?.trim().toLowerCase() ?? ''
  if (name === '' || OURS.has(name)) return null
  let path = '/'
  const kept: string[] = []
  for (const one of attributes) {
    const [key = '', ...value] = one.split('=')
    const said = key.trim().toLowerCase()
    if (said === 'domain') continue
    if (said === 'path') {
      const asked = value.join('=').trim()
      path = asked.startsWith('/') ? asked : '/'
      continue
    }
    kept.push(one.trim())
  }
  return [pair.trim(), ...kept, `Path=${at.prefix}${path}`].join('; ')
}

/**
 * What the away view answers with of a dev server's own headers: all of them
 * but what is about the connection and what may not be said to this origin,
 * its cookies kept to the preview and a `Location` put back under it. Not the
 * away view's own policy: the page is the dev server's, so its policy is too.
 * One thing is added — the opener policy that keeps a preview out of a Desk it
 * opens, and a Desk out of a preview it opens.
 */
export function previewResponseHeaders(
  headers: IncomingHttpHeaders,
  at: PreviewAt,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP.has(name) || NEVER_ANSWERED.has(name)) continue
    if (name === 'set-cookie') {
      const lines = (Array.isArray(value) ? value : [value])
        .map((one) => previewCookie(one, at))
        .filter((one): one is string => one !== null)
      if (lines.length > 0) out[name] = lines
      continue
    }
    if (name === 'location' && typeof value === 'string') {
      out[name] = previewLocation(value, at)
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
function upstream(at: PreviewAt, method: string, headers: Record<string, string | string[]>) {
  return request({
    host: 'localhost',
    port: at.port,
    method,
    path: at.rest,
    headers,
    // Both addresses are tried in turn (Node's `autoSelectFamily`, on by default).
    lookup: loopback as never,
    // Never pooled: each preview request is its own, ended with whichever end ends first.
    agent: false,
  })
}

/** Said where nothing answered: the port, and what to do, in the page's own words. */
export function previewTrouble(at: PreviewAt, timedOut: boolean): string {
  return timedOut
    ? `The dev server on port ${at.port} took longer than ${PREVIEW_ANSWER_MS / 1000} seconds to answer. Try again, or look at the agent.`
    : `Nothing answers on port ${at.port} on this machine now. The agent's dev server may have stopped.`
}

/** A plain answer of Tade's own, with every companion header. */
function plainAnswer(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, {
    ...COMPANIONS,
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}

/**
 * Carry one request to the dev server and its answer back. `cookie` is what the
 * away view already set on this answer (a renewed session), kept beside the
 * server's own.
 */
export function carryPreview(
  req: IncomingMessage,
  res: ServerResponse,
  at: PreviewAt,
  origin: string,
): void {
  const ours = res.getHeader('set-cookie')
  const up = upstream(at, req.method ?? 'GET', previewRequestHeaders(req.headers, at, origin))
  let answered = false
  const deadline = setTimeout(() => {
    if (!answered) up.destroy(new PreviewTimeout())
  }, PREVIEW_ANSWER_MS)
  deadline.unref()
  up.on('response', (answer) => {
    answered = true
    clearTimeout(deadline)
    const headers = previewResponseHeaders(answer.headers, at)
    if (ours !== undefined) {
      const theirs = headers['set-cookie'] ?? []
      headers['set-cookie'] = [
        ...(Array.isArray(ours) ? ours.map(String) : [String(ours)]),
        ...(Array.isArray(theirs) ? theirs : [theirs]),
      ]
    }
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers)
    answer.pipe(res)
    answer.on('error', () => res.destroy())
  })
  up.on('error', (error) => {
    clearTimeout(deadline)
    if (!res.headersSent) {
      plainAnswer(
        res,
        error instanceof PreviewTimeout ? 504 : 502,
        previewTrouble(at, error instanceof PreviewTimeout),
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
 * Carry a WebSocket (or any upgrade) to the dev server: the handshake asked
 * of it, its answer written back as it gave it, and then the bytes both ways
 * until either end closes. `held` is told of the socket, so closing the away
 * view ends every tunnel it carries.
 */
export function carryPreviewUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  first: Buffer,
  at: PreviewAt,
  origin: string,
  held: Set<Duplex>,
): void {
  const up = upstream(at, req.method ?? 'GET', previewRequestHeaders(req.headers, at, origin, true))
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
    const headers = previewResponseHeaders(answer.headers, at)
    headers.connection = 'close'
    socket.write(head(answer.statusCode ?? 502, answer.statusMessage ?? '', headers))
    answer.pipe(socket)
  })
  up.on('error', (error) => {
    clearTimeout(deadline)
    refuseUpgrade(socket, 502, previewTrouble(at, error instanceof PreviewTimeout))
  })
  socket.on('close', () => {
    clearTimeout(deadline)
    if (!answered) up.destroy()
  })
  up.end()
}
