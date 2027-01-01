import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createSecure } from 'node:https'
import type { NetworkTls } from './certificates.ts'
import { type Running, runningHeaders } from './document-run.ts'
import { listening, type PreviewDoor } from './preview-origins.ts'
import { plainAnswer } from './previews.ts'

// Where a document whose scripts run is served from: a listener of its own on each door a person
// comes in by, on a port the system hands out, as a preview's is (`preview-origins.ts`).
//
// **Nothing here is a login.** It sets no cookie and reads none, though a browser may send it the
// away view's, which it keeps by host and not by port. What it answers is one document, once, at a
// name nobody can guess, made while the away view's guard let that reader in.

/** How long a document waits to be read: as long as a browser takes to draw the frame round it. */
export const WAIT_MS = 15_000

/** The most that wait at once; past it the oldest goes. */
export const WAITING_MOST = 32

interface Opened {
  origin: string
  host: string
  servers: Server[]
}

export class DocumentOrigins {
  private readonly opts: {
    now: () => number
    tls: () => NetworkTls | null
    warn: (message: string, where: string) => void
  }
  private readonly open = new Map<string, Promise<Opened | string>>()
  private readonly waiting = new Map<string, { origin: string; until: number; page: Running }>()
  private closed = false

  constructor(opts: DocumentOrigins['opts']) {
    this.opts = opts
  }

  /** Where this document is read, once, on this door: its address, or why there is none. */
  async enter(page: Running, door: PreviewDoor): Promise<string | { refusal: string }> {
    const key = [door.scheme, door.host, ...door.bind].join('|')
    let opening = this.open.get(key)
    if (opening === undefined) {
      opening = this.listen(door)
      this.open.set(key, opening)
    }
    const opened = await opening
    if (typeof opened === 'string') {
      this.open.delete(key)
      return { refusal: opened }
    }
    const now = this.opts.now()
    for (const [name, one] of this.waiting)
      if (one.until <= now || this.waiting.size >= WAITING_MOST) this.waiting.delete(name)
    const name = randomBytes(24).toString('base64url')
    this.waiting.set(name, { origin: opened.origin, until: now + WAIT_MS, page })
    return `${opened.origin}/${name}`
  }

  async close(): Promise<void> {
    this.closed = true
    this.waiting.clear()
    const all = await Promise.all(this.open.values())
    this.open.clear()
    for (const one of all) if (typeof one !== 'string') await shut(one.servers)
  }

  private async listen(door: PreviewDoor): Promise<Opened | string> {
    const tls = door.tls ? this.opts.tls() : null
    if (door.tls && tls === null) return 'the home network’s certificate is not here'
    const opened: Opened = { origin: '', host: '', servers: [] }
    const handle = (req: IncomingMessage, res: ServerResponse) => this.answer(opened, req, res)
    let port = 0
    for (const address of door.bind) {
      const server =
        tls === null ? createServer(handle) : createSecure({ key: tls.key, cert: tls.cert }, handle)
      server.headersTimeout = 10_000
      const failed = await listening(server, address, port)
      if (failed !== null) {
        server.close()
        if (port === 0) return `Tade could not open a port for it (${failed})`
        this.opts.warn(`documents could not listen on ${address}:${port} — ${failed}`, 'documents')
        continue
      }
      const bound = server.address()
      if (port === 0 && bound !== null && typeof bound !== 'string') port = bound.port
      opened.servers.push(server)
    }
    if (this.closed) {
      await shut(opened.servers)
      return 'Tade is closing'
    }
    opened.host = `${door.host}:${port}`.toLowerCase()
    opened.origin = `${door.scheme}://${door.host}:${port}`
    return opened
  }

  private answer(opened: Opened, req: IncomingMessage, res: ServerResponse): void {
    // A name rebound to this machine is not this address.
    const ours = (req.headers.host ?? '').trim().toLowerCase() === opened.host
    const name = (req.url ?? '/').slice(1)
    const one = ours && req.method === 'GET' ? this.waiting.get(name) : undefined
    if (one !== undefined && one.origin === opened.origin) this.waiting.delete(name)
    if (one === undefined || one.origin !== opened.origin || one.until <= this.opts.now()) {
      plainAnswer(res, 404, 'Not found.')
      return
    }
    res.writeHead(200, runningHeaders(one.page.policy))
    res.end(one.page.html)
  }
}

async function shut(servers: readonly Server[]): Promise<void> {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((done) => {
          server.closeAllConnections()
          server.close(() => done())
        }),
    ),
  )
}
