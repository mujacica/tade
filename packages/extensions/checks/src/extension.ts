import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type CheckLog,
  type CheckRun,
  carriedNote,
  checkLine,
  HOOK_ID,
  type Holders,
  holdersSaid,
  KEPT_MS,
  latestAt,
  pendingWords,
  RunnerError,
  readOutcome,
  splitKept,
  stoodAside,
} from '@tade/checks-core'
import {
  attributionIn,
  batchRunsFor,
  type ChecksConfig,
  type Config,
  ConfigSchema,
  carriesTrailer,
  isInside,
  loadConfig,
  OVERRIDE_LIMIT_MS,
  overrideProblem,
  recordAttribution,
  runsBefore,
  slashed,
} from '@tade/core'
import {
  agentProject,
  type BoxShell,
  boolean,
  type ExtensionContext,
  list,
  notOwnCheckout,
  number,
  object,
  oneOf,
  ownCheckout,
  string,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import {
  type Breaking,
  checksAt,
  commitOwn,
  letThroughSentence,
  notOwnPaths,
  runBatch,
  runProjectChecks,
  sharesCheckout,
  uncommittedIn,
  type WroteBy,
  whoseRed,
  withTrailers,
} from '@tade/workbench'

// The checks a project runs on itself, as tools an agent and the orchestrator
// can call.
//
// Running them through Tade rather than typing the command in a shell is what
// makes the lock, the dedup, the record against the commit and the row in the
// window come free — four agents in one checkout do not start four suites,
// and what ran is shown to the person rather than buried in a scrollback.
//
// Nothing here reaches the network, and nothing here is clever: the plan, the
// rollup and the record are `packages/checks/*`'s, and this is the way in.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const projectInput = string(
  'project name, as configured; the one you are in when there is only one',
)

/**
 * How long one `checks_run` may go on. Its `wait` alone may take ten minutes
 * before anything starts, and each check stops itself at its own limit
 * (`Check.minutes`), so this is only the last word on a run that hangs. Under
 * the ten minutes every other tool gets, a slow run was cancelled halfway and
 * the agent told Tade was closed: 144 times in this machine's journal by
 * 2026-11-07, one related run having taken 614s from a shell.
 */
const CHECKS_RUN_MS = 2 * 60 * 60_000

/**
 * A busy answer, saying how long this call waited for its turn. It queues for
 * up to `wait` and then gives up holding nothing. Three calls 10 minutes apart
 * behind one 40-minute related run read "fails at once", and the agent polled
 * the lock by hand, because the refusal never said it had waited.
 */
export function waitedFor(problem: string, waitMs: number): string {
  if (waitMs <= 0) {
    return `${problem} Nothing waited, because wait was 0: pass wait (seconds, at most 600) to queue for the turn.`
  }
  const seconds = Math.round(waitMs / 1000)
  return `${problem} This call queued for it for ${seconds} s and it was still running then. Ask again with wait within ${Math.round(KEPT_MS / 60_000)} minutes and it goes on from its place in the queue, ahead of whoever asked after it.`
}

export const checksExtension: TadeExtension = {
  name: 'checks',
  title: 'Checks',
  description:
    'Runs your project’s own checks (formatting, types, tests) on this machine, and remembers which commit passed.',
  summary: 'Runs your tests and checks',
  icon: 'check',
  workflow: [
    'Says how each check stands at the commit checked out (checks_list).',
    'Runs them here, one suite at a time (checks_run), recorded against the commit.',
    'Overruling is an act with a reason, written down (checks_override).',
    'What a project checks is read from its own CI workflows and its commit hook — nothing here is configured, and nothing is written into the repository.',
  ],
  root: ROOT,

  ready() {
    // Nothing to set up and nobody to ask: the commands are the project's own.
    return null
  },

  orchestrator() {
    return [
      'For "is this green" and "what is red", call checks_list — it reads files and asks nothing of the network.',
      'To have them run, checks_run: it takes minutes, runs one suite at a time on this machine, and answers with what failed. Where the full checks are batched, the window runs them once for each batch of commits on HEAD and puts a red one to you with the commit that broke it; an agent commits on the commit hook alone, runs checks_run with related: true before each commit only where checks.before names commit, and runs the full checks once before it pushes. A related run is never the full checks passing.',
      'A red check is not a reason to start an agent on your own: tell the person, or hand it to the agent whose commit it is.',
      'What a project checks is read from its own CI workflows and its commit hook, so there is nothing to configure and no file to write. Where checks_list says a project says nothing, the answer is not a gate Tade invents: say what CI it is missing, and that its agents are told to work out what checking it means and run that themselves.',
    ].join(' ')
  },

  harness: {
    durable: { skills: ['skills/run-the-checks'] },
  },

  tools: [
    {
      name: 'checks_list',
      description:
        'What this project checks, and how each check stands at the commit that is checked out: what passed, what failed, what has never run. Reads files only — no run, no network, and it works when nothing is set up.',
      parameters: object({ project: projectInput }),
      for: ['orchestrator', 'agent'],
      async run(input, ctx) {
        const where = await workingIn(input, ctx)
        const stood = await checksAt({
          config: where.config,
          project: where.project,
          worktree: where.worktree,
          tadeHome: ctx.home,
          task: where.task,
          inBox: where.box !== null,
          commit: where.commit,
        })
        if (stood.read.checks.length === 0) {
          return {
            text: [
              `${where.project} says nothing about what checking it means, so nothing here is verified.`,
              '',
              'Tade reads a project’s checks out of its CI workflows and its commit hook. This one has neither that could be read, and Tade will not invent a gate: agents working here are told to work out what checking it means and run that themselves, and to say what they ran.',
              'A workflow that runs on `pull_request` or on a push to a branch is what would be read; so would a `pre-commit` hook. Failing both, `projects.<name>.test_command` in Tade’s own config is the one line that gives it a check.',
              ...stood.read.problems.map((problem) => `- ${problem}`),
            ].join('\n'),
            said: `${where.project} says nothing about what it checks.`,
          }
        }
        const pending = pendingWords(stood.rollup.state, stood.related, stood)
        const lines = [
          `## ${where.project} — ${stood.read.checks.length} checks (read from ${stood.read.from ?? stood.read.source})`,
          '',
          `At ${where.commit ? where.commit.slice(0, 8) : 'no commit'}: **${stood.rollup.state}**${pending ? ` — ${pending}` : ''}.`,
          '',
        ]
        const related = stood.read.checks.filter((check) => check.related)
        for (const check of [...stood.plan, ...related]) {
          const run = stood.at.find((one) => one.check === check.id)
          lines.push(
            run
              ? `${checkLine(run)}${carriedNote(run, stood.carried.has(run.id))}`
              : check.skip
                ? `- – \`${check.id}\` does not run here: ${check.skip}${check.from ? ` — ${check.from}` : ''}`
                : `- ◦ \`${check.id}\` has not run at this commit${check.from ? ` — ${check.from}` : ''}`,
          )
        }
        // What CI does and Tade cannot is said every time rather than once: a
        // list that quietly holds less than CI does is how somebody comes to
        // believe a green tick here means a green tick there.
        if (stood.read.problems.length > 0) {
          lines.push('', 'Not read here:', ...stood.read.problems.map((problem) => `- ${problem}`))
        }
        lines.push(
          '',
          `The rule here: checks run before ${stood.rule.before}, and a red one ${meansRed(stood.rule)}.`,
          ...(stood.batched
            ? [
                `${
                  batchRunsFor(stood.rule)
                    ? 'The full run is batched: the window runs the full checks once for every batch of commits, on HEAD, and a push needs them green on the exact tree.'
                    : "The full run is CI's: checks.before is off, so the window runs no batch on HEAD."
                } ${
                  runsBefore(stood.rule, 'commit')
                    ? 'An agent runs checks_run with related: true before it commits.'
                    : 'An agent commits on the commit hook alone, with no checks_run before it.'
                }`,
              ]
            : []),
        )
        return {
          text: lines.join('\n'),
          said: saidRollup(stood.rollup, where.project),
          data: { rollup: stood.rollup, runs: stood.at },
        }
      },
    },
    {
      name: 'checks_run',
      description:
        'Run this project’s checks here, now, and answer with what passed, what failed and the failing tail. Takes minutes. Tade runs one set at a time per checkout and as many suites as checks.suites allows on the whole machine (one unless somebody changed it), so pass `wait` and this queues for its turn rather than starting a second suite beside somebody else’s. Use this rather than typing the suite into a shell: a full suite from a shell waits for the same turn, and nothing records what it found. With related: true it runs the quick look instead — the commit hook and the tests your change touches, picked from the import graph — which is what a commit needs where checks.before names commit and the full run is batched, and is never recorded as the full checks passing. Elsewhere a commit needs only the commit hook, and the full run goes once before a push.',
      parameters: object({
        project: projectInput,
        only: list(string('a check id'), 'run only these checks; all of them when empty'),
        wait: number(
          'seconds to wait for a run in this checkout, or another suite on this machine, to finish (0, at most 600)',
        ),
        related: boolean(
          'the quick look instead of the full run: the commit hook and the tests your change touches',
        ),
        paths: list(
          string('a file, as a path from the repository root'),
          'with related: the files your change is about, so somebody else’s uncommitted work is not in it; every uncommitted file when empty',
        ),
        commit: string(
          'with related and paths, in a shared checkout: the commit message. Where the commit hook passes on HEAD and your paths alone but is red in the checkout over somebody else’s uncommitted file, Tade commits exactly those paths for you, names whose file it is and tells them — never pass --no-verify yourself. Where the checkout is green too, nothing is committed: commit as usual',
        ),
      }),
      for: ['orchestrator', 'agent'],
      deadlineMs: CHECKS_RUN_MS,
      async run(input, ctx) {
        const where = await workingIn(input, ctx)
        if (!where.commit) {
          throw new Error(
            `${where.box?.root ?? where.worktree} has no commit to check: commit something first`,
          )
        }
        const only = Array.isArray(input.only) ? input.only.map(String) : []
        const wait = Number(input.wait) > 0 ? Math.min(600, Number(input.wait)) * 1_000 : 0
        const related = input.related === true
        const paths = pathsOf(input.paths, related, where.box?.root ?? where.worktree)
        const message = typeof input.commit === 'string' ? input.commit.trim() : ''
        if (message !== '' && paths.length === 0) {
          throw new Error(
            'commit is for a related run of named paths: pass related: true and paths',
          )
        }
        const by = ctx.caller.kind === 'agent' ? ctx.caller.task : ctx.caller.kind
        // Another project's run is not said to an agent; `onWait` below is drawn for the person.
        const ownOnly = agentProject(ctx) !== null
        const onWait = (ahead: Holders) =>
          ctx.progress(`waiting for the machine: ${holdersSaid(ahead)} ahead of this run`)
        const onRun = (run: CheckRun) => {
          if (run.state === 'running') ctx.progress(`${run.check} is running`)
          if (run.state === 'passed' || run.state === 'failed') {
            ctx.progress(`${run.check} ${run.state}`)
          }
        }
        // Batched in a shared checkout, the full run is what a push needs, and
        // a push is HEAD: run in the checkout, it read every other agent's
        // uncommitted files and went red over them. So it runs where the
        // window's batch does — a tree of Tade's own at exactly HEAD — and is
        // recorded as the checkout's, so the rollup at HEAD reads it. A related
        // run of named paths runs there too, at HEAD and those paths: picked by
        // them and run in the checkout, its tests still read everybody's files.
        // A box's tree is already the task's own, and the one place its code
        // may run: never a tree of Tade's here.
        const pathsAlone =
          !where.box &&
          paths.length > 0 &&
          sharesCheckout(where.config, where.project, where.worktree)
        if (message !== '' && !pathsAlone) {
          throw new Error(
            'commit is only for a shared checkout, where somebody else’s uncommitted file can turn your hook red: commit as usual here',
          )
        }
        if (message !== '' && isPlain(ctx, where.project) && carriesTrailer(message)) {
          throw new Error(
            `nothing was run or committed: ${where.project} keeps Tade’s name, and any AI’s or agent’s, out of its commits (\`no_attribution\`), so take ${JSON.stringify(attributionIn(message))} out of the message, and every other line saying a tool made it, and ask again`,
          )
        }
        // Which agent's harness said it wrote what, while this window watched.
        const wrote: WroteBy[] = [...(ctx.tade?.wrote?.() ?? [])].flatMap(([task, files]) =>
          files.map((one) => ({ task, path: one.path, at: one.at })),
        )
        const attributeTo =
          pathsAlone && solelyWrittenBy({ root: where.worktree, task: by, paths, wrote })
            ? by
            : null
        if (message !== '') {
          const theirs = notOwnPaths({ root: where.worktree, task: by, paths, wrote })
          if (theirs.length > 0) {
            throw new Error(
              `nothing was run or committed: ${theirs.map((one) => `${one.path} was written by ${one.tasks.join(' and ')}, not you`).join('; ')}. Commit only your own files.`,
            )
          }
        }
        const ownTree =
          pathsAlone ||
          (!where.box &&
            !related &&
            (
              await checksAt({
                config: where.config,
                project: where.project,
                worktree: where.worktree,
                tadeHome: ctx.home,
                task: where.task,
                inBox: where.box !== null,
                commit: where.commit,
              })
            ).batched)
        let ran: CheckLog[]
        let clean: { commit: string; tree: string } | null = null
        if (ownTree) {
          const batch = await runBatch({
            config: where.config,
            home: ctx.home,
            userHome: ctx.home,
            project: where.project,
            root: where.worktree,
            commit: where.commit,
            by,
            only,
            ...(attributeTo ? { attributeTo } : {}),
            ...(pathsAlone ? { paths } : {}),
            waitMs: wait,
            ownOnly,
            signal: ctx.signal,
            onWait,
            onRun,
          })
          if ('problem' in batch) {
            throw new Error(batch.busy ? waitedFor(batch.problem, wait) : batch.problem)
          }
          ran = batch.runs
          if (batch.commit && batch.tree) clean = { commit: batch.commit, tree: batch.tree }
        } else {
          try {
            ran = await runProjectChecks({
              config: where.config,
              project: where.project,
              worktree: where.worktree,
              task: where.task,
              commit: where.commit,
              by,
              home: ctx.home,
              tadeHome: ctx.home,
              only,
              related,
              paths,
              ...(where.box ? { shell: where.box } : {}),
              signal: ctx.signal,
              waitMs: wait,
              ownOnly,
              onWait,
              onRun,
            })
          } catch (err) {
            // A runner that will not run says what to do about it; being busy
            // says who has the checkout. Neither is "they passed".
            if (!(err instanceof RunnerError)) throw err
            throw new Error(err.trouble === 'busy' ? waitedFor(err.message, wait) : err.message)
          }
        }
        if (ran.length === 0) {
          // The quick look is the hook and `test:related`: a project whose
          // checks are its CI alone has none of it, which is not "no checks".
          const text = related
            ? `${where.project} has no quick look to run — no commit hook or test:related — so nothing ran: checks_run without related runs its full checks, where it has any.`
            : `${where.project} has no checks to run${only.length > 0 ? ` matching ${only.join(', ')}` : ''}.`
          return { text, said: 'There is nothing to run.' }
        }
        const failed = ran.filter((run) => run.state === 'failed' || run.state === 'timed out')
        // Asked to commit: the hook is run in the checkout too, as a commit of
        // these paths would run it, and only where that is red and the clean
        // run green does Tade commit them (`ownDiff`).
        const own =
          message !== ''
            ? await ownDiff({ where, ctx, by, paths, message, ran, failed, clean, wrote, wait })
            : null
        // The related tests stood aside because the change reaches most of the
        // suite: nothing they would have run ran, and who judges it is the full
        // checks, the batch's where they are batched.
        const aside = related && failed.length === 0 ? ran.find(stoodAside) : undefined
        const batched =
          aside !== undefined &&
          (
            await checksAt({
              config: where.config,
              project: where.project,
              worktree: where.worktree,
              tadeHome: ctx.home,
              task: where.task,
              inBox: where.box !== null,
              commit: where.commit,
            })
          ).batched
        const lines = [
          `## ${where.project} at ${(ran[0]?.commit ?? where.commit).slice(0, 8)}${related ? ' — the related run' : ''}`,
          '',
          ...(where.box ? [`Run in ${where.box.host}, through the node that holds it.`, ''] : []),
          ...(ownTree
            ? [
                pathsAlone
                  ? 'Run in a tree of its own at this commit with the paths you named, so nothing else uncommitted in the checkout is in it.'
                  : 'Run in a tree of its own at this commit, so nothing uncommitted in the checkout is in it.',
                '',
              ]
            : []),
          ...ran.map(checkLine),
          // Said with every related answer, because a green one reads like the
          // tree passing and is not.
          ...(aside
            ? [
                '',
                `The related tests stood aside, so none of them ran and nothing here says they pass: ${aside.summary ?? 'the change reaches most of the suite'}`,
                batched
                  ? 'Commit on the commit hook alone. The full checks judge this change: the window runs them once for every batch of commits, on HEAD, and a red batch is put to the orchestrator naming the commit that broke it.'
                  : 'The full checks judge this change, and they are not batched here: checks_run without related is what passing its checks means for it.',
              ]
            : related && failed.length === 0
              ? [
                  '',
                  'This is the quick look, not the full checks: they are still to run at this tree.',
                ]
              : []),
        ]
        if (own) lines.push('', own.text)
        for (const run of failed) {
          lines.push(
            '',
            `### ${run.check}`,
            '',
            '```',
            run.tail.split('\n').slice(-40).join('\n').trimEnd(),
            '```',
          )
        }
        return {
          text: lines.join('\n'),
          said: own
            ? own.said
            : failed.length > 0
              ? `${failed.map((run) => run.check).join(', ')} failed.`
              : aside
                ? `The related tests stood aside in ${where.project}; the full checks judge this change.`
                : related
                  ? `The related run passed in ${where.project}; the full checks are still to run.`
                  : `Everything passed in ${where.project}.`,
          data: ran,
        }
      },
    },
    {
      name: 'checks_log',
      description:
        'The tail of what a check printed the last time it ran here, scrubbed of anything credential-shaped. For what CI printed, use review_checks.',
      parameters: object(
        {
          check: string('the check id'),
          project: projectInput,
          lines: number('how many lines (60)'),
        },
        ['check'],
      ),
      for: ['orchestrator', 'agent'],
      async run(input, ctx) {
        const where = await workingIn(input, ctx)
        const stood = await checksAt({
          config: where.config,
          project: where.project,
          worktree: where.worktree,
          tadeHome: ctx.home,
          task: where.task,
          inBox: where.box !== null,
          commit: where.commit,
        })
        const wanted = String(input.check)
        const run = [...stood.runs].reverse().find((one) => one.check === wanted)
        if (!run) {
          throw new Error(
            `${wanted} has never run here (this project checks ${stood.read.checks.map((one) => one.id).join(', ') || 'nothing'})`,
          )
        }
        const lines = Number(input.lines) > 0 ? Math.min(500, Number(input.lines)) : 60
        const stale =
          run.commit !== where.commit
            ? ` (at ${run.commit.slice(0, 8)}, not what is checked out)`
            : ''
        // The failures kept at the front of a cut tail are shown whatever
        // `lines` asks for: the last lines of a bun run are its recap, which
        // names no file, and the block above them is where the files are.
        const kept = splitKept(run.tail)
        const end = kept.end.split('\n').slice(-lines).join('\n').trimEnd()
        const named = run.failing !== undefined || readOutcome(run.tail).places.length > 0
        return {
          text: [
            `### ${run.check} — ${run.state}${stale}`,
            '',
            '```',
            [kept.named, end].filter(Boolean).join('\n\n') || '(it printed nothing)',
            '```',
            ...((run.state === 'failed' || run.state === 'timed out') && !named
              ? [
                  '',
                  'It named no failing file in a shape Tade reads, so this is only the end of what it printed.',
                ]
              : []),
            // Every file it named as failing, read from all it printed: the
            // tail above is its end, and a red suite names more than fit there.
            ...(run.failing
              ? [
                  '',
                  `Every file it named as failing (${run.failing.files.length}${run.failing.more > 0 ? `, and ${run.failing.more} more not written down` : ''}):`,
                  ...run.failing.files.map((file) => `- ${file}`),
                ]
              : []),
          ].join('\n'),
          said: `${run.check} ${run.state}`,
          data: run,
        }
      },
    },
    {
      name: 'checks_override',
      description:
        'Overrule the rule that a push needs a green run behind it, for a stated reason. An act, not a setting: it is written down with who asked and why, the person is told what you said, and the red check stays red. An agent may only ever overrule it for its own task.',
      parameters: object(
        {
          scope: oneOf(['next push', 'this task', 'this project'], 'how far it reaches'),
          reason: string('why, in your own words: what is failing and why it is not yours'),
          task: string('the task it covers; yours by default'),
          project: projectInput,
          hours: number('how long it lasts, up to 4; the next push only when left out'),
        },
        ['scope', 'reason'],
      ),
      for: ['orchestrator', 'agent'],
      async run(input, ctx) {
        const scope = String(input.scope ?? '')
        const reason = String(input.reason ?? '')
        const asked = input.task ? String(input.task) : null
        const mine = ctx.caller.kind === 'agent' ? ctx.caller.task : null
        const hours = Math.max(0, Number(input.hours) || 0)
        const problem = overrideProblem({
          by:
            ctx.caller.kind === 'agent'
              ? 'agent'
              : ctx.caller.kind === 'you'
                ? 'you'
                : 'orchestrator',
          askedFor: asked ?? mine ?? '',
          scope,
          task: mine,
          reason,
          forMs: hours > 0 ? hours * 3_600_000 : undefined,
        })
        if (problem) throw new Error(problem)
        const covers = asked ?? mine
        const lasts =
          hours > 0
            ? `for ${Math.min(hours, OVERRIDE_LIMIT_MS / 3_600_000)}h`
            : scope === 'next push'
              ? 'until the next push'
              : 'until it is changed'
        return {
          // The call itself is the record: it is journalled as a tool call
          // with who asked, what scope and the reason, and the gate reads it
          // back from there. Nothing edits the config behind anybody's back.
          text: `Noted: ${scope}${covers ? ` for ${covers}` : ''}, ${lasts} — "${reason}". The check stays red, and the person is told what you said.`,
          said: `Overruled for ${covers ?? scope}: ${reason}`,
          data: { scope, reason, task: covers, hours },
        }
      },
    },
  ],

  actions: [
    {
      id: 'run',
      title: 'Run the checks',
      press: 'Run',
      about: 'On this machine; it takes minutes',
      tool: 'checks_run',
      project: true,
      heard: [/^run the checks$/i],
    },
    {
      id: 'list',
      title: "What's red here",
      press: 'Show',
      tool: 'checks_list',
      project: true,
      heard: [/^what('s| is) red( here)?\??$/i],
    },
  ],
}

/** Whether Tade's name stays out of what a project commits (`noAttributionFor`). */
function isPlain(ctx: ExtensionContext, project: string): boolean {
  return ctx.projects.find((one) => one.name === project)?.noAttribution === true
}

interface Working {
  project: string
  /** Where what the project checks is read, and — unless the caller is in a box — where its checks run. */
  worktree: string
  /** The task whose worktree this is, when the caller is an agent in its own. */
  task: string | null
  commit: string | null
  config: Config
  /**
   * The task's box, where the caller is an agent in one: its checks run there,
   * through its node, and are written down as its task's (`Workbench.inBox`).
   */
  box: BoxShell | null
}

/** A commit id, as git prints one: what a box's answer is taken as only when it is one. */
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/

/** Where a tool works: an agent's own worktree, or a project's checkout. */
async function workingIn(input: Record<string, unknown>, ctx: ToolContext): Promise<Working> {
  const caller = ctx.caller
  const named = input.project ? String(input.project) : null
  const project = !named && caller.kind === 'agent' ? caller.project : ctx.project(named).name
  const root = ctx.project(named ?? project).root
  // An agent's own folder only where it is the project's checkout or one of
  // its worktrees (`ownCheckout`): a box's clone has a hook, tests and a
  // `.git/config` the box wrote, and running them here is running them
  // outside it. No other tree stands in for it — the project's checkout is
  // somebody else's commit, and the task's branch is the box's code all the same.
  const own = !named && caller.kind === 'agent' ? await ownCheckout(ctx, root, caller.cwd) : root
  if (own === null && caller.kind === 'agent') {
    // An agent in a box: its checks run in the box, through the node that
    // holds it, and what the project checks is read from its checkout here —
    // never from the box's files, and no git is run in the box's tree here.
    const box = (await ctx.tade?.inBox?.(caller.task)) ?? null
    if (!box) throw new Error(notOwnCheckout(caller.cwd, project, 'its checks are not run or read'))
    const head = await box.run('git rev-parse HEAD', { ms: 15_000 })
    const commit = head.code === 0 ? head.output.trim() : ''
    return {
      project,
      worktree: root,
      task: caller.task,
      commit: COMMIT.test(commit) ? commit : null,
      config: await configOf(ctx),
      box,
    }
  }
  const worktree = own ?? root
  const head = await ctx.exec('git', ['-C', worktree, 'rev-parse', 'HEAD'], { timeoutMs: 5_000 })
  return {
    project,
    worktree,
    // Only an agent's own worktree can be a task's: a project named by hand is
    // the project's checkout, where the records are everyone's.
    task: !named && caller.kind === 'agent' ? caller.task : null,
    commit: head.code === 0 ? head.stdout.trim() : null,
    config: await configOf(ctx),
    box: null,
  }
}

/**
 * Tade's own config, read from its home. The rule about when checks run is
 * the person's, and it lives where every other setting does — never copied
 * into `extensions.checks`, which would be a second place to change it.
 */
async function configOf(ctx: ExtensionContext): Promise<Config> {
  const loaded = await loadConfig(join(ctx.home, 'config.yaml')).catch(() => null)
  return loaded?.ok ? loaded.config : ConfigSchema.parse({})
}

/** The most paths one related run is handed: past this, the change is not a small one. */
const MOST_PATHS = 200

/**
 * The paths a related run is handed, checked: each a path from the repository
 * root, never something the command could read as an option of its own. A whole
 * path into the checkout is made one from its root, since the run may be in a
 * tree of its own, where it would name a file outside it.
 */
function pathsOf(given: unknown, related: boolean, root: string): string[] {
  const paths = Array.isArray(given) ? given.map(String).filter((path) => path.trim() !== '') : []
  if (paths.length === 0) return []
  if (!related) throw new Error('paths are for a related run: pass related: true with them')
  if (paths.length > MOST_PATHS) {
    throw new Error(`${paths.length} paths is not a related run; run the full checks instead`)
  }
  const bad = paths.find((path) => path.startsWith('-') || /[\0\n\r]/.test(path))
  if (bad !== undefined) throw notAPath(bad)
  return paths.map((path) => {
    const whole = resolve(root, path)
    if (!isInside(whole, root)) throw notAPath(path)
    const from = relative(root, whole)
    return slashed(isAbsolute(path) ? from || '.' : path)
  })
}

/** Whether every named path has a recorded writer, and no writer but this task. */
function solelyWrittenBy(opts: {
  root: string
  task: string
  paths: readonly string[]
  wrote: readonly WroteBy[]
}): boolean {
  return (
    opts.paths.length > 0 &&
    opts.paths.every((path) => {
      const named = relative(opts.root, resolve(opts.root, path))
      const writers = opts.wrote.filter(
        (one) => relative(opts.root, resolve(opts.root, one.path)) === named,
      )
      return writers.length > 0 && writers.every((one) => one.task === opts.task)
    })
  )
}

const notAPath = (path: string): Error =>
  new Error(`${JSON.stringify(path)} is not a path from the repository root`)

function meansRed(rule: ChecksConfig): string {
  return rule.on_red === 'hold'
    ? 'holds the push that would have followed it'
    : rule.on_red === 'tell'
      ? 'is told to the person, and the push goes through'
      : 'is only written down'
}

function saidRollup(
  rollup: { state: string; failed: string[]; missing: string[] },
  project: string,
): string {
  if (rollup.state === 'pass') return `${project} is green at this commit.`
  if (rollup.state === 'fail') return `${rollup.failed.join(', ')} failed.`
  return `${rollup.missing.join(', ')} ${rollup.missing.length === 1 ? 'has' : 'have'} not run at this commit.`
}

/** What the window draws on a task's row: the rollup, in a word. */
export function rollupWord(runs: readonly CheckRun[], commit: string | null): string | null {
  const at = latestAt(runs, commit)
  if (at.length === 0) return null
  if (at.some((run) => run.state === 'failed' || run.state === 'timed out')) return 'checks red'
  if (at.some((run) => run.state === 'running' || run.state === 'queued')) return 'checks running'
  return null
}

/**
 * The own-diff check's second half, for a related run of named paths asked to
 * `commit`: the clean run (HEAD and those paths, in Tade's tree) has answered;
 * now the hook runs in the shared checkout as a commit of those paths would
 * run it. Green there too, nothing is committed — the agent commits as usual.
 * Red there and green clean, the red is in a file the agent did not name:
 * whose is named by path, they are told, and Tade commits exactly the tree
 * the clean run read (`commitOwn`), with the sentence as `Tade-Checked:` and
 * in the journal. Anything else is refused, with why.
 */
async function ownDiff(opts: {
  where: Working
  ctx: ToolContext
  by: string
  paths: readonly string[]
  message: string
  ran: readonly CheckLog[]
  failed: readonly CheckLog[]
  clean: { commit: string; tree: string } | null
  wrote: readonly WroteBy[]
  wait: number
}): Promise<{ text: string; said: string }> {
  const { where, ctx, by, paths } = opts
  const nothing = 'Nothing was committed'
  if (ctx.caller.kind !== 'agent') {
    throw new Error(`${nothing}: commit is an agent's, whose task the commit is`)
  }
  if (opts.failed.length > 0) {
    return {
      text: `${nothing}: the run on HEAD and your paths alone is red, so the red is your change's. Fix it and run again.`,
      said: `${opts.failed.map((run) => run.check).join(', ')} failed on your paths alone; nothing was committed.`,
    }
  }
  const hook = opts.ran.find((run) => run.check === HOOK_ID)
  if (hook?.state !== 'passed' || !opts.clean) {
    return {
      text: `${nothing}: ${where.project} has no commit hook that ran here, so there is nothing for Tade to commit past. Commit as usual.`,
      said: 'There was no commit hook to commit past; nothing was committed.',
    }
  }
  const shared = await runProjectChecks({
    config: where.config,
    project: where.project,
    worktree: where.worktree,
    commit: opts.clean.commit,
    by,
    home: ctx.home,
    tadeHome: ctx.home,
    only: [HOOK_ID],
    related: true,
    paths,
    signal: ctx.signal,
    waitMs: opts.wait,
    ownOnly: agentProject(ctx) !== null,
  }).catch((err: unknown) => {
    if (err instanceof RunnerError) throw new Error(`${nothing}: ${err.message}`)
    throw err
  })
  const there = shared.find((run) => run.check === HOOK_ID)
  if (!there) throw new Error(`${nothing}: the commit hook did not run in the checkout`)
  if (there.state === 'passed') {
    return {
      text: `${nothing}: the commit hook passes in the checkout too, so nothing stands in your way — commit as usual.`,
      said: 'The hook passes in the checkout too; commit as usual.',
    }
  }
  const uncommitted = await uncommittedIn(where.worktree)
  if (uncommitted === null) {
    throw new Error(`${nothing}: git could not say what else is uncommitted in the checkout`)
  }
  const breaking: Breaking[] = whoseRed({
    root: where.worktree,
    uncommitted,
    own: paths,
    tail: there.tail,
    wrote: opts.wrote,
  })
  if (breaking.length === 0) {
    throw new Error(
      `${nothing}: the commit hook is red in the checkout and green on your paths alone, yet nothing else is uncommitted there to explain it. Read checks_log pre-commit.`,
    )
  }
  if (!ctx.tade?.letThrough) {
    throw new Error(`${nothing}: only an open Tade window can record a commit made past the hook`)
  }
  const sentence = letThroughSentence({
    check: HOOK_ID,
    run: hook.id,
    commit: opts.clean.commit,
    breaking,
  })
  // With no attribution the commit says neither why nor whose: the journal has the
  // first (`letThrough`), and the second is written down once it is made.
  const plain = isPlain(ctx, where.project)
  const message = plain
    ? `${opts.message}\n`
    : await withTrailers(where.worktree, opts.message, { checked: sentence, task: by })
  if (typeof message !== 'string') throw new Error(`${nothing}: ${message.problem}`)
  const made = await commitOwn({
    root: where.worktree,
    commit: opts.clean.commit,
    tree: opts.clean.tree,
    paths,
    message,
    ...(plain ? { noAttribution: true } : {}),
  })
  if ('problem' in made) throw new Error(`${nothing}: ${made.problem}`)
  let unrecorded = ''
  if (plain)
    await recordAttribution(ctx.home, [{ kind: 'commit', sha: made.sha, task: by }]).catch(
      (err: Error) => {
        // It is committed, whatever becomes of writing down whose it is.
        unrecorded = `whose this commit is could not be written down: ${err.message}`
      },
    )
  const owners = [...new Set(breaking.flatMap((one) => one.tasks))].filter((task) => task !== by)
  const told: string[] = []
  for (const task of owners) {
    const mine = breaking.filter((one) => one.tasks.includes(task)).map((one) => one.path)
    const words = `Tade: the commit hook in the shared ${where.project} checkout is red over your uncommitted ${mine.join(', ')}, and passes without it. ${by} committed past it (${made.sha.slice(0, 8)}). Fix it or commit it, so the next agent's commit is not held.`
    if (await ctx.tade.tell?.(task, words)) told.push(task)
  }
  await ctx.tade.letThrough(by, {
    project: where.project,
    sha: made.sha,
    paths,
    sentence,
    run: hook.id,
    breaking: breaking.map((one) => ({ path: one.path, tasks: one.tasks })),
    told,
  })
  return {
    text: [
      `Committed ${made.sha.slice(0, 8)}: exactly your paths, the tree the commit hook passed on.`,
      `The shared checkout's hook is red over somebody else's uncommitted work, not yours: ${sentence}.`,
      told.length > 0
        ? `Told ${told.join(', ')}.`
        : 'Nobody running here could be told whose it is.',
      ...(made.warning ? [`Note: ${made.warning}.`] : []),
      ...(unrecorded ? [`Note: ${unrecorded}.`] : []),
    ].join('\n'),
    said: `Committed ${made.sha.slice(0, 8)} past a red hook that is not yours.`,
  }
}
