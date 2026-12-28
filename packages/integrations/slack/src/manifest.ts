// The Slack app a server makes for itself (design §8.1, §10): every install
// makes its own private app from this manifest, in one click
// (`api.slack.com/apps?new_app=1&manifest_json=…`), so the Marketplace never
// matters. Moved here from the phase-0 spike (`slack-manifest.ts`), with one
// change for phase 2: the bot also hears `message.channels` and
// `message.groups`, so a reply in a channel's thread — the answer to Tade's
// question there — reaches it without naming it. Its scopes were already
// there (`channels:history`, `groups:history`), so the install is the same.
// `im:write` came after, for a proposal put to the owner in their own DM: an
// app made before it is refused there (`missing_scope`), and the proposal is
// said where it was asked instead, until the app is installed again with it.
// `channels:read` and `groups:read` came after too, so a press is counted only
// once `conversations.info` says its channel is not shared with another
// organisation (`SlackIntegration.shared`): an app made before them is refused
// `missing_scope`, and every press in a channel says to make it again.
//
// **An agent app** (`features.agent_view`, Slack's agent experience from
// 2026-08-20; `assistant_view` goes in February 2027, and new apps may only use
// `agent_view`). `agent_session_stopped` is what makes Slack draw its own Stop
// button while a session is `processing`.
//
// **Unproven**: that Slack accepts it. Only making the app can say, because the
// manifest validation API needs an app-configuration token, and testing uses no
// real app (Amir's rule, 2026-12-09).

export interface ManifestOptions {
  /** What the app is called in Slack. */
  name: string
  /** The bot's handle, which a mention names: `tade-next`. */
  handle: string
  /** The slash command, which must not collide with another app's in the workspace: `/tade-next`. */
  command: string
  /** How Slack reaches the server: a socket it holds, or requests to its public address. */
  ingress: 'socket' | 'webhook'
  /** The server's public address, for `webhook`: `https://next.tade.example`. */
  origin?: string
  description?: string
}

/** The bot events the server hears. */
export const BOT_EVENTS = [
  'app_mention',
  'message.im',
  'message.channels',
  'message.groups',
  'agent_session_stopped',
  'app_home_opened', // the Home tab opened: Tade draws that person's accounts there
  'channel_shared', // a channel shared with another organisation: what `shared()` remembered is asked again
  'channel_unshared',
] as const

/**
 * Sign in with Slack's user scopes (OpenID Connect): what the link page proves a Slack account
 * is the person's with (`/hooks/slack/openid`, the server's `link-slack.ts`). Asked in their own
 * flow, never beside the bot's: Slack refuses the two mixed.
 */
export const OPENID_SCOPES = ['openid', 'email', 'profile'] as const

/** The bot scopes, each for what it is used for. */
export const BOT_SCOPES = [
  'assistant:write', // an agent app: agents.sessions.*
  'chat:write', // say, edit, and the session's status
  'app_mentions:read', // a mention in a channel (§8.1)
  'im:history', // the DM and the Messages tab are your orchestrator
  'im:write', // tell(): a proposal put to the owner in their DM, wherever it was asked
  'channels:history', // a thread in a channel the app is in
  'groups:history', // the same, in a private channel
  'channels:read', // shared(): whether a channel a press came from is shared with another organisation
  'groups:read', // the same, for a private channel
  'reactions:write', // a person's message marked as their request goes: seen, working, done…
  'users:read', // who(): the author comes from the platform (§7.2)
  'users:read.email', // who(): the address Slack verified, which a team member confirms once (§7.2)
  'commands', // the slash command
] as const

export function slackManifest(opts: ManifestOptions): Record<string, unknown> {
  const http = opts.ingress === 'webhook'
  if (http && !opts.origin)
    throw new Error('an app Slack sends requests to needs the server’s public address')
  const at = (path: string) => (http ? { request_url: `${opts.origin}${path}` } : {})
  return {
    display_information: {
      name: opts.name,
      description: opts.description ?? 'Tade Server: your orchestrator, in Slack.',
      background_color: '#1d1f24',
    },
    features: {
      app_home: {
        // Your accounts: each linked, or with a Connect button (`Integration.page`).
        home_tab_enabled: true,
        messages_tab_enabled: true,
        messages_tab_read_only_enabled: false,
      },
      bot_user: { display_name: opts.handle, always_online: true },
      agent_view: {
        agent_description:
          `${opts.name}: ask about your work, start an agent, or say status.`.slice(0, 300),
        suggested_prompts: [
          { title: 'Status', message: 'What is running right now?' },
          { title: 'Say hello', message: 'hello' },
        ],
      },
      slash_commands: [
        {
          command: opts.command,
          ...(http ? { url: `${opts.origin}/hooks/slack/commands` } : {}),
          description: `${opts.name}: status, budget, link, projects, bind`,
          usage_hint: 'status | budget | link | projects | bind #channel | unbind',
          should_escape: false,
        },
      ],
    },
    // Where Slack sends the browser back after Allow (`/hooks/slack/oauth`), so
    // the server keeps the bot token itself and links whoever allowed it.
    oauth_config: {
      // And where Sign in with Slack sends it back (`/link/slack/back`), for the link page.
      ...(opts.origin
        ? {
            redirect_urls: [
              ...(http ? [`${opts.origin}/hooks/slack/oauth`] : []),
              `${opts.origin}/link/slack/back`,
            ],
          }
        : {}),
      scopes: { bot: [...BOT_SCOPES], user: [...OPENID_SCOPES] },
    },
    settings: {
      event_subscriptions: { ...at('/hooks/slack'), bot_events: [...BOT_EVENTS] },
      interactivity: { is_enabled: true, ...at('/hooks/slack/interactive') },
      org_deploy_enabled: false,
      socket_mode_enabled: !http,
      token_rotation_enabled: false,
    },
  }
}

/** The one link that makes the app, in the workspace the person picks. */
export function manifestLink(manifest: Record<string, unknown>): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`
}
