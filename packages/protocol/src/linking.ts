import type { DeviceKind } from './frames.ts'
import {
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
): Promise<{ status: number; json: unknown }> {
  const response = await fetcher(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, json: await response.json().catch(() => null) }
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

export type Polled = { linked: Linked } | { waiting: true } | { ended: 'expired_or_refused' }

/** One poll: linked, still waiting for the person, or over. */
export async function pollOnce(
  url: string,
  deviceCode: string,
  fetcher: typeof fetch = fetch,
): Promise<Polled> {
  const { status, json } = await post(fetcher, url, '/v1/devices/link/poll', {
    device_code: deviceCode,
  })
  if (status === 200) return { linked: LinkedSchema.parse(json) }
  if (status === 428) return { waiting: true }
  if (status === 410) return { ended: 'expired_or_refused' }
  throw new Error(`${url} answered a link poll with ${status}`)
}

/**
 * Poll until the person approves or the code lapses, at the interval the
 * server asked for. `wait` is how a test or a CLI paces it.
 */
export async function waitToBeLinked(
  url: string,
  given: LinkGiven,
  opts: { fetch?: typeof fetch; wait?: (ms: number) => Promise<void>; signal?: AbortSignal } = {},
): Promise<Linked | null> {
  const wait =
    opts.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const until = Date.now() + given.expires_in * 1000
  while (Date.now() < until && !opts.signal?.aborted) {
    const polled = await pollOnce(url, given.device_code, opts.fetch)
    if ('linked' in polled) return polled.linked
    if ('ended' in polled) return null
    await wait(given.interval * 1000)
  }
  return null
}
