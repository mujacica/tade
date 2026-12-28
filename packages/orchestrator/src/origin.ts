import { type Arm, type Arming, narrowedArm, needsYouHere, type Who, whoOf } from '@tade/core'
import type { WorkerCapabilities } from '@tade/harnesses-core'

// What a turn's words may reach, as two closed tables.
//
// **This is the enforcement, and the sentence Tade prepends to a remote turn
// is not.** `cameFromAway` tells the model why a refusal is correct so it says
// so rather than hunting for another route; everything that actually refuses
// is here, in a pure function, in front of the two doors a tool call goes
// through. A model that read a stranger's words all day is exactly the thing
// that can be talked out of a paragraph, so nothing above depends on one.
//
// ## Two gates, because they answer different questions
//
// 1. **Whose tool is this?** (`allowTool`) The orchestrator's harness gives it
//    tools of its own — pi has `bash`, `write` and `edit` — and those never
//    touch Tade's code at all. Under a remote turn the answer for every one of
//    them is no: a remote turn may call **Tade's own tools and nothing else**,
//    and even among those only what the table below names. Asked by a
//    `tool_call` hook **inside Tade's own tools extension**, over the same
//    socket (`origin/allow`) — so it needs no approval mode and nothing about
//    a local turn changes, because the answer for a local turn is always yes.
// 2. **What may this call do?** (`allowMethod`) Tade's own tools come back out
//    to the `ToolHost` as methods, and a method is not a tool: one tool may
//    reach several, and some no tool reaches at all. Asked at dispatch, which is also what
//    stops a **direct** connection to the socket — a tool call Tade never
//    registered, or a second process of the same agent — from going round
//    gate 1 entirely.
//
// Neither stands in for the other. Gate 1 without gate 2 would leave the
// socket open to whatever connects to it; gate 2 without gate 1
// would leave `bash` wide open, which is the whole of the hole DESIGN.md's
// Phase 3 left: it worried about `said` and about what the transcript carries,
// and never about the model holding a shell.
//
// ## Why `said` could not have been the answer
//
// The shape everybody reaches for first is "a remote turn writes no `said`
// line, so `namedBy` finds nothing and an `asked`-tier setting is refused".
// It is true and it is not enough, in two ways that are both silent:
//
// - **`namedBy` reads the last forty lines the *person* said.** A remote turn
//   that asks for a setting the person happened to name on Tuesday is
//   authorised by their line. Writing no `said` of its own changes nothing
//   about the ones already there.
// - **`open`-tier settings need no words at all.** `settingReach`'s `open`
//   list is an ordinary request, so neither sentence above even applies.
//
// So the answer is not about what a remote turn writes. It is that
// `config/change` is not reachable from one, however the request is worded —
// and the same for every other door in the `local` half of the tables below.

/**
 * Whether a harness can run a narrowed turn at all, or why not.
 *
 * **Only a narrowed turn asks.** An owner's turn — a paired phone, every one
 * of which is the person's own — is answered by every gate here as the
 * keyboard's (`narrowedArm`), so there is nothing to hold and it runs on any
 * harness. A narrowed arm — a turn whose device has gone — is what this is
 * about.
 *
 * **Two declared capabilities, and a harness that lacks either serves no
 * narrowed turn.** Never a silent unrestricted run, which is the failure mode
 * this function exists to make impossible:
 *
 * - `permissionGate`, because gate 1 is the harness holding one of its own
 *   tool calls until Tade answers. Without that there is no moment at which
 *   `bash` can be refused, and a remote turn would reach a shell.
 * - `nativeExtensions`, for two reasons at once. The hook that asks gate 1
 *   lives in **Tade's own tools extension**, so it only exists where the
 *   harness loads Tade's code as its own modules — and the gate decides by
 *   **name**, which is only Tade's own name there. A harness handed the tools
 *   as an MCP server has neither: it renames them in its own way, and a gate
 *   that guessed at a prefix is a gate somebody gets past by registering a
 *   tool called `tade_status`.
 *
 * Both are declared rather than sniffed (R3): no branch anywhere reads the
 * harness's name, and a harness that grows the capability becomes eligible by
 * saying so. The sentence given back is the harness's own `why` where it has
 * one, because whatever reaches a person is a sentence somebody wrote.
 */
export function canBeArmed(
  capabilities: Pick<WorkerCapabilities, 'permissionGate' | 'nativeExtensions' | 'why'>,
): { ok: true } | { ok: false; why: string } {
  if (!capabilities.permissionGate) {
    return {
      ok: false,
      why:
        capabilities.why.permissionGate ??
        'cannot hold one of its own tool calls for a decision, so a message from away could reach any tool it has',
    }
  }
  if (!capabilities.nativeExtensions) {
    return {
      ok: false,
      why:
        capabilities.why.nativeExtensions ??
        'is not given Tade’s tools as its own, so Tade cannot tell one of them from a tool of the harness by name',
    }
  }
  return { ok: true }
}

// `Arming` is **`@tade/core`'s**, re-exported here so `tool-host.ts` reads it
// beside the tables it is asked about. It lives in the domain for the reason
// the away view's own sentences do: the window implements it and this package
// consumes it, and `@tade/app` cannot import this one — so a second spelling
// of the same three functions was the alternative.
export type { Arming }

/** What a tool or a method is reachable as. */
export type Reaching =
  /** Reachable from a narrowed turn: a read, narrowed itself. */
  | { kind: 'read' }
  /**
   * Never from a narrowed turn, and the clause saying why. A paired phone is
   * the person's own and is not narrowed, so it reaches these as the keyboard
   * does (`narrowedArm`): every clause is about words that might not be theirs.
   */
  | { kind: 'local'; because: string }

/** The decision: a sentence the caller is given when it is no. */
export type Allowed = { ok: true } | { ok: false; said: string }

// The four clauses the `local` half is written with. Grouped rather than one
// per entry, because the argument really is the same for each group and
// fifty-odd hand-written sentences would be fifty-odd chances to write a
// comfortable one.
const EXECUTES = 'it turns words into something running on this machine, as you, with your keys'
const GRANTS = 'it widens what an agent may do, or hands out a credential or a tool'
const PUBLISHES = 'it puts work, or Tade’s own reach, somewhere other people see it'
const CONFIRMS = 'the confirmation it needs is a person’s own second press, which a sentence is not'
const READS_WIDE =
  'what it answers carries more than this device may read — a command, a path, an agent’s own bytes'
// The fifth, and the only one that is not about what a call can reach: it is
// about what a call can make *stop being said*. Recording a decision about a
// document takes it off the list the person reads to find out that an analysis
// is still unread — so a phone that could write one could clear something
// nobody ever saw waiting, which is the one failure the list exists to prevent.
const DECIDES_FOR_SOMEBODY =
  'it writes down a decision, and a decision recorded from away is one the person never saw waiting'
// Reached by no tool at all: the tools process reporting its own crash,
// which no turn asks for, so nothing a phone says can write it.
const NO_TURN =
  'no tool reaches it: it is the tools process saying it broke, not anything a turn asks for'
// What a device could once be granted, before every paired device was the
// person's own: each kept as the reason it is refused to a turn whose device
// has gone.
const ANSWERS = 'approving a command an agent here is waiting on is running it'
const STEERS =
  'a steer reaches an agent running here, and a note every agent here, as the person’s own words, and those agents have a shell'
const TIDIES = 'it stops or sets aside work somebody started, which is the person’s to decide'

/**
 * Every one of Tade's own tools, and what a remote turn may do with it.
 *
 * **Exhaustive, and a test holds it against `orchestratorTools()`.** A tool
 * added without a line here fails that test rather than arriving reachable or
 * arriving silently refused — the first is the hole and the second is a
 * capability that stops working with nobody told. At runtime an unknown name
 * is refused (`reachOfTool`), so the failure direction is safe either way.
 *
 * The shape of what is left reachable: **reading, and nothing else** — and the
 * read is a device's own projection, which refuses one that has gone.
 *
 * **It is a narrowed arm's table, and the person's own phone never reads
 * it.** Every paired phone is them (`Arm`'s owner variant with `theirs`), so `allowTool` and `allowMethod` answer its turn as the keyboard's
 * and every `local` line below is open to it — `tade_project_sync`, starting
 * work, a terminal, a setting — because the only reason each is held is that
 * the words might not be the person's. What stays out of reach from their phone
 * is what stays out of reach from the Mac too, and is enforced in the window
 * for every arm: a `never` setting (`settingReach`), and an act that needs a
 * line the person said, which an agent's output never is (`namedBy`).
 */
export const REMOTE_TOOLS: Readonly<Record<string, Reaching>> = {
  // The one read, and it is narrowed rather than trusted: under a narrowed arm
  // `status/read` is answered with *that device's own projection* — the same
  // pathless, per-device tree the phone held — which throws for a device that
  // has gone.
  tade_status: { kind: 'read' },

  // Answering what an agent is waiting on.
  tade_approvals: { kind: 'local', because: ANSWERS },
  tade_approve: { kind: 'local', because: ANSWERS },
  tade_deny: { kind: 'local', because: ANSWERS },

  // Typing into a running agent, and a note every agent is told.
  tade_steer: { kind: 'local', because: STEERS },
  tade_remember: { kind: 'local', because: STEERS },
  // Setting work aside and taking it back up, like `task/park`.
  tade_park: { kind: 'local', because: TIDIES },
  tade_resume: { kind: 'local', because: TIDIES },

  // Execution, by every route it has.
  tade_run_start: { kind: 'local', because: EXECUTES },
  tade_terminal_open: { kind: 'local', because: EXECUTES },
  tade_terminal_run: { kind: 'local', because: EXECUTES },
  tade_terminal_close: { kind: 'local', because: EXECUTES },
  tade_terminal_rename: { kind: 'local', because: EXECUTES },
  tade_chat_open: { kind: 'local', because: EXECUTES },
  tade_chat_reopen: { kind: 'local', because: EXECUTES },
  tade_write_extension: { kind: 'local', because: EXECUTES },
  tade_plan: { kind: 'local', because: EXECUTES },
  tade_task_create: { kind: 'local', because: EXECUTES },
  // Makes work, parked for the person: it is still work, and work is theirs to ask for.
  tade_propose_check: { kind: 'local', because: EXECUTES },
  tade_template_use: { kind: 'local', because: EXECUTES },
  tade_schedule: { kind: 'local', because: EXECUTES },
  // Starts the work a schedule or a watch proposed, or drops it.
  tade_proposal_decide: { kind: 'local', because: EXECUTES },
  // Installs software on this machine, and ends the window: both are acts the
  // person at it asks for in their own words (`UPDATE_REACH`, `RELOAD_REACH`).
  tade_updates_run: { kind: 'local', because: EXECUTES },
  tade_reload: { kind: 'local', because: EXECUTES },
  // Edits the person's own shell files, on their word (`ENV_MOVE_REACH`).
  tade_env_move: { kind: 'local', because: EXECUTES },
  // Work on a linked Tade Server, over this window's own link, on the person's
  // words (`wire/server-tools.ts`): a steer, a start, a stop, work queued there,
  // words to the orchestrator there.
  tade_server_act: { kind: 'local', because: EXECUTES },
  tade_server_say: { kind: 'local', because: EXECUTES },
  // Threads and channels, through the window's Threads place: lines every
  // surface draws, and a channel made on the person's words (`CHANNEL_REACH`).
  tade_thread: { kind: 'local', because: PUBLISHES },
  // Every thread's title and where it is, and its agent's folder: wider than a device's own view.
  tade_threads: { kind: 'local', because: READS_WIDE },
  tade_background: { kind: 'local', because: EXECUTES },

  // Grants, credentials, and who is asked.
  tade_setting_change: { kind: 'local', because: GRANTS },
  tade_settings: { kind: 'local', because: GRANTS },
  tade_watch_change: { kind: 'local', because: GRANTS },
  tade_watches: { kind: 'local', because: GRANTS },
  tade_project_open: { kind: 'local', because: GRANTS },
  tade_project_close: { kind: 'local', because: GRANTS },
  tade_project_rename: { kind: 'local', because: GRANTS },
  tade_project_configure: { kind: 'local', because: GRANTS },
  tade_project_reorder: { kind: 'local', because: GRANTS },
  // Moves a checkout's branch on this machine: git run here, as you.
  tade_project_sync: { kind: 'local', because: EXECUTES },
  tade_agent_model: { kind: 'local', because: GRANTS },
  tade_agent_calls: { kind: 'local', because: GRANTS },
  tade_task_bump: { kind: 'local', because: GRANTS },
  tade_agent_thinking: { kind: 'local', because: GRANTS },
  tade_agent_account: { kind: 'local', because: GRANTS },
  tade_orchestrator_model: { kind: 'local', because: GRANTS },
  tade_limits: { kind: 'local', because: GRANTS },
  tade_intake: { kind: 'local', because: GRANTS },
  tade_intake_show: { kind: 'local', because: GRANTS },
  tade_propose_skill: { kind: 'local', because: GRANTS },

  // Work, or Tade's own reach, becoming visible to other people.
  tade_updates: { kind: 'local', because: PUBLISHES },
  tade_queue_change: { kind: 'local', because: PUBLISHES },
  tade_agent_rename: { kind: 'local', because: PUBLISHES },

  // Asking again does not undo it, so the confirmation is a person's own
  // second press. The `done` verb has one and this has nowhere to put one.
  tade_done: { kind: 'local', because: CONFIRMS },
  tade_run_stop: { kind: 'local', because: CONFIRMS },
  tade_run_cleanup: { kind: 'local', because: CONFIRMS },

  // Reads whose answer is wider than a device's own view: a lane's bytes, a
  // journal detail, a note's words, a template's prompt, a chat's working
  // directory. Each is a *reading* decision with its own threat model, and the
  // away view already serves what it has decided to serve.
  tade_logs: { kind: 'local', because: READS_WIDE },
  // This machine's sign-ins and keys by name, and where each is set: paths on it.
  tade_machines: { kind: 'local', because: READS_WIDE },
  // A linked server's projects, agents and conversations: another machine's
  // work, wider than any device's own view of this one.
  tade_servers: { kind: 'local', because: READS_WIDE },
  tade_server_read: { kind: 'local', because: READS_WIDE },
  // A path in Tade's home, and a task id for tasks the away view no longer
  // draws: a read wider than a device's own view, like the rest of this group.
  tade_documents: { kind: 'local', because: READS_WIDE },
  tade_notes: { kind: 'local', because: READS_WIDE },
  tade_file_read: { kind: 'local', because: READS_WIDE },
  tade_terminal_read: { kind: 'local', because: READS_WIDE },
  tade_terminal_search: { kind: 'local', because: READS_WIDE },
  // What every agent said and did, out of their records: wider than any device's own view.
  tade_search_said: { kind: 'local', because: READS_WIDE },
  tade_terminal_list: { kind: 'local', because: READS_WIDE },
  tade_chat_list: { kind: 'local', because: READS_WIDE },
  tade_run_list: { kind: 'local', because: READS_WIDE },
  tade_queue: { kind: 'local', because: READS_WIDE },
  tade_templates: { kind: 'local', because: READS_WIDE },
  tade_personas: { kind: 'local', because: READS_WIDE },
  // A persona proposed or decided is a decision about what every later agent is told.
  tade_persona_propose: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  tade_persona_decide: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  tade_template_dry_run: { kind: 'local', because: READS_WIDE },

  // Its own clause, because it is the only one here that is not about what a
  // call can reach.
  tade_document_triage: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  // Answering a question settles it for whoever asked, and passing one on says
  // who decides it: from away, both are decisions the person never saw waiting.
  tade_ask: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  tade_answer: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  // Takes an item out of the person's Inbox, which from away is one they never saw go.
  tade_ask_withdraw: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  // An agent's own words, and what was answered: wider than a device's view.
  tade_inbox: { kind: 'local', because: READS_WIDE },
  // Takes the person's own words out of what every agent is told, on a line of
  // theirs the window checks — a decision about their notes they never saw
  // proposed, if a phone could make it.
  tade_notes_retire: { kind: 'local', because: DECIDES_FOR_SOMEBODY },
  // Deleting a document cannot be asked back, and the one who decides it is
  // the person at this machine — the second press is theirs, like `tade_done`.
  tade_document_delete: { kind: 'local', because: CONFIRMS },
  tade_documents_cleanup: { kind: 'local', because: CONFIRMS },
}

/**
 * What a remote turn may do with a tool of this name.
 *
 * **An unknown name is refused**, which is the direction that matters: the
 * names that reach here are whatever the harness registered, so a tool of the
 * harness's own (`bash`), one an extension added, and one a future version of
 * Tade declared all arrive as names this table has never heard of. Allowing by
 * default would make every one of them reachable; refusing by default makes a
 * forgotten line a capability that stops working, which somebody notices and
 * nobody regrets.
 */
export function reachOfTool(tool: string): Reaching {
  return (
    REMOTE_TOOLS[tool] ?? {
      kind: 'local',
      because: 'it is not one of the tools Tade offers a paired device',
    }
  )
}

/**
 * Gate 1: whether this turn may call a tool of this name at all.
 *
 * Local is allowed without being asked anything — there is no list a local
 * turn is checked against, which is the type saying that local control is
 * unchanged rather than a comment promising it.
 */
export function allowTool(tool: string, arm: Arm): Allowed {
  const role = roleRefuses(reachOfTool(tool), arm, `\`${tool}\``)
  if (role) return role
  // An owner device's turn is answered exactly as a local one (`Arm`'s owner
  // variant has the argument): no table is asked, so none can be got wrong.
  if (!narrowedArm(arm)) return { ok: true }
  const reaching = reachOfTool(tool)
  if (reaching.kind === 'local')
    return { ok: false, said: needsYouHere(`\`${tool}\`: ${reaching.because},`) }
  return { ok: true }
}

/**
 * What a user's role on a team's Tade Server refuses, before anything else is
 * asked (design §4.2: the orchestrator is gated by the user's role); null
 * where it refuses nothing. Read off the arm, which the server built from
 * `people.yaml` for this turn: an admin and the owner reach what the keyboard
 * does; a member reaches everything but what is everybody's — a setting, a
 * project, a key, a watch, a model (`GRANTS`); a viewer only reads, which is
 * the narrowed arm's table.
 */
export function roleRefuses(reaching: Reaching, arm: Arm, what: string): Allowed | null {
  if (arm.how !== 'owner' || arm.role === undefined || arm.role === 'admin') return null
  if (reaching.kind === 'read') return null
  if (arm.role === 'viewer')
    return {
      ok: false,
      said: `${what} is refused: a viewer on this Tade Server only reads. Ask an admin to make you a member.`,
    }
  if (reaching.because === GRANTS)
    return {
      ok: false,
      said: `${what} is refused: ${reaching.because}, and on this Tade Server that is an admin’s. Ask one.`,
    }
  return null
}

/** The local half of the table, written once: every method that is never remote. */
function never(because: string): Reaching {
  return { kind: 'local', because }
}

/**
 * Every `ToolHost` method, and what a remote turn may do with it.
 *
 * **Exhaustive, and a test holds it against the host's own method names.** The
 * ratchet `reach.test.ts`'s `decided` set is, for the same reason: a method
 * added without a line here is a method whose authority nobody decided, and
 * the compiler cannot ask the question because the host's methods are a record
 * of closures rather than a type.
 *
 * It is **not** a copy of `REMOTE_TOOLS` in another vocabulary. The two tables
 * are keyed by different things and one is not derivable from the other: a
 * tool may shell out to the CLI and reach no method at all (`tade_notes`), and
 * a method may be reachable by more than one tool (`task/park`, from
 * `tade_park` and `tade_resume`). What they share is that both default to no.
 */
export const REMOTE_METHODS: Readonly<Record<string, Reaching>> = {
  // **The gate itself**, which has to be reachable from the turn it is for:
  // Tade's own tools extension asks it before every tool call, and a gate that
  // refused to answer during a remote turn would refuse every tool including
  // the one read it may make. It answers its own decision and nothing else, so
  // what a narrowed turn learns from it is what the refusal would have told it.
  'origin/allow': { kind: 'read' },
  // The one read of Tade's own state, and the narrowing is in the handler:
  // under a narrowed arm it answers that device's own projection rather than
  // `tade status`.
  'status/read': { kind: 'read' },

  'worker/pending': never(ANSWERS),
  'worker/decide': never(ANSWERS),
  'worker/steer': never(STEERS),
  'memory/remember': never(STEERS),
  'memory/retire': never(DECIDES_FOR_SOMEBODY),
  'memory/read': never(READS_WIDE),
  'file/read': never(READS_WIDE),
  'worker/stop': never(TIDIES),
  'worker/remove': never(CONFIRMS),
  'task/park': never(TIDIES),
  'task/create': never(EXECUTES),
  'check/propose': never(EXECUTES),
  'task/done': never(CONFIRMS),
  'task/rename': never(PUBLISHES),
  // A path, which is what a narrowed device is never handed.
  'task/worktree': never(READS_WIDE),
  'queue/plan': never(EXECUTES),
  'queue/list': never(READS_WIDE),
  'documents/list': never(READS_WIDE),
  'documents/triage': never(DECIDES_FOR_SOMEBODY),
  'inbox/ask': never(DECIDES_FOR_SOMEBODY),
  'inbox/answer': never(DECIDES_FOR_SOMEBODY),
  'inbox/withdraw': never(DECIDES_FOR_SOMEBODY),
  'inbox/list': never(READS_WIDE),
  'documents/delete': never(CONFIRMS),
  'documents/cleanup': never(CONFIRMS),
  'queue/change': never(PUBLISHES),
  'queue/schedule': never(EXECUTES),
  'queue/decide': never(EXECUTES),
  'template/list': never(READS_WIDE),
  'template/dry-run': never(READS_WIDE),
  'template/use': never(EXECUTES),
  'persona/list': never(READS_WIDE),
  'persona/propose': never(DECIDES_FOR_SOMEBODY),
  'persona/decide': never(DECIDES_FOR_SOMEBODY),
  'intake/list': never(GRANTS),
  'intake/show': never(GRANTS),
  'config/settings': never(GRANTS),
  'config/change': never(GRANTS),
  'watch/list': never(GRANTS),
  'watch/change': never(GRANTS),
  'project/open': never(GRANTS),
  'project/close': never(GRANTS),
  'project/rename': never(GRANTS),
  'project/reorder': never(GRANTS),
  'project/configure': never(GRANTS),
  'project/sync': never(EXECUTES),
  'plan/limits': never(GRANTS),
  'trouble/report': never(NO_TURN),
  'extension/call': never(GRANTS),
  'worker/model': never(GRANTS),
  'worker/bump': never(GRANTS),
  'worker/thinking': never(GRANTS),
  'worker/account': never(GRANTS),
  'orchestrator/model': never(GRANTS),
  'worker/start': never(EXECUTES),
  'worker/fresh': never(EXECUTES),
  'worker/calls': never(GRANTS),
  'updates/read': never(PUBLISHES),
  'updates/run': never(EXECUTES),
  'window/reload': never(EXECUTES),
  'machines/read': never(READS_WIDE),
  'machines/env-move': never(EXECUTES),
  'servers/read': never(READS_WIDE),
  'servers/conversation': never(READS_WIDE),
  'servers/act': never(EXECUTES),
  'servers/say': never(EXECUTES),
  'threads/act': never(PUBLISHES),
  'threads/list': never(READS_WIDE),
  // A topic's agent is an agent started or stopped on this machine, as `chat/open` and `worker/stop` are.
  'thread/agent': never(EXECUTES),
  'thread/stop': never(TIDIES),
  // A background job is a command or an agent running on this machine, as a terminal's run is.
  'jobs/start': never(EXECUTES),
  'jobs/stop': never(TIDIES),
  'jobs/list': never(READS_WIDE),
  'worker/list': never(READS_WIDE),
  'events/read': never(READS_WIDE),
  'chat/list': never(READS_WIDE),
  'chat/open': never(EXECUTES),
  'chat/reopen': never(EXECUTES),
  'terminal/list': never(READS_WIDE),
  'terminal/open': never(EXECUTES),
  'terminal/close': never(EXECUTES),
  'terminal/rename': never(EXECUTES),
  'terminal/run': never(EXECUTES),
  'terminal/read': never(READS_WIDE),
  'terminal/search': never(READS_WIDE),
  'said/search': never(READS_WIDE),
  'lane/write': never(EXECUTES),
}

/** Gate 2: whether this call may go through to the window. */
export function allowMethod(method: string, arm: Arm): Allowed {
  const known = REMOTE_METHODS[method] ?? {
    kind: 'local',
    because: 'it is not something a paired device may reach',
  }
  const role = roleRefuses(known, arm, `\`${method}\``)
  if (role) return role
  if (!narrowedArm(arm)) return { ok: true }
  const reaching = known
  if (reaching.kind === 'local') {
    return { ok: false, said: needsYouHere(`\`${method}\`: ${reaching.because},`) }
  }
  return { ok: true }
}

/**
 * What a `memory/remember` call writes as its `by`, under either arm.
 *
 * **Rewritten rather than trusted**, because the tool sends `by: 'orchestrator'`
 * and that is true of a local turn and false of a remote one: a note the
 * orchestrator wrote because a phone asked it to is the phone's, and a note
 * filed as the orchestrator's own is the provenance hole one layer down from
 * the `said` one. The word is `byOf`'s, which is the same word the device's
 * own `note` verb writes, so the two doors agree.
 */
export function writtenBy(arm: Arm, said: unknown): string {
  const who: Who = whoOf(arm)
  if (who.how === 'remote') return `device ${who.device}`
  return typeof said === 'string' && said !== '' ? said : 'tade'
}

/** One approval, as the orchestrator is told it. */
export interface WaitingOut {
  run: string
  task: string
  request: string
  /** The tool's **name**, and never the command. */
  tool: string
  at: number
}

/**
 * The approvals waiting, as the orchestrator is told them: on which task, and
 * the name of what is waiting.
 *
 * **The summary is the field this exists to leave out.** `describeToolCall`
 * renders `bash: <the whole command>` and `read <an absolute path>` — it is the
 * tool call itself, which is exactly what the away view refuses to put on a
 * phone (`TaskIn.approval` carries the tool's name and the count and nothing
 * else). `tier`, `rule` and `reason` go for the lesser version of the same
 * reason — none of them is needed to say yes or no, and `reason` quotes the
 * policy's own clause about a command.
 *
 * Hand-written field by field rather than a delete of three keys, because a
 * field added to `PendingApproval` next month must not arrive here by default.
 */
export function waiting(
  approvals: readonly { run: string; task: string; requestId: string; tool: string; at: number }[],
): WaitingOut[] {
  return approvals.map((one) => ({
    run: one.run,
    task: one.task,
    request: one.requestId,
    tool: one.tool,
    at: one.at,
  }))
}
