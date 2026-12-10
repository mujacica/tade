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
} as const
