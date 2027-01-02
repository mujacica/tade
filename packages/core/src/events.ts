import { z } from 'zod'
import { type ReadableEventType, typeNow } from './event-names.ts'

// The event log is the system's memory: append-only, and the journal that
// answers "what was I doing last Tuesday". Every event carries an urgency,
// and the attention policy decides which surfaces render it.

export const Urgency = z.enum(['blocking', 'notable', 'routine', 'trace'])
export type Urgency = z.infer<typeof Urgency>

/** Lower is more important. Used for ordering and for dropping under pressure. */
export const URGENCY_RANK: Record<Urgency, number> = {
  blocking: 0,
  notable: 1,
  routine: 2,
  trace: 3,
}

/**
 * Who a record says did something.
 *
 * Three answers and not two, because the third is load-bearing: `you` is the
 * keyboard, `orchestrator` is the thing you talk to acting on your word, and
 * `device <id>` is **a request from a paired device** — which is not the
 * person's own doing and must never be written as though it were.
 * `historyFrom` reads a `by` that is not `you` as *not something you did*, and
 * `namedBy` authorises an `asked`-tier setting change only against words
 * somebody actually said. A remote act recorded as `you` would quietly widen
 * both (`ACTING_IS_NOT_YOU`).
 *
 * The device's **id** and never its label: a label is a person's own words
 * about their own phone, and an id is sixteen hex characters that mean nothing
 * on their own. `@tade/web`'s `byOf` is the one place either becomes one of
 * these.
 */
export type Asker = 'you' | 'orchestrator' | `device ${string}`

export const EventType = z.enum([
  // lanes
  'lane_opened',
  /** Picked up again on open, still running from a previous window. */
  'lane_adopted',
  'lane_exited',
  'lane_closed',
  'output',
  'input',
  // tasks
  'task_created',
  /** A size change acknowledged on the same agent conversation, or its guarded hold. */
  'task_bumped',
  'task_bump_held',
  /** A cited verdict about the exact task's change, not a judge probability. */
  'jev_confirmed',
  /** An agent that started without a branch got one, named for its work. */
  'task_named',
  'task_removed',
  /**
   * What became of the copy a removal keeps of work main lacks (`kept_*` on
   * `task_removed`), under the removed task's name: `state` is `kept` where the
   * disk sweep made one, `brought back` as the task `as`, or `landed` where main
   * has all of it and the copy was deleted.
   */
  'kept_work',
  /**
   * What a removed task's agent left unfinished in the temporary folder its
   * harness gave its session was saved as patches: from where (`folder`), to
   * where (`saved`, in Tade's home under the task's name), the checkouts it
   * was in (`checkouts`), and the patches' size (`bytes`). Written before the
   * folder goes, so a deletion cut short still says where the work is.
   */
  'scratch_saved',
  /**
   * The temporary folder a removed task's agent was given is gone: which
   * (`folder`), whose (`harness`), its size on the disk (`bytes`), and where
   * what was unfinished in it is kept (`saved`, or null where nothing was).
   */
  'scratch_deleted',
  /**
   * That folder was kept instead, whole or in part, and why (`why`): a process
   * of its lane still running, work that could not be saved, a look that could
   * not be had. Nothing looks at it again by itself, so this line is the one
   * record that it is there. `bytes` is its size now, absent where nobody could
   * tell; `saved` as above; `deleted` is true where a deletion was begun and
   * not finished, so the folder is no longer whole.
   */
  'scratch_kept',
  /**
   * One pass of the disk sweep (`@tade/workbench`'s `sweep.ts`) took something
   * away: per kind (`scratch`, `documents`, `transcripts`, `batch`, `saved`,
   * `worktrees`) how many and how many bytes, with the paths; `patches`, where
   * unfinished work it found was saved first; `trouble`, what it could not
   * look at or left, in words; and `kept`, each finished task whose worktree it
   * kept and why (`{ task, because }`). A pass that took nothing, met no
   * trouble and kept what the last line said it kept writes nothing, or the
   * journal would grow to say it is not.
   */
  'disk_swept',
  /**
   * An archived conversation of a removed task was deleted by the disk sweep
   * (`conversations.keep`'s days and gigabytes): whose (`harness`),
   * the file (`path`), its size (`bytes`), when it was archived (`archived`)
   * and why, in words (`because`). One line per conversation.
   */
  'conversation_pruned',
  /**
   * The disk Tade's home or a project is on has less free than
   * `disk.warn_below_gb`, or than 5% of it: which (`path`), what is
   * free (`free`, `size`, bytes), the biggest of Tade's own folders on it
   * (`top`), and what the sweep could still take (`could`). Written once
   * when it drops below and again only after it has recovered.
   */
  'disk_low',
  /**
   * One look at the folders running agents write in (`disk-ledger.ts`), once
   * an hour while a window is open: `folders`, each with its `path`, `bytes`
   * (null where it could not be sized), `kind` (`work`, `scratch`, `build`),
   * the `tasks` that write in it and whether it is `shared`. What `tade disk`
   * and the soft cap fold.
   */
  'disk_measured',
  /**
   * The work went to another machine of the person's,
   * written on the task here: `to` (the machine, by its name here), `as` (its
   * id there), `how` (`queued`, started there instead of here; or `running`,
   * its agent committed and pushed, the work carries on there and the agent
   * here was stopped), and `branch` and `head` it begins from there. The
   * conversation never moves, so the line says where the work went, not the
   * agent.
   */
  'task_moved',
  /**
   * Work another machine of the person's handed this one, written on the task
   * it was made into: `from` (what that machine calls itself), `was` (its id
   * there), `device` (the owner device that asked), and `branch` and `head`
   * where it begins from what was pushed there.
   */
  'task_taken',
  /**
   * A running task was being handed to another machine — written by nothing now,
   * written on the task here, because nothing else remembers a hand-over in
   * flight once the window that asked is gone: asked — `to` (the machine),
   * `there` (its project there), `branch`, `head` (the commit its agent was
   * told at, which a push past answers) and `by` — once its agent is told to
   * commit and push; or let go of without moving, with `ended` saying why.
   * `task_moved` is the other way one ends.
   */
  'task_handing',
  /**
   * A change that spans repositories was named: its slug and the sentence
   * that asked for it, verbatim, written once when the plan is made. The
   * effort itself is the fold of the task files that name it — this is here
   * for the same reason `intent_spoken` is, because nothing else can recover
   * the sentence once those files are gone.
   */
  'effort_named',
  /**
   * A stored workflow was stamped out: which template, which version, and the
   * content hash of the published snapshot it was made from.
   *
   * Here because the snapshot is the only thing that remembers *what* the
   * shape was, and this is the only thing that remembers *which* snapshot a
   * run came from — a template's draft moves on, and without this line a task
   * made in March reads as having come from whatever the file says today.
   */
  'template_used',
  'state_change',
  /**
   * A task finished: its agent said so, a person marked it, or Tade saw its
   * own rule met. What work waiting on it waits for.
   */
  'task_done',
  /**
   * A task's agent opened a review, written once its forge had made it: `url`, `number`, `title`,
   * `branch`. The `tool_call` before it is written before the call runs, so one that failed reads
   * the same there.
   */
  'review_opened',
  /**
   * The review a task opened was merged or closed, as its forge said
   * (`review.settled`): `state`, `url`, `number`. What the `settled` done rule
   * is met by (`settledFrom`); it finishes nothing by itself.
   */
  'review_settled',
  /**
   * A gate on finished work began a look at a task (`gate.ts`): `gate`, `run`,
   * `why`, `until` — when a look that never ends stops holding. Written on the
   * task it judges, which counts as not finished while it checks.
   */
  'gate_checking',
  /**
   * What a gate's look came to: `gate`, `run`, `state` (the check row's),
   * `summary`, `points` (a short line each), `shots` (outside the task's
   * folder), `decides` (`orchestrator` or `person`: who settles a red). Only
   * `failed` holds the task from counting as finished.
   */
  'gate_judged',
  /**
   * A gate that is on and cannot run here, said once for each thing it is
   * missing: `gate`, `problem`. It holds nothing meanwhile.
   */
  'gate_missing',
  /** The orchestrator passed a red that was its to decide on to the person: `gate`, `run`, `why`. */
  'gate_passed',
  /**
   * A gate's red verdict settled: `gate`, `run`, `how` (`overruled` or `sent
   * back`), `said`, `by` (who carried it out), `decided` (whose decision it
   * was, `orchestrator` or `person`; older lines do not say) and `looked`, what
   * an overruling orchestrator looked at. The task counts as finished again,
   * or is worked again.
   */
  'gate_settled',
  /**
   * A finished agent's lane was closed by `close_when_done`: `done_by`, who
   * finished it; `setting`, the key that said to, or `boxed` for a server's
   * box, which goes with its task whatever the key says; `lost`, that its process had
   * already gone with the window. One closed for doing nothing (`close_idle_hours`)
   * has `idle_ms`, how long, and no `done_by`: it is not a claim that the task is
   * finished. What is closed is the lane and nothing else.
   */
  'agent_closed',
  /**
   * Work the orchestrator started in the background so its turn could end
   * (`jobs.ts`): `job` (its id), `kind` (`command` or `helper`), `what` (its
   * own few words), `command` or `agent`, `cwd`, `limit_s`. Never the line's
   * own `task`, so nothing reads it as a turn of one: a job a task's agent
   * left running names it in `detail.task`, and that agent is told its end.
   */
  'job_started',
  /**
   * It ended by itself: `job`, `code`, `signal`, `took_ms`, and `bytes`
   * of what it printed. What it printed is in its folder, never here.
   */
  'job_finished',
  /**
   * It was ended: `job`, `by` (who asked), and `why` in words — asked, past
   * its time limit, its memory, writing too fast, reading outside the projects,
   * or Tade closing.
   */
  'job_stopped',
  /**
   * A job a window before this one left running whose end nobody saw: its
   * keeper died with the machine, or Tade closed before it could say. `job`
   * and `why`; said once, so the count never carries a job that is gone.
   */
  'job_lost',
  /**
   * An agent handed over the document its task produces before finishing:
   * `produces` (the path), `bytes`, `missing`, `asked` — the one thing it needs
   * the person to decide, in its words — `waits`, whether it has stopped
   * until they do, and `version`, the copy kept of it as it was handed over
   * (`document-versions.ts`), which a `task_done` with a document has too.
   *
   * Its own line rather than a `task_done`, because the commonest reason a plan
   * or an analysis goes back to somebody is a question, and an agent that asked
   * one is not finished: work waiting on it must not start. `asked` and never
   * `because` or `why`, which are on telemetry's allow-list.
   */
  'document_ready',
  /**
   * Somebody read the document a task produced and said what they decided.
   *
   * The one thing about a document that **cannot be asked again**, which is
   * the only reason it is written down: what work followed is derived from the
   * tasks that name it and from its agent being started again, but "I read it
   * and nothing should follow" leaves no mark anywhere else, and that is the
   * answer a document waits on most often. Without it the only way to clear a
   * document off the list is to queue work, which is the incentive backwards.
   *
   * It carries **whose** decision and **their sentence**, because the sentence
   * is the whole value of the record — a bare flag is a flag that goes unset.
   * The sentence is `decided` and never `because`: `because` is on telemetry's
   * allow-list, and a sentence about somebody's work never leaves the machine.
   *
   * `approved: true` is the person approving it, with `said`, the line of
   * theirs that did — what queued work waiting on that approval waits for.
   */
  'document_triaged',
  /**
   * The person answered an agent directly, in its own lane, rather than
   * through the orchestrator: `words`, exactly as they typed them, and `how`
   * Tade knows — `lane`, its harness heard them typed and told them apart from
   * Tade's own (`typed_in_lane`), or `agent`, its agent said so
   * (`tade_person_answered`) where the harness cannot tell, with `asked`, what
   * it says they answered. `clipped`, the full length, where the words were
   * longer than a line keeps.
   *
   * Told rather than derived because the orchestrator never sees a lane: it
   * put a question to the person, and without this it goes on treating it as
   * open. It answers a document handed over and waiting (`documentsIn`), and
   * is news (`eventNews`). Never a `said` line: it authorises nothing
   * (`namedBy` reads only those), since the second kind is an agent's word.
   */
  'person_answered',
  /**
   * A document a task produced was moved to where documents are kept now —
   * out of its task's own folder, which goes when the task does, into the
   * project's documents folder. `from` and `into`, so the fold follows it and
   * a path somebody wrote down last week can still be traced — `into` and
   * never `to`, which is on telemetry's allow-list, and a path names a task.
   */
  'document_moved',
  /**
   * A document a task produced was deleted: `path`, whose call it was (`by` —
   * a person, the orchestrator on somebody's say-so, or `cleanup`) and
   * `explained`, in their words, with `versions`, how many kept copies of it
   * went too and their `bytes`. Written after the file went, and the only
   * answer there will ever be to "what happened to it". `explained` and never
   * `why`, for the reason `document_triaged` says `decided`: `why` is on
   * telemetry's allow-list, and a sentence about somebody's work stays here.
   */
  'document_deleted',
  /**
   * A document nobody had decided about was looked for and its file was not
   * there: `path`, and `what` went — `file`, deleted outside Tade, or
   * `project`, its project's whole folder in Tade's home removed. Written by
   * the look (`lookForGoneDocuments`), never by a person, so it is not a
   * decision: the document is said to be gone (`documentsIn`), may be closed
   * with one decision, and stops being listed once it is old
   * (`waitingDocuments`) rather than waiting on somebody for ever.
   */
  'document_gone',
  /**
   * The person answered a document's decision in the Inbox, in their own
   * words, and it was handed to the orchestrator to act on: `path`, `words`,
   * `by`. **Not a decision**: the orchestrator steers the agent that asked,
   * queues what follows or says nothing does, and records the decision once
   * with `tade_document_triage`. Until it has, the document is with Tade
   * rather than waiting on the person (`waitingItems`).
   */
  'document_answered',
  /**
   * Somebody added to what a task's agent is told.
   *
   * The line carries **how much** was added and who added it, and never a word
   * of it: the text is in the task's own context file, where the agent reads
   * it, and a journal holding a second copy would put somebody's words in two
   * places with one of them unreachable. Here rather than folded into
   * `state_change` because a context edit changes nothing about the task's
   * state and everything about what the next turn does.
   */
  'context_added',
  /**
   * A note stopped being told to anybody: `noted` (when it was taken, which
   * with its words names it), `scope`, its `summary` where it has one, `by` —
   * `cleanup`, the orchestrator on the person's line (`said`), or the person —
   * and `explained`, the sentence. `rule` is which of the cleanup's two it
   * was. Never the note's words, for `context_added`'s reason: they are in
   * `memory.jsonl`, where it is still read on asking.
   */
  'note_retired',
  /**
   * The person ticked a to-do item (`todos.ts`): they looked at the work and
   * it is what they wanted — or took the tick back (`confirmed: false`). `by`
   * is who pressed. The one stage of an item nothing Tade sees can say, so it
   * is written rather than derived; the work starting again takes it back.
   */
  'todo_confirmed',
  /**
   * The person put something on the to-do list for themselves: `todo` (its id), `words`,
   * its `project` where it is about one, and `until` (ms) for a reminder. No agent starts.
   */
  'todo_added',
  /**
   * An item on the to-do list was reworded, or left until a time: `todo`, `words` as they now
   * are, and `until` (ms, or 0 for no time) where that is what changed.
   */
  'todo_changed',
  // the queue
  /** Queued work started: what it waited on finished, its time came, or someone started it. */
  'queue_started',
  /** Queued work is held: what it waits on failed, stopped or went, or it could not start. */
  'queue_held',
  /** Someone changed queued work: paused it, resumed it, started it anyway, or chose to wait. */
  'queue_changed',
  /**
   * Two pieces of live work would collide (`conflicts.ts`): what, between whom,
   * over which files — or, with `gone`, that a collision told before is no
   * longer there. Written when the orchestrator is told, so it is told once.
   */
  'conflict_forecast',
  /**
   * A judge read a plan by itself after it was kept, or queued work again
   * after the tree moved under it (`advise.ts`): the `project`, the `act`
   * (`plan` or `held`), the `pairs` it flagged by task with each question's
   * probability, the tasks it flagged on their own (`agents`), what it could
   * not read (`unread`) and the `version` that answered. Advice, never a
   * decision: nothing reads it to hold or order anything. It is written so
   * whether a flag came true — a wait added between the two later, a
   * conflict forecast, a hold — is a fold (`planCheckScore`), not a verdict.
   */
  'plan_checked',
  /**
   * The orchestrator proposed a persona from how past tasks ran
   * (`persona-proposals.ts`): its `name`, `title`, `why`, whether it
   * `replaces` one of that name, and `by`. Its words are in
   * `<TADE_HOME>/personas/proposed/<name>.md`, never here.
   */
  'persona_proposed',
  /**
   * A proposed persona was decided: `name`, `decision` (`use` or `leave`),
   * `because` — a sentence somebody wrote — and `by`. The Inbox's trace of
   * who decided it (`answeredFrom`).
   */
  'persona_decided',
  /**
   * Work has stopped moving and somebody should know (`stalls.ts`): its
   * `kind` (`queue_stalled`, `slots_held_idle`, `waits_never_end`,
   * `work_unpushed`), `key`, `project`, `tasks` and the sentence that `says`
   * what to do — or, with `gone`, that one written before no longer holds.
   * Written once per occurrence, and the line is what tells the orchestrator.
   */
  'stall_found',
  /**
   * Work moved off a plan about to run out (`swap.ts`, `workers.swap`): with
   * no task, a sign-in's — `harness`, `from`, `to`, `until` — or, with `back`
   * or `settled`, the end of one; with a task, one agent moved between turns,
   * `from`, `to` and the `home` it came back to. `says` is the sentence the
   * orchestrator is told, and the line is what tells it.
   */
  'account_swapped',
  /**
   * An added account was given another name (`renameAccount`): `from` and
   * `to`. The journal is never rewritten, so every fold reads a line that
   * names `from` as `to` from here back (`account-renames.ts`).
   */
  'account_renamed',
  /** A schedule came due: what it did then — or that it skipped runs Tade was closed for. */
  'schedule_fired',
  /** A schedule was made, renamed, paused, resumed or removed, and by whom. */
  'schedule_changed',
  /** A watch looked: how much it found, how much was new, where its next look starts — or why it could not. */
  'watch_checked',
  /** Something a watch found for the first time, and the work started on it or who was told. */
  'watch_found',
  /**
   * A webhook delivery at the public listener (`hooks.ts`): its source, a digest of its id,
   * whether it verified and which schedules it woke. Never the payload; refusals are counted.
   */
  'hook_rung',
  /**
   * What was decided about work a schedule or a watch made and put to the
   * orchestrator first (`proposed: true` on its `watch_found` or
   * `schedule_fired`, or on the `task_created` of a check the orchestrator
   * proposed): `decision`, one of `PROPOSAL_DECISIONS`, `because` in
   * the decider's own words, `on` for the task it waits on or was handed to,
   * and `by`. Written after it was done, and the only record of a `leave` —
   * a proposal dropped is otherwise just a task that went.
   */
  'proposal_decided',
  /**
   * What an agent found and did not fix, reported as it finished or before
   * (`tade_done`'s `leftovers`, `tade_leftovers`): on the reporting task, with
   * `items` — each `title`, `where`, `why`, `sure` — and `finishing` where it
   * came with `tade_done`. Every report on one task is one list
   * (`leftoverListsIn`), decided with `leftovers_decided`. A line written
   * before 28 Dec 2026 has each item's parked `task` too, and each of those is
   * a proposal of its own (`proposalsIn`).
   */
  'leftovers_reported',
  /**
   * What was decided about one agent's list of leftovers, in one call: on the
   * reporting task, `start` (each `{item, task}`, the item's number and the
   * task made for it), `fold` (each `{item, into}`), `leave` (item numbers),
   * `because`, `by` and `said` where it carried out the person's line.
   */
  'leftovers_decided',
  // the Inbox: what waits on somebody (`waiting.ts`)
  /**
   * A question put with `tade_ask`, by the orchestrator or an agent: `id`,
   * `question`, `options` and `recommended` (an index into them) where it has
   * some, `by` (`orchestrator` or `agent`, the agent of the task it is on) and
   * `to` — `orchestrator`, which answers what it can, or `person`. Written
   * again under the same `id` when the orchestrator passes one on to the
   * person, with `details` what it wrote apart from the question, `document`
   * (`{ task, path, title }`) the one its words named and which was there as it
   * was asked (`askedDocument`), and `passing` in its words — never `why`, which telemetry keeps
   * (`KEPT`); `about`
   * names the Inbox item it is about (`Waiting.key`), so a proposal it cannot
   * decide becomes the person's with the question on it. An open one is an
   * Inbox item until a `question_answered` (`askedIn`).
   */
  'question_asked',
  /**
   * A `question_asked` answered: `id`, `answer` in the answerer's own words,
   * `picked` (the option's index) where one was pressed, and `by`. What the
   * Inbox's trace of who answered what is read from (`answeredFrom`).
   */
  'question_answered',
  /**
   * A question the orchestrator put with `tade_ask` taken back by it
   * (`tade_ask_withdraw`): `id`, and `withdrawing`, its reason in its own
   * words — never `why` or `because`, which telemetry keeps (`KEPT`). It ends
   * the item and is **never an answer**: no `answer`, no `picked`, no `said`,
   * so nothing reads it as the person's (`theirWords`, `answeredFrom`'s
   * `mine`). Only for a question the orchestrator asked itself, never one an
   * agent asked and it passed on (`host-inbox.ts`).
   */
  'question_withdrawn',
  /**
   * An agent ended its turn to wait instead of polling (`tade_wait`,
   * `waits.ts`): `id`, `for` (`ci`, `review`, `task` or `time`), `on` (the task
   * it waits on), `branch` (whose CI, where it said), `what` in its words, and
   * `until` (ms), its deadline.
   */
  'agent_waiting',
  /**
   * A wait came due (`waits.ts`): `id`, `by` (what woke it), `says` and, with
   * `held`, that it was past `agents.unattended_turns` and was put to the
   * person instead of said to the agent.
   */
  'agent_woken',
  /**
   * CI on the commit a task waiting on it (`tade_wait` for `ci`) works on
   * finished, as its forge said (`review.ci-waits`): `state` (`passed` or
   * `failed`), `commit`, `branch` and `failed`, the names of the checks that
   * did not pass. A fact, written once per wait and commit, and what wakes the
   * wait: nothing else writes a forge's green.
   */
  'ci_settled',
  /**
   * Somebody looked at the Inbox: `items`, each `key@rev` of what was in view
   * (`seenMark`), `surface` and `by`. One line per look that showed something
   * new. The one thing about an Inbox item that cannot be asked again, so it
   * is written, and never compacted: dropped, old items would be new again.
   */
  'inbox_seen',
  /**
   * The person handed Inbox items to the orchestrator, with their words:
   * `keys` (each `Waiting.key`, and `asked:<id>` for a question on one),
   * `said`, `surface` and `by`. Written when the words are sent, never when
   * Hand is pressed. The items are with Tade until settled or back.
   */
  'inbox_handed',
  /**
   * Handed items came back to the person: `keys`, and `why` — the turn that
   * heard them ended without settling them.
   */
  'inbox_back',
  /**
   * The person left an Inbox item for later: `key`, the `rev` it was at, and
   * `until` (ms) — or `until: null` for until what it asks changes. It is in
   * LATER until then, or until its `rev` moves, and comes back marked.
   * Written again with `until: 0` to take it back out early.
   */
  'inbox_later',
  /**
   * A failed, stuck or blocked item was dismissed, by the person or by the orchestrator they handed
   * it to (with `why`): `key`, the `rev` it was at, `surface` and `by`. It
   * is out of the Inbox until its agent has started or stopped again (`waitingItems`); the task,
   * its folder and its files are as they were.
   */
  'inbox_dismissed',
  // intake: work that came from outside this machine
  /**
   * An external request was handed to this machine — a labelled issue, a
   * `/tade` command — and is Tade's business: its source, its own
   * id, the revision it is at, and the correlation id every line about it
   * carries. **Written before anything is made**, which is what makes a crash
   * in the middle readable: a `received` with no `accepted` or `refused` after
   * it is a delivery that was interrupted, and the next look picks it up by its
   * external id rather than losing a request nobody will send twice.
   *
   * Only ever about something a rule could have allowed. A look that saw a
   * thousand issues and nothing addressed to Tade writes its counts on
   * `watch_checked` and nothing here: a line per non-event fills the journal
   * with the world.
   */
  'intake_received',
  /**
   * A request the rule said no to: the grant is off, the project is not on the
   * source's list, the requester is not on the owner's list, or the source
   * itself says it was an app.
   *
   * Written down every time, for the reason a refused pairing is: a refusal
   * nobody made is what makes an attack visible. **Never replied to** — a reply
   * tells an unauthorised person the machine is there and listening.
   */
  'intake_refused',
  /**
   * A request allowed, by which grant, at which mode, and the work made for it
   * — with the template and published version where one was stamped out.
   *
   * `propose` is the default and means the tasks are parked: a person approves
   * one, and nothing an outside request said is what started an agent.
   */
  'intake_accepted',
  /**
   * Carrying one out failed, or something about it has to be answered before it
   * can go on: a transient failure with tries left, a revision nobody can
   * order, an edit that invalidated an approval already given — or that Tade
   * has given up, which is the one of these that must never be silent.
   */
  'intake_held',
  /**
   * Something was said back to the source about one request: which, and which
   * of the fixed sentences. Never what was said by an agent, because nothing an
   * agent wrote is ever posted — the line records that a status went out.
   */
  'intake_replied',
  // agents
  /**
   * An agent started, or was opened again. `back` where Tade brought it back by
   * itself as a window opened or an account moved: nobody asked it for anything,
   * so a task that had finished still has (`close-when-done.ts`).
   */
  'run_started',
  /**
   * What a run turned out to be on, the moment its harness said so.
   *
   * `run_started` can only record what was *asked* for, and with nothing asked
   * for there is nothing to ask for: pi picks by what you are signed in to, so
   * 86 of the 161 runs in the journal this was written from named no model at
   * all and every hour they ran was time attributed to nothing. A harness says
   * which model it opened on before it does any work, and a run that never
   * bills says it and nothing else — so this is the only place it can be, and
   * a fact not written down when it was true is a question nobody can answer
   * later. Which harness, sign-in and provider it was on rides along with it,
   * as it does on `usage`: a model is the harness's own, and one read back
   * without the harness that ran it is a name nobody can hand anywhere.
   */
  'run_model',
  'run_exited',
  'tool_call',
  'permission_request',
  'permission_granted',
  'permission_denied',
  /**
   * A turn began: the moment a model started working, as its harness said so.
   *
   * How long an agent *ran* is the span its lane was open, which counts every
   * hour it sat finished waiting for somebody to read it — the honest answer
   * to "how long was it there" and the wrong answer to "how long was it
   * working". The second needs the beginnings of turns, and the journal that
   * produced this comment had 7,090 `turn_done` in it and not one thing saying
   * when any of them started, so the question could not be asked of a single
   * hour of history.
   *
   * All three harnesses already say it (`turn_started` on the wire) and the
   * supervisor already reads it to time its spans; what was missing was
   * writing it down. Nothing keeps a stopwatch: this is the beginning and
   * `turn_done` is the end, and `runtimeFrom` folds the pair.
   */
  'turn_started',
  'turn_done',
  /**
   * An agent's conversation was summarised and goes on under the same id, as
   * its harness said (`compacted`) — whether the harness did it by itself or
   * Tade asked. Only the harness sees the first, so this is the one record
   * of how often agents ran out of room (`ActivityFold`). The orchestrator's
   * own is `orchestrator_compacted`.
   */
  'agent_compacted',
  /**
   * What an agent left running past its turn changed, as its harness said
   * (`capabilities.background`): `detail.work` is all of it as it now stands,
   * `[]` once nothing is left. An idle agent with any of it outstanding is
   * working, and `tade status` in another terminal can only know that from
   * here (`backgroundFrom`): the window hears it from the run itself.
   */
  'background_work',
  'failed',
  /**
   * An agent whose turn was cut off was told to carry on where it stopped, and
   * what cut it: a provider's rate limit (`detail.limited`, `rate-limited.ts`), a laptop that slept mid-reply, and for how long
   * (`detail.slept`, `workbench/src/sleep.ts`), or a boxed agent's node that
   * restarted under it (`detail.restarted: 'node'`, `node/src/supervised.ts`).
   * `cutOffBy` (`core/src/sleep.ts`) reads either as words.
   *
   * The one record that a gap in an agent's transcript was the machine and
   * not the agent. Nothing else can say it afterwards: the harness's own
   * session shows a turn that ended in an error and a turn that began after
   * it, which reads exactly like an agent that failed and was retried by
   * somebody at the keyboard.
   */
  'agent_continued',
  /**
   * An agent worked past its task's limit and was told to stop once the calls
   * it is in have ended (`overrun.ts`): `workedMs`, and `limitMs`. It waits for
   * the person's answer to the `question_asked` beside it, and nothing it made
   * is touched.
   */
  'agent_paused',
  /**
   * The machine slept with Tade open: `from` and `to` (ms). Written so that
   * time in an agent's open turn is not read as work it did (`overrun.ts`).
   */
  'machine_slept',
  /**
   * An agent's lane was working with nobody listening for its Tade calls —
   * not supervised at all, or the socket it dials gone from the disk — and
   * what was done about it: listened to again, started again, or neither and
   * why (`workbench/src/unheard.ts`). Until it is mended every call it makes
   * is refused as "Tade isn't open", which from inside the agent looks like
   * Tade being closed and from outside like an agent at work.
   */
  'agent_unheard',
  /**
   * A tool call failed because of the harness or Tade, not the agent's own
   * command, as the harness declared it (`faults.ts`): `kind` (one of
   * `HARNESS_FAULTS`), `harness`, `tool`, and `healed` where the harness
   * applied a remedy in place. Never the agent's words, a path or what a file
   * held. Reported as Tade's own trouble, and each kind made one proposal.
   */
  'harness_fault',
  /**
   * An agent of a linked project reached for a folder that is not its
   * project's (`folders.ts`): `place` (what kind) and `name` (whose), the
   * `program`, the first `path`, and `blocked`, which is false where it was
   * only reported and so read. Once per place and program while an agent is
   * held. `theirs`: for the person, never sent anywhere nor read to an agent.
   */
  'folder_reached',
  /**
   * A new worktree's setup was stopped at its deadline and the agent started on
   * whatever it had installed by then (`SetupEnded`, `core/src/prepare.ts`):
   * the command, the deadline, how long it ran and where its log is. Written
   * by the window when it finds the ending the lane wrote, once per ending —
   * the lane is the only thing there when it happens. The agent was told in
   * its opening (`cutShortTold`). A new box's setup the same, written as it
   * ends (`Workbench.readyBox`) and told in its agent's instructions, with no
   * `lane`: its log is in the box.
   */
  'setup_cut_short',
  /**
   * Words for an agent that were not said to it: kept and tried again, perhaps
   * typed and so not sent again, or never delivered because it ended. The words
   * are in `said`, the one place they still are once its lane is let go of
   * (`unsent.ts`), and telemetry never sends them.
   */
  'message_unsent',
  /**
   * Words Tade said to a running agent — a steer, an answer, a queued message
   * — handed to its harness: `how` (steer, queue, prompt, typed) and the
   * words in `said`, like `message_unsent`; `above` is what Tade put before them,
   * where the checkout moved while its agent was not at work. Whether its agent read them is
   * `message_delivered`, from a harness that can say; neither is written for
   * an opening, which `run_started` is.
   */
  'message_sent',
  /**
   * Words in `message_sent` are in the agent's conversation, where its model
   * reads them: said by a harness that can tell (Pi Durable). With
   * `message_sent` and `message_unsent`, what answers "did it get my message".
   */
  'message_delivered',
  /** What a turn consumed, in tokens and money. */
  'usage',
  /**
   * What a box's way out refused (`@tade/egress`): a tunnel off the allow-list
   * or to an address that is not public, a server name that is not the one
   * asked for, a push outside the task's own branches, a spent budget, plain
   * HTTP. Whatever runs in a box can cause it as often as it likes, so it is
   * bounded where it is written: one line a minute per box and kind, carrying
   * `times` for the ones in between. A credential wanted (`why` `no
   * credential` or `subscription unusable`) carries what was said (`says`) and
   * what would mend it (`fix`), and `again` after the first for its task, which
   * is the one its server copies into its own journal and tells (`refusedFrom`).
   */
  'egress_refused',
  /**
   * A box's model call went out with a credential after its task's were
   * refused for want of one (`@tade/egress`): what was wanting (`was`) is
   * mended, on the route it was wanting on (`route`). Ends the task's
   * refusal (`refusedFrom`) where its node's `usage` lines are not read.
   */
  'egress_mended',
  /**
   * A durable agent's saved conversation could not be resumed: its last turns
   * (`turns`) each errored at once with nothing said, and Tade's own refusals
   * (a cap, a budget) were not why (`stuckFrom`, `stuck.ts`). `why` is the
   * error its last turn ended on, scrubbed and cut; `fresh` is what was done —
   * `started` (Tade started it fresh by itself, once), `asked` (a fresh start
   * failed the same way, so a person is asked) or `offered`. The old
   * conversation is archived, never deleted.
   */
  'conversation_unresumable',
  /**
   * A person let a task's agent make more model calls than the give-up cap
   * (`GIVE_UP.calls`) allows: `calls`, what it may make in its whole life now,
   * and who asked (`by`). Handed to its running box where one holds it.
   */
  'calls_raised',
  /**
   * A Tade Server started a task's agent in a box on one of its nodes
   * (`@tade/server`'s `Nodes.start`, design §6.2): which node (`node`), the
   * box (`box`), the lane its agent is in (`lane`), its harness and its route.
   * Written once the harness launched, never for a box taken down again
   * because it would not. The master holds no lane of its own for it, so this
   * and `box_stopped` are what "is it running, and where" is read out of.
   */
  'box_started',
  /**
   * A task's agent come back to in the box that keeps its conversation, on the
   * node holding it (`node`, `box`, `lane`): its harness launched again there,
   * told nothing new. Written once it launched, as `box_started` is.
   */
  'box_reopened',
  /** A task's box stopped and gone, on the node that held it (`node`, `box`). */
  'box_stopped',
  /**
   * A box stopped where it is because its agents had all ended their turn and
   * nothing had touched it for a while (`@tade/node`'s idle pause): its box
   * (`box`) and how long it was idle (`idleMs`). Nothing in it is lost; it is
   * resumed (`box_resumed`) as soon as anything needs it.
   */
  'box_paused',
  /** A box paused for idleness carried on, because something needed it (`why`: launch, steer, run…). */
  'box_resumed',
  /**
   * A port in a task's box offered as a preview, served behind the desk's
   * sign-in at its own origin (`@tade/server`'s `Previews`, design §14.3 #9):
   * its id (`preview`), the port (`port`), what its agent or person called it
   * (`label`) and its address (`url`). Open until `preview_closed`, or until
   * its task's box stops.
   */
  'preview_opened',
  /** A preview taken down (`preview`), and why (`why`): asked to, or its box gone. */
  'preview_closed',
  /**
   * Files a task's agent made in its box — a test's recording, its trace,
   * its screenshots — taken out and kept with the task in the server's home
   * (`@tade/server`'s `Recordings`): its id (`recording`), each file's name
   * and size (`files`), and what it is of (`label`). Served behind the desk's
   * sign-in, for its review to link.
   */
  'recording_kept',
  /**
   * A Tade Server's node silent past `LOST_MS` (`@tade/server`'s `Fleet`,
   * design §11): which node (`node`), how long it had been silent
   * (`silentMs`), and the tasks whose boxes it held (`tasks`), which are
   * started again elsewhere from what was brought back of their branch.
   */
  'node_lost',
  /** A node that was lost reporting again (`node`, `lostMs`, `boxes`): what it still holds is put right. */
  'node_back',
  /** A node drained, or taken back into use (`node`, `draining`): a drained node takes no new box. */
  'node_drained',
  /**
   * A Tade Server updated itself (`@tade/server`'s `self-update.ts`), asked by
   * its owner or an admin from the desk or their orchestrator: who (`by`), the
   * exact command read off how it was installed (`command`), the version before
   * and after (`from`, `to`), whether it ended well (`ok`, `code`), and the
   * last of what it printed (`output`, bounded and with every key taken out).
   */
  'server_updated',
  /**
   * A Tade Server asked its service to start it again (`self-update.ts`): who
   * (`by`), why (`why`: `update`, `asked`), and what the restart was said to
   * interrupt (`interrupts`). Written once the restart was taken.
   */
  'server_restarted',
  /**
   * A project's environment built on a node (`tade/1`'s `prepare`, design
   * §14.2): its hash (`environment`), whether its tests passed and it was kept
   * (`ok`), where it stopped where it did not (`failed`: `install <n>`,
   * `test`, `box`), its exit `code`, `timedOut`, the provider and the kind of
   * snapshot kept (`kind`), and how long it took (`ms`). Never what the lines
   * printed: that is in the answer to whoever asked.
   */
  'environment_built',
  /**
   * A blueprint proposed for a project's environment (design §14.2): its
   * project (`project`), the proposal's id (`id`), who proposed it (`by`: an
   * agent's task, the orchestrator, or the repository's own `tade.env.yaml`),
   * and why, in their words (`why`). Never the blueprint itself: that is the
   * proposal's file in the server's home (`blueprint-store.ts`).
   */
  'blueprint_proposed',
  /**
   * A person applied a proposed blueprint (an Apply card): its project, the
   * proposal (`id`), who (`by`) and where (`surface`). From here its
   * environment is built.
   */
  'blueprint_applied',
  /** A person set a proposed blueprint aside without applying it: its project, `id`, `by`. */
  'blueprint_dismissed',
  /**
   * A person pressed Build again on an environment whose build failed (Boxes &
   * nodes): its project and who (`by`). Written once the build is started;
   * how it went is the node's `environment_built`.
   */
  'environment_retried',
  /**
   * How much of a plan's windows was used as a turn ended, as the service told
   * the harness: each window's length, share used and reset, and when it said.
   *
   * Written because it cannot be asked again. A harness holds only the last
   * thing it was told, in memory, so before this "how close did that plan run
   * to its ceiling last week" had no answer anywhere — the figure was replaced
   * by the next one and gone when the window closed. One line per reading a
   * turn ended on, and only when it is a new one.
   */
  'plan_said',
  /**
   * How full a boxed agent's context was, as its harness said it, on the node
   * that runs it (`percent`, `tokens`). A local agent's is a reading kept in
   * memory (`WorkerSupervisor.vitals`), but a server's agent is drawn in a
   * window that hears only the lines its server says again, so on a node it is
   * written — one line each time the figure moves — for that window's header.
   */
  'context_said',
  /**
   * A TUI panel or an away-view page was opened: `panel` (its stable name),
   * `surface` (`tui` or `away`), and, for Settings, `category`. This is a
   * trace sample for the usage fold, never task state or an interruption.
   */
  'panel_opened',
  /**
   * What the orchestrator was told when it started — its tools, instructions
   * and notes, as fingerprints — and whether its conversation holds that or
   * what it was first told (`holds`). Written down because a harness that pins
   * what a conversation was first told keeps that record itself, where
   * nothing can ask it again.
   */
  'orchestrator_told',
  /**
   * Tade compacted the orchestrator's conversation, and why: its context was
   * filling (`percent`), or what it was told had changed under a harness that
   * pins it (`changed`). With what it was told then, which it now holds.
   */
  'orchestrator_compacted',
  /**
   * Which notes the orchestrator's conversation has heard, by `noteKey`, as a
   * whole after each change: the notes are said in the conversation rather
   * than in its instructions (`notesToSay`), so this is what keeps a restart
   * from saying one again. Empty after a compaction, whose summary holds no
   * note in its own words.
   */
  'orchestrator_heard',
  /**
   * Something Tade had to tell the orchestrator and did not, because it was
   * settled before it could be (`why`, `about`): the only record of a message
   * nobody saw, with how long it had waited.
   */
  'orchestrator_untold',
  /**
   * Tade began starting the orchestrator: as a window opened, or again inside
   * one — a model chosen, an account moved, its tools missing (`again`).
   * Written as the start begins, so what that start finds is said after it,
   * and what an earlier start said of its orchestrator is superseded by it
   * (`standingWarnings`) rather than listed until the next window opens.
   */
  'orchestrator_started',
  /**
   * The orchestrator went on in a fresh conversation (`fresh.ts`): its record
   * passed the size, or another machine's went on fresh first and this one
   * followed. Which conversation, the one before it, and how large that one's
   * record was. The summary is not here: it is the orchestrator's words, kept
   * in `conversations.jsonl` beside its record.
   */
  'orchestrator_fresh',
  // what was verified, and what was written
  /**
   * A check finished, against the commit it checked. The run itself is kept in
   * the worktree it ran in, which goes when the worktree does; this is the
   * line that outlives it, so "how often does `types` fail, and how long does
   * it take" stays answerable after the work is merged and cleaned up.
   */
  'check_ran',
  /**
   * Tade made an agent's commit in a shared checkout whose commit hook is red
   * there, because the hook passed on exactly that commit's tree in a tree of
   * Tade's own (`own-diff.ts`): `project`, `sha`, `paths`, `sentence` (the
   * `Tade-Checked:` trailer it carries), `run` (the clean run), `breaking`
   * (each uncommitted path the checkout is red over, with whose: `tasks`) and
   * `told` (the agents told). Never `--no-verify`: the red run stays recorded red.
   */
  'commit_let_through',
  /**
   * A commit was seen for the first time, and what it changed. Written once
   * per commit, by sha, so a look that reads the same history twice counts it
   * once — and so the numbers survive the worktree being removed, which is
   * what re-reading `git log` every time would not.
   */
  'commit_seen',
  /**
   * Tade added its own files to a project's ignore rules, and which lines it
   * added. Nothing writes this any more — Tade writes nothing inside a project
   * to ignore — and it stays here because journals that have it must still
   * read.
   */
  'ignore_written',
  /**
   * Tade took its own rule back out of a project's ignore file, and which
   * lines it took. The undo of `ignore_written`, and here for the same reason
   * that was: it edits a file that is not its own, once, so the one line
   * saying it did is what makes that readable rather than mysterious.
   */
  'ignore_removed',
  /**
   * The journal was compacted: what was dropped, what is left, and what the
   * file weighed before and after.
   *
   * Compaction removes lines from the one file that is the truth, so the line
   * saying it happened is what makes that readable rather than mysterious —
   * the same reason `ignore_written` exists. It is written after the fact and
   * only when something was actually dropped, so a journal with none of these
   * in it has never had anything taken out of it.
   */
  'journal_compacted',
  /**
   * A local Tade's home was brought into this server's (`tade server
   * migrate`, design §10.5): which machine and journal epoch it came from, the
   * numbers its lines were given here (`first`, `last`), the samples left
   * behind by type, and how many notes, schedules, tasks, documents, projects
   * and settings came with it — every setting by name, **never a value**.
   * Written once the import is on the disk, and read by the next import of the
   * same journal, which is refused rather than carried twice.
   */
  'home_migrated',
  /**
   * What Tade has been told was changed: a setting written, a project opened
   * or closed. What it was before is in the line, because the config is one
   * file that is rewritten in place and nothing else remembers — so a change
   * made through a tool, by somebody who was not at the keyboard, is a line
   * anybody can read and undo rather than a value that is simply different
   * now. Who asked is on it, and where their own words were what allowed it,
   * so are they.
   */
  'config_changed',
  // the away view
  /**
   * The away view came up, or went: `enabled`, `bind` and `port`, as the
   * window read them when it started listening — and the addresses it
   * actually bound, which is the half a config cannot say.
   *
   * Notable for the reason `config_changed` is: somebody changed how
   * reachable the control room is, and the person who did *not* make the
   * change is the one who most needs to see it. Written when the listener
   * comes up and when it goes, so a journal read a month later can say over
   * which stretches of time anything was listening at all.
   */
  'web_enabled',
  /**
   * A device was paired: it may now read what it was granted, from off this
   * machine, until it is signed out or expires. The line carries the device's
   * id, the label the device suggested, the address it came from and what it
   * was granted — never the ticket it used and never the credential it was
   * given, neither of which anything may read back.
   */
  'web_paired',
  /**
   * A pairing was not allowed: refused at the machine, or nobody answered
   * before the deadline. Two reasons, one line each, because a person saying
   * no and a person not being there are different things to read back.
   */
  'web_denied',
  /** A device was signed out: by itself, or at the machine. */
  'web_revoked',
  /**
   * Requests were refused at the door and kept coming: a `Host` that is not
   * this machine, a cross-site `Origin`, a session that is not one. Written
   * once a peer is past the threshold rather than per request, because a
   * refusal is cheap and a line per refusal is how a journal becomes a
   * request log nobody reads.
   */
  'web_refused',
  /**
   * A paired device changed something: the device, the verb, what it was
   * about, and what came of it.
   *
   * **The audit half of acting, and it is the half that makes the rest
   * answerable.** A remote act is never a `said` line — `namedBy` reads those
   * to authorise a setting change and a request from a phone is not somebody's
   * own words — so this is the only record that one happened, and it carries
   * the device id so that "every act one takes is in the journal under its id"
   * (`DEVICES_AND_AGENTS`) is a fact rather than a promise. Written whatever
   * the outcome: a refusal and a repeat that did nothing are both things
   * somebody reading back needs to be able to see.
   *
   * Notable for the reason `config_changed` is: somebody who was not holding
   * the phone is the one who most needs to know.
   */
  'web_did',
  /**
   * A paired device said something to the orchestrator: the device, how much
   * it sent, and what came of the turn.
   *
   * **Its own type and not a `web_did`, because it answers a different
   * question.** A `web_did` is one bounded verb against one target; this is
   * free text handed to a model that holds tools, and "what has this phone
   * asked Tade" is the question somebody reading back actually has. It is
   * also the type the `said` rule is stated against: a remote request is
   * **never** a `said` line — `namedBy` reads those to authorise a setting
   * change, and nothing in this one can ever reach that set.
   *
   * **The words are not in it, deliberately.** The detail carries the device,
   * the length and the outcome; what was typed is in the conversation, where
   * the window draws it marked as the device's. A journal line is what
   * telemetry reads from and what `summary` reads back, and neither is a place
   * for a paragraph somebody typed on a phone.
   */
  'web_asked',
  /**
   * A paired device asked to be told about work, or stopped asking: the
   * device, and Tade's own word for which.
   *
   * **Its own type and not a `web_paired`, because what it changes is the
   * other direction.** Pairing decides what a phone may *read* when it asks;
   * this decides that this machine will reach *out* to a third-party push
   * service about that phone, unasked, on its own beat. A person who did not
   * hold the phone is the one who most needs to see that happen, which is why
   * it is `notable` like the grants rather than `routine` like a refusal.
   *
   * **The endpoint is not in it.** It is a URL at somebody else's service with
   * a per-device token in its path, it is in `web-pushes.jsonl` where the
   * sender reads it, and a journal line is what telemetry reads from.
   */
  'web_subscribed',
  /**
   * A paired device made its passkey, used it, or failed to: the device, which
   * ceremony, and what came of it — never the credential, its key or anything
   * the authenticator said.
   *
   * **Its own type and not a `web_paired`**: pairing decides what a device may
   * read; this is it proving, from the public name, that it may still act
   * (`passkey_hours`). Routine, because the person is the one holding the
   * phone when it happens, every few hours; a copied session trying to act
   * without one is a `web_did` refused at the door, which is notable.
   */
  'web_proved',
  /**
   * A notification was sent to a device, or could not be: the device, what the
   * transition was, and what the push service said.
   *
   * `routine`, unlike every other `web_` line that is not a refusal, and the
   * reason is the one thing that is different about this one: the person has
   * **already been interrupted** by the thing itself. An earcon per
   * notification would be the same news twice, once in each room.
   *
   * **No payload and no title**, whatever was sent: the words are built from a
   * count (`noticed.ts`) and the record Tade keeps is which transition it was
   * about. What went wrong, where something did, is a `warning` with a
   * sentence in it.
   */
  'web_pushed',
  // other machines' Tades this one was an owner of, while machine links were:
  // written no more, and kept so old journals read
  /**
   * The link to a remote came up: which remote, the server lifetime it
   * reached (its `epoch`), and whether what was held could be caught up
   * (`resumed`) or a whole projection came instead.
   *
   * **Transitions and never samples.** A link that is down redials on every
   * beat until it is back, and none of those tries is a line: the journal says
   * when it came up and when it went, which is what "was the VPS reachable last
   * night?" is asking. Nothing the remote sent is in it — its projection is
   * that machine's journal, folded there, and copying any of it into this
   * journal would be two truths about one machine. That machine's journal is
   * kept here all the same, **apart from this one**: a read-only copy under
   * `<home>/machines/<id>/`, labelled with whose it is (`feeds.ts`) — a cache
   * of the one truth, never a second.
   */
  'remote_linked',
  /**
   * The link to a remote went down, or was ended: which remote, `state`
   * (`down`, and it is being redialled; `ended`, and it is not, because the
   * remote said this machine's session is over), and why in Tade's words or
   * the remote's own.
   */
  'remote_unlinked',
  /**
   * This machine forgot a Tade Server it was linked to (`tade server unlink`,
   * or Forget on its name in the window): which (`server`, what this machine
   * called it, and its `url`), this machine's `device` there, who (`by`:
   * `window`, `cli`), and what the server said (`letGo`: `left`, it let the
   * device go; `gone`, it knew no such device already; `unsure`, it could not
   * be asked, `why`). Nothing on the server was deleted: only the link here.
   */
  'server_unlinked',
  /**
   * This machine's setup was carried to a remote (`carry.ts`): which remote,
   * who (`by`: `window`, `cli`), and what came of it there — how many settings
   * and files were written, already so, left because that machine changed
   * them itself, refused, or still waiting on a press — and, where keys were
   * sent on a press, which paths they were. **Never a value**: a key is never
   * in the journal, on either machine.
   */
  'remote_carried',
  /**
   * Another machine's Tade carried a persona or a published template here
   * (machine links are gone; the type stays so old lines read): which, its
   * content hash, the device and what that
   * machine calls itself. A carried *setting* is a `config_changed` line like
   * any other, with `carried` on it; this is the files' half, and the hash is
   * what tells a file somebody here edited since from the one carried.
   */
  'carried_in',
  /**
   * A setting both this machine and another had changed without seeing the
   * other's, settled by a carry (machine links are gone; the type stays so
   * old lines read): the path, the machine
   * it was settled with (`with`), and whose value stood and whose lost, each
   * as the value, the machine and its stamp. Written on both machines, said
   * once on each — a change that was quietly replaced is the one somebody
   * most needs to read back. A kept setting only, so **never a key**.
   */
  'settings_conflict',
  /**
   * The person's notes shared with another machine (`notes-shared.ts`), both
   * ways: which machine (`with`), how many lines were taken here and of those
   * how many were notes, how many that machine took (on the side that asked),
   * and how many were refused. Counts only — **never a note's words**, for
   * `note_retired`'s reason. Written only where something moved.
   */
  'notes_shared',
  /**
   * Another machine's journal, as this machine holds a copy of it
   * (`feeds.ts`), stopped agreeing with what it was given: the same numbers
   * with a different history (`why: chain`, a restore that kept its epoch or a
   * copy edited by hand), or a new epoch begun there (`why: epoch`, `tade host
   * restore`). Which feed (`machine`, its id; `name`, what it calls itself),
   * the epoch, where the old copy was kept (`kept`, a path under this home)
   * and who handed the other history (`from`). **Nothing is thrown away**: the
   * copy is set aside whole and said once.
   */
  'feed_forked',
  /**
   * Where this machine and another of the person's stand after their journals,
   * notes and settings were compared (`feeds.ts`, `syncStateOf`): with whom
   * (`with`, its name here; `id`), the word (`in step`, `behind`, `ahead`,
   * `apart`), the lines taken here and given there, forks found, conflicts,
   * and which channels differ. Written only when the word changes or something
   * forked — a line per exchange would be the journal recording that it is
   * being copied. **Never travels in a feed**, for the same reason.
   */
  'remote_synced',
  /**
   * A branch of a project here was fast-forwarded to keep it in step with
   * origin (`sync.ts`): which (`project`, `branch`), from where (`from`,
   * `origin`; an older Tade also named another machine), the commits it moved
   * between (`was`, `now`), the files that changed (`files`, the first
   * `FILES_TOLD`, and `more` past them), the agents told to read again
   * (`told`), those not at work and so not woken, which hear with the next thing
   * they are told (`later`), those not told and why (`untold`), and whether only the ref moved because nothing had it checked
   * out (`byRef`); `merged`, written only by an older Tade, where it moved to a
   * merge it made of two machines' branches. The checkout's HEAD moved under
   * its agents, so it is a record.
   */
  'project_synced',
  /**
   * A branch was not moved for a reason that stands until somebody acts
   * (`sync.ts`): uncommitted work in the way (`refused`, with every one of
   * its `paths`), or the branch here parted from origin's (`diverged`, with
   * the merge proposed as `proposal`, what it was for as `source`, `head`,
   * `target` and where the two parted as `fork`: `merges.ts` reads it back);
   * `why` in Tade's words. An older Tade also wrote `apart`, `tried`, `told`
   * and other machines' names. Written once per reason and target, never per
   * look; a wait for somebody mid-commit or a checks run is never a line.
   */
  'project_sync_held',
  /**
   * Counted present here through an owner's link (`device`): written no more,
   * since machines stopped linking to each other, and kept so old journals read.
   */
  'person_present',
  /**
   * One of the person's machines changed state, as this one saw it — written
   * no more, since machines stopped linking to each other, and kept so old
   * journals read: which (`machine`), which way it is linked (`way`:
   * `to`, a remote this one links to; `from`, a machine that links here), and
   * what it is now (`state`: `up`, `asleep`, `closed`, `lost`), with `since`
   * where it began before it was seen — a sleep said on waking, a silence
   * counted from the last beat heard. **Transitions and never samples**, for
   * `remote_linked`'s reason: "was the Mac open last night?" is when it went
   * and when it came back.
   */
  'machine_seen',
  /**
   * One item of this machine's inventory (`inventory.ts`) is now `set` or
   * `missing` (`now`), and what it was (`was`, absent for the first line):
   * `item` is its id — a harness, an account's name, a setting's path, an
   * environment variable's name, a project — and **nothing else**: never a
   * value, never a digest, never where it is set. Transitions only; a look
   * that could not be had writes nothing.
   */
  'inventory_changed',
  /**
   * Something about the person's machines worth saying once
   * (`expiryFindings`, `driftFindings`): `key`, the same for the same thing
   * found again, so it is written and said once; `kind` (`expiry`, `drift`),
   * the `machine` and `item`, and what was `said` — names and days, never a
   * value or a digest.
   */
  'machine_finding',
  /**
   * Keys moved out of the person's shell files into `~/.config/tade/env`, on
   * their press or their word (`consolidate.ts`): `by`, the variables moved
   * (`names`, space-separated), the files changed (`files`, `~`-relative),
   * and `outcome` — `moved`, or `rolled back` with `why`, the login shell no
   * longer setting what it set before, every file put back byte for byte.
   * **Never a value.**
   */
  'env_consolidated',
  // you
  /** A line you said or typed to Tade, verbatim: what up and ctrl+r bring back. */
  'said',
  /**
   * Tade Server: a reply in a conversation (`conversation`: a user's
   * orchestrator, or a task's agent) on a `surface`. **No words**: they are
   * line `n` of the conversation's own file (`@tade/server`'s
   * `conversations.ts`), so the journal says that it was said and the words
   * keep their own clock.
   */
  'said_back',
  /**
   * Tade Server: a message on a task's thread — Slack, Linear, a PR, the desk
   * — by `author` on `surface`. **No words**: they are line `n` of the task's
   * `thread.jsonl` (design §8.5). Somebody else's words are material, never
   * instruction.
   */
  'thread_message',
  // threads and places: what the person told about where threads live (`places.ts`)
  /**
   * A channel made: a long-lasting place that belongs to no project
   * (`place`: `channel:<id>`, the id minted once so a rename never breaks a
   * link), its `name` and `by` — the person, or the orchestrator on their
   * words (`said`). A section is a project's and is never made by hand.
   * `owner` is the company's orchestrator it belongs to; absent, Tade's own.
   */
  'place_made',
  /**
   * Whose a channel is, said again (`place`, `owner`: a company's group id, or
   * `@tade`): who answers in it from this line on. What was said before stays
   * with whom it was said to (`thread-owners.ts`).
   */
  'place_owned',
  /** A channel renamed (`place`, `name`): its id stays. */
  'place_renamed',
  /** A channel, or a project's section, archived (`place`): out of the list, never deleted. */
  'place_archived',
  /** An archived place brought back (`place`). */
  'place_restored',
  /** A place or a thread pinned to the top of the Threads area (`place` or `thread`). */
  'place_pinned',
  'place_unpinned',
  /** A place muted (`place`): it raises no count, notice or push; its questions still reach the Inbox. */
  'place_muted',
  'place_unmuted',
  /**
   * A channel shows every thread of a kind (`rule`: `kind` — task, finding,
   * review, effort — `projects`, and a glob `match`), now and backwards: a fold.
   */
  'place_follows',
  'place_unfollows',
  /** A channel bound to one on a platform, on a Server (`place`, `integration`, `external`). */
  'place_bound',
  'place_unbound',
  /**
   * A topic thread begun by the person or the orchestrator: `thread`
   * (`topic:<id>`, minted once), `home` (a place), `title`, and `said`, the
   * words it began with, verbatim. `to` is whom they asked, by id: empty in one from before a
   * message that mentions nobody asked its channel's orchestrator.
   * One from before notes says an `answerer` too, which nothing reads.
   */
  'thread_started',
  /**
   * A thread named (`thread`, `title`, `by`): its key stays. `auto: true` where
   * Tade named it (`by: 'tade'`) — its first words, or its small model from them
   * (`drafted`, the model that answered) — which a title somebody chose is never
   * replaced by (`ThreadTold.titled`). A thread a model named is never asked again.
   */
  'thread_renamed',
  /** A topic moved to another home (`thread`, `from`, `into`). A task's thread is linked instead. */
  'thread_moved',
  /** A thread shown in another place (`into`) or linked to a subject (`subject`: `pr:…`, `sentry:…`). */
  'thread_linked',
  'thread_unlinked',
  /** A thread followed: its unread count is loud. */
  'thread_followed',
  'thread_unfollowed',
  /** A thread muted: it raises no count; a question in it still reaches the Inbox. */
  'thread_muted',
  'thread_unmuted',
  /**
   * A thread archived (`thread`): out of the list, still found by search. With
   * `auto: true` (`by: tade`) Tade archived it for going quiet
   * (`threads.archive_after_days`), and any line after it brings it back.
   */
  'thread_archived',
  'thread_restored',
  /**
   * Somebody looked at a thread (`thread`, `upTo` in ms, `surface`, `by`):
   * what unread is folded from, as `inbox_seen` is for the Inbox. `line` is the
   * newest line that was on the screen, so one that arrives meanwhile stays
   * new; a look from before 1 Jan 2027 names none. Never compacted: dropped,
   * old lines would be unread again — nor are the three after it.
   */
  'thread_seen',
  /** A thread put back to unread from a line on (`thread`, `line`, `by`): Keep unread, and the Undo of reading it. */
  'thread_unseen',
  /** *Mark all as read* (`id`, `line`, `by`): every thread, up to that line of the journal. */
  'threads_seen',
  /** That one taken back (`id`, `by`): every thread reads as it did without it. */
  'threads_unseen',
  /**
   * Nobody is answering in a thread as they should (`thread`, `why`): its own
   * agent did not start, or its orchestrator could not answer. `says` is drawn
   * in the thread, so nobody waits on what is not there; `with` is whose it is.
   * `answers` and `from` are the line that asked and who could not answer it.
   */
  'thread_trouble',
  /**
   * Who answered in a thread where a message mentioned nobody (`thread`, `answerer`, `by`), from
   * before its orchestrator always did. Written no more and read by nothing (`who-answers.ts`).
   */
  'thread_with',
  /** What nobody could answer in a thread, asked again (`thread`, `answers`: the line's seq, `to`, `by`). */
  'thread_retried',
  /** A summary beside a thread (`thread`, `upTo`, `n`, `text`), never in place of a word. */
  'thread_summary',
  /**
   * What a thread's own agent runs on, told for that thread (`thread`, `model`,
   * `account`, `thinking`, `by`): each `''` where it is as its channel says
   * (`threadModelOf`). Told like a pin, never configured: a fact of one thread.
   */
  'thread_model',
  /**
   * When a thread tells the person a reply came (`thread`, `notify`: `all`,
   * `asks` or `none`; `''` as its channel says, `by`) — the bell's middle
   * choice, beside `thread_followed` and `thread_muted` (`threadNotifyOf`).
   */
  'thread_notify',
  /**
   * Tade Server: a user's orchestrator began a turn (`busy: true`) or its
   * turn ended (`busy: false`, with `why` where it was stopped or its Tade
   * closed mid-turn), in `conversation`. Carried on that conversation's
   * stream (`@tade/protocol`'s `TURN_TYPE`), so every device draws it
   * thinking and can stop the turn the line began. **No words.**
   */
  'orchestrator_turn',
  /**
   * A user's orchestrator reached for a tool and it settled, in
   * `conversation`: `tool`, `named` (what whoever lent it calls it), `brief`
   * (the arguments that say which call, credentials out, paths shortened, cut
   * to a row), `outcome` and `preview` (the one cleaned line the away page
   * draws under it, or null). Carried on that conversation's stream
   * (`@tade/protocol`'s `TOOL_TYPE`) so a device folds it to one row. **Never
   * the whole of what it answered.**
   */
  'orchestrator_tool',
  /**
   * Tade Server: a conversation on a platform (`integration`, `place`,
   * `thread`: a Slack thread) is a task's from now on, because the task was
   * made in a turn that conversation began. What is said there after reaches
   * the task: the plan message, its agent's questions, a stop, its end.
   */
  'conversation_attached',
  /**
   * Tade Server: something Tade said on a platform — `integration`, `place`,
   * `thread`, the platform's own id for it (`external`) and the `key` it was
   * said under — so it is never said twice and a message edited in place (a
   * task's plan) is found again after a restart. **No words.**
   */
  'surface_posted',
  /**
   * Tade Server: the mark on a person's own message on a platform —
   * `integration`, `place`, `thread`, the platform's id for the message
   * (`external`) and the current `mark`, or null for none — so the next mark
   * after a restart takes the last one off. **No words.**
   */
  'surface_marked',
  /**
   * Tade Server: something a platform refused or could not be reached for,
   * waiting to be tried again — `integration`, `place`, `thread`, its `key`
   * and what it is: a reply (its `said_back` line's own detail), a task's
   * end (`done`) or a proposal (`proposed`: the platform's id for what was
   * asked), so a server that stops says it when it starts. A
   * `surface_posted` under the key, or this with `said` or `gave_up`, ends
   * it. **No words**: they are in the conversation's file, the journal and
   * the platform.
   */
  'surface_held',
  /**
   * Tade Server: a message on a platform was passed over rather than heard —
   * `integration`, `place`, `thread`, `why` in a sentence, and `count`, how
   * many were since the last such line (one a minute per platform, since
   * anybody in a channel causes them). Today a reply in a thread Tade is not
   * in, said to nobody. **No words, and nobody's id.**
   */
  'surface_passed',
  /**
   * Tade Server: somebody on a platform (`integration`, `external`: their
   * platform id) is a user of the server from now on (`for`), linked by
   * whoever holds the server's machine. What their messages say never links
   * them.
   */
  'identity_linked',
  /**
   * Tade Server: an identity taken off a user (`for`, `integration`,
   * `external`), by themselves or whoever manages them (`actor`).
   */
  'identity_unlinked',
  /**
   * Tade Server, team mode: an invitation made (`invite`: its id, `role`),
   * by `actor`. Never its secret, and never who it is for: that is
   * personal data, kept in `people.yaml` alone.
   */
  'user_invited',
  /** Tade Server: an invitation taken back before anybody took it up (`invite`). */
  'invite_withdrawn',
  /** Tade Server: somebody took an invitation up and is a user (`for`, `role`, `invite`). */
  'user_joined',
  /** Tade Server: a user's role changed (`for`, `from`, `to`), by `actor`. */
  'role_changed',
  /** Tade Server: a user taken off the server (`for`), their records kept; by `actor`. */
  'user_disabled',
  /** Tade Server: a user put back on the server (`for`), by `actor`. */
  'user_enabled',
  /**
   * Tade Server: switched between personal and team (`from`, `to`), and who
   * the switch took off or put back (`off`, `back`: user ids).
   */
  'mode_changed',
  /**
   * Tade Server, team mode: a grant changed (`what`: `project` — `project`,
   * `user`, `from`, `to`, a level or null; `opened` — `project` made
   * everybody's again; `channel` — `channel`, `projects` or null), by `actor`.
   */
  'grant_changed',
  /**
   * Tade Server, team mode: whether a box was made for a task (`for`, `task`,
   * `project`), asked at the moment it starts: `asked` (`grant` or `write`),
   * the `repo` and `login` asked about, the forge's `can`, `started`, and
   * `refused` in words where it was not.
   */
  'access_checked',
  /**
   * Tade Server: what is one user's (`for`) written out (`lines`, `files`:
   * counts), by `actor`. Never where to: that is the asker's machine's.
   */
  'user_exported',
  /**
   * Tade Server, team mode: a user (`for`) erased, by `actor` — their own
   * words blanked in the journal (`blanked`: count, `segments`, and each
   * rewrite's sha256 before and after), their folder and entry in
   * people.yaml gone, the epoch begun again. The id stays; nothing says whose.
   */
  'user_erased',
  /**
   * Tade Server: what holds words was let go of by its clock (`keep_days`):
   * the transcripts and threads of tasks finished that long ago (`tasks`,
   * `files`: counts). The journal's lines about them stay: they hold no words.
   */
  'retention_swept',
  /**
   * Tade Server: a request from outside answered by a person (`act`:
   * `approve`, `start`, `refuse` or `retry`; `item`, `source:externalId`;
   * `tasks` it changed), by `actor` — whoever pressed on the desk, or the
   * owner over the server's socket. The held Tade's own lines say what became
   * of the work; this says who decided. Never the reason they gave.
   */
  'intake_answered',
  // the workbench itself
  'tade_opened',
  'tade_closing',
  'warning',
])
export type EventType = z.infer<typeof EventType>

export const DEFAULT_URGENCY: Record<EventType, Urgency> = {
  lane_opened: 'notable',
  lane_adopted: 'notable',
  lane_exited: 'notable',
  lane_closed: 'routine',
  output: 'trace',
  input: 'trace',
  task_created: 'notable',
  task_bumped: 'notable',
  task_bump_held: 'notable',
  jev_confirmed: 'routine',
  task_named: 'notable',
  task_removed: 'notable',
  // Saved and kept are said to somebody, being the two they may have to act
  // on; a folder that simply went is for the record.
  kept_work: 'routine',
  scratch_saved: 'notable',
  scratch_deleted: 'routine',
  scratch_kept: 'notable',
  // A sweep is for the record; a disk running out is somebody's to act on.
  disk_swept: 'routine',
  conversation_pruned: 'routine',
  disk_low: 'notable',
  // A reading, folded by `tade disk`: for the record, never news.
  disk_measured: 'routine',
  task_moved: 'notable',
  task_taken: 'notable',
  task_handing: 'notable',
  effort_named: 'notable',
  template_used: 'notable',
  state_change: 'notable',
  task_done: 'notable',
  review_opened: 'routine',
  // Routine: what it means is the `task_done` the rule writes after it.
  review_settled: 'routine',
  // Notable: the task reads as being checked, and nothing waiting on it starts.
  gate_checking: 'notable',
  // Notable: what it found is said in the task's thread; the Inbox item is its own line.
  gate_judged: 'notable',
  gate_missing: 'notable',
  gate_passed: 'notable',
  gate_settled: 'notable',
  // Notable: an agent ending, by rule, with nobody having pressed anything.
  agent_closed: 'notable',
  // Notable, all four: the orchestrator is told each end, and what ran on
  // this machine unasked by a person is worth finding again.
  job_started: 'notable',
  job_finished: 'notable',
  job_stopped: 'notable',
  job_lost: 'notable',
  // Blocking: an agent has stopped until the person decides. One that hands a
  // draft over and carries on is written `notable` at the call.
  document_ready: 'blocking',
  // Notable: a record nobody can reconstruct, so it is worth the fsync that
  // `notable` is the threshold for. Never `blocking` — nothing waits on it.
  document_triaged: 'notable',
  // Routine, as `said` is: the person did it themselves, so nothing about it
  // is worth a sound, and it is the end of a wait rather than the start of one.
  person_answered: 'routine',
  // Notable for the same reason: nothing else will ever say where it went.
  document_moved: 'notable',
  document_deleted: 'notable',
  // Notable: nothing else will ever say the file went, and nobody is waited on.
  document_gone: 'notable',
  // Notable: the orchestrator is told it at once (`eventTell`); nobody else waits.
  document_answered: 'notable',
  // Notable: what an agent is told changes what it does, so somebody coming
  // back wants to see that it was changed and by whom. Never `blocking` —
  // nothing is waiting on it.
  context_added: 'notable',
  // Notable for the same reason, the other way: what agents are told shrank.
  note_retired: 'notable',
  // Routine: the person's own press, read back by the to-do list; nobody is told.
  todo_confirmed: 'routine',
  // The same: theirs, on their own list, and nobody is told of either.
  todo_added: 'routine',
  todo_changed: 'routine',
  queue_started: 'notable',
  // Not blocking: nothing is running into a wall, and the orchestrator is told
  // in words. Blocking would raise a pane for work that has none.
  queue_held: 'notable',
  queue_changed: 'notable',
  // Notable and never blocking, as a hold is: nobody is stopped yet, and the
  // orchestrator is told in words.
  conflict_forecast: 'notable',
  plan_checked: 'routine',
  persona_proposed: 'notable',
  persona_decided: 'notable',
  // Notable, not blocking: nothing new is waiting on the person because of
  // the line, which only says what has been waiting already.
  stall_found: 'notable',
  // Notable: the person asked not to have to do this, and still has to be
  // able to find where their work went and why.
  account_swapped: 'notable',
  account_renamed: 'notable',
  schedule_fired: 'notable',
  schedule_changed: 'notable',
  // Routine: it looks on a clock, and a look that found nothing is not news.
  // What it found is, and that is `watch_found`.
  watch_checked: 'routine',
  watch_found: 'notable',
  hook_rung: 'routine',
  // Notable: what became of something a watch found, and why, is exactly what
  // somebody coming back asks. Never blocking — the decision is made.
  proposal_decided: 'notable',
  // Notable: something is waiting on a decision, and the orchestrator is told
  // at once. Never blocking — the agent that left it is not waiting on anybody.
  leftovers_reported: 'notable',
  // Notable: what became of what an agent left, as a proposal's decision is.
  leftovers_decided: 'notable',
  // Blocking: somebody is waited on from this moment, and the line must never
  // be dropped under a subscriber's backpressure.
  question_asked: 'blocking',
  // Notable: who answered, which nothing else will say again.
  question_answered: 'notable',
  // Notable: an item left the person's Inbox, and why, which nothing else says.
  question_withdrawn: 'notable',
  // Routine: an agent waiting is not waiting on anybody; what wakes it is told.
  agent_waiting: 'routine',
  agent_woken: 'notable',
  // Routine: what it means is the wake it leads to.
  ci_settled: 'routine',
  // Routine: kept for the record and read back by the fold, never a sound.
  inbox_seen: 'routine',
  // Routine, like a look: who holds an item is the fold's, and never a sound.
  inbox_handed: 'routine',
  inbox_back: 'routine',
  inbox_later: 'routine',
  inbox_dismissed: 'routine',
  // Notable, all four of them, and none is `routine`: an outside request is
  // the one kind of news nobody at this machine asked for, so somebody coming
  // back wants to see that it arrived, what was decided and what is waiting.
  // Never `blocking` — nothing is running into a wall; `propose` means a task
  // is parked and will wait as long as it has to.
  intake_received: 'notable',
  intake_refused: 'notable',
  intake_accepted: 'notable',
  intake_held: 'notable',
  intake_replied: 'notable',
  run_started: 'notable',
  // Routine rather than trace, for the reason `usage` is: it is read back out
  // of the journal to be added up, and trace is the first thing dropped when a
  // subscriber falls behind — which here would mean an agent's hours going to
  // the bucket for nothing recorded, silently.
  run_model: 'routine',
  run_exited: 'notable',
  tool_call: 'routine',
  permission_request: 'blocking',
  permission_granted: 'routine',
  permission_denied: 'routine',
  // Routine rather than notable, and never trace. Not notable, because a turn
  // beginning is not news — the window already draws the agent as busy, and an
  // earcon per turn start is a metronome. Never trace, for the reason `usage`
  // is not: it is read back out of the journal to be added up, and trace is
  // the first thing dropped when a subscriber falls behind — which here would
  // mean a turn whose end was written and whose beginning was not, and so an
  // agent's working time silently reading as unknown.
  turn_started: 'routine',
  turn_done: 'notable',
  // Read back to be counted, never news.
  agent_compacted: 'routine',
  // Routine, never trace: it is read back out of the journal (`backgroundFrom`),
  // and never notable, since work an agent left running is not news.
  background_work: 'routine',
  failed: 'blocking',
  // Notable: somebody back at their laptop wants to see that Tade noticed and
  // what it did about it. Once per sleep per agent, which is as often as
  // anybody goes for lunch — and never blocking, since nothing is waiting on
  // a person: the agent has already been put back to work.
  agent_continued: 'notable',
  agent_paused: 'notable',
  machine_slept: 'routine',
  // Notable, not blocking: the window has already mended it, or tried to and
  // tells the orchestrator now (`eventTell`) — nothing waits on a person.
  agent_unheard: 'notable',
  // Notable: Tade's own trouble, which the orchestrator is told about at once
  // as a proposal (`faults.ts`); never blocking, the agent carries on.
  harness_fault: 'notable',
  // Routine: read back with `tade links given`, where the person decides what to block or allow.
  folder_reached: 'routine',
  // Notable: a half-installed tree fails every check for a reason that is not
  // the change, and whoever reads the failure should be able to find why.
  setup_cut_short: 'notable',
  message_unsent: 'notable',
  // Routine: kept for the record, read back when somebody asks whether it was told.
  message_sent: 'routine',
  message_delivered: 'routine',
  // Routine rather than trace: spend is read back out of the journal, and
  // trace is the first thing dropped when a subscriber falls behind.
  usage: 'routine',
  // Notable: an agent that hit its budget or tried to push to main is worth an
  // earcon, and the writer bounds how many there are, not the urgency.
  egress_refused: 'notable',
  egress_mended: 'notable',
  // Blocking only once a person is asked; notable while Tade healed it itself.
  conversation_unresumable: 'notable',
  calls_raised: 'notable',
  // Routine: an agent starting or stopping is said by its own lines (`run_started`,
  // `queue_started`); these say where, which is read back, not announced.
  box_started: 'routine',
  box_reopened: 'routine',
  box_stopped: 'routine',
  box_paused: 'trace',
  box_resumed: 'trace',
  // Routine: read back on the task's page and its review, never announced.
  preview_opened: 'routine',
  preview_closed: 'routine',
  recording_kept: 'routine',
  // Notable: work stopped where nobody was looking, and was moved.
  node_lost: 'notable',
  node_back: 'routine',
  node_drained: 'routine',
  server_updated: 'notable',
  server_restarted: 'notable',
  environment_built: 'notable',
  blueprint_proposed: 'notable',
  blueprint_applied: 'notable',
  blueprint_dismissed: 'routine',
  environment_retried: 'routine',
  // Routine, for the reason `usage` is: it is read back to answer how full a
  // plan ran, and a reading dropped under backpressure is one nobody has.
  plan_said: 'routine',
  // A reading for a header elsewhere, superseded by the next turn's.
  context_said: 'routine',
  // A high-frequency UI sample, read by `tade usage`; never news or a sound.
  panel_opened: 'trace',
  orchestrator_told: 'routine',
  orchestrator_compacted: 'routine',
  orchestrator_heard: 'routine',
  orchestrator_untold: 'routine',
  // Routine: kept for the record and read back, never news — the window
  // already says the orchestrator is starting.
  orchestrator_started: 'routine',
  orchestrator_fresh: 'routine',
  // Routine rather than trace, for the same reason `usage` is: both are read
  // back out of the journal to be added up, and trace is the first thing
  // dropped when a subscriber falls behind. A statistic with holes in it that
  // nothing announces is worse than no statistic.
  check_ran: 'routine',
  // Notable: a commit went past a red hook, and that has to be findable later.
  commit_let_through: 'notable',
  commit_seen: 'routine',
  // Routine, for the same reason `commit_seen` is: a fact written down once so
  // it can be read back, not something to interrupt anybody with. The change
  // itself is already in `git status` and in the diff, which is where somebody
  // sees it; what this line adds is who put it there.
  ignore_written: 'routine',
  ignore_removed: 'routine',
  // Notable rather than routine, which is where the other written-once facts
  // are: this one is fsync'd, because it is the record of a destructive act
  // and a window that crashed just after compacting must not come back with
  // the lines gone and nothing saying who took them.
  journal_compacted: 'notable',
  // Notable, and fsync'd, for the reason `journal_compacted` is: the record of
  // a whole home's history arriving, which the next import reads to refuse
  // carrying it twice.
  home_migrated: 'notable',
  // Notable, unlike the other things written down once: the rest are facts
  // being recorded, and this is somebody changing how Tade behaves. A person
  // who did not make the change is the one who most needs to see it.
  config_changed: 'notable',
  // A device gaining or losing the right to read Tade from off this machine is
  // the same shape as a setting changing, and for the same reason: the person
  // who did not do it is the one who most needs to see that it happened.
  web_enabled: 'notable',
  web_paired: 'notable',
  web_denied: 'notable',
  web_revoked: 'notable',
  // Not `notable`: a refusal at the door is the guard working, and an earcon
  // per scanner on the wifi is a sound nobody can act on. It is kept for the
  // record, where a sustained attempt reads as one.
  web_refused: 'routine',
  // Notable, unlike a refusal at the door: this is work changing because
  // somebody asked from off the machine, which is the one thing about the away
  // view a person at the keyboard cannot see happening.
  web_did: 'notable',
  // Notable for the reason `web_did` is, and more so: a turn in the
  // conversation the person types into, started by something that is not them.
  web_asked: 'notable',
  // Notable like the grants: this machine now reaches out to a push service
  // about a phone, and whoever was not holding it is the one who needs to see
  // that it does.
  web_subscribed: 'notable',
  // Routine: the person proving it is them, every few hours, with the phone in
  // their hand. What matters — something acting without the proof — is a
  // refused `web_did`, which is notable.
  web_proved: 'routine',
  // Routine, and the one `web_` line that is not a refusal and still is: the
  // person has already been interrupted by the notification itself, so an
  // earcon here is the same news twice.
  web_pushed: 'routine',
  // Routine: a laptop's lid closing is a link going down, every evening, and
  // nobody needs an earcon for it. What somebody has to act on — the remote
  // signed this machine out — is said in the strip as it happens.
  remote_linked: 'routine',
  remote_unlinked: 'routine',
  server_unlinked: 'notable',
  machine_seen: 'routine',
  inventory_changed: 'routine',
  machine_finding: 'notable',
  env_consolidated: 'notable',
  // Notable, as `config_changed` is: somebody changed how a machine is set up,
  // and the person who did not make the change is the one who needs to see it.
  remote_carried: 'notable',
  carried_in: 'notable',
  // Notable: a decision somebody made was replaced by one they may not have
  // seen, and this line is the only place what it was is kept.
  settings_conflict: 'notable',
  // Routine: notes arriving from the person's other machine is what linking
  // one is for, and the notes say themselves where they are read.
  notes_shared: 'routine',
  // Notable: two histories of one machine were found, and nothing else will ever say so.
  feed_forked: 'notable',
  // Routine: the word is drawn on Settings › Machines and said by `tade machines`.
  remote_synced: 'routine',
  // Never trace: it is read back as a cursor, and trace is dropped first.
  person_present: 'routine',
  // Notable: the checkout moved under whoever works in it, and only this says so.
  project_synced: 'notable',
  // Routine: the reason is said in the strip as it happens, and a diverged
  // branch's proposal is its own notable `task_created`.
  project_sync_held: 'routine',
  said: 'routine',
  // Routine: what was said is read back by the conversation it is in, and the words are not here.
  said_back: 'routine',
  thread_message: 'routine',
  // Routine: a device draws it as a spinner, and two a turn are no news.
  orchestrator_turn: 'routine',
  // Routine: one folded row on a device, a few a turn.
  orchestrator_tool: 'routine',
  // Routine, every one: told by the person about where threads live, read back by the fold.
  place_made: 'routine',
  place_owned: 'routine',
  place_renamed: 'routine',
  place_archived: 'routine',
  place_restored: 'routine',
  place_pinned: 'routine',
  place_unpinned: 'routine',
  place_muted: 'routine',
  place_unmuted: 'routine',
  place_follows: 'routine',
  place_unfollows: 'routine',
  place_bound: 'routine',
  place_unbound: 'routine',
  thread_started: 'routine',
  thread_renamed: 'routine',
  thread_moved: 'routine',
  thread_linked: 'routine',
  thread_unlinked: 'routine',
  thread_followed: 'routine',
  thread_unfollowed: 'routine',
  thread_muted: 'routine',
  thread_unmuted: 'routine',
  thread_archived: 'routine',
  thread_restored: 'routine',
  thread_seen: 'routine',
  thread_unseen: 'routine',
  threads_seen: 'routine',
  threads_unseen: 'routine',
  // Routine: its thread says it, where the person is reading, and its answer follows.
  thread_trouble: 'routine',
  thread_with: 'routine',
  thread_retried: 'routine',
  thread_summary: 'routine',
  thread_model: 'routine',
  thread_notify: 'routine',

  // Notable: a thread became a task's, which is what "where did this come from" asks.
  conversation_attached: 'notable',
  // Routine: a receipt, read back to find a message again.
  surface_posted: 'routine',
  // Routine: the current mark, read back so a restart takes the old one off.
  surface_marked: 'routine',
  // Routine: an outbox, read back at a start to say what was not said yet.
  surface_held: 'routine',
  // Trace: why a message was not heard, for whoever debugs a reply that never came; never news.
  surface_passed: 'trace',
  // Notable: who may start work from a platform changed.
  identity_linked: 'notable',
  // Notable, every one: who may use the server changed, which an audit asks first.
  identity_unlinked: 'notable',
  user_invited: 'notable',
  invite_withdrawn: 'notable',
  user_joined: 'notable',
  role_changed: 'notable',
  user_disabled: 'notable',
  user_enabled: 'notable',
  mode_changed: 'notable',
  // Notable, as every change to who may do what is: an audit asks for these first.
  grant_changed: 'notable',
  // Routine: one a start, read back by an audit; a refusal is said where the start was.
  access_checked: 'routine',
  user_exported: 'notable',
  user_erased: 'notable',
  retention_swept: 'routine',
  // Notable, as every person's act on a server is: an audit asks who answered a request.
  intake_answered: 'notable',
  tade_opened: 'notable',
  tade_closing: 'notable',
  warning: 'notable',
}

// The names events were written under before the rename: read, never written.
export {
  type LegacyEventType,
  RENAMED_TYPES,
  RETIRED_TYPES,
  type ReadableEventType,
  typeNames,
  typeNow,
} from './event-names.ts'

export const TadeEvent = z.object({
  /** Monotonic per log file, assigned on append. */
  seq: z.int().nonnegative(),
  ts: z.string(),
  type: EventType,
  urgency: Urgency,
  task: z.string().nullable().default(null),
  lane: z.string().nullable().default(null),
  run: z.string().nullable().default(null),
  /**
   * Who caused it, on a server's journal (`@tade/journal`): `u_…`,
   * `orchestrator:u_…`, `agent:<task>`, `integration:<name>`, `node:<name>` or
   * `system`. Absent — every line local Tade writes — is the owner, so a
   * journal from before the server reads as it always did.
   */
  actor: z.string().nullable().optional(),
  /** Whose it is: the user whose orchestrator or task it is. Absent is the owner. */
  for: z.string().nullable().optional(),
  /** The project it is about, where that is not the task's own. Absent is the task's, or none. */
  project: z.string().nullable().optional(),
  detail: z.record(z.string(), z.unknown()).default({}),
})
export type TadeEvent = z.infer<typeof TadeEvent>

export type { EventInput } from './event-input.ts'

export interface EventFilter {
  /** Only events with `seq` greater than this. */
  since?: number
  /** Only events with `seq` less than this: a page further back than one already read. */
  before?: number
  task?: string
  lane?: string
  /** Matched by what a type means now, so an old name answers for the new one. */
  types?: readonly ReadableEventType[]
  /** Only events at least this urgent. */
  minUrgency?: Urgency
  /**
   * Only one user's lines (`TadeEvent.for`), on a server with users: what a
   * member's own Tade reads of the server's one journal (design §6.3).
   */
  for?: string
  limit?: number
}

export function matchesFilter(e: TadeEvent, f: EventFilter): boolean {
  if (f.since !== undefined && e.seq <= f.since) return false
  if (f.before !== undefined && e.seq >= f.before) return false
  if (f.task !== undefined && e.task !== f.task) return false
  if (f.lane !== undefined && e.lane !== f.lane) return false
  if (f.types && !f.types.some((type) => typeNow(type) === typeNow(e.type))) return false
  if (f.minUrgency && URGENCY_RANK[e.urgency] > URGENCY_RANK[f.minUrgency]) return false
  if (f.for !== undefined && e.for !== f.for) return false
  return true
}
