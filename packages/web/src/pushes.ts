import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { narrow } from '@tade/core/private'
import { z } from 'zod'
import { ENDPOINT_BOUND } from './endpoint.ts'

/** What a device token is: lowercase hex, whole bytes, 32 of them or a few more. */
export const DEVICE_TOKEN = /^(?:[0-9a-f]{2}){32,100}$/

/** The push services a native app's token may be for. One today; FCM is the next. */
export const DEVICE_SERVICES = ['apns'] as const

// Which paired devices asked to be told — a browser's subscription or a native
// app's device token (`registered`) — in `<home>/web-pushes.jsonl`:
// append-only, `0600`, a bad line skipped rather than thrown over.
//
// `devices.ts`'s file, shape and reasons, for a different kind of row — which
// is why it is a **second file and not a second line kind in the first**. A
// device record is a credential's digest and who the device is; this is a
// third party's URL and two of the browser's own public keys. They are revoked
// by different acts, written at different moments, and the one rule this file
// has that the other does not is that a row here is only ever as good as the
// device row it names.
//
// **A subscription is bound to a paired device and is nothing on its own.**
// The id in every row is a device out of `web-devices.jsonl`, and `pushesFor`
// refuses to hand back a subscription whose device is gone or revoked — so
// signing a phone out stops its notifications with no network, no push service
// to ask and nothing to clean up, exactly as it stops its reading. There is no
// shape here in which a notification is sent to an endpoint nobody paired: the
// store is keyed by device, one row replaces the device's last one, and a row
// for a device that never paired is dropped by the fold.
//
// **What is in it, and what is not.** The endpoint, the two public keys the
// browser generated (`p256dh` and `auth`, which is what RFC 8291 encrypts to),
// and when. No payload, no title, nothing of the work, and nothing Tade
// signed with: the key notifications are signed with is one key for this
// machine and lives in `config.yaml` with every other key.
//
// **`auth` is called a key and is a secret of the browser's**, not of Tade's:
// it is the 16-byte authentication secret from the subscription, and anything
// holding it and the endpoint can send that phone a notification. So this file
// is `0600` like the device list and for the same reason, with the same
// sentence about what that does and does not cover (`DEVICES_AND_AGENTS`).

/** What the file is called, under the home. */
export const PUSHES_FILE = 'web-pushes.jsonl'

/** Where it is. Never inside a project: nothing Tade writes is. */
export function pushesPath(home: string): string {
  return join(home, PUSHES_FILE)
}

/**
 * A device asking to be told.
 *
 * Every string is bounded here as well as validated where it arrives, so a
 * megabyte of anything cannot become a line in this file. `endpoint` is
 * **attacker-shaped** — it decides what this machine connects to — and is held
 * to `endpointAllowed` at the moment it arrives *and* at the moment it is sent
 * to, because a file an agent on this machine can append to is not a file
 * whose contents are an authority (`DEVICES_AND_AGENTS`).
 */
const SubscribedLine = z.strictObject({
  kind: z.literal('subscribed'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  /** Where the push service wants the POST. Re-checked on every send. */
  endpoint: z.string().min(1).max(ENDPOINT_BOUND),
  /** The browser's own P-256 public key, base64url. 65 bytes decoded. */
  p256dh: z.string().min(1).max(200),
  /** The browser's own authentication secret, base64url. 16 bytes decoded. */
  auth: z.string().min(1).max(60),
})

/**
 * A subscription that is no longer one, and Tade's own word for why.
 *
 * Five reasons and not one, because they are five different things to read
 * back: the person said no on the phone, the push service said the
 * subscription is gone, the device was signed out here, the setting went off,
 * or the key was rotated. The one that matters most is `gone at the push
 * service`, which is a `404` or `410` written down rather than retried for
 * ever.
 *
 * **Read past a key it does not know**, where `subscribed` is strict: reading
 * a `forgot` only ever stops pushes, so one a newer Tade wrote is read by an
 * older window rather than skipped into pushing to a subscription that was
 * taken back. A `subscribed` line carries a secret and a place this machine
 * connects to, and a key it does not know may be a newer Tade narrowing that.
 */
const ForgotLine = z.object({
  kind: z.literal('forgot'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  /**
   * Read as any bounded word, not only the ones this Tade writes
   * (`Forgetting`), for the same reason: a newer Tade's word would otherwise
   * skip the line, and the subscription would still be pushed to.
   */
  why: z.string().min(1).max(120),
})

/**
 * A native app asking to be told: the device token its push service handed it.
 *
 * **The same row as a browser's subscription, for a different service** —
 * bound to the paired device that asked, one per device (a later `registered`
 * or `subscribed` replaces whichever came before, because a device is told one
 * way), forgotten by the same `forgot` line and refused by the same `sendable`
 * once the device is signed out. What differs is only where it goes: a token
 * is not an address, so there is nothing here for `endpoint.ts` to check — the
 * sender posts to its service's own host, never to anything the phone said.
 *
 * Strict, for `subscribed`'s reason: it says where this machine sends things.
 */
const RegisteredLine = z.strictObject({
  kind: z.literal('registered'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  /** Which push service the token is for (`DEVICE_SERVICES`). */
  service: z.literal('apns'),
  /** The device token, lowercase hex: 32 bytes today, bounded for a longer one. */
  token: z.string().regex(DEVICE_TOKEN),
  /** A development build's token, which only Apple's sandbox host takes. */
  sandbox: z.boolean(),
})

/**
 * A Live Activity token of a native app's (`live-out.ts`): its push-to-start
 * token (`start`, `task` null), or one running activity's update token — the
 * summary (`task` null) or an agent it follows. **Beside the device's row, not
 * in place of it**: a phone is told one way, and shown its activities as well.
 * A later line for the same activity replaces the one before; a `forgot` for
 * the device drops them all, so signing a phone out stops these too.
 *
 * Strict, for `subscribed`'s reason: it says where this machine sends things.
 */
const LiveLine = z.strictObject({
  kind: z.literal('live'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  what: z.enum(['start', 'activity']),
  task: z
    .string()
    .max(201)
    .regex(/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/)
    .nullable(),
  token: z.string().regex(DEVICE_TOKEN),
  sandbox: z.boolean(),
})

/**
 * One Live Activity token let go: the activity ended on the phone, Apple said
 * its token is gone, or Tade ended it. Read past a key it does not know, for
 * `forgot`'s reason: it only ever stops pushes.
 */
const UnliveLine = z.object({
  kind: z.literal('unlive'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  what: z.enum(['start', 'activity']),
  task: z.string().max(201).nullable(),
})

/**
 * Which transitions a device is told about, its own choice (`tade/1`'s
 * `happenings`): beside its row, not in it, so a device that posts its own
 * notices and has no row chooses too. A later line replaces the one before;
 * a `forgot` drops it with the rest. Read past a word it does not know, as
 * `forgot` is: it only ever narrows what is sent, and an older Tade that
 * skips the whole line tells that device everything, as before it chose.
 */
const WantsLine = z.object({
  kind: z.literal('happenings'),
  device: z.string().regex(/^[0-9a-f]{16}$/),
  at: z.string(),
  wants: z.array(z.string().min(1).max(20)).max(20),
})

const Line = z.discriminatedUnion('kind', [
  SubscribedLine,
  RegisteredLine,
  ForgotLine,
  LiveLine,
  UnliveLine,
  WantsLine,
])

/** Tade's own words for why a subscription stopped being one: what this Tade writes. */
export type Forgetting =
  | 'taken back on the device'
  | 'gone at the push service'
  | 'signed out'
  | 'turned off here'
  | 'the signing key changed'

/** A line as this Tade writes it, with only its own words for a forget. */
export type PushLine =
  | z.infer<typeof SubscribedLine>
  | z.infer<typeof RegisteredLine>
  | (z.infer<typeof ForgotLine> & { why: Forgetting })
  | z.infer<typeof LiveLine>
  | z.infer<typeof UnliveLine>
  | z.infer<typeof WantsLine>

/** What every device's row has, whichever way it is told. */
interface PushRow {
  device: string
  at: number
  /** Null while it is live; Tade's own word for why once it is not, perhaps a newer Tade's. */
  forgotten: string | null
}

/** A browser's subscription (Web Push). */
export interface WebPushRow extends PushRow {
  service: 'web'
  endpoint: string
  p256dh: string
  auth: string
}

/** A native app's device token (APNs). */
export interface TokenRow extends PushRow {
  service: (typeof DEVICE_SERVICES)[number]
  token: string
  sandbox: boolean
}

/** One device's subscription, as the rest of the program asks about one. */
export type Push = WebPushRow | TokenRow

/** A Live Activity token: what starts the summary, or what updates one running activity. */
export interface LiveRow {
  device: string
  what: 'start' | 'activity'
  /** The agent an activity follows; null for the summary, and always for `start`. */
  task: string | null
  token: string
  sandbox: boolean
  at: number
}

/** The transitions one device chose to be told about (`WantsLine`). */
export interface WantsRow {
  device: string
  wants: string[]
}

/** The key one Live Activity token is kept by, per device. */
export function liveKey(row: Pick<LiveRow, 'what' | 'task'>): string {
  return row.what === 'start' ? 'start' : `activity:${row.task ?? ''}`
}

/**
 * The subscriptions, folded out of the lines, newest state last.
 *
 * One per device, and a later `subscribed` replaces the one before it — which
 * is what a browser does when it renews a subscription, and is correct,
 * because the old endpoint stops working the moment it does.
 *
 * A line that does not parse is **skipped**, with nothing thrown, for
 * `devicesIn`'s reason: a file one truncated write has damaged must still be
 * the list of your other subscriptions.
 */
export function pushesIn(text: string): PushesRead {
  const pushes = new Map<string, Push>()
  const lives = new Map<string, Map<string, LiveRow>>()
  const wants = new Map<string, string[]>()
  let skipped = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let parsed: z.infer<typeof Line>
    try {
      parsed = Line.parse(JSON.parse(line))
    } catch {
      skipped++
      continue
    }
    if (parsed.kind === 'live') {
      const row: LiveRow = {
        device: parsed.device,
        what: parsed.what,
        task: parsed.what === 'start' ? null : parsed.task,
        token: parsed.token,
        sandbox: parsed.sandbox,
        at: Date.parse(parsed.at),
      }
      const held = lives.get(parsed.device) ?? new Map<string, LiveRow>()
      held.delete(liveKey(row))
      held.set(liveKey(row), row)
      lives.set(parsed.device, held)
      continue
    }
    if (parsed.kind === 'unlive') {
      lives.get(parsed.device)?.delete(liveKey(parsed))
      continue
    }
    if (parsed.kind === 'happenings') {
      wants.set(parsed.device, [...parsed.wants])
      continue
    }
    if (parsed.kind === 'registered') {
      pushes.set(parsed.device, {
        service: parsed.service,
        device: parsed.device,
        token: parsed.token,
        sandbox: parsed.sandbox,
        at: Date.parse(parsed.at),
        forgotten: null,
      })
      continue
    }
    if (parsed.kind === 'subscribed') {
      pushes.set(parsed.device, {
        service: 'web',
        device: parsed.device,
        endpoint: parsed.endpoint,
        p256dh: parsed.p256dh,
        auth: parsed.auth,
        at: Date.parse(parsed.at),
        forgotten: null,
      })
      continue
    }
    // Its Live Activity tokens and its choice go with it, whatever its row was.
    lives.delete(parsed.device)
    wants.delete(parsed.device)
    const held = pushes.get(parsed.device)
    // A `forgot` for a device nothing subscribed. Not a skip — the line parsed
    // and says something true — and not a subscription, because there is
    // nothing to forget. Counted as neither, exactly as `devicesIn` does.
    if (held === undefined) continue
    pushes.set(parsed.device, { ...held, forgotten: parsed.why })
  }
  return {
    pushes: [...pushes.values()],
    lives: [...lives.values()].flatMap((held) => [...held.values()]),
    wants: [...wants].map(([device, chose]) => ({ device, wants: chose })),
    skipped,
  }
}

/** What the file says: each device's row, its Live Activities, its choice, and what was skipped. */
export interface PushesRead {
  pushes: Push[]
  lives: LiveRow[]
  wants: WantsRow[]
  skipped: number
}

/** The subscriptions in the file, or none at all where there is no file yet. */
export async function readPushes(home: string): Promise<PushesRead> {
  let text: string
  try {
    text = await readFile(pushesPath(home), 'utf8')
  } catch {
    return { pushes: [], lives: [], wants: [], skipped: 0 }
  }
  return pushesIn(text)
}

/**
 * Append one line, with the mode narrowed on every write.
 *
 * `appendDevice`'s rule and its reason: created with the mode it needs rather
 * than created and then narrowed, because the gap between the two is a window
 * in which a phone's `auth` secret is world-readable.
 */
export async function appendPush(home: string, line: PushLine): Promise<void> {
  const path = pushesPath(home)
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, `${JSON.stringify(Line.parse(line))}\n`, { mode: 0o600 })
  await narrow(path).catch(() => {})
}

/**
 * Write the file afresh from a set of lines. Tests, and nothing else.
 *
 * Here rather than in a test helper so the mode is the one `appendPush` uses —
 * a fixture that wrote `0644` would be a fixture kinder than reality about the
 * one property this file has.
 */
export async function writePushes(home: string, lines: readonly PushLine[]): Promise<void> {
  const path = pushesPath(home)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), { mode: 0o600 })
  await narrow(path)
}

/** What a device has to be for its subscription to count: paired, and still. */
export interface Pairing {
  id: string
  revoked: string | null
}

/**
 * The subscriptions that may be sent to: live, and belonging to a device that
 * is still paired.
 *
 * **The binding, in one function, so nothing else has to remember it.** A
 * subscription is not an address Tade may notify; it is a thing one paired
 * device asked for. So a row whose device was signed out, revoked or never
 * existed is not a subscription here — which is what makes "signing a device
 * out stops its notifications" true with no network and no push service to
 * ask, and is why `sendable` is the only way the sender ever gets a list.
 */
export function sendable(
  pushes: readonly Push[],
  devices: readonly Pairing[],
): { pushes: Push[]; orphaned: string[] } {
  const live = new Set(devices.filter((one) => one.revoked === null).map((one) => one.id))
  const out: Push[] = []
  const orphaned: string[] = []
  for (const push of pushes) {
    if (push.forgotten !== null) continue
    if (!live.has(push.device)) {
      // **Named rather than passed over.** A subscription whose device is gone
      // is the one case where the file and the device list disagree, and the
      // window writes a `forgot` for it — so a phone somebody sold does not
      // leave a row the next reader has to work out the meaning of.
      orphaned.push(push.device)
      continue
    }
    out.push(push)
  }
  return { pushes: out, orphaned }
}

/**
 * The Live Activity tokens that may be pushed to: each of a device still
 * paired, by `sendable`'s rule — a revoked or unknown device's are nothing
 * here, with no network, and named so the window writes them off.
 */
export function liveSendable(
  lives: readonly LiveRow[],
  devices: readonly Pairing[],
): { lives: LiveRow[]; orphaned: string[] } {
  const live = new Set(devices.filter((one) => one.revoked === null).map((one) => one.id))
  const out: LiveRow[] = []
  const orphaned = new Set<string>()
  for (const row of lives) {
    if (live.has(row.device)) out.push(row)
    else orphaned.add(row.device)
  }
  return { lives: out, orphaned: [...orphaned] }
}
