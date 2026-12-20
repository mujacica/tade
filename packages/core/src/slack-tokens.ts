// A Slack app's two tokens, as the config keeps them: keys of the intake
// extension (`extensions.intake.<key>`), beside the signing secret its
// deliveries are checked with (`HOOK_SECRETS.slack`), because a server's Slack
// is one app. The intake extension declares them and Tade Server's Slack reads
// them, through this one table, so the two can never name a different key.
//
// **The environment always wins** (`findSecret`): the server's own variable
// first, then the key's, then the config. A token is written by `/connect`
// (the bot's) or by the server's desk (step 8), through the one write path.

/** Where a Slack app's tokens are kept, and the variables that win over them, in order. */
export const SLACK_TOKENS = {
  /** The bot token (`xoxb-…`): the intake watch reads a channel with it, and the server speaks with it. */
  bot: {
    key: 'slack_token',
    env: ['TADE_SLACK_BOT_TOKEN', 'SLACK_BOT_TOKEN'],
  },
  /** The app-level token (`xapp-…`) Socket Mode connects with: only Tade Server reads it. */
  app: {
    key: 'slack_app_token',
    env: ['TADE_SLACK_APP_TOKEN'],
    means:
      'the Slack app’s app-level token (xapp-…, connections:write), read by Tade Server alone: with it the server hears Slack over Socket Mode, and without it only over HTTP at /hooks/slack where it has a public name — a machine’s own Tade never reads it',
  },
  /** The app's client id, which Add to Slack sends the browser to Slack's Allow with. */
  clientId: {
    key: 'slack_client_id',
    env: ['TADE_SLACK_CLIENT_ID'],
    means:
      'the Slack app’s client id, kept when Tade Server made its own app (Add to Slack): the Allow page is opened with it',
  },
  /** The app's client secret, which the code Slack hands back after Allow is exchanged for its bot token with. */
  clientSecret: {
    key: 'slack_client_secret',
    env: ['TADE_SLACK_CLIENT_SECRET'],
    means:
      'the Slack app’s client secret, kept when Tade Server made its own app: the code Slack hands back after Allow is exchanged for the bot token with it',
  },
  /** The app Tade Server made for itself (`A0…`): what its refresh token changes. */
  appId: {
    key: 'slack_app_id',
    env: ['TADE_SLACK_APP_ID'],
    means:
      'the Slack app Tade Server made for itself (A0…): its manifest is the one the server updates when its address changes',
  },
  /** The App Configuration Token's refresh token: it can change Tade's own Slack app, nothing else. */
  refresh: {
    key: 'slack_config_refresh',
    env: ['TADE_SLACK_CONFIG_REFRESH'],
    means:
      'the refresh token of the App Configuration Token Tade Server made its Slack app with: it can change Tade’s own app and nothing else — read no messages — so the server can fix its app when its address or scopes change',
  },
} as const
