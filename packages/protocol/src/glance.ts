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

/**
 * The most of what the Inbox says of an item one glance carries on its row
 * (`GlanceTask.says`, `GlanceDocument.says`): a Lock Screen line is cut shorter still.
 */
export const GLANCE_SAYS_WORDS = 300

/** The most of what was said when a task finished one row carries: the page's `FINISH_SAID_MOST`. */
export const GLANCE_FINISH_WORDS = 600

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

/**
 * What the window's agent row says of an agent beyond its mark (`view/rows.ts`'s `taskRow`):
 * its whole life's tokens and money, how long it has worked, what it is doing in the window's
 * words, and its size. Each null is *not said*, never nought. Sent only to a device whose hello
 * says `figures`.
 */
export const GlanceFigures = z.strictObject({
  /** Every token its whole life used: the row's `4.1M tok`. Null where nothing was said. */
  tokens: z.int().nonnegative().nullable(),
  /**
   * Its money in dollars, with how sure (`pricedOf`): `''` billed, `~` the harness's guess or
   * mixed, `≈` priced here at list. Null where none of it is money (a plan's turns are not).
   */
  usd: z.strictObject({ n: z.number().nonnegative(), mark: z.enum(['', '~', '≈']) }).nullable(),
  /**
   * How long it has worked: `ms` up to `since`, and since then while a turn runs (`since` a
   * moment, so the row moves only when a turn begins or ends: a device adds now − since).
   * `floor` where some of its turns could not say, drawn `≥`. Null where never said.
   */
  worked: z
    .strictObject({ ms: z.number().nonnegative(), since: When.nullable(), floor: z.boolean() })
    .nullable(),
  /**
   * What it is doing, in the window's words: `Running the tests`, `waiting on CI`,
   * `checking · done-gate`, `Quiet for a while: …`, `Idle · its turn is over`. Never a command.
   */
  doing: z.string().max(GLANCE_SAYS_WORDS),
  /** Its size and how a bump moved it: `medium → large`; absent for nothing to say. */
  size: z.string().max(80).optional(),
})
export type GlanceFigures = z.infer<typeof GlanceFigures>

/** The most collisions one task carries on a glance, and the most files each names. */
export const GLANCE_CONFLICTS_MOST = 16
export const GLANCE_CONFLICT_FILES_MOST = 24

/**
 * One collision the conflict forecast says a task's work is in (`@tade/core`'s `ConflictOn`):
 * `branches`, merging its branch and another's would conflict; `base`, its branch would no
 * longer merge into its base; `hunks`, in a shared checkout both agents wrote the files and
 * neither has committed them since. `with` is the other task's id, or the base branch's name for
 * `base`; `files` are repository-relative, as git names them. A forecast, never a verdict.
 */
export const GlanceConflict = z.strictObject({
  kind: z.enum(['branches', 'base', 'hunks']),
  with: z.string().min(1).max(300),
  files: z.array(z.string().max(300)).max(GLANCE_CONFLICT_FILES_MOST),
})
export type GlanceConflict = z.infer<typeof GlanceConflict>

/** The most waits one task, or one piece of queued work, carries on a glance. */
export const GLANCE_WAITS_MOST = 16

/** One wait: the task waited on — of any project — and the reason somebody gave, null for none. */
export const GlanceWait = z.strictObject({
  task: z.string().max(300),
  why: z.string().max(300).nullable(),
})
export type GlanceWait = z.infer<typeof GlanceWait>

/** The most check rows one task carries on a glance (`GlanceTask.checkRows`). */
export const GLANCE_CHECKS_MOST = 24

/** The most of a check's title, or of why it does not run here, one glance carries. */
export const GLANCE_CHECK_WORDS = 160

/**
 * Where a check comes from, as the TUI's ACTIONS tab reads it
 * (`@tade/checks-core`'s `checkKind`): the commit hook, the tests a change
 * touches (`related`), a step of the project's CI, or the one test command in
 * Tade's own config where the project says nothing.
 */
export const GLANCE_CHECK_KINDS = ['hook', 'related', 'ci', 'command'] as const

/**
 * One check of a task's, as the TUI's ACTIONS tab draws its row
 * (`CheckView`, read from the same look): what it is, where it comes from,
 * how it went at the commit in hand, and when — its age is the reader's to say.
 */
export const GlanceCheck = z.strictObject({
  id: z.string().min(1).max(120),
  kind: z.enum(GLANCE_CHECK_KINDS),
  title: z.string().max(GLANCE_CHECK_WORDS).nullable(),
  /** `passed`, `failed`, `timed out`, `running`, `queued`, `skipped`, `cancelled` or `not run`. */
  state: z.enum([
    'passed',
    'failed',
    'timed out',
    'running',
    'queued',
    'skipped',
    'cancelled',
    'not run',
  ]),
  /** Merging waits on it. A related run never is. */
  required: z.boolean(),
  /** Why it does not run on that machine, in a few words; null for one it runs. */
  skip: z.string().max(GLANCE_CHECK_WORDS).nullable(),
  /** When it finished — or, while it runs, when it started; null where it never ran. */
  at: When.nullable(),
  /** How long it took; null while it runs, or where it never ran. */
  seconds: z.number().nonnegative().nullable(),
  /** It ran at an earlier commit, over the very bytes this one holds. */
  carried: z.boolean(),
})
export type GlanceCheck = z.infer<typeof GlanceCheck>

/**
 * Who asked for a piece of work (`@tade/core`'s `taskOrigin`): the person, the orchestrator,
 * or an extension's, a schedule's, an intake source's or another agent's name — what the
 * window's SMART QUEUE draws as `❯`, `◆` or that name before why it waits (`askedMark`).
 */
export const GlanceAsker = z.strictObject({
  kind: z.enum(['you', 'orchestrator', 'extension', 'schedule', 'intake', 'agent']),
  name: z.string().max(120),
})
export type GlanceAsker = z.infer<typeof GlanceAsker>

/**
 * Who started a task, as `GlanceAsker` says who asked: an `agent`'s name is that agent's task, whole,
 * since a device finds the row it hangs from by it. So it is as long as `GlanceTask.task` may be.
 */
export const GlanceOrigin = GlanceAsker.extend({ name: z.string().max(300) })
export type GlanceOrigin = z.infer<typeof GlanceOrigin>

/** The most of one line a gate's row says, and how many it offers to fit by (`GlanceTask.gate`). */
export const GLANCE_GATE_WORDS = 80
export const GLANCE_GATE_MOST = 3

/** One task, finished ones too (`mark: 'done'`): what the projection says of it, and the revision an act on it echoes. */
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
  /**
   * Which machine it is on: the place key `Glance.places` names it by —
   * `here` for the machine answering, another place's id for a row of
   * `Glance.elsewhere` — and what an act on it carries as `place`. Sent only
   * to a device whose hello says `machine`, and absent from any other.
   */
  machine: z.string().min(1).max(64).optional(),
  /**
   * Each of its checks, as the TUI's ACTIONS tab draws them — the hook, the
   * related tests, each CI step — beside the rollup `checks` adds up. Sent
   * only to a device whose hello says `checkRows`; absent where nobody there
   * has looked at its checks yet, which is *not said*, never none.
   */
  checkRows: z.array(GlanceCheck).max(GLANCE_CHECKS_MOST).optional(),
  /**
   * What the Inbox says of what it waits on the person for — `Waiting.says`,
   * the words Tade's own pushes carry (`liveItemsOf`): `allow <command>`, a
   * blocked agent's reason — so a device words it as the push does, never
   * again. Sent only to a device whose hello says `inboxSays`; absent where
   * nothing of it waits, or the frame had no room, which is *not said*.
   */
  says: z.string().max(GLANCE_SAYS_WORDS).optional(),
  /** The agent row's figures (`GlanceFigures`). Only to a hello that says `figures`. */
  figures: GlanceFigures.optional(),
  /**
   * What its work would collide with (`GlanceConflict`), the window's ⇄. Only to a hello that
   * says `conflicts`; absent there where nothing would collide, and from any other device.
   */
  conflicts: z.array(GlanceConflict).max(GLANCE_CONFLICTS_MOST).optional(),
  /**
   * What was said when it finished, cleaned there. Only to a hello that says `finishSaid`; absent
   * where nothing was said, or the frame had no room, and from any other device.
   */
  finishSaid: z.string().max(GLANCE_FINISH_WORDS).optional(),
  /**
   * Who started it. Only to a hello that says `origin`; absent where the frame had no room, which
   * is not "nobody", and from any other device.
   */
  origin: GlanceOrigin.optional(),
  /**
   * When it was made: what Away's team panel orders the agents of one tier by. Only to a hello
   * that says `createdAt`; absent where the frame had no room, and from any other device.
   */
  createdAt: When.optional(),
  /**
   * What it waited on before it started, and why, kept once it has: what the window's plan draws
   * a working agent's chain from. Only for a task that is not in the queue, whose waits are its
   * queue row's (`GlanceQueued.waitsOn`), and only to a hello that says `taskWaits`; absent where
   * it waited on nothing, or the frame had no room, and from any other device.
   */
  waitsOn: z.array(GlanceWait).max(GLANCE_WAITS_MOST).optional(),
  /**
   * What its row says while a gate holds it, longest first (`done-gate · taking pictures`, then
   * `taking pictures`): draw the first that fits whole, so none is cut, in place of
   * `figures.doing`. Only to a hello that says `gateLooks`; absent where no gate holds it.
   */
  gate: z.array(z.string().min(1).max(GLANCE_GATE_WORDS)).min(1).max(GLANCE_GATE_MOST).optional(),
})
export type GlanceTask = z.infer<typeof GlanceTask>

/** The most rows of other machines' tasks one glance carries (`Glance.elsewhere`). */
export const GLANCE_ELSEWHERE_MOST = 200

/**
 * One unfinished task on another place on the person's rail, as the machine
 * answering last heard of it (`Glance.elsewhere`): the same row as its own,
 * with the place it is on (`machine`, required here).
 *
 * **Unknown is absent, never false.** A row read from what a linked laptop
 * reported of itself (a Tade Server's rail) says mark, reason, approval and
 * `rev`, but not whether its agent asked a question, has stalled or how its
 * checks stand: such a row says `partial: true`, and those fields are absent
 * (`question`, `stalled`, `approval` where the report said nothing of one) or
 * `unknown` (`checks`). A row read from a linked server's own glance says all
 * of it, and has no `partial`. `rev` is null where that place sent none, and
 * then nothing may be asked of it.
 */
export const GlanceElsewhere = GlanceTask.extend({
  machine: z.string().min(1).max(64),
  question: z.boolean().optional(),
  stalled: z.boolean().optional(),
  approval: GlanceTask.shape.approval.optional(),
  rev: Rev.nullable(),
  partial: z.literal(true).optional(),
})
export type GlanceElsewhere = z.infer<typeof GlanceElsewhere>

/**
 * Another place's agent, as a linked laptop reported it (`place.ts`'s
 * `ReportAgent`, as a hub keeps it): a `partial` row of `Glance.elsewhere`.
 * What the report cannot say is left out, never said false.
 */
export function elsewhereOfReport(
  machine: string,
  project: string,
  agent: {
    task: string
    title: string | null
    mark: (typeof GLANCE_MARKS)[number]
    reason: string
    movedAt: string | null
    rev: string | null
    parked: boolean
    approval?: { id: string; tool: string; command: string | null; notShown: number } | null
  },
): GlanceElsewhere {
  const cut = (text: string, most: number) => (text.length > most ? text.slice(0, most) : text)
  const approval = agent.approval
  return {
    task: cut(agent.task, 300),
    project,
    title: agent.title === null ? null : cut(agent.title, 300),
    mark: agent.mark,
    reason: cut(agent.reason, 600),
    wantsYou: agent.mark === 'needs-you',
    parked: agent.parked,
    checks: 'unknown',
    ...(approval === undefined
      ? {}
      : {
          approval:
            approval === null
              ? null
              : {
                  id: cut(approval.id, 200),
                  tool: cut(approval.tool, 120),
                  // A report says no moment it began: when it last moved is the nearest said.
                  since: agent.movedAt ?? '',
                  command: approval.command === null ? null : cut(approval.command, GLANCE_WORDS),
                  notShown: approval.notShown,
                },
        }),
    movedAt: agent.movedAt,
    rev: agent.rev === null || agent.rev === '' ? null : cut(agent.rev, 64),
    machine: cut(machine, 64),
    partial: true,
  }
}

/**
 * Other places' rows in the order a person answers them: what asks them first,
 * then what failed, then the newest moved — so a list cut from its end loses
 * what matters least.
 */
export function elsewhereOrder(rows: readonly GlanceElsewhere[]): GlanceElsewhere[] {
  const rank = (one: GlanceElsewhere) =>
    one.wantsYou || one.question === true || (one.approval ?? null) !== null
      ? 0
      : one.mark === 'failed' || one.stalled === true
        ? 1
        : 2
  return [...rows].sort(
    (a, b) => rank(a) - rank(b) || (b.movedAt ?? '').localeCompare(a.movedAt ?? ''),
  )
}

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

/**
 * Where a piece stands in its project's queue as the window's SMART QUEUE draws it
 * (`model.ts`'s `queueTree`, `view/queue.ts`), so a device draws the same tree: what it hangs
 * from (the deepest queued piece it waits on, null at the front), how deep, how many it waits
 * behind, who asked, and the first line of what its agent will be told. Sent only to a device
 * whose hello says `figures`.
 */
export const GlanceQueueTree = z.strictObject({
  /** The queued task it hangs from in the tree; null at the front. Drawn one column right of it. */
  parent: z.string().max(300).nullable(),
  /** Its column: 0 at the front, one more per queued piece between it and the front. */
  depth: z.int().nonnegative().max(64),
  /** How many it still waits behind: the window's `N ahead`, said only at the front. */
  ahead: z.int().nonnegative(),
  by: GlanceAsker,
  /** The first line of what its agent will be told; null where nobody said. Drawn as a quote. */
  told: z.string().max(300).nullable(),
  /** Where it is in the tree's order, first to last: rows sorted by it draw the window's list. */
  at: z.int().nonnegative(),
})
export type GlanceQueueTree = z.infer<typeof GlanceQueueTree>

/**
 * What the page of one queued piece says past why it waits, as the Desk's own draws it
 * (`next/queued-page.js`): which of its waits are over and when, and what a start would take.
 * A wait's live state is its own task's row. A field that is absent was not said, and is never
 * drawn as none.
 */
export const GlanceQueuedPage = z.strictObject({
  /** When the task was made, in epoch milliseconds; absent where its row did not say. */
  madeAt: z.int().nonnegative().optional(),
  /** The persona its agent is told as, by name; absent where it has none. */
  persona: z.string().max(64).optional(),
  /** The waits of `waitsOn` that are over, and when each finished. One not here still holds, or was not said. */
  finished: z.array(z.strictObject({ task: z.string().max(300), at: z.iso.datetime() })).max(16),
  /** The labels a machine must carry to run it, as they are written: `os-macos`, `xcode`. */
  needs: z.array(z.string().max(100)).max(20),
  /** Not before this moment; null where it was given none. */
  notBefore: z.iso.datetime().nullable(),
  /** The size and model a start now would run on; a null size is the route's own. */
  runs: z
    .strictObject({ size: z.string().max(40).nullable(), model: z.string().max(200) })
    .optional(),
  /** What it is told or waits for has moved when this has (`ProjectStanding`'s `rev`): read its words again. */
  rev: z.string().max(200).optional(),
})
export type GlanceQueuedPage = z.infer<typeof GlanceQueuedPage>

/** One piece of queued work, in its project's order, with why it waits. */
export const GlanceQueued = z.strictObject({
  task: z.string().min(3).max(300),
  project: ProjectName,
  state: QueueStateNow,
  /** A written preference among the ready, and only ever a preference. */
  order: z.int().nullable(),
  /** Where it stands in its project's queue, first to last. */
  place: z.int().nonnegative().nullable(),
  waitsOn: z.array(GlanceWait).max(GLANCE_WAITS_MOST),
  /** Its place in the SMART QUEUE's tree. Only to a hello that says `figures`; absent is not said. */
  tree: GlanceQueueTree.optional(),
  /** What its own page says before it starts (`GlanceQueuedPage`). Only to a hello that says `queuedPages`. */
  page: GlanceQueuedPage.optional(),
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
  /**
   * What each option changes when pressed (`tade_ask`'s `sets`), in the
   * options' order: each change as the Inbox card words it, and the
   * revision a press on that option is answered at — what a device that drew
   * them sends as the `question` verb's `was`, in place of `open`. Sent only
   * to a device whose hello says `asksSets`; absent where no option changes
   * anything, and from any other device, which is not "changes nothing".
   */
  sets: z
    .array(
      z.strictObject({
        was: Rev,
        changes: z
          .array(
            z.strictObject({
              path: z.string().max(200),
              says: z.string().max(1_300),
              reach: z.string().max(400),
            }),
          )
          .max(8),
      }),
    )
    .max(20)
    .optional(),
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
  /**
   * What the Inbox says of it (`Waiting.says`): what its agent asked, or why
   * it is gone — the words Tade's pushes carry. Only to a device whose hello
   * says `inboxSays`; absent where not said.
   */
  says: z.string().max(GLANCE_SAYS_WORDS).optional(),
})
export type GlanceDocument = z.infer<typeof GlanceDocument>

/** The most Inbox items one glance carries: the away view's own (`INBOX_MOST.waiting`). */
export const GLANCE_WAITING_MOST = 200

/** The most of what an item asks, or of Tade's brief of it, one glance carries. */
export const GLANCE_WAITING_WORDS = 1_200
/** How much of what was written with a question it carries. */
export const GLANCE_WAITING_MORE = 4_000

/** `@tade/core`'s `WAITING_KINDS`, which this package cannot import: held equal by the CLI's test. */
export const GLANCE_WAITING_KINDS = [
  'asked',
  'approval',
  'held',
  'blocked',
  'document',
  'proposal',
  'request',
  'red',
  'stuck',
  'guest',
] as const

/** `@tade/core`'s `WAITING_GROUPS`, in the order they are answered: held equal by the CLI's test. */
export const GLANCE_WAITING_GROUPS = [
  'asks',
  'decide',
  'proposed',
  'red',
  'stuck',
  'tade',
  'later',
] as const

/** Each group's heading, as every surface says it (`WAITING_GROUP_WORDS`). */
export const GLANCE_WAITING_GROUP_WORDS: Readonly<
  Record<(typeof GLANCE_WAITING_GROUPS)[number], string>
> = {
  asks: 'Needs you',
  decide: 'Documents to decide',
  proposed: 'Proposals and requests',
  red: 'Red checks',
  stuck: 'Failed or stuck',
  tade: 'With Tade',
  later: 'Later',
}

/**
 * What one item is, past its kind, where that decides what is pressed: an agent's leftovers
 * (`leftovers:<task>`), a watch paused past its hourly cap (`capped:<id>`), a reader's comments
 * on a share (`guest:<id>`), proposed work (`proposal:<task>`), a persona's (`persona:<name>`),
 * or an ordinary one of its kind.
 */
export const GLANCE_WAITING_SORTS = [
  'leftovers',
  'capped',
  'guest',
  'proposal',
  'persona',
  'item',
] as const

/**
 * One thing that waits, as the window's DECISIONS and away's Inbox draw it (`@tade/core`'s
 * `Waiting`, folded by the window and cleaned there): what it is, which group it is answered in,
 * whose it is, what it asks, Tade's brief of it, and the answers the window's card offers by name
 * (`answers`, `waitingAnswers`) — so a device draws every heading and every press the TUI does,
 * and derives none of it. Pressed through the verbs a page sends: `question`, `answer`, `decide`,
 * `proposal`, `leftovers`, `clock`, `later`, `dismiss`, `seen` — each with `rev` (or `was`) as the window
 * compares it, so a press on an item that moved is refused there.
 */
export const GlanceWaiting = z.strictObject({
  /** Stable while it waits (`Waiting.key`): what `later`, `seen` and `leftovers` name. */
  key: z.string().min(1).max(400),
  /** What it asks, as it stands: `later` and `seen` send `itemRev` of it as `was`. */
  rev: z.string().max(400),
  kind: z.enum(GLANCE_WAITING_KINDS),
  sort: z.enum(GLANCE_WAITING_SORTS),
  group: z.enum(GLANCE_WAITING_GROUPS),
  /** Who it waits on: the person, Tade deciding it first, or nobody until it comes back (`later`). */
  owner: z.enum(['person', 'orchestrator', 'later']),
  /** Its project, or empty for one about nobody's (a question Tade put itself). */
  project: z.string().max(200),
  task: z.string().max(300).nullable(),
  /** The orchestrator that asked, by name, where the machine has several: its answer goes there. */
  from: z.string().max(120).optional(),
  /** A document's name in its task's folder, as the `document piece` read and `decide` name it. */
  doc: z.string().max(300).nullable(),
  /**
   * The document a row that is not one is about — a question's, a proposal's — by the task that
   * wrote it and its name there, as the `document files` and `document piece` reads take them: what
   * its card draws. Only to a hello that says `handedOver`; absent where it is about none, and on
   * a document's own row, which is `task` and `doc`.
   */
  about: z.strictObject({ task: z.string().max(300), name: z.string().max(300) }).optional(),
  since: When.nullable(),
  /** What it asks, in one plain line: an agent's or a harness's words, as material. */
  says: z.string().max(GLANCE_WAITING_WORDS),
  /**
   * The question alone, and everything written with it, out of `says`: a card draws the one large
   * and folds the other (`more`) under its answers, each document named and never by its path. Only
   * to a hello that says `waitingParts`; absent where `says` is the question as it stands.
   */
  asks: z.string().max(GLANCE_WAITING_WORDS).optional(),
  more: z.string().max(GLANCE_WAITING_MORE).optional(),
  /** What the document it is, or is about, calls itself (by `waitingParts`): a card names it by it. */
  title: z.string().max(300).optional(),
  /** The answers it offers by name, where it has some (a question's options). */
  options: z.array(z.string().max(300)).max(20),
  recommended: z.int().nonnegative().nullable(),
  /** The open question about it (`question_asked`'s id): what the `question` verb names. */
  asked: z.string().max(80).nullable(),
  /**
   * The presses the window's card offers for it, in its order (`waitingAnswers`): its options, or
   * `Allow`/`Deny`, `Accept`/`Reject`, `Start`/`Leave`, `Start each`/`Leave all`, `Resume`,
   * `Send to agent`/`Dismiss`, `Dismiss` alone for what failed or got stuck — the TUI's own words. Empty where it is answered by opening it.
   */
  answers: z.array(z.string().max(300)).max(20),
  /** Tade's short read of a document, or a reader's comments on a share; null for the rest. */
  brief: z.string().max(GLANCE_WAITING_WORDS).nullable(),
  /** Whether the person looked at it at this revision (`inbox_seen`). */
  seen: z.boolean(),
  /** Handed to Tade and not settled: when, and the person's words (`With Tade`). */
  handed: z.strictObject({ at: When, said: z.string().max(GLANCE_WAITING_WORDS) }).nullable(),
  /** Handed to Tade and back with the person, unsettled. */
  back: z.boolean(),
  /** Left for later: when, and until when (null: until what it asks changes). */
  later: z.strictObject({ at: When, until: When.nullable() }).nullable(),
  /** Back from later by itself: drawn first, marked. */
  returned: z.boolean(),
  /** A capped watch's (`sort: 'capped'`): its schedule's id and the revision `clock` resumes it at. */
  clock: z.strictObject({ id: z.string().min(1).max(200), was: Rev }).optional(),
})
export type GlanceWaiting = z.infer<typeof GlanceWaiting>

/** The most places one glance carries: the machine rail's own most (`@tade/web`'s `PLACES_MOST`). */
export const GLANCE_PLACES_MOST = 64

/** The most sign-ins whose plan limits one glance carries. */
export const GLANCE_LIMITS_MOST = 32

/** The most windows of one sign-in's plan one glance carries. */
const GLANCE_WINDOWS_MOST = 8

/**
 * One place a person talks to Tade at, as the machine rail draws its tile
 * (`@tade/web`'s `places.ts`): the machine answering first (`this`), then each
 * Tade Server it is linked to (`server`) — or, on a Tade Server, each of the
 * person's own linked laptops (`local`). The phone's machine pill counts them
 * (`All machines · 2`) and the iPad's sidebar draws one card each.
 *
 * **A place that stopped answering is said from what it last said**, with
 * when (`asOf`) and why (`said`), never as nothing. **A count nobody could
 * make is null, never nought**: a place that has not said enough to count
 * what waits there is not a place where nothing does.
 */
export const GlancePlace = z.strictObject({
  /** `here` for the machine answering; another place's own name or device for any other. */
  id: z.string().min(1).max(64),
  name: z.string().max(80),
  kind: z.enum(['this', 'server', 'local']),
  /** Answering now, linking with only its last word (`stale`), or not answering (`down`). */
  link: z.enum(['live', 'stale', 'down']),
  /** When it was last heard from; null for the machine answering, and before anything. */
  asOf: When.nullable(),
  /** Why it is not live, as that machine's words; null while it is. */
  said: z.string().max(300).nullable(),
  /** What waits on the person there, by the Inbox's rule; null where it cannot be counted. */
  wantsYou: z.int().nonnegative().nullable(),
  /** How many of its agents are working; null where it cannot be counted. */
  working: z.int().nonnegative().nullable(),
})
export type GlancePlace = z.infer<typeof GlancePlace>

/**
 * How one sign-in's plan stands, as the window's foot and the Desk's Usage
 * draw it (`@tade/web`'s `PlanRow`, read off the same `PlanStanding`): each
 * rolling window's share used, as a percentage, and when it starts over.
 *
 * **Unknown is a sentence, never a share**: where nothing can be said
 * `windows` is empty and `cannotTell` says why — a plan nobody read is never
 * drawn as 0% used. A window that has started over since its reading is in
 * `reset`, never in `windows` with the share it had. `per-token` is money
 * (an API key, a router): it has no window to fill.
 */
export const GlanceLimit = z.strictObject({
  /** `<harness>/<n>`: its place among that harness's sign-ins. Never the account's name. */
  id: z.string().min(1).max(80),
  harness: z.string().max(80),
  /** What it is called, where somebody named it; null for an own sign-in nobody named. */
  account: z.string().max(120).nullable(),
  pays: z.enum(['plan', 'per-token']),
  windows: z
    .array(
      z.strictObject({
        /** What it covers: `5h`, `7d`. */
        label: z.string().max(40),
        /** Its share used, 0 to 100 (past 100 where the service says so). */
        used: z.number().nonnegative(),
        /** When it starts over; null where the harness did not say. */
        resetsAt: When.nullable(),
      }),
    )
    .max(GLANCE_WINDOWS_MOST),
  /** When the reading was taken; null where nothing is known. */
  at: When.nullable(),
  /** Why there is nothing to show, in words; null when there is something. */
  cannotTell: z.string().max(300).nullable(),
  /** Read back from the journal, not held by a harness now: each share is at least that. */
  remembered: z.boolean(),
  reset: z
    .array(z.strictObject({ label: z.string().max(40), resetAt: When }))
    .max(GLANCE_WINDOWS_MOST),
  /** Whose subscription it is, the same mark on every machine, so one plan on two is drawn once. */
  identity: z.string().max(64).optional(),
})
export type GlanceLimit = z.infer<typeof GlanceLimit>

/** The most background jobs a glance carries: the setting's own ceiling. */
export const GLANCE_JOBS_MOST = 16
/** The longest last line of a job a glance carries. */
export const GLANCE_JOB_LAST_MOST = 200
/** The most ended jobs a glance carries, newest first. */
export const GLANCE_JOBS_ENDED_MOST = 8

/**
 * One job that machine's orchestrator left running so its turn could end
 * (`@tade/core`'s `jobs.ts`): its id, which a device's Stop names, its few
 * words, whether a command or a helper, and when it started.
 */
export const GlanceJob = z.strictObject({
  id: z.string().regex(/^j-[0-9a-f]{6}$/),
  what: z.string().max(120),
  kind: z.enum(['command', 'helper']),
  at: When,
  /**
   * The last line it printed, cleaned of keys and paths. Sent only to a device
   * whose hello says `jobsDetail`: an older one reads an unknown field as
   * malformed. Absent there, or where it printed nothing.
   */
  last: z.string().max(GLANCE_JOB_LAST_MOST).optional(),
  /**
   * How long it may run before it is stopped, in seconds, so a device says `6m of 30m` as the
   * page does. Only to a device whose hello says `jobsDetail`, as `last`; absent where none is set.
   */
  limit: z
    .int()
    .positive()
    .max(7 * 24 * 3_600)
    .optional(),
})
export type GlanceJob = z.infer<typeof GlanceJob>

/**
 * One job that machine's orchestrator left in the background and that has
 * ended lately (`@tade/core`'s `jobsShown`): when, how, and that in words
 * (`said`: `exit 0`, `stopped: past its time limit of 30m`).
 */
export const GlanceJobEnded = z.strictObject({
  id: z.string().regex(/^j-[0-9a-f]{6}$/),
  what: z.string().max(120),
  kind: z.enum(['command', 'helper']),
  at: When,
  endedAt: When,
  how: z.enum(['finished', 'stopped', 'lost']),
  said: z.string().max(GLANCE_JOB_LAST_MOST),
})
export type GlanceJobEnded = z.infer<typeof GlanceJobEnded>

/** The most orchestrators a glance lists: Tade's own and a company's each. */
export const GLANCE_TALKS_MOST = 32

/** The most projects a listed orchestrator names as its own; past it, counted. */
export const GLANCE_TALK_PROJECTS_MOST = 64

/**
 * One orchestrator a device may choose between (`@tade/web`'s `TalkListed`,
 * where that machine keeps one per company): Tade's own (`id` null) or a
 * company's, which a device says into as `orchestrator:<user>~<id>`.
 */
export const GlanceTalk = z.strictObject({
  /** Null for Tade's own, which is what naming none asks for. */
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
    .nullable(),
  name: z.string().max(GLANCE_NAME_MOST),
  /** It is on a turn. */
  busy: z.boolean(),
  /** Something was said in it that nobody at the machine has looked at. */
  fresh: z.boolean(),
  /** The projects that are its: opening one puts it in front. */
  projects: z.array(ProjectName).max(GLANCE_TALK_PROJECTS_MOST),
  projectsMore: z.int().nonnegative(),
})
export type GlanceTalk = z.infer<typeof GlanceTalk>

/** The most models a glance names tokens for; the rest are counted (`GlanceModels.others`). */
export const GLANCE_MODELS_MOST = 12

/**
 * Tokens by model since that machine's midnight (`@tade/web`'s `ModelTokens`),
 * most first. Tokens alone: a model has no limit and no bill of its own — a
 * sign-in has both (`limits`, `spend`).
 */
export const GlanceModels = z.strictObject({
  /** A null model is a turn nobody wrote the model of. */
  rows: z
    .array(
      z.strictObject({
        model: z.string().min(1).max(120).nullable(),
        tokens: z.int().positive(),
      }),
    )
    .max(GLANCE_MODELS_MOST),
  /** The models past the most it names, counted and never dropped in silence. */
  others: z.strictObject({ models: z.int().positive(), tokens: z.int().positive() }).nullable(),
})
export type GlanceModels = z.infer<typeof GlanceModels>

/**
 * Today's spend on that machine, as the window's foot draws it (`spendToday`,
 * the Desk's `todaySaid`): **API money only**. What a subscription's turns
 * would have cost at list is not here at all — nobody was charged it — so a
 * plan is never read as money.
 *
 * `usd` is null where nobody recorded a figure — no work today, or tokens no
 * rate covered — and is then drawn as `—`, never `$0.00`. A day that ran only
 * on a plan says the nought it recorded, with `tokensOnPlan` beside it.
 */
export const GlanceSpend = z.strictObject({
  /** The moment "today" is counted from, the machine's own midnight; null where nothing is folded yet. */
  since: When.nullable(),
  /** Dollars billed per token today; null where unknown — never drawn as nought. */
  usd: z.number().nonnegative().nullable(),
  /** How `usd` was come by: `~` where any of it was estimated, `≈` read off a list price, `` exact. */
  mark: z.enum(['', '~', '≈']),
  /** Some per-token turns had no rate, so `usd` is a floor (`≥`). */
  floor: z.boolean(),
  /** Every token today, and of them those a plan paid for. */
  tokens: z.int().nonnegative(),
  tokensOnPlan: z.int().nonnegative(),
})
export type GlanceSpend = z.infer<typeof GlanceSpend>

/** The tones an extension's line in the foot may wear (`@tade/web`'s `FOOT_TONES`). */
export const GLANCE_FOOT_TONES = ['quiet', 'warning', 'bad'] as const

/**
 * What the window's strip and the Desk's foot bar say along the bottom, read
 * off the same projection (`Snapshot.host`, `foot`, `spendToday`, `plans`) and
 * the same chip and config the strip reads, so the three never disagree: the
 * machine's processors, memory and disk, whether the away view is on, the
 * orchestrator's model, today's every turn at list, the plan window with the
 * least room left, and Jev's reviews and findings today.
 *
 * **Small on purpose**: numbers and short strings, no list — `limits` has every
 * window, `spend` what keys billed. **Each null is *not said***, never nought:
 * a machine that has not looked yet, a day nothing ran, Jev off.
 */
export const GlanceFoot = z.strictObject({
  /** Percent of the whole machine busy, 0–100. */
  cpu: z.number().min(0).max(100).nullable(),
  /** Memory used of the whole, in bytes. */
  memory: z
    .strictObject({ used: z.number().nonnegative(), total: z.number().positive() })
    .nullable(),
  /** Room on the fullest volume Tade's home and the projects are on, in bytes. */
  disk: z.strictObject({ free: z.number().nonnegative(), total: z.number().positive() }).nullable(),
  /** Whether that machine can be reached away (`away on`), and how many pages read it now. */
  away: z.strictObject({ on: z.boolean(), devices: z.int().nonnegative() }).nullable(),
  /** The orchestrator's model, as the strip names it; null where none was chosen. */
  model: z.string().max(GLANCE_NAME_MOST).nullable(),
  /** How hard it thinks; null where not set. */
  thinking: z.string().max(GLANCE_NAME_MOST).nullable(),
  /**
   * Today's every turn at list price, subscriptions included (`≈$41.20 at list`):
   * never money anybody was charged, which is `Glance.spend`. `floor` where some
   * turns ran on a model no rate knows (`≥`). Null where nothing was priced.
   */
  atList: z.strictObject({ usd: z.number().nonnegative(), floor: z.boolean() }).nullable(),
  /**
   * The plan window with the least room left, of every sign-in that could say:
   * whose (`@name`, `default`), which window, its share used and when it starts
   * over. `remembered` where read back from the journal, so at least that much (`≥`).
   */
  plan: z
    .strictObject({
      name: z.string().max(GLANCE_NAME_MOST),
      label: z.string().max(40),
      used: z.number().nonnegative(),
      resetsAt: When.nullable(),
      remembered: z.boolean(),
    })
    .nullable(),
  /**
   * Jev's line in the strip (`jev 3/1 $0.12`), with today's reviews read and
   * findings flagged as numbers, null where the line does not say them. Null
   * where Jev keeps no line there.
   */
  jev: z
    .strictObject({
      reviews: z.int().nonnegative().nullable(),
      findings: z.int().nonnegative().nullable(),
      said: z.string().max(120),
      tone: z.enum(GLANCE_FOOT_TONES),
    })
    .nullable(),
})
export type GlanceFoot = z.infer<typeof GlanceFoot>

/** Everything a glance says: every project, every task — the finished last — and every queued piece. */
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
  /**
   * The places the person talks to Tade at, the machine answering first.
   * Sent only to a device whose hello says `places`, and absent from any
   * other — which is not "this machine alone".
   */
  places: z.array(GlancePlace).max(GLANCE_PLACES_MOST).optional(),
  placesMore: z.int().nonnegative().optional(),
  /**
   * How each sign-in's plan stands on that machine. Sent only to a device
   * whose hello says `limits`; absent is not "no plan".
   */
  limits: z.array(GlanceLimit).max(GLANCE_LIMITS_MOST).optional(),
  limitsMore: z.int().nonnegative().optional(),
  /**
   * Today's API spend on that machine. Sent only to a device whose hello says
   * `spend`; null where that machine has folded nothing, absent where not said.
   */
  spend: GlanceSpend.nullable().optional(),
  /**
   * The unfinished tasks on the other places of the person's rail, what asks
   * them first, each with its place (`GlanceElsewhere`). Sent only to a
   * device whose hello says `machine`, and absent from any other — which is
   * not "nothing anywhere else".
   */
  elsewhere: z.array(GlanceElsewhere).max(GLANCE_ELSEWHERE_MOST).optional(),
  elsewhereMore: z.int().nonnegative().optional(),
  /**
   * What that machine's orchestrator left running in the background, oldest
   * first. Sent only to a device whose hello says `jobs`; absent from any
   * other, which is not "none".
   */
  jobs: z.array(GlanceJob).max(GLANCE_JOBS_MOST).optional(),
  /**
   * Its background jobs that ended lately, newest first. Sent only to a device
   * whose hello says `jobsDetail`; absent from any other, which is not "none".
   */
  jobsEnded: z.array(GlanceJobEnded).max(GLANCE_JOBS_ENDED_MOST).optional(),
  /**
   * What the strip says along the bottom (`GlanceFoot`). Sent only to a device
   * whose hello says `foot`; absent from any other, which is not "nothing".
   */
  foot: GlanceFoot.optional(),
  /**
   * The orchestrators to choose between, Tade's own first. Sent only to a
   * device whose hello says `talks`; absent from any other, and where that
   * machine keeps one orchestrator — which is not "none": Tade's own is always there.
   */
  talks: z.array(GlanceTalk).max(GLANCE_TALKS_MOST).optional(),
  /**
   * Tokens by model today (`GlanceModels`). Sent only to a device whose hello
   * says `models`; null before that machine read its journal, absent where not said.
   */
  models: GlanceModels.nullable().optional(),
  /**
   * The whole Inbox (`GlanceWaiting`), in the order the window answers it: every group, the
   * person's and Tade's and what was left for later, each with the answers its card offers. Sent
   * only to a device whose hello says `inbox`; absent from any other, which is not "none".
   */
  waiting: z.array(GlanceWaiting).max(GLANCE_WAITING_MOST).optional(),
  waitingMore: z.int().nonnegative().optional(),
})
export type Glance = z.infer<typeof Glance>

/** What a glance's reader says it reads, by its hello: each field only to a device that does. */
export interface GlanceReads {
  asks: boolean
  documents: boolean
  vitals: boolean
  places?: boolean
  limits?: boolean
  spend?: boolean
  /** Which machine each task is on, and the other places' tasks (`machine`, `elsewhere`). */
  machine?: boolean
  /** Each task's check rows (`checkRows`). */
  checkRows?: boolean
  /** What the Inbox says of each row's item (`GlanceTask.says`, `GlanceDocument.says`). */
  inboxSays?: boolean
  /** What the orchestrator left running in the background (`Glance.jobs`). */
  jobs?: boolean
  /** Each job's last line (`GlanceJob.last`) and those that ended lately (`Glance.jobsEnded`). */
  jobsDetail?: boolean
  /** What each option of an open question changes (`GlanceAsked.sets`). */
  asksSets?: boolean
  /** What the strip says along the bottom (`Glance.foot`). */
  foot?: boolean
  /** The orchestrators to choose between (`Glance.talks`). */
  talks?: boolean
  /** Tokens by model today (`Glance.models`). */
  models?: boolean
  /** Each agent row's figures and each queued piece's place in the tree (`figures`, `tree`). */
  figures?: boolean
  /** What each queued piece's own page says before it starts (`GlanceQueued.page`). */
  queuedPages?: boolean
  /** What each task's work would collide with (`GlanceTask.conflicts`). */
  conflicts?: boolean
  /** What was said when each task finished (`GlanceTask.finishSaid`). */
  finishSaid?: boolean
  /** Who started each task (`GlanceTask.origin`). */
  origin?: boolean
  /** When each task was made (`GlanceTask.createdAt`). */
  createdAt?: boolean
  /** What each started task had waited on (`GlanceTask.waitsOn`). */
  taskWaits?: boolean
  /** What each row says while a gate holds it (`GlanceTask.gate`). */
  gateLooks?: boolean
  /** The whole Inbox (`Glance.waiting`). */
  inbox?: boolean
  /** The document a waiting row that is not one is about (`GlanceWaiting.about`, by `handedOver`). */
  about?: boolean
  /** Its question and the rest of its words apart, and its document's title (`GlanceWaiting.asks`). */
  waitingParts?: boolean
}

/**
 * A glance as a device whose hello did not say `asks`, `documents` or
 * `vitals` reads one: without what it would read as malformed. Plain, so a
 * page may use it without zod.
 */
export function glanceFor(glance: Glance, reads: GlanceReads): Glance {
  const {
    asked,
    askedMore,
    documents,
    documentsMore,
    tasks,
    places,
    placesMore,
    limits,
    limitsMore,
    spend,
    elsewhere,
    elsewhereMore,
    jobs,
    jobsEnded,
    foot,
    talks,
    models,
    waiting,
    waitingMore,
    ...rest
  } = glance
  const detail = reads.jobsDetail === true
  const job = (one: GlanceJob): GlanceJob => {
    const { last, limit, ...kept } = one
    return {
      ...kept,
      ...(detail && last !== undefined ? { last } : {}),
      ...(detail && limit !== undefined ? { limit } : {}),
    }
  }
  const machine = reads.machine === true
  const checkRows = reads.checkRows === true
  const says = reads.inboxSays === true
  const question = (one: GlanceAsked): GlanceAsked => {
    const { sets, ...kept } = one
    return reads.asksSets === true && sets !== undefined ? { ...kept, sets } : kept
  }
  const figured = reads.figures === true
  const clashes = reads.conflicts === true
  const row = <T extends GlanceTask | GlanceElsewhere>(one: T): T => {
    const {
      vitals,
      machine: _machine,
      checkRows: rows,
      says: said,
      figures,
      conflicts,
      finishSaid,
      origin,
      createdAt,
      waitsOn,
      gate,
      ...kept
    } = one
    return {
      ...kept,
      ...(reads.vitals && vitals !== undefined ? { vitals } : {}),
      ...(machine && one.machine !== undefined ? { machine: one.machine } : {}),
      ...(checkRows && rows !== undefined ? { checkRows: rows } : {}),
      ...(says && said !== undefined ? { says: said } : {}),
      ...(figured && figures !== undefined ? { figures } : {}),
      ...(clashes && conflicts !== undefined ? { conflicts } : {}),
      ...(reads.finishSaid === true && finishSaid !== undefined ? { finishSaid } : {}),
      ...(reads.origin === true && origin !== undefined ? { origin } : {}),
      ...(reads.createdAt === true && createdAt !== undefined ? { createdAt } : {}),
      ...(reads.taskWaits === true && waitsOn !== undefined ? { waitsOn } : {}),
      ...(reads.gateLooks === true && gate !== undefined ? { gate } : {}),
    } as T
  }
  const queued = (one: GlanceQueued): GlanceQueued => {
    const { tree, page, ...kept } = one
    return {
      ...kept,
      ...(figured && tree !== undefined ? { tree } : {}),
      ...(reads.queuedPages === true && page !== undefined ? { page } : {}),
    }
  }
  const waits = (one: GlanceWaiting): GlanceWaiting => {
    const { about, asks, more, title, ...kept } = one
    const parts = reads.waitingParts === true
    return {
      ...kept,
      ...(reads.about === true && about !== undefined ? { about } : {}),
      ...(parts && asks !== undefined ? { asks } : {}),
      ...(parts && more !== undefined ? { more } : {}),
      ...(parts && title !== undefined ? { title } : {}),
    }
  }
  const document = (one: GlanceDocument): GlanceDocument => {
    const { says: said, ...kept } = one
    return says && said !== undefined ? { ...kept, says: said } : kept
  }
  return {
    ...rest,
    queue: rest.queue.map(queued),
    ...(machine && elsewhere !== undefined
      ? { elsewhere: elsewhere.map(row), elsewhereMore: elsewhereMore ?? 0 }
      : {}),
    ...(reads.places === true && places !== undefined
      ? { places, placesMore: placesMore ?? 0 }
      : {}),
    ...(reads.limits === true && limits !== undefined
      ? { limits, limitsMore: limitsMore ?? 0 }
      : {}),
    ...(reads.spend === true && spend !== undefined ? { spend } : {}),
    ...(reads.jobs === true && jobs !== undefined ? { jobs: jobs.map(job) } : {}),
    ...(reads.jobs === true && detail && jobsEnded !== undefined ? { jobsEnded } : {}),
    ...(reads.foot === true && foot !== undefined ? { foot } : {}),
    ...(reads.talks === true && talks !== undefined ? { talks } : {}),
    ...(reads.models === true && models !== undefined ? { models } : {}),
    ...(reads.inbox === true && waiting !== undefined
      ? {
          waiting: waiting.map(waits),
          waitingMore: waitingMore ?? 0,
        }
      : {}),
    tasks: tasks.map(row),
    ...(reads.asks && asked !== undefined
      ? { asked: asked.map(question), askedMore: askedMore ?? 0 }
      : {}),
    ...(reads.documents && documents !== undefined
      ? { documents: documents.map(document), documentsMore: documentsMore ?? 0 }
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
  const places = glance.places === undefined ? null : cap(glance.places, GLANCE_PLACES_MOST)
  const limits = glance.limits === undefined ? null : cap(glance.limits, GLANCE_LIMITS_MOST)
  const elsewhere =
    glance.elsewhere === undefined ? null : cap(glance.elsewhere, GLANCE_ELSEWHERE_MOST)
  const waiting = glance.waiting === undefined ? null : cap(glance.waiting, GLANCE_WAITING_MOST)
  const checked = <T extends GlanceTask | GlanceElsewhere>(one: T): T =>
    one.checkRows === undefined || one.checkRows.length <= GLANCE_CHECKS_MOST
      ? one
      : { ...one, checkRows: one.checkRows.slice(0, GLANCE_CHECKS_MOST) }
  let out: Glance = {
    projects: projects.kept,
    projectsMore: glance.projectsMore + projects.more,
    tasks: tasks.kept.map(checked),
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
    ...(places === null
      ? {}
      : { places: places.kept, placesMore: (glance.placesMore ?? 0) + places.more }),
    ...(limits === null
      ? {}
      : { limits: limits.kept, limitsMore: (glance.limitsMore ?? 0) + limits.more }),
    ...(glance.spend === undefined ? {} : { spend: glance.spend }),
    // A count of a few short rows, capped by the schema: kept whole, never what a frame gives up.
    ...(glance.jobs === undefined ? {} : { jobs: glance.jobs.slice(0, GLANCE_JOBS_MOST) }),
    ...(glance.jobsEnded === undefined
      ? {}
      : { jobsEnded: glance.jobsEnded.slice(0, GLANCE_JOBS_ENDED_MOST) }),
    // A few numbers and short words, a few hundred bytes: kept whole, like the jobs.
    ...(glance.foot === undefined ? {} : { foot: glance.foot }),
    // A few short rows each, capped by the schema: kept whole, like the jobs.
    ...(glance.talks === undefined ? {} : { talks: glance.talks.slice(0, GLANCE_TALKS_MOST) }),
    ...(glance.models === undefined ? {} : { models: glance.models }),
    ...(waiting === null
      ? {}
      : { waiting: waiting.kept, waitingMore: (glance.waitingMore ?? 0) + waiting.more }),
    ...(elsewhere === null
      ? {}
      : {
          elsewhere: elsewhere.kept.map(checked),
          elsewhereMore: (glance.elsewhereMore ?? 0) + elsewhere.more,
        }),
  }
  const size = (one: Glance) => new TextEncoder().encode(JSON.stringify(one)).length
  // What was said when a task finished, then who started each, when each was made, and what each
  // had waited on, off the last half of the rows still carrying it, before anything else: with none left, a glance is cut
  // exactly as it was before any row carried one.
  for (const field of ['finishSaid', 'origin', 'createdAt', 'waitsOn', 'gate'] as const) {
    const less = <T extends GlanceTask | GlanceElsewhere>(one: T): T => {
      const { [field]: _off, ...rest } = one
      return rest as T
    }
    if (size(out) > most && (out.elsewhere ?? []).some((one) => one[field] !== undefined))
      out = { ...out, elsewhere: (out.elsewhere ?? []).map(less) }
    for (;;) {
      const carrying = out.tasks.flatMap((one, at) => (one[field] === undefined ? [] : [at]))
      if (carrying.length === 0 || size(out) <= most) break
      const off = new Set(carrying.slice(Math.floor(carrying.length / 2)))
      out = { ...out, tasks: out.tasks.map((one, at) => (off.has(at) ? less(one) : one)) }
    }
  }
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
  // A task's check rows, the same way, after its vitals: the rollup beside them stays.
  for (;;) {
    const carrying = out.tasks.flatMap((one, at) => (one.checkRows === undefined ? [] : [at]))
    const there = (out.elsewhere ?? []).some((one) => one.checkRows !== undefined)
    if ((carrying.length === 0 && !there) || size(out) <= most) break
    if (there) {
      out = {
        ...out,
        elsewhere: (out.elsewhere ?? []).map(({ checkRows: _rows, ...one }) => one),
      }
      continue
    }
    const off = new Set(carrying.slice(Math.floor(carrying.length / 2)))
    out = {
      ...out,
      tasks: out.tasks.map((one, at) => {
        if (!off.has(at)) return one
        const { checkRows: _rows, ...rest } = one
        return rest
      }),
    }
  }
  // What the Inbox says of each row, after its check rows: a device words it as before, absent is *not said*.
  if (
    size(out) > most &&
    [...out.tasks, ...(out.elsewhere ?? []), ...(out.documents ?? [])].some(
      (one) => one.says !== undefined,
    )
  ) {
    const unsaid = <T extends { says?: string }>({ says: _says, ...one }: T): Omit<T, 'says'> => one
    out = {
      ...out,
      tasks: out.tasks.map(unsaid),
      ...(out.elsewhere === undefined ? {} : { elsewhere: out.elsewhere.map(unsaid) }),
      ...(out.documents === undefined ? {} : { documents: out.documents.map(unsaid) }),
    }
  }
  // What was written with each waiting question, then its question apart: `says` still has both.
  for (const field of ['more', 'asks', 'title'] as const) {
    if (size(out) <= most || !(out.waiting ?? []).some((one) => one[field] !== undefined)) continue
    out = { ...out, waiting: (out.waiting ?? []).map(({ [field]: _off, ...one }) => one) }
  }
  // The Inbox's briefs, then its rows from the end — Later and With Tade go first — and counted:
  // each item is said again by the task, question or document it is about, which older devices read.
  if (size(out) > most && (out.waiting ?? []).some((one) => one.brief !== null)) {
    out = { ...out, waiting: (out.waiting ?? []).map((one) => ({ ...one, brief: null })) }
  }
  while (size(out) > most && out.waiting !== undefined && out.waiting.length > 0) {
    out = { ...out, waiting: out.waiting.slice(0, -1), waitingMore: (out.waitingMore ?? 0) + 1 }
  }
  // A sign-in's limits, then a place, from the end and counted: a few hundred bytes each, after an agent's vitals
  // and before anything waiting on you; the machine answering is always kept, the pill's first.
  while (size(out) > most && out.limits !== undefined && out.limits.length > 0) {
    out = { ...out, limits: out.limits.slice(0, -1), limitsMore: (out.limitsMore ?? 0) + 1 }
  }
  while (size(out) > most && out.places !== undefined && out.places.length > 1) {
    out = { ...out, places: out.places.slice(0, -1), placesMore: (out.placesMore ?? 0) + 1 }
  }
  // Another machine's rows before anything of this one's waiting on you: the least wanted first.
  while (size(out) > most && out.elsewhere !== undefined && out.elsewhere.length > 0) {
    out = {
      ...out,
      elsewhere: out.elsewhere.slice(0, -1),
      elsewhereMore: (out.elsewhereMore ?? 0) + 1,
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
