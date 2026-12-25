import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { Duplex } from 'node:stream'
import type { NetworkTls } from './certificates.ts'
import { HEADER_MS, peerIs } from './proxied.ts'
import type { Upgrade } from './request.ts'
import type { Listener, Network } from './surface.ts'

// The home network's door (`surfaces.web.network`): **one port that answers
// https and plain http both**, told apart by a connection's first byte.
//
// **https is the away view**, at this machine's `.local` name, with the
// certificate `network-tls.ts` keeps, and every request on it is `public` — a
// remote door that pairs with the code this machine shows and logs in with a
// passkey. **Plain http is the way to trust it and nothing else**: a page that
// says what the certificate authority is and how a phone installs it, the
// certificate itself, and a redirect to https for every other path. No route
// of the away view's is ever answered over it, so no cookie, no session and no
// code crosses the wifi in the clear.
//
// One port rather than two because the address a person is shown is one
// address: the code's link is https, and the line under it that says "first
// time on this phone?" is the same name and port over http.
//
// **The TLS half is handed a stream, not the socket**: Node's TLS reads a
// socket's own handle, so a first byte read off it and put back is never seen
// and the handshake hangs. The stream carries the first chunk and then
// everything after, and the client's address is carried across to the
// request (`peerIs`), so the pairing limit and the journal still have it.

type Handle = (req: IncomingMessage, res: ServerResponse, listener: Listener) => Promise<void>

/** A TLS record starts with this byte: a handshake. Anything else is read as HTTP. */
const HANDSHAKE = 0x16

/** The path the certificate is served at, over plain http. */
export const CA_PATH = '/tade-ca.crt'

/** The page that says how to install it, over plain http. */
export const CA_PAGE = '/ca'

/** Where a phone goes to trust this machine: plain http, the same `name:port`. */
export function caUrlOf(at: string): string {
  return `http://${at}${CA_PAGE}`
}

/** One server for the network port: https for the away view, http for the certificate. */
export function networkServer(
  handle: Handle,
  tls: NetworkTls,
  network: Network,
  upgrade?: Upgrade,
): Server {
  const secure = createSecure({ key: tls.key, cert: tls.cert }, (req, res) => {
    void handle(req, res, 'public')
  })
  // A WebSocket is the https half's alone: plain http answers nothing of the away view's.
  if (upgrade !== undefined) {
    secure.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) =>
      upgrade(req, socket, head, 'public'),
    )
  }
  secure.headersTimeout = 10_000
  secure.requestTimeout = 30_000
  const plain = createServer((req, res) => answerPlain(req, res, tls, network))
  plain.headersTimeout = 10_000
  plain.requestTimeout = 30_000

  const http = plain.listeners('connection') as ((socket: unknown) => void)[]
  plain.removeAllListeners('connection')
  const waiting = new Set<RawSocket>()
  plain.on('connection', (socket: RawSocket) => {
    waiting.add(socket)
    const timer = setTimeout(() => socket.destroy(), HEADER_MS)
    timer.unref()
    socket.once('data', (first: Buffer) => {
      clearTimeout(timer)
      waiting.delete(socket)
      socket.pause()
      if (first[0] === HANDSHAKE) {
        const stream = carried(socket, first)
        if (socket.remoteAddress !== undefined) peerOfStream.set(stream, socket.remoteAddress)
        secure.emit('connection', stream)
        return
      }
      socket.unshift(first)
      for (const listener of http) listener.call(plain, socket)
      socket.resume()
    })
  })
  // The client's address, carried to the request the TLS half reads. Node
  // makes the TLS socket over our stream in its own `connection` listener, so
  // one added after it sees the stream and, as `secure`'s first, nothing else.
  // The TLS socket's `socket` is that stream on Node 24 and later and
  // `undefined` on 22, which is why this is not read off `secureConnection`:
  // on 22 every browser here at the .local name was taken for a phone.
  const peerOfStream = new WeakMap<object, string>()
  secure.on('secureConnection', (tlsSocket: object) => {
    const address = peerOfStream.get(streamUnder(tlsSocket) ?? {})
    if (address !== undefined) peerIs(tlsSocket, address)
  })
  // Closing everything closes the TLS half's connections, and those still
  // saying which they are, as well as the plain server's own.
  const all = plain.closeAllConnections.bind(plain)
  plain.closeAllConnections = () => {
    for (const socket of waiting) socket.destroy()
    waiting.clear()
    secure.closeAllConnections()
    all()
  }
  return plain
}

/**
 * The stream a TLS socket was made over. `socket` where Node says it (24 and
 * later); on 22 only its handle's wrap of the stream holds it, which is Node's
 * own and not promised, so a Node that holds it nowhere is a TLS socket with no
 * peer here: a phone, never this machine (`ownDoor`), which is the safe way to
 * be wrong. `here.test.ts` fails if a browser here stops being told apart.
 */
function streamUnder(tlsSocket: object): object | undefined {
  const said = (tlsSocket as { socket?: unknown }).socket
  if (typeof said === 'object' && said !== null) return said
  const wrap = (tlsSocket as { _handle?: { _parentWrap?: { stream?: unknown } } })._handle
    ?._parentWrap?.stream
  return typeof wrap === 'object' && wrap !== null ? wrap : undefined
}

/** What a raw socket needs to be told apart and carried: Node's own, narrowed. */
interface RawSocket {
  remoteAddress?: string
  once(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end' | 'close', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  pause(): unknown
  resume(): unknown
  unshift(chunk: Buffer): void
  write(chunk: unknown, encoding: BufferEncoding, done: (error?: Error | null) => void): unknown
  end(): unknown
  destroy(error?: Error): unknown
}

/** The socket as a stream that starts with `first`, for the TLS half to read. */
function carried(socket: RawSocket, first: Buffer): Duplex {
  const stream = new Duplex({
    read() {
      socket.resume()
    },
    write(chunk, encoding, done) {
      socket.write(chunk, encoding, done)
    },
    final(done) {
      socket.end()
      done()
    },
    destroy(error, done) {
      socket.destroy(error ?? undefined)
      done(error)
    },
  }) as Duplex & { raw?: RawSocket }
  stream.raw = socket
  stream.push(first)
  socket.on('data', (chunk) => {
    if (!stream.push(chunk)) socket.pause()
  })
  socket.on('end', () => stream.push(null))
  socket.on('close', () => stream.destroy())
  socket.on('error', (error) => stream.destroy(error))
  return stream
}

/**
 * Plain http on the network port: the certificate, the page about it, and a
 * redirect to https for everything else — never a route of the away view's.
 */
export function answerPlain(
  req: IncomingMessage,
  res: ServerResponse,
  tls: NetworkTls,
  network: Network,
): void {
  const path = (req.url ?? '/').split(/[?#]/)[0] ?? '/'
  res.setHeader('content-security-policy', "default-src 'none'")
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('cache-control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (path === CA_PATH) {
    res.setHeader('content-type', 'application/x-x509-ca-cert')
    res.setHeader('content-disposition', `attachment; filename="tade-${network.name}.crt"`)
    res.end(req.method === 'HEAD' ? undefined : tls.caDer)
    return
  }
  if (path === CA_PAGE) {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : caPage(tls, atOf(req, network)))
    return
  }
  // Only our own name and port, whatever the request said its host was, and a
  // path that is a path: never somewhere a link could send a phone instead.
  const to = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(path) ? path : '/'
  res.statusCode = 308
  res.setHeader('location', `https://${atOf(req, network)}${to}`)
  res.end()
}

/** The page: what this is, the fingerprint, and the steps — no script, no style, no markup it was handed. */
export function caPage(tls: NetworkTls, at: string): string {
  const name = escaped(tls.name)
  const https = escaped(`https://${at}/`)
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trust Tade on ${name}</title>
<h1>Trust Tade on ${name}</h1>
<p>The away view on your home network is https, signed by a certificate authority this machine made. A phone installs it once; it can name ${name} and nothing else.</p>
<p><a href="${CA_PATH}">Download the certificate</a></p>
<p>Its SHA-256 fingerprint, which the phone shows before you trust it:<br><code>${escaped(tls.fingerprint)}</code></p>
<h2>iPhone and iPad</h2>
<ol>
<li>Open this page in Safari and download the certificate; allow the profile.</li>
<li>Settings › General › VPN &amp; Device Management: install the profile.</li>
<li>Settings › General › About › Certificate Trust Settings: turn on full trust for Tade on ${name}.</li>
</ol>
<h2>Android</h2>
<ol>
<li>Download the certificate.</li>
<li>Settings › Security › Encryption &amp; credentials › Install a certificate › CA certificate.</li>
</ol>
<p>Then scan the code in Tade again, or open <a href="${https}">${https}</a>.</p>
`
}

/** Our own name, and the port this request came in on: never what it said its host was. */
function atOf(req: IncomingMessage, network: Network): string {
  return `${network.name}:${req.socket.localPort ?? network.port}`
}

function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
