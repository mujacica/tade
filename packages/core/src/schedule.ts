import { z } from 'zod'
import { HERE } from './chat.ts'
import { DONE_RULES } from './model.ts'
import { TaskSize } from './task-size.ts'

// Work on a clock.
//
// A schedule is a rule for when, and what to do each time: start an agent, ask
// the orchestrator something, or run a watch that decides whether there is work
// at all. Schedules are told to Tade, not derived, so they are kept like notes
// (`schedules.jsonl`); when one last ran is what the journal says, so what is
// due is a query of the rule, the journal and the clock.
//
// Tade has no daemon: a schedule fires while a window is open. What came due
// while none was is caught up once, or skipped, as the schedule says.
//
// Pure: rules and moments in, moments out. Times of day are in the schedule's
// time zone, the machine's unless it names one.

/** When a schedule runs. Exactly one of `at`, `every` or `cron` says it. */
export const When = z
  .object({
    /** Once, at this moment: an ISO time. */
    at: z.string().optional(),
    /**
     * Every so often — `30m`, `2h`, `1d` — counted from when it was made; or a
     * calendar unit — `day`, `weekday`, `week`, `month` — at `times`, on `on`.
     */
    every: z.string().optional(),
    /** For a calendar unit: times of day, `HH:MM`. */
    times: z.array(z.string()).optional(),
    /** For `week`: days, `mon` … `sun`. For `month`: days of the month, 1–31. */
    on: z.array(z.union([z.string(), z.number()])).optional(),
    /** Anything else: minute hour day-of-month month day-of-week. */
    cron: z.string().optional(),
    /** Stop after this many runs. */
    count: z.number().int().positive().optional(),
    /** Stop after this moment: an ISO time. */
    until: z.string().optional(),
    /** An IANA time zone, like `Europe/Sarajevo`. */
    tz: z.string().optional(),
  })
  .strict()
export type When = z.infer<typeof When>

/**
 * How many new things one look of a watch acts on, unless somebody says.
 *
 * Two, because the thing being bounded is usually *agents started*: a watch
 * that finds nine new Sentry issues must not put nine agents in nine lanes on
 * the strength of one look. A look that only tells is not bounded at all:
 * everything new is told in one message (`ExtensionWatch.most`).
 */
export const DEFAULT_MOST = 2

/**
 * Who decides whether the work a schedule makes starts.
 *
 * `orchestrator`, which is what a schedule says by saying nothing: the work is
 * made parked, with everything its agent would be told, and the orchestrator is
 * told what it is and what is already working on anything like it — and starts
 * it, puts it after that, tells the agent already on it, or leaves it
 * (`proposals.ts`). `itself` is the old way, started as soon as there is room,
 * for a schedule somebody wants to run unwatched. Only where there is work to
 * start: an `ask`, or a watch whose findings are only told, has nothing to
 * decide, and `Schedules.set` refuses it there rather than keeping a word
 * nothing reads.
 */
export const DECIDES = ['orchestrator', 'itself'] as const
export type Decides = (typeof DECIDES)[number]

/** What a schedule does each time it runs. */
export const ScheduleDoes = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('agent'),
    /** What its agent is told. */
    prompt: z.string(),
    done: z.enum(DONE_RULES).optional(),
    model: z.object({ provider: z.string().optional(), id: z.string() }).optional(),
    thinking: z.string().optional(),
    /** The size each run's task takes; none leaves routing to the project and role. */
    size: TaskSize.optional(),
    /** Who decides whether each run's agent starts; the orchestrator unless said. */
    decides: z.enum(DECIDES).optional(),
  }),
  z.object({
    kind: z.literal('ask'),
    /** What the orchestrator is asked. */
    prompt: z.string(),
  }),
  z.object({
    kind: z.literal('watch'),
    /** `<extension>.<watch>`, like `sentry.new-errors`. */
    watch: z.string(),
    /** What the watch was turned on with. */
    input: z.record(z.string(), z.unknown()).default({}),
    /**
     * What each thing it finds becomes: an agent on it, or a question for the
     * orchestrator. Not called `then`, which makes any object look like a promise.
     */
    found: z.enum(['agent', 'ask']).default('agent'),
    /**
     * At most this many agents started from one look; the rest wait for its
     * next look. Not read where it tells (`found: 'ask'`): a look that tells,
     * tells everything new, in one message.
     */
    most: z.number().int().positive().default(DEFAULT_MOST),
    /**
     * At most this many findings in a rolling hour, past which it pauses until
     * the person resumes it; `WATCH_CAP` (12) unless said (`watch-cap.ts`).
     */
    cap: z.number().int().positive().optional(),
    /** The size work started from a finding takes; none leaves routing to the project and role. */
    size: TaskSize.optional(),
    /** Who decides whether work on what it finds starts, where it finds work; the orchestrator unless said. */
    decides: z.enum(DECIDES).optional(),
    /**
     * The person said "tell me on my phone": what it finds is pushed and rung,
     * within the push budget and quiet hours. Unsaid, a finding that only tells
     * raises its thread's count and nothing else (`noticeLoud`, THREADS.md §3.8).
     */
    loud: z.boolean().optional(),
  }),
])
export type ScheduleDoes = z.infer<typeof ScheduleDoes>

/**
 * Who decides whether this schedule's work starts, or null where it makes none.
 *
 * The one reader of `decides`, so a schedule written before it existed — which
 * says nothing — and one that says `orchestrator` are the same schedule.
 */
export function decidesOf(does: ScheduleDoes): Decides | null {
  if (does.kind === 'ask' || (does.kind === 'watch' && does.found === 'ask')) return null
  return does.decides ?? 'orchestrator'
}

/**
 * Where a schedule's runs and findings land in the threads (THREADS.md §3.7).
 * Omitted, as before it existed: a run that asks lands in its project's
 * default thread, an agent's run in its task's thread, and a finding in its
 * own thread in the project's section. `place` homes them in a section
 * (`project:<name>`) or a channel (`channel:<id>`); `thread` is `new` for a
 * thread of its own each run, or a thread's key to post every run into that
 * one. A place with no thread is one thread for the schedule there, every run
 * in it (`runLanding`, `threads.ts`).
 */
export const SchedulePosts = z
  .object({
    place: z
      .string()
      .regex(
        /^(?:project:\S+|channel:[a-z0-9][a-z0-9-]{0,47})$/,
        'a place is project:<name> or channel:<id>',
      )
      .optional(),
    thread: z
      .string()
      .regex(
        /^(?:new|(?:task|effort|finding|review|run|asked|topic|general):\S.*)$/,
        "a thread is new, or a thread's key like topic:k7f2",
      )
      .optional(),
  })
  .strict()
export type SchedulePosts = z.infer<typeof SchedulePosts>

export const Schedule = z
  .object({
    /** Its own name for good: what the journal and its tasks are named by. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    /** What it is called, which can change. */
    name: z.string().min(1),
    /** The project it works in, or `here` for one that is nobody's (`hereProblem`). */
    project: z.string().min(1),
    /** What was said to make it, verbatim. */
    said: z.string().default(''),
    when: When,
    does: ScheduleDoes,
    /** Where its runs and findings land in the threads; omitted, where they always did. */
    posts: SchedulePosts.optional(),
    /** What happens to runs that came due while Tade was closed. */
    missed: z.enum(['once', 'skip']).default('once'),
    /** Who made it, as `TaskOrigin` says it. */
    by: z.string().default('you'),
    created: z.string(),
    /**
     * Whose it is on a Tade Server (design §3): the user whose Tade runs it and
     * whose orchestrator its work is parked for. Absent is the server's owner,
     * and on local Tade, where there is one person, it is never written.
     */
    for: z
      .string()
      .regex(/^u_[a-z0-9]{1,32}$/)
      .optional(),
  })
  .superRefine((schedule, ctx) => {
    const problem = hereProblem(schedule)
    if (problem) ctx.addIssue({ code: 'custom', path: ['project'], message: problem })
  })
export type Schedule = z.infer<typeof Schedule>

/**
 * Why a schedule cannot be nobody's, or null where it can (THREADS-FLOW.md
 * §4.6). `project: 'here'` runs where thread agents run: an `ask` needs no
 * repository at all, and an `agent` run is a thread agent in the run's own
 * thread — no task, so no done rule and no size. A watch looks at a project,
 * so it needs one.
 */
export function hereProblem(schedule: {
  project: string
  does: ScheduleDoes
  posts?: SchedulePosts | undefined
}): string | null {
  if (schedule.project !== HERE) return null
  const does = schedule.does
  if (does.kind === 'watch')
    return `a watch looks at a project, so it cannot be ${HERE}: only an ask or an agent can`
  if (does.kind !== 'agent') return null
  if (does.done !== undefined || does.size !== undefined)
    return `an agent with no project (${HERE}) is a thread agent with no task, so it takes no done rule and no size`
  // A thread agent is its topic's, so each run is a topic of its own with its own agent.
  const thread = schedule.posts?.thread
  if (thread !== undefined && thread !== 'new')
    return `each run of an agent with no project (${HERE}) is a thread of its own with its own agent, so it cannot post every run into ${thread}`
  return null
}

const DAY = 86_400_000
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** The zone last asked for, and what `TZ` was then. */
let zone: { tz: string | undefined; name: string } | null = null

/**
 * The machine's own time zone. Asking costs 0.12 ms, and a frame asks once for
 * each schedule it draws: 13 ms of one on a hub. So it is kept until `TZ` says
 * another, which is the only change a running Node notices. A page keeps
 * nothing: a browser notices a machine that moved.
 */
export function localZone(): string {
  if (typeof process === 'undefined') return zoneNow()
  const tz = process.env.TZ
  if (zone === null || zone.tz !== tz) zone = { tz, name: zoneNow() }
  return zone.name
}

function zoneNow(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** A moment as a calendar and a clock in a time zone. */
export function wallClock(
  at: number,
  tz: string,
): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  let format = formats.get(tz)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
      hourCycle: 'h23',
    })
    formats.set(tz, format)
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]))
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: DAYS.indexOf(String(parts.weekday).slice(0, 3).toLowerCase() as (typeof DAYS)[number]),
  }
}

/**
 * The moment a calendar date and time of day happen in a time zone. A time
 * that a clock change skips happens at the moment it would have been.
 */
export function momentOf(
  tz: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute)
  let guess = wanted
  for (let i = 0; i < 3; i++) {
    const seen = wallClock(guess, tz)
    const diff = wanted - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute)
    if (diff === 0) return guess
    guess += diff
  }
  return guess
}

const INTERVAL = /^(\d+)\s*(m|min|minutes?|h|hours?|d|days?)$/

/** An interval's length, when `every` is one. */
export function intervalOf(every: string): number | null {
  const match = INTERVAL.exec(every.trim().toLowerCase())
  if (!match) return null
  const n = Number(match[1])
  const unit = match[2]?.[0]
  return n > 0 ? n * (unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : DAY) : null
}

/** `HH:MM`, as hours and minutes; null for anything else. */
function timeOf(text: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour < 24 && minute < 60 ? { hour, minute } : null
}

/** A cron field as the values it allows, within its range. */
function cronField(
  field: string,
  low: number,
  high: number,
  names: readonly string[] = [],
): Set<number> | null {
  const allowed = new Set<number>()
  for (const part of field.toLowerCase().split(',')) {
    const [range = '', stepText] = part.split('/')
    const step = stepText === undefined ? 1 : Number(stepText)
    if (!Number.isInteger(step) || step <= 0) return null
    const value = (text: string) => {
      const named = names.indexOf(text)
      return named >= 0 ? named : Number(text)
    }
    let from = low
    let to = high
    if (range !== '*') {
      const [a = '', b] = range.split('-')
      from = value(a)
      to = b === undefined ? (stepText === undefined ? from : high) : value(b)
    }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < low || to > high || from > to) {
      return null
    }
    for (let n = from; n <= to; n += step) allowed.add(n)
  }
  return allowed
}

interface Cron {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  anyDay: boolean
  anyWeekday: boolean
}

function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [minute = '', hour = '', dom = '', month = '', dow = ''] = fields
  const minutes = cronField(minute, 0, 59)
  const hours = cronField(hour, 0, 23)
  const days = cronField(dom, 1, 31)
  const months = cronField(month, 1, 12, ['', ...MONTH_NAMES.map((m) => m.toLowerCase())])
  const weekdays = cronField(dow, 0, 7, DAYS)
  if (!minutes || !hours || !days || !months || !weekdays) return null
  if (weekdays.has(7)) weekdays.add(0)
  return { minutes, hours, days, months, weekdays, anyDay: dom === '*', anyWeekday: dow === '*' }
}

/** Why a rule cannot be kept, or null when it can. */
export function whenProblem(when: When): string | null {
  const ways = [when.at, when.every, when.cron].filter((way) => way !== undefined)
  if (ways.length !== 1) return 'say when with exactly one of at, every or cron'
  if (when.tz) {
    try {
      wallClock(0, when.tz)
    } catch {
      return `${when.tz} is not a time zone`
    }
  }
  if (when.at !== undefined && Number.isNaN(Date.parse(when.at)))
    return `"${when.at}" is not a time`
  if (when.until !== undefined && Number.isNaN(Date.parse(when.until))) {
    return `"${when.until}" is not a time`
  }
  if (when.cron !== undefined && !parseCron(when.cron)) {
    return `"${when.cron}" is not a cron rule: minute hour day-of-month month day-of-week`
  }
  if (when.every !== undefined && intervalOf(when.every) === null) {
    const unit = when.every.trim().toLowerCase()
    if (!['day', 'weekday', 'week', 'month'].includes(unit)) {
      return `every "${when.every}" is neither a length like 30m, 2h, 1d nor day, weekday, week or month`
    }
    for (const time of when.times ?? []) {
      if (!timeOf(time)) return `"${time}" is not a time of day: HH:MM`
    }
    for (const day of when.on ?? []) {
      if (
        unit === 'week' &&
        !DAYS.includes(String(day).slice(0, 3).toLowerCase() as (typeof DAYS)[number])
      ) {
        return `"${day}" is not a day of the week`
      }
      if (unit === 'month' && !(Number(day) >= 1 && Number(day) <= 31)) {
        return `"${day}" is not a day of the month`
      }
    }
  }
  return null
}

/**
 * The moments a rule runs after `after`, up to `until` and at most `most` of
 * them, oldest first. `created` anchors intervals, and names the day and time
 * a calendar rule that does not say uses.
 */
export function runsOf(
  when: When,
  created: number,
  after: number,
  until: number,
  most: number,
): number[] {
  if (whenProblem(when)) return []
  const tz = when.tz ?? localZone()
  const stop = Math.min(until, when.until ? Date.parse(when.until) : Number.POSITIVE_INFINITY)
  const out: number[] = []
  const keep = (moment: number) => {
    if (moment > after && moment <= stop && out.length < most) out.push(moment)
  }
  if (when.at !== undefined) {
    keep(Date.parse(when.at))
    return out
  }
  const interval = when.every ? intervalOf(when.every) : null
  if (interval !== null) {
    // The first run is one interval after it was made: "every two hours" made
    // at noon starts no agent at noon.
    const first = Math.max(1, Math.floor((after - created) / interval) + 1)
    for (let n = first; out.length < most; n++) {
      const moment = created + n * interval
      if (moment > stop) break
      keep(moment)
    }
    return out
  }

  const cron = when.cron ? parseCron(when.cron) : null
  const unit = when.every?.trim().toLowerCase()
  const made = wallClock(created, tz)
  const times = (when.times ?? [])
    .flatMap((time) => timeOf(time) ?? [])
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute))
  const clock = times.length > 0 ? times : [{ hour: made.hour, minute: made.minute }]
  const weekdays = new Set(
    (when.on ?? [DAYS[made.weekday] ?? 'mon']).map((day) =>
      DAYS.indexOf(String(day).slice(0, 3).toLowerCase() as (typeof DAYS)[number]),
    ),
  )
  const monthDays = new Set((when.on ?? [made.day]).map(Number))
  const start = wallClock(Math.max(after, created - DAY), tz)
  // A calendar rule runs at most every day, so a little over a year of days
  // finds the next run of any rule that runs at all.
  for (let d = 0; d < 400 && out.length < most; d++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + d))
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth() + 1
    const day = date.getUTCDate()
    const weekday = date.getUTCDay()
    let moments: { hour: number; minute: number }[] = []
    if (cron) {
      const domOk = cron.days.has(day)
      const dowOk = cron.weekdays.has(weekday)
      // Cron's own rule: with both restricted, either one is enough.
      const dayOk =
        cron.anyDay && cron.anyWeekday
          ? true
          : cron.anyDay
            ? dowOk
            : cron.anyWeekday
              ? domOk
              : domOk || dowOk
      if (!cron.months.has(month) || !dayOk) continue
      for (const hour of [...cron.hours].sort((a, b) => a - b)) {
        for (const minute of [...cron.minutes].sort((a, b) => a - b)) moments.push({ hour, minute })
      }
    } else {
      const runsToday =
        unit === 'day' ||
        (unit === 'weekday' && weekday >= 1 && weekday <= 5) ||
        (unit === 'week' && weekdays.has(weekday)) ||
        (unit === 'month' && monthDays.has(day))
      if (!runsToday) continue
      moments = clock
    }
    for (const { hour, minute } of moments) {
      const moment = momentOf(tz, year, month, day, hour, minute)
      if (moment > stop) return out
      keep(moment)
    }
  }
  return out
}

/** How long after a run's moment it still counts as on time rather than missed. */
export const ON_TIME_MS = 5 * 60_000

export type Due =
  /** Run now, for the moment `due`; `missed` runs before it came and went unseen. */
  | { run: true; due: number; missed: number }
  /** Runs came due while Tade was closed, and the schedule says to skip them. */
  | { run: false; due: number; missed: number }

/**
 * Whether a schedule is due now: the latest moment it should have run since it
 * last did, and how many before that went by. On time, it runs. Missed while
 * Tade was closed, it runs once or is skipped, as it says — never once for
 * each run it missed.
 */
export function dueNow(
  schedule: { when: When; missed: 'once' | 'skip'; created: string },
  last: number | null,
  ran: number,
  now: number,
): Due | null {
  if (schedule.when.count !== undefined && ran >= schedule.when.count) return null
  const created = Date.parse(schedule.created)
  // A rule every minute left for a week is ten thousand runs: only the count
  // matters, and past a thousand, the count is "many".
  const passed = runsOf(schedule.when, created, last ?? created - 1, now, 1_000)
  const latest = passed.at(-1)
  if (latest === undefined) return null
  const missed = passed.length - 1
  if (now - latest <= ON_TIME_MS) return { run: true, due: latest, missed }
  return schedule.missed === 'once'
    ? { run: true, due: latest, missed: passed.length }
    : { run: false, due: latest, missed: passed.length }
}

/**
 * A watch as the window knows it, for deciding what is on without anybody
 * turning it on. Not the port's own type: this file is pure, and what it needs
 * of a watch is its name, how often it looks, what it is for, whether it
 * stands, and whether it can look at all.
 */
export interface WatchOffered {
  /** `<extension>.<watch>`. */
  id: string
  title: string
  every: string
  offers: 'ask' | 'agent'
  standing: boolean
  /**
   * What it looks for and what it does about it, in the watch's own sentence.
   * Optional because deciding what is on needs none of it — only the first
   * minute, which has to say what it is offering somebody.
   */
  means?: string
  /**
   * How many of one look's findings the schedule starts on, where the watch
   * says the default of two is wrong for it. Null leaves it at the default.
   */
  most?: number | null
  /** Why its extension cannot look now — no key, turned off, broken — or null. */
  problem: string | null
  /** The input keys it cannot be turned on without; empty for most. `watchesToOffer` says why. */
  needs?: readonly string[]
}

/**
 * A schedule's id, for good, from the name it was first given: made again
 * under that name, it is the same schedule changed.
 *
 * Cut to forty characters, because an id is read in the queue, typed at
 * `tade_queue_change` and used to name tasks — which is exactly why the id a
 * watch keeps (`standingId`, below) is *not* cut: that one is the only handle
 * on "has this project ever had this watch", and two long project names cut to
 * the same forty characters would be one schedule that one of them could never
 * be given.
 */
export function scheduleIdOf(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'schedule'
  )
}

/**
 * The id a watch's schedule keeps for good, in one project.
 *
 * Never shortened, unlike an id made from a name somebody typed: this one is
 * the only handle on "has this project ever had this watch", and two long
 * project names cut to the same forty characters would be one schedule that
 * one of them could never be given.
 *
 * Standing watches are what it was written for and are not the only user:
 * setting up writes the watches somebody ticked under it too, so that one
 * turned on in the first minute and one that turned itself on are the same
 * schedule with the same memory of what it has already found.
 */
export function standingId(watch: string, project: string): string {
  const slug = (said: string) =>
    said
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  return `${slug(watch)}-${slug(project)}`.replace(/^-+|-+$/g, '') || 'watch'
}

/**
 * The schedule that turning one watch on in one project is.
 *
 * One rule, because three things turn a watch on — the window's standing pass,
 * the button on the Extensions page and the first minute — and three answers
 * to "what does turning this on actually write" would drift. The window's own
 * `set` is the fourth and is the general path: it takes a rule, a `found` and
 * a `most` from whoever asked, and falls back to exactly these.
 */
export function watchSchedule(
  watch: WatchOffered,
  where: { id: string; name: string; project: string; by: string; said?: string },
  now: number,
): Schedule {
  return {
    id: where.id,
    name: where.name,
    project: where.project,
    said: where.said ?? '',
    when: { every: watch.every },
    does: {
      kind: 'watch',
      watch: watch.id,
      input: {},
      found: watch.offers,
      // The watch's own number where it has one, and two where it has not.
      // It is a starting point and not a rule: this writes an ordinary
      // schedule, and from here on `most` is the schedule's.
      most: watch.most ?? DEFAULT_MOST,
    },
    missed: 'once',
    by: where.by,
    created: new Date(now).toISOString(),
  }
}

/**
 * The watch schedules whose extension wrote them, nobody has changed since,
 * and whose watch now says a different interval: each rewritten to it.
 *
 * A schedule a watch's extension wrote (`by: extension:<name>`, which any
 * change through `Schedules.set` overwrites with whoever made it) is that
 * watch's default and nobody's decision, so when the default moves it follows.
 * It went in when the standing watches that looked every five or ten minutes
 * became woken by the journal with an hourly sweep (prune D8): every project
 * already had them written at the old interval, and they would have kept it
 * for ever. Only a plain `every` is followed; a count, a time or a cron is
 * somebody's. Pure: schedules and offers in, the ones to write again out, with
 * when each was made kept so its runs count from where they did.
 */
export function defaultsMoved(
  schedules: readonly Schedule[],
  watches: readonly Pick<WatchOffered, 'id' | 'every'>[],
): Schedule[] {
  const every = new Map(watches.map((one) => [one.id, one.every]))
  const moved: Schedule[] = []
  for (const one of schedules) {
    if (one.does.kind !== 'watch') continue
    const now = every.get(one.does.watch)
    const when = one.when
    if (now === undefined || when.every === undefined || when.every === now) continue
    if (Object.keys(when).some((key) => key !== 'every')) continue
    if (one.by !== `extension:${one.does.watch.split('.')[0] ?? ''}`) continue
    moved.push({ ...Schedule.parse(one), when: { every: now } })
  }
  return moved
}

/**
 * The standing watches a project has not been given yet: what to write, once.
 *
 * Three things have to be true, and each is a refusal rather than a judgement.
 * The watch says it stands. Its extension can look right now — with no key
 * there is no schedule at all, which is what makes "nothing runs and nothing
 * else changes" exact rather than a promise about what a failing look costs.
 * And nothing has ever been written under its id: a person who paused, changed
 * or removed one has decided, and a default that argues back is worse than no
 * default. `schedules.jsonl` is append-only, so a removal is a fact that
 * outlives the schedule, which is the whole reason `already` can be answered
 * at all.
 *
 * Pure: offers, projects and what has been written in, schedules out. Nothing
 * here starts a look, and a schedule it returns is an ordinary one from the
 * moment it is written.
 */
export function standingSchedules(
  watches: readonly WatchOffered[],
  projects: readonly string[],
  already: (id: string) => boolean,
  now: number,
): Schedule[] {
  const made: Schedule[] = []
  for (const project of projects) {
    for (const watch of watches) {
      if (!watch.standing || watch.problem !== null) continue
      const id = standingId(watch.id, project)
      if (already(id)) continue
      made.push(
        watchSchedule(
          watch,
          { id, name: watch.title, project, by: `extension:${watch.id.split('.')[0] ?? ''}` },
          now,
        ),
      )
    }
  }
  return made
}

/**
 * Why a watch has nothing to watch, or null when its project is open.
 *
 * Closing a project pauses its schedules and opening it again resumes them
 * (`PAUSED_BY_CLOSING`) — never removes them, since closing one is not
 * forgetting its work. A watch outlives the project it names all the same (one
 * closed before closing paused anything, or put back on by hand), and a look at
 * one is a look at nothing.
 *
 * That is not a failed look. "Could not look" is for trouble somebody can act
 * on, and `there is no project called zahlenzauber (there is tade, tade-web)`
 * is a red line about a decision somebody made on purpose — every ten minutes,
 * forever, with nothing to do about it. Nothing is wrong: there is nothing to
 * watch, so the window does not look at all — nothing is fired, written or
 * said — and these words are only for somebody who asked for that one look
 * (`app/src/wire/watch-where.ts`).
 *
 * One sentence for closed, removed and never-opened, because they are one
 * situation: this project is not one Tade is working in. Which of the three it
 * was is the journal's to answer, and guessing between them here would be
 * words that sound exact and are not.
 */
export function nothingToWatch(project: string, open: readonly string[]): string | null {
  return open.includes(project) ? null : `${project} is not open, so there is nothing to watch`
}

/**
 * Why a schedule that starts an agent or asks the orchestrator started
 * nothing, or null when its project is open: the same plain fact a watch's
 * `nothingToWatch` is, for the same reason. It used to reach the person as
 * `could not run: unknown project "etenderi": add it to config.yaml or pass a
 * root` — a red line telling them to undo the close they had just made.
 */
export function nothingStarted(project: string, open: readonly string[]): string | null {
  // Nobody's project is never closed: it runs where thread agents run.
  return project === HERE || open.includes(project)
    ? null
    : `${project} is not open, so nothing was started`
}

/**
 * Who paused a schedule when its project was closed: the `by` on the pause, and
 * what opening the project again looks for, so it resumes only what closing
 * paused and never one somebody paused themselves.
 */
export const PAUSED_BY_CLOSING = 'closing its project'

/** Whether a schedule has nothing left to run: a one-off that ran, a count reached, an end passed. */
export function scheduleEnded(
  schedule: { when: When; created: string },
  last: number | null,
  ran: number,
  now: number,
): boolean {
  if (schedule.when.count !== undefined && ran >= schedule.when.count) return true
  const created = Date.parse(schedule.created)
  return (
    runsOf(schedule.when, created, Math.max(last ?? created - 1, now), Number.POSITIVE_INFINITY, 1)
      .length === 0
  )
}

/** A number of the month as people say it: 1st, 2nd, 23rd. */
function nth(n: number): string {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${n % 10 > 3 ? 'th' : suffix}`
}

function listed(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/** When a schedule runs, in words: `every weekday at 09:00`. */
export function describeWhen(
  when: When,
  clock: (at: number) => string = defaultClock(when),
): string {
  const tail = [
    when.count !== undefined ? `${when.count} time${when.count === 1 ? '' : 's'}` : '',
    when.until !== undefined ? `until ${clock(Date.parse(when.until))}` : '',
  ].filter(Boolean)
  const said = (text: string) => (tail.length > 0 ? `${text}, ${tail.join(', ')}` : text)
  if (when.at !== undefined) return `once, ${clock(Date.parse(when.at))}`
  if (when.cron !== undefined) return said(`on cron ${when.cron}`)
  const every = (when.every ?? '').trim().toLowerCase()
  const interval = intervalOf(every)
  if (interval !== null) {
    const units: [number, string][] = [
      [DAY, 'day'],
      [3_600_000, 'hour'],
      [60_000, 'minute'],
    ]
    const [size, unit] = units.find(([length]) => interval % length === 0) ?? [60_000, 'minute']
    const n = interval / size
    return said(n === 1 ? `every ${unit}` : `every ${n} ${unit}s`)
  }
  const at = when.times && when.times.length > 0 ? ` at ${listed(when.times)}` : ''
  if (every === 'day') return said(`every day${at}`)
  if (every === 'weekday') return said(`every weekday${at}`)
  if (every === 'week') {
    const days = (when.on ?? []).map(
      (day) =>
        DAY_NAMES[DAYS.indexOf(String(day).slice(0, 3).toLowerCase() as (typeof DAYS)[number])] ??
        String(day),
    )
    return said(`every ${days.length > 0 ? listed(days) : 'week'}${at}`)
  }
  if (every === 'month') {
    const days = (when.on ?? []).map((day) => nth(Number(day)))
    return said(`${days.length > 0 ? `on the ${listed(days)} of ` : ''}every month${at}`)
  }
  return said(`every ${every}`)
}

/** Moments said in a schedule's own time zone: `Tue 15 Sep 09:00`. */
export function defaultClock(when: { tz?: string | undefined }): (at: number) => string {
  const tz = when.tz ?? localZone()
  return (at) => {
    const wall = wallClock(at, tz)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${DAY_NAMES[wall.weekday]?.slice(0, 3) ?? ''} ${wall.day} ${MONTH_NAMES[wall.month - 1] ?? ''} ${pad(wall.hour)}:${pad(wall.minute)}`
  }
}
