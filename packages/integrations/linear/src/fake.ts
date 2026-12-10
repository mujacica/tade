import { createHmac, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { ConversationRef, PlanStep, Progress, Receipt } from '@tade/integrations-core'
import type { FarEnd, Shown } from '@tade/integrations-core/conformance'
import type { LinearAuth } from './api.ts'
import { LinearIntegration } from './index.ts'

// A fake Linear, for testing Tade's Linear end without a real workspace, app or
// token (Amir's rule, 2026-12-09: no real subscriptions or keys in testing).
//
// It follows Linear's documented shapes, read 2026-12-10 — the agent pages
// (agents, agent-interaction, agent-signals, agent-best-practices), the webhook
// page, and the GraphQL schema (`packages/sdk/src/schema.graphql` of
// linear/linear):
//   - **GraphQL**: `POST /graphql`, `Authorization: Bearer <token>`; an answer
//     is `{data}` or `{errors: [{message, extensions: {type, code}}]}`; a rate
//     limit is **HTTP 400** with `RATELIMITED` and the reset in
//     `X-RateLimit-Requests-Reset`, epoch milliseconds.
//   - **The app's token**: `POST /oauth/token` with `grant_type=client_credentials`,
//     its client id and secret, answered `{access_token, token_type,
//     expires_in, scope}`.
//   - **`agentActivityCreate(input)`**: `agentSessionId`, `content` (`type` ∈
//     thought|action|elicitation|response|error, with a `body`; `prompt` is the
//     person's and refused), `ephemeral` (thought and action only, replaced by
//     the next activity), `signal` and `signalMetadata` (`select` with
//     `options: [{label, value}]` on an elicitation).
//   - **`agentSessionUpdate(id, input)`**: `plan`, 1 to 100 entries of exactly
//     `content` and `status` (pending|inProgress|completed|canceled), replaced
//     whole; `externalUrls` replacing the links, or `addedExternalUrls` /
//     `removedExternalUrls`, never both kinds at once.
//   - **`issue(id)`** with its state's `type` and its team's states, and
//     **`issueUpdate(id, input: {stateId})`**; `viewer`, and `users(filter)`.
//   - **Deliveries**: `AgentSessionEvent`, `created` or `prompted`, signed
//     `Linear-Signature` (hex HMAC-SHA256 of the raw body with the webhook's
//     secret), with `Linear-Delivery`, `Linear-Event` and the body's
//     `webhookTimestamp` in milliseconds.
//
// **What it cannot prove** is anything only Linear decides, and it marks its
// guesses `ASSUMED`: the error codes Linear's documentation does not name; how
// a session's state follows from its activities (documented only as "derived");
// what a prompt holds when the person picks an option (its label here) and when
// they press Stop (an empty body here); that a mention's words are the session's
// root comment where no activity comes with `created`; the shape of
// `promptContext` beyond the tags the documentation names; and Linear's real
// limits, latency and retries.

export const ORG = 'org-fake-0001'
export const APP_USER = 'user-app-tade'
export const PERSON = 'user-amir-0001'
export const STRANGER = 'user-bea-0002'
export const TEAM = 'team-eng-0001'
export const CLIENT_ID = 'fakeclientid0000000000000001'
export const CLIENT_SECRET = 'fake-client-secret'
export const SIGNING = 'lin_wh_fake_signing_secret'

/** The signature Linear puts on a delivery (`Linear-Signature`): hex HMAC-SHA256 of the raw body. */
export function linearSignature(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

/** The team's workflow states, out of order, as nothing promises they come in order. */
export const STATES = [
  { id: 'state-review', name: 'In Review', type: 'started', position: 3 },
  { id: 'state-triage', name: 'Triage', type: 'triage', position: 0 },
  { id: 'state-todo', name: 'Todo', type: 'unstarted', position: 1 },
  { id: 'state-doing', name: 'In Progress', type: 'started', position: 2 },
  { id: 'state-done', name: 'Done', type: 'completed', position: 4 },
] as const

interface FakeIssue {
  id: string
  identifier: string
  title: string
  description: string
  stateId: string
}

export interface FakeActivity {
  id: string
  type: string
  body: string
  ephemeral: boolean
  signal: string | null
  options: { label: string; value: string }[]
  /** Who said it: the app's user, or a person's. */
  user: string
}

interface FakeSession {
  id: string
  issue: FakeIssue
  creator: string
  comment: { id: string; body: string } | null
  plan: { content: string; status: string }[] | null
  urls: { label: string; url: string }[]
  activities: FakeActivity[]
  stopped: boolean
}

export interface FakeLinearOptions {
  /** How long a minted token lasts, in seconds: thirty days, as Linear says of its client-credentials tokens (`ASSUMED`). */
  tokenSeconds?: number
}

type Json = Record<string, unknown>

const obj = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null

const PLAN_STATUS = new Set(['pending', 'inProgress', 'completed', 'canceled'])
const AGENT_TYPES = new Set(['thought', 'action', 'elicitation', 'response', 'error'])
const NAMES: Record<string, string> = { [PERSON]: 'Amir', [STRANGER]: 'Bea', [APP_USER]: 'Tade' }

/** A GraphQL error as Linear answers one: `ASSUMED` codes where its documentation names none. */
function failure(message: string, code: string, type = 'invalid input'): Json {
  return { data: null, errors: [{ message, extensions: { code, type } }] }
}

export class FakeLinear {
  private readonly http: Server
  private readonly opts: FakeLinearOptions
  url = ''
  /** Where deliveries go: the server's door, or a test's listener. */
  webhook: string | null = null
  readonly signing = SIGNING
  private readonly tokens = new Map<string, number>()
  readonly sessions = new Map<string, FakeSession>()
  private made = 0
  private refusing: string | null = null
  private limiting = 0
  /** The newest delivery, as it was last sent: what a test hands `read` where no door listens. */
  last: Json | null = null
  /** Every operation asked of it, by the root field it named, in order. */
  readonly calls: string[] = []

  constructor(opts: FakeLinearOptions = {}) {
    this.opts = opts
    this.http = createServer((req, res) => void this.route(req, res))
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.http.listen(0, '127.0.0.1', () => resolve()))
    const address = this.http.address()
    this.url = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
    return this
  }

  async close(): Promise<void> {
    this.http.closeAllConnections()
    await new Promise((resolve) => this.http.close(resolve))
  }

  /** The integration, pointed here, as the app with its client credentials unless told otherwise. */
  integration(auth: LinearAuth = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }) {
    return new LinearIntegration({
      auth,
      api: { graphql: `${this.url}/graphql`, token: `${this.url}/oauth/token` },
    })
  }

  /** A token Linear takes, for an integration handed one as it is. */
  token(): string {
    const token = `lin_oauth_fake_${++this.made}`
    this.tokens.set(token, Date.now() + 86_400_000)
    return token
  }

  /** Every token it minted stops being good, as one past its time is. */
  expire(): void {
    for (const token of this.tokens.keys()) this.tokens.set(token, 0)
  }

  /** The next write is refused with this word. */
  refuseNext(word: string): void {
    this.refusing = word
  }

  /** The next `times` calls are rate limited. */
  limit(times: number): void {
    this.limiting = times
  }

  private next(prefix: string): string {
    return `${prefix}-${++this.made}`
  }

  // --- the people in it ---

  private issue(title: string, description = ''): FakeIssue {
    const n = ++this.made
    return {
      id: `issue-${n}`,
      identifier: `ENG-${n}`,
      title,
      description,
      stateId: 'state-todo',
    }
  }

  private open(issue: FakeIssue, creator: string, comment: string | null): FakeSession {
    const session: FakeSession = {
      id: this.next('session'),
      issue,
      creator,
      comment: comment === null ? null : { id: this.next('comment'), body: comment },
      plan: null,
      urls: [],
      activities: [],
      stopped: false,
    }
    this.sessions.set(session.id, session)
    return session
  }

  /** Somebody mentions Tade in a comment on a new issue: a session, `created`. */
  async mention(
    text: string,
    by = PERSON,
    title = 'The refund webhook test is flaky',
  ): Promise<FakeSession> {
    const session = this.open(this.issue(title), by, text)
    await this.deliver('created', session)
    return session
  }

  /** Somebody delegates a new issue to Tade: a session with no comment, `created`. */
  async delegate(title: string, description: string, by = PERSON): Promise<FakeSession> {
    const session = this.open(this.issue(title, description), by, null)
    await this.deliver('created', session)
    return session
  }

  /** Somebody says more in a session: a `prompt`, `prompted`. */
  async prompt(session: string, body: string, by = PERSON, signal: string | null = null) {
    const one = this.sessions.get(session)
    if (!one) throw new Error(`there is no session ${session}`)
    const activity: FakeActivity = {
      id: this.next('activity'),
      type: 'prompt',
      body,
      ephemeral: false,
      signal,
      options: [],
      user: by,
    }
    one.activities.push(activity)
    if (signal === 'stop') one.stopped = true
    await this.deliver('prompted', one, activity)
    return activity
  }

  /** Somebody presses Stop on a session: a prompt with the `stop` signal and nothing in it (`ASSUMED`). */
  pressStop(session: string, by = PERSON) {
    return this.prompt(session, '', by, 'stop')
  }

  /** The person picks one of an elicitation's options: its label as their prompt (`ASSUMED`). */
  choose(activity: string, value: string, by = PERSON) {
    for (const session of this.sessions.values()) {
      const asked = session.activities.find((one) => one.id === activity)
      const option = asked?.options.find((one) => one.value === value)
      if (asked && option) return this.prompt(session.id, option.label, by)
    }
    throw new Error(`there is no option ${value} on ${activity}`)
  }

  /** The newest delivery, sent again as Linear's own retry would: stamped afresh, so it verifies. */
  async again(): Promise<void> {
    if (this.last) await this.send({ ...this.last, webhookTimestamp: Date.now() })
  }

  private payloadOf(action: string, session: FakeSession, activity?: FakeActivity): Json {
    const issue = session.issue
    const user = (id: string) => ({
      id,
      name: NAMES[id] ?? id,
      email: `${id}@example.test`,
      url: `https://linear.app/fake/profiles/${id}`,
    })
    return {
      type: 'AgentSessionEvent',
      action,
      createdAt: new Date().toISOString(),
      organizationId: ORG,
      oauthClientId: CLIENT_ID,
      appUserId: APP_USER,
      webhookId: 'webhook-fake-1',
      webhookTimestamp: Date.now(),
      agentSession: {
        id: session.id,
        appUserId: APP_USER,
        organizationId: ORG,
        issueId: issue.id,
        issue: {
          id: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          description: issue.description,
          url: `https://linear.app/fake/issue/${issue.identifier}`,
          teamId: TEAM,
          team: { id: TEAM, key: 'ENG', name: 'Engineering' },
        },
        ...(session.comment
          ? {
              commentId: session.comment.id,
              comment: {
                id: session.comment.id,
                body: session.comment.body,
                userId: session.creator,
              },
            }
          : {}),
        creatorId: session.creator,
        creator: user(session.creator),
        status: this.statusOf(session),
        type: 'commentThread',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        url: `https://linear.app/fake/issue/${issue.identifier}#agent-session-${session.id}`,
      },
      ...(action === 'created'
        ? {
            // The tags the documentation names, abridged (`ASSUMED` beyond them).
            promptContext: [
              `<issue identifier="${issue.identifier}">`,
              `<title>${issue.title}</title>`,
              ...(issue.description ? [`<description>${issue.description}</description>`] : []),
              `<team name="Engineering"/>`,
              '</issue>',
              ...(session.comment
                ? [
                    `<primary-directive-thread comment-id="${session.comment.id}">`,
                    `<comment author="${NAMES[session.creator] ?? session.creator}">${session.comment.body}</comment>`,
                    '</primary-directive-thread>',
                  ]
                : []),
            ].join('\n'),
            previousComments: [],
            guidance: [],
          }
        : {}),
      ...(activity
        ? {
            agentActivity: {
              id: activity.id,
              agentSessionId: session.id,
              content: { type: 'prompt', body: activity.body },
              signal: activity.signal,
              userId: activity.user,
              user: user(activity.user),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          }
        : {}),
    }
  }

  private async deliver(action: string, session: FakeSession, activity?: FakeActivity) {
    const payload = this.payloadOf(action, session, activity)
    this.last = payload
    await this.send(payload)
  }

  private async send(payload: Json): Promise<void> {
    if (this.webhook === null) return
    const body = JSON.stringify(payload)
    await fetch(this.webhook, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'linear-signature': linearSignature(this.signing, body),
        'linear-delivery': randomUUID(),
        'linear-event': 'AgentSessionEvent',
        'user-agent': 'Linear-Webhook',
      },
      body,
    }).then((res) => res.body?.cancel())
  }

  // --- what the people see ---

  /**
   * How a session stands, from what was last said in it (`ASSUMED`: Linear
   * documents its states as derived, not how): nothing yet `pending`, a thought
   * or action `active`, a question `awaitingInput`, an answer `complete`, an
   * error `error`, and a Stop not yet answered `stopping`.
   */
  statusOf(session: FakeSession): string {
    const last = session.activities.at(-1)
    if (!last || last.type === 'prompt') return session.stopped ? 'stopping' : 'pending'
    if (last.type === 'elicitation') return 'awaitingInput'
    if (last.type === 'response') return 'complete'
    if (last.type === 'error') return 'error'
    return 'active'
  }

  /** Tade's activities in a session, oldest first: an ephemeral one only while nothing came after it. */
  shownIn(at: ConversationRef): Shown[] {
    const session = this.sessions.get(at.thread)
    if (!session) return []
    return session.activities
      .filter(
        (one, place, all) => one.user === APP_USER && (!one.ephemeral || place === all.length - 1),
      )
      .map((one) => ({
        external: one.id,
        text: one.body,
        edits: 0,
        buttons: one.options.map((option) => option.value),
      }))
  }

  /** Every activity in a session, the people's and Tade's, as kept. */
  activitiesIn(at: ConversationRef): readonly FakeActivity[] {
    return this.sessions.get(at.thread)?.activities ?? []
  }

  progressIn(at: ConversationRef): Progress | null {
    const session = this.sessions.get(at.thread)
    if (!session) return null
    const status = this.statusOf(session)
    if (status === 'pending') return null
    return status === 'active' || status === 'stopping' ? 'working' : 'idle'
  }

  planIn(at: ConversationRef): PlanStep[] | null {
    const plan = this.sessions.get(at.thread)?.plan
    if (!plan) return null
    const state: Record<string, PlanStep['state']> = {
      pending: 'pending',
      inProgress: 'doing',
      completed: 'done',
      canceled: 'dropped',
    }
    return plan.map((one) => ({ content: one.content, state: state[one.status] ?? 'pending' }))
  }

  linksIn(at: ConversationRef): { label: string; url: string }[] {
    return [...(this.sessions.get(at.thread)?.urls ?? [])]
  }

  /** The workflow state an issue is in now, by its type. */
  stateOf(issue: string): string | null {
    for (const session of this.sessions.values())
      if (session.issue.id === issue)
        return STATES.find((one) => one.id === session.issue.stateId)?.type ?? null
    return null
  }

  /** Put an issue in a state, as somebody in Linear would. */
  move(issue: string, state: string): void {
    for (const session of this.sessions.values())
      if (session.issue.id === issue) session.issue.stateId = state
  }

  // --- Linear's API ---

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/oauth/token') {
      const form = new URLSearchParams(raw)
      if (form.get('grant_type') !== 'client_credentials')
        return json(400, { error: 'unsupported_grant_type' })
      if (form.get('client_id') !== CLIENT_ID || form.get('client_secret') !== CLIENT_SECRET)
        return json(401, { error: 'invalid_client' })
      const seconds = this.opts.tokenSeconds ?? 2_592_000
      const token = `lin_oauth_fake_${++this.made}`
      this.tokens.set(token, Date.now() + seconds * 1000)
      return json(200, {
        access_token: token,
        token_type: 'Bearer',
        expires_in: seconds,
        scope: form.get('scope') ?? '',
      })
    }
    if (req.url !== '/graphql' || req.method !== 'POST') return json(404, { error: 'not_found' })
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    if ((this.tokens.get(bearer) ?? 0) < Date.now())
      return json(
        401,
        failure(
          'Authentication required, not authenticated',
          'AUTHENTICATION_ERROR',
          'authentication error',
        ),
      )
    if (this.limiting > 0) {
      this.limiting -= 1
      return json(400, failure('Rate limit exceeded', 'RATELIMITED', 'ratelimited'), {
        'x-ratelimit-requests-reset': String(Date.now() + 1_000),
      })
    }
    const asked = obj(JSON.parse(raw)) ?? {}
    const query = String(asked.query ?? '')
    const variables = obj(asked.variables) ?? {}
    const root =
      /\b(agentActivityCreate|agentSessionUpdate|issueUpdate|issue|viewer|users)\s*[({]/.exec(
        query,
      )?.[1]
    this.calls.push(root ?? 'unknown')
    const write =
      root === 'agentActivityCreate' || root === 'agentSessionUpdate' || root === 'issueUpdate'
    if (write && this.refusing !== null) {
      const word = this.refusing
      this.refusing = null
      return json(200, failure(word, word))
    }
    switch (root) {
      case 'viewer':
        return json(200, { data: { viewer: { id: APP_USER, organization: { id: ORG } } } })
      case 'users': {
        const id = String(variables.id ?? '')
        const nodes =
          NAMES[id] && id !== APP_USER
            ? [{ id, name: NAMES[id], displayName: NAMES[id]?.toLowerCase() }]
            : []
        return json(200, { data: { users: { nodes } } })
      }
      case 'issue': {
        const issue = [...this.sessions.values()].find(
          (one) => one.issue.id === variables.id,
        )?.issue
        if (!issue) return json(200, failure('Entity not found: Issue', 'INVALID_INPUT'))
        return json(200, {
          data: {
            issue: {
              id: issue.id,
              state: { type: STATES.find((one) => one.id === issue.stateId)?.type },
              team: {
                id: TEAM,
                states: {
                  nodes: STATES.filter((one) => one.type === 'started').map(({ id, position }) => ({
                    id,
                    position,
                  })),
                },
              },
            },
          },
        })
      }
      case 'issueUpdate': {
        const stateId = String(obj(variables.input)?.stateId ?? '')
        if (!STATES.some((one) => one.id === stateId))
          return json(200, failure('Invalid state', 'INVALID_INPUT'))
        const found = [...this.sessions.values()].some((one) => one.issue.id === variables.id)
        if (!found) return json(200, failure('Entity not found: Issue', 'INVALID_INPUT'))
        this.move(String(variables.id), stateId)
        return json(200, { data: { issueUpdate: { success: true } } })
      }
      case 'agentActivityCreate':
        return json(200, this.activity(obj(variables.input) ?? {}))
      case 'agentSessionUpdate':
        return json(200, this.update(String(variables.id ?? ''), obj(variables.input) ?? {}))
      default:
        return json(400, failure('Cannot query that field', 'GRAPHQL_VALIDATION_FAILED'))
    }
  }

  private activity(input: Json): Json {
    const session = this.sessions.get(String(input.agentSessionId ?? ''))
    if (!session) return failure('Entity not found: AgentSession', 'INVALID_INPUT')
    const content = obj(input.content) ?? {}
    const type = String(content.type ?? '')
    if (!AGENT_TYPES.has(type))
      return failure(`an agent may not create a ${type} activity`, 'INVALID_INPUT')
    const body = content.body
    if (type !== 'action' && (typeof body !== 'string' || body.trim() === ''))
      return failure('body must not be empty', 'INVALID_INPUT')
    if (input.ephemeral === true && type !== 'thought' && type !== 'action')
      return failure('only a thought or an action may be ephemeral', 'INVALID_INPUT')
    const metadata = obj(input.signalMetadata)
    const options: { label: string; value: string }[] = []
    if (input.signal === 'select') {
      if (type !== 'elicitation') return failure('select is for an elicitation', 'INVALID_INPUT')
      for (const one of Array.isArray(metadata?.options) ? metadata.options : []) {
        const option = obj(one)
        if (typeof option?.label !== 'string' || typeof option.value !== 'string')
          return failure('an option has a label and a value', 'INVALID_INPUT')
        options.push({ label: option.label, value: option.value })
      }
    }
    const activity: FakeActivity = {
      id: this.next('activity'),
      type,
      body: typeof body === 'string' ? body : '',
      ephemeral: input.ephemeral === true,
      signal: typeof input.signal === 'string' ? input.signal : null,
      options,
      user: APP_USER,
    }
    session.activities.push(activity)
    return { data: { agentActivityCreate: { success: true, agentActivity: { id: activity.id } } } }
  }

  private update(id: string, input: Json): Json {
    const session = this.sessions.get(id)
    if (!session) return failure('Entity not found: AgentSession', 'INVALID_INPUT')
    if (input.plan !== undefined) {
      const plan = input.plan
      if (!Array.isArray(plan) || plan.length < 1 || plan.length > 100)
        return failure('a plan has 1 to 100 entries', 'INVALID_INPUT')
      const entries: { content: string; status: string }[] = []
      for (const one of plan) {
        const entry = obj(one)
        if (
          entry === null ||
          Object.keys(entry).sort().join() !== 'content,status' ||
          typeof entry.content !== 'string' ||
          entry.content.length < 1 ||
          entry.content.length > 10_000 ||
          !PLAN_STATUS.has(String(entry.status))
        )
          return failure('a plan entry is exactly a content and a status', 'INVALID_INPUT')
        entries.push({ content: entry.content, status: String(entry.status) })
      }
      if (this.statusOf(session) !== 'error') session.plan = entries
    }
    const replacing = input.externalUrls !== undefined
    const adding = input.addedExternalUrls !== undefined || input.removedExternalUrls !== undefined
    if (replacing && adding)
      return failure(
        'externalUrls replaces the links; it cannot be combined with adding or removing',
        'INVALID_INPUT',
      )
    const urls = (value: unknown) =>
      (Array.isArray(value) ? value : []).map((one) => ({
        label: String(obj(one)?.label ?? ''),
        url: String(obj(one)?.url ?? ''),
      }))
    if (replacing) session.urls = urls(input.externalUrls)
    for (const one of urls(input.addedExternalUrls)) {
      const there = session.urls.find((link) => link.url === one.url)
      if (there) there.label = one.label
      else session.urls.push(one)
    }
    const removed = new Set(
      Array.isArray(input.removedExternalUrls) ? input.removedExternalUrls : [],
    )
    session.urls = session.urls.filter((one) => !removed.has(one.url))
    return { data: { agentSessionUpdate: { success: true } } }
  }
}

/**
 * The server's one door for a webhook delivery, as the far end hands it one:
 * `@tade/web`'s `checkDelivery('linear', …)`, which a test passes in, so the
 * fake never carries a second copy of the check.
 */
export type Door = (delivery: {
  header: (name: string) => string | null
  raw: Buffer
  secret: string
  now: number
}) => { ok: true; answer: Record<string, unknown> } | { ok: false }

/** The fake as the conformance suite plays it: signed deliveries to a listener that runs the door, then `read`. */
export async function linearFarEnd(
  over: { webhook: Door } & FakeLinearOptions,
): Promise<FarEnd & { fake: FakeLinear }> {
  const fake = await new FakeLinear(over).start()
  const listener = createServer()
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', () => resolve()))
  const address = listener.address()
  fake.webhook = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}/hooks/linear`
  const integration = fake.integration()
  const door = over.webhook
  return {
    fake,
    integration,
    person: `${ORG}:${PERSON}`,
    stranger: `${ORG}:${STRANGER}`,
    listen: async (hear) => {
      listener.on('request', (req, res) => {
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
        })
        req.on('end', () => {
          const headers: Record<string, string> = {}
          for (const [key, value] of Object.entries(req.headers))
            if (typeof value === 'string') headers[key] = value
          const checked = door({
            header: (name) => headers[name] ?? null,
            raw: Buffer.from(body),
            secret: fake.signing,
            now: Date.now(),
          })
          if (!checked.ok) {
            res.writeHead(401).end()
            return
          }
          res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify(checked.answer))
          for (const envelope of integration.read(body).envelopes) hear(envelope)
        })
      })
      return async () => {}
    },
    direct: async (text) => {
      await fake.mention(text)
    },
    reply: async (at, text, as) => {
      await fake.prompt(at.thread, text, as === 'stranger' ? STRANGER : PERSON)
    },
    stop: async (at) => {
      await fake.pressStop(at.thread)
    },
    press: async (on: Receipt, value) => {
      await fake.choose(on.external, value)
    },
    again: () => fake.again(),
    shown: async (at) => fake.shownIn(at),
    progress: async (at) => fake.progressIn(at),
    plan: async (at) => fake.planIn(at),
    links: async (at) => fake.linksIn(at),
    refuseNext: (word) => fake.refuseNext(word),
    close: async () => {
      await fake.close()
      listener.closeAllConnections()
      await new Promise((resolve) => listener.close(resolve))
    },
  }
}
