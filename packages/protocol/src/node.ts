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
// it, stop it, answer what its agent's gate is holding, say something to its
// agent, answer what it has up in its lane — never a runtime's word.
//
// **Coming back to a box's conversation is `launch` with no opening**: the
// harness's own adapter launches it on the conversation its box keeps (Claude
// Code's `--resume`, pi's session), so there is one verb for a harness put on
// a lane, and the opening is what says whether it is told anything.

/**
 * What a node answered when it would not do what it was asked: its own words,
 * as it said them. A refusal, not the server's trouble — the node reports its
 * own — so it is said where the asking goes on, and never reported again.
 */
export class NodeRefused extends Error {
  override readonly name = 'NodeRefused'
}

export const NODE_VERBS = [
  'start',
  'stop',
  'launch',
  'boxes',
  'decide',
  'steer',
  'hurry',
  'pause',
  'answer',
  'sign-in',
  'sign-in-code',
  'sign-in-state',
  'run',
  'run-stop',
  'lend',
  'allow',
  'budget',
  'calls',
  'prepare',
  'environments',
  'forget-environment',
  'carry',
  'has',
  'drain',
  'ledger',
  'limits',
  'bundle',
  'seed',
  'mirror',
  'take',
  'work',
] as const
export type NodeVerb = (typeof NODE_VERBS)[number]

/** How long a server waits for a node to answer, unless the verb says longer. */
export const NODE_ASK_MS = 60_000

/**
 * How long a server waits for a node's `attached`: the node's own deadline
 * (`NODE_OPEN_MS`), and room to say it, so a slow node is heard in its words.
 */
export const ATTACH_MS = NODE_OPEN_MS + 5_000

/** A content hash: what a piece carried to a node is stored and asked for by. */
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

/** A box, as a provider may call one. */
export const BoxId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)

/** A task's id: `<project>/<name>`. */
const Task = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/)

/** A lane, as the server names one: `<task>/agent`. */
export const LaneName = z.string().min(1).max(240)

/** How a box's model calls leave it: a key route through the node's proxy, or its owner's subscription. */
export const ROUTE_KINDS = ['anthropic', 'openrouter', 'openai', 'subscription'] as const
export type RouteKind = (typeof ROUTE_KINDS)[number]

/**
 * A trace as it crosses from the server to a node: the values of Sentry's
 * `sentry-trace` and `baggage` headers, of exactly the shape they have
 * (`@tade/telemetry`'s `carriedOf`, which the node still reads it through).
 * A declared optional field of the frames that do a box's work — `start` and
 * `launch` — so a node goes on with the server's trace rather than beginning
 * its own; a server that times nothing sends none (design §6.2 says how an
 * optional field is added to `tade/1`).
 */
export const BoxTrace = z.strictObject({
  trace: z.string().regex(/^[0-9a-f]{32}-[0-9a-f]{16}(-[01])?$/),
  baggage: z.string().min(1).max(8_192).optional(),
})
export type BoxTrace = z.infer<typeof BoxTrace>

/** A tunnel a box may open beside its route's own: a host name in lower case and a port, nothing a proxy could read as more. */
const Tunnel = z
  .string()
  .regex(
    /^(?=[^:]{1,253}:)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?:\d{1,5}$/,
  )

/**
 * The branch a box works on and may push: `tade/<name>`, or a plain name where
 * nothing in the repository may say Tade made it. Never the branch everybody's
 * work lands on, whatever a server sends.
 */
const BoxBranch = z
  .string()
  .regex(/^(?!(?:main|master|trunk|head)$)(?:tade\/)?[a-z0-9][a-z0-9._-]{0,99}$/)

/**
 * A task's repository, checked out by the node on its branch, outside the box, into a
 * folder of the box's own that it sees at the same path (`@tade/node`'s `checkout.ts`).
 */
export const BoxRepo = z.strictObject({
  /** Where it is cloned from: a path on the node's machine, or an `https://` address. */
  from: z
    .string()
    .min(2)
    .max(4_096)
    .regex(/^(\/|https:\/\/)/),
  /** The branch it works on: the task's own, made at `base` where the repository has none. */
  branch: BoxBranch,
  /** The commit the task's work stands on, where its branch is made. */
  base: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  /**
   * Who its commits are by: the person's own name and address, as their
   * repository says — or, on a server whose GitHub App pushes, the App's
   * own account (design §8.3).
   */
  author: z
    .strictObject({ name: z.string().min(1).max(200), email: z.string().min(1).max(200) })
    .optional(),
  /**
   * What every commit made in it carries at its end, as git writes a
   * trailer — `Co-authored-by: <the requester>`, `Tade-Task: <task>` —
   * added by a `commit-msg` hook the node writes into the checkout, and
   * never twice. One line each, a token and a value; nothing a shell or
   * git could read as more than that.
   */
  trailers: z
    .array(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,40}: [^\n\r\0]{1,300}$/))
    .max(8)
    .optional(),
})
export type BoxRepo = z.infer<typeof BoxRepo>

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
  /**
   * Tunnels its proxy lets it open beside its route's own, as `host:port`:
   * the server's `boxes.allow`, which a person writes. Sent only where the
   * list has something in it, so a node older than this field is asked
   * nothing it would refuse; a host name in lower case and a port, nothing a
   * proxy could read as more.
   */
  allow: z.array(Tunnel).max(64).optional(),
  /**
   * The task's repository, checked out for its agent on its branch: cloned by
   * the node, outside the box, into a folder of the box's own that it sees at
   * the same path — the agent's working folder: from the node's warm mirror of
   * it, and from its environment's checkout where `environment` names one.
   */
  repo: BoxRepo.optional(),
  /**
   * The project's environment to make the box from (`prepare`): its snapshot,
   * and its checkout with the dependencies installed, moved onto the task's
   * branch. One the node does not hold, or cannot use, is a box made plain,
   * and its answer says so (`from`).
   */
  environment: Sha256.optional(),
  /** The server's trace this start is part of, which the node's making of the box goes on with. */
  trace: BoxTrace.optional(),
  /**
   * What the task's agent may spend in its whole life, in dollars (design
   * §12.4): its own budget, or its kind's — a change $10, research $1.50. The
   * node's proxy refuses the box's model calls past it; the node's own task
   * limit where it is not said.
   */
  budgetUsd: z.number().positive().max(1_000).optional(),
  /**
   * The minutes the task's agent may work before its proxy refuses its calls
   * (design §12.6, `GIVE_UP`): its kind's — 90 for research, 240 for a change.
   */
  capMinutes: z
    .int()
    .positive()
    .max(24 * 60)
    .optional(),
  /**
   * The model calls its agent may make in its whole life, where a person raised it past the
   * give-up cap (`TaskFile.calls`). Sent only where raised, so a node older than the field is
   * asked nothing it would refuse.
   */
  calls: z.int().positive().max(100_000).optional(),
})
export type BoxStart = z.infer<typeof BoxStart>

export const BoxStop = z.strictObject({ box: BoxId })
export type BoxStop = z.infer<typeof BoxStop>

/**
 * A box a node holds handed its server's `boxes.allow` as it reads now — the
 * whole list, empty where nothing is allowed. Asked where the server comes back
 * to a box it does not start again (its agent working still, or its harness
 * launched again in it): a start hands it the list itself, and a box that kept
 * the list it was first started with never saw a host added, or one taken off.
 * A node older than this verb refuses it, and its boxes keep what they have.
 */
export const BoxAllow = z.strictObject({ box: BoxId, allow: z.array(Tunnel).max(64) })
export type BoxAllow = z.infer<typeof BoxAllow>

/**
 * A box a node holds handed what its task's agent may now spend in its whole
 * life, in dollars (design §12.4's "+$10"): `BoxStart.budgetUsd` changed while
 * it runs, so a spent budget is raised without the box started again. A node
 * older than this verb refuses it, and its box keeps what it was started with.
 */
export const BoxBudget = z.strictObject({
  box: BoxId,
  budgetUsd: z.number().positive().max(1_000),
})
export type BoxBudget = z.infer<typeof BoxBudget>

/**
 * How many model calls a box's task may make in its whole life (design §12.6's give-up cap,
 * `GIVE_UP.calls`), changed while it runs: a person let a task that reached the cap go on, without
 * its box started again. A node older than this verb refuses it, and its box keeps the cap.
 */
export const BoxCalls = z.strictObject({ box: BoxId, calls: z.int().positive().max(100_000) })
export type BoxCalls = z.infer<typeof BoxCalls>

/** A harness launched on a terminal of its own in a box: the agent's lane. */
export const Launch = z.strictObject({
  box: BoxId,
  lane: LaneName,
  /** The opening instruction, said once; none to come back to a conversation. */
  prompt: z.string().max(100_000).optional(),
  /** The model, as the harness resolves it. Its default unless said. */
  model: z.string().min(1).max(200).optional(),
  /**
   * The route's fallback model, spelled as `model` is, to move to when the
   * first refuses on content policy — only where the harness declares it
   * does (`capabilities.refusalFallback`), so a node older than the field is
   * asked nothing it would refuse.
   */
  fallback: z.string().min(1).max(200).optional(),
  /**
   * What Tade tells every agent and the tools it lends it (`BoxExtras`),
   * packed (`packed.ts`): Tade's agent prompt with the extensions' words, and
   * the tool list its harness registers, which a frame would not hold whole.
   */
  extras: z.string().max(56_000).optional(),
  cols: z.int().min(1).max(1000),
  rows: z.int().min(1).max(1000),
  /**
   * The server's trace this launch is part of — a start's or a reopen's —
   * which the node's launch goes on with, and its box's calls out after it.
   */
  trace: BoxTrace.optional(),
})
export type Launch = z.infer<typeof Launch>

/** A path inside a carried piece: relative, and never out of it. */
const InsidePath = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (path) =>
      !path.includes('\0') &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'a path inside what is carried is relative and stays inside it',
  )

/**
 * One file or folder of the host's carried into a box (`BoxExtras.skills`,
 * `extensions`): its name, which is what its harness reads it by, and its
 * files, each as text or, where it is not text, as base64. The node writes it
 * into a folder its box sees read-only.
 */
export const Carried = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/),
  /** A single file called `name`, or a folder of that name holding `files`. */
  kind: z.enum(['file', 'folder']),
  files: z
    .array(
      z.strictObject({
        path: InsidePath,
        text: z.string().optional(),
        base64: z.string().optional(),
      }),
    )
    .max(500),
})
export type Carried = z.infer<typeof Carried>

/**
 * What a boxed agent is told and lent, unpacked: appended to its harness's own
 * instructions, and the tools Tade runs for it — on the server, where the
 * extensions and their keys are, never in the box (`call`).
 */
export const BoxExtras = z.strictObject({
  instructions: z.string().max(400_000).optional(),
  /** The list its harness registers: `[{ name, description, parameters }]`, as JSON. */
  tools: z.string().max(1_000_000).optional(),
  /** Skills, in its harness's own format, as the extensions ship them (`WorkerExtras.skills`). */
  skills: z.array(Carried).max(50).optional(),
  /** Native extension modules for its harness (`WorkerExtras.extensions`). */
  extensions: z.array(Carried).max(50).optional(),
  /**
   * MCP servers it may call, each a config in the standard's own format
   * (`WorkerExtras.mcp`), with every server's `env` and `headers` taken out:
   * that is where a key would be, and no key is ever in a box.
   */
  mcp: z.array(z.string().max(100_000)).max(20).optional(),
  /**
   * `WorkerExtras.plain`. Sent only when true, so any other launch still reaches
   * an older node, which refuses this one rather than naming Tade in silence.
   */
  plain: z.literal(true).optional(),
  /**
   * Skills and extensions too big to ride in a launch, put on the node first
   * by their hash (`carry`): each a `Carried` written as JSON, which the node
   * reads as it reads one carried here.
   */
  stored: z
    .array(z.strictObject({ for: z.enum(['skills', 'extensions']), sha: Sha256 }))
    .max(100)
    .optional(),
})
export type BoxExtras = z.infer<typeof BoxExtras>

/** Words for a lane's agent, said into its turn by its harness's adapter (`WorkerAdapter.steer`). */
export const Steer = z.strictObject({
  lane: LaneName,
  message: z.string().min(1).max(50_000),
  /**
   * Read now rather than at the turn's next boundary (`WorkerAdapter.steer`'s
   * `now`). Sent only when true, so a plain steer still reaches an older node,
   * which refuses this one rather than steering it at the boundary in silence.
   */
  now: z.literal(true).optional(),
})
export type Steer = z.infer<typeof Steer>

/**
 * What an older server asks to answer what a lane's agent put up in its lane by
 * its options. No harness puts anything up to be answered so, so a node reads
 * none of it and refuses it in words (`link.ts`); the verb stays only so an
 * older server's ask is refused rather than unreadable.
 */
export const AnswerInLane = z.unknown()

/** The longest a line run in a box (`run`) may take: a check's limit is never more. */
export const RUN_MOST_MS = 4 * 60 * 60_000

/**
 * The most of what a line printed that its answer carries, in characters: its
 * end, which is where a failure is said. A frame is `MAX_FRAME` whole, and a
 * character can take six bytes once it is escaped, so the node cuts by bytes
 * as well (`ranOutput`).
 */
export const RUN_OUTPUT_MOST = 24_000

/** The bytes of a line's output its answer may carry once written as JSON: room in a frame for the rest. */
export const RUN_OUTPUT_BYTES = 40_000

/** What a server names a line it asks to be run, to stop it by (`run-stop`). */
export const LineId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)

/**
 * A command line run to its end in a box's checkout, the way a person types
 * one there: what a server asks for to run a project's own checks where its
 * agent's work is (`@tade/checks-box`), because running them anywhere outside
 * the box is the box's code running outside it. Run inside the box as its
 * user, by `sh -c`, and answered with its exit and the end of what it printed.
 */
export const BoxRun = z.strictObject({
  box: BoxId,
  /** The line, as the project writes it: a shell runs it. */
  line: z.string().min(1).max(20_000),
  /** A folder inside the checkout to run it in; the checkout itself unless said. */
  cwd: InsidePath.optional(),
  /** Stopped past this and answered as timed out: the check's own limit. */
  ms: z.int().min(1_000).max(RUN_MOST_MS),
  /** Added to the box's own environment for this line: names and values, never a key. */
  env: z
    .record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/), z.string().max(1_000))
    .refine((env) => Object.keys(env).length <= 16, 'at most 16 variables')
    .optional(),
  /** What the server calls this line, so `run-stop` can stop it; a line not named cannot be. */
  id: LineId.optional(),
})
export type BoxRun = z.infer<typeof BoxRun>

/**
 * A line the server asked to be run (`run`, by its `id`) stopped before it
 * ends: everything it started in the box is killed, and its `run` is then
 * answered as a line that was killed is. Answered with whether such a line
 * was running; one that had already ended is not an error.
 */
export const BoxRunStop = z.strictObject({ box: BoxId, id: LineId })
export type BoxRunStop = z.infer<typeof BoxRunStop>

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
  /** Where its agents work: its checkout of the task's repository, the same path inside and out. */
  workdir: z.string().max(4_096).optional(),
  /** Its lanes, and whether each still runs. */
  lanes: z.array(z.strictObject({ lane: LaneName, alive: z.boolean() })),
})
export type BoxHeld = z.infer<typeof BoxHeld>

/**
 * A subscription signed in to inside a box (design §10.2 step 5): the
 * vendor's own program, run on the node in a box of its own, whose link the
 * server hands the person. **The token never crosses**: the node keeps it as
 * the person's subscription, and answers the code with the name it is kept
 * under. `account` is what is signed in to — `claude`, `chatgpt` — as the
 * node's agents can run on it (`SIGN_IN_ACCOUNTS`).
 */
export const SignIn = z.strictObject({
  account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  /** Whose subscription: null for the owner. */
  person: z
    .string()
    .regex(/^u_[a-z0-9]{1,32}$/)
    .nullable(),
})
export type SignIn = z.infer<typeof SignIn>

/**
 * The subscriptions a person signs in to on a node, by the account's name,
 * and the vendor each is kept as (`subscriptionSecret`'s name on the node):
 * what a Tade Server's desk offers, and the agents in its boxes run on.
 */
export const SIGN_IN_ACCOUNTS = {
  claude: { title: 'Claude', vendor: 'anthropic', kept: 'subscription' },
  chatgpt: { title: 'ChatGPT', vendor: 'openai', kept: 'subscription.openai' },
} as const
export type SignInAccount = keyof typeof SIGN_IN_ACCOUNTS

/**
 * The sign-in `id` finished: with the code the vendor's page gave the person,
 * or — for a device sign-in, whose code the person entered on that page — with
 * none, once they say they have.
 */
export const SignInCode = z.strictObject({
  id: BoxId,
  code: z
    .string()
    .min(1)
    .max(1_024)
    .regex(/^[A-Za-z0-9_#.~-]+$/)
    .optional(),
})
export type SignInCode = z.infer<typeof SignInCode>

/** Where the sign-in `id` is, asked while its code is being finished. */
export const SignInState = z.strictObject({ id: BoxId })
export type SignInState = z.infer<typeof SignInState>

/**
 * The stages a sign-in is seen to reach (`@tade/node`'s `SignInStage`):
 * waiting for its person, the code typed, its program checking it, a token
 * printed or a sign-in written, and that kept.
 */
export const SIGN_IN_STAGES = ['waiting', 'typed', 'checking', 'token', 'kept'] as const

/**
 * A harness that runs outside any box — a server's orchestrator — lent this
 * node's way to a model: the node picks the route the harness can be lent
 * (`BoxedHarness.lent`) that it holds a credential for, opens a way out for it
 * on its egress proxy, and answers where that is and which route it is. **No
 * credential crosses**, and a subscription whose vendor's binary takes the
 * token itself is never lent: it is used only inside a box.
 */
export const Lend = z.strictObject({
  harness: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  /** Whose credentials: null for the owner. */
  person: z
    .string()
    .regex(/^u_[a-z0-9]{1,32}$/)
    .nullable(),
  /** Where the harness reaches the lent way out: the server's own carrier, on its loopback. */
  base: z
    .string()
    .max(200)
    .regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/),
  /**
   * The key the harness is handed wherever it insists on one: the server's
   * own, which its carrier checks and the node's proxy strips — never a credential.
   */
  key: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
})
export type Lend = z.infer<typeof Lend>

/** How long a server waits for a sign-in's box to be made and its program to print a link. */
export const SIGN_IN_ASK_MS = 120_000

/** An environment, as a blueprint and what it stands on hash to (`@tade/core`'s `environmentHash`). */
export const EnvironmentHash = Sha256

/** One line of a blueprint: what a shell in the box runs, as the project writes it. */
const BlueprintLine = z.string().min(1).max(4_000)

/**
 * A project's environment built (design §14.2, phase 4): its repository
 * checked out at `repo.base` from the node's warm mirror, a box made, the
 * blueprint's `install` lines run in it one after another, then its `test`
 * line — and only where that passed, the box kept as a snapshot and the
 * checkout as the environment's, for every task's box to be made from. A test
 * that fails keeps nothing, and its answer says where and why. Asked again for
 * an environment the node holds, it answers what it holds without building.
 */
export const Prepare = z.strictObject({
  environment: EnvironmentHash,
  /** What the environment's box is filed under: `project/setup`. */
  task: Task,
  repo: BoxRepo,
  install: z.array(BlueprintLine).max(50),
  /** The line that proves it: the project's own tests, as the blueprint says. */
  test: BlueprintLine,
  /** Tunnels its install may open beside nothing else: the blueprint's `egress`, as `host:port`. */
  allow: z.array(Tunnel).max(64).optional(),
  limits: z
    .strictObject({
      cpus: z.number().positive().max(256).optional(),
      memoryBytes: z.int().positive().optional(),
      pids: z.int().positive().optional(),
    })
    .optional(),
  /** How long all of it may take; stopped past it and answered as timed out. */
  ms: z.int().min(1_000).max(RUN_MOST_MS),
  trace: BoxTrace.optional(),
})
export type Prepare = z.infer<typeof Prepare>

/** One environment a node holds, as it answers `environments`. */
export const EnvironmentHeld = z.strictObject({
  environment: EnvironmentHash,
  /** Its provider's snapshot, or null where the provider keeps none and only the checkout is kept. */
  snapshot: BoxId.nullable(),
  provider: z.string(),
  kind: z.enum(['none', 'filesystem', 'memory']),
  /** When it was built, as an ISO time. */
  built: z.string().max(40),
  /** What it takes on the node's disk; null where that cannot be said. */
  bytes: z.int().min(0).nullable(),
})
export type EnvironmentHeld = z.infer<typeof EnvironmentHeld>

/** An environment gone from the node: its snapshot and its checkout. Boxes made from it keep running. */
export const ForgetEnvironment = z.strictObject({ environment: EnvironmentHash })

/** The most of a piece one `carry` holds, as base64: room in a frame for the rest. */
export const CARRY_CHUNK = 40_000

/** The most a piece carried to a node may be, whole: what one agent may be handed of one skill or extension. */
export const CARRY_MOST = 64 * 1024 ** 2

/**
 * A piece of what an agent is carried (`BoxExtras.stored`) put on the node a
 * chunk at a time, by its content's hash, so its size is no longer a launch
 * frame's: the node keeps it once and every launch after names it. Chunks go
 * in order from 0; the last one makes the piece, which the node checks against
 * its hash before keeping it. Answered with how much of it the node has.
 */
export const Carry = z.strictObject({
  sha: Sha256,
  /** The whole piece's bytes. */
  total: z.int().min(1).max(CARRY_MOST),
  offset: z.int().min(0).max(CARRY_MOST),
  base64: z.string().min(1).max(CARRY_CHUNK),
})
export type Carry = z.infer<typeof Carry>

/** Which of these pieces the node keeps already, so only the others are carried. */
export const Has = z.strictObject({ shas: z.array(Sha256).max(200) })

// --- several nodes (design §11, phase 5) ---
//
// A node tells its master what it is and how full it is every 10 s
// (`report`, a client frame, `NodeReport`); the master places boxes by it
// (`@tade/core`'s `place`), and a node silent for a minute is lost. The master
// asks a node to drain or not (`drain`), hands it what was spent on every
// other node (`ledger`), and moves work to and from a node on another machine
// as git bundles in pieces: a project's repository into the node's mirror
// before a box there is checked out from it (`mirror`, then `seed`), and a
// box's branch back out of its checkout after a turn (`bundle`).

const Label = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/)

/** What a node is and how full it is, told every 10 s. */
export const NodeReport = z.strictObject({
  provider: z.strictObject({
    name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    boundary: z.enum(['none', 'namespaces', 'userspace-kernel', 'vm']),
    billing: z.enum(['own-hardware', 'provisioned', 'active-cpu']),
  }),
  labels: z.array(Label).max(32),
  /** The boxes it holds, each with its task and whether an agent works in it. */
  boxes: z.array(z.strictObject({ box: BoxId, task: Task, working: z.boolean() })).max(256),
  maxBoxes: z.int().min(0).max(256),
  load: z.number().min(0).max(100_000),
  cpus: z.int().min(1).max(4_096),
  memoryFree: z.number().int().min(0),
  diskFree: z.number().int().min(0),
  environments: z.array(z.string().max(80)).max(200),
  /** The repositories it holds a mirror of, as a start names them (`BoxStart.repo.from`). */
  mirrors: z.array(z.string().max(4_096)).max(200),
  /** A hash of its machine's id: whether a path of the master's is one it can read. Null where it cannot say. */
  machine: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  version: z.string().max(40),
  draining: z.boolean(),
})
export type NodeReport = z.infer<typeof NodeReport>

/** Drained (no new box placed on it; its boxes work on) or taken back into use. Kept in its home across a restart. */
export const Drain = z.strictObject({ draining: z.boolean() })

const Spent = z.strictObject({ usd: z.number().min(0), unpriced: z.int().min(0) })

/**
 * What was spent on every node but this one (`@tade/egress`'s `Elsewhere`):
 * today's by person, the month's in all, and which UTC day and month those
 * are. Added to the node's own journal by its proxy's budget, so a person's
 * day and the month hold across every node.
 */
export const Ledger = z.strictObject({
  day: z.int().min(0),
  month: z.int().min(0),
  persons: z.record(z.string().regex(/^u_[a-z0-9]{1,32}$/), Spent),
  org: Spent,
})

/**
 * The server's budgets for its boxes (`boxes.budgets` in its owner's config):
 * one person's tasks in a UTC day, everything in a UTC month, and optionally
 * one turn, in dollars. Handed with the ledger on every report, so a change
 * reaches every node's proxy within one. A node older than this verb refuses
 * it, and holds its own. `turnUsd` is optional so an older server's answer
 * still parses; null is the ceiling off.
 */
export const Limits = z.strictObject({
  personDayUsd: z.number().positive().max(100_000),
  orgMonthUsd: z.number().positive().max(1_000_000),
  turnUsd: z.number().positive().max(100_000).nullable().optional(),
})
export type Limits = z.infer<typeof Limits>

/**
 * A box's branch, as a bundle of what the master lacks of it (`have`: the
 * commits the master holds there), a piece at a time from `offset`. The node
 * makes the bundle at offset 0 and keeps it until its last piece is asked.
 */
export const Bundle = z.strictObject({
  box: BoxId,
  branch: BoxBranch,
  have: z.array(z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)).max(200),
  offset: z.int().min(0),
})

/** The most a file taken out of a box may be (`take`): a test's recording, never a disk. */
export const TAKE_MOST = 64 * 1024 ** 2

/**
 * A file a task's agent made in its box — a test's video, trace or
 * screenshot — taken out a piece at a time from `offset`: its path inside the
 * box's checkout, relative and never out of it. The node reads it at offset 0
 * and keeps it until its last piece is asked.
 */
export const Take = z.strictObject({
  box: BoxId,
  path: InsidePath,
  offset: z.int().min(0).max(TAKE_MOST),
})
export type Take = z.infer<typeof Take>

/** The most events one page of a boxed agent's work asks for: the away view's own page. */
export const WORK_PAGE_MOST = 200

/**
 * One page of a boxed agent's own work, read out of its Pi Durable store
 * beside the host that writes it on the node (`work-pages`): the newest, the
 * events before a number, or after one — the very page a local agent's record
 * answers (`@tade/harnesses-core`'s `WorkAsk`), so older history is paged the
 * same way wherever the agent runs.
 */
export const WorkAskBody = z.strictObject({
  box: BoxId,
  task: Task,
  record: z.string().max(200).nullable(),
  before: z.int().min(-1).max(Number.MAX_SAFE_INTEGER).nullable(),
  after: z.int().min(-1).max(Number.MAX_SAFE_INTEGER).nullable(),
  limit: z.int().min(1).max(WORK_PAGE_MOST),
})
export type WorkAskBody = z.infer<typeof WorkAskBody>

/**
 * The most of one page of work as it rides back, as JSON text: inside a frame
 * with room for what is around it. A node cuts a page to it (`fitWorkPage`).
 */
export const WORK_PAGE_BYTES = 48 * 1024

/** The tips of the node's mirror of a repository, as a start names it: what a seed may stop at. */
export const Mirror = z.strictObject({ from: z.string().min(2).max(4_096) })

/**
 * A piece of a bundle of a project's repository for the node's mirror of it
 * (`from`, as a start names the repository): fetched into the mirror once its
 * last piece is in and its sha256 holds.
 */
export const Seed = z.strictObject({
  from: z.string().min(2).max(4_096),
  sha: Sha256,
  total: z
    .int()
    .min(1)
    .max(2 * 1024 ** 3),
  offset: z.int().min(0),
  base64: z.string().min(1).max(CARRY_CHUNK),
})

/** Each verb's body, read by the node before it does anything. */
export const NODE_BODIES = {
  start: BoxStart,
  stop: BoxStop,
  launch: Launch,
  boxes: Boxes,
  decide: Decide,
  steer: Steer,
  hurry: z.strictObject({ lane: LaneName }),
  pause: z.strictObject({ lane: LaneName }),
  answer: AnswerInLane,
  'sign-in': SignIn,
  'sign-in-code': SignInCode,
  'sign-in-state': SignInState,
  run: BoxRun,
  'run-stop': BoxRunStop,
  lend: Lend,
  allow: BoxAllow,
  budget: BoxBudget,
  calls: BoxCalls,
  prepare: Prepare,
  environments: z.strictObject({}),
  'forget-environment': ForgetEnvironment,
  carry: Carry,
  has: Has,
  drain: Drain,
  ledger: Ledger,
  limits: Limits,
  bundle: Bundle,
  seed: Seed,
  mirror: Mirror,
  take: Take,
  work: WorkAskBody,
} as const satisfies Record<NodeVerb, z.ZodType>

/** Each verb's answer, read by the server before it believes one. */
export const NODE_ANSWERS = {
  start: z.strictObject({
    box: BoxId,
    provider: z.string(),
    boundary: z.string(),
    /** Where its agents work (`BoxHeld.workdir`): what they are told they work in. */
    workdir: z.string().max(4_096).optional(),
    /**
     * Where the start named an environment: whether the box was made from it,
     * or plain because the node does not hold it, or holds it and could not
     * use it — said, never quiet.
     */
    from: z.enum(['environment', 'plain']).optional(),
  }),
  stop: z.strictObject({ box: BoxId }),
  launch: z.strictObject({ lane: LaneName }),
  boxes: z.strictObject({ boxes: z.array(BoxHeld) }),
  decide: z.strictObject({ lane: LaneName, request: z.string() }),
  steer: z.strictObject({ lane: LaneName }),
  hurry: z.strictObject({ lane: LaneName }),
  pause: z.strictObject({ lane: LaneName }),
  answer: z.strictObject({ lane: LaneName }),
  'sign-in': z.strictObject({
    id: BoxId,
    /** Where the person signs in: the vendor's page, as its program printed it. */
    link: z
      .string()
      .max(4_096)
      .regex(/^https:\/\/\S+$/),
    /** For a device sign-in: the one-time code the person enters on that page. */
    code: z
      .string()
      .max(64)
      .regex(/^[A-Za-z0-9-]+$/)
      .optional(),
  }),
  /**
   * The name the credential is kept under on the node, never the credential:
   * `subscription` for Anthropic's, `subscription.<vendor>` for another's,
   * and `:<person>` after it for anybody but the owner.
   */
  'sign-in-code': z.strictObject({
    kept: z.string().regex(/^subscription(\.[a-z][a-z0-9-]{0,31})?(:u_[a-z0-9]{1,32})?$/),
  }),
  /** Its stage, how long it has been there, and how long that stage may last where it has a deadline. */
  'sign-in-state': z.strictObject({
    stage: z.enum(SIGN_IN_STAGES),
    ms: z.int().min(0),
    within: z.int().min(0).nullable(),
  }),
  run: z.strictObject({
    box: BoxId,
    /** Its exit code; null where it was killed, or ran out of time. */
    code: z.int().nullable(),
    timedOut: z.boolean(),
    /** The end of what it printed, standard output and then standard error. */
    output: z.string().max(RUN_OUTPUT_MOST),
    /** How many characters of it were left off the front to fit. */
    cut: z.int().min(0),
  }),
  'run-stop': z.strictObject({
    box: BoxId,
    id: LineId,
    /** Whether a line by that name was running here to stop. */
    running: z.boolean(),
  }),
  lend: z.strictObject({
    /** The egress socket lent, on the node's machine: reached only from that machine. */
    socket: z.string().min(1).max(4_096),
    /** The route it was lent, of those the harness can be. */
    route: z.enum(ROUTE_KINDS),
    /** What the harness is started with to take it (`routeEnv`): a base URL and the server's key, nothing else. */
    env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), z.string().max(400)),
  }),
  allow: z.strictObject({ box: BoxId }),
  budget: z.strictObject({ box: BoxId, budgetUsd: z.number().positive() }),
  calls: z.strictObject({ box: BoxId, calls: z.int().positive() }),
  prepare: z.strictObject({
    environment: EnvironmentHash,
    /** Whether its tests passed and it was kept. */
    ok: z.boolean(),
    /** Where it stopped: an install line by its index, or the test. Null where it was kept. */
    failed: z
      .union([z.strictObject({ install: z.int().min(0) }), z.literal('test'), z.literal('box')])
      .nullable(),
    code: z.int().nullable(),
    timedOut: z.boolean(),
    /** The end of what the line that decided it printed (`ranOutput`). */
    output: z.string().max(RUN_OUTPUT_MOST),
    cut: z.int().min(0),
    held: EnvironmentHeld.nullable(),
    /** How long it took, all of it. */
    ms: z.int().min(0),
  }),
  environments: z.strictObject({ environments: z.array(EnvironmentHeld) }),
  'forget-environment': z.strictObject({ environment: EnvironmentHash }),
  carry: z.strictObject({ sha: Sha256, have: z.int().min(0) }),
  has: z.strictObject({ has: z.array(Sha256) }),
  drain: z.strictObject({ draining: z.boolean() }),
  ledger: z.strictObject({}),
  limits: Limits,
  /** Nothing to carry (`size` 0) where the master has the branch's tip already. */
  bundle: z.strictObject({
    size: z.int().min(0),
    sha: z.union([Sha256, z.literal('')]),
    offset: z.int().min(0),
    base64: z.string().max(CARRY_CHUNK),
  }),
  seed: z.strictObject({ have: z.int().min(0), done: z.boolean() }),
  mirror: z.strictObject({
    tips: z.array(z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)).max(200),
  }),
  /** A piece of a file taken out of a box, from `offset`; `sha` is the whole file's. */
  take: z.strictObject({
    size: z.int().min(0).max(TAKE_MOST),
    sha: Sha256,
    offset: z.int().min(0),
    base64: z.string().max(CARRY_CHUNK),
  }),
  /**
   * A page of a boxed agent's work: the JSON its record's page is
   * (`WorkPage`), whole and checked by whoever reads it, cut to
   * `WORK_PAGE_BYTES` by its far end.
   */
  work: z.strictObject({ page: z.string().max(WORK_PAGE_BYTES) }),
} as const satisfies Record<NodeVerb, z.ZodType>

export type NodeAnswer<V extends NodeVerb> = z.infer<(typeof NODE_ANSWERS)[V]>
export type NodeBody<V extends NodeVerb> = z.infer<(typeof NODE_BODIES)[V]>

// --- what a node tells its server of its agents, the other way round ---
//
// A boxed agent is supervised on its node (`@tade/node`'s `supervised.ts`), so
// what the server's Tade reads of one that is on the host — what it is doing,
// whether it is in a turn, what it has up in its lane for a person, that it
// ended — is told by the node, a lane at a time (`doing`), as it changes and
// again on every link. It is a reading, like a lane's screen: the server keeps
// the last one it was told and nothing else, and a lane told with no run on it
// is one whose agent has ended.
//
// And the tools an agent in a box calls — Tade's own and the extensions' —
// run on the server, where the extension host and its keys are (`call`), so no
// key is ever in a box.

/** The most pieces of background work one `doing` carries; past it, the newest are kept. */
export const BACKGROUND_MOST = 40

/** One lane's agent, as its node's supervision has it now. */
export const LaneDoing = z.strictObject({
  task: Task,
  /** The run the node supervises on the lane. */
  run: z.string().min(1).max(64),
  startedAt: z.number(),
  turn: z.enum(['running', 'idle', 'unknown']),
  /**
   * Nothing, read: what an older node said a lane's agent had up in its lane to
   * be answered by its options. No harness puts anything up so, so it is taken
   * and ignored, and a node says null for a server that still expects it.
   */
  inLane: z.unknown().optional(),
  /** The last tools it ran, newest last, and how its last turns ended (`Doing`, `TurnEnd`). */
  did: z
    .array(
      z.strictObject({
        at: z.number(),
        tool: z.string().max(200),
        about: z.string().max(300),
        ok: z.boolean().nullable(),
      }),
    )
    .max(40),
  ends: z
    .array(
      z.strictObject({
        at: z.number(),
        status: z.enum(['ok', 'error', 'aborted']),
        /** Whether the turn wrote a file or got a failed call through; absent where not seen whole. */
        moved: z.boolean().optional(),
        /** A stop, infrastructure failure or checks queue wait; only sent with `turnExternal`. */
        external: z.boolean().optional(),
      }),
    )
    .max(12),
  /**
   * What it left running past its turn (`@tade/core`'s `BackgroundWork`), which
   * keeps it working between turns; absent where its harness cannot say. Sent
   * only to a server whose welcome says `background`: an older one reads a
   * `doing` carrying it as malformed and ends the socket.
   */
  background: z
    .array(
      z.strictObject({
        kind: z.string().min(1).max(40),
        id: z.string().max(200),
        until: z.number().nullable(),
      }),
    )
    .max(BACKGROUND_MOST)
    .optional(),
})
export type LaneDoing = z.infer<typeof LaneDoing>

/** A tool its agent called, for the server to run: the call as the agent's harness made it. */
export const ToolCall = z.strictObject({
  lane: LaneName,
  task: Task,
  run: z.string().min(1).max(64),
  /** Where it works, the box's checkout, which is the same path outside the box. */
  cwd: z.string().max(4_096),
  tool: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  input: z.record(z.string(), z.unknown()),
  callId: z.string().min(1).max(200),
})
export type ToolCall = z.infer<typeof ToolCall>

/** The most of a tool's answer one frame carries; past it, it is cut and says so. */
export const CALLED_MOST = 48_000

/** What the server's Tade answered a tool call with: its text, or why it failed. */
export const Called = z.strictObject({ ok: z.boolean(), text: z.string().max(CALLED_MOST + 200) })
export type Called = z.infer<typeof Called>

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
