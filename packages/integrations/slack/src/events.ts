import type { ConversationRef, Envelope } from '@tade/integrations-core'

// What Slack delivers, read into envelopes (`@tade/integrations-core`): an
// Events API callback (`message.im`, `app_mention`, a reply in a thread, and
// `agent_session_stopped`) or a `block_actions` press on one of Tade's
// buttons. The same reading serves Socket Mode and HTTP, which deliver the
// same payloads.
//
// **The author is Slack's**: `user` and the team it belongs to, as
// `<team>:<user>`, never anything in the text. A person from another
// organisation in a shared channel carries their own team (`user_team`), so
// they are never taken for somebody on this one.
//
// **Tade's own messages never come back as somebody's**: anything with a
// `bot_id`, Tade's own user, or a subtype that is not a person writing (an
// edit, a deletion, a join) is dropped.
//
// **A message is known by where it is, not by the event that carried it.** A
// mention in a channel Tade is in arrives twice — as `app_mention` and as the
// channel's `message` — with two `event_id`s, so a message's envelope id is
// `<channel>/<ts>`, the same for both and for every retry of either.

/** Who Tade is in the workspace, from `auth.test`. */
export interface Self {
  team: string
  user: string
}

/** Subtypes that are still a person writing; every other one is dropped. */
const WRITING = new Set([undefined, 'file_share', 'thread_broadcast'])

const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null

const obj = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** A person's words without the mention of Tade that began them. */
export function withoutMention(text: string, self: Self): string {
  return text.replace(new RegExp(`^\\s*<@${self.user}(\\|[^>]*)?>[:,]?\\s*`), '').trim()
}

/** An Events API callback's event, read; null for one that is not a person speaking to Tade. */
export function eventEnvelope(payload: Record<string, unknown>, self: Self): Envelope | null {
  const event = obj(payload.event)
  if (event === null) return null
  const team = str(payload.team_id) ?? self.team
  const type = str(event.type)
  const channel = str(event.channel)
  const user = str(event.user)
  // The App Home opened on its Home tab: Tade draws that person's accounts there (`page`).
  if (type === 'app_home_opened' && user !== null && str(event.tab) === 'home') {
    return {
      kind: 'home',
      id: str(payload.event_id) ?? `home/${user}/${str(event.event_ts) ?? ''}`,
      at: { integration: 'slack', place: channel ?? '', thread: '' },
      author: { id: `${team}:${user}` },
    }
  }
  if (channel === null || user === null) return null
  const author = { id: `${str(event.user_team) ?? team}:${user}` }
  if (type === 'agent_session_stopped') {
    const thread = str(event.thread_ts)
    if (thread === null) return null
    return {
      kind: 'stop',
      id: str(payload.event_id) ?? `${channel}/${thread}/stop/${str(event.event_ts) ?? ''}`,
      at: { integration: 'slack', place: channel, thread },
      author,
    }
  }
  if (type !== 'message' && type !== 'app_mention') return null
  if (!WRITING.has(str(event.subtype) ?? undefined)) return null
  if (str(event.bot_id) !== null || user === self.user) return null
  const ts = str(event.ts)
  const text = typeof event.text === 'string' ? event.text : null
  if (ts === null || text === null) return null
  const thread = str(event.thread_ts)
  const dm = str(event.channel_type) === 'im' || channel.startsWith('D')
  const named = new RegExp(`<@${self.user}(\\|[^>]*)?>`).test(text)
  // In a channel, a message that neither names Tade nor is in a thread is
  // somebody else's conversation, and is never heard.
  if (!dm && !named && thread === null) return null
  const at: ConversationRef = { integration: 'slack', place: channel, thread: thread ?? ts }
  // Slack Connect: the callback says so, and somebody of another team speaking proves it.
  // (Junior reads the same flag: `packages/junior/src/chat/ingress/slack-payload.ts`, `slackChannelScope`.)
  const shared = payload.is_ext_shared_channel === true || author.id.split(':')[0] !== team
  return {
    kind: 'message',
    id: `${channel}/${ts}`,
    at,
    author,
    text: withoutMention(text, self),
    external: ts,
    direct: dm || named || type === 'app_mention',
    ...(shared ? { shared: true } : {}),
  }
}

/** A `block_actions` press on one of Tade's buttons, read; null for anything else. */
export function pressEnvelope(payload: Record<string, unknown>, self: Self): Envelope | null {
  if (payload.type !== 'block_actions') return null
  const user = obj(payload.user)
  const id = str(user?.id)
  const ours = str(obj(payload.team)?.id) ?? self.team
  const team = str(user?.team_id) ?? ours
  const container = obj(payload.container)
  const message = obj(payload.message)
  const channel = str(container?.channel_id) ?? str(obj(payload.channel)?.id)
  const on = str(container?.message_ts) ?? str(message?.ts)
  const actions = Array.isArray(payload.actions) ? payload.actions : []
  const action = obj(actions[0])
  if (id === null || channel === null || on === null || action === null) return null
  const name = str(action.action_id)
  const value = str(action.value)
  if (name === null || value === null) return null
  const thread = str(container?.thread_ts) ?? str(message?.thread_ts) ?? on
  return {
    kind: 'press',
    id: `${channel}/${on}/${name}/${str(action.action_ts) ?? ''}`,
    at: { integration: 'slack', place: channel, thread },
    author: { id: `${team}:${id}` },
    action: actionOf(name),
    value,
    on,
    // Somebody of another team pressing proves the channel is shared. Slack's
    // `block_actions` documents no `is_ext_shared_channel`, so a press by
    // somebody of this team says nothing either way: the server asks Slack
    // (`SlackIntegration.shared`) before it counts.
    ...(team !== ours ? { shared: true } : {}),
  }
}

/**
 * The slash command (`slash_commands` over the socket, a form at
 * `/hooks/slack/commands` over HTTP): an envelope, and the `response_url` it
 * is answered at, where only whoever typed it sees the answer. Its id is the
 * command's `trigger_id`, the same each time Slack sends it again.
 */
export function commandEnvelope(
  payload: Record<string, unknown>,
  self: Self,
): { envelope: Envelope; respond: string } | null {
  const user = str(payload.user_id)
  const channel = str(payload.channel_id)
  const trigger = str(payload.trigger_id)
  const respond = str(payload.response_url)
  if (user === null || channel === null || trigger === null || respond === null) return null
  const team = str(payload.team_id) ?? self.team
  return {
    envelope: {
      kind: 'command',
      id: `command/${trigger}`,
      at: { integration: 'slack', place: channel, thread: trigger },
      author: { id: `${team}:${user}` },
      text: typeof payload.text === 'string' ? payload.text : '',
    },
    respond,
  }
}

/** A button's `action_id`: its action and its place, since Slack wants each unique in a message. */
export function actionId(action: string, place: number): string {
  return `${action}~${place}`
}

/** The action a button's `action_id` was made from. */
export function actionOf(id: string): string {
  const at = id.lastIndexOf('~')
  return at < 0 ? id : id.slice(0, at)
}
