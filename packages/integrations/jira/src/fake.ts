import { createHmac } from 'node:crypto'
import type { FarEnd, Shown } from '@tade/integrations-core/conformance'
import { documentOf, wordsOf } from './adf.ts'
import { type Json, obj } from './api.ts'
import { JiraIntegration } from './index.ts'

// A fake Jira Cloud site: the REST API (v3) the integration calls, in memory,
// answering `fetch` in the shapes Atlassian documents, and the webhooks a
// site admin's webhook sends, signed — so the suites run against Jira's words
// and never a real site, account or token (Amir's rule, 2026-12-09).
//
// What it follows, from Atlassian's reference:
// - Basic auth, `email:api_token`; anything else is `401`.
// - `GET /myself`, `GET /user?accountId=` (`404` for nobody), with
//   `accountType` `atlassian` | `app` | `customer`.
// - Comments: `POST /issue/{id}/comment` with an ADF `body` and `properties`,
//   `PUT /issue/{id}/comment/{cid}`, `GET /issue/{id}/comment/{cid}`,
//   `GET /issue/{id}/comment?expand=properties` (`comments`, newest first
//   with `orderBy=-created`), `PUT /comment/{cid}/properties/{key}`.
// - `GET /issue/{id}?fields=…` with `fields.status.statusCategory.key`
//   `new` | `indeterminate` | `done`; `GET`/`POST /issue/{id}/transitions`;
//   `GET /issue/{id}/changelog` (`values`, `isLast`).
// - Errors as `{ errorMessages, errors }`; a rate limit as `429` with
//   `Retry-After` in seconds.
// - A webhook as `{ timestamp, webhookEvent, … }` with `X-Hub-Signature:
//   sha256=<hex>` over the raw body under the webhook's secret, and
//   `X-Atlassian-Webhook-Identifier` the same on a retry.
// - `GET /mypermissions?permissions=ADMINISTER` (`havePermission`), and a
//   webhook registered by an admin: `POST /rest/webhooks/1.0/webhook` with
//   `name`, `url`, `events` and `secret` (`403` for anybody else), listed by
//   `GET` there (`webhooks`). Whether the account is an admin is `admin`.
//
// **Unproven, because only a real site can show it** — marked `ASSUMED`:
// - that a webhook's comment body is ADF (older sites send wiki markup; the
//   integration reads both);
// - that `expand=properties` on a comment list carries each comment's
//   entity properties as `properties: [{ key, value }]`;
// - that an assignee change item carries account ids in `from`/`to`;
// - the signature header's name and shape for a site admin's webhook.

export const SITE = 'https://tade-fake.atlassian.net'
export const HOST = 'tade-fake.atlassian.net'
export const EMAIL = 'tade@example.test'
export const TOKEN = 'ATATT-fake-token'
export const SECRET = 'jira-fake-webhook-secret'
export const TADE = 'acc-tade-0001'
export const PERSON = 'acc-amir-0001'
export const STRANGER = 'acc-bea-0002'
export const CUSTOMER = 'acc-cust-0003'

const PEOPLE: Record<string, { displayName: string; accountType: string; email?: string }> = {
  [TADE]: { displayName: 'Tade', accountType: 'atlassian', email: EMAIL },
  [PERSON]: { displayName: 'Amir', accountType: 'atlassian', email: 'amir@example.test' },
  [STRANGER]: { displayName: 'Bea', accountType: 'atlassian' },
  [CUSTOMER]: { displayName: 'A customer', accountType: 'customer' },
}

/** Jira's webhook signature over a raw body: `sha256=` and the HMAC-SHA256 under the secret (`ASSUMED`). */
export function jiraSignature(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

interface Comment {
  id: string
  author: string
  body: Json
  created: number
  edits: number
  properties: Map<string, unknown>
}

interface Issue {
  id: string
  key: string
  summary: string
  description: Json
  category: 'new' | 'indeterminate' | 'done'
  assignee: string | null
  comments: Comment[]
  history: { id: string; author: string; items: Json[] }[]
}

/** A delivery as the site sends it: its raw body and headers. */
export interface Delivery {
  body: string
  headers: Record<string, string>
}

export class FakeJira {
  readonly issues = new Map<string, Issue>()
  /** Every request it answered, as `METHOD /path`. */
  readonly asked: string[] = []
  /** Where it sends its webhooks. */
  deliver: (delivery: Delivery) => void = () => {}
  /** Whether the account Tade is administers the site, which registering a webhook needs. */
  admin = true
  /** The webhooks an admin registered, as Jira keeps them. */
  readonly webhooks: Array<{ name: string; url: string; events: string[]; secret: string }> = []
  private next = 10_000
  private clock = Date.parse('2026-12-01T09:00:00Z')
  private refusals: string[] = []
  private limits = 0
  private last: Delivery | null = null

  /** The integration, talking to this fake. */
  integration(): JiraIntegration {
    return new JiraIntegration({
      site: SITE,
      email: EMAIL,
      token: TOKEN,
      account: TADE,
      api: { fetch: this.fetch, sleep: async () => {} },
    })
  }

  /** Somebody opens an issue; answers its id. */
  open(
    summary = 'Refund webhook test is flaky',
    description = 'It fails one run in five.',
  ): string {
    const id = String(this.next++)
    this.issues.set(id, {
      id,
      key: `ENG-${id}`,
      summary,
      description: documentOf({ text: description }),
      category: 'new',
      assignee: null,
      comments: [],
      history: [],
    })
    return id
  }

  /** Somebody comments on an issue, mentioning Tade where `mention`; answers the comment's id. */
  comment(issue: string, text: string, as = PERSON, mention = false): string {
    const body = documentOf({ text, ...(mention ? { mention: TADE } : {}) })
    return this.commented(this.must(issue), as, body, new Map())
  }

  /** The person writes to Tade in a new issue's comments; answers the issue. */
  mention(text: string, as = PERSON): string {
    const issue = this.open()
    this.comment(issue, text, as, true)
    return issue
  }

  /** Somebody changes who the issue is assigned to. */
  assign(issue: string, to: string | null, by = PERSON): void {
    const one = this.must(issue)
    const item = {
      field: 'assignee',
      fieldtype: 'jira',
      fieldId: 'assignee',
      from: one.assignee,
      fromString: one.assignee ? (PEOPLE[one.assignee]?.displayName ?? null) : null,
      to,
      toString: to ? (PEOPLE[to]?.displayName ?? null) : null,
    }
    one.assignee = to
    const history = { id: String(this.next++), author: by, items: [item] }
    one.history.push(history)
    this.send({
      timestamp: this.tick(),
      webhookEvent: 'jira:issue_updated',
      issue_event_type_name: 'issue_assigned',
      user: this.person(by),
      issue: this.issueShape(one),
      changelog: { id: history.id, items: [item] },
    })
  }

  /** The person picks one of the options on a comment of Tade's: a reply with its label. */
  choose(comment: string, value: string, as = PERSON): void {
    for (const issue of this.issues.values()) {
      const one = issue.comments.find((c) => c.id === comment)
      if (!one) continue
      const options = obj(one.properties.get('tade'))?.options
      const picked = (Array.isArray(options) ? options : [])
        .map((o) => obj(o))
        .find((o) => o?.value === value)
      if (!picked || typeof picked.label !== 'string')
        throw new Error(`the fake has no option ${value} on ${comment}`)
      this.comment(issue.id, picked.label, as)
      return
    }
    throw new Error(`the fake has no comment ${comment}`)
  }

  /** Delivers the last webhook again, as the site's own retry does. */
  again(): void {
    if (this.last) this.deliver(this.last)
  }

  /** Tade's own comments on an issue, oldest first. */
  shownIn(issue: string): Shown[] {
    return this.must(issue)
      .comments.filter((c) => c.author === TADE)
      .map((c) => {
        const options = obj(c.properties.get('tade'))?.options
        return {
          external: c.id,
          text: wordsOf(c.body, TADE),
          edits: c.edits,
          buttons: (Array.isArray(options) ? options : [])
            .map((o) => obj(o)?.value)
            .filter((v): v is string => typeof v === 'string'),
        }
      })
  }

  /** How the issue's status draws the work: in progress is working, done is closed. */
  progressIn(issue: string): 'working' | 'closed' | null {
    const category = this.must(issue).category
    return category === 'indeterminate' ? 'working' : category === 'done' ? 'closed' : null
  }

  refuseNext(word: string): void {
    this.refusals.push(word)
  }

  limitNext(n = 1): void {
    this.limits += n
  }

  /** The fake as `fetch`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    )
    const method = (init?.method ?? 'GET').toUpperCase()
    // The webhook API is not under api/3: kept whole, so it routes by its own path.
    const path = url.pathname.startsWith('/rest/webhooks/')
      ? url.pathname
      : url.pathname.replace(/^\/rest\/api\/3/, '')
    this.asked.push(`${method} ${path}`)
    const auth = new Headers(init?.headers).get('authorization')
    if (auth !== `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`)
      return answer(401, {
        errorMessages: ['Client must be authenticated to access this resource.'],
      })
    if (this.limits > 0) {
      this.limits--
      return answer(429, { errorMessages: ['Rate limit exceeded.'] }, { 'retry-after': '1' })
    }
    const refusal = this.refusals.shift()
    if (refusal !== undefined) return answer(400, { errorMessages: [refusal], errors: {} })
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : {}
    return this.route(method, path, url.searchParams, body)
  }

  private route(method: string, path: string, query: URLSearchParams, body: Json): Response {
    if (method === 'GET' && path === '/myself') return answer(200, this.person(TADE))
    if (method === 'GET' && path === '/mypermissions')
      return answer(200, {
        permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission: this.admin } },
      })
    if (path === '/rest/webhooks/1.0/webhook') {
      if (!this.admin)
        return answer(403, { errorMessages: ['Only Jira administrators can manage webhooks.'] })
      if (method === 'GET')
        return answer(
          200,
          this.webhooks.map((one, i) => ({
            ...one,
            self: `${SITE}/rest/webhooks/1.0/webhook/${i + 1}`,
          })),
        )
      if (method === 'POST') {
        const one = {
          name: String(body.name ?? ''),
          url: String(body.url ?? ''),
          events: Array.isArray(body.events) ? body.events.map(String) : [],
          secret: String(body.secret ?? ''),
        }
        this.webhooks.push(one)
        return answer(201, {
          ...one,
          self: `${SITE}/rest/webhooks/1.0/webhook/${this.webhooks.length}`,
        })
      }
    }
    if (method === 'GET' && path === '/user') {
      const id = query.get('accountId') ?? ''
      return PEOPLE[id] ? answer(200, this.person(id)) : missing()
    }
    let match = /^\/comment\/([^/]+)\/properties\/([^/]+)$/.exec(path)
    if (method === 'PUT' && match) {
      const comment = this.commentOf(match[1] as string)
      if (!comment) return missing()
      comment.properties.set(match[2] as string, body)
      return new Response(null, { status: 200 })
    }
    match = /^\/issue\/([^/]+)(\/.*)?$/.exec(path)
    const issue = match ? this.issues.get(decodeURIComponent(match[1] as string)) : undefined
    if (!match || !issue) return missing()
    const rest = match[2] ?? ''
    if (method === 'GET' && rest === '') return answer(200, this.issueShape(issue))
    if (rest === '/comment' && method === 'POST') {
      const properties = new Map<string, unknown>()
      for (const one of Array.isArray(body.properties) ? body.properties : []) {
        const p = obj(one)
        if (typeof p?.key === 'string') properties.set(p.key, p.value)
      }
      const id = this.commented(issue, TADE, obj(body.body) ?? {}, properties)
      return answer(201, this.commentShape(this.commentOf(id) as Comment, false))
    }
    if (rest === '/comment' && method === 'GET') {
      const expand = (query.get('expand') ?? '').split(',').includes('properties')
      const comments = [...issue.comments].sort((a, b) =>
        query.get('orderBy') === '-created' ? b.created - a.created : a.created - b.created,
      )
      return answer(200, {
        startAt: 0,
        maxResults: 100,
        total: comments.length,
        comments: comments.map((c) => this.commentShape(c, expand)),
      })
    }
    match = /^\/comment\/([^/]+)$/.exec(rest)
    if (match) {
      const comment = issue.comments.find((c) => c.id === match?.[1])
      if (!comment) return missing()
      if (method === 'GET') return answer(200, this.commentShape(comment, false))
      if (method === 'PUT') {
        comment.body = obj(body.body) ?? comment.body
        comment.edits++
        return answer(200, this.commentShape(comment, false))
      }
    }
    if (rest === '/transitions' && method === 'GET')
      return answer(200, {
        transitions: [
          { id: '11', name: 'To Do', to: { statusCategory: { key: 'new' } } },
          { id: '21', name: 'In Progress', to: { statusCategory: { key: 'indeterminate' } } },
          { id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } },
        ],
      })
    if (rest === '/transitions' && method === 'POST') {
      const id = obj(body.transition)?.id
      const to = id === '11' ? 'new' : id === '21' ? 'indeterminate' : id === '31' ? 'done' : null
      if (to === null) return answer(400, { errorMessages: ['Transition id is not valid.'] })
      issue.category = to
      return new Response(null, { status: 204 })
    }
    if (rest === '/changelog' && method === 'GET') {
      const start = Number(query.get('startAt') ?? 0)
      const most = Number(query.get('maxResults') ?? 100)
      const values = issue.history.slice(start, start + most).map((h) => ({
        id: h.id,
        author: this.person(h.author),
        items: h.items,
      }))
      return answer(200, {
        startAt: start,
        maxResults: most,
        total: issue.history.length,
        isLast: start + most >= issue.history.length,
        values,
      })
    }
    return answer(400, { errorMessages: [`no ${method} ${path}`] })
  }

  private commented(
    issue: Issue,
    as: string,
    body: Json,
    properties: Map<string, unknown>,
  ): string {
    const comment: Comment = {
      id: String(this.next++),
      author: as,
      body,
      created: this.tick(),
      edits: 0,
      properties,
    }
    issue.comments.push(comment)
    // Tade's own comments are delivered too, as a real site's are: the integration drops its own.
    this.send({
      timestamp: comment.created,
      webhookEvent: 'comment_created',
      comment: this.commentShape(comment, false),
      issue: this.issueShape(issue),
    })
    return comment.id
  }

  private send(payload: Json): void {
    const body = JSON.stringify(payload)
    this.last = {
      body,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature': jiraSignature(SECRET, body),
        'x-atlassian-webhook-identifier': String(this.next++),
      },
    }
    this.deliver(this.last)
  }

  private person(id: string): Json {
    const one = PEOPLE[id]
    return {
      accountId: id,
      accountType: one?.accountType ?? 'atlassian',
      displayName: one?.displayName ?? id,
      active: true,
      ...(one?.email ? { emailAddress: one.email } : {}),
    }
  }

  private issueShape(issue: Issue): Json {
    return {
      id: issue.id,
      key: issue.key,
      self: `${SITE}/rest/api/3/issue/${issue.id}`,
      fields: {
        summary: issue.summary,
        description: issue.description,
        project: { id: '10000', key: 'ENG', name: 'Engineering' },
        assignee: issue.assignee ? this.person(issue.assignee) : null,
        status: {
          name: { new: 'To Do', indeterminate: 'In Progress', done: 'Done' }[issue.category],
          statusCategory: { key: issue.category },
        },
      },
    }
  }

  private commentShape(comment: Comment, properties: boolean): Json {
    return {
      id: comment.id,
      author: this.person(comment.author),
      body: comment.body,
      created: new Date(comment.created).toISOString(),
      updated: new Date(comment.created).toISOString(),
      ...(properties
        ? { properties: [...comment.properties].map(([key, value]) => ({ key, value })) }
        : {}),
    }
  }

  private commentOf(id: string): Comment | undefined {
    for (const issue of this.issues.values()) {
      const found = issue.comments.find((c) => c.id === id)
      if (found) return found
    }
    return undefined
  }

  private must(id: string): Issue {
    const issue = this.issues.get(id)
    if (!issue) throw new Error(`the fake has no issue ${id}`)
    return issue
  }

  private tick(): number {
    this.clock += 1_000
    return this.clock
  }
}

function answer(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function missing(): Response {
  return answer(404, {
    errorMessages: ['Issue does not exist or you do not have permission to see it.'],
    errors: {},
  })
}

/** The door a far end hands each delivery to: `@tade/web`'s `checkDelivery('jira', …)` in the suites. */
export type Door = (delivery: {
  header: (name: string) => string | null
  raw: Buffer
  secret: string
  now: number
}) => { ok: boolean }

/** The fake site as the suite's far end, every delivery through `door` before the integration reads it. */
export function jiraFarEnd(door: Door): FarEnd & { fake: FakeJira } {
  const fake = new FakeJira()
  const integration = fake.integration()
  return {
    fake,
    integration,
    person: `${HOST}:${PERSON}`,
    stranger: `${HOST}:${STRANGER}`,
    listen: async (hear) => {
      fake.deliver = (delivery) => {
        const checked = door({
          header: (name) => delivery.headers[name] ?? null,
          raw: Buffer.from(delivery.body),
          secret: SECRET,
          now: Date.now(),
        })
        if (!checked.ok) throw new Error('the door refused a delivery the fake signed')
        for (const envelope of integration.read(delivery.body).envelopes) hear(envelope)
      }
      return async () => {
        fake.deliver = () => {}
      }
    },
    direct: async (text) => {
      fake.mention(text)
    },
    reply: async (at, text, as) => {
      fake.comment(at.thread, text, as === 'stranger' ? STRANGER : PERSON)
    },
    stop: async (at) => {
      // Taking the work back is assigning the issue away from Tade: it was given first.
      fake.assign(at.thread, TADE)
      fake.assign(at.thread, PERSON)
    },
    press: async (on, value) => {
      fake.choose(on.external, value)
    },
    again: async () => fake.again(),
    shown: async (at) => fake.shownIn(at.thread),
    progress: async (at) => fake.progressIn(at.thread),
    refuseNext: (word) => fake.refuseNext(word),
    close: async () => {},
  }
}
