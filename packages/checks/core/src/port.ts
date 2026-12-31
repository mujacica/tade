import type { Chosen } from './choice.ts'

// The Runner port: what runs a project's own checks here, on this machine,
// before anybody else has to look at them.
//
// A check is a named unit of verification a project defines — `format`,
// `types`, `tests` — and it is the same noun whether it ran here or on a
// forge: one shape, or the window draws two things that mean one. What ran is
// a `CheckRun`, always against a named commit, because a run that does not say
// which commit it checked says nothing about this one.
//
// Vocabulary rule (R2): "workflow", "job", "step", "pipeline" and "action" are
// GitHub's, GitLab's and Buildkite's words and appear only inside an
// implementation. On screen a person still reads their own, by declaration:
// every runner carries `words`.

/** A project, as this port needs it: where its checks run. */
export interface ProjectRef {
  name: string
  /** Absolute: the worktree the checks run in, which is a task's in `worktree` mode. */
  root: string
  /**
   * The one command Tade's own config has always had, for a project whose CI
   * cannot be read. Deliberately a config key and not a file in the project:
   * a file Tade writes into somebody's repository so it can read it back is
   * the duplication all of this removes.
   */
  test?: string | undefined
  /**
   * What somebody said about running each check here, over what the reading
   * says — `checks.run_here`, from that same config and for that same reason.
   * Absent is the reading's own answer, which is what nearly every project
   * has; `choice.ts` is where the two meet.
   */
  chosen?: Chosen | undefined
}

/**
 * A named unit of verification a project already runs.
 *
 * The id is the step's own name, because that is the name a person typed, the
 * name CI shows on its row, and the name somebody types at `checks_run`. A
 * rename does not orphan its history: `ran` on a run says which command it
 * was, and `followRenames` reads a run back onto the check that runs it — the
 * same reasoning as a run surviving the commit after it.
 */
export interface Check {
  /** `format`, `types`, `tests`. Lowercase, dashes; unique in a project. */
  id: string
  /** What it checks, as a person says it: "Formatting and lint". */
  title: string
  /** The command line, run through a shell, in the worktree. Exactly what CI runs. */
  run: string
  /**
   * It needs the machine to itself: nothing else of ours runs beside it.
   * Tade's own suite is the reason this exists — the tests spawn real git and
   * PTY processes with short timeouts, and anything CPU-heavy beside them
   * starves them into what looks exactly like a regression and is not one.
   */
  alone: boolean
  /** Stopped and called `timed out` after this long. */
  minutes: number
  /** Merging waits on it. A check that is not required is run and reported, never held on. */
  required: boolean
  /** Only when one of these paths changed since the base; always, when empty. */
  when?: readonly string[]
  /** Checks that must have passed first. A cycle is a config error, caught before anything runs. */
  needs?: readonly string[]
  /** Why it cannot be run here, when it cannot. Planned, reported, never ticked. */
  skip?: string
  /** Where it was read: a workflow's job and step, or the hook's path. For the row that says so. */
  from?: string
  /**
   * The folder it runs in, relative to the project's root, when that is not
   * the root itself: a step's `working-directory`. Never outside the root, and
   * never one the reading could not find here — that is a `skip` instead.
   */
  cwd?: string
  /**
   * It runs only the tests a change touches (`related.ts`): an agent's quick
   * look before it commits, never a part of the full run and never required,
   * so no rollup can read one passing as the suite passing.
   */
  related?: boolean
  /**
   * What CI does before it in the same place and leaves for it — a toolchain
   * put on the path, a variable set for every later command, a folder kept
   * between runs — run first, in order, by a runner that can (`before.ts`).
   * Absent where nothing before it leaves anything it could need, which is
   * nearly every check. One the runner cannot do here keeps its `skip`, and is
   * said in the check's log rather than run.
   */
  prepare?: readonly Preparation[]
}

/**
 * One thing done before a check so that it finds what CI's earlier commands
 * left: a command whose exports later commands see, or a folder kept between
 * runs under a key (`keep`). Read out of the project's own CI, never written.
 */
export interface Preparation {
  /** Unique in a reading, so two checks of one run share one doing of it. */
  key: string
  /** What it is called where it was read, for the log. */
  name: string
  /** Its id where it was read, which later conditions and keys ask about. */
  id?: string
  /** A command line, run through `shell`. */
  run?: string
  /** `bash` or `sh`; the runner's default where absent. */
  shell?: string
  /** The folder it runs in, relative to the project's root. */
  cwd?: string
  /** Literal variables it is handed. */
  env?: Readonly<Record<string, string>>
  /** A folder kept between runs: restored where its key was kept, kept once what it guards has run. */
  keep?: { paths: string; key: string }
  /** A condition left to be answered when it runs, as it was written. */
  only?: string
  /** The event a run here stands for, for a condition that asks. */
  event?: string
  /** Its limit. */
  minutes: number
  /** Why it is not done here: said in the log, never run. */
  skip?: string
}

export type CheckState =
  'queued' | 'running' | 'passed' | 'failed' | 'skipped' | 'cancelled' | 'timed out'

export const CHECK_STATES: readonly CheckState[] = [
  'queued',
  'running',
  'passed',
  'failed',
  'skipped',
  'cancelled',
  'timed out',
]

/** Whether nothing more will happen to a run in this state. */
export function settled(state: CheckState): boolean {
  return state !== 'queued' && state !== 'running'
}

/**
 * The summary of a run the machine slept through and that did not pass.
 *
 * A suite's own timeouts count a closed lid as time, so what it says after a
 * sleep is about the sleep, not the code: such a run is `cancelled` with this
 * as its reason — `unknown` to the rollup, red to nobody, and no batch's
 * answer (`sleptThrough`), so the batch runs again once the machine is awake.
 */
export const SLEPT = 'the machine slept'

/**
 * The summary of a run stopped as hung: it printed nothing and used next to no
 * CPU for `ms`, so it was given up short of its limit and what it held — the
 * checkout, the batch tree, the machine — went to whoever waited next. It is
 * `timed out`, red like a run stopped at its limit, and says why in its place.
 */
export function hungFor(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  const how =
    minutes >= 1 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.round(ms / 1000)}s`
  return `printed nothing and used almost no CPU for ${how}, so it was stopped as hung`
}

/** Whether a run is one the machine slept through, and so says nothing about the code. */
export function sleptThrough(run: Pick<CheckRun, 'state' | 'summary'>): boolean {
  return run.state === 'cancelled' && run.summary === SLEPT
}

/**
 * The summary of a run that did not pass because the machine's disk was full.
 *
 * A full temp folder fails every test that makes a repository — 827 files at
 * 29aea87, put to an agent as a regression — and that is the machine's disk,
 * not the code. So a run that failed saying so (`NO_SPACE`), where a look at
 * the disk then found it full, is `cancelled` with this as its reason, like a
 * sleep (`SLEPT`): `unknown` to the rollup, red to nobody, and no batch's
 * answer (`ranOutOfDisk`). The look is what decides, never the words alone:
 * a test that fakes a full disk prints them too, and its regression is red.
 */
export const OUT_OF_DISK = 'the machine ran out of disk'

/** What a write that found the disk full says: strerror(ENOSPC), as git and Node both print it. */
export const NO_SPACE = /no space left on device/i

/** Whether a run is one the disk was full for, and so says nothing about the code. */
export function ranOutOfDisk(run: Pick<CheckRun, 'state' | 'summary'>): boolean {
  return run.state === 'cancelled' && run.summary === OUT_OF_DISK
}

/** Where a run happened. `here` is this machine; a forge names itself and its run. */
export type RunPlace =
  | { kind: 'here'; runner: string; host: string }
  | { kind: 'forge'; forge: string; job: string; url: string | null }

/** What was at a path: the blob git would store there, and the mode. Both null where nothing was. */
export interface CoveredPath {
  path: string
  oid: string | null
  /** `100644`, `100755`. Null where nothing was there. */
  mode: string | null
}

/**
 * What a run actually read, which is a tree and not a commit id.
 *
 * A run is recorded against the commit that was checked out, but what the
 * commands read is the worktree: that commit's tree, with whatever differed
 * from it on disk. Recording both is what lets a run still speak for the
 * commit made right after it — see `coverage.ts` for when it does.
 */
export interface Covered {
  /** The tree of the commit the run ran at. */
  tree: string
  /** Tracked paths whose bytes on disk differed from that tree, and what was there. Sorted. */
  dirty: readonly CoveredPath[]
  /** Untracked, unignored files that were also on disk, as far as they were read. Sorted. */
  untracked: readonly CoveredPath[]
}

/** One run of one check against one commit. The same shape wherever it ran. */
export interface CheckRun {
  /** Stable for the life of the run, so a row does not jump: `<commit>:<check>:<where>:<n>`. */
  id: string
  check: string
  /** The commit it ran against. A run that does not name this commit says nothing about it. */
  commit: string
  state: CheckState
  where: RunPlace
  /** Whether merging waits on it, as the project or the forge says. */
  required: boolean
  startedAt: string | null
  finishedAt: string | null
  /** Exit status, where there was one. */
  code: number | null
  /** One line for a person: "8 failed", "2 files need formatting". Never invented. */
  summary: string | null
  /** Who asked: an agent's task, the orchestrator, you, a rule, or the forge. */
  by: string | null
  /**
   * Whose change the tree held, where that is known separately from who asked.
   * Absent where ownership cannot be said, and on every older record.
   */
  task?: string
  /**
   * The command it ran, so retitling the step it came from does not orphan it:
   * `followRenames` reads a run whose id is gone back onto the check that runs
   * this command. Absent on a forge's run, and on every run recorded before
   * this was written down — and absent means the run cannot be followed, which
   * is honest and which only time cures.
   */
  ran?: string
  /**
   * The bytes it read, where anybody looked: what makes a run still true of a
   * commit that came after it. Absent on a forge's run, and on every run
   * recorded before this was written down — and absent means the run says
   * nothing about any commit but its own.
   */
  covered?: Covered | null
  /**
   * Every file it named as failing, read from all it printed rather than its
   * tail (`keepTail`), so a red suite's whole list can be read back. Absent on
   * a forge's run, on one that named none, and on every run recorded before
   * this was written down — absent is "not recorded", never "none failed".
   */
  failing?: Failing
  /**
   * The file everything it printed is kept in (`logs.ts`), by name. Absent on a
   * forge's run, on one that never ran, and on every run recorded before this
   * was kept; a name whose file is gone is a run whose tail is all there is.
   */
  log?: string
  /** Why its whole log is not kept, or why older ones could not be cleared away. */
  logTrouble?: string
  /** What of the record of runs could not be read when it was written down (`writeRun`). Absent where all could. */
  recordTrouble?: string
}

/** The files a run named as failing: at most `FAILING_KEPT`, and how many more it named. */
export interface Failing {
  files: readonly string[]
  more: number
}

/** A run with what it printed. Kept as a tail, scrubbed; never the whole log. */
export interface CheckLog extends CheckRun {
  tail: string
}

/** What a runner can do here, declared. Never inferred from its id. */
export interface RunnerCapabilities {
  /** Runs steps in the container the project's CI names, rather than on this machine. */
  containers: boolean
  /** Service containers — a database a check needs. */
  services: boolean
  /** Can run the same check across the OS or version matrix CI uses. */
  matrix: boolean
  /** Can supply secrets. Off means: a check that needs one is `skipped`, and says so. */
  secrets: boolean
  /** A run can be stopped; without it, an abort is refused rather than obeyed. */
  cancel: boolean
  /** How close to CI this is, for the sentence the window puts beside a green tick. */
  fidelity: 'the commands' | 'the container'
}

export type RunnerTrouble =
  /** The runner needs something that is not here: Docker, `act`. */
  | 'unavailable'
  /** No such check in this project. */
  | 'unknown'
  /** Something is already running here, and this one needs the machine. */
  | 'busy'
  /** A capability is false and it was called anyway. */
  | 'unsupported'
  /** The plan cannot run: a cycle, a check with no command. */
  | 'refused'

/** How running checks fails. Kinds, not strings, because callers act differently on each. */
export class RunnerError extends Error {
  readonly trouble: RunnerTrouble
  /** What the tool itself said, unchanged, for the human. */
  readonly said?: string

  constructor(trouble: RunnerTrouble, message: string, said?: string) {
    super(message)
    this.name = 'RunnerError'
    this.trouble = trouble
    if (said !== undefined) this.said = said
  }
}

/** What a run is asked for with: the commit it is about, who asked, and how to watch it. */
export interface RunContext {
  commit: string
  by: string
  signal: AbortSignal
  /** Called on every state change, terminal one included. */
  onRun(run: CheckRun): void
  /** Output as it arrives, so a run can be watched while it runs. */
  onOutput(check: string, chunk: string): void
  /**
   * What the commands are told on top of the machine's own environment: the
   * machine slot this run holds (`SLOT_ENV`), so a suite that takes one for
   * itself sees it already has one rather than queueing behind its own run. A
   * runner whose commands do not run here has nothing to hand it to.
   */
  env?: Readonly<Record<string, string>>
}

export interface Runner {
  /** Registered under this: `local`, `act`, `scripted`. */
  readonly id: string
  readonly capabilities: RunnerCapabilities
  readonly words: { one: string; many: string }
  /**
   * Whether it can run here, and if not, what to do about it — "install Docker
   * and start it". Null when it can. Never throws, never touches the network.
   */
  ready(project: ProjectRef): Promise<string | null>
  /**
   * What would run for this commit, in order, and what each waits on. Pure
   * apart from reading the project's files: no processes, no network. This is
   * what the window draws before anything has run.
   */
  plan(project: ProjectRef, at: { commit: string; changed: readonly string[] }): Promise<Check[]>
  /**
   * Run them, reporting every state change as it happens — a run nobody can
   * watch while it runs is a progress bar that only appears when it is over.
   * Honours the signal: cancelling kills the process group, because everything
   * Tade starts is detached and a group signal is the only thing that reaches
   * a `pnpm` child.
   */
  run(project: ProjectRef, checks: readonly Check[], ctx: RunContext): Promise<readonly CheckLog[]>
}

/**
 * A way to run a command line somewhere that is not this machine — a task's
 * box, through the node that holds it — for a runner whose commands run
 * there. Nothing of this machine reaches it: no environment but what a line is
 * handed, and no file it can read back here.
 */
export interface Shell {
  /** Where its lines run, as a run's record names it. */
  readonly host: string
  /** The folder its lines run in, as a path there: what a check's `cwd` is under. */
  readonly root: string
  /**
   * Whether it honours a line's `signal` — aborted, the line and everything it
   * started there are ended, and `run` answers once they are. Unsaid is no.
   */
  readonly stops?: boolean
  run(
    line: string,
    options: {
      cwd?: string
      ms: number
      env?: Readonly<Record<string, string>>
      signal?: AbortSignal
    },
  ): Promise<ShellRan>
}

/** How a line run by a `Shell` ended, and the end of what it printed. */
export interface ShellRan {
  /** Its exit code; null where it was killed, or ran out of time. */
  code: number | null
  timedOut: boolean
  output: string
  /** How many characters were left off the front of `output` to bring it back. */
  cut: number
}

/** What a runner is made with: how many at once, and how much of a log to keep. */
export interface RunnerOptions {
  /** How many checks may run at once here. A check marked `alone` still runs by itself. */
  parallel?: number
  /** Characters of output kept per run. */
  tail?: number
  /** The machine's home, so a tail says `~` rather than where you live. */
  home?: string
  /** This machine's name, for `where`. */
  host?: string
  /**
   * How much the commands should give way to whatever a person is looking at,
   * where this runner can make them: 0 is "not at all", and higher is further
   * down. A runner with no way of lowering what it starts ignores it, like
   * every other option here it cannot keep.
   *
   * Asked for in a number rather than a mode because how far is a fact about
   * one machine, and a check suite is the work that benefits most and suffers
   * most: it is minutes long, so a few percent is nothing, and it has a
   * timeout, so enough of them turns a slow green run into a `timed out` one.
   */
  giveWay?: number
  /**
   * What the commands run under, for a runner whose commands run here: this
   * machine's own environment unless said.
   */
  env?: Readonly<Record<string, string>>
  /** Where the commands run, for a runner whose commands do not run here (`box`). */
  shell?: Shell
  /**
   * What readies the tree before its checks, for a runner whose tree nothing
   * else prepares (`box`: a fresh clone, with no `node_modules`) — the
   * project's setup as a worktree's is read (`@tade/core`'s `prepare.ts`).
   */
  setup?: { command: string; ms: number }
  /**
   * Where what a check's preparations keep between runs goes (`before.ts`):
   * the folders kept under a key and the runner's temp folder. Tade's home,
   * never the project; a temp folder of its own where unsaid.
   */
  keep?: string
  now?: () => number
}
