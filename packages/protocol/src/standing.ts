import { z } from 'zod'

// Where a project's work stands past its tasks, as a server's Tade says it
// (design §8.4): its queued work, its schedules and its checks, each with the
// revision a verb on it echoes as `was` — `queuedRev` for a retell, `clockRev`
// to pause or turn a schedule back on, `timerRev` to run, rename or remove one,
// `checksRev` to run its checks. Asked by `look`, answered by `looked`, so a
// device draws them and acts on what it drew.
//
// **Not a stream**: none of it is a journal line — a queued piece's words are
// its task file's, a schedule is kept by the schedules, a check's rollup is
// read from its runs — so a device asks for it again whenever its project's
// lines move, and an act on a screen that moved on since is refused by its
// `was` all the same. **Bounded to a frame** (`fitStanding`): a list that does
// not fit is cut and says how many it left out, never dropped in silence.

/** A project's name, as config names one. */
export const ProjectName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/)

/** A revision a verb echoes as `was`: opaque, and only ever compared. */
const Rev = z.string().min(1).max(64)

/** The most of what queued work is told that one look carries. */
export const TOLD_MOST = 2_000

/**
 * The most of what a schedule's agent is told, or its orchestrator asked, that
 * one look carries: enough for a row to say what it is for, and its card to
 * read the start of it. The schedule itself is read on its own machine.
 */
export const SCHEDULE_TOLD_MOST = 500

/** The longest reason a queued piece's state carries. */
export const BECAUSE_MOST = 300

/**
 * How a queued piece stands there now, by that Tade's own queue rule: held
 * with why, waiting on what has not finished yet, waiting for its time (`at`),
 * paused, or ready for room. Its `after` is what it was given to wait on; this
 * is what of it still holds — a wait that finished is not in `on`, and a hold
 * says the reason that machine has now.
 */
export const QueuedState = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('held'),
    on: z.string().max(300).nullable(),
    because: z.string().max(BECAUSE_MOST),
  }),
  z.strictObject({ kind: z.literal('waiting'), on: z.array(z.string().max(300)).max(16) }),
  z.strictObject({ kind: z.literal('scheduled') }),
  z.strictObject({ kind: z.literal('paused'), all: z.boolean() }),
  z.strictObject({ kind: z.literal('ready') }),
])
export type QueuedState = z.infer<typeof QueuedState>

/** One piece of queued work: what its agent will be told, what it waits for, and its revision. */
export const QueuedNow = z.strictObject({
  task: z.string().min(3).max(300),
  /** What its agent is told when it starts, cut to `TOLD_MOST`. */
  told: z.string().max(TOLD_MOST),
  /** How many characters of it were not sent. */
  cut: z.int().nonnegative(),
  /** What it waits for, each with why. */
  after: z.array(z.strictObject({ task: z.string().max(300), why: z.string().max(300) })).max(16),
  /** Set aside there: it does not start until somebody picks it back up. */
  parked: z.boolean(),
  /**
   * Not before this moment, as an ISO date, where it was given one. Absent
   * where it was not, and from a server older than it, which is not said.
   */
  at: z.string().max(40).optional(),
  /**
   * How it stands there now (`QueuedState`). Absent from a server older than
   * it, which is not said: a device then draws what `after` and `at` say.
   */
  state: QueuedState.optional(),
  /** What a retell must still find true (`queuedRev`). */
  rev: Rev,
})
export type QueuedNow = z.infer<typeof QueuedNow>

/** One schedule or watch: what it does, when, and the two revisions its verbs echo. */
export const ScheduleNow = z.strictObject({
  id: z.string().min(1).max(120),
  name: z.string().max(120),
  kind: z.enum(['agent', 'ask', 'watch']),
  /** When it runs, in its own words. */
  when: z.string().max(200),
  paused: z.boolean(),
  /** Its next run, as an ISO date; null where it has none. */
  next: z.string().max(40).nullable(),
  /** What pausing it or turning it back on must still find true (`clockRev`). */
  clock: Rev,
  /** What running, renaming or removing it must still find true (`timerRev`). */
  timer: Rev,
  /**
   * What its agent is told, or its orchestrator asked, each time it runs, cut
   * to `SCHEDULE_TOLD_MOST`. Absent from a server older than it, which is not
   * said — never told nothing.
   */
  prompt: z.string().max(SCHEDULE_TOLD_MOST).optional(),
  /**
   * For a watch: whether what it finds is pushed and rung (`true`) or only
   * counted in its thread (`false`) — what a `timer` of `loud` or `quiet`
   * turns. Absent for a schedule that is not a watch, and from a server older
   * than it, which is not said.
   */
  loud: z.boolean().optional(),
  /**
   * The thread its last run or finding posted in, by its key (`run:…`,
   * `finding:…`, or the thread it posts into): what its Open goes to. Only to
   * a device whose hello says `sides`, absent where it has posted nowhere yet
   * and from a server older than it, which is not said.
   */
  thread: z.string().min(3).max(300).optional(),
})
export type ScheduleNow = z.infer<typeof ScheduleNow>

/** One check of a project's own checkout, as it last ran. */
export const CheckNow = z.strictObject({
  id: z.string().min(1).max(120),
  required: z.boolean(),
  /** Its newest run's state, or what it is doing now: `pass`, `fail`, `running`, `not run`… */
  state: z.string().min(1).max(20),
  /** When that run ended, as an ISO date; null where none has. */
  at: z.string().max(40).nullable(),
})
export type CheckNow = z.infer<typeof CheckNow>

/** A project's own checkout's checks: what the required ones add up to, each one, and the revision. */
export const ChecksNow = z.strictObject({
  /** What the required ones add up to. `unknown` is never green. */
  state: z.enum(['pass', 'fail', 'unknown']),
  running: z.boolean(),
  checks: z.array(CheckNow).max(32),
  /** What running them must still find true (`checksRev`). */
  rev: Rev,
})
export type ChecksNow = z.infer<typeof ChecksNow>

/** First-start choices are extra to the standing; they never displace a queued row. */
export const START_SIZE_TASKS_MOST = 64
export const START_MODEL_MOST = 200
const Size = z.enum(['small', 'medium', 'large'])
const TaskStartSizes = z.strictObject({
  task: z.string().min(3).max(300),
  current: Size,
  choices: z
    .array(z.strictObject({ size: Size, model: z.string().max(START_MODEL_MOST) }))
    .length(3)
    .refine((choices) => new Set(choices.map((one) => one.size)).size === 3),
})
export type TaskStartSizes = z.infer<typeof TaskStartSizes>

/** Everything a look says of one project. */
export const ProjectStanding = z.strictObject({
  project: ProjectName,
  queued: z.array(QueuedNow).max(64),
  /** Queued pieces it holds and did not send. */
  queuedMore: z.int().nonnegative(),
  schedules: z.array(ScheduleNow).max(64),
  schedulesMore: z.int().nonnegative(),
  /** Null where they could not be read now, with why. */
  checks: ChecksNow.nullable(),
  checksSaid: z.string().max(300).nullable(),
  /** Only for tasks that have never started, and clients whose hello says `startSizes`. */
  startSizes: z.array(TaskStartSizes).max(START_SIZE_TASKS_MOST).optional(),
  /**
   * Its whole queue: whether it is paused, and what `queues` must still find true to pause or resume
   * it (`queueRev`). Only to a device whose hello says `queuePresses`; absent elsewhere, not "running".
   */
  queue: z.strictObject({ paused: z.boolean(), rev: Rev }).optional(),
  /**
   * What `schedule` must still find true to make a new automation in it (`schedulesRev`). Only to a
   * device whose hello says `queuePresses`.
   */
  schedulesRev: Rev.optional(),
})
export type ProjectStanding = z.infer<typeof ProjectStanding>

/**
 * A standing cut to fit `most` bytes as JSON: the longest words first, then
 * the last rows of the longer list, each counted — never more than it says.
 */
export function fitStanding(standing: ProjectStanding, most: number): ProjectStanding {
  const { startSizes, ...base } = standing
  let out: ProjectStanding = {
    ...base,
    queued: standing.queued.slice(0, 64),
    queuedMore: standing.queuedMore + Math.max(0, standing.queued.length - 64),
    schedules: standing.schedules.slice(0, 64),
    schedulesMore: standing.schedulesMore + Math.max(0, standing.schedules.length - 64),
    checks: standing.checks && { ...standing.checks, checks: standing.checks.checks.slice(0, 32) },
  }
  const size = (one: ProjectStanding) => new TextEncoder().encode(JSON.stringify(one)).length
  // What queued work is told, cut to a tenth, and what a schedule runs, to a
  // fifth, before any row goes.
  if (size(out) > most) {
    out = {
      ...out,
      queued: out.queued.map((one) => {
        if (one.told.length <= TOLD_MOST / 10) return one
        const told = one.told.slice(0, TOLD_MOST / 10)
        return { ...one, told, cut: one.cut + one.told.length - told.length }
      }),
      schedules: out.schedules.map((one) =>
        one.prompt === undefined || one.prompt.length <= SCHEDULE_TOLD_MOST / 5
          ? one
          : { ...one, prompt: one.prompt.slice(0, SCHEDULE_TOLD_MOST / 5) },
      ),
    }
  }
  while (size(out) > most && (out.queued.length > 0 || out.schedules.length > 0)) {
    out =
      out.queued.length >= out.schedules.length
        ? { ...out, queued: out.queued.slice(0, -1), queuedMore: out.queuedMore + 1 }
        : { ...out, schedules: out.schedules.slice(0, -1), schedulesMore: out.schedulesMore + 1 }
  }
  if (!startSizes?.length) return out
  const choices: TaskStartSizes[] = []
  const encoder = new TextEncoder()
  let bytes = size({ ...out, startSizes: [] })
  for (const one of startSizes.slice(0, START_SIZE_TASKS_MOST)) {
    bytes += encoder.encode(JSON.stringify(one)).length + (choices.length ? 1 : 0)
    if (bytes > most) break
    choices.push(one)
  }
  return choices.length === 0 ? out : { ...out, startSizes: choices }
}
