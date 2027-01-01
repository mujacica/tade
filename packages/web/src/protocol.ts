import { AGENT_MARKS, DONE_RULES, ReviewState, TaskSize, TaskState } from '@tade/core'
import { z } from 'zod'
import { AGENT_LANES, HOWS } from './acting.ts'
import { API_KEYS_MOST, ApiKeyRowSchema } from './api-keys.ts'
import { DeskOutSchema } from './desk.ts'
import {
  BACKGROUND_ENDED_MOST,
  BACKGROUND_MOST,
  BackgroundEndedSchema,
  BackgroundJobSchema,
  FOOT_MOST,
  FootItemSchema,
} from './foot.ts'
import { InboxOutSchema } from './inbox-out.ts'
import { ModelTokensSchema } from './model-tokens.ts'
import { PLACE_KINDS } from './places.ts'
import {
  type IntakeRow,
  IntakeRowSchema,
  type RunRow,
  RunRowSchema,
  type SourceRow,
  SourceRowSchema,
} from './protocol-factory.ts'
import { type Said, SaidSchema } from './said.ts'
import { type SpendOut, SpendOutSchema } from './spend-out.ts'
import { TalkListedSchema } from './talks.ts'

// What goes on the wire, declared as an allow-list. Nothing is inherited.
//
// Every object here is a `z.strictObject`, which is the third leg of the
// leakage guarantee and the only one that scales: a regex over a fixture is a
// sample, a hand-written input type (`input.ts`) is the discipline, and a
// strict parse is what turns a field somebody spread in by accident into a
// failure instead of a passenger.
//
// **Versioned, and the version is on every frame.** A snapshot and a delta each
// carry `v`. A client that is served a version it does not know has one correct
// move — say so and stop — and it cannot make that move if it has to guess from
// the shape. The number goes up when a field changes meaning or goes away;
// adding a field does not need it, because a client reads the fields it knows.
//
// **Zod is the schema and the test, not a per-request cost.** The server parses
// every *input*. It parses its own *output* in tests, where a 60 KiB snapshot
// validated twice a second is free and a field that should not be there is a
// failure somebody reads.

/** The wire version. On every snapshot and every delta. */
export const PROTOCOL_VERSION = 1

// Free text's own shape is `said.ts`, a leaf both schema files import: this
// one composes `protocol-factory.ts`, so a `Said` defined here and imported
// there is an import cycle that type-checks and then throws inside zod.
export { type Said, SaidSchema }

/**
 * How fresh this is, and whose server lifetime it belongs to.
 *
 * `machineUpSince` is `null` where it could not be read, which is `unknown` and
 * is not nought: a page drawing "up for 0s" because nothing answered is the one
 * lie that would make the whole panel worthless.
 */
export const FreshnessSchema = z.strictObject({
  /** The **server's** own time this is of, as an ISO string. */
  at: z.string(),
  /** Minted per server start. Never derived from the journal. */
  epoch: z.string(),
  /** The server's projection revision, not a journal sequence number. */
  rev: z.int().nonnegative(),
  openedAt: z.string(),
  machineUpSince: z.string().nullable(),
  /**
   * The moment every money figure in this projection is counted from.
   *
   * On the wire because **the page cannot know it and must not guess it**: the
   * window folds spend from its own midnight (`spendToday`), and a phone in
   * another timezone reading the word *today* would read its own. `null` where
   * nothing has been folded yet, which is `unknown` and is why the page says
   * nothing about a period rather than naming the epoch.
   */
  spendSince: z.string().nullable(),
  /** Status's own warnings, with anything path-shaped taken out. Metadata. */
  warnings: z.array(z.string()),
})
export type Freshness = z.infer<typeof FreshnessSchema>

/** The collections a projection has, each keyed by a stable id. */
export const COLLECTIONS = [
  'projects',
  'tasks',
  'queue',
  'findings',
  'notes',
  'plans',
  'chat',
  // The factory floor: what was handed to this machine, the doors it came
  // through and what a run of a workflow is doing. Their row schemas are
  // `protocol-factory.ts`'s, for the reason that file gives — this one is the
  // allow-list somebody reads, and more collections in the middle of it is a
  // reader who skims.
  'intake',
  'sources',
  'runs',
  // **Always empty, and still here.** The stored workflows went out whole to
  // every device and machine while no page and no other machine's window read
  // a row of them (the page's workflows screen went with 053ea9c4, and
  // `machine-there.ts` never read them), so nothing builds them any more. The
  // key stays because an older Tade refuses a snapshot that lacks any of its
  // collections (`readSnapshot`, in the machine links that are gone), and an empty list is
  // what it already reads as "none".
  'workflows',
] as const
export type Collection = (typeof COLLECTIONS)[number]

/**
 * How much of one collection is here.
 *
 * `total` is what there is and `omitted` is how many of them are not in
 * `rows`.
 */
export const PageInfoSchema = z.strictObject({
  total: z.int().nonnegative(),
  omitted: z.int().nonnegative(),
  next: z.string().nullable(),
  restarted: z.boolean(),
})
export type PageInfo = z.infer<typeof PageInfoSchema>

// The money's own shape is `spend-out.ts`, a leaf for `said.ts`'s reason.
export { type SpendOut, SpendOutSchema }

export const ChecksOutSchema = z.strictObject({
  state: z.enum(['pass', 'fail', 'unknown']),
  failed: z.array(z.string()),
  missing: z.array(z.string()),
  overridden: z.boolean(),
})
export type ChecksOut = z.infer<typeof ChecksOutSchema>

/** One finished run of one check, as its record says. */
export const CheckRunOutSchema = z.strictObject({
  /** When it finished, or when it started where that is all it wrote; null where it wrote neither. */
  at: z.string().nullable(),
  /** `fail` takes in `timed out`; `other` is skipped or cancelled, which says nothing either way. */
  state: z.enum(['pass', 'fail', 'other']),
  ms: z.int().nonnegative().nullable(),
})
export type CheckRunOut = z.infer<typeof CheckRunOutSchema>

/**
 * How one check has gone in one tree: every run, and how it has been
 * answering. **History, not a rollup** — a run is about the tree it read, so a
 * pass here is never this commit's pass; that is `ChecksOut`'s to say.
 */
export const CheckTrackOutSchema = z.strictObject({
  check: z.string(),
  required: z.boolean(),
  /** Every run the record keeps of it, oldest first. */
  runs: z.array(CheckRunOutSchema),
  /**
   * Who asked for its newest run: a task's id, `you`, the orchestrator — the
   * one somebody would go and tell. Null where the record does not say, or
   * where it names a task in a project this device may not read.
   */
  by: z.string().nullable(),
  /**
   * The newest answer that said anything, and since when it has said it: the
   * first of the runs in a row that answered the same, over every run that
   * says when. A skipped or cancelled run breaks no row. Null
   * where no run of it ever passed or failed.
   */
  streak: z
    .strictObject({
      state: z.enum(['pass', 'fail']),
      since: z.string(),
      runs: z.int().positive(),
      /** The row reaches the oldest run kept, so it began at `since` or earlier. */
      atLeast: z.boolean(),
    })
    .nullable(),
})
export type CheckTrackOut = z.infer<typeof CheckTrackOutSchema>

/** The most collisions one task carries, and the most files each names. */
export const CONFLICTS_MOST = 16
/** How much of what a finished agent said goes with its row; all of it is in its conversation. */
export const FINISH_SAID_MOST = 600
export const CONFLICT_FILES_MOST = 24

/** One collision the forecast says a task's work is in: with what, and over which files. */
export const ConflictOutSchema = z.strictObject({
  kind: z.enum(['branches', 'base', 'hunks']),
  with: z.string().max(300),
  files: z.array(z.string().max(300)).max(CONFLICT_FILES_MOST),
})
export type ConflictOut = z.infer<typeof ConflictOutSchema>

/** One tree's record of runs: the project's own checkout (`task: null`), or a task's worktree. */
export const CheckTreeOutSchema = z.strictObject({
  task: z.string().nullable(),
  checks: z.array(CheckTrackOutSchema),
})
export type CheckTreeOut = z.infer<typeof CheckTreeOutSchema>

export const TaskRowSchema = z.strictObject({
  /** `<project>/<task>`. The stable id. */
  id: z.string(),
  project: z.string(),
  /** The id's second half, so a phone need not split one. */
  name: z.string(),
  state: TaskState,
  /**
   * What the window draws beside this agent (`markOf`), and what the page
   * draws: done, working, idle, needs you, failed, stopped or parked. `state`
   * stays `deriveState`'s answer, and the page reads it for nothing it draws.
   */
  mark: z.enum(AGENT_MARKS),
  /**
   * `deriveState`'s own clause. The page does not reword it: a second wording
   * of it is a second state machine.
   */
  reason: z.string(),
  stalled: z.boolean(),
  /** Whether somebody set it aside: the told fact, never read off `state`. */
  parked: z.boolean(),
  /**
   * What an act about this task must still find true of it. Opaque.
   *
   * **The entity's own revision, and the reason `fresh.rev` is not enough.**
   * A projection revision moves when anything anywhere moves, so a check
   * against it alone either refuses acts that are perfectly current or passes
   * ones that are not. This changes only when something an act depends on
   * changes, and a device sends it back on every verb (`was`) so the window
   * can compare what the screen said against the file at the moment of the
   * write. Short and meaningless on purpose: it is a value to echo, not a
   * value to read.
   */
  rev: z.string(),
  /** The window's *needs you*: `mark` is `needs-you`. */
  wantsYou: z.boolean(),
  question: z.boolean(),
  /**
   * The tool's **name**, when it started waiting, and the command it asks to
   * run, paths shortened (`TaskIn.approval`), with how many of its characters
   * were not sent.
   */
  approval: z
    .strictObject({
      id: z.string(),
      tool: z.string(),
      since: z.string(),
      command: z
        .strictObject({ text: z.string(), notShown: z.number().int().nonnegative() })
        .nullable(),
    })
    .nullable(),
  /** Whether the journal already says it is finished. Not a state: a record. */
  finished: z.boolean(),
  /**
   * What may be asked of this task, and what may not with the reason.
   *
   * **Not permission** — the gate decides that at the act and re-asks every
   * layer. This is whether the thing is possible at all: a harness with no way
   * to take a message, an agent that is not running, work already finished. It
   * is two lists because a control the page turns off needs a sentence beside
   * it, and an absence is not one.
   */
  can: z.array(z.strictObject({ verb: z.string(), how: z.enum(HOWS) })),
  cannot: z.array(z.strictObject({ verb: z.string(), why: z.string() })),
  /**
   * Where its own agent's lane stands, in one word: `running`, `stopped` with
   * its spec kept so it can be opened again, or `none`. Never a lane id.
   */
  lane: z.enum(AGENT_LANES),
  createdAt: z.string(),
  /** A moment, never an elapsed figure: see `tick` in `delta.ts`. */
  movedAt: z.string().nullable(),
  /**
   * When its agent began the state it is in (`TaskIn.since`), or null where
   * nothing says. Optional because another machine's copy from an older Tade
   * has no such field: absent is *not said*, drawn as its last move instead.
   */
  since: z.string().nullable().optional(),
  /**
   * What its agent is doing now: the newest tool call the window saw, its
   * name and what it was about as `commandOut` lets it out, when, and whether
   * it worked (null while it runs). Null where the window saw none; optional
   * for `since`'s reason.
   */
  doing: z
    .strictObject({
      tool: z.string(),
      about: z.string(),
      at: z.string(),
      ok: z.boolean().nullable(),
      /** A call it is still writing, as what it is about to do. Absent once it runs. */
      next: z.string().max(200).optional(),
    })
    .nullable()
    .optional(),
  /** What was said when it finished (`TaskIn.finishSaid`); optional for `since`'s reason. */
  finishSaid: SaidSchema.nullable().optional(),
  title: SaidSchema.nullable(),
  intent: SaidSchema.nullable(),
  /** A branch name is not a path. Null where it has none. */
  branch: z.string().nullable(),
  ahead: z.int().nullable(),
  behind: z.int().nullable(),
  dirty: z.int().nonnegative().nullable(),
  workspace: z.enum(['checkout', 'worktree']),
  shared: z.boolean(),
  effort: z.string().nullable(),
  /** Its size and how a bump moved it (`AgentPane.sizeChange`); absent for nothing to say. */
  sizeChange: z.string().max(80).optional(),
  /**
   * What the conflict forecast says its work would collide with (`TaskIn.conflicts`): the TUI's
   * ⇄ after its name, and which agent and which files under it. Absent where nothing would.
   */
  conflicts: z.array(ConflictOutSchema).max(CONFLICTS_MOST).optional(),
  /** What it waited on before it started, and why (`TaskIn.waitsOn`); a queued one's are its queue row's. */
  waitsOn: z.array(z.strictObject({ task: z.string(), why: SaidSchema.nullable() })).optional(),
  /** What its row says while a gate holds it, longest first: the first that fits whole is drawn. */
  gate: z.array(z.string().max(80)).max(3).optional(),
  done: z.enum(DONE_RULES).nullable(),
  produces: z.strictObject({ name: z.string(), written: z.boolean() }).nullable(),
  harness: z.string().nullable(),
  model: z.string().nullable(),
  account: SaidSchema.nullable(),
  origin: z.strictObject({
    // `intake` is here and is not folded into `schedule`, which is the one
    // thing this row must not do: a ticket somebody else filed arriving as
    // "you" would read on the page as the owner having asked for it — and
    // `agent`, what another task's agent found and left, for the same reason.
    kind: z.enum(['you', 'orchestrator', 'extension', 'schedule', 'intake', 'agent']),
    name: z.string(),
  }),
  /** A COUNT. Never a pid, never a session id. */
  agents: z.int().nonnegative(),
  /** A COUNT. Never a lane id, never an attach line. */
  lanes: z.int().nonnegative(),
  /** The ports a dev server of its serves a page on; the page puts its own host in front. */
  servers: z.array(z.int().min(1).max(65_535)),
  spend: SpendOutSchema.nullable(),
  checks: ChecksOutSchema,
  review: z.strictObject({ state: ReviewState, url: z.string().nullable() }).nullable(),
  /**
   * What the window says over and under the agent's lane (`AgentVitalsIn`): its
   * model, thinking and context in the header, its sign-in on the rule, its
   * turn's time and its whole life's working time and tokens under the box.
   * Optional because another machine's copy from an older Tade has none:
   * absent is *not said*, and so is each null inside.
   */
  vitals: z
    .strictObject({
      model: z.string().nullable(),
      thinking: z.string().nullable(),
      context: z.strictObject({
        tokens: z.int().nonnegative().nullable(),
        percent: z.number().nullable(),
      }),
      account: z
        .strictObject({
          label: z.string(),
          left: z
            .strictObject({
              percent: z.number(),
              window: z.string(),
              atMost: z.boolean(),
              /** How long ago it was said, where that is worth saying. */
              ago: z.number().nonnegative().nullable(),
            })
            .nullable(),
        })
        .nullable(),
      /** `since` is a moment, so the row moves only when a turn begins or ends. */
      worked: z
        .strictObject({
          ms: z.number().nonnegative(),
          unknown: z.boolean(),
          since: z.string().nullable(),
        })
        .nullable(),
      tokens: z
        .strictObject({ input: z.int().nonnegative(), output: z.int().nonnegative() })
        .nullable(),
      /** The agent list row's whole-life spend and latest run; absent from an older Tade. */
      row: z
        .strictObject({
          spend: SpendOutSchema.nullable(),
          run: z
            .strictObject({
              since: z.string(),
              until: z.string().nullable(),
              stateSince: z.string().nullable(),
            })
            .nullable(),
        })
        .nullable()
        .optional(),
    })
    .optional(),
})
export type TaskRow = z.infer<typeof TaskRowSchema>

export const ProjectRowSchema = z.strictObject({
  /** The stable id. There is no `root` and there never will be. */
  name: z.string(),
  title: SaidSchema.nullable(),
  /**
   * Whether it is on Tade's list. A closed one is a row so it can be opened
   * again from here, with nothing but its name: no tasks, and no root.
   */
  open: z.boolean(),
  /** What an act about the whole project must still find true of it. Opaque, like a task's. */
  rev: z.string(),
  /** What may be asked of the whole project, and what may not with the reason: a task's rule. */
  can: z.array(z.strictObject({ verb: z.string(), how: z.enum(HOWS) })),
  cannot: z.array(z.strictObject({ verb: z.string(), why: z.string() })),
  counts: z.strictObject({
    tasks: z.int().nonnegative(),
    /** How many of them are in this snapshot. The budget, said out loud. */
    shown: z.int().nonnegative(),
    wantsYou: z.int().nonnegative(),
    working: z.int().nonnegative(),
    queued: z.int().nonnegative(),
  }),
  /**
   * What ran in this project's trees, per check: its checkout first, then each
   * worktree with runs of its own. Null where nothing has read the records yet
   * — or never will, for a closed project — which is not *nothing ran*.
   */
  checks: z.array(CheckTreeOutSchema).nullable(),
  /**
   * What the Desk's project screen draws past the tasks (`desk.ts`). Null for a
   * closed project, or where the window has not looked yet.
   */
  desk: DeskOutSchema.nullable().optional(),
  /**
   * Where its tab is in the window's own row, from 0: the order the person put
   * the tabs in (`tade_project_reorder`), else the config's. Absent from an
   * older Tade, and for a project the window has no tab for.
   */
  order: z.int().nonnegative().optional(),
})
export type ProjectRow = z.infer<typeof ProjectRowSchema>

/** Why queued work has not started. A count of changed files, never their names. */
export const QueueStateOutSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('waiting'),
    on: z.array(z.string()),
    /** Those of `on` that wait on the person to approve what they produced. */
    approval: z.array(z.string()).optional(),
  }),
  z.strictObject({
    kind: z.literal('held'),
    on: z.string().nullable(),
    /** `holdSaid`'s own sentence. Tade's words. */
    because: z.string(),
    changed: z.int().nonnegative().nullable(),
    by: z.array(z.string()),
  }),
  z.strictObject({ kind: z.literal('scheduled'), at: z.string() }),
  z.strictObject({ kind: z.literal('paused'), all: z.boolean(), parked: z.boolean() }),
  z.strictObject({ kind: z.literal('ready') }),
])
export type QueueStateOut = z.infer<typeof QueueStateOutSchema>

export const QueueRowSchema = z.strictObject({
  /** The task id: one task, one row, and the stable id for this collection. */
  task: z.string(),
  project: z.string(),
  state: QueueStateOutSchema,
  /** A written preference among the ready, and only ever a preference. */
  order: z.int().nullable(),
  /**
   * Where it stands in its project's queue, first to last, as the window looks
   * at it: what `place` moves it from. Absent for another machine's.
   */
  place: z.int().nonnegative().optional(),
  waitsOn: z.array(
    z.strictObject({
      task: z.string(),
      why: SaidSchema.nullable(),
      /** When that one finished; null while it has not. Absent from an older Tade, which is not said. */
      finishedAt: z.string().nullable().optional(),
    }),
  ),
  /** The labels a machine must carry to run it (`TaskFile.needs`). Absent where it needs none. */
  needs: z.array(z.string()).optional(),
  /** Not before this moment. Absent where it was given none. */
  notBefore: z.string().optional(),
  /** The size and model a start now would run on; a null size is the route's own. */
  runs: z.strictObject({ size: z.string().nullable(), model: z.string() }).optional(),
  /** Moves when what it is told or waits for changes (`queuedRev`): its words are read again. */
  rev: z.string().optional(),
})
export type QueueRow = z.infer<typeof QueueRowSchema>

export const FindingRowSchema = z.strictObject({
  key: z.string(),
  /** The question's own id, out of `questions.ts`. */
  question: z.string(),
  project: z.string(),
  tasks: z.array(z.string()),
  at: z.string(),
  probability: z.number(),
  /** Repository-relative, the way git names it. */
  file: z.string(),
  stillThere: z.boolean(),
  /** That the agent answered it, which is the question a phone has. */
  accounted: z.boolean(),
  /** Which way the agent answered it. Never its sentence, like the verdict. */
  account: z.strictObject({ did: z.enum(['fixed', 'not real']), at: z.string() }).nullable(),
  /** That somebody read it, and what they decided. Never their sentence. */
  verdict: z
    .strictObject({ was: z.enum(['confirmed', 'false positive']), at: z.string() })
    .nullable(),
})
export type FindingRow = z.infer<typeof FindingRowSchema>

/**
 * One question's settled findings, counted: what somebody decided about the
 * ones that have a verdict.
 *
 * A settled finding crosses as a count and never as a row. Nothing at the
 * other end draws one: another machine's Judge tab and the orchestrator's
 * remote status only count them. Sent as rows they were almost all of every
 * snapshot: 3,903 of 3,920 findings here had a verdict, and came to 1.77 MB
 * against 6 KB for the 17 still open. The open ones still cross as rows
 * (`findings`), so `pages.findings` counts the settled ones as `omitted`. An
 * older receiver that does not know this field therefore says they were not
 * sent, rather than saying there are none.
 */
export const SettledSchema = z.strictObject({
  question: z.string(),
  confirmed: z.int().nonnegative(),
  falsePositive: z.int().nonnegative(),
})
export type Settled = z.infer<typeof SettledSchema>

export const NoteRowSchema = z.strictObject({
  /**
   * `<at>#<n>`, where `n` tells apart two notes written in the same
   * millisecond. `memory.jsonl` is append-only and a note has no id of its
   * own, so this is stable for as long as the file is — which is for ever.
   */
  id: z.string(),
  at: z.string(),
  scope: z.string().nullable(),
  by: z.string(),
  text: SaidSchema.nullable(),
  summary: SaidSchema.nullable(),
})
export type NoteRow = z.infer<typeof NoteRowSchema>

/**
 * A tool call's own words: a line saying which one, what it was handed, and
 * what it answered.
 *
 * **The fourth kind of value, as an agent's screen is** (`screen.ts`): a
 * call's arguments and its answer are whatever a model or a tool wrote — a
 * command, a file's contents, a page an agent fetched — so they cross only as
 * `cleanText` left them: every machine path, every key
 * Tade knows of, anything shaped like a credential and every character that
 * reorders or hides text taken out. Never a field called `args`, `payload` or
 * `output`, which `NEVER_A_FIELD` keeps for the raw thing.
 */
export const CallSchema = z.strictObject({
  /** The arguments that tell you which call it was, on one line. Null where it had none. */
  brief: z.string().nullable(),
  /** Everything it was handed, a line per argument, whole. Null where it had none. */
  input: SaidSchema.nullable(),
  /**
   * Whether it answered: `words`, `nothing` — it answered, and what it
   * answered was nothing — or `none`, an answer nobody kept or one not given
   * yet. Two different facts from the last two, drawn as two.
   *
   * **Never what it answered** where there is an `id`: that is read whole,
   * never cut, when somebody opens the call (`answered.ts`), so no row carries
   * it cut to stand in for it and none is held for a row nobody opens: the one
   * line the window draws under a call is `preview`, said as a summary.
   */
  answered: z.enum(['words', 'nothing', 'none']),
  /**
   * What its answer is asked for by (`callKey`): the call's own id in its
   * record, or that id spelt. Null where no record holds its answer by an id.
   */
  id: z.string().nullable(),
  /**
   * Where there is no `id`, the whole of what it answered, cleaned — the one
   * place a row carries an answer, because there is nowhere else to read it
   * from. Null wherever there is an `id`, and where it answered no words.
   */
  answer: SaidSchema.nullable(),
  /**
   * What it answered in the one line the window's strip draws under the call
   * (`@tade/core`'s `resultPreview`, or a failure's `failurePreview`): a
   * table's count and columns, a record by what identifies it, prose by its
   * first line — cleaned, and **a summary, never the answer**, which is still
   * read whole when the call is opened. Only on the conversation with Tade's
   * lines (`withCalls`); null while it runs and where it answered nothing.
   */
  preview: z.string().max(4_000).nullable().optional(),
})
export type Call = z.infer<typeof CallSchema>

/** The kinds of line in the conversation with Tade (`ChatRowSchema.kind`). */
export const CHAT_LINE_KINDS = [
  'asked',
  'reply',
  'tool',
  'tade',
  'problem',
  'own',
  'routed',
  'suggestion',
] as const

/**
 * One line of the conversation with Tade.
 *
 * **A hand-written allow-list over a transcript, and the name `transcript` is
 * still forbidden** (`fields.ts`): what makes a raw one dangerous is a tool
 * call's arguments, a tool's answer, a lane's bytes and a machine path, and
 * every one of those is still a name that fails a test. What is here is a
 * tool's **name**, an outcome in one word, and the call itself, cleaned
 * (`CallSchema`).
 */
export const ChatRowSchema = z.strictObject({
  /** The line's own place in the conversation. Stable: a delta is keyed by it. */
  id: z.string(),
  at: z.string(),
  // `tade` and not `said`, which is the word this package may not even
  // contain: `said` is the one event type whose writer authorises a setting
  // change, and `test/protocol.test.ts` holds every source here to not naming
  // it. The line is Tade stating something either way.
  //
  // **The kinds the window's strip draws apart** (`entryLines`), so a line on
  // a phone takes the strip's own mark and colour: `reply` is the model's
  // (`◆`), `own` is Tade answering in its own words (`●`, bright, markdown),
  // `tade` is Tade's news (`●`, quiet), `routed` where its grammar sent
  // something (`→`), `suggestion` something worth asking (`?`, with `ask`).
  kind: z.enum(CHAT_LINE_KINDS),
  /** `you` or `device <id>`. Null for Tade's own lines and the model's. */
  from: z.string().nullable(),
  /** What the person calls the device it was said on. Its name and nothing else about it. */
  device: z.string().max(120).optional(),
  /** The words. A person's verbatim; a model's with anything path-shaped taken out. */
  text: SaidSchema.nullable(),
  /** The tool's **name**. */
  tool: z.string().nullable(),
  /** `unknown` is a call that answered where the record does not say whether it worked. */
  outcome: z.enum(['running', 'ok', 'failed', 'unknown']).nullable(),
  /** A tool line's call (`CallSchema`). Null on every other line. */
  call: CallSchema.nullable(),
  streaming: z.boolean(),
  /** What a `suggestion` offers to ask, in Tade's words. Null on every other line. */
  ask: z.string().nullable(),
  /** Read back out of the record rather than said here as it happened. */
  read: z.boolean().optional(),
  /** The key of the press that said it, so the page that sent it knows it again. */
  key: z.string().max(80).optional(),
  /** The pictures and files that went with it, each asked for by its id (`/api/talk/file/:id`). */
  files: z
    .array(z.strictObject({ id: z.string(), name: z.string(), picture: z.boolean() }))
    .optional(),
  /**
   * Said from away while another turn was in flight: its own turn has not
   * begun, and nothing in the conversation answers it yet. Absent once it has,
   * and from an older Tade.
   */
  waits: z.boolean().optional(),
  /**
   * Asked in a thread, and heard here as its turn began: the thread's key, which opens it, its
   * channel as it is read (`#releases`), its name, and whether this began it. Null is not known.
   */
  inThread: z
    .strictObject({
      key: z.string().max(232),
      channel: z.string().nullable(),
      title: z.string().nullable(),
      fresh: z.boolean(),
    })
    .optional(),
  /**
   * When a tool line's call answered, where the window saw it: its duration is
   * this less `at`. Absent while it runs, on a call read back out of the record,
   * and from an older Tade — none of which is drawn as a duration of nothing.
   */
  done: z.string().optional(),
  /** How long the turn that ended on this line took, in ms. Absent where none was kept. */
  turn: z.number().int().nonnegative().optional(),
})
export type ChatRow = z.infer<typeof ChatRowSchema>

/**
 * The lines of the conversation with Tade before one a page holds
 * (`GET /api/chat?before=`), oldest first: what a page reads as somebody
 * scrolls up, so the whole of it can be read here and none of it is only in
 * the window.
 */
export const ChatPageSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  rows: z.array(ChatRowSchema),
  /** Whether anything was said before the first of these — held, or in the record. */
  earlier: z.boolean(),
  /**
   * Why there are none to read: talking is off, or the record further back
   * could not be read now — which is worth asking again, and never the
   * beginning of the conversation.
   */
  why: z.enum(['off', 'unread']).nullable(),
})
export type ChatPage = z.infer<typeof ChatPageSchema>

/** One line found in the conversation with Tade, shown by the passage that was found. */
export const FoundRowSchema = z.strictObject({
  id: z.string(),
  at: z.string(),
  kind: z.enum(CHAT_LINE_KINDS),
  /** Words around what was found, cleaned as the line itself is. */
  said: z.string(),
  /** The tool's name, and how it went. Null on every other line. */
  tool: z.string().nullable(),
  outcome: z.enum(['running', 'ok', 'failed', 'unknown']).nullable(),
  /** Where in the record it is (`ChatPlaceSchema`). Null for one the window holds. */
  page: z.string().nullable(),
})
export type FoundRow = z.infer<typeof FoundRowSchema>

/** What one ask found, newest first, and where to carry on from (`finding.ts`). */
export const FoundPageSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  found: z.array(FoundRowSchema),
  /** The places in the record this ask read, newest first: the way on from a line that is opened. */
  pages: z.array(z.string()),
  /** What to ask with for more. Null where everything has been looked through. */
  next: z.string().nullable(),
  /** How far back it has looked. Null where it read nothing. */
  to: z.string().nullable(),
  /** `busy` is others being looked for now; `unread` a record that could not be read. Both are worth asking again. */
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type FoundPage = z.infer<typeof FoundPageSchema>

/**
 * One thing an agent said, found across every agent's conversation (`said-find.ts`): what it was
 * told, said, thought, asked or was answered, never a call or what it printed, cleaned before it
 * was kept.
 */
export const SaidFoundSchema = z.strictObject({
  /** The agent's task: what opening it goes to. */
  task: z.string(),
  /** Its number in the agent's record. */
  n: z.number().int(),
  at: z.string().nullable(),
  kind: z.enum(['sent', 'reply', 'thought', 'question', 'answered']),
  /** Words around what was found. */
  said: z.string(),
})
export type SaidFoundRow = z.infer<typeof SaidFoundSchema>

/** What one search across agents' conversations found, newest first. */
export const SaidPageSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  found: z.array(SaidFoundSchema),
  /** How many agents' conversations are not all read in yet: asking again finds more. */
  behind: z.number().int(),
  /** `off`: this Tade cannot search agents' conversations; `unread` and `busy` are worth asking again. */
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type SaidPage = z.infer<typeof SaidPageSchema>

/** A stretch of the record, oldest first, and the places just before and after it. */
export const ChatPlaceSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  rows: z.array(ChatRowSchema),
  /** Null at the beginning of the conversation. */
  older: z.string().nullable(),
  /** Null where this is the end of its page of the record. */
  newer: z.string().nullable(),
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type ChatPlace = z.infer<typeof ChatPlaceSchema>

export const PlanRowSchema = z.strictObject({
  /**
   * `<harness>/<n>`: its place among that harness's sign-ins, by name, its own
   * first. Never the account's name, which is `account`'s.
   */
  id: z.string(),
  harness: z.string(),
  /**
   * What it is called: an added account's name, or the one its harness's own
   * sign-in was given (`workers.default_names`). Null for an own sign-in
   * nobody named.
   */
  account: SaidSchema.nullable(),
  pays: z.enum(['plan', 'per-token']),
  windows: z.array(
    z.strictObject({
      label: z.string(),
      used: z.number(),
      /** Null where the harness did not say when it starts over. */
      resetsAt: z.string().nullable(),
    }),
  ),
  at: z.string().nullable(),
  /** Why there is nothing to show, in words. Null when there is something. */
  cannotTell: z.string().nullable(),
  /**
   * Read back out of the journal rather than held by a harness now
   * (`PlanStanding.remembered`): nothing has said anything since `at`, so each
   * share is at least what was used then, never a fresh figure. On every row,
   * false as well as true, because a delta never sends a key that went away.
   */
  remembered: z.boolean(),
  /**
   * The windows of the reading that have started over since, and when: drawn as
   * reset and never as the share they had, which nobody has said of the new
   * one. Empty, never absent, for the same reason as `remembered`.
   */
  reset: z.array(z.strictObject({ label: z.string(), resetAt: z.string() })),
  /**
   * Whose subscription it is, as a mark the same on every machine signed in
   * as the same (`identityOf` in `@tade/workbench`), so a page or another
   * machine draws one plan used on two machines once. Absent where nobody
   * asked who it is.
   */
  identity: z.string().max(64).optional(),
  /**
   * Who runs as it, as the window's Accounts page says: whether new agents do,
   * and which of the projects name it as theirs. Null where whoever gathered
   * the sign-ins could not say.
   */
  uses: z
    .strictObject({
      newAgents: z.boolean(),
      projects: z.array(z.string()),
      /** How many more projects name it than `projects` carries. */
      notShown: z.int().nonnegative(),
      /** The orchestrator runs as it. Absent from an older Tade, which did not say. */
      orchestrator: z.boolean().optional(),
    })
    .nullable(),
})
export type PlanRow = z.infer<typeof PlanRowSchema>

export const YouSchema = z.strictObject({
  device: z.string(),
  /**
   * The conversation as it stands, or null where talking is turned off.
   *
   * **On `you` rather than as a seventh page**, because it is not rows: it is
   * the revision a message echoes back, whether anything is in flight, whose
   * turn it is, and whether this device may send one. `you` already rides on
   * every delta (`delta.you`), so all four stream without a second mechanism.
   *
   * `mine` is a drawing hint and **not permission**: the gate re-asks the
   * scope, the setting and the origin at the turn. It is here so the page can
   * leave the composer out with its reason rather than draw one that answers
   * `403` — the rule `TaskRow.can` already follows.
   */
  talk: z
    .strictObject({
      rev: z.string(),
      busy: z.boolean(),
      /** `you` or `device <id>`. Null for nothing in flight. Never a label. */
      whose: z.string().nullable(),
      /** When the turn in flight began, so a page can say how long it has been. Null for none. */
      since: z.string().nullable(),
      /** What the call it is writing is about to do; absent where it is writing none. */
      writing: z.string().max(200).optional(),
      mine: z.boolean(),
      /**
       * Whether the conversation goes back further than the window holds: its
       * record does, and a page scrolled to the top asks for it (`ChatPageSchema`).
       */
      earlier: z.boolean(),
      /** The model Tade runs on, as the window's strip names it. Null where none was chosen. */
      model: z.string().max(120).nullable(),
    })
    .nullable(),
  /** The orchestrators to choose between (`talks.ts`); absent where there is one. */
  talks: z.array(TalkListedSchema).optional(),
  /** Whether this device is shown Reload; the act gate asks again at the press. */
  reloadOwed: z.boolean().optional(),
  /**
   * Where a link copied here goes (roam P1, `next/link-copy.js`): the linked
   * Tade Server's address, and this machine's id there (`?m=`) for its desk to
   * open it on this machine's tile. Absent where no Server is linked, and the
   * page hands out its own address.
   */
  link: z.strictObject({ base: z.string().max(300), m: z.string().max(100).nullable() }).optional(),
})
export type You = z.infer<typeof YouSchema>

/** How many of a machine's newest looks a sparkline is drawn from. */
export const HOST_TRAIL = 36

/**
 * A machine's own figures, as it last looked (`@tade/extension-resources`'s
 * watch): how busy its processors are, its load, its memory used of the
 * whole, what Tade and its agents use of it, and the room on the fullest disk
 * its work is on — with a short trail of the processors and memory for a
 * sparkline. **Null is "it cannot say"**, never nought: the first look has no
 * processors' share yet, a platform with no reading of memory says none, and
 * an older Tade sends no figures at all.
 *
 * Another machine's figures are that machine's word, carried on its own
 * snapshot, so every number is
 * bounded here and a row that does not read as this is no figures at all.
 */
export const HostSchema = z.strictObject({
  /** When it looked, in that machine's own clock. */
  at: z.string().max(40),
  cores: z.int().positive().max(65_536).nullable(),
  /** Percent of the whole machine busy, 0–100. */
  cpu: z.number().min(0).max(100).nullable(),
  /** The one-minute load average. */
  load: z.number().min(0).max(1_000_000).nullable(),
  /** Bytes. */
  memory: z.strictObject({ used: z.number().min(0), total: z.number().positive() }).nullable(),
  /** What Tade and everything it runs use: percent of one core, bytes, processes. */
  tade: z
    .strictObject({
      cpu: z.number().min(0).max(6_553_600),
      memory: z.number().min(0),
      processes: z.int().min(0).max(1_000_000),
    })
    .nullable(),
  /** The fullest volume Tade's home and the projects are on, in bytes, and how many there are. */
  disk: z
    .strictObject({
      free: z.number().min(0),
      total: z.number().positive(),
      volumes: z.int().positive().max(1_000),
    })
    .nullable(),
  /** The newest looks' processors and memory, in percent, oldest first; null where one could not say. */
  trail: z.strictObject({
    cpu: z.array(z.number().min(0).max(100).nullable()).max(HOST_TRAIL),
    memory: z.array(z.number().min(0).max(100).nullable()).max(HOST_TRAIL),
  }),
})
export type Host = z.infer<typeof HostSchema>

/** What may be asked of a thing at another place, and what may not with why: that place's words. */
const PlaceVerbs = {
  can: z.array(z.string().max(40)).max(64),
  cannot: z.array(z.strictObject({ verb: z.string().max(40), why: z.string().max(300) })).max(64),
}

/** One agent at another place (`places.ts`' `PlaceAgent`), as it crosses. */
export const PlaceAgentRowSchema = z.strictObject({
  task: z.string().max(200),
  title: z.string().max(300).nullable(),
  mark: z.enum(AGENT_MARKS),
  reason: z.string().max(300),
  movedAt: z.string().max(40).nullable(),
  /** Its `was` there, echoed by an act and never read. */
  rev: z.string().max(64).nullable(),
  queued: z.boolean(),
  parked: z.boolean(),
  startSizes: z
    .strictObject({
      current: TaskSize,
      choices: z.array(z.strictObject({ size: TaskSize, model: z.string().max(200) })).length(3),
    })
    .optional(),
  ...PlaceVerbs,
})
export type PlaceAgentRow = z.infer<typeof PlaceAgentRowSchema>

/**
 * One tile on the machine rail (`places.ts`): this machine, or a Tade Server
 * it is linked to, with its Inbox count and — for another place — the
 * projects and agents it listed, which the page draws when it is chosen.
 * **Another place's words are that place's**, so every string is bounded here
 * and drawn as text.
 */
export const PlaceRowSchema = z.strictObject({
  id: z.string().max(64),
  name: z.string().max(80),
  kind: z.enum(PLACE_KINDS),
  state: z.enum(['live', 'stale', 'down']),
  /** When it was last heard from; null for this machine and before anything. */
  asOf: z.string().max(40).nullable(),
  said: z.string().max(300).nullable(),
  /** What waits on the person there; null where it cannot be counted, never drawn as nought. */
  inbox: z.int().nonnegative().nullable(),
  /** The projection revision an act there echoes as `rev`; null for this machine. */
  rev: z.int().nonnegative().nullable(),
  verbs: z.array(z.string().max(40)).max(64),
  projects: z
    .array(
      z.strictObject({
        name: z.string().max(200),
        title: z.string().max(300).nullable(),
        rev: z.string().max(64).nullable(),
        ...PlaceVerbs,
        agents: z.array(PlaceAgentRowSchema).max(500),
      }),
    )
    .max(200),
  /**
   * The questions its orchestrator put, waiting on the person there
   * (`Place.asked`). Absent where it has not said, which is not none.
   */
  asked: z
    .array(
      z.strictObject({
        id: z.string().max(200),
        question: z.string().max(2_000),
        options: z.array(z.string().max(300)).max(16),
        recommended: z.int().nonnegative().nullable(),
        project: z.string().max(200),
        task: z.string().max(300).nullable(),
        since: z.string().max(40).nullable(),
      }),
    )
    .max(64)
    .optional(),
})
export type PlaceRow = z.infer<typeof PlaceRowSchema>

export const SnapshotSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  fresh: FreshnessSchema,
  you: YouSchema,
  /** One row per collection, whether or not it has any rows here. */
  pages: z.strictObject({
    projects: PageInfoSchema,
    tasks: PageInfoSchema,
    queue: PageInfoSchema,
    findings: PageInfoSchema,
    notes: PageInfoSchema,
    plans: PageInfoSchema,
    chat: PageInfoSchema,
    intake: PageInfoSchema,
    sources: PageInfoSchema,
    runs: PageInfoSchema,
    workflows: PageInfoSchema,
  }),
  projects: z.array(ProjectRowSchema),
  tasks: z.array(TaskRowSchema),
  queue: z.array(QueueRowSchema),
  findings: z.array(FindingRowSchema),
  /** The findings with a verdict, counted per question in question order: none of them is in `findings`. */
  settled: z.array(SettledSchema),
  notes: z.array(NoteRowSchema),
  plans: z.array(PlanRowSchema),
  chat: z.array(ChatRowSchema),
  intake: z.array(IntakeRowSchema),
  sources: z.array(SourceRowSchema),
  runs: z.array(RunRowSchema),
  /** Always empty (`COLLECTIONS` says why it is still here). */
  workflows: z.array(z.never()),
  /**
   * **Always empty, and still here**, as `workflows` is: the person's other
   * machines rode here while machines linked to each other, and an older page
   * reads a snapshot without them as one it cannot read.
   */
  machines: z.array(z.never()),
  /** This machine's own figures, or null before its first look or where it cannot look. */
  host: HostSchema.nullable(),
  /** The same machine-wide today fold as the terminal foot; absent from an older Tade. */
  spendToday: SpendOutSchema.nullable().optional(),
  /**
   * What the extensions keep in the window's foot (`foot.ts`): Jev's reviews and
   * their cost, the machine's resources. Absent from an older Tade, which is none.
   */
  foot: z.array(FootItemSchema).max(FOOT_MOST).optional(),
  /**
   * What the orchestrator left running in the background (`foot.ts`), each
   * with a Stop. Absent from an older Tade, which is not none.
   */
  background: z.array(BackgroundJobSchema).max(BACKGROUND_MOST).optional(),
  /** Those that ended lately, newest first, with how (`foot.ts`). Absent from an older Tade. */
  backgroundEnded: z.array(BackgroundEndedSchema).max(BACKGROUND_ENDED_MOST).optional(),
  /** API-key spend beside the plans, whole and optional from an older Tade. */
  apiKeys: z.array(ApiKeyRowSchema).max(API_KEYS_MOST).optional(),
  /**
   * Tokens by model since `fresh.spendSince` (`model-tokens.ts`). Null before the
   * journal is read; absent from an older Tade and from another machine.
   */
  models: ModelTokensSchema.nullable().optional(),
  /**
   * The machine rail: this machine first, then each Tade Server it is linked
   * to (`places.ts`). Absent from an older Tade, which is this machine alone.
   */
  places: z.array(PlaceRowSchema).max(64).optional(),
  /**
   * What waits on the person and who answered what (`inbox-out.ts`): the one
   * fold the page's Inbox, DECISIONS and this machine's tile all read. Absent
   * from an older Tade, whose page groups its own rows.
   */
  inbox: InboxOutSchema.optional(),
})
export type Snapshot = z.infer<typeof SnapshotSchema>

/**
 * What changed since the last revision.
 *
 * **Deliberately dumb**: `set` is collection → id → the changed fields, `del`
 * is collection → ids. No operational transforms, no JSON Patch, no array
 * index arithmetic. Every collection is keyed by a stable id and is sorted by
 * it, which is what makes a shallow merge enough — and a row arriving for the
 * first time is sent **whole**, so a merge is never applied to nothing.
 *
 * The property that makes every failure path recoverable: **a delta can always
 * be replaced by a snapshot.**
 */
export const DeltaSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  rev: z.int().nonnegative(),
  at: z.string(),
  /** The freshness, whenever it moved. A tick is this and nothing else. */
  fresh: FreshnessSchema.nullable(),
  set: z.strictObject({
    projects: z.record(z.string(), ProjectRowSchema.partial()).optional(),
    tasks: z.record(z.string(), TaskRowSchema.partial()).optional(),
    queue: z.record(z.string(), QueueRowSchema.partial()).optional(),
    findings: z.record(z.string(), FindingRowSchema.partial()).optional(),
    notes: z.record(z.string(), NoteRowSchema.partial()).optional(),
    plans: z.record(z.string(), PlanRowSchema.partial()).optional(),
    chat: z.record(z.string(), ChatRowSchema.partial()).optional(),
    intake: z.record(z.string(), IntakeRowSchema.partial()).optional(),
    sources: z.record(z.string(), SourceRowSchema.partial()).optional(),
    runs: z.record(z.string(), RunRowSchema.partial()).optional(),
    workflows: z.record(z.string(), z.never()).optional(),
  }),
  del: z.strictObject({
    projects: z.array(z.string()).optional(),
    tasks: z.array(z.string()).optional(),
    queue: z.array(z.string()).optional(),
    findings: z.array(z.string()).optional(),
    notes: z.array(z.string()).optional(),
    plans: z.array(z.string()).optional(),
    chat: z.array(z.string()).optional(),
    intake: z.array(z.string()).optional(),
    sources: z.array(z.string()).optional(),
    runs: z.array(z.string()).optional(),
    workflows: z.array(z.string()).optional(),
  }),
  pages: z
    .strictObject({
      projects: PageInfoSchema.optional(),
      tasks: PageInfoSchema.optional(),
      queue: PageInfoSchema.optional(),
      findings: PageInfoSchema.optional(),
      notes: PageInfoSchema.optional(),
      plans: PageInfoSchema.optional(),
      chat: PageInfoSchema.optional(),
      intake: PageInfoSchema.optional(),
      sources: PageInfoSchema.optional(),
      runs: PageInfoSchema.optional(),
      workflows: PageInfoSchema.optional(),
    })
    .optional(),
  you: YouSchema.optional(),
  /** The settled findings' counts, whole, whenever any of them moved. */
  settled: z.array(SettledSchema).optional(),
  /** This machine's figures, whole, whenever they moved. */
  host: HostSchema.nullable().optional(),
  /** The machine-wide today fold, whole; null says the journal is not read yet. */
  spendToday: SpendOutSchema.nullable().optional(),
  /** The foot's lines, whole, whenever any of them moved. */
  foot: z.array(FootItemSchema).max(FOOT_MOST).optional(),
  /** The background jobs, whole, whenever any started or ended. */
  background: z.array(BackgroundJobSchema).max(BACKGROUND_MOST).optional(),
  /** Those that ended lately, whole, whenever one ended or aged out. */
  backgroundEnded: z.array(BackgroundEndedSchema).max(BACKGROUND_ENDED_MOST).optional(),
  /** API-key spend, whole; null clears a field an older snapshot carried. */
  apiKeys: z.array(ApiKeyRowSchema).max(API_KEYS_MOST).nullable().optional(),
  /** Tokens by model, whole, whenever any of them moved. */
  models: ModelTokensSchema.nullable().optional(),
  /** The machine rail, whole, whenever any place on it moved. */
  places: z.array(PlaceRowSchema).max(64).optional(),
  /** What waits and what was answered, whole, whenever any of it moved. */
  inbox: InboxOutSchema.optional(),
})
export type Delta = z.infer<typeof DeltaSchema>

/** What kind of row each collection holds. */
export interface Rows {
  projects: ProjectRow
  tasks: TaskRow
  queue: QueueRow
  findings: FindingRow
  notes: NoteRow
  plans: PlanRow
  chat: ChatRow
  intake: IntakeRow
  sources: SourceRow
  runs: RunRow
  /** Never a row: the collection is always empty. */
  workflows: never
}

/**
 * The stable id a row is keyed by in its collection, in one place so that the
 * projection, the delta and the client cannot disagree about it.
 *
 * Stable is the load-bearing word: a delta is a shallow merge keyed by these,
 * so an id that changed when a row changed would make a delta apply to the
 * wrong row — and an id derived from a position would make every insert look
 * like a change to everything after it.
 */
export const KEYED: { [C in Collection]: (row: Rows[C]) => string } = {
  projects: (row) => row.name,
  tasks: (row) => row.id,
  queue: (row) => row.task,
  findings: (row) => row.key,
  notes: (row) => row.id,
  plans: (row) => row.id,
  chat: (row) => row.id,
  // `<source>:<externalId>`, which is the request itself across every revision
  // of it — never the revision, which moves when somebody edits a ticket and
  // would make one request look like two.
  intake: (row) => row.item,
  sources: (row) => row.source,
  // The effort's own slug. A run is the fold of the task files naming it, so
  // its id is the name they name and nothing derived from its members.
  runs: (row) => row.run,
  // Nothing to key: no row is ever held, an older Tade's included
  // (`applyDelta`, and an older Tade's `readSnapshot`, drop them).
  workflows: () => '',
}

/**
 * What can be said about one moment in a task's life, as a closed list.
 *
 * Here rather than beside the projection that writes them (`agent.ts`), for
 * the reason `said.ts` is a leaf: that file imports this one, and a list
 * defined there and imported here is an import cycle that type-checks and then
 * throws inside zod.
 */
export const ACTIVITY_KINDS = [
  'made',
  'state',
  'started',
  'stopped',
  'turn',
  'used',
  'asked',
  'allowed',
  'refused',
  'checked',
  'committed',
  'finished',
  'told',
  'failed',
] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

/**
 * Why an agent's screen is not in an answer, in a word.
 *
 * Four, and each is a different thing to do next: start an agent, wait a
 * beat, look at the machine, or find the task — which is why one word for all
 * of them would be the page lying three times out of four.
 */
export const SCREEN_WHY = ['no agent', 'not read yet', 'could not read', 'not here'] as const

/**
 * Why an agent's conversation is not in an answer, in a word: not read yet,
 * or a record that is there and could not be read — never *nothing said*,
 * which is a conversation with no turns in it.
 */
export const CONVERSATION_WHY = ['not read yet', 'could not read'] as const

/**
 * One turn of an agent's conversation, out of its harness's own record.
 *
 * Three kinds: what it was **sent** (Tade's opening, a steer — Tade's framing
 * included, because that is what the agent read), what it **replied**, and a
 * **tool** it reached for with its call. All of it the fourth kind of value,
 * cleaned as a screen is (`cleanText`).
 */
export const TurnRowSchema = z.strictObject({
  /** Its place in the record, stable while the conversation grows. */
  id: z.string(),
  /** When the record says it was written; null where the record did not say. */
  at: z.string().nullable(),
  kind: z.enum(['sent', 'reply', 'tool']),
  text: SaidSchema.nullable(),
  tool: z.string().nullable(),
  /**
   * How a call went: `none` is a call nothing answered — cut short, or still
   * going — and `unknown` one that answered where the record does not say
   * whether it worked, which is never `ok`.
   */
  outcome: z.enum(['ok', 'failed', 'none', 'unknown']).nullable(),
  call: CallSchema.nullable(),
})
export type TurnRow = z.infer<typeof TurnRowSchema>

/** One moment in a task's life, in Tade's own words. */
export const ActivityRowSchema = z.strictObject({
  /** Its line's number in the journal, as text: what tells one moment from another. */
  id: z.string(),
  at: z.string(),
  kind: z.enum(ACTIVITY_KINDS),
  /** Tade's sentence, from a closed list and a checked name. Metadata. */
  said: z.string(),
})
export type ActivityRow = z.infer<typeof ActivityRowSchema>

/**
 * One agent, as a device looking at it is told: what it has been doing, and
 * the last rows of its own screen.
 *
 * **Its own answer and not a collection**, because it is about one task and is
 * read only while somebody is looking at that task: forty rows of a screen on
 * every frame for every task would be a projection paying, twice a second, for
 * screens nobody has open. `screen.ts` says what the rows may hold.
 */
export const AgentOutSchema = z.strictObject({
  v: z.literal(PROTOCOL_VERSION),
  /** `<project>/<task>`, as it was asked for. */
  task: z.string(),
  /** Whether the task is here at all. False is everything below empty. */
  here: z.boolean(),
  /** Its newest moments, newest first. */
  activity: z.array(ActivityRowSchema),
  /**
   * Where the moments before these are, by the window's own cursor; null
   * where these reach its first. Opaque: a number.
   */
  earlier: z.string().nullable(),
  screen: z
    .strictObject({
      /** The newest rows of what the agent's lane shows, cleaned (`screen.ts`). */
      lines: z.array(z.string()),
      /** When the window read it, by the server's own clock. */
      at: z.string(),
      /** Rows above these that are not here. */
      above: z.int().nonnegative(),
      /** Rows cut at the budget's width. */
      cut: z.int().nonnegative(),
      /** How many things were taken out. A count, never what. */
      taken: z.int().nonnegative(),
    })
    .nullable(),
  /** Why there is no screen. Null where there is one. */
  why: z.enum(SCREEN_WHY).nullable(),
  /**
   * The newest turns of its conversation, oldest first (`TurnRowSchema`).
   * `turns` is null where the device said it already holds this `rev`
   * (`?seen=`), so a page asking every two seconds is sent a conversation
   * only when it moved.
   */
  conversation: z
    .strictObject({
      rev: z.string(),
      turns: z.array(TurnRowSchema).nullable(),
      /**
       * Where the turns before these end in its record; null where these
       * reach its beginning. Opaque: the harness's own cursor, which is a number.
       */
      before: z.string().nullable(),
      /** How many things were taken out. A count, never what. */
      taken: z.int().nonnegative(),
    })
    .nullable(),
  /** Why there is no conversation. Null where there is one. */
  unread: z.enum(CONVERSATION_WHY).nullable(),
})
export type AgentOut = z.infer<typeof AgentOutSchema>

/**
 * One agent's moments and nothing else (`?only=activity`, or `?before=` for
 * the stretch before a cursor): what its Timeline reads, which draws neither
 * its screen nor its conversation, so neither is read for it nor sent.
 */
export const ActivityOutSchema = AgentOutSchema.pick({
  v: true,
  task: true,
  here: true,
  activity: true,
  earlier: true,
}).extend({
  /**
   * Why the moments asked for could not be read now — the journal did not
   * answer in time — with `earlier` the cursor that was asked, so the page
   * asks again. Null where they were read.
   */
  unread: z.literal('could not read').nullable(),
})
export type ActivityOut = z.infer<typeof ActivityOutSchema>
