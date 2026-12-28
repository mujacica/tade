import { GITHUB_APP, HOOK_SECRETS, HOOK_SOURCES } from '@tade/core'
import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { SLACK_REACTION_SETTINGS } from '@tade/core/slack-reactions'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { TadeExtension } from '@tade/extensions-core'
import { githubIssues } from './github.ts'
import { githubCommands } from './github-commands.ts'
import { LINEAR_KEY, linearIssues } from './linear.ts'

// Intake: work that arrives from outside, on a Tade Server (design §8.2,
// §8.3, §16). Local Tade runs none of it: the server loads this for the Tade
// it holds for each user, and nothing else does.
//
// **Three watches, and all of them are ordinary watches.** `github` polls one
// repository's labelled issues through the forge the project already has
// (`github.ts`); `github-commands` reads `/tade` written on an issue or a pull
// request (`github-commands.ts`), answered as the App; `linear` polls one
// team's labelled issues over GraphQL (`linear.ts`). What happens to what any
// of them finds is the grant, the rule, the queue and the approval that every
// source goes through. There is no second scheduler here and no second way
// into the queue — which is the whole claim intake makes.
//
// **They are deliberately unalike**, which is what keeps the pipeline honest:
// GitHub has revisions that are ISO timestamps and a cursor that is a
// validator rather than a mark; Linear has a key, one GraphQL query, a budget
// counted in complexity rather than requests, and a rate limit that answers
// 400 rather than 429. Anything that only worked for one of them is something
// the shared path got wrong.
//
// **And there is still no intake port.** Sources sharing an envelope, a
// grant, a key, a queue and a conformance suite is the port working; what they
// do not share is a client. `linear.ts` carries that argument.
//
// The watches reach off the machine, so each declares `network` and is not
// started at all while there is none.

export const intakeExtension: TadeExtension = {
  name: 'intake',
  title: 'Intake',
  description:
    'Work that arrives from outside, on a Tade Server: an issue somebody on your own list labelled on GitHub or in one Linear team, or a /tade command written on an issue or a pull request. All of them go through the same grant, rule, queue and approval, and all of them are polled — a delivery to the server’s /hooks only makes the matching watch look at once.',
  workflow: [
    'Somebody on your list puts the label you named on an issue in the project’s own repository.',
    'Or somebody on your list writes /tade and what they want on an issue or a pull request there.',
    'Or somebody on your list puts the label you named on an issue in the one Linear team you named.',
    'The watch finds it on its next look, and the owner’s own grant decides whether it may become work (surfaces.intake).',
    'With `mode: propose`, which is the default, a task is made and parked: a person approves it and the queue starts it.',
    'At the moment of starting it is checked again — closed, relabelled, deleted or rewritten holds the work.',
    'Nothing is posted anywhere unless `reply` is on. A /tade command is answered where it was asked, as the App, in one of Tade’s own sentences — never a word an agent wrote; Linear has no way back at all.',
    'Linear agents — Tade as an app user you @-mention or delegate to in Linear — are the server’s Linear integration, not a source here, and Jira is not supported.',
    'A webhook delivery to the server’s /hooks/github or /hooks/linear is a doorbell: once its signature verifies it makes the matching watch look now, which still reads the source under the grant — and the poll slows to hourly while deliveries arrive.',
  ],
  settings: [
    // A server's Slack app's tokens (`SLACK_TOKENS`), declared here so they
    // are settings like any key: Tade Server's Slack reads them
    // (`integration-keys.ts`), and no watch here does.
    {
      key: SLACK_TOKENS.bot.key,
      kind: 'secret',
      env: [...SLACK_TOKENS.bot.env],
      means:
        'a Slack app’s bot token (xoxb-…), read by Tade Server’s Slack alone — kept by the server’s desk',
    },
    {
      key: SLACK_TOKENS.app.key,
      kind: 'secret',
      env: [...SLACK_TOKENS.app.env],
      means: SLACK_TOKENS.app.means,
    },
    // What Add to Slack keeps when the server makes its own app (`slack-making.ts`).
    ...(['clientId', 'appId', 'clientSecret', 'refresh'] as const).map((one) => ({
      key: SLACK_TOKENS[one].key,
      kind: one === 'clientId' || one === 'appId' ? ('string' as const) : ('secret' as const),
      ...(one === 'clientId' || one === 'appId' ? {} : { env: [...SLACK_TOKENS[one].env] }),
      means: SLACK_TOKENS[one].means,
    })),
    // The reactions its Slack marks a person's message with as their request
    // goes (`SLACK_REACTION_SETTINGS`): read by the server, by no watch here.
    ...SLACK_REACTION_SETTINGS.map((one) => ({
      key: one.key,
      kind: 'string' as const,
      means: one.means,
    })),
    {
      key: LINEAR_KEY,
      kind: 'secret',
      env: ['LINEAR_API_KEY'],
      means:
        'a Linear personal API key for the team watch, which only ever reads: there is no reply path to Linear at all, so nothing Tade does needs a scope to write',
    },
    // The doorbells' secrets, one per source a server's door answers,
    // declared here so they are settings like any key; the server's door reads
    // them (`wire/doorbell.ts`) and no watch does. A source with none is
    // refused. Sentry's is the Sentry extension's own
    // (`HOOK_SECRETS.sentry.extension`).
    ...HOOK_SOURCES.filter((source) => HOOK_SECRETS[source].extension === 'intake').map(
      (source) => ({
        key: HOOK_SECRETS[source].key,
        kind: 'secret' as const,
        env: [HOOK_SECRETS[source].env],
        means: HOOK_SECRETS[source].means,
      }),
    ),
    // The GitHub App Connect GitHub makes (`@tade/core`'s `forge-apps.ts`),
    // which every forge here reads a repository it is installed on as — the
    // review watches' too, through `ctx.apps`.
    { key: GITHUB_APP.id.key, kind: 'string', means: GITHUB_APP.id.means },
    {
      key: GITHUB_APP.key.key,
      kind: 'secret',
      env: [GITHUB_APP.key.env],
      means: GITHUB_APP.key.means,
    },
    { key: GITHUB_APP.slug.key, kind: 'string', means: GITHUB_APP.slug.means },
    // Its OAuth client, which a person on a Tade Server signs in to GitHub with (Connect GitHub).
    { key: GITHUB_APP.clientId.key, kind: 'string', means: GITHUB_APP.clientId.means },
    {
      key: GITHUB_APP.clientSecret.key,
      kind: 'secret',
      env: [GITHUB_APP.clientSecret.env],
      means: GITHUB_APP.clientSecret.means,
    },
    // Tade Server's Linear agent app, kept beside the webhook secret its
    // deliveries are checked with: the server reads them (`integration-keys.ts`).
    { key: LINEAR_AGENT.clientId.key, kind: 'string', means: LINEAR_AGENT.clientId.means },
    {
      key: LINEAR_AGENT.clientSecret.key,
      kind: 'secret',
      env: [...LINEAR_AGENT.clientSecret.env],
      means: LINEAR_AGENT.clientSecret.means,
    },
    {
      key: LINEAR_AGENT.token.key,
      kind: 'secret',
      env: [...LINEAR_AGENT.token.env],
      means: LINEAR_AGENT.token.means,
    },
    // Tade Server's Jira account, kept beside the webhook secret its
    // deliveries are checked with: the server reads them (`integration-keys.ts`).
    { key: JIRA_ACCOUNT.site.key, kind: 'string', means: JIRA_ACCOUNT.site.means },
    { key: JIRA_ACCOUNT.email.key, kind: 'string', means: JIRA_ACCOUNT.email.means },
    { key: JIRA_ACCOUNT.account.key, kind: 'string', means: JIRA_ACCOUNT.account.means },
    {
      key: JIRA_ACCOUNT.token.key,
      kind: 'secret',
      env: [...JIRA_ACCOUNT.token.env],
      means: JIRA_ACCOUNT.token.means,
    },
  ],
  // **Not a credential check**, deliberately. What each watch needs, it says
  // when it looks, and one missing credential never takes the others down with
  // it — so there is nothing the extension needs, which is what `null` says,
  // and it asks nothing of the world to find that out.
  ready: () => null,
  watches: [githubIssues, githubCommands, linearIssues],
}
