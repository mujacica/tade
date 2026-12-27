import { createHmac, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { ConversationRef, Progress, Receipt } from '@tade/integrations-core'
import type { FarEnd, Shown } from '@tade/integrations-core/conformance'
import { type WebSocket, WebSocketServer } from 'ws'
import { SlackIntegration, type SlackOptions } from './index.ts'
import { BOT_SCOPES } from './manifest.ts'

// A fake Slack, for testing Tade's Slack end without a real workspace, app or
// token (Amir's rule, 2026-12-09: no real subscriptions or keys in testing).
// Grown from the phase-0 spike's `fake-slack.ts`.
//
// It follows Slack's documented shapes, read 2026-12-09:
//   - **Web API**: `POST /api/<method>`, `Authorization: Bearer`, a form or JSON
//     body; HTTP 200 `{ok: true, …}` or `{ok: false, error}`; rate limiting is
//     HTTP 429 with `Retry-After` (seconds) and `{ok: false, error: "ratelimited"}`.
//   - **Tokens**: a bot token (`xoxb-`) for the Web API, an app-level token
//     (`xapp-`) for `apps.connections.open` alone (`not_allowed_token_type`).
//   - **Socket Mode**: `apps.connections.open` → a URL; the socket says
//     `hello`, then sends envelopes `{envelope_id, type, payload, retry_attempt,
//     retry_reason}`, **each to one connection**. One not acknowledged within
//     3 s (`ackMs`) is sent again with `retry_reason: "timeout"`, and one whose
//     socket closed before it was acknowledged is sent on the next. A refresh is
//     a `disconnect` envelope (`refresh_requested`) on the old socket, which
//     Slack keeps open a while and then closes (`refresh`).
//   - **Events API over HTTP** (`webhook`): the same payloads, signed with the
//     signing secret (`X-Slack-Signature`), sent again on a non-2xx answer with
//     `X-Slack-Retry-Num` and `X-Slack-Retry-Reason`.
//   - **Events**: `message` with `channel_type` (`im`, `channel`), `app_mention`
//     — both for a mention in a channel, as Slack sends both where the app
//     subscribes to both — `agent_session_stopped` for the native Stop, and
//     `channel_shared`/`channel_unshared` as Slack Connect comes and goes.
//     A button press is an `interactive` envelope with a `block_actions` payload,
//     and the slash command a `slash_commands` one; over HTTP each is a form,
//     posted to `/interactive` and `/commands` beside the events' URL.
//   - **Methods**: `auth.test`, `apps.connections.open`, `chat.postMessage`
//     (`channel_not_found`, `no_text`; about one message a second per channel,
//     with a short burst allowed), `chat.update` (`message_not_found`,
//     `cant_update_message`), `conversations.replies` (a thread, oldest
//     first, a message's `metadata` only with `include_all_metadata`; paged by
//     `limit` and `cursor`), `conversations.history` (a conversation's own
//     messages, not its threads' replies, newest first, paged the same),
//     `conversations.open` (`users` → `channel.id`, the app's DM with them;
//     `user_not_found`), `conversations.info` (`channel.is_ext_shared`;
//     `channel_not_found`, `missing_scope` without `channels:read`), `agents.sessions.setStatus` (`status` ∈
//     active|processing|suspended|closed; a session is `channel_id` +
//     `thread_ts`), `reactions.add` (`already_reacted`), `reactions.remove`
//     (`no_reaction`), `users.info` (`user_not_found`), `users.lookupByEmail`
//     (`users_not_found`).
//   - **Making an app** (`apps.manifest.create`, with an App Configuration
//     Token `xoxe.xoxp-…`; `invalid_auth` for any other): the app's id, its
//     `credentials` and an `oauth_authorize_url`. **Allow** is
//     `oauth.v2.access` with the client id and secret in the form and the
//     one-time `code` Allow handed back (`invalid_code` for any other, or
//     twice): the bot token this fake answers to, the team, and `authed_user`,
//     the person who pressed Allow (`allow`). `tooling.tokens.rotate` takes a
//     refresh token once and answers a configuration token and the next one;
//     `apps.manifest.update` sets a made app's manifest again (`app_not_found`).
//
// **What it cannot prove** is anything only Slack decides: that a real
// manifest is accepted, how the agent view, the status and the Stop button are
// drawn, Slack's exact error words where its docs do not name them (marked
// `ASSUMED` below), its real limits, latency and redelivery timing, and how
// often it really refreshes a socket.

export const TEAM = 'T0FAKE0001'
export const OTHER_TEAM = 'T0OTHERORG'
const APP_ID = 'A0FAKE0001'
export const BOT_USER = 'U0FAKEBOT1'
export const PERSON = 'U0FAKEAMIR'
export const STRANGER = 'U0FAKEBEA2'
export const OUTSIDER = 'U0OUTSIDE3'
export const DM = 'D0FAKEDM01'
export const CHANNEL = 'C0FAKECHAN'
const STATUSES = new Set(['active', 'processing', 'suspended', 'closed'])
/** The methods that write, which `refuseNext` refuses the next of. */
const WRITES = new Set([
  'conversations.open',
  'chat.postMessage',
  'chat.postEphemeral',
  'chat.update',
  'agents.sessions.setStatus',
  'reactions.add',
  'reactions.remove',
  // The App Home, which Slack refuses as any write: ratelimited, not_enabled (no Home tab), …
  'views.publish',
])

/**
 * The signature Slack puts on what it sends (`X-Slack-Signature`): an
 * HMAC-SHA256 with the app's signing secret of `v0:<timestamp>:<body>`. The
 * fake signs as Slack does; checking it is the server's one door's
 * (`@tade/web`'s `checkDelivery`), never the integration's.
 */
export function slackSignature(secret: string, stamp: string, body: string): string {
  return `v0=${createHmac('sha256', secret).update(`v0:${stamp}:${body}`).digest('hex')}`
}

export interface FakeMessage {
  ts: string
  user: string
  text: string
  thread_ts?: string
  edits: string[]
  /** Its buttons: `action_id`, `value` and the words on it, as its blocks gave them. */
  buttons: { action_id: string; value: string; label: string; url?: string }[]
  reactions: string[]
  /** What it was posted with as `metadata`: `event_type` and `event_payload`. */
  metadata?: { event_type: string; event_payload: Record<string, unknown> }
}

/** A message shown to one person alone (`chat.postEphemeral`): Slack keeps no copy of it. */
export interface Ephemeral {
  channel: string
  user: string
  thread?: string
  /** The `message_ts` Slack answered with, which a press on it names. */
  ts: string
  text: string
  buttons: FakeMessage['buttons']
}

export interface Seen {
  method: string
  status: number
  ok: boolean
  error?: string
  at: number
  args: Record<string, unknown>
}

interface Envelope {
  id: string
  type: string
  payload: Record<string, unknown>
  sentAt: number
  ackedAt: number | null
  /** How many times it was sent again. */
  retries: number
  /** The socket it was last sent on. */
  on: WebSocket | null
  timer: NodeJS.Timeout | null
}

export interface FakeSlackOptions {
  /** How long an envelope may go unacknowledged before it is sent again; 3 s, as Slack's. */
  ackMs?: number
  /** How long a refreshed socket is kept open after its successor said hello. */
  drainMs?: number
  /** How many times an unacknowledged envelope is sent again. Slack: 3. */
  retries?: number
}

export class FakeSlack {
  readonly bot = `xoxb-fake-${randomBytes(6).toString('hex')}`
  readonly app = `xapp-fake-${randomBytes(6).toString('hex')}`
  /** An App Configuration Token Slack would make for a member of the workspace. */
  readonly configuration = `xoxe.xoxp-1-fake${randomBytes(8).toString('hex')}`
  /** The apps made with `apps.manifest.create`, each with its manifest and credentials. */
  readonly made: Array<{
    app: string
    manifest: Record<string, unknown>
    client: string
    secret: string
    signing: string
  }> = []
  /** Refresh tokens `tooling.tokens.rotate` takes, each once: the one handed out, then each it answered with. */
  readonly refreshes = new Set<string>([`xoxe-1-refresh-${randomBytes(6).toString('hex')}`])
  /**
   * The scopes the bot token was granted, said on every answer as Slack does
   * (`x-oauth-scopes`): every scope the manifest asks for, unless a test takes
   * some away, as an app made before they were added lacks them.
   */
  scopes: string[] = [...BOT_SCOPES]
  /** Codes Sign in with Slack handed back, each spent once by `openid.connect.token`. */
  private readonly openIds = new Map<string, { client: string; user: string; nonce: string }>()
  /** Codes Allow handed back, each spent once by `oauth.v2.access`. */
  private readonly codes = new Map<string, { client: string; user: string }>()
  readonly signing = randomBytes(16).toString('hex')
  /** Messages by channel. */
  readonly messages = new Map<string, FakeMessage[]>([
    [DM, []],
    [CHANNEL, []],
  ])
  /** Agent sessions by `channel/thread_ts`. */
  readonly sessions = new Map<string, { status: string; history: string[] }>()
  readonly seen: Seen[] = []
  readonly envelopes: Envelope[] = []
  /** The people in the workspace, and the outsider in a shared channel. */
  readonly users = new Map<string, { name: string; team: string; email?: string }>([
    [PERSON, { name: 'Amir', team: TEAM, email: 'amir@example.test' }],
    [STRANGER, { name: 'Bea', team: TEAM, email: 'bea@example.test' }],
    [OUTSIDER, { name: 'Out Sider', team: OTHER_TEAM }],
  ])
  /** Methods to answer 429 the next n times, with this `Retry-After`. */
  readonly limit = new Map<string, { times: number; retryAfter: number }>()
  /**
   * What was shown to one person alone (`chat.postEphemeral`), oldest first: Slack keeps no
   * copy anybody else can read, and neither does `messages`.
   */
  readonly ephemerals: Ephemeral[] = []
  /** Each person's App Home as Tade last published it (`views.publish`). */
  readonly homes = new Map<string, Record<string, unknown>>()
  /** Channels the app is not in: `chat.postEphemeral` there is refused `not_in_channel`. */
  readonly notIn = new Set<string>()
  /** People who are guests of the workspace (`is_restricted`): single- or multi-channel. */
  readonly guests = new Set<string>()
  /** Channels shared with another organisation (Slack Connect): `conversations.info`'s `is_ext_shared`. */
  readonly sharedChannels = new Set<string>()
  /**
   * An app made before `channels:read` and `groups:read` were in the manifest:
   * `conversations.info` is refused `missing_scope`, as Slack refuses a method
   * the token has no scope for.
   */
  scopeless = false
  /** Acknowledgements to lose, as a socket that dropped them would. */
  loseAcks = 0
  /** Where envelopes go over HTTP instead of a socket, signed. */
  webhook: string | null = null
  /**
   * What was answered at each slash command's `response_url`, oldest first: to
   * whom, and what (`response_type: ephemeral` is shown only to them).
   */
  readonly responses: {
    user: string
    text: string
    type: string
    /** How it was answered: at once, as the command's request was (`immediate`), or later at its `response_url`. */
    via: 'immediate' | 'response_url'
  }[] = []
  /**
   * Each command's `response_url`, by its path: to whom an answer there is
   * shown, how many times it was used, and when it was made. Slack takes five
   * answers within thirty minutes (`RESPONSE_USES`, `RESPONSE_MS`).
   */
  private readonly respondTo = new Map<string, { user: string; used: number; at: number }>()
  /** The bodies the webhook answered with, newest last. */
  readonly answered: string[] = []
  /** What a webhook delivery failed with, before Slack sent it again. */
  readonly undelivered: string[] = []
  private refusing: string | null = null
  /** Methods to do and then not answer, the connection dropped, as an answer lost on the way. */
  private readonly losing = new Set<string>()
  private readonly opts: Required<FakeSlackOptions>
  private readonly lastPosts = new Map<string, number[]>()
  private readonly sockets = new Set<WebSocket>()
  /** Sockets told to go, kept open until a successor says hello. */
  private readonly draining = new Set<WebSocket>()
  private clock = 1_733_700_000
  private readonly http: Server
  private readonly wss = new WebSocketServer({ noServer: true })
  port = 0

  constructor(opts: FakeSlackOptions = {}) {
    this.opts = {
      ackMs: opts.ackMs ?? 3_000,
      drainMs: opts.drainMs ?? 20,
      retries: opts.retries ?? 3,
    }
    this.http = createServer((req, res) => {
      this.route(req, res).catch((cause: unknown) =>
        this.send(res, 500, { ok: false, error: 'fatal_error', detail: String(cause) }),
      )
    })
  }

  async start(): Promise<this> {
    this.http.on('upgrade', (req, socket, head) => {
      if (!(req.url ?? '').startsWith('/link/')) return socket.destroy()
      this.wss.handleUpgrade(req, socket, head, (sock) => this.connected(sock))
    })
    await new Promise<void>((resolve) => this.http.listen(0, '127.0.0.1', () => resolve()))
    const address = this.http.address()
    this.port = typeof address === 'object' && address !== null ? address.port : 0
    return this
  }

  /** Where its Web API is. */
  get api(): string {
    return `http://127.0.0.1:${this.port}/api/`
  }

  async stop(): Promise<void> {
    for (const one of this.envelopes) if (one.timer) clearTimeout(one.timer)
    for (const socket of this.sockets) socket.terminate()
    this.wss.close()
    this.http.closeAllConnections()
    await new Promise((resolve) => this.http.close(resolve))
  }

  /**
   * A person pressing Allow on Slack's page for an app made here: the code
   * Slack would send the browser back with, spent once by `oauth.v2.access`.
   */
  allow(client: string, user = PERSON): string {
    const code = `${randomBytes(4).toString('hex')}.${randomBytes(8).toString('hex')}`
    this.codes.set(code, { client, user })
    return code
  }

  /**
   * A person signing in with Slack (OpenID) to an app made here, with the nonce the sign-in
   * was begun with: the code Slack would send the browser back with.
   */
  signIn(client: string, nonce: string, user = PERSON): string {
    const code = `oid.${randomBytes(8).toString('hex')}`
    this.openIds.set(code, { client, user, nonce })
    return code
  }

  /** An integration talking to this fake: over a socket, or over signed requests where `webhook` is set. */
  integration(over: Partial<SlackOptions> = {}): SlackIntegration {
    return new SlackIntegration({
      bot: this.bot,
      ...(this.webhook === null ? { app: this.app } : {}),
      api: { url: this.api },
      responses: `http://127.0.0.1:${this.port}/respond/`,
      backoff: [10, 50, 100],
      ...over,
    })
  }

  private ts(): string {
    this.clock += 1
    return `${this.clock}.${String(randomBytes(3).readUIntBE(0, 3) % 1_000_000).padStart(6, '0')}`
  }

  private list(channel: string): FakeMessage[] {
    const list = this.messages.get(channel)
    if (!list) throw new Error(`the fake has no channel ${channel}`)
    return list
  }

  /** The app's DM with somebody: the person's is `DM`, anybody else's their own. */
  dmWith(user: string): string {
    const id = user === PERSON ? DM : `D${user.slice(1)}`
    if (!this.messages.has(id)) this.messages.set(id, [])
    return id
  }

  // --- the people, in the fake workspace ---

  /**
   * Somebody writes in their own DM with the app, or in a thread there: a
   * `message.im` event. Each person's DM is its own conversation, as in Slack,
   * so a stranger never writes in the person's.
   */
  /** Somebody opens the app's Home tab: an `app_home_opened` event. */
  openHome(user = PERSON): void {
    this.emit({
      type: 'app_home_opened',
      user,
      channel: this.dmWith(user),
      tab: 'home',
      event_ts: this.ts(),
    })
  }

  dm(text: string, opts: { thread?: string; user?: string } = {}): FakeMessage {
    const user = opts.user ?? PERSON
    const channel = this.dmWith(user)
    const m: FakeMessage = {
      ts: this.ts(),
      user,
      text,
      edits: [],
      buttons: [],
      reactions: [],
      ...(opts.thread ? { thread_ts: opts.thread } : {}),
    }
    this.list(channel).push(m)
    this.emit({
      type: 'message',
      channel,
      channel_type: 'im',
      user,
      text,
      ts: m.ts,
      event_ts: m.ts,
      ...(opts.thread ? { thread_ts: opts.thread } : {}),
    })
    return m
  }

  /**
   * Somebody writes in the channel: a mention of the bot is sent twice, as
   * `app_mention` and as the channel's `message`, as Slack does for an app
   * subscribed to both.
   */
  say(text: string, opts: { thread?: string; user?: string } = {}): FakeMessage {
    const user = opts.user ?? PERSON
    const team = this.users.get(user)?.team ?? TEAM
    const m: FakeMessage = {
      ts: this.ts(),
      user,
      text,
      edits: [],
      buttons: [],
      reactions: [],
      ...(opts.thread ? { thread_ts: opts.thread } : {}),
    }
    this.list(CHANNEL).push(m)
    const event = {
      channel: CHANNEL,
      user,
      text,
      ts: m.ts,
      event_ts: m.ts,
      ...(team === TEAM ? {} : { user_team: team }),
      ...(opts.thread ? { thread_ts: opts.thread } : {}),
    }
    if (text.includes(`<@${BOT_USER}>`)) this.emit({ type: 'app_mention', ...event })
    this.emit({ type: 'message', channel_type: 'channel', ...event })
    return m
  }

  /**
   * A channel is shared with another organisation, or no longer is: what
   * `conversations.info` answers changes, and Slack sends `channel_shared`
   * (`connected_team_id`) or `channel_unshared` (`previously_connected_team_id`).
   */
  share(channel: string, shared = true): void {
    if (shared) this.sharedChannels.add(channel)
    else this.sharedChannels.delete(channel)
    this.emit(
      shared
        ? { type: 'channel_shared', connected_team_id: OTHER_TEAM, channel, event_ts: this.ts() }
        : {
            type: 'channel_unshared',
            previously_connected_team_id: OTHER_TEAM,
            channel,
            is_ext_shared: false,
            event_ts: this.ts(),
          },
    )
  }

  /** Somebody presses Stop on a session: `agent_session_stopped`. */
  pressStop(channel: string, thread: string, user = PERSON): void {
    this.emit({
      type: 'agent_session_stopped',
      user,
      channel,
      thread_ts: thread,
      streaming_message_ts: [],
      event_ts: this.ts(),
    })
  }

  /** Somebody presses a button on one of the app's messages, by its value: `block_actions`. */
  press(channel: string, ts: string, value: string, user = PERSON): void {
    const message = this.list(channel).find((one) => one.ts === ts)
    const button = message?.buttons.find((one) => one.value === value)
    if (!message || !button) throw new Error(`there is no button ${value} on ${channel}/${ts}`)
    const payload = {
      type: 'block_actions',
      user: { id: user, team_id: this.users.get(user)?.team ?? TEAM },
      team: { id: TEAM },
      api_app_id: APP_ID,
      container: {
        type: 'message',
        message_ts: ts,
        channel_id: channel,
        ...(message.thread_ts ? { thread_ts: message.thread_ts } : {}),
      },
      channel: { id: channel },
      message: {
        ts,
        text: message.text,
        ...(message.thread_ts ? { thread_ts: message.thread_ts } : {}),
      },
      actions: [
        { type: 'button', action_id: button.action_id, value: button.value, action_ts: this.ts() },
      ],
    }
    this.deliver('interactive', payload)
  }

  /**
   * The person a private card was for presses one of its buttons: `block_actions` from an
   * ephemeral message, whose container Slack marks `is_ephemeral` and which carries no
   * `message` (Slack keeps none to send).
   */
  pressEphemeral(card: Ephemeral, value: string): void {
    const button = card.buttons.find((one) => one.value === value)
    if (!button) throw new Error(`there is no button ${value} on the card for ${card.user}`)
    this.deliver('interactive', {
      type: 'block_actions',
      user: { id: card.user, team_id: this.users.get(card.user)?.team ?? TEAM },
      team: { id: TEAM },
      api_app_id: APP_ID,
      container: {
        type: 'message',
        message_ts: card.ts,
        channel_id: card.channel,
        is_ephemeral: true,
        ...(card.thread ? { thread_ts: card.thread } : {}),
      },
      channel: { id: card.channel },
      actions: [
        { type: 'button', action_id: button.action_id, value: button.value, action_ts: this.ts() },
      ],
    })
  }

  /**
   * The slash command typed in a channel: a `slash_commands` envelope over the
   * socket, and over HTTP the form Slack posts to the command's own URL.
   */
  command(text: string, channel: string, user = PERSON): void {
    const path = `/respond/${randomBytes(8).toString('hex')}`
    this.respondTo.set(path, { user, used: 0, at: Date.now() })
    this.deliver('slash_commands', {
      token: 'verification-token-unused',
      team_id: TEAM,
      api_app_id: APP_ID,
      channel_id: channel,
      user_id: user,
      command: '/tade',
      text,
      trigger_id: randomBytes(8).toString('hex'),
      response_url: `http://127.0.0.1:${this.port}${path}`,
    })
  }

  /** The newest envelope, sent again as Slack's own retry does (`retry_reason: timeout`). */
  again(): void {
    const last = this.envelopes.at(-1)
    if (!last) return
    last.retries += 1
    this.send1(last, 'timeout')
  }

  /** The next write is refused with this word. */
  refuseNext(word: string): void {
    this.refusing = word
  }

  /** The next call of this method is done, and its answer lost: the connection drops before it. */
  loseNextAnswer(method: string): void {
    this.losing.add(method)
  }

  // --- Socket Mode ---

  /** The sockets open now, the ones being refreshed included. */
  get open(): number {
    return this.sockets.size
  }

  /** Every socket open now is told to go, as Slack's refresh does, and closed once a successor is up. */
  refresh(): void {
    for (const socket of this.sockets) {
      if (this.draining.has(socket)) continue
      this.draining.add(socket)
      socket.send(
        JSON.stringify({
          type: 'disconnect',
          reason: 'refresh_requested',
          debug_info: { host: 'fake-slack' },
        }),
      )
    }
  }

  /** Slack turns Socket Mode off for the app: `link_disabled` on every socket. */
  disable(): void {
    for (const socket of this.sockets)
      socket.send(JSON.stringify({ type: 'disconnect', reason: 'link_disabled' }))
  }

  /** The socket an envelope goes to: the newest one not being refreshed, or one being refreshed while none is. */
  private live(): WebSocket | null {
    const all = [...this.sockets]
    return (
      all.reverse().find((one) => !this.draining.has(one)) ??
      all.find((one) => this.draining.has(one)) ??
      null
    )
  }

  private connected(socket: WebSocket): void {
    this.sockets.add(socket)
    socket.on('close', () => {
      this.sockets.delete(socket)
      this.draining.delete(socket)
      // What it took and never acknowledged goes on the next socket.
      for (const one of this.envelopes)
        if (one.on === socket && one.ackedAt === null) this.retryOn(one)
    })
    socket.on('message', (data) => {
      const ack = JSON.parse(String(data)) as { envelope_id?: string }
      if (this.loseAcks > 0) {
        this.loseAcks -= 1
        return
      }
      const one = this.envelopes.find((x) => x.id === ack.envelope_id)
      if (one && one.ackedAt === null) {
        one.ackedAt = Date.now()
        if (one.timer) clearTimeout(one.timer)
      }
    })
    socket.send(
      JSON.stringify({
        type: 'hello',
        num_connections: this.sockets.size,
        debug_info: { host: 'fake-slack', approximate_connection_time: 18060 },
        connection_info: { app_id: APP_ID },
      }),
    )
    // A successor is up: the sockets being refreshed close a little later, as Slack's do.
    if (this.draining.size > 0) {
      const going = [...this.draining]
      setTimeout(() => {
        for (const old of going) old.close(1000, 'refreshed')
      }, this.opts.drainMs).unref()
    }
    // Anything nobody had a socket for goes now.
    for (const one of this.envelopes)
      if (one.ackedAt === null && one.on === null) this.send1(one, one.retries > 0 ? 'timeout' : '')
  }

  private retryOn(one: Envelope): void {
    one.on = null
    if (one.retries >= this.opts.retries) return
    one.retries += 1
    if (this.live() !== null) this.send1(one, 'timeout')
  }

  private emit(event: Record<string, unknown>): void {
    const id = randomBytes(8).toString('hex')
    const payload = {
      token: 'verification-token-unused',
      team_id: TEAM,
      api_app_id: APP_ID,
      event,
      type: 'event_callback',
      event_id: `Ev${id}`,
      event_time: Math.floor(Date.now() / 1000),
      authorizations: [{ team_id: TEAM, user_id: BOT_USER, is_bot: true }],
    }
    this.deliver('events_api', payload, id)
  }

  private deliver(
    type: string,
    payload: Record<string, unknown>,
    id = randomBytes(8).toString('hex'),
  ): void {
    const one: Envelope = {
      id,
      type,
      payload,
      sentAt: Date.now(),
      ackedAt: null,
      retries: 0,
      on: null,
      timer: null,
    }
    this.envelopes.push(one)
    this.send1(one, '')
  }

  private send1(one: Envelope, reason: string): void {
    if (this.webhook !== null) {
      void this.post(one, reason)
      return
    }
    const socket = this.live()
    one.on = socket
    if (socket === null) return
    socket.send(
      JSON.stringify({
        envelope_id: one.id,
        payload: one.payload,
        type: one.type,
        accepts_response_payload: false,
        retry_attempt: one.retries,
        retry_reason: reason,
      }),
    )
    if (one.timer) clearTimeout(one.timer)
    one.timer = setTimeout(() => {
      if (one.ackedAt === null && one.retries < this.opts.retries) {
        one.retries += 1
        this.send1(one, 'timeout')
      }
    }, this.opts.ackMs)
    one.timer.unref()
  }

  /** An envelope over HTTP, signed as Slack signs it, and sent again on a refusal. */
  private async post(one: Envelope, reason: string): Promise<void> {
    const url = this.webhook
    if (url === null) return
    // A press and the command are forms, each to where the manifest sends it (`slackManifest`).
    const form = one.type === 'interactive' || one.type === 'slash_commands'
    const body =
      one.type === 'interactive'
        ? new URLSearchParams({ payload: JSON.stringify(one.payload) }).toString()
        : one.type === 'slash_commands'
          ? new URLSearchParams(one.payload as Record<string, string>).toString()
          : JSON.stringify(one.payload)
    const stamp = String(Math.floor(Date.now() / 1000))
    const path =
      one.type === 'interactive' ? '/interactive' : one.type === 'slash_commands' ? '/commands' : ''
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
        'x-slack-signature': slackSignature(this.signing, stamp, body),
        'x-slack-request-timestamp': stamp,
        ...(one.retries > 0
          ? { 'x-slack-retry-num': String(one.retries), 'x-slack-retry-reason': reason }
          : {}),
      },
      body,
    }).catch((cause: unknown) => {
      // Slack sends it again, as it would; what failed is kept for a test to read.
      this.undelivered.push(String(cause))
      return null
    })
    if (res?.ok) {
      const answered = await res.text()
      this.answered.push(answered)
      // A command's request answered with words is shown to its giver at once (ASSUMED: `{}` shows nothing).
      if (one.type === 'slash_commands') this.shownAtOnce(one.payload, answered)
      one.ackedAt = Date.now()
      return
    }
    if (one.retries >= this.opts.retries) return
    one.retries += 1
    await this.post(one, 'http_error')
  }

  private shownAtOnce(payload: Record<string, unknown>, answered: string): void {
    const user = String(payload.user_id)
    // Slack shows a plain-text answer as it is, and a JSON one by its `text`;
    // a door that answered JSON it could not have meant throws here, in the test.
    if (!answered.trimStart().startsWith('{')) {
      if (answered.trim() !== '')
        this.responses.push({ user, text: answered, type: 'ephemeral', via: 'immediate' })
      return
    }
    const body = JSON.parse(answered) as Record<string, unknown>
    if (typeof body.text !== 'string') return
    this.responses.push({
      user,
      text: body.text,
      type: String(body.response_type ?? 'ephemeral'),
      via: 'immediate',
    })
  }

  /** Slack's check of a request URL, as it makes one when the app is set up. */
  async challenge(value: string): Promise<string> {
    const one: Envelope = {
      id: 'challenge',
      type: 'url_verification',
      payload: { token: 'verification-token-unused', challenge: value, type: 'url_verification' },
      sentAt: Date.now(),
      ackedAt: null,
      retries: this.opts.retries,
      on: null,
      timer: null,
    }
    await this.post(one, '')
    return this.answered.at(-1) ?? ''
  }

  // --- the Web API ---

  private send(
    res: ServerResponse,
    status: number,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers })
    res.end(JSON.stringify(body))
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.url ?? '').replace(/^\/api\//, '').split('?')[0] ?? ''
    let text = ''
    for await (const chunk of req) text += chunk
    // A command's `response_url`: JSON, no token; ASSUMED to answer `ok` as
    // text, and a URL used up or past its time `404 used_url` / `expired_url`.
    if ((req.url ?? '').startsWith('/respond/')) {
      const way = this.respondTo.get(req.url ?? '')
      const no = (word: string) => res.writeHead(404, { 'content-type': 'text/plain' }).end(word)
      if (way === undefined) return void no('invalid_url')
      if (Date.now() - way.at > RESPONSE_MS) return void no('expired_url')
      if (way.used >= RESPONSE_USES) return void no('used_url')
      way.used += 1
      const user = way.user
      const body = JSON.parse(text) as Record<string, unknown>
      this.responses.push({
        user,
        text: String(body.text ?? ''),
        type: String(body.response_type ?? 'ephemeral'),
        via: 'response_url',
      })
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
      return
    }
    const type = req.headers['content-type'] ?? ''
    const args: Record<string, unknown> = type.includes('json')
      ? text
        ? (JSON.parse(text) as Record<string, unknown>)
        : {}
      : Object.fromEntries(new URLSearchParams(text))
    const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? str('token')
    const answer = (
      status: number,
      body: Record<string, unknown>,
      headers?: Record<string, string>,
    ) => {
      const one: Seen = { method, status, ok: body.ok === true, at: Date.now(), args }
      if (typeof body.error === 'string') one.error = body.error
      this.seen.push(one)
      if (this.losing.delete(method)) return void res.destroy()
      this.send(res, status, body, headers)
    }
    const fail = (error: string) => answer(200, { ok: false, error })

    const limited = this.limit.get(method)
    if (limited && limited.times > 0) {
      limited.times -= 1
      return answer(
        429,
        { ok: false, error: 'ratelimited' },
        { 'retry-after': String(limited.retryAfter) },
      )
    }
    // Allow's code, exchanged with the app's client id and secret in the form.
    if (method === 'oauth.v2.access') {
      const made = this.made.find((one) => one.client === str('client_id'))
      if (!made || made.secret !== str('client_secret')) return fail('invalid_client_id')
      const allowed = this.codes.get(str('code'))
      if (!allowed || allowed.client !== made.client) return fail('invalid_code')
      this.codes.delete(str('code'))
      return answer(200, {
        ok: true,
        app_id: made.app,
        access_token: this.bot,
        token_type: 'bot',
        bot_user_id: BOT_USER,
        team: { id: TEAM, name: 'Fake workspace' },
        authed_user: { id: allowed.user },
      })
    }
    // Sign in with Slack's code (`signIn`), traded for an id_token naming who signed in.
    if (method === 'openid.connect.token') {
      const made = this.made.find((one) => one.client === str('client_id'))
      if (!made || made.secret !== str('client_secret')) return fail('invalid_client_id')
      const signed = this.openIds.get(str('code'))
      if (!signed || signed.client !== made.client) return fail('invalid_code')
      this.openIds.delete(str('code'))
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
      const claims = {
        iss: 'https://slack.com',
        aud: made.client,
        exp: Math.floor(Date.now() / 1000) + 3_600,
        nonce: signed.nonce,
        'https://slack.com/team_id': this.users.get(signed.user)?.team ?? TEAM,
        'https://slack.com/user_id': signed.user,
        email: this.users.get(signed.user)?.email,
        email_verified: true,
      }
      return answer(200, {
        ok: true,
        access_token: `xoxp-openid-${randomBytes(6).toString('hex')}`,
        token_type: 'Bearer',
        // Unsigned (`alg: none`): the fake proves shapes, never Slack's keys.
        id_token: `${part({ alg: 'none' })}.${part(claims)}.`,
      })
    }
    // A configuration token renewed by its refresh token, which is spent: the next one comes with it.
    if (method === 'tooling.tokens.rotate') {
      if (!this.refreshes.delete(str('refresh_token'))) return fail('invalid_refresh_token')
      const next = `xoxe-1-refresh-${randomBytes(6).toString('hex')}`
      this.refreshes.add(next)
      return answer(200, { ok: true, token: this.configuration, refresh_token: next })
    }
    if (token === '') return fail('not_authed')
    if (method === 'apps.manifest.update') {
      if (token !== this.configuration) return fail('invalid_auth')
      const one = this.made.find((made) => made.app === str('app_id'))
      if (!one) return fail('app_not_found')
      one.manifest =
        typeof args.manifest === 'string'
          ? (JSON.parse(args.manifest) as Record<string, unknown>)
          : ((args.manifest as Record<string, unknown>) ?? {})
      return answer(200, { ok: true, app_id: one.app, permissions_updated: false })
    }
    if (method === 'apps.manifest.create') {
      if (token !== this.configuration) return fail('invalid_auth')
      const manifest =
        typeof args.manifest === 'string'
          ? (JSON.parse(args.manifest) as Record<string, unknown>)
          : ((args.manifest as Record<string, unknown>) ?? {})
      if (!manifest.display_information) return fail('invalid_manifest')
      const one = {
        app: `A0MADE${String(this.made.length).padStart(4, '0')}`,
        manifest,
        client: `${TEAM}.${randomBytes(4).toString('hex')}`,
        secret: randomBytes(16).toString('hex'),
        signing: randomBytes(16).toString('hex'),
      }
      this.made.push(one)
      return answer(200, {
        ok: true,
        app_id: one.app,
        credentials: {
          client_id: one.client,
          client_secret: one.secret,
          verification_token: randomBytes(12).toString('hex'),
          signing_secret: one.signing,
        },
        oauth_authorize_url: `https://slack.com/oauth/v2/authorize?client_id=${one.client}`,
      })
    }
    const isApp = token === this.app
    if (!isApp && token !== this.bot) return fail('invalid_auth')

    if (method === 'apps.connections.open') {
      if (!isApp) return fail('not_allowed_token_type')
      return answer(200, {
        ok: true,
        url: `ws://127.0.0.1:${this.port}/link/?ticket=${randomBytes(8).toString('hex')}&app_id=${APP_ID}`,
      })
    }
    if (isApp) return fail('not_allowed_token_type')
    if (WRITES.has(method) && this.refusing !== null) {
      const word = this.refusing
      this.refusing = null
      return fail(word)
    }
    // Blocks arrive as JSON inside a form, or as JSON in a JSON body.
    const blocks: unknown[] =
      typeof args.blocks === 'string'
        ? (JSON.parse(args.blocks) as unknown[])
        : Array.isArray(args.blocks)
          ? args.blocks
          : []
    const buttonsOf = () =>
      blocks.flatMap((block) => {
        const elements = (block as { elements?: unknown[] }).elements ?? []
        return elements
          .filter((one) => (one as { type?: string }).type === 'button')
          .map((one) => {
            const b = one as {
              action_id: string
              value: string
              url?: string
              text?: { text?: string }
            }
            return {
              action_id: b.action_id,
              value: b.value,
              label: b.text?.text ?? '',
              ...(b.url ? { url: b.url } : {}),
            }
          })
      })

    switch (method) {
      case 'auth.test':
        return answer(
          200,
          {
            ok: true,
            url: 'https://fake.slack.com/',
            team: 'Fake workspace',
            user: 'tade-next',
            team_id: TEAM,
            user_id: BOT_USER,
            bot_id: 'B0FAKEBOT1',
            is_enterprise_install: false,
          },
          { 'x-oauth-scopes': this.scopes.join(',') },
        )
      case 'agents.sessions.setStatus': {
        const channel = str('channel_id')
        if (!this.messages.has(channel)) return fail('channel_not_found')
        if (channel.startsWith('D') && !str('thread_ts')) return fail('invalid_arguments') // ASSUMED: the docs say thread_ts is required in a DM, not the error's name
        const status = str('status')
        if (!STATUSES.has(status)) return fail('invalid_arguments') // ASSUMED, as above
        const key = `${channel}/${str('thread_ts')}`
        const session = this.sessions.get(key) ?? { status: 'active', history: [] }
        session.status = status
        session.history.push(status)
        this.sessions.set(key, session)
        return answer(200, { ok: true, status, agent_status: status, title: str('title') })
      }
      case 'chat.postMessage': {
        const channel = str('channel')
        const list = this.messages.get(channel)
        if (list === undefined) return fail('channel_not_found')
        if (!str('text') && blocks.length === 0) return fail('no_text')
        // About one message a second per channel, with a burst of five allowed.
        const now = Date.now()
        const recent = (this.lastPosts.get(channel) ?? []).filter((at) => now - at < 5_000)
        if (recent.length >= 5 && now - (recent.at(-1) ?? 0) < 1_000)
          return answer(429, { ok: false, error: 'ratelimited' }, { 'retry-after': '1' })
        recent.push(now)
        this.lastPosts.set(channel, recent)
        const thread = str('thread_ts')
        const metadata =
          typeof args.metadata === 'string'
            ? (JSON.parse(args.metadata) as FakeMessage['metadata'])
            : (args.metadata as FakeMessage['metadata'])
        const m: FakeMessage = {
          ts: this.ts(),
          user: BOT_USER,
          text: str('text'),
          edits: [],
          buttons: buttonsOf(),
          reactions: [],
          ...(thread ? { thread_ts: thread } : {}),
          ...(metadata ? { metadata } : {}),
        }
        list.push(m)
        return answer(200, {
          ok: true,
          channel,
          ts: m.ts,
          message: {
            type: 'message',
            user: BOT_USER,
            text: m.text,
            ts: m.ts,
            ...(m.thread_ts ? { thread_ts: m.thread_ts } : {}),
          },
        })
      }
      case 'views.publish': {
        const user = str('user_id')
        if (!this.users.has(user)) return fail('user_not_found')
        const view =
          typeof args.view === 'string'
            ? (JSON.parse(args.view) as Record<string, unknown>)
            : ((args.view as Record<string, unknown>) ?? {})
        if (view.type !== 'home') return fail('invalid_arguments')
        this.homes.set(user, view)
        return answer(200, { ok: true, view: { id: `V${this.ts()}`, ...view } })
      }
      case 'chat.postEphemeral': {
        const channel = str('channel')
        if (!this.messages.has(channel)) return fail('channel_not_found')
        if (this.notIn.has(channel)) return fail('not_in_channel')
        if (!this.users.has(str('user'))) return fail('user_not_found')
        if (!str('text') && blocks.length === 0) return fail('no_text')
        const thread = str('thread_ts')
        const ts = this.ts()
        this.ephemerals.push({
          channel,
          user: str('user'),
          ...(thread ? { thread } : {}),
          ts,
          text: str('text'),
          buttons: buttonsOf(),
        })
        return answer(200, { ok: true, message_ts: ts })
      }
      case 'chat.update': {
        const list = this.messages.get(str('channel'))
        if (list === undefined) return fail('channel_not_found')
        const m = list.find((one) => one.ts === str('ts'))
        if (m === undefined) return fail('message_not_found')
        if (m.user !== BOT_USER) return fail('cant_update_message')
        if (!str('text') && blocks.length === 0) return fail('no_text')
        m.edits.push(m.text)
        m.text = str('text')
        m.buttons = buttonsOf()
        return answer(200, {
          ok: true,
          channel: str('channel'),
          ts: m.ts,
          text: m.text,
          message: { text: m.text, user: BOT_USER },
        })
      }
      case 'conversations.replies': {
        const teamOf = (user: string) => this.users.get(user)?.team ?? TEAM
        const list = this.messages.get(str('channel'))
        if (list === undefined) return fail('channel_not_found')
        const thread = list.filter((one) => (one.thread_ts ?? one.ts) === str('ts'))
        if (thread.length === 0) return fail('thread_not_found')
        const limit = Math.max(1, Number(str('limit') || 1000))
        const from = Number(str('cursor') || 0)
        const page = thread.slice(from, from + limit)
        const all = str('include_all_metadata') === 'true'
        const more = from + limit < thread.length
        return answer(200, {
          ok: true,
          messages: page.map((one) => ({
            type: 'message',
            user: one.user,
            text: one.text,
            ts: one.ts,
            // A person from another organisation carries their own team, as in an event.
            ...(teamOf(one.user) === TEAM ? {} : { user_team: teamOf(one.user) }),
            ...(one.thread_ts ? { thread_ts: one.thread_ts } : {}),
            ...(all && one.metadata ? { metadata: one.metadata } : {}),
          })),
          has_more: more,
          response_metadata: { next_cursor: more ? String(from + limit) : '' },
        })
      }
      case 'conversations.info': {
        // Needs `channels:read` (`groups:read` for a private one); `is_ext_shared` is Slack Connect.
        if (this.scopeless) return fail('missing_scope')
        const channel = str('channel')
        if (!this.messages.has(channel)) return fail('channel_not_found')
        return answer(200, {
          ok: true,
          channel: {
            id: channel,
            is_channel: channel.startsWith('C'),
            is_im: channel.startsWith('D'),
            is_ext_shared: this.sharedChannels.has(channel),
            is_shared: this.sharedChannels.has(channel),
          },
        })
      }
      case 'conversations.open': {
        const user = str('users')
        if (!this.users.has(user)) return fail('user_not_found')
        return answer(200, { ok: true, channel: { id: this.dmWith(user) } })
      }
      case 'conversations.history': {
        const list = this.messages.get(str('channel'))
        if (list === undefined) return fail('channel_not_found')
        const own = list.filter((one) => (one.thread_ts ?? one.ts) === one.ts).reverse()
        const limit = Math.max(1, Number(str('limit') || 100))
        const from = Number(str('cursor') || 0)
        const all = str('include_all_metadata') === 'true'
        const more = from + limit < own.length
        return answer(200, {
          ok: true,
          messages: own.slice(from, from + limit).map((one) => ({
            type: 'message',
            user: one.user,
            text: one.text,
            ts: one.ts,
            ...(all && one.metadata ? { metadata: one.metadata } : {}),
          })),
          has_more: more,
          response_metadata: { next_cursor: more ? String(from + limit) : '' },
        })
      }
      case 'reactions.add': {
        const m = this.messages.get(str('channel'))?.find((one) => one.ts === str('timestamp'))
        if (m === undefined) return fail('message_not_found')
        if (m.reactions.includes(str('name'))) return fail('already_reacted')
        m.reactions.push(str('name'))
        return answer(200, { ok: true })
      }
      case 'reactions.remove': {
        const m = this.messages.get(str('channel'))?.find((one) => one.ts === str('timestamp'))
        if (m === undefined) return fail('message_not_found')
        const at = m.reactions.indexOf(str('name'))
        if (at < 0) return fail('no_reaction')
        m.reactions.splice(at, 1)
        return answer(200, { ok: true })
      }
      case 'users.lookupByEmail': {
        // Needs `users:read.email`; nobody with that address is `users_not_found`.
        const wanted = str('email').toLowerCase()
        const found = [...this.users].find(([, one]) => one.email?.toLowerCase() === wanted)
        if (!found) return fail('users_not_found')
        return answer(200, { ok: true, user: { id: found[0], team_id: found[1].team } })
      }
      case 'users.info': {
        const user = this.users.get(str('user'))
        if (!user) return fail('user_not_found')
        return answer(200, {
          ok: true,
          user: {
            id: str('user'),
            team_id: user.team,
            name: user.name.toLowerCase(),
            real_name: user.name,
            profile: {
              display_name: user.name,
              real_name: user.name,
              ...(user.email ? { email: user.email } : {}),
            },
            ...(user.team === TEAM ? {} : { is_stranger: true }),
            ...(this.guests.has(str('user')) ? { is_restricted: true } : {}),
          },
        })
      }
      default:
        return fail('unknown_method')
    }
  }

  // --- as the conformance suite reads it ---

  /** The app's own messages in a conversation, oldest first. */
  shownIn(at: ConversationRef): Shown[] {
    return (this.messages.get(at.place) ?? [])
      .filter((one) => one.user === BOT_USER && (one.thread_ts ?? one.ts) === at.thread)
      .map((one) => ({
        external: one.ts,
        text: one.text,
        edits: one.edits.length,
        buttons: one.buttons.filter((b) => b.url === undefined).map((b) => b.value),
      }))
  }

  /** How the session in a conversation is drawn, as the integration names it. */
  progressIn(at: ConversationRef): Progress | null {
    const status = this.sessions.get(`${at.place}/${at.thread}`)?.status
    if (status === undefined) return null
    return status === 'processing' ? 'working' : status === 'closed' ? 'closed' : 'idle'
  }
}

/**
 * The fake as the conformance suite plays it: over Socket Mode, or over
 * signed requests to a local listener that runs `verify` then `read`, as the
 * server would.
 */
/**
 * The server's one door for a webhook delivery, as the far end hands it one:
 * `@tade/web`'s `checkDelivery('slack', …)`, which a test passes in, so the
 * fake never carries a second copy of the check.
 */
/** How many answers Slack takes at one command's `response_url`. */
export const RESPONSE_USES = 5

/** How long a command's `response_url` takes answers: thirty minutes. */
export const RESPONSE_MS = 30 * 60_000

/** The paths the manifest sends Slack's requests to: its events, its presses, its command. */
const SLACK_PATHS = ['/hooks/slack', '/hooks/slack/interactive', '/hooks/slack/commands']

export type Door = (delivery: {
  header: (name: string) => string | null
  raw: Buffer
  secret: string
  now: number
}) => { ok: true; answer: Record<string, unknown> } | { ok: false }

export async function slackFarEnd(
  over: { webhook?: Door } & FakeSlackOptions = {},
): Promise<FarEnd & { fake: FakeSlack }> {
  const fake = await new FakeSlack(over).start()
  let listener: Server | null = null
  if (over.webhook) {
    listener = createServer()
    await new Promise<void>((resolve) => listener?.listen(0, '127.0.0.1', () => resolve()))
    const address = listener.address()
    fake.webhook = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}/hooks/slack`
  }
  const integration = fake.integration()
  const door = over.webhook
  return {
    fake,
    integration,
    person: `${TEAM}:${PERSON}`,
    stranger: `${TEAM}:${STRANGER}`,
    listen: async (hear) => {
      if (listener === null || door === undefined) {
        const connection = await integration.connect(hear)
        return () => connection.close()
      }
      const http = listener
      http.on('request', (req, res) => {
        // Only where the manifest sends Slack's requests (`slackManifest`).
        if (!SLACK_PATHS.includes(req.url ?? '')) {
          res.writeHead(404).end()
          return
        }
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
      fake.dm(text)
    },
    reply: async (at, text, as) => {
      const user = as === 'stranger' ? STRANGER : PERSON
      // Nobody but the person can write in the person's DM: a stranger's
      // reply to it is a message in their own.
      if (at.place === DM && user !== PERSON) fake.dm(text, { user })
      else if (at.place === DM) fake.dm(text, { thread: at.thread, user })
      else fake.say(text, { thread: at.thread, user })
    },
    stop: async (at) => fake.pressStop(at.place, at.thread),
    press: async (on: Receipt, value) => fake.press(on.at.place, on.external, value),
    command: async (text, as) => {
      // A command is typed in its giver's own DM with the app, as `dm` writes.
      const user = as === 'stranger' ? STRANGER : PERSON
      fake.command(text, fake.dmWith(user), user)
    },
    answered: async () =>
      fake.responses
        .filter((one) => one.via === 'response_url' && one.type === 'ephemeral')
        .map((one) => ({ to: `${TEAM}:${one.user}`, text: one.text })),
    again: async () => fake.again(),
    shown: async (at) => fake.shownIn(at),
    progress: async (at) => fake.progressIn(at),
    openHome: async () => fake.openHome(PERSON),
    page: async (person) => {
      const view = fake.homes.get(person.slice(person.indexOf(':') + 1))
      if (!view) return null
      const blocks = (view.blocks ?? []) as Array<Record<string, unknown>>
      const title = String((blocks[0]?.text as { text?: unknown } | undefined)?.text ?? '')
      const rows: { text: string; buttons: string[] }[] = []
      for (const block of blocks.slice(1)) {
        if (block.type === 'section')
          rows.push({ text: String((block.text as { text?: unknown }).text ?? ''), buttons: [] })
        else if (block.type === 'actions' && rows.length > 0)
          (rows.at(-1) as { buttons: string[] }).buttons.push(
            ...((block.elements ?? []) as Array<{ text?: { text?: string } }>).map(
              (one) => one.text?.text ?? '',
            ),
          )
      }
      return { title, rows }
    },
    shownTo: async (at, person) => {
      const user = person.slice(person.indexOf(':') + 1)
      return fake.ephemerals
        .filter(
          (one) =>
            one.channel === at.place && one.user === user && (one.thread ?? '') === at.thread,
        )
        .map((one) => one.text)
    },
    refuseNext: (word) => fake.refuseNext(word),
    close: async () => {
      await fake.stop()
      if (listener) {
        listener.closeAllConnections()
        await new Promise((resolve) => listener?.close(resolve))
      }
    },
  }
}
