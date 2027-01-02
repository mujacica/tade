import {
  APPLE_WAIT_MS,
  type RefusalCode,
  type RelayLiveState,
  type RelayPush,
} from '@tade/protocol/push-relay'
import { packed, unpacked, utf8 } from './bytes.ts'

// Apple's side: the token the relay signs with its key, what a push becomes,
// and what Apple's answers mean. The bytes of a Live Activity push and every
// header are `packages/web`'s own (`live-out.ts`, `apns-out.ts`), held to them
// by a test, so a phone cannot tell which of the two sent it.

export const APPLE_HOST = 'https://api.push.apple.com'
export const APPLE_TEST_HOST = 'https://api.sandbox.push.apple.com'

/** How long Apple keeps a push for a phone it cannot reach: `PUSH_TTL_S`. */
const KEPT_S = 15 * 60
/** When an activity's words go stale: `LIVE_STALE_S`. */
const STALE_S = 30 * 60

/** What a phone shows where its own words could not be unlocked, such as before its first unlock. */
export const SHUT = { title: 'Tade', body: 'Something in Tade needs you' } as const

/** Apple's provider token: a JWT, ES256, good for an hour. Throws where the key is not one. */
export async function providerToken(
  key: { pem: string; id: string; team: string },
  nowMs: number,
): Promise<string> {
  const der = unpacked(key.pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''))
  const kind = { name: 'ECDSA', namedCurve: 'P-256' }
  const signer = await crypto.subtle.importKey('pkcs8', der, kind, false, ['sign'])
  const part = (what: object) => packed(utf8(JSON.stringify(what)))
  const text = `${part({ alg: 'ES256', kid: key.id })}.${part({
    iss: key.team,
    iat: Math.floor(nowMs / 1000),
  })}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, utf8(text))
  return `${text}.${packed(new Uint8Array(signature))}`
}

export interface ApplePush {
  headers: Record<string, string>
  payload: Record<string, unknown>
}

/** One push as Apple is sent it. */
export function pushOf(push: RelayPush, appId: string, nowMs: number): ApplePush {
  const now = Math.floor(nowMs / 1000)
  const headers = (type: string, priority: 5 | 10, topic = appId): Record<string, string> => ({
    'apns-push-type': type,
    'apns-topic': topic,
    'apns-priority': String(priority),
    'apns-expiration': String(now + KEPT_S),
    'content-type': 'application/json',
  })
  if (push.kind === 'alert')
    return {
      headers: {
        ...headers('alert', 10),
        ...(push.collapse === undefined ? {} : { 'apns-collapse-id': push.collapse }),
      },
      // The app's own extension opens `sealed` and puts its words in place of these.
      payload: {
        aps: { alert: SHUT, sound: 'default', 'mutable-content': 1 },
        tade: { sealed: push.sealed },
      },
    }
  if (push.kind === 'badge')
    return {
      headers: { ...headers('alert', 10), 'apns-collapse-id': 'tade-badge' },
      payload: { aps: { badge: push.badge } },
    }
  if (push.kind === 'background')
    return {
      headers: { ...headers('background', 5), 'apns-collapse-id': 'tade-refresh' },
      payload: {
        aps: { 'content-available': 1 },
        tade: { answered: true, ...(push.sealed === undefined ? {} : { sealed: push.sealed }) },
      },
    }
  const loud = push.kind !== 'update' || push.loud
  const aps: Record<string, unknown> = {
    timestamp: now,
    event: push.kind,
    badge: push.badge,
    // The app's state cannot be read without a `reason`; the relay has none to give.
    'content-state': { ...push.state, reason: '' },
    'stale-date': now + STALE_S,
  }
  if (push.kind === 'start') {
    aps['attributes-type'] = 'TadeActivity'
    aps.attributes = { task: null, project: '', name: 'Tade' }
    aps.alert = { title: 'Tade', body: countsSaid(push.state) }
  }
  if (push.kind === 'end') aps['dismissal-date'] = now
  return {
    headers: headers('liveactivity', loud ? 10 : 5, `${appId}.push-type.liveactivity`),
    payload: { aps },
  }
}

/** `summarySaid`, for a state that has only counts. */
function countsSaid({ waiting, working }: RelayLiveState): string {
  const parts = [
    ...(waiting > 0 ? [`${waiting} ${waiting === 1 ? 'needs' : 'need'} you`] : []),
    ...(working > 0 ? [`${working} ${working === 1 ? 'agent' : 'agents'} working`] : []),
  ]
  return parts.length === 0 ? 'Nothing waits on you' : parts.join(' · ')
}

/** What came of asking Apple: null where it took the push, or which no, and when to try again. */
export type AppleSaid = { code: RefusalCode; reason?: string; again?: number } | null

/** Asks Apple once. A retry is the Tade's: it knows whether the thing still waits. */
export async function askApple(
  ask: typeof fetch,
  to: { token: string; sandbox: boolean },
  bearer: string,
  push: ApplePush,
  waitMs = APPLE_WAIT_MS,
): Promise<AppleSaid> {
  const host = to.sandbox ? APPLE_TEST_HOST : APPLE_HOST
  try {
    const answer = await ask(`${host}/3/device/${to.token}`, {
      method: 'POST',
      headers: { ...push.headers, authorization: `bearer ${bearer}` },
      body: JSON.stringify(push.payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(waitMs),
    })
    return appleSaid(answer.status, reasonIn((await answer.text()).slice(0, 2_000)))
  } catch (error) {
    const slow = error instanceof Error && error.name === 'TimeoutError'
    return { code: slow ? 'apple-slow' : 'apple-away', again: 60 }
  }
}

/** Apple's `reason`, a word, or nothing. */
const reasonIn = (text: string): string => /"reason"\s*:\s*"([A-Za-z]{1,60})"/.exec(text)?.[1] ?? ''

/**
 * Apple's answers as the relay passes them on.
 *
 * **Only 410 is gone.** `BadDeviceToken` is also what Apple says of a real
 * address asked of its other system, so it stops that push and forgets nobody,
 * which is how `apnsAnswerFor` reads it too.
 */
export function appleSaid(status: number, reason: string): AppleSaid {
  const said = reason === '' ? {} : { reason }
  if (status === 200) return null
  if (status === 410) return { code: 'gone', ...said }
  if (status === 403) return { code: 'apple-key', again: 900, ...said }
  if (status === 429) return { code: 'apple-busy', again: 60, ...said }
  // Apple: a push answered 5xx may be tried again after fifteen minutes.
  if (status >= 500) return { code: 'apple-busy', again: 900, ...said }
  return { code: 'apple-refused', ...said }
}
