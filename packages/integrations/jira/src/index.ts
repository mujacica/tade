import type {
  Connection,
  ConversationRef,
  Envelope,
  ExternalPerson,
  Integration,
  IntegrationCapabilities,
  Progress,
  Question,
  Read,
  Receipt,
  Said,
} from '@tade/integrations-core'
import { IntegrationRefused, sameConversation } from '@tade/integrations-core'
import { buttonsOf, documentOf } from './adf.ts'
import { JiraApi, type JiraApiOptions, type Json, NotFound, obj } from './api.ts'
import { assignedEnvelope, commentEnvelope, deliveryEnvelope, type Here } from './events.ts'

export { documentOf, mentions, wordsOf } from './adf.ts'
export { JiraApi, siteOf } from './api.ts'
export { deliveryEnvelope } from './events.ts'

// Jira, as an Integration (design §17 phase 7): a conversation on an issue,
// two-way. Mentioning Tade's account in a comment is speaking to it;
// assigning the issue to that account is giving it the work, and assigning
// it away is taking it back (a stop). Tade answers in comments — one comment
// per key, a task's plan one comment edited in place, as Jira's own task
// list — and moves the issue to its first in-progress status when it picks
// the work up.
//
// **Webhooks only**: what Jira sends reaches the server's one door
// (`/hooks/jira`, `@tade/web`'s `checkDelivery`, by `HOOK_SECRETS.jira`), which
// verifies the signature before a byte is read. **This never checks one.**
//
// **A comment holds no button**: a question's options, and a message's
// buttons, are a numbered list with "reply with one of these", kept on the
// comment as an entity property (`tade`) beside the key it was said under.
// The reply that names one — by its label or its value — is the press, as
// Linear's picked option is; any other reply is words.
//
// **Once per key survives a restart where it can**: the key is on the comment
// (`properties`), so a server that may have said it (`mayHaveSaid`) looks
// first rather than say it twice.
//
// **Unproven, because only a real site can show it**: what the fake
// (`fake.ts`) marks `ASSUMED`.

export interface JiraOptions {
  /** The site: `https://acme.atlassian.net`. */
  site: string
  /** The email of the account Tade is on the site. */
  email: string
  /** An API token of that account. */
  token: string
  /**
   * That account's id: what tells Tade's own comments and its mention apart
   * from anybody's, in a delivery read before anything could be asked. Held
   * to the token's own account at the first call (`self`).
   */
  account: string
  api?: JiraApiOptions
}

/** How many deliveries are remembered to drop a repeat by. */
const SEEN_MOST = 5_000

/** How many keys' receipts, open questions and started issues are remembered. */
const KEPT_MOST = 5_000

/** What a comment of Tade's carries as its entity property. */
const PROPERTY = 'tade'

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

interface Open {
  /** The comment the options are on. */
  external: string
  options: readonly { label: string; value: string; action: string }[]
}

export class JiraIntegration implements Integration {
  readonly name = 'jira'
  readonly capabilities: IntegrationCapabilities
  readonly api: JiraApi
  private readonly here: Here
  private readonly seen = new Remembered<true>(SEEN_MOST)
  private readonly keys = new Remembered<Promise<Receipt>>(KEPT_MOST)
  private readonly maybe = new Remembered<true>(KEPT_MOST)
  /** What a reply in each issue may pick: the newest options asked there. */
  private readonly open = new Remembered<Open>(KEPT_MOST)
  /** Issues already moved to in progress, or found to be past it. */
  private readonly started = new Remembered<true>(KEPT_MOST)
  private checked: Promise<void> | null = null

  constructor(opts: JiraOptions) {
    if (opts.account.trim() === '')
      throw new Error('Jira needs the account id of the account Tade comments as')
    this.api = new JiraApi(opts.site, opts.email, opts.token, opts.api)
    this.here = {
      site: this.api.site,
      host: new URL(this.api.site).host,
      me: opts.account.trim(),
    }
    this.capabilities = {
      ingress: 'webhook',
      conversation: true,
      plan: true,
      edit: true,
      idle: false,
      stop: true,
      commands: false,
      reread: true,
      tell: false,
      privately: false,
      pages: false,
      lookup: false,
      marks: false,
      presses: 'with-messages',
      identity: 'none',
      tickets: true,
      documents: false,
      install: 'token',
      // ASSUMED: Jira documents no deadline for an app to answer in; its webhook waits for the
      // door, which answers at once, and this is how soon the issue is seen to be picked up.
      ackWithin: 10_000,
      staleAfter: null,
      why: {
        idle: 'Jira draws how an issue’s work stands by its status, which Tade moves to in progress when it picks the work up and leaves to people after that',
        commands:
          'Jira has no commands an app can take: everything said to Tade there is a comment, a mention or an assignment',
        pages:
          'Jira has no page of an app’s own that Tade draws: a person’s accounts are on the desk (You › Accounts)',
        privately:
          'a Jira comment is read by everybody who can see its issue: a sign-in button goes to the desk instead',
        tell: 'Jira has no place for one person alone: a comment is on an issue, where everybody who can see the issue reads it',
        lookup:
          'finding a Jira account by its address is not built: the account Tade comments as is the one connected',
        marks:
          'Tade marks no Jira comment: how the work stands is the issue’s status and the comments Tade writes',
        identity:
          'a Jira account is linked to a user on the server by its owner (`tade server people link`), never by what a comment says; signing in with Atlassian is not built',
        documents:
          'Jira’s issues are conversations here; documents come from Confluence (`@tade/integrations-confluence`)',
      },
    }
  }

  /** The token's own account is the one named, checked once: a mismatch would hear Tade's words as somebody's. */
  private self(): Promise<void> {
    this.checked ??= this.api.call('GET', '/myself').then(
      (me) => {
        if (me.accountId !== this.here.me)
          throw new Error(
            `the Jira token is the account ${String(me.accountId)}, not ${this.here.me} as the settings say`,
          )
      },
      (cause: unknown) => {
        this.checked = null
        throw cause
      },
    )
    return this.checked
  }

  read(body: string): Read {
    // Verified as Jira's by the door, so a body that is not JSON is thrown, never heard as nothing.
    const payload = JSON.parse(body) as Json
    const envelope = deliveryEnvelope(payload, this.here)
    if (envelope === null || this.seen.get(envelope.id)) return { envelopes: [] }
    this.seen.set(envelope.id, true)
    return { envelopes: [this.picked(envelope)] }
  }

  /** A reply that is one of the open options, as the press it stands for; anything else as it came. */
  private picked(envelope: Envelope): Envelope {
    if (envelope.kind !== 'message') return envelope
    const open = this.open.get(envelope.at.thread)
    const said = envelope.text.trim().toLowerCase()
    const option = open?.options.find(
      (one) => one.label.trim().toLowerCase() === said || one.value.toLowerCase() === said,
    )
    if (!open || !option) return envelope
    this.open.delete(envelope.at.thread)
    return {
      kind: 'press',
      id: envelope.id,
      at: envelope.at,
      author: envelope.author,
      action: option.action,
      value: option.value,
      on: open.external,
    }
  }

  connect(): Promise<Connection> {
    return Promise.reject(
      new Error(
        'Jira has no socket: what it sends reaches the server’s door at /hooks/jira, which verifies it',
      ),
    )
  }

  async acknowledge(envelope: Envelope): Promise<void> {
    // Jira has no "seen" an app can draw: the issue moving to in progress is how it shows.
    if (envelope.kind === 'message' || envelope.kind === 'press')
      await this.status(envelope.at, 'working')
  }

  /** No page of its own here: `capabilities.pages`. */
  async page(): Promise<void> {
    throw new IntegrationRefused('jira', 'page', 'no_pages')
  }

  mayHaveSaid(key: string): void {
    this.maybe.set(key, true)
  }

  say(at: ConversationRef, said: Said, key: string): Promise<Receipt> {
    if (said.only !== undefined)
      return Promise.reject(new IntegrationRefused('jira', 'say', 'not_private'))
    return this.once(key, async () => {
      await this.self()
      const { links, options } = buttonsOf(said.buttons)
      const body = documentOf({
        text: said.text,
        ...(said.mention ? { mention: accountOf(said.mention) } : {}),
        ...(said.plan ? { plan: said.plan } : {}),
        links,
        options,
      })
      if (said.replaces) {
        const external = said.replaces.external
        await this.api.call('PUT', `/issue/${seg(at.thread)}/comment/${seg(external)}`, { body })
        await this.api.call('PUT', `/comment/${seg(external)}/properties/${PROPERTY}`, {
          key,
          options,
        })
        this.opened(at, external, options)
        return { at, external, key }
      }
      const found = await this.looked(at, key)
      if (found) return found
      const external = await this.comment(at, body, { key, options })
      this.opened(at, external, options)
      return { at, external, key }
    })
  }

  ask(at: ConversationRef, question: Question, key: string): Promise<Receipt> {
    return this.once(key, async () => {
      await this.self()
      const options = question.options.map((one) => ({ ...one, action: 'answer' }))
      const found = await this.looked(at, key)
      if (found) return found
      const body = documentOf({
        text: question.text,
        ...(question.mention ? { mention: accountOf(question.mention) } : {}),
        options,
      })
      const external = await this.comment(at, body, { key, options })
      this.opened(at, external, options)
      return { at, external, key }
    })
  }

  /** Options a reply in the issue may now pick, or none where a replacing say took them away. */
  private opened(at: ConversationRef, external: string, options: Open['options']): void {
    if (options.length > 0) this.open.set(at.thread, { external, options })
    else if (this.open.get(at.thread)?.external === external) this.open.delete(at.thread)
  }

  private async comment(at: ConversationRef, body: Json, property: Json): Promise<string> {
    const made = await this.api.call('POST', `/issue/${seg(at.thread)}/comment`, {
      body,
      properties: [{ key: PROPERTY, value: property }],
    })
    if (typeof made.id !== 'string' || made.id === '')
      throw new Error('Jira answered a new comment without its id')
    return made.id
  }

  /** Where a key that may be out already is: a comment of Tade's that carries it, looked for once. */
  private async looked(at: ConversationRef, key: string): Promise<Receipt | null> {
    if (!this.maybe.get(key)) return null
    this.maybe.delete(key)
    const listed = await this.api.call(
      'GET',
      `/issue/${seg(at.thread)}/comment?orderBy=-created&maxResults=100&expand=properties`,
    )
    for (const one of Array.isArray(listed.comments) ? listed.comments : []) {
      const comment = obj(one)
      if (obj(comment?.author)?.accountId !== this.here.me) continue
      const properties = Array.isArray(comment?.properties) ? comment.properties : []
      const mine = properties.map((p) => obj(p)).find((p) => p?.key === PROPERTY)
      if (obj(mine?.value)?.key === key && typeof comment?.id === 'string')
        return { at, external: comment.id, key }
    }
    return null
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
    throw new Error(`jira has no commands: ${this.capabilities.why.commands}`)
  }

  async tell(): Promise<Receipt> {
    throw new Error(`jira cannot tell one person alone: ${this.capabilities.why.tell}`)
  }
  /** Jira has no places shared with another organisation. */
  async shared(): Promise<boolean> {
    return false
  }

  async lookup(): Promise<string | null> {
    throw new Error(`jira cannot find somebody by their address: ${this.capabilities.why.lookup}`)
  }

  async mark(): Promise<void> {
    throw new Error(`jira cannot mark a comment: ${this.capabilities.why.marks}`)
  }

  async status(at: ConversationRef, progress: Progress): Promise<void> {
    // How the work stands after it starts is for people to move; the start is Tade's.
    if (progress !== 'working' || this.started.get(at.thread)) return
    const issue = await this.api.call('GET', `/issue/${seg(at.thread)}?fields=status`)
    const category = obj(obj(obj(issue.fields)?.status)?.statusCategory)?.key
    if (category === 'new') {
      const listed = await this.api.call('GET', `/issue/${seg(at.thread)}/transitions`)
      const onward = (Array.isArray(listed.transitions) ? listed.transitions : [])
        .map((one) => obj(one))
        .find((one) => obj(obj(one?.to)?.statusCategory)?.key === 'indeterminate')
      if (onward && typeof onward.id === 'string')
        await this.api.call('POST', `/issue/${seg(at.thread)}/transitions`, {
          transition: { id: onward.id },
        })
    }
    this.started.set(at.thread, true)
  }

  async who(externalId: string): Promise<ExternalPerson | null> {
    const colon = externalId.lastIndexOf(':')
    if (colon <= 0 || externalId.slice(0, colon) !== this.here.host) return null
    const account = externalId.slice(colon + 1)
    let user: Json
    try {
      user = await this.api.call('GET', `/user?accountId=${encodeURIComponent(account)}`)
    } catch (cause) {
      if (cause instanceof NotFound) return null
      throw cause
    }
    if (user.accountId !== account) return null
    const name = typeof user.displayName === 'string' && user.displayName.trim() !== ''
    const email = typeof user.emailAddress === 'string' ? user.emailAddress.trim() : ''
    return {
      id: externalId,
      name: name ? (user.displayName as string).trim() : null,
      // A service desk's customer is somebody outside the organisation, on its portal.
      outside: user.accountType === 'customer',
      ...(email !== '' ? { email } : {}),
    }
  }

  async heard(
    at: ConversationRef,
    external: string,
  ): Promise<Extract<Envelope, { kind: 'message' }> | null> {
    const thread = seg(at.thread)
    try {
      const issue = await this.api.call('GET', `/issue/${thread}?fields=summary,description`)
      const assigned = /^assigned:([^:]+):(.+)$/.exec(external)
      if (assigned) {
        const history = await this.history(thread, assigned[2] as string)
        if (history === null) return null
        const read = assignedEnvelope(
          issue,
          history,
          typeof obj(history.author)?.accountId === 'string'
            ? (obj(history.author)?.accountId as string)
            : null,
          this.here,
        )
        return read?.kind === 'message' ? read : null
      }
      const comment = await this.api.call('GET', `/issue/${thread}/comment/${seg(external)}`)
      const read = commentEnvelope(comment, issue, this.here)
      return read && sameConversation(read.at, at) ? read : null
    } catch (cause) {
      if (cause instanceof NotFound) return null
      throw cause
    }
  }

  /** One change in an issue's history, by its id, read page by page. */
  private async history(issue: string, id: string): Promise<Json | null> {
    for (let startAt = 0; ; ) {
      const page = await this.api.call(
        'GET',
        `/issue/${issue}/changelog?startAt=${startAt}&maxResults=100`,
      )
      const values = Array.isArray(page.values) ? page.values : []
      const found = values.map((one) => obj(one)).find((one) => String(one?.id) === id)
      if (found) return found
      if (page.isLast !== false || values.length === 0) return null
      startAt += values.length
    }
  }
}

/** An account id out of a person's platform id: `<host>:<accountId>`. */
function accountOf(person: string): string {
  const colon = person.lastIndexOf(':')
  return colon < 0 ? person : person.slice(colon + 1)
}

/** One segment of a path: an id from a delivery is somebody else's, and never a path of its own. */
function seg(id: string): string {
  return encodeURIComponent(id)
}
