import {
  asideSaid,
  type Check,
  type CheckLog,
  type CheckState,
  type Failing,
  keepTail,
  type ProjectRef,
  planFor,
  type RunContext,
  type Runner,
  RunnerError,
  type RunnerOptions,
  readChecks,
  type Shell,
  STANDS_ASIDE,
  summaryOf,
} from '@tade/checks-core'

// A project's own checks, run in the box its task's agent works in.
//
// On a Tade Server every agent works in a box on a node, in a checkout of its
// task's repository the box wrote, and nothing of a box's is run outside it:
// its hook, its tests and its `.git/config` are the box's own, and running
// them on the master would be the box's code running as the server. So this
// runner runs nothing here. Each check's command line goes to the node that
// holds the box (`RunnerOptions.shell`, `tade/1`'s `run`), runs there inside
// the box as its user, and comes back as its exit and the end of what it
// printed — and everything else is the same as any run: `runChecks` takes the
// locks, writes the record against the commit and draws the row.
//
// Stopping a run stops its checks in the box, where the shell says it can
// (`Shell.stops`, `tade/1`'s `run-stop`): each line and everything it started
// there is killed, and the check is written down `cancelled` once it has been.
//
// What it cannot do is said rather than pretended:
// - **A shell that cannot stop a line** (`cancel: false`) leaves it running in
//   the box until it ends or reaches its own limit, so a run aborted there is
//   refused as unsupported, never written down as cancelled while the box is
//   still running it.
// - **Its output arrives when the check ends**, as one piece, and only its end
//   (`RUN_OUTPUT_MOST`): what was left off the front is said at the top.
// - **What the check read is not looked at** (`readTree: false` on its run):
//   that would be git run in the box's tree outside it.

/** What a runner with nowhere to run says, and what `run` refuses with. */
export const NO_BOX = 'there is no box to run these checks in: the task’s agent is not in one here'

export function makeBoxRunner(options: RunnerOptions = {}): Runner {
  const shell = options.shell ?? null
  const now = options.now ?? Date.now
  const parallel = Math.max(1, options.parallel ?? 2)
  const tailKept = Math.max(200, options.tail ?? 4_000)
  let counter = 0
  const host = shell?.host ?? 'no box'
  const id = (check: Check, commit: string) => `${commit.slice(0, 7)}:${check.id}:box:${++counter}`

  return {
    id: 'box',
    capabilities: {
      containers: false,
      services: false,
      matrix: false,
      // A box is handed placeholders and never a key: a check that needs a
      // secret is the project's to arrange, as on any machine.
      secrets: false,
      // Declared by the shell, never assumed: one that cannot stop a line would
      // leave it running in the box under a record saying it was cancelled.
      cancel: shell?.stops === true,
      fidelity: 'the commands',
    },
    words: { one: 'check', many: 'checks' },

    async ready(): Promise<string | null> {
      return shell ? null : NO_BOX
    },

    // What the project says it checks, read where the runner is made to read
    // it — the project's own checkout here, never the box's files.
    async plan(project, at): Promise<Check[]> {
      const manifest = await readChecks(project)
      return planFor(manifest.checks, { changed: at.changed })
    },

    async run(_project: ProjectRef, checks, ctx): Promise<readonly CheckLog[]> {
      if (!shell) throw new RunnerError('unavailable', NO_BOX)
      const where = { kind: 'here' as const, runner: 'box', host }
      for (const check of checks) {
        ctx.onRun({
          id: `${ctx.commit.slice(0, 7)}:${check.id}:box:queued`,
          check: check.id,
          commit: ctx.commit,
          state: 'queued',
          where,
          required: check.required,
          startedAt: null,
          finishedAt: null,
          code: null,
          summary: null,
          by: ctx.by,
        })
      }
      const stops = shell.stops === true
      const stopped = onAbort(ctx.signal)
      try {
        const done = new Map<string, CheckLog>()
        const queue = [...checks]
        while (queue.length > 0) {
          const batch: Check[] = []
          while (queue.length > 0 && batch.length < parallel) {
            const next = queue[0]
            if (!next) break
            // A check that needs the machine to itself goes alone here too:
            // the box is somebody's machine for as long as it runs.
            if (next.alone && batch.length > 0) break
            queue.shift()
            const failedNeed = (next.needs ?? []).find(
              (need) => done.has(need) && done.get(need)?.state !== 'passed',
            )
            if (failedNeed) {
              const at = new Date(now()).toISOString()
              const run: CheckLog = {
                id: id(next, ctx.commit),
                check: next.id,
                commit: ctx.commit,
                state: 'skipped',
                where,
                required: next.required,
                startedAt: at,
                finishedAt: at,
                code: null,
                summary: `${failedNeed} did not pass, so this was not run`,
                by: ctx.by,
                tail: '',
              }
              ctx.onRun(run)
              done.set(next.id, run)
              continue
            }
            batch.push(next)
            if (next.alone) break
          }
          if (batch.length === 0) continue
          const asked = Promise.all(
            batch.map((check) =>
              one(check, shell, ctx, { now, where, tailKept, id: id(check, ctx.commit), stops }),
            ),
          )
          // A shell that stops its lines is waited for: each check answers once
          // it has been ended in the box. One that cannot leaves what it asked
          // for going on there, and a box that then cannot be asked is a
          // rejection nobody awaits, which is reported (`watchProcess`).
          const ran = stops ? await asked : await Promise.race([asked, stopped.promise])
          if (ran === 'aborted') throw new RunnerError('unsupported', NOT_STOPPED)
          for (const run of ran) done.set(run.check, run)
        }
        return [...done.values()]
      } finally {
        stopped.done()
      }
    },
  }
}

/** One check, asked of the box and waited for. */
async function one(
  check: Check,
  shell: Shell,
  ctx: RunContext,
  opts: {
    now: () => number
    where: { kind: 'here'; runner: string; host: string }
    tailKept: number
    id: string
    /** The shell stops a line when the run is stopped (`Shell.stops`). */
    stops: boolean
  },
): Promise<CheckLog> {
  const base = {
    id: opts.id,
    check: check.id,
    commit: ctx.commit,
    where: opts.where,
    required: check.required,
    startedAt: new Date(opts.now()).toISOString(),
    by: ctx.by,
  }
  // Stopped before its turn came: nothing is asked of the box.
  if (opts.stops && ctx.signal.aborted) {
    const run: CheckLog = {
      ...base,
      state: 'cancelled',
      finishedAt: base.startedAt,
      code: null,
      summary: NOT_STARTED,
      tail: '',
    }
    ctx.onRun(run)
    return run
  }
  ctx.onRun({ ...base, state: 'running', finishedAt: null, code: null, summary: null })
  // Only what says which check this is: the machine slot a run holds here
  // (`RunContext.env`) is a path on this machine, which means nothing in a box.
  const ran = await shell.run(check.run, {
    ...(check.cwd ? { cwd: check.cwd } : {}),
    ms: Math.max(1, Math.round(check.minutes * 60_000)),
    env: { TADE_CHECK: check.id },
    ...(opts.stops ? { signal: ctx.signal } : {}),
  })
  // Ended because the run was stopped, never on its own account: its exit is
  // the kill's, so it is neither red nor green.
  const cancelled = opts.stops && ctx.signal.aborted
  const output =
    ran.cut > 0
      ? `[${ran.cut} characters it printed before this were not brought back from its box]\n${ran.output}`
      : ran.output
  if (output !== '') ctx.onOutput(check.id, output)
  const kept = keepTail(opts.tailKept)
  kept.add(output)
  const text = kept.text()
  const state: CheckState = cancelled
    ? 'cancelled'
    : ran.timedOut
      ? 'timed out'
      : ran.code === 0
        ? 'passed'
        : check.related && ran.code === STANDS_ASIDE
          ? 'skipped'
          : 'failed'
  const failing = kept.failing()
  const run: CheckLog = {
    ...base,
    state,
    finishedAt: new Date(opts.now()).toISOString(),
    code: ran.timedOut || cancelled ? null : ran.code,
    summary:
      state === 'cancelled'
        ? STOPPED
        : state === 'passed'
          ? null
          : state === 'skipped'
            ? asideSaid(text)
            : summaryOf(text),
    tail: text,
    ...namedFailing(failing),
  }
  ctx.onRun(run)
  return run
}

/** The files a run named as failing, written down only where it named any. */
function namedFailing(failing: Failing): { failing?: Failing } {
  return failing.files.length > 0 || failing.more > 0 ? { failing } : {}
}

/** A check whose run was stopped while it ran in the box, and was ended there. */
const STOPPED = 'the run was stopped, and this was ended in its box before it finished'

/** A check whose run was stopped before it was asked of the box. */
const NOT_STARTED = 'the run was stopped before this was started'

/** Why a run in a box is refused when it is aborted (`cancel: false`). */
const NOT_STOPPED =
  'a check running in a box cannot be stopped from here: it runs on there until it ends or reaches its own limit'

/**
 * A promise that settles, as `aborted`, the moment the run is aborted: what a
 * box was asked to run cannot be stopped from here, so the run is then refused
 * as unsupported — saying it was cancelled while it still runs there would be
 * the record lying. A value rather than a rejection, so a run never aborted
 * leaves no rejection for anybody to catch.
 */
function onAbort(signal: AbortSignal): { promise: Promise<'aborted'>; done(): void } {
  let settle: (value: 'aborted') => void = () => {}
  const promise = new Promise<'aborted'>((resolve) => {
    settle = resolve
  })
  const aborted = () => settle('aborted')
  signal.addEventListener('abort', aborted, { once: true })
  if (signal.aborted) aborted()
  return { promise, done: () => signal.removeEventListener('abort', aborted) }
}
