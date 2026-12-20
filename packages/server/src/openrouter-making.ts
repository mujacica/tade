import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// OpenRouter with no paste (`server-setup-simple.md` §2.3): its OAuth PKCE
// flow. The desk opens OpenRouter's page with a challenge; the person signs in
// there and presses Authorize; OpenRouter sends the browser back to
// `/hooks/openrouter/oauth?code=…`, and the server trades the code and its
// verifier for a key (`POST /api/v1/auth/keys`), which is kept on this
// machine's node as the `openrouter` route, exactly as a pasted one is.
//
// **Kept in the server's home, `0600`, like `github-making.ts`**: the verifier,
// under the word handed out with the challenge, for ten minutes, spent once.
// The verifier is no credential on its own (the code is also needed, and is
// spent once), and the key itself never goes here.

/** How long the press may take, from Connect to OpenRouter sending the browser back. */
export const OPENROUTER_MAKING_MS = 10 * 60_000

export const OPENROUTER_MAKING_FILE = 'openrouter-making.json'

const OPENROUTER = 'https://openrouter.ai'

interface Making {
  until: number
  verifier: string
  /** Spent: a reload of the return is answered as kept, and OpenRouter is not asked twice. */
  kept?: boolean
}

/** A refusal in a person's words, for under the press. */
export class OpenRouterRefused extends Error {}

export interface OpenRouterOptions {
  home: string
  origin: () => string
  clock: () => number
  fetch?: typeof fetch
  /** OpenRouter's address, where a test hands a fake's. */
  url?: string
  /** Keep the key as the `openrouter` route, tried first; throws in words where it is refused. */
  keep: (key: string) => Promise<void>
}

export class OpenRouterMakings {
  private readonly opts: OpenRouterOptions
  private readonly path: string
  private readonly fetch: typeof fetch

  constructor(opts: OpenRouterOptions) {
    this.opts = opts
    this.path = join(opts.home, OPENROUTER_MAKING_FILE)
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  }

  /** Where the browser goes: OpenRouter's page, with a challenge and the way back here. */
  start(): { open: string } {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(18).toString('base64url')
    const kept = this.read()
    kept[state] = { until: this.opts.clock() + OPENROUTER_MAKING_MS, verifier }
    this.write(kept)
    // OpenRouter sends the browser back with `code` alone: the word rides on the callback's own query.
    const back = `${this.opts.origin()}/hooks/openrouter/oauth?state=${state}`
    const open = `${this.opts.url ?? OPENROUTER}/auth?${new URLSearchParams({
      callback_url: back,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })}`
    return { open }
  }

  /** OpenRouter's return: the code traded for a key once, under the word it came back with, and kept. */
  async finish(state: string, code: string): Promise<{ kept: true }> {
    const kept = this.read()
    const making = kept[state]
    if (!making)
      throw new OpenRouterRefused(
        'this server sent OpenRouter no such word, or it was more than ten minutes ago: press Connect again',
      )
    if (making.kept) return { kept: true }
    let key = ''
    try {
      const answer = await this.fetch(`${this.opts.url ?? OPENROUTER}/api/v1/auth/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          code_verifier: making.verifier,
          code_challenge_method: 'S256',
        }),
        signal: AbortSignal.timeout(15_000),
      })
      // Read as text first, so an answer that is not JSON is said as what it was.
      const text = await answer.text()
      let body: { key?: unknown; error?: unknown }
      try {
        body = JSON.parse(text) as { key?: unknown; error?: unknown }
      } catch {
        throw new OpenRouterRefused(
          `OpenRouter answered ${answer.status} with no JSON (${text.slice(0, 120)}): press Connect again`,
        )
      }
      if (!answer.ok)
        throw new OpenRouterRefused(
          `OpenRouter did not take the code (${answer.status}${typeof body.error === 'string' ? `: ${body.error}` : ''}): press Connect again`,
        )
      key = typeof body.key === 'string' ? body.key : ''
    } catch (cause) {
      if (cause instanceof OpenRouterRefused) throw cause
      throw new OpenRouterRefused(
        `OpenRouter could not be reached: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    if (!key) throw new OpenRouterRefused('OpenRouter handed back no key')
    await this.opts.keep(key)
    const now = this.read()
    now[state] = { ...making, kept: true }
    this.write(now)
    return { kept: true }
  }

  private read(): Record<string, Making> {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw err
    }
    const now = this.opts.clock()
    return Object.fromEntries(
      Object.entries(JSON.parse(text) as Record<string, Making>).filter(
        ([, one]) => one.until >= now,
      ),
    )
  }

  private write(kept: Record<string, Making>): void {
    const order = Object.keys(kept)
    while (order.length > 8) delete kept[order.shift() as string]
    const temp = `${this.path}.${process.pid}.tmp`
    writeFileSync(temp, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
    chmodSync(temp, 0o600)
    renameSync(temp, this.path)
  }
}
