// The Linear app a Tade Server is an agent as (design §8.2), as the config
// keeps its credentials: keys of the intake extension (`extensions.intake.<key>`),
// beside the signing secret its deliveries are checked with
// (`HOOK_SECRETS.linear`), as a server's Slack tokens are (`SLACK_TOKENS`). The
// intake extension declares them and Tade Server's Linear reads them, through
// this one table, so the two can never name a different key.
//
// **Not intake's own Linear app** (`linear_client_id`, which only reads, by a
// person's refresh token): this one is installed as the app (`actor=app`) and
// holds its token by its client credentials, so nothing it holds replaces
// itself and nothing has to be written back.
//
// **The environment always wins** (`findSecret`): the server's variable first,
// then the config, where the server's desk (step 8) writes them through the
// one write path.

/** Where the agent app's credentials are kept, and the variables that win over them. */
export const LINEAR_AGENT = {
  /** Its client ID: a name, which signs nothing. */
  clientId: {
    key: 'linear_agent_client_id',
    env: ['TADE_LINEAR_CLIENT_ID'],
    means:
      'the client ID of the Linear app Tade Server is an agent as (installed with actor=app), read by Tade Server alone — kept by its desk’s step 8; a machine’s own Tade never reads it',
  },
  /** Its client secret, which the server trades for the app's token (client credentials). */
  clientSecret: {
    key: 'linear_agent_client_secret',
    env: ['TADE_LINEAR_CLIENT_SECRET'],
    means:
      'the client secret of the Linear app Tade Server is an agent as, traded by the server for the app’s own token — kept by its desk’s step 8; a machine’s own Tade never reads it',
  },
  /** A token of the app's, as Linear handed one over, in place of the two above. */
  token: {
    key: 'linear_agent_token',
    env: ['TADE_LINEAR_TOKEN'],
    means:
      'an access token of the Linear app Tade Server is an agent as (lin_oauth_…), in place of its client ID and secret — read by Tade Server alone; a machine’s own Tade never reads it',
  },
} as const
