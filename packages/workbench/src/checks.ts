import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type Check,
  type CheckLog,
  type CheckRun,
  type ChecksRead,
  carryOver,
  followRenames,
  HOOK_ID,
  type Holders,
  latestAt,
  planFor,
  type Runner,
  type RunningNow,
  readChecks,
  readRuns,
  readRunsWithoutTails,
  relatedAt,
  rollup,
  runChecks,
  runningIn,
  type Shell,
  stoodAside,
} from '@tade/checks-core'
import {
  answersFor,
  batchedFor,
  type ChecksConfig,
  type Config,
  checksFor,
  envGiven,
  expandHome,
  hasLinks,
  overrideFor,
  projectDir,
  readingOf,
  recordsDir,
  runsBefore,
  shellQuote,
  type TadeEvent,
} from '@tade/core'
import { sourcesIn } from './prepare.ts'
import { makeRunner } from './runners.ts'

/**
 * Whether this directory is the project's own checkout, which every task in it
 * shares — so one lock and one history of runs, however many agents are in it.
 */
export function sharesCheckout(config: Config, project: string, worktree: string): boolean {
  const root = config.projects[project]?.root
  return root !== undefined && resolve(expandHome(root)) === resolve(worktree)
}

/**
 * Whose records a run in this worktree is: the task's where it has a worktree
 * of its own, and the project's where the worktree *is* the project's checkout.
 *
 * Asked of the directory rather than of the task, because that is what a run
 * is about: `checks_run` from four agents in one checkout must reach one lock.
 * A task whose agent is in a box is the exception: its runs are in its box's
 * tree, never the checkout read for what the project checks, so they are its own.
 */
function whose(opts: {
  config: Config
  project: string
  worktree: string
  task?: string | null
  inBox?: boolean
}): string | null {
  if (!opts.task) return null
  if (opts.inBox) return opts.task
  return sharesCheckout(opts.config, opts.project, opts.worktree) ? null : opts.task
}

// Running a project's own checks, and the rule about pushing without them.
//
// What the gate can honestly do is the whole design here. A push an agent
// makes is seen by the supervisor only under `approvals.mode: 'policy'`;
// under the default nothing can be held, and a person typing `git push` in a
// terminal is nobody's to hold. So the gate never runs anything itself — it
// reads what is recorded for the commit in hand, which is instant, and
// refuses a push that has no green run behind it with what is missing and
// the one call that fixes it. Holding a tool call for the three minutes a
// suite takes is the thing that would break the agent, not the thing that
// would protect the branch.

export interface ProjectChecks<Run extends CheckRun = CheckLog> {
  /** What this project says it checks, read out of its CI and its commit hook. */
  read: ChecksRead
  /** What would run for this commit, in order. */
  plan: Check[]
  /** Every run recorded in this worktree, oldest first: with their tails unless asked without. */
  runs: Run[]
  /** The newest run of each check at the commit in hand. */
  at: CheckRun[]
  /**
   * Of those, the ones recorded against an earlier commit that still stand,
   * because what they read is byte-for-byte what this commit holds.
   */
  carried: ReadonlySet<string>
  rollup: ReturnType<typeof rollup>
  /**
   * How the related tests stand at this commit, beside the rollup and never in
   * it (`relatedAt`): what "related tests passed, full run pending" is said from.
   */
  related: ReturnType<typeof relatedAt>
  /** The full checks are batched for whoever works in this directory (`batchedFor`). */
  batched: boolean
  rule: ChecksConfig
  /**
   * A run going on in this worktree now, whoever started it — this window's
   * button, an agent's tool call, `tade check` in a terminal. Null when
   * nothing is running, which includes a window that died holding the file.
   */
  running: RunningNow | null
}

interface ChecksAtOptions {
  config: Config
  project: string
  worktree: string
  /** Tade's own home, where what ran in this worktree is written down. */
  tadeHome: string
  /** The task whose worktree this is, where it has one of its own. */
  task?: string | null
  /**
   * The task's agent works in a box (`Workbench.inBox`): what ran is in its own
   * records, run in its box's tree, and `worktree` is only where what the
   * project checks is read.
   */
  inBox?: boolean
  commit: string | null
  changed?: readonly string[]
  /**
   * False for a look that never says what a run printed — the batch look —
   * which then reads what is kept of the record rather than all of it, at a
   * start too (`readRunsWithoutTails`).
   */
  tails?: boolean
}

/** What a project checks, and how that stands at a commit. Files only: no processes. */
export async function checksAt(
  opts: ChecksAtOptions & { tails: false },
): Promise<ProjectChecks<CheckRun>>
export async function checksAt(opts: ChecksAtOptions): Promise<ProjectChecks>
export async function checksAt(opts: ChecksAtOptions): Promise<ProjectChecks<CheckRun>> {
  const rule = checksFor(opts.config, opts.project)
  const read = await readChecks({
    name: opts.project,
    root: opts.worktree,
    test: answersFor(opts.config, opts.project).test_command,
    chosen: rule.run_here,
  })
  const plan = planFor(read.checks, {
    ...(opts.changed ? { changed: opts.changed } : {}),
    only: rule.only,
  })
  // A run recorded under a step's earlier name still speaks for it where it
  // ran the same command, so retitling a step costs no history.
  const records = recordsDir(opts.tadeHome, opts.project, whose(opts))
  const kept: CheckRun[] =
    opts.tails === false ? await readRunsWithoutTails(records) : await readRuns(records)
  const runs = followRenames(read.checks, kept)
  // A run is about a tree, not a commit id: one taken just before the commit
  // that holds exactly what it read still speaks for it. Anything else — a
  // partial commit, somebody else's file caught in the run — does not.
  const at = await carryOver(opts.worktree, runs, opts.commit)
  return {
    read,
    plan,
    runs,
    at: latestAt(runs, at),
    carried: at.carried ?? new Set(),
    rollup: rollup(plan, runs, at),
    related: relatedAt(read.checks, runs, at),
    batched: batchedFor(
      rule,
      !opts.inBox && sharesCheckout(opts.config, opts.project, opts.worktree)
        ? 'checkout'
        : 'worktree',
      read.checks.some((check) => check.related),
    ),
    rule,
    running: await runningIn(records),
  }
}

/**
 * What a project's checks are, and the rule about when they run, for the
 * agent's prompt.
 *
 * A project that says nothing gets an empty list rather than nothing at all,
 * because `checksTold` has something to say about that case: Tade will not
 * invent a gate, so the agent is told to work out what checking this project
 * means and run it itself.
 */
export async function checksTold(
  at: { config: Config; home: string },
  project: string,
  cwd: string,
  task: string,
  /** Its agent works in a box, whose tree is its own whatever the project's agents share. */
  inBox = false,
): Promise<{
  checks?: { ids: string[]; rule: ChecksConfig; hold: boolean; batch?: { related: string | null } }
}> {
  try {
    const stood = await checksAt({
      config: at.config,
      project,
      worktree: cwd,
      tadeHome: at.home,
      task,
      inBox,
      commit: null,
    })
    return {
      checks: {
        ids: stood.read.checks.map((check) => check.id),
        rule: stood.rule,
        // Only under `policy` can a push actually be held; anywhere else
        // the rule is something the agent keeps, and Tade writes down.
        hold: at.config.approvals.mode === 'policy' && stood.rule.on_red === 'hold',
        ...(stood.batched
          ? { batch: { related: stood.read.checks.find((check) => check.related)?.id ?? null } }
          : {}),
      },
    }
  } catch {
    // A workflow that will not read is the extension's problem to report,
    // never a reason an agent cannot start.
    return {}
  }
}

/** Where a Python project keeps its virtualenv, in the order looked for. */
const VENVS = ['.venv', 'venv']

/**
 * What a check run in a tree of Tade's own (`runIn`) is told so it finds the
 * checkout's installed dependencies: the checkout's virtualenv, activated as
 * `activate` would — `VIRTUAL_ENV`, and its `bin` first on `PATH`. A clone has
 * none, and the setup a batch tree runs is read from lockfiles that install
 * JavaScript; without this, snuba's pre-commit mypy found no package at all
 * and failed with 1,086 `import-not-found` errors that had nothing to do with
 * the change (28 Dec). A folder without `pyvenv.cfg` is not one; none is `{}`.
 */
export function checkoutEnv(root: string, path = process.env.PATH ?? ''): Record<string, string> {
  for (const name of VENVS) {
    const venv = join(root, name)
    if (!existsSync(join(venv, 'pyvenv.cfg'))) continue
    const bin = join(venv, 'bin')
    return { VIRTUAL_ENV: venv, PATH: path ? `${bin}:${path}` : bin }
  }
  return {}
}

/** Run a project's checks here, the way Tade runs them: one at a time, written down. */
export async function runProjectChecks(opts: {
  config: Config
  project: string
  worktree: string
  /** The task whose worktree this is, where it has one of its own. */
  task?: string | null
  commit: string
  by: string
  /** Whose change a clean tree held, where the caller verified that ownership. */
  attributeTo?: string
  /** $HOME, so a tail says `~` rather than where you live. */
  home: string
  /** Tade's own home, where what ran here is written down. */
  tadeHome: string
  only?: readonly string[]
  changed?: readonly string[]
  /**
   * The related run (`planFor`): the commit hook and the related check, which
   * is handed `paths` — the files the change is about — where there are any.
   */
  related?: boolean
  paths?: readonly string[]
  /**
   * Where the commands run, where that is not `worktree`: a batch's own tree
   * at the commit (`batch.ts`). What is read, locked and recorded is still
   * `worktree`'s, so a run there speaks for this checkout's commit.
   */
  runIn?: string
  runner?: Runner
  /**
   * Where the commands run where that is the task's box, through its node
   * (`Workbench.inBox`): its `box` runner, its own records, and nothing of the
   * box's tree looked at here — `worktree` is only where what the project
   * checks is read.
   */
  shell?: Shell
  signal?: AbortSignal
  waitMs?: number
  /** Asked by an agent, which is told of no other project's run (`RunRequest.ownOnly`). */
  ownOnly?: boolean
  /** Told who has the machine, while this run waits for its turn. */
  onWait?: (ahead: Holders) => void
  onRun?: (run: CheckRun) => void
  onOutput?: (check: string, chunk: string) => void
}): Promise<CheckLog[]> {
  const rule = checksFor(opts.config, opts.project)
  // What the commit being run says it checks: a batch's tree holds exactly
  // that commit, where the checkout may hold somebody's edit to its CI.
  const read = await readChecks({
    name: opts.project,
    root: opts.runIn ?? opts.worktree,
    test: answersFor(opts.config, opts.project).test_command,
    chosen: rule.run_here,
  })
  const only = opts.only?.length ? opts.only : rule.only
  const plan = withPaths(
    planFor(read.checks, {
      ...(opts.changed ? { changed: opts.changed } : {}),
      only,
      ...(opts.related ? { related: true } : {}),
    }),
    opts.paths ?? [],
  )
  // One door, so a check run started from the CLI, the window or an agent's
  // `checks_run` all give way by the same amount — and the kind is `checks`
  // whichever of them asked, because what decides is what the work is.
  const runner =
    opts.runner ??
    (opts.shell
      ? makeRunner('box', {
          parallel: rule.parallel,
          shell: opts.shell,
          ...(await boxSetup(opts.config, opts.project, opts.worktree)),
        })
      : makeRunner('local', {
          parallel: rule.parallel,
          giveWay: opts.config.agents.give_way,
          // What a check prints is read by the project's agents, whoever ran it.
          ...(hasLinks(opts.config, opts.project)
            ? { env: envGiven(opts.config, opts.project, process.env).env }
            : {}),
          // What a check's preparations keep between runs: Tade's, never the project's.
          keep: join(projectDir(opts.tadeHome, opts.project), 'prepared'),
        }))
  return runChecks({
    runner,
    project: { name: opts.project, root: opts.runIn ?? opts.worktree },
    records: recordsDir(opts.tadeHome, opts.project, whose({ ...opts, inBox: !!opts.shell })),
    ...(opts.shell ? { readTree: false } : {}),
    ...(opts.runIn !== undefined && opts.runIn !== opts.worktree && !opts.shell
      ? { env: checkoutEnv(opts.worktree) }
      : {}),
    checks: plan,
    commit: opts.commit,
    by: opts.by,
    ...(opts.attributeTo ? { task: opts.attributeTo } : {}),
    home: opts.home,
    waitMs: opts.waitMs ?? 0,
    // The machine's answer and never a project's: a bound each project set for
    // itself would be one per project, which is the bug this is.
    machine: { home: opts.tadeHome, most: opts.config.checks.suites },
    ...(opts.ownOnly ? { ownOnly: true } : {}),
    ...(opts.onWait ? { onWait: opts.onWait } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.onRun ? { onRun: opts.onRun } : {}),
    ...(opts.onOutput ? { onOutput: opts.onOutput } : {}),
  })
}

/**
 * The setup a box's tree is readied with before its checks (`RunnerOptions.setup`)
 * and before its agent starts (`Workbench.readyBox`): the one a new worktree of
 * the project runs, read the same way — from what `worktree` says, under
 * `projects.<name>.prepare` — since a box's checkout is as bare as a worktree is.
 */
export async function boxSetup(
  config: Config,
  project: string,
  worktree: string,
): Promise<{ setup?: { command: string; ms: number; from: string } }> {
  const root = config.projects[project]?.root
  const reading = readingOf(
    await sourcesIn(worktree, root ? expandHome(root) : worktree),
    answersFor(config, project).prepare,
  )
  return reading.setup
    ? {
        setup: {
          command: reading.setup.command,
          ms: reading.setup.deadline_s * 1_000,
          from: reading.setup.from,
        },
      }
    : {}
}

/**
 * The related check handed the paths a change is about, each quoted for the
 * shell its command runs in, and the commit hook run as a commit of exactly
 * those paths would run it. Every other check is left as it is.
 */
function withPaths(plan: Check[], paths: readonly string[]): Check[] {
  if (paths.length === 0) return plan
  const quoted = paths.map(shellQuote).join(' ')
  return plan.map((check) =>
    check.related
      ? { ...check, run: `${check.run} ${quoted}` }
      : check.id === HOOK_ID
        ? { ...check, run: asCommitOf(check.run, quoted) }
        : check,
  )
}

/**
 * A hook run as `git commit --only -- <paths>` runs it: with `GIT_INDEX_FILE`
 * an index of HEAD plus those paths, so whatever it reads out of the index is
 * this change and not what other agents in a shared checkout have staged or
 * left beside it. What it reads out of the working tree is still the whole
 * tree — that is a commit's answer too. `ls-files` is what makes a path that
 * is gone a deletion, a directory its files, and one that never was nothing,
 * rather than a hook that fails for a reason that is not the change's.
 */
function asCommitOf(run: string, quoted: string): string {
  return [
    'tade_index=$(mktemp -d) || exit 1',
    'GIT_INDEX_FILE="$tade_index/index"',
    'export GIT_INDEX_FILE',
    '{ git read-tree HEAD 2>/dev/null || git read-tree --empty; } &&' +
      ` git ls-files -z --cached --others --exclude-standard -- ${quoted} |` +
      ` git update-index -z --add --remove --stdin && ${run}`,
    'tade_said=$?',
    'rm -rf "$tade_index"',
    'exit $tade_said',
  ].join('; ')
}

/** What a tool call is, as far as this rule cares. */
export function pushOrCommit(
  tool: string,
  input: Readonly<Record<string, unknown>>,
): 'push' | 'commit' | null {
  const command = ['command', 'script', 'cmd']
    .map((key) => input[key])
    .find((value): value is string => typeof value === 'string' && value !== '')
  if (!command) return null
  if (/\bgit\b[^;&|]*\bpush\b/.test(command)) return 'push'
  if (/\bgit\b[^;&|]*\bcommit\b/.test(command)) return 'commit'
  void tool
  return null
}

/** What the gate says about one call: let it through, or refuse it with why. */
export type GateAnswer = { allow: true; note?: string } | { allow: false; reason: string }

export interface GateCall {
  task: string | null
  project: string | null
  worktree: string
  tool: string
  input: Readonly<Record<string, unknown>>
}

export interface GateOptions {
  config: Config
  /** Tade's own home, where what ran in a worktree is written down. */
  tadeHome: string
  /** The journal, for the overrides written in it. Read, never remembered. */
  events: () => Promise<readonly TadeEvent[]>
  /** The commit the worktree is on, so a run can be matched to it. */
  head: (worktree: string) => Promise<string | null>
  now?: () => number
}

/**
 * The rule, as a question the supervisor asks before it lets a push or a
 * commit through: is there a green run of this project's required checks at
 * the commit in hand?
 */
export function checksGate(options: GateOptions): (call: GateCall) => Promise<GateAnswer> {
  const now = options.now ?? Date.now
  return async (call) => {
    const what = pushOrCommit(call.tool, call.input)
    if (!what || !call.project) return { allow: true }
    const rule = checksFor(options.config, call.project)
    if (!runsBefore(rule, what)) return { allow: true }
    const commit = await options.head(call.worktree)
    const stood = await checksAt({
      config: options.config,
      project: call.project,
      worktree: call.worktree,
      tadeHome: options.tadeHome,
      task: call.task,
      commit,
    })
    // Batched, a commit needs the quick look and a push the full checks: the
    // full run is the batch's, and a push is where it leaves the machine.
    const standing = what === 'commit' && stood.batched ? quickLook(stood) : stood.rollup
    if (stood.plan.length === 0) return { allow: true }
    if (standing.state === 'pass') return { allow: true }

    const said = [
      standing.failed.length > 0 ? `${standing.failed.join(', ')} failed at this commit` : '',
      standing.missing.length > 0
        ? `${standing.missing.join(', ')} ${standing.missing.length === 1 ? 'has' : 'have'} not run at this commit`
        : '',
    ]
      .filter(Boolean)
      .join('; ')

    // Somebody said to let it through anyway, and said why: their word, read
    // back out of the journal, and the orchestrator hears what they said.
    const override = overrideFor(await options.events(), {
      task: call.task,
      project: call.project,
      now: now(),
    })
    if (override) {
      return {
        allow: true,
        note: `${said}, and ${override.by} overruled the rule: ${override.reason}`,
      }
    }
    if (rule.on_red !== 'hold') return { allow: true, note: said }
    const failing = stood.at.find((run) => standing.failed.includes(run.check))
    const tail = failing ? tailOf(stood.runs, failing) : ''
    return {
      allow: false,
      reason: [
        `${said}. Run them with checks_run and fix what is red before pushing.`,
        tail ? `\n\nWhat it said:\n${tail}` : '',
        '\n\nIf you are certain the failure is not yours, call checks_override with the reason and try again.',
      ].join(''),
    }
  }
}

/**
 * The related run at this commit as a rollup: the commit hook and the related
 * check, each run here and passed. What a commit needs where the full checks
 * are batched — and only that: nothing else reads it as the tree passing.
 */
export function quickLook(stood: ProjectChecks): ReturnType<typeof rollup> {
  const failed: string[] = []
  const missing: string[] = []
  for (const check of planFor(stood.read.checks, { related: true })) {
    if (check.skip) continue
    const run = stood.at.find((one) => one.check === check.id && one.where.kind === 'here')
    if (run?.state === 'failed' || run?.state === 'timed out') failed.push(check.id)
    // Related tests that stood aside because the change reaches most of the
    // suite (`stoodAside`) leave the commit to the hook, and the change to the
    // batch's full run. Only here: no rollup reads it as anything.
    else if (check.related && run && stoodAside(run)) continue
    else if (run?.state !== 'passed') missing.push(check.id)
  }
  const state = failed.length > 0 ? 'fail' : missing.length > 0 ? 'unknown' : 'pass'
  return { state, failed, missing }
}

function tailOf(runs: readonly CheckLog[], run: CheckRun): string {
  const found = [...runs].reverse().find((one) => one.id === run.id)
  return (found?.tail ?? '').split('\n').slice(-20).join('\n')
}
