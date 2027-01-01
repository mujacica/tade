import type { AgentMark, QueueState, TadeEvent } from '@tade/core'
import { agentStarted, printable, printableLines, refusalOf, refusedReason } from '@tade/core/pure'
import type { PlaceReadAsk } from '@tade/web/places'
import type { HereReport } from '@tade/web/reported'
import type { SharedThereAsk, SharePut } from '@tade/web/shared'
import type { HereView } from '@tade/web/viewed'
import type { FileEntry } from './files.ts'
import type { Change, NoteShown } from './frame.ts'
import type { AskedThere, MachineDetail, ScheduleThere } from './machine-there.ts'
import {
  type Machine,
  type MachineLink,
  NO_DETAIL,
  type ProjectChecks,
  type RemoteAgent,
  type RemoteLine,
  type RemoteProject,
  type RemoteScreen,
  type RemoteTalk,
} from './machines.ts'

// A Tade Server this machine is linked to (`tade server link`, design §8.4),
// in the window's project list (§8.5): its tasks, grouped by project, beside
// the other machines, and an agent there opened on its conversation.
//
// **The window does not speak `tade/1`.** Whatever does — the CLI, over
// `@tade/protocol`'s client and the read-only copy it keeps under
// `servers/<name>/` — hands the window each server's `tasks` stream as lines
// (`ServerSource`), and this is the one pure fold of them into the `Machine`
// every other machine is drawn as. A copy, never a second truth: the lines are
// the server's journal as it was read, and nothing here is remembered beside
// them, so a mark is what the newest line about a task says and nothing more.
//
// **Everything a server sent was written somewhere else**, by agents and by
// other people on its threads, so every string is reduced to text
// (`printable`) and bounded before it is drawn, as `machines.ts` does for a
// projection.
//
// **Its verbs are acted on from here** (`ServerSource.act`, `wire/server-acts.ts`):
// an agent's menu, a sentence steered to it and the `+` — which puts work in a
// project's queue there (`add`) — each carry the `was` the server last sent
// for that task or project (`ServerLine.now`), or what an act's answer said
// since (`ServerHeld.told`). Where the server has said none — no Tade of the
// person's holds it — every verb is off with why.
//
// **Its orchestrator has a tab here, and it is your conversation there**
// (§8.4: "its line is your orchestrator's conversation on the server"): the
// `conversation/orchestrator:<user>` stream, folded into the talk every other
// machine's tab draws (`talkOf`), and what is typed on it said into that
// conversation (`ServerSource.say`) — the same one as the desk's and Slack's.
// **Its turn is drawn and stopped as a local one is**: the server says on that
// conversation as its orchestrator's turn begins and ends (`ServerHeld.turn`),
// so the tab draws it thinking, and Escape on it stops that very turn
// (`ServerSource.interrupt`, naming the line that began it as `RemoteTalk.rev`).
// **`t` on an agent there opens its terminal** (`ServerSource.terminal`): a
// lane here running `tade server attach`, which takes its keyboard over
// `tade/1`, where the server says it has terminals at all.

/** One line of a server's stream, as the window reads it: `tade/1`'s `Item`, in the fields it uses. */
export interface ServerLine {
  seq: number
  ts: string
  type: string
  task: string | null
  detail: Record<string, unknown>
  message?: {
    conversation: string
    role: 'person' | 'tade' | 'agent' | 'other'
    author: string
    surface: string
    text: string | null
  }
  /** Where its task and that task's project stood as the server sent it: what a verb's `was` echoes. */
  now?: { task: string | null; project: string | null }
}

/** What is held of one linked server: how its link stands, and what it has read of its tasks. */
export interface ServerHeld {
  /** What this machine calls it: the folder under `servers/`. */
  name: string
  /** Where it is, as it was linked: its desk's address. Absent where that is not known. */
  url?: string
  /**
   * Whether it keeps this machine's shares (its welcome said `shares`), so a
   * link made here opens at its address. Absent where that is not known.
   */
  keepsShares?: boolean
  /**
   * Whether it hands this machine's shares to its people (its welcome said
   * `picks`), so the Share sheet offers them. Absent where that is not known.
   */
  takesPicks?: boolean
  /**
   * This machine's device there: the id its desk names this machine by on
   * its rail (`?m=`), so a link to work here handed out at its address
   * (`wire/links.ts`) opens this machine's. Absent where that is not known.
   */
  device?: string
  link: MachineLink
  /** Why it is down, revoked or refused, as its client said it. Null while it is up. */
  said: string | null
  /** When it was last heard from, in this machine's clock; null before anything. */
  asOf: number | null
  /** The `tasks` stream, oldest first: the copy kept on this machine, then what was read live. */
  lines: readonly ServerLine[]
  /**
   * Where an act's answer from the server said a task (by its id) or a project
   * (by its name, which has no `/`) stands, newer than any line about it: the
   * `was` the next press carries. A newer line about it takes its place.
   */
  told?: ReadonlyMap<string, string>
  /**
   * The person's orchestrator conversation there, oldest first, as its stream
   * carried it: only its messages. Absent before the server said who this
   * device's user is, which names the conversation.
   */
  talk?: readonly ServerLine[]
  /**
   * Where its orchestrator's turn stands, as the newest turn line of that
   * conversation said it (`@tade/protocol`'s `TURN_TYPE`): the line's `seq`,
   * which a stop names, and whether it began or ended. Absent before such a
   * line, or from a server that says no turns.
   */
  turn?: { seq: number; busy: boolean } | null
  /**
   * Where each project stands past its tasks, by its name, as the server last
   * answered a look (`@tade/protocol`'s `standing.ts`): its queued work, its
   * schedules and its checks, each with the revision its verb echoes as `was`.
   * A project it did not answer for is absent — not said, never "none".
   */
  standing?: ReadonlyMap<string, StandingHeld>
  /**
   * What the lines no longer in `lines` said of each task, folded
   * (`foldLines`): `lines` is a window, and a long-running agent's box line
   * is older than it. The fold of the whole stream starts here. Absent where
   * nothing was let go of.
   */
  earlier?: ServerFold
  /**
   * What each machine the server knows of is labelled with, as it last
   * answered (`@tade/protocol`'s `machines`), or why not; absent before it was asked.
   */
  machines?: { said: readonly MachineLabelledHeld[] } | { unsaid: string }
  /**
   * What waits on the person there and how each queue stands, as the server's
   * own Tade last answered a glance (`@tade/protocol`'s `glance.ts`, its away
   * view's own projection): when, and why a newer one would not come, where
   * it would not. Or why none has. Absent before it was asked.
   */
  glance?: { said: GlanceHeld; at: number; why?: string } | { unsaid: string }
}

/**
 * What a server's glance says, in the fields the window reads (`@tade/protocol`'s
 * `Glance`, which the window does not import: it speaks no `tade/1`). Every
 * string is what that server's away view projected, cleaned there, and is
 * reduced to text again where it is drawn.
 */
export interface GlanceHeld {
  projects: readonly {
    name: string
    open: boolean
    tasks: number
    wantsYou: number
    working: number
    queued: number
    limit: number | null
    paused: { by: string; at: string; everywhere: boolean } | null
    rev?: string
  }[]
  projectsMore: number
  tasks: readonly {
    task: string
    project: string
    title: string | null
    mark: AgentMark
    reason: string
    wantsYou: boolean
    question: boolean
    stalled: boolean
    parked: boolean
    checks: 'pass' | 'fail' | 'unknown'
    approval: {
      id: string
      tool: string
      since: string
      command: string | null
      notShown: number
    } | null
    movedAt: string | null
    rev: string
    /** What it had waited on before it started (`GlanceTask.waitsOn`); absent for none, or not said. */
    waitsOn?: readonly { task: string; why: string | null }[]
    /** What its row says while a gate holds it (`GlanceTask.gate`); absent for none, or not said. */
    gate?: readonly string[]
  }[]
  tasksMore: number
  queue: readonly {
    task: string
    project: string
    state: { kind: string } & Record<string, unknown>
    order: number | null
    place: number | null
    waitsOn: readonly { task: string; why: string | null }[]
  }[]
  queueMore: number
  /** The questions waiting on the person there (`Glance.asked`); absent from a server that sends none. */
  asked?: readonly {
    id: string
    question: string
    options: readonly string[]
    recommended: number | null
    project: string
    task: string | null
    since: string | null
    /** What each option changes there, and the revision it is answered at (`GlanceAsked.sets`). */
    sets?: readonly {
      was: string
      changes: readonly { path: string; says: string; reach: string }[]
    }[]
  }[]
}

/** One machine as a server said it is labelled, as it came: read for its words where it is folded. */
export interface MachineLabelledHeld {
  name: string
  kind: 'server' | 'node' | 'laptop'
  labels: readonly string[]
  live: boolean
  /** As ISO; null for the server itself. */
  asOf: string | null
}

/**
 * What a run of a server's lines says of its tasks, folded: the same fold
 * `serverMachine` draws from, so what is let go of from the front of the
 * window is carried rather than forgotten. Mutable while it is folded into
 * (`foldLines`); copy it (`copyFold`) before handing it to anything else.
 */
export interface ServerFold {
  readonly tasks: Map<string, TaskSeen>
  readonly projectRevs: Map<string, string | null>
  /**
   * Each task's newest message lines, oldest first, at most `SAID_KEPT` of
   * them: what its opened screen (`serverScreen`) draws before the window's.
   */
  readonly said: Map<string, ServerLine[]>
  /** Rows of a task's messages older than those in `said`: what its screen counts as `above`. */
  readonly saidAbove: Map<string, number>
}

/** One project's standing, as a server's `look` answers it. */
export interface StandingHeld {
  startSizes?: readonly (NonNullable<RemoteAgent['startSizes']> & { task: string })[]
  queued: readonly {
    task: string
    told: string
    cut: number
    after: readonly { task: string; why: string }[]
    parked: boolean
    /** Not before this moment, as an ISO date: absent where it has none, or the server is too old to say. */
    at?: string
    /**
     * How it stands there now, by that machine's own queue rule: absent where
     * the server is too old to say, and then drawn from `after` and `at`.
     */
    state?:
      | { kind: 'held'; on: string | null; because: string }
      | { kind: 'waiting'; on: readonly string[] }
      | { kind: 'scheduled' }
      | { kind: 'paused'; all: boolean }
      | { kind: 'ready' }
    /** What a `retell` echoes as `was`. */
    rev: string
  }[]
  queuedMore: number
  schedules: readonly {
    id: string
    name: string
    kind: 'agent' | 'ask' | 'watch'
    when: string
    paused: boolean
    next: string | null
    /** What `clock` echoes as `was`. */
    clock: string
    /** What `timer` echoes as `was`. */
    timer: string
    /** What it runs each time: absent from a server too old to say. */
    prompt?: string
    /** A watch's loudness: absent for a schedule, and from a server too old to say. */
    loud?: boolean
  }[]
  schedulesMore: number
  checks: {
    state: 'pass' | 'fail' | 'unknown'
    running: boolean
    checks: readonly { id: string; required: boolean; state: string; at: string | null }[]
    /** What `check` echoes as `was`. */
    rev: string
  } | null
  checksSaid: string | null
}

/** What the server answered an act: what came of it, or why it would not take it. */
export interface ServerActed {
  outcome: { did: boolean; rev: string; said: string } | null
  refused: string | null
}

/**
 * Where the window's linked servers come from. `open` starts reading every
 * one and calls `changed` whenever anything held moved; `held` hands back the
 * same array until then, so a frame keeps what it drew.
 */
/** What forgetting a linked server here came to: which, and what the server said. */
export interface ServerForgot {
  server: string
  url: string
  /** This machine's device there. */
  device: string
  /** It let the device go, knew none already, or could not be asked (`why`). */
  letGo: 'left' | 'gone' | 'unsure'
  why?: string
}

/** What forgetting a server here came to, as the person is told it. */
export function forgotSays(forgot: ServerForgot): string {
  const there =
    forgot.letGo === 'left'
      ? 'it let this machine go'
      : forgot.letGo === 'gone'
        ? 'it had let this machine go already'
        : `it could not be asked to let this machine go (${forgot.why ?? 'no answer'}) — revoke it at its desk if it comes back`
  return `Forgot ${forgot.server} on this machine: ${there}. Nothing on ${forgot.server} was deleted.`
}

/** A link asked for and not yet approved: where, and the code the person compares. */
export interface ServerLinking {
  /** What this machine will call it. */
  server: string
  /** The desk's page where it is approved with the person's passkey. */
  approve: string
  /** The short code the desk shows beside it. */
  code: string
  /** The device key's fingerprint, as the desk shows it. */
  fingerprint: string
  /** How long the code is good for. */
  minutes: number
}

export interface ServerSource {
  open(changed: () => void): void
  held(): readonly ServerHeld[]
  /**
   * One of the away view's verbs, asked of the server named: `body` carries
   * its target, `was`, projection `rev` and key. Rejects only where nothing can
   * have been asked.
   */
  act(server: string, verb: string, body: Record<string, unknown>): Promise<ServerActed>
  /**
   * Words said into the person's orchestrator conversation on the server
   * named, once per `key`: resolves once the server took them, and rejects
   * with why where it did not — or where nothing could be asked.
   */
  say(server: string, text: string, key: string): Promise<void>
  /**
   * Stop the turn of the person's orchestrator on the server named that began
   * at `turn` (`ServerHeld.turn`'s `seq`): resolves once it stopped, and rejects
   * with why where it did not — it ended, another began — or nothing could be asked.
   */
  interrupt(server: string, turn: number): Promise<void>
  /**
   * Forget the server named on this machine (`tade server unlink`'s act): let
   * go of it here at once, ask it to let this device go, and remove what is
   * kept of it here. Nothing on the server is deleted. Resolves with what it
   * said, for the journal and the person; rejects only where it is not a
   * linked server here.
   */
  forget(server: string): Promise<ServerForgot>
  /** A server a terminal forgot (`tade server unlink`), let go of here: its tabs go. */
  forgotten(server: string): Promise<void>
  /**
   * Link this machine to the Tade Server at `url` (`tade server link`'s act),
   * asked from the person's own page: answers at once with where to approve it
   * with their passkey and the code to compare, and keeps waiting on its own
   * until the server says yes, then keeps the device key and opens it here like
   * any other. Rejects where it is no server's address or one by that name is
   * linked already. Absent where nothing here can link one.
   */
  link?(url: string, label: string): Promise<ServerLinking>
  /**
   * How a terminal here takes the keyboard of a lane on the server named:
   * the command to run in a lane of this window's, or why there is none.
   */
  terminal(server: string, lane: string): ServerTerminal | string
  /**
   * What a project's checkout and notes hold on the server named, for the
   * agent in front there or the project's own checkout (`peek`): rejects with
   * why where it does not say, or nothing could be asked.
   */
  peek(server: string, ask: PeekAskThere): Promise<PeekThere>
  /**
   * The people of a server that hands this machine's shares to them, for one
   * share here — whom it is handed to and who it may be — or one of them
   * picked for it (`to`), as a pick on that server's desk is made
   * (`@tade/protocol`'s `pick`). Rejects with why in words.
   */
  people?(server: string, ask: PeopleAsk): Promise<PeopleThere>
  /**
   * One read of an agent's work on the server named, by name and its route's
   * query (`@tade/protocol`'s `read` naming the server's own place, `work`):
   * the JSON its away view's own route answers, older history and all. Answers
   * why there is none in words — an older server says it sends none — and
   * rejects only where nothing could be asked. Absent on a source that reads none.
   */
  read?(server: string, ask: PlaceReadAsk): Promise<PlaceRead>
  /**
   * This machine as a place on each linked server's rail (the Server as hub,
   * R2): what it reports of itself, and how it runs a verb a server relays
   * down. Handed over once, by the window that holds the away view; a server
   * whose link offers it nothing is told nothing and relayed nothing. Absent
   * on a source that offers no place.
   */
  offer?(place: PlaceOffer): void
  close(): Promise<void>
}

/** This machine as a place on its linked servers' rails, as the window offers it (`ServerSource.offer`). */
export interface PlaceOffer {
  /** What it says of itself now (`@tade/web`'s `hereReport`); null where it cannot say yet. */
  report(): HereReport | null
  /**
   * A verb the server named relayed down, run by this machine's own table,
   * `was` check and receipts (`@tade/web`'s `carryRelayed`): its answer, or a
   * refusal in its words. `by` names the device, `owner` is the server's attestation.
   */
  act(server: string, verb: string, body: unknown, by: string, owner?: true): Promise<PlaceAnswer>
  /**
   * The person's own words the server named relayed down from a device of
   * theirs (`tell`), handed to this machine's orchestrator as theirs once per
   * `key` — as the away view hands a paired phone's: its answer, or a refusal
   * in its words. `by` is the server's id for that device.
   */
  tell(server: string, text: string, key: string, by: string): Promise<PlaceAnswer>
  /**
   * A look at one of this machine's agents the server named relayed down for
   * a device of the person's (`view`): this machine's own away view's answer
   * about it (`@tade/web`'s `hereView`), its screen and conversation cleaned
   * here, or why there is none in words. A read: nothing is done or kept.
   * `seen` is the conversation's revision that device holds.
   */
  view(server: string, task: string, seen: string | null, by: string): Promise<PlaceLook>
  /**
   * One read of this machine's own halves the server named relayed down for a
   * device of the person's (`read`): the JSON its own route would answer a
   * paired phone (`@tade/web`'s `readHere`), made and cleaned here and cut to
   * a frame, or why there is none in words. A read: nothing is done or kept.
   */
  read(server: string, ask: PlaceReadAsk, by: string): Promise<PlaceRead>
  /**
   * What this machine shares now, as a linked server that keeps them is told
   * (`@tade/web`'s `sharesPut`): put up on every link and whenever `onShares`
   * says they moved. Absent where this machine keeps no shares.
   */
  shares?(): readonly SharePut[]
  /** Told whenever a share is made, set or revoked here; the way back stops it. */
  onShares?(moved: () => void): () => void
  /**
   * A reader's read of one of this machine's shares the server named relayed
   * down (`share`): answered by this machine's own reader's door for that
   * share alone (`@tade/web`'s `carrySharedThere`), or refused in its words.
   * `by` is `link`, or the person on the server it was handed to.
   */
  share?(server: string, ask: SharedThereAsk, by: string): Promise<PlaceRead>
}

/** What a Share sheet asks a server of one share here: a look (`to` null), or that person picked. */
export interface PeopleAsk {
  share: string
  to: string | null
}

/**
 * A server's people for one share here (`@tade/protocol`'s `PlacePeople`):
 * everybody using it but this machine's person, the first of them and how
 * many more, whom the share is handed to and until when, and what a pick came to.
 */
export interface PeopleThere {
  people: readonly { id: string; name: string }[]
  more: number
  given: readonly { to: string; name: string; until: string }[]
  said: string | null
}

/** What a read of this machine's own halves came to, as the server is answered. */
export interface PlaceRead {
  body: string | null
  refused: string | null
}

/** What a look at one of this machine's agents came to, as the server is answered. */
export interface PlaceLook {
  agent: HereView | null
  refused: string | null
}

/** What a relayed verb came to, as the server is answered. */
export interface PlaceAnswer {
  outcome: { did: boolean; rev: string; said: string } | null
  again: boolean
  refused: string | null
}

/** What a window asks a server of one project's checkout and notes (`@tade/protocol`'s `PeekAsk`). */
export interface PeekAskThere {
  project: string
  /** The agent in front there, by its id there; null for the project's own checkout. */
  task: string | null
  /** The folders opened in FILES; null where FILES is shut. */
  open: readonly string[] | null
}

/**
 * What a server says a project's checkout and notes hold, as a `peek` answers
 * it (`@tade/protocol`'s `PeekNow`): CHANGES, FILES, GIT and NOTES, each list
 * null where it was not read, with how many rows it left out and what it
 * could not read, in words.
 */
export interface PeekThere {
  project: string
  task: string | null
  where: {
    repo: string
    branch: string | null
    base: string | null
    worktree: string | null
    path: string
    links: readonly { title: string; url: string }[]
  } | null
  base: string | null
  changes: readonly Change[] | null
  changesMore: number
  files: readonly FileEntry[] | null
  filesMore: number
  marks: Readonly<Record<string, string>>
  notes: readonly NoteThere[]
  notesMore: number
  retired: readonly NoteThere[]
  retiredMore: number
  unread: string | null
}

/** A note as a peek carries it: word for word as far as it was sent, with how much was not. */
export type NoteThere = NoteShown & { cut: number }

/** A command that is a lane on a server, run in a lane here. */
export interface ServerTerminal {
  command: string
  args: string[]
  /**
   * The exit status by which it says its link dropped rather than the lane
   * ending (`TerminalThere.lost`): one that ended so is run again when the
   * server is linked again.
   */
  lost?: number
}

/** Why nothing is done to a task or project there: the server has not said where it stands. */
export const NOT_SAID_THERE =
  'the server has not said where this stands: your Tade there is not running, or has said nothing of it yet'

/** Why its model and account are not changed from here: the server lists neither over `tade/1`. */
export const NOT_LISTED_THERE = 'a server does not list its models or accounts to this window'

/**
 * Why a press about what a server sends this window nothing of — an agent's
 * thinking or harness — is not carried: each verb's `was` is that thing's own
 * revision, which `tade/1` does not carry, so nothing here could say what it
 * would change. Its queued work, schedules and checks it does send, by `look`
 * (`ServerHeld.standing`), and those are pressed with the `was` it said.
 */
export function notSentThere(what: string): string {
  return `a server does not send its ${what} to this window over tade/1, so nothing here can say what that would change: ask its orchestrator on its tab`
}

/** The verbs on a server's agent this window offers, as its menu names them (`there.ts`'s `VERB_OF`). */
const TASK_VERBS = ['start', 'stop', 'done', 'rename', 'park', 'remove', 'queue', 'steer', 'answer']

/** How long a name may be; a reason or a title, a little longer. */
const NAME_MOST = 80
const SAID_MOST = 240

/**
 * What a task's newest line of each kind says about its agent. Other lines say nothing new.
 *
 * **A server's agents run in boxes on its nodes**: that a box was made or
 * come back to (`box_started`, `box_reopened`) and taken down (`box_stopped`)
 * says whether one runs — what its own status reads too (`surfaces.ts`'s
 * `statusOf`) — and its agent's own turns, questions and end are said again
 * there from its node's journal (`@tade/server`'s `sayAgain`). Without the
 * box lines every agent there was drawn as not running while five ran on
 * ipax (12 Dec 2026); without the agent's, all five read as working for a day
 * after each had stopped (13 Dec 2026).
 */
const MARK_OF: Readonly<Record<string, AgentMark>> = {
  task_created: 'stopped',
  box_started: 'working',
  box_reopened: 'working',
  box_stopped: 'stopped',
  run_started: 'working',
  turn_started: 'working',
  permission_granted: 'working',
  permission_denied: 'working',
  turn_done: 'idle',
  permission_request: 'needs-you',
  failed: 'failed',
  run_exited: 'stopped',
  lane_exited: 'stopped',
  agent_closed: 'stopped',
  task_done: 'done',
}

/** The mark, said as a clause, in this window's words about the server's journal. */
const REASON_OF: Readonly<Record<AgentMark, string>> = {
  working: 'on a turn, as the server last said',
  idle: 'its turn ended, as the server last said',
  'needs-you': 'asking to run something, as the server last said',
  failed: 'failed, as the server last said',
  done: 'finished, as the server says',
  stopped: 'not running, as far as the server has said',
  parked: 'parked, as the server says',
}

/** Why a boxed agent is drawn working: its box is up, which is not the same as being on a turn. */
const BOXED_THERE = 'running in a box there, as the server last said'

/**
 * The lines that say what an agent runs on, as its own header would: the
 * harness its box or run was started with (`box_started`, `run_started`), and
 * the model a call went to or a run opened on (`usage`, `run_model`). The
 * newest that says each is what it runs on.
 */
const RUNS_ON: ReadonlySet<string> = new Set(['box_started', 'run_started', 'run_model', 'usage'])

/** What an agent runs on, as `RemoteAgent.runsOn` says it: its context only where one was read. */
function runsOnOf(task: TaskSeen): NonNullable<RemoteAgent['runsOn']> {
  const { harness, model, context } = task
  return context === null ? { harness, model } : { harness, model, context }
}

/**
 * How full an agent's context is after a line: the percent a `context_said`
 * carries, as its node wrote it — none where a box was started since, whose
 * agent has not said yet — and otherwise as it was. A figure that is not a
 * percent is not one.
 */
function contextFrom(line: ServerLine, was: number | null): number | null {
  if (line.type === 'box_started' || line.type === 'run_started') return null
  if (line.type !== 'context_said') return was
  const percent = line.detail.percent
  return typeof percent === 'number' && percent >= 0 && percent <= 100 ? percent : was
}

/** What ends a credential refusal without saying anything else of its agent: a call that went through. */
const WENT_THROUGH: ReadonlySet<string> = new Set(['usage', 'egress_mended'])

export interface TaskSeen {
  id: string
  mark: AgentMark
  /** A start already streamed takes precedence over a look that offered to start it. */
  started: boolean
  /** Why it is drawn so, where its mark alone does not say it (`REASON_OF`): null where it does. */
  why: string | null
  /** Its model calls were refused for want of a credential, and nothing has gone through since. */
  refused: boolean
  title: string | null
  movedAt: number | null
  rev: string | null
  /** Its harness and model, as the newest line to say each did (`RUNS_ON`); null where none has. */
  harness: string | null
  model: string | null
  /** How full its context is, as the newest reading since its box was started (`contextFrom`); null for none. */
  context: number | null
}

const FOLDED = new WeakMap<ServerHeld, Machine>()

/** A linked server as a machine of the window's: the same object for the same held value. */
export function serverMachine(held: ServerHeld): Machine {
  const was = FOLDED.get(held)
  if (was !== undefined) return was
  const { tasks, projectRevs } = foldLines(copyFold(held.earlier), held.lines)
  const told = held.told ?? new Map<string, string>()
  const standing = held.standing ?? new Map<string, StandingHeld>()
  const byProject = new Map<string, RemoteAgent[]>()
  for (const task of tasks.values()) {
    const [project = '', name = ''] = task.id.split('/')
    const agents = byProject.get(project) ?? []
    const rev = told.get(task.id) ?? task.rev
    // Queued there, as its newest look said, and not since started or finished.
    const waiting =
      task.mark === 'stopped'
        ? standing.get(project)?.queued.find((one) => one.task === task.id)
        : undefined
    const startAt = waiting?.at === undefined ? Number.NaN : Date.parse(waiting.at)
    const sizes =
      task.started || task.mark === 'done'
        ? undefined
        : standing.get(project)?.startSizes?.find((one) => one.task === task.id)
    agents.push({
      id: task.id,
      name: text(name, NAME_MOST),
      title: task.title,
      mark: task.mark,
      counts: waiting ? 'queued' : task.mark,
      queued: waiting !== undefined,
      ...(waiting
        ? {
            told: {
              words: text(waiting.told, TOLD_MOST),
              cut: waiting.cut,
              after: waiting.after.map((one) => ({
                task: text(one.task, SAID_MOST),
                why: text(one.why, SAID_MOST),
              })),
              ...(Number.isFinite(startAt) ? { at: startAt } : {}),
              ...stateThere(waiting, startAt),
            },
          }
        : {}),
      reason: waiting ? QUEUED_THERE : (task.why ?? REASON_OF[task.mark]),
      movedAt: task.movedAt,
      rev,
      parked: waiting?.parked ?? false,
      ...(sizes === undefined
        ? {}
        : {
            startSizes: {
              current: sizes.current,
              choices: sizes.choices.map(({ size, model }) => ({
                size,
                model: text(model, SAID_MOST),
              })),
            },
          }),
      ...(task.harness === null && task.model === null && task.context === null
        ? {}
        : { runsOn: runsOnOf(task) }),
      can: rev === null ? [] : TASK_VERBS,
      cannot: [
        ...(rev === null ? TASK_VERBS.map((verb) => ({ verb, why: NOT_SAID_THERE })) : []),
        { verb: 'model', why: NOT_LISTED_THERE },
        { verb: 'account', why: NOT_LISTED_THERE },
      ],
    })
    byProject.set(project, agents)
  }
  const projects: RemoteProject[] = [...byProject.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, agents]) => {
      const rev = told.get(name) ?? projectRevs.get(name) ?? null
      const checks = checksIn(standing.get(name))
      return {
        name: text(name, NAME_MOST),
        title: null,
        agents,
        more: 0,
        rev,
        can: rev === null ? [] : ['add'],
        cannot: rev === null ? [{ verb: 'add', why: NOT_SAID_THERE }] : [],
        ...(checks === null ? {} : { checks }),
      }
    })
  const machine: Machine = {
    name: held.name,
    link: held.link,
    rev: held.lines.at(-1)?.seq ?? null,
    said: held.said === null ? null : text(held.said, SAID_MOST),
    asOf: held.asOf,
    heard: held.asOf !== null || held.lines.length > 0,
    projects,
    talk: talkOf(held),
    detail: detailOf(held, standing),
  }
  FOLDED.set(held, machine)
  return machine
}

/**
 * The questions waiting on the person there, as its newest glance said them,
 * every word reduced to text here; null where no glance said any (an older
 * server, or none answered yet), which is not *none*.
 */
function askedIn(held: ServerHeld): AskedThere[] | null {
  const glance = held.glance
  if (glance === undefined || !('said' in glance) || glance.said.asked === undefined) return null
  return glance.said.asked.map((one) => {
    const since = one.since === null ? Number.NaN : Date.parse(one.since)
    const options = one.options.map((option) => text(option, SAID_MOST))
    return {
      id: one.id,
      question: text(one.question, TOLD_MOST),
      options,
      recommended:
        one.recommended !== null && one.recommended < options.length ? one.recommended : null,
      project: text(one.project, NAME_MOST),
      task: one.task === null ? null : text(one.task, NAME_MOST),
      since: Number.isFinite(since) ? since : null,
      ...setsIn(one.sets, options.length),
    }
  })
}

/** The longest revision a press is answered at, as `tade/1` carries one. */
const REV_MOST = 64

/**
 * What each option of a question there changes, as that machine said it, and
 * the revision each is answered at — kept exactly, since it is sent back as it
 * came. All or nothing: sets that do not line up with the options are none, so
 * a card never draws one option's changes under another.
 */
function setsIn(
  sets: NonNullable<GlanceHeld['asked']>[number]['sets'],
  options: number,
): Pick<AskedThere, 'sets'> {
  if (sets === undefined || sets.length !== options) return {}
  if (sets.some((one) => one.was === '' || one.was.length > REV_MOST)) return {}
  return {
    sets: sets.map((one) => ({
      was: one.was,
      changes: one.changes.map((change) => ({
        path: text(change.path, TOLD_MOST),
        says: text(change.says, TOLD_MOST),
        reach: text(change.reach, TOLD_MOST),
      })),
    })),
  }
}

/** What a server said beside its projects: its schedules, and what its machines are labelled with. */
function detailOf(held: ServerHeld, standing: ReadonlyMap<string, StandingHeld>): MachineDetail {
  const said = held.machines
  const asked = askedIn(held)
  if (standing.size === 0 && said === undefined && asked === null) return NO_DETAIL
  return {
    ...(standing.size === 0 ? {} : { schedules: schedulesIn(standing) }),
    ...(asked === null ? {} : { asked }),
    ...(said === undefined
      ? {}
      : 'unsaid' in said
        ? { machinesSaid: text(said.unsaid, SAID_MOST) }
        : {
            machines: said.said.map((one) => {
              const at = one.asOf === null ? Number.NaN : Date.parse(one.asOf)
              return {
                name: text(one.name, NAME_MOST),
                kind: one.kind,
                labels: one.labels.map((label) => text(label, 40)),
                live: one.live,
                asOf: Number.isFinite(at) ? at : null,
              }
            }),
          }),
  }
}

/** A fold of its own, of what `from` held: an empty one where there is none. */
export function copyFold(from?: ServerFold): ServerFold {
  return {
    tasks: new Map(from?.tasks),
    projectRevs: new Map(from?.projectRevs),
    said: new Map([...(from?.said ?? [])].map(([task, lines]) => [task, [...lines]])),
    saidAbove: new Map(from?.saidAbove),
  }
}

/** The rows a message is drawn as on an agent's screen (`screenRows`), counted without drawing them. */
function rowsOf(said: NonNullable<ServerLine['message']>): number {
  return 2 + (said.text === null ? 1 : said.text.split(/\r?\n/).length)
}

/** Lines, oldest first, folded into `into` after what it already held: `into`, changed. */
export function foldLines(into: ServerFold, lines: Iterable<ServerLine>): ServerFold {
  const { tasks, projectRevs, said, saidAbove } = into
  for (const line of lines) {
    if (line.task === null || !line.task.includes('/')) continue
    if (line.type === 'task_removed') {
      tasks.delete(line.task)
      said.delete(line.task)
      saidAbove.delete(line.task)
      continue
    }
    if (line.message !== undefined) {
      const kept = said.get(line.task) ?? []
      kept.push(line)
      const gone = kept.length > SAID_KEPT ? kept.shift()?.message : undefined
      if (gone !== undefined) {
        saidAbove.set(line.task, (saidAbove.get(line.task) ?? 0) + rowsOf(gone))
      }
      said.set(line.task, kept)
    }
    const at = Date.parse(line.ts)
    const seen = tasks.get(line.task) ?? {
      id: line.task,
      mark: 'stopped' as AgentMark,
      started: false,
      why: null,
      refused: false,
      title: null,
      movedAt: null,
      rev: null,
      harness: null,
      model: null,
      context: null,
    }
    const title = typeof line.detail.title === 'string' ? text(line.detail.title, SAID_MOST) : ''
    tasks.set(line.task, {
      ...seen,
      ...markFrom(line, seen),
      started: seen.started || agentStarted(line),
      title: title === '' ? seen.title : title,
      movedAt: Number.isFinite(at) ? at : seen.movedAt,
      rev: line.now === undefined ? seen.rev : revOf(line.now.task),
      harness: RUNS_ON.has(line.type) ? (named(line.detail.harness) ?? seen.harness) : seen.harness,
      model: RUNS_ON.has(line.type) ? (named(line.detail.model) ?? seen.model) : seen.model,
      context: contextFrom(line, seen.context),
    })
    if (line.now !== undefined) projectRevs.set(projectOf(line.task), revOf(line.now.project))
  }
  return into
}

/**
 * What one line says of its task's agent, given what was said before it: its
 * mark and why. A credential refusal (`refusalOf`) is the one a local agent's
 * would be — waiting on you, in the refusal's own words — until a call goes
 * through, its box is made or come back to or taken down, or it finishes, as
 * `@tade/core`'s `refused.ts` ends one. A line that says nothing of it changes
 * nothing.
 */
function markFrom(line: ServerLine, seen: TaskSeen): Pick<TaskSeen, 'mark' | 'why' | 'refused'> {
  const refusal = refusalOf(line as unknown as TadeEvent)
  if (refusal !== null) {
    return { mark: 'needs-you', why: text(refusedReason(refusal), SAID_MOST), refused: true }
  }
  if (seen.refused && WENT_THROUGH.has(line.type)) {
    return { mark: 'working', why: BOXED_THERE, refused: false }
  }
  const mark = MARK_OF[line.type]
  if (mark === undefined) return { mark: seen.mark, why: seen.why, refused: seen.refused }
  // A box come back to is the same agent where it was — the server or its node
  // restarted, not a turn begun — so one whose turn ended, or that finished,
  // stays so.
  if (line.type === 'box_reopened' && KEPT_ON_REOPEN.has(seen.mark)) {
    return { mark: seen.mark, why: seen.why, refused: false }
  }
  const boxed = line.type === 'box_started' || line.type === 'box_reopened'
  return { mark, why: boxed ? BOXED_THERE : null, refused: false }
}

/** What a box come back to leaves its agent as: it was not given anything by being come back to. */
const KEPT_ON_REOPEN: ReadonlySet<AgentMark> = new Set<AgentMark>(['idle', 'done'])

/**
 * How queued work stands there, as that machine's look said it, in the queue's
 * own shape and reduced to text: nothing where it did not say, or said it is
 * waiting for a time it did not send.
 */
function stateThere(
  waiting: StandingHeld['queued'][number],
  startAt: number,
): { state?: QueueState } {
  const said = waiting.state
  switch (said?.kind) {
    case undefined:
      return {}
    case 'held':
      return {
        state: {
          kind: 'held',
          on: said.on === null ? null : text(said.on, SAID_MOST),
          because: text(said.because, SAID_MOST),
        },
      }
    case 'waiting':
      return { state: { kind: 'waiting', on: said.on.map((task) => text(task, SAID_MOST)) } }
    case 'scheduled':
      return Number.isFinite(startAt) ? { state: { kind: 'scheduled', at: startAt } } : {}
    case 'paused':
      return {
        state: { kind: 'paused', all: said.all, ...(waiting.parked ? { parked: true } : {}) },
      }
    case 'ready':
      return { state: { kind: 'ready' } }
  }
}

/** Why queued work there is drawn as queued: the server's look said so. */
const QUEUED_THERE = 'queued, as the server last said'

/** The longest a schedule's words are drawn: what the server sends is its own bound. */
const SCHEDULE_TOLD_MOST = 500

/** The longest a queued piece's words are drawn: what the server sends is its own bound. */
const TOLD_MOST = 2_000

/**
 * A project's own checkout's checks, as its newest look said them; null where
 * it has not answered one, or said why it could not read them — which the
 * press on them says (`pressOnServer`), and which is never drawn as none.
 */
function checksIn(one: StandingHeld | undefined): ProjectChecks | null {
  if (one?.checks == null) return null
  return {
    rollup: one.checks.state,
    running: one.checks.running,
    checks: one.checks.checks.map((check) => {
      const at = check.at === null ? Number.NaN : Date.parse(check.at)
      return {
        id: text(check.id, NAME_MOST),
        required: check.required,
        state: text(check.state, 20),
        at: Number.isFinite(at) ? at : null,
      }
    }),
  }
}

/** Every project's schedules, as the window draws another machine's. */
function schedulesIn(standing: ReadonlyMap<string, StandingHeld>): ScheduleThere[] {
  return [...standing.entries()].flatMap(([project, one]) =>
    one.schedules.map((schedule) => {
      const next = schedule.next === null ? Number.NaN : Date.parse(schedule.next)
      return {
        id: text(schedule.id, NAME_MOST),
        name: text(schedule.name, NAME_MOST),
        project,
        kind: schedule.kind,
        when: text(schedule.when, SAID_MOST),
        paused: schedule.paused,
        next: Number.isFinite(next) ? next : null,
        ...(schedule.prompt === undefined
          ? {}
          : { prompt: paragraphs(schedule.prompt, SCHEDULE_TOLD_MOST) }),
        ...(schedule.loud === undefined ? {} : { loud: schedule.loud }),
      }
    }),
  )
}

/** The longest message of its conversation drawn on its tab. */
const TALK_LINE_MOST = 16_000

/** The most messages of its conversation drawn on its tab: older ones are counted, not drawn. */
const TALK_MOST = 400

/** What kind of line on a tab a message is, by who said it. */
const KIND_OF: Readonly<Record<string, RemoteLine['kind']>> = {
  person: 'asked',
  tade: 'reply',
  agent: 'tade',
  other: 'tade',
}

/**
 * The person's conversation with their orchestrator there, as every machine's
 * tab draws one: null before the server said whose it is. A message may be
 * sent whenever the link is up — one said while a turn is in flight waits
 * there for its own. On a turn while the link is up, as the server's newest
 * turn line says (`ServerHeld.turn`), and `rev` is that line's `seq`: the turn
 * a stop names, so a press made on this turn never stops the next one.
 */
function talkOf(held: ServerHeld): RemoteTalk | null {
  if (held.talk === undefined) return null
  const lines: RemoteLine[] = []
  for (const line of held.talk) {
    const said = line.message
    if (said === undefined) continue
    const at = Date.parse(line.ts)
    lines.push({
      id: `${line.seq}`,
      at: Number.isFinite(at) ? at : null,
      kind: KIND_OF[said.role] ?? 'tade',
      text: said.text === null ? '(no longer kept)' : paragraphs(said.text, TALK_LINE_MOST),
    })
  }
  const shown = lines.slice(-TALK_MOST)
  const turn = held.turn ?? null
  return {
    lines: shown,
    rev: turn === null ? null : `${turn.seq}`,
    busy: held.link === 'live' && turn?.busy === true,
    more: lines.length - shown.length,
  }
}

/** Free text whose line breaks are its own: each line reduced to text, the breaks kept, bounded. */
function paragraphs(value: string, most: number): string {
  const kept = printableLines(value).trim()
  const points = [...kept]
  return points.length <= most ? kept : `${points.slice(0, most - 1).join('')}…`
}

/** The most rows of a conversation drawn as an agent's screen, and the widest one. */
const SCREEN_MOST = { lines: 200, width: 240 }

/**
 * The most message lines a fold keeps of a task: every message is at least
 * three rows (who, its words, a gap), so these fill more than a screen draws.
 */
const SAID_KEPT = Math.ceil(SCREEN_MOST.lines / 3)

/**
 * An agent on a server, opened: its conversation and its task's thread, as
 * the `tasks` stream carried them, oldest first — a line per line of what was
 * said, under who said it and where. Words the server no longer keeps are said
 * to be gone, never drawn as nothing.
 */
export function serverScreen(held: ServerHeld, task: string): RemoteScreen {
  const of = SCREENS.get(held) ?? new Map<string, RemoteScreen>()
  SCREENS.set(held, of)
  const was = of.get(task)
  if (was !== undefined) return was
  const screen = screenOf(held, task)
  of.set(task, screen)
  return screen
}

// Asked every frame while somebody looks, so the same lines hand back the same
// screen and the pane is kept from the last frame (`view/last-frame.ts`).
const SCREENS = new WeakMap<ServerHeld, Map<string, RemoteScreen>>()

// What the window let go of from its front is drawn from its fold
// (`ServerHeld.earlier`): an agent's last words can be older than the window.
function screenOf(held: ServerHeld, task: string): RemoteScreen {
  const rows: string[] = []
  let at: number | null = null
  for (const from of [held.earlier?.said.get(task) ?? [], held.lines]) {
    for (const line of from) {
      const said = line.message
      if (line.task !== task || said === undefined) continue
      const when = Date.parse(line.ts)
      if (Number.isFinite(when)) at = when
      rows.push(...screenRows(said))
    }
  }
  if (rows.length === 0) {
    return {
      task,
      lines: [],
      at: null,
      above: 0,
      // Never "nothing has been said": the `tasks` stream carries only words
      // said to it on the server's surfaces, and an agent's own words are in
      // its terminal and its history, which this fold never sees.
      why:
        held.link === 'live'
          ? `no words were said to it on ${held.name}’s surfaces; its own are in its terminal and its history`
          : `nothing said to it on ${held.name}’s surfaces was read before ${held.name} went; its own words are in its terminal and its history`,
    }
  }
  const shown = rows.slice(-SCREEN_MOST.lines)
  const above = (held.earlier?.saidAbove.get(task) ?? 0) + rows.length - shown.length
  return { task, lines: shown, at, above, why: null }
}

/**
 * The query an agent's history on a server is asked with (`ServerSource.read`,
 * `work`): its newest page, as many events as a page usually holds.
 */
export const HISTORY_QUERY = 'limit=100'

/**
 * An agent on a server, opened where no terminal here is it: its own history
 * there (`ServerSource.read`'s `work` page, the agent's Pi Durable record) as
 * the screen, as a local agent's history is drawn — what it was told, what it
 * said, what it ran — or, where that history has nothing to draw, the words
 * said to it on the server's surfaces (`serverScreen`), with why the history
 * did not draw. Pure, and the same object for the same held value and read.
 */
export function agentScreen(held: ServerHeld, task: string, read: PlaceRead | null): RemoteScreen {
  const surfaces = serverScreen(held, task)
  if (read === null) return surfaces
  const of = AGENT_SCREENS.get(read) ?? new WeakMap<RemoteScreen, RemoteScreen>()
  AGENT_SCREENS.set(read, of)
  const was = of.get(surfaces)
  if (was !== undefined) return was
  const screen = agentScreenOf(surfaces, task, read)
  of.set(surfaces, screen)
  return screen
}

const AGENT_SCREENS = new WeakMap<PlaceRead, WeakMap<RemoteScreen, RemoteScreen>>()

function agentScreenOf(surfaces: RemoteScreen, task: string, read: PlaceRead): RemoteScreen {
  const page = historyOfRead(read)
  if (page !== null && page.rows.length > 0) {
    // Every row of what was read: the pane scrolls through them as a local
    // agent's, and older pages are read in at their top (`server-history.ts`)
    // until there are none, where the row saying so goes.
    return {
      task,
      lines: page.earlier ? [page.full ? FULL_ROW : OLDER_ROW, ...page.rows] : page.rows,
      at: page.at,
      above: 0,
      why: null,
    }
  }
  if (surfaces.lines.length > 0) return surfaces
  const unread =
    read.refused !== null
      ? text(read.refused, SCREEN_MOST.width)
      : page === null
        ? 'what it answered was not a history this window reads'
        : page.why !== null
          ? page.why
          : 'it has nothing in it yet'
  return {
    ...surfaces,
    why: `its history there was not read (${unread}), and no words were said to it on the server’s surfaces`,
  }
}

/**
 * A read's page as rows, once per read: the history held can be thousands of
 * events, and the surfaces' words it is drawn beside change with every line.
 */
function historyOfRead(read: PlaceRead): ReturnType<typeof historyOf> {
  if (read.body === null) return null
  if (HISTORIES.has(read)) return HISTORIES.get(read) ?? null
  const page = historyOf(read.body)
  HISTORIES.set(read, page)
  return page
}

const HISTORIES = new WeakMap<PlaceRead, ReturnType<typeof historyOf>>()

/** Said above a history that is not its whole: older events are there, read in by scrolling up. */
export const OLDER_ROW = '… older history there: scroll up to read it'
/** Said above a history held as far back as this window keeps: older events are there, not read in. */
export const FULL_ROW = '… older history there is not read in here'

/** Why a `work` page has nothing, in this window's words. */
const HISTORY_WHYS: Record<string, string> = {
  none: 'no agent has run there yet',
  off: 'that Tade does not read agents’ own records',
  busy: 'too much is being read there at once',
  unread: 'its record could not be read just now',
}

/**
 * A `work` page (`@tade/web`'s `WorkPageOut`) as rows: null for a body that is
 * not one — a server's words are read, never trusted to have a shape.
 */
function historyOf(body: string): {
  rows: string[]
  at: number | null
  earlier: boolean
  full: boolean
  why: string | null
} | null {
  const page = parsedOr(body)
  if (typeof page !== 'object' || page === null) return null
  const { events, earlier, full, why } = page as Record<string, unknown>
  if (!Array.isArray(events)) return null
  const rows: string[] = []
  let at: number | null = null
  for (const event of events) {
    if (typeof event !== 'object' || event === null) continue
    const one = event as Record<string, unknown>
    const when = typeof one.at === 'string' ? Date.parse(one.at) : Number.NaN
    if (Number.isFinite(when)) at = when
    rows.push(...historyRows(one))
  }
  return {
    rows,
    at,
    earlier: typeof earlier === 'number',
    full: full === true,
    why: typeof why === 'string' ? (HISTORY_WHYS[why] ?? text(why, NAME_MOST)) : null,
  }
}

/**
 * A body parsed, or null where it is not JSON: the caller says so in the
 * pane's words (`agentScreenOf`: "not a history this window reads").
 */
function parsedOr(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/** One event of an agent's history as its screen draws it: a heading, its words, a gap. */
function historyRows(event: Record<string, unknown>): string[] {
  const block = (head: string, words: string) => [
    head,
    ...words.split('\n').map((row) => `  ${cut(row, SCREEN_MOST.width)}`),
    '',
  ]
  switch (event.kind) {
    case 'sent':
      return block('› told it', workWords(event.text))
    case 'reply':
      return block('it said', workWords(event.text))
    case 'call': {
      const did = (event.words as { did?: unknown } | undefined)?.did
      const brief = typeof event.brief === 'string' ? event.brief : ''
      const tool = typeof event.tool === 'string' ? event.tool : 'a tool'
      const said = typeof did === 'string' && did !== '' ? did : brief ? `${tool}: ${brief}` : tool
      return [`● ${cut(printable(said), SCREEN_MOST.width)}`]
    }
    case 'result':
      // What a command printed is its terminal's to show: here, only that it failed.
      return event.ok === false ? ['  ⎿ it failed', ''] : []
    case 'question': {
      const asks = Array.isArray(event.asks) ? event.asks : []
      const words = asks.map((one) => workWords((one as { ask?: unknown }).ask)).join('\n')
      return block('it asked', words)
    }
    case 'turn':
      return event.state === 'failed' || event.state === 'stopped'
        ? [`its turn ${event.state === 'failed' ? 'failed' : 'was stopped'}`, '']
        : []
    case 'note':
      return block('note', workWords(event.text))
    default:
      return []
  }
}

/** Words of a `work` event (`WorkText`) as text: `…` where the rest was not sent. */
function workWords(value: unknown): string {
  if (typeof value !== 'object' || value === null) return ''
  const { words, more } = value as { words?: unknown; more?: unknown }
  if (typeof words !== 'string') return ''
  const kept = printableLines(words).trim()
  return typeof more === 'number' && more > 0 ? `${kept}…` : kept
}

/** One message as an agent's screen draws it: who said it and where, its words, and a gap. */
function screenRows(said: NonNullable<ServerLine['message']>): string[] {
  const who = `${text(said.author, NAME_MOST)} · ${text(said.surface, NAME_MOST)}`
  const thread = said.conversation.startsWith('thread:') ? ' · thread' : ''
  const words = said.text === null ? '(no longer kept)' : printableLines(said.text)
  return [
    `${who}${thread}`,
    ...words.split('\n').map((row) => `  ${cut(row, SCREEN_MOST.width)}`),
    '',
  ]
}

/** A revision a server sent, as one a verb may echo: none where it is not one. */
/** A harness or model a line named, as text: null where it named none. */
function named(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const said = text(value, NAME_MOST)
  return said === '' ? null : said
}

function revOf(rev: unknown): string | null {
  return typeof rev === 'string' && rev !== '' && rev.length <= 64 ? rev : null
}

/** The project half of a task id. */
function projectOf(task: string): string {
  return task.slice(0, Math.max(0, task.indexOf('/')))
}

/** Text to draw: printable, trimmed and bounded. */
function text(value: string, most: number): string {
  const plain = printable(value).trim()
  const points = [...plain]
  return points.length <= most ? plain : `${points.slice(0, most - 1).join('')}…`
}

/** A row cut to so many code points, its trailing blanks gone. */
function cut(row: string, most: number): string {
  const points = [...row]
  return (points.length <= most ? row : points.slice(0, most).join('')).trimEnd()
}
