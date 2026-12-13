// The Jira account a Tade Server comments as (design §17 phase 7), as the
// config keeps it: keys of the intake extension (`extensions.intake.<key>`),
// beside the secret its webhook's deliveries are checked with
// (`HOOK_SECRETS.jira`), as Linear's agent app is (`LINEAR_AGENT`). The intake
// extension declares them and Tade Server's Jira reads them, through this one
// table, so the two can never name a different key.
//
// **An account and an API token, not an app**: an Atlassian OAuth app is one
// Atlassian lists, and a self-hosted server installs only what its owner can
// make alone — so the owner makes an account for Tade on the site and gives it
// exactly the projects it may see. What that account can read, Tade can.
//
// **The environment always wins** (`findSecret`): the server's variable first,
// then the config.

/** Where the account's site, name, id and token are kept, and the variables that win over them. */
export const JIRA_ACCOUNT = {
  site: {
    key: 'jira_site',
    env: ['TADE_JIRA_SITE'],
    means:
      'the Jira Cloud site Tade Server talks to people on, as its address (https://acme.atlassian.net) — read by Tade Server alone; a machine’s own Tade never reads it',
  },
  email: {
    key: 'jira_email',
    env: ['TADE_JIRA_EMAIL'],
    means:
      'the email of the Jira account Tade Server comments as, which its API token belongs to — read by Tade Server alone',
  },
  account: {
    key: 'jira_account_id',
    env: ['TADE_JIRA_ACCOUNT_ID'],
    means:
      'the account id of the Jira account Tade Server comments as (the end of its profile’s address, /jira/people/<id>): how its own comments and a mention of it are told apart from anybody else’s — read by Tade Server alone',
  },
  token: {
    key: 'jira_api_token',
    env: ['TADE_JIRA_API_TOKEN'],
    means:
      'an API token of the Jira account Tade Server comments as (id.atlassian.com › Security › API tokens) — read by Tade Server alone; a machine’s own Tade never reads it',
  },
} as const
