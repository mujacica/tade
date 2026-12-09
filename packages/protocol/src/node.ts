import { z } from 'zod'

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
// it, stop it — never a runtime's word.

export const NODE_VERBS = ['start', 'stop', 'launch', 'boxes'] as const
export type NodeVerb = (typeof NODE_VERBS)[number]

/** How long a server waits for a node to answer, unless the verb says longer. */
export const NODE_ASK_MS = 60_000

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
} as const satisfies Record<NodeVerb, z.ZodType>

/** Each verb's answer, read by the server before it believes one. */
export const NODE_ANSWERS = {
  start: z.strictObject({ box: BoxId, provider: z.string(), boundary: z.string() }),
  stop: z.strictObject({ box: BoxId }),
  launch: z.strictObject({ lane: LaneName }),
  boxes: z.strictObject({ boxes: z.array(BoxHeld) }),
} as const satisfies Record<NodeVerb, z.ZodType>

export type NodeAnswer<V extends NodeVerb> = z.infer<(typeof NODE_ANSWERS)[V]>
export type NodeBody<V extends NodeVerb> = z.infer<(typeof NODE_BODIES)[V]>
