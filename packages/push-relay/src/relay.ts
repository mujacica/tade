import {
  ACTIVITY_PASS_MS,
  ASSERTION_HEADER,
  CancelAsk,
  CHALLENGE_MS,
  PASS_FOR,
  PASS_MS,
  PassAsk,
  type PassKind,
  PhoneAsk,
  REFUSALS,
  RELAY_BODY_MOST,
  RELAY_PATHS,
  RENEW_AFTER_MS,
  type RefusalCode,
  type RelayNo,
  SEND_WINDOW_MS,
  SendAsk,
  SIGNATURE_HEADER,
  toSign,
} from '@tade/protocol/push-relay'
import { askApple, pushOf } from './apple.ts'
import { APPLE_ROOT, asserted, attested } from './attest.ts'
import { packed, sha256, unpacked, utf8 } from './bytes.ts'
import type { GateAsk, GateSaid, Settings } from './gate.ts'
import { type Locks, locksFrom } from './locks.ts'

// One request in, one answer out. Everything that can be checked from the
// request alone is checked first, so what nobody signed never reaches the gate
// and costs nothing but itself.
//
// **Nothing here logs.** A failure is answered with what kind of thing it was
// and never with what was being read.

export interface Env extends Settings {
  GATE: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(request: Request): Promise<Response> }
  }
}

/** What a test replaces: Apple, the clock, and whose signature makes a proof Apple's. */
export interface Seams {
  apple?: typeof fetch
  now?: () => number
  root?: string
  waitMs?: number
}

interface Pass {
  tade: string
  pairing: string
  kind: PassKind
  token: string
  sandbox: boolean
  until: number
}
interface Ticket {
  key: string
  test: boolean
  until: number
}

type More = Pick<RelayNo, 'again' | 'now' | 'reason'>

/** A no on its way out. Thrown, so every check reads as one line. */
class Refused extends Error {
  readonly code: RefusalCode
  readonly more: More
  constructor(code: RefusalCode, more: More = {}) {
    super(code)
    this.code = code
    this.more = more
  }
}

/** How long a `later` waits where nothing knows better, in seconds. */
const AGAIN: Partial<Record<RefusalCode, number>> = { off: 3_600, unready: 3_600, trouble: 60 }

/** The most refusals one running copy of the Worker remembers. */
const HUSHED_MOST = 1_000

export function makeRelay(seams: Seams = {}): (request: Request, env: Env) => Promise<Response> {
  const now = seams.now ?? Date.now
  const apple = seams.apple ?? ((...ask: Parameters<typeof fetch>) => fetch(...ask))
  const root = seams.root ?? APPLE_ROOT
  let made: { from: string; locks: Locks } | null = null
  /**
   * A no that stands for a while, remembered here so that whoever keeps asking
   * is answered without the gate being asked, and billed, again.
   */
  const hushed = new Map<string, { code: RefusalCode; until: number }>()

  const gate = async (env: Env, ask: GateAsk): Promise<Extract<GateSaid, { ok: true }>> => {
    const names: Partial<Record<RefusalCode, string>> =
      ask.what === 'send' || ask.what === 'pass'
        ? { day: 'day', ceiling: `p${ask.pairing}`, blocked: `t${ask.tade}` }
        : ask.what === 'try'
          ? { soon: 'try' }
          : {}
    for (const name of Object.values(names)) {
      const held = hushed.get(name)
      if (held === undefined) continue
      if (held.until > now())
        throw new Refused(held.code, againFor(held.code, (held.until - now()) / 1000))
      hushed.delete(name)
    }
    const said = await asked(env, ask)
    if (said.ok) return said
    const name = names[said.code]
    if (name !== undefined) {
      if (hushed.size >= HUSHED_MOST) hushed.clear()
      hushed.set(name, { code: said.code, until: now() + (said.again ?? 60) * 1000 })
    }
    const { code, again, reason } = said
    throw new Refused(code, {
      ...againFor(code, again),
      ...(reason === undefined ? {} : { reason }),
    })
  }

  const ready = (env: Env): { locks: Locks; app: string } => {
    if (env.RELAY_OFF) throw new Refused('off')
    if (!env.PASS_KEY || !env.APNS_KEY || !env.APNS_KEY_ID) throw new Refused('unready')
    if (made?.from !== env.PASS_KEY) made = { from: env.PASS_KEY, locks: locksFrom(env.PASS_KEY) }
    return { locks: made.locks, app: `${env.APPLE_TEAM}.${env.APP_ID}` }
  }

  const inTime = async (locks: Locks, challenge: string): Promise<void> => {
    const open = await locks.open<{ until: number }>('tc1', challenge)
    if (open === null || open.until < now()) throw new Refused('challenge')
  }

  const challenge = async (locks: Locks): Promise<object> => {
    const until = now() + CHALLENGE_MS
    return { challenge: await locks.lock('tc1', { until }), until }
  }

  /** Asks both of Apple's systems about an address no phone has. */
  const tried = async (env: Env): Promise<object> => {
    const { bearer = '', test = '' } = await gate(env, { what: 'try' })
    // Apple can only say `BadDeviceToken` once it has read the request.
    const token = '0'.repeat(64)
    const push = pushOf({ kind: 'background', badge: 0 }, env.APP_ID, now())
    const ask = async (sandbox: boolean): Promise<string> => {
      const by = sandbox ? test : bearer
      const said = await askApple(apple, { token, sandbox }, by, push, seams.waitMs)
      return said?.reason ?? said?.code ?? 'sent'
    }
    const [live, tests] = await Promise.all([ask(false), ask(true)])
    const works = live === 'BadDeviceToken' && tests === 'BadDeviceToken'
    return {
      works,
      apple: { live, test: tests },
      why: works
        ? 'The relay reaches Apple, and Apple accepts its key.'
        : 'Something is wrong between the relay and Apple: README.md says what each word means.',
    }
  }

  const phone = async (locks: Locks, app: string, body: string): Promise<object> => {
    const ask = read(PhoneAsk, body)
    await inTime(locks, ask.challenge)
    let proof: Awaited<ReturnType<typeof attested>>
    try {
      proof = await attested({
        attestation: unpacked(ask.attestation),
        keyId: unpacked(ask.keyId),
        clientDataHash: await sha256(utf8(ask.challenge)),
        app,
        root,
        now: now(),
      })
    } catch (error) {
      throw new Refused('app', { reason: reasonOf(error) })
    }
    const until = now() + PASS_MS
    const ticket: Ticket = { key: packed(proof.key), test: proof.test, until }
    return { ticket: await locks.lock('tt1', ticket), until }
  }

  const pass = async (
    env: Env,
    locks: Locks,
    app: string,
    body: string,
    assertion: string,
  ): Promise<object> => {
    const ask = read(PassAsk, body)
    await inTime(locks, ask.challenge)
    const ticket = await locks.open<Ticket>('tt1', ask.ticket)
    if (ticket === null || ticket.until < now()) throw new Refused('ticket')
    if (!(await signedByPhone(assertion, body, ticket, app))) throw new Refused('phone')
    if (ticket.test && !ask.sandbox) throw new Refused('test')
    await gate(env, { what: 'pass', pairing: await pairingOf(ask), tade: await hashed(ask.tade) })
    const { tade, pairing, kind, token, sandbox } = ask
    const until = now() + (kind === 'activity' ? ACTIVITY_PASS_MS : PASS_MS)
    const held: Pass = { tade, pairing, kind, token, sandbox, until }
    return {
      pass: await locks.lock('tp1', held),
      until,
      // An activity is over before its pass is: there is nothing to renew.
      renew: kind === 'activity' ? until : now() + RENEW_AFTER_MS,
    }
  }

  const cancel = async (env: Env, locks: Locks, body: string): Promise<object> => {
    const held = await locks.open<Pass>('tp1', read(CancelAsk, body).pass)
    if (held === null) throw new Refused('pass')
    // One that ran out still ends the others of its pairing.
    await gate(env, { what: 'cancel', pairing: await pairingOf(held) })
    return {}
  }

  const send = async (env: Env, locks: Locks, body: string, signature: string): Promise<object> => {
    const ask = read(SendAsk, body)
    const held = await locks.open<Pass>('tp1', ask.pass)
    if (held === null) throw new Refused('pass')
    if (!(await signedByTade(signature, body, held.tade))) throw new Refused('signature')
    if (held.until < now()) throw new Refused('expired')
    if (Math.abs(now() - ask.at) > SEND_WINDOW_MS) throw new Refused('clock', { now: now() })
    if (PASS_FOR[ask.push.kind] !== held.kind) throw new Refused('kind')
    const { bearer = '' } = await gate(env, {
      what: 'send',
      pairing: await pairingOf(held),
      tade: await hashed(held.tade),
      id: ask.id,
      at: ask.at,
      kind: ask.push.kind,
      sandbox: held.sandbox,
    })
    const push = pushOf(ask.push, env.APP_ID, now())
    const said = await askApple(apple, held, bearer, push, seams.waitMs)
    if (said === null) return {}
    const { code, ...more } = said
    throw new Refused(code, more)
  }

  const handle = async (request: Request, env: Env): Promise<object> => {
    const { pathname } = new URL(request.url)
    const path = Object.values(RELAY_PATHS).find((one) => one === pathname)
    const reads = path === RELAY_PATHS.challenge || path === RELAY_PATHS.try
    if (path === undefined || request.method !== (reads ? 'GET' : 'POST')) throw new Refused('path')
    const { locks, app } = ready(env)
    if (path === RELAY_PATHS.challenge) return challenge(locks)
    if (path === RELAY_PATHS.try) return tried(env)
    const body = await bodyOf(request)
    const header = (name: string): string => request.headers.get(name) ?? ''
    if (path === RELAY_PATHS.phone) return phone(locks, app, body)
    if (path === RELAY_PATHS.pass) return pass(env, locks, app, body, header(ASSERTION_HEADER))
    if (path === RELAY_PATHS.cancel) return cancel(env, locks, body)
    return send(env, locks, body, header(SIGNATURE_HEADER))
  }

  return async (request, env) => {
    try {
      return Response.json({ ok: true, ...(await handle(request, env)) }, { headers: HEADERS })
    } catch (error) {
      const no =
        error instanceof Refused ? error : new Refused('trouble', { reason: reasonOf(error) })
      const [status, kind, why] = REFUSALS[no.code]
      const again = AGAIN[no.code]
      const said: RelayNo = {
        ok: false,
        code: no.code,
        kind,
        why,
        ...(again === undefined ? {} : { again }),
        ...no.more,
      }
      return Response.json(said, { status, headers: HEADERS })
    }
  }
}

const HEADERS = { 'cache-control': 'no-store' }

const againFor = (code: RefusalCode, seconds: number | undefined): More =>
  REFUSALS[code][1] === 'later' ? { again: Math.ceil(seconds ?? 60) } : {}

/** The gate's answer, or `trouble`: a free plan's day used up is an error here, in Cloudflare's words. */
async function asked(env: Env, ask: GateAsk): Promise<GateSaid> {
  try {
    const stub = env.GATE.get(env.GATE.idFromName('gate'))
    const request = new Request('https://gate/', { method: 'POST', body: JSON.stringify(ask) })
    return (await (await stub.fetch(request)).json()) as GateSaid
  } catch (error) {
    const reason = `the gate: ${error instanceof Error ? error.name : 'unknown'}`
    return { ok: false, code: 'trouble', again: 300, reason }
  }
}

/** One of this package's own short sentences, or the name of whatever else was thrown. */
const reasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown'
  return error.constructor === Error ? error.message.slice(0, 60) : error.name
}

/** The body's text, never more of it than is allowed, whatever its length says. */
async function bodyOf(request: Request): Promise<string> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > RELAY_BODY_MOST) throw new Refused('size')
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > RELAY_BODY_MOST) throw new Refused('size')
    text += decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}

interface Shape<T> {
  safeParse(what: unknown): { success: true; data: T } | { success: false }
}

function read<T>(shape: Shape<T>, body: string): T {
  let what: unknown
  try {
    what = JSON.parse(body)
  } catch (error) {
    throw new Refused('shape', { reason: reasonOf(error) })
  }
  const got = shape.safeParse(what)
  if (!got.success) throw new Refused('shape')
  return got.data
}

async function signedByPhone(
  assertion: string,
  body: string,
  ticket: Ticket,
  app: string,
): Promise<boolean> {
  try {
    return await asserted({
      assertion: unpacked(assertion),
      key: unpacked(ticket.key),
      clientDataHash: await sha256(utf8(toSign('pass', body))),
      app,
    })
  } catch (error) {
    throw new Refused('phone', { reason: reasonOf(error) })
  }
}

async function signedByTade(signature: string, body: string, tade: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{86}$/.test(signature)) return false
  const kind = { name: 'Ed25519' }
  const key = await crypto.subtle.importKey('spki', unpacked(tade), kind, false, ['verify'])
  return crypto.subtle.verify(kind, key, unpacked(signature), utf8(toSign('send', body)))
}

const hashed = async (text: string): Promise<string> => packed(await sha256(utf8(text)))

/** A pairing as the gate knows it: with its Tade, so one number used for two is still two. */
const pairingOf = (one: { tade: string; pairing: string }): Promise<string> =>
  hashed(`${one.tade}\n${one.pairing}`)
