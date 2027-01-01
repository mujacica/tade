import type {
  AgentMark,
  DoneRule,
  PlanStanding,
  ReviewState,
  Spend,
  TaskRunTime,
  TaskState,
} from '@tade/core'
import type { AgentLane, Can, Cannot, ProjectFacts, TaskFacts } from './acting.ts'
import type { ApiKeyRow } from './api-keys.ts'
import type { Places } from './command.ts'
import type { CallWaiting } from './conversation.ts'
import type { DeskIn } from './desk.ts'
import type { IntakeIn, RunIn, SourceIn } from './factory.ts'
import type { BackgroundEnded, BackgroundJob, FootItem } from './foot.ts'
import type { InboxIn } from './inbox-out.ts'
import type { ModelTokens } from './model-tokens.ts'
import type { Place } from './places.ts'
import type { CHAT_LINE_KINDS, Host } from './protocol.ts'
import type { Reach } from './reach.ts'
import type { TalkListed } from './talks.ts'

// What the away view is handed, and the reason it is handed this and not more.
//
// The window already holds everything on this page — `Live` refreshes task
// snapshots, queue items, folds, checks and reviews on its own beat — so the
// away view asks the machine nothing. What it needs is a way to be *given*
// that, and the shape of the giving is this file.
//
// **This is not a serialization of `Workspace`, `AppState` or `TadeEvent`, and
// that is the whole design.** `Workspace` carries `project.root` and
// `task.worktree`, both absolute paths, and `Task.agents` carries pids and
// transcript paths; `AppState` carries panes and scroll offsets; a `TadeEvent`
// carries whatever anybody put in its detail. A projection built by taking one
// of those and leaving things out is only ever as good as the leaving-out — and
// the field somebody adds to `Task` next month arrives on the page by default,
// with nobody having decided that.
//
// So: **there is no field here that can hold a machine path, a pid, a lane id,
// a run id, a socket path or a credential.** Not "they are filtered" — there is
// nowhere to put one. A field reaches the page only by somebody writing a line
// into this file, which is a line a reviewer reads. The tests in
// `test/leak.test.ts` are what stop that discipline rotting; this file is what
// makes the claim true.
//
// ## The two kinds of value, named
//
// **Metadata** is what Tade itself generated about the work: a name, a count, a
// state, `deriveState`'s own clause, an id, a branch, a check's id, a rule's
// name, a probability. Tade wrote every word of it, so it holds no path and no
// credential, and `test/leak.test.ts` holds every metadata field in the
// projection to exactly that.
//
// **Authored free text** is what a person typed or spoke, kept verbatim: a
// task's title, `intent_spoken`, a note, the sentence an agent wrote accounting
// for a finding. It is **not scrubbed**. A note that says *the fix is in
// /Users/amir/work/thing.ts*, or into which somebody pasted a credential, goes
// out as they wrote it, because the house rule is *never lowercase or reword
// one* and a scrubbed note is a reworded note. What stands instead is that it
// is marked as authored (`Said`), cut to a budget, and drawn as text and
// never as markup.
//
// So the projection's claim is exactly this and nothing stronger: **the away
// view adds no path and no credential of its own, and it shows what you wrote
// as you wrote it.** Every field below says which of the
// two it is.

/**
 * The server's own lifetime.
 *
 * `epoch` is minted when the server starts and is **never derived from the
 * journal**: `readJournalSince` resumes by byte offset, `compactJournal`
 * rewrites `events.jsonl` in place at every window start, and a `seq` is
 * monotonic only per log file. A cursor keyed to either can, after a restart
 * and a few hours of appends, point at completely different content while
 * still looking valid. `(epoch, rev)` is correct by construction over restart,
 * rotation and compaction, and it costs one `randomUUID()`.
 *
 * `rev` is the server's own projection revision, advanced only on a beat where
 * the projection actually changed (`revise`). It is not a count of beats, not a
 * clock and not a sequence number.
 */
export interface Lifetime {
  epoch: string
  rev: number
  /** When this server started listening. */
  openedAt: number
}

/** A task's checks, as the rollup of the required ones at its head stands. */
export interface ChecksIn {
  /**
   * What the required checks add up to. `unknown` is first-class and is the
   * answer whenever one of them has not run: absent is not fine, and a check
   * nobody ran is not a check that passed.
   */
  state: 'pass' | 'fail' | 'unknown'
  /** The ids of the required checks that failed. Metadata: Tade's own names. */
  failed: readonly string[]
  /** The ids of the required checks nothing can speak for yet. Metadata. */
  missing: readonly string[]
  /** Whether somebody overruled a red run. A red run that was overruled is still red. */
  overridden: boolean
}

/** One finished run of one check, out of a tree's run record (`checks.jsonl`). */
export interface CheckRunIn {
  check: string
  /** The record's own words: `passed`, `failed`, `timed out`, `skipped`, `cancelled`. */
  state: string
  required: boolean
  /** When it finished, or started where that is all it wrote; null where it wrote neither. */
  at: number | null
  ms: number | null
  /** Who asked for it, in Tade's words: a task's id, `you`, the orchestrator. Null where unsaid. */
  by: string | null
}

/**
 * One tree's record of runs, oldest first, as the window last read it: the
 * project's own checkout (`task: null`) or a task's worktree. Every run kept
 * (the record keeps two hundred), so how long a check has been red is asked
 * of all of them and the projection decides how many cross.
 */
export interface CheckTreeIn {
  project: string
  task: string | null
  runs: readonly CheckRunIn[]
}

/**
 * Why a task is in the state it is.
 *
 * Two shapes, and the second one is the finding that earns this type.
 * `deriveState`'s clause is Tade's own vocabulary in every case but one: a task
 * blocked on an approval reads `wants approval: <the harness's one-line
 * summary>`, and that summary is **the tool call itself** —
 * a harness renders `Bash: <the whole command>`, `Read <an absolute file path>`, or the tool's name with 200
 * characters of its JSON arguments. It is a raw tool payload with a machine
 * path in it, and it is the single most common reason a task is blocked.
 *
 * So the rules *`reason` is verbatim* and *no
 * absolute path, ever* contradict each other in the commonest case on the
 * page, and the contradiction is settled here rather than left to whoever
 * writes the app's side: the summary **never arrives as a reason**, so there is
 * nothing to leave out by accident. The projection writes the same clause from
 * the tool's name, which is not a second state machine — the state is still
 * `deriveState`'s, and the words are still its words. The command itself
 * crosses only as `TaskIn.approval.command`, with its paths shortened, and
 * only to a device that may answer it.
 *
 * **What the caller owes, said out loud because the type cannot say it.** A
 * task with a pending approval must arrive as `approval`, never as a `clause`
 * holding `deriveState`'s string — handing that string straight through is the
 * leak, with one more step in it. The two variants are what force the choice
 * to be made somewhere a reviewer reads; the test that the window makes it
 * correctly belongs to the slice that writes `packages/app/src/wire/web.ts`,
 * and it has `PendingApproval.tool` to make it with.
 */
export type ReasonIn =
  /** `deriveState`'s clause, in Tade's own vocabulary. Metadata, carried verbatim. */
  | { kind: 'clause'; said: string }
  /** Blocked on an approval. `tool` is the tool's name; `also` is how many more wait. */
  | { kind: 'approval'; tool: string; also: number }

/** One task, as the window holds it. */
/** One collision the forecast says a task's work is in (`@tade/core`'s `ConflictOn`). */
export interface ConflictIn {
  /** `branches` a merge of two branches, `base` its own base, `hunks` one shared checkout. */
  kind: 'branches' | 'base' | 'hunks'
  /** The other task's id, or the base branch's name for `base`. */
  with: string
  files: readonly string[]
}

/** One tool call an agent made, as a row carries it (`TaskIn.doing`). */
export interface DoingIn {
  tool: string
  about: string
  at: number
  ok: boolean | null
  /** A call it is still writing, in words (`nextCallLine`): said in place of what the call does. */
  next?: string
}

export interface TaskIn {
  /** `<project>/<task>`. The stable id, and the only id on the wire. Metadata. */
  id: string
  /** Metadata. */
  project: string
  /** `deriveState`'s own enum. Metadata. */
  state: TaskState
  /**
   * What the window draws beside this agent (`markOf`), as the window worked
   * it out. Carried rather than derived here: the window's own answer is the
   * one a phone must agree with, and `deriveState`'s `blocked` is `done` there
   * once the journal says the task is finished.
   */
  mark: AgentMark
  reason: ReasonIn
  /** Metadata. */
  stalled: boolean
  /**
   * Whether somebody set this task aside. Metadata.
   *
   * **The told fact out of the task file, never `state === 'parked'`.** A
   * merge is ahead of a park in `deriveState`, so a parked task whose branch
   * landed reads as `merged` and the park is invisible in the state — which is
   * the hole the queue had before `factory-web-foundations` fixed it, and the
   * same hole here would make a phone's park control toggle the wrong way.
   *
   * On the wire because the page needs it twice: to say which way the control
   * goes, and to send back what it saw. `park`'s own entity revision is built
   * from this (`revOf`), so what a device echoes is a value Tade generated and
   * not a boolean it chose.
   */
  parked: boolean
  /** When the task was made, as a moment. Metadata. */
  createdAt: number
  /**
   * The last time anything about this task was seen to move, or null where
   * nothing says.
   *
   * A moment and never an elapsed figure. An `ageMs` on a row changes on every
   * beat, which would make every row differ from the last beat's and turn a
   * tick of the clock into a resend of the whole tree — see `tick` in
   * `delta.ts`. The first design had `ageMs` on `TaskRow`; this is that field
   * corrected.
   */
  movedAt: number | null
  /**
   * When its agent began the state it is in — its turn, its turn ending, its
   * run going, an approval, the journal saying it is finished — out of the
   * journal (`StateSince` in the window), or null where nothing says. A
   * moment, for `movedAt`'s reason. Absent is null.
   */
  since?: number | null
  /**
   * The newest tool call the window saw its agent make, while it watched: the
   * tool's name, what it was about only as `commandOut` lets a command out
   * (paths shortened, credentials taken out — empty where the window could
   * not clean it), when, and whether it worked (null while it runs). Kept in
   * the window's memory, never the journal (`Doings`). Absent is null.
   */
  doing?: DoingIn | null
  /**
   * What was said when it finished (`task_done`'s summary), let out only as `commandOut` lets a
   * command out: credentials taken out, paths shortened. Absent or null for nothing said.
   */
  finishSaid?: string | null
  /** AUTHORED: what the work is called. Empty for nothing said. */
  title: string
  /** AUTHORED, verbatim: `intent_spoken`. Empty for nothing said. */
  intent: string
  /** Metadata: a branch name is not a path. Empty where it has none. */
  branch: string
  /** Metadata. Null is `unknown` — git could not say — and never nought. */
  ahead: number | null
  behind: number | null
  /** How many files are changed and not committed. A count, never the names. */
  dirty: number | null
  /** Metadata. */
  workspace: 'checkout' | 'worktree'
  /** Whether other agents work in the same tree. Metadata. */
  shared: boolean
  /** Metadata: the effort's slug. Empty for none. */
  effort: string
  /** Metadata: the persona its agent is told as, by name (`TaskFile.persona`). Absent for none. */
  persona?: string
  /**
   * Metadata: its size, and how a bump moved it, as the window's row says beside what it does
   * (`AgentPane.sizeChange`: `medium → large`, `medium · bump held`). Absent for nothing to say.
   */
  sizeChange?: string
  /**
   * Metadata: what the conflict forecast says its work would collide with (`conflictsOn`): each
   * other task — or its base branch — and the files, as the window's row wears ⇄ for them.
   * Repository-relative paths, the way git names them. Absent where nothing would collide.
   */
  conflicts?: readonly ConflictIn[]
  /**
   * What it waited on before it started, kept once it has (`AgentPane.waitsOn`): the page's plan
   * draws its chain from it. Absent for none, and for queued work, whose waits are its queue row's
   * (`QueueIn.waitsOn`). `why` is AUTHORED.
   */
  waitsOn?: readonly { task: string; why: string }[]
  /** Metadata: what its row says while a gate holds it, longest first (`gateRow`); absent for none. */
  gate?: readonly string[]
  /** Metadata. Null where the task file says nothing. */
  done: DoneRule | null
  /** Metadata: the document's name, and whether it has been written. */
  produces: { name: string; written: boolean } | null
  /** Metadata: the harness's own id. Empty where nothing recorded one. */
  harness: string
  /** Metadata: the model's own name. Empty is `UNRECORDED`. */
  model: string
  /**
   * AUTHORED: which sign-in the agent runs as.
   *
   * Metadata by its job and a person's own words by its content — an account
   * name is whatever they called it at the harness, which is often an email
   * address. Empty for the harness's own sign-in.
   */
  account: string
  /**
   * Metadata: who asked for the work, as `taskOrigin` reads the task file.
   *
   * `intake` is its own kind here as it is in the domain: what arrived from
   * outside is somebody else's request, and the one answer this field must
   * never give for one is `you`.
   */
  origin: {
    kind: 'you' | 'orchestrator' | 'extension' | 'schedule' | 'intake' | 'agent'
    name: string
  }
  /** A COUNT of the agents attached. Never a pid, never a session id. */
  agents: number
  /** A COUNT of the lanes. Never a lane id, never an attach line. */
  lanes: number
  /**
   * Metadata: the ports its lanes listen on that a dev server likely serves a
   * page on (`devServerPorts`). Numbers and never an address: the page puts
   * its own host in front. Absent where nobody looked, which draws as none.
   */
  servers?: readonly number[]
  /** Whether the agent asked something and is waiting. Metadata. */
  question: boolean
  /**
   * The approval waiting, when one is.
   *
   * `tool` is the tool's **name**. `command` is the harness's one-line summary
   * of the call — the command itself — as `commandOut` lets it leave: every key
   * Tade holds and anything shaped like a credential taken out, where the task
   * works as `.`, Tade's home as `~/.tade`, the home directory as `~`, any other
   * absolute path its last name behind `…/`, then read whole. **Never the raw
   * summary**: the window builds this with the places only it knows, so no root
   * crosses into this package. Null where nothing said what it runs.
   */
  approval: { id: string; tool: string; sinceAt: number; command: string | null } | null
  /**
   * Whether the journal already says this task is finished. Metadata.
   *
   * Not a state: `deriveState` has no `done`, because what a task's state is
   * about is the work and this is about the record. It is here because two
   * things need it — a page must not offer to finish what is finished, and
   * `taskRev` carries it so that a second `done` from a screen drawn before
   * the first is refused rather than appending a second `task_done` line.
   */
  finished: boolean
  /**
   * The queue's own word for where this task stands, or empty for work that is
   * not queued. Metadata.
   *
   * `QueueStateIn['kind']`, and the *word* only: the queue collection carries
   * the whole of it, with the sentence and the counts. What this is for is
   * `taskRev` — a queue choice made from a screen drawn when the work was
   * waiting on something else is a choice about a different world.
   */
  queue: string
  /**
   * Where its own agent's lane stands: running, stopped with its spec kept, or
   * never opened. Metadata, and a word rather than the lane itself — no lane
   * id, no pid, no attach line.
   */
  lane: AgentLane
  /**
   * How many times an agent has been started on it, as the journal remembers.
   * Not drawn: it is what tells one run from the next in `taskRev`, so a stop
   * replayed after a reopen meets a count that has moved.
   */
  starts: number
  /**
   * What may be asked of this task right now, and what may not with why.
   *
   * **Two lists rather than one, and the second is the point.** A control the
   * page cannot draw is a control nobody can explain: *this harness has no way
   * to take a message mid-turn* is a sentence somebody wrote, and an absence is
   * not. So what cannot be asked is named (`cannot`) exactly as what cannot be
   * read is, and the page draws the reason beside the control it has turned
   * off rather than leaving a hole.
   *
   * It is **not** permission. The acting setting and the origin are the
   * gate's (`acts.ts`), re-asked at the act; this is about whether the thing
   * is *possible* — a harness that cannot steer, an agent that is not
   * running, a task already finished. A row that says `can` is still refused
   * where the gate does not allow it.
   */
  can: readonly Can[]
  cannot: readonly Cannot[]
  /** The fold. Already a pure value in `@tade/core`: no paths, no ids. */
  spend: Spend
  /**
   * Its revision as **the machine that holds it** said it, where that is
   * another (`placeSnapshot`): echoed as `was` and compared there, by its own
   * rule. Absent here, where it is `taskRev` of the facts above.
   */
  rev?: string
  checks: ChecksIn
  /** The review this branch is out for. `url` is carried only with `reviews`. */
  review: { state: ReviewState; url: string } | null
  /**
   * What the window's header and the line under its lane say of the agent
   * (`AgentVitalsIn`), or absent where nothing is known — before the window
   * looked, or from an older Tade.
   */
  vitals?: AgentVitalsIn
}

/**
 * What an agent runs on and has done, as the window draws it over and under its
 * lane: `opus-5-5 · high · ctx 62%` in its header, `@personal · 56% of 7d left`
 * on the rule, `turn 15m 10s` beside what it is doing and `worked 15m 10s ·
 * ↑ 4.0M ↓ 78k tokens` under its box. Metadata, every field: a model's and a
 * level's own names, a sign-in's name, percents, moments and counts — no path,
 * no id, nothing an agent said. Absent is *not said*, never nought.
 */
export interface AgentRowIn {
  /** The same whole-life session total the terminal's agent row draws, or null where none is known. */
  spend: Spend | null
  /** The current or latest run and the moment its state began, as moments rather than an age. */
  run: (TaskRunTime & { stateSince: number | null }) | null
}

export interface AgentVitalsIn {
  /** The model it says it runs on now (`RunVitals.model`), or null where it has not said. */
  model: string | null
  /** How hard it thinks, as its harness took the level; null where it has not said. */
  thinking: string | null
  /** How much of its context it holds: tokens and percent, each null where not said. */
  context: { tokens: number | null; percent: number | null }
  /**
   * The sign-in it runs on, as the window's rule names it (`@personal`,
   * `default`), and what is left of that plan's fullest window; null where the
   * window shows no chip.
   */
  account: {
    label: string
    left: { percent: number; window: string; atMost: boolean; ago: number | null } | null
  } | null
  /**
   * How long it has worked over its whole life in turns that ended, and when
   * its turn under way began (`TaskWorked`); null before the journal was read.
   */
  worked: { ms: number; unknown: boolean; since: number | null } | null
  /** Its tokens over its whole life, in and out, as its lane counts them; null where none were recorded. */
  tokens: { input: number; output: number } | null
  /** The agent list row's whole-life spend and latest run; absent from an older Tade. */
  row?: AgentRowIn | null
}

/**
 * The facts a task's own revision is built from, out of its projected row.
 *
 * **One rule, and this is where the two sides meet it.** `snapshot.ts` calls
 * it to put `rev` on the row, and the window calls it at the act to build the
 * revision `was` is compared against. Two spellings of the same eight fields
 * would be a comparison that is always true or always false, and neither
 * failure would look like one.
 */
export function factsOf(task: TaskIn): TaskFacts {
  return {
    parked: task.parked,
    approval: task.approval !== null,
    question: task.question,
    agents: task.agents,
    finished: task.finished,
    queue: task.queue,
    lane: task.lane,
    starts: task.starts,
  }
}

/** What a project is, once its paths are not in it. */
export interface ProjectIn {
  /** The stable id. Metadata. */
  name: string
  /** AUTHORED: what the person calls it, when that is not its name. */
  title: string
  /**
   * Whether it is on Tade's list now. Metadata.
   *
   * A closed project is still a row — for a device that may read it — because
   * opening it again from away needs something to tap and a revision to echo.
   * Its name is the whole of it: where it lived stays at the machine, and its
   * tasks are not in the collections until it is open again.
   */
  open: boolean
  /** How many times where it lives was written, out of the journal. `projectRev`. */
  changes: number
  /** What may be asked of the whole project, and what may not with why: `TaskIn.can`'s rule. */
  can: readonly Can[]
  cannot: readonly Cannot[]
  /** What the Desk draws of it past its tasks (`desk.ts`). Null or absent is not looked yet. */
  desk?: DeskIn | null
  /**
   * A closed project's queued work, counted out of its task files: it waits in
   * no queue until the project is opened, so the row says how many. Absent is
   * not read, which is not none; an open project's are its tasks.
   */
  queued?: number
  /** Where its tab is in the window's own row, from 0. Metadata. Absent: after every one placed. */
  order?: number
  /** Its revision as the machine that holds it said it, where that is another: `TaskIn.rev`'s rule. */
  rev?: string
}

/** The facts a project's revision is built from, out of its projected row: `factsOf`'s rule. */
export function projectFactsOf(project: ProjectIn): ProjectFacts {
  return { open: project.open, changes: project.changes }
}

/**
 * Why queued work has not started.
 *
 * `@tade/core`'s own `QueueState` carries `changed`, the list of files work
 * going on now has touched. That is a list of repository paths, and nobody taps
 * one on a phone — so what crosses this boundary is **how many**, and the
 * names stay at the machine. `because` is `holdSaid`'s own sentence: Tade's
 * words, and metadata.
 */
export type QueueStateIn =
  | {
      kind: 'waiting'
      on: readonly string[]
      /** Those that wait on the person to approve what they produced. Task ids. */
      approval?: readonly string[]
    }
  | {
      kind: 'held'
      on: string | null
      because: string
      changed: number | null
      by: readonly string[]
    }
  | { kind: 'scheduled'; at: number }
  | { kind: 'paused'; all: boolean; parked: boolean }
  | { kind: 'ready' }

/** One piece of queued work. */
export interface QueueIn {
  /** The task id. The stable id for this collection too: one task, one row. */
  task: string
  project: string
  state: QueueStateIn
  /** The written preference among the ready, when one was written. Metadata. */
  order: number | null
  /** Where it stands in its project's queue (`inWrittenOrder`); absent for another machine's. */
  place?: number
  /** What it waits on, and why, as its task file says. `why` is AUTHORED. */
  waitsOn: readonly {
    task: string
    why: string
    /** When it counted as finished (`QueueFacts.finished`); null while it has not, absent where not said. */
    finishedAt?: number | null
  }[]
  /** The labels a machine must carry to run it (`Queued.needs`). Metadata. */
  needs?: readonly string[]
  /** Not before this moment, where it was given one. */
  notBefore?: number | null
  /** The size and model a start now would run on (`Queued.runs`). Metadata. */
  runs?: { size: string | null; model: string }
  /** Moves when what it is told or waits for is changed (`queuedRev`): the page reads its words again. */
  rev?: string
}

/** One finding a judge raised about one agent's change. */
export interface FindingIn {
  /** The stable id. Metadata. */
  key: string
  /** The question's own id, out of `questions.ts`. Tade's vocabulary: metadata. */
  question: string
  project: string
  /** The tasks whose work the change was. Metadata: task ids. */
  tasks: readonly string[]
  /** When the reading was made. */
  at: number
  probability: number
  /** The file it was highest about, repository-relative. Metadata. */
  file: string
  /** Whether the newest reading of that change still raises it. */
  stillThere: boolean
  /**
   * That the agent accounted for it, and which way. **Not its sentence**: no
   * page and no other machine's window draws it, and with every finding whole
   * the sentences were most of a snapshot (1.4 of 3.2 MB for 3,908 findings).
   */
  account: { did: 'fixed' | 'not real'; at: string } | null
  /**
   * That somebody wrote a verdict, and what it was. **Not its sentence.**
   *
   * A verdict must cite what in the change decided it, which makes its text a
   * paragraph about somebody's code; its place is the calibration table, and
   * the phone's question is only *has this been read yet*.
   */
  verdict: { was: 'confirmed' | 'false positive'; at: string } | null
}

/** One note, verbatim. */
export interface NoteIn {
  /** AUTHORED, verbatim. Never reworded, never lowercased, never summarised. */
  text: string
  /** AUTHORED: the headline whoever took it down wrote beside it. */
  summary: string
  /** A task id, a project name, or null for everything. Metadata. */
  scope: string | null
  /** `voice`, `window`, `cli`. Metadata. */
  by: string
  /** When it was said, as its own ISO string: half of the key it is forgotten by. */
  at: string
}

/**
 * One line of the conversation with Tade, as the window holds it.
 *
 * **The whole of what crosses, and `transcript` is not a field.**
 * `fields.ts`'s `NEVER_A_FIELD` names a transcript as *the largest, least
 * structured, most injection-prone surface Tade has*, and that entry stands:
 * what a raw one carries — a tool call's arguments, a tool's answer, a lane's
 * bytes, a machine path — is still a name that fails a test. This is the
 * hand-written allow-list over it, which is the only shape that gets to go to
 * a phone: a few fields, a tool's **name**, an outcome in one word, and the
 * call itself only as `chatRows` cleans it.
 */
export interface ChatIn {
  /**
   * The stable id: the line's own place in the conversation.
   *
   * Stable is load-bearing (a delta is a shallow merge keyed by this), and the
   * conversation is append-only with a cap at the front — so the id is minted
   * from a counter the window keeps and never from a position in the array,
   * which would make every line that fell off the top renumber all the rest.
   */
  id: string
  at: number
  /**
   * What kind of line it is: the kinds the window's strip draws apart
   * (`CHAT_LINE_KINDS`), so a page draws each as the strip does rather than
   * choosing a shape from a guess, which would be a second state machine.
   */
  kind: (typeof CHAT_LINE_KINDS)[number]
  /**
   * Who asked, as `byOf` writes it: `you` at the machine, `device <id>` from
   * away, or empty for Tade's own lines and the model's — which goes out as
   * `null`, because one spelling of *nobody said* is the only way a client can
   * be written once.
   *
   * **The reason this collection exists at all.** A conversation that showed
   * what was said and not who said it would let a request from a phone read,
   * on the phone and in the window, as something the person typed — which is
   * the `said` confusion one layer up, in the one place a person actually
   * reads the words.
   */
  from: string
  /**
   * The words.
   *
   * AUTHORED where a person wrote them — their own message, a device's own
   * message — and kept verbatim. A **reply** is a model's words rather than a
   * person's, and a model quotes what its tools answered, so that one is run
   * through `withoutPaths` on the way out (`chatRows`). It is the second
   * metadata-ish field whose text this package did not write; `fresh.warnings`
   * was the first, and the treatment is the same.
   */
  text: string
  /** The tool's **name**, in Tade's own words for it. Empty for other lines. */
  tool: string
  /** How a tool line went, in one word. Empty where it is not a tool line. */
  outcome: '' | 'running' | 'ok' | 'failed' | 'unknown'
  /**
   * A tool line's call as the window holds it: what the model handed the tool
   * and what the tool answered. **Untrusted and uncleaned** — `chatRows` is
   * the boundary that cleans it (`callOf`), and sends it at all only under
   * `lanes`. Null on every other line. `result` is `''` for a call that
   * answered nothing and null for one with no answer yet or none kept; `id`
   * is the call's own, in the orchestrator's record, which the page asks for
   * its whole answer by — absent where there is none to ask by.
   */
  call: { id?: string; input: unknown; result: string | null } | null
  /** Still arriving, so the page can draw it as such rather than as finished. */
  streaming: boolean
  /** What a `suggestion` offers to ask. Absent or empty on every other line. */
  ask?: string
  /** Read back out of the conversation's record rather than said here as it happened. */
  read?: boolean
  /**
   * The key of the press that said it (`AskCall.key`), where a device did: what
   * lets the page that sent it know its own message when it comes back, so it
   * is never drawn twice. Absent for a line nobody pressed, and for one read
   * back out of the record, which keeps no such thing.
   */
  key?: string
  /** The pictures and files that went with it: a name each, and an id to ask for it by, never a path. */
  files?: readonly SaidFileIn[]
  /** Said from away while another turn is in flight: its own has not begun, so nothing yet answers it. */
  waits?: boolean
  /** The thread it was asked in, where it was: its key, its channel (`#releases`) and its name, null where unknown. */
  inThread?: { key: string; channel: string | null; title: string | null; fresh: boolean }
  /** When a tool line's call answered, where that was seen (ms): what its duration is read from. */
  done?: number
  /** How long the turn that ended on this line took (ms), where it was kept. */
  turn?: number
}

/** One picture or file said with a message. The id is looked up and never part of a path. */
export interface SaidFileIn {
  id: string
  name: string
  picture: boolean
}

/**
 * The conversation, as this device may see and use it.
 *
 * `null` where talking is turned off, which is `unknown` and not an empty
 * conversation: a page told *there are no lines* would say Tade had never been
 * spoken to, and what is true is that this surface is not on.
 */
export interface TalkIn {
  lines: readonly ChatIn[]
  /**
   * The conversation's own revision (`chatRev`), which a message echoes back
   * as `was`. Tade's own value, built from the same facts the window
   * re-checks at the moment it hands the words over.
   */
  rev: string
  /** Whether a turn is in flight, which is what a message needs to be false. */
  busy: boolean
  /**
   * When the turn in flight began (`Transcript.thinking`), so a page can say
   * how long Tade has been at it. Null or absent where none is, or none
   * began here.
   */
  since?: number | null
  /**
   * What the call it is writing is about to do (`nextCallSaid`): a model can
   * be a minute writing one, and nothing else moves. Null or absent for none.
   */
  writing?: string | null
  /** Whose turn is in flight, as `byOf` writes it. Empty for none. */
  whose: string
  /**
   * Whether **this** device may send one: on a trusted origin, with the
   * setting on.
   *
   * A drawing hint and **not permission** — the gate re-asks every layer at
   * the turn (`admitAsk`) — and it is here for the reason `TaskRow.can` is:
   * a control nothing could carry out is a control nobody can explain, so the
   * page draws the conversation without a composer rather than a composer that
   * answers `403`.
   */
  mine: boolean
  /**
   * Every value the window knows to be a key (`knownKeys`), which a call is
   * cleaned of. Empty where no line is a tool's: asking every extension for
   * its keys is not free.
   */
  known: readonly string[]
  /**
   * Whether the conversation goes back further than `lines`: the window holds
   * the newest of it, and its record the rest (`WebEarlier`). Absent is no.
   */
  earlier?: boolean
  /** The model it runs on (`orchestrator.model`). Absent or null where none was chosen. */
  model?: string | null
  /** What the person calls each paired device, by its id. Absent names none. */
  devices?: ReadonlyMap<string, string>
  /**
   * Where a path in a call's brief may be shortened to (`briefOut`): Tade's
   * home and the home directory, as the window knows them. Absent where it
   * knows neither, and every path is then its last name.
   */
  places?: Places
  /**
   * The large calls just left off their rows, to be cleaned on a thread of
   * their own (`callsAway`): handed over once each, and returned from at once.
   * Absent, every call is cleaned where it is asked.
   */
  later?(calls: readonly CallWaiting[]): void
}

/** Everything one projection is built from. */
export interface SnapshotInput {
  lifetime: Lifetime
  reach: Reach
  projects: readonly ProjectIn[]
  tasks: readonly TaskIn[]
  queue: readonly QueueIn[]
  /**
   * What the judges found, or null where no judge here reads anything — which
   * is not a judge that found nothing, though both project as the rows there are.
   */
  findings: readonly FindingIn[] | null
  notes: readonly NoteIn[]
  /**
   * The factory floor, each one hand-written in `factory.ts` for the reason
   * every type here is: a projection built by taking a domain value and
   * leaving things out is only ever as good as the leaving-out.
   */
  intake: readonly IntakeIn[]
  sources: readonly SourceIn[]
  runs: readonly RunIn[]
  /** The conversation with Tade, or null where talking is turned off. */
  talk: TalkIn | null
  /** The orchestrators to choose between (`talks.ts`); absent where there is one. */
  talks?: readonly TalkListed[]
  /** What each account's plan standing is. Already pathless in `@tade/core`. */
  plans: readonly PlanStanding[]
  /**
   * What could not be read, in status's own words.
   *
   * **The one metadata field whose words are composed outside this package**,
   * and the one place the projection's claim has to be *kept* rather than
   * inherited. `collectStatus` writes `<project>: <its root>: <what git said>`
   * when a checkout will not answer, and `<task>: ... its files are in <the
   * folder>` for a worktree somebody took away — so these do arrive with a
   * machine path in them, and they may quote a tool's own error text. What
   * crosses is run through `withoutPaths` (`fields.ts`), bounded by
   * `budget.warnings`, and `test/leak.test.ts` holds it against a fixture
   * carrying the shapes status actually writes — because a fixture whose
   * warnings happen to have no path in them is that test passing while the
   * claim is false, which is the failure that happened.
   */
  warnings: readonly string[]
  /** When the machine came up, or null where it could not be read: `unknown`, not nought. */
  machineUpSince: number | null
  /**
   * The moment every `TaskIn.spend` is folded from, or null for nothing folded.
   *
   * **Carried because a figure without its period is not a figure.** The
   * window hands over its own `spendToday` fold, which starts at midnight
   * where Tade is running — so a task that cost forty dollars yesterday and
   * nothing since arrives with `hasCost: false`, which the page would
   * otherwise draw as *not recorded*: the exact lie the three-dashes rule
   * exists to prevent, one period out. The page says the window instead, and
   * says it from this rather than from a word of its own, because the phone is
   * somewhere else and *today* is not the same day there.
   */
  spendSince: number | null
  /**
   * The machine-wide today fold the terminal foot also reads. Null before the
   * journal is read; absent from an older Tade, whose page sums its project rows.
   */
  spendToday?: Spend | null
  /**
   * Every tree's run record the window has read, or null before its first
   * read: *not looked yet* is not *nothing ran*. A project's checkout is here
   * whenever it was read, runs or none, so a project missing from it is one
   * nothing looked at.
   */
  checks: readonly CheckTreeIn[] | null
  /**
   * This machine's own figures, as its watch last looked
   * (`@tade/extension-resources`). Absent or null is a machine that has not
   * looked, which projects as none rather than as nought.
   */
  host?: Host | null
  /**
   * What the extensions keep in the window's foot, already cleaned
   * (`footOut`). Absent where the window hands none.
   */
  foot?: readonly FootItem[]
  /** The orchestrator's background jobs, already cleaned (`backgroundOut`). Absent where none is handed. */
  background?: readonly BackgroundJob[]
  /** Those that ended lately, already cleaned (`backgroundEndedOut`). Absent where none is handed. */
  backgroundEnded?: readonly BackgroundEnded[]
  /** API-key spend beside the foot's plans, already cleaned (`apiKeysOut`). */
  apiKeys?: readonly ApiKeyRow[]
  /** Tokens by model over the period of `spendToday`, already cleaned (`modelTokensOut`). */
  models?: ModelTokens | null
  /**
   * The machine rail's places, this machine first (`PlaceSource.places`).
   * Absent where the window hands none, which is this machine alone.
   */
  places?: readonly Place[]
  /**
   * What waits on the person and what was answered (`inbox-out.ts`), every
   * word already cleaned. Absent where the window hands none.
   */
  inbox?: InboxIn
  /** Whether the window owes this device a reload; a drawing hint, re-checked at the act. */
  reloadOwed?: boolean
  /** Where a link copied on the page goes: the linked Tade Server's (`You.link`). Absent for none. */
  link?: { base: string; m: string | null }
}
