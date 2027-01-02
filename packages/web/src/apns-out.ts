import { createPrivateKey, type KeyObject, sign } from 'node:crypto'
import {
  type ClientHttp2Session,
  type ClientHttp2Stream,
  connect as h2connect,
  type IncomingHttpHeaders,
} from 'node:http2'
import { threadKind } from '@tade/core/pure'
import { addressAllowed, type Resolved } from './endpoint.ts'
import {
  cut,
  ITEM_SAYS_MOST,
  type LiveItem,
  type LivePushWithBadge,
  liveHeadersFor,
  livePayloadOf,
} from './live-out.ts'
import { NOTICE_TAG, type Notice, type NoticeStatusKind, noticeStatus } from './noticed.ts'
import {
  type DeviceTo,
  PUSH_TIMEOUT_MS,
  PUSH_TTL_S,
  type PushAnswer,
  type Pusher,
  pinned,
  resolver,
} from './push-out.ts'

// Sending one notification to an iPhone or iPad through Apple (APNs), the way
// `push-out.ts` sends one to a browser: Tade's own socket, a pinned address,
// a deadline, and four answers rather than a status code.
//
// **The same port as Web Push** (`Pusher`, over a device token rather than a
// browser's endpoint), so the window decides what a phone is told once and an
// FCM sender is a second entry in `DEVICE_PUSHERS` rather than a second beat.
//
// ## No dependency this time, and why that is not the trade `push-out.ts` refused
//
// Web Push is two specifications of cryptography; APNs is one JWT. The token
// is an ES256 signature over `{"alg":"ES256","kid":…}.{"iss":…,"iat":…}`,
// which `node:crypto` signs in one call (`dsaEncoding: 'ieee-p1363'` is the
// JOSE encoding), and the transport is `node:http2`. There is nothing here a
// library would make less likely to be wrong, and a library that opened its
// own connection would resolve Apple's name itself — the second lookup this
// file exists to not make.
//
// ## Why the address is checked when the host is Apple's
//
// Unlike a browser's endpoint, nobody else chose `api.push.apple.com`. It is
// pinned anyway, because the resolver is not Tade's either: a hosts file, a
// captive portal or a poisoned cache answering `127.0.0.1` would hand a
// bearer token for the developer's whole team to whatever listens on this
// laptop. `addressAllowed` refuses that, the connection goes to the address
// that was checked, and TLS is still verified against the name.
//
// ## The provider token
//
// Apple refuses a token older than an hour and one minted more often than
// every twenty minutes (`TooManyProviderTokenUpdates`), so one token is kept
// per sender and minted again after `APNS_TOKEN_REFRESH_MS`. An
// `ExpiredProviderToken` answer mints a fresh one and tries again — once, and
// only for a token past `APNS_TOKEN_FLOOR_MS`, so a clock that is wrong is a
// refusal rather than a token per send.
//
// ## Retries, and what bounds them
//
// A `429` or a `5xx` is Apple busy, not the token gone: tried again after
// `APNS_BACKOFF_MS`, doubling, up to `APNS_TRIES` attempts — and **all of it
// inside the one deadline** (`PUSH_TIMEOUT_MS`), so a send never outlives the
// beat that started it by more than Web Push's does. What is still `later`
// after that is the window's (`TRIES` in `web-push.ts`), paced by what happens.

/** Apple's production host, and the sandbox a development build's token belongs to. */
export const APNS_HOST = 'api.push.apple.com'
export const APNS_SANDBOX_HOST = 'api.sandbox.push.apple.com'

/** Mint a provider token again once it is this old: under Apple's hour, past its twenty minutes. */
export const APNS_TOKEN_REFRESH_MS = 50 * 60_000
/** Never mint again sooner than this, whatever Apple answers (`TooManyProviderTokenUpdates`). */
export const APNS_TOKEN_FLOOR_MS = 20 * 60_000
/** How many attempts one send gets at a busy APNs, all inside `PUSH_TIMEOUT_MS`. */
export const APNS_TRIES = 3
/** The first wait before trying again; each one after doubles it. */
export const APNS_BACKOFF_MS = 500
/** The most a payload may be (Apple's limit for an alert). */
export const APNS_PAYLOAD_BYTES = 4_096

/** How much of an answer's body is read: its `{"reason":…}`, and no more. */
const ANSWER_BOUND = 4_096

/** The team's signing key, as `apnsKeyFrom` checked it. */
export interface ApnsKey {
  /** The key's id in the developer account: ten characters. */
  keyId: string
  /** The team's id: ten characters. */
  teamId: string
  /** The app's bundle id: what `apns-topic` names. */
  topic: string
  /** The `.p8`'s private key. Never printed, never in an error. */
  key: KeyObject
}

/**
 * A key out of what the config holds, or a throw with a sentence that says
 * which part is wrong — and never anything of the key itself.
 *
 * The `.p8` is accepted with or without its `BEGIN`/`END` lines and with any
 * whitespace, because Settings is one line and a pasted PEM loses its line
 * breaks: what is read is the base64 between, as PKCS #8.
 */
export function apnsKeyFrom(opts: {
  keyId: string
  teamId: string
  topic: string
  p8: string
}): ApnsKey {
  const keyId = opts.keyId.trim()
  const teamId = opts.teamId.trim()
  const topic = opts.topic.trim()
  if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new Error('an APNs key id is ten letters and digits')
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('an APNs team id is ten letters and digits')
  // A bundle id: reverse-DNS words. Nothing that could end a header line.
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(topic) || topic.length > 155) {
    throw new Error('an APNs topic is the app’s bundle id, like sh.tade.mobile')
  }
  const body = opts.p8.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '')
  let key: KeyObject
  try {
    key = createPrivateKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'pkcs8' })
  } catch {
    // Not the library's message: it can quote what it could not parse.
    throw new Error('the APNs key is not a .p8 private key')
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('the APNs key is not a P-256 key, which every .p8 from Apple is')
  }
  return { keyId, teamId, topic, key }
}

/** One provider token: an ES256 JWT, `iat` in seconds. Pure but for the signature. */
export function providerToken(key: ApnsKey, nowMs: number): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const signed = `${part({ alg: 'ES256', kid: key.keyId })}.${part({
    iss: key.teamId,
    iat: Math.floor(nowMs / 1000),
  })}`
  const signature = sign('sha256', Buffer.from(signed), { key: key.key, dsaEncoding: 'ieee-p1363' })
  return `${signed}.${signature.toString('base64url')}`
}

/**
 * What a status and Apple's `reason` mean, as the one table — `answerFor`'s
 * shape, so the window reads both senders the same way.
 *
 * - **410 is `gone`**: `Unregistered` or `ExpiredToken`, the app was removed
 *   or its token replaced. Written down and never sent to again.
 * - **429 and 5xx are `later`**, and are what the sender itself retries.
 * - **400 `BadDeviceToken` is `refused`, not `gone`**: Apple says it for a
 *   development token sent to production too, so forgetting on it would make
 *   one wrong setting forget every phone. The window stops after its `TRIES`,
 *   and the app registers again when it is next opened.
 * - **403 is `refused`**: the key, the team or the topic. Retrying cannot help.
 */
export function apnsAnswerFor(status: number, reason: string): PushAnswer {
  const said = reason === '' ? `${status}` : `${status} ${reason}`
  if (status === 200) return { kind: 'sent', status }
  if (status === 410) return { kind: 'gone', status, why: `APNs says that token is gone (${said})` }
  if (status === 429) return { kind: 'later', status, why: `APNs is rate limiting (${said})` }
  if (status >= 500) return { kind: 'later', status, why: `APNs answered ${said}` }
  if (status === 403) {
    return { kind: 'refused', status, why: `APNs would not accept the team’s key (${said})` }
  }
  return { kind: 'refused', status, why: `APNs answered ${said}` }
}

/**
 * A notice as a phone is sent it: the window's notice and, where `push_details`
 * named one piece of work that waits on the person, that work's Inbox item
 * (`LiveItem`) — its own words and its own answers, so the notification says
 * what the Inbox says and is answered as the Inbox answers it.
 */
export type ApnsNotice = Notice & { badge: number; item?: LiveItem }

/**
 * The bytes one notification is sent as: `aps` with the alert, and Tade's own
 * fields beside it.
 *
 * Nothing more than the `Notice` has, so `PUSH_SAYS_NOTHING` holds here as it
 * does in `payloadOf`: the title and body are the ones `noticeFor` wrote, the
 * category is an Inbox kind, and `rev`, `opens` and `thread` are there only
 * where the notice names one piece of work — which is `push_details` on.
 *
 * **With an item** — which is only ever beside `opens` or `about`, so only
 * under `push_details` — the alert is the item's: who asks and on which machine as
 * the title, its words as the body, a question's category, and beside them its
 * answers (`options`, `recommended`, `asked`), the machine's name and the
 * revision an answer is held to. Every one already cut to `LiveItem`'s bounds.
 */
export function apnsPayloadOf(notice: ApnsNotice): Record<string, unknown> {
  // Named work's item (`opens`), or the one Inbox item a notice is about
  // (`about`, a question nobody's task put): both only with `push_details` on.
  const item = notice.opens === undefined && notice.about === undefined ? undefined : notice.item
  const category = item?.kind ?? notice.category
  const aps: Record<string, unknown> = {
    alert:
      item === undefined
        ? { title: notice.title, body: notice.body }
        : alertOf(item, notice.category ?? 'unknown'),
    badge: notice.badge,
    sound: 'default',
    // Grouped on the phone as one thread, `NOTICE_TAG`'s decision.
    'thread-id': notice.tag,
    ...(category === undefined ? {} : { category }),
    // The service extension shapes it (Face ID actions, a question's own answers).
    ...(item === undefined ? {} : { 'mutable-content': 1 }),
  }
  const rev = item?.rev ?? notice.rev
  const tade: Record<string, unknown> = {
    ...(notice.opens === undefined ? {} : { opens: notice.opens }),
    ...(rev === undefined || rev === null ? {} : { rev }),
    ...(notice.thread === undefined || threadKind(notice.thread) === null
      ? {}
      : { thread: notice.thread }),
    ...(item === undefined
      ? {}
      : {
          key: item.key,
          machine: item.machine,
          ...(item.options.length === 0 ? {} : { options: item.options }),
          ...(item.recommended === null ? {} : { recommended: item.recommended }),
          ...(item.asked === null ? {} : { asked: item.asked }),
          // Said only where Tade knows: absent is the app's `unknown`, which offers Open alone.
          ...(item.changes === undefined ? {} : { optionsChangeSettings: item.changes }),
        }),
  }
  return Object.keys(tade).length === 0 ? { aps } : { aps, tade }
}

/**
 * The bytes of a background refresh: no alert, no sound, no badge and no
 * work's words. Apple says a background push must not trigger any of those
 * user interactions, and may delay or discard it. The app reads what waits on
 * its kept session when this arrives, so an answer on any surface clears its
 * widgets and activities even where no Live Activity was started. `read` names
 * the threads a reply's notification was about, now read elsewhere, for the
 * app to take it away: an empty list names none (`push_details` off) and is
 * every reply's.
 *
 * The count parameter remains in the call shape while the relay sender moves
 * to the separate badge push below; it is deliberately not put in `aps`.
 */
export function apnsBackgroundPayloadOf(
  _badge: number,
  read?: readonly string[],
): Record<string, unknown> {
  return {
    aps: { 'content-available': 1 },
    tade: { answered: true, ...(read === undefined ? {} : { read }) },
  }
}

/** A badge-only alert: iOS applies the number itself, including nought to clear it. */
export function apnsBadgePayloadOf(badge: number): Record<string, unknown> {
  return { aps: { badge } }
}

/** An item as a notification's alert: who and where, then its status and its own words. */
function alertOf(item: LiveItem, fallback: NoticeStatusKind): { title: string; body: string } {
  const where = `${item.from} · ${item.machine}`
  const title = item.kind === 'asked' ? `${item.from} asks · ${item.machine}` : where
  const lead = `[${noticeStatus(item.kind, item.key, fallback)}] `
  // The status is part of the same bound as the item's words, not an
  // addition after they were cut; cutting from the tail keeps the lead intact.
  const words = cut(item.says, ITEM_SAYS_MOST - lead.length)
  return { title, body: `${lead}${words}` }
}

/** What the APNs sender needs, and the seams a test replaces. */
export interface ApnsSending {
  key: ApnsKey
  /** How a name is resolved. `dns.lookup` with `all` by default. */
  resolve?: (host: string) => Promise<readonly Resolved[]>
  /**
   * How the HTTP/2 session is opened. `http2.connect` by default.
   *
   * A seam, and its test is a real HTTP/2 server on loopback standing in for
   * Apple: what is checked there is this file's own request — the JWT, the
   * headers, the body, the retries and the deadline — and here, that the
   * `lookup` handed over answers with the vetted address and `servername` is
   * the name.
   */
  connect?: (
    authority: string,
    options: { servername: string; lookup: ReturnType<typeof pinned> },
  ) => ClientHttp2Session
  /** The clock, for the token's `iat`, its refresh and `apns-expiration`. */
  now?: () => number
  /** How a backoff waits. A timer by default. */
  sleep?: (ms: number) => Promise<void>
  /** The whole send's deadline, retries included. `PUSH_TIMEOUT_MS` by default. */
  deadlineMs?: number
}

/** One attempt's outcome: an answer, or nothing heard in time. */
type Attempt = { status: number; reason: string } | { failed: string } | { timedOut: true }

/**
 * The APNs sender: notifications (`send`), badge-only alerts (`badge`),
 * background refreshes (`background`) and Live Activity pushes (`live`,
 * `live-out.ts`) over **one** provider token, because Apple refuses a key
 * minted more often than every twenty minutes, whichever kind of push it is.
 */
export interface ApnsSender extends Pusher<DeviceTo, ApnsNotice> {
  /** A refresh and the threads whose replies were read elsewhere; its count argument is legacy. */
  background(to: DeviceTo, badge: number, read?: readonly string[]): Promise<PushAnswer>
  /** Only the number, with no alert or sound; nought clears the icon. */
  badge(to: DeviceTo, badge: number): Promise<PushAnswer>
  live(to: DeviceTo, push: LivePushWithBadge): Promise<PushAnswer>
}

/**
 * The APNs sender: resolve and check Apple's address, mint or reuse the token,
 * and post — retrying a busy Apple inside the one deadline.
 */
export function apnsPusher(opts: ApnsSending): ApnsSender {
  const resolve = opts.resolve ?? resolver()
  const open = opts.connect ?? ((authority, options) => h2connect(authority, options))
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((go) => setTimeout(go, ms)))
  let token: { value: string; at: number } | null = null
  const tokenNow = (fresh: boolean): string => {
    const at = now()
    if (token === null || fresh || at - token.at >= APNS_TOKEN_REFRESH_MS) {
      token = { value: providerToken(opts.key, at), at }
    }
    return token.value
  }

  /** One push's bytes to one token, with the headers its kind needs. */
  const post = async (
    to: DeviceTo,
    payload: Record<string, unknown>,
    headersOf: (token: string, nowMs: number) => Record<string, string>,
  ): Promise<PushAnswer> => {
    if (!/^[0-9a-f]{64,200}$/.test(to.token) || to.token.length % 2 !== 0) {
      return { kind: 'refused', status: 0, why: 'that is not an APNs device token' }
    }
    const body = Buffer.from(JSON.stringify(payload))
    if (body.length > APNS_PAYLOAD_BYTES) {
      return { kind: 'refused', status: 413, why: 'the push is too large for APNs' }
    }
    const host = to.sandbox ? APNS_SANDBOX_HOST : APNS_HOST
    let addresses: readonly Resolved[]
    try {
      addresses = await resolve(host)
    } catch (error) {
      return {
        kind: 'later',
        status: 0,
        why: `could not look up ${host}: ${String(error).slice(0, 120)}`,
      }
    }
    const usable = addresses.filter((one) => addressAllowed(one.address))
    if (usable.length === 0 || usable.length !== addresses.length) {
      // Apple's name answering a private address is this machine's resolver
      // lying, and the token goes nowhere near it.
      return {
        kind: 'refused',
        status: 0,
        why: `${host} does not resolve to a public address here`,
      }
    }

    const within = opts.deadlineMs ?? PUSH_TIMEOUT_MS
    const late: PushAnswer = { kind: 'later', status: 0, why: `no answer in ${within / 1000}s` }
    const deadline = now() + within
    let session: ClientHttp2Session | null = null
    try {
      session = open(`https://${host}`, { servername: host, lookup: pinned(usable) })
      // A session that errors fails the attempt in flight; nothing is thrown.
      session.on('error', () => {})
      let refreshed = false
      let wait = APNS_BACKOFF_MS
      let last: PushAnswer = late
      for (let tries = 0; tries < APNS_TRIES; tries++) {
        const left = deadline - now()
        if (left <= 0) return late
        const got = await attempt(session, headersOf(tokenNow(false), now()), body, left)
        if ('timedOut' in got) return late
        if ('failed' in got)
          return { kind: 'later', status: 0, why: `could not reach APNs: ${got.failed}` }
        // **A token Apple calls expired is minted again, once**, and only
        // where the one held is old enough that minting is allowed: a
        // clock that is wrong is a refusal, never a token per send.
        if (
          got.status === 403 &&
          got.reason === 'ExpiredProviderToken' &&
          !refreshed &&
          token !== null &&
          now() - token.at >= APNS_TOKEN_FLOOR_MS
        ) {
          refreshed = true
          tokenNow(true)
          tries--
          continue
        }
        last = apnsAnswerFor(got.status, got.reason)
        if (last.kind !== 'later') return last
        // Busy: wait and try again, but never past the deadline.
        if (tries + 1 >= APNS_TRIES || deadline - now() <= wait) return last
        await sleep(wait)
        wait *= 2
      }
      return last
    } catch (error) {
      return {
        kind: 'later',
        status: 0,
        why: `could not reach APNs: ${String(error).slice(0, 160)}`,
      }
    } finally {
      // Every stream on it has answered or been closed by now.
      session?.destroy()
    }
  }

  return {
    send: (to, notice) =>
      post(to, apnsPayloadOf(notice), (bearer, at) =>
        apnsHeadersFor(opts.key, to, notice, bearer, at),
      ),
    background: (to, badge, read) =>
      post(to, apnsBackgroundPayloadOf(badge, read), (bearer, at) =>
        apnsBackgroundHeadersFor(opts.key, to, bearer, at),
      ),
    badge: (to, badge) =>
      post(to, apnsBadgePayloadOf(badge), (bearer, at) =>
        apnsBadgeHeadersFor(opts.key, to, bearer, at),
      ),
    live: (to, push) =>
      post(to, livePayloadOf(push, now()), (bearer, at) =>
        liveHeadersFor(opts.key, to, push, bearer, at),
      ),
  }
}

/** The headers of one request: what Apple routes, authorises and collapses by. */
export function apnsHeadersFor(
  key: ApnsKey,
  to: DeviceTo,
  notice: Notice,
  token: string,
  nowMs: number,
): Record<string, string> {
  return {
    ':method': 'POST',
    ':path': `/3/device/${to.token}`,
    authorization: `bearer ${token}`,
    'apns-push-type': 'alert',
    'apns-topic': key.topic,
    // Delivered now: every transition is somebody being waited on.
    'apns-priority': '10',
    'apns-expiration': String(Math.floor(nowMs / 1000) + PUSH_TTL_S),
    // Replaces rather than stacks, as Web Push's `topic` does.
    'apns-collapse-id': notice.tag,
    'content-type': 'application/json',
  }
}

/** The headers of a background refresh: quiet, and for the app rather than an activity. */
export function apnsBackgroundHeadersFor(
  key: ApnsKey,
  to: DeviceTo,
  token: string,
  nowMs: number,
): Record<string, string> {
  return {
    ':method': 'POST',
    ':path': `/3/device/${to.token}`,
    authorization: `bearer ${token}`,
    'apns-push-type': 'background',
    'apns-topic': key.topic,
    // The app reads the current state, so an older wake is harmless.
    'apns-priority': '5',
    'apns-expiration': String(Math.floor(nowMs / 1000) + PUSH_TTL_S),
    // Beside the alert's tag, so a refresh cannot collapse a visible notice.
    'apns-collapse-id': `${NOTICE_TAG}-refresh`,
    'content-type': 'application/json',
  }
}

/** The headers of a badge-only alert, kept beside both other collapse ids. */
export function apnsBadgeHeadersFor(
  key: ApnsKey,
  to: DeviceTo,
  token: string,
  nowMs: number,
): Record<string, string> {
  return {
    ':method': 'POST',
    ':path': `/3/device/${to.token}`,
    authorization: `bearer ${token}`,
    'apns-push-type': 'alert',
    'apns-topic': key.topic,
    // A badge is a user interaction, but this one shows and sounds nothing.
    'apns-priority': '10',
    'apns-expiration': String(Math.floor(nowMs / 1000) + PUSH_TTL_S),
    // Never replace a visible notification or a background refresh.
    'apns-collapse-id': `${NOTICE_TAG}-badge`,
    'content-type': 'application/json',
  }
}

/** One request on the session, with its own share of the deadline and a bounded answer. */
function attempt(
  session: ClientHttp2Session,
  headers: Record<string, string>,
  body: Buffer,
  ms: number,
): Promise<Attempt> {
  return new Promise<Attempt>((done) => {
    let settled = false
    let stream: ClientHttp2Stream | null = null
    const once = (what: Attempt): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      session.off('error', failed)
      done(what)
    }
    const failed = (error: unknown): void => once({ failed: String(error).slice(0, 160) })
    const timer = setTimeout(() => {
      stream?.close()
      once({ timedOut: true })
    }, ms)
    session.on('error', failed)
    try {
      stream = session.request(headers)
    } catch (error) {
      failed(error)
      return
    }
    let status = 0
    const chunks: Buffer[] = []
    let read = 0
    stream.on('response', (answered: IncomingHttpHeaders) => {
      status = Number(answered[':status'] ?? 0)
    })
    stream.on('data', (chunk: Buffer) => {
      read += chunk.length
      if (read <= ANSWER_BOUND) chunks.push(chunk)
      else stream?.close()
    })
    stream.on('end', () => once({ status, reason: reasonIn(Buffer.concat(chunks)) }))
    stream.on('close', () => {
      if (status !== 0) once({ status, reason: reasonIn(Buffer.concat(chunks)) })
      else failed('the stream closed with no answer')
    })
    stream.on('error', failed)
    stream.end(body)
  })
}

/**
 * Apple's `reason`, read out of its answer, bounded to a word — or what was
 * wrong with an answer that had none, so the `why` a person reads says so.
 */
export function reasonIn(body: Buffer): string {
  if (body.length === 0) return ''
  try {
    const parsed = JSON.parse(body.toString('utf8')) as { reason?: unknown }
    return typeof parsed.reason === 'string'
      ? parsed.reason.replace(/[^A-Za-z]/g, '').slice(0, 60)
      : ''
  } catch (error) {
    return `(an answer that is not JSON: ${error instanceof SyntaxError ? 'unreadable' : 'unread'})`
  }
}

/**
 * The senders a native app's device token goes through, by the service it
 * names (`DEVICE_SERVICES`). One today; FCM is the second entry, and nothing
 * that calls one names it.
 */
export const DEVICE_PUSHERS: {
  readonly apns: (opts: ApnsSending) => ApnsSender
} = { apns: apnsPusher }
