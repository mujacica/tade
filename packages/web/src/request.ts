import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { type Refusal, refuse } from './errors.ts'
import type { Asking } from './guard.ts'
import { isRelayed, peerOf } from './proxied.ts'
import type { Listener } from './surface.ts'

// A request as it comes off a socket, and every bound on reading one.
//
// Its own file because it is its own subject: `server.ts` decides what a
// request may do, and this decides what a request *is* — which header is one
// value, which URL is a path, how many bytes of body there may be, and how
// long anything may be waited for. Keeping them apart is what lets `guard.ts`
// stay pure: it is handed an `Asking` and never an `IncomingMessage`, so the
// whole cross-product of attacks it exists for is a table rather than a
// sequence of real requests.
//
// **No forwarded header is read here or anywhere in this package**
// (`NEVER_TRUSTED`, `headers.ts`). The address is the socket's and the host is
// `Host`, whatever is in front of the listener — except that on the public
// listener the socket is Caddy's, and the address is the PROXY header Caddy
// wrote before the request, which nothing a client sends can reach.

/**
 * A server for one listener: every request it accepts is that listener's, and
 * bounded by Node's own defaults for headers and by `BODY_MAX` for a body — a
 * request that stops mid-header is closed rather than held.
 *
 * **The listener is fixed here, before any request exists**, which is what
 * makes it the server's answer rather than the request's (`thisMachine`).
 */
export function serverFor(
  listener: Listener,
  handle: (req: IncomingMessage, res: ServerResponse, listener: Listener) => Promise<void>,
  upgrade?: Upgrade,
): Server {
  const server = createServer((req, res) => {
    void handle(req, res, listener)
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  if (upgrade !== undefined) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) =>
      upgrade(req, socket, head, listener),
    )
  }
  return server
}

/**
 * A request that asked to change what its connection is: a WebSocket, which
 * only an agent's dev server is carried for (`previews.ts`). The listener is
 * the server's, as it is for every other request.
 */
export type Upgrade = (
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  listener: Listener,
) => void

/** The largest body any route will read. A steer message, later; nothing now. */
export const BODY_MAX = 64 * 1024

/** The header the token travels in, which an HTML form cannot set. */
export const CSRF_HEADER = 'x-tade-csrf'

/**
 * A request, as the guard needs to see it.
 *
 * **The address is the socket's and the host is `Host`.** Reading a forwarded
 * header instead would make the rate limit, the journalled address, the `Host`
 * allow-list and the trusted-origin rule all be whatever the attacker typed,
 * which is four defences for the price of one header.
 *
 * **The listener is the server's**, handed in by the one that accepted the
 * socket, because nothing in `req` can say it: every field of a request is
 * either the client's to write or, for the peer, a proxy's.
 */
export function askingOf(req: IncomingMessage, listener: Listener): Asking {
  const socket = req.socket as typeof req.socket & { encrypted?: boolean }
  return {
    method: req.method ?? 'GET',
    path: pathOf(req.url ?? '/') ?? '/',
    host: header(req, 'host'),
    origin: header(req, 'origin'),
    site: header(req, 'sec-fetch-site'),
    contentType: header(req, 'content-type'),
    token: header(req, CSRF_HEADER),
    cookie: header(req, 'cookie'),
    tls: socket.encrypted === true,
    // The PROXY header's address where the public listener read one off the
    // connection (`proxied.ts`): Caddy's own socket has no peer address at all.
    from: peerOf(req.socket) ?? req.socket.remoteAddress ?? 'unknown',
    listener,
    // Caddy's socket: whatever its PROXY header says, a proxy's connection is
    // never this machine's own door (`ownDoor`).
    relayed: isRelayed(req.socket),
  }
}

/** One header's value, or null. An array — a repeated header — is null. */
export function header(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name]
  if (typeof value === 'string') return value
  // A repeated header is two claims about one thing. Picking either is how a
  // guard gets walked past, so neither is picked.
  return null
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

/** The path out of a URL, or null for one that is not a path. */
export function pathOf(url: string): string | null {
  const at = url.search(/[?#]/)
  const path = at === -1 ? url : url.slice(0, at)
  if (!path.startsWith('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  // A NUL, a newline or a backslash in a path is not a path anything here
  // serves, and refusing them is cheaper than reasoning about what they mean.
  if (/[\0\r\n\\]/.test(decoded)) return null
  return decoded
}

/** The query, read by exactly one route and never for a credential. */
export function queryOf(url: string): URLSearchParams {
  const at = url.indexOf('?')
  if (at === -1) return new URLSearchParams()
  const end = url.indexOf('#', at)
  return new URLSearchParams(url.slice(at + 1, end === -1 ? undefined : end))
}

/** A device label, bounded and on one line. Its words are the person's. */
export function labelOf(said: string): string {
  return said
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 40)
}

/**
 * What reading a body came to.
 *
 * **A discriminated answer and not `unknown | null`**, because `null` is a
 * perfectly good JSON body: a four-byte `null` would otherwise be
 * indistinguishable from "this was refused", and the caller would return
 * without answering at all — a request held open for ever, for four bytes, by
 * anybody who can reach the pairing route.
 *
 * The refusal comes back rather than being written here, so that every byte
 * this package sends goes out through the one function in `server.ts` that
 * writes the security headers first.
 */
export type Read = { read: true; body: unknown } | { read: false; refusal: Refusal; spent: boolean }

/**
 * The body, or why there is not one. Bounded as it arrives, not as declared:
 * by `BODY_MAX`, or by `most` for a route that carries a whole file or a
 * recording (`FILE_BODY_MAX`, `VOICE_BODY_MAX`), read only once the device
 * asking is known.
 */
export async function readBody(req: IncomingMessage, most = BODY_MAX): Promise<Read> {
  const declared = header(req, 'content-length')
  if (declared !== null && Number(declared) > most) {
    return { read: false, refusal: refuse('too_big'), spent: false }
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += bytes.length
    // Counted as it arrives and not from the declared length, because the
    // declared length is the client's claim: a chunked body declares none.
    if (size > most) {
      req.destroy()
      return { read: false, refusal: refuse('too_big'), spent: true }
    }
    chunks.push(bytes)
  }
  if (size === 0) return { read: true, body: {} }
  try {
    return { read: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return { read: false, refusal: refuse('malformed'), spent: false }
  }
}

/**
 * Whether a request failed because the one asking went away mid-request — a
 * page closed, a phone that lost signal, the other machine's Tade stopping —
 * rather than because of anything here. Node rejects the body being read with
 * `aborted` (`ECONNRESET`) and the socket is gone, so nobody is left to answer.
 *
 * **Not Tade's trouble, so never a `warning`**, which is reported (TADE-C).
 * Narrow on purpose: the error must be the request's own and its socket gone,
 * so an `ECONNRESET` from something a route itself asked of another machine is
 * still said.
 */
export function wentAway(error: unknown, req: IncomingMessage): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return (
    error instanceof Error &&
    error.message === 'aborted' &&
    code === 'ECONNRESET' &&
    req.socket.destroyed
  )
}

/** Says when the one asking went away before it was answered, so work for it can stop. */
export function goneSignal(res: ServerResponse): AbortSignal {
  const gone = new AbortController()
  res.once('close', () => {
    if (!res.writableFinished) gone.abort()
  })
  return gone.signal
}

/**
 * A promise with a deadline, and the deadline is an answer rather than a hang.
 *
 * The same shape as the window's own `inTime`: every wait here has a deadline,
 * because a request held open for ever is a connection nobody closes and a
 * person watching a spinner. The promise it lost the race to is not cancelled —
 * nothing in this program can cancel a keypress — so whatever the window does
 * afterwards is the window's, and this side has already answered.
 */
export async function inTime<T>(promise: Promise<T>, ms: number, instead: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((done) => {
        timer = setTimeout(() => done(instead), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** A bind error's code, or Tade's own words for one that carries none. */
export function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'it could not be bound'
}
