import { z } from 'zod'
import { Glance } from './glance.ts'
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
import { PeekAsk, PeekNow } from './peek.ts'
import { ProjectName, ProjectStanding } from './standing.ts'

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
 * Which conversation: a user's orchestrator, or a task's agent. A task's
 * thread is a conversation too, read as `thread/<task>`.
 */
export const ConversationId = z
  .string()
  .max(240)
  .regex(new RegExp(`^(orchestrator:u_[a-z0-9]{1,32}|agent:${TASK}|thread:${TASK})$`))
export type ConversationId = z.infer<typeof ConversationId>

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
      `^(conversations|tasks|usage|nodes|task/${TASK}|conversation/(orchestrator:u_[a-z0-9]{1,32}|agent:${TASK})|thread/${TASK})$`,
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
  /** It says what waits on the person and how each project's queue stands (`glance`). */
  'glances',
  /** It moves a session's end on an open socket (`renew`), rather than ending the socket with it. */
  'renew',
  /** It says what a project's checkout and notes hold for the agent in front: CHANGES, FILES, GIT, NOTES (`peek`). */
  'peeks',
  /**
   * It takes a node's `pause` and `resume` on a channel the node carries, and
   * holds back what it writes there meanwhile — so a node sends them only to
   * a server that says so, since one that does not know them ends the socket.
   */
  'holds',
] as const
export type Capability = (typeof CAPABILITIES)[number]
const Caps = z.partialRecord(z.enum(CAPABILITIES), z.boolean())
const Why = z.partialRecord(z.enum(CAPABILITIES), z.string().min(1).max(300))

/** An idempotency key, as the client mints one (the away view's `KEY`). */
export const Key = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)

/** A frame's id, the client's own, echoed on whatever answers it. */
const Id = z.string().min(1).max(32)

/** A lane, as the server names one: `<task>/agent` and the like. */
const Lane = z.string().min(1).max(240)

/** A passkey ceremony the server set for one act: random, short-lived, and good once. */
export const Ceremony = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)

/**
 * The person's passkey used for one act (design §8.4: the away view's `proof`,
 * carried): the ceremony the server set for exactly that act — this device,
 * this verb on this target with these words, what its screen showed and its
 * key (`@tade/web`'s `provedFor`) — and the authenticator's answer to it.
 *
 * **A device that holds no passkey sends no answer.** Local Tade and a node
 * have a device key, never a passkey: they ask for the challenge, open the page
 * it names (`challenge.at`) for the person, and send the act with the ceremony
 * alone. The server holds that act until the person presses their passkey on
 * that page, or the challenge runs out — so local Tade's keys stay the
 * server's verbs, and the passkey is still pressed by a person for that very act.
 */
export const Proof = z.strictObject({ ceremony: Ceremony, assertion: z.unknown().optional() })
export type Proof = z.infer<typeof Proof>

/** A passkey ceremony the server set for one act: what a `challenge` frame carries but its id. */
export interface Challenge {
  ceremony: string
  /** WebAuthn's request options, for a browser to hand its authenticator. */
  options: Record<string, unknown>
  /** The page where the person presses their passkey for it, for a device that holds none. */
  at: string
  /** When it runs out, as an ISO date. */
  until: string
}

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
  /** Read a stream: after a cursor, or from its start (`null`). */
  z.strictObject({ t: z.literal('sub'), id: Id, stream: StreamName, from: Cursor.nullable() }),
  z.strictObject({ t: z.literal('unsub'), id: Id }),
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
   * What a project's checkout and notes hold for the agent in front of you
   * there, or the project's own checkout with none (`peek.ts`): answered by
   * `peeked`, or `refused` in words. Only to a server whose welcome says `peeks`.
   */
  z.strictObject({ t: z.literal('peek'), id: Id, ask: PeekAsk }),
  /**
   * One of the away view's verbs (`@tade/web`'s `verbs.ts`); `body` is that
   * verb's own strict body, with its target, `was` and `key` inside.
   */
  z.strictObject({
    t: z.literal('act'),
    id: Id,
    verb: z.string().min(1).max(32),
    body: z.unknown(),
    /** The person's passkey for exactly this act, where its verb asks for one (`prove`). */
    proof: Proof.optional(),
  }),
  /**
   * Set a passkey ceremony for exactly this act, which its verb asks for on the
   * very press: answered by `challenge`, or `refused`. `body` is the act's body
   * as it will be sent, so the challenge is good for that act and no other.
   */
  z.strictObject({
    t: z.literal('prove'),
    id: Id,
    verb: z.string().min(1).max(32),
    body: z.unknown(),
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
   * What the node is and how full it is (`NodeReport`), every 10 s and on
   * every link: what its server places boxes by, and what says it is alive.
   * Nothing answers it.
   */
  z.strictObject({ t: z.literal('report'), report: NodeReport }),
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

/** Why a socket ends. */
export const BYES = ['revoked', 'expired', 'no_session', 'malformed', 'version', 'closing'] as const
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
  /** The backlog is over; what follows is live. `at` resumes from here. */
  z.strictObject({ t: z.literal('caught'), sub: Id, at: Cursor }),
  /** The cursor was of another epoch: forget what the stream held; it starts again from its start. */
  z.strictObject({ t: z.literal('resync'), sub: Id, epoch: z.string() }),
  /** A `sub`, `say`, `interrupt`, `look`, `glance`, `peek`, `open`, `prove`, `give` or `call` that was not done, and why, in words. */
  z.strictObject({ t: z.literal('refused'), id: Id, why: z.string().min(1).max(300) }),
  /** A say was taken: the journal's line for it, or the first answer again. */
  z.strictObject({ t: z.literal('said'), id: Id, at: Cursor, again: z.boolean() }),
  /** The turn an `interrupt` named was stopped: its end follows on the conversation's stream. */
  z.strictObject({ t: z.literal('interrupted'), id: Id }),
  /** Where the project a `look` named stands now. */
  z.strictObject({ t: z.literal('looked'), id: Id, standing: ProjectStanding }),
  /** What waits on the person and how each project's queue stands, as a `glance` asked. */
  z.strictObject({ t: z.literal('glanced'), id: Id, glance: Glance }),
  /** What the project's checkout and notes a `peek` named hold now. */
  z.strictObject({ t: z.literal('peeked'), id: Id, peek: PeekNow }),
  z.strictObject({
    t: z.literal('acted'),
    id: Id,
    outcome: Outcome.nullable(),
    again: z.boolean(),
    refused: z.string().nullable(),
  }),
  /**
   * The passkey ceremony a `prove` asked for: the options a browser hands its
   * authenticator (WebAuthn's request options, the challenge in them set for
   * exactly that act), the page where the person can press it for a device that
   * holds no passkey, and when it runs out.
   */
  z.strictObject({
    t: z.literal('challenge'),
    id: Id,
    ceremony: Ceremony,
    options: z.record(z.string(), z.unknown()),
    at: z.string().min(1).max(500),
    until: z.string(),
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
])
export type ServerFrame = z.infer<typeof ServerFrame>

// --- the requests before a session, over HTTPS ---

/** What kind of device asks to be linked. A browser signs in with a passkey instead. */
export const DEVICE_KINDS = ['local', 'phone', 'browser', 'node'] as const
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

/** `POST /v1/devices/link/poll`'s answer once approved. */
export const Linked = z.strictObject({ device: z.string(), user: UserId })
export type Linked = z.infer<typeof Linked>

/** `POST /v1/sessions`: the device's signature over `sessionProof`. */
export const SessionAsk = z.strictObject({
  device: z.string().min(1).max(32),
  nonce: z.string().min(16).max(128),
  signature: z.string().min(16).max(256),
})
export const Session = z.strictObject({ token: z.string().min(32).max(128), until: z.string() })
export type Session = z.infer<typeof Session>
