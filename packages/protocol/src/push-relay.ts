import { z } from 'zod'
import { PushToken } from './push-tokens.ts'

// What is said to the push relay (`packages/push-relay`), the one service that
// holds Apple's key so that no Tade and no app has to. A phone asks it for a
// **pass** — its push address, locked together with the one Tade that may use
// it — and hands the pass to that Tade. The Tade sends the pass and a push,
// signed with its own secret. `packages/push-relay/CONTRACT.md` is the whole of
// it in words, with the reasons; a test holds its tables to this file.
//
// It runs in a Worker as well as here, so nothing in this file is Node's.
//
// **The relay never gets a notification's words.** An alert carries them locked
// (`sealed`), and every other field is a count, a state or a moment: there is
// no shape here in which a work's name or a sentence could be sent in the clear.

/** Where the relay is. A name of ours, so it can move without updating an app. */
export const RELAY_URL = 'https://push.tade.sh'

/** The version, in the path: a request this one cannot carry is a new path, never a new meaning. */
export const RELAY_VERSION = 1

export const RELAY_PATHS = {
  /** Phone: a challenge to answer. */
  challenge: '/relay/1/challenge',
  /** Phone: Apple's proof that this is the real app, for a ticket. */
  phone: '/relay/1/phone',
  /** Phone: a new pass, or a fresh one for the same pairing. */
  pass: '/relay/1/pass',
  /** Phone or Tade: end a pairing's passes, every one. */
  cancel: '/relay/1/cancel',
  /** Tade: one push. */
  send: '/relay/1/send',
  /** Anybody, once a minute: whether the relay reaches Apple. */
  try: '/relay/1/try',
} as const

/** The Tade's signature over a send, and the phone's assertion over a pass's request. */
export const SIGNATURE_HEADER = 'tade-signature'
export const ASSERTION_HEADER = 'tade-assertion'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The most bytes a request's body may have. Apple's proof is the long one: 7,876 in its sample. */
export const RELAY_BODY_MOST = 16_384
/** The most characters of locked words: with what the relay adds, inside Apple's 4,096 bytes. */
export const SEALED_MOST = 3_600
/** How long a challenge may be answered, and for as many passes as the phone needs. */
export const CHALLENGE_MS = 10 * MINUTE
/** How long a phone's ticket, a phone's pass and a start pass are good. */
export const PASS_MS = 365 * DAY
/** An activity's pass: Apple keeps one eight hours, then four more on the Lock Screen. */
export const ACTIVITY_PASS_MS = 12 * HOUR
/** From this old on, the app asks for a fresh pass when it is opened. */
export const RENEW_AFTER_MS = 30 * DAY
/** How far a send's clock may be from the relay's, either way. */
export const SEND_WINDOW_MS = 5 * MINUTE
/** The most sends of one pairing a day (UTC), and in any one window. Real use is 50 to 300 a day. */
export const PAIRING_DAY_MOST = 2_000
export const PAIRING_WINDOW_MOST = 300
/** How long the relay waits for Apple: under `PUSH_TIMEOUT_MS`, so its answer arrives in time. */
export const APPLE_WAIT_MS = 8_000

/** Bytes, base64url, no padding. */
const Packed = (least: number, most: number) =>
  z
    .string()
    .min(least)
    .max(most)
    .regex(/^[A-Za-z0-9_-]+$/)

/** A Tade's public half: Ed25519, SPKI DER, base64url, as `makeDeviceKey` writes one. */
export const TadeIdentity = z.string().regex(/^MCowBQYDK2VwAyEA[A-Za-z0-9_-]{43}$/)

/** Sixteen random bytes: a pairing's number, or a send's. */
const Random16 = z.string().regex(/^[A-Za-z0-9_-]{22}$/)

/** What the relay locked. Only it can open one; everybody else carries it. */
export const RelayPass = z.string().regex(/^tp1\.[A-Za-z0-9_-]{40,1000}$/)
export const RelayTicket = z.string().regex(/^tt1\.[A-Za-z0-9_-]{40,1000}$/)
export const RelayChallenge = z.string().regex(/^tc1\.[A-Za-z0-9_-]{40,200}$/)

/** What a pass is for: notifications, starting the summary activity, or one running activity. */
export const PASS_KINDS = ['device', 'start', 'activity'] as const
export type PassKind = (typeof PASS_KINDS)[number]

/** `phone`: what `attestKey` answered for SHA-256 of the challenge's characters. */
export const PhoneAsk = z.strictObject({
  challenge: RelayChallenge,
  /** `generateKey`'s identifier, and the proof: both base64url here. */
  keyId: Packed(43, 43),
  attestation: Packed(1_000, 16_000),
})
export type PhoneAsk = z.infer<typeof PhoneAsk>

/** `pass`: signed by the phone (`ASSERTION_HEADER`), so nobody can change the Tade it names. */
export const PassAsk = z.strictObject({
  challenge: RelayChallenge,
  ticket: RelayTicket,
  /** The one Tade that may use it. */
  tade: TadeIdentity,
  /**
   * A number the phone makes for each Tade it pairs, and puts in every pass it
   * makes for it. Cancelling one pass ends them all by it, the renewed and the
   * forgotten too. Never told to the Tade; a new pairing gets a new one.
   */
  pairing: Random16,
  kind: z.enum(PASS_KINDS),
  token: PushToken,
  /** A build run from Xcode, whose address only Apple's test system takes. */
  sandbox: z.boolean(),
})
export type PassAsk = z.infer<typeof PassAsk>

/** `cancel`: holding a pass is enough to end it, and never enough to use it. */
export const CancelAsk = z.strictObject({ pass: RelayPass })
export type CancelAsk = z.infer<typeof CancelAsk>

const Count = z.int().min(0).max(999_999)

/**
 * A Live Activity's state as the app decodes it (`LiveContent`), less every
 * field that says something in words: no clause, no item, no doing.
 */
export const RelayLiveState = z.strictObject({
  /** `AGENT_MARKS`, held to it by a test. */
  mark: z.enum(['working', 'idle', 'needs-you', 'failed', 'done', 'stopped', 'parked']),
  /** When it began, in a Swift `Date`'s seconds (since 2001), as `live-out.ts` writes it. */
  since: z.int().min(0).max(9_999_999_999).optional(),
  waiting: Count,
  working: Count,
  files: Count.optional(),
  added: Count.optional(),
  removed: Count.optional(),
  /** `taskRev`, which Stop is held to: flags, two state words and a count, and room for nothing else. */
  rev: z
    .string()
    .regex(
      /^p[01]\.a[01]\.q[01]\.g\d\.f[01]\.k[a-z]{1,12}\.l[a-z]{1,12}\.r\d{1,5}(?:\.[a-z]\d{1,5}){0,4}$/,
    )
    .optional(),
})
export type RelayLiveState = z.infer<typeof RelayLiveState>

/** One push. Which pass each needs is `PASS_FOR`. */
export const RelayPush = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('alert'),
    /** The words and everything beside them, locked with the key the phone made for this Tade. */
    sealed: Packed(1, SEALED_MOST),
    /** Replaces an earlier one with the same mark. Opaque: a hash, never a name. */
    collapse: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
  }),
  /**
   * The icon's number alone, nought to clear it. An alert that says and sounds
   * nothing, because Apple lets a silent push change no number and may drop it.
   */
  z.strictObject({ kind: z.literal('badge'), badge: Count }),
  z.strictObject({
    kind: z.literal('background'),
    sealed: Packed(1, SEALED_MOST).optional(),
  }),
  z.strictObject({ kind: z.literal('start'), badge: Count, state: RelayLiveState }),
  z.strictObject({
    kind: z.literal('update'),
    badge: Count,
    state: RelayLiveState,
    /** News, sent at once; otherwise a quiet step. Apple rations the loud ones. */
    loud: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('end'), badge: Count, state: RelayLiveState }),
])
export type RelayPush = z.infer<typeof RelayPush>

export const PASS_FOR: Record<RelayPush['kind'], PassKind> = {
  alert: 'device',
  badge: 'device',
  background: 'device',
  start: 'start',
  update: 'activity',
  end: 'activity',
}

/** `send`: signed by the Tade (`SIGNATURE_HEADER`). A retry is a new one, with its own `id` and `at`. */
export const SendAsk = z.strictObject({
  pass: RelayPass,
  /** Sixteen random bytes, never used again. */
  id: Random16,
  /** When it was signed, in milliseconds since 1970. */
  at: z.int().min(0),
  push: RelayPush,
})
export type SendAsk = z.infer<typeof SendAsk>

/**
 * What is signed: the version, which request it is, and the body's own text.
 * A Tade signs it with `signWith`; a phone hands SHA-256 of it to
 * `generateAssertion`. The body is sent exactly as it was signed.
 */
export function toSign(what: 'pass' | 'send', body: string): string {
  return `tade-push/${RELAY_VERSION}\n${what}\n${body}`
}

/**
 * What to do about a no: `PushAnswer`'s own words.
 *
 * - `gone`: forget that pass. Nothing will ever be sent with it again.
 * - `later`: keep it, and try again after `again` seconds.
 * - `refused`: keep it, and do not send this again as it is.
 */
export type RefusalKind = 'gone' | 'later' | 'refused'

/** Every no the relay has, with its HTTP status and the sentence a person may be shown. */
export const REFUSALS = {
  shape: [400, 'refused', 'The relay could not read that request.'],
  size: [413, 'refused', 'That request is too large for the relay.'],
  path: [404, 'refused', 'The relay has nothing at that address, or not in this version.'],
  challenge: [401, 'refused', 'That challenge has run out. Ask for a new one.'],
  app: [403, 'refused', 'Apple does not confirm that this is the Tade app.'],
  ticket: [401, 'refused', 'This phone has to prove again that it runs the Tade app.'],
  phone: [403, 'refused', 'That request was not signed by the phone it names.'],
  test: [403, 'refused', 'A build run from Xcode gets passes for Apple’s test system only.'],
  pass: [401, 'gone', 'The relay cannot open that pass. Open the app to make a new one.'],
  expired: [410, 'gone', 'That pass has run out. Open the app to make a new one.'],
  cancelled: [410, 'gone', 'The phone took that pass back.'],
  signature: [403, 'refused', 'That pass belongs to another Tade.'],
  blocked: [403, 'refused', 'This Tade may not use the relay.'],
  kind: [400, 'refused', 'That pass is for another kind of push.'],
  clock: [401, 'refused', 'This machine’s clock is more than five minutes off.'],
  replayed: [409, 'refused', 'The relay already had that request.'],
  ceiling: [429, 'later', 'This Tade sent this phone too many pushes.'],
  day: [503, 'later', 'The relay has sent all it may today. It goes on at midnight UTC.'],
  soon: [429, 'later', 'The relay asked Apple less than a minute ago.'],
  off: [503, 'later', 'The relay is switched off.'],
  unready: [503, 'later', 'The relay is not set up yet.'],
  trouble: [503, 'later', 'The relay had trouble of its own.'],
  gone: [410, 'gone', 'Apple says the app is no longer at that address.'],
  'apple-busy': [503, 'later', 'Apple is busy.'],
  'apple-slow': [504, 'later', 'Apple did not answer in time.'],
  'apple-away': [502, 'later', 'The relay could not reach Apple.'],
  'apple-key': [502, 'later', 'Apple did not accept the relay’s key.'],
  'apple-refused': [502, 'refused', 'Apple refused that push.'],
} as const satisfies Record<string, readonly [number, RefusalKind, string]>
export type RefusalCode = keyof typeof REFUSALS

/** A no, as it is sent. */
export interface RelayNo {
  ok: false
  code: RefusalCode
  kind: RefusalKind
  why: string
  /** Seconds to wait, on every `later`. */
  again?: number
  /** The relay's clock in milliseconds, on `clock`: what to sign with instead. */
  now?: number
  /** Apple's own word for it, where Apple gave one. */
  reason?: string
}

const No = z.object({
  ok: z.literal(false),
  // A newer relay may have a no this Tade has never heard of: its kind is enough to act on.
  code: z.string().max(40),
  kind: z.enum(['gone', 'later', 'refused']),
  why: z.string().max(300),
  again: z.number().min(0).optional(),
  now: z.number().optional(),
  reason: z.string().max(60).optional(),
})
export type RelayAnswerNo = z.infer<typeof No>

/** What a good request is answered with. */
export const ChallengeAnswer = z.object({
  ok: z.literal(true),
  challenge: RelayChallenge,
  until: z.number(),
})
export const PhoneAnswer = z.object({ ok: z.literal(true), ticket: RelayTicket, until: z.number() })
export const PassAnswer = z.object({
  ok: z.literal(true),
  pass: RelayPass,
  /** When it stops working, and from when on to ask for a fresh one. */
  until: z.number(),
  renew: z.number(),
})
export const DoneAnswer = z.object({ ok: z.literal(true) })

/**
 * An answer read, whatever came back. **Anything that is not the relay's own
 * JSON is `later`**: Cloudflare answers in its own pages when the free plan's
 * day is used up or the relay is down, and none of that says a pass is bad.
 */
export function relayAnswer<T extends z.ZodType>(
  good: T,
  status: number,
  text: string,
): z.infer<T> | RelayAnswerNo {
  let said: unknown = null
  let unread = ''
  try {
    said = JSON.parse(text)
  } catch (error) {
    unread = error instanceof SyntaxError ? ', and not in the relay’s words' : `: ${String(error)}`
  }
  if (status === 200) {
    const yes = good.safeParse(said)
    if (yes.success) return yes.data
  }
  const no = No.safeParse(said)
  if (no.success) return no.data
  return {
    ok: false,
    code: 'trouble',
    kind: 'later',
    why: `The relay answered ${status}${unread}.`,
    again: 300,
  }
}
