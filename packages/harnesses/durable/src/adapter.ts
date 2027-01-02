import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import {
  type AccountModels,
  DEFAULT_THINKING,
  ENDPOINT,
  endpointAccount,
  inJob,
  lastingNode,
  modelOf,
  neverRead,
  type RequiredProgram,
  signInSaid,
  type TaskId,
  THINKING_LEVELS,
  type ThinkingLevel,
  type ToolEffect,
  thinkingWithin,
  type Unsubscribe,
} from '@tade/core'
import {
  type AccountStatus,
  type ArchivedConversation,
  type ConversationRecord,
  endHeadless,
  forgetRunFiles,
  type HarnessAccount,
  type HarnessModel,
  type HarnessProbe,
  type HarnessSession,
  type HarnessSpend,
  type HistoryAsk,
  type HistoryPage,
  identityOf,
  type LaunchSpec,
  type ModelFound,
  type ModelSettled,
  NO_HISTORY,
  NO_WORK,
  openingWords,
  type PermissionDecision,
  PermissionNotPendingError,
  type PlanLimits,
  promptWithImages,
  type Retune,
  type Retuned,
  type RunId,
  reaped,
  SignalChannel,
  type SignIn,
  type SignInHere,
  type SkillFound,
  type SkillSaid,
  type StartCredential,
  steeredWords,
  type ToolAnswer,
  WORKER_ENV,
  type WorkAsk,
  type WorkEvent,
  type WorkerAdapter,
  type WorkerCapabilities,
  type WorkerCommand,
  type WorkerHandle,
  type WorkerImage,
  type WorkerModel,
  WorkerNotFoundError,
  WorkerRefusedError,
  type WorkerSignal,
  type WorkerSignalListener,
  type WorkerSpec,
  type WorkFind,
  type WorkPage,
  type WorkThread,
  withoutSkill,
  withSkill,
} from '@tade/harnesses-core'
import { AccountList } from './account-list.ts'
import { type Catalog, catalogFor } from './catalog.ts'
import { type ClaudeNamed, claudeNamed, placeClaude } from './claude-named.ts'
import { ClaudeSignIn } from './claude-sign-in.ts'
import { askEndpoint, endpointStatus, placeEndpoint } from './endpoint.ts'
import { profileName } from './folder-block.ts'
import { hostPaths, type LaneToHost } from './host-wire.ts'
import { endOnHost, gaveUpSaid, heldOnHost, reachHost } from './lane-view.ts'
import { DurableLaunch, Untold } from './launch.ts'
import { keptLimits, limitsIn, newer } from './limits.ts'
import {
  CLAUDE_CODE,
  FAMILIES,
  type ModelRef,
  type Offered,
  OPENAI_CODEX,
  refName,
  refOf,
  resolveSaid,
  SUBSCRIPTIONS,
  wanted,
} from './models.ts'
import { availableModels, credentials, supportedThinkingLevels } from './pi-models.ts'
import { skillsToCall } from './prompt.ts'
import {
  archiveConversation,
  archivedIn,
  conversationKey,
  DURABLE,
  forgetConversation,
  readableStore,
  setConversationAside,
  storePath,
  untoldPath,
} from './record.ts'
import { askStartCredential } from './start-credential.ts'
import {
  answerInStore,
  conversationInStore,
  historyInStore,
  limitsInStore,
  sessionInStore,
  spentInStore,
  wroteInStore,
} from './store-history.ts'
import { findInStore, SCHEMA, Store, workInStore } from './store-read.ts'
import { HeadlessOut, lineOf } from './wire.ts'

// Drives an agent on Pi Durable (`@earendil-works/pi-durable`): Earendil's durable harness, where
// every message, model turn and tool call is committed to storage before anything is shown, so
// an agent cut off mid-step carries on from the last one.
//
// What runs in the lane is Tade's own program (`lane.ts`), holding the Harness on the task's own
// store, standing where an agent's terminal would be. Claude is reached
// through the Claude Code a person is signed in to (pi-claude-code, vendored): the plan pays, and
// the account is the lane's `CLAUDE_CONFIG_DIR`, so a durable agent runs as whichever Claude Code
// account Tade picks for it — the same names, the same settings, the same moves. Everything else
// pi-ai reaches is signed in pi's own way (`auth.json`): Codex by a ChatGPT login, any key.

/**
 * What a durable agent's lane runs: a view onto the agent host (`view.ts`), which holds the agent,
 * so it works on when the window closes under any driver. Lanes launched before the host keep
 * the line they were written down with, `lane.ts`, which holds its agent itself.
 */
export const LANE_PATH = fileURLToPath(new URL('./view.ts', import.meta.url))
/** The orchestrator's: the same agent with no lane, as Tade's own child. */
export const HEADLESS_PATH = fileURLToPath(new URL('./headless.ts', import.meta.url))

export interface DurableAdapterOptions {
  /** Directory for per-run files, and where each task's store and record are kept. */
  runDir: string
  /** Where supervision sockets go; a short path, because a long one fails to bind. */
  socketDir?: string
  approvals?: 'bypass' | 'policy'
  /** The Claude Code account its agents run as: the harness's own sign-in when absent. */
  account?: HarnessAccount
  /**
   * Where each account's own list of models is kept (`AccountModels`), a file each. Absent for an
   * adapter that runs as no account, which is a box's: its models are its route's, and pi-ai's
   * catalog says them.
   */
  modelsDir?: string
  /** pi's sign-ins for every other provider: pi's own `auth.json` when absent. */
  auth?: string
  /** For tests: whose home Claude Code's own sign-in is found in. */
  home?: string
  env?: NodeJS.ProcessEnv
  onWarning?: (message: string) => void
  /** How long a steer waits for its lane to say it has the words (`RECEIVED_MS`). */
  receivedMs?: number
  /** How long a closing window waits for a host to take its agents (`HAND_MS`). */
  handMs?: number
  /**
   * Whether letting go (`detach`) hands the host the agents whose lanes had not reached it: on
   * for a window's agents, whose lanes end with it. Never for a box's, which would run on the
   * node's own host outside its box (`BOX_ENV`, said only in the lane's own environment).
   */
  handOver?: boolean
}

interface Run {
  handle: WorkerHandle
  spec: WorkerSpec
  /** A lane's supervision socket; null for a headless run, which talks over its pipes. */
  channel: SignalChannel | null
  /** A headless run: the process, and its requests waiting on a reply (`wire.ts`). */
  child: ChildProcess | null
  pending: Map<number, { resolve: () => void; reject: (err: Error) => void }>
  asked: number
  stderr: string
  model: string | null
  thinking: string | null
  /** Permission requests it is held on, so a decision for one it is not is refused. */
  held: Set<string>
  /** Its lane says when it has Tade's words (`received`): said first thing as it connects. */
  hears: boolean
  /**
   * What its lane will say to the host (`open`), until its agent has said anything: for a window
   * that closes before its lane reached the host (`detach`). Null for a headless run.
   */
  opens: Extract<LaneToHost, { type: 'open' }> | null
  /** Words for a lane's agent, by id, until they are in its conversation (`inbox.ts`). */
  words: Map<string, Words>
}

/** Words sent to a lane, from the moment they are asked for until its agent has them. */
interface Words {
  id: string
  type: 'steer' | 'queue'
  message: string
  /** A steer to be read now: the turn stopped for it (`Inbox.now`). */
  now: boolean
  /** News, never the answer to a question it waits on. */
  aside: boolean
  /** Written to the lane's socket. */
  posted: boolean
  /** The lane said it has them: owed until it says they are in the conversation. */
  received: boolean
  settle: ((err?: Error) => void) | null
  timer: NodeJS.Timeout | null
}

/**
 * How long a steer waits for its lane to say it has the words: its lane may still be starting,
 * and it dials Tade before it loads anything heavy, so this is the room a loaded machine needs.
 */
const RECEIVED_MS = 30_000

/** How long a closing window waits for the host to take the agents whose lanes had not reached it. */
const HAND_MS = 10_000

/**
 * How old a list may be before a name it does not have has it asked again: a model that came out
 * this morning is found, and a typo is not a process per call.
 */
const MISSED_MS = 10 * 60_000

/** How the policy reads pi's own tools: the same four every pi agent has. */
const EFFECTS: Readonly<Record<string, ToolEffect>> = {
  read: 'read',
  write: 'write',
  edit: 'write',
  bash: 'exec',
}

export class DurableAdapter implements WorkerAdapter {
  readonly id = DURABLE
  /** It routes: Claude through Claude Code, OpenAI through a ChatGPT login, anything by key. */
  readonly provider = null
  readonly capabilities: WorkerCapabilities = {
    permissionGate: true,
    steer: 'live',
    queue: 'live',
    abort: 'live',
    model: 'live',
    // From the next turn, not mid-turn: pi-durable fixes a request's model
    // when it is prepared, and a content-policy refusal ends the turn rather
    // than retrying it, so the refused request is never re-sent on the
    // fallback. The turn after it runs on the fallback, and its usage is
    // filed under the fallback's own provider and model.
    refusalFallback: 'idle',
    thinking: 'live',
    thinkingLevels: THINKING_LEVELS,
    rename: 'none',
    images: 'path',
    visibleUi: true,
    resume: true,
    resumeKeeps: true,
    continues: true,
    // Its lane is Tade's own program, so the line a person types on is ours to hear: what they
    // send there is said as `typed_in_lane`, and the agent needs no `tade_person_answered`.
    typed: true,
    background: false,
    done: true,
    nativeExtensions: true,
    skills: true,
    tools: true,
    mcp: false,
    headless: true,
    withoutOwnTools: true,
    commands: null,
    spend: { usd: 'estimate', tokens: true, limits: 'while-working' },
    accounts: true,
    compact: 'idle',
    pins: false,
    scratch: false,
    work: {
      messages: true,
      calls: true,
      thinking: true,
      helpers: false,
      todo: false,
      progress: false,
      // A question waits on its answer, which its result says (`ask.ts`).
      questions: true,
      parts: false,
      everyMs: 500,
    },
    why: {
      rename: 'names a conversation by its task, and keeps that name',
      refusalFallback:
        'moves to the route’s fallback model from the next turn, not mid-turn: pi-durable fixes a request’s model when the request is prepared, and a content-policy refusal ends the turn instead of retrying it, so the refused request is never re-sent on the fallback',
      images: 'is shown a picture as a file it is told about, which its read tool opens',
      background:
        'runs every command to its end inside the turn, so nothing it starts is left running after it',
      mcp: 'is handed no MCP servers to start itself: the tools of every MCP server you turn on reach it through Tade’s tool list, and each call is made by Tade',
      spend:
        'prices a turn by its model’s list price, and a plan’s turn — Claude Code, ChatGPT — at nothing, since a plan has no price per turn',
      limits:
        'hears a Claude Code plan’s windows with every answer, so there is nothing to say until one of its agents has replied',
      compact:
        'compacts only between turns when asked, and by itself as its context fills: an agent in a lane only by itself',
      pins: 'is told its instructions again at every start, and they reach the model from its next request',
      scratch:
        'gives a conversation no temporary folder of its own: its commands use the system’s, which is nobody’s to delete',
      'work.helpers': 'starts no helpers of its own',
      'work.todo': 'keeps no list of what there is to do',
      'work.progress': 'writes down what a call came to, not what it printed on the way',
      'work.parts':
        'hands over the words it is writing whole as far as they have got, a few times a second, rather than piece by piece',
    },
  }

  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'claude',
      title: 'Claude Code',
      why: 'reaching Claude on a Claude Code plan, for durable agents on a Claude model',
      versionArgs: ['--version'],
      install: {
        npm: '@anthropic-ai/claude-code',
        script: {
          darwin: 'curl -fsSL https://claude.ai/install.sh | bash',
          linux: 'curl -fsSL https://claude.ai/install.sh | bash',
          win32: 'irm https://claude.ai/install.ps1 | iex',
        },
      },
      optional: true,
      // pi-claude-code runs `claude -p` (vendor/pi-claude-code/claude-cli.ts), which bare mode
      // would stop reading the plan sign-in from.
      breaks: {
        log: 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md',
        words: [['--bare', 'bare mode'], ['default']],
        what: 'running `claude -p` in bare mode by default, which does not use your plan sign-in, so durable agents on a Claude Code plan may stop working',
      },
    },
  ]

  /** The Claude Code sign-in this adapter's agents run as: asked who it is, signed in, signed out. */
  private readonly claude: ClaudeSignIn
  /** Its account's own models; null for an adapter that runs as none (`modelsDir`). */
  private readonly kept: AccountList | null
  private asking: Promise<AccountModels> | null = null
  /** Why its account's models could not be read, once said; null while they can. */
  private listTrouble: string | null = null
  private readonly runs = new Map<string, Run>()
  private readonly listeners = new Map<string, Set<WorkerSignalListener>>()
  private readonly opts: DurableAdapterOptions & {
    socketDir: string
    approvals: 'bypass' | 'policy'
    onWarning: (message: string) => void
  }
  private planLimits: PlanLimits | null = null
  /** Whether the reading its agents kept has been read back once (`limits`). */
  private limitsRead = false

  constructor(opts: DurableAdapterOptions) {
    this.opts = {
      ...opts,
      socketDir: opts.socketDir ?? opts.runDir,
      approvals: opts.approvals ?? 'bypass',
      onWarning: opts.onWarning ?? (() => {}),
    }
    this.claude = new ClaudeSignIn({
      ...(opts.account ? { account: opts.account } : {}),
      ...(opts.onWarning ? { onWarning: opts.onWarning } : {}),
      ...(opts.home ? { home: opts.home } : {}),
      ...(opts.env ? { env: opts.env } : {}),
    })
    const name = opts.account?.name ?? null
    this.kept = opts.modelsDir
      ? new AccountList(
          join(opts.modelsDir, `${name ?? 'default'}.json`),
          name,
          this.opts.onWarning,
        )
      : null
  }

  /**
   * The store a conversation is, which Tade measures to go on fresh (`recordBytes`). Pi Durable
   * reads only what its context needs at a start and compacts by itself, so this is not what a
   * start reads whole, as it is for pi or Claude Code: it is a file that keeps every entry it ever
   * had, and past `FRESH_FROM_BYTES` the orchestrator goes on in the next store, told a summary.
   */
  readonly conversation: ConversationRecord = {
    recordFor: async (task) => storePath(this.opts.runDir, task),
  }

  /** Where it keeps its agents' conversations: every task's store and record. */
  records(): readonly string[] {
    return [join(this.opts.runDir, DURABLE)]
  }

  /**
   * It ships with Tade, so it can always run; Claude Code is what a Claude model needs, and is
   * asked about but never required — an agent on a ChatGPT plan or a key runs without it.
   */
  async probe(): Promise<HarnessProbe> {
    const claude = await this.claude.probe().catch(() => null)
    return {
      ok: true,
      version: claude?.version
        ? `Pi Durable 1.10.0, Claude Code ${claude.version}`
        : 'Pi Durable 1.10.0',
      problems: [],
    }
  }

  effectOf(tool: string): ToolEffect {
    return EFFECTS[tool] ?? 'other'
  }

  conversationKey(task: string): string {
    return conversationKey(task)
  }

  // Every reader below reads the task's own Pi Durable store, beside the host that writes it
  // (`store-history.ts`): the conversation is kept once, where it is.

  async hasConversation(task: string, _cwd: string): Promise<boolean> {
    // Words no host took are its conversation to come back to: without them a reopen is refused,
    // the journal saying it was told and no store holding it.
    return this.untold(task) !== null || conversationInStore(this.storeOf(task))
  }

  async spent(task: string, _cwd: string): Promise<HarnessSpend> {
    return spentInStore(this.storeOf(task))
  }

  /** Out of its store, or out of its archive where its task was removed and it was kept. */
  async history(task: string, _cwd: string, ask: HistoryAsk): Promise<HistoryPage> {
    const store = await readableStore(this.opts.runDir, task)
    return store === null ? NO_HISTORY : historyInStore(store, ask)
  }

  async callAnswer(task: string, _cwd: string, call: string): Promise<ToolAnswer | null> {
    return answerInStore(this.storeOf(task), call)
  }

  /**
   * Out of the task's own Pi Durable store, beside the host that writes it: every entry as it was
   * committed, and the words being written now out of `pi.live` (`store-read.ts`). Read on the
   * thread that reads agents' work, never on the window's: the read is SQLite's, and synchronous.
   */
  async work(task: string, _cwd: string, ask: WorkAsk): Promise<WorkPage> {
    if ((ask.thread ?? null) !== null) return NO_WORK
    return workInStore(this.storeOf(task), ask)
  }

  /** Out of its store, or its archive where its task was removed: what was said and done there. */
  async findWork(task: string, _cwd: string, ask: WorkFind): Promise<WorkEvent[]> {
    const store = await readableStore(this.opts.runDir, task)
    return store === null ? [] : findInStore(store, ask)
  }

  /** None: `why['work.helpers']`. */
  async workThreads(): Promise<WorkThread[]> {
    return []
  }

  /** Out of the task's own store: every file a write or an edit that worked named. */
  async wrote(task: string, _cwd: string): Promise<{ path: string; at: number }[]> {
    return wroteInStore(this.storeOf(task))
  }

  /**
   * The families first, then the models each plan reaches: Claude's as this account said them
   * (`modelList`), and none where it was never read; OpenAI's from pi-ai's own catalog, as a ChatGPT
   * login has them. Read off what is kept, never asked here: a picker asks this every time it opens.
   * A model with no sign-in falls back when its agent starts (`fallbackFor`), and says so. Then what pi's
   * own `models.json` and model store add (`availableModels`) — an OpenRouter or a local endpoint
   * somebody set up — which a route or the orchestrator may name; left out, a name like that was
   * refused and the agent fell back to Claude Code with nothing said.
   */
  async models(): Promise<HarnessModel[]> {
    if (!this.ownModelsOnly) this.catalog().start()
    return this.offeredModels()
  }

  /** Whether its account is a custom endpoint, which has its own models and reaches no other's. */
  get ownModelsOnly(): boolean {
    return this.opts.account?.kind === 'endpoint'
  }

  /** Where that account is, for what reads its config: never for any other. */
  private endpointAt(): { home: string; name: string } {
    const { home, name } = this.opts.account ?? {}
    if (!home || !name) throw new Error('this account does not say which home its endpoint is in')
    return { home, name }
  }

  private async offeredModels(): Promise<HarnessModel[]> {
    if (this.ownModelsOnly)
      return (this.kept?.now().models ?? []).map(({ route: _route, ...one }) => ({
        ...one,
        subscription: false,
      }))
    const { getBuiltinModels } = await import('@earendil-works/pi-ai/providers/all')
    const list = this.kept?.now()
    const claude: HarnessModel[] = list
      ? list.models.map(({ route: _route, ...one }) => ({
          ...one,
          name:
            this.opts.account?.kind === 'api-key' ? one.name : `${one.name} on a Claude Code plan`,
        }))
      : getBuiltinModels('anthropic' as never)
          .filter((model) => model.id.startsWith('claude-'))
          .map((model) => {
            const thinkingLevels = supportedThinkingLevels(model)
            return {
              id: `${CLAUDE_CODE}/${model.id}`,
              provider: CLAUDE_CODE,
              name: `${model.name} on a Claude Code plan`,
              contextWindow: model.contextWindow,
              ...(thinkingLevels ? { thinkingLevels } : {}),
            }
          })
    const codex: HarnessModel[] = getBuiltinModels(OPENAI_CODEX as never).map((model) => {
      const thinkingLevels = supportedThinkingLevels(model)
      return {
        id: `${OPENAI_CODEX}/${model.id}`,
        provider: OPENAI_CODEX,
        name: `${model.name} on a ChatGPT plan`,
        contextWindow: model.contextWindow,
        ...(thinkingLevels ? { thinkingLevels } : {}),
      }
    })
    const direct = [...claude, ...codex]
    const ids = new Set(direct.map((one) => one.id))
    const configured = (
      await availableModels(this.opts.home ?? homedir(), this.opts.env ?? process.env)
    ).filter((one) => !ids.has(one.id))
    const allDirect = [...direct, ...configured]
    const levelsById = new Map(
      allDirect
        .filter((one) => one.thinkingLevels)
        .map((one) => [one.id, one.thinkingLevels] as const),
    )
    const families: HarnessModel[] = Object.entries(FAMILIES).flatMap(([name, family]) => {
      const meant = refOf(family.model ?? FAMILIES.default?.model)
      const model = this.onAccount(meant)
      const target = model ? refName(model) : undefined
      // Nobody can say what a Claude family would run on an account nobody read.
      if (list?.readAt === null && meant?.provider === CLAUDE_CODE) return []
      const named = allDirect.find((one) => one.id === target)?.name
      const thinkingLevels = target ? levelsById.get(target) : undefined
      return [
        {
          id: `family/${name}`,
          provider: 'family',
          name: `${name}: ${model === meant ? family.about : (named ?? target)}`,
          ...(thinkingLevels ? { thinkingLevels } : {}),
        },
      ]
    })
    return [...families, ...allDirect].map((one) => ({
      ...one,
      subscription: SUBSCRIPTIONS.has(one.provider),
    }))
  }

  async resolveModel(said: string): Promise<ModelFound> {
    if (this.ownModelsOnly && this.kept) return this.placeOwn(this.kept, said)
    const named = await this.claudeSaid(said)
    if (named && this.kept) {
      this.catalog().start()
      return this.place(this.kept, named)
    }
    const offer = async (): Promise<Offered[]> =>
      (await this.offeredModels()).map((one) => ({
        provider: one.provider,
        id: one.id.slice(one.provider.length + 1),
        name: one.name,
      }))
    const runs = await this.claudeRuns()
    const found = resolveSaid(said, await offer(), runs)
    const ref = refOf(said)
    const catalog = this.catalog()
    if (found.ok && (!ref || (found.provider === ref.provider && found.id === ref.modelId))) {
      catalog.start()
      return found
    }
    // Try the named provider before conceding to a fuzzy match or refusing a new name.
    await catalog.freshen({ missing: true, ...(ref ? { providers: [ref.provider] } : {}) })
    catalog.start()
    return resolveSaid(said, await offer(), runs)
  }

  /** The models its account last said it has, off what is kept (`AccountModels`). */
  modelList(): AccountModels | null {
    return this.kept?.now() ?? null
  }

  /**
   * Ask its account for its models and keep them: Claude Code's own list for a sign-in, Anthropic's
   * for an API key, neither of which is a model turn. One that did not answer keeps the list it had —
   * unless somebody else is signed in there now, whose list that never was.
   */
  async refreshModels(): Promise<AccountModels | null> {
    return this.kept ? this.asked(this.kept) : null
  }

  private asked(list: AccountList): Promise<AccountModels> {
    this.asking ??= this.askModels(list).finally(() => {
      this.asking = null
    })
    return this.asking
  }

  private async askModels(list: AccountList): Promise<AccountModels> {
    const was = list.now(true)
    let who: string | null = null
    let signedIn = false
    let next: AccountModels
    try {
      const status = await this.account()
      signedIn = status.signedIn
      if (!signedIn) throw new Error(status.problem ?? 'not signed in')
      who = identityOf(DURABLE, status)
      const { askAnthropic, askClaude } = await import('./claude-models.ts')
      const account = this.opts.account
      const models = this.ownModelsOnly
        ? await askEndpoint(endpointAccount(this.endpointAt().home, this.endpointAt().name))
        : account?.kind === 'api-key'
          ? await askAnthropic(account.key)
          : await askClaude(this.claude.accountEnv())
      const at = Date.now()
      next = { account: was.account, who, readAt: at, triedAt: at, problem: null, models }
    } catch (err) {
      const kept = who === null || was.who === null || who === was.who
      next = {
        ...(kept ? was : neverRead(was.account)),
        who: who ?? was.who,
        triedAt: Date.now(),
        problem: (err as Error).message,
      }
    }
    // Signed out is the Accounts page's to say; one signed in that will not list its models is news.
    if (signedIn && next.problem !== null && next.problem !== this.listTrouble)
      this.opts.onWarning(
        `could not read the models of ${signInSaid(was.account)}${next.readAt === null ? '' : ', so its last list stands'}: ${next.problem}`,
      )
    this.listTrouble = next.problem
    try {
      list.keep(next)
    } catch (err) {
      this.opts.onWarning(`could not keep the models of ${signInSaid(was.account)}: ${String(err)}`)
    }
    return next
  }

  /** Its list, asked for first where it never was, or where it is old and lacks what was wanted. */
  private async listFor(kept: AccountList, missing = false): Promise<AccountModels> {
    const list = kept.now()
    if (process.env.PI_OFFLINE || this.opts.env?.PI_OFFLINE) return list
    const ago = Date.now() - (list.triedAt ?? 0)
    const due = list.readAt === null || missing
    return due && (list.triedAt === null || ago >= MISSED_MS) ? this.asked(kept) : list
  }

  /** A Claude model somebody named, where this account is what runs it: not one an Anthropic key pays for. */
  private async claudeSaid(said: string): Promise<ClaudeNamed | null> {
    if (!this.kept) return null
    const named = claudeNamed(said, this.kept.now())
    if (named?.provider !== 'anthropic') return named
    const keys = await credentials(this.opts.home ?? homedir(), this.opts.env ?? process.env)
    return keys.anthropic === undefined ? named : null
  }

  /** A name on a custom endpoint's own list, null for what it runs by itself. */
  private async placeOwn(kept: AccountList, said: string | null): Promise<ModelFound> {
    const found = placeEndpoint(await this.listFor(kept), said, Date.now())
    if (found.ok || !found.gone) return found
    return placeEndpoint(await this.listFor(kept, true), said, Date.now())
  }

  private async place(kept: AccountList, named: ClaudeNamed): Promise<ModelFound> {
    const found = placeClaude(await this.listFor(kept), named, Date.now())
    if (found.ok || !found.gone) return found
    return placeClaude(await this.listFor(kept, true), named, Date.now())
  }

  async settleModel(model: WorkerModel | undefined): Promise<ModelSettled> {
    const { kept } = this
    if (!kept) return { ok: true, model }
    const said = spelled(model)
    if (this.ownModelsOnly) {
      if (model && said === null)
        return {
          ok: false,
          reason: `${kept.now().account} has no family of models: name one it has`,
        }
      const found = await this.placeOwn(kept, said)
      return found.ok ? { ok: true, model: { provider: found.provider, id: found.id } } : found
    }
    if (said === null) {
      // A family, or nobody's choice: read first, so what it runs is one the account has (`onAccount`).
      if (wanted(model, undefined).model?.provider === CLAUDE_CODE) await this.listFor(kept)
      return { ok: true, model }
    }
    const named = await this.claudeSaid(said)
    if (!named) return { ok: true, model }
    const found = await this.place(kept, named)
    if (!found.ok) return found
    // Nobody read it: a model named outright goes as it was written.
    if (kept.now().readAt === null && named.provider !== null) return { ok: true, model }
    return { ok: true, model: { provider: found.provider, id: found.id } }
  }

  /** A launch's model and thinking, a family's or an alias's as this account has it, off what is kept. */
  private chosen(model: WorkerModel | undefined, thinking: ThinkingLevel | undefined) {
    const said = spelled(model)
    if (this.ownModelsOnly) {
      const own = placeEndpoint(
        this.kept?.now() ?? neverRead(this.opts.account?.name ?? null),
        said,
        Date.now(),
      )
      const on = own.ok ? { provider: own.provider, modelId: own.id } : null
      return { model: on, family: null, thinking: thinking ?? this.defaultThinking(on) }
    }
    const named = said !== null && this.kept ? claudeNamed(said, this.kept.now()) : null
    const found =
      named && named.provider !== 'anthropic' && this.kept
        ? placeClaude(this.kept.now(), named, Date.now())
        : null
    const run = wanted(found?.ok ? { provider: found.provider, id: found.id } : model, thinking)
    const placed = run.family === null ? run : { ...run, model: this.onAccount(run.model) }
    return { ...placed, thinking: placed.thinking ?? this.defaultThinking(placed.model) }
  }

  /**
   * How hard a run nobody chose a level for thinks: Tade's default (`DEFAULT_THINKING`), within
   * what its model can do where the account's list says (`thinkingWithin`) — a model without
   * `high` takes the most it can, and one that cannot think runs at `off`. A model the list does
   * not know is handed the default whole, and its provider takes the nearest it has at the
   * request, by the same rule. Never asked of a level somebody chose: theirs goes as chosen.
   */
  private defaultThinking(model: ModelRef | null): ThinkingLevel {
    const list = this.kept?.now()
    const levels = model && list ? modelOf(list, refName(model))?.thinkingLevels : undefined
    return levels?.length ? thinkingWithin(DEFAULT_THINKING, levels) : DEFAULT_THINKING
  }

  /** A family's model where the account has it; else what the account runs by itself. Nobody chose it. */
  private onAccount(model: ModelRef | null): ModelRef | null {
    const list = this.kept?.now()
    if (!model || model.provider !== CLAUDE_CODE || !list || list.readAt === null) return model
    if (modelOf(list, refName(model))) return model
    return refOf(list.models.find((one) => one.default)?.id ?? list.models[0]?.id)
  }

  /**
   * The models Claude Code says its sign-in runs (`Runs`): what its own discovery kept in pi's
   * model store, else the vendored provider's list before any discovery — never pi-ai's catalog,
   * which offered Opus 5.6 before a plan could use it.
   */
  private async claudeRuns(): Promise<Set<string>> {
    const discovered = (
      await availableModels(this.opts.home ?? homedir(), this.opts.env ?? process.env)
    ).filter((one) => one.provider === CLAUDE_CODE)
    if (discovered.length > 0) return new Set(discovered.map((one) => one.id))
    const { CLAUDE_CODE_MODELS } = await import('../vendor/pi-claude-code/model-catalog.ts')
    return new Set(
      (CLAUDE_CODE_MODELS as { id: string }[]).map((one) => `${CLAUDE_CODE}/${one.id}`),
    )
  }

  /** The keeper of pi's catalog this adapter reads (`catalog.ts`): one per pi folder, shared. */
  private catalog(): Catalog {
    return catalogFor({
      home: this.opts.home ?? homedir(),
      env: this.opts.env ?? process.env,
      ...(this.opts.auth ? { auth: this.opts.auth } : {}),
      onWarning: this.opts.onWarning,
    })
  }

  /** A configured model, unlike a name from a tool, can reach a start without resolveModel. */
  private async catalogBeforeStart(model: ModelRef | null): Promise<void> {
    if (this.ownModelsOnly) return
    const catalog = this.catalog()
    if (model && model.provider !== CLAUDE_CODE) {
      const id = `${model.provider}/${model.modelId}`
      if (!(await this.offeredModels()).some((one) => one.id === id)) {
        await catalog.freshen({ missing: true, providers: [model.provider] })
      }
    }
    catalog.start()
  }

  launchModel(model: WorkerModel | undefined): WorkerModel | undefined {
    const ref = this.chosen(model, undefined).model
    return ref ? { provider: ref.provider, id: ref.modelId } : undefined
  }

  startCredential(model: WorkerModel, cwd: string): Promise<StartCredential> {
    const ref = wanted(model, undefined).model
    if (!ref) throw new Error('the launch model does not name a provider')
    if (this.ownModelsOnly) {
      // That it is there and says where it is: whether its key is good is its first answer's to say.
      const { problem } = endpointStatus(this.endpointAt().home, this.endpointAt().name)
      return Promise.resolve(
        problem ? { kind: 'blocked', because: problem } : { kind: 'ready', unknownQuota: true },
      )
    }
    const env = this.opts.env ?? process.env
    const account = this.opts.account
    const dir = account?.kind === 'subscription' ? account.dir : env.CLAUDE_CONFIG_DIR
    const missing = this.claude.missing()
    if (missing) return Promise.resolve({ kind: 'blocked', because: missing })
    return askStartCredential(
      ref,
      this.opts.auth,
      env,
      {
        ...(dir ? { CLAUDE_CONFIG_DIR: dir } : {}),
        ...(env.PI_CLAUDE_CODE_COMMAND
          ? { PI_CLAUDE_CODE_COMMAND: env.PI_CLAUDE_CODE_COMMAND }
          : {}),
        PI_CLAUDE_CODE_CWD: cwd,
      },
      cwd,
    )
  }

  /**
   * Its folder not there, or not signed in where the model is Claude's: every other one is
   * signed in elsewhere. What Claude Code would not say is not a sign-out, and stops nothing.
   */
  async accountTrouble(model: WorkerModel | undefined): Promise<string | null> {
    if (this.ownModelsOnly)
      return endpointStatus(this.endpointAt().home, this.endpointAt().name).problem
    if (!this.opts.account?.theirs) return null
    const missing = this.claude.missing()
    if (missing) return missing
    const ref = wanted(model, undefined).model
    if (ref && ref.provider !== CLAUDE_CODE) return null
    const status = await this.claude.status()
    return status.signedIn || !status.answered ? null : status.problem
  }

  /** Throws where a custom endpoint was asked to run what it does not have: it runs nothing else in its place. */
  private mustRun(asked: WorkerModel | undefined, model: ModelRef | null): void {
    if (!this.ownModelsOnly || model || !asked) return
    const found = placeEndpoint(
      this.kept?.now() ?? neverRead(this.opts.account?.name ?? null),
      spelled(asked),
      Date.now(),
    )
    if (!found.ok) throw new Error(found.reason)
  }

  /** Claude is its account's; every other provider is signed in on the machine by itself. */
  carriedElsewhere(model: WorkerModel | undefined): { provider: string } | null {
    if (this.ownModelsOnly) {
      const list = this.kept?.now()
      if (!model || model.provider === ENDPOINT) return null
      if (list && spelled(model) && placeEndpoint(list, spelled(model), Date.now()).ok) return null
      return { provider: wanted(model, undefined).model?.provider ?? CLAUDE_CODE }
    }
    const provider = wanted(model, undefined).model?.provider ?? CLAUDE_CODE
    return provider === CLAUDE_CODE ? null : { provider }
  }

  /** Who the Claude Code account it runs as is signed in as: Claude Code's own answer. */
  account(): Promise<AccountStatus> {
    if (this.ownModelsOnly)
      return Promise.resolve(endpointStatus(this.endpointAt().home, this.endpointAt().name))
    return this.claude.status()
  }

  /** Claude Code's own sign-in, for the account its agents run as. */
  signIn(here?: SignInHere): SignIn | null {
    // Nothing to sign in to: its key and headers are the person's to write.
    if (this.ownModelsOnly) return null
    return this.claude.signIn(here)
  }

  signOut(): Promise<void> {
    if (this.ownModelsOnly) return Promise.resolve()
    return this.claude.signOut()
  }

  /**
   * The newest plan reading heard on this account. Read back from where its agents keep it the
   * first time it is asked, so a window opened in a quiet hour says the plan it last heard rather
   * than nothing until an agent answers again.
   */
  limits(): PlanLimits | null {
    if (this.ownModelsOnly) return null
    if (!this.limitsRead) {
      this.limitsRead = true
      try {
        // What any agent's store kept may be another account's: never said of a named folder.
        const stored = () => (this.opts.account?.theirs ? null : this.storedLimits())
        this.planLimits = newer(this.planLimits, limitsIn(this.limitsFile()) ?? stored())
      } catch (err) {
        // A file that is there and could not be read: said, and the next answer brings a reading.
        this.opts.onWarning(`could not read the plan its agents kept: ${(err as Error).message}`)
      }
    }
    return this.planLimits
  }

  /** Nothing: a Claude Code plan is said only with an answer (`why.limits`). */
  async askLimits(): Promise<PlanLimits | null> {
    return null
  }

  prepareAccount(share: boolean): Promise<void> {
    if (this.ownModelsOnly) return Promise.resolve()
    return this.claude.prepareAccount(share)
  }

  /**
   * Nothing to carry: a durable conversation is the task's, in Tade's own folder, whichever
   * account it runs as — moving it is starting its lane again with another `CLAUDE_CONFIG_DIR`.
   */
  async carryConversation(task: string, cwd: string, _to: WorkerAdapter): Promise<boolean> {
    return this.hasConversation(task, cwd)
  }

  /** The store and the record, which are Tade's own and go with the task: archived, when asked. */
  forgetRecord(task: string, how: { archive: boolean } = { archive: false }): Promise<boolean> {
    return how.archive
      ? archiveConversation(this.opts.runDir, task)
      : forgetConversation(this.opts.runDir, task)
  }

  /**
   * Its store kept whole in `archive/aside/` and taken away, so its next start opens a new
   * conversation on the same task and branch ("Start fresh"). An agent still holding it is the
   * caller's to stop first: the host is its one writer.
   */
  setAside(task: string): Promise<string | null> {
    return setConversationAside(this.opts.runDir, task)
  }

  /** Each removed task's conversation kept in `archive/`, beside the stores. */
  archived(): Promise<ArchivedConversation[]> {
    return archivedIn(this.opts.runDir)
  }

  /** None: `why.scratch`. */
  async scratch(): Promise<null> {
    return null
  }

  /** Each run's launch file and the pictures it was pointed at: never the conversation. */
  forgetRuns(runs: readonly RunId[]): Promise<RunId[]> {
    return forgetRunFiles(join(this.opts.runDir, DURABLE), runs, (run) => [
      basename(this.launchFile(run)),
      basename(this.filesDir(run)),
      profileName(run),
    ])
  }

  /**
   * Each asked task whose store holds a conversation — a closed chat to bring back — with when it
   * was last written to and what was first sent in it. Never a folder's other conversations: a
   * durable conversation is a task's, kept in its own store.
   */
  async sessions(_cwd: string, tasks: readonly TaskId[]): Promise<HarnessSession[]> {
    const found: HarnessSession[] = []
    for (const task of tasks) {
      const kept = sessionInStore(this.storeOf(task))
      if (kept) found.push({ id: conversationKey(task), task, ...kept })
    }
    return found
  }

  async carrySession(_session: string, _task: TaskId, _cwd: string): Promise<boolean> {
    return false
  }

  /**
   * Tade's lane program, handed what it needs in a file beside the run: the same line every time,
   * so it is safe to write down and launch again — and launched again, it comes back to the store.
   */
  launchSpec(spec: WorkerSpec): LaunchSpec {
    // What it was started with and no host took: said now, on the model it was to run on.
    const untold = this.untold(spec.task)
    const kept = spec.model === undefined ? untold : null
    const fresh = this.chosen(spec.model, spec.thinking)
    this.mustRun(spec.model, fresh.model)
    const chosen = kept ? { ...kept, thinking: spec.thinking ?? kept.thinking } : fresh
    const said: DurableLaunch = {
      store: storePath(this.opts.runDir, spec.task),
      limits: this.limitsFile(),
      models: this.opts.modelsDir
        ? join(this.opts.modelsDir, `${this.opts.account?.name ?? 'default'}.json`)
        : null,
      ...this.folderTold(),
      account: this.opts.account?.name ?? null,
      model: chosen.model,
      modelGiven: kept?.modelGiven ?? spec.model !== undefined,
      strictRoute: spec.strictRoute ?? kept?.strictRoute,
      family: chosen.family,
      // A fallback the harness was not handed is no fallback: the route's wish
      // is read only where the capability was declared (`workbench.ts`).
      fallback: spec.fallback ? this.chosen(spec.fallback, undefined).model : null,
      thinking: chosen.thinking,
      instructions: spec.extras?.instructions?.trim() ?? '',
      skills: [...(spec.extras?.skills ?? [])],
      auth: this.opts.auth ?? null,
      // A lane takes Tade's tools over its socket, and always has its own.
      modules: [],
      compactAt: spec.compactAt ?? null,
      recordCommits: spec.recordCommits ? { home: spec.recordCommits.home, task: spec.task } : null,
      looks: spec.looks ?? null,
      plain: spec.extras?.plain === true,
      withoutOwnTools: false,
      endpoint: this.ownModelsOnly,
    }
    mkdirSync(join(this.opts.runDir, DURABLE), { recursive: true, mode: 0o700 })
    writeFileSync(this.launchFile(spec.run), `${JSON.stringify(said, null, 2)}\n`, { mode: 0o600 })
    const env = this.runEnv(spec)
    const opening = spec.prompt
      ? promptWithImages(
          withSkill(openingWords(spec.prompt, this.capabilities)),
          spec.images,
          this.filesDir(spec.run),
        )
      : (untold?.opening ?? '')
    // What its lane will say to the host, kept until its agent says anything (`detach`).
    const entry = this.opts.handOver ? this.runs.get(spec.run) : undefined
    if (entry && !entry.child) {
      const lane: Record<string, string> = {}
      for (const [key, value] of Object.entries({ ...(this.opts.env ?? process.env), ...env })) {
        if (value !== undefined) lane[key] = value
      }
      const launch = this.launchFile(spec.run)
      entry.opens = { type: 'open', launch, cwd: spec.cwd, env: lane, opening }
    }
    return {
      command: lastingNode(),
      args: [LANE_PATH, this.launchFile(spec.run)],
      env,
      ...(opening ? { opening: [opening] } : {}),
    }
  }

  async supervise(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    const chosen = this.chosen(spec.model, spec.thinking)
    await this.catalogBeforeStart(spec.alreadyRunning || chosen.family ? null : chosen.model)
    // A host that gave up handing its agents on left word, and only Tade can open them again.
    const gaveUp = await gaveUpSaid(hostPaths(join(this.opts.runDir, DURABLE)))
    if (gaveUp) this.opts.onWarning(gaveUp)
    const channel = await SignalChannel.listen({
      path: runSocket(this.opts.socketDir, spec.run),
      run: spec.run,
      onSignal: (signal) => this.dispatch(spec.run, signal),
      onWarning: this.opts.onWarning,
    })
    const handle: WorkerHandle = {
      run: spec.run,
      task: spec.task,
      sessionId: null,
      startedAt: Date.now(),
      lane: spec.lane ?? null,
      harness: DURABLE,
    }
    this.runs.set(spec.run, {
      handle,
      spec,
      channel,
      child: null,
      pending: new Map(),
      asked: 0,
      stderr: '',
      model: chosen.model ? `${chosen.model.provider}/${chosen.model.modelId}` : null,
      thinking: chosen.thinking,
      held: new Set(),
      hears: false,
      words: new Map(),
      // Filled in by `launchSpec`, which says what the lane will say.
      opens: null,
    })
    return { ...handle }
  }

  /**
   * The thing you talk to: the same Pi Durable agent with no lane, as this process's child
   * (`headless.ts`), on the task's own store — so started again for any reason, it opens the
   * same conversation and carries on from its last committed step. Tade's own tools come as the
   * modules it is handed (`extras.extensions`), loaded there as pi would load them.
   */
  async start(spec: WorkerSpec): Promise<WorkerHandle> {
    // Nothing chosen: its account asked once what it has, so what it runs by itself is one of them.
    if (spelled(spec.model) === null) await this.settleModel(spec.model)
    const chosen = this.chosen(spec.model, spec.thinking)
    this.mustRun(spec.model ?? { id: 'default' }, chosen.model)
    await this.catalogBeforeStart(chosen.family ? null : chosen.model)
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    const said: DurableLaunch = {
      store: storePath(this.opts.runDir, spec.task),
      limits: this.limitsFile(),
      models: this.opts.modelsDir
        ? join(this.opts.modelsDir, `${this.opts.account?.name ?? 'default'}.json`)
        : null,
      ...this.folderTold(),
      account: this.opts.account?.name ?? null,
      model: chosen.model,
      modelGiven: spec.model !== undefined,
      family: chosen.family,
      fallback: spec.fallback ? this.chosen(spec.fallback, undefined).model : null,
      thinking: chosen.thinking,
      instructions: spec.extras?.instructions?.trim() ?? '',
      skills: [...(spec.extras?.skills ?? [])],
      auth: this.opts.auth ?? null,
      modules: [...(spec.extras?.extensions ?? [])],
      compactAt: spec.compactAt ?? null,
      recordCommits: null,
      looks: null,
      plain: spec.extras?.plain === true,
      withoutOwnTools: spec.ownTools === false,
      endpoint: this.ownModelsOnly,
      ...(spec.orchestrator ? { orchestrator: spec.orchestrator } : {}),
    }
    mkdirSync(join(this.opts.runDir, DURABLE), { recursive: true, mode: 0o700 })
    writeFileSync(this.launchFile(spec.run), `${JSON.stringify(said, null, 2)}\n`, { mode: 0o600 })
    // It has no lane to carry on in and nobody could find it again, so it never outlives Tade.
    const watched = reaped({
      command: lastingNode(),
      args: [HEADLESS_PATH, this.launchFile(spec.run)],
    })
    const held = inJob(watched.command, watched.args)
    const child = spawn(held.file, held.args, {
      cwd: spec.cwd,
      env: { ...(this.opts.env ?? process.env), ...this.runEnv(spec), ...spec.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own group, like everything Tade starts; `endHeadless` ends the group.
      detached: true,
    })
    const handle: WorkerHandle = {
      run: spec.run,
      task: spec.task,
      sessionId: null,
      startedAt: Date.now(),
      lane: null,
      harness: DURABLE,
    }
    const entry: Run = {
      handle,
      spec,
      channel: null,
      child,
      pending: new Map(),
      asked: 0,
      stderr: '',
      model: chosen.model ? `${chosen.model.provider}/${chosen.model.modelId}` : null,
      thinking: chosen.thinking,
      held: new Set(),
      hears: false,
      words: new Map(),
      opens: null,
    }
    this.runs.set(spec.run, entry)
    let ready: () => void = () => {}
    let refused: (err: Error) => void = () => {}
    const opened = new Promise<void>((resolve, reject) => {
      ready = resolve
      refused = reject
    })
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on('line', (line) => {
      const message = lineOf(HeadlessOut, line)
      if (!message) return
      if (message.type === 'ready') ready()
      else if (message.type === 'signal') {
        if (message.signal.type === 'failed') refused(new Error(message.signal.error))
        this.dispatch(spec.run, message.signal)
      } else {
        const waiting = entry.pending.get(message.id)
        entry.pending.delete(message.id)
        if (message.ok) waiting?.resolve()
        else waiting?.reject(new Error(message.error ?? 'it did not say why'))
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      entry.stderr = (entry.stderr + chunk).slice(-4_000)
    })
    child.on('exit', (code) => {
      const why = entry.stderr.trim().split('\n').at(-1) ?? ''
      const reason = `it exited with code ${code}${why ? `: ${why}` : ''}`
      refused(new Error(reason))
      for (const [, waiting] of entry.pending) waiting.reject(new Error(reason))
      entry.pending.clear()
      if (code !== 0 && code !== null) {
        this.dispatch(spec.run, { type: 'failed', run: spec.run, at: Date.now(), error: reason })
      }
      this.dispatch(spec.run, { type: 'exited', run: spec.run, at: Date.now(), code })
      if (this.runs.get(spec.run) === entry) this.runs.delete(spec.run)
    })
    child.on('error', (err) => refused(err))
    await opened
    if (spec.prompt.trim()) {
      await this.prompt(spec.run, openingWords(spec.prompt, this.capabilities), spec.images ?? [])
    }
    return { ...handle }
  }

  async prompt(
    run: RunId,
    message: string,
    images: readonly WorkerImage[] = [],
    opts: { whenBusy?: 'steer' | 'queue'; skill?: SkillSaid } = {},
  ): Promise<void> {
    const words = promptWithImages(
      withSkill(steeredWords(message, this.capabilities), opts.skill),
      images,
      this.filesDir(run),
    )
    const entry = this.require(run)
    if (entry.child) {
      // Asked, not sent: words a headless run refused are thrown, never lost.
      await this.ask(entry, {
        type: 'say',
        message: words,
        whenBusy: opts.whenBusy === 'queue' ? 'followUp' : 'steer',
      })
      return
    }
    await this.tell(entry, opts.whenBusy === 'queue' ? 'queue' : 'steer', words)
  }

  async steer(
    run: RunId,
    message: string,
    opts: {
      now?: boolean
      skill?: SkillSaid
      images?: readonly WorkerImage[]
      aside?: boolean
    } = {},
  ): Promise<void> {
    const entry = this.require(run)
    // Pictures as files its read tool opens, named under the words as an opening's are.
    const words = promptWithImages(
      withSkill(steeredWords(message, this.capabilities), opts.skill),
      opts.images,
      this.filesDir(run),
    )
    await this.tell(entry, 'steer', words, opts.now === true, opts.aside === true)
  }

  /** Its projects' skills, those its launch file handed it, and those in its account's folder. */
  async skills(
    run: RunId,
    cwds: readonly string[],
    handed?: readonly string[],
  ): Promise<SkillFound[]> {
    const tade = handed ?? (await this.launchedWith(run))
    const account = join(this.claude.configDir, 'skills')
    return skillsToCall({ cwds, tade, account, trouble: this.opts.onWarning })
  }

  /** The skills its launch file handed it. */
  private async launchedWith(run: RunId): Promise<readonly string[]> {
    try {
      const said: unknown = JSON.parse(await readFile(this.launchFile(run), 'utf8'))
      return DurableLaunch.parse(said).skills
    } catch (err) {
      // No launch file is a run that was handed none; one that cannot be read is said.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.opts.onWarning(`could not read what ${run} was launched with: ${String(err)}`)
      return []
    }
  }

  async queue(run: RunId, message: string): Promise<void> {
    const words = withSkill(steeredWords(message, this.capabilities))
    await this.tell(this.require(run), 'queue', words)
  }

  /**
   * What its lane was sent and has not read yet, read now (`Inbox.hurry`). A steer still held
   * here, its lane not hearing yet, goes as one to be read now when it is posted.
   */
  async hurry(run: RunId): Promise<void> {
    const entry = this.require(run)
    // A headless run holds nothing back: a steer is in its turn as it comes.
    if (entry.child) return
    let held = false
    for (const one of entry.words.values())
      if (one.type === 'steer' && !one.posted) {
        one.now = true
        held = true
      }
    if (held && !entry.channel?.connected) return
    this.send(entry, { type: 'hurry' })
  }

  /** Its turn ended once the calls it is in have ended (`pause.ts`). */
  async pause(run: RunId): Promise<void> {
    this.send(this.require(run), { type: 'pause' })
  }

  /**
   * How many messages a lane's agent is owed: sent, and not in its conversation yet. The store
   * decides where a host handoff missed `delivered`; a look that failed keeps the count, rather
   * than reading as nothing owed.
   */
  unread(run: RunId): number {
    const entry = this.runs.get(run)
    if (!entry || entry.words.size === 0) return 0
    const path = storePath(this.opts.runDir, entry.spec.task)
    // A conversation still opening has no store yet; its words are simply still owed.
    if (!existsSync(path)) return entry.words.size
    let store: Store | null = null
    try {
      store = new Store(path)
      if (store.version() === SCHEMA) {
        for (const id of [...entry.words.keys()]) {
          const submission = store.submission(`tade-${id}`)
          if (
            submission &&
            (submission.status === 'placed' ||
              submission.status === 'done' ||
              submission.entry !== null)
          )
            entry.words.delete(id)
        }
      }
    } catch (err) {
      // A store that could not be read is not one that showed every message delivered.
      this.opts.onWarning(
        `could not read ${run}'s conversation to check its unread messages: ${(err as Error).message}`,
      )
    } finally {
      store?.close()
    }
    return entry.words.size
  }

  /** What a lane was never given, or may not have read, as it is let go of. */
  takeUnsent(run: RunId): { words: string; typed: boolean }[] {
    const entry = this.runs.get(run)
    if (!entry) return []
    const left = [...entry.words.values()]
    entry.words.clear()
    for (const one of left)
      this.settle(one, new WorkerRefusedError('the agent was let go of first'))
    return left.map((one) => ({ words: withoutSkill(one.message), typed: one.posted }))
  }

  /**
   * Words for an agent, settled once its side has them. A lane connects some seconds after it
   * starts and opens its conversation after that, and words written before it hears were dropped
   * where nobody saw: so they are held here until it connects, sent with an id, and this waits
   * for the lane to say `received` — and throws, said in words, when it does not. A lane that
   * never says `received` is one started before lanes did: told as before, and trusted.
   */
  private tell(
    entry: Run,
    type: 'steer' | 'queue',
    message: string,
    now = false,
    aside = false,
  ): Promise<void> {
    if (entry.child) {
      this.send(entry, type === 'steer' && now ? { type, message, now } : { type, message })
      return Promise.resolve()
    }
    const id = `${Date.now().toString(36)}-${entry.words.size}-${Math.random().toString(36).slice(2, 8)}`
    const one: Words = {
      id,
      type,
      message,
      now,
      aside,
      posted: false,
      received: false,
      settle: null,
      timer: null,
    }
    return new Promise<void>((resolve, reject) => {
      one.settle = (err) => (err ? reject(err) : resolve())
      entry.words.set(id, one)
      one.timer = setTimeout(() => this.unheard(entry, one), this.opts.receivedMs ?? RECEIVED_MS)
      one.timer.unref?.()
      // Posted once the lane says it hears (`received`, id null) — or, from a lane started before
      // lanes said that, once it says anything at all (`dispatch`).
      if (entry.hears) this.post(entry, one)
    })
  }

  private post(entry: Run, one: Words): void {
    one.posted = true
    entry.channel?.send(
      one.type === 'steer'
        ? {
            type: one.type,
            message: one.message,
            id: one.id,
            ...(one.now ? { now: true } : {}),
            ...(one.aside ? { aside: true } : {}),
          }
        : { type: one.type, message: one.message, id: one.id },
    )
  }

  /** Words whose lane never said it has them, given up and said why. */
  private unheard(entry: Run, one: Words): void {
    if (entry.words.get(one.id) !== one || one.received) return
    entry.words.delete(one.id)
    const seconds = Math.round((this.opts.receivedMs ?? RECEIVED_MS) / 1000)
    this.settle(
      one,
      new WorkerRefusedError(
        one.posted
          ? `its lane did not say it had the message within ${seconds} s, so it may not have it: look in its lane before saying it again`
          : `its lane did not connect to Tade within ${seconds} s, so nothing was said to it`,
      ),
    )
  }

  private settle(one: Words, err?: Error): void {
    if (one.timer) clearTimeout(one.timer)
    one.timer = null
    const settle = one.settle
    one.settle = null
    settle?.(err)
  }

  async decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    const entry = this.require(run)
    if (!entry.held.delete(requestId)) throw new PermissionNotPendingError(requestId)
    this.send(entry, {
      type: 'decision',
      requestId,
      allow: decision.allow,
      reason: decision.reason ?? '',
    })
  }

  async answer(run: RunId, callId: string, result: { ok: boolean; text: string }): Promise<void> {
    const entry = this.require(run)
    if (!entry.channel?.connected) return
    entry.channel.send({ type: 'extension_result', callId, ok: result.ok, text: result.text })
  }

  async setModel(run: RunId, model: WorkerModel): Promise<void> {
    this.send(this.require(run), { type: 'model', provider: model.provider ?? '', id: model.id })
  }

  async setThinking(run: RunId, level: ThinkingLevel): Promise<void> {
    this.send(this.require(run), { type: 'thinking', level })
  }

  async retune(run: RunId, change: Retune): Promise<Retuned> {
    const entry = this.require(run)
    if (
      entry.child ||
      !entry.channel?.connected ||
      entry.handle.sessionId !== change.sessionId ||
      entry.words.size ||
      entry.held.size
    ) {
      throw new WorkerRefusedError('the same idle conversation is not available for a size change')
    }
    return new Promise((resolve, reject) => {
      const stop = this.onSignal(run, (signal) => {
        if (signal.type !== 'retuned' || signal.operation !== change.operation) return
        clearTimeout(timer)
        stop()
        if (signal.problem) reject(new WorkerRefusedError(signal.problem))
        else resolve(signal)
      })
      const timer = setTimeout(() => {
        stop()
        reject(new Error('the host did not acknowledge the size change; its outcome is unknown'))
      }, 20_000)
      timer.unref?.()
      try {
        this.send(entry, { type: 'retune', ...change })
      } catch (err) {
        clearTimeout(timer)
        stop()
        reject(err)
      }
    })
  }

  async modelOf(run: RunId): Promise<WorkerModel | null> {
    const said = this.require(run).model
    if (!said) return null
    const slash = said.indexOf('/')
    return slash < 0 ? { id: said } : { provider: said.slice(0, slash), id: said.slice(slash + 1) }
  }

  async name(run: RunId, _title: string): Promise<void> {
    this.require(run)
    throw new Error(`the durable harness ${this.capabilities.why.rename}`)
  }

  async abort(run: RunId): Promise<void> {
    this.send(this.require(run), { type: 'abort' })
  }

  /**
   * Pi Durable's own compaction, on a headless run, between turns: settled once the summary is in
   * its conversation, keeping its session. Told to keep, under their own headings, what exists
   * nowhere but there (`MUST_CARRY`). An agent in a lane compacts by itself (`why.compact`).
   */
  async compact(run: RunId): Promise<void> {
    const entry = this.require(run)
    if (!entry.child) throw new Error(`the durable harness ${this.capabilities.why.compact}`)
    await this.ask(entry, { type: 'compact' })
  }

  async stop(run: RunId): Promise<void> {
    const entry = this.runs.get(run)
    // Not supervised here — a window that opened after its lane ended — and still the host's: its
    // launch file is the run's own name for it, so the host is told to end it all the same.
    if (!entry) return endOnHost(hostPaths(join(this.opts.runDir, DURABLE)), this.launchFile(run))
    this.takeUnsent(run)
    this.runs.delete(run)
    if (entry.child) {
      this.end(entry, 'it was stopped')
      return
    }
    if (entry.channel?.connected) entry.channel.send({ type: 'shutdown' })
    // Not connected, its agent is still the host's: told there, so stopping it stops it.
    else await endOnHost(hostPaths(join(this.opts.runDir, DURABLE)), this.launchFile(run))
    await entry.channel?.close()
  }

  onSignal(run: RunId, listener: WorkerSignalListener): Unsubscribe {
    let set = this.listeners.get(run)
    if (!set) {
      set = new Set()
      this.listeners.set(run, set)
    }
    set.add(listener)
    return () => {
      this.listeners.get(run)?.delete(listener)
    }
  }

  async list(): Promise<WorkerHandle[]> {
    return [...this.runs.values()].map((entry) => ({ ...entry.handle }))
  }

  /**
   * The runs of the agents its home's host holds, whether or not their lanes are open: an agent is
   * the host's, and a lane only a view of it. Null where the host did not answer in time.
   */
  held(): Promise<string[] | null> {
    return heldOnHost(hostPaths(join(this.opts.runDir, DURABLE)))
  }

  /**
   * Let go without ending anything: a lane is its own process, and carries on. A headless run has
   * no lane to carry on in, so letting go of it is ending it — closed, so its store holds what it
   * was doing, and the next start carries on from there.
   *
   * A lane's agent that has said nothing yet may not have reached its host — a window that started
   * one and closed at once, as `tade run start` does — and under `pty` its lane ends with the
   * window, taking the only thing that would have opened it. So it is handed to the host here,
   * as its lane would have, before anything is let go of.
   */
  async detach(): Promise<void> {
    const runs = [...this.runs.values()]
    for (const entry of runs) this.takeUnsent(entry.handle.run)
    this.runs.clear()
    await this.handToHost(runs)
    for (const entry of runs) if (entry.child) this.end(entry, 'the window let go of it')
    await Promise.all(runs.map((entry) => entry.channel?.close()))
  }

  async shutdown(): Promise<void> {
    for (const entry of this.runs.values()) {
      // Ended, not let go of: nothing is handed to the host.
      entry.opens = null
      if (entry.channel?.connected) entry.channel.send({ type: 'shutdown' })
    }
    await this.detach()
  }

  /** Each lane's `open` that its agent has not answered yet, said to the host (`detach`). */
  private async handToHost(runs: readonly Run[]): Promise<void> {
    const opens = runs.flatMap((entry) => (entry.opens ? [entry.opens] : []))
    if (opens.length === 0) return
    const paths = hostPaths(join(this.opts.runDir, DURABLE))
    const socket = await reachHost(paths, { within: this.opts.handMs ?? HAND_MS })
    if (!socket) {
      for (const entry of runs) this.keepUntold(entry)
      this.opts.onWarning(
        `${opens.length} agent(s) had not reached the agent host when Tade let go of them, and no host answered in time: they start again when their lanes are opened (its log: ${paths.log})`,
      )
      return
    }
    const lines = opens.map((one) => `${JSON.stringify(one)}\n`).join('')
    await new Promise<void>((resolve) => socket.end(lines, () => resolve()))
    socket.destroy()
    for (const entry of runs) if (entry.opens) this.forgetUntold(entry.handle.task)
  }

  /** A first instruction no host took, kept for the next start of its task (`launchSpec`). */
  private keepUntold(entry: Run): void {
    if (!entry.opens?.opening) return
    try {
      const { model, modelGiven, strictRoute, family, thinking } = DurableLaunch.parse(
        JSON.parse(readFileSync(entry.opens.launch, 'utf8')),
      )
      const said: Untold = {
        opening: entry.opens.opening,
        model,
        modelGiven,
        strictRoute,
        family,
        thinking,
      }
      const path = untoldPath(this.opts.runDir, entry.handle.task)
      writeFileSync(path, `${JSON.stringify(said, null, 2)}\n`, { mode: 0o600 })
    } catch (err) {
      this.opts.onWarning(
        `${entry.handle.task} was not told its first instruction, and it could not be kept: ${(err as Error).message}`,
      )
    }
  }

  /** What `keepUntold` kept for a task; null where there is none, or it cannot be read, said. */
  private untold(task: string): Untold | null {
    try {
      return Untold.parse(JSON.parse(readFileSync(untoldPath(this.opts.runDir, task), 'utf8')))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.opts.onWarning(
          `could not read the first instruction ${task} was not told: ${(err as Error).message}`,
        )
      return null
    }
  }

  /** A host has it. One left behind is said once all the same (`openingId`). */
  private forgetUntold(task: string): void {
    try {
      rmSync(untoldPath(this.opts.runDir, task), { force: true })
    } catch (err) {
      this.opts.onWarning(
        `could not take away the first instruction ${task} has been told: ${(err as Error).message}`,
      )
    }
  }

  /** End a headless run: told to close its store, then its group ended, its pipes let go of. */
  private end(entry: Run, why: string): void {
    for (const [, waiting] of entry.pending) waiting.reject(new Error(why))
    entry.pending.clear()
    const child = entry.child
    if (!child) return
    const line = `${JSON.stringify({ type: 'command', command: { type: 'shutdown' } })}\n`
    // Written only to a pipe still open: one already shut is a run already going.
    if (child.stdin?.writable) child.stdin.write(line)
    endHeadless(child)
  }

  /** A request to a headless run, settled by its reply (`wire.ts`). */
  private ask(
    entry: Run,
    message: { type: 'say'; message: string; whenBusy: 'steer' | 'followUp' } | { type: 'compact' },
  ): Promise<void> {
    const child = entry.child
    if (!child?.stdin?.writable) {
      return Promise.reject(new Error(`${entry.spec.run} is not running`))
    }
    const id = ++entry.asked
    return new Promise<void>((resolve, reject) => {
      entry.pending.set(id, { resolve, reject })
      child.stdin?.write(`${JSON.stringify({ ...message, id })}\n`)
    })
  }

  private dispatch(run: RunId, signal: WorkerSignal): void {
    const entry = this.runs.get(run)
    // Its agent said something, so the host has it: nothing for `detach` to hand over.
    if (entry?.opens) this.forgetUntold(entry.handle.task)
    if (entry) entry.opens = null
    if (entry && !entry.child && !entry.hears && signal.type !== 'received') {
      // A lane started before lanes said `received` is talking, so it is connected: what waited
      // for it is told now, and trusted as it always was.
      for (const one of [...entry.words.values()]) {
        if (one.posted) continue
        this.post(entry, one)
        entry.words.delete(one.id)
        this.settle(one)
      }
    }
    if (entry) {
      switch (signal.type) {
        case 'started':
          entry.handle.sessionId = signal.sessionId
          entry.model = signal.model ?? entry.model
          entry.thinking = signal.thinking ?? entry.thinking
          break
        case 'permission_request':
          entry.held.add(signal.requestId)
          break
        case 'permission_resolved':
          entry.held.delete(signal.requestId)
          break
        case 'received': {
          if (signal.id === null) {
            // Connected, and it hears: what waited for it goes now.
            entry.hears = true
            for (const one of entry.words.values()) if (!one.posted) this.post(entry, one)
            break
          }
          const one = entry.words.get(signal.id)
          if (!one) break
          one.received = true
          this.settle(one)
          break
        }
        case 'delivered':
          entry.words.delete(signal.id)
          break
        case 'unsent': {
          const one = signal.id ? entry.words.get(signal.id) : undefined
          if (!one) break
          entry.words.delete(one.id)
          this.settle(one, new WorkerRefusedError(`its agent could not be given it: ${signal.why}`))
          break
        }
        case 'usage':
          // A plan's reading arrives with the answer whose usage this is: held before the turn
          // ends, which is when the supervisor writes it down (`plan_said`).
          if (signal.plan) void this.readLimits()
          break
        default:
          break
      }
    }
    for (const listener of this.listeners.get(run) ?? []) {
      try {
        listener(signal)
      } catch {
        // A broken listener must never take the channel down with it.
      }
    }
  }

  /** The newest plan reading a lane of this account left, held for `limits()`. */
  private async readLimits(): Promise<void> {
    try {
      this.planLimits = newer(
        this.planLimits,
        keptLimits(await readFile(this.limitsFile(), 'utf8')),
      )
    } catch {
      // Nothing heard yet: the next answer brings one.
    }
  }

  private send(entry: Run, command: WorkerCommand): void {
    if (entry.child) {
      if (!entry.child.stdin?.writable) throw new Error(`${entry.spec.run} is not running`)
      entry.child.stdin.write(`${JSON.stringify({ type: 'command', command })}\n`)
      return
    }
    if (!entry.channel?.connected) {
      throw new Error(
        `${entry.spec.run} is not connected to Tade yet: its lane has not started, or has ended`,
      )
    }
    entry.channel.send(command)
  }

  private require(run: RunId): Run {
    const entry = this.runs.get(run)
    if (!entry) throw new WorkerNotFoundError(run)
    return entry
  }

  private storeOf(task: string): string {
    return storePath(this.opts.runDir, task)
  }

  /**
   * The newest plan reading any of its stores kept, on the answer that carried it: what a window
   * shows where the file its agents keep the newest in is gone. A store that cannot be read is
   * passed over and said; it says nothing about the others.
   */
  private storedLimits(): PlanLimits | null {
    let held: PlanLimits | null = null
    let names: string[] = []
    try {
      names = readdirSync(join(this.opts.runDir, DURABLE)).filter((one) => one.endsWith('.sqlite'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    for (const name of names) {
      try {
        held = newer(held, limitsInStore(join(this.opts.runDir, DURABLE, name)))
      } catch (err) {
        this.opts.onWarning(`could not read the plan kept in ${name}: ${(err as Error).message}`)
      }
    }
    return held
  }

  private launchFile(run: string): string {
    return join(this.opts.runDir, DURABLE, `${hashOf(run)}.launch.json`)
  }

  private filesDir(run: string): string {
    return join(this.opts.runDir, DURABLE, hashOf(run))
  }

  /** Where this account's lanes leave their plan reading: one plan per account. */
  private limitsFile(): string {
    // By the folder too where it is the person's: another folder is another plan.
    const { name = 'own', dir, theirs } = this.opts.account ?? {}
    const account = theirs ? `${name}\n${dir}` : name
    return join(this.opts.runDir, DURABLE, 'plans', `${hashOf(account)}.json`)
  }

  /** The person's own folder and what they call it, for the agent to read its guide and skills in. */
  private folderTold(): Pick<DurableLaunch, 'folder'> {
    const account = this.opts.account
    if (!account?.theirs || account.kind !== 'subscription') return {}
    return { folder: { name: account.name, dir: account.dir } }
  }

  private runEnv(spec: WorkerSpec): Record<string, string> {
    const account = this.opts.account
    return {
      ...(spec.env ?? {}),
      // The account is the lane's: pi-claude-code hands it to every `claude` it starts.
      ...(account?.kind === 'subscription' ? { CLAUDE_CONFIG_DIR: account.dir } : {}),
      [WORKER_ENV.socket]: runSocket(this.opts.socketDir, spec.run),
      [WORKER_ENV.run]: spec.run,
      [WORKER_ENV.task]: spec.task,
      [WORKER_ENV.approvals]: this.opts.approvals,
      ...(spec.extras?.tools ? { [WORKER_ENV.tools]: spec.extras.tools } : {}),
      ...(spec.title ? { [WORKER_ENV.title]: spec.title } : {}),
    }
  }
}

/** A model asked for outright, as one name; null for a family or none. */
function spelled(model: WorkerModel | undefined): string | null {
  if (!model || model.provider === 'family' || Object.hasOwn(FAMILIES, model.id)) return null
  const prefix = model.provider ? `${model.provider}/` : ''
  return model.id.startsWith(prefix) ? model.id : `${prefix}${model.id}`
}

function hashOf(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 12)
}

/** Where a run's supervision socket is: derived from the run, so both ends agree untold. */
export function runSocket(dir: string, run: string): string {
  return join(dir, `durable-${hashOf(run)}.sock`)
}
