import { createHmac, randomUUID } from 'node:crypto'

// A fake Notion: the REST API the knowledge layer calls, in memory, answering
// `fetch` in the shapes Notion documents (API `2025-09-03`) — so the suites run
// against Notion's words and never a real workspace or token (Amir's rule,
// 2026-12-09).
//
// What it follows, from Notion's reference:
// - `POST /v1/search`: `results`, `has_more`, `next_cursor`, `page_size` up to
//   100; only what is shared with the connection; `page` and `data_source`
//   objects; sorted by `last_edited_time` when asked.
// - `GET /v1/pages/{id}`: a page object with `properties` (one of type
//   `title`), `last_edited_time`, `in_trash`, `url`; `404 object_not_found`
//   for one not shared with the connection.
// - `last_edited_time` **rounded down to the minute**, as Notion's own is: an
//   edit moves this fake's clock on a minute, so two edits are told apart.
// - Errors as `{ object: 'error', status, code, message }`; a rate limit as
//   `429 rate_limited` with `Retry-After` in seconds.
// - A webhook delivery as `{ id, timestamp, type, entity: { id, type }, data }`,
//   signed `X-Notion-Signature: sha256=<hex>` — an HMAC-SHA256 of the raw body
//   under the subscription's verification token (Notion's webhooks page).
//
// **Unproven, because only the real Notion can show it** — marked `ASSUMED`:
// - `GET /v1/pages/{id}/markdown`'s body is `{ object: 'page_markdown', markdown,
//   truncated, unknown_block_ids }` (the retrieve-page-markdown reference names
//   the Markdown and that unsupported blocks are listed; the exact keys are
//   ASSUMED).
// - `POST /v1/pages` takes the new page's words as `markdown` beside
//   `properties` (ASSUMED: Notion's Markdown endpoints are newer than this was
//   written against).

export const FAKE_NOTION = 'https://notion.fake/v1'

interface Thing {
  id: string
  object: 'page' | 'data_source'
  title: string
  markdown: string
  description: string
  columns: Record<string, string>
  edited: number
  shared: boolean
  trashed: boolean
  parent: string | null
}

export interface FakeNotionOptions {
  /** The token the connection is: anything else is `401 unauthorized`. */
  token?: string
  /** Where the clock starts, in ms. */
  start?: number
}

export class FakeNotion {
  readonly token: string
  private readonly things = new Map<string, Thing>()
  private clock: number
  private refusals: string[] = []
  private limits = 0
  /** Every request it answered, as `METHOD /path`. */
  readonly asked: string[] = []

  constructor(opts: FakeNotionOptions = {}) {
    this.token = opts.token ?? 'ntn_fake_token'
    this.clock = opts.start ?? Date.parse('2026-12-01T09:00:00Z')
  }

  /** Somebody writes a page and shares it with the connection; answers its id. */
  page(title: string, markdown: string, opts: { shared?: boolean; parent?: string } = {}): string {
    const id = randomUUID()
    this.things.set(id, {
      id,
      object: 'page',
      title,
      markdown,
      description: '',
      columns: {},
      edited: this.tick(),
      shared: opts.shared ?? true,
      trashed: false,
      parent: opts.parent ?? null,
    })
    return id
  }

  /** Somebody makes a data source (a table) and shares it; answers its id. */
  table(title: string, columns: Record<string, string>, description = ''): string {
    const id = randomUUID()
    this.things.set(id, {
      id,
      object: 'data_source',
      title,
      markdown: '',
      description,
      columns,
      edited: this.tick(),
      shared: true,
      trashed: false,
      parent: null,
    })
    return id
  }

  edit(id: string, markdown: string): void {
    const thing = this.must(id)
    thing.markdown = markdown
    thing.edited = this.tick()
  }

  /** The connection loses it: unshared. */
  unshare(id: string): void {
    this.must(id).shared = false
  }

  trash(id: string): void {
    const thing = this.must(id)
    thing.trashed = true
    thing.edited = this.tick()
  }

  /** The next request is refused with this code. */
  refuseNext(code: string): void {
    this.refusals.push(code)
  }

  /** The next `n` requests are told to slow down. */
  limitNext(n = 1): void {
    this.limits += n
  }

  /** The pages saved under another, oldest first. */
  savedUnder(): { under: string; title: string; body: string }[] {
    return [...this.things.values()]
      .filter((one) => one.parent !== null)
      .map((one) => ({ under: one.parent as string, title: one.title, body: one.markdown }))
  }

  /** A webhook delivery about one thing, as Notion sends it, and its signature under `secret`. */
  delivery(
    type: string,
    entity: { id: string; type: string },
    secret: string,
  ): { body: string; signature: string } {
    const body = JSON.stringify({
      id: randomUUID(),
      timestamp: new Date(this.clock).toISOString(),
      workspace_id: 'ws-fake',
      subscription_id: 'sub-fake',
      integration_id: 'int-fake',
      type,
      authors: [{ id: 'person-fake', type: 'person' }],
      attempt_number: 1,
      entity,
      data: {},
    })
    return { body, signature: notionSignature(secret, body) }
  }

  /** The fake as `fetch`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    )
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/v1/, '')
    this.asked.push(`${method} ${path}`)
    const headers = new Headers(init?.headers)
    if (headers.get('authorization') !== `Bearer ${this.token}`)
      return error(401, 'unauthorized', 'API token is invalid.')
    if (!headers.get('notion-version')) return error(400, 'missing_version', 'Notion-Version')
    if (this.limits > 0) {
      this.limits--
      return error(429, 'rate_limited', 'Slow down.', { 'retry-after': '1' })
    }
    const refusal = this.refusals.shift()
    if (refusal !== undefined) return error(400, refusal, `refused: ${refusal}`)
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    if (method === 'POST' && path === '/search') return this.search(body)
    let match = /^\/pages\/([0-9a-f-]{36})\/markdown$/.exec(path)
    if (method === 'GET' && match) {
      const thing = this.visible(match[1] as string, 'page')
      if (!thing) return notFound(match[1] as string)
      // ASSUMED: the keys of retrieve-page-markdown's answer.
      return json({
        object: 'page_markdown',
        id: thing.id,
        markdown: thing.markdown,
        truncated: false,
        unknown_block_ids: [],
      })
    }
    match = /^\/pages\/([0-9a-f-]{36})$/.exec(path)
    if (method === 'GET' && match) {
      const thing = this.visible(match[1] as string, 'page')
      return thing ? json(this.shape(thing)) : notFound(match[1] as string)
    }
    match = /^\/data_sources\/([0-9a-f-]{36})$/.exec(path)
    if (method === 'GET' && match) {
      const thing = this.visible(match[1] as string, 'data_source')
      return thing ? json(this.shape(thing)) : notFound(match[1] as string)
    }
    if (method === 'POST' && path === '/pages') return this.create(body)
    return error(400, 'invalid_request_url', `no ${method} ${path}`)
  }

  private search(body: Record<string, unknown>): Response {
    const size = Math.min(Number(body.page_size) || 100, 100)
    const all = [...this.things.values()]
      .filter((one) => one.shared && !one.trashed)
      .sort((a, b) => b.edited - a.edited || a.id.localeCompare(b.id))
    const from = typeof body.start_cursor === 'string' ? Number(body.start_cursor) : 0
    const results = all.slice(from, from + size).map((one) => this.shape(one))
    const more = from + size < all.length
    return json({
      object: 'list',
      results,
      has_more: more,
      next_cursor: more ? String(from + size) : null,
      type: 'page_or_data_source',
    })
  }

  private create(body: Record<string, unknown>): Response {
    const parent = (body.parent as { page_id?: string } | undefined)?.page_id
    if (!parent || !this.visible(parent, 'page')) return notFound(String(parent))
    const title = (
      (body.properties as { title?: { title?: { text?: { content?: string } }[] } }).title?.title ??
      []
    )
      .map((one) => one.text?.content ?? '')
      .join('')
    const id = this.page(title, typeof body.markdown === 'string' ? body.markdown : '', { parent })
    return json(this.shape(this.must(id)))
  }

  private shape(thing: Thing): Record<string, unknown> {
    const common = {
      object: thing.object,
      id: thing.id,
      created_time: new Date(thing.edited).toISOString(),
      last_edited_time: new Date(thing.edited).toISOString(),
      in_trash: thing.trashed,
      archived: thing.trashed,
      url: `https://www.notion.so/${slug(thing.title)}-${thing.id.replace(/-/g, '')}`,
    }
    if (thing.object === 'page') {
      return {
        ...common,
        parent: thing.parent ? { type: 'page_id', page_id: thing.parent } : { type: 'workspace' },
        properties: {
          Name: { id: 'title', type: 'title', title: [{ type: 'text', plain_text: thing.title }] },
        },
      }
    }
    return {
      ...common,
      title: [{ type: 'text', plain_text: thing.title }],
      description: thing.description ? [{ type: 'text', plain_text: thing.description }] : [],
      properties: Object.fromEntries(
        Object.entries(thing.columns).map(([name, type]) => [name, { id: name, name, type }]),
      ),
    }
  }

  private visible(id: string, object: Thing['object']): Thing | null {
    const thing = this.things.get(id)
    return thing && thing.shared && thing.object === object ? thing : null
  }

  private must(id: string): Thing {
    const thing = this.things.get(id)
    if (!thing) throw new Error(`the fake has no ${id}`)
    return thing
  }

  /** The next edit's time: a minute on, rounded down to the minute, as Notion keeps it. */
  private tick(): number {
    this.clock += 60_000
    return Math.floor(this.clock / 60_000) * 60_000
  }
}

/** Notion's webhook signature over a raw body: `sha256=` and the HMAC-SHA256 under the verification token. */
export function notionSignature(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

function slug(title: string): string {
  return title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Untitled'
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function error(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return json({ object: 'error', status, code, message }, status, headers)
}

function notFound(id: string): Response {
  return error(
    404,
    'object_not_found',
    `Could not find page with ID: ${id}. Make sure the relevant pages and databases are shared with your integration.`,
  )
}
