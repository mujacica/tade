import { checkLine } from '@tade/checks-core'
import {
  type ExtensionWatch,
  type Finding,
  Unreachable,
  type WatchAgent,
} from '@tade/extensions-core'
import { type CommitCi, cannotLook, ciOn, saidOf, standingEverywhere } from './commit.ts'
import { RINGS, settingsOf, whereOf } from './forge.ts'
import { redOnRemote } from './format.ts'
import { attemptsUnder, FIXING_HOURS, FIXING_WINDOW_MS, watchIsOn } from './record.ts'

// CI on the branches this project actually has checked out, which is the half
// of CI that has no review to hang off.
//
// `review.checks-failed` reads what the forge says about the reviews you
// opened. A project whose work goes straight to its base branch opens none,
// so nothing was watching the run that decides whether the branch everybody
// else pulls is broken — every red build was carried to the orchestrator by
// hand. This is that run, watched.
//
// Five things keep it honest:
//
//   · **It asks git before it asks anybody else.** What CI said about the
//     commit this checkout is on is `ciOn` (`commit.ts`), which answers from
//     the refs here before it spends a request, and hands back a forge only
//     with the one answer there is something to do about. A local-only HEAD is
//     never asked about: the watch reads its upstream, or the newest remote
//     ancestor that has CI runs, and says how many local commits are ahead.
//   · **The commit is the unit, and one red commit is one finding.** A
//     failure is a fact about a commit, not about a branch that has moved on,
//     so the key is the commit and nothing else: a workflow re-run is the same
//     key and starts nothing new, and a fix pushed on top is a new commit,
//     which is new information and is looked at again. One finding per
//     *check* would be three agents editing one repository over one push,
//     which in a shared checkout is worse than the failure — so the agent is
//     told about every check that failed, with each of their logs, and fixes
//     the commit rather than a column of a table.
//   · **Every branch the project has checked out, not only its own.** With a
//     worktree each, the commit an agent pushed is never the one the project's
//     checkout is on, so looking at the root alone watched CI on nobody's work
//     but the person's — invisible while nothing pushed, and the whole of what
//     there is to watch the moment a project is set to push
//     (`standingEverywhere`). A local-only HEAD costs git walks before any
//     request, and only remote commits are ever put to the forge.
//   · **A branch with a review is the review watch's, where that watch is on.**
//     The rule was never "a review is somebody else's business", it was "two
//     watches must not start two agents on one failure" — and a watch that is
//     off starts nothing, which left a pushed branch with a review on it
//     watched by nobody at all. Both calls are made only once something is
//     red, so the ordinary look — green, or nothing run yet — spends nothing
//     extra and no agent is ever started twice on one failure.
//   · **It only ever adds work.** It never pushes, never reverts, never
//     merges, and past `attempts` fixes on one branch it stops fixing and
//     says what is wrong instead.

/** The repository and the commit a finding of this watch is about. */
export function readKey(key: string): { repo: string; commit: string } | null {
  const match = /^[^/]*\/(.+)@(.+)$/.exec(key)
  return match?.[1] && match[2] ? { repo: match[1], commit: match[2] } : null
}

/** How soon it looks again while CI is running on a branch it watches: the old clock's ten minutes. */
export const AGAIN_MS = 10 * 60_000

/** How many failing checks an agent is handed the log of. Past this they are named and no more. */
const LOGS = 3

/** The watch a branch with a review open belongs to, where somebody has turned it on. */
const REVIEWS_WATCH = 'review.checks-failed'

export const branchChecks: ExtensionWatch = {
  id: 'branch-checks',
  title: 'Failing CI on the branch you are on',
  means:
    'watches CI on every branch of the project — its pushed commit, or its upstream or newest remote ancestor with runs when HEAD is local-only — and puts one agent on each commit it finds red',
  // Woken by a commit landing, a task finishing and a push through Tade, and
  // by itself while CI is still running on a branch it watches (`again`), as
  // the clock used to every ten minutes; the hour is the sweep, for a push
  // made outside Tade after its commit was seen.
  every: '1h',
  wokenBy: { tools: ['review_push', 'review_open'], events: ['commit_seen', 'task_done'] },
  about: 'repository',
  // It asks a forge, so an offline machine holds it rather than letting it
  // find that out with a request that times out once every ten minutes.
  network: true,
  // On without anybody turning it on: it reads the checks of the commit each
  // branch is on, with the credential the extension already has, and tells
  // nobody anything. A local-only HEAD falls back to its upstream or remote
  // ancestors with runs; no local-only sha is ever sent to the forge. With no
  // credential the extension is not ready, so there is no schedule at all
  // rather than one failing all day.
  standing: true,
  needsRemote: true,
  doorbell: RINGS.checks,

  async check(ctx) {
    const since = new Date(ctx.now()).toISOString()
    const standing = await standingEverywhere(ctx, ctx.watching.root)
    if (standing.length === 0) return { found: [], since }
    const found: Finding[] = []
    // The answer about the project's own checkout, whatever it turns out to be:
    // the only one a person is ever told about. See below.
    let ownBranch: CommitCi | null = null
    // CI still running anywhere it watches: its end is looked for soon.
    let running = false
    for (const here of standing) {
      const ci = await ciOn(ctx, ctx.watching, here)
      ownBranch ??= ci
      if (ci.kind === 'running') running = true
      if (ci.kind !== 'red') continue
      const { where, runs: red } = ci
      // Worth a second call only now that something is red, and worth a look at
      // the schedules only now that there is a review: a branch with one is
      // `review.checks-failed`'s, so long as somebody has that watch on. Off, it
      // starts nothing, and handing this commit over would leave it unwatched.
      if (await where.forge.reviewOf(where.repo, here.branch)) {
        if (await watchIsOn(ctx, ctx.watching.name, REVIEWS_WATCH)) continue
      }
      const host = where.host
      const names = red.map((run) => run.check)
      const at = ci.fallback?.at ?? here
      const title = ci.fallback
        ? redOnRemote(
            ci.fallback.ref,
            ci.fallback.short,
            said(names),
            ci.fallback.unpushed,
            here.branch,
          )
        : `${said(names)} failing on ${here.branch} — ${here.subject}`
      found.push({
        // The commit is in the key and the branch is not, and no check is: a
        // re-run of the same commit is the same failure, a fix pushed on top is
        // a new one, and one push never becomes one agent per failing check.
        key: `${host}/${where.repo}@${at.commit}`,
        title,
        detail: [
          ...(ci.fallback
            ? [title, `${where.repo} CI ran on \`${at.commit.slice(0, 12)}\` — ${at.subject}`]
            : [
                `${where.repo} \`${here.branch}\` is at \`${here.commit.slice(0, 12)}\` — ${here.subject}`,
              ]),
          '',
          ...red.map(checkLine),
        ].join('\n'),
        links: red.flatMap((run) =>
          run.where.kind === 'forge' && run.where.url
            ? [{ title: `${run.check} on ${where.repo}`, url: run.where.url }]
            : [],
        ),
      })
    }
    const again = running ? { again: AGAIN_MS } : {}
    if (found.length > 0) return { found, since, ...again }
    // Which quiet answer a person is told about is the project's own checkout's,
    // which `standingEverywhere` puts first: it is the branch they mean by "this
    // project", and a worktree's own — a commit rebased away, a branch nothing
    // has pushed — is not a fact about the repository and must not make the
    // watch cry wolf about one nothing is wrong with. An outage still surfaces,
    // because the root's look hits it first. And a root that was red and handed
    // to the other watch has nothing quiet to say, which `quietly` answers with
    // silence rather than with somebody else's branch.
    return { ...(ownBranch ? quietly(ownBranch, since) : { found: [], since }), ...again }
  },

  async agent(finding, ctx): Promise<WatchAgent> {
    const settings = settingsOf(ctx)
    const where = await whereOf(ctx, ctx.watching)
    const part = readKey(finding.key)
    // Counted across commits: a fix that is pushed and fails again is a new
    // key, so counting one key's own attempts would only ever answer one.
    const spent =
      part === null
        ? 0
        : await attemptsUnder(
            ctx,
            finding.key.slice(0, finding.key.indexOf('@') + 1),
            ctx.now() - FIXING_WINDOW_MS,
          )
    // Two ways to end up only reporting, and they are said differently
    // because they mean different things: the settings never asked for
    // automatic fixes, or this branch has had its attempts and is still red.
    const enough = spent >= settings.attempts
    const fixing = settings.fix.includes('checks') && !enough
    // Asked again rather than carried on the finding, because a log is slow
    // and `agent` is only ever asked for what work is actually started on.
    // Not through `ciOn`: this commit is on the remote or there would be no
    // finding, and `whatRan` waits for a commit to settle — a workflow somebody
    // re-ran since would empty the context of the very failure this finding is
    // about.
    const about = 'problem' in where || !part ? null : { forge: where.forge, ...part }
    const failed = !about
      ? []
      : await about.forge
          .checksOn(about.repo, about.commit)
          .then((runs) => runs.filter((run) => run.state === 'failed' || run.state === 'timed out'))
          .catch(() => [])
    const logs: string[] = []
    if (about?.forge.capabilities.checkLogs) {
      for (const run of failed.slice(0, LOGS)) {
        const log = await about.forge
          .checkLogOn(about.repo, run.commit, run.check, 200)
          .catch((err: unknown) => `its log could not be read: ${why(err)}`)
        logs.push(
          `### ${run.check}, as CI printed it`,
          '',
          '```',
          log.trimEnd() || 'nothing was kept',
          '```',
          '',
        )
      }
    }
    if (failed.length > LOGS) {
      logs.push(
        `${failed.length - LOGS} more failed; read their logs yourself if these do not say why.`,
        '',
      )
    }
    return {
      title: finding.title.slice(0, 80),
      prompt: fixing
        ? [
            'CI is failing on the branch this project is on. Reproduce it here before you change anything — what failed, the commit it failed on and the tail of each log are in your context file.',
            'A test that fails because the code disproved its premise is fixed by correcting the premise, never by deleting the test; a race is fixed by removing the race, never by loosening the assertion that caught it.',
            'Then fix the cause and push. Never force-push, never revert somebody else’s commit, and never merge anything: if the fix is not yours to make, say so and stop.',
          ].join(' ')
        : [
            enough
              ? `This branch has already had ${spent} automatic fix${spent === 1 ? '' : 'es'} in the last ${FIXING_HOURS} hours and CI is still red, so nobody should be fixing it again unasked.`
              : 'The settings do not let checks be fixed without asking.',
            'Say what broke and what you would do about it — reproduce it here first, so what you say is what happens rather than what you expect. Change nothing and push nothing.',
          ].join(' '),
      context: [
        `# ${finding.title}`,
        '',
        finding.detail ?? '',
        '',
        'Reproduce it here before changing anything. What CI runs is what this project’s own checks run, so run them.',
        '',
        '## What failed',
        '',
        ...logs,
      ].join('\n'),
      links: finding.links ?? [],
    }
  },
}

/**
 * A look that found nothing red, and what it is worth telling somebody.
 *
 * Several kinds of quiet, and they must not be one: everything passing,
 * something still running, nothing having run yet, nothing pushed yet and a
 * project with no forge behind it are all facts about a repository nothing is
 * wrong with. So they are `found: []`, with a sentence where there is one worth
 * saying — kept with the look and said when it starts being true, not at every
 * look while it stays true. A look that could not look throws, which is the one
 * of these that needs a person — and where nothing came back at all it throws
 * `Unreachable`, which is the one that might need nobody.
 *
 * A `red` answer reaching here is a branch whose failure was handed to the
 * watch it belongs to: silence, because there is nothing left for this one to
 * say about it and the other watch is the one saying it.
 */
function quietly(ci: CommitCi, since: string): { found: Finding[]; since: string; said?: string } {
  // Nothing came back at all is the one of these that might not be about this
  // repository: thrown as `Unreachable` so the scheduler's reach gets to ask
  // whether the machine has a network before anybody sees a red line about it.
  if (ci.kind === 'unreachable') throw new Unreachable(ci.host, ci.said)
  if (cannotLook(ci)) throw new Error(ci.said)
  const said = saidOf(ci)
  return { found: [], since, ...(said ? { said } : {}) }
}

/** A handful of names as a person would say them: `tests`, `types and tests`, `format, types and 2 more`. */
function said(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
