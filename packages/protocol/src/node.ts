import { z } from 'zod'
import { NODE_OPEN_MS } from './client.ts'

// What a server asks of its nodes over `tade/1` (design §6.1, §6.2): the
// bodies of the `ask` frame a server sends a node and of the `answer` it gets
// back, as strict schemas both ends import. A node is a device of the server
// (`DeviceKind` `node`) that dialled out to it and said `node` in its hello;
// the server only ever asks one that did.
//
// **Nothing here carries a key.** A box's route names how its model calls
// leave, and the node attaches the credential outside the box (`@tade/egress`);
// a subscription's token is the node's own to read for its owner, never sent.
//
// R2: the verbs are what a server wants done — start a box, launch a harness in
// it, stop it, answer what its agent's gate is holding — never a runtime's word.

export const NODE_VERBS = ['start', 'stop', 'launch', 'boxes', 'decide'] as const
export type NodeVerb = (typeof NODE_VERBS)[number]

/** How long a server waits for a node to answer, unless the verb says longer. */
export const NODE_ASK_MS = 60_000

/**
 * How long a server waits for a node's `attached`: the node's own deadline
 * (`NODE_OPEN_MS`), and room to say it, so a slow node is heard in its words.
 */
export const ATTACH_MS = NODE_OPEN_MS + 5_000

/** A box, as a provider may call one. */
export const BoxId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)

/** A task's id: `<project>/<name>`. */
const Task = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/)

/** A lane, as the server names one: `<task>/agent`. */
export const LaneName = z.string().min(1).max(240)

/** How a box's model calls leave it: a key route through the node's proxy, or its owner's subscription. */
export const ROUTE_KINDS = ['anthropic', 'openrouter', 'openai', 'subscription'] as const
export type RouteKind = (typeof ROUTE_KINDS)[number]

export const BoxStart = z.strictObject({
  box: BoxId,
  task: Task,
  /** Whose the task is: the budget's person, and on a subscription whose token. Null for the owner. */
  person: z
    .string()
    .regex(/^u_[a-z0-9]{1,32}$/)
    .nullable(),
  /** The harness it will run, as its usage is filed: `claude-code`, `pi`. */
  harness: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  route: z.enum(ROUTE_KINDS),
  /** Forges it pushes to, as `https://<host>/` → the proxy's git route. */
  git: z.record(z.string().regex(/^https:\/\/[^/\s]{1,200}\/$/), z.string().max(40)).optional(),
  limits: z
    .strictObject({
      cpus: z.number().positive().max(256).optional(),
      memoryBytes: z.int().positive().optional(),
      pids: z.int().positive().optional(),
    })
    .optional(),
  /**
   * Whether its agent's tool calls are held for a person (`policy`) or only
   * written down (`bypass`, unless said). Its gate runs on the node beside the
   * box, and what it holds is answered with `decide`.
   */
  approvals: z.enum(['bypass', 'policy']).optional(),
})
export type BoxStart = z.infer<typeof BoxStart>

export const BoxStop = z.strictObject({ box: BoxId })
export type BoxStop = z.infer<typeof BoxStop>

/** A harness launched on a terminal of its own in a box: the agent's lane. */
export const Launch = z.strictObject({
  box: BoxId,
  lane: LaneName,
  /** The opening instruction, said once; none to come back to a conversation. */
  prompt: z.string().max(100_000).optional(),
  /** The model, as the harness resolves it. Its default unless said. */
  model: z.string().min(1).max(200).optional(),
  cols: z.int().min(1).max(1000),
  rows: z.int().min(1).max(1000),
})
export type Launch = z.infer<typeof Launch>

export const Boxes = z.strictObject({})

/**
 * A tool call a lane's agent is held at, answered: the request as its
 * `permission_request` line in the node's journal named it, and what a person
 * decided, with the words that decided it.
 */
export const Decide = z.strictObject({
  lane: LaneName,
  request: z.string().min(1).max(200),
  allow: z.boolean(),
  /** Shown to the agent when it is refused, so it can choose another way. */
  reason: z.string().max(2_000).optional(),
  /** What the person said, kept verbatim in the ledger. */
  said: z.string().max(2_000).optional(),
})
export type Decide = z.infer<typeof Decide>

/** One box a node holds, as it answers `boxes`. */
export const BoxHeld = z.strictObject({
  box: BoxId,
  task: z.string(),
  state: z.enum(['running', 'paused', 'stopped']),
  /** Its lanes, and whether each still runs. */
  lanes: z.array(z.strictObject({ lane: LaneName, alive: z.boolean() })),
})
export type BoxHeld = z.infer<typeof BoxHeld>

/** Each verb's body, read by the node before it does anything. */
export const NODE_BODIES = {
  start: BoxStart,
  stop: BoxStop,
  launch: Launch,
  boxes: Boxes,
  decide: Decide,
} as const satisfies Record<NodeVerb, z.ZodType>

/** Each verb's answer, read by the server before it believes one. */
export const NODE_ANSWERS = {
  start: z.strictObject({ box: BoxId, provider: z.string(), boundary: z.string() }),
  stop: z.strictObject({ box: BoxId }),
  launch: z.strictObject({ lane: LaneName }),
  boxes: z.strictObject({ boxes: z.array(BoxHeld) }),
  decide: z.strictObject({ lane: LaneName, request: z.string() }),
} as const satisfies Record<NodeVerb, z.ZodType>

export type NodeAnswer<V extends NodeVerb> = z.infer<(typeof NODE_ANSWERS)[V]>
export type NodeBody<V extends NodeVerb> = z.infer<(typeof NODE_BODIES)[V]>

// --- a node's journal, given to the server (design §6.3: nodes are feeds) ---
//
// The other way round from `ask`: a node writes a journal of its own — its
// proxy's `usage` and refusals, which budgets and spend are folds over — and
// gives it to the server a batch at a time (`give`), which the server holds as
// a feed (`@tade/journal`'s `HeldFeeds.take`, which reads a batch again before
// it keeps a line). **A node gives only its own journal**: a batch names the
// node, and the server takes one only from a device linked as a node under
// that name. These schemas are `Given` and what `take` answers, said again
// here because this package imports nothing of the journal's; the server's
// conformance case holds the two to one batch.

const CHAIN = /^[0-9a-f]{64}$/

/** Where a copy of a node's journal ends: a line's number, and the chain after it. */
export const FeedCursor = z.strictObject({ seq: z.int().nonnegative(), h: z.string().regex(CHAIN) })
export type FeedCursor = z.infer<typeof FeedCursor>

/** A node's name, as it was linked: what a batch of its journal is filed under. */
export const NodeName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)

/** One batch of a node's journal: its lines after a cursor, exactly as written, and the chain on both sides. */
export const FeedBatch = z.strictObject({
  node: NodeName,
  /** Which life of the node's journal: a restored node begins a new one. */
  epoch: z.strictObject({ id: z.string().regex(/^[0-9a-f]{16}$/), at: z.string().max(40) }),
  after: z.int().nonnegative(),
  h: z.string().regex(CHAIN),
  lines: z.array(z.string()).max(10_000),
  to: FeedCursor,
})
export type FeedBatch = z.infer<typeof FeedBatch>

/**
 * What the server did with a batch: took it, and holds the node's journal up
 * to `held`; or refused it, with where to give from again (`want`), or null
 * where nothing the node gives from anywhere will be taken until it is looked at.
 */
export const FeedTaken = z.union([
  z.strictObject({ took: z.int().nonnegative(), held: FeedCursor }),
  z.strictObject({ refused: z.string().min(1).max(300), want: FeedCursor.nullable() }),
])
export type FeedTaken = z.infer<typeof FeedTaken>
