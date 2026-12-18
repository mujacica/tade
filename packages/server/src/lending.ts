import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NodeAnswer, NodeVerb, RouteKind } from '@tade/protocol/node'

// The server's orchestrator, lent this machine's node's way to a model (design
// §4.2, §10.2 step 5). Its harness runs here, with Tade's tools and its
// conversation, as the server user — who signed nothing in — so on its own
// every turn ended "Not logged in". What the owner chose in Setup › Models is
// kept on the node, for its boxes: so the node lends it.
//
// **Lent, not handed over.** The node opens a way out on its egress proxy for
// the orchestrator as it does for a box (`NodeAgent.lend`), which attaches the
// key outside anything the harness can read and writes down what each call
// spent; the harness is pointed at a carrier here, on loopback, by its base
// URL. The carrier is the only thing that reaches the node's socket, and it
// takes only calls that carry a key this server minted — a loopback port is
// open to every user of the machine, and the node's keys are the owner's.
//
// **Why not run the orchestrator in a box on the node**, as its agents are:
// its tools are the server's (`ToolHost`), its conversation is the server's,
// and its harness is driven turn by turn from here — a box would need all of
// that carried over `tade/1`. Lending moves only the model calls. The cost is
// that a subscription is never lent: Claude's token is taken by Claude Code
// itself, so lending it would put it in this process, and a subscription is
// only ever used through its vendor's own program, in a box. Where the node
// holds only that, this says so — in the checklist and in the conversation —
// rather than leaving Claude Code's own "Please run /login".

/** What asks this machine's node, as `localNode` finds it. */
export type NodeAsk = <V extends NodeVerb>(
  verb: V,
  body: unknown,
  ms?: number,
) => Promise<NodeAnswer<V>>

/** A way to a model lent: which route, and what the harness is started with to take it. */
export interface Lent {
  route: RouteKind
  env: Readonly<Record<string, string>>
}

/** How long a lend waits on the node: it opens a socket and answers. */
const LEND_MS = 15_000

/** How each route is named in Setup › Models. */
const TITLES: Readonly<Record<RouteKind, string>> = {
  anthropic: 'Anthropic API key',
  openrouter: 'OpenRouter key',
  openai: 'OpenAI API key',
  subscription: 'subscription',
}

/**
 * What Claude Code says when it has no sign-in, in every version it has
 * printed one: `Not logged in · Please run /login`, and the older
 * `Invalid API key · Please run /login` — its own words, whole, so a reply
 * that only mentions `/login` is left as it was.
 */
const NO_SIGN_IN = /(not logged in|invalid api key)\s*·\s*please run \/login/i

export interface LendingOptions {
  /** This machine's node, or why there is none (`localNode`). */
  node: () => Promise<NodeAsk | string | null>
  /** Whether a socket the node answered is here to reach: a node on another machine's is not. */
  reachable?: (socket: string) => boolean
}

export class Lending {
  private readonly opts: LendingOptions
  /**
   * The key each person's harness is handed — the owner's under `''` — checked
   * on every call before it goes to the node, and what says which person's
   * way out a call is carried to: one person's orchestrator never rides on
   * another's lent key (design §7.3: a member's own key is for their own work).
   */
  private readonly keys = new Map<string, string>()
  private carrier: Promise<{ base: string }> | null = null
  /** The carrier's server, once it listens: what closing closes. */
  private listening: http.Server | null = null
  /** The node's socket each key's calls go to; none until something is lent. */
  private readonly sockets = new Map<string, string>()
  /** What each person's last lend came to, for the checklist: a route, or why there was none. */
  private readonly last = new Map<
    string,
    { harness: string; route: RouteKind } | { harness: string; why: string }
  >()

  constructor(opts: LendingOptions) {
    this.opts = opts
  }

  /** The key a person's harness is handed: minted once, kept while this server runs. */
  private keyOf(person: string | null): string {
    const who = person ?? ''
    let key = this.keys.get(who)
    if (!key) {
      key = randomBytes(24).toString('base64url')
      this.keys.set(who, key)
    }
    return key
  }

  /**
   * The node's way to a model for an orchestrator on `harness`, working for
   * `person` (null for the owner), or why there is none, in words the person
   * can act on: their own key where they keep one, the organisation's
   * otherwise (`keyFor`), and never a subscription. Asked at every start of
   * the orchestrator, so a key kept in Setup › Models since is the one it runs on.
   */
  async lend(harness: string, person: string | null = null): Promise<Lent | string> {
    const lent = await this.ask(harness, person).catch((cause: unknown) =>
      cause instanceof Error ? cause.message : String(cause),
    )
    this.last.set(
      person ?? '',
      typeof lent === 'string' ? { harness, why: lent } : { harness, route: lent.route },
    )
    return lent
  }

  /**
   * The same way out, for a call of the server's own that is not the
   * orchestrator's — an answer's draft (`@tade/extension-knowledge`) — and
   * so not what the checklist says the orchestrator runs on.
   */
  async borrow(harness: string, person: string | null = null): Promise<Lent | string> {
    return this.ask(harness, person).catch((cause: unknown) =>
      cause instanceof Error ? cause.message : String(cause),
    )
  }

  private async ask(harness: string, person: string | null): Promise<Lent> {
    const node = await this.opts.node()
    if (typeof node !== 'function')
      throw new Error(node ?? 'no node on this machine is linked to this server')
    const { base } = await this.open()
    const key = this.keyOf(person)
    const answer = await node('lend', { harness, person, base, key }, LEND_MS)
    if (!(this.opts.reachable ?? existsSync)(answer.socket))
      throw new Error(
        `the node lent a way out at ${answer.socket}, which is not on this machine: the node that holds your keys must run beside the server`,
      )
    this.sockets.set(key, answer.socket)
    return { route: answer.route, env: answer.env }
  }

  /**
   * What the checklist's models step says of a person's orchestrator: what
   * it runs on, or why it has nothing to run on; null before it was ever started.
   */
  said(person: string | null = null): string | null {
    const last = this.last.get(person ?? '')
    if (!last) return null
    if ('route' in last) return `your orchestrator runs on ${this.runsOn(person)}`
    return `your orchestrator (${last.harness}) has no way to a model: ${last.why}`
  }

  /** What a person's orchestrator's last start was lent, as Setup › Models names it; null where nothing was. */
  runsOn(person: string | null = null): string | null {
    const last = this.last.get(person ?? '')
    return last && 'route' in last ? `your ${TITLES[last.route]}` : null
  }

  /**
   * A turn's failure, said so the person can act on it where it was for want
   * of a sign-in; anything else as it was. The owner is sent to Setup › Models;
   * anybody else to You, since Setup is only the owner's and admins' and You is
   * where a person keeps their own key or signs in to their own subscription.
   */
  plainly(text: string, person: string | null = null): string {
    if (!NO_SIGN_IN.test(text)) return text
    const last = this.last.get(person ?? '')
    const why = last && 'why' in last ? ` (${last.why})` : ''
    return person === null
      ? `Your orchestrator has no sign-in: finish Setup › Models on the desk with an Anthropic or OpenRouter key${why}.`
      : `Your orchestrator has no sign-in: sign in to your own subscription or keep your own Anthropic or OpenRouter key on You on the desk, or ask an admin for the team's${why}.`
  }

  /** Whether the owner's orchestrator's last start had a way to a model lent it. */
  get lent(): boolean {
    return this.lentTo(null)
  }

  /** Whether a person's orchestrator's last start had a way to a model lent it. */
  lentTo(person: string | null): boolean {
    const last = this.last.get(person ?? '')
    return last !== undefined && 'route' in last
  }

  async close(): Promise<void> {
    const server = this.listening
    this.listening = null
    this.carrier = null
    this.sockets.clear()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  /**
   * The carrier, listening on a loopback port of its own: started once. One
   * that never listened is forgotten, so the next lend tries again, and why
   * it did not is that lend's answer.
   */
  private open(): Promise<{ base: string }> {
    this.carrier ??= new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.carry(req, res))
      server.on('clientError', (_err, socket) => socket.destroy())
      server.once('error', (cause) => {
        this.carrier = null
        reject(cause)
      })
      server.listen(0, '127.0.0.1', () => {
        this.listening = server
        const { port } = server.address() as AddressInfo
        resolve({ base: `http://127.0.0.1:${port}` })
      })
    })
    return this.carrier
  }

  /** A call, carried to the node's socket byte for byte, where it carries this server's key. */
  private carry(req: IncomingMessage, res: ServerResponse): void {
    const key = this.ours(req)
    if (key === null) {
      refuse(res, 401, 'authentication_error', 'tade: that is not the key this server lent')
      return
    }
    const socket = this.sockets.get(key)
    if (!socket) {
      refuse(res, 503, 'api_error', 'tade: nothing is lent to carry this to')
      return
    }
    const out = http.request(
      { socketPath: socket, method: req.method, path: req.url, headers: req.headers },
      (back) => {
        res.writeHead(back.statusCode ?? 502, back.headers)
        back.pipe(res)
        back.on('error', () => res.destroy())
      },
    )
    out.on('error', (cause) => {
      if (res.headersSent) res.destroy()
      else
        refuse(
          res,
          502,
          'api_error',
          `tade: the node's way out did not answer (${cause.message}): is tade-node running?`,
        )
    })
    req.pipe(out)
    req.on('error', () => out.destroy())
  }

  /**
   * The key a call carries, where it is one this server lent: as `x-api-key`,
   * or as a bearer, which is how OpenRouter's route takes it. Null for none.
   */
  private ours(req: IncomingMessage): string | null {
    const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1]
    const said = [req.headers['x-api-key'], bearer].filter(
      (one): one is string => typeof one === 'string',
    )
    for (const want of this.keys.values()) {
      const wanted = Buffer.from(want)
      if (
        said.some((one) => {
          const got = Buffer.from(one)
          return got.length === wanted.length && timingSafeEqual(got, wanted)
        })
      )
        return want
    }
    return null
  }
}

/** A refusal, in the shape Anthropic's API refuses in, which is what the harness reads. */
function refuse(res: ServerResponse, status: number, type: string, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ type: 'error', error: { type, message } }))
}
