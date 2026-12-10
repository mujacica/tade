import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'

// `tade server mcp`: the server's MCP server (`@tade/server`'s `api.ts`) for a
// program on a machine linked to it — Claude Code, Codex, any MCP client —
// over stdio, as such clients start one: `claude mcp add tade -- tade server mcp`.
//
// It is a bridge and nothing else: each JSON-RPC line read is posted to the
// server's `/mcp` as this machine's device, and what the server answers is
// written back as one line. **Its credential is this machine's link** — a
// session signed for with the device's own key (`LinkClient.bearer`), an hour
// long and signed for again before it ends, or at once where the server
// refused it (a restart ends every session). So there is no token to paste
// into a client's config, and revoking the machine in the desk ends it.
//
// A request the server could not answer is answered here with a JSON-RPC
// error in words, so a client is never left waiting on a line nobody will
// write; a notification that failed is said on standard error.

/** What the bridge needs of the link. */
export interface McpLink {
  /** The server's address: `https://next.tade.example`. */
  url: string
  /** A session token for this device; `fresh` mints a new one. */
  bearer(fresh?: boolean): Promise<string>
}

export interface BridgeOptions {
  link: McpLink
  input: Readable
  /** One JSON-RPC message, as one line. */
  write: (line: string) => void
  /** Said on standard error. */
  trouble: (message: string) => void
  fetch?: typeof fetch
}

/** JSON-RPC's own code for an error inside the server, used for one the bridge could not carry. */
const INTERNAL = -32603

/** Carry lines until the input ends, and every answer is written. */
export async function bridgeMcp(opts: BridgeOptions): Promise<void> {
  const lines = createInterface({ input: opts.input, crlfDelay: Number.POSITIVE_INFINITY })
  const pending = new Set<Promise<void>>()
  for await (const line of lines) {
    if (line.trim() === '') continue
    const one = carry(opts, line).finally(() => pending.delete(one))
    pending.add(one)
  }
  await Promise.all(pending)
}

async function carry(opts: BridgeOptions, line: string): Promise<void> {
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch (cause) {
    // Said back to the client, as JSON-RPC's parse error, with the parser's own words.
    const said = `not JSON: ${cause instanceof Error ? cause.message : String(cause)}`
    opts.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: said } }))
    return
  }
  const id = (message as { id?: unknown } | null)?.id
  const answers = typeof id === 'string' || typeof id === 'number'
  try {
    const answer = await post(opts, line)
    if (answer === null) return
    if (answers) opts.write(answer)
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause)
    if (answers)
      opts.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: INTERNAL, message: why } }))
    else opts.trouble(`a notification did not reach the server: ${why}`)
  }
}

/** Post one line; its answer as one line, or null where the server took it and said nothing. */
async function post(opts: BridgeOptions, body: string): Promise<string | null> {
  const fetcher = opts.fetch ?? globalThis.fetch
  const to = new URL('/mcp', opts.link.url)
  const send = async (fresh: boolean) =>
    fetcher(to, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${await opts.link.bearer(fresh)}`,
      },
      body,
    })
  let response = await send(false)
  // The session ended under it — a restart of the server — so one signed for now, once.
  if (response.status === 401) response = await send(true)
  if (response.status === 202) return null
  const text = await response.text()
  if (response.status !== 200) {
    // The server's `why` where it answered in JSON; its whole answer where it did not.
    const why = text.trimStart().startsWith('{')
      ? String((JSON.parse(text) as { why?: unknown }).why ?? text)
      : text
    throw new Error(`the server answered ${response.status}: ${why.slice(0, 300)}`)
  }
  // One line, whatever the server's spacing.
  return JSON.stringify(JSON.parse(text))
}
