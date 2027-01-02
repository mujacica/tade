import { z } from 'zod'
import { AttachmentFiles, FILES_MOST, HAND_MOST, HAND_PIECE, HANDED_ID } from './attachments.ts'
import { Glance } from './glance.ts'
import { LentTools, LentUse, LentUsed } from './lent.ts'
import { MachinesNow } from './machines.ts'
import {
  BoxId,
  Called,
  FeedBatch,
  FeedTaken,
  LaneDoing,
  LaneName,
  NODE_VERBS,
  NodeReport,
  ToolCall,
} from './node.ts'
import { PostedNotice } from './notices.ts'
import { MadeShare, SharePeopleSaid } from './pages.ts'
import { PeekAsk, PeekNow } from './peek.ts'
import {
  PickAsk,
  PlacePeople,
  PlaceReport,
  PlaceShare,
  PlaceView,
  READ_MOST,
  ReadAsk,
  SHARES_PER_FRAME,
  ShareAsk,
  TELL_MOST,
} from './place.ts'
import { PushAsk } from './push-tokens.ts'
import { SHELL_WHY, ShellId, ShellLook, ShellSince } from './shells.ts'
import { ProjectName, ProjectStanding } from './standing.ts'
import { AskedTo, THREAD_KEY_PATTERN } from './threads.ts'

// `tade/1`, defined once (design §8.4): the frames a server and every client —
// local Tade, the desk, a phone, a node — exchange, as strict zod schemas that
// both ends import, so the two cannot drift apart. The conformance suites
// (`conformance.ts`) hold every server and every client to these.
//
// The transport is HTTPS for the few requests that come before a session —
// linking a device, minting a session — and then one WebSocket per device at
// `LINK_PATH` for everything else: streams, says, acts and terminals. JSON text
// frames carry the protocol; binary frames carry a terminal's bytes, the first
// byte naming the channel `opened` handed out.
//
// **The session rides in the first frame**, never a header or a cookie (the
// pairing spike, `p0-slack-and-pairing.md` §2.3 #1): a browser cannot set a
// header on a WebSocket, and a cookie on the upgrade is something any other
// site's page could ride on. A socket that has not said `hello` within
// `HELLO_MS` is closed.
//
// **A stream is the journal, read by cursor** — `(epoch, seq)`, the feed rule.
// `seq` is the server journal's and is never renumbered; the epoch changes only
// when the server's history is actually lost (a restore, an erasure), never at
// a restart, so a client that comes back resumes where it was rather than
// starting over. A cursor of another epoch is answered `resync`.

export const PROTOCOL = 'tade/1'

/** Where the one WebSocket per device is. */
export const LINK_PATH = '/v1/link'

/**
 * `POST`, with the device's own session as `Authorization: Bearer`: the device
 * gives its link up, and is revoked there as the desk would revoke it
 * (`tade server unlink`). No passkey, because it only ever takes access away.
 */
export const LEAVE_PATH = '/v1/devices/leave'

/**
 * `POST`, with the device's own session as `Authorization: Bearer`: one act
 * (`ActOnce`) without the socket, answered as `acted` is but for its id. For
 * a notification's action, which a phone runs for a few seconds in the
 * background: it mints a session (`/v1/sessions`), sends this once, and is
 * gone. The same verb, key and `was` a socket's `act` carries, so a repeat of
 * its key is the first answer and a stale `was` is refused by its target.
 */
export const ACT_PATH = '/v1/act'

/** Where a node joins with a one-time token (`JoinAsk`). */
export const JOIN_PATH = '/v1/devices/join'

/** How long a join token holds: as long as the install that prints it takes (design §11). */
export const JOIN_MS = 30 * 60_000

/** How long a socket may stay open without saying `hello`. */
export const HELLO_MS = 5_000

/** How long a session lasts. A stolen token expires; a stolen device is revoked. */
export const SESSION_MS = 60 * 60_000

/** How long a link code may wait for a person to approve it. */
export const LINK_MS = 10 * 60_000

/** How long a session nonce may wait to be signed. */
export const NONCE_MS = 60_000

/** The most a text frame may be, either way. */
export const MAX_FRAME = 64 * 1024

/** The WebSocket close code that goes with a `bye`. */
export const BYE_CODE = 4000

/**
 * The string a device signs to mint a session: the protocol, the server's
 * origin, the device and the server's nonce, so a signature is good for this
 * server, this device and this once.
 */
export function sessionProof(origin: string, device: string, nonce: string): string {
  return `${PROTOCOL} session\n${origin}\n${device}\n${nonce}`
}

/** `(epoch, seq)`: where a stream resumes. */
export const Cursor = z.strictObject({
  epoch: z.string().min(1).max(64),
  seq: z.int().nonnegative(),
})
export type Cursor = z.infer<typeof Cursor>

/** A user's id, as the server's journal names them. */
export const UserId = z.string().regex(/^u_[a-z0-9]{1,32}$/)

/** A task's id: `<project>/<name>`, as task files say it. */
const TASK = '[a-z0-9][a-z0-9._-]{0,99}/[a-z0-9][a-z0-9._-]{0,99}'

/**
 * A company's orchestrator, by its id (`@tade/core`'s `orchestrators.ts`, the
 * web's `TALK_ID`): a group's name. Only ever compared.
 */
export const TALK_PATTERN = '[a-z0-9][a-z0-9-]{0,63}'

/**
 * A user's orchestrator: their Tade's own (`orchestrator:u_1`), or one of a
 * company's where that machine keeps one per company (`orchestrator:u_1~acme`,
 * `Glance.talks`). One string, so `streamFor` reads it as it always did.
 */
const ORCHESTRATOR = `orchestrator:u_[a-z0-9]{1,32}(?:~${TALK_PATTERN})?`

/**
 * Which conversation: a user's orchestrator, or a task's agent. A thread is a
 * conversation too, read as `thread/<key>`: a task's (`thread:<task>`, as a
 * Server has always said it) or any thread's key (`threads.ts`'s `ThreadKey`,
 * THREADS.md §7.1) — `thread:topic:k7f2`, `thread:general:tade`.
 *
 * A company orchestrator's (`orchestrator:u_1~acme`) goes only to a server
 * whose welcome says `talks`: an older one reads it as malformed and ends the socket.
 */
export const ConversationId = z
  .string()
  .max(240)
  .regex(new RegExp(`^(${ORCHESTRATOR}|agent:${TASK}|thread:(?:${TASK}|${THREAD_KEY_PATTERN}))$`))
export type ConversationId = z.infer<typeof ConversationId>

/** A user's orchestrator conversation: their Tade's own, or a company's by its id. */
export function orchestratorConversation(user: string, talk: string | null = null): ConversationId {
  return talk === null ? `orchestrator:${user}` : `orchestrator:${user}~${talk}`
}

/**
 * Whose orchestrator a conversation is: the user, and the company's id or null
 * for their Tade's own. Null for a conversation that is no orchestrator's.
 */
export function orchestratorOf(conversation: string): { user: string; talk: string | null } | null {
  const said = /^orchestrator:(u_[a-z0-9]{1,32})(?:~([a-z0-9][a-z0-9-]{0,63}))?$/.exec(conversation)
  if (said === null) return null
  return { user: said[1] as string, talk: said[2] ?? null }
}

/** Every stream a server serves, by its name. */
export type StreamOf =
  | { kind: 'conversations' }
  | { kind: 'conversation'; conversation: ConversationId }
  | { kind: 'tasks' }
  | { kind: 'task'; task: string }
  | { kind: 'usage' }
  | { kind: 'nodes' }

export const StreamName = z
  .string()
  .max(260)
  .regex(
    new RegExp(
      `^(conversations|tasks|usage|nodes|task/${TASK}|conversation/(${ORCHESTRATOR}|agent:${TASK})|thread/(?:${TASK}|${THREAD_KEY_PATTERN}))$`,
    ),
  )

/** What a stream's name says: one reading, for both ends. Null for a name that is none. */
export function streamOf(name: string): StreamOf | null {
  if (!StreamName.safeParse(name).success) return null
  if (name === 'conversations' || name === 'tasks' || name === 'usage' || name === 'nodes')
    return { kind: name }
  if (name.startsWith('task/')) return { kind: 'task', task: name.slice('task/'.length) }
  if (name.startsWith('thread/'))
    return { kind: 'conversation', conversation: `thread:${name.slice('thread/'.length)}` }
  return { kind: 'conversation', conversation: name.slice('conversation/'.length) }
}

/**
 * The most lines of backlog a `tasks` or `usage` stream hands over: from a
 * null cursor, or from one further back than this, a server sends the newest
 * this many lines after the cursor that its reading matches, then `caught`,
 * then live. Those two streams are the whole journal's task lines and its
 * spend: on 26 Dec a laptop's `tasks` from null was 384 MB, which no phone
 * reads before its socket is cut, and a client following them wants what is
 * happening, not the history. 500 lines are about 200 kB as they travel
 * (`BACKLOG_BYTES` holds a few long ones to a megabyte), far under what a
 * socket may fall behind by (`FAR_BEHIND`, `serve.ts`). A
 * stream of one task is not bounded: its client wants all of it. Nor is a
 * conversation's, unless its `sub` says how many of its newest lines to open on
 * (`newest`, `earlier`); what is before those is read back a `page` at a time.
 * What is before the bound of these two is read another way — a task's own
 * stream, a glance — and not paged back through here. And the most lines one
 * `newest` or one `page` may ask for.
 */
export const BACKLOG_MOST = 500

/**
 * And about this many bytes of them, whichever comes first: a few long lines
 * (a `usage` line with its models, a 16 kB one now and then) would otherwise
 * make 500 lines megabytes. A sixteenth of `FAR_BEHIND`.
 */
export const BACKLOG_BYTES = 1 << 20

/**
 * How a conversation was opened on its newest lines (`caught`'s `opened`).
 * `earlier` is what to ask a `page` before, null where the lines handed over
 * are all there is. `turn` is the line the turn in flight began with
 * (`TURN_TYPE`), where that line is earlier than every one handed over — so a
 * device draws it thinking and can stop it — and null otherwise.
 */
export const Opened = z.strictObject({
  earlier: z.int().positive().nullable(),
  turn: z.int().nonnegative().nullable(),
})
export type Opened = z.infer<typeof Opened>

/** The most lines of backlog a stream hands over (`BACKLOG_MOST`); null for every line after the cursor. */
export function backlogMost(stream: StreamOf): number | null {
  return stream.kind === 'tasks' || stream.kind === 'usage' ? BACKLOG_MOST : null
}

/** The stream a conversation is read on. */
export function streamFor(conversation: ConversationId): string {
  return conversation.startsWith('thread:')
    ? `thread/${conversation.slice('thread:'.length)}`
    : `conversation/${conversation}`
}

/**
 * The line a person's orchestrator conversation carries as its orchestrator's
 * turn begins and as it ends, whoever started it — words said on any surface,
 * or something Tade told it — so every device draws it thinking, and can stop
 * that turn (`interrupt`, naming the line it began with). No words: its detail
 * is the conversation and `busy`.
 *
 * **A device sends `interrupt` only to a server whose welcome says `turns`**,
 * and only for a turn such a line named — an older server would read the
 * frame as malformed and end the socket — and an older device reads the line
 * as one more with no message, which breaks nothing.
 */
export const TURN_TYPE = 'orchestrator_turn'

/** Where a stream's line says its conversation's turn stands: null for any other line. */
export function turnOf(item: Pick<Item, 'type' | 'detail'>): { busy: boolean } | null {
  if (item.type !== TURN_TYPE || typeof item.detail.busy !== 'boolean') return null
  return { busy: item.detail.busy }
}

/**
 * The line a person's orchestrator conversation carries for each tool its
 * orchestrator reached for, once it settled: what the window's transcript and
 * the away page draw as one folded row. Its detail is the conversation, the
 * tool's name (`tool`), what whoever lent it calls it (`named`, absent for one
 * of Tade's own), the arguments that tell you which call it was (`brief`,
 * credentials out, paths shortened, at most `TOOL_BRIEF_MOST` characters;
 * null where it was handed none) and how it went (`outcome`). **No message,
 * and never the whole of what it answered**: only `preview`, the one line the
 * away page and the window draw under the call — a failure's sentence or the
 * answer's own summary, credentials out, on one line, at most
 * `TOOL_PREVIEW_MOST` characters; null where it answered nothing — and that
 * only to a device whose hello says `toolPreview`, with `took`, how long the
 * call ran in ms where the machine saw it answer (#109; absent on a call read
 * back from its record, never a duration of nothing). An older device reads the
 * line as one more with no message, which breaks nothing.
 */
export const TOOL_TYPE = 'orchestrator_tool'

/** The most characters of a tool line's `brief`: one row's worth, ending `…` where it was cut. */
export const TOOL_BRIEF_MOST = 160

/**
 * The most characters of a tool line's `preview`, ending `…` where it was cut:
 * the away page's and the window's (`@tade/core`'s `PREVIEW_MAX`), held equal by
 * `@tade/server`'s `link.test.ts`.
 */
export const TOOL_PREVIEW_MOST = 100

/** How a tool call went: `unknown` where its record does not say, never drawn as ok. */
export type ToolOutcome = 'ok' | 'failed' | 'unknown'

/** What a stream's tool line says: null for any other line, or one that does not read. */
export function toolOf(item: Pick<Item, 'type' | 'detail'>): {
  tool: string
  named: string | null
  brief: string | null
  outcome: ToolOutcome
  /** The one line of what it answered (`toolPreview`); null where none was said. */
  preview: string | null
  /** What its whole answer is read by (`answer` read, `answers`); null where none was said. */
  call: string | null
  /** How long it ran, in ms (`toolPreview`); null where the machine did not see it answer. */
  took: number | null
} | null {
  if (item.type !== TOOL_TYPE) return null
  const { tool, named, brief, outcome, preview, call, took } = item.detail
  if (typeof tool !== 'string' || tool === '') return null
  if (outcome !== 'ok' && outcome !== 'failed' && outcome !== 'unknown') return null
  return {
    tool,
    named: typeof named === 'string' ? named : null,
    brief: typeof brief === 'string' ? brief : null,
    outcome,
    preview: typeof preview === 'string' && preview !== '' ? preview : null,
    call: typeof call === 'string' && call !== '' && call.length <= 200 ? call : null,
    took: typeof took === 'number' && Number.isInteger(took) && took >= 0 ? took : null,
  }
}

/**
 * What a side can do, declared rather than sniffed (R3), and a sentence for
 * each it cannot.
 */
export const CAPABILITIES = [
  'streams',
  'says',
  'acts',
  'terminal',
  'node',
  'voice',
  /** It says its orchestrators' turns on their conversations, and stops one (`interrupt`). */
  'turns',
  /** It says where a project's queued work, schedules and checks stand (`look`). */
  'looks',
  /** The client reads first-start size choices in a `looked` frame. */
  'startSizes',
  /** It says what waits on the person and how each project's queue stands (`glance`). */
  'glances',
  /**
   * A device that says it in its hello reads the open questions a glance
   * carries (`Glance.asked`): a server sends them to no other, since an older
   * device reads the field as malformed.
   */
  'asks',
  /** It moves a session's end on an open socket (`renew`), rather than ending the socket with it. */
  'renew',
  /** It says what a project's checkout and notes hold for the agent in front: CHANGES, FILES, GIT, NOTES (`peek`). */
  'peeks',
  /**
   * It answers a `read` naming its own place (`here`): its own agents' work,
   * older history and all, as a laptop's away view answers it for itself —
   * so a linked machine pages an agent on the server as it pages its own.
   */
  'work',
  /** It takes what a node's agent left running past its turn on a `doing` (`LaneDoing.background`). */
  'background',
  /** It takes the `external` flag on a node's turn endings in `doing`. */
  'turnExternal',
  /**
   * The Server as hub (`place.ts`): a local Tade that says it in its hello
   * reports itself up and runs the verbs relayed down to it; a server that
   * says it in its welcome holds those reports and relays its owner's acts.
   */
  'hub',
  /**
   * Words for a local Tade's orchestrator (`place.ts`'s `tell`): a place that
   * says it in its hello takes them, and reads a report's waiting approval
   * and question; a server that says it in its welcome relays them down and
   * takes a device's `tell` for a place on its rail.
   */
  'tells',
  /**
   * A look at one agent of a local Tade (`place.ts`'s `view`): a place that
   * says it in its hello answers one with its own screen and conversation of
   * that agent, cleaned there; a server that says it in its welcome relays a
   * device's `view` of a place on its rail down to it.
   */
  'views',
  /**
   * A read of a local Tade's own halves by name (`place.ts`'s `READS`): a
   * place that says it in its hello answers one with the JSON its own route
   * answers, made there; a server that says it in its welcome relays a
   * device's `read` of a place on its rail down to it.
   */
  'reads',
  /**
   * A local Tade's shares kept on its server (`place.ts`'s `shares`): a place
   * that says it in its hello puts its live shares up and answers a reader's
   * read of one (`share`); a server that says it in its welcome keeps them and
   * relays a reader's read down. Only between a place and its server.
   */
  'shares',
  /**
   * A local Tade's person hands one of its shares to somebody on its server
   * (`place.ts`'s `pick`): a server that says it in its welcome answers a
   * place's `pick` with its people (`people`), and makes a pick asked for as
   * its desk makes one. Only a client that knows the frame asks it, so a hello
   * need not say it.
   */
  'picks',
  /**
   * It takes a node's `pause` and `resume` on a channel the node carries, and
   * holds back what it writes there meanwhile — so a node sends them only to
   * a server that says so, since one that does not know them ends the socket.
   */
  'holds',
  /**
   * What each machine is labelled with (`machines.ts`): a server that says it
   * in its welcome answers `machines`, and reads a place's report with its
   * `labels`. Only a client that knows the frame asks it, so a hello need not say it.
   */
  'machines',
  /**
   * The MCP servers a server holds, lent to its person's linked local Tades
   * (`lent.ts`): a server that says it in its welcome answers `tools` and
   * `use` from a device linked as `local`, while its `mcp.server_held` is on.
   * Only a client that knows the frames asks them, so a hello need not say it.
   */
  'tools',
  /**
   * A device that says it in its hello reads a `code` on `refused` and
   * `closed` (`REASONS`): a server sends one to no other, so an older device
   * is never handed a field it does not know. Its words stay, for people.
   */
  'reasons',
  /**
   * Where a phone's app is pushed (`push-tokens.ts`): a server that says it
   * in its welcome keeps a phone's push tokens beside the device and answers
   * `push`. Only a client that knows the frame asks it, so a hello need not say it.
   */
  'pushes',
  /**
   * The documents agents wrote (`place.ts`'s `documents` and `document
   * piece` reads): a server that says it in its welcome answers them for its
   * own place (`here`), as its own Away's `/api/documents` answers a paired
   * phone; a device that says it in its hello reads the documents a glance
   * carries (`Glance.documents`), which a server sends to no other, since an
   * older device reads the field as malformed.
   */
  'documents',
  /**
   * The files beside the documents that no agent handed over (`DocumentSaid.loose`), after them in
   * a `documents` read, counted in its `all`, and read by a `document piece`: read only. Said by a
   * server's welcome where it says `documents` and lists them, read by a device whose hello says
   * it; an older device, which would offer to decide about one, is told of none.
   */
  'looseDocuments',
  /**
   * Away's documents gallery: a `documents` read lists the pictures too, a folder of many as one
   * (`DocumentSaid.set`), and the reads `document tile` and `document small` draw each one's small
   * preview. Said by a server's welcome where it says `documents`, read by a device whose hello
   * says it; an older device is listed no picture and no `set`, and never asks either read.
   */
  'documentGallery',
  /**
   * A film and a PDF open as what they are: the reads `document file` (its own bytes, a part at a
   * time, from anywhere in it) and `document captions`. Said by a server's welcome where it says
   * `documents`, asked only by a device whose hello says it.
   */
  'documentFiles',
  /**
   * What a document was each time it was handed over: the reads `document versions` (which there
   * are) and `document version` (one's words, a piece at a time). Said by a server's welcome where
   * it says `documents`, asked only by a device whose hello says it.
   */
  'documentVersions',
  /**
   * What waits comes with its files: the read `document files` (everything one document's task handed
   * over, each with a film's poster and length, sources apart and last) and, on a glance's Inbox, the
   * document a row that is not one is about (`GlanceWaiting.about`). Said by a server's welcome where
   * it says `documents`; only a device whose hello says it is sent the field or answered the read.
   */
  'handedOver',
  /**
   * The machine's to-do list (`place.ts`'s `todos` read, `todos.ts`): a
   * server that says it in its welcome answers it for its own place (`here`),
   * a page at a time, out of the rows its own Away's `/api/todos` answers
   * with. Only a device whose hello says `todos` is offered it or answered.
   */
  'todos',
  /**
   * A device that says it in its hello reads an agent's vitals on a glance's
   * task (`GlanceTask.vitals`): a server sends them to no other.
   */
  'vitals',
  /**
   * The places the person talks to Tade at (`Glance.places`): a server that
   * says it in its welcome puts them on a glance — itself first, then the
   * machines linked to it — and only for a device whose hello says it, since
   * an older device reads the field as malformed.
   */
  'places',
  /**
   * How each sign-in's plan stands on that machine (`Glance.limits`): said
   * by a server's welcome, read by a device whose hello says it.
   */
  'limits',
  /**
   * Today's API spend on that machine (`Glance.spend`): said by a server's
   * welcome, read by a device whose hello says it.
   */
  'spend',
  /**
   * One task's newest commits (`place.ts`'s `commits` read, `commits.ts`): a
   * server that says it in its welcome answers it for its own place (`here`),
   * out of the read its own Away's Desk lists a task's commits with.
   */
  'commits',
  /**
   * An approval answered for the rest of its task (`answer`'s `always:
   * 'task'`): a server that says it in its welcome keeps such a rule. None
   * does yet — no machine has a rule for one task — so every welcome says it
   * false with why, and a device draws no such press.
   */
  'always',
  /**
   * Which machine each task is on (`GlanceTask.machine`, a place key of
   * `Glance.places`) and the unfinished tasks of the other places on the
   * person's rail (`Glance.elsewhere`): a server that says it in its welcome
   * puts them on a glance, and only for a device whose hello says it.
   */
  'machine',
  /**
   * Each task's checks as rows — the hook, the related tests, each CI step —
   * with its state and when (`GlanceTask.checkRows`): said by a server's
   * welcome, read by a device whose hello says it.
   */
  'checkRows',
  /**
   * What the Inbox says of each row's item on a glance (`GlanceTask.says`,
   * `GlanceDocument.says`, `Waiting.says`) — the words Tade's pushes carry —
   * so a device words the summary as the push does: said by a server's
   * welcome, read by a device whose hello says it.
   */
  'inboxSays',
  /**
   * What that machine's orchestrator left running in the background
   * (`Glance.jobs`): how many, and each one's few words and age, for a
   * phone's count. Said by a server's welcome, read by a device whose hello
   * says it. Not `background`, which is a node's agent's own work on `doing`.
   */
  'jobs',
  /**
   * Each background job's last printed line (`GlanceJob.last`) and those that
   * ended lately with how (`Glance.jobsEnded`), for a device's list of them.
   * Its own word rather than more of `jobs`, since an older device that reads
   * `jobs` refuses a field it does not know. Read only beside `jobs`.
   */
  'jobsDetail',
  /**
   * What each option of an open question changes when pressed
   * (`GlanceAsked.sets`), with the revision a press on it is answered at:
   * said by a server's welcome, read by a device whose hello says it, which
   * draws each change under its option and answers at that revision.
   */
  'asksSets',
  /**
   * What the window's strip says along the bottom (`Glance.foot`): the
   * machine's processors, memory and disk, whether the away view is on, the
   * orchestrator's model, today at list, the tightest plan window and Jev's
   * counts. Said by a server's welcome, read by a device whose hello says it.
   */
  'foot',
  /**
   * One file's diff as hunks (`place.ts`'s `hunks` read, `hunks.ts`): a
   * server that says it in its welcome answers it for its own place (`here`),
   * bounded, and never with a line that looks like it holds a key.
   */
  'hunks',
  /**
   * A notification the device posts itself (`notices.ts`): a device that says
   * it in its hello draws its own — the Mac app — and a machine that says it in
   * its welcome sends it a `notice` frame for each one its own beat decides,
   * under the limits a push has. Sent to no other device.
   */
  'notices',
  /**
   * The few settings a device draws (`place.ts`'s `settings` read,
   * `settings.ts`): a server that says it in its welcome answers it for its own
   * place (`here`) — a closed list, each with the `was` its `set` takes, never
   * a key — and a device draws none of those rows where it does not.
   */
  'settings',
  /**
   * The threads (`threads.ts`, THREADS.md §7): a server that says it in its
   * welcome answers the `places`, `threads` and `thread` reads for its own
   * place (`here`), takes the `thread` and `channel` verbs, and streams a
   * thread's conversation by any thread's key. A device draws no Threads
   * where it does not.
   */
  'threads',
  /**
   * The orchestrators to choose between (`Glance.talks`) — that machine's
   * Tade's own and one for each company, where it keeps one per company — and
   * a company's conversation (`orchestrator:u_1~acme`) said into, stopped and
   * streamed as Tade's own is. Said by a server's welcome, read by a device
   * whose hello says it; a Tade Server keeps none and says why.
   */
  'talks',
  /**
   * Tokens by model since that machine's midnight (`Glance.models`), as the
   * Desk's Usage draws them: said by a server's welcome, read by a device
   * whose hello says it.
   */
  'models',
  /**
   * What the window's agent row and SMART QUEUE say beyond a mark (`GlanceTask.figures`,
   * `GlanceQueued.tree`): each agent's tokens, money, worked time, doing words and size, and
   * each queued piece's parent, depth, ahead count, who asked and its quote. Said by a server's
   * welcome, read by a device whose hello says it; an older device gets neither field.
   */
  'figures',
  /**
   * What went with a message (`attachments.ts`): the files said with the person's words to an
   * orchestrator on its `said` line (`Message.files`), and the `attachment` read — a picture
   * made small in one frame, or the whole one in pieces — for those and the pictures sent to an
   * agent. Said by a server's welcome, read by a device whose hello says it; an older device
   * gets no `files` on any line.
   */
  'attachments',
  /**
   * A device's own pictures and files, handed over with its words (`attachments.ts`'s
   * `HAND_PIECE`): `hand` frames carry one file in pieces and `handed` names the id it was kept
   * by; a `say` to an orchestrator or a thread names those ids in `files`. Said by a server's
   * welcome where it keeps what devices hand over, read by a device whose hello says it.
   */
  'hands',
  /**
   * A device's own files with words for a running agent: the `steer` act's `files`, the ids
   * `handed` gave (`hands`), each copied where that agent works from and named to it, a picture
   * sent as one — as a thread's `say` names them in `files`. Said by a server's welcome where it
   * takes them, beside `hands`; to one that does not, a `steer` naming `files` is refused in
   * words, so an older device sends words alone.
   */
  'steerFiles',
  /**
   * Threads' second shape (design §5.4 and its addendum): what a thread's
   * agent runs on (`ThreadSaid.model`), its messages, automations, title's
   * source, notice rule, sort keys and who said its last line; a channel's
   * model; the model chip's choices on `places`; the `thread search` and
   * `recent threads` reads; and the `thread` verb's `model` change and start
   * with its agent. Said by a server's welcome where it says `threads`, read by
   * a device whose hello says it; an older device gets today's shapes.
   */
  'threadModels',
  /**
   * Whose each channel is, where the machine has several orchestrators: `PlacesSaid.owners`,
   * the `owner` of a channel, a thread and an orchestrator's line, and the `channel` verb's
   * `owner` change and a `make` naming one. Said by a server's welcome where it says `threads`,
   * read by a device whose hello says it; an older device is told of channels as before.
   */
  'threadOwners',
  /**
   * Channels and threads as Slack has them: the `channel` read, a channel's messages with what
   * hangs under each, paged back by a cursor; the `mentions` read, who may be asked there and why
   * not; on `places`, `threads` and `thread`, who answers, what is new, what waits for an answer
   * and the work made there; the `thread` verb's `with`, `retry` and a start's `with` and `to`;
   * the `channelanswers` verb; and a `say` on a thread with `to`. Said by a server's welcome where
   * it says `threads`, read by a device whose hello says it; an older device gets today's shapes.
   */
  'channelStream',
  /**
   * How work asked for in a thread goes: on `thread`, each job's live message (`live`), the mark
   * under a person's message (`mark`), which lines are milestones (`milestone`, `url`) and who is
   * thinking in words (`says`); on `channel`, a message's `mark` and its state's `says`. Said by a
   * server's welcome where it says `channelStream`, read by a device whose hello says it; an older
   * device gets none of them.
   */
  'threadUpdates',
  /**
   * What is new across every channel, and catching up on it: `places`' `unreadThreads`; a thread's
   * and a channel message's `newReplies` and `automation`; on `thread`, `unseen` and the line that
   * is `firstNew`; the `unread threads` and `catch up` reads; the `catchup` verb; and a `clear`
   * frame to a device that says `notices` too. Said by a server's welcome where it says
   * `channelStream`, read by a device whose hello says it; an older device gets none of them.
   */
  'catchUp',
  /**
   * What a tool answered, in one cleaned line (`TOOL_PREVIEW_MOST`): the
   * `preview` on the orchestrator's tool line (`TOOL_TYPE`), as the away page
   * draws it under the call. Said by a server's welcome, read by a device whose
   * hello says it; an older device gets no `preview` on any line. An agent's
   * calls need none: the `work` read carries each answer whole, cleaned.
   */
  'toolPreview',
  /**
   * Settings' card pages (`place.ts`'s `accounts` and `projects` reads): the
   * accounts with who Tade runs as, and the projects with their links, the
   * groups and Tade's own card — each the JSON its away view's
   * `/api/accounts` and `/api/projects` answer a look with — and the
   * `accounts` and `projects` verbs that press on them as those routes do,
   * linking in two steps. A server that says it in its welcome answers both
   * for its own place (`here`); a device draws none of those pages where it does not.
   */
  'cards',
  /**
   * The side's sections opened in place, as the TUI's side opens them: a
   * project's own checkout read by its name alone — the `hunks` read of a file
   * it changed and the `commits` read of its newest commits, `task` the
   * project — and the `file` read of a file in a checkout (`checkout.ts`),
   * every one bounded and cleaned there; and the thread each schedule last
   * posted in on a look (`ScheduleNow.thread`), so its Open goes there. Said
   * by a server's welcome for the reads, read by a device whose hello says it
   * for the field; an older device gets no `thread` on any schedule.
   */
  'sides',
  /**
   * A project's link changed where it stands, as Settings › Projects changes it
   * (`relink`): its model and how hard it thinks, its row and the work it is
   * for kept. The `projects` read takes `says=` of a `says-relink` (what the
   * change would do, changing nothing) and the `projects` verb a `relink`
   * carrying what that said as `seen`, so it is two steps as linking is. Said by
   * a server's welcome where it shows its cards (`cards`); a device offers no
   * Change on a link where it does not.
   */
  'linkEdits',
  /**
   * A thread's own commands said on its conversation (`say` on `thread:<key>`): `/owner
   * northwind`, `/pin`, `/move #ops`, `/notify asks` and the rest the window's line takes in a
   * thread are carried out at the machine as its line carries them out, about that thread, and
   * kept in it with what each did — never words for a model. Said by a server's welcome where it
   * does; a device whose server does not say it offers them as presses alone.
   */
  'threadCommands',
  /**
   * One group of projects' own Settings page (`place.ts`'s `group` read, `groups.ts`): which
   * projects are in it, what they share, its orchestrator where it is a company and removing it,
   * each row with the `was` the `set` verb takes — so a device puts a project in a group, changes
   * what they share and makes a new group through the one path settings are written by. Said by
   * a server's welcome where it answers it beside its cards; a device draws a group's page from
   * the `projects` read alone where it does not.
   */
  'groupPages',
  /**
   * What the conflict forecast says each task's work would collide with (`GlanceTask.conflicts`):
   * the other task, or its base branch, and the files — what the window's row wears ⇄ for after
   * an agent's name, and on a queued piece. Said by a server's welcome, read by a device whose
   * hello says it; an older device gets no `conflicts` on any task.
   */
  'conflicts',
  /**
   * What the page of a queued piece says before it starts (`GlanceQueued.page`): when it was made
   * and the persona it was told as, when each task it waited for finished, what it needs of a
   * machine, not before when, and the size and model it would run on. Said by a
   * server's welcome, read by a device whose hello says it; an older device gets
   * no `page` on any piece.
   */
  'queuedPages',
  /**
   * What was said when a task finished (`GlanceTask.finishSaid`), in the words its agent's card
   * says it. Said by a server's welcome, read by a device whose hello says it; an older device
   * gets no `finishSaid` on any task.
   */
  'finishSaid',
  /**
   * Who started each task (`GlanceTask.origin`), so a device hangs an agent under the agent that
   * started it. Said by a server's welcome, read by a device whose hello says it; an older device
   * gets no `origin` on any task.
   */
  'origin',
  /**
   * When each task was made (`GlanceTask.createdAt`), which Away's team panel orders agents of one
   * tier by. Said by a server's welcome, read by a device whose hello says it; an older device
   * gets no `createdAt` on any task.
   */
  'createdAt',
  /**
   * A waiting row's question and the rest of its words apart, and its document's title
   * (`GlanceWaiting.asks`, `more`, `title`), so a card draws the question alone. Said by a server's
   * welcome, read by a device whose hello says it; an older device gets `says` as before.
   */
  'waitingParts',
  /**
   * What each started task had waited on and why (`GlanceTask.waitsOn`), so a chain keeps its links
   * as its tasks start, as the window's plan does. Said by a server's welcome, read by a device
   * whose hello says it; an older device gets no `waitsOn` on any task, and the queue's rows as ever.
   */
  'taskWaits',
  /**
   * Where a question an orchestrator was asked in a thread was asked (`Message.inThread`), on its
   * conversation's stream, and the words that began a thread with one (`thread_started`), which
   * are on no other device's stream. Said by a server's welcome, read by a device whose hello
   * says it.
   */
  'inThread',
  /**
   * A conversation opened on its newest lines (`newest` on its `sub`, answered by `opened` on its
   * `caught`), and what came before them read a page at a time (`page` → `paged`). Said by a
   * server's welcome, and by a device's hello before it sends either: an older server reads both
   * as malformed, so it is sent neither and streams the whole conversation as ever.
   */
  'earlier',
  /**
   * Which part of the to-do list each row is in (`TodoSaid.part`), as Away groups it. Said by a
   * server's welcome where it says `todos`, read by a device whose hello says it; an older device
   * gets no `part` on any row.
   */
  'todoParts',
  /**
   * What came of each to-do (`TodoSaid.work`), what agents started out of it (`followUps`) and
   * when it comes back where it was left (`until`), as Away's opened to-do draws them. Said by a
   * server's welcome where it says `todos`, read by a device whose hello says it; an older device
   * gets none of the three on any row.
   */
  'todoWork',
  /**
   * What removing each piece of a to-do's work kept (`TodoWorkSaid.kept`), as Away's opened to-do
   * says it, which the `todochange` verb's `back` brings back. Said by a server's welcome where it
   * says `todoWork` to a device that reads that, read by a device whose hello says it; an older
   * device gets no `kept` on any work.
   */
  'todoKept',
  /**
   * How many to-dos were left out because all their projects are closed (`TodosSaid.leftOut`).
   * Said by a server's welcome where it says `todos`, read by a device whose hello says it; an
   * older device gets the same filtered rows but no `leftOut` field.
   */
  'todoLeftOut',
  /**
   * One agent's menu (`place.ts`'s `menu` read, `menus.ts`): the window's own list for it — open,
   * start, stop, start fresh, mark finished, rename, model, thinking, account, park, remove and the
   * rest — each with its window's word for why not where it cannot be done now, the choices under
   * an item (models grouped by what pays for them, levels, accounts, a first start's sizes) and the
   * verb a press sends through `act`. Said by a server's welcome where it builds one for a device;
   * a device offers its own few presses where it does not.
   */
  'menus',
  /**
   * The whole Inbox on a glance (`Glance.waiting`): every item the window's DECISIONS folds —
   * questions, approvals, held, blocked, documents, proposals, an agent's leftovers, requests, red
   * checks, failed or stuck work, a capped watch and a reader's comments — each with its group
   * (Needs you … With Tade, Later), whose it is, Tade's brief, its revision, whether it was seen,
   * and the answers the window's card offers by name. Read by a device whose hello says it, since
   * an older one reads the field as malformed; said by a server's welcome where its glance has it.
   */
  'inbox',
  /**
   * A look's presses on a whole project (`ProjectStanding.queue`, `schedulesRev`): whether its queue is
   * paused and the revision `queues` compares (`queueRev`), and the revision `schedule` compares to make
   * a new automation there (`schedulesRev`). Read by a device whose hello says it, since an older one
   * reads either field on a strict `looked` frame as malformed; said by a server's welcome where its
   * look has them.
   */
  'queuePresses',
  /**
   * What a project's work has come to (`place.ts`'s `tree` read, `trees.ts`): its reviews and one
   * review with its verdicts, checks, files and conversations, what it changes in a file, a tree's
   * checks and one check's log in pieces, what the automatic review raised and one commit — each
   * the answer away's `/api/tree/:kind` gives a page, with the `rev` its approve, resolve, comment,
   * merge, run and overrule verbs compare. Said by a server's welcome where it reads them for a device.
   */
  'trees',
  /**
   * What the agents used and what it cost over a window — today, since Tade opened, 7 days, 30
   * days, all — grouped by agent, project, model, sign-in or provider (`place.ts`'s `usage` read,
   * `usage.ts`): the Spend panel's own fold, its three kinds of money apart, plans as shares and
   * never money. Said by a server's welcome where it folds one for a device.
   */
  'usage',
  /**
   * The window's settings groups and its other plain pages (`place.ts`'s `plain` read,
   * `pages.ts`): agents, checks, queue, models, threads, orchestrator, telemetry, intake, shares,
   * bumps, extensions, updates, folders and the rest — headings, rows of a label and a value, a
   * switch, a list or a field, a list of rows with icons that open their own pages (Extensions), and presses naming a verb and its fields, each row with the `was`
   * `set` takes. Generic, as away's page draws every one from one shape. Said by a server's
   * welcome where it reads them for a device.
   */
  'plainPages',
  /**
   * What the person told Tade to remember, as the window's NOTES lists them (`notes` read), each
   * with the key the `note` verb takes. Said by a server's welcome where it reads them for a device.
   */
  'notes',
  /**
   * What a message may call by name where it is written — Tade, an agent, a thread — as the page's
   * slash list (`skills` read). Said by a server's welcome where it lists them for a device.
   */
  'skills',
  /**
   * One of the orchestrator's calls' whole answer, by the key its row carried (`answer` read), and
   * that key on a tool line (`TOOL_TYPE`'s `call`) to a device whose hello says it. Said by a
   * server's welcome where it reads one for a device.
   */
  'answers',
  /**
   * Tade's conversation found and paged (`chat find`, `chat page` reads): what has every word,
   * newest first, and the record read around what was found. Said by a server's welcome where it
   * searches its record for a device.
   */
  'chatFind',
  /**
   * What agents said, found across every agent's conversation (`said find` read). Said by a
   * server's welcome where it keeps an index of what was said.
   */
  'saidFind',
  /**
   * The extensions' own sections down the window's side — dependencies, Sentry issues, reviews —
   * as rows of marks and figures (`lists` read), each action pressed with `run`. Said by a
   * server's welcome where its extensions keep any.
   */
  'lists',
  /**
   * The devices that read this machine and its live share links (`devices`, `shares` reads), with
   * `away` (revoke) and `shares` (set, revoke, send, dismiss) presses. Said by a server's welcome
   * where those are the asking device's person's to see.
   */
  'devices',
  /**
   * The places a project may be opened from (`roots` read), for the folders page's Open. Said only
   * where paths are shown to the person's own devices.
   */
  'roots',
  /**
   * What was said about a document (`comments` read): comments sent to its agent and a reader's
   * waiting on the person. Said by a server's welcome where it reads them for a device.
   */
  'docComments',
  /**
   * One background job opened (`job` read, `pages.ts`'s `JobSaid`): what it runs or was asked,
   * and what it printed a part at a time. Said by a server's welcome where it reads them for a device.
   */
  'jobOpen',
  /**
   * A document's share links: whether it has one (`document share` read, `pages.ts`'s
   * `DocumentShareSaid`), and the `share` act that makes one or takes one back. Said by a server's
   * welcome where a device may share; the made link is on `acted` (`made`), and on no other.
   */
  'documentShares',
  /**
   * A document's link changed after it was made, as the away view's Share does: the `share` act's
   * `set` (read-only or commenting) and `people` (who uses the linked Tade Server, and one of them
   * handed it, answered with `there` on `acted`), and `picks` on a `document share` read, which says
   * whether there is such a server. Said by a server's welcome where it says `documentShares` and
   * takes them, and by the hello of a device that does: an older one gets no `picks`.
   */
  'shareEdits',
  /**
   * Any document's own bytes in parts (`document download` read, `pages.ts`'s
   * `DocumentDownloadSaid`), as the away view's Download sends them: **as they are, not cleaned**,
   * to be saved and never drawn. Said by a server's welcome where it sends them.
   */
  'documentDownloads',
  /**
   * Where a copied link goes (`link address` read, `pages.ts`'s `LinkAddressSaid`). Said by a
   * server's welcome where it says.
   */
  'linkAddress',
  /**
   * What a gate is doing on a finished task, step by step, and what each of its looks came to
   * (`gate looks` and `gate picture` reads, `gate-looks.ts`), and what the task's row says while a
   * gate holds it (`GlanceTask.gate`). Said by a server's welcome where it reads them, and by the
   * hello of a device that does: an older one gets no `gate` on any task, and is asked neither read.
   */
  'gateLooks',
  /**
   * A nudge that what a glance would say has moved (`changed`), so a device glances again then
   * rather than every few seconds. Sent only to a device whose hello says it, at most once a
   * second; a device still glances on its own now and then, since a nudge may be missed.
   */
  'changed',
  /**
   * Code coloured as the TUI colours it (`spans.ts`): each line of a `file` answer, of a `hunks`
   * answer and of a `tree` read's `source` carries `spans` — `[from, to, kind, …]` into
   * `SPAN_KINDS` — and the answer its `language`, made on the machine by the window's own
   * highlighter. Read by a device whose hello says it, since an older one reads either field on a
   * strict answer as malformed; said by a server's welcome where its reads colour what they send.
   */
  'spans',
  /**
   * The machine's terminals as cleaned rows, from anywhere (`shells.ts`): the `shells` and `shell
   * lines` reads, a terminal followed a look at a time (`follow` → `shell`, `over`, ended by
   * `unsub`), and the `shell` verb on `act` — open in a project or beside a task, type, resize,
   * rename, close, and take or let go of an agent's keyboard — each written down as a count of
   * keys. Said by a server's welcome where it shows its terminals to that device; a device draws
   * no terminals where neither this nor `terminal` is said.
   */
  'shells',
] as const
export type Capability = (typeof CAPABILITIES)[number]

/**
 * A side's capabilities as the other reads them: a name it does not know is
 * dropped, never refused. A side newer than the one it talks to says names the
 * older never heard of — a laptop updated before its Server says `tells` — and
 * not knowing one is exactly not having it, where refusing the hello would end
 * the socket as `malformed` and the two could never link.
 */
function known<V extends z.ZodType>(value: V) {
  return z.record(z.string().min(1).max(40), value).transform((said) => {
    const kept: Partial<Record<Capability, z.output<V>>> = {}
    for (const cap of CAPABILITIES) if (Object.hasOwn(said, cap)) kept[cap] = said[cap]
    return kept
  })
}
/**
 * Why a terminal was refused or closed, where a client decides by it rather
 * than by the words: `node_dropped`, the link of the node carrying the lane
 * went (the lane very likely runs on, and is opened again once it is back);
 * `no_node`, no node is linked to carry it yet (asked again shortly). Only to
 * a device whose hello said `reasons`; one that reads none falls back to the
 * words, as an older server sends no code.
 */
export const REASONS = ['node_dropped', 'no_node'] as const
export type Reason = (typeof REASONS)[number]
const Code = z.enum(REASONS)

const Caps = known(z.boolean())
const Why = known(z.string().min(1).max(300))

/** An idempotency key, as the client mints one (the away view's `KEY`). */
export const Key = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)

/** A frame's id, the client's own, echoed on whatever answers it. */
const Id = z.string().min(1).max(32)

/** A lane, as the server names one: `<task>/agent` and the like. */
const Lane = z.string().min(1).max(240)

export const ClientFrame = z.discriminatedUnion('t', [
  /** The first frame, always. */
  z.strictObject({
    t: z.literal('hello'),
    v: z.literal(PROTOCOL),
    session: z.string().min(32).max(128),
    caps: Caps,
    why: Why,
  }),
  /**
   * A session minted since `hello`, for this same device, carried on the open
   * socket: the socket ends when it does rather than with the one it opened
   * on. Answered by `renewed`; one that is not this device's, or has lapsed,
   * ends the socket (`no_session`, `expired`). Only to a server whose welcome
   * says `renew`: another ends a socket on a frame it does not know.
   */
  z.strictObject({ t: z.literal('renew'), session: z.string().min(32).max(128) }),
  /**
   * Read a stream: after a cursor, or from its start (`null`). With `newest`,
   * only on a conversation and only to a server whose welcome says `earlier`:
   * from its newest that many lines rather than its start. A cursor is still
   * answered by every line after it, unless that is more than `BACKLOG_MOST`
   * of them, or about `BACKLOG_BYTES`: then `resync`, and the newest lines.
   */
  z.strictObject({
    t: z.literal('sub'),
    id: Id,
    stream: StreamName,
    from: Cursor.nullable(),
    newest: z.int().min(1).max(BACKLOG_MOST).optional(),
  }),
  z.strictObject({ t: z.literal('unsub'), id: Id }),
  /**
   * A conversation's lines before `before` (not it), the newest `most` of them:
   * `before` is the `earlier` its `caught` or its last `paged` said, with the
   * stream's epoch. Answered by `paged`, or `refused` in words. Only to a
   * server whose welcome says `earlier`.
   */
  z.strictObject({
    t: z.literal('page'),
    id: Id,
    stream: StreamName,
    before: Cursor,
    most: z.int().min(1).max(BACKLOG_MOST),
  }),
  /**
   * A message from this user into a conversation, idempotent by key: to their
   * orchestrator it is a turn, to an agent a steer, on a thread a reply.
   */
  z.strictObject({
    t: z.literal('say'),
    id: Id,
    conversation: ConversationId,
    text: z.string().min(1).max(20_000),
    key: Key,
    /** What went with the words, by the ids `handed` gave (`hands`): only to a server whose welcome says it. */
    files: z.array(z.string().regex(HANDED_ID)).min(1).max(FILES_MOST).optional(),
    /** On a thread, whom a picker chose to answer (`mentions`): only to a server whose welcome says `channelStream`. */
    to: AskedTo.optional(),
  }),
  /**
   * One piece of a file the device hands over (`hands`): `name` as it is called on the device,
   * `from` where this piece begins, `data` the piece as base64 (`HAND_PIECE` bytes at most), and
   * `last` on the final one. Answered by `handed` — with the kept id once `last` arrived — or
   * `refused` in words. Pieces of one file share its `key`; one sent again is kept once.
   */
  z.strictObject({
    t: z.literal('hand'),
    id: Id,
    key: Key,
    name: z.string().min(1).max(200),
    from: z.int().nonnegative().max(HAND_MOST),
    data: z.string().max(Math.ceil((HAND_PIECE * 4) / 3) + 4),
    last: z.boolean(),
  }),
  /**
   * Stop the turn in flight in this user's orchestrator conversation: the one
   * whose `TURN_TYPE` line is `turn` (its `seq`), and no other — a turn that
   * ended since, or one that began after it, is refused rather than stopped by
   * a press made on a screen that drew this one. Answered by `interrupted`, or
   * `refused` in words. Stopping is not ending: the conversation carries on.
   */
  z.strictObject({
    t: z.literal('interrupt'),
    id: Id,
    conversation: ConversationId,
    turn: z.int().nonnegative(),
  }),
  /**
   * Where one project's queued work, schedules and checks stand now, with the
   * revision each one's verbs echo as `was` (`standing.ts`): answered by
   * `looked`, or `refused` in words. Only to a server whose welcome says `looks`.
   */
  z.strictObject({ t: z.literal('look'), id: Id, project: ProjectName }),
  /**
   * What waits on the person and how each project's queue stands now
   * (`glance.ts`): answered by `glanced`, or `refused` in words. Only to a
   * server whose welcome says `glances`.
   */
  z.strictObject({ t: z.literal('glance'), id: Id }),
  /**
   * What each machine the server knows of is labelled with (`machines.ts`):
   * answered by `machined`, or `refused` in words. Only to a server whose
   * welcome says `machines`.
   */
  z.strictObject({ t: z.literal('machines'), id: Id }),
  /**
   * The tools of the MCP servers the server holds that it lends this person's
   * machine (`lent.ts`): answered by `tooled`, or `refused` in words. Only
   * from a device linked as `local`, to a server whose welcome says `tools`.
   */
  z.strictObject({ t: z.literal('tools'), id: Id }),
  /**
   * One call of a lent tool, run by the server's broker at the moment of the
   * call: answered by `used`, or `refused` in words. Never sent again on a new
   * socket — a tool is never run twice. Only where `tools` was.
   */
  z.strictObject({ t: z.literal('use'), id: Id, use: LentUse }),
  /**
   * What a project's checkout and notes hold for the agent in front of you
   * there, or the project's own checkout with none (`peek.ts`): answered by
   * `peeked`, or `refused` in words. Only to a server whose welcome says `peeks`.
   */
  z.strictObject({ t: z.literal('peek'), id: Id, ask: PeekAsk }),
  /**
   * Where this phone's app is pushed (`push-tokens.ts`), bound to this device
   * and dropped when it is revoked: answered by `pushed`, or `refused` in
   * words. Only from a phone, to a server whose welcome says `pushes`.
   */
  z.strictObject({ t: z.literal('push'), id: Id, ask: PushAsk }),
  /**
   * One of the away view's verbs (`@tade/web`'s `verbs.ts`); `body` is that
   * verb's own strict body, with its target, `was` and `key` inside.
   */
  z.strictObject({
    t: z.literal('act'),
    id: Id,
    verb: z.string().min(1).max(32),
    body: z.unknown(),
  }),
  /**
   * Words for the orchestrator of a place on this user's rail (`place.ts`),
   * said as this person: relayed down to that local Tade, once per key, and
   * answered `told` in its words. Only to a server whose welcome says `tells`.
   */
  z.strictObject({
    t: z.literal('tell'),
    id: Id,
    place: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    text: z.string().min(1).max(TELL_MOST),
    key: Key,
  }),
  /**
   * A look at one agent of a place on this user's rail (`place.ts`): relayed
   * down to that local Tade and answered `viewed` with its own screen and
   * conversation of it. `seen` is the conversation's `rev` this device holds.
   * Only to a server whose welcome says `views`.
   */
  z.strictObject({
    t: z.literal('view'),
    id: Id,
    place: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    task: z.string().min(1).max(300),
    seen: z.string().min(1).max(200).nullable(),
  }),
  /**
   * One read of a place on this user's rail, by name (`place.ts`'s `READS`):
   * relayed down to that local Tade and answered `readed` with the JSON its
   * own route answers. Only to a server whose welcome says `reads`.
   */
  z.strictObject({
    t: z.literal('read'),
    id: Id,
    place: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    ask: ReadAsk,
  }),
  /** A lane's terminal: watch it, or `take` the keyboard. */
  z.strictObject({
    t: z.literal('open'),
    id: Id,
    lane: Lane,
    mode: z.enum(['watch', 'take']),
  }),
  z.strictObject({ t: z.literal('close'), channel: z.int().min(1).max(255) }),
  z.strictObject({
    t: z.literal('resize'),
    channel: z.int().min(1).max(255),
    cols: z.int().min(1).max(1000),
    rows: z.int().min(1).max(1000),
  }),
  /**
   * Follow one of the machine's terminals (`shells`): `shell` frames of the same id, each what
   * changed since the look before, from `from` (`record:rev`, a look's) or the whole of it for
   * null; `over` of the same id once there is no more; `unsub` of the id to stop. Only to a
   * server whose welcome says `shells`.
   */
  z.strictObject({
    t: z.literal('follow'),
    id: Id,
    shell: ShellId,
    since: ShellSince,
    from: z
      .string()
      .regex(/^[\w-]{1,64}:\d{1,16}$/)
      .nullable(),
  }),
  // --- a node's side (`node.ts`): only a device that said `node` sends these ---
  /** What a node did about the server's `ask` of the same id: its verb's answer, or why not. */
  z.strictObject({
    t: z.literal('answer'),
    id: Id,
    ok: z.boolean(),
    body: z.unknown(),
    why: z.string().min(1).max(300).nullable(),
  }),
  /** A lane's terminal the server asked to `attach`, or a port it asked to `reach`, is open on its channel, or why not. */
  z.strictObject({
    t: z.literal('attached'),
    channel: z.int().min(1).max(255),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /** A lane's terminal at the node ended — its program exited, or its box went — or a port `reach`ed closed. */
  z.strictObject({
    t: z.literal('detached'),
    channel: z.int().min(1).max(255),
    why: z.string().max(300),
  }),
  /**
   * A batch of the node's own journal, for the server to hold as a feed;
   * answered by `taken` of the same id, or `refused` where this device may not
   * give one. The whole frame fits `MAX_FRAME`, so a node sends small batches.
   */
  z.strictObject({ t: z.literal('give'), id: Id, batch: FeedBatch }),
  /**
   * A tool one of its agents called, for the server's Tade to run where the
   * extensions and their keys are; answered by `called` of the same id, or
   * `refused` where this device may not, or the server runs no such tools.
   */
  z.strictObject({ t: z.literal('call'), id: Id, call: ToolCall }),
  /**
   * A `call` of the same id its agent gave up — the person pressed Escape, or
   * its harness stopped waiting: what the tool started on the server is told
   * to stop. Its `called` still comes, to a node that no longer wants it.
   * Nothing answers it.
   */
  z.strictObject({ t: z.literal('uncall'), id: Id }),
  /**
   * One lane's agent as the node supervises it now, told as it changes and
   * again on every link; `now` null is a lane with no run on it — its agent
   * ended. Nothing answers it.
   */
  z.strictObject({ t: z.literal('doing'), lane: LaneName, now: LaneDoing.nullable() }),
  /**
   * What the node is and how full it is (`report`, a `NodeReport`), every
   * 10 s and on every link: what its server places boxes by, and what says it
   * is alive. Or — from a local Tade welcomed with `hub` — what it says of
   * itself as a place on its server's rail (`place`, `place.ts`), as it moves
   * and on every link. Nothing answers it.
   */
  z.strictObject({
    t: z.literal('report'),
    report: NodeReport.optional(),
    place: PlaceReport.optional(),
  }),
  /**
   * What a local Tade's own verb table did with an `act` its server relayed
   * down: its outcome, or why not in its words. Only from a device welcomed
   * with `hub`.
   */
  z.strictObject({
    t: z.literal('acted'),
    id: Id,
    outcome: z.strictObject({ did: z.boolean(), rev: z.string(), said: z.string() }).nullable(),
    again: z.boolean(),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /**
   * What a local Tade did with words its server relayed down (`tell`): handed
   * to its orchestrator, or why not in its words. Only from a device welcomed
   * with `hub` whose hello said `tells`.
   */
  z.strictObject({
    t: z.literal('told'),
    id: Id,
    outcome: z.strictObject({ did: z.boolean(), rev: z.string(), said: z.string() }).nullable(),
    again: z.boolean(),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /**
   * A local Tade's answer to a look its server relayed down (`view`): its own
   * screen and conversation of that agent, cleaned there and fitted to a
   * frame, or why not in its words. Only from a device welcomed with `hub`
   * whose hello said `views`.
   */
  z.strictObject({
    t: z.literal('viewed'),
    id: Id,
    agent: PlaceView.nullable(),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /**
   * A local Tade's answer to a read its server relayed down (`read`): the JSON
   * its own route answers, cut to a frame, or why not in its words. Only from
   * a device welcomed with `hub` whose hello said `reads`.
   */
  z.strictObject({
    t: z.literal('readed'),
    id: Id,
    body: z.string().max(READ_MOST).nullable(),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /**
   * A local Tade's live shares, put on its server (`place.ts`'s `shares`):
   * whole, in as many frames as it takes, each but the last saying `more`.
   * The server keeps the list the last one ends. Only from a device welcomed
   * with `hub` whose hello said `shares`; nothing answers it.
   */
  z.strictObject({
    t: z.literal('shares'),
    shares: z.array(PlaceShare).max(SHARES_PER_FRAME),
    more: z.boolean(),
  }),
  /**
   * A local Tade's answer to a reader's read of one of its shares its server
   * relayed down (`share`): what its own reader's door answers for that share,
   * as JSON cut to a frame, or why not in its words. Only from a device
   * welcomed with `hub` whose hello said `shares`.
   */
  z.strictObject({
    t: z.literal('shared'),
    id: Id,
    body: z.string().max(READ_MOST).nullable(),
    refused: z.string().min(1).max(300).nullable(),
  }),
  /**
   * The server's people for one of this local Tade's own shares, or one of
   * them picked for it (`place.ts`'s `pick`): answered by `people`, or
   * `refused` in words. Only from a device welcomed with `hub` and `picks`.
   */
  z.strictObject({ t: z.literal('pick'), id: Id, ask: PickAsk }),
  /**
   * Send nothing more on this channel until `resume`: what the node carries
   * it to takes it slower than the server sends — a preview's upload into a
   * box's port — and what the node is sent meanwhile it holds in memory.
   * Sent only to a server whose welcome says `holds`.
   */
  z.strictObject({ t: z.literal('pause'), channel: z.int().min(1).max(255) }),
  /** Send on this channel again, after `pause`. */
  z.strictObject({ t: z.literal('resume'), channel: z.int().min(1).max(255) }),
])
export type ClientFrame = z.infer<typeof ClientFrame>

/** The thread a question was asked in, as the conversation of the orchestrator it went to says it. */
export const InThread = z.strictObject({
  /** The thread's key: what a press opens, and a `thread` read names. */
  key: z.string().min(1).max(232),
  /** Its channel as somebody reads it (`#releases`); null where that is not known. */
  channel: z.string().max(300).nullable(),
  /** What it was called as this was sent; null where it had no name yet. */
  title: z.string().max(300).nullable(),
  /** The question is the one the thread began with. */
  fresh: z.boolean(),
})
export type InThread = z.infer<typeof InThread>

/**
 * One message of a conversation, as a stream carries it: who said it, where,
 * and the words. The journal holds that it was said; the words come from where
 * the conversation keeps them, never from the journal (§8.5).
 */
export const Message = z.strictObject({
  conversation: ConversationId,
  /** The person, Tade, the task's agent, or somebody else on a thread. */
  role: z.enum(['person', 'tade', 'agent', 'other']),
  /** Who, as the server names them: `u_…`, `orchestrator:u_…`, `agent:<task>`, or a surface's own name for somebody. */
  author: z.string().min(1).max(200),
  /** Where it was said: `desk`, `local`, `slack`, `linear`, `github`, `server`… */
  surface: z.string().min(1).max(40),
  /** The words; null where they are no longer kept (past retention, or erased). */
  text: z.string().max(200_000).nullable(),
  /**
   * The pictures and files that went with them, each asked for by its id with the `attachment`
   * read (`attachments.ts`): on a person's line to an orchestrator, only to a device whose hello
   * says `attachments`, and absent where none went.
   */
  files: AttachmentFiles.optional(),
  /**
   * The thread these words were said in, where they asked an orchestrator there: that
   * orchestrator's conversation carries the line, and its `conversation` is the thread's. Only to
   * a device whose hello says `inThread`; absent on a note from before every message asked, which asked nobody.
   */
  inThread: InThread.optional(),
})
export type Message = z.infer<typeof Message>

/** One line of a stream: the journal's event as a client may see it, and its message where it is one. */
export const Item = z.strictObject({
  seq: z.int().nonnegative(),
  ts: z.string(),
  type: z.string().min(1).max(64),
  urgency: z.enum(['blocking', 'notable', 'routine', 'trace']),
  actor: z.string().nullable(),
  for: z.string().nullable(),
  task: z.string().nullable(),
  detail: z.record(z.string(), z.unknown()),
  message: Message.optional(),
  /**
   * Where its task and its task's project stand **as the line was sent** — the
   * revisions a verb's `was` echoes (`@tade/web`'s `taskRev`, `projectRev`) —
   * so a device can act on what it read. Now, not then: a line read from the
   * backlog says where things stand today, and a device takes the newest. Null
   * where the server cannot say; absent on a line about no task, or from a
   * server that says none.
   */
  now: z
    .strictObject({
      task: z.string().min(1).max(64).nullable(),
      project: z.string().min(1).max(64).nullable(),
    })
    .optional(),
})
export type Item = z.infer<typeof Item>

/** What an act came to: the away view's `Outcome`. */
export const Outcome = z.strictObject({ did: z.boolean(), rev: z.string(), said: z.string() })
export type Outcome = z.infer<typeof Outcome>

/**
 * Why a socket ends. `closing` is the server stopping, or failing to answer a
 * frame: dial again and resume. `behind` is this socket having fallen so far
 * behind reading what it was sent that the server let it go (`FAR_BEHIND`,
 * `serve.ts`) — the server is fine, the reader or the network is slow: dial
 * again with the same session and resume each stream by its cursor, and say
 * nothing alarming unless it keeps happening. A client must read a `why` it
 * does not know as `closing`, since a newer server may say one it never heard of.
 */
export const BYES = [
  'revoked',
  'expired',
  'no_session',
  'malformed',
  'version',
  'closing',
  'behind',
] as const
export type Bye = (typeof BYES)[number]

export const ServerFrame = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('welcome'),
    v: z.literal(PROTOCOL),
    user: UserId,
    device: z.string(),
    /** The server's epoch now: a cursor of any other must start again. */
    epoch: z.string(),
    /** When this session ends, unless it is renewed. */
    until: z.string(),
    caps: Caps,
    why: Why,
  }),
  /** A `renew` was taken: the socket now ends when its new session does. */
  z.strictObject({ t: z.literal('renewed'), until: z.string() }),
  /** One line of a stream, with the cursor that resumes just after it. */
  z.strictObject({ t: z.literal('ev'), sub: Id, at: Cursor, item: Item }),
  /**
   * The backlog is over; what follows is live. `at` resumes from here.
   * `opened` only on a `sub` that said `newest`, and only where it was opened
   * on its newest lines (`Opened`) rather than gone on with from its cursor:
   * absent, what the device holds and knew of what is earlier still stands. A
   * device whose socket dropped before this `caught` was told nothing of what
   * is earlier: it forgets what it was handed and opens again from null.
   */
  z.strictObject({ t: z.literal('caught'), sub: Id, at: Cursor, opened: Opened.optional() }),
  /**
   * A conversation's earlier lines, oldest first, as a `page` asked: fewer than
   * it asked where they would not fit a frame, and `earlier` as `Opened` says
   * it — where to ask from next, null at the conversation's start. **The end is
   * `earlier: null`, never an empty page**: lines a device cannot be told are left out.
   */
  z.strictObject({
    t: z.literal('paged'),
    id: Id,
    items: z.array(Item),
    earlier: z.int().positive().nullable(),
  }),
  /**
   * Forget what the stream held: the cursor was of another epoch, and the
   * stream starts again from its start — or it was further back than a
   * `tasks` or `usage` stream's backlog reaches, or a conversation's whose
   * `sub` said `newest` (`BACKLOG_MOST`), and the stream goes on from the
   * newest lines it hands over, past a hole.
   */
  z.strictObject({ t: z.literal('resync'), sub: Id, epoch: z.string() }),
  /** A `sub`, `say`, `interrupt`, `look`, `glance`, `peek`, `tools`, `use`, `open`, `give` or `call` that was not done, and why, in words. */
  z.strictObject({
    t: z.literal('refused'),
    id: Id,
    why: z.string().min(1).max(300),
    code: Code.optional(),
  }),
  /** A `hand` piece was taken: how much of the file is held, and its id once the last piece came. */
  z.strictObject({
    t: z.literal('handed'),
    id: Id,
    held: z.int().nonnegative(),
    file: z.string().regex(HANDED_ID).nullable(),
  }),
  /** A say was taken: the journal's line for it, or the first answer again. */
  z.strictObject({ t: z.literal('said'), id: Id, at: Cursor, again: z.boolean() }),
  /** The turn an `interrupt` named was stopped: its end follows on the conversation's stream. */
  z.strictObject({ t: z.literal('interrupted'), id: Id }),
  /** Where the project a `look` named stands now. */
  z.strictObject({ t: z.literal('looked'), id: Id, standing: ProjectStanding }),
  /** What waits on the person and how each project's queue stands, as a `glance` asked. */
  z.strictObject({ t: z.literal('glanced'), id: Id, glance: Glance }),
  /** What each machine is labelled with, as a `machines` asked. */
  z.strictObject({ t: z.literal('machined'), id: Id, machines: MachinesNow }),
  /** The server's people for one of a place's shares, and what a pick came to, as a `pick` asked. */
  z.strictObject({ t: z.literal('people'), id: Id, people: PlacePeople }),
  /** The tools the server lends, as a `tools` asked. */
  z.strictObject({ t: z.literal('tooled'), id: Id, tools: LentTools }),
  /** What a lent tool's call came to, as a `use` asked. */
  z.strictObject({ t: z.literal('used'), id: Id, used: LentUsed }),
  /** What the project's checkout and notes a `peek` named hold now. */
  z.strictObject({ t: z.literal('peeked'), id: Id, peek: PeekNow }),
  /** A `push` was kept: what it came to, in Tade's words — never the token. */
  z.strictObject({ t: z.literal('pushed'), id: Id, outcome: Outcome }),
  /**
   * A notification for the device to post itself (`notices.ts`): the machine's
   * own decision on its beat, with every limit a push has. Only to a device
   * whose hello said `notices`, at a machine whose welcome says it.
   */
  z.strictObject({ t: z.literal('notice'), notice: PostedNotice }),
  /**
   * The notification this device posted last said only replies in `threads`, and they were read on
   * another device: take it away. Only to a device whose hello said `notices` and `catchUp`.
   */
  z.strictObject({
    t: z.literal('clear'),
    threads: z.array(z.string().min(1).max(232)).max(200),
  }),
  /**
   * What a glance would say has moved since the last one this device was sent or nudged about:
   * glance again. Carries nothing of what moved. Only to a device whose hello said `changed`, at a
   * machine whose welcome says it, at most once a second (`CHANGED_MS`).
   */
  z.strictObject({ t: z.literal('changed') }),
  z.strictObject({
    t: z.literal('acted'),
    id: Id,
    outcome: Outcome.nullable(),
    again: z.boolean(),
    refused: z.string().nullable(),
    /** The link a `share` made, this once: only its digest is kept. On no other verb's answer. */
    made: MadeShare.optional(),
    /** The linked server's people, on a `share`'s `people` press alone. */
    there: SharePeopleSaid.optional(),
  }),
  /** What came of a `tell`: what that place's Tade answered, or why it was not handed over. */
  z.strictObject({
    t: z.literal('told'),
    id: Id,
    outcome: Outcome.nullable(),
    again: z.boolean(),
    refused: z.string().nullable(),
  }),
  /** What a `view` came to: that place's own answer about the agent, or why there is none. */
  z.strictObject({
    t: z.literal('viewed'),
    id: Id,
    agent: PlaceView.nullable(),
    refused: z.string().max(300).nullable(),
  }),
  /** What a `read` came to: that place's own route's JSON, or why there is none. */
  z.strictObject({
    t: z.literal('readed'),
    id: Id,
    body: z.string().max(READ_MOST).nullable(),
    refused: z.string().max(300).nullable(),
  }),
  /**
   * One look at a terminal a `follow` of the same id asked for (`shells.ts`'s `ShellLook`): its
   * rows cleaned at the machine. A look too long for a frame comes as several of one `rev`, all
   * but the last with `more`.
   */
  z.strictObject({ t: z.literal('shell'), id: Id, look: ShellLook, more: z.boolean() }),
  /** A `follow` of the same id has no more: closed, unreadable, or its take let go. */
  z.strictObject({
    t: z.literal('over'),
    id: Id,
    why: z.enum(SHELL_WHY),
    said: z.string().max(300),
  }),
  /** A terminal is open on `channel`; its bytes follow as binary frames. */
  z.strictObject({
    t: z.literal('opened'),
    id: Id,
    channel: z.int().min(1).max(255),
    lane: Lane,
    mode: z.enum(['watch', 'take']),
  }),
  z.strictObject({
    t: z.literal('closed'),
    channel: z.int().min(1).max(255),
    why: z.string().max(300),
    code: Code.optional(),
  }),
  /** The socket is ending, and why. */
  z.strictObject({ t: z.literal('bye'), why: z.enum(BYES) }),
  // --- to a node (`node.ts`): only to a device that said `node` and was welcomed as one ---
  /** Do one of the node's verbs; answered by an `answer` of the same id. */
  z.strictObject({ t: z.literal('ask'), id: Id, verb: z.enum(NODE_VERBS), body: z.unknown() }),
  /**
   * Open a lane's terminal at the node on this channel: its bytes come back as
   * binary frames on it, and — for `take` — the keys typed go to it the same way.
   */
  z.strictObject({
    t: z.literal('attach'),
    channel: z.int().min(1).max(255),
    lane: Lane,
    mode: z.enum(['watch', 'take']),
  }),
  z.strictObject({ t: z.literal('detach'), channel: z.int().min(1).max(255) }),
  /**
   * Reach a port on the loopback inside one of the node's boxes on this
   * channel: a byte stream each way, as a TCP connection to it is (a preview,
   * design §14.3 #9). Answered as `attach` is — `attached`, then `detached`
   * when the far end closes — and let go of by `detach`.
   */
  z.strictObject({
    t: z.literal('reach'),
    channel: z.int().min(1).max(255),
    box: BoxId,
    port: z.int().min(1).max(65_535),
  }),
  /**
   * Send nothing more on this channel until `resume`: whoever the server
   * carries it to reads slower than the node sends — a preview's download to
   * a slow browser — and what the server is sent meanwhile it holds in memory.
   * A node that does not know it ignores it and sends as before.
   */
  z.strictObject({ t: z.literal('pause'), channel: z.int().min(1).max(255) }),
  /** Send on this channel again, after `pause`. */
  z.strictObject({ t: z.literal('resume'), channel: z.int().min(1).max(255) }),
  /** What the server did with a node's `give` of the same id. */
  z.strictObject({ t: z.literal('taken'), id: Id, taken: FeedTaken }),
  /** What the server's Tade answered a node's `call` of the same id with. */
  z.strictObject({ t: z.literal('called'), id: Id, called: Called }),
  z.strictObject({
    t: z.literal('resize'),
    channel: z.int().min(1).max(255),
    cols: z.int().min(1).max(1000),
    rows: z.int().min(1).max(1000),
  }),
  // --- to a local Tade welcomed with `hub` (`place.ts`) ---
  /**
   * One of the away view's verbs, relayed down from a device of this user's
   * that pressed it at the server: `body` is that verb's own body as the
   * device sent it, less `place`, and `by` the server's id for that device.
   * `owner` attests to the server's own session and role checks, never to a
   * claim in the body. The local Tade runs it by its own table, `was` check and receipts, and
   * answers `acted` of the same id.
   */
  z.strictObject({
    t: z.literal('act'),
    id: Id,
    verb: z.string().min(1).max(32),
    body: z.unknown(),
    by: z.string().min(1).max(64),
    owner: z.literal(true).optional(),
  }),
  /**
   * The person's own words for this local Tade's orchestrator, relayed down
   * from a device of theirs that said them on the server's desk; `by` is the
   * server's id for that device. Only to a place whose hello said `tells`. It
   * hands them over as its own away view hands a paired phone's, once per
   * `key`, and answers `told` of the same id.
   */
  z.strictObject({
    t: z.literal('tell'),
    id: Id,
    text: z.string().min(1).max(TELL_MOST),
    key: Key,
    by: z.string().min(1).max(64),
  }),
  /**
   * A look at one of this local Tade's agents, relayed down for a device of
   * the person's that asked on the server's desk; `by` is the server's id for
   * that device. Only to a place whose hello said `views`. It answers `viewed`
   * of the same id with its own away view's answer about that agent.
   */
  z.strictObject({
    t: z.literal('view'),
    id: Id,
    task: z.string().min(1).max(300),
    seen: z.string().min(1).max(200).nullable(),
    by: z.string().min(1).max(64),
  }),
  /**
   * One read of this local Tade's own halves, by name, relayed down for a
   * device of the person's; `by` is the server's id for that device. Only to
   * a place whose hello said `reads`. It answers `readed` of the same id with
   * the JSON its own route answers a paired phone.
   */
  z.strictObject({
    t: z.literal('read'),
    id: Id,
    ask: ReadAsk,
    by: z.string().min(1).max(64),
  }),
  /**
   * One read of one of this local Tade's shares, relayed down for a reader at
   * the server; `by` is `link` for whoever holds the link, or the person on
   * the server it was shared with. Only to a place whose hello said `shares`.
   * It answers `shared` of the same id with what its own reader's door
   * answers for that share alone.
   */
  z.strictObject({
    t: z.literal('share'),
    id: Id,
    ask: ShareAsk,
    by: z.string().min(1).max(64),
  }),
])
export type ServerFrame = z.infer<typeof ServerFrame>

// --- the requests before a session, over HTTPS ---

/**
 * What kind of device asks to be linked. A browser signs in with a passkey instead.
 *
 * `desktop` is a native app on a computer — the Mac app — linked to a machine
 * other than its own (THREADS.md §9 Q12): told and pushed as a phone is, and
 * never a Tade, so never a place, a node or lent a server's tools. At its own
 * machine's loopback it links as `local`, which there is this machine's own.
 */
export const DEVICE_KINDS = ['local', 'phone', 'browser', 'node', 'desktop'] as const
export type DeviceKind = (typeof DEVICE_KINDS)[number]

/** `POST /v1/devices/link`: `tade server link <url>`. */
export const LinkAsk = z.strictObject({
  /** The device's public key: SPKI DER, base64url. Ed25519 or P-256. */
  key: z.string().min(40).max(200),
  label: z.string().min(1).max(64),
  kind: z.enum(DEVICE_KINDS),
})
export type LinkAsk = z.infer<typeof LinkAsk>

/**
 * `POST /v1/devices/join`: `tade node --join <url> --token tj_…` (design
 * §11). A node presents a one-time token its server minted (`tade server
 * node-token`) in place of a code a person approves, so a node can be set up
 * by a script — the token is the approval, given once.
 */
export const JoinAsk = z.strictObject({
  token: z.string().regex(/^tj_[A-Za-z0-9_-]{20,64}$/),
  key: z.string().min(40).max(200),
  label: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
})
export type JoinAsk = z.infer<typeof JoinAsk>

export const LinkGiven = z.strictObject({
  /** The secret only the device polls with, never shown. */
  device_code: z.string().min(16).max(64),
  /** The short code the person compares and approves. */
  user_code: z.string().regex(/^[B-Z]{4}-[B-Z]{4}$/),
  /** Where the person approves it. */
  approve: z.string(),
  fingerprint: z.string(),
  interval: z.int().positive(),
  expires_in: z.int().positive(),
})
export type LinkGiven = z.infer<typeof LinkGiven>

/**
 * `POST /v1/devices/link/poll`'s answer once approved, and `/v1/devices/join`'s.
 * `label` only where the server called the device something other than it
 * asked: a node whose name another linked node has already (`node-2`).
 */
export const Linked = z.strictObject({
  device: z.string(),
  user: UserId,
  label: z.string().min(1).max(64).optional(),
})
export type Linked = z.infer<typeof Linked>

/** `POST /v1/sessions`: the device's signature over `sessionProof`. */
export const SessionAsk = z.strictObject({
  device: z.string().min(1).max(32),
  nonce: z.string().min(16).max(128),
  signature: z.string().min(16).max(256),
})
export const Session = z.strictObject({ token: z.string().min(32).max(128), until: z.string() })
export type Session = z.infer<typeof Session>

/** `POST /v1/act`'s body: one of the away view's verbs, as a socket's `act` carries it. */
export const ActOnce = z.strictObject({
  verb: z.string().min(1).max(32),
  body: z.unknown(),
})
export type ActOnce = z.infer<typeof ActOnce>

/** What `POST /v1/act` answers: `acted`, without an id. */
export const ActedOnce = z.strictObject({
  outcome: z.strictObject({ did: z.boolean(), rev: z.string(), said: z.string() }).nullable(),
  again: z.boolean(),
  refused: z.string().min(1).max(300).nullable(),
  made: MadeShare.optional(),
  there: SharePeopleSaid.optional(),
})
export type ActedOnce = z.infer<typeof ActedOnce>
