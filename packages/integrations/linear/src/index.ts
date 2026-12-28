import type {
  Connection,
  ConversationRef,
  Envelope,
  ExternalPerson,
  Integration,
  IntegrationCapabilities,
  PlanStep,
  Progress,
  Question,
  Read,
  Receipt,
  Said,
} from '@tade/integrations-core'
import { IntegrationRefused } from '@tade/integrations-core'
import { LinearApi, type LinearApiOptions, type LinearAuth } from './api.ts'
import { sessionEnvelope } from './events.ts'

export { AGENT_SCOPES, LinearApi, type LinearAuth } from './api.ts'
export {
  linearAgentInstallUrl,
  linearAgentMakeUrl,
  linearAgentManifest,
} from './manifest.ts'

// Linear, as an Integration (design §8.2): an agent session, two-way.
// Delegating an issue to Tade, or mentioning it, is a conversation with the
// person who did it; Tade answers in the session in Linear's own kinds of
// activity — a `thought` for how the work goes, a `response` for an answer, an
// `elicitation` for a question, with its options as Linear's `select` — keeps
// a task's plan as the session's own plan, links what it made (the pull
// request, the desk) as the session's external URLs, moves the issue to its
// team's first started state when the work starts, and hears Linear's Stop.
//
// **Webhooks only**: Linear has no socket. Its deliveries reach the server's
// one door (`/hooks/linear`, `@tade/web`'s `checkDelivery`, by
// `HOOK_SECRETS.linear`), which verifies the signature and the minute's window
// and answers inside Linear's five seconds; only what it verified is handed to
// `read`. **This never checks a signature itself.**
//
// **An activity cannot be edited** (`edit: false`): what a Slack message edited
// in place says, Linear draws apart — the plan's steps in the session's plan,
// its buttons with a `url` among the session's links — so a replacing say
// changes those and adds nothing to the conversation. Linear works out how a
// session stands from what was last said in it (`idle: false`): a question is
// waiting, an answer is done.
//
// **Unproven, because only a real workspace can show it**: everything the
// fake (`fake.ts`) marks `ASSUMED` — chiefly what a picked option comes back
// as, which is why a prompt is matched against the open question's labels and
// values both, and taken as words to it where it matches neither.

export interface LinearOptions {
  auth: LinearAuth
  /** Where Linear's API is, for a test that points it at a fake. */
  api?: LinearApiOptions
}

/** How many deliveries are remembered to drop a repeat by. */
const SEEN_MOST = 5_000

/** How many keys' receipts, issues and sessions are remembered; older ones are the caller's to have kept. */
const KEPT_MOST = 5_000

/** Linear's word for how a step of a plan stands. */
const STEP: Record<PlanStep['state'], string> = {
  pending: 'pending',
  doing: 'inProgress',
  done: 'completed',
  dropped: 'canceled',
}

/** The state types an issue is left in: already started, or finished one way or the other. */
const MOVED = new Set(['started', 'completed', 'canceled'])

/** A map that forgets the oldest once it holds `most`. */
class Remembered<V> {
  private readonly most: number
  private readonly map = new Map<string, V>()

  constructor(most: number) {
    this.most = most
  }

  get(key: string): V | undefined {
    return this.map.get(key)
  }

  set(key: string, value: V): void {
    this.map.delete(key)
    this.map.set(key, value)
    if (this.map.size > this.most) this.map.delete(this.map.keys().next().value as string)
  }

  delete(key: string): void {
    this.map.delete(key)
  }
}

const ACTIVITY = `mutation AgentActivityCreate($input: AgentActivityCreateInput!) {
  agentActivityCreate(input: $input) { success agentActivity { id } }
}`

const SESSION = `mutation AgentSessionUpdate($id: String!, $input: AgentSessionUpdateInput!) {
  agentSessionUpdate(id: $id, input: $input) { success }
}`

const ISSUE = `query IssueState($id: String!) {
  issue(id: $id) {
    id
    state { type }
    team { id states(filter: { type: { eq: "started" } }) { nodes { id position } } }
  }
}`

const MOVE = `mutation IssueStarted($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success }
}`

const VIEWER = `query Viewer { viewer { id organization { id } } }`

const USER = `query User($id: ID!) {
  users(filter: { id: { eq: $id } }, first: 1) { nodes { id name displayName email } }
}`

const obj = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

export class LinearIntegration implements Integration {
  readonly name = 'linear'
  readonly capabilities: IntegrationCapabilities
  readonly api: LinearApi
  private readonly seen = new Remembered<true>(SEEN_MOST)
  private readonly keys = new Remembered<Promise<Receipt>>(KEPT_MOST)
  /** The question open in each session: what it was, and its options. */
  private readonly asked = new Remembered<{
    external: string
    options: readonly { label: string; value: string }[]
  }>(KEPT_MOST)
  /** The links already on each session, so one is added once. */
  private readonly linked = new Remembered<Set<string>>(KEPT_MOST)
  /** Issues already moved to started, or found to be past it. */
  private readonly started = new Remembered<true>(KEPT_MOST)
  private me: Promise<{ user: string; organization: string }> | null = null

  constructor(opts: LinearOptions) {
    if ('token' in opts.auth && opts.auth.token.trim() === '')
      throw new Error('Linear’s app token is empty')
    if (
      'clientId' in opts.auth &&
      (opts.auth.clientId.trim() === '' || opts.auth.clientSecret.trim() === '')
    )
      throw new Error(
        'Linear’s app needs both its client ID and its client secret (its page on Linear, Settings › API › your app)',
      )
    this.api = new LinearApi(opts.auth, opts.api)
    this.capabilities = {
      ingress: 'webhook',
      conversation: true,
      plan: true,
      stop: true,
      commands: false,
      reread: false,
      tell: false,
      privately: false,
      pages: false,
      lookup: false,
      marks: false,
      presses: 'with-messages',
      edit: false,
      idle: false,
      identity: 'none',
      tickets: false,
      documents: false,
      install: 'oauth',
      // The first activity within ten seconds of `created`, or Linear shows the agent as unresponsive.
      ackWithin: 10_000,
      // "Follow-up activities … can still be sent for up to 30 minutes before the session is
      // considered stale … recoverable by sending another agent activity" (agent-best-practices).
      // A plan or a link (`agentSessionUpdate`) is not an activity, so it does not count.
      staleAfter: 30 * 60_000,
      why: {
        pages:
          'Linear has no page of an app’s own that Tade draws: a person’s accounts are on the desk (You › Accounts)',
        privately:
          'Linear shows everything said in an agent session to everybody who can see its issue: a sign-in button goes to the desk instead',
        edit: 'Linear’s agent activities cannot be changed once said: a task’s plan is the session’s own plan, and its links the session’s links',
        idle: 'Linear works out how a session stands from what was last said in it — a question is waiting, an answer is done — and has no state of its own to set',
        identity:
          'a Linear account is linked to a user on the server by its owner (`tade server people link`), never by what a session says; signing in with Linear is team mode (phase 6)',
        tickets:
          'work comes from Linear as a delegation or a mention in an agent session; reading issues as tickets to propose is intake’s Linear watch',
        documents: 'Linear’s documents are not read into the knowledge layer yet (phase 3)',
        commands:
          'Linear has no commands an app can take: everything said to Tade there is a mention or a delegation in an agent session',
        tell: 'Linear has no place for one person alone: an agent session is on an issue, where whoever opened it sees what is said',
        lookup:
          'finding a Linear user by their address is not built: the person who connected Linear is linked by a link code or by the server’s owner',
        marks:
          'Linear has no reactions an app sets on an agent session: how the work stands is the session’s own',
        reread:
          'a message’s id is an agent activity, a comment or the session itself by how it arrived, and reading each back — with the issue beside it — is not built against Linear’s shapes yet',
      },
    }
  }

  /** Who Tade is in the workspace, asked once. */
  self(): Promise<{ user: string; organization: string }> {
    this.me ??= this.api.call('Viewer', VIEWER).then(
      (data) => {
        const viewer = obj(data.viewer)
        return {
          user: String(viewer?.id ?? ''),
          organization: String(obj(viewer?.organization)?.id ?? ''),
        }
      },
      (cause: unknown) => {
        this.me = null
        throw cause
      },
    )
    return this.me
  }

  read(body: string): Read {
    // Verified as Linear's by the door, so a body that is not JSON is thrown, never heard as nothing.
    const payload = JSON.parse(body) as Record<string, unknown>
    const read = sessionEnvelope(payload)
    if (read === null || this.seen.get(read.envelope.id)) return { envelopes: [] }
    this.seen.set(read.envelope.id, true)
    return { envelopes: [this.answered(read.envelope)] }
  }

  /**
   * A prompt that is one of the open question's options, as the press it
   * stands for; anything else as it came.
   */
  private answered(envelope: Envelope): Envelope {
    if (envelope.kind !== 'message') return envelope
    const open = this.asked.get(envelope.at.thread)
    const said = envelope.text.trim().toLowerCase()
    const option = open?.options.find(
      (one) => one.label.trim().toLowerCase() === said || one.value.toLowerCase() === said,
    )
    if (!open || !option) return envelope
    this.asked.delete(envelope.at.thread)
    return {
      kind: 'press',
      id: envelope.id,
      at: envelope.at,
      author: envelope.author,
      action: 'answer',
      value: option.value,
      on: open.external,
    }
  }

  connect(): Promise<Connection> {
    return Promise.reject(
      new Error(
        'Linear has no socket: what it sends reaches the server’s door at /hooks/linear, which verifies it',
      ),
    )
  }

  async acknowledge(envelope: Envelope): Promise<void> {
    if (envelope.kind !== 'message') return
    // Gone with the next thing said: it is there only to say it was seen in time.
    await this.activity(envelope.at.thread, {
      content: { type: 'thought', body: 'Seen — thinking about it.' },
      ephemeral: true,
    })
  }

  private async activity(session: string, input: Record<string, unknown>): Promise<string> {
    const data = await this.api.call('AgentActivityCreate', ACTIVITY, {
      input: { agentSessionId: session, ...input },
    })
    const made = obj(data.agentActivityCreate)
    const id = obj(made?.agentActivity)?.id
    if (made?.success !== true || typeof id !== 'string')
      throw new Error('Linear answered agentActivityCreate without the activity it made')
    return id
  }

  /** The session's plan and any link it does not have yet, where there is either to send. */
  private async drawn(session: string, said: Said): Promise<void> {
    const have = this.linked.get(session) ?? new Set<string>()
    const links = (said.buttons ?? []).filter(
      (one): one is typeof one & { url: string } => one.url !== undefined && !have.has(one.url),
    )
    const added = [...new Map(links.map((one) => [one.url, one])).values()]
    if (said.plan === undefined && added.length === 0) return
    await this.api.call('AgentSessionUpdate', SESSION, {
      id: session,
      input: {
        ...(said.plan
          ? { plan: said.plan.map((one) => ({ content: one.content, status: STEP[one.state] })) }
          : {}),
        ...(added.length > 0
          ? { addedExternalUrls: added.map((one) => ({ label: one.label, url: one.url })) }
          : {}),
      },
    })
    for (const one of added) have.add(one.url)
    this.linked.set(session, have)
  }

  /** Linear's activities carry no key of ours to look for, so one that may be out is said again. */
  /** No page of its own here: `capabilities.pages`. */
  async page(): Promise<void> {
    throw new IntegrationRefused('linear', 'page', 'no_pages')
  }

  mayHaveSaid(): void {}

  say(at: ConversationRef, said: Said, key: string): Promise<Receipt> {
    if (said.only !== undefined)
      return Promise.reject(new IntegrationRefused('linear', 'say', 'not_private'))
    return this.once(key, async () => {
      if (said.replaces) {
        // Nothing is said in its place: only what Linear draws of its own changes.
        await this.drawn(at.thread, said)
        return { at, external: said.replaces.external, key }
      }
      const kind = said.kind ?? (said.plan ? 'progress' : 'reply')
      const thought = kind === 'progress' || said.passing === true
      const external = await this.activity(at.thread, {
        content: { type: thought ? 'thought' : 'response', body: said.text },
        ...(said.passing ? { ephemeral: true } : {}),
      })
      await this.drawn(at.thread, said)
      return { at, external, key }
    })
  }

  /** Something once per key; refused is not said, so the same key may be tried again. */
  private once(key: string, make: () => Promise<Receipt>): Promise<Receipt> {
    const before = this.keys.get(key)
    if (before) return before
    const made = make().catch((cause: unknown) => {
      if (this.keys.get(key) === made) this.keys.delete(key)
      throw cause
    })
    this.keys.set(key, made)
    return made
  }

  async answer(): Promise<void> {
    throw new Error(`linear has no commands: ${this.capabilities.why.commands}`)
  }

  async heard(): Promise<null> {
    throw new Error(`linear cannot read a message again: ${this.capabilities.why.reread}`)
  }

  async tell(): Promise<Receipt> {
    throw new Error(`linear cannot tell one person alone: ${this.capabilities.why.tell}`)
  }

  /** Linear has no places shared with another organisation. */
  async shared(): Promise<boolean> {
    return false
  }

  async lookup(): Promise<string | null> {
    throw new Error(`linear cannot find somebody by their address: ${this.capabilities.why.lookup}`)
  }

  async mark(): Promise<void> {
    throw new Error(`linear cannot mark a message: ${this.capabilities.why.marks}`)
  }

  ask(at: ConversationRef, question: Question, key: string): Promise<Receipt> {
    return this.once(key, async () => {
      const options = question.options.map((one) => ({ label: one.label, value: one.value }))
      const external = await this.activity(at.thread, {
        content: { type: 'elicitation', body: question.text },
        ...(options.length > 0 ? { signal: 'select', signalMetadata: { options } } : {}),
      })
      if (options.length > 0) this.asked.set(at.thread, { external, options })
      return { at, external, key }
    })
  }

  async status(at: ConversationRef, progress: Progress): Promise<void> {
    // How a session stands is Linear's to work out; the work starting moves its issue.
    if (progress !== 'working' || at.place === at.thread || this.started.get(at.place)) return
    const data = await this.api.call('IssueState', ISSUE, { id: at.place })
    const issue = obj(data.issue)
    const type = String(obj(issue?.state)?.type ?? '')
    const states = obj(obj(issue?.team)?.states)?.nodes
    const first = (Array.isArray(states) ? states : [])
      .map((one) => obj(one))
      .filter((one): one is Record<string, unknown> => typeof one?.id === 'string')
      .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))[0]
    if (!MOVED.has(type) && first)
      await this.api.call('IssueStarted', MOVE, { id: at.place, input: { stateId: first.id } })
    this.started.set(at.place, true)
  }

  async who(externalId: string): Promise<ExternalPerson | null> {
    const colon = externalId.indexOf(':')
    const organization = colon < 0 ? null : externalId.slice(0, colon)
    const user = colon < 0 ? externalId : externalId.slice(colon + 1)
    const self = await this.self()
    // Somebody of another workspace is nobody Linear can say anything about here.
    if (organization !== null && organization !== self.organization) return null
    const data = await this.api.call('User', USER, { id: user })
    const nodes = obj(data.users)?.nodes
    const one = obj(Array.isArray(nodes) ? nodes[0] : null)
    if (one === null || one.id !== user) return null
    const name =
      [one.displayName, one.name].find(
        (said): said is string => typeof said === 'string' && said.trim() !== '',
      ) ?? null
    // Linear signs people in by their address, so the one it holds is verified.
    const email = typeof one.email === 'string' ? one.email.trim() : ''
    return {
      id: `${self.organization}:${user}`,
      name,
      outside: false,
      ...(email !== '' ? { email } : {}),
    }
  }
}
