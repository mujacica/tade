import type {
  IntakeCandidate,
  IntakeReceipt,
  IntakeSource,
  LookTrouble,
  WatchDoorbell,
} from '@tade/core'
import type { DescribeRequest, Section } from './describe.ts'
import type { ExtensionContext, ExtensionWorkbench, JsonSchema, Link, ProjectRef } from './port.ts'

// The watch half of the port: a cheap look on a clock, what it finds, and the
// two things that may be asked about one finding afterwards.
//
// Its own file because it is a port within the port — a watch has its own
// context, its own answer shape, its own conformance section and its own three
// optional capabilities — and because `port.ts` reached the size a file is
// allowed to be. The arrow is types only, both ways, so nothing is imported at
// runtime and nothing is evaluated in either order.
//
// **Three capabilities, each honoured by absence.** A watch that does not say
// `intake` is an ordinary watch and no rule about grants, revisions or
// approvals applies to it. One with no `agent` has nothing to start work on and
// says so. One with no `reply` has no path back to its source at all — which is
// a stronger guarantee than a flag that disables one, and is the same argument
// the away view makes about its own missing methods.

/** Something a watch found: what it is, and a key that stays the same every time it is found. */
export interface Finding {
  key: string
  title: string
  /**
   * The keys of the other things this one finding stands for, where a watch
   * found several that are one piece of work — 21 Sentry issues out of one
   * trace are one freeze. Each is written down as found with it, so none is
   * offered again on its own, and the finding is new while any of them is.
   */
  covers?: readonly string[]
  /** More about it, for the agent that starts on it: written into its context. */
  detail?: string
  /**
   * Where it is the orchestrator's to decide rather than the person's to be
   * told: what each answer does, in words it can act on. It is then told this
   * finding with its `detail`, and never to put it to the person first.
   */
  yours?: string
  links?: readonly Link[]
  /**
   * What arrived from outside this machine, where this finding is one: the
   * request, who the source says asked, and where the exact bytes are.
   *
   * **Declared, never sniffed.** A watch that sets this is an intake source and
   * says so in `intake` as well; one that does not is an ordinary watch and
   * every rule about grants, approval, revisions and re-checks is simply absent
   * for it — which is why the existing watches keep their keys and their
   * behaviour without opting into anything.
   *
   * It carries no grant and no template, deliberately: a caller-chosen grant is
   * no grant, and a caller-chosen template is the hole that makes one
   * dangerous. Both are the owner's config's, filled in here.
   */
  intake?: IntakeCandidate
}

/** Whether a finding is still worth starting work on, asked at the moment it would start. */
export type Recheck =
  /** It is, and nothing has changed that matters. */
  | { still: true }
  /** It is not, in a sentence a person reads: closed, reassigned, relabelled, rewritten. */
  | { still: false; because: string }

/**
 * One of the statuses a source may be told, which are the only things a reply
 * ever says.
 *
 * **What is not in it is the capability.** There is no field for a label, an
 * assignee, a state, a milestone, a channel, a recipient or a reaction, and no
 * second method beside `reply` — so there is no route by which Tade closes,
 * assigns, labels, merges or deletes anything at a source, and none by which
 * it messages anywhere a finding did not come from. That is enforcement by
 * absence rather than a list of forbidden verbs: a transport cannot be asked
 * for what cannot be said.
 */
export interface ReplyRequest {
  /** The finding's key, so a watch can find the thing again at the source. */
  key: string
  /** The sentence to post, which Tade generated. Never a word an agent wrote. */
  say: string
  /**
   * Tade's own stable marker for this one status about this one request —
   * `tade:cli:req-7:accepted` — the same marker every time it is tried.
   *
   * **This is what makes a post idempotent across a crash.** A window that
   * died between posting and writing the line comes back with the status due
   * again and hands over the same marker; a transport that recognises it
   * answers `already` and creates nothing. It is for the transport's own
   * bookkeeping and **need not be posted**: putting Tade's machinery into the
   * visible text of somebody's issue is the disclosure the rest of this is
   * careful about.
   */
  mark: string
}

/**
 * What came of posting one status, as the transport that posted it says.
 *
 * The domain's own type (`IntakeReceipt`, `@tade/core`), named here in the
 * port's words: the same answer is written down by the workbench, which knows
 * nothing about extensions, so one definition serves both rather than two
 * shapes that have to agree.
 *
 * `posted` is the source's own id for whatever was created. `already` is that
 * this exact status was there and nothing was created — the answer to a crash
 * after a post, asked again with the same `mark`; a transport that cannot tell
 * says nothing rather than guessing. `revision` is where the source's own
 * revision moved to, and **any source whose revision moves when something is
 * posted to it owes that answer**: a GitHub issue's `updated_at` moves for a
 * comment, a moved revision is how Tade notices an edit, so a status going out
 * would otherwise read on the next look as somebody having rewritten the
 * request and would put back an approval a person had just given.
 */
export type ReplyReceipt = IntakeReceipt

/**
 * A look that could not reach the host it needs: nothing came back at all.
 *
 * Thrown by a watch instead of an ordinary error, and read by the one thing
 * that is allowed to have an opinion about connectivity — the scheduler's own
 * reach for a network. It names the host so that reach can ask about that
 * host, and the hosts it asks about are only ever ones a watch already needed.
 *
 * **Only for nothing coming back.** A 404, a 500, an auth failure, a rate
 * limit or a provider saying no is an answer: something was reached, and one
 * endpoint being down is not the machine being offline. Those stay ordinary
 * errors and keep exactly the behaviour they have.
 */
export class Unreachable extends Error {
  /** The host that did not answer: `github.com`, `sentry.io`. */
  readonly host: string

  constructor(host: string, said: string) {
    super(said)
    this.name = 'Unreachable'
    this.host = host
  }
}

/**
 * What kind of trouble a look ran into, out of the error it threw.
 *
 * **Here, because this is where the one type that cannot be guessed lives.** A
 * look is written down by the window's own `catch` (`wire/schedules.ts`), and
 * what it has there is an error — so the classification happens at the only
 * moment anything knows, and `LookTrouble` carries it into the journal. The
 * alternative, a classifier over the `problem` sentence, is a second answer
 * that goes wrong the first time somebody rewords an error.
 *
 * **Three ways a connector can say which, in widening order of trust.**
 * `Unreachable` is this package's own type and means nothing came back at all.
 * A `trouble` field is a connector's own answer about its own provider —
 * `LinearError` carries one, with `ratelimited` among its words — and it is
 * read as a *word*, never as a class, so a connector that is not loaded here
 * cannot be `instanceof`-ed and does not have to be.
 * A `status` of `429` is HTTP's own answer and is the last resort. Everything
 * else is `refused` where something answered and `other` where nothing says.
 *
 * It never reads the message. A sentence containing "rate limit" is a sentence
 * about a rate limit, not a rate limit, and a look at a repository whose
 * README says so would be classified by its own content.
 */
export function troubleOf(err: unknown): LookTrouble {
  if (err instanceof Unreachable) return 'unreachable'
  const said = err as { trouble?: unknown; status?: unknown; resetsAt?: unknown }
  const trouble = typeof said?.trouble === 'string' ? said.trouble.toLowerCase() : ''
  if (trouble === 'ratelimited' || trouble === 'rate limited' || trouble === 'rate-limited') {
    return 'rate-limited'
  }
  if (trouble === 'network') return 'unreachable'
  if (trouble === 'auth' || trouble === 'forbidden') return 'refused'
  if (said?.status === 429) return 'rate-limited'
  if (typeof said?.status === 'number' && said.status >= 400) return 'refused'
  return trouble === '' ? 'other' : 'refused'
}

/**
 * When a spent budget is clear again, as the source itself said, or 0.
 *
 * `0` and not null, because that is the spelling `watchChecked` already writes
 * and `watchedFrom` already reads as *nobody said*. Read off the error for the
 * same reason the kind is: the connector is the only thing that saw the header.
 */
export function troubleUntil(err: unknown): number {
  const at = (err as { resetsAt?: unknown })?.resetsAt
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0
}

/** What a watch looks with. */
export interface WatchContext extends ExtensionContext {
  /** The project it watches. */
  watching: ProjectRef
  /**
   * What only an open window can do and see. A watch runs in one, so this is
   * normally there — but a look that cannot happen without it says so rather
   * than assuming it.
   */
  tade: ExtensionWorkbench | null
  /** What it was turned on with. */
  input: Readonly<Record<string, unknown>>
  /** Where its last look left off, as that look said; null the first time. */
  since: string | null
  /** When it was turned on, as an ISO time: what was already there then is not new. */
  turnedOn: string
  /**
   * What deliveries that rang its doorbell named and no look has read yet
   * (`HookAddress.item`), oldest first: things this look cannot see by
   * looking the way its clock does — a Notion page that changed. Ids,
   * never a word of the delivery, and read like anything else this look
   * reads: from the source, with its own credentials. Unsaid, there are none.
   */
  rang?: readonly string[]
  /**
   * Call one of a brokered MCP server's tools, by the name Tade gives it
   * (`mcp_github_list_notifications`), and have its answer's text — through
   * the host, as a caller of its own (`{ kind: 'watch' }`), so the broker's
   * gate holds at the moment of the call: a server turned off, a credential
   * gone, a tool outside its allow-list, and **anything the catalogue does not
   * say only reads** (`pollProblem`) is refused with why. Nothing else a watch
   * could call is reached this way. Absent where the window has no host to ask.
   */
  brokered?(tool: string, input: Readonly<Record<string, unknown>>): Promise<string>
  /**
   * Ask every extension that has one for its section of a review's description
   * (`describe.ts`), and what could not be asked. Minutes, so never awaited
   * inside a look. Absent where no extension here has one.
   */
  describing?(
    request: Omit<DescribeRequest, 'signal' | 'tade'>,
  ): Promise<{ sections: readonly Section[]; problems: readonly string[] }>
  signal: AbortSignal
}

/**
 * What wakes a watch on this machine (`ExtensionWatch.wokenBy`). Each list
 * names things of its own extension's or the journal's, never another
 * extension's: a watch says what makes *its* findings true.
 */
export interface WatchWokenBy {
  /** One of its own extension's tools answering without a throw: `jev_account`. */
  tools?: readonly string[]
  /** One of its own extension's watches finding something new, by id: `review`. */
  watches?: readonly string[]
  /** A journal line of one of these types: `task_done`. */
  events?: readonly string[]
}

/** An agent on one finding: what its task is called, what it is told, and what it reads first. */
export interface WatchAgent {
  title: string
  prompt: string
  context?: string
  links?: readonly Link[]
  /**
   * That this work needs a tree nobody else is in — a worktree and a branch of
   * its own — whatever the project says about where its agents work.
   *
   * For work whose whole shape is rewriting files that cannot be shared: a
   * dependency bump is one set of manifests, one install and one lockfile, and
   * two of those in one tree is two installs racing each other with somebody
   * else's afternoon in between. Said by the watch rather than read off the
   * config, because what a project answers is about *where agents work* and
   * this is about *what this work does*; `workspaceFor` stays the one reader of
   * the first question.
   *
   * It may only ever **narrow** where work goes. There is no value here that
   * puts work into a shared checkout a project did not already say to use, so a
   * watch cannot reach past somebody's setting into a tree other agents are in.
   * Honoured where a finding becomes work (`watchFound`) and where an extension
   * starts an agent itself (`ExtensionWorkbench.startAgent`).
   */
  alone?: boolean
  /**
   * Where that tree begins, as the project's own repository names a ref —
   * `origin/feat/x` — when the work is a change to one branch rather than new
   * work beside the base: a review that conflicts, merged into from its head.
   *
   * Only with `alone`, because a shared checkout begins wherever that checkout
   * is and moving it would move everybody in it. Read when the work starts
   * (`startFrom`), so a ref that has gone by then holds the work with why
   * rather than starting it somewhere else; anything it waits on decides only
   * when. The watch fetches the ref before it says it, because nothing at the
   * start does.
   */
  from?: string
  /**
   * That this work is always a proposal: made **parked** and put to the
   * orchestrator to decide (`decideProposal`), even where the schedule says
   * `decides: itself` — so it is never started by the schedule's own rule.
   *
   * For work that must be decided before it is anybody's: a judge may only
   * ever add caution, and a check proposed because the same mistake was made
   * twice (`jev.mistakes`) changes how a project checks itself. Like `alone`,
   * it may only ever **hold**: there is no value here that starts work a watch
   * would otherwise have made, so a watch can make work wait and never hurry
   * it. Decided like any watch's proposal, and not a person's to pick up —
   * work from outside this machine is the one that waits on them (`takeIntake`).
   * Honoured where a look's findings become work (`actOnFound`).
   */
  parked?: boolean
  /**
   * The task this finding is about, where it is one already here — a review
   * an agent opened, carrying its `Tade-Task:` — whose agent is told it
   * rather than a new one being started (Tade Server design §8.3: a comment
   * or a red check on Tade's own review resumes the task that opened it).
   *
   * Only ever a preference, and it may only **add** to that task: its agent is
   * told the finding as material, put in its context file, and opened again
   * where it stopped. A task that is finished, gone, or whose agent cannot be
   * reached or opened again is not resumed, and the finding becomes ordinary
   * work instead — so nothing a watch finds is lost to a task that was not
   * there. Never for work from outside this machine, whose grant decides.
   */
  resumes?: string
}

/**
 * Work an extension can watch for: a cheap look, on a clock, at whether there
 * is anything to do — and what an agent is told about each thing it finds.
 *
 * Nothing is watched until someone turns it on, which makes it a schedule like
 * any other: paused, renamed or removed the same way. Tade keeps where each
 * look left off and every key it has found, so a watch keeps nothing itself and
 * one finding never starts two agents.
 */
export interface ExtensionWatch {
  /** Its name in the extension: `new-errors`. Turned on, it is `<extension>.<id>`. */
  id: string
  title: string
  /** What it looks for and what it starts, in a sentence. */
  means: string
  /** How often it looks unless told otherwise, as a schedule says it: `30m`, `1h`, `1d`. */
  every: string
  /** What it can be turned on with, as a tool's parameters are said. Checked before it is. */
  input?: JsonSchema
  /**
   * What it is for, when somebody turns it on without saying: work started on
   * each finding (`agent`, the default), or the orchestrator told about it
   * (`ask`). A watch whose findings are about work already going — an agent
   * going in circles — has nothing to start, and says `ask`. Whoever turns it
   * on may still say otherwise, and a watch that offers no `agent` refuses
   * that rather than starting something it cannot describe.
   */
  offers?: 'ask' | 'agent'
  /**
   * On without anybody turning it on: the first look a window takes in a
   * project whose extension can look writes the schedule, once, and from then
   * on it is an ordinary schedule — listed, pausable, changeable, removable,
   * and removed it stays removed.
   *
   * A watch may only say this where being on costs nothing anybody has to
   * agree to: no key of somebody else's, no third party told anything, and a
   * look that finds nothing spends nothing. An extension that is not ready —
   * no key, turned off, broken — has no standing watch written at all, which
   * is what makes the no-key case exactly nothing rather than a schedule that
   * fails every ten minutes.
   */
  standing?: boolean
  /**
   * Whether a standing watch needs the project's `origin` remote. A project with
   * none gets no schedule for it: there is nothing outside this machine for
   * the watch to look at. Declared here, never guessed from the watch's id.
   */
  needsRemote?: boolean
  /**
   * How many agents one look starts, where two — the schedule's own default —
   * is the wrong number for this watch.
   *
   * Only ever a starting point: whoever turns a watch on may say otherwise, and
   * the schedule is what decides from then on. It bounds *agents started* and
   * nothing else: a look that tells (`found: 'ask'`) tells everything new it
   * found, in one message, because a ceiling on questions asked only meters a
   * backlog — fifty Jev findings sat for hours, eight told an hour, on
   * 2026-12-16. So a watch that offers `ask` leaves this alone.
   */
  most?: number
  /**
   * Whether its look reaches off this machine.
   *
   * Declared, never sniffed. With no network there is nothing for one of these
   * to look with, so the scheduler does not start it at all — no request, no
   * timeout, no red line, and where its last look left off is untouched, so
   * the first look once the network is back finds everything since. A watch
   * that reads this machine and nothing else says nothing here and keeps
   * looking through an outage, which is the point of telling them apart: an
   * agent going in circles is still going in circles with the wifi off.
   *
   * A watch that says this should also throw `Unreachable` when the host it
   * needs is the thing that did not answer, so that an outage which leaves the
   * interfaces up — a router whose own uplink is down — is found on the first
   * failed look rather than on every look all night.
   */
  network?: boolean
  /**
   * What it looks at: the repository as a service outside this machine sees
   * it — its forge, its tracker, its chat, its errors, its dependencies — or
   * this machine's own work. What it decides is whether a doorbell matched on
   * the project's repository may ring it (`doorbellShape`): only a watch about
   * the repository.
   *
   * Declared, never read off `network`: a judge reaches a model somewhere else
   * and reads this machine's agents. Unsaid is `machine`.
   */
  about?: 'repository' | 'machine'
  /**
   * What it finds is posted in its home thread and told to nobody: no message
   * to the orchestrator, no line on the strip, nothing in the Inbox. Its
   * thread's and its place's unread count is the whole of it, unless the
   * person made its automation loud or it proposes work (THREADS.md §3.8).
   * Only read where it tells (`found: 'ask'`): work proposed is a proposal.
   * Declared, never sniffed; unsaid, a look that tells tells the orchestrator.
   */
  quiet?: boolean
  /**
   * Look, and say what there is. No model: it runs on a clock, and a look that
   * finds nothing costs nothing. Nothing found is an empty list, never a throw;
   * it throws, with why, only when it cannot look at all. What it returns as
   * `since` is handed to its next look, which may find some of the same things
   * again: Tade knows which it has seen.
   */
  check(ctx: WatchContext): Promise<{
    found: readonly Finding[]
    since?: string
    /**
     * Why a look found nothing, in one sentence a person can act on —
     * `nothing pushed yet`, never a service's error string.
     *
     * A look that found nothing because everything is fine and a look that
     * found nothing because there was nothing to look at are opposite facts,
     * and `found: 0` says both. This is the second of them, and it is **not** a
     * problem: a look that could not look at all still throws. It is kept with
     * the look and said when it starts being true rather than at every look
     * while it stays true, so word it as a standing fact — a sha or a count in
     * it is a sentence that changes every look, which is a sentence that gets
     * said every look.
     */
    said?: string
    /**
     * Which of `ctx.rang` it read to the end, so its next look is not handed
     * them again. What it could not read — a thread past its ceiling, a rate
     * limit — it leaves out, and is handed it again.
     */
    read?: readonly string[]
    /**
     * In how many milliseconds a look could find what this one could not yet:
     * a change still settling, CI still running on a commit somebody waits on.
     * The window looks again then (`Wakes.after`), between one minute and an
     * hour, so a watch woken by events with an hourly sweep (`wokenBy`) still
     * looks while something it is waiting for is on its way — and only then.
     */
    again?: number
  }>
  /**
   * What an agent starting on one finding is told. Asked only for what work is
   * started on, so this is where anything slow to fetch about a finding belongs.
   * Left out by a watch that has nothing to start (`offers: 'ask'`), and then
   * nothing may be started on what it finds.
   */
  agent?(finding: Finding, ctx: WatchContext): Promise<WatchAgent> | WatchAgent
  /**
   * That this watch is an intake source, and which one.
   *
   * Declared rather than worked out from what it returns, so every rule about
   * grants, modes, revisions and re-checks can be asked of a watch *before* it
   * has looked — at the door that turns it on, in the conformance suite, and in
   * the window. A watch that says this must implement `recheck` and must put an
   * envelope of that source on every finding; one that says nothing is an
   * ordinary watch and nothing here applies to it.
   */
  intake?: IntakeSource
  /**
   * What makes it look now rather than at its next turn: a delivery from a
   * source outside this machine, to this machine's public name.
   *
   * **A doorbell, and the watch is still the door.** A delivery only wakes the
   * schedule; what is found is what `check` reads, under the grant, with the
   * keys Tade keeps — so nothing in a delivery can become work, and a watch
   * that says this changes nothing about what its look may do. Declared, never
   * sniffed: the window rings only what says so, and only for the kinds of
   * delivery named, matched on the input named or the project's repository.
   */
  doorbell?: WatchDoorbell
  /**
   * What on this machine makes it look now rather than at its next turn: the
   * moment what it looks for may have become true, where the clock is only
   * the net for whatever that misses.
   *
   * Like a doorbell it only wakes the schedule — the look is the ordinary
   * one, under the same keys, so a wake can never make a finding twice and
   * nothing about what it may do changes. A burst is one look: wakes a moment
   * apart are gathered, so what became true together is told together.
   * Declared, never sniffed; a schedule paused or turned off is not woken.
   */
  wokenBy?: WatchWokenBy
  /**
   * It is a gate on finished work (`@tade/core`'s `gate.ts`): while it is on in
   * a project and can look, a task there that finishes waits for its word
   * before it counts as finished. Declared, never sniffed: the window reads
   * this, never the watch's name. Its look must then say on every finished
   * task what it made of it (`ExtensionWorkbench.gate`), or each waits out
   * `GATE_PENDING_MS` for nothing.
   */
  gates?: boolean
  /**
   * Whether one finding is still worth starting work on, asked at the moment
   * the queue would start it.
   *
   * The precedent is `lookAtTrees`: what the plan guessed about the code is
   * checked against the tree at the moment of starting, "because that is the
   * moment it is true". There was no equivalent for the *thing the work is
   * about*, so a ticket closed, reassigned or rewritten five minutes ago still
   * started an agent — and for an issue resolved in Sentry while its task
   * waited in a queue, exactly the same.
   *
   * **It may only ever hold.** Nothing it answers can start work that the
   * queue's rules would not, and a watch that cannot reach its source throws
   * (`Unreachable` where nothing came back) rather than answering `still: true`
   * — an inaccessible source is a hold, never an assumption of permission.
   *
   * Required of a watch that declares `intake`, and perfectly reasonable for
   * one that does not: it is about findings, not about tickets, and nothing in
   * its shape uses an intake's vocabulary.
   */
  recheck?(finding: Pick<Finding, 'key'>, ctx: WatchContext): Promise<Recheck> | Recheck
  /**
   * Say one status back to where a finding came from.
   *
   * **A capability, honoured by absence**: a watch that does not implement this
   * has no reply path at all, which is a stronger guarantee than a flag that
   * disables one. What may be said is not this method's to choose — it is a
   * fixed set of sentences Tade generates, capped per request, and never a word
   * an agent wrote, a diff, a log line, a file name or anything out of a
   * private repository.
   *
   * It is also not enough on its own: a reply goes out only where the owner
   * granted `reply` for that source, which is a second act and never implied by
   * accepting work.
   *
   * **It must be idempotent for one `mark`.** Asked twice with the same marker
   * it creates one status and the second answer says `already` — which is the
   * whole of what reconciling a crash after a post amounts to, and is asserted
   * by the conformance suite rather than asked for here.
   *
   * **A write being unavailable is an ordinary error and nothing else.** It
   * throws, with why; the look and the re-check keep working, the work carries
   * on, and the status is tried again a bounded number of times and then given
   * up on visibly. Nothing a source does to a reply may stop work: a request
   * that was granted gets built whether or not anybody could be told.
   */
  reply?(
    request: ReplyRequest,
    ctx: WatchContext,
    // biome-ignore lint/suspicious/noConfusingVoidType: a transport that posted and has nothing to report is an async function with no return, which is `Promise<void>`. Narrowing it to `undefined` would refuse the plainest honest implementation there is.
  ): Promise<ReplyReceipt | void> | ReplyReceipt | void
}
