import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  effectByName,
  lastingNode,
  type RequiredProgram,
  runProgram,
  type TaskId,
  THINKING_LEVELS,
  type ThinkingLevel,
  type ToolEffect,
  type Unsubscribe,
} from '@tade/core'
import {
  type AccountStatus,
  type ConversationRecord,
  endHeadless,
  Found,
  type HarnessLeftovers,
  type HarnessModel,
  type HarnessProbe,
  type HarnessSession,
  type HarnessSpend,
  type HistoryAsk,
  type HistoryPage,
  type LaunchSpec,
  type ModelFound,
  NO_WORK,
  openingWords,
  type PermissionDecision,
  type PlanLimits,
  type RunId,
  reaped,
  SignalChannel,
  type SignIn,
  type SignInHere,
  signInHere,
  steeredWords,
  type ToolAnswer,
  WORKER_ENV,
  type WorkAsk,
  type WorkerAdapter,
  type WorkerCapabilities,
  type WorkerHandle,
  type WorkerImage,
  type WorkerModel,
  WorkerNotFoundError,
  type WorkerSignal,
  type WorkerSignalListener,
  type WorkerSpec,
  type WorkPage,
  type WorkThread,
  workIn,
} from '@tade/harnesses-core'
import { piRecordFor } from './conversation.ts'
import { carryHere, folderOf, sessionsHere } from './folder.ts'
import {
  type AvailableModel,
  findModel,
  listedModels,
  loggedInProviders,
  usableModels,
} from './models.ts'
import {
  answerOfTask,
  conversationFileOf,
  historyOfTask,
  type SessionsAt,
  sessionFileFor,
  sessionFilesOf,
  sessionsRoot,
  usageOfTask,
} from './sessions.ts'
import { type Spent, spentBy, spentByMessage } from './usage.ts'
import { PI_WORK } from './work.ts'

// Drives pi as a Tade worker: pi runs the agent, Tade supervises it through
// the extension channel. Model and provider are pi's business, which is how
// one adapter covers API keys, subscriptions and local models alike.

export const EXTENSION_PATH = fileURLToPath(new URL('./tade.ts', import.meta.url))
/** Rewrites requests a provider in between would refuse; loaded into every pi Tade starts. */
export const COMPAT_PATH = fileURLToPath(new URL('./compat.ts', import.meta.url))

/** How long pi is given to say what it can run: it loads its extensions first, which takes about half a second. */
const LIST_MODELS_MS = 20_000

/**
 * The session a task's agent talks in, for the life of the task.
 *
 * Stable, because that is what makes reopening ordinary: pi creates a session
 * with this id the first time and continues it every time after, so nothing
 * has to decide whether this is a start or a resume.
 */
export function sessionIdFor(task: string): string {
  return `tade-${task.replace(/[^a-zA-Z0-9-]+/g, '-')}`
}

/**
 * Where a run's supervision socket lives.
 *
 * Hashed rather than named after the run, because run ids are lane ids —
 * `<project>/<task>/agent` — and those contain slashes, which would turn one
 * socket into three directories. Unix socket paths are also capped around 100
 * bytes, so a name that grows with the task name is a run that fails to start
 * for no reason a user could act on.
 */
export function runSocket(runDir: string, run: string): string {
  return join(runDir, `run-${createHash('sha1').update(run).digest('hex').slice(0, 12)}.sock`)
}

/** The pi binary that ships with this package. */
/**
 * A provider's error as a sentence: `400 {"error":{"message":"…"}}` becomes
 * the message and its status, and anything else is kept as it came.
 */
export function providerError(raw: string): string {
  const text = raw.trim()
  if (!text) return 'the model returned an error without saying why'
  const match = /^(\d{3})\s+(\{[\s\S]*\})$/.exec(text)
  if (match) {
    try {
      const body = JSON.parse(match[2] ?? '') as {
        error?: { message?: unknown } | string
        message?: unknown
      }
      const said =
        typeof body.error === 'string'
          ? body.error
          : typeof body.error?.message === 'string'
            ? body.error.message
            : typeof body.message === 'string'
              ? body.message
              : null
      if (said) return `${said} (${match[1]})`
    } catch {
      // Not JSON after all: keep it whole.
    }
  }
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

/** A pi event that reports something going wrong, as a sentence; null for anything else. */
export function problemOf(message: Record<string, unknown>): string | null {
  if (message.type === 'auto_retry_start') {
    const attempt = Number(message.attempt ?? 0)
    const most = Number(message.maxAttempts ?? 0)
    const seconds = Math.round(Number(message.delayMs ?? 0) / 1000)
    return `the model failed, trying again${most ? ` (${attempt} of ${most})` : ''}${seconds ? ` in ${seconds}s` : ''}: ${providerError(String(message.errorMessage ?? ''))}`
  }
  if (message.type === 'auto_retry_end' && message.success === false) {
    return `the model kept failing and pi gave up: ${providerError(String(message.finalError ?? ''))}`
  }
  if (message.type === 'extension_error') {
    const path = String(message.extensionPath ?? 'an extension')
    return `${path.split('/').at(-1)} failed in ${String(message.event ?? 'an event')}: ${String(message.error ?? '')}`
  }
  if (message.type === 'compaction_end' && typeof message.errorMessage === 'string') {
    return message.errorMessage
  }
  return null
}

/** The version of the pi a binary belongs to, from the package it ships in. */
function piVersion(bin: string): string | null {
  try {
    const manifest = join(dirname(bin), '..', '..', 'package.json')
    const version = (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/** The bundled pi, or null where there is none: a declaration must not throw. */
function installedPi(): string | null {
  try {
    return piBinary()
  } catch {
    return null
  }
}

export function piBinary(): string {
  // pi's exports map declares no `require` condition and does not expose
  // package.json, so neither require.resolve nor a subpath resolve works here.
  // Walk up for the installed package instead: correct under pnpm's layout and
  // identical whether we run under node or a test runner.
  const relative = join(
    'node_modules',
    '@earendil-works',
    'pi-coding-agent',
    'dist',
    'bundle',
    'cli.js',
  )
  let dir = fileURLToPath(new URL('.', import.meta.url))
  for (;;) {
    const cli = join(dir, relative)
    if (existsSync(cli)) return cli
    const parent = dirname(dir)
    if (parent === dir) {
      throw new Error('pi CLI not found: is @earendil-works/pi-coding-agent installed?')
    }
    dir = parent
  }
}

export interface PiAdapterOptions {
  /** Directory for per-run session files. */
  runDir: string
  /**
   * Where supervision sockets go. Defaults to `runDir`, which is fine for
   * short paths; Tade passes a short runtime directory because a socket path
   * over ~104 bytes fails to bind.
   */
  socketDir?: string
  /**
   * Load the supervision extension, so every tool call is held until Tade
   * answers. True for workers. False for the orchestrator, which is Tade's
   * own interface: gating its calls on an approval would mean asking
   * permission to answer "where are we".
   */
  supervise?: boolean
  /** Defaults to the bundled pi. */
  bin?: string
  /** Extra arguments appended to every launch. */
  args?: string[]
  /**
   * Whether this worker's tool calls are gated. Passed to the agent so it
   * knows what to do when Tade goes away: carry on, or refuse.
   */
  approvals?: 'bypass' | 'policy'
  env?: NodeJS.ProcessEnv
  /** Where pi keeps its sessions, when not its own default: for tests. */
  sessionsRoot?: string
  onWarning?: (message: string) => void
}

interface Run {
  handle: WorkerHandle
  /** Null when the agent runs in a lane: something else placed the process. */
  child: ChildProcess | null
  /** Null when the run is not supervised. */
  channel: SignalChannel | null
  pendingRpc: Map<string, (response: RpcResponse) => void>
  /**
   * Prompts pi has been sent and has not yet answered. pi answers one once its
   * preflight is over and the turn is under way; an abort that arrives before
   * then finds no turn to stop, says it stopped, and the turn runs on — so a
   * stop waits for these first (`abort`).
   */
  preparing: Set<Promise<unknown>>
  stdout: string
  /** The last things it wrote to stderr, which is where pi says why it would not start. */
  stderr: string
  rpcId: number
}

interface RpcResponse {
  type: 'response'
  command: string
  success: boolean
  error?: string
  data?: Record<string, unknown>
}

export class PiAdapter implements WorkerAdapter {
  readonly id = 'pi'
  /**
   * Null, because pi is the harness that *routes*: it reaches whatever the
   * route points it at — OpenRouter, an API key, something running here — so
   * the provider is a fact about the route and the route is what records it.
   */
  readonly provider = null
  readonly capabilities: WorkerCapabilities = {
    permissionGate: true,
    // All of it through the supervision extension, into the running session.
    steer: 'live',
    queue: 'live',
    answerInLane: 'none',
    abort: 'live',
    model: 'live',
    thinking: 'live',
    thinkingLevels: THINKING_LEVELS,
    rename: 'live',
    // Workers run as pi in a lane (`launchSpec()` + `supervise()`), which is
    // visible. The headless protocol is for the orchestrator, whose interface
    // Tade draws itself.
    visibleUi: true,
    resume: true,
    // pi's session remembers what it was on.
    resumeKeeps: true,
    // A turn cut off part way through leaves the session sitting at its
    // prompt, and the next thing said to it carries on that conversation.
    continues: true,
    background: false,
    images: 'inline',
    // The supervision extension gives every agent `tade_done`.
    done: true,
    // Its `input` event says whether words came from its own editor, which is
    // the person, or from Tade (`extension`, `rpc`).
    typed: true,
    nativeExtensions: true,
    skills: true,
    tools: true,
    // pi is given Tade's tools as an extension it loads, not as MCP servers.
    mcp: false,
    // `--mode rpc`: what the orchestrator runs under, drawn by Tade itself.
    headless: true,
    withoutOwnTools: true,
    // A prompt beginning "/name" runs an extension's command or a prompt
    // template by that name; its own `/compact` is its terminal's, not a prompt's.
    commands: [],
    // pi prices every message against its own catalog; a plan's limits are
    // the provider's to know.
    spend: { usd: 'exact', tokens: true, limits: 'none' },
    accounts: false,
    // `compact` over its protocol, between turns. Its system prompt is made
    // at every launch and kept in no session, so nothing it was told is pinned.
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
      questions: false,
      parts: false,
      everyMs: 500,
    },
    why: {
      background:
        'leaves nothing running after its turn: a command it starts is waited for inside the turn',
      answerInLane:
        "puts nothing up in its own terminal for a person: what it waits on is Tade's own approval, answered as one",
      'work.helpers': 'starts no helpers of its own',
      'work.todo': 'keeps no list of what there is to do',
      'work.progress':
        'writes down what a command printed only once the command is finished, so there is nothing to show while it runs',
      'work.questions': 'has no question with answers to choose from: it asks in words',
      'work.parts':
        'writes a message down once it is whole, so its words arrive together rather than as they are typed',
      scratch:
        'gives a session no temporary folder of its own: what its agents leave in the machine’s is not one task’s to delete',
      compact:
        'compacts only between turns, and an agent in a lane only when /compact is typed into it',
      accounts: 'keeps one set of sign-ins, in ~/.pi: you sign in to its providers inside pi',
      models:
        'runs the models of the providers you are signed in to, and has written no catalog here yet: open pi once and sign in with /login',
      mcp: 'is given tools as an extension it loads, which is how Tade hands it its own',
      spend: "pi prices each turn itself, but does not know how much of a plan's limits is used",
      limits: 'is never told what a plan has left; it prices each turn instead',
    },
  }

  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'pi',
      title: 'pi',
      why: 'being the agent: every lane Tade opens for work runs one',
      versionArgs: ['--version'],
      // pi is not looked up on PATH: Tade runs the copy in its own
      // node_modules, so that is the one to read a version from and the one
      // that moves when Tade does. A machine with no pi installed at all is
      // what `probe` is for.
      ...(installedPi() ? { at: installedPi() as string } : {}),
      install: { instead: 'it comes with Tade, so installing Tade again is what brings it back' },
    },
  ]

  private readonly runs = new Map<string, Run>()
  // Keyed by run rather than held on the run itself, so a caller can subscribe
  // before `start()` returns: the first signals arrive while it is still running.
  private readonly listeners = new Map<string, Set<WorkerSignalListener>>()
  private readonly sessionFiles = new Found()

  /** Where a headless run's session is kept, so it can be measured (`conversation.ts`). */
  readonly conversation: ConversationRecord = {
    recordFor: (task) => piRecordFor(task, join(this.opts.runDir, 'sessions')),
  }

  /**
   * What it leaves on the disk, for the sweep to find: a task's sessions under
   * its own sessions folder (`records`), and no temporary folders (`why.scratch`).
   */
  readonly leftovers: HarnessLeftovers = {
    scratches: async () => [],
    conversationFiles: (task) =>
      sessionFilesOf(task, this.opts.sessionsRoot ?? sessionsRoot(this.opts.env)),
  }
  private readonly opts: Required<
    Omit<
      PiAdapterOptions,
      'onWarning' | 'bin' | 'args' | 'env' | 'approvals' | 'socketDir' | 'sessionsRoot'
    >
  > & {
    sessionsRoot: string | undefined
    socketDir: string
    approvals: 'bypass' | 'policy'
    bin: string
    args: string[]
    env: NodeJS.ProcessEnv
    onWarning: (message: string) => void
  }

  constructor(opts: PiAdapterOptions) {
    this.opts = {
      runDir: opts.runDir,
      socketDir: opts.socketDir ?? opts.runDir,
      supervise: opts.supervise ?? true,
      approvals: opts.approvals ?? 'bypass',
      bin: opts.bin ?? piBinary(),
      args: opts.args ?? [],
      env: opts.env ?? process.env,
      sessionsRoot: opts.sessionsRoot,
      onWarning: opts.onWarning ?? (() => {}),
    }
  }

  async probe(): Promise<HarnessProbe> {
    try {
      const bin = this.opts.bin
      if (!existsSync(bin)) {
        return { ok: false, version: null, problems: [`pi is not installed at ${bin}`] }
      }
      return { ok: true, version: piVersion(bin), problems: [] }
    } catch (err) {
      return { ok: false, version: null, problems: [(err as Error).message] }
    }
  }

  /** pi's tools go by their lower-case names, which the policy's own table knows. */
  effectOf(tool: string): ToolEffect {
    if (tool === 'bash' || tool === 'powershell') return 'exec'
    return effectByName(tool)
  }

  conversationKey(task: string): string {
    return sessionIdFor(task)
  }

  async hasConversation(task: string, cwd: string): Promise<boolean> {
    const file = await sessionFileFor(task, cwd, this.recordsAt()).catch(() => null)
    return file !== null
  }

  async spent(task: string, cwd: string): Promise<HarnessSpend> {
    return usageOfTask(task, cwd, this.recordsAt())
  }

  history(task: string, cwd: string, ask: HistoryAsk): Promise<HistoryPage> {
    return historyOfTask(task, cwd, ask, {
      ...this.recordsAt(),
      headless: join(this.opts.runDir, 'sessions'),
    })
  }

  callAnswer(task: string, cwd: string, call: string): Promise<ToolAnswer | null> {
    return answerOfTask(task, cwd, call, {
      ...this.recordsAt(),
      headless: join(this.opts.runDir, 'sessions'),
    })
  }

  async work(task: string, cwd: string, ask: WorkAsk): Promise<WorkPage> {
    if ((ask.thread ?? null) !== null) return NO_WORK
    const at = { ...this.recordsAt(), headless: join(this.opts.runDir, 'sessions') }
    const look = () => conversationFileOf(task, cwd, at)
    return workIn(await this.sessionFiles.at(`${task}\n${cwd}`, look), ask, PI_WORK)
  }

  /** None: `why['work.helpers']`. */
  async workThreads(): Promise<WorkThread[]> {
    return []
  }

  async account(): Promise<AccountStatus> {
    try {
      const providers = await loggedInProviders(homedir(), this.opts.env)
      return {
        signedIn: providers.length > 0,
        who: providers.length > 0 ? providers.join(', ') : null,
        plan: null,
        method: 'pi',
        problem: providers.length > 0 ? null : 'pi is not signed in to any provider yet',
      }
    } catch (err) {
      return {
        signedIn: false,
        who: null,
        plan: null,
        method: 'pi',
        problem: (err as Error).message,
      }
    }
  }

  /**
   * pi's own sign-in: pi itself, where you type /login and choose a provider.
   * With no browser here, every provider's sign-in in pi prints a link and
   * takes back what the page gives you, so it is the same command said
   * differently. A Claude subscription is the one thing said against, because
   * since 2026-04-04 Anthropic bills one used from pi as extra usage — pi warns
   * about it too (`warnings.anthropicExtraUsage`) — and Claude Code is the
   * harness that uses it as a subscription.
   */
  signIn(here: SignInHere = signInHere(this.opts.env)): SignIn {
    const choose = here.browser
      ? 'Type /login, choose a provider, and follow pi.'
      : 'Type /login and choose a provider: pi prints a link to open on any device, and asks for what that page gives you back.'
    return {
      launch: { command: lastingNode(), args: [this.opts.bin], env: {} },
      how: `${choose} A Claude subscription belongs in Claude Code: through pi, Anthropic bills it as extra usage. Esc once pi is waiting, or Back to Tade, comes back here.`,
    }
  }

  /** Its sessions folder, a folder per working directory inside it: every conversation an agent had. */
  records(): readonly string[] {
    return [this.opts.sessionsRoot ?? sessionsRoot(this.opts.env)]
  }

  async signOut(): Promise<void> {
    throw new Error('pi signs out inside pi: open it and type /logout')
  }

  /** Nothing: pi is told what a turn costs, never what a subscription has left. */
  limits(): PlanLimits | null {
    return null
  }

  /** Nothing to ask: there is no plan here to be told about. */
  async askLimits(): Promise<PlanLimits | null> {
    return null
  }

  async prepareAccount(_share: boolean): Promise<void> {
    throw new Error(`pi ${this.capabilities.why.accounts}`)
  }

  async carryConversation(): Promise<boolean> {
    return false
  }

  /** Its record is the harness's own: nothing of Tade's to take away. */
  async forgetRecord(_task: string): Promise<boolean> {
    return false
  }

  /** None: `why.scratch`. */
  async scratch(): Promise<null> {
    return null
  }

  /** Nothing: a run is handed its pictures and Tade's own extension as they are, and writes no folder. */
  async forgetRuns(): Promise<RunId[]> {
    return []
  }

  async sessions(cwd: string, tasks: readonly TaskId[]): Promise<HarnessSession[]> {
    return sessionsHere(
      await folderOf(cwd, this.opts.sessionsRoot, this.opts.env),
      tasks,
      sessionIdFor,
      (task) => sessionFileFor(task, cwd, this.recordsAt()),
    )
  }

  async carrySession(session: string, task: TaskId, cwd: string): Promise<boolean> {
    return carryHere(await folderOf(cwd, this.opts.sessionsRoot, this.opts.env), session, {
      task,
      id: sessionIdFor(task),
      has: () => this.hasConversation(task, cwd),
    })
  }

  /** What pi can run on: its catalog, narrowed to what you are signed in to. */
  async models(): Promise<HarnessModel[]> {
    return usableModels(homedir(), this.opts.env).catch(() => [])
  }

  /**
   * A name the catalog cannot place is asked of pi itself before it is given
   * up on. A provider a pi extension registers exists only once pi has loaded
   * its extensions, so it is never in the files `models()` reads, and a
   * configured `provider: tade-test` was stepped over for whatever pi ran by
   * default: the provider of any key in the environment. Only a miss costs
   * the run, so a name the catalog has is answered as quickly as ever.
   */
  async resolveModel(said: string): Promise<ModelFound> {
    const usable = await this.models()
    const found = findModel(said, usable)
    if (found.ok) return found
    const listed = await this.listedModels()
    if (typeof listed === 'string') return { ok: false, reason: `${found.reason}; ${listed}` }
    const known = new Set(usable.map((model) => model.id))
    const more = listed.filter((model) => !known.has(model.id))
    return more.length > 0 ? findModel(said, [...usable, ...more]) : found
  }

  /** What pi says it can run, its extensions loaded, or why it could not say. */
  private async listedModels(): Promise<AvailableModel[] | string> {
    const unmade = await mkdir(this.opts.runDir, { recursive: true }).then(
      () => null,
      (failed: Error) => failed.message,
    )
    if (unmade) return `pi could not be asked for its models: ${unmade}`
    const ran = await runProgram(process.execPath, [this.opts.bin, '--list-models'], {
      cwd: this.opts.runDir,
      env: this.opts.env,
      timeoutMs: LIST_MODELS_MS,
    })
    if (ran.timedOut) return `pi did not list its models within ${LIST_MODELS_MS / 1000} s`
    const listed = ran.code === 0 ? listedModels(ran.stdout) : null
    if (listed) return listed
    // "No models available" is an answer, and the catalog's reason says it.
    if (ran.code === 0) return []
    const said = ran.stderr.trim().split('\n').at(-1)
    return `pi could not list its models (exit ${ran.code}${said ? `: ${said}` : ''})`
  }

  /** Where this adapter's pi files sessions: read from the environment `runEnv` launches it with. */
  private recordsAt(): SessionsAt {
    return this.opts.sessionsRoot ? { root: this.opts.sessionsRoot } : { env: this.opts.env }
  }

  /**
   * How to run pi as itself, in a lane you can watch, rather than as a
   * machine-protocol child of ours.
   *
   * Pair it with `supervise()`: that opens the channel this launch connects
   * back to.
   *
   * The session id is the whole point. pi's sessions are append-only and
   * survive being killed mid-turn — everything up to the kill is on disk, and
   * only the answer that never came back is missing — so naming the session
   * after the task means reopening is not a special case: the same command
   * line starts it the first time and continues it every time after.
   *
   * There is no `--session-dir` here on purpose. pi keeps sessions per working
   * directory, and every task has its own worktree, so they are already
   * partitioned by task — and leaving them where pi puts them means you can
   *`cd` into the worktree, run pi yourself, and be in the same conversation.
   *
   * Which is why the opening prompt is handed back on its own, in `opening`,
   * rather than as the last argument: the line without it is the line that
   * reattaches, and reopening Tade must say nothing to an agent that was
   * already told once.
   */
  launchSpec(spec: WorkerSpec): LaunchSpec {
    const launch = {
      command: lastingNode(),
      args: [
        this.opts.bin,
        ...this.modelArgs(spec.model),
        ...(spec.thinking ? ['--thinking', spec.thinking] : []),
        // pi has drawn fullscreen by default since 1.0, on the alternate
        // screen, where a lane keeps no scrollback; an agent's lane keeps its
        // history. pi before 1.0 exits on this flag.
        '--tui-mode',
        'regular',
        '--session-id',
        sessionIdFor(spec.task),
        '-e',
        EXTENSION_PATH,
        '-e',
        COMPAT_PATH,
        ...extrasArgs(spec),
        // None of pi's own tools — read, bash, edit, write — and Tade's kept:
        // a server's orchestrator, which reads code only by starting an agent.
        ...(spec.ownTools === false ? ['--no-builtin-tools'] : []),
        ...this.opts.args,
      ],
    }
    return {
      ...launch,
      env: this.runEnv(spec),
      // Appended last by whoever launches, so the opening instruction is not
      // mistaken for a flag — and left out of every launch after the first.
      ...(spec.prompt ? { opening: [openingWords(spec.prompt, this.capabilities)] } : {}),
    }
  }

  /**
   * Listen for an agent someone else is going to run.
   *
   * This is how a visible agent is supervised: Tade opens the channel, the
   * lane starts pi with `launchSpec()`, and the extension connects back to it.
   * The socket path is derived from the run id rather than passed around, so
   * both halves agree without having to be told.
   *
   * The channel is opened whatever the approval mode, because it carries the
   * journal as well as the gate: with approvals off nothing is ever held, and
   * we still want to know what the agent did and what it cost.
   */
  async supervise(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    const channel = await SignalChannel.listen({
      path: runSocket(this.opts.socketDir, spec.run),
      run: spec.run,
      onSignal: (signal) => this.dispatch(spec.run, signal),
      onWarning: this.opts.onWarning,
    })
    const run: Run = {
      handle: {
        run: spec.run,
        task: spec.task,
        sessionId: sessionIdFor(spec.task),
        startedAt: Date.now(),
        lane: spec.lane ?? null,
      },
      child: null,
      channel,
      pendingRpc: new Map(),
      preparing: new Set(),
      stdout: '',
      stderr: '',
      rpcId: 0,
    }
    this.runs.set(spec.run, run)
    return { ...run.handle }
  }

  async start(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    const socketPath = runSocket(this.opts.socketDir, spec.run)

    const channel = this.opts.supervise
      ? await SignalChannel.listen({
          path: socketPath,
          run: spec.run,
          onSignal: (signal) => this.dispatch(spec.run, signal),
          onWarning: this.opts.onWarning,
        })
      : null

    const launch = {
      command: lastingNode(),
      args: [
        this.opts.bin,
        '--mode',
        'rpc',
        // The same conversation every time, which is the whole of coming
        // back to it: pi makes it under this id once and continues it after.
        '--session-id',
        sessionIdFor(spec.task),
        ...this.modelArgs(spec.model),
        ...(spec.thinking ? ['--thinking', spec.thinking] : []),
        '--session-dir',
        join(this.opts.runDir, 'sessions'),
        ...(this.opts.supervise ? ['-e', EXTENSION_PATH] : []),
        '-e',
        COMPAT_PATH,
        ...extrasArgs(spec),
        ...(spec.ownTools === false ? ['--no-builtin-tools'] : []),
        ...this.opts.args,
      ],
    }

    // It has no lane to carry on in and nobody could find it again, so it
    // does not outlive Tade — however Tade ends.
    const watched = reaped(launch)
    const child = spawn(watched.command, watched.args, {
      cwd: spec.cwd,
      env: { ...this.runEnv(spec), ...spec.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, like every other process Tade starts: a child
      // in the terminal's foreground group is what Terminal.app names the
      // window after, and a model process is long-lived, so the window was
      // called `pi < node /the/whole/path` for as long as one was running.
      // The window's title is Tade's to write. What this costs is that a
      // group signal no longer reaches it, so `stop` signals the group.
      detached: true,
    })

    const run: Run = {
      handle: {
        run: spec.run,
        task: spec.task,
        sessionId: null,
        startedAt: Date.now(),
        lane: spec.lane ?? null,
      },
      child,
      channel,
      pendingRpc: new Map(),
      preparing: new Set(),
      stdout: '',
      stderr: '',
      rpcId: 0,
    }
    this.runs.set(spec.run, run)

    // Decoded by the streams rather than chunk by chunk: a long line arrives
    // in pieces, and a character cut between two of them would be read as two
    // U+FFFDs.
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.readStdout(run, chunk))
    child.stderr?.on('data', (chunk: string) => {
      run.stderr = (run.stderr + chunk).slice(-4_000)
    })
    child.on('exit', (code) => {
      // Whatever was waiting on an answer will not get one, and should say
      // why now rather than time out saying nothing: a model name pi could not
      // resolve ends the process before it reads a single command.
      const reason = exitReason(code, run.stderr)
      answerPending(run, reason)
      if (code !== 0 && code !== null) {
        this.dispatch(spec.run, { type: 'failed', run: spec.run, at: Date.now(), error: reason })
      }
      this.dispatch(spec.run, { type: 'exited', run: spec.run, at: Date.now(), code })
      void channel?.close()
    })

    const state = await this.rpc(run, { type: 'get_state' }).catch(() => null)
    const sessionId = state?.data?.sessionId
    if (typeof sessionId === 'string') run.handle.sessionId = sessionId

    if (spec.prompt.trim().length > 0)
      await this.prompt(spec.run, openingWords(spec.prompt, this.capabilities), spec.images ?? [])
    return { ...run.handle }
  }

  async prompt(
    run: RunId,
    message: string,
    images: readonly WorkerImage[] = [],
    opts: { whenBusy?: 'steer' | 'queue' } = {},
  ): Promise<void> {
    const entry = this.require(run)
    const attached =
      images.length > 0 ? { images: images.map((image) => ({ type: 'image', ...image })) } : {}
    // pi refuses a prompt that arrives mid-turn unless it says how to arrive,
    // and ignores the saying when it is not busy — so it is always said. Knowing
    // whether a turn is running from out here was a race: between two turns of
    // one answer, or a moment after sending, it looked idle and was not.
    const asked = this.rpc(entry, {
      type: 'prompt',
      message: steeredWords(message, this.capabilities),
      ...attached,
      streamingBehavior: opts.whenBusy === 'queue' ? 'followUp' : 'steer',
    })
    entry.preparing.add(asked)
    try {
      await asked
    } finally {
      entry.preparing.delete(asked)
    }
  }

  /** The model a run is actually on, which is not always the one asked for. */
  async modelOf(run: RunId): Promise<WorkerModel | null> {
    const state = await this.rpc(this.require(run), { type: 'get_state' }).catch(() => null)
    const model = state?.data?.model as { provider?: unknown; id?: unknown } | undefined
    if (typeof model?.id !== 'string') return null
    return {
      id: model.id,
      ...(typeof model.provider === 'string' ? { provider: model.provider } : {}),
    }
  }

  async steer(run: RunId, message: string): Promise<void> {
    message = steeredWords(message, this.capabilities)
    const entry = this.require(run)
    if (entry.channel?.connected) {
      entry.channel.send({ type: 'steer', message })
      return
    }
    await this.rpc(entry, { type: 'steer', message })
  }

  async queue(run: RunId, message: string): Promise<void> {
    message = steeredWords(message, this.capabilities)
    const entry = this.require(run)
    if (entry.channel?.connected) {
      entry.channel.send({ type: 'queue', message })
      return
    }
    await this.rpc(entry, { type: 'follow_up', message })
  }

  async decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    const entry = this.require(run)
    if (!entry.channel) throw new Error(`run ${run} is not supervised: nothing to decide`)
    entry.channel.send({
      type: 'decision',
      requestId,
      allow: decision.allow,
      reason: decision.reason ?? '',
    })
  }

  async answer(run: RunId, callId: string, result: { ok: boolean; text: string }): Promise<void> {
    const entry = this.require(run)
    if (!entry.channel) throw new Error(`run ${run} is not supervised: nothing to answer`)
    entry.channel.send({ type: 'extension_result', callId, ok: result.ok, text: result.text })
  }

  async name(run: RunId, title: string): Promise<void> {
    const entry = this.require(run)
    if (!entry.channel?.connected) throw new Error(`${run} is not connected: open its agent first`)
    entry.channel.send({ type: 'name', title })
  }

  async setThinking(run: RunId, level: ThinkingLevel): Promise<void> {
    const entry = this.require(run)
    // As with a model: asked over its channel, pi changes this session and
    // leaves every new session's default alone.
    if (!entry.child) {
      if (!entry.channel?.connected)
        throw new Error(`${run} is not connected: open its agent first`)
      entry.channel.send({ type: 'thinking', level })
      return
    }
    await this.rpc(entry, { type: 'set_thinking_level', level })
  }

  async setModel(run: RunId, model: WorkerModel): Promise<void> {
    const entry = this.require(run)
    // An agent in a lane has no protocol to ask over, only its channel; and
    // asked there, pi switches this session without making it every new
    // session's default, which is how one agent's choice leaked into others.
    if (!entry.child) {
      if (!entry.channel?.connected)
        throw new Error(`${run} is not connected: open its agent first`)
      entry.channel.send({ type: 'model', provider: model.provider ?? '', id: model.id })
      return
    }
    await this.rpc(entry, {
      type: 'set_model',
      ...(model.provider ? { provider: model.provider } : {}),
      modelId: model.id,
    })
  }

  async abort(run: RunId): Promise<void> {
    const entry = this.require(run)
    // An agent in a lane has no protocol, only its channel, which its
    // extension answers by aborting the session it was given.
    if (!entry.child) {
      if (!entry.channel?.connected)
        throw new Error(`${run} is not connected: open its agent first`)
      entry.channel.send({ type: 'abort' })
      return
    }
    // Asked once pi has answered what it was said: until then its turn does
    // not exist yet, and pi answers an abort with nothing to stop as done.
    // Bounded by the prompt's own deadline; a prompt it refused has no turn.
    // What pi did not answer is thrown, never taken as stopped: a caller that
    // says it stopped a turn still running is the failure this guards.
    await Promise.allSettled([...entry.preparing])
    await this.rpc(entry, { type: 'abort' })
  }

  /** Its own `compact`, given as long as a summary takes to write: minutes, not seconds. */
  async compact(run: RunId): Promise<void> {
    const entry = this.require(run)
    if (!entry.child) throw new Error(`pi ${this.capabilities.why.compact}`)
    await this.rpc(entry, { type: 'compact' }, 10 * 60_000)
    await this.sayContext(entry)
  }

  async stop(run: RunId): Promise<void> {
    const entry = this.runs.get(run)
    if (!entry) return
    entry.channel?.send({ type: 'shutdown' })
    // Null for an agent in a lane: the process is the lane's, and closing the
    // lane is what ends it. Killing it from here would leave the lane holding
    // a corpse.
    if (entry.child) endHeadless(entry.child)
    // Answered here and not left to its exit: `endHeadless` lets go of the
    // child, so nothing holds this process open until it says it exited, and
    // a `start()` still waiting on `get_state` never settled — the window that
    // closed while the orchestrator was starting then waited on it with an
    // empty event loop, and Node ended it with 13 halfway through closing.
    answerPending(entry, 'it was stopped')
    await entry.channel?.close()
    this.runs.delete(run)
  }

  onSignal(run: RunId, listener: WorkerSignalListener): Unsubscribe {
    let set = this.listeners.get(run)
    if (!set) {
      set = new Set()
      this.listeners.set(run, set)
    }
    set.add(listener)
    return () => set.delete(listener)
  }

  async list(): Promise<WorkerHandle[]> {
    return [...this.runs.values()].map((r) => ({ ...r.handle }))
  }

  /**
   * Close the channels and forget the runs, saying nothing to the agents.
   *
   * The distinction matters exactly as much as it does for lanes: `stop()`
   * tells an agent to shut down, and sending that because a window closed
   * would end every agent the tmux driver just went to the trouble of keeping
   * alive. Their extensions dial back when a window opens again.
   */
  async detach(): Promise<void> {
    for (const run of [...this.runs.values()]) {
      // Except the one Tade draws itself: it has no lane to carry on in, and
      // its pipes would hold this process open (`endHeadless`).
      if (run.child) endHeadless(run.child)
      await run.channel?.close()
      // Answered, never dropped: a promise nobody will ever settle is a caller
      // waiting forever (`stop`).
      answerPending(run, 'the window let go of it')
    }
    this.runs.clear()
  }

  async shutdown(): Promise<void> {
    for (const run of [...this.runs.keys()]) await this.stop(run)
  }

  private runEnv(spec: WorkerSpec): Record<string, string> {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(this.opts.env)) {
      if (typeof value === 'string') env[key] = value
    }
    env[WORKER_ENV.socket] = runSocket(this.opts.socketDir, spec.run)
    // What the agent should do when we are not reachable. Declared at launch
    // rather than discovered later, so it can never change underneath a run.
    env[WORKER_ENV.approvals] = this.opts.approvals
    env[WORKER_ENV.run] = spec.run
    env[WORKER_ENV.task] = spec.task
    if (spec.extras?.tools) env[WORKER_ENV.tools] = spec.extras.tools
    if (spec.title) env[WORKER_ENV.title] = spec.title
    if (spec.called) env[WORKER_ENV.called] = spec.called
    return env
  }

  private modelArgs(model: WorkerModel | undefined): string[] {
    if (!model) return []
    return model.provider
      ? ['--provider', model.provider, '--model', model.id]
      : ['--model', model.id]
  }

  private dispatch(run: RunId, signal: WorkerSignal): void {
    const entry = this.runs.get(run)
    if (!entry) return
    for (const listener of this.listeners.get(run) ?? []) {
      try {
        listener(signal)
      } catch {
        // a broken listener must not stop the others
      }
    }
  }

  /** Strict LF framing: pi's own requirement, and JSON strings may contain U+2028. */
  private readStdout(run: Run, chunk: string): void {
    run.stdout += chunk
    let index = run.stdout.indexOf('\n')
    while (index >= 0) {
      const line = run.stdout.slice(0, index).replace(/\r$/, '')
      run.stdout = run.stdout.slice(index + 1)
      if (line.trim()) this.readMessage(run, line)
      index = run.stdout.indexOf('\n')
    }
  }

  private readMessage(run: Run, line: string): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    if (message.type === 'response' && typeof message.id === 'string') {
      const resolve = run.pendingRpc.get(message.id)
      run.pendingRpc.delete(message.id)
      resolve?.(message as unknown as RpcResponse)
      return
    }
    // What the agent actually said. The supervision extension carries
    // structure; only this stream carries text, and it arrives per completed
    // block rather than per token.
    if (message.type === 'message_update') {
      const event = message.assistantMessageEvent as
        | { type?: string; content?: string; delta?: string }
        | undefined
      if (!this.opts.supervise && event?.type === 'text_delta' && event.delta) {
        this.dispatch(run.handle.run, {
          type: 'message_delta',
          run: run.handle.run,
          at: Date.now(),
          text: event.delta,
        })
      }
      if (event?.type === 'text_end' && typeof event.content === 'string' && event.content) {
        this.dispatch(run.handle.run, {
          type: 'message',
          run: run.handle.run,
          at: Date.now(),
          text: event.content,
        })
      }
      return
    }

    // Tool activity. A supervised run learns this from the extension, which
    // sees calls *before* they run and can hold them; without one, stdout is
    // the only source, and an unsupervised orchestrator should not be blind to
    // what it is doing.
    if (!this.opts.supervise && message.type === 'tool_execution_start') {
      this.dispatch(run.handle.run, {
        type: 'tool_call',
        run: run.handle.run,
        at: Date.now(),
        callId: String(message.toolCallId ?? ''),
        tool: String(message.toolName ?? ''),
        input: message.args,
      })
      return
    }
    // Turn boundaries. Supervised runs get these from the extension; without
    // one, a caller waiting to speak again would otherwise never be told the
    // agent had finished.
    if (!this.opts.supervise && message.type === 'turn_end') {
      // A request the provider refused still ends the turn — with nothing
      // said — so why is on the message, and must travel with it.
      const ended = message.message as { stopReason?: string; errorMessage?: string } | undefined
      const status =
        ended?.stopReason === 'error' ? 'error' : ended?.stopReason === 'aborted' ? 'aborted' : 'ok'
      this.dispatch(run.handle.run, {
        type: 'turn_done',
        run: run.handle.run,
        at: Date.now(),
        status,
        ...(status === 'error' ? { reason: providerError(ended?.errorMessage ?? '') } : {}),
      })
      return
    }
    // What a message cost. A supervised run is told by the extension, which
    // counts across the whole session; without one, each finished message and
    // each compaction carries its own usage, and a run nobody counts is money
    // nobody sees — the orchestrator is exactly that run.
    if (!this.opts.supervise && message.type === 'message_end') {
      const said = message.message as { model?: unknown } | undefined
      this.sayUsage(run, spentByMessage(said), typeof said?.model === 'string' ? said.model : null)
      return
    }
    if (!this.opts.supervise && message.type === 'compaction_end') {
      // No return: a compaction that failed is also a problem to say, below.
      const result = message.result as { usage?: unknown } | undefined
      this.sayUsage(run, spentBy({ type: 'compaction', usage: result?.usage }), null)
    }
    // Its own (`reason: threshold`, `overflow`) as well as one asked for, and
    // only one that left a summary: an aborted or failed one changed nothing.
    if (
      message.type === 'compaction_end' &&
      message.result &&
      message.aborted !== true &&
      typeof message.errorMessage !== 'string'
    ) {
      this.dispatch(run.handle.run, { type: 'compacted', run: run.handle.run, at: Date.now() })
    }
    // What went wrong on the way, that pi carries on after. Each is said, so
    // whoever is watching can fix the cause rather than wonder at the silence.
    const problem = problemOf(message)
    if (problem) {
      this.dispatch(run.handle.run, {
        type: 'problem',
        run: run.handle.run,
        at: Date.now(),
        text: problem,
      })
      return
    }
    if (!this.opts.supervise && message.type === 'agent_settled') {
      this.dispatch(run.handle.run, { type: 'idle', run: run.handle.run, at: Date.now() })
      void this.sayContext(run)
      return
    }
    if (!this.opts.supervise && message.type === 'tool_execution_end') {
      // The authoritative failure flag is on the result; the outer one reports
      // whether the execution itself blew up.
      const result = message.result as
        | { isError?: boolean; content?: Array<{ type?: string; text?: string }> }
        | undefined
      const said = (result?.content ?? [])
        .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
        .join('\n')
        .trim()
      this.dispatch(run.handle.run, {
        type: 'tool_result',
        run: run.handle.run,
        at: Date.now(),
        callId: String(message.toolCallId ?? ''),
        ok: !(result?.isError ?? message.isError ?? false),
        // What it answered, so a surface can show why a call failed; the name
        // when it said nothing.
        summary: said ? said.slice(0, 2_000) : String(message.toolName ?? ''),
      })
    }
  }

  /** Say what something cost, when it cost anything. */
  private sayUsage(run: Run, spent: Spent | null, model: string | null): void {
    if (!spent || (spent.tokens <= 0 && spent.usd <= 0)) return
    this.dispatch(run.handle.run, {
      type: 'usage',
      run: run.handle.run,
      at: Date.now(),
      model,
      ...spent,
    })
  }

  /** How full its context is: pi says so only when asked, so it is asked once a turn is over. */
  private async sayContext(run: Run): Promise<void> {
    const stats = await this.rpc(run, { type: 'get_session_stats' }).catch(() => null)
    const full = stats?.data?.contextUsage as { tokens?: unknown; percent?: unknown } | undefined
    if (typeof full?.percent !== 'number') return
    const tokens = typeof full.tokens === 'number' ? full.tokens : null
    const at = Date.now()
    this.dispatch(run.handle.run, {
      type: 'context',
      run: run.handle.run,
      at,
      tokens,
      percent: full.percent,
    })
  }

  private rpc(
    run: Run,
    command: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<RpcResponse> {
    // An agent in a lane speaks the extension channel, never this: there is no
    // stdin to write to, because its process belongs to the lane.
    const child = run.child
    if (!child) {
      return Promise.reject(
        new Error(`run ${run.handle.run} is in a lane: say it over the channel, not the protocol`),
      )
    }
    const id = `w${++run.rpcId}`
    return new Promise<RpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        run.pendingRpc.delete(id)
        reject(new Error(`pi did not answer ${String(command.type)}`))
      }, timeoutMs)
      timer.unref?.()
      run.pendingRpc.set(id, (response) => {
        clearTimeout(timer)
        if (response.success) resolve(response)
        else reject(new Error(response.error ?? `${response.command} failed`))
      })
      child.stdin?.write(`${JSON.stringify({ ...command, id })}\n`)
    })
  }

  private require(run: RunId): Run {
    const entry = this.runs.get(run)
    if (!entry) throw new WorkerNotFoundError(run)
    return entry
  }
}

/** Every answer a run is still waiting on, given now as a refusal saying `reason`. */
function answerPending(run: Run, reason: string): void {
  for (const [id, resolve] of run.pendingRpc) {
    run.pendingRpc.delete(id)
    resolve({ type: 'response', command: 'exit', success: false, error: reason })
  }
}

/**
 * End a model process, and whatever it started.
 *
 * It leads its own process group, so the group is what to signal: the pid
 * alone would leave the tools pi had spawned behind, still holding the
 * worktree. A group that has already gone — or a platform without them —
 * falls back to the child, which is the outcome either way.
 */
/** Why pi went away, in its own words where it left any. */
export function exitReason(code: number | null, stderr: string): string {
  const said = stderr
    .split('\n')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: pi colours its errors.
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter((line) => line !== '')
  const last = said.find((line) => /^error\b/i.test(line)) ?? said.at(-1)
  if (last) return last.replace(/^error:\s*/i, '')
  return code === null ? 'pi was stopped' : `pi exited with code ${code}`
}

/**
 * What extensions add, as pi takes it: instructions appended to its system
 * prompt, and skills and extensions loaded as its own. Tools arrive through
 * the environment instead, read by the extension on the other side.
 */
function extrasArgs(spec: WorkerSpec): string[] {
  const extras = spec.extras
  if (!extras) return []
  return [
    ...(extras.instructions?.trim() ? ['--append-system-prompt', extras.instructions] : []),
    ...(extras.skills ?? []).flatMap((path) => ['--skill', path]),
    ...(extras.extensions ?? []).flatMap((path) => ['-e', path]),
  ]
}
