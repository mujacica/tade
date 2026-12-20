import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type RunOptions, type RunResult, runProgram } from '@tade/core'
import { TunnelRefused } from './tunnel.ts'

// The Address row with nothing pasted (`server-setup-simple.md` §2.3):
// `cloudflared tunnel login`, run by the server, prints a link; the person
// opens it, picks the zone their name is in and authorises, and Cloudflare
// hands cloudflared a certificate for that zone (`cert.pem`), which carries
// an API token for it (`token`). With that token the server makes its tunnel
// exactly as a pasted one does (`makeTunnel`). The paste stays for whoever
// prefers it.
//
// **The certificate is kept in the server's home** (`cloudflared/`, `0700`),
// never in the tunnel-making user's `~/.cloudflared`, so the server's home is
// everything a move or a backup needs. cloudflared is the install's to put on
// the machine (`--tunnel`); where it is not there, the row says so.

/** How long the person has to follow the link and authorise. */
export const LOGIN_MS = 10 * 60_000

/** The folder in the server's home cloudflared keeps its certificate in. */
export const CLOUDFLARED_DIR = 'cloudflared'

/** What runs cloudflared: `runProgram`, unless a test hands in its own. */
export type Run = (
  command: string,
  args: readonly string[],
  options: RunOptions,
) => Promise<RunResult>

/** A login under way, as the desk asks after it. */
export interface LoginState {
  /** The link the person opens; null until cloudflared printed it. */
  open: string | null
  /** `waiting` until the certificate lands, then `done`; `failed` with why. */
  state: 'starting' | 'waiting' | 'done' | 'failed'
  why: string | null
}

export interface TunnelLoginOptions {
  home: string
  /** Where cloudflared is, as the install put it; on PATH where not said. */
  cloudflared?: string
  run?: Run
}

export class TunnelLogin {
  private readonly opts: TunnelLoginOptions
  private now: LoginState | null = null
  private abort: AbortController | null = null

  constructor(opts: TunnelLoginOptions) {
    this.opts = opts
  }

  private get dir(): string {
    return join(this.opts.home, CLOUDFLARED_DIR)
  }

  private get cert(): string {
    return join(this.dir, 'cert.pem')
  }

  private run(args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    const run = this.opts.run ?? runProgram
    return run(this.opts.cloudflared ?? 'cloudflared', args, {
      timeoutMs: 60_000,
      ...options,
      env: { ...process.env, TUNNEL_ORIGIN_CERT: this.cert },
    })
  }

  /** Whether a certificate is kept: a login that finished, here or before. */
  hasCertificate(): boolean {
    try {
      return readFileSync(this.cert, 'utf8').includes('BEGIN')
    } catch (err) {
      // None yet is no certificate; anything else is said by throwing.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    }
  }

  /**
   * Start `cloudflared tunnel login`, and answer once it printed its link (or
   * ended without one). The login goes on in the background until the person
   * authorises or `LOGIN_MS` runs out; `state()` says where it is.
   */
  async start(): Promise<LoginState> {
    if (this.now?.state === 'waiting') return this.now
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.abort?.abort()
    const abort = new AbortController()
    this.abort = abort
    const state: LoginState = { open: null, state: 'starting', why: null }
    this.now = state
    let linked: () => void = () => {}
    const printed = new Promise<void>((done) => {
      linked = done
    })
    void this.run(['tunnel', '--origincert', this.cert, 'login'], {
      timeoutMs: LOGIN_MS,
      signal: abort.signal,
      onOutput: (text) => {
        const link = /https:\/\/dash\.cloudflare\.com\/argotunnel\S*/.exec(text)?.[0]
        if (link && state.open === null) {
          state.open = link
          state.state = 'waiting'
          linked()
        }
      },
    }).then((done) => {
      if (state.state === 'failed') return
      if (done.code === 0 && this.hasCertificate()) state.state = 'done'
      else {
        state.state = 'failed'
        state.why = done.missing
          ? 'cloudflared is not on this machine: install the server with --tunnel, which puts it in place'
          : done.timedOut
            ? 'Nobody authorised it within ten minutes: start again'
            : `cloudflared ended (${done.code}) without a certificate: ${(done.stderr || done.stdout).trim().slice(-300)}`
      }
      linked()
    })
    await printed
    return state
  }

  /** Where the login is now; null for none started. */
  state(): LoginState | null {
    if (this.now === null && this.hasCertificate()) return { open: null, state: 'done', why: null }
    return this.now
  }

  /**
   * The API token the login's certificate carries: cloudflared's
   * `ARGO TUNNEL TOKEN` block, base64 JSON of `zoneID`, `accountID` and
   * `apiToken`, scoped by Cloudflare to the zone the person picked. Handed to
   * `makeTunnel` as a pasted token is, so the tunnel is made the one way the
   * install runs it: configured at Cloudflare, run with its token alone.
   * Throws `TunnelRefused` in words.
   *
   * **Unproven until made against real Cloudflare** (tests use no account):
   * that this token may read the zone and make a remote-configured tunnel, as
   * cloudflared's own `tunnel create` and `route dns` do with it.
   */
  token(): string {
    let pem: string
    try {
      pem = readFileSync(this.cert, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      throw new TunnelRefused('sign in to Cloudflare first: nothing here holds its certificate yet')
    }
    const block = /-----BEGIN ARGO TUNNEL TOKEN-----([\s\S]*?)-----END ARGO TUNNEL TOKEN-----/.exec(
      pem,
    )?.[1]
    if (!block)
      throw new TunnelRefused(
        'the certificate cloudflared kept carries no tunnel token: sign in again',
      )
    let read: { apiToken?: unknown }
    try {
      read = JSON.parse(Buffer.from(block.replace(/\s+/g, ''), 'base64').toString('utf8')) as {
        apiToken?: unknown
      }
    } catch (cause) {
      throw new TunnelRefused(
        `the certificate's tunnel token could not be read: ${(cause as Error).message}`,
      )
    }
    if (typeof read.apiToken !== 'string' || read.apiToken === '')
      throw new TunnelRefused('the certificate cloudflared kept names no API token: sign in again')
    return read.apiToken
  }
}
