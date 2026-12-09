import { createHash } from 'node:crypto'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// What the three recording stand-ins share. Each is a real HTTP server on
// loopback that keeps every request exactly as it arrived — the bytes of the
// body and every header — so a test can say what reached "the provider", and
// answers by its API's documented rules (Amir: no real subscription or key in
// any test; fakes that behave like the documented thing instead).

export interface Heard {
  method: string
  path: string
  headers: Record<string, string>
  body: Buffer
}

export interface Fake {
  url: string
  heard: Heard[]
  /** The next answer is this error instead, once. */
  failNext(status: number, type: string, message?: string): void
  /** Move the fake's clock, for cache lifetimes. */
  advance(ms: number): void
  close(): Promise<void>
}

/** A rough token count, the same everywhere in the fakes: four characters a token. */
export function tokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function readAll(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export function sse(
  res: ServerResponse,
  events: readonly { event?: string; data: unknown }[],
): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  for (const e of events) {
    if (e.event) res.write(`event: ${e.event}\n`)
    res.write(`data: ${JSON.stringify(e.data)}\n\n`)
  }
  res.end()
}

export function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

export type Answer = (req: IncomingMessage, body: Buffer, res: ServerResponse, now: number) => void

/** A server that records, fails once when told, and otherwise answers with `answer`. */
export async function serve(
  answer: Answer,
  errorBody: (type: string, message: string) => unknown,
): Promise<Fake> {
  const heard: Heard[] = []
  let failing: { status: number; type: string; message: string } | null = null
  let clock = Date.parse('2026-12-09T12:00:00Z')
  const server = http.createServer(async (req, res) => {
    const body = await readAll(req)
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v
    heard.push({ method: req.method ?? '', path: req.url ?? '', headers, body })
    if (failing) {
      const { status, type, message } = failing
      failing = null
      return json(res, status, errorBody(type, message))
    }
    answer(req, body, res, clock)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    heard,
    failNext(status, type, message = `the fake was told to answer ${status}`) {
      failing = { status, type, message }
    },
    advance(ms) {
      clock += ms
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
