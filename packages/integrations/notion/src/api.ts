import { DocumentSourceRefused } from '@tade/integrations-core'

// Notion's REST API, as much of it as the knowledge layer calls, over `fetch`
// and an internal connection's token (design §5.5): one workspace, and exactly
// the pages and data sources somebody shared with the connection.
//
// **API version `2025-09-03`**, where a database holds several data sources
// and search finds `page` and `data_source` objects (Notion's upgrade guide).
//
// **Three requests a second** (Notion's request limits; ten on Business, which
// is the caller's to say): every request waits its turn behind the one before,
// so a reconcile of a thousand pages paces itself rather than being told to.
// A `429` is waited out by its `Retry-After`, a few times and never long; past
// that it is a refusal in Notion's own word (`rate_limited`).
//
// **Any error is a refusal in Notion's own word** (`DocumentSourceRefused`):
// the body's `code`, whatever it is, else `http_<status>`. Nothing branches on
// which word it was but `object_not_found` and a rate limit — a page that is
// not shared with the connection is `object_not_found`, the same as one that
// was never there.

export const NOTION_API = 'https://api.notion.com/v1'
export const NOTION_VERSION = '2025-09-03'

/** Notion's documented average: three requests a second per connection. */
export const NOTION_PER_SECOND = 3

/** How many times a call Notion rate-limited is tried again. */
export const RETRIES = 3

/** The longest one wait for Notion's `Retry-After` may be; past it, the call is refused. */
export const LONGEST_WAIT_MS = 30_000

/** How long one call may take before Notion counts as not answering. */
export const CALL_MS = 20_000

export type Json = Record<string, unknown>

export const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

export interface NotionApiOptions {
  token: string
  /** Where the API is; Notion's own unless a test points it at a fake. */
  base?: string
  fetch?: typeof fetch
  /** Requests a second; Notion's three unless the workspace allows more. */
  perSecond?: number
  /** How a wait is waited, for a test that counts rather than sleeps. */
  sleep?: (ms: number) => Promise<void>
  clock?: () => number
}

/** Notion said the thing is not there for this connection: deleted, or never shared with it. */
export class NotFound extends Error {
  constructor(path: string) {
    super(`notion has nothing at ${path} for this connection`)
    this.name = 'NotFound'
  }
}

export class NotionApi {
  private readonly opts: Required<Omit<NotionApiOptions, 'base'>> & { base: string }
  /** When the next request may start: each waits its turn behind the one before. */
  private next = 0

  constructor(opts: NotionApiOptions) {
    this.opts = {
      base: (opts.base ?? NOTION_API).replace(/\/$/, ''),
      token: opts.token,
      fetch: opts.fetch ?? fetch,
      perSecond: opts.perSecond ?? NOTION_PER_SECOND,
      sleep: opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      clock: opts.clock ?? Date.now,
    }
  }

  get perSecond(): number {
    return this.opts.perSecond
  }

  /** One call: its turn waited, a rate limit waited out, an error thrown in Notion's word. */
  async call(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: Json,
    signal?: AbortSignal,
  ): Promise<Json> {
    for (let tried = 0; ; tried++) {
      await this.turn()
      signal?.throwIfAborted()
      const timeout = AbortSignal.timeout(CALL_MS)
      const res = await this.opts
        .fetch(`${this.opts.base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${this.opts.token}`,
            'notion-version': NOTION_VERSION,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        .catch((cause: unknown) => {
          if (signal?.aborted) throw cause
          throw new DocumentSourceRefused(
            'notion',
            `${method} ${path}`,
            timeout.aborted ? 'timed_out' : 'unreachable',
          )
        })
      const text = await res.text()
      let parsed: Json | null = null
      try {
        parsed = obj(JSON.parse(text))
      } catch (unread) {
        // A body that is not JSON is said below, as `unreadable` or the
        // status: nothing else may be taken for one.
        if (!(unread instanceof SyntaxError)) throw unread
        parsed = null
      }
      if (res.ok && parsed !== null) return parsed
      const word = typeof parsed?.code === 'string' && parsed.code !== '' ? parsed.code : null
      if (res.status === 429 || word === 'rate_limited') {
        const after = Number(res.headers.get('retry-after'))
        const wait = Number.isFinite(after) && after >= 0 ? after * 1000 : 1000
        if (tried < RETRIES && wait <= LONGEST_WAIT_MS) {
          await this.opts.sleep(wait)
          continue
        }
        throw new DocumentSourceRefused('notion', `${method} ${path}`, word ?? 'rate_limited')
      }
      if (res.status === 404 || word === 'object_not_found') throw new NotFound(path)
      throw new DocumentSourceRefused(
        'notion',
        `${method} ${path}`,
        word ?? (res.ok ? 'unreadable' : `http_${res.status}`),
      )
    }
  }

  /** Waits until this request's turn: one every `1 / perSecond` seconds. */
  private async turn(): Promise<void> {
    const gap = 1000 / this.opts.perSecond
    const now = this.opts.clock()
    const at = Math.max(now, this.next)
    this.next = at + gap
    if (at > now) await this.opts.sleep(at - now)
  }
}

/** The words of a Notion rich-text array, plain. */
export function plain(rich: unknown): string {
  if (!Array.isArray(rich)) return ''
  return rich
    .map((one) => {
      const piece = obj(one)
      if (typeof piece?.plain_text === 'string') return piece.plain_text
      const text = obj(piece?.text)
      return typeof text?.content === 'string' ? text.content : ''
    })
    .join('')
}

/** A page's title: the one property of type `title`, whatever it is called. */
export function pageTitle(page: Json): string {
  const properties = obj(page.properties) ?? {}
  for (const value of Object.values(properties)) {
    const property = obj(value)
    if (property?.type === 'title') return plain(property.title).trim()
  }
  return ''
}

/** When Notion says something was last edited, in ms; NaN where it did not say. */
export function editedOf(thing: Json): number {
  return typeof thing.last_edited_time === 'string'
    ? Date.parse(thing.last_edited_time)
    : Number.NaN
}

/** Whether Notion says the thing is in the trash: `in_trash`, or `archived` as older answers spell it. */
export function trashed(thing: Json): boolean {
  return thing.in_trash === true || thing.archived === true
}
