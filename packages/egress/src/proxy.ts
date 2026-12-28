import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { chmodSync, rmSync } from 'node:fs'
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import https from 'node:https'
import type { Socket } from 'node:net'
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from 'node:zlib'
import type { EventInput, TadeEvent } from '@tade/core'
import { type CacheCall, cacheCallOf, cacheMissOf } from '@tade/core/cache'
import { callsSoFar, GIVE_UP, type GiveUpCaps, giveUpOf, giveUpSays } from '@tade/core/give-up'
import { modelDetail } from '@tade/core/spend'
import { type Carried, carriedOf, noReporter, type Reporter, type Work } from '@tade/telemetry'
import {
  type BudgetLimits,
  budgetFor,
  DEFAULT_LIMITS,
  type Elsewhere,
  refusalBody,
  refusedLine,
  type SaidLimits,
} from './budget.ts'
import {
  keyFor,
  noKey,
  noSubscription,
  refusedKey,
  refusedSubscription,
  unusableSubscription,
  type Wanting,
} from './credentials.ts'
import { happyEyeballs, interleave, isPublic } from './dial.ts'
import { judgePush, type PushParse, readPush, refusedReport } from './git.ts'
import { prefixOf } from './prefix.ts'
import { type GitRoute, type ModelRoute, ROUTES, type Route, usageShapeFor } from './routes.ts'
import { HELLO_MOST, helloAllowed, readHello } from './sni.ts'
import { usageReader, usedNothing } from './usage.ts'

// The egress proxy (design §6.2, §7.3, §12, §13.2), built from the phase 0
// spike. Every box's one way out is a Unix socket of its own, bound into it;
// the proxy knows whose a request is by which socket it came in on, so nothing
// a box says can make it somebody else.
//
// Three jobs on each socket:
//
// - **Routes**: `/<route>/…` goes to the route's upstream with the credential
//   attached and the box's placeholder stripped. Bodies and every other header
//   go byte for byte, so prompt caching survives. A model route reads the
//   response's usage as it streams past and writes one `usage` row — on a key
//   route that row is *the* record of the call (egress spike, correction 3),
//   and the harness's own is not written. The budget is asked first.
// - **Git**: the route attaches the token and reads a push's command list
//   before a byte reaches the forge (`git.ts`).
// - **Tunnels**: `CONNECT host:port`, which `HTTPS_PROXY` makes every client
//   send, for an allow-listed `host:port` only, every address it resolves to
//   public, the TLS ClientHello's server name the one asked for (`sni.ts`), and
//   dialled by happy eyeballs (`dial.ts`). No TLS is intercepted, so there is
//   no CA in any box.
//
// Credentials are read when a call needs one, by name, from outside the box:
// a key is never in a box's environment, files or memory.

/** One box's way out, as the node opens it. */
export interface BoxEgress {
  /** Where the box's socket is, on the node. */
  socket: string
  task: string
  /** The branch its checkout was made on, the only one it may push; `tade/<name>` where unsaid. */
  branch?: string
  /** Whose the task is: the user id budgets are kept per, or null for the owner. */
  person: string | null
  /** The harness in the box, as its `usage` rows name it. */
  harness: string
  /** Routes this box may use; a subscription box has none. */
  routes: readonly string[]
  /** `host:port` a tunnel may go to. */
  allow: readonly string[]
  /** What the task may spend in its whole life, where it is not the proxy's `limits.taskUsd`: its kind's or its own. */
  taskUsd?: number
  /** The minutes its task may work before its calls are refused (`GIVE_UP`): its kind's; a change's unless said. */
  capMinutes?: number
  /** The model calls its task may make in its whole life, where a person raised it past `GIVE_UP.calls`. */
  calls?: number
  /**
   * The box's trace now — its making, then its latest launch, as its node
   * has it — asked at each call, which goes on with it: the proxy is the
   * box's alone, so its calls are part of the work that launched its agent
   * with no header asked of the harness. None where nothing is timed.
   */
  trace?: () => Carried | null
}

export interface ProxyOptions {
  routes?: Readonly<Record<string, Route>>
  /** A route's credential by name, read at the moment of the call; undefined where there is none. */
  secret: (name: string) => string | undefined
  /**
   * A person's subscription to a vendor, as a route whose credential is one
   * attaches it: a current access token, and any headers saying whose it is.
   * Asked at the moment of the call, and the only thing that refreshes it is
   * whatever answers — the node. Undefined where the person has none; none of
   * it, and no subscription route carries anything.
   */
  subscription?: (vendor: string, person: string | null) => Promise<Attached | undefined>
  /** Write a line to the journal. Never awaited by a box's request. */
  record: (line: EventInput) => void
  /**
   * Every `usage` row and turn boundary there is, which the budget folds:
   * the node's journal, read when a call is asked for.
   */
  events: () => readonly TadeEvent[] | Promise<readonly TadeEvent[]>
  limits?: BudgetLimits
  /**
   * What every other node spent, as the master last said (`Elsewhere`): added
   * to a person's day and the month. None where this node is the only one,
   * or its master has said nothing yet.
   */
  elsewhere?: () => Elsewhere | null
  /** Where a task is stopped for going on too long (design §12.6): `GIVE_UP` unless said. */
  giveUp?: GiveUpCaps
  now?: () => number
  /** How a tunnel's host is resolved: the system's, unless a test says. */
  lookup?: (host: string) => Promise<{ address: string; family: number }[]>
  /** How an address is decided to be one a box may reach: `isPublic`, unless a test says. */
  reachable?: (address: string) => boolean
  connect?: NonNullable<Parameters<typeof happyEyeballs>[2]>['connect']
  /**
   * Where each call through it is timed: a route's call by the route and its
   * method, a tunnel by whether it opened — never the task, the host, a path
   * or anything a box sent. None unless said.
   */
  report?: Reporter
}

/** What a subscription's route attaches to a call: its access token, and the headers that go with it. */
export interface Attached {
  token: string
  headers?: Readonly<Record<string, string>>
}

/** How often one box's refusals of one kind are written: once a minute, with the count. */
export const REFUSED_EVERY_MS = 60_000

/**
 * The refusals that are a credential wanted — a key, a subscription, or one
 * that could not be used — rather than anything a box asked for: its agent
 * can do nothing until somebody mends it, so the first of each is the one its
 * server tells (`again` marks the rest), and its task reads blocked
 * (`@tade/core`'s `refusedFrom`).
 */
export const CREDENTIAL_WANTED = ['no credential', 'subscription unusable'] as const

/** The most of a request body held to read before forwarding: far past any prompt. */
export const BODY_MOST = 64 * 1024 * 1024

const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
])

export class EgressProxy {
  private readonly routes: Readonly<Record<string, Route>>
  private readonly opts: ProxyOptions
  private readonly now: () => number
  private readonly report: Reporter
  private readonly boxes = new Map<string, { server: http.Server; box: BoxEgress }>()
  /** Refusals said this minute, by box and kind: when, and how many since. */
  private readonly said = new Map<string, { at: number; more: number; line: EventInput }>()
  /**
   * The credentials a box's calls were refused for, by task and kind, until a
   * call goes through: each is said once as itself, and every line after it
   * as `again`, however long its harness goes on retrying.
   */
  private readonly wanting = new Set<string>()
  /** A person's day and the month as the node's server last said them (`limiting`): over `opts.limits`. */
  private limitsSaid: SaidLimits | null = null

  constructor(opts: ProxyOptions) {
    this.opts = opts
    this.routes = opts.routes ?? ROUTES
    this.now = opts.now ?? Date.now
    this.report = opts.report ?? noReporter()
  }

  /** Listen on the box's socket. Resolves once it is there to be bound into the box. */
  async open(box: BoxEgress): Promise<void> {
    if (this.boxes.has(box.socket)) throw new Error(`${box.socket} is already open`)
    for (const name of box.routes) {
      if (!this.routes[name]) throw new Error(`there is no route called ${name}`)
    }
    rmSync(box.socket, { force: true })
    // The box as it is now: what it may tunnel to can change while it is open (`allowing`).
    const now = () => this.boxes.get(box.socket)?.box ?? box
    const server = http.createServer((req, res) => this.request(now(), req, res))
    server.on('connect', (req: IncomingMessage, socket: Socket, head: Buffer) => {
      // Its opening timed, up to the moment the bytes are piped: a tunnel's
      // life after that is the client's, as long as it likes.
      const span = this.report.doing(
        this.inTrace(box, {
          name: 'CONNECT through egress',
          op: 'net.tunnel',
          attributes: { 'app.harness': box.harness },
        }),
      )
      this.tunnel(now(), req, socket, head)
        .then((opened) => span.about({ 'app.egress.opened': opened }))
        .catch((cause: Error) => {
          // Whatever went wrong mid-tunnel is said, and the tunnel is closed.
          this.refuse(box, 'failed', `CONNECT ${req.url ?? ''}: ${cause.message}`)
          span.about({ 'app.egress.opened': false })
          socket.destroy()
        })
        .finally(() => span.end())
    })
    server.on('clientError', (_err, socket) => socket.destroy())
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(box.socket, () => resolve())
    })
    // The box is its user, so its user is who may connect.
    chmodSync(box.socket, 0o600)
    this.boxes.set(box.socket, { server, box })
  }

  /**
   * What an open box may tunnel to, changed where it is: its server's
   * `boxes.allow` as it reads at a start of a box the node already holds. Each
   * tunnel asked for after is decided by it; one already open is left be.
   */
  allowing(socket: string, allow: readonly string[]): void {
    const open = this.boxes.get(socket)
    if (!open) throw new Error(`${socket} is not open`)
    open.box = { ...open.box, allow: [...allow] }
  }

  /**
   * What an open box's task may spend in its whole life, changed where it is
   * (design §12.4's "+$10"): a running agent's budget raised, or lowered,
   * without its box started again. Each call asked for after is held to it;
   * one already forwarded is left be.
   */
  budgeting(socket: string, taskUsd: number): void {
    const open = this.boxes.get(socket)
    if (!open) throw new Error(`${socket} is not open`)
    open.box = { ...open.box, taskUsd }
  }

  /**
   * How many model calls an open box's task may make in its whole life, changed where it is: a
   * person let a task that reached the give-up cap go on (`calls_raised`). Each call asked for after
   * is held to it.
   */
  calling(socket: string, calls: number): void {
    const open = this.boxes.get(socket)
    if (!open) throw new Error(`${socket} is not open`)
    open.box = { ...open.box, calls }
  }

  /**
   * A person's day, the month and optionally one turn as the node's server
   * says them now (`boxes.budgets`): every box's next call is held to them,
   * and one already forwarded is left be. A server older than the turn key
   * says nothing for it, so the node's own answer stays.
   */
  limiting(limits: SaidLimits): void {
    this.limitsSaid = {
      personDayUsd: limits.personDayUsd,
      orgMonthUsd: limits.orgMonthUsd,
      ...(limits.turnUsd === undefined ? {} : { turnUsd: limits.turnUsd }),
    }
  }

  /** What every call is held to now, but for a box's own task budget. */
  private limitsNow(): BudgetLimits {
    return { ...(this.opts.limits ?? DEFAULT_LIMITS), ...this.limitsSaid }
  }

  async close(socket: string): Promise<void> {
    const open = this.boxes.get(socket)
    if (!open) return
    this.boxes.delete(socket)
    this.flush(open.box.task)
    for (const why of CREDENTIAL_WANTED) this.wanting.delete(`${open.box.task}\0${why}`)
    await new Promise<void>((resolve) => {
      open.server.close(() => resolve())
      open.server.closeAllConnections()
    })
    rmSync(socket, { force: true })
  }

  async closeAll(): Promise<void> {
    for (const socket of [...this.boxes.keys()]) await this.close(socket)
  }

  /** A call's work, gone on with from its box's trace where it has one, read again by `carriedOf`. */
  private inTrace(box: BoxEgress, work: Work): Work {
    const from = carriedOf(box.trace?.() ?? null)
    return from ? { ...work, from } : work
  }

  // ── refusals ────────────────────────────────────────────────────────────

  /**
   * A refusal is something a box — whatever runs in it — can cause as often as
   * it likes, so it is bounded where it is written: the first of a kind at
   * once, then one line a minute carrying how many there were.
   */
  private refuse(
    box: BoxEgress,
    why: string,
    what: string,
    more: Readonly<Record<string, unknown>> = {},
  ): void {
    this.boundedRecord(box, why, {
      type: 'egress_refused',
      task: box.task,
      actor: `agent:${box.task}`,
      for: box.person,
      detail: { why, what: what.slice(0, 200), ...more },
    })
  }

  /**
   * A model call refused for want of a credential, answered in the route's
   * own error shape and written with what was said and what would mend it:
   * as itself the first time for this task, and `again` until a call goes through.
   */
  private wanted(
    box: BoxEgress,
    why: (typeof CREDENTIAL_WANTED)[number],
    name: string,
    route: ModelRoute,
    res: ServerResponse,
    wanting: Wanting,
  ): void {
    this.wantedLine(box, why, name, wanting)
    shaped(res, route.errors, 503, `tade egress: ${wanting.says}`)
  }

  /** A credential wanted, written: as itself the first time for this task, `again` until a call goes through. */
  private wantedLine(
    box: BoxEgress,
    why: (typeof CREDENTIAL_WANTED)[number],
    name: string,
    wanting: Wanting,
  ): void {
    const key = `${box.task}\0${why}`
    const again = this.wanting.has(key)
    this.wanting.add(key)
    this.refuse(box, why, `/${name}`, {
      route: name,
      says: wanting.says.slice(0, 300),
      fix: wanting.fix.slice(0, 300),
      ...(again ? { again: true } : {}),
    })
  }

  /**
   * A credential the upstream took: whatever was wanting is mended — said,
   * since its server reads no `usage` of this node's — and the next want is
   * news again.
   */
  private mended(box: BoxEgress, name: string): void {
    for (const why of CREDENTIAL_WANTED) {
      if (!this.wanting.delete(`${box.task}\0${why}`)) continue
      this.opts.record({
        type: 'egress_mended',
        task: box.task,
        actor: `agent:${box.task}`,
        for: box.person,
        detail: { route: name, was: why },
      })
    }
  }

  /** What was counted and not yet written, written: when a box closes. */
  private flush(task: string): void {
    for (const [key, last] of this.said) {
      if (!key.startsWith(`${task}\0`)) continue
      if (last.more > 0) this.opts.record(withTimes(last.line, last.more))
      this.said.delete(key)
    }
  }

  // ── requests ────────────────────────────────────────────────────────────

  private request(box: BoxEgress, req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? '/'
    // An absolute-form request is plain-HTTP egress through HTTP_PROXY: never.
    if (/^[a-z]+:\/\//i.test(url)) {
      this.refuse(box, 'plain http', `${req.method} ${safeHost(url)}`)
      plain(
        res,
        403,
        'tade egress: plain HTTP is not allowed; only the routes and HTTPS tunnels are',
      )
      return
    }
    const [, name = '', rest = ''] = url.match(/^\/([^/?]+)(.*)$/) ?? []
    const route = box.routes.includes(name) ? this.routes[name] : undefined
    if (!route) {
      this.refuse(box, 'no such route', `${req.method} /${name}`)
      plain(res, 404, `tade egress: this box has no route called "${name}"`)
      return
    }
    // Named by its route and method, which are this node's and HTTP's, and
    // answered by its status: an upstream that failed is a call that failed,
    // not Tade's trouble, so it is said on the span rather than as an issue.
    const span = this.report.doing(
      this.inTrace(box, {
        name: `${req.method ?? 'GET'} /${name}`,
        op: 'http.client',
        attributes: {
          'http.request.method': req.method ?? 'GET',
          'app.egress.route': name,
          'app.egress.kind': route.kind,
          'app.harness': box.harness,
        },
      }),
    )
    const done =
      route.kind === 'model'
        ? this.model(box, name, route, rest, req, res, span)
        : this.git(box, route, rest, req, res)
    done
      .catch((cause: Error) => {
        span.about({ 'app.egress.failed': true })
        // A request that failed after its answer began cannot be answered again;
        // one that had not is answered with what went wrong, never silence.
        if (!res.headersSent) plain(res, 502, `tade egress: ${cause.message}`)
        else res.destroy(cause)
      })
      .finally(() => {
        span.about({ 'http.response.status_code': res.statusCode })
        span.end()
      })
  }

  private async model(
    box: BoxEgress,
    name: string,
    route: ModelRoute,
    rest: string,
    req: IncomingMessage,
    res: ServerResponse,
    span?: { about(attributes: Record<string, string | number | boolean>): void },
  ): Promise<void> {
    const body = await readBody(req, BODY_MOST)
    if (body === null) {
      this.refuse(box, 'too large', `${req.method} /${name}`)
      shaped(
        res,
        route.errors,
        413,
        `tade egress: a request over ${BODY_MOST} bytes is not forwarded`,
      )
      return
    }
    // What was written before this call: the budget folds it, and a cache
    // miss is read against it once the call is answered.
    const before = await this.opts.events()
    const budget = budgetFor(
      before,
      { task: box.task, person: box.person },
      this.now(),
      box.taskUsd === undefined ? this.limitsNow() : { ...this.limitsNow(), taskUsd: box.taskUsd },
      this.opts.elsewhere?.() ?? null,
    )
    if (!budget.ok) {
      this.boundedRecord(box, `budget ${budget.level}`, refusedLine(box.task, box.person, budget))
      res.writeHead(400, { 'content-type': 'application/json', 'x-tade-refused': 'budget' })
      res.end(refusalBody(route.errors, budget.message))
      return
    }
    // Gone on too long (design §12.6): refused the way a spent budget is, so
    // the harness stops on it and its agent reads what to do.
    const caps = this.opts.giveUp ?? GIVE_UP
    const over = giveUpOf(callsSoFar(before, box.task, this.now()), {
      calls: box.calls ?? caps.calls,
      minutes: box.capMinutes ?? caps.minutes.change,
    })
    if (over) {
      this.boundedRecord(box, `give up ${over.cap}`, {
        type: 'egress_refused',
        task: box.task,
        actor: `agent:${box.task}`,
        for: box.person,
        detail: { why: 'give up', cap: over.cap, reached: over.reached, limit: over.limit },
      })
      res.writeHead(400, { 'content-type': 'application/json', 'x-tade-refused': 'give-up' })
      res.end(refusalBody(route.errors, giveUpSays(over)))
      return
    }
    const plan = typeof route.credential !== 'string'
    let attached: Attached | undefined
    if (typeof route.credential === 'string') {
      const key = keyFor(route.credential, box.person, this.opts.secret)
      attached = key ? { token: key } : undefined
    } else {
      try {
        attached = await this.opts.subscription?.(route.credential.subscription, box.person)
      } catch (cause) {
        // A credential that could not be made current — a refresh refused, a
        // file that is not one — is said to the harness, never forwarded stale.
        const vendor = route.credential.subscription
        this.wanted(
          box,
          'subscription unusable',
          name,
          route,
          res,
          unusableSubscription(name, vendor, (cause as Error).message),
        )
        return
      }
    }
    if (!attached) {
      const wanting =
        typeof route.credential === 'string'
          ? noKey(name)
          : noSubscription(name, route.credential.subscription, box.person)
      this.wanted(box, 'no credential', name, route, res, wanting)
      return
    }
    const headers = forwarded(req.headers, route.strip)
    headers[route.attach.header] = route.attach.format.replace('%s', attached.token)
    for (const [header, value] of Object.entries(attached.headers ?? {}))
      headers[header.toLowerCase()] = value
    headers['content-length'] = String(body.length)
    if (route.session) headers[route.session.header] = box.task.slice(0, route.session.most)
    const asked = modelAsked(body)
    const up = new URL(route.upstream + rest)
    const started = this.now()
    const sent = createHash('sha256').update(body).digest('hex')
    // The stable prefix's hash (design §12.5): on the span, so an alert can
    // see it change mid-task, and on the usage row, which `cacheFrom` folds.
    const prefix = prefixOf(usageShapeFor(route, up.pathname), body)
    if (prefix) span?.about({ 'app.prefix.hash': prefix })
    await new Promise<void>((resolve, reject) => {
      const out = (up.protocol === 'https:' ? https : http).request(
        up,
        { method: req.method, headers },
        (upRes) => {
          // A 401 is the credential attached refused by its provider — a key
          // revoked or wrong, a subscription's sign-in gone — and every call
          // after it will be too: written as a credential wanted, so its task
          // reads blocked, while the harness reads the provider's own answer.
          // Anything else means the credential was taken, which mends a want.
          if (upRes.statusCode === 401) {
            this.wantedLine(
              box,
              plan ? 'subscription unusable' : 'no credential',
              name,
              typeof route.credential === 'string'
                ? refusedKey(name, route.provider)
                : refusedSubscription(name, route.credential.subscription),
            )
          } else {
            this.mended(box, name)
          }
          res.writeHead(upRes.statusCode ?? 502, withoutHop(upRes.headers))
          const reader = usageReader(
            usageShapeFor(route, up.pathname),
            String(upRes.headers['content-type'] ?? ''),
          )
          upRes.on('data', (chunk: Buffer) => {
            reader.push(chunk)
            res.write(chunk)
          })
          upRes.on('error', reject)
          upRes.on('end', () => {
            res.end()
            let used: ReturnType<typeof reader.done>
            let unread = ''
            try {
              used = reader.done(decoderFor(upRes.headers['content-encoding']))
            } catch (cause) {
              used = null
              unread = `: ${(cause as Error).message}`
            }
            const status = upRes.statusCode ?? 0
            if (!used && status >= 200 && status < 300) {
              // A call that worked and said nothing readable about what it used is
              // a call the budget cannot see, and that is said.
              this.boundedRecord(box, 'usage unread', {
                type: 'warning',
                task: box.task,
                actor: `agent:${box.task}`,
                for: box.person,
                detail: {
                  message: `tade egress: a call on the ${name} route answered without a usage Tade could read${unread}, so the budget does not count it`,
                  route: name,
                },
              })
            }
            if (used) {
              const cached =
                String(upRes.headers['x-openrouter-cache'] ?? '').toUpperCase() === 'HIT'
              const line: EventInput = {
                type: 'usage',
                task: box.task,
                actor: `agent:${box.task}`,
                for: box.person,
                detail: {
                  ...modelDetail(used.model ?? asked),
                  provider: route.provider,
                  harness: box.harness,
                  route: name,
                  status: upRes.statusCode,
                  input: used.input,
                  output: used.output,
                  cacheRead: used.cacheRead,
                  cacheWrite: used.cacheWrite,
                  tokens: used.input + used.output + used.cacheRead + used.cacheWrite,
                  // What the provider says it charged (OpenRouter's `usage.cost`) is
                  // the call's price wherever it says one: it is the bill, and a
                  // list price beside it is a guess at the same thing — OpenRouter
                  // sells Mistral 5 Flash for less than Mistral does. Otherwise it is
                  // priced from tokens, by `spendFrom`, at list: the proxy writes no
                  // money of its own. A plan's call is never money, whatever it said.
                  ...(used.providerUsd === null || plan
                    ? { priced: 'none' }
                    : { usd: used.providerUsd, priced: 'exact' }),
                  plan,
                  ...(used.providerUsd === null ? {} : { providerUsd: used.providerUsd }),
                  ...(cached && usedNothing(used) ? { responseCached: true } : {}),
                  ms: this.now() - started,
                  requestSha256: sent,
                  ...(prefix ? { prefix } : {}),
                },
              }
              this.opts.record(line)
              if (prefix) this.missed(box, name, before, line)
            }
            resolve()
          })
        },
      )
      out.on('error', reject)
      out.end(body)
    })
  }

  /**
   * Says a call that read nothing from the cache behind an identical prefix a
   * moment before (`cacheMissOf`): the cache should have held, and a task
   * that pays for its whole prompt every turn costs several times what it
   * should. Read against the rows the budget already read, after the call is
   * answered and never in its way.
   */
  private missed(
    box: BoxEgress,
    name: string,
    before: readonly TadeEvent[],
    line: EventInput,
  ): void {
    const call = cacheCallOf({
      seq: 0,
      ts: new Date(this.now()).toISOString(),
      urgency: 'routine',
      lane: null,
      run: null,
      ...line,
    } as TadeEvent)
    if (!call) return
    const earlier: CacheCall[] = []
    for (const event of before) {
      if (event.type !== 'usage' || event.task !== box.task) continue
      const one = cacheCallOf(event)
      if (one) earlier.push(one)
    }
    const behind = cacheMissOf(earlier, call)
    if (!behind) return
    const seconds = Math.max(0, Math.round((call.at - behind.at) / 1000))
    this.boundedRecord(box, 'cache missed', {
      type: 'warning',
      task: box.task,
      actor: `agent:${box.task}`,
      for: box.person,
      detail: {
        message: `tade egress: a call on the ${name} route read nothing from the cache, though a call with the same model, instructions and tools went ${seconds}s before it, so the whole prompt was paid for again`,
        route: name,
        prefix: call.prefix,
      },
    })
  }

  /** A line written at most once a minute per box and kind, like a refusal. */
  private boundedRecord(box: BoxEgress, kind: string, line: EventInput): void {
    const key = `${box.task}\0${kind}`
    const now = this.now()
    const last = this.said.get(key)
    if (last && now - last.at < REFUSED_EVERY_MS) {
      last.more += 1
      last.line = line
      return
    }
    if (last && last.more > 0) this.opts.record(withTimes(last.line, last.more))
    this.said.set(key, { at: now, more: 0, line })
    this.opts.record(line)
  }

  private async git(
    box: BoxEgress,
    route: GitRoute,
    rest: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const up = new URL(route.upstream + rest)
    if (/\/info\/lfs(\/|$)/.test(up.pathname)) {
      this.refuse(box, 'lfs', `${req.method} ${up.pathname}`)
      plain(res, 403, 'tade egress: Git LFS is not carried')
      return
    }
    const headers = forwarded(req.headers, route.strip)
    const token = this.opts.secret(route.credential)
    if (token)
      headers.authorization = `Basic ${Buffer.from(`${route.user}:${token}`).toString('base64')}`
    const pushing = req.method === 'POST' && up.pathname.endsWith('/git-receive-pack')
    let prefix: Uint8Array = new Uint8Array(0)
    if (pushing) {
      // git never compresses a push; anything that does is not git, and cannot be read.
      if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') {
        this.refuse(box, 'compressed push', up.pathname)
        plain(res, 415, 'tade egress: a compressed push cannot be read, so it is refused')
        return
      }
      const read = await readCommands(req)
      if (read.kind === 'bad') {
        this.refuse(box, 'unreadable push', `${up.pathname}: ${read.why}`)
        plain(res, 400, `tade egress: this push could not be read: ${read.why}`)
        return
      }
      const verdicts = judgePush(box.task, read.push.commands, box.branch)
      const refused = verdicts.filter((v) => v.why !== null)
      if (refused.length > 0) {
        this.refuse(box, 'push', refused.map((v) => `${v.ref}: ${v.why}`).join('; '))
        req.resume() // the pack is dropped; nothing of it reaches the forge
        res.writeHead(200, {
          'content-type': 'application/x-git-receive-pack-result',
          'cache-control': 'no-cache',
        })
        res.end(refusedReport(read.push.capabilities, verdicts))
        return
      }
      prefix = read.push.raw
    }
    await new Promise<void>((resolve, reject) => {
      const out = (up.protocol === 'https:' ? https : http).request(
        up,
        { method: req.method, headers },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 502, withoutHop(upRes.headers))
          upRes.pipe(res)
          upRes.on('end', resolve)
          upRes.on('error', reject)
        },
      )
      out.on('error', reject)
      if (prefix.length) out.write(prefix)
      req.pipe(out)
    })
  }

  // ── tunnels ─────────────────────────────────────────────────────────────

  private async tunnel(
    box: BoxEgress,
    req: IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): Promise<boolean> {
    // Whether it opened: true once its bytes are piped, false where it was refused.
    const target = req.url ?? ''
    const [host, port] = splitHostPort(target)
    socket.on('error', () => socket.destroy())
    const no = (why: string) => {
      this.refuse(box, why, `CONNECT ${target}`)
      socket.end(`HTTP/1.1 403 Forbidden\r\nX-Tade-Refused: ${why}\r\nContent-Length: 0\r\n\r\n`)
    }
    if (!host || !port || !box.allow.includes(`${host.toLowerCase()}:${port}`)) {
      no('not on the allow-list')
      return false
    }
    let addresses: { address: string; family: number }[]
    try {
      addresses = await (this.opts.lookup ?? ((name) => dnsLookup(name, { all: true })))(host)
    } catch (cause) {
      no(`does not resolve (${(cause as NodeJS.ErrnoException).code ?? (cause as Error).message})`)
      return false
    }
    // Every address must be public, and the one dialled is one checked — never
    // a second lookup, which is how a rebinding name gets in.
    const reachable = this.opts.reachable ?? isPublic
    const bad = addresses.find((a) => !reachable(a.address))
    if (bad) {
      no(`resolves to ${bad.address}, which is not public`)
      return false
    }
    // Established first, so the client sends its hello; nothing is dialled
    // until the hello names the host the tunnel was opened for.
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    const hello = await readFirst(socket, head, 10_000)
    // A client that hung up before a byte of its hello was not refused: it left.
    if (hello.length === 0 && (socket.readableEnded || socket.destroyed)) {
      socket.destroy()
      return false
    }
    const verdict = helloAllowed(host, readHello(hello))
    if (!verdict.ok) {
      this.refuse(box, 'server name', `CONNECT ${target}: ${verdict.why}`)
      socket.destroy()
      return false
    }
    let upstream: Socket
    try {
      upstream = (await happyEyeballs(interleave(addresses), port, { connect: this.opts.connect }))
        .socket
    } catch (cause) {
      this.refuse(box, 'unreachable', `CONNECT ${target}: ${(cause as Error).message}`)
      socket.destroy()
      return false
    }
    upstream.write(hello)
    upstream.pipe(socket)
    socket.pipe(upstream)
    socket.resume()
    upstream.on('error', () => socket.destroy())
    socket.on('close', () => upstream.destroy())
    return true
  }
}

function withTimes(line: EventInput, more: number): EventInput {
  return { ...line, detail: { ...(line.detail ?? {}), times: more } } as EventInput
}

function safeHost(url: string): string {
  return URL.canParse(url) ? new URL(url).host : url.slice(0, 80)
}

/** The model a request body asks for, where it is JSON that says one. */
function modelAsked(body: Buffer): unknown {
  try {
    return (JSON.parse(body.toString('utf8')) as { model?: unknown } | null)?.model ?? null
  } catch (cause) {
    // Not JSON is the upstream's to refuse; there is then no model asked for.
    if (!(cause instanceof SyntaxError)) throw cause
    return null
  }
}

function splitHostPort(target: string): [string, number] {
  const i = target.lastIndexOf(':')
  if (i <= 0) return ['', 0]
  const port = Number(target.slice(i + 1))
  return [
    target.slice(0, i).replace(/^\[|\]$/g, ''),
    Number.isInteger(port) && port > 0 && port < 65536 ? port : 0,
  ]
}

function forwarded(
  incoming: IncomingHttpHeaders,
  strip: readonly string[],
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined || HOP.has(k) || strip.includes(k)) continue
    out[k] = v
  }
  return out
}

function withoutHop(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(headers)) if (v !== undefined && !HOP.has(k)) out[k] = v
  return out
}

function plain(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'x-tade-refused': message.slice(0, 120),
  })
  res.end(`${message}\n`)
}

function shaped(
  res: ServerResponse,
  shape: 'anthropic' | 'openai',
  status: number,
  message: string,
): void {
  const type = status === 400 || status === 413 ? 'invalid_request_error' : 'api_error'
  const body =
    shape === 'anthropic'
      ? JSON.stringify({ type: 'error', error: { type, message } })
      : JSON.stringify({ error: { message, type, param: null, code: null } })
  res.writeHead(status, {
    'content-type': 'application/json',
    'x-tade-refused': message.slice(0, 120),
  })
  res.end(body)
}

/** The whole body, or null past `most` bytes. */
function readBody(req: IncomingMessage, most: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > most) {
        req.destroy()
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** The command list of a push, read up to its flush and no further. */
function readCommands(req: IncomingMessage): Promise<Exclude<PushParse, { kind: 'more' }>> {
  return new Promise((resolve, reject) => {
    let buf: Buffer = Buffer.alloc(0)
    const stop = () => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.pause()
    }
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      const read = readPush(buf)
      if (read.kind === 'more') return
      stop()
      resolve(read)
    }
    const onEnd = () => {
      stop()
      resolve({ kind: 'bad', why: 'the push ended before its command list did' })
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', reject)
  })
}

/**
 * The first bytes a tunnel's client sends, up to one whole ClientHello, or
 * what came by the deadline or before it hung up. An http server's sockets
 * are half-open, so a client's hang-up is `end`, not `close`: waiting for
 * `close` alone held every tunnel left without a hello — and the server's
 * `close` with it — for the whole deadline.
 */
function readFirst(socket: Socket, head: Buffer, ms: number): Promise<Buffer> {
  return new Promise((resolve) => {
    let buf = Buffer.from(head)
    const done = () => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('end', done)
      socket.off('close', done)
      socket.pause()
      resolve(buf)
    }
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      if (readHello(buf).kind !== 'more' || buf.length >= HELLO_MOST) done()
    }
    const timer = setTimeout(done, ms)
    if (readHello(buf).kind !== 'more') {
      done()
      return
    }
    socket.on('data', onData)
    socket.on('end', done)
    socket.on('close', done)
  })
}

/** How a response's bytes are undone before its usage is read: the bytes the box gets are never touched. */
function decoderFor(encoding: string | string[] | undefined): (bytes: Buffer) => Buffer {
  const said = String(encoding ?? '')
    .toLowerCase()
    .trim()
  if (said === 'gzip' || said === 'x-gzip') return gunzipSync
  if (said === 'br') return brotliDecompressSync
  if (said === 'deflate') return inflateSync
  if (said === 'zstd') return zstdDecompressSync
  return (bytes) => bytes
}
