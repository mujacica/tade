import { z } from 'zod'
import { ProjectName } from './standing.ts'

// What waits on the person and how each project's queue stands, as a server's
// own Tade says it (`glance` → `glanced`): the Desk's "For you" and a
// project's queue, read off the away view's own projection of that Tade
// (`Away.own`), so every word and every answer about a state is the one the
// window and the web Desk draw — `deriveState`'s reason, `markOf`'s mark, the
// queue's own state — and the page derives none of it.
//
// **Asked, not streamed**, like `look` (`standing.ts`): none of it is a
// journal line, so a device asks again whenever a task's line moves, and an
// act on a row that moved since is refused by its `rev` all the same.
// **Bounded to a frame** (`fitGlance`): the rows are sent most-wanted first,
// and a list that does not fit is cut from its end and says how many it left
// out, never dropped in silence.

/** A revision a verb echoes as `was`: opaque, and only ever compared. */
const Rev = z.string().min(1).max(64)

/** An ISO date, as the projection writes one. */
const When = z.string().max(40)

/** The most of an approval's command, or of what an agent asks, one glance carries. */
export const GLANCE_WORDS = 2_000

/** `@tade/core`'s `AGENT_MARKS`, which this package cannot import: held equal by the CLI's test. */
export const GLANCE_MARKS = [
  'working',
  'idle',
  'needs-you',
  'failed',
  'done',
  'stopped',
  'parked',
] as const

/** One project: its counts, its limit, and whether its whole queue is paused, by whom and when. */
export const GlanceProject = z.strictObject({
  name: ProjectName,
  /** Whether it is on the list of that Tade; a closed one has no tasks here. */
  open: z.boolean(),
  tasks: z.int().nonnegative(),
  wantsYou: z.int().nonnegative(),
  working: z.int().nonnegative(),
  queued: z.int().nonnegative(),
  /** How many agents it runs at once; null where it sets no limit. */
  limit: z.int().positive().nullable(),
  /** Null where its whole queue goes on; else who paused it and when. */
  paused: z.strictObject({ by: z.string().max(120), at: When, everywhere: z.boolean() }).nullable(),
  /**
   * The revision a verb about the whole project echoes as `was` (`@tade/web`'s
   * `projectRev`) — what the desk's Close sends. Absent from a server older
   * than it, which then offers no close.
   */
  rev: Rev.optional(),
})
export type GlanceProject = z.infer<typeof GlanceProject>

/** How long a model's or a level's name may be on a glance: the away view's own row's. */
export const GLANCE_NAME_MOST = 80

/**
 * What an agent runs on and how much it has used, as the window says it over
 * and under its lane (`@tade/web`'s `TaskRow.vitals`, read from the same
 * place): its model and thinking level, how full its context is, and the
 * tokens of its whole life. Each null is *not said*, never nought.
 */
export const GlanceVitals = z.strictObject({
  model: z.string().max(GLANCE_NAME_MOST).nullable(),
  thinking: z.string().max(GLANCE_NAME_MOST).nullable(),
  context: z.strictObject({
    tokens: z.int().nonnegative().nullable(),
    percent: z.number().min(0).max(100).nullable(),
  }),
  tokens: z
    .strictObject({ input: z.int().nonnegative(), output: z.int().nonnegative() })
    .nullable(),
})
export type GlanceVitals = z.infer<typeof GlanceVitals>

/** One unfinished task: what the projection says of it, and the revision an act on it echoes. */
export const GlanceTask = z.strictObject({
  task: z.string().min(3).max(300),
  project: ProjectName,
  title: z.string().max(300).nullable(),
  mark: z.enum(GLANCE_MARKS),
  /** `deriveState`'s own clause, never reworded. */
  reason: z.string().max(600),
  /** The window's *needs you*. */
  wantsYou: z.boolean(),
  question: z.boolean(),
  stalled: z.boolean(),
  /** Set aside by somebody: the told fact. */
  parked: z.boolean(),
  /** What its required checks add up to. `unknown` is never green. */
  checks: z.enum(['pass', 'fail', 'unknown']),
  /** A command waiting on the person's yes: the tool's name and the command as the away view cleans it. */
  approval: z
    .strictObject({
      id: z.string().min(1).max(200),
      tool: z.string().max(120),
      since: When,
      command: z.string().max(GLANCE_WORDS).nullable(),
      /** How many of its characters were not sent. */
      notShown: z.int().nonnegative(),
    })
    .nullable(),
  /**
   * Nothing, read: what an older server's Tade said its agent had up in its
   * lane to be answered by its options. No harness puts anything up so, so it
   * is taken and ignored, and a Tade says null for a desk that still expects it.
   */
  asked: z.unknown().optional(),
  /** When it last moved, where that is known. */
  movedAt: When.nullable(),
  rev: Rev,
  /**
   * What its agent runs on and has used. Sent only to a device whose hello
   * says `vitals` — an older one reads the field as malformed — and absent
   * from any other, and from a row the frame had no room for: absent is *not
   * said*, never none.
   */
  vitals: GlanceVitals.optional(),
})
export type GlanceTask = z.infer<typeof GlanceTask>

/** A wait on another machine, as the queue says it (`@tade/web`'s `ThereOutSchema`). */
const ThereNow = z.strictObject({
  on: z.string().max(300),
  machine: z.string().max(120),
  task: z.string().max(300),
  heardAt: When.nullable(),
  silentDays: z.int().nonnegative().nullable(),
  why: z.string().max(300).nullable(),
})

/**
 * Why queued work has not started: `@tade/web`'s `QueueStateOutSchema`, which
 * the Desk's `glyphs.js` (`queueSaid`) words exactly as the window does.
 */
export const QueueStateNow = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('waiting'),
    on: z.array(z.string().max(300)).max(16),
    approval: z.array(z.string().max(300)).max(16).optional(),
    there: z.array(ThereNow).max(16).optional(),
  }),
  z.strictObject({
    kind: z.literal('held'),
    on: z.string().max(300).nullable(),
    because: z.string().max(600),
    changed: z.int().nonnegative().nullable(),
    by: z.array(z.string().max(300)).max(16),
  }),
  z.strictObject({ kind: z.literal('scheduled'), at: When }),
  z.strictObject({ kind: z.literal('paused'), all: z.boolean(), parked: z.boolean() }),
  z.strictObject({ kind: z.literal('ready') }),
  z.strictObject({
    kind: z.literal('there'),
    machine: z.string().max(120),
    heardAt: When.nullable(),
    silentDays: z.int().nonnegative().nullable(),
    parked: z.boolean(),
    why: z.string().max(300),
  }),
])
export type QueueStateNow = z.infer<typeof QueueStateNow>

/** One piece of queued work, in its project's order, with why it waits. */
export const GlanceQueued = z.strictObject({
  task: z.string().min(3).max(300),
  project: ProjectName,
  state: QueueStateNow,
  /** A written preference among the ready, and only ever a preference. */
  order: z.int().nullable(),
  /** Where it stands in its project's queue, first to last. */
  place: z.int().nonnegative().nullable(),
  waitsOn: z
    .array(z.strictObject({ task: z.string().max(300), why: z.string().max(300).nullable() }))
    .max(16),
})
export type GlanceQueued = z.infer<typeof GlanceQueued>

/** The most open questions one glance carries. */
export const GLANCE_ASKED_MOST = 100

/**
 * A question put with `tade_ask` that waits on the person there — its
 * orchestrator's own, or an agent's it passed on — as that Tade's Inbox fold
 * has it (`waitingItems`), cleaned there. Answered from another machine by
 * the away view's `question` verb, carried there with `place`, so the words
 * are recorded there as the person's (`device <id>`). Gone from the next
 * glance once answered, withdrawn or moot there.
 */
export const GlanceAsked = z.strictObject({
  /** `question_asked`'s id there: what the `question` verb names. */
  id: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_.:-]+$/),
  question: z.string().max(GLANCE_WORDS),
  options: z.array(z.string().max(300)).max(20),
  recommended: z.int().nonnegative().nullable(),
  /** The project it is about, or empty for one about nobody's task. */
  project: z.string().max(200),
  /** The task it is on there, or null. */
  task: z.string().max(300).nullable(),
  /** When it began waiting, where that is known. */
  since: When.nullable(),
})
export type GlanceAsked = z.infer<typeof GlanceAsked>

/** The most documents waiting on the person one glance carries. */
export const GLANCE_DOCUMENTS_MOST = 100

/** The most of what an agent asked about its document one glance carries: the `documents` read has it all. */
export const GLANCE_DOCUMENT_WORDS = 300

/**
 * A document an agent wrote that waits on the person, by the Inbox's own rule
 * (`waitingDocuments`), as that Tade's Desk lists it, cleaned there. Read with
 * the `document piece` read, and decided by the away view's `decide` verb with
 * `rev` as its `was`. Gone from the next glance once decided there.
 */
export const GlanceDocument = z.strictObject({
  task: z.string().min(3).max(300),
  project: ProjectName,
  /** What it is called inside its task's documents folder: what a read and `decide` name. */
  name: z.string().min(1).max(300),
  /** Its `# title` as its agent handed it over; null where none was read. */
  title: z.string().max(300).nullable(),
  /** What its agent asked the person to decide, cut to `GLANCE_DOCUMENT_WORDS`; null where nothing. */
  asked: z.string().max(GLANCE_DOCUMENT_WORDS).nullable(),
  /** Its size, in bytes; null where nothing could look. */
  bytes: z.int().nonnegative().nullable(),
  /** When it was handed over. */
  at: When,
  rev: Rev,
})
export type GlanceDocument = z.infer<typeof GlanceDocument>

/** Everything a glance says: every project, every unfinished task and every queued piece. */
export const Glance = z.strictObject({
  projects: z.array(GlanceProject).max(200),
  projectsMore: z.int().nonnegative(),
  tasks: z.array(GlanceTask).max(500),
  tasksMore: z.int().nonnegative(),
  queue: z.array(GlanceQueued).max(500),
  queueMore: z.int().nonnegative(),
  /**
   * The questions waiting on the person there, oldest first. Sent only to a
   * device whose hello says `asks` — an older one reads the field as malformed
   * — and absent from any other, which is not "none".
   */
  asked: z.array(GlanceAsked).max(GLANCE_ASKED_MOST).optional(),
  askedMore: z.int().nonnegative().optional(),
  /**
   * The documents waiting on the person there, newest first. Sent only to a
   * device whose hello says `documents` — an older one reads the field as
   * malformed — and absent from any other, which is not "none".
   */
  documents: z.array(GlanceDocument).max(GLANCE_DOCUMENTS_MOST).optional(),
  documentsMore: z.int().nonnegative().optional(),
})
export type Glance = z.infer<typeof Glance>

/**
 * A glance as a device whose hello did not say `asks`, `documents` or
 * `vitals` reads one: without what it would read as malformed. Plain, so a
 * page may use it without zod.
 */
export function glanceFor(
  glance: Glance,
  reads: { asks: boolean; documents: boolean; vitals: boolean },
): Glance {
  const { asked, askedMore, documents, documentsMore, tasks, ...rest } = glance
  return {
    ...rest,
    tasks: reads.vitals ? tasks : tasks.map(({ vitals: _vitals, ...one }) => one),
    ...(reads.asks && asked !== undefined ? { asked, askedMore: askedMore ?? 0 } : {}),
    ...(reads.documents && documents !== undefined
      ? { documents, documentsMore: documentsMore ?? 0 }
      : {}),
  }
}

/**
 * A glance cut to fit `most` bytes as JSON, and to the schema's caps: the
 * longest commands first, then the last rows of the longer list, each counted —
 * never more than it says. Rows are expected most-wanted first, so what goes
 * is what matters least.
 */
export function fitGlance(glance: Glance, most: number): Glance {
  const cap = <T>(rows: readonly T[], at: number): { kept: T[]; more: number } => ({
    kept: rows.slice(0, at),
    more: Math.max(0, rows.length - at),
  })
  const projects = cap(glance.projects, 200)
  const tasks = cap(glance.tasks, 500)
  const queue = cap(glance.queue, 500)
  const asked = glance.asked === undefined ? null : cap(glance.asked, GLANCE_ASKED_MOST)
  const documents =
    glance.documents === undefined ? null : cap(glance.documents, GLANCE_DOCUMENTS_MOST)
  let out: Glance = {
    projects: projects.kept,
    projectsMore: glance.projectsMore + projects.more,
    tasks: tasks.kept,
    tasksMore: glance.tasksMore + tasks.more,
    queue: queue.kept,
    queueMore: glance.queueMore + queue.more,
    ...(asked === null
      ? {}
      : { asked: asked.kept, askedMore: (glance.askedMore ?? 0) + asked.more }),
    ...(documents === null
      ? {}
      : {
          documents: documents.kept,
          documentsMore: (glance.documentsMore ?? 0) + documents.more,
        }),
  }
  const size = (one: Glance) => new TextEncoder().encode(JSON.stringify(one)).length
  // A command, cut to a tenth and counted, before any row goes.
  if (size(out) > most) {
    const short = GLANCE_WORDS / 10
    out = {
      ...out,
      tasks: out.tasks.map((one) => ({
        ...one,
        approval:
          one.approval?.command && one.approval.command.length > short
            ? {
                ...one.approval,
                command: one.approval.command.slice(0, short),
                notShown: one.approval.notShown + one.approval.command.length - short,
              }
            : one.approval,
      })),
    }
  }
  // What an agent runs on, off the last half of the rows still carrying it, before anything
  // waiting goes: the rows wanted most keep theirs longest, and absent is *not said*.
  for (;;) {
    const carrying = out.tasks.flatMap((one, at) => (one.vitals === undefined ? [] : [at]))
    if (carrying.length === 0 || size(out) <= most) break
    const off = new Set(carrying.slice(Math.floor(carrying.length / 2)))
    out = {
      ...out,
      tasks: out.tasks.map((one, at) => {
        if (!off.has(at)) return one
        const { vitals: _vitals, ...rest } = one
        return rest
      }),
    }
  }
  // A document's row before a question's: the oldest go first, and the list says how many.
  while (size(out) > most && out.documents !== undefined && out.documents.length > 0) {
    out = {
      ...out,
      documents: out.documents.slice(0, -1),
      documentsMore: (out.documentsMore ?? 0) + 1,
    }
  }
  // A question's words before its row: the newest questions go last.
  while (size(out) > most && out.asked !== undefined && out.asked.length > 0) {
    out = { ...out, asked: out.asked.slice(0, -1), askedMore: (out.askedMore ?? 0) + 1 }
  }
  while (size(out) > most && (out.tasks.length > 0 || out.queue.length > 0)) {
    out =
      out.tasks.length >= out.queue.length
        ? { ...out, tasks: out.tasks.slice(0, -1), tasksMore: out.tasksMore + 1 }
        : { ...out, queue: out.queue.slice(0, -1), queueMore: out.queueMore + 1 }
  }
  return out
}
