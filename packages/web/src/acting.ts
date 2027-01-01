import { byOf, type TaskSize, type Who } from '@tade/core'
import type { PressActing } from './presses.ts'
import type { Scope } from './surface.ts'

// What a paired device may *do*, as the one interface the window implements.
//
// **The mirror of `reading.ts`, and the same reason it is not a port.** R1's
// port is an interface plus a registry beside a conformance suite, because a
// port has implementations somebody chooses between. This has exactly one for
// ever: the window, which holds `tade.lock`, the pending approvals, the lane
// liveness and the task files. A registry would offer a choice nobody has.
//
// **It is a method per verb, and that is the whole design.** There is no
// `run(name, payload)`, no `call(tool, args)` and no command — not "they are
// refused", but *there is nowhere to put one*.
// A verb reaches the window only by somebody adding a method here and an entry
// to `VERBS` (`verbs.ts`), which is two lines a reviewer reads in the same
// diff as the argument for them. The `never remote` lines are
// kept by this file having no shape they could arrive in:
//
// - no opening instruction to an agent that starts *now*: `steer` is a message
//   into a conversation that is **already** running and the window refuses it
//   where no agent is, and `start` is the window's own Start agent — it says
//   **nothing** to it. The one verb that carries what an agent will be asked is
//   `add`, and it starts nothing: it makes **queued work** in the person's own
//   words, as work planned at the machine is made, and the queue's own rule
//   decides whether and when an agent begins it — behind a pause, a full
//   project and every hold. Every paired device is the person's own, and one
//   could already ask Tade for the same work;
// - no file path but a file's inside a tree: every verb names a **task id** or
//   a project's name, and the window works out where that task's own files
//   are. The two that name a file in it — `save`, which writes all of one, and
//   `review`, whose comments say which file they are on and only read git's
//   hunk of it — take a `TreePath`, and the window confines it there again;
// - no command, so nothing to run;
// - a check is **run** by the project's name, its own commands and none of a
//   device's; a red one is **overruled** by a reason that is written down, and
//   stays red; a review is **merged** by its number and only where the
//   person's own merge setting allows it. A **comment** on one is the words the
//   person typed, sent once by their own press, as the account the screen
//   showed. All four are a person's: another machine's link is refused them;
// - **a setting by its name** (`set`), through the one path the window's own
//   Settings page writes, never a key read back. Like an extension or a tool
//   server turned on and an update run, it is the person's, as at the
//   keyboard: a device that got this far is this machine's own door or logged
//   in with its passkey (`proven`, `guard.ts`). No device is paired and no
//   intake grant is given by a verb;
// - one folder (`open`), which the window checks as its own Open project does,
//   and nothing of what is in it. Running an agent as another account names one
//   **by its name**, among what this machine already set up;
// - no reach into the `ToolHost`, which is a Unix socket in
//   `@tade/orchestrator` for the window's own children and is not this
//   (`test/separation.test.ts`).
//
// **Absent is the strongest answer.** With `surfaces.web.acting` off the
// window hands over no `WebActing` at all and `routesFor` puts no acting route
// in the table, so a crafted call meets the same `404` as a path nobody built.
// That is read-only enforced by absence, which is what Phase 1's guarantee was
// and what it stays whenever the setting is off.

/**
 * One verb's answer: what happened, in the words the device is told.
 *
 * `rev` is the entity's own revision **after** the act, so the page's next
 * frame is already consistent without waiting for a beat. `said` is Tade's own
 * sentence and never an exception's: a throw from the window becomes a `broke`
 * with a request id, and the detail goes in a `warning`.
 */
export interface Outcome {
  /** Whether the thing actually moved. `false` is an answer, not a failure. */
  did: boolean
  /** What is true now, as the verb's own entity revision. */
  rev: string
  /** Tade's own sentence about what happened. */
  said: string
}

/**
 * What the act was about, and what the caller had seen.
 *
 * Every verb carries these four, because every verb is **a target plus the
 * state it expects**: the idempotency key is a fast path and
 * never the guarantee, and what makes a replay safe is that it meets a target
 * that has moved on. A verb that cannot be expressed this way does not ship.
 */
export interface Target {
  /** `<project>/<task>`. The project half is the per-project scope boundary. */
  task: string
  /** The entity revision the caller's screen was of. */
  was: string
}

/** Park a task, or pick it back up. The one verb that is a toggle. */
export interface ParkCall extends Target {
  parked: boolean
}

/** Allow or deny the approval an agent is held on. */
export interface AnswerCall extends Target {
  /**
   * The approval, by the id the harness gave it.
   *
   * **Named in the act rather than folded into `was`.** A revision can say
   * *an approval is waiting*; it cannot say *which*, and an agent that
   * finished one call and is now held on the next looks identical from a
   * revision. So the id travels with the act and the window compares it
   * against the approval it is actually holding — exact, with nothing
   * hashed and nothing that can collide.
   */
  approval: string
  allow: boolean
  /**
   * Always allow its tool too: the revision (`setsRev`) of the change to
   * `approvals.auto_allow` the screen drew. Absent, it is allowed or denied once.
   */
  keep?: string
}

/** Say something to a running agent: an answer to its question, or a nudge. */
export interface SteerCall extends Target {
  /**
   * What to say, verbatim and bounded.
   *
   * **A message into a conversation that is already running, and never a
   * prompt that starts one.** There is no shape here that reaches
   * `startAgent`: the window refuses it where no agent is on the task
   * (`TaskFacts.agents`), and a harness that cannot take one is *named* in
   * the projection rather than having the words typed at its terminal from
   * away.
   */
  said: string
  /**
   * Read now: its turn stopped and the words said at once, rather than at the
   * turn's next boundary (`steerAgent`'s `now`) — ctrl+enter, or ctrl+s, in
   * its box, as in its lane.
   */
  now?: boolean
  /**
   * The files handed over with it (`/api/ask/file`, `tade/1`'s `hand`), by the id each was kept
   * by: copied into the task's own attachments folder and named to its agent, pictures sent as
   * pictures. Never a path.
   */
  files?: readonly string[]
}

/**
 * What an agent was told and has not read yet, read now: its turn stopped and
 * those words said, as `steer`'s `now` would have — ctrl+enter, or ctrl+s, in
 * its empty box, as in its lane. No words: only the target.
 */
export type HurryCall = Target

/**
 * One comment on a line of a task's change, as the page kept it: where it is,
 * and what the person wrote there. **No hunk and no line of source**: the
 * window reads git's own answer for that file again at the act and cuts the
 * hunk out of it (`comments.ts`'s `hunkFor`), so what an agent is handed as
 * its own work is what git says, never text a device sent as if git had.
 */
export interface ReviewLine {
  /** The file, inside the task's tree, as git names it (`TreePath`). Read, never written. */
  path: string
  line: number
  /** Which side of the change the number counts on: a line taken out has only the old one. */
  side: 'new' | 'old'
  /** The commit it was written on, or `''` for the change as it stands. */
  commit: string
  /** Exactly what was typed. */
  words: string
}

/**
 * Every comment written on a task's change, sent to its agent as **one**
 * message: the Desk's Send all. A message into a running conversation, like
 * `steer` — or, where its agent has stopped and was told something before, the
 * message it is opened again with, where it left off (`reopen`); never the
 * first thing an agent is told. What the message says is `@tade/app`'s
 * `comments.ts`, the same as the window's own Send.
 */
export interface ReviewCall extends Target {
  comments: readonly ReviewLine[]
}

/**
 * One comment on a passage of a document a task produced: the text the person
 * selected on the page, as the page drew it, and what they wrote about it.
 * Quoted to the agent as their selection (`comments.ts`'s `forDocument`), and
 * never as the document's own bytes.
 */
export interface Passage {
  passage: string
  /** Exactly what was typed. */
  words: string
}

/**
 * Every comment written on the passages of one document, sent to the task that
 * wrote it as **one** message: the document pane's Send all. A message into a
 * running conversation, or the one a stopped agent is opened again with, as
 * `review` is. The document is named as its row names it, and `written` is the
 * writing the page was showing (`DocumentIn.at`): written again since, the
 * passages may not be in it, and the act is refused.
 */
export interface AnnotateCall extends Target {
  name: string
  written: number
  passages: readonly Passage[]
}

/**
 * Where one piece of queued work goes in its project's queue.
 *
 * **Never a list.** It names the piece, the place it was seen at and the one it
 * goes before; the order itself is computed at the machine out of the queue as
 * it stands. `from` is what makes a replay safe: moved, it is not there any
 * more, and neither is it once anything before it has started or been moved.
 */
export interface PlaceCall extends Target {
  from: number
  /** The piece it goes before, in the same project, or `''` for the end. */
  before: string
}

/** One choice about queued work: the queue's own words, for one task. */
export interface QueueCall extends Target {
  change: QueueAsk
  size?: TaskSize
}

/**
 * What a device may ask of queued work.
 *
 * `pause`, `resume`, `start` and `wait` are `QUEUE_CHANGES`' own words for one
 * piece of work, and they are *choices written down* — what starts is still
 * `readyToStart`'s to decide, and a paused or parked task that this says
 * `start` about still does not start. `first` is `order` with the list
 * computed at the machine out of the queue as it stands, because a list of
 * task ids in a body is the one shape that could reorder work in a project
 * this device may not see.
 *
 * Pausing or resuming a whole project's queue is a verb of its own (`queues`),
 * because it names no task: what it echoes is the queue's own revision
 * (`queueRev`), which counts every time the whole of it was paused or resumed —
 * so a replay of one is told from a fresh ask, as `projectRev` tells a close.
 */
export const QUEUE_ASKS = ['pause', 'resume', 'start', 'wait', 'first'] as const
export type QueueAsk = (typeof QUEUE_ASKS)[number]

/** Mark a task finished by hand, which is the one rule nothing derives. */
export interface DoneCall extends Target {
  /**
   * That somebody meant it.
   *
   * `true` and nothing else parses, so there is no body shape that means *do
   * not*: a field that could be `false` would be a confirmation a client
   * sends by accident and a reviewer reads as checked. The page's own second
   * tap is the other half, and neither stands in for the other.
   */
  confirm: true
  /** What it finished as, in the person's own words. Verbatim, bounded. */
  summary: string
}

/**
 * Stop a task's agent: its lane ends, and the lane's spec, the conversation,
 * the branch and the worktree all stay.
 *
 * **What it assumes is named twice, and both are in `was`.** That an agent is
 * running (`TaskFacts.lane`), and *which* one — the number of times an agent
 * has been started on this task (`TaskFacts.starts`). The second is what makes
 * a replay safe: stop, open it again, and a captured stop sent after its
 * receipt is gone meets a count that has moved, rather than stopping the agent
 * somebody opened since.
 */
export interface StopAgentCall extends Target {
  /**
   * That somebody meant it, for the reason `DoneCall` carries one. Stopping is
   * undone by `reopen`, but what the agent was in the middle of is not — a
   * turn cut off is a turn somebody has to ask for again.
   */
  confirm: true
}

/**
 * Start a task's agent: the window's own Start agent. Where one ran before it
 * comes back where it left off; where none ever did, one starts on what the
 * task already says. **Nothing is said to it either way** — there is no field
 * for an opening instruction, so what it works on was decided at the machine.
 */
export interface StartAgentCall extends Target {
  size?: TaskSize
  /**
   * "Start fresh": a new conversation for the same task and branch, its old one kept whole and
   * set aside — for a saved conversation that cannot be resumed. Told why and what is committed;
   * nothing a device typed.
   */
  fresh?: true
}

/**
 * Close a task's agent for good: the window's Remove agent — its agent
 * stopped, the task off the list, and its worktree and branch with it.
 *
 * The one verb here that **deletes** something, so it takes two presses and a
 * literal, and names
 * what it loses in its answer.
 */
export interface RemoveAgentCall extends Target {
  confirm: true
}

/** What a task's agent is called, in the person's words. Kept verbatim, bounded. */
export interface RenameAgentCall extends Target {
  title: string
}

/**
 * Switch a running agent to another model, as its harness names it.
 *
 * The id is one its own harness offered (`AgentMenuIn.choices.model`), and
 * the window asks the harness to resolve it again at the act: another
 * harness's model is no model at all to this one.
 */
export interface ModelAgentCall extends Target {
  model: string
}

/** How hard a running agent thinks, one of the levels its harness offers. */
export interface ThinkingAgentCall extends Target {
  level: string
}

/**
 * Run an agent as another account of its harness, by the account's **name**
 * — never a credential — or `''` for the harness's own sign-in. Its
 * conversation goes with it and a running one starts again there.
 */
export interface AccountAgentCall extends Target {
  account: string
}

/**
 * A person's "+$10" (design §12.4): what a task's agent may spend in its whole
 * life raised by `RAISE_USD`, handed to its running agent's box. **No amount
 * in it**: a device asks for one more step, never for a figure.
 */
export interface BudgetAgentCall extends Target {
  /**
   * Let it make `RAISE_CALLS` more model calls past the give-up cap rather than spend more: what
   * lifts a task its box stopped at its call cap. Still no figure in it.
   */
  calls?: true
}

/** What one "+$10" raises a task's budget by, in dollars. */
export const RAISE_USD = 10

/** What a project-wide act was about, and what the caller had seen. */
export interface ProjectTarget {
  /** The project's name, which is the per-project scope boundary itself. */
  project: string
  /** The project's own revision, as the screen was drawn (`projectRev`). */
  was: string
}

/**
 * Take a project off Tade's list. **Nothing is deleted and nothing stops.**
 *
 * The window's own close, from away: the folder, its history, every branch and
 * worktree, the task files and the journal all stay, and an agent working in
 * it goes on working. What goes with the project's line is its own settings,
 * and opening it again puts back where it lives and nothing else of them —
 * which is said where somebody decides, not left to be found.
 */
export interface CloseProjectCall extends ProjectTarget {
  /** That somebody meant it: what it costs is that nothing here draws its work until it is back. */
  confirm: true
}

/**
 * Put work in a project's queue, in the person's own words.
 *
 * What it assumes is that the project is still the one on the screen (`was`,
 * `projectRev`), and that this press has not made work already: `asked` is the
 * press's own key, written on the task's line in the journal, so the same press
 * sent again after its receipt is gone finds its work made and makes no second.
 */
export interface AddCall extends ProjectTarget {
  /** Verbatim and bounded: what the agent is asked, and the task's own words. */
  words: string
  asked: string
  /** The labels a machine must carry to run it (`TaskFile.needs`); none unless said. */
  needs?: readonly string[]
}

/**
 * Pause a project's whole queue, or run it again: nothing new starts by itself,
 * and whoever is working keeps working. `was` is the queue's own revision.
 */
export interface QueuesCall extends ProjectTarget {
  change: 'pause' | 'resume'
}

/** Pause one schedule or watch, or turn it back on. `was` is its own revision. */
export interface ClockCall extends ProjectTarget {
  /** The schedule, by the id its row carries. */
  clock: string
  change: 'pause' | 'resume'
}

/** What may be decided about a document, as a page's three buttons say it. */
export const DECISIONS = ['answer', 'approve', 'nothing'] as const
export type Decision = (typeof DECISIONS)[number]

/**
 * Decide about a document: the person's own decision, written down as theirs
 * and as `tade_document_triage` writes one. `was` is the document's own
 * revision, so what is decided is what was read. `answer` says the words to its
 * agent first; `approve` is what work planned to wait for it starts on.
 */
export interface DecideCall extends ProjectTarget {
  /** The task that produced it, in this project, and the name its row carries. */
  task: string
  name: string
  decision: Decision
  /** Verbatim and bounded; empty where a button alone says it. Never for `answer`. */
  said: string
}

/** Run the checks of a project's checkout, or of one task's own tree. */
export interface CheckCall extends ProjectTarget {
  /** The task, or the empty string for the project's checkout. */
  task: string
}

/** What an override covers, in the words the record of one already has. */
export const OVERRULES = ['next push', 'this task', 'this project'] as const
export type Overrule = (typeof OVERRULES)[number]

/** Let a push past a red check, for a reason. The check stays red. */
export interface OverruleCall extends ProjectTarget {
  task: string
  scope: Overrule
  /** How long it lasts; nought for the next push alone. */
  hours: number
  /** Why, verbatim. */
  reason: string
}

/** Merge one review of a project's own repository. `was` says which commit was read. */
export interface MergeCall extends ProjectTarget {
  review: number
}

/**
 * Write a comment on one review of a project's own repository, or a reply inside
 * one of its conversations. `was` says what the screen showed (`sayRev`): the
 * review, the conversation, and the account it goes out as.
 */
export interface CommentCall extends ProjectTarget {
  review: number
  /** The conversation, by the forge's own id, or the empty string for all of it. */
  thread: string
  /** The account the screen said it goes out as. Refused where it is another. */
  as: string
  /** What the person typed, sent as it is. */
  words: string
}

/** All of one file, written where it is still what was opened: `was` is its blob's id. */
export interface SaveCall extends ProjectTarget {
  /** The task whose tree it is in, or the empty string for the project's checkout. */
  task: string
  /** Inside that tree, as `TreePath` takes one. */
  path: string
  /** All of it, its lines ending `\n`. */
  text: string
}

/**
 * Where one task's agent stands, as its lane says.
 *
 * `stopped` is a lane the registry kept with its spec — closed on purpose,
 * ended by itself, or lost with a window — and is what `reopen` brings back.
 * `none` is a task no agent has run on, which `start` starts and `reopen` never does.
 */
export const AGENT_LANES = ['none', 'running', 'stopped'] as const
export type AgentLane = (typeof AGENT_LANES)[number]

/**
 * What a project's own revision is made of: one field per thing a verb
 * assumes, for `TaskFacts`' reason.
 */
export interface ProjectFacts {
  /** Whether it is on Tade's list. `close` needs it there and `open` needs it gone. */
  open: boolean
  /**
   * How many times where it lives has been written, out of the journal.
   *
   * The project's generation, and the one thing that tells a replay from a
   * fresh ask: close it, open it again, and a captured close meets a count
   * that has moved. A fold, never a tally — it is as many as the journal still
   * remembers.
   */
  changes: number
}

/** A project's revision: the same rule on the row and at the act, like `taskRev`. */
export function projectRev(facts: ProjectFacts): string {
  return [
    `o${facts.open ? 1 : 0}`,
    `c${Math.min(Math.max(Math.trunc(facts.changes), 0), 99_999)}`,
  ].join('.')
}

/**
 * Where an act came from, carried **into** the thing that does it.
 *
 * **Not a prompt line and not a convention: an argument.** What it
 * answers: a sentence telling a model that a request came
 * from a phone is information, and the enforcement has to be code the model
 * cannot talk its way past. The same holds one layer down for the journal: a
 * remote park recorded as `you` would make `historyFrom` count it as the
 * person's own doing, and would make a later `namedBy` look at a line nobody
 * said. So provenance is a parameter of every verb, the local path says
 * `local` with the same type, and `byOf` is the one place either becomes a
 * word in a record.
 *
 * **It is `@tade/core`'s `Who`**, re-exported under the name every call site
 * here already uses. It moved because the orchestrator needs the same fact
 * about the same two doors — a turn from away has a provenance exactly as an
 * act does — and `@tade/core` cannot import this package: the arrow goes the
 * other way. Two spellings of *who asked* is the failure this type exists to
 * prevent.
 */
export type From = Who

export { byOf }

/**
 * The verbs, one method each.
 *
 * **A method that does not exist cannot be reached** — by a bug, by a stolen
 * session, or by a route somebody added in a hurry. Every method here owes the
 * same three things, and they are the window's rather than the gate's because
 * only the window can do them:
 *
 * 1. **re-check the state at the moment of the act**, against `was`, and
 *    refuse with what is actually true (`Moved`);
 * 2. **do it atomically**, as atomically as the thing allows, with the honest
 *    limit written down rather than implied away (`parked.ts`);
 * 3. **carry `from` into the record** — a remote act is `device <id>` and
 *    never `you`, and never a `said` line.
 */
export interface WebActing extends PressActing {
  /**
   * Whether acting is still unlocked, read **at the act**.
   *
   * A function and not a flag: the route table was built when the window
   * started, and a person who turns the setting off wants that to mean
   * something before they next restart. The asymmetry is deliberate and is in
   * the setting's own words — turning it on waits for a restart, turning it
   * off is now.
   */
  unlocked(): boolean
  park(call: ParkCall, from: From): Promise<Outcome>
  answer(call: AnswerCall, from: From): Promise<Outcome>
  steer(call: SteerCall, from: From): Promise<Outcome>
  hurry(call: HurryCall, from: From): Promise<Outcome>
  /** Send the comments written on a task's change to its agent, as one message. */
  review(call: ReviewCall, from: From): Promise<Outcome>
  /** Send the comments written on a document's passages to the task that wrote it, as one message. */
  annotate(call: AnnotateCall, from: From): Promise<Outcome>
  queue(call: QueueCall, from: From): Promise<Outcome>
  done(call: DoneCall, from: From): Promise<Outcome>
  stop(call: StopAgentCall, from: From): Promise<Outcome>
  close(call: CloseProjectCall, from: From): Promise<Outcome>
  start(call: StartAgentCall, from: From): Promise<Outcome>
  remove(call: RemoveAgentCall, from: From): Promise<Outcome>
  rename(call: RenameAgentCall, from: From): Promise<Outcome>
  model(call: ModelAgentCall, from: From): Promise<Outcome>
  thinking(call: ThinkingAgentCall, from: From): Promise<Outcome>
  account(call: AccountAgentCall, from: From): Promise<Outcome>
  budget(call: BudgetAgentCall, from: From): Promise<Outcome>
  place(call: PlaceCall, from: From): Promise<Outcome>
  add(call: AddCall, from: From): Promise<Outcome>
  queues(call: QueuesCall, from: From): Promise<Outcome>
  clock(call: ClockCall, from: From): Promise<Outcome>
  decide(call: DecideCall, from: From): Promise<Outcome>
  check(call: CheckCall, from: From): Promise<Outcome>
  overrule(call: OverruleCall, from: From): Promise<Outcome>
  merge(call: MergeCall, from: From): Promise<Outcome>
  comment(call: CommentCall, from: From): Promise<Outcome>
  /** Write all of a file, where it is still what was opened. */
  save(call: SaveCall, from: From): Promise<Outcome>
  set(call: SetCall, from: From): Promise<Outcome>
  note(call: NoteCall, from: From): Promise<Outcome>
  tool(call: ToolCall, from: From): Promise<Outcome>
  update(call: UpdateCall, from: From): Promise<Outcome>
  /** Reload Tade itself, only through the owner's device gate (`ownerOnly`). */
  reload(call: ReloadCall, from: From): Promise<Outcome>
  chat(call: ChatCall, from: From): Promise<Outcome>
  open(call: OpenCall, from: From): Promise<Outcome>
  /** Turn an extension or a tool server on, where all of it was shown. */
  enable(call: ToolCall, from: From): Promise<Outcome>
  /** Begin the browser sign-in of a tool server that has none kept. */
  connect(call: ConnectCall, from: From): Promise<Outcome>
  /** Remove a custom off tool server and its kept credentials, only for the owner. */
  delete(call: DeleteCall, from: From): Promise<Outcome>
  agent(call: AgentCall, from: From): Promise<Outcome>
  timer(call: TimerCall, from: From): Promise<Outcome>
  retell(call: RetellCall, from: From): Promise<Outcome>
  branch(call: BranchCall, from: From): Promise<Outcome>
}

/** One setting, by its dotted name, and what it should be. Empty puts it back. */
export interface SetCall {
  was: string
  setting: string
  value: string
}

/** One note: added, said again, given a headline, or taken back. */
export interface NoteCall {
  was: string
  change: 'add' | 'words' | 'headline' | 'forget'
  note: string
  words: string
  scope: string
}

/** An extension or a tool server, turned off: turning one on is at the machine. */
export interface ToolCall {
  was: string
  kind: 'extension' | 'server'
  name: string
}

/** A tool server that signs in through a browser, by name; `was` is whether it had a sign-in. */
export interface ConnectCall {
  was: string
  name: string
}

/** A custom off tool server removed after its exact deletion was shown. */
export interface DeleteCall {
  was: string
  name: string
  confirm: true
}

/** Whether a tool server has a sign-in kept, in the word a Connect press's `was` carries. */
export const signedRev = (signedIn: boolean): string => (signedIn ? 'signed' : 'unsigned')

/** `check`, `all`, or one program's command. */
export interface UpdateCall {
  was: string
  what: string
}

/** Reload Tade on the code on disk now. `was` and `stops` name the terminals shown. */
export interface ReloadCall {
  was: string
  /** How many terminals the device was told would close. */
  stops: number
  /** False asks for the warning; true is the one confirmation tap. */
  confirm: boolean
}

/** A chat opened with a harness, brought back or closed, by the list's own key. */
export interface ChatCall {
  was: string
  change: 'open' | 'bring' | 'close'
  chat: string
}

/** A folder, and what to call it; `create` makes one where nothing is there. */
export interface OpenCall {
  was: string
  path: string
  name: string
  create: boolean
}

/** A new agent in a project. The press's own key is what makes it once. */
export interface AgentCall {
  project: string
  was: string
  words: string
  key: string
  size?: TaskSize
}

/** One schedule or watch: run now, called something else, removed, or a watch made loud or quiet. */
export interface TimerCall {
  project: string
  was: string
  clock: string
  change: 'run' | 'rename' | 'remove' | 'size' | 'loud' | 'quiet'
  name: string
  size?: TaskSize
}

/** One queued piece: what its agent is told, or what it waits for. */
export interface RetellCall {
  project: string
  was: string
  task: string
  change: 'told' | 'waits'
  words: string
}

/** The branch of an agent that has a folder of its own, renamed. */
export interface BranchCall {
  project: string
  task: string
  was: string
  change: 'rename'
  branch: string
}

/** That the thing moved on since the caller looked. Thrown by a verb. */
export class Moved extends Error {
  /** What is true now, so the page can draw the truth rather than an error. */
  readonly rev: string
  /** What the page is told of it, where the thrower wrote a sentence for it; else `gone`'s own. */
  readonly told: string | undefined

  constructor(said: string, rev: string, told?: string) {
    super(said)
    this.name = 'Moved'
    this.rev = rev
    this.told = told
  }
}

/** That the thing the act names is not there at all. Thrown by a verb. */
export class NotThere extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'NotThere'
  }
}

/**
 * That the verb exists and this device may not have it for *this* target.
 *
 * A refusal about *who* is asking that the gate could not make: a machine link
 * an older Tade made, or a device no longer paired (`armOf` in the window's
 * `web-asking.ts`). `out_of_scope` and not a `404`, because the honest answer
 * is that this one may not, rather than that there is nothing there.
 */
export class OutOfScope extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'OutOfScope'
  }
}

/** That the command an answer allows was not sent whole to this device. Thrown by an act. */
export class NotWhole extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'NotWhole'
  }
}

/** That this is done at the machine: not all of it can be shown on a device. Thrown by an act. */
export class AtMachine extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'AtMachine'
  }
}

/**
 * That it was started and nobody knows how it ended. Thrown by an act, and
 * answered `unsure`: its key never runs again, and nothing tries a second time.
 */
export class Unsure extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'Unsure'
  }
}

/**
 * That what was sent is longer than one act may carry.
 *
 * `too_big`, and the bound it is over is `BOUNDS`' — which is about a
 * *sentence* and not about a socket: `readBody`'s cap is the one that keeps a
 * request from being a denial of service, and this is the one that keeps an
 * append to a task's context from being an agent's instructions rewritten from
 * away. **Never a truncation**: half of what somebody wrote, written down
 * verbatim, is a lie about what they said.
 */
export class TooMuch extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'TooMuch'
  }
}

/**
 * That the verb exists, the device may have it, and **this harness cannot do
 * it** — or there is nothing there to do it to.
 *
 * The one refusal whose answer is `not_offered`: a `404` with the same
 * sentence a path nobody built gets. The page is not supposed to reach this at
 * all — a task row carries what may be asked of it and what may not, with
 * the harness's own `why` (`Cannot` below), so an inert control is never drawn
 * — and the honest answer to a crafted call for something this harness has
 * no way of doing is that there is nothing here by that name.
 */
export class NotOffered extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'NotOffered'
  }
}

/**
 * What may be asked of one task right now, and how it would happen.
 *
 * **The away view's own words, not a harness's.** `Support` is
 * `@tade/harnesses-core`'s vocabulary for the same question and this package
 * does not borrow it (R2): the window maps one onto the other, so a harness
 * gaining a fifth kind of support is a change in one place and not a new word
 * on the wire.
 *
 * `reopen` is the one that is not a harness's: what is sent opens a stopped
 * agent again where it left off, as its message — said of the comments a
 * person sends a task whose agent was told something before (`ableOn`).
 */
export const HOWS = ['now', 'next-turn', 'restart', 'reopen'] as const
export type How = (typeof HOWS)[number]

/** One verb this task can be asked for, and when it would take effect. */
export interface Can {
  verb: string
  how: How
}

/**
 * One verb this task **cannot** be asked for, and why not.
 *
 * Named rather than passed over in silence, which is the rule the checks
 * reading already follows: what Tade cannot do is *said*, so the failure mode
 * is "the page told you this harness has no way to steer" rather than a
 * control that does nothing or an absence that reads as a bug. The sentence is
 * the harness's own `why` where it has one, and Tade's own where the reason is
 * Tade's — either way it is a sentence somebody wrote.
 */
export interface Cannot {
  verb: string
  why: string
}

/**
 * How much free text one act may carry, per verb.
 *
 * Bounded here rather than at the body reader, because the body's own cap
 * (`readBody`) is about a socket and these are about a *sentence*: a note is
 * something somebody typed on a phone, and a context block that was pages long
 * would be an agent's instructions rewritten from away under the heading of an
 * addition. Over the bound is `too_big` and never a silent truncation —
 * cutting somebody's words in half and writing them down verbatim is the one
 * thing a note may never be.
 */
export const BOUNDS = {
  /** A message into a running turn. Longer than a sentence, shorter than a brief. */
  said: 2_000,
  /** A note, told rather than derived. */
  text: 4_000,
  /** What a task finished as. A headline, not a report. */
  summary: 500,
  /** What an agent is called. A name, not a description. */
  title: 200,
  /** Work put in a queue: a brief, as long as one handed over may be (`TAKE_WORDS_MOST`). */
  words: 8_000,
  /** Why a red check was overruled: what is failing, and why it is not this work's. */
  reason: 1_000,
  /** A comment on a review. */
  comment: 10_000,
  /**
   * Every comment on the lines of one change, sent together (`review`): their
   * words, all of them. Each is one `said` at most, and there are at most
   * `REVIEW_MOST` of them, so a review is a few screens and never a brief.
   */
  review: 8_000,
} as const

/** How many lines of one change may be commented on and sent together. */
export const REVIEW_MOST = 50

/**
 * Every comment on the passages of one document, sent together (`annotate`):
 * their passages and their words, all of them. At most `REVIEW_MOST` of them,
 * each passage at most `BOUNDS.said` and its words the same.
 */
export const ANNOTATE_MOST = 16_000

/**
 * What a task's own revision is made of: **one field per thing a verb
 * assumes**, and nothing else.
 *
 * The rule for what belongs here is exactly that. A field no verb depends on
 * would refuse perfectly current acts every time a figure moved; a thing a
 * verb assumes and that is *not* here is a replay nothing refuses. Each line
 * below names the verb that needs it, which is how the next one gets added
 * honestly — and adding one changes every screen's value at once, so every act
 * in flight at that moment gets a `gone` and redraws. That is the right
 * failure for a deploy and the reason this is one function rather than a
 * convention.
 *
 * **Readable rather than hashed.** A digest would be shorter and would also
 * mean two different worlds could agree by collision, and the one thing a
 * revision decides is whether somebody's screen was telling the truth. What
 * cannot be said in a field this small is named in the act instead:
 * `AnswerCall.approval` carries the approval's own id, because *an approval is
 * waiting* and *this* approval is waiting are different facts.
 */
export interface TaskFacts {
  /** The told fact out of the task file, never `state === 'parked'`. `park`. */
  parked: boolean
  /** Whether an approval is waiting at all. `answer`. */
  approval: boolean
  /** Whether its agent asked something and is waiting. `steer`. */
  question: boolean
  /** How many agents are on it. A steer needs one; a start must not find one. */
  agents: number
  /** Whether the journal already says it is finished. `done`. */
  finished: boolean
  /** `QueueState`'s own word, or the empty string where it is not queued. `queue`. */
  queue: string
  /**
   * Its agent's own lane, never the count above. `stop` needs one running and
   * `reopen` one stopped.
   *
   * Not `agents`, because that counts *signals* — a stopped lane is one, and a
   * session somebody started outside Tade is another — so a task whose agent
   * was stopped an hour ago still has a count of one.
   */
  lane: AgentLane
  /** How many times an agent was started on it, out of `run_started`. `stop`, `reopen`. */
  starts: number
}

/** Nothing is waiting, nothing is running, and it is not queued work. */
export function noFacts(): TaskFacts {
  return {
    parked: false,
    approval: false,
    question: false,
    agents: 0,
    finished: false,
    queue: '',
    lane: 'none',
    starts: 0,
  }
}

/**
 * A task's entity revision: short, opaque, and the same rule on both sides.
 *
 * The projection writes it onto every row and a device echoes it back as
 * `was`; the window builds it again out of the file and its own live state at
 * the moment of the write and refuses a mismatch. One function, so the two
 * cannot drift — two spellings of this would be a comparison that is always
 * true or always false, and neither failure would look like one.
 *
 * The letters are not vocabulary and nothing reads them back: it is a value to
 * echo, not a value to parse. What they buy over a digest is that a test can
 * say which fact moved, and that two worlds cannot agree by accident.
 */
export function taskRev(facts: TaskFacts): string {
  return [
    `p${facts.parked ? 1 : 0}`,
    `a${facts.approval ? 1 : 0}`,
    `q${facts.question ? 1 : 0}`,
    // Capped, because a count in a revision is about *whether what you saw is
    // still true* and a task with nine agents and one with ten are the same
    // answer to every verb here.
    `g${Math.min(Math.max(Math.trunc(facts.agents), 0), 9)}`,
    `f${facts.finished ? 1 : 0}`,
    `k${facts.queue || 'none'}`,
    `l${facts.lane}`,
    `r${Math.min(Math.max(Math.trunc(facts.starts), 0), 99_999)}`,
  ].join('.')
}

/** The project half of a task id, which is the per-project scope boundary. */
export function projectOf(task: string): string {
  const cut = task.indexOf('/')
  return cut <= 0 ? '' : task.slice(0, cut)
}

/** The scope each verb needs, for anything that wants to ask without the table. */
export type Needs = Scope
