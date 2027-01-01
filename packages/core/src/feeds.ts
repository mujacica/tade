import { createHash } from 'node:crypto'
import { type EventType, type TadeEvent, typeNow } from './events.ts'
import { type FleetEvent, foreign, MACHINE_ID } from './feed-lines.ts'

// What a journal is beyond the machine that writes it: which kinds of line
// travel, who a journal is and which life of it, and the chain over its lines.
// A Tade Server keeps a held journal by these (`@tade/journal`, `@tade/node`);
// no local Tade keeps a copy of another's any more.
//
// **Who a journal is, and which life of it.** A machine id, minted once in
// `<home>/machine.json` and kept across renames, and a journal epoch, minted
// when the journal is created, again by `tade host restore` — a restored
// journal numbers its lines again from where the backup was, so the numbers it
// hands out next have been handed out before, to other lines — and again when
// compaction folds lines it had served.
//
// **Integrity is a hash chain** over the lines served, `h_n = sha256(h_{n-1}
// ‖ line_n)`: two copies that agree on `(epoch, seq, h)` hold the same lines.
//
// **What travels is an allow-list** (`FEED_TYPES`), so a kind of line nobody
// argued for stays where it was written. Never the samples compaction drops
// (`SAMPLED_TYPES`).
//
// **A `seq` means something only inside the file and epoch it came from**, so
// anything comparing numbers — the queue above all — reads only this
// machine's own lines (`ownLines`).

/**
 * The kinds of line another machine is given. Every other kind is in
 * `STAYS_HERE` with why, and a test holds every type to one of the two, so a
 * new kind of line is a decision rather than a default.
 */
export const FEED_TYPES: readonly EventType[] = [
  'lane_opened',
  'lane_adopted',
  'lane_exited',
  'lane_closed',
  'task_created',
  'task_named',
  'task_removed',
  'kept_work',
  'task_moved',
  'task_taken',
  'task_handing',
  'effort_named',
  'template_used',
  'state_change',
  'task_done',
  'review_opened',
  // Why a task finished by its `settled` rule, beside the `task_done` it led to.
  'review_settled',
  // A gate holding finished work: what the task reads as everywhere it is drawn.
  'gate_checking',
  'gate_judged',
  'gate_passed',
  'gate_settled',
  'agent_closed',
  'document_ready',
  'document_triaged',
  'person_answered',
  'document_moved',
  'document_deleted',
  'document_gone',
  'document_answered',
  'context_added',
  'note_retired',
  // The person's tick on a to-do item: their list is the same on every machine of theirs.
  'todo_confirmed',
  'todo_added',
  'todo_changed',
  'queue_started',
  'queue_held',
  'queue_changed',
  'conflict_forecast',
  // Work stopped moving: what a server found is the person's to hear on their own machine.
  'stall_found',
  'schedule_fired',
  'schedule_changed',
  'watch_found',
  'proposal_decided',
  'leftovers_reported',
  'leftovers_decided',
  // A question put with tade_ask, and who answered it: the Inbox's trace.
  'question_asked',
  'question_answered',
  'question_withdrawn',
  // An agent waiting instead of polling, and what woke it (`waits.ts`).
  'agent_waiting',
  'agent_woken',
  'ci_settled',
  'intake_received',
  'intake_refused',
  'intake_accepted',
  'intake_held',
  'intake_replied',
  'run_started',
  'run_model',
  'run_exited',
  'permission_request',
  'permission_granted',
  'permission_denied',
  'turn_started',
  'turn_done',
  'agent_compacted',
  'failed',
  'agent_continued',
  'agent_paused',
  'agent_unheard',
  // A tool call the harness failed: a server's agents' faults are Tade's trouble the person hears of.
  'harness_fault',
  'setup_cut_short',
  'usage',
  'egress_refused',
  'egress_mended',
  // A conversation started fresh, and a cap raised: what the person's laptop hears of a server's agent.
  'conversation_unresumable',
  'calls_raised',
  'box_started',
  'box_reopened',
  'box_stopped',
  'box_paused',
  'box_resumed',
  'environment_built',
  'plan_said',
  'context_said',
  'check_ran',
  'commit_let_through',
  'commit_seen',
  'ignore_written',
  'ignore_removed',
  'config_changed',
  'web_enabled',
  'web_paired',
  'web_denied',
  'web_revoked',
  'web_did',
  'web_asked',
  'web_subscribed',
  'remote_carried',
  'carried_in',
  'settings_conflict',
  'project_synced',
  'project_sync_held',
  'machine_seen',
  'inventory_changed',
  'machine_finding',
  'env_consolidated',
  'feed_forked',
  'said',
  'tade_opened',
  'tade_closing',
  'warning',
]

/** Every kind of line that is never given to another machine, and why. */
export const STAYS_HERE: Readonly<Partial<Record<EventType, string>>> = {
  machine_slept: 'when this machine was asleep, which only the clocks kept here are read against',
  plan_checked:
    'what a judge read in a plan, kept as evidence here: its record is this machine’s plans, and nothing elsewhere folds it',
  persona_proposed:
    'a persona proposed from this machine’s own tasks, whose words are in this machine’s home',
  persona_decided:
    'what was decided about a persona proposed here, which only this machine’s home holds',
  message_unsent: 'words for an agent of this machine, which its own window keeps or lost',
  message_sent: 'words for an agent of this machine, said by its own window',
  message_delivered: 'words for an agent of this machine, which its own harness took',
  task_bumped: 'a size change on this machine’s conversation, already visible in its task status',
  task_bump_held: 'a local routing or evidence hold, for this machine’s orchestrator',
  jev_confirmed: 'a verdict on the exact task’s change, read only for this machine’s bump policy',
  output: 'a sample of a lane’s bytes, which compaction drops',
  input: 'a sample of what was typed, which compaction drops',
  panel_opened: 'a local UI trace, which compaction may drop and no other machine folds',
  node_lost: 'written by the master about its nodes, whose own journal is where it already is',
  node_back: 'written by the master about its nodes, whose own journal is where it already is',
  node_drained: 'written by the master about its nodes, whose own journal is where it already is',
  server_updated: 'a Tade Server updating its own install, which only its own journal is about',
  server_restarted: 'a Tade Server starting itself again, which only its own journal is about',
  preview_opened:
    'written by the master about a preview it serves at its own host, which no other journal serves',
  preview_closed:
    'written by the master about a preview it serves at its own host, which no other journal serves',
  recording_kept: 'written by the master about files kept in its own home, which no node holds',
  tool_call: 'one per tool an agent calls: the volume of a lane, not its record',
  background_work:
    'what an agent of this machine left running, read only by this machine’s `tade status` (`backgroundFrom`)',
  watch_checked: 'a look on a clock that found nothing; what one found is `watch_found`',
  job_started:
    'work this machine’s orchestrator or an agent of it left running on this machine, folded only by its own window (`jobsFrom`); a glance carries the count',
  job_finished: 'how one of this machine’s background jobs ended, for its own orchestrator',
  job_stopped:
    'one of this machine’s background jobs ended by rule or by asking, for its own orchestrator',
  job_lost: 'one of this machine’s background jobs whose end nobody saw, said once here',
  // Folded into which sign-in this machine's starts run as (`swapsFrom`), so
  // another machine's would redirect sign-ins that are not its own.
  account_swapped:
    'which of this machine’s own sign-ins its work runs as; the reading that moved it travels as `plan_said`',
  // Folded into what this machine's own accounts are called now (`renamesFrom`):
  // another machine's accounts are its own, and a name here is only this config's.
  account_renamed:
    'what one of this machine’s own accounts is called now, which only its own config names',
  gate_missing: 'what a gate needs installed on this machine, said once here',
  hook_rung: 'a webhook arriving at this machine’s door, bounded per minute and nobody else’s',
  orchestrator_told: 'what this machine’s orchestrator was told, which its own conversation holds',
  orchestrator_compacted: 'this machine’s orchestrator’s conversation, compacted',
  orchestrator_heard: 'which notes this machine’s orchestrator’s conversation has heard',
  orchestrator_untold: 'what this machine’s orchestrator was not told, having been settled first',
  orchestrator_started:
    'this machine’s orchestrator started, which only its own warnings are read against',
  orchestrator_fresh:
    'this machine’s orchestrator went on fresh, which the conversation itself tells the others',
  journal_compacted: 'what this machine’s compaction did to its own file',
  home_migrated:
    'a local Tade’s home brought into this server, which only this server’s journal says',
  web_refused: 'a stranger at this machine’s door',
  blueprint_proposed:
    'written by the server that keeps the blueprints, whose journal is the one its desk reads',
  blueprint_applied:
    'a person’s act on the server that keeps the blueprints, said in its own journal',
  blueprint_dismissed:
    'a person’s act on the server that keeps the blueprints, said in its own journal',
  environment_retried:
    'a person’s act on the server that keeps the environments, said in its own journal',
  web_proved: 'the person proving it is them at this machine’s door, every few hours',
  web_pushed: 'a notification this machine sent, which the person has already seen',
  remote_linked:
    'this machine’s link to another, which that machine says of itself in `machine_seen`',
  remote_unlinked:
    'this machine’s link to another, which that machine says of itself in `machine_seen`',
  server_unlinked:
    'this machine forgetting a server it was linked to, which that server says of itself as `web_revoked`',
  notes_shared: 'an exchange between two machines, which would be news about being copied',
  remote_synced: 'an exchange between two machines, which would be news about being copied',
  folder_reached: 'what an agent here reached for, at paths on this machine’s disk',
  scratch_saved: 'patches kept in this machine’s home, at a path on its disk',
  scratch_deleted: 'a temporary folder gone from this machine’s disk',
  scratch_kept: 'a temporary folder left on this machine’s disk',
  disk_swept: 'what was taken off this machine’s disk, at paths on it',
  conversation_pruned: 'a conversation archived on this machine’s disk, deleted there',
  disk_low: 'this machine’s free space, and the folders on its disk',
  disk_measured: 'the sizes of folders on this machine’s disk, at paths on it',
  person_present: 'a cursor for what the person missed at this machine',
  inbox_seen: 'a cursor for what the person has looked at in this machine’s Inbox',
  inbox_handed: 'who holds an item in this machine’s Inbox: the person, or its orchestrator',
  inbox_back: 'who holds an item in this machine’s Inbox: the person, or its orchestrator',
  inbox_later: 'when an item in this machine’s Inbox comes back to the person',
  inbox_dismissed: 'what the person put away in this machine’s Inbox',
  place_made: 'where this machine’s threads live, which its own window and away view draw',
  place_owned: 'where this machine’s threads live, which its own window and away view draw',
  place_renamed: 'where this machine’s threads live, which its own window and away view draw',
  place_archived: 'where this machine’s threads live, which its own window and away view draw',
  place_restored: 'where this machine’s threads live, which its own window and away view draw',
  place_pinned: 'where this machine’s threads live, which its own window and away view draw',
  place_unpinned: 'where this machine’s threads live, which its own window and away view draw',
  place_muted: 'where this machine’s threads live, which its own window and away view draw',
  place_unmuted: 'where this machine’s threads live, which its own window and away view draw',
  place_follows: 'where this machine’s threads live, which its own window and away view draw',
  place_unfollows: 'where this machine’s threads live, which its own window and away view draw',
  place_bound: 'where this machine’s threads live, which its own window and away view draw',
  place_unbound: 'where this machine’s threads live, which its own window and away view draw',
  thread_started: 'where this machine’s threads live, which its own window and away view draw',
  thread_renamed: 'where this machine’s threads live, which its own window and away view draw',
  thread_moved: 'where this machine’s threads live, which its own window and away view draw',
  thread_linked: 'where this machine’s threads live, which its own window and away view draw',
  thread_unlinked: 'where this machine’s threads live, which its own window and away view draw',
  thread_followed: 'where this machine’s threads live, which its own window and away view draw',
  thread_unfollowed: 'where this machine’s threads live, which its own window and away view draw',
  thread_muted: 'where this machine’s threads live, which its own window and away view draw',
  thread_unmuted: 'where this machine’s threads live, which its own window and away view draw',
  thread_archived: 'where this machine’s threads live, which its own window and away view draw',
  thread_restored: 'where this machine’s threads live, which its own window and away view draw',
  thread_seen: 'where this machine’s threads live, which its own window and away view draw',
  thread_unseen: 'where this machine’s threads live, which its own window and away view draw',
  threads_seen: 'where this machine’s threads live, which its own window and away view draw',
  threads_unseen: 'where this machine’s threads live, which its own window and away view draw',
  thread_trouble: 'why nobody answers in one of this machine’s threads, which its thread says',
  thread_with:
    'who answered in one of this machine’s threads, from when that was a setting of its own',
  thread_retried: 'a question asked again in one of this machine’s threads, which only it asks',
  thread_summary: 'where this machine’s threads live, which its own window and away view draw',
  thread_model: 'what one of this machine’s threads runs on, which only this machine starts',
  thread_notify: 'when one of this machine’s threads tells the person, which its own surfaces do',
  said_back:
    'a server’s reply in a conversation, whose words are in that server’s own file and travel by tade/1',
  thread_message:
    'a message on a server task’s thread, whose words are in that task’s own file and travel by tade/1',
  orchestrator_turn:
    'a server orchestrator’s turn beginning or ending, which its conversation’s stream carries by tade/1',
  orchestrator_tool:
    'a tool an orchestrator reached for, which its conversation’s stream carries by tade/1',
  conversation_attached:
    'a Slack thread made a server task’s, which only that server posts to and reads back',
  surface_posted: 'a receipt for what a server said on Slack, read back only by that server',
  surface_marked: 'the current mark on a person’s message, read back only by that server',
  surface_held:
    'a reply, an end or a proposal a server has still to say on Slack, read back only by that server',
  surface_passed:
    'why a server passed over a message on Slack, read only by whoever debugs that server',
  identity_linked:
    'who somebody on Slack is on a server, which only that server’s people.yaml says',
  identity_unlinked: 'who somebody on a platform is on a server, which only its people.yaml says',
  user_invited: 'who may use a server, which only that server’s people.yaml says',
  invite_withdrawn: 'who may use a server, which only that server’s people.yaml says',
  user_joined: 'who uses a server, which only that server’s people.yaml says',
  role_changed: 'what somebody may do on a server, which only that server’s people.yaml says',
  user_disabled: 'who uses a server, which only that server’s people.yaml says',
  user_enabled: 'who uses a server, which only that server’s people.yaml says',
  mode_changed: 'whether a server is personal or a team’s, which only its server.json says',
  grant_changed: 'who may work in what on a server, which only that server’s people.yaml says',
  access_checked: 'whether a server let somebody start work, which only that server asks',
  user_exported: 'what of one person a server wrote out, which only that server holds',
  user_erased:
    'a person erased from a server, which only that server’s journal and people.yaml held',
  retention_swept: 'what a server let go of by its clock, which only that server held',
  intake_answered:
    'who answered a request from outside on a server, which only that server’s desk or socket was asked',
}

const TRAVELS: ReadonlySet<string> = new Set(FEED_TYPES)

/** Whether a kind of line is given to another machine. */
export function travels(type: string): boolean {
  // A line written under a kind's old name travels as that kind does.
  return TRAVELS.has(typeNow(type))
}

/** One life of a machine's journal: minted when it was created, and again by a restore. */
export interface Epoch {
  /** Sixteen hex digits. */
  id: string
  /** When it was minted, by that machine's clock: what orders two epochs of one machine. */
  at: string
}

/** What an epoch id looks like. */
export const EPOCH_ID = /^[0-9a-f]{16}$/

/** Whether a value is an epoch somebody could have minted. Anything else is not one. */
export function isEpoch(value: unknown): value is Epoch {
  const one = value as Partial<Epoch> | null
  return (
    typeof one?.id === 'string' &&
    EPOCH_ID.test(one.id) &&
    typeof one.at === 'string' &&
    Number.isFinite(Date.parse(one.at))
  )
}

/**
 * Which of two epochs of one machine is the later life: positive where `a`
 * is. By when each was minted, and by id where two were minted in the same
 * millisecond, so every machine comparing the same two picks the same one.
 */
export function laterEpoch(a: Epoch, b: Epoch): number {
  const at = Date.parse(a.at) - Date.parse(b.at)
  if (at !== 0) return at
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Where every chain begins: the hash of no lines. */
export const CHAIN_START = '0'.repeat(64)

/** The chain one line on: `sha256(h ‖ line)`, the line exactly as the origin wrote it. */
export function chainNext(h: string, line: string): string {
  return createHash('sha256').update(h).update('\n').update(line).digest('hex')
}

/** What looks like a link of the chain. */
export const CHAIN_HASH = /^[0-9a-f]{64}$/

// ── Labels ──────────────────────────────────────────────────────────────────

export { type FleetEvent, foreign, MACHINE_ID }

/**
 * Only this machine's own lines. Anything that compares `seq` reads these and
 * nothing else: a number from another machine's journal is a number in another
 * file, and set beside this one's it orders nothing. Hands back the same array
 * where nothing foreign is in it, so the common case costs one pass and no copy.
 */
export function ownLines<T extends TadeEvent>(events: readonly T[]): readonly T[] {
  return events.some(foreign) ? events.filter((event) => !foreign(event)) : events
}
