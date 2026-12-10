import {
  GITHUB_APP,
  HOOK_SECRETS,
  HOOK_SOURCES,
  type IntakeCandidate,
  intakeKey,
  intakePrompt,
  intakeTitle,
  newerRevision,
} from '@tade/core'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { TadeExtension } from '@tade/extensions-core'
import { githubIssues } from './github.ts'
import { githubCommands } from './github-commands.ts'
import { LINEAR_KEY, linearIssues } from './linear.ts'
import { LINEAR_APP } from './linear-app.ts'
import { SLACK_TOKEN, SLACK_TOKEN_ENV, slackMessages } from './slack.ts'
import { SLACK_APP } from './slack-app.ts'
import { candidateOf, keepReply, newestOf, readSpool, type SpoolEntry } from './spool.ts'

// Intake: work that arrives from outside this machine, and the local door that
// exercises every rule above it without a credential.
//
// **Four watches, and all of them are ordinary watches.** `cli` looks at a
// folder on a clock; `github` polls one repository's issues through the forge
// the project already has (`github.ts`); `slack` polls one channel somebody
// named (`slack.ts`); `linear` polls one team's labelled issues over GraphQL
// (`linear.ts`). What happens to what any of them finds is the grant, the
// rule, the queue and the approval that every source goes through. There is no
// second scheduler here and no second way into the queue — which is the whole
// claim intake makes, and the local door is the cheapest possible way to hold it
// to that claim: if it needed anything the pipeline does not have, the pipeline
// is wrong.
//
// **The four are deliberately unalike**, which is what keeps the pipeline
// honest: the local door has no credential, no network and revisions that are
// counters; GitHub has all three, revisions that are ISO timestamps and a
// cursor that is a validator rather than a mark; Slack has a credential of its
// own, revisions that are an epoch with microseconds, and the only way back to
// a source that Tade ships; Linear has a key, one GraphQL query, a budget
// counted in complexity rather than requests, and a rate limit that answers
// 400 rather than 429. Anything that only worked for one of them is something
// the shared path got wrong.
//
// **And there is still no intake port.** Four sources sharing an envelope, a
// grant, a key, a queue and a conformance suite is the port working; what they
// do not share is a client, and a fifth one with its own HTTP would be the
// moment to look again rather than now. `linear.ts` carries that argument and
// what it did extract instead.
//
// **What it is for.** Three things, honestly:
//
// 1. The inbox, the approval, the parked proposal, the re-check at the start and
//    the reply can all be *used* before any connector exists — which is how
//    somebody finds out whether this surface is worth having at all.
// 2. Every rule above it is testable with no credential and no network, which
//    is the difference between a test suite and a mock of GitHub.
// 3. `tade intake` is a real way to queue a request against a project from a
//    script, with the owner's own grant deciding whether it may.
//
// **What it is not.** It is not a listener and it is not an API: nothing binds
// a port, nothing answers a request from off this machine, and a file in the
// spool got there because somebody with an account on this machine wrote it. The
// grant still decides, because a door that trusted whoever could write a file
// would be a door with no rule behind it.
//
// The local door reaches nothing, so it does not declare `network` and keeps
// looking with the wifi off; the three that reach off this machine declare it
// and are not started at all while there is none.

/** The newest revision of each request this project has in the spool. */
async function requests(
  home: string,
  project: string,
): Promise<{ newest: Map<string, SpoolEntry & { file: string }>; broken: string[] }> {
  const read = await readSpool(home)
  const mine = read.entries.filter((entry) => entry.project === project)
  return {
    newest: newestOf(mine),
    broken: read.broken.map((one) => `${one.file} (${one.problem})`),
  }
}

export const intakeExtension: TadeExtension = {
  name: 'intake',
  title: 'Intake',
  description:
    'Work that arrives from outside this machine: a request written here, an issue somebody on your own list labelled on GitHub or in one Linear team, or an @-mention in one Slack channel. All of them go through the same grant, rule, queue and approval, and all of them are polled — Tade notices a request rather than answering one. Where this machine has a public name, a webhook from GitHub, Slack or Linear makes the matching watch look at once.',
  workflow: [
    'A person writes a request with `tade intake`, naming the project and who asked.',
    'Or somebody on your list puts the label you named on an issue in the project’s own repository.',
    'Or somebody on your list @-mentions the app in the one Slack channel you named, and the thread it was asked in comes with it as material.',
    'Or somebody on your list puts the label you named on an issue in the one Linear team you named.',
    'Slack is looked at, not chat: Tade notices a mention within a couple of minutes, or at once where the app delivers to this machine’s public name, rather than answering one — and a mention inside a thread is visible only through such a delivery, or where it was also sent to the channel.',
    'The watch finds it on its next look, and the owner’s own grant decides whether it may become work (surfaces.intake).',
    'With `mode: propose`, which is the default, a task is made and parked: a person approves it and the queue starts it.',
    'At the moment of starting it is checked again — closed, relabelled, deleted or rewritten holds the work.',
    'Nothing is posted anywhere unless `reply` is on. GitHub and Linear have no way back at all; Slack gets a reaction and one of Tade’s own seven sentences in the request’s own thread — never a word an agent wrote.',
    'Linear agents — Tade as an app user you @-mention or delegate to in Linear — are Tade Server’s, not a source here, and Jira is not supported: neither is a switch somebody has to find, and `tade intake status` says why.',
    'Where this machine has a public name, a webhook delivery to /hooks/github, /hooks/slack or /hooks/linear is a doorbell: once its signature verifies it makes the matching watch look now, which still reads the source under the grant — and the poll slows to hourly while deliveries arrive.',
  ],
  settings: [
    {
      key: SLACK_TOKEN,
      kind: 'secret',
      env: [SLACK_TOKEN_ENV],
      means:
        'a Slack bot token (xoxb-…) for the channel watch: channels:history for a public channel or groups:history for a private one, plus chat:write and reactions:write only if Tade may say a status back — kept by Connect Slack (/connect), which makes the app with all of them',
    },
    {
      key: SLACK_TOKENS.app.key,
      kind: 'secret',
      env: [...SLACK_TOKENS.app.env],
      means: SLACK_TOKENS.app.means,
    },
    {
      key: LINEAR_KEY,
      kind: 'secret',
      env: ['LINEAR_API_KEY'],
      means:
        'a Linear personal API key for the team watch, which only ever reads: there is no reply path to Linear at all, so nothing Tade does needs a scope to write — read only where no app made by Connect Linear (/connect) is connected',
    },
    // The doorbells' secrets, one per intake source, declared here
    // so they are settings like any key; the away view's door reads them
    // (`wire/doorbell.ts`) and no watch does. A source with none has no route.
    // Sentry's is the Sentry extension's own (`HOOK_SECRETS.sentry.extension`).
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
    // review watches' too, through `ctx.apps`. Here, beside the secret its
    // deliveries are signed with, because connecting GitHub is one act.
    { key: GITHUB_APP.id.key, kind: 'string', means: GITHUB_APP.id.means },
    {
      key: GITHUB_APP.key.key,
      kind: 'secret',
      env: [GITHUB_APP.key.env],
      means: GITHUB_APP.key.means,
    },
    { key: GITHUB_APP.slug.key, kind: 'string', means: GITHUB_APP.slug.means },
    // The Slack app Connect Slack keeps (`slack-app.ts`): the client that
    // installs it with OAuth, beside its token and its signing secret.
    { key: SLACK_APP.clientId.key, kind: 'string', means: SLACK_APP.clientId.means },
    {
      key: SLACK_APP.clientSecret.key,
      kind: 'secret',
      env: [SLACK_APP.clientSecret.env],
      means: SLACK_APP.clientSecret.means,
    },
    { key: LINEAR_APP.clientId.key, kind: 'string', means: LINEAR_APP.clientId.means },
    // A credential with no variable that wins over it, the one such key: it
    // replaces itself at every refresh, so one exported would be spent by the
    // first and never good again (`linear-app.ts`).
    { key: LINEAR_APP.refresh.key, kind: 'secret', means: LINEAR_APP.refresh.means },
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
  ],
  // Nothing to set up for the local door: no key, no endpoint, no account.
  // Being ready is having a home to read, which every window has — so there is
  // nothing the extension needs, which is what `null` says, and it asks nothing
  // of the world to find that out.
  //
  // **Not a credential check**, deliberately. Readiness is the extension's and
  // the local door always works, so reporting this extension as not ready
  // because there is no GitHub token — or no Slack or Linear one — would take
  // away the one source that never needed any. What each watch needs, it says
  // when it looks, and one missing credential never takes the others down with
  // it.
  ready: () => null,
  watches: [
    {
      id: 'cli',
      title: 'Requests written at this machine',
      means:
        'takes in each request in Tade’s intake spool that is for this project, as far as the grant in surfaces.intake allows it',
      every: '5m',
      // It declares what it is, so every rule about grants, modes, revisions
      // and re-checks can be asked of it before it has looked at anything.
      intake: 'cli',
      check: async (ctx) => {
        const seenAt = new Date(ctx.now()).toISOString()
        const { newest, broken } = await requests(ctx.home, ctx.watching.name)
        const found = [...newest.values()]
          // A withdrawal is not a request: the newest revision saying the thing
          // is over means there is nothing to start, and work already made is
          // held by the re-check rather than by a finding.
          .filter((entry) => !entry.closed)
          .map((entry) => {
            const candidate = candidateOf(entry, seenAt)
            return {
              key: intakeKey(candidate),
              title: intakeTitle(candidate),
              intake: candidate,
            }
          })
        return {
          found,
          ...(found.length === 0
            ? {
                said:
                  broken.length > 0
                    ? `nothing in the intake spool for this project, and ${broken.length} file${broken.length === 1 ? '' : 's'} there could not be read: ${broken.join('; ')}`
                    : 'nothing in the intake spool for this project',
              }
            : {}),
        }
      },
      agent: (finding) => {
        const candidate = finding.intake as IntakeCandidate
        // Tade's own words, both of them, and neither can reach the body: it is
        // not in the type either of them takes. What the task is *called* and
        // what its `intent_spoken` says are the intake path's own
        // (`intakeSuffix`, `intakeSummary`), because only there is the project
        // and the grant that allowed it actually known.
        return { title: intakeTitle(candidate), prompt: intakePrompt(candidate) }
      },
      recheck: async (finding, ctx) => {
        // The key carries the revision the work was made for, so this answers
        // the question the queue is actually asking: is the thing still what it
        // was when somebody approved it?
        const [, id, revision] = finding.key.split(':')
        if (!id || !revision)
          return { still: false, because: `${finding.key} is not a request this door wrote` }
        const { newest } = await requests(ctx.home, ctx.watching.name)
        const entry = newest.get(id)
        if (!entry) {
          // Gone from the spool entirely — somebody removed the file. Nothing
          // was verified, so nothing stands: an unverifiable request holds.
          return { still: false, because: `${id} is no longer in the intake spool` }
        }
        if (entry.closed) {
          return { still: false, because: `${id} was withdrawn at revision ${entry.revision}` }
        }
        const order = newerRevision('cli', String(entry.revision), revision)
        if (order === null) {
          return {
            still: false,
            because: `${id}'s revisions cannot be ordered: somebody has to say`,
          }
        }
        if (order > 0) {
          return {
            still: false,
            because: `${id} is now revision ${entry.revision}, and the work was made for revision ${revision}`,
          }
        }
        return { still: true }
      },
      reply: async (request, ctx) => {
        // The one thing this door can "send": a line in a file beside the
        // spool. It is the whole of what a connector's `reply` is for — the
        // transport — and it chooses nothing about what is said.
        //
        // **Idempotent by the marker**, which is this door's half of
        // reconciling a crash: asked again with the same one it writes nothing
        // and answers `already`. Every real transport owes that answer, and
        // this is the one that can be exercised with no credential.
        //
        // No revision is reported, honestly: writing a line beside the spool
        // does not touch any request, so this door's counters do not move when
        // Tade says something. A source where they would must report where
        // they moved to (`REPLIES_MOVE_REVISIONS`).
        const kept = await keepReply(ctx.home, {
          at: new Date(ctx.now()).toISOString(),
          key: request.key,
          mark: request.mark,
          said: request.say,
        })
        return { posted: kept.posted, ...(kept.already ? { already: true } : {}) }
      },
    },
    githubIssues,
    githubCommands,
    slackMessages,
    linearIssues,
  ],
}
