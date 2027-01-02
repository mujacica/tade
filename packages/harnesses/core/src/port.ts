import { fileURLToPath } from 'node:url'
import {
  type AccountKind,
  type AccountModels,
  BackgroundWork,
  HARNESS_FAULTS,
  type LaneId,
  type LimitsSupport,
  lastingNode,
  modelListTrouble,
  PLACE_KINDS,
  type RequiredProgram,
  type TaskId,
  type ThinkingLevel,
  type ToolEffect,
  type Unsubscribe,
} from '@tade/core'
import { z } from 'zod'
import type { ToolAnswer } from './answer.ts'
import type { HistoryAsk, HistoryPage } from './history.ts'
import type { HarnessFeature, ImageSupport, Support } from './offer.ts'
import type { HarnessSession } from './sessions.ts'
import type { SkillFound, SkillSaid } from './skills.ts'
import type { WorkAsk, WorkEvent, WorkFind, WorkPage, WorkSupport, WorkThread } from './work.ts'

export * from './offer.ts'
export * from './sessions.ts'

// The WorkerAdapter port: what an agent is telling us, and how we answer it.
//
// Deliberately says nothing about how the agent is driven. A worker may render
// its own UI in a lane, or run headless; either way Tade consumes the same
// signals. Vocabulary rule applies: no harness's private words appear here.

export const RunId = z.string().min(1)
export type RunId = z.infer<typeof RunId>

export const WorkerModel = z.object({
  provider: z.string().optional(),
  id: z.string(),
})
export type WorkerModel = z.infer<typeof WorkerModel>

export interface WorkerSpec {
  run: RunId
  task: TaskId
  /** Where the agent works. Always a task worktree, never the main checkout. */
  cwd: string
  /**
   * The opening instruction as somebody wrote it. The adapter says it as words
   * (`openingWords`), never as one of its own commands, whatever it begins with.
   */
  prompt: string
  model?: WorkerModel
  /** A scheduled launch must not substitute another provider for the checked route. */
  strictRoute?: boolean
  /**
   * The model to move to when the one it is on refuses on content policy —
   * and on nothing else — from its route (`WorkerRoute.fallback`). Handed
   * only to a harness that declares it (`capabilities.refusalFallback`), and
   * used only where that declaration says it applies: a harness whose model
   * is fixed for a request applies it from the next turn, and says so in
   * `why.refusalFallback`. When it fires the agent says `refusal_fallback`,
   * so the move is written down as a warning and never happens silently.
   */
  fallback?: WorkerModel
  /** How hard it thinks, from its first turn: the harness's default when absent. */
  thinking?: ThinkingLevel
  /** Lane to render into, for adapters that show a UI. */
  lane?: LaneId
  env?: Record<string, string>
  /** What extensions add to this worker. */
  extras?: WorkerExtras
  /** A name a person gave the work, for the harness's own session to carry. */
  title?: string
  /**
   * What the work is called where no person named it, taken from the task and
   * never from `prompt` (`workTitle`): the session carries it, and the first
   * words of an opening instruction — "Read your context file first…" — do not
   * replace it. A name a person gives later still does.
   */
  called?: string
  /** Pictures to send with the opening prompt. */
  images?: readonly WorkerImage[]
  /**
   * Tade's home, where the commits this agent's commands make are written down
   * as its task's (`recordAttribution`), because with no attribution nothing in
   * them may say so. Absent where a trailer does.
   */
  recordCommits?: { home: string }
  /** The file a gate's looks at this work are kept in (`looksFile`), for its lane to show. Absent where none looks. */
  looks?: string
  /** The size, in tokens, its conversation is summarised at; the harness's own limit when absent. */
  compactAt?: number
  /**
   * It was already working when this window opened, and is being taken back
   * rather than launched (`supervise`): what it could not tell while nobody
   * listened is said now. A launch is a new process, and what an old one left
   * unsaid is not about it.
   */
  alreadyRunning?: boolean
  /**
   * `false`: none of the harness's own tools, only Tade's
   * (`capabilities.withoutOwnTools`). A harness that cannot refuses to start
   * rather than starting with a shell nobody asked it to have.
   */
  ownTools?: false
  /** Which orchestrator it is, for a run that is one (`core/src/orchestrators.ts`): what its conversation may have in it. */
  orchestrator?: string
}

/**
 * What Tade's extensions give an agent beyond the harness it runs in: words
 * about what it can use, tools Tade runs on its behalf, and the pieces an
 * extension ships in this harness's own terms.
 */
export interface WorkerExtras {
  /** Appended to the agent's own instructions. */
  instructions?: string
  /** A file listing tools Tade runs for it, which the agent's side registers at launch. */
  tools?: string
  /** Native extension modules for this harness. */
  extensions?: readonly string[]
  /**
   * MCP servers this agent may call, each a config file in the standard's own
   * format. Not a harness's private word: it is how most harnesses are given
   * tools that live outside them, and a harness that does not speak it says so
   * (`capabilities.mcp`) rather than being handed one.
   */
  mcp?: readonly string[]
  /** Skills, in this harness's own format. */
  skills?: readonly string[]
  /**
   * What Tade writes in this agent's requests does not name Tade
   * (`noAttributionFor`). The harness's to do, as it asks its model: its
   * conversation and its signals keep every tool's real name.
   */
  plain?: true
}

/** The plan-paid part of a session's usage, kept apart from money a key paid. */
const UsagePlanShape = z.object({
  input: z.number().default(0),
  output: z.number().default(0),
  cacheRead: z.number().default(0),
  cacheWrite: z.number().default(0),
  tokens: z.number().default(0),
  messages: z.number().optional(),
})

/** A whole conversation's usage as its harness's own record keeps it, not a turn's delta. */
export const SessionUsageShape = z.object({
  input: z.number().default(0),
  output: z.number().default(0),
  cacheRead: z.number().default(0),
  cacheWrite: z.number().default(0),
  tokens: z.number().default(0),
  usd: z.number().default(0),
  /** Of `usd`, what the provider reported and what its catalog only estimated. */
  usdExact: z.number().default(0),
  usdEstimated: z.number().default(0),
  /** Of the above, what a plan paid for, where the harness can tell; absent where it cannot. */
  plan: UsagePlanShape.optional(),
})
export type SessionUsage = z.infer<typeof SessionUsageShape>

/**
 * Everything a worker tells us. This is the wire format between an in-session
 * agent and Tade, so it is a schema rather than a bare type.
 */
export const WorkerSignal = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('started'),
    run: RunId,
    at: z.number(),
    sessionId: z.string().nullable().default(null),
    model: z.string().nullable().default(null),
    /** How hard it is thinking now, as the harness took the level it was given. */
    thinking: z.string().nullable().default(null),
    /** Last size-change operation committed in this conversation, if any. */
    retuneOperation: z.string().optional(),
  }),
  z.object({ type: z.literal('turn_started'), run: RunId, at: z.number() }),
  /**
   * Commits this agent just made carry a trailer of Tade's where they may not
   * (`WorkerSpec.recordCommits`). Seen after the fact: nothing was stopped.
   */
  z.object({
    type: z.literal('trailer_seen'),
    run: RunId,
    at: z.number(),
    commits: z.array(z.string()),
  }),
  /** The agent says its task is finished, in a line saying what it did. */
  z.object({
    type: z.literal('done'),
    run: RunId,
    at: z.number(),
    summary: z.string().default(''),
    /** What the call is answered by (`answer`), where it waits to hear what its finish came to. */
    callId: z.string().optional(),
  }),
  /**
   * What the work is called: the name you gave the session (`named`), or the
   * start of the first thing you asked. Tade names the agent's branch from it.
   */
  z.object({
    type: z.literal('titled'),
    run: RunId,
    at: z.number(),
    title: z.string(),
    named: z.boolean().default(false),
  }),
  z.object({ type: z.literal('message'), run: RunId, at: z.number(), text: z.string() }),
  /**
   * Part of what it is saying, as it says it. Only a surface that draws the
   * agent itself needs these; `message` still arrives with the whole block.
   */
  z.object({ type: z.literal('message_delta'), run: RunId, at: z.number(), text: z.string() }),
  /**
   * It has gone on from what it was saying to writing a call to `tool`, so the words before are
   * whole though `message` has not come: that arrives only once every call is written, which can
   * be a minute. The tool's name and nothing of its arguments. Said again for each further call,
   * and with null where the answer is begun again without it: a request that failed and is retried.
   */
  z.object({
    type: z.literal('writing'),
    run: RunId,
    at: z.number(),
    tool: z.string().nullable(),
  }),
  z.object({
    type: z.literal('tool_call'),
    run: RunId,
    at: z.number(),
    callId: z.string(),
    tool: z.string(),
    input: z.unknown(),
    /**
     * The files this call writes, as the harness reads its own tools — never
     * guessed from a tool's name by anybody else. What a shared checkout's
     * conflict forecast tells one agent's hunks from another's by.
     */
    writes: z.array(z.string()).optional(),
    /**
     * What this call asks a person in the agent's own lane, as the harness
     * reads its own tools — a question or a plan put up as a form, which the
     * agent waits on until somebody answers it there, so it is not drawn as
     * working meanwhile. Over when the call's `tool_result` comes.
     */
    asks: z.string().optional(),
  }),
  /** The agent is running one of Tade's extension tools, and waits for the answer. */
  z.object({
    type: z.literal('extension_call'),
    run: RunId,
    at: z.number(),
    callId: z.string(),
    tool: z.string(),
    input: z.record(z.string(), z.unknown()).default({}),
  }),
  /** The agent gave that call up: nobody reads its answer, so what it started stops. */
  z.object({
    type: z.literal('extension_cancelled'),
    run: RunId,
    at: z.number(),
    callId: z.string(),
  }),
  z.object({
    type: z.literal('tool_result'),
    run: RunId,
    at: z.number(),
    callId: z.string(),
    ok: z.boolean(),
    summary: z.string().default(''),
    /**
     * The call failed because of the harness or Tade, not the agent's own
     * command — declared by the harness from its own structured record
     * (`HARNESS_FAULTS`, `core/src/faults.ts`), never read off `summary` by
     * anybody else. Absent is the agent's own result, failed or not.
     * `healed`: the harness applied a remedy that changes nothing of the
     * person's (a retry, a picture prepared again) and the call went through.
     * `tool` is the tool's name as the harness registered it.
     */
    fault: z
      .object({
        kind: z.enum(HARNESS_FAULTS),
        healed: z.boolean().default(false),
        tool: z.string().optional(),
      })
      .optional(),
  }),
  /** A correlated answer to an idle, in-session configuration request. */
  z.object({
    type: z.literal('retuned'),
    run: RunId,
    at: z.number(),
    operation: z.string(),
    sessionId: z.string(),
    model: z.string(),
    thinking: z.string().nullable(),
    problem: z.string().optional(),
  }),
  /** The agent is held, waiting for a human decision. */
  z.object({
    type: z.literal('permission_request'),
    run: RunId,
    at: z.number(),
    requestId: z.string(),
    tool: z.string(),
    input: z.unknown(),
    /** One line, exact enough to read back before approving. */
    summary: z.string(),
  }),
  z.object({
    type: z.literal('permission_resolved'),
    run: RunId,
    at: z.number(),
    requestId: z.string(),
    allowed: z.boolean(),
    reason: z.string().default(''),
  }),
  z.object({
    type: z.literal('turn_done'),
    run: RunId,
    at: z.number(),
    status: z.enum(['ok', 'error', 'aborted']),
    /** Why a turn ended in error, as the provider said it. */
    reason: z.string().optional(),
    /**
     * It ended in error because the account it runs on was refused — signed
     * out, expired or revoked — so every turn will until somebody signs it in
     * again. Declared by the harness that can tell; absent is "not said".
     */
    signedOut: z.boolean().optional(),
  }),
  z.object({ type: z.literal('failed'), run: RunId, at: z.number(), error: z.string() }),
  /**
   * Something went wrong that the agent carries on after: a request it is
   * retrying, a harness extension that threw, a compaction that failed. Said
   * so a person can go and fix it, never swallowed.
   */
  z.object({ type: z.literal('problem'), run: RunId, at: z.number(), text: z.string() }),
  /**
   * The model refused on content policy and the agent moved to its route's
   * fallback (`WorkerSpec.fallback`), from the point its harness declares
   * (`capabilities.refusalFallback`). Tade writes the warning naming both
   * models and the task; the agent says only what moved, and never for any
   * other failure — rate limits and outages are the account-swap work's.
   */
  z.object({
    type: z.literal('refusal_fallback'),
    run: RunId,
    at: z.number(),
    /** The model that refused, as the harness names it; null where it never said. */
    from: z.string().nullable().default(null),
    /** The fallback it moved to. */
    to: z.string(),
  }),
  /**
   * A harness fault outside any tool call — a provider's check before a turn that did not answer
   * — declared by the harness as `tool_result`'s `fault` is (`HARNESS_FAULTS`), and written down
   * the same way. `healed`: the turn went on regardless (a retry answered, or an earlier answer
   * stood). Never words: what happened is said, if at all, as a `problem`.
   */
  z.object({
    type: z.literal('harness_fault'),
    run: RunId,
    at: z.number(),
    kind: z.enum(HARNESS_FAULTS),
    healed: z.boolean().default(false),
  }),
  /**
   * The agent reached for a folder that is not its project's (`core/src/folders.ts`): said once per
   * place and program. `blocked` false is one it read, since its project only has this reported.
   */
  z.object({
    type: z.literal('folder_reached'),
    run: RunId,
    at: z.number(),
    place: z.enum(PLACE_KINDS),
    name: z.string(),
    program: z.string(),
    path: z.string(),
    blocked: z.boolean(),
  }),
  /** That cannot be held, or not seen, as its project says it should be: why, for the person. */
  z.object({ type: z.literal('folders_trouble'), run: RunId, at: z.number(), why: z.string() }),
  /**
   * A tool server did not connect, so this session has none of that server's
   * tools: one it was given (`WorkerExtras.mcp`), or one of the account's own
   * — a server the person put in the harness's config is listed beside
   * Tade's, and is theirs rather than Tade's trouble. Named as the config named it,
   * with the harness's own word for how it stands. Said when it is first seen
   * down and again each time it goes down after being up: a harness that gives
   * up on a server for the session gives no other sign than tools missing.
   */
  z.object({
    type: z.literal('server_down'),
    run: RunId,
    at: z.number(),
    server: z.string(),
    why: z.string(),
  }),
  /**
   * Words kept for this agent that could not be said to it. `waiting` is tried
   * again; `unsure` may have been said, so it is never said again; `lost` were
   * never said and never will be. `id` is the one a `received` gave them.
   */
  z.object({
    type: z.literal('unsent'),
    run: RunId,
    at: z.number(),
    words: z.string(),
    why: z.string(),
    stands: z.enum(['waiting', 'unsure', 'lost']),
    id: z.string().optional(),
  }),
  /**
   * The agent's side has the words Tade sent with this `id` (`WorkerCommand`
   * steer or queue): held until it is ready, or handed to its conversation.
   * Not read yet — that is `delivered`. With `id` null, said on connecting:
   * this side says `received` for every message that carries an id, so the
   * adapter may wait for it and say so when it does not come.
   */
  z.object({ type: z.literal('received'), run: RunId, at: z.number(), id: z.string().nullable() }),
  /**
   * Words Tade sent are in the agent's conversation, where its model reads
   * them: `received` before, and the end of what is owed to it. Until then
   * its task is not finished (`done` is refused).
   */
  z.object({
    type: z.literal('delivered'),
    run: RunId,
    at: z.number(),
    id: z.string(),
    words: z.string(),
  }),
  /**
   * A person typed these words to the agent in its own lane, and sent them —
   * not Tade, whose own words (its opening, a steer, a queued message) the
   * harness tells apart and never says here. Verbatim. Only from a harness
   * that declares it (`capabilities.typed`): the orchestrator is told, so a
   * question it put to the person that they answered there is not still open.
   */
  z.object({ type: z.literal('typed_in_lane'), run: RunId, at: z.number(), words: z.string() }),
  /** No turn in flight and nothing queued: the agent is waiting on a human. */
  z.object({ type: z.literal('idle'), run: RunId, at: z.number() }),
  /**
   * The work its agent has left running past its turn, all of it, as it stands
   * now — said whenever that may have changed, and `[]` once nothing is left.
   * Only from a harness that declares it (`capabilities.background`).
   */
  z.object({
    type: z.literal('background'),
    run: RunId,
    at: z.number(),
    work: z.array(BackgroundWork),
  }),
  z.object({
    type: z.literal('context'),
    run: RunId,
    at: z.number(),
    tokens: z.number().nullable(),
    percent: z.number().nullable(),
  }),
  /**
   * Its conversation was summarised and goes on under the same id: what it
   * was told before is now only in the summary's words. Said for a compaction
   * the harness did by itself as well as one Tade asked for, because only the
   * harness sees the first — and whatever Tade told it in its own words
   * (its notes) has to be told again.
   */
  z.object({ type: z.literal('compacted'), run: RunId, at: z.number() }),
  /**
   * What a turn consumed, in tokens and money. The provider's response usage is
   * authoritative where it reports a cost; otherwise the harness estimates from
   * its model catalog, and `priced` says which of the two the total is.
   */
  z.object({
    type: z.literal('usage'),
    run: RunId,
    at: z.number(),
    model: z.string().nullable().default(null),
    /** The provider this turn actually reached; a router can change it mid-run. */
    provider: z.string().optional(),
    input: z.number().default(0),
    output: z.number().default(0),
    cacheRead: z.number().default(0),
    cacheWrite: z.number().default(0),
    tokens: z.number().default(0),
    /** US dollars, as the harness computed them. */
    usd: z.number().default(0),
    /** Whether the provider reported this total, the harness estimated it from its catalog, or nobody here could. */
    priced: z.enum(['exact', 'estimate', 'none']).optional(),
    /**
     * A plan paid for this turn, whatever the account it ran as is paid by:
     * for a harness that routes, where one sign-in reaches a ChatGPT plan and
     * an API key side by side, so a plan's turn — which its harness
     * records as costing nothing — is never read as money of nought.
     */
    plan: z.boolean().optional(),
  }),
  /** The whole session's usage so far, as the harness's record and its pane footer read it. */
  z.object({
    type: z.literal('session_usage'),
    run: RunId,
    at: z.number(),
    usage: SessionUsageShape,
  }),
  z.object({
    type: z.literal('exited'),
    run: RunId,
    at: z.number(),
    code: z.number().nullable(),
  }),
])
export type WorkerSignal = z.infer<typeof WorkerSignal>
export type WorkerSignalType = WorkerSignal['type']

export interface PermissionDecision {
  allow: boolean
  /** Shown to the agent when denied, so it can choose another route. */
  reason?: string
  /**
   * The exact words that decided it. Recorded verbatim in the ledger, because
   * "why did it do that" is only answerable if what you actually said is kept.
   */
  said?: string
}

/**
 * What Tade sends back down the supervision channel. The agent is held on
 * `permission_request` until a matching `decision` arrives, so this is the
 * only thing standing between an agent and a destructive command.
 */
export const WorkerCommand = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('decision'),
    requestId: z.string(),
    allow: z.boolean(),
    reason: z.string().default(''),
  }),
  /**
   * Deliver into the running turn. `id` asks for a `received`, then a
   * `delivered`, from a side that says it gives them. `now`: stop the turn
   * and say it at once, rather than at the turn's next boundary. `aside`: it
   * answers nothing, so an agent waiting on a question goes on waiting.
   */
  z.object({
    type: z.literal('steer'),
    message: z.string(),
    id: z.string().optional(),
    now: z.boolean().optional(),
    aside: z.boolean().optional(),
  }),
  /** Deliver once the current turn finishes; `id` as for `steer`. */
  z.object({ type: z.literal('queue'), message: z.string(), id: z.string().optional() }),
  /** What was steered and is still waiting for the turn's next boundary, read now (`hurry`). */
  z.object({ type: z.literal('hurry') }),
  /** End the turn once every tool call it is in has ended (`pause`). */
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('abort') }),
  z.object({ type: z.literal('shutdown') }),
  /** A name for the work, chosen by a person: the agent's session takes it too. */
  z.object({ type: z.literal('name'), title: z.string() }),
  /** How hard to think from the next turn on, for this session only. */
  z.object({ type: z.literal('thinking'), level: z.string() }),
  /** Switch the model the agent is running on, for this session only. */
  z.object({ type: z.literal('model'), provider: z.string().default(''), id: z.string() }),
  z.object({
    type: z.literal('retune'),
    operation: z.string(),
    deadline: z.number(),
    sessionId: z.string(),
    from: z.string(),
    fromThinking: z.string().nullable(),
    provider: z.string(),
    id: z.string(),
    thinking: z.string().nullable(),
    note: z.string(),
  }),
  /** What an extension tool the agent called answered. */
  z.object({
    type: z.literal('extension_result'),
    callId: z.string(),
    ok: z.boolean(),
    text: z.string(),
  }),
])
export type WorkerCommand = z.infer<typeof WorkerCommand>
export type Retune = Omit<Extract<WorkerCommand, { type: 'retune' }>, 'type'>
export type Retuned = Extract<WorkerSignal, { type: 'retuned' }>

/** Environment a supervised agent is started with. */
export const WORKER_ENV = {
  socket: 'TADE_RUN_SOCKET',
  run: 'TADE_RUN_ID',
  task: 'TADE_TASK_ID',
  /**
   * Whether tool calls are gated. The agent has to be told, because what it
   * should do when Tade is unreachable depends on the answer: under `bypass`
   * nothing was ever going to be held, so it carries on; under `policy` a
   * gate that cannot be asked has to refuse.
   */
  approvals: 'TADE_APPROVALS',
  /**
   * The company a thread's agent is one of (`@tade/core`'s `Sender.of`): its requests go to
   * that company's accounts alone. Absent for a task's agent, whose project says it.
   */
  company: 'TADE_THREAD_OF',
  /** Where the list of Tade's extension tools for this agent is. */
  tools: 'TADE_EXTENSION_TOOLS',
  /** The name a person gave the work, which the agent's session takes when it has none. */
  title: 'TADE_TITLE',
  /** What the work is called where nobody named it (`WorkerSpec.called`): the session's name until one is chosen. */
  called: 'TADE_CALLED',
  /**
   * The folders no recursive read of its `bash` may start at or above
   * (`@tade/core`'s `search-fence.ts`, `fenceSaid`): the whole disk, the home
   * folder, the cloud folders and every other project's. Declared by Tade,
   * which knows the projects; a harness whose shell holds it reads it here.
   */
  fence: 'TADE_SEARCH_FENCE',
  /**
   * Its project's shared build folder, for its `bash` (`@tade/core`'s
   * `shared-builds.ts`, `buildsPrelude`): which tools are handed it, with
   * what option, and the lock a build waits for. Declared by Tade, which
   * knows the project; a harness whose shell holds it reads it here.
   */
  builds: 'TADE_SHARED_BUILDS',
} as const

/** The program that ends a headless harness when Tade is gone. */
export const REAPER_PATH = fileURLToPath(new URL('./reaper.ts', import.meta.url))

/**
 * Wrap a launch so it cannot outlive Tade.
 *
 * For `start()` only: an agent in a lane is meant to carry on without us —
 * that is what a driver whose lanes detach is for — but the one Tade draws
 * itself has no lane to carry on in, and nobody could find it again.
 */
export function reaped(
  launch: LaunchSpec | { command: string; args: string[] },
  watching = process.pid,
) {
  return {
    ...launch,
    command: lastingNode(),
    args: [REAPER_PATH, String(watching), launch.command, ...launch.args],
  }
}

/** A picture sent with an instruction: a screenshot, usually. */
export interface WorkerImage {
  /** The bytes, base64. */
  data: string
  mimeType: string
}

export interface WorkerCapabilities {
  /** Can hold a tool call until a decision arrives. Without this there are no reliable approvals. */
  permissionGate: boolean
  /** A message delivered into the turn that is running. */
  steer: Support
  /** A message delivered once the turn that is running ends. */
  queue: Support
  /** Stopping the turn in flight, leaving the agent alive. */
  abort: Support
  /** Changing the model this agent runs on. */
  model: Support
  /**
   * Moving to a route's fallback model (`WorkerSpec.fallback`) when the one
   * it is on refuses on content policy, and on no other failure. Absent is
   * `none`: a route that names a fallback for a harness that declares nothing
   * is a wish nothing reads, so Tade does not hand it one.
   *
   * Declared rather than sniffed (R3), and the support word says when it
   * applies: `live` re-sends the refused request on the fallback, `idle`
   * applies from the next turn because the harness fixes a request's model
   * when it is prepared — pi-durable cannot switch model mid-turn, and a
   * content-policy refusal ends the turn rather than retrying it, so the
   * refused request is never re-sent. Where it is not `live`, `why` says so.
   */
  refusalFallback?: Support
  /** Changing how hard it thinks. */
  thinking: Support
  /** The levels it can be told, least to most: a level outside them is never offered. */
  thinkingLevels: readonly ThinkingLevel[]
  /** Giving its session a name a person chose. */
  rename: Support
  images: ImageSupport
  /** Renders its own interface in a lane. */
  visibleUi: boolean
  /** Can come back to a conversation it had, by the same command line. */
  resume: boolean
  /**
   * A conversation it comes back to is still on the model and thinking level
   * it was on. Where it is not, Tade says them again at every launch, from
   * what the journal last heard the agent run on.
   */
  resumeKeeps: boolean
  /**
   * Its agent carries on a turn the machine cut off under it, once it is told
   * to: a laptop that slept mid-reply, a network that went, a provider that
   * hung up part way through.
   *
   * Not the same question as `resume`, which is about coming back to a
   * conversation whose process has gone. This one is about a process that is
   * still sitting there with half a turn behind it — the commonest way an
   * agent stops without anybody noticing, and the one a harness is the only
   * thing that can answer for. Declared rather than assumed, because a
   * harness whose cut-off turn cannot be picked up must not be nudged into
   * doing its work a second time: what happens for one that says no is that a
   * person is told, in the harness's own `why`.
   */
  continues: boolean
  /**
   * Can say what its agent left running past the end of a turn — a command, a
   * helper, a wakeup — that wakes it again (the `background` signal). Between
   * turns with any of it outstanding an agent is working, not waiting on you;
   * where this is false, an agent between turns is always read as waiting.
   */
  background: boolean
  /**
   * Its agent can say its task is finished (the `done` signal). Without it, a
   * task's rule cannot be `said`: nothing would ever say it.
   */
  done: boolean
  /**
   * Says what a person typed to its agent in its own lane, told apart from
   * what Tade typed there (the `typed_in_lane` signal). Absent is no: its
   * agent is told to say so itself instead (`tade_person_answered`), because
   * otherwise an answer given there never reaches the orchestrator.
   */
  typed?: boolean
  /** Loads an extension's native modules for this harness (`WorkerExtras.extensions`). */
  nativeExtensions: boolean
  /** Loads an extension's skills (`WorkerExtras.skills`). */
  skills: boolean
  /** Can call Tade's extension tools (`WorkerExtras.tools`). */
  tools: boolean
  /** Can be given MCP servers to call (`WorkerExtras.mcp`). */
  mcp: boolean
  /**
   * Can be run as a child of Tade's own process, under Tade's protocol rather
   * than its own interface (`start`). What the thing you talk to needs: Tade
   * draws that conversation itself.
   */
  headless: boolean
  /**
   * Can be run with none of its own tools — no shell, no files, nothing of the
   * harness's own — and only the ones Tade hands it (`WorkerSpec.ownTools`):
   * what a server's orchestrator runs as, which reads code only by starting an
   * agent (design §4.2).
   */
  withoutOwnTools: boolean
  /**
   * What its spend is worth: dollars the harness priced exactly, its own
   * estimate, or none — and how much it can say about a plan's windows, which
   * is the number that matters on a subscription, where money means nothing.
   *
   * `limits` is declared rather than sniffed and is about *when* an answer can
   * exist at all: a harness whose agents report it as they run has nothing to
   * say until one has, and that is not the same as nothing being used.
   */
  spend: { usd: 'exact' | 'estimate' | 'none'; tokens: boolean; limits: LimitsSupport }
  /**
   * Can be run as more than one account on one machine — each its own
   * sign-in, kept apart — so agents on two of them can work at once.
   */
  accounts: boolean
  /**
   * Summarising a conversation Tade runs headless (`start`) — the one you talk
   * to — so its context has room again, **keeping its session**: the same id,
   * the same conversation, only shorter. `idle` is between turns, which is
   * the only time Tade asks; `none` says why in `why.compact`.
   */
  compact: Support
  /**
   * A conversation Tade runs headless and comes back to is declared what it
   * was **first** told — its instructions and its tools — rather than what
   * this launch passes, until it is compacted. Where it does, a changed note,
   * instruction or tool never reaches the model by starting it again, and only
   * a compaction does (`why.pins` says what it pins).
   */
  pins: boolean
  /**
   * Gives each session a temporary folder of its own, and the adapter can say
   * exactly which one (`scratch`). What its task leaves there goes when the
   * task is removed. One that keeps none, or one it shares between sessions,
   * says so in `why.scratch`: a shared folder is never one task's to delete.
   */
  scratch: boolean
  /**
   * What its record says of an agent's own words and work, kind by kind
   * (`work`): each it cannot say is a sentence in `why`, as `work.<kind>`, so
   * a page that draws no list says why there is none.
   */
  work: WorkSupport
  /**
   * Whether it reads a message beginning with "/" as one of its own commands,
   * and which of those a steer may run on purpose (`/compact`): null where a
   * message is always words. An opening is always said as words, and a steer
   * naming anything else is too (`steeredWords`, `words.ts`) — so the list is
   * what a person would send on purpose, never everything the harness has.
   */
  commands: readonly string[] | null
  /**
   * The sentence a person sees beside something this harness does only partly
   * or not at all, in its own words. Every feature that is not `live` (or
   * `true`) says why: whatever reaches a person is a sentence somebody wrote.
   */
  why: Partial<Record<HarnessFeature, string>>
}

/** What a tool does to the world, as its harness knows it: the policy judges by this. */
export type { ToolEffect }

/** What a task's agent has spent, from the harness's own record rather than what it reported. */
export interface HarnessSpend extends SessionUsage {
  /** How many priced entries were counted, so "none yet" is distinguishable. */
  messages: number
  /** The model its last reply ran on. */
  model: string | null
}

export function noHarnessSpend(): HarnessSpend {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
    messages: 0,
    model: null,
  }
}

/** US dollars per million tokens, as a harness's catalog prices a model. */
export interface ModelPrice {
  input: number
  output: number
  /** Reading back what was cached, which is most of what a long session reads. */
  cacheRead: number
  cacheWrite: number
}

/** A model a harness offers, as it names it. */
export interface HarnessModel {
  /** `provider/id`: what goes in the config. */
  id: string
  provider: string
  /** The human name, where the harness gives one. */
  name: string
  /** What the account it was asked of runs where nobody chooses. */
  default?: true
  /** Whether a subscription pays for this provider, declared by the harness rather than inferred by a surface. */
  subscription?: boolean
  price?: ModelPrice
  /** How many tokens it can hold, where the harness says. */
  contextWindow?: number
  /**
   * Thinking levels this model supports, least to most, from its catalog
   * entry. Absent where the catalog does not say, in which case the harness's
   * own `capabilities.thinkingLevels` stand.
   */
  thinkingLevels?: readonly ThinkingLevel[]
  /** Whose it is and what for, where a project's links say what may be offered; absent elsewhere. */
  link?: ModelLink
}

/** One of a project's linked models, as a list of them shows it. */
export interface ModelLink {
  /** The account it is on, as it is called: what the list is grouped by. */
  account: string
  /** The work it is for, in words: `heavy`, `easy, normal`. */
  use: string
  /** On the account the agent it is offered to runs as. */
  here: boolean
  /** Why it cannot be chosen now. */
  off?: string
}

/**
 * What one harness offers to run, asked of it: never a list gathered from
 * anywhere else.
 *
 * A model is resolved by the harness it is for and never handed across, so
 * "none" here is an answer about *this* harness — and the honest thing to
 * show then is why, not somebody else's catalog. `harness` is on it because
 * whoever draws the list says whose it is.
 */
export interface HarnessModels {
  /** The harness that was asked, as the registry names it. */
  harness: string
  models: readonly HarnessModel[]
  /**
   * Why there are none, in the harness's own words — written to follow the
   * harness's name, as every `why` is. Null when it offered some.
   */
  why: string | null
  /** The account that was asked: null for the harness's own sign-in, absent where it keeps no list per account. */
  account?: string | null
  /** Only what a project links, over several accounts: never what one account has. */
  linked?: true
  /** What is wrong with that account's list — never read, or its last refresh failed — in words. */
  trouble?: string
}

/**
 * Ask a harness what it runs. It never throws: one that cannot say comes back
 * with nothing and the sentence it declared for exactly that (`why.models`),
 * which is what a person reads in place of a list.
 */
export async function modelsOffered(adapter: WorkerAdapter): Promise<HarnessModels> {
  const models = await adapter.models().catch(() => [])
  const list = adapter.modelList?.()
  const trouble = modelListTrouble(list, Date.now())
  const from = {
    harness: adapter.id,
    ...(list ? { account: list.account } : {}),
    ...(trouble ? { trouble } : {}),
  }
  if (models.length > 0) return { ...from, models, why: null }
  return {
    ...from,
    models: [],
    why: adapter.capabilities.why.models ?? 'could not say which models it runs',
  }
}

/** A model someone named, found among what a harness offers — or what to ask them. */
export type ModelFound =
  | { ok: true; provider: string; id: string }
  /** `gone`: it names one model outright, and the account was read and does not have it. */
  | { ok: false; reason: string; gone?: true }

/** A configured model as an account can run it, or why it cannot, in words. */
export type ModelSettled =
  { ok: true; model: WorkerModel | undefined } | { ok: false; reason: string; gone?: true }

/**
 * Which account a harness runs as: its own default when absent. Where the
 * harness keeps that account's sign-in and state, and how it pays. The
 * adapter is given it and never holds a credential: a key is read at the
 * moment it is needed by the command in `key`, from wherever it is kept.
 */
export interface HarnessAccount {
  name: string
  /** The folder the harness keeps this account in. */
  dir: string
  /**
   * That folder is the person's own rather than one Tade made: nothing is made,
   * linked or taken away in it, and what it tells an agent — its guide, its
   * skills, its plugins' — is told.
   */
  theirs?: true
  /**
   * Signed in to a plan through the harness's own sign-in, paid for with an API key, or an
   * OpenAI-compatible server of the person's own (`core/src/endpoint.ts`).
   */
  kind: AccountKind
  /** For an API key: a shell command that prints it. Never the key itself. */
  key?: string
  /** For an endpoint: the home whose config says where it is and what is sent there, read at each request. */
  home?: string
}

/** Who a harness is signed in as, as it says. Never throws: what went wrong is `problem`. */
export interface AccountStatus {
  signedIn: boolean
  /** The address or name it is signed in as, where it says. */
  who: string | null
  /** The plan, where it says: `max`, `pro`, … */
  plan: string | null
  /** How: `claude.ai`, `api-key`, a provider's name. */
  method: string | null
  problem: string | null
  /**
   * When the sign-in itself runs out, in milliseconds, as the harness wrote it
   * down — not a token it renews by itself every few hours. Absent or null
   * where the harness keeps no such date, which is "cannot tell", never "never".
   */
  until?: number | null
}

/** A harness's own sign-in: what to run, and what the person is about to be asked, in its words. */
export interface SignIn {
  launch: LaunchSpec
  how: string
}

/**
 * Where a sign-in happens. A machine with no screen of its own — a server
 * reached over SSH — cannot open a browser for the person, so each harness
 * offers the sign-in it has for that: a code to paste back, or a code to enter
 * on another device.
 */
export interface SignInHere {
  /** Whether a browser opened here is one the person can see. */
  browser: boolean
}

/**
 * How much of a plan's limits are used, as the harness last said.
 *
 * Percentages of a rolling window and when that window starts over: what both
 * subscription harnesses are told by the service and neither counts itself.
 * Never money — a plan has no price per turn, and `Spend` is the other thing.
 *
 * Every window the service named, shortest first, each with how long it is.
 * It was a five-hour slot and a seven-day one, which is what Claude Code is
 * told; Codex names its windows in minutes, and a plan with one window of
 * thirty days went in the five-hour slot and was drawn as `5h` everywhere.
 */
export interface PlanLimits {
  at: number
  windows: readonly PlanLimitWindow[]
}

/** One of a plan's windows, as the service said it. */
export interface PlanLimitWindow {
  /** How long it is, in minutes. Zero where the service did not say. */
  minutes: number
  /** How much of it is used, 0 to 100. */
  used: number
  /** When it starts over. Zero where the service did not say. */
  resetsAt: number
}

/** Whether this harness can run here, and why not. Never throws. */
export interface HarnessProbe {
  ok: boolean
  /** The harness's own version, when it could say. */
  version: string | null
  /** What is wrong, in words someone can act on. Empty when ok. */
  problems: readonly string[]
}

export interface WorkerHandle {
  run: RunId
  task: TaskId
  sessionId: string | null
  startedAt: number
  /** Set when the worker renders into a lane the human can attach to. */
  lane: LaneId | null
  /** The harness it runs in, as the registry names it. */
  harness?: string
}

export type WorkerSignalListener = (signal: WorkerSignal) => void

/** Everything needed to run an agent somewhere we can see it. */
export interface LaunchSpec {
  command: string
  /**
   * How to run it, and how to come back to it: the same line either way,
   * because a harness that names its own session continues the conversation
   * it started. Safe to write down and launch again.
   */
  args: string[]
  env: Record<string, string>
  /**
   * What says the opening instruction, appended after `args` at launch and
   * nowhere else.
   *
   * Starting a conversation and coming back to one are not the same act. A
   * first prompt belongs to the first launch only, so it is kept apart from
   * the line that is written down: nothing that relaunches a lane from what
   * was stored can say the first instruction a second time.
   */
  opening?: string[]
}

export type StartCredential =
  | { kind: 'account-plan' }
  // Readiness alone does not identify payment. A verified key can still have unknown quota.
  | { kind: 'ready'; unknownQuota?: true; apiKey?: true }
  | { kind: 'blocked'; because: string }

export interface WorkerAdapter {
  readonly id: string
  readonly capabilities: WorkerCapabilities
  /** Resolve a model (including the harness default and aliases) without checking auth. */
  launchModel?(model: WorkerModel | undefined): WorkerModel | undefined
  /**
   * Its account has models of its own and reaches no other provider's, so a model chosen for the
   * machine's work (a route's, a size's) is none of its: it runs what the account says it does.
   */
  readonly ownModelsOnly?: boolean
  /** Check just the selected launch credential, without running a turn. */
  startCredential?(model: WorkerModel, cwd: string): Promise<StartCredential>
  /**
   * Why the account it was made for cannot run `model`, with what signs it in,
   * asked before an agent starts in a folder of the person's own: it is not
   * there, or not signed in. Null where it can, or where nothing could be told.
   */
  accountTrouble?(model: WorkerModel | undefined): Promise<string | null>
  /**
   * Whose sign-in carries `model`, where that is not the account it was made
   * for: a provider signed in on this machine by itself. Null where it is the account.
   */
  carriedElsewhere?(model: WorkerModel | undefined): { provider: string } | null
  /**
   * The provider this harness reaches its models through, where reaching one
   * is a fact about the harness rather than a choice anybody makes. Null where
   * the harness routes — Pi Durable reaches whatever it is pointed at — and there what the route asked for is what it got.
   *
   * Declared, because what a run was is written down and never read out of a
   * model's name. A route is a *wish*: `workers.routes.default.provider` said
   * `openrouter` beside `harness: claude-code`, and every Claude Code run in
   * this machine's journal was filed under a router it cannot reach.
   */
  readonly provider: string | null
  /**
   * The programs this harness needs on the machine, and how to ask each its
   * version. `probe` says whether the one here can run; this says what it is
   * and how to see it, so keeping it current never means knowing at a call
   * site that pi comes from npm.
   */
  readonly programs?: readonly RequiredProgram[]

  /**
   * The folders this harness keeps its agents' conversations in, absolute —
   * for the account it was made for. What a backup of this
   * machine keeps beside Tade's home (`backupPaths`), so an agent restored on
   * another one picks its conversation back up. Read off how it was made, no
   * I/O: a folder not made yet is still the answer. Absent where it keeps none
   * Tade can name.
   */
  records?(): readonly string[]

  /** Whether the harness is installed and can run here, and what to do if not. */
  probe(): Promise<HarnessProbe>
  /**
   * What a tool of this harness does, by the name the agent calls it. The
   * policy asks this rather than knowing any harness's tool names.
   */
  effectOf(tool: string): ToolEffect
  /**
   * The conversation a task's agent talks in, as the harness names it. Two
   * tasks with the same key would share one conversation, which is why a
   * task's name is never used twice.
   */
  conversationKey(task: TaskId): string
  /** Whether a task's agent has a conversation to come back to, which the harness keeps. */
  hasConversation(task: TaskId, cwd: string): Promise<boolean>
  /** What a task's agent has spent, from the harness's own record. Nothing spent when it has none. */
  spent(task: TaskId, cwd: string): Promise<HarnessSpend>
  /**
   * A page of what was said in a task's conversation, read out of the
   * harness's own record from its newest end (`historyIn`), so a surface that
   * draws the conversation itself can show it again after a restart. Nothing
   * recorded, or nothing it recognises, is an empty page; a record that is
   * there and could not be read throws, because that is not an empty one.
   */
  history(task: TaskId, cwd: string, ask: HistoryAsk): Promise<HistoryPage>
  /**
   * The whole of what one call in a task's conversation answered, read out of
   * the same record by the call's id (`answerIn`) — never cut, because a page
   * of `history` holds only the start of each and this is what a person reads
   * when they open one. Null where no answer to it was recorded; a record that
   * is there and could not be read throws.
   */
  callAnswer(task: TaskId, cwd: string, call: string): Promise<ToolAnswer | null>
  /**
   * An agent's own words and work as numbered events, a page before or after a
   * number (`work.ts`), out of the same record: read by position and never
   * whole, with nothing kept to make a number. Only kinds it declares
   * (`capabilities.work`) are in it. No record is no events; one that is there
   * and could not be read throws.
   */
  work(task: TaskId, cwd: string, ask: WorkAsk): Promise<WorkPage>
  /**
   * The events of the same record that have every word asked for in what was
   * said or done (`foundBy`), newest first and at most `limit`, numbered as
   * `work` numbers them: never what a command printed (`FOUND_KINDS`). Read
   * bounded, never whole. No record is none; one that could not be read throws.
   */
  findWork(task: TaskId, cwd: string, ask: WorkFind): Promise<WorkEvent[]>
  /**
   * The helpers a task's agent started whose own work can be read, newest
   * first and at most `THREADS_LISTED`: each is a `thread` for `work`. None
   * where `capabilities.work.helpers` is false.
   */
  workThreads(task: TaskId, cwd: string): Promise<WorkThread[]>
  /**
   * The files a task's agent wrote, each with when it last did, out of the
   * harness's own record — the same files its `tool_call`s say they write
   * (`writes`), read back so whose an uncommitted file is survives a restart.
   * Nothing where there is no record; one that could not be read throws.
   * Absent where the harness cannot say.
   */
  wrote?(task: TaskId, cwd: string): Promise<{ path: string; at: number }[]>
  /**
   * The conversations this harness keeps for a folder, newest first and at
   * most `SESSIONS_LISTED`: what a person could pick up again there. Read out
   * of its own record by the harness itself — nothing reads another harness's
   * store — and each of `tasks` whose conversation is among them is named on
   * it, since how a task's conversation is named is the harness's to know. A
   * harness that cannot come back to a conversation (`capabilities.resume`)
   * answers nothing. A folder it has none for is nothing too; a record that
   * is there and could not be read throws, because that is not an empty one.
   */
  sessions(cwd: string, tasks: readonly TaskId[]): Promise<HarnessSession[]>
  /**
   * Have a task's agent carry on one of the conversations `sessions` listed,
   * rather than start its own: its next launch in `cwd` comes back to it.
   * False when there was no such conversation there, or the harness cannot.
   */
  carrySession(session: string, task: TaskId, cwd: string): Promise<boolean>
  /** The models an agent of this harness can be started on, as it offers them. */
  models(): Promise<HarnessModel[]>
  /** A model said the way people say it — "opus 5" — among this harness's. */
  resolveModel(said: string): Promise<ModelFound>
  /**
   * The models of the account it was made for, as that account last said them
   * (`AccountModels`), off what is kept: it asks nobody. Absent, or null, where
   * it keeps no list per account.
   */
  modelList?(): AccountModels | null
  /**
   * Ask the account for its models now, without a model turn, and keep them.
   * Never throws: one that did not answer keeps the list it had, with why.
   */
  refreshModels?(): Promise<AccountModels | null>
  /**
   * A configured model as this account runs it — `opus` is the newest it has —
   * asked before an agent starts. One the account does not have is a reason
   * and what it has, never another model.
   */
  settleModel?(model: WorkerModel | undefined): Promise<ModelSettled>
  /** Who this harness is signed in as, for the account it was made for. */
  account(): Promise<AccountStatus>
  /**
   * What to run, in a terminal a person can see, to sign in: the harness's
   * own sign-in, so credentials go where the harness keeps them and never
   * pass through Tade. Null when it has none to offer. Where no browser can be
   * opened for the person (`here.browser`), the sign-in the harness has for a
   * machine with no screen, said in words that fit it. `here` is this
   * process's own answer (`signInHere`) when nobody passes one.
   */
  signIn(here?: SignInHere): SignIn | null
  /** Sign this account out, as the harness does it. */
  signOut(): Promise<void>
  /**
   * How much of its plan this account has used, when an agent last said.
   *
   * Reads what is already held and asks nobody: the window draws this on its
   * own beat. Null is the honest answer whenever nothing has said, and a
   * harness whose `spend.limits` is `none` always answers it.
   */
  limits(): PlanLimits | null
  /**
   * Ask the service how much of this account's plan is used, without running
   * any work, and hold the answer for `limits()`. Only a harness whose
   * `spend.limits` is `anytime` can; any other answers null at once. Null too
   * where no answer came within `timeoutMs` — never a throw, never a guess.
   */
  askLimits(timeoutMs: number): Promise<PlanLimits | null>
  /**
   * Make this account's folder ready to sign in to: made, and — with `share`
   * — given its owner's own settings, skills and plugins, so the second
   * account works like the first. Only for a harness with `accounts`.
   */
  prepareAccount(share: boolean): Promise<void>
  /**
   * Carry a task's conversation to another account of the same harness, so
   * its agent goes on there rather than starting over. False when there was
   * none to carry, or the harness cannot.
   */
  carryConversation(task: TaskId, cwd: string, to: WorkerAdapter): Promise<boolean>
  /**
   * The conversation a task's agent is driven headless in, as a record Tade
   * can name — what the orchestrator going fresh measures (`recordBytes`).
   * Absent where the harness keeps none Tade can read.
   */
  readonly conversation?: ConversationRecord
  /**
   * What this harness leaves on the disk past an agent, for the disk sweep to
   * find (`@tade/workbench`'s `sweep.ts`): every session's temporary folder,
   * and the files a task's conversation is kept in. Absent where it leaves
   * nothing Tade can name — a harness whose conversations are rows in a
   * database of its own, not files — and present wherever `capabilities.scratch` is.
   */
  readonly leftovers?: HarnessLeftovers
  /**
   * Take away what this harness wrote for each of these runs so that a line
   * could launch it — settings, instructions, the pictures it was pointed at —
   * and never a conversation, which is a task's and not a run's. Asked only of
   * runs nothing can launch again, whose task is gone; a run it wrote nothing
   * for, or launched in another harness, is nothing to take away. The runs it
   * removed something for.
   */
  forgetRuns(runs: readonly RunId[]): Promise<RunId[]>
  /**
   * Take away the record **Tade itself** keeps of a task's conversation, once
   * the task is gone — kept compressed in the harness's archive where `archive`
   * is asked and it has one (`archived`), so it can still be read. False where
   * there is none, which is every harness that keeps its own: what a harness
   * wrote is the harness's, and never touched.
   */
  forgetRecord(task: TaskId, how?: { archive: boolean }): Promise<boolean>
  /**
   * Set a task's saved conversation aside so its next start opens a new one: kept whole beside
   * the others, readable and never deleted, under a name of its own (what it answers), while the
   * task keeps its branch and work. What "Start fresh" is, for a conversation that cannot be
   * resumed. Null where there was none to set aside. Absent where the harness keeps its own
   * conversations and cannot start a task over without them.
   */
  setAside?(task: TaskId): Promise<string | null>
  /**
   * Every conversation of a removed task this harness keeps archived, for the
   * disk sweep to let go of by age and size. Absent where it archives none.
   */
  archived?(): Promise<ArchivedConversation[]>
  /**
   * The temporary folder this harness gave a task's session in `cwd`, and no
   * other session: its real path, every link above it followed, and itself a
   * folder and never a link. Null where there is none on this machine, and
   * always where `capabilities.scratch` is false. Asked while `cwd` is still
   * there, since the name may be made from it. Throws where what is in its
   * place is not that folder — a link, somebody else's — or could not be looked
   * at: the workbench deletes what this names (`settleScratch`), so it is
   * never a guess and never a parent other sessions share.
   */
  scratch(task: TaskId, cwd: string): Promise<string | null>

  /**
   * How to run this agent in a lane. Tade places the process — that is the
   * driver's job — so the adapter only says what to run.
   *
   * An opening prompt comes back in `opening`, never in `args`: what is
   * written down has to be the line that reattaches, not the one that starts
   * a conversation over.
   */
  launchSpec(spec: WorkerSpec): LaunchSpec
  /**
   * Be ready for an agent that is about to be launched: open whatever channel
   * it reports back over, so signals and approvals work from the first turn.
   * Pairs with `launchSpec`. Or take back one that was already running when
   * the window opened (`alreadyRunning`), and say what it missed.
   */
  supervise(spec: WorkerSpec): Promise<WorkerHandle>
  /**
   * Run the agent headless, under our own protocol, as a child of this
   * process. For an agent whose interface Tade draws itself — the
   * orchestrator — never for work you are meant to watch.
   */
  start(spec: WorkerSpec): Promise<WorkerHandle>
  /**
   * Send an instruction. One sent while the agent is in the middle of a turn
   * goes into that turn (`steer`, unless said) or waits for it to end (`queue`)
   * — never refused for arriving at a busy moment. `skill` as for `steer`.
   */
  prompt(
    run: RunId,
    message: string,
    images?: readonly WorkerImage[],
    opts?: { whenBusy?: 'steer' | 'queue'; skill?: SkillSaid },
  ): Promise<void>
  /**
   * Deliver a message into the current turn. `now`: stop the turn and say it
   * at once, so it is read now rather than at the turn's next boundary — a
   * harness that cannot steer past a boundary takes it as a plain steer.
   * `skill`: the one the message calls, sent under its words (`withSkill`).
   * `images`: pictures sent with it, as `prompt`'s are — a harness that reads them by path
   * writes each where its agent opens it and names it under the words (`promptWithImages`).
   * `aside`: news and no answer — where the agent waits on a question it asked, it is read
   * after the answer rather than taken for it.
   */
  steer(
    run: RunId,
    message: string,
    opts?: {
      now?: boolean
      skill?: SkillSaid
      images?: readonly WorkerImage[]
      aside?: boolean
    },
  ): Promise<void>
  /**
   * The skills a person may invoke by name in this run's conversation: those of the projects in
   * `cwds`, of the account it runs as, and what Tade launched it with. One that cannot be used
   * says why (`off`). Absent where a harness takes none.
   *
   * Asked of a run that has not started too, and never starts one: `handed` is then what it
   * would be launched with, in place of what an earlier launch was.
   */
  skills?(run: RunId, cwds: readonly string[], handed?: readonly string[]): Promise<SkillFound[]>
  /**
   * What was steered and is still waiting for the turn's next boundary, read
   * now: the turn stopped and those words said, as `steer`'s `now` would have
   * — ctrl+enter on an empty box. Nothing waiting, nothing happens. Absent
   * where a harness holds nothing back to hurry, and it throws its own words
   * where it cannot.
   */
  hurry?(run: RunId): Promise<void>
  /**
   * End the turn at its next boundary: once every tool call it is in has ended
   * and before the model is asked again, never by stopping one. The
   * conversation is kept, and anything said to it next carries on from there;
   * said before the boundary, it calls the pause off. Between turns, nothing
   * happens. Absent where a harness has no such boundary.
   */
  pause?(run: RunId): Promise<void>
  /** Deliver a message after the current turn finishes. */
  queue(run: RunId, message: string): Promise<void>
  /**
   * Why words must not be put straight into this task's lane, past the
   * adapter, or null where they may: asked before that fallback, of a harness
   * whose lane can hold something words would answer by mistake.
   */
  whyNotTyped?(task: string): Promise<string | null>
  /**
   * Words still kept for a run that is being let go of, in order, given up:
   * none of them is said after this. `typed` where one may have been already.
   */
  takeUnsent?(run: RunId): readonly { words: string; typed: boolean }[]
  /**
   * How many messages sent to a run are not in its agent's conversation yet:
   * its task is not finished while any are (`task_done` waits). Only from a
   * harness that can tell; absent is none it knows of.
   */
  unread?(run: RunId): number
  /** Answer a pending `permission_request`. */
  decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void>
  /** Answer an `extension_call` with what the tool said. */
  answer(run: RunId, callId: string, result: { ok: boolean; text: string }): Promise<void>
  setModel(run: RunId, model: WorkerModel): Promise<void>
  /** How hard to think from the next turn on, for this session. */
  setThinking(run: RunId, level: ThinkingLevel): Promise<void>
  /** What a run is actually thinking with, as the harness says. Null until it has said. */
  modelOf(run: RunId): Promise<WorkerModel | null>
  /** Acknowledge an idle model + thinking change on the same conversation; absent where unsupported. */
  retune?(run: RunId, change: Retune): Promise<Retuned>
  /** Give the agent's work a name a person chose; the harness's own session takes it too. */
  name(run: RunId, title: string): Promise<void>
  /** Stop the current turn, leaving the run alive. */
  abort(run: RunId): Promise<void>
  /**
   * Summarise a headless run's conversation so far, keeping its session
   * (`capabilities.compact`). Asked between turns; resolves once it is done,
   * having said how full the context is now (`context`), and throws the
   * harness's own words where it cannot or it failed.
   */
  compact(run: RunId): Promise<void>
  stop(run: RunId): Promise<void>
  onSignal(run: RunId, listener: WorkerSignalListener): Unsubscribe
  list(): Promise<WorkerHandle[]>
  /**
   * The runs of the agents this harness keeps working whether or not a lane
   * or a window is open on them — an agent host's — asked of it, not of this
   * process; null where it could not look. Absent where an agent lives no
   * longer than its lane, so its lane being alive is the answer.
   */
  held?(): Promise<string[] | null>
  /**
   * Let go of every agent without ending it: close the channels, leave the
   * work running. This is the window closing, and under a driver whose lanes
   * outlive it the agents carry on — so this must never say `shutdown` to one.
   */
  detach(): Promise<void>
  /** End every agent we are running, and release everything. */
  shutdown(): Promise<void>
}

/**
 * Where a harness keeps a task's conversation (`WorkerAdapter.conversation`),
 * named so Tade can measure it — the orchestrator going fresh reads its size
 * (`recordBytes`). Read and written only by the harness itself.
 */
export interface ConversationRecord {
  /** Where a task's record is on this machine for `cwd`, whether or not there is one yet. */
  recordFor(task: TaskId, cwd: string): Promise<string>
}

/** A removed task's conversation, kept compressed by its harness. */
export interface ArchivedConversation {
  /** Its conversation key (`conversationKey`). */
  key: string
  /** The file, inside the harness's own folders (`records`). */
  path: string
  bytes: number
  /** When it was archived, in ms. */
  at: number
}

/** A temporary folder a harness gave one session, as the disk sweep sees it. */
export interface ScratchSession {
  /** The folder, by its real path: one session's alone, never a parent others share. */
  folder: string
  /** The session it is named for, as `conversationKey` answers for a task's. */
  session: string
  /** The newest moment anything near its top changed, in ms. */
  touched: number
  /** The harness's own records say a process of its is in this session now. */
  live: boolean
}

export interface HarnessLeftovers {
  /**
   * Every session's temporary folder on this machine, live ones included,
   * and none where `capabilities.scratch` is false —
   * which of them may go is the sweep's to decide, and `live` is one of the
   * things it decides by. Throws where the place they are kept could not be
   * read: nothing found is never what a look that failed says.
   */
  scratches(): Promise<ScratchSession[]>
  /**
   * The files and folders a task's conversation is kept in, on this machine,
   * wherever it worked: none where there are none. Only ever inside the
   * harness's own folders (`records`), so archiving or deleting what this names
   * can never reach a project.
   */
  conversationFiles(task: TaskId): Promise<string[]>
}

export class WorkerNotFoundError extends Error {
  readonly code = 'WORKER_NOT_FOUND'
  constructor(run: string) {
    super(`no such run: ${run}`)
    this.name = 'WorkerNotFoundError'
  }
}

/** Words that were not said to an agent, because saying them could do harm. Never said another way instead. */
export class WorkerRefusedError extends Error {
  readonly code = 'WORKER_REFUSED'
  constructor(why: string) {
    super(why)
    this.name = 'WorkerRefusedError'
  }
}

export class PermissionNotPendingError extends Error {
  readonly code = 'PERMISSION_NOT_PENDING'
  constructor(requestId: string) {
    super(`no pending permission request: ${requestId}`)
    this.name = 'PermissionNotPendingError'
  }
}
