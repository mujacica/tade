import { homedir } from 'node:os'
import {
  type CheckLog,
  type CheckRun,
  latestAt,
  ranOutOfDisk,
  readChecks,
  sleptThrough,
} from '@tade/checks-core'
import {
  batchDue,
  batchRunsFor,
  type Culprit,
  expandHome,
  fullChecksOff,
  joined,
  workspaceFor,
} from '@tade/core'
import { git } from '@tade/status'
import {
  BATCH_BY,
  batchDir,
  type CoveredCommit,
  checksAt,
  coveredBy,
  missingProgram,
  type Narrowed,
  narrowingCommand,
  narrowRed,
  runBatch,
} from '@tade/workbench'
import { notify, type Wiring } from './context.ts'
import type { Tellable } from './handed.ts'
import { putToOrchestrator } from './proposals.ts'
import { wireAbout } from './talk-wire.ts'

// The full checks, once a batch, where a project batches them.
//
// Every look at the tasks asks each batched project's checkout the pure rule
// (`batchDue`, core's `batches.ts`): HEAD settled, not green, no batch answered
// it yet, nothing running. Then one batch — one at a time per project, and one
// suite at a time on the machine like any run — in a tree of its own at exactly
// HEAD (`runBatch`), recorded as the checkout's. The next starts when HEAD has
// moved past it, so however many agents commit while one runs, the next run
// covers all of them.
//
// A red one is narrowed in that tree — the failing tests again at the commit
// before the batch and the ones it covered, halving, to whose commit broke it,
// or to nobody's where the commit before fails too — and becomes **one** parked
// proposal, put to the orchestrator now, naming the commit and the task its
// trailer says it is. Never one agent per covered task: the orchestrator
// decides, and steering the agent whose commit it was is the first thing it is
// offered. Nothing here starts an agent, holds anything or skips a check.

/** Who a red batch's proposal is made by, as `taskOrigin` reads it. */
const BY = 'extension:checks'

/**
 * How often the batched checkouts are looked at. The task beat comes every
 * couple of seconds and a look reads the run record and asks git for HEAD, so
 * it is paced here: `SETTLE_MS` is a minute, and two looks in it are plenty.
 */
export const BATCH_LOOK_MS = 30_000

export class Batches {
  private readonly wire: Wiring
  private readonly orchestrator: (about: string) => Tellable
  /** The HEAD each project's batch is running at, while one is. */
  private readonly going = new Map<string, string>()
  /** Where each checkout's HEAD was last seen, and since when: commits arrive in bursts. */
  private readonly still = new Map<string, { head: string | null; since: number }>()
  /** The last batch that could not run, so the next try waits (`RETRY_MS`). */
  private readonly tried = new Map<string, { head: string; at: number }>()
  /** What was last said about a batch that could not run, so it is said once. */
  private readonly said = new Map<string, string>()
  /** The program each project's batch setup needs and this user lacks: no batch is tried until it is there. */
  private readonly missing = new Map<string, string>()
  private looking = false
  private lookedAt = Number.NEGATIVE_INFINITY

  constructor(wire: Wiring, orchestrator: (about: string) => Tellable) {
    this.wire = wire
    this.orchestrator = orchestrator
  }

  /**
   * One look at every batched project, at most every `BATCH_LOOK_MS`.
   * Single-flight: a slow look is not stacked under the next beat.
   */
  async beat(): Promise<void> {
    const now = this.wire.now()
    if (this.looking || now - this.lookedAt < BATCH_LOOK_MS) return
    this.looking = true
    this.lookedAt = now
    try {
      for (const project of Object.keys(this.wire.opts.config.projects)) {
        await this.look(project).catch((err: unknown) =>
          this.sayOnce(
            project,
            `the batch could not look: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
      }
    } finally {
      this.looking = false
    }
  }

  /** Say what is wrong with a project's batches on screen, once for each reason. */
  private sayOnce(project: string, problem: string, skipped = false): void {
    if (this.said.get(project) === problem) return
    this.said.set(project, problem)
    notify(
      wireAbout(this.wire, project),
      skipped
        ? `The full checks of ${project} are skipped here: ${problem}. They run again once it is.`
        : `The full checks of ${project} could not run as a batch: ${problem}`,
    )
    this.wire.draw()
  }

  /** The HEAD `project`'s batch is running at, while one is: what stops a second one starting. */
  running(project: string): string | null {
    return this.going.get(project) ?? null
  }

  private async look(project: string): Promise<void> {
    const config = this.wire.opts.config
    const configured = config.projects[project]
    if (!configured) return
    if (workspaceFor(config, project) !== 'checkout') return
    // A setup this user cannot run is skipped, not tried again each batch, until its program is there.
    const lacking = this.missing.get(project)
    if (lacking !== undefined) {
      if (missingProgram(lacking) !== null) return
      this.missing.delete(project)
    }
    const root = expandHome(configured.root)
    const now = this.wire.now()
    const said = await git(root, ['rev-parse', 'HEAD'], 10_000)
    const head = said.ok ? said.stdout.trim() : null
    const seen = this.still.get(project)
    if (!seen || seen.head !== head) this.still.set(project, { head, since: now })
    // HEAD is seen while a batch runs too: one that sat still all through it
    // has settled by the time it is over, rather than starting its minute then.
    if (this.going.has(project)) return
    const stood = await checksAt({
      config,
      project,
      worktree: root,
      tadeHome: this.wire.opts.home,
      commit: head,
      // Every 30 s, and at the first beat of every window: what ran, never what it printed.
      tails: false,
    })
    if (!stood.batched) return
    // `checks.before: off` is Tade running none unasked, and a batch is that:
    // CI is the full run. Said once, and said again if it is turned off again.
    if (!batchRunsFor(stood.rule)) {
      const off = fullChecksOff(project)
      if (this.said.get(project) === off) return
      this.said.set(project, off)
      notify(this.wire, off)
      this.wire.draw()
      return
    }
    if (this.said.get(project) === fullChecksOff(project)) this.said.delete(project)
    const answer = batchDue({
      head,
      rollup: stood.rollup.state,
      checks: stood.plan.length,
      batched: answered(stood.at, stood.runs, head),
      running: stood.running !== null,
      stillMs: now - (this.still.get(project)?.since ?? now),
      tried: this.tried.get(project) ?? null,
      now,
    })
    if (!answer.run || !head) return
    this.going.set(project, head)
    // Not awaited: a batch takes minutes, and the next look at the tasks must
    // not wait on it. `going` is what stops a second one starting meanwhile.
    void this.run(project, root, head)
      .catch((err: unknown) => {
        this.sayOnce(project, err instanceof Error ? err.message : String(err))
      })
      .finally(() => this.going.delete(project))
  }

  /** One batch at HEAD: whether it answered it, red or green. */
  private async run(project: string, root: string, head: string): Promise<boolean> {
    const config = this.wire.opts.config
    const home = this.wire.opts.home
    const batch = await runBatch({ config, home, userHome: homedir(), project, root, commit: head })
    if ('problem' in batch) {
      this.tried.set(project, { head, at: this.wire.now() })
      if (batch.missing) {
        this.missing.set(project, batch.missing)
        this.sayOnce(project, batch.problem, true)
        return false
      }
      // Busy is the ordinary case — somebody's run has the machine — and the
      // next look tries again. Anything else is said, once per reason.
      if (!batch.busy) this.sayOnce(project, batch.problem)
      return false
    }
    const disk = diskSaid(batch.runs)
    if (disk !== null) {
      // The machine's disk, not anybody's commit: no proposal, said once, and
      // tried again after `RETRY_MS`, since a full disk is not emptied by a look.
      this.tried.set(project, { head, at: this.wire.now() })
      this.sayOnce(project, disk)
      return false
    }
    this.said.delete(project)
    const failed = batch.runs.filter(
      (run) => run.required && (run.state === 'failed' || run.state === 'timed out'),
    )
    if (failed.length > 0) await this.red(project, root, head, failed)
    return true
  }

  /** A red batch: narrowed to whose commit it was, and made one proposal. */
  private async red(project: string, root: string, head: string, failed: CheckLog[]) {
    const config = this.wire.opts.config
    const home = this.wire.opts.home
    const covered = await coveredBy({ config, home, project, root, head })
    // What the commit says it checks: the batch tree is still at HEAD.
    const checks = (await readChecks({ name: project, root: batchDir(home, project) })).checks
    let narrowed: Narrowed | null = null
    let cannot = covered.base ? '' : 'there is no commit before these to compare with'
    for (const run of failed) {
      if (narrowed || !covered.base) break
      const command = narrowingCommand(run, checks)
      if ('cannot' in command) {
        cannot = command.cannot
        continue
      }
      narrowed = await narrowRed({
        config,
        home,
        project,
        root,
        base: covered.base,
        commits: covered.commits.map((one) => one.commit),
        command: command.run,
        failing: command.files,
      })
    }
    const culprit: Culprit = narrowed?.culprit ?? { commit: null, because: cannot }
    const whose = covered.commits.find((one) => one.commit === culprit.commit) ?? null
    const facts = { project, head, failed, covered: covered.commits, whose, culprit, narrowed }
    const making = this.wire.opts.client
    const title = `The full checks went red at ${head.slice(0, 8)}`
    const prompt = proposalPrompt(facts)
    const task = await making.createTask({
      project,
      slug: `red-full-run-${head.slice(0, 7)}`,
      intent: prompt,
      by: BY,
      context: proposalContext(facts),
      start: { after: [], prompt, touches: [] },
      proposed: { title },
    })
    await making.parkTask(task.id, true, { by: BY })
    putToOrchestrator(this.wire, this.orchestrator(project), toldOf(facts, task.id), [task.id])
  }
}

/**
 * Whether a batch has answered HEAD: one ran there, and the newest batch run of
 * each check is not one the machine slept through or ran out of disk in. Those
 * said nothing about the code (`SLEPT`, `OUT_OF_DISK`), so the batch runs again
 * — once the machine is awake, or after `RETRY_MS` for a full disk — and the
 * first one that the machine did not get in the way of answers it, red or green.
 */
export function answered(
  at: readonly CheckRun[],
  runs: readonly CheckRun[],
  head: string | null,
): boolean {
  const ours = (run: CheckRun) => run.by === BATCH_BY
  const newest = latestAt(runs.filter(ours), head)
  const carried = at.filter(ours)
  if (newest.length === 0 && carried.length === 0) return false
  const saidNothing = (run: CheckRun) => sleptThrough(run) || ranOutOfDisk(run)
  return !newest.some(saidNothing) && !carried.some(saidNothing)
}

/**
 * What is said of a batch whose required run found the disk full, or null:
 * that is the machine's (`OUT_OF_DISK`), so it is nobody's proposal.
 */
export function diskSaid(runs: readonly CheckLog[]): string | null {
  const full = runs.filter((run) => run.required && ranOutOfDisk(run))
  if (full.length === 0) return null
  return `the machine ran out of disk while ${joined(full.map((run) => run.check))} ran, so they say nothing about the code. Free some space — the temp folder, or where the project is — and they run again`
}

export interface RedFacts {
  project: string
  head: string
  failed: readonly CheckLog[]
  covered: readonly CoveredCommit[]
  whose: CoveredCommit | null
  culprit: Culprit
  narrowed: Narrowed | null
}

/**
 * Whose it is, in one sentence: the commit and its trailer's task, or why
 * nobody's. The tests are named as the tests and the commit's subject as the
 * commit's, so a sha with its title beside it is never read as a test's name.
 */
export function whoseSaid(facts: RedFacts): string {
  const { whose, culprit } = facts
  if (culprit.commit === null && culprit.before) {
    return `Whose commit broke it: none of this batch's — ${culprit.because}, so it was already red before the batch, or it is the machine's, such as a harness or tool updated since the last green run.`
  }
  if (culprit.commit === null) return `Whose commit broke it: cannot tell — ${culprit.because}.`
  const tests = facts.narrowed?.narrowing.failing ?? []
  const what =
    tests.length > 0
      ? `the failing ${tests.length === 1 ? 'test' : 'tests'}, ${joined(tests)},`
      : `${joined(facts.failed.map((run) => run.check))}, run again whole,`
  const commit = `${culprit.commit.slice(0, 8)}, the commit ${whose ? `"${whose.subject}"` : 'with no subject'},`
  return whose?.task
    ? `Run again on their own at each covered commit and at the one before them, ${what} first fail at ${commit} the same way twice, which is ${whose.task}'s by its trailer.`
    : `Run again on their own at each covered commit and at the one before them, ${what} first fail at ${commit} the same way twice, which has no Tade-Task trailer.`
}

/** What the orchestrator is told, now. */
function toldOf(facts: RedFacts, task: string): string {
  const tasks = [...new Set(facts.covered.map((one) => one.task ?? 'unattributed'))]
  return [
    `The full checks of ${facts.project} went red at ${facts.head.slice(0, 8)}: ${facts.failed.map((run) => run.check).join(', ')}.`,
    // Red before the batch is no covered task's, so none is named.
    facts.culprit.commit === null && facts.culprit.before
      ? `That batch covered ${facts.covered.length} ${facts.covered.length === 1 ? 'commit' : 'commits'}.`
      : `That batch covered ${facts.covered.length} ${facts.covered.length === 1 ? 'commit' : 'commits'} (${joined(tasks)}).`,
    whoseSaid(facts),
    `It is parked as ${task}: decide it with tade_proposal_decide.`,
    facts.whose?.task
      ? `Steer ${facts.whose.task} if its agent can take it back; otherwise start it.`
      : facts.culprit.commit === null && 'flaky' in facts.culprit && facts.culprit.flaky
        ? 'Leave it if the next batch is green: a failure that does not come back on its own is load or a flake.'
        : facts.culprit.commit === null && facts.culprit.before
          ? 'Steer none of the covered tasks: start it, or have it wait for whoever is already on the same code.'
          : 'Start it, or have it wait for whoever is already on the same code.',
    'One agent on it, never one per covered task.',
  ].join(' ')
}

/** What the agent that fixes it is told. */
function proposalPrompt(facts: RedFacts): string {
  return [
    `The full checks of this project went red at ${facts.head.slice(0, 8)} (${facts.failed.map((run) => run.check).join(', ')}), in a batch run over exactly that commit.`,
    whoseSaid(facts),
    'Make them green again at HEAD. What failed, what the batch covered and every commit the failing tests were run again at are in your context file.',
    'Run the failing tests with checks_run related: true and their paths while you work; before you commit, the related run is enough — the next batch runs the full checks.',
  ].join(' ')
}

/** The context file: the tails, the commits covered, and the narrowing step by step. */
function proposalContext(facts: RedFacts): string {
  return [
    `# The full checks went red at ${facts.head}`,
    '',
    '## What failed',
    ...facts.failed.flatMap((run) => [
      '',
      `### ${run.check}`,
      '',
      '```',
      run.tail.split('\n').slice(-60).join('\n').trimEnd(),
      '```',
    ]),
    '',
    '## What the batch covered, oldest first',
    '',
    ...facts.covered.map(
      (one) =>
        `- ${one.commit.slice(0, 8)} ${one.task ?? '(no Tade-Task trailer)'} — ${one.subject}`,
    ),
    '',
    '## Whose commit',
    '',
    whoseSaid(facts),
    ...(facts.narrowed ? ['', ...facts.narrowed.steps.map((step) => `- ${step}`)] : []),
    '',
  ].join('\n')
}
