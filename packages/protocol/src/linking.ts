import type { DeviceKind } from './frames.ts'
import {
  JOIN_PATH,
  type Linked,
  Linked as LinkedSchema,
  type LinkGiven,
  LinkGiven as LinkGivenSchema,
} from './frames.ts'

// The device's side of linking (`tade server link <url>`), over HTTPS: hand the
// server the device's public key, show the person the code to approve, and
// poll until they have — or until the code lapses or is refused, which is the
// same answer by design, so a guesser learns nothing from it.

export interface LinkAskOptions {
  url: string
  /** SPKI DER, base64url. */
  key: string
  label: string
  kind: DeviceKind
  fetch?: typeof fetch
}

async function post(
  fetcher: typeof fetch,
  url: string,
  path: string,
  body: unknown,
): Promise<{ status: number; json: unknown; headers: Headers }> {
  const response = await fetcher(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return {
    status: response.status,
    json: await response.json().catch(() => null),
    headers: response.headers,
  }
}

/** Ask to be linked: the codes to show and to poll with. */
export async function askToLink(opts: LinkAskOptions): Promise<LinkGiven> {
  const { status, json } = await post(opts.fetch ?? fetch, opts.url, '/v1/devices/link', {
    key: opts.key,
    label: opts.label,
    kind: opts.kind,
  })
  const why = (json as { why?: unknown } | null)?.why
  if (status !== 201)
    throw new Error(
      `${opts.url} would not link a device (${status}${typeof why === 'string' ? `: ${why}` : ''})`,
    )
  return LinkGivenSchema.parse(json)
}

/**
 * A node joined with a one-time token its server minted (`tade node --join`,
 * design §11): enrolled at once, with no code for a person to approve. Throws,
 * with the server's words, where the token is spent, lapsed or unknown.
 */
export async function joinWithToken(opts: {
  url: string
  token: string
  key: string
  label: string
  fetch?: typeof fetch
}): Promise<Linked> {
  const { status, json } = await post(opts.fetch ?? fetch, opts.url, JOIN_PATH, {
    token: opts.token,
    key: opts.key,
    label: opts.label,
  })
  const why = (json as { why?: unknown } | null)?.why
  if (status !== 201)
    throw new Error(
      `${opts.url} would not take this node (${status}${typeof why === 'string' ? `: ${why}` : ''})`,
    )
  return LinkedSchema.parse(json)
}

/**
 * `slowDown` is a 429: RFC 8628's `slow_down`, said the HTTP way. It carries
 * how long the server asked for in `Retry-After`, in milliseconds, or null
 * where it said nothing — and it is never the end, because a server holding
 * its doors against guessers says it to a device that is only waiting.
 */
export type Polled =
  | { linked: Linked }
  | { waiting: true }
  | { slowDown: number | null }
  | { ended: 'expired_or_refused' }

/** One poll: linked, still waiting for the person, asked to slow down, or over. */
export async function pollOnce(
  url: string,
  deviceCode: string,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<Polled> {
  const { status, json, headers } = await post(fetcher, url, '/v1/devices/link/poll', {
    device_code: deviceCode,
  })
  if (status === 200) return { linked: LinkedSchema.parse(json) }
  if (status === 428) return { waiting: true }
  if (status === 429) return { slowDown: retryAfterMs(headers.get('retry-after'), now()) }
  if (status === 410) return { ended: 'expired_or_refused' }
  throw new Error(`${url} answered a link poll with ${status}`)
}

/** `Retry-After` in milliseconds from now — seconds or an HTTP date — or null where it says neither. */
export function retryAfterMs(said: string | null, now: number): number | null {
  if (said === null) return null
  const trimmed = said.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000
  const at = Date.parse(trimmed)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}

/** RFC 8628 §3.5: the interval a device uses where none is said, and what each `slow_down` adds. */
export const POLL_STEP_MS = 5_000
/**
 * How long a device stays quiet after a 429 that named no time. A minute,
 * because that is the window a Tade Server's limit counts over — ten tries a
 * minute from one address, which a server that counted polls in it handed out
 * at one a second and so spent in ten seconds — and the window has to empty
 * before the person's own approving, which counts in it too, gets through.
 */
export const QUIET_MS = 60_000

/**
 * Poll until the person approves or the code lapses, never more often than
 * the server asked nor than every five seconds. A 429 slows it down rather
 * than ending it: it waits what the server said, or a minute, and polls five
 * seconds further apart from then on. `wait` and `now` are how a test or a
 * CLI paces it; `slowed` hears each new interval.
 */
export async function waitToBeLinked(
  url: string,
  given: LinkGiven,
  opts: {
    fetch?: typeof fetch
    wait?: (ms: number) => Promise<void>
    now?: () => number
    signal?: AbortSignal
    slowed?: (everyMs: number) => void
  } = {},
): Promise<Linked | null> {
  const wait =
    opts.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = opts.now ?? Date.now
  const until = now() + given.expires_in * 1000
  let every = Math.max(given.interval * 1000, POLL_STEP_MS)
  while (now() < until && !opts.signal?.aborted) {
    const polled = await pollOnce(url, given.device_code, opts.fetch, now)
    if ('linked' in polled) return polled.linked
    if ('ended' in polled) return null
    if ('slowDown' in polled) {
      every += POLL_STEP_MS
      opts.slowed?.(every)
      await wait(Math.max(polled.slowDown ?? QUIET_MS, every))
      continue
    }
    await wait(every)
  }
  return null
}
