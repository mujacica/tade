// A fake Confluence Cloud: the REST API v2 the knowledge layer calls, in
// memory, answering `fetch` in the shapes Atlassian's reference documents — so
// the suites run against Confluence's words and never a real site or token
// (Amir's rule, 2026-12-09).
//
// What it follows, from the v2 reference:
// - Everything under `/wiki/api/v2`, Basic auth (`email:api_token`); anything
//   else is `401`.
// - A page: `id` (numeric, as a string), `status` (`current`, `trashed`, …),
//   `title`, `spaceId`, `parentId`, `version: { number, createdAt }`,
//   `_links: { webui }`, and `body: { storage: { value, representation } }`
//   when asked for with `body-format=storage`.
// - `GET /pages` and `GET /spaces/{id}/pages` with `limit` and `status`, and
//   `GET /spaces?keys=…`: `{ results, _links: { next?, base } }`, the next page
//   named by a `cursor` in `_links.next`, from the site's root.
// - `POST /pages` with `{ spaceId, status, title, parentId, body }`.
// - Errors as `{ errors: [{ status, code, title, detail }] }`; a rate limit as
//   `429` with `Retry-After` in seconds.
//
// **Unproven, because only the real Confluence can show it** — marked `ASSUMED`:
// - That `limit` tops out at 250 on page listings, and that a cursor is opaque
//   and simply handed back.
// - That `keys` takes several space keys comma-separated in one parameter.
// - That `GET /pages/{id}` answers a trashed page with its `status`, rather than
//   `404` (the source treats both as gone, so either way is covered).
// - That a page whose title is already in its space is refused `400` with the
//   code `BAD_REQUEST`: Confluence keeps titles unique per space, the code is a guess.
// - The `401` body: Atlassian's edge sometimes answers in its older
//   `{ code, message }` shape; this fake answers in v2's.

export const FAKE_SITE = 'https://confluence.fake'
export const FAKE_CONFLUENCE = `${FAKE_SITE}/wiki/api/v2`

interface Page {
  id: string
  title: string
  spaceId: string
  parentId: string | null
  storage: string
  version: number
  edited: number
  status: 'current' | 'trashed'
  /** Whether the account may read it: a restricted page answers `404`, as one never there. */
  readable: boolean
  /** Made by a save through the API, rather than by somebody in the fake. */
  saved: boolean
}

interface Space {
  id: string
  key: string
  name: string
}

export interface FakeConfluenceOptions {
  email?: string
  token?: string
  /** Where the clock starts, in ms. */
  start?: number
  /** How many results a listing answers at most, whatever is asked: to test paging. */
  most?: number
}

export class FakeConfluence {
  readonly email: string
  readonly token: string
  readonly site = FAKE_SITE
  private readonly pages = new Map<string, Page>()
  private readonly spaces = new Map<string, Space>()
  private clock: number
  private ids = 65_536
  private refusals: string[] = []
  private limits = 0
  private readonly most: number
  /** Every request it answered, as `METHOD /path` (without the query). */
  readonly asked: string[] = []

  constructor(opts: FakeConfluenceOptions = {}) {
    this.email = opts.email ?? 'tade@example.com'
    this.token = opts.token ?? 'ATATT-fake-token'
    this.clock = opts.start ?? Date.parse('2026-12-01T09:00:00Z')
    this.most = opts.most ?? 250
    this.space('ENG', 'Engineering')
  }

  /** A space; answers its id. */
  space(key: string, name = key): string {
    const found = [...this.spaces.values()].find((one) => one.key === key)
    if (found) return found.id
    const id = String(this.ids++)
    this.spaces.set(id, { id, key, name })
    return id
  }

  /** Somebody writes a page, in storage format, in a space (`ENG` unless said); answers its id. */
  page(
    title: string,
    storage: string,
    opts: { space?: string; parent?: string; readable?: boolean } = {},
  ): string {
    const id = String(this.ids++)
    this.pages.set(id, {
      id,
      title,
      spaceId: this.space(opts.space ?? 'ENG'),
      parentId: opts.parent ?? null,
      storage,
      version: 1,
      edited: this.tick(),
      status: 'current',
      readable: opts.readable ?? true,
      saved: false,
    })
    return id
  }

  edit(id: string, storage: string): void {
    const page = this.must(id)
    page.storage = storage
    page.version++
    page.edited = this.tick()
  }

  /** Somebody moves it to the trash. */
  trash(id: string): void {
    const page = this.must(id)
    page.status = 'trashed'
    page.version++
    page.edited = this.tick()
  }

  /** Somebody restricts it so the account can no longer read it. */
  restrict(id: string): void {
    this.must(id).readable = false
  }

  /** The next request is refused with this code. */
  refuseNext(code: string): void {
    this.refusals.push(code)
  }

  /** The next `n` requests are told to slow down. */
  limitNext(n = 1): void {
    this.limits += n
  }

  /** The pages saved through the API, oldest first, their bodies as storage. */
  savedUnder(): { under: string; title: string; storage: string }[] {
    return [...this.pages.values()]
      .filter((one) => one.saved)
      .map((one) => ({ under: one.parentId ?? '', title: one.title, storage: one.storage }))
  }

  /** The fake as `fetch`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    )
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/wiki\/api\/v2/, '')
    this.asked.push(`${method} ${path}`)
    const expected = `Basic ${Buffer.from(`${this.email}:${this.token}`).toString('base64')}`
    if (
      url.origin !== FAKE_SITE ||
      !url.pathname.startsWith('/wiki/api/v2/') ||
      new Headers(init?.headers).get('authorization') !== expected
    )
      return error(401, 'UNAUTHORIZED', 'Unauthorized')
    if (this.limits > 0) {
      this.limits--
      return error(429, 'TOO_MANY_REQUESTS', 'Rate limit exceeded', { 'retry-after': '1' })
    }
    const refusal = this.refusals.shift()
    if (refusal !== undefined) return error(400, refusal, `refused: ${refusal}`)
    const query = url.searchParams
    if (method === 'GET' && path === '/pages') return this.listing(path, query, () => true)
    let match = /^\/spaces\/(\d+)\/pages$/.exec(path)
    if (method === 'GET' && match) {
      const space = match[1] as string
      if (!this.spaces.has(space)) return error(404, 'NOT_FOUND', 'Not Found')
      return this.listing(path, query, (page) => page.spaceId === space)
    }
    if (method === 'GET' && path === '/spaces') {
      const keys = (query.get('keys') ?? '').split(',').filter(Boolean)
      const all = [...this.spaces.values()]
        .filter((one) => keys.length === 0 || keys.includes(one.key))
        .map((one) => ({
          id: one.id,
          key: one.key,
          name: one.name,
          type: 'global',
          status: 'current',
        }))
      return this.paged(path, query, all)
    }
    match = /^\/pages\/(\d+)$/.exec(path)
    if (method === 'GET' && match) {
      const page = this.pages.get(match[1] as string)
      if (!page?.readable) return error(404, 'NOT_FOUND', 'Not Found')
      return json(this.shape(page, query.get('body-format') === 'storage'))
    }
    if (method === 'POST' && path === '/pages') {
      return this.create(
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {},
      )
    }
    return error(404, 'NOT_FOUND', `no ${method} ${path}`)
  }

  private listing(path: string, query: URLSearchParams, where: (page: Page) => boolean): Response {
    const status = query.get('status') ?? 'current'
    const pages = [...this.pages.values()]
      .filter((page) => page.readable && page.status === status && where(page))
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map((page) => this.shape(page, false))
    return this.paged(path, query, pages)
  }

  /** A listing's answer, a page of it at a time, the next named in `_links.next` as Confluence does. */
  private paged(path: string, query: URLSearchParams, all: unknown[]): Response {
    const limit = Math.min(Number(query.get('limit')) || 25, this.most)
    // ASSUMED: a cursor is opaque; this one is the offset, encoded so nothing reads it as a number.
    const cursor = query.get('cursor')
    const from = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) || 0 : 0
    const results = all.slice(from, from + limit)
    const links: Record<string, string> = { base: `${FAKE_SITE}/wiki` }
    if (from + limit < all.length) {
      const next = new URLSearchParams(query)
      next.set('cursor', Buffer.from(String(from + limit)).toString('base64url'))
      links.next = `/wiki/api/v2${path}?${next}`
    }
    return json({ results, _links: links })
  }

  private create(body: Record<string, unknown>): Response {
    const spaceId = String(body.spaceId ?? '')
    const parentId = String(body.parentId ?? '')
    const parent = this.pages.get(parentId)
    const content = body.body as { representation?: string; value?: string } | undefined
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!this.spaces.has(spaceId)) return error(400, 'INVALID_REQUEST_PARAMETER', 'spaceId')
    if (!parent?.readable || parent.spaceId !== spaceId)
      return error(404, 'NOT_FOUND', 'Parent page not found')
    if (title === '') return error(400, 'INVALID_REQUEST_PARAMETER', 'title')
    if (content?.representation !== 'storage' || typeof content.value !== 'string')
      return error(400, 'INVALID_REQUEST_PARAMETER', 'body')
    // ASSUMED code: Confluence keeps a page's title unique in its space.
    if (
      [...this.pages.values()].some(
        (one) => one.spaceId === spaceId && one.status === 'current' && one.title === title,
      )
    )
      return error(400, 'BAD_REQUEST', `A page with this title already exists: ${title}`)
    const id = this.page(title, content.value, {
      space: this.spaces.get(spaceId)?.key as string,
      parent: parentId,
    })
    const page = this.must(id)
    page.saved = true
    return json(this.shape(page, true))
  }

  private shape(page: Page, withBody: boolean): Record<string, unknown> {
    const space = this.spaces.get(page.spaceId)
    return {
      id: page.id,
      status: page.status,
      title: page.title,
      spaceId: page.spaceId,
      parentId: page.parentId,
      parentType: page.parentId ? 'page' : null,
      authorId: 'account-fake',
      createdAt: new Date(page.edited).toISOString(),
      version: {
        number: page.version,
        createdAt: new Date(page.edited).toISOString(),
        message: '',
        minorEdit: false,
        authorId: 'account-fake',
      },
      body: withBody ? { storage: { value: page.storage, representation: 'storage' } } : {},
      _links: {
        webui: `/spaces/${space?.key ?? 'ENG'}/pages/${page.id}/${encodeURIComponent(page.title).replace(/%20/g, '+')}`,
        editui: `/pages/resumedraft.action?draftId=${page.id}`,
        tinyui: `/x/${page.id}`,
      },
    }
  }

  private must(id: string): Page {
    const page = this.pages.get(id)
    if (!page) throw new Error(`the fake has no ${id}`)
    return page
  }

  /** The next edit's time: a second on, as Confluence keeps it to the millisecond. */
  private tick(): number {
    this.clock += 1_000
    return this.clock
  }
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
  title: string,
  headers: Record<string, string> = {},
): Response {
  return json({ errors: [{ status, code, title, detail: null }] }, status, headers)
}
