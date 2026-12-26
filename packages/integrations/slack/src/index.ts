import {
  type Connection,
  type ConnectionNews,
  type ConversationRef,
  type Envelope,
  type ExternalPerson,
  type Integration,
  type IntegrationCapabilities,
  IntegrationRefused,
  IntegrationUnreachable,
  type Mark,
  type Page,
  type Progress,
  type Question,
  type Read,
  type Receipt,
  type Said,
} from '@tade/integrations-core'
import { SlackApi, type SlackApiOptions } from './api.ts'
import { commandEnvelope, eventEnvelope, pressEnvelope, type Self } from './events.ts'
import { SocketMode } from './socket.ts'
import { blocksOf, MESSAGE_MOST, slackText, splitSlackText, topText } from './text.ts'

export { SlackApi } from './api.ts'
export { manifestLink, slackManifest } from './manifest.ts'

// Slack, as an Integration (design §8.1): a person's DM to the app, or a
// mention of it in a channel, is a conversation; Tade answers in its thread,
// shows the work going on with Slack's agent session (`agents.sessions.setStatus`,
// which replaced `assistant.threads.setStatus` on 2026-08-20), edits one
// message in place for a task's plan, asks with buttons, and hears Slack's own
// Stop (`agent_session_stopped`).
//
// **Socket Mode or the Events API**, by what it is given: an app-level token
// (`xapp-`) holds a socket (`socket.ts`), for a server with no public address;
// without one, Slack's requests reach the server's one door (`/hooks/slack`,
// `@tade/web`'s `checkDelivery`, by `HOOK_SECRETS.slack`), which verifies them,
// and only what it verified is handed to `read`: **this never checks a
// signature itself**, so there is one copy of the checks. Either way the
// payloads are the same and are read the same (`events.ts`), and a delivery is
// heard once however often Slack sends it.
//
// **Unproven, because only a real workspace can show it** (the phase-0 spike's
// §1.4, still true): that `agents.sessions.setStatus` makes a session in a DM
// thread the app answers in, and its real answers; how the status and the
// native Stop are drawn; the error words its documentation does not name (which
// is why every `ok: false` is handled alike, `api.ts`); Slack's real limits,
// latency and redelivery timing; and how often a socket is really refreshed.
// The fake (`fake.ts`) follows the documented shapes and marks its guesses.

export interface SlackOptions {
  /** The bot token (`xoxb-`), for the Web API. */
  bot: string
  /**
   * The app-level token (`xapp-`, `connections:write`), for Socket Mode.
   * Without one, what Slack sends comes through the server's door.
   */
  app?: string
  /** Where Slack's Web API is, for a test that points it at a fake. */
  api?: SlackApiOptions
  /** The waits between tries to open a socket again, for a test. */
  backoff?: readonly number[]
  /**
   * The reaction each mark is drawn with on a person's message, by Slack's
   * name for the emoji; null turns that one off. Unsaid, Slack's defaults
   * (`REACTION_DEFAULTS`, the config's `extensions.intake.slack.reactions.*`).
   */
  reactions?: Partial<Record<Mark, string | null>>
  /**
   * Where a slash command's `response_url` must be for Tade to answer at it:
   * Slack's own (`https://hooks.slack.com/`) unless a test points it at a
   * fake. One anywhere else is never posted to.
   */
  responses?: string
}

/** How many deliveries are remembered to drop a repeat by. */
const SEEN_MOST = 5_000

/** How many keys' receipts are remembered; older ones are the caller's to have kept. */
const KEYS_MOST = 5_000

/**
 * The `metadata` event type a message Tade posts carries its key under, so a
 * post whose answer was lost can be found in its thread rather than posted twice.
 */
export const SAID_EVENT = 'tade_said'

/** How many pages of a thread are read looking for a post whose answer was lost. */
const READ_BACK_PAGES = 5

/** What Slack says when a thread it was asked to read is not there any more. */
const GONE = new Set(['thread_not_found', 'channel_not_found', 'message_not_found'])

/** Where Slack's `response_url`s are: a command's answer goes nowhere else. */
export const SLACK_RESPONSES = 'https://hooks.slack.com/'

/** Slack's own word for how work stands in an agent session. */
const SESSION: Record<Progress, string> = {
  working: 'processing',
  idle: 'active',
  closed: 'closed',
}

/**
 * Slack's own names for each mark's emoji, where nobody said otherwise: the
 * config's defaults (`REACTION_DEFAULTS` in `@tade/core/slack-reactions`),
 * said again here because an integration reads no config. The settling is
 * changed for Tade from Junior's
 * `packages/junior/src/chat/providers/slack/processing-reaction.ts` at `f6836eb`:
 * one mark at a time through `Integration.mark`, with a stop taking the current
 * one off and adding nothing.
 */
const REACTIONS: Readonly<Record<Mark, string>> = {
  seen: 'eyes',
  working: 'hourglass_flowing_sand',
  needs_you: 'raising_hand',
  done: 'white_check_mark',
  failed: 'x',
  declined: 'no_entry_sign',
}

/**
 * How long Slack's answer to whether a channel is shared is kept: a channel
 * shared after it was asked is known by `channel_shared` where that arrives,
 * and by asking again past this where it does not.
 */
export const SHARED_FOR_MS = 60_000

/** The events that say a channel was shared with another organisation, or stopped being. */
const SHARING = new Set(['channel_shared', 'channel_unshared'])

/** Slack's words for a private message the place would not take: it goes to their DM instead. */
const NOT_THERE = new Set(['channel_not_found', 'not_in_channel', 'user_not_in_channel'])

/** Slack's words for a reaction already on, already off, or on a message gone: nothing to do. */
const DONE_ALREADY = new Set(['already_reacted', 'no_reaction', 'message_not_found'])

/** A set that forgets the oldest once it holds `most`. */
class Remembered<V> {
  private readonly most: number
  readonly map = new Map<string, V>()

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

export class SlackIntegration implements Integration {
  readonly name = 'slack'
  readonly capabilities: IntegrationCapabilities
  readonly api: SlackApi
  private readonly opts: SlackOptions
  private me: Promise<Self & { workspace: string }> | null = null
  private known: Self | null = null
  private readonly seen = new Remembered<true>(SEEN_MOST)
  private readonly keys = new Remembered<Promise<Receipt>>(KEYS_MOST)
  /** What Slack answered each piece of a long message (`<key>#<n>`), so a retry carries on where it stopped. */
  private readonly pieces = new Remembered<Record<string, unknown>>(KEYS_MOST)
  /** Keys whose post could not tell whether Slack took it: read back before posting again. */
  private readonly unsure = new Remembered<true>(KEYS_MOST)
  /** Each command's `response_url`, by its envelope's id, until it is answered. */
  private readonly responses = new Remembered<string>(KEYS_MOST)
  /** Whether each channel is shared with another organisation, as Slack said, and when (`shared`). */
  private readonly sharing = new Remembered<{ shared: boolean; at: number }>(KEYS_MOST)

  constructor(opts: SlackOptions) {
    if (!opts.bot.startsWith('xoxb-'))
      throw new Error('Slack’s bot token begins xoxb- (OAuth & Permissions › Bot User OAuth Token)')
    if (opts.app !== undefined && !opts.app.startsWith('xapp-'))
      throw new Error('Slack’s app-level token begins xapp- (Basic Information › App-Level Tokens)')
    this.opts = opts
    this.api = new SlackApi(opts.api)
    this.capabilities = {
      ingress: opts.app !== undefined ? 'socket' : 'webhook',
      conversation: true,
      plan: true,
      stop: true,
      commands: true,
      reread: true,
      tell: true,
      privately: true,
      pages: true,
      lookup: true,
      marks: true,
      // Over HTTP a press goes to the Interactivity URL, which is set apart from
      // the events' Request URL; over the socket it comes with everything else.
      presses: opts.app !== undefined ? 'with-messages' : 'apart',
      edit: true,
      idle: true,
      identity: 'none',
      tickets: false,
      documents: false,
      install: 'manifest',
      ackWithin: 3_000,
      staleAfter: null,
      why: {
        identity:
          'a Slack account is linked to a user on the server by whoever connects the app (found by their address, or asked once), by a link code, or by its owner (`tade server people link`), never by what a message says; signing in with Slack is team mode (phase 6)',
        tickets: 'Slack holds conversations, not tickets',
        documents: 'Slack’s messages are not read into the knowledge layer',
      },
    }
  }

  /** Who Tade is in the workspace, asked once (`auth.test`). */
  self(): Promise<Self & { workspace: string }> {
    this.me ??= this.api.call('auth.test', this.opts.bot).then(
      (body) => {
        const self = {
          team: String(body.team_id ?? ''),
          user: String(body.user_id ?? ''),
          workspace: String(body.team ?? ''),
        }
        this.known = { team: self.team, user: self.user }
        return self
      },
      (cause: unknown) => {
        this.me = null
        throw cause
      },
    )
    return this.me
  }

  /** An envelope once: a repeat of one already heard is null. */
  private once(envelope: Envelope | null): Envelope | null {
    if (envelope === null || this.seen.get(envelope.id)) return null
    this.seen.set(envelope.id, true)
    return envelope
  }

  /** A payload Slack delivered, by its envelope type, read once. */
  private envelopeOf(type: string, payload: Record<string, unknown>, self: Self): Envelope | null {
    // A channel shared or unshared: what was kept about it is asked again.
    const event = payload.event as Record<string, unknown> | undefined
    if (typeof event?.type === 'string' && SHARING.has(event.type)) {
      if (typeof event.channel === 'string') this.sharing.delete(event.channel)
      return null
    }
    if (type === 'events_api' || payload.type === 'event_callback')
      return this.once(eventEnvelope(payload, self))
    if (type === 'interactive' || payload.type === 'block_actions')
      return this.once(pressEnvelope(payload, self))
    if (type === 'slash_commands') return this.command(payload, self)
    return null
  }

  /** A slash command, once, its way back kept for `answer`. */
  private command(payload: Record<string, unknown>, self: Self): Envelope | null {
    const read = commandEnvelope(payload, self)
    if (read === null) return null
    const envelope = this.once(read.envelope)
    if (envelope !== null) this.responses.set(envelope.id, read.respond)
    return envelope
  }

  read(body: string): Read {
    // Verified as Slack's by the door, so a body that is neither JSON nor one of
    // Slack's forms is thrown, never heard as nothing.
    const form = body.trimStart().startsWith('{') ? null : new URLSearchParams(body)
    // The slash command (`/hooks/slack/commands`): a form of its own fields.
    if (form !== null && form.get('payload') === null && form.get('command') !== null) {
      const envelope = this.command(Object.fromEntries(form), {
        team: this.known?.team ?? form.get('team_id') ?? '',
        user: this.known?.user ?? '',
      })
      return { envelopes: envelope ? [envelope] : [] }
    }
    const json = form === null ? body : (form.get('payload') ?? '')
    const payload = JSON.parse(json) as Record<string, unknown>
    // Slack's check of its request URL is the door's to answer, and holds nothing.
    if (payload.type === 'url_verification') return { envelopes: [] }
    // Who Tade is, from what Slack put on the request where `auth.test` was not asked yet.
    const authorised = Array.isArray(payload.authorizations)
      ? (payload.authorizations[0] as Record<string, unknown> | undefined)
      : undefined
    const self = this.known ?? {
      team: String(payload.team_id ?? authorised?.team_id ?? ''),
      user: String(authorised?.user_id ?? ''),
    }
    const envelope = this.envelopeOf('', payload, self)
    return { envelopes: envelope ? [envelope] : [] }
  }

  async connect(
    hear: (envelope: Envelope) => void,
    news?: (news: ConnectionNews) => void,
  ): Promise<Connection> {
    const app = this.opts.app
    if (app === undefined)
      throw new Error(
        'Slack’s socket needs an app-level token (xapp-); this one checks what Slack sends instead',
      )
    const self = await this.self()
    const socket = new SocketMode({
      open: async () => String((await this.api.call('apps.connections.open', app)).url),
      envelope: (type, payload) => {
        const envelope = this.envelopeOf(type, payload, self)
        if (envelope !== null) hear(envelope)
      },
      ...(news ? { news } : {}),
      ...(this.opts.backoff ? { backoff: this.opts.backoff } : {}),
    })
    await socket.start()
    return { close: () => socket.close() }
  }

  async acknowledge(envelope: Envelope): Promise<void> {
    try {
      await this.status(envelope.at, 'working')
    } catch (cause) {
      // Where Slack keeps no session for the thread, the seen reaction on the message says it was
      // seen — where somebody turned it off, the refusal is the answer.
      if (!(cause instanceof IntegrationRefused) || envelope.kind !== 'message') throw cause
      const name = this.reactionOf('seen')
      if (name === null) throw cause
      await this.react('reactions.add', envelope.at.place, envelope.external, name).catch(() => {
        throw cause
      })
    }
  }

  /** Slack's name for the emoji a mark is drawn with, or null where it is turned off. */
  private reactionOf(mark: Mark): string | null {
    const said = this.opts.reactions?.[mark]
    return said === undefined ? REACTIONS[mark] : said
  }

  /** A reaction on or off a message; on twice, or off one that is not there, is done already. */
  private async react(
    method: 'reactions.add' | 'reactions.remove',
    channel: string,
    timestamp: string,
    name: string,
  ): Promise<void> {
    try {
      await this.api.call(method, this.opts.bot, { channel, timestamp, name })
    } catch (cause) {
      if (cause instanceof IntegrationRefused && DONE_ALREADY.has(cause.said)) return
      throw cause
    }
  }

  async mark(
    at: ConversationRef,
    external: string,
    to: Mark | null,
    from: Mark | null,
  ): Promise<void> {
    const off = from === null ? null : this.reactionOf(from)
    const on = to === null ? null : this.reactionOf(to)
    if (off === on) return
    if (off !== null) await this.react('reactions.remove', at.place, external, off)
    if (on !== null) await this.react('reactions.add', at.place, external, on)
  }

  /**
   * Whether a channel is shared with another organisation (Slack Connect), as
   * `conversations.info`'s `is_ext_shared` says (`channels:read`, `groups:read`):
   * a press's `block_actions` documents no such flag, so this is what the
   * server asks before a press counts. An app made before those scopes is
   * refused `missing_scope`, thrown like any refusal. The app's own DM with
   * somebody is never asked: nobody of another organisation is in it, and a
   * press there by one is shared by its team (`pressEnvelope`).
   */
  async shared(place: string): Promise<boolean> {
    if (place.startsWith('D')) return false
    const kept = this.sharing.get(place)
    if (kept && Date.now() - kept.at < SHARED_FOR_MS) return kept.shared
    const body = await this.api.call('conversations.info', this.opts.bot, { channel: place })
    const channel = (body.channel ?? {}) as Record<string, unknown>
    const shared = channel.is_ext_shared === true
    this.sharing.set(place, { shared, at: Date.now() })
    return shared
  }

  /** Who has an address Slack verified (`users.lookupByEmail`, `users:read.email`); null for nobody. */
  async lookup(email: string): Promise<string | null> {
    const self = await this.self()
    try {
      const body = await this.api.call('users.lookupByEmail', this.opts.bot, { email })
      const one = (body.user ?? {}) as Record<string, unknown>
      if (typeof one.id !== 'string' || one.id === '') return null
      const team = typeof one.team_id === 'string' ? one.team_id : self.team
      return `${team}:${one.id}`
    } catch (cause) {
      if (cause instanceof IntegrationRefused && cause.said === 'users_not_found') return null
      throw cause
    }
  }

  /** A key a server that stopped may have posted: the next post of it reads back first (`post`). */
  mayHaveSaid(key: string): void {
    if (!this.keys.get(key)) this.unsure.set(key, true)
  }

  say(at: ConversationRef, said: Said, key: string): Promise<Receipt> {
    const before = this.keys.get(key)
    if (before) return before
    if (said.only !== undefined) return this.privately(at, { ...said, only: said.only }, key)
    // Somebody to tell (`Said.mention`) is named first, as Slack mentions them: `<@U…>`.
    const named = said.mention?.slice(said.mention.indexOf(':') + 1).match(/^[A-Z0-9]+$/i)?.[0]
    const text = `${named ? `<@${named}> ` : ''}${slackText(said.text)}`
    const made = (
      said.replaces
        ? this.api.call('chat.update', this.opts.bot, {
            channel: at.place,
            ts: said.replaces.external,
            // One message edited stays one: its sections hold the whole, the notification a fit.
            text: topText(text),
            blocks: blocksOf(text, said.buttons) ?? [],
          })
        : this.posts(at, key, text, said.buttons)
    ).then(
      (body) => ({ at, external: String(body.ts ?? said.replaces?.external ?? ''), key }),
      (cause: unknown) => {
        // Refused is not said: the same key may be tried again, and the caller hears why.
        if (this.keys.get(key) === made) this.keys.delete(key)
        throw cause
      },
    )
    this.keys.set(key, made)
    return made
  }

  /**
   * Shown to one person alone in a conversation (`chat.postEphemeral`, `chat:write`): only
   * they see it, until they leave the conversation, and it is never kept as Slack's, so it
   * is not edited. Where Slack will not post it there — the app is not in the channel, or
   * the person is not (`channel_not_found`, `not_in_channel`, `user_not_in_channel`) — it
   * goes to their DM with the app instead (`tell`), as Junior's `deliverPrivateMessage`
   * does at getsentry/junior@f6836eb.
   */
  private privately(
    at: ConversationRef,
    said: Said & { only: string },
    key: string,
  ): Promise<Receipt> {
    const user = said.only.slice(said.only.indexOf(':') + 1)
    const text = slackText(said.text)
    const made = (async (): Promise<Receipt> => {
      try {
        const body = await this.api.call('chat.postEphemeral', this.opts.bot, {
          channel: at.place,
          user,
          ...(at.thread === '' ? {} : { thread_ts: at.thread }),
          text: topText(text),
          blocks: blocksOf(text, said.buttons) ?? [],
        })
        return { at, external: String(body.message_ts ?? ''), key }
      } catch (cause) {
        if (!(cause instanceof IntegrationRefused) || !NOT_THERE.has(cause.said)) throw cause
        this.keys.delete(key)
        const { only: _only, ...rest } = said
        return this.tell(said.only, rest, key)
      }
    })().catch((cause: unknown) => {
      if (this.keys.get(key) === made) this.keys.delete(key)
      throw cause
    })
    this.keys.set(key, made)
    return made
  }

  /**
   * Say something to one person alone: in their DM with the app
   * (`conversations.open`, which needs `im:write`), as a message of its own
   * there, whose thread is itself. An install from before that scope is
   * refused `missing_scope`, thrown like any refusal.
   */
  tell(person: string, said: Said, key: string): Promise<Receipt> {
    const before = this.keys.get(key)
    if (before) return before
    const user = person.slice(person.indexOf(':') + 1)
    const text = slackText(said.text)
    const made = (async (): Promise<Receipt> => {
      const opened = await this.api.call('conversations.open', this.opts.bot, { users: user })
      const place = (opened.channel as { id?: unknown } | undefined)?.id
      if (typeof place !== 'string' || place === '')
        throw new IntegrationRefused('slack', 'conversations.open', 'no_channel')
      const body = await this.posts(
        { integration: 'slack', place, thread: '' },
        key,
        text,
        said.buttons,
      )
      // A message of its own begins its thread: a long one's later pieces are in it.
      const thread = String(body.first ?? body.ts ?? '')
      return { at: { integration: 'slack', place, thread }, external: String(body.ts ?? ''), key }
    })().catch((cause: unknown) => {
      if (this.keys.get(key) === made) this.keys.delete(key)
      throw cause
    })
    this.keys.set(key, made)
    return made
  }

  /**
   * Post what is said, as one message or — past `MESSAGE_MOST` — as several
   * in order (`splitSlackText`), each under a key of its own made from the
   * one it was said under (`<key>#1`, `<key>#2`…), so a repeat that could not
   * tell whether Slack took them reads each back rather than posting it again.
   * Its buttons go under the last piece, whose `ts` is answered, with the
   * first's as `first`; a message of its own (`thread: ''`) keeps the later
   * pieces in the thread the first begins.
   */
  private async posts(
    at: ConversationRef,
    key: string,
    text: string,
    buttons: Said['buttons'],
  ): Promise<Record<string, unknown>> {
    const pieces = splitSlackText(text, MESSAGE_MOST)
    if (pieces.length <= 1) return this.post(at, key, text, blocksOf(text, buttons))
    const unsure = this.unsure.get(key) === true
    let where = at
    let first: unknown = null
    let body: Record<string, unknown> = {}
    for (const [place, piece] of pieces.entries()) {
      const pieceKey = `${key}#${place + 1}`
      const last = place === pieces.length - 1
      // A piece Slack took before a later one failed is not posted again when the whole is tried again.
      const taken = this.pieces.get(pieceKey)
      if (taken) body = taken
      else {
        if (unsure) this.unsure.set(pieceKey, true)
        body = await this.post(where, pieceKey, piece, last ? blocksOf(piece, buttons) : undefined)
        this.pieces.set(pieceKey, body)
      }
      if (place === 0) {
        first = body.ts
        if (where.thread === '') where = { ...where, thread: String(body.ts ?? '') }
      }
    }
    this.unsure.delete(key)
    return { ...body, first }
  }

  /**
   * Post a message once per key, though `chat.postMessage` takes no
   * idempotency key. Each post carries its key in Slack's `metadata`
   * (`SAID_EVENT`); one that could not tell whether Slack took it — a timeout
   * or a dropped connection, which may come after Slack posted — leaves its
   * key `unsure`, and the next try reads the thread back first and answers
   * with the post it finds rather than posting it again. A thread of `''` is
   * a message of its own, read back from the conversation's newest.
   */
  private async post(
    at: ConversationRef,
    key: string,
    text: string,
    blocks: ReturnType<typeof blocksOf>,
  ): Promise<Record<string, unknown>> {
    if (this.unsure.get(key)) {
      const found = await this.postedIn(at, key)
      if (found !== null) {
        this.unsure.delete(key)
        return { ts: found }
      }
    }
    try {
      const body = await this.api.call('chat.postMessage', this.opts.bot, {
        channel: at.place,
        ...(at.thread === '' ? {} : { thread_ts: at.thread }),
        text,
        blocks,
        unfurl_links: false,
        metadata: { event_type: SAID_EVENT, event_payload: { key } },
      })
      this.unsure.delete(key)
      return body
    } catch (cause) {
      // Refused is Slack's answer, so nothing was posted; unreachable cannot say.
      if (cause instanceof IntegrationUnreachable) this.unsure.set(key, true)
      else this.unsure.delete(key)
      throw cause
    }
  }

  /**
   * The `ts` of the message posted under `key` in its thread, or `null` where
   * it is not there. Slack not reached throws, so the post waits for a look
   * that can tell; a read Slack refuses (a scope the app lacks) cannot look at
   * all, and is `null`, so the reply is said rather than lost.
   */
  private async postedIn(at: ConversationRef, key: string): Promise<string | null> {
    return this.inThread(at, true, (one) => {
      const meta = one.metadata as
        | { event_type?: unknown; event_payload?: { key?: unknown } }
        | undefined
      return meta?.event_type === SAID_EVENT &&
        meta.event_payload?.key === key &&
        typeof one.ts === 'string'
        ? one.ts
        : null
    }).catch((cause: unknown) => {
      if (cause instanceof IntegrationRefused) return null
      throw cause
    })
  }

  /** The first message in a thread `pick` answers for, read a page at a time; `null` past the last. */
  private async inThread<T>(
    at: ConversationRef,
    metadata: boolean,
    pick: (one: Record<string, unknown>) => T | null,
  ): Promise<T | null> {
    let cursor: string | undefined
    for (let page = 0; page < READ_BACK_PAGES; page++) {
      // No thread yet: the conversation's own messages, newest first.
      const body = await this.api.call(
        at.thread === '' ? 'conversations.history' : 'conversations.replies',
        this.opts.bot,
        {
          channel: at.place,
          ...(at.thread === '' ? {} : { ts: at.thread }),
          ...(metadata ? { include_all_metadata: true } : {}),
          limit: 200,
          cursor,
        },
      )
      const messages = Array.isArray(body.messages) ? body.messages : []
      for (const one of messages as Record<string, unknown>[]) {
        const found = pick(one)
        if (found !== null) return found
      }
      const next = (body.response_metadata as { next_cursor?: unknown } | undefined)?.next_cursor
      if (typeof next !== 'string' || next === '') return null
      cursor = next
    }
    return null
  }

  async heard(
    at: ConversationRef,
    external: string,
  ): Promise<Extract<Envelope, { kind: 'message' }> | null> {
    const self = await this.self()
    // Read as the event it arrived as was, so it is handed back the same.
    const event = await this.inThread(at, false, (one) => (one.ts === external ? one : null)).catch(
      (cause: unknown) => {
        if (cause instanceof IntegrationRefused && GONE.has(cause.said)) return null
        throw cause
      },
    )
    if (event === null) return null
    const envelope = eventEnvelope(
      { team_id: self.team, event: { type: 'message', channel: at.place, ...event } },
      self,
    )
    return envelope?.kind === 'message' ? envelope : null
  }

  async answer(command: Extract<Envelope, { kind: 'command' }>, said: Said): Promise<void> {
    const url = this.responses.get(command.id)
    if (url === undefined) throw new IntegrationRefused('slack', 'response_url', 'no_response_url')
    const where = this.opts.responses ?? SLACK_RESPONSES
    if (!url.startsWith(where))
      throw new IntegrationRefused('slack', 'response_url', 'not_slacks_response_url')
    const text = slackText(said.text)
    const blocks = blocksOf(text, said.buttons)
    // One answer per command is all its `response_url` is for: the whole in sections, a fit on top.
    await this.api.respond(url, {
      response_type: 'ephemeral',
      text: topText(text),
      ...(blocks ? { blocks } : {}),
    })
  }

  /**
   * Draw a person's App Home (`views.publish`): Tade's own page in Slack, replaced whole, shown
   * to them alone. A row's buttons are a section's own: each a link where it has a `url`.
   */
  async page(person: string, page: Page): Promise<void> {
    const user = person.slice(person.indexOf(':') + 1)
    const blocks: unknown[] = [
      { type: 'header', text: { type: 'plain_text', text: page.title.slice(0, 150), emoji: true } },
    ]
    for (const row of page.rows.slice(0, 40)) {
      const made = blocksOf(slackText(row.text), row.buttons)
      blocks.push(
        ...(made ?? [{ type: 'section', text: { type: 'mrkdwn', text: slackText(row.text) } }]),
      )
    }
    await this.api.call('views.publish', this.opts.bot, {
      user_id: user,
      view: { type: 'home', blocks: blocks.slice(0, 100) },
    })
  }

  ask(at: ConversationRef, question: Question, key: string): Promise<Receipt> {
    return this.say(
      at,
      {
        text: question.text,
        buttons: question.options.map((one) => ({
          action: 'answer',
          label: one.label,
          value: one.value,
        })),
        ...(question.mention ? { mention: question.mention } : {}),
      },
      key,
    )
  }

  async status(at: ConversationRef, progress: Progress): Promise<void> {
    await this.api.call('agents.sessions.setStatus', this.opts.bot, {
      channel_id: at.place,
      thread_ts: at.thread,
      status: SESSION[progress],
    })
  }

  async who(externalId: string): Promise<ExternalPerson | null> {
    const colon = externalId.indexOf(':')
    const user = colon < 0 ? externalId : externalId.slice(colon + 1)
    const self = await this.self()
    let body: Record<string, unknown>
    try {
      body = await this.api.call('users.info', this.opts.bot, { user })
    } catch (cause) {
      if (cause instanceof IntegrationRefused && cause.said === 'user_not_found') return null
      throw cause
    }
    const one = (body.user ?? {}) as Record<string, unknown>
    const profile = (one.profile ?? {}) as Record<string, unknown>
    const name =
      [profile.display_name, profile.real_name, one.real_name, one.name].find(
        (said): said is string => typeof said === 'string' && said.trim() !== '',
      ) ?? null
    const team = typeof one.team_id === 'string' ? one.team_id : self.team
    // Slack confirms an address before it is a profile's (`users:read.email`).
    const email = typeof profile.email === 'string' ? profile.email.trim() : ''
    // A guest (single- or multi-channel, `is_restricted`/`is_ultra_restricted`) is not a member
    // of the workspace: treated as somebody of another organisation, who starts nothing and asks
    // for no access (account-linking design phase 4; Linear refuses Slack guests too).
    const guest = one.is_restricted === true || one.is_ultra_restricted === true
    return {
      id: `${team}:${user}`,
      name,
      outside: team !== self.team || one.is_stranger === true || guest,
      ...(team === self.team && self.workspace !== '' ? { workspace: self.workspace } : {}),
      ...(email !== '' ? { email } : {}),
    }
  }
}
