import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { copyFile, mkdir, readFile, symlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  lastingNode,
  type RequiredProgram,
  runProgram,
  type TaskId,
  type ThinkingLevel,
  type ToolEffect,
  type Unsubscribe,
} from '@tade/core'
import {
  type AccountStatus,
  endHeadless,
  Found,
  forgetRunFiles,
  type HarnessAccount,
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
  PermissionNotPendingError,
  type PlanLimits,
  promptWithImages,
  type RunId,
  reaped,
  runFolderName,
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
import { TOOL_WAIT_MS } from '@tade/harnesses-core/agent-tools'
import { UNHEARD } from './ask.ts'
import { type ChannelRequest, CodexChannel } from './channel.ts'
import { carryThread, threadsIn } from './folder.ts'
import { type Missed, takeMissed } from './missed.ts'
import { askPlan } from './plan.ts'
import {
  answerOn,
  compactionsIn,
  contextIn,
  conversationKey,
  defaultHome,
  historyOn,
  limitsIn,
  rememberThread,
  rolloutFor,
  rolloutsOf,
  spentIn,
  spentOn,
  threadFile,
  threadOf,
  turnIn,
  whoIn,
} from './sessions.ts'
import { toml } from './toml.ts'
import { CODEX_WORK } from './work.ts'

// Drives Codex as a Tade worker: the official `codex`, unmodified, in a lane
// you can watch, signed in however its owner signed it in.
//
// Nothing of ours runs inside it the way the supervision extension runs inside
// pi. What it tells us arrives through its lifecycle hooks and, headless,
// through the events its non-interactive run prints — all handed to it for
// this run alone, as config overrides on the command line, so nothing in
// anybody's own `~/.codex` is touched. What we tell it is typed into its
// terminal, as a person would.

/**
 * Plain JavaScript, so a hook — several a tool call — costs what Node does and
 * not Node's type stripper and Tade's modules too (`hook.mjs` says why).
 */
export const HOOK_PATH = fileURLToPath(new URL('./hook.mjs', import.meta.url))
export const MCP_PATH = fileURLToPath(new URL('./mcp.ts', import.meta.url))

/** The harness's name, as tasks, routes and the journal say it. */
export const CODEX = 'codex'

/** How hard Codex can be told to think, least to most: its `model_reasoning_effort`. */
const EFFORTS: readonly ThinkingLevel[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** What of your own Codex a second account is given, when shared: never its sign-in. */
const SHARED = ['config.toml', 'AGENTS.md', 'skills', 'plugins', 'rules', 'prompts']

/** Tade's own tools, as Codex names a tool an MCP server brought. */
const OURS = 'mcp__tade__'

/** How long a hook Codex runs as it is ending may take: its own cap, in seconds. */
const LATE_S = 3

/**
 * An API key inherited from somebody's shell. Codex would pay with it rather
 * than with the account the agent was given, so it is dropped — except for an
 * account that is an API key, whose own key the launcher reads at the moment
 * it starts.
 */
const INHERITED_KEYS = ['CODEX_API_KEY', 'OPENAI_API_KEY']

/**
 * How an agent is started or brought back: one line either way.
 *
 * Codex makes the thread id itself and takes none from us, so the line looks
 * for the one Tade wrote down when this task's agent last said hello, and
 * resumes it when there is one. That keeps the line Tade writes down the one
 * that reattaches, wherever it is run from — and it carries no key: an
 * API-key account's key is read here, by the command that prints it, and
 * never written into an argument or an environment Tade stores.
 */
const LAUNCHER = [
  'look="$1"; key="$2"; bin="$3"; shift 3',
  `unset ${INHERITED_KEYS.join(' ')}`,
  'if [ -n "$key" ]; then',
  '  CODEX_API_KEY=$(sh -c "$key") || exit 1',
  '  OPENAI_API_KEY="$CODEX_API_KEY"',
  '  export CODEX_API_KEY OPENAI_API_KEY',
  'fi',
  'thread=""',
  'if [ -r "$look" ]; then thread=$(cat "$look"); fi',
  'if [ -n "$thread" ]; then exec "$bin" resume "$thread" "$@"; fi',
  'exec "$bin" "$@"',
].join('\n')

export interface CodexAdapterOptions {
  /** Directory for per-run files, and where the thread each task talks in is written down. */
  runDir: string
  /** Where supervision sockets go; a short path, because a long one fails to bind. */
  socketDir?: string
  approvals?: 'bypass' | 'policy'
  /** The `codex` to run. Found on the PATH by default. */
  bin?: string
  /**
   * The account: the folder Codex keeps its sign-in, config and threads in.
   * Its own default, `~/.codex`, unless another was chosen.
   */
  codexHome?: string
  env?: NodeJS.ProcessEnv
  /** Extra arguments appended to every launch, for tests that need it told something. */
  args?: string[]
  /** Type into an agent's terminal: how anything is said to it, since it listens nowhere else. */
  type?: (run: RunId, text: string) => Promise<void>
  onWarning?: (message: string) => void
  /**
   * The account it runs as, when not the default: its folder becomes the
   * Codex home, and an API-key account is paid for by the key its command
   * prints.
   */
  account?: HarnessAccount
  /** For tests: whose home the default account is in. */
  home?: string
}

interface Waiter<T> {
  resolve: (value: T) => void
}

interface Run {
  handle: WorkerHandle
  /** What it was started with: what every launch and every turn is built from. */
  spec: WorkerSpec
  /** The socket its hooks report over. */
  channel: CodexChannel | null
  /**
   * Whether Tade draws this conversation itself, in which case a turn is a
   * process of ours rather than something happening in a lane.
   */
  headless: boolean
  /** The process running the turn, for a headless run: the one Tade draws itself. */
  child?: ChildProcess | null
  /** The last it wrote to standard error, which is where it says why it would not start. */
  stderr?: string
  /** Tade asked for the turn to stop, so the end of it is not a failure. */
  aborting?: boolean
  /** Whether a turn is running, as its hooks said. `starting` until the session has begun. */
  turn: 'starting' | 'running' | 'idle'
  /** Said while a turn ran, to be said once it ends. */
  queued: string[]
  /** A name chosen while a turn ran, given once it ends. */
  naming: string | null
  /**
   * What is being typed into its terminal, in order. Everything typed goes
   * through here: a paste and its Enter from two callers at once would land
   * as one message sent twice and another never sent.
   */
  typing: Promise<void>
  held: Map<string, Waiter<PermissionDecision>>
  calls: Map<string, Waiter<{ ok: boolean; text: string }>>
  /** A name was chosen by a person, so none is guessed. */
  named: boolean
  titled: boolean
  /** What Tade's extensions give this agent, said at every session start. */
  told: string
  /** The thread Codex is keeping this conversation in, once it has said. */
  thread: string | null
  /** What the rollout had spent when we last said, so each turn sends only the difference. */
  spent: HarnessSpend
  model: string | null
  /** How full the context was when we last said, so it is said only when it moves. */
  fullness: number | null
  /** How many compactions its rollout held when we last looked, so each new one is said. */
  compactions: number
  /** Where the files this run was handed live. */
  dir: string
  /**
   * What a turn has printed, taken one line at a time. The events are an
   * order — the thread is named before anything is said in it — and answering
   * two at once loses that order.
   */
  events: Promise<void>
}

export class CodexAdapter implements WorkerAdapter {
  readonly id = CODEX
  /** OpenAI, through its own sign-in: Codex reaches nothing else. */
  readonly provider = 'openai'
  readonly capabilities: WorkerCapabilities = {
    // Its PreToolUse hook holds the call until Tade answers, and a refusal
    // from that hook is what stops it.
    permissionGate: true,
    // Typed while a turn runs, Codex takes it into the turn it is running.
    steer: 'live',
    // Typed at any time: Codex answers it when the turn it is in ends.
    queue: 'live',
    answerInLane: 'none',
    abort: 'live',
    model: 'restart',
    thinking: 'restart',
    thinkingLevels: EFFORTS,
    rename: 'idle',
    visibleUi: true,
    resume: true,
    // A resumed thread starts on the account's own default, so the model and
    // the effort are said again at every launch.
    resumeKeeps: false,
    // A turn that ends in an error ends the turn and nothing else: the
    // thread is still there, and the next thing said to it goes on with it.
    continues: true,
    background: false,
    images: 'path',
    done: true,
    nativeExtensions: false,
    // Named to it at every session start, with where to read each — which is
    // how Codex's own skills reach it too, since it finds those in folders
    // Tade has no business writing into.
    skills: true,
    tools: true,
    mcp: true,
    // `codex exec --json`: a turn run to completion under Codex's own event
    // stream, which is how Tade draws the thing you talk to.
    headless: true,
    withoutOwnTools: false,
    // Its terminal runs "/name" as one of its own commands.
    commands: ['compact'],
    // Told as each turn ends, and askable outright between them (`askLimits`).
    spend: { usd: 'none', tokens: true, limits: 'anytime' },
    accounts: true,
    // Run headless it is one `codex exec` per turn, with nothing to say
    // `/compact` to in between; what Tade tells it arrives at every session
    // start (`SessionStart`), so nothing it was told is pinned.
    compact: 'none',
    pins: false,
    scratch: false,
    work: {
      messages: true,
      calls: true,
      // A summary of it, where the model gives one.
      thinking: true,
      helpers: false,
      todo: true,
      progress: false,
      questions: true,
      parts: false,
      everyMs: 500,
    },
    why: {
      background:
        'has not been taught to say what an agent leaves running after its turn, so one between turns is read as waiting',
      withoutOwnTools:
        'Codex is not yet told to leave out its own shell and files, so it does not run as a server’s orchestrator',
      answerInLane:
        'puts nothing up that Tade reads as a question with options, so what it asks in its own terminal is answered there',
      'work.helpers':
        'keeps what a helper did as a thread of its own, which Tade cannot yet tell is this agent’s',
      'work.progress':
        'writes down what a command printed only once the command is finished, so there is nothing to show while it runs',
      'work.parts':
        'writes a message down once it is whole, so its words arrive together rather than as they are typed',
      scratch:
        'gives a session no temporary folder of its own: what its agents leave in the machine’s is not one task’s to delete',
      compact:
        'has /compact only in its own terminal, and runs one process per turn when Tade draws it, with nothing in between to ask',
      model:
        'takes a model only when it starts, so changing it starts the agent again, keeping the conversation',
      models:
        'names its own models (codex debug models), and the codex on this machine did not answer',
      thinking:
        'takes how hard to think only when it starts, so changing it starts the agent again, keeping the conversation',
      rename: 'renames a thread only between turns, so a new name waits for the turn to end',
      images: 'is shown a picture as a file it is told about, since its terminal cannot take one',
      nativeExtensions:
        'has no place for pi extensions: their tools and skills still reach it, their own code does not',
      spend:
        'counts tokens but never prices them, so what a Codex agent cost in money is not a number anybody here can honestly give',
    },
  }

  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'codex',
      title: 'Codex',
      why: 'being the agent, for every task set to run in it',
      versionArgs: ['--version'],
      install: { npm: '@openai/codex' },
    },
  ]

  private readonly runs = new Map<string, Run>()
  /**
   * Runs being taken in, until whoever asked has them: what reaches one
   * meanwhile waits, rather than being answered by nobody — which its hook
   * took for heard, and for an approval.
   */
  private readonly arriving = new Map<string, Promise<void>>()
  private readonly listeners = new Map<string, Set<WorkerSignalListener>>()
  private readonly rollouts = new Found()
  private readonly opts: Required<Omit<CodexAdapterOptions, 'type' | 'account'>> & {
    type: CodexAdapterOptions['type']
    account: HarnessAccount | undefined
  }
  private planLimits: PlanLimits | null = null

  /**
   * What it leaves on the disk, for the sweep to find: a task's rollouts under
   * its own sessions folder (`records`), and no temporary folders (`why.scratch`).
   */
  readonly leftovers: HarnessLeftovers = {
    scratches: async () => [],
    conversationFiles: (task) => rolloutsOf(task, this.opts.runDir, this.opts.codexHome),
  }

  constructor(opts: CodexAdapterOptions) {
    const home = opts.home ?? homedir()
    this.opts = {
      runDir: opts.runDir,
      socketDir: opts.socketDir ?? opts.runDir,
      approvals: opts.approvals ?? 'bypass',
      bin: opts.bin ?? 'codex',
      args: opts.args ?? [],
      codexHome: opts.account?.dir ?? opts.codexHome ?? defaultHome(home),
      env: opts.env ?? process.env,
      type: opts.type,
      onWarning: opts.onWarning ?? (() => {}),
      home,
      account: opts.account,
    }
  }

  async probe(): Promise<HarnessProbe> {
    const said = await runProgram(this.opts.bin, ['--version'], {
      timeoutMs: 10_000,
      env: this.accountEnv(),
    })
    if (said.code !== 0) {
      return {
        ok: false,
        version: null,
        problems: [
          // What is wrong, never how to install it: setup says this machine's
          // line beside it, out of the `install` in `programs` above.
          said.missing
            ? `Codex is not installed (no ${this.opts.bin} on the PATH)`
            : `Codex would not say its version: ${said.stderr.trim() || `it exited ${said.code}`}`,
        ],
      }
    }
    const version = /\d+\.\d+\.\d+/.exec(said.stdout)?.[0] ?? null
    const who = await this.account()
    return {
      ok: who.signedIn,
      version,
      problems: who.signedIn
        ? []
        : [
            who.problem ??
              'Codex is not signed in: sign in to it from Settings, or run codex login',
          ],
    }
  }

  /**
   * Codex's tools by what they do, under both the names it uses in a hook —
   * which are Claude Code's, because its hooks speak that language — and the
   * ones it writes into its own rollout. Anything unknown is judged as unknown.
   */
  effectOf(tool: string): ToolEffect {
    switch (tool) {
      case 'Read':
      case 'read_file':
      case 'Glob':
      case 'Grep':
      case 'LS':
      case 'list_dir':
      case 'view_image':
        return 'read'
      case 'Write':
      case 'Edit':
      case 'apply_patch':
      case 'write_file':
        return 'write'
      case 'Bash':
      case 'shell':
      case 'unified_exec':
      case 'write_stdin':
        return 'exec'
      default:
        return 'other'
    }
  }

  conversationKey(task: string): string {
    return conversationKey(task)
  }

  /**
   * Whether this task's agent has a thread to come back to: one Tade wrote
   * down, and that Codex still has the record of. A note pointing at a thread
   * Codex has forgotten is not a conversation.
   */
  async hasConversation(task: string, _cwd: string): Promise<boolean> {
    const thread = await threadOf(task, this.opts.runDir)
    if (!thread) return false
    return (await rolloutFor(thread, this.opts.codexHome)) !== null
  }

  async spent(task: string, _cwd: string): Promise<HarnessSpend> {
    return spentOn(task, this.opts.runDir, this.opts.codexHome)
  }

  history(task: string, _cwd: string, ask: HistoryAsk): Promise<HistoryPage> {
    return historyOn(task, this.opts.runDir, this.opts.codexHome, ask)
  }

  callAnswer(task: string, _cwd: string, call: string): Promise<ToolAnswer | null> {
    return answerOn(task, this.opts.runDir, this.opts.codexHome, call)
  }

  async work(task: string, _cwd: string, ask: WorkAsk): Promise<WorkPage> {
    if ((ask.thread ?? null) !== null) return NO_WORK
    const thread = await threadOf(task, this.opts.runDir)
    if (thread === null) return workIn(null, ask, CODEX_WORK)
    const file = await this.rollouts.at(thread, () => rolloutFor(thread, this.opts.codexHome))
    return workIn(file, ask, CODEX_WORK)
  }

  /** None: `why['work.helpers']`. */
  async workThreads(): Promise<WorkThread[]> {
    return []
  }

  sessions(cwd: string, tasks: readonly TaskId[]): Promise<HarnessSession[]> {
    return threadsIn(cwd, this.opts.codexHome, this.opts.runDir, tasks)
  }

  carrySession(session: string, task: TaskId, cwd: string): Promise<boolean> {
    return carryThread(session, task, cwd, this.opts.codexHome, this.opts.runDir)
  }

  /**
   * What it can be started on, as Codex's own catalog names them. Asked of
   * Codex rather than kept here, because a list of models written down would
   * be out of date the first time one came out.
   */
  async models(): Promise<HarnessModel[]> {
    const said = await runProgram(this.opts.bin, ['debug', 'models'], {
      timeoutMs: 20_000,
      maxBuffer: 32 * 1024 * 1024,
      env: this.accountEnv(),
    })
    return catalogIn(said.code === 0 ? said.stdout : '')
  }

  /**
   * "gpt-5.3-codex", "the codex model": a name among what Codex offers, or a
   * full model name taken as it was said, for Codex to accept or refuse.
   */
  async resolveModel(said: string): Promise<ModelFound> {
    const words = said
      .toLowerCase()
      .replace(/^(the\s+)?/, '')
      .replace(/\s+model$/, '')
      .replace(/^openai\//, '')
      .trim()
    if (!words) return { ok: false, reason: 'which model?' }
    const offered = await this.models()
    const slugs = offered.map((model) => model.id.split('/').slice(1).join('/'))
    const exact = slugs.find((slug) => slug.toLowerCase() === words)
    if (exact) return { ok: true, provider: 'openai', id: exact }
    const near = slugs.filter((slug) => slug.toLowerCase().includes(words))
    if (near.length === 1 && near[0]) return { ok: true, provider: 'openai', id: near[0] }
    // A name that reads like a model's own is taken as it was said — the
    // catalog is what Codex shows people, not everything it will run, and
    // there may be no Codex here to ask at all. Codex says whether it knows
    // it; what is refused here is a name no model was ever called.
    if (/^[a-z0-9][a-z0-9.-]*\d[a-z0-9.-]*$/.test(words)) {
      return { ok: true, provider: 'openai', id: words }
    }
    return {
      ok: false,
      reason:
        slugs.length > 0
          ? `Codex runs ${slugs.slice(0, 6).join(', ')}: which is "${said}"?`
          : `Codex did not say which models it runs, so "${said}" cannot be placed`,
    }
  }

  /** How much of its plan the account has used, as the last agent to report it said. */
  limits(): PlanLimits | null {
    return this.planLimits
  }

  /**
   * Its app server asked outright (`plan.ts`), as the account it runs as, and
   * the answer kept as if an agent had said it. An account paid by key has no
   * plan to ask about, and one that could not answer keeps what it had.
   */
  async askLimits(timeoutMs: number): Promise<PlanLimits | null> {
    if (this.opts.account?.kind === 'api-key') return null
    const heard = await askPlan(this.opts.bin, this.accountEnv(), timeoutMs, (why) =>
      this.opts.onWarning(`Codex could not be asked how much of its plan is used: ${why}`),
    )
    if (heard) this.planLimits = heard
    return heard
  }

  /**
   * Who it is signed in as. How, from `codex login status`, which reads and
   * asks nothing of anybody; who and on what plan, from the claims in the
   * sign-in Codex keeps, because its answer says only how.
   */
  async account(): Promise<AccountStatus> {
    const none = { signedIn: false, who: null, plan: null, method: null }
    if (this.opts.account?.kind === 'api-key') {
      return {
        ...none,
        signedIn: Boolean(this.opts.account.key),
        method: 'api-key',
        problem: this.opts.account.key ? null : 'this account has no API key yet',
      }
    }
    // Signed out, it says so and exits non-zero: the answer is on standard
    // output either way.
    const ran = await runProgram(this.opts.bin, ['login', 'status'], {
      timeoutMs: 10_000,
      env: this.accountEnv(),
    })
    if (ran.missing) return { ...none, problem: 'Codex is not installed' }
    try {
      if (!ran.stdout.trim()) throw new Error(ran.stderr.trim() || `it exited ${ran.code}`)
      const method = methodIn(ran.stdout)
      if (!method) return { ...none, problem: 'not signed in yet' }
      const { who, plan } = await whoIn(this.opts.codexHome)
      return { signedIn: true, who, plan, method, problem: null }
    } catch (err) {
      return {
        ...none,
        problem: `Codex would not say who it is signed in as: ${(err as Error).message}`,
      }
    }
  }

  /**
   * Its own sign-in, in a terminal you can see: it opens your browser, and
   * whatever it is given goes where Codex keeps it — Tade never sees it. With
   * no browser here, its device-code sign-in, which is what Codex itself says
   * to use "on a remote or headless machine". An API-key account has nothing
   * to sign in to: its key is kept by Tade.
   */
  signIn(here: SignInHere = signInHere(this.opts.env)): SignIn | null {
    if (this.opts.account?.kind === 'api-key') return null
    return {
      launch: {
        command: this.opts.bin,
        args: here.browser ? ['login'] : ['login', '--device-auth'],
        env: this.ownFolder() ? { CODEX_HOME: this.opts.codexHome } : {},
      },
      how: here.browser
        ? 'Codex opens your browser to sign in to your ChatGPT account. If it asks, confirm the code it shows you here.'
        : 'Codex shows a link and a code: open the link on any device, sign in to your ChatGPT account and enter the code. Device-code sign-in has to be turned on first, in ChatGPT’s security settings.',
    }
  }

  /**
   * Its rollouts, a folder per day under `sessions` — never its sign-in beside
   * them, which a restore on another machine is signed in to again.
   */
  records(): readonly string[] {
    return [join(this.opts.codexHome, 'sessions')]
  }

  async signOut(): Promise<void> {
    const ran = await runProgram(this.opts.bin, ['logout'], {
      timeoutMs: 30_000,
      env: this.accountEnv(),
    })
    if (ran.code !== 0) throw new Error(ran.stderr.trim() || `codex logout exited ${ran.code}`)
  }

  /**
   * A folder of its own, private to you, with your own config, skills and
   * plugins linked in when shared. Its sign-in is its own: that is the point
   * of it, so nothing of the sign-in is copied and the first thing an account
   * needs is to be signed in.
   */
  async prepareAccount(share: boolean): Promise<void> {
    if (!this.ownFolder()) return
    const dir = this.opts.codexHome
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (!share) return
    // Yours: the default account's folder, whose settings this one takes.
    const mine = defaultHome(this.opts.home)
    for (const entry of SHARED) {
      const from = join(mine, entry)
      const to = join(dir, entry)
      if (!existsSync(from) || existsSync(to)) continue
      await symlink(from, to).catch(() => {})
    }
  }

  /**
   * Copy a task's thread into another account's folder, where that account's
   * Codex will find it and carry on, and write down the same thread for it:
   * the conversation is a file, and it does not belong to the account that
   * wrote it.
   */
  async carryConversation(task: string, _cwd: string, to: WorkerAdapter): Promise<boolean> {
    if (!(to instanceof CodexAdapter) || to.opts.codexHome === this.opts.codexHome) return false
    const thread = await threadOf(task, this.opts.runDir)
    if (!thread) return false
    const from = await rolloutFor(thread, this.opts.codexHome)
    if (!from) return false
    const target = join(to.opts.codexHome, relative(this.opts.codexHome, from))
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await copyFile(from, target)
    await rememberThread(task, to.opts.runDir, thread)
    return true
  }

  /** Its record is the harness's own: nothing of Tade's to take away. */
  async forgetRecord(_task: string): Promise<boolean> {
    return false
  }

  /** None: `why.scratch`. */
  async scratch(): Promise<null> {
    return null
  }

  /** Each run's folder of the pictures it was pointed at: never its thread, which is the task's. */
  forgetRuns(runs: readonly RunId[]): Promise<RunId[]> {
    return forgetRunFiles(join(this.opts.runDir, 'codex'), runs, (run) => [runFolderName(run)])
  }

  /** Whether this account has a folder of its own, rather than Codex's default. */
  private ownFolder(): boolean {
    // Judged against where Codex looks when left alone — the real home —
    // whatever `home` this adapter was made with: anywhere else has to be said.
    return this.opts.codexHome !== defaultHome(homedir())
  }

  launchSpec(spec: WorkerSpec): LaunchSpec {
    const launch = {
      command: '/bin/sh',
      args: [
        '-c',
        LAUNCHER,
        'tade-codex',
        threadFile(spec.task, this.opts.runDir),
        this.opts.account?.kind === 'api-key' ? (this.opts.account.key ?? '') : '',
        this.opts.bin,
        ...this.overrides(spec, { hooks: true }),
        // Tade's own gate decides what is held; Codex asking as well would
        // ask twice, in a lane nobody may be looking at.
        '--ask-for-approval',
        'never',
        // Codex's own containment, turned off: what an agent may reach is
        // the harness's business and never Tade's, and Tade's gate is what
        // decides here. Its flag, not a setting of ours.
        '--sandbox',
        'danger-full-access',
        // Tade wrote the hooks it is being given, one launch at a time.
        '--dangerously-bypass-hook-trust',
        // `--skip-git-repo-check` belongs to `codex exec` and nowhere else:
        // given to the one that draws a terminal, Codex refuses the line and
        // the lane holds a usage message instead of an agent. What answers
        // the question in a terminal is the folder being trusted, above.
        ...this.opts.args,
      ],
    }
    return {
      ...launch,
      env: this.runEnv(spec),
      // Its first message, said at the first launch only.
      ...(spec.prompt
        ? {
            opening: [
              promptWithImages(
                openingWords(spec.prompt, this.capabilities),
                spec.images,
                this.filesDir(spec.run),
              ),
            ],
          }
        : {}),
    }
  }

  async supervise(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    let arrived = (): void => {}
    const arriving = new Promise<void>((resolve) => {
      arrived = resolve
    })
    this.arriving.set(spec.run, arriving)
    let taken = (): void => {}
    try {
      const socket = runSocket(this.opts.socketDir, spec.run)
      const channel = await CodexChannel.listen({
        path: socket,
        onRequest: (request) => this.onRequest(spec.run, request),
        onWarning: this.opts.onWarning,
      })
      // What its hooks could not tell while Tade was away (`missed.ts`), once it
      // can be told: taken either way, since a launch is a new process and what
      // an old one left is not about it.
      const missed = await takeMissed(socket).catch((err: unknown) => {
        this.opts.onWarning(
          `could not read the turn a Codex agent ended while Tade was away, so it is not said: ${(err as Error).message}`,
        )
        return null
      })
      const run = await this.newRun(spec, { channel })
      this.runs.set(spec.run, run)
      if (spec.alreadyRunning) {
        const rollout = run.thread ? await rolloutFor(run.thread, this.opts.codexHome) : null
        const text = rollout
          ? await readFile(rollout, 'utf8').catch((err: unknown) => {
              this.opts.onWarning(
                `could not read ${rollout}, so a Codex agent taken back is taken to be between turns: ${(err as Error).message}`,
              )
              return ''
            })
          : ''
        const under = turnIn(text)
        taken = () => this.takenBack(run, missed, under)
      }
      return { ...run.handle }
    } finally {
      // On the next turn of the loop, once whoever took it has the run: where
      // it is first, then whatever reached it meanwhile.
      setTimeout(() => {
        taken()
        if (this.arriving.get(spec.run) === arriving) this.arriving.delete(spec.run)
        arrived()
      }, 0)
    }
  }

  /**
   * Run Codex as a child of ours, under its own event stream rather than
   * drawing a terminal: what the thing you talk to needs, since Tade draws
   * that conversation itself.
   *
   * Codex runs one instruction to the end and exits, so a turn is a process:
   * each one resumes the same thread, which is what keeps it one conversation.
   * Nothing is gated here — it is Tade's own interface — so the only hook it
   * is given is the one that tells it what Tade is.
   */
  async start(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    const channel = await CodexChannel.listen({
      path: runSocket(this.opts.socketDir, spec.run),
      onRequest: (request) => this.onRequest(spec.run, request),
      onWarning: this.opts.onWarning,
    })
    const run = await this.newRun(spec, { channel, headless: true })
    this.runs.set(spec.run, run)
    this.say(run, { type: 'started', sessionId: run.thread, model: run.model, thinking: null })
    if (spec.prompt.trim())
      await this.prompt(spec.run, openingWords(spec.prompt, this.capabilities), spec.images ?? [])
    return { ...run.handle }
  }

  private async newRun(
    spec: WorkerSpec,
    opts: { channel: CodexChannel; headless?: boolean },
  ): Promise<Run> {
    const thread = await threadOf(spec.task, this.opts.runDir)
    // A conversation it comes back to arrives with its history, which was
    // counted by whoever was watching then: counted from here, not from zero.
    const rollout = thread ? await rolloutFor(thread, this.opts.codexHome) : null
    const record = rollout
      ? await readFile(rollout, 'utf8').catch((err: unknown) => {
          this.opts.onWarning(
            `could not read ${rollout}, so what ${spec.task} spent and its compactions are counted from nothing: ${(err as Error).message}`,
          )
          return ''
        })
      : ''
    return {
      handle: {
        run: spec.run,
        task: spec.task,
        sessionId: thread,
        startedAt: Date.now(),
        lane: spec.lane ?? null,
      },
      spec,
      channel: opts.channel,
      headless: opts.headless === true,
      child: null,
      stderr: '',
      turn: opts.headless ? 'idle' : 'starting',
      queued: [],
      naming: null,
      typing: Promise.resolve(),
      held: new Map(),
      calls: new Map(),
      named: Boolean(spec.title),
      // Titled by its work already (`WorkerSpec.called`), so not by its opening prompt.
      titled: Boolean(spec.called),
      told: contextFor(spec),
      thread,
      spent: spentIn(record),
      model: spec.model ? modelName(spec.model) : null,
      fullness: null,
      compactions: compactionsIn(record),
      dir: this.filesDir(spec.run),
      events: Promise.resolve(),
    }
  }

  async prompt(
    run: RunId,
    message: string,
    images: readonly WorkerImage[] = [],
    opts: { whenBusy?: 'steer' | 'queue' } = {},
  ): Promise<void> {
    const entry = this.require(run)
    const text = promptWithImages(steeredWords(message, this.capabilities), images, entry.dir)
    if (opts.whenBusy === 'queue') await this.queueOn(entry, text)
    else await this.steerOn(entry, text)
  }

  async steer(run: RunId, message: string): Promise<void> {
    message = steeredWords(message, this.capabilities)
    await this.steerOn(this.require(run), message)
  }

  async queue(run: RunId, message: string): Promise<void> {
    message = steeredWords(message, this.capabilities)
    await this.queueOn(this.require(run), message)
  }

  async decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    const entry = this.require(run)
    const waiter = entry.held.get(requestId)
    if (!waiter) throw new PermissionNotPendingError(requestId)
    entry.held.delete(requestId)
    waiter.resolve(decision)
  }

  async answer(run: RunId, callId: string, result: { ok: boolean; text: string }): Promise<void> {
    const entry = this.require(run)
    const waiter = entry.calls.get(callId)
    if (!waiter) return
    entry.calls.delete(callId)
    waiter.resolve(result)
  }

  /** What it is thinking with, as its hooks or its events last said. */
  async modelOf(run: RunId): Promise<WorkerModel | null> {
    const entry = this.require(run)
    return entry.model ? { provider: 'openai', id: entry.model } : null
  }

  async setModel(_run: RunId, _model: WorkerModel): Promise<void> {
    // Never typed as `/model`: in Codex that is a menu a person picks from,
    // and what it saves is not this session's business alone.
    throw new Error(`Codex ${this.capabilities.why.model}`)
  }

  async setThinking(_run: RunId, _level: ThinkingLevel): Promise<void> {
    throw new Error(`Codex ${this.capabilities.why.thinking}`)
  }

  async name(run: RunId, title: string): Promise<void> {
    const entry = this.require(run)
    const flat = title.replace(/\s+/g, ' ').trim()
    if (!flat) return
    entry.named = true
    if (entry.child) return
    if (entry.turn === 'idle') await this.type(entry, `/rename ${flat}`)
    else entry.naming = flat
  }

  async compact(run: RunId): Promise<void> {
    this.require(run)
    throw new Error(`Codex ${this.capabilities.why.compact}`)
  }

  async abort(run: RunId): Promise<void> {
    const entry = this.require(run)
    if (entry.turn !== 'running') return
    entry.aborting = true
    if (entry.child) {
      // A turn is a process here: ending it is how it is stopped, and what it
      // said so far is already in the thread.
      this.kill(entry.child)
      return
    }
    // Escape, as a key and not as text. Its Interrupt hook says the turn
    // ended; this says so too, for a Codex that ran none.
    await this.inTurn(entry, () => this.keys(entry, '\x1b'))
    this.settle(entry, 'aborted')
  }

  async stop(run: RunId): Promise<void> {
    const entry = this.require(run)
    if (entry.child) endHeadless(entry.child)
    // A lane is closed by whoever opened it; this lets go of the channel.
    await this.forget(entry)
  }

  onSignal(run: RunId, listener: WorkerSignalListener): Unsubscribe {
    const set = this.listeners.get(run) ?? new Set()
    set.add(listener)
    this.listeners.set(run, set)
    return () => {
      set.delete(listener)
      if (set.size === 0 && this.listeners.get(run) === set) this.listeners.delete(run)
    }
  }

  async list(): Promise<WorkerHandle[]> {
    return [...this.runs.values()].map((run) => ({ ...run.handle }))
  }

  /**
   * Let go of every agent without ending it: they carry on in their lanes.
   *
   * A turn Tade draws itself is a process of ours with no lane to carry on
   * in, so letting go of it is ending it: its pipes would hold this process
   * open after the window closed (`endHeadless`).
   */
  async detach(): Promise<void> {
    for (const run of [...this.runs.values()]) {
      if (run.child) endHeadless(run.child)
      await this.forget(run)
    }
  }

  async shutdown(): Promise<void> {
    await this.detach()
  }

  // --- what the agent says ------------------------------------------------------

  private async onRequest(run: RunId, request: ChannelRequest): Promise<unknown> {
    // Reaching a run while it is taken in, it waits until it is (`arriving`).
    await this.arriving.get(run)
    const entry = this.runs.get(run)
    // Nobody here to hear it — a run let go of, or never taken back — and said
    // so, for a hook to keep what it had to say for a window that does, and to
    // refuse a tool call nobody can approve rather than let it through.
    if (!entry) return UNHEARD
    switch (request.kind) {
      case 'hook':
        return { output: await this.onHook(entry, request.event) }
      case 'done':
        this.say(entry, { type: 'done', summary: request.summary })
        return { ok: true }
      case 'call':
        return new Promise((resolve) => {
          entry.calls.set(request.callId, { resolve })
          this.say(entry, {
            type: 'extension_call',
            callId: request.callId,
            tool: request.tool,
            input: request.input,
          })
        })
      case 'cancel':
        // Said only of a call still waiting: Tade's answer is what ends it,
        // and that still comes, to a tool server that no longer wants it.
        if (entry.calls.has(request.callId)) {
          this.say(entry, { type: 'extension_cancelled', callId: request.callId })
        }
        return {}
    }
  }

  private async onHook(entry: Run, event: Record<string, unknown>): Promise<unknown> {
    const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : null)
    switch (event.hook_event_name) {
      case 'SessionStart': {
        // In a lane, the session has begun and waits to be told something.
        // Headless, `codex exec` runs this hook inside the turn `runTurn`
        // already started, whose own events and exit end it: idle here, and
        // that end was dropped (`settle`) and the next message started a
        // second process on the same thread.
        if (!entry.headless) entry.turn = 'idle'
        entry.model = str('model') ?? entry.model
        await this.learnThread(entry, str('session_id'))
        this.say(entry, {
          type: 'started',
          sessionId: entry.thread,
          model: entry.model,
          thinking: null,
        })
        // Anything said before it could listen, said now it can.
        setTimeout(() => void this.flush(entry), 500).unref?.()
        // What Tade's extensions give this agent, said at every session start:
        // appended to Codex's own instructions, never replacing them.
        return entry.told
          ? {
              hookSpecificOutput: {
                hookEventName: 'SessionStart',
                additionalContext: entry.told,
              },
            }
          : null
      }
      case 'UserPromptSubmit': {
        entry.turn = 'running'
        this.say(entry, { type: 'turn_started' })
        const prompt = str('prompt') ?? ''
        // A turn it started itself, when something it left running finished,
        // is not anybody's words to name the work after.
        if (!entry.named && !entry.titled && !prompt.startsWith('<task-notification>')) {
          const title = firstWords(prompt)
          if (title) {
            entry.titled = true
            this.say(entry, { type: 'titled', title, named: false })
          }
        }
        return null
      }
      case 'PreToolUse': {
        const callId = str('tool_use_id') ?? `${Date.now()}`
        const tool = toolName(str('tool_name') ?? '')
        const input = event.tool_input ?? {}
        this.say(entry, { type: 'tool_call', callId, tool, input, writes: writesOf(tool, input) })
        if (this.opts.approvals !== 'policy') return null
        const decision = await new Promise<PermissionDecision>((resolve) => {
          entry.held.set(callId, { resolve })
          this.say(entry, {
            type: 'permission_request',
            requestId: callId,
            tool,
            input,
            summary: describeToolCall(tool, input),
          })
        })
        // Codex takes only a refusal from this hook: saying nothing is how it
        // is told to carry on, and a refusal has to say why.
        if (decision.allow) return null
        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: decision.reason || 'refused in Tade',
          },
        }
      }
      case 'PostToolUse': {
        this.say(entry, {
          type: 'tool_result',
          callId: str('tool_use_id') ?? '',
          ok: true,
          summary: '',
        })
        return null
      }
      case 'Stop': {
        const said = str('last_assistant_message')
        if (said) this.say(entry, { type: 'message', text: said })
        await this.sayUsage(entry)
        this.settle(entry, 'ok')
        return null
      }
      case 'Interrupt': {
        // Codex says when a turn was cut short, so nothing here has to be
        // guessed from what it drew.
        await this.sayUsage(entry)
        this.settle(entry, 'aborted')
        return null
      }
      case 'SessionEnd': {
        // Codex is gone: a turn still open ended with it, and never finished.
        if (entry.turn === 'running') this.settle(entry, 'aborted')
        entry.turn = 'starting'
        return null
      }
      default:
        return null
    }
  }

  /** Write down the thread Codex made, so the next launch comes back to it. */
  private async learnThread(entry: Run, thread: string | null): Promise<void> {
    if (!thread || thread === entry.thread) return
    entry.thread = thread
    entry.handle.sessionId = thread
    await rememberThread(entry.handle.task, this.opts.runDir, thread).catch((err: unknown) =>
      this.opts.onWarning(
        `could not write down which Codex thread ${entry.handle.task} talks in, so it will start a new one next time: ${(err as Error).message}`,
      ),
    )
  }

  /**
   * What the turn spent, how full the context is and how much of the plan is
   * used, from Codex's own rollout: the ledger, read as the turn ends.
   */
  private async sayUsage(entry: Run): Promise<void> {
    if (!entry.thread) return
    const file = await rolloutFor(entry.thread, this.opts.codexHome)
    if (!file) return
    const text = await readFile(file, 'utf8').catch(() => '')
    if (!text) return
    const limits = limitsIn(text, Date.now())
    if (limits) this.planLimits = limits
    // Its own, when the context filled in the middle of a turn, as well as
    // /compact typed into its terminal: only the rollout says one happened.
    const compactions = compactionsIn(text)
    if (compactions > entry.compactions) this.say(entry, { type: 'compacted' })
    entry.compactions = compactions
    const full = contextIn(text)
    if (full && full.percent !== entry.fullness) {
      entry.fullness = full.percent
      this.say(entry, { type: 'context', tokens: full.tokens, percent: full.percent })
    }
    const now = spentIn(text)
    const was = entry.spent
    const tokens = now.tokens - was.tokens
    if (tokens <= 0) return
    entry.spent = now
    if (now.model) entry.model = now.model
    this.say(entry, {
      type: 'usage',
      model: now.model,
      input: now.input - was.input,
      output: now.output - was.output,
      cacheRead: now.cacheRead - was.cacheRead,
      cacheWrite: now.cacheWrite - was.cacheWrite,
      tokens,
      // Codex prices nothing it writes down, so nothing is made up here.
      usd: 0,
    })
  }

  /**
   * A run taken back, once whoever took it has it: the turn that ended while
   * Tade was away, said when it ended (`missed.ts`), then where it is now — in
   * a turn, since it began, where what was left or its rollout (`turnIn`) says
   * one is under way, and idle where neither does — unless a hook has said
   * since. No hook says either until a turn ends, so one taken back idle
   * stayed `starting`: drawn as working, and everything said to it held.
   */
  private takenBack(
    entry: Run,
    missed: Missed | null,
    under: { since: number | null } | null,
  ): void {
    if (this.runs.get(entry.handle.run) !== entry) return
    if (missed) {
      const cut = missed.event.hook_event_name === 'Interrupt'
      this.say(entry, { type: 'turn_done', status: cut ? 'aborted' : 'ok' }, missed.at)
    }
    if (entry.turn !== 'starting') return
    const began = missed?.began ?? (under ? (under.since ?? Date.now()) : undefined)
    if (began !== undefined) {
      entry.turn = 'running'
      this.say(entry, { type: 'turn_started' }, began)
      return
    }
    entry.turn = 'idle'
    this.say(entry, { type: 'idle' })
    setTimeout(() => void this.flush(entry), 300).unref?.()
  }

  /** A turn is over: say how, then say whatever was waiting for it to be. */
  private settle(entry: Run, status: 'ok' | 'error' | 'aborted', reason?: string): void {
    // A turn already said to have ended is not said again — Escape says it,
    // then Codex's Interrupt hook does. One that began before it could be
    // heard, while the run was `starting`, ends like any other.
    if (entry.turn === 'idle') return
    entry.turn = 'idle'
    const aborted = entry.aborting === true
    entry.aborting = false
    this.say(entry, {
      type: 'turn_done',
      status: aborted ? 'aborted' : status,
      ...(reason ? { reason } : {}),
    })
    this.say(entry, { type: 'idle' })
    // After Codex has drawn its prompt again: typed into a turn that is still
    // closing, it would be taken as a steer into it.
    setTimeout(() => void this.flush(entry), 300).unref?.()
  }

  // --- a turn as a process, for the one Tade draws itself -------------------------

  /** Start a turn: `codex exec`, on this run's own thread, printing its events. */
  private async runTurn(entry: Run, message: string): Promise<void> {
    const spec = entry.spec
    const launch = {
      command: this.opts.bin,
      args: [
        'exec',
        ...(entry.thread ? ['resume', entry.thread] : []),
        ...this.overrides(spec, { hooks: true, gate: false }),
        // Codex's own flag, as above: containment is the harness's to decide.
        '--sandbox',
        'danger-full-access',
        '--dangerously-bypass-hook-trust',
        '--skip-git-repo-check',
        '--json',
        ...this.opts.args,
        // Read from standard input: what is said never goes on a command
        // line, where every process table would have it.
        '-',
      ],
    }
    // It has no lane to carry on in and nobody could find it again, so it
    // does not outlive Tade — however Tade ends.
    const watched = reaped(launch)
    const child = spawn(watched.command, watched.args, {
      cwd: spec.cwd,
      env: { ...this.accountEnv(), ...this.runEnv(spec), ...spec.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, like everything Tade starts: a long-lived model
      // process in the terminal's foreground group is what the terminal names
      // its window after.
      detached: true,
    })
    entry.child = child
    entry.stderr = ''
    entry.turn = 'running'
    this.say(entry, { type: 'turn_started' })
    let rest = ''
    // Decoded by the streams rather than chunk by chunk: a long line arrives
    // in pieces, and a character cut between two of them would be read as two
    // U+FFFDs.
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      rest += chunk
      for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
        const line = rest.slice(0, end).trim()
        rest = rest.slice(end + 1)
        if (line) entry.events = entry.events.then(() => this.onEvent(entry, line)).catch(() => {})
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      entry.stderr = (entry.stderr + chunk).slice(-4_000)
    })
    // `close` rather than `exit`: the last of what a turn printed can still be
    // on its way when the process is already gone, and a turn that ended
    // before its own last line was read is one whose answer went missing.
    child.on('close', (code) => {
      entry.child = null
      void entry.events.then(() => this.ended(entry, code))
    })
    child.on('error', (err) => {
      entry.child = null
      this.say(entry, { type: 'failed', error: `Codex would not start: ${err.message}` })
      this.settle(entry, 'error', err.message)
    })
    child.stdin?.end(message)
  }

  /** A turn's process is gone, and everything it printed has been read. */
  private ended(entry: Run, code: number | null): void {
    if (entry.turn === 'running') {
      // A process that ended before it said anything says why from what it
      // wrote, rather than leaving a caller waiting on a turn that never comes.
      if (code !== 0 && code !== null && entry.aborting !== true) {
        this.say(entry, { type: 'failed', error: exitReason(code, entry.stderr ?? '') })
      }
      this.settle(entry, code === 0 ? 'ok' : 'error')
    }
    void this.flush(entry)
  }

  /** What a turn printed, line by line, as Tade's own signals. */
  private async onEvent(entry: Run, line: string): Promise<void> {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      // Not ours to read: anything Codex prints that is not its event stream.
      return
    }
    const item = (event.item ?? {}) as Record<string, unknown>
    switch (event.type) {
      case 'thread.started': {
        const thread = typeof event.thread_id === 'string' ? event.thread_id : null
        await this.learnThread(entry, thread)
        return
      }
      case 'turn.started':
        return
      case 'item.started': {
        const tool = itemTool(item)
        if (tool) {
          this.say(entry, {
            type: 'tool_call',
            callId: String(item.id ?? ''),
            tool,
            input: item,
            writes: writesOf(tool, item),
          })
        }
        return
      }
      case 'item.completed': {
        if (item.type === 'agent_message') {
          const text = typeof item.text === 'string' ? item.text : ''
          if (text.trim()) this.say(entry, { type: 'message', text })
          return
        }
        if (item.type === 'error') {
          const said = String(item.message ?? '')
          // Codex says the flags Tade passed back to it as items; they are
          // what Tade asked for, not something anybody has to go and fix.
          if (said && !said.includes('--dangerously-')) {
            this.say(entry, { type: 'problem', text: said })
          }
          return
        }
        if (itemTool(item)) {
          const code = item.exit_code
          this.say(entry, {
            type: 'tool_result',
            callId: String(item.id ?? ''),
            ok: item.status !== 'failed' && (typeof code !== 'number' || code === 0),
            summary:
              item.status === 'failed' ? String(item.aggregated_output ?? '').slice(0, 300) : '',
          })
        }
        return
      }
      case 'turn.completed': {
        this.sayTurnUsage(entry, event.usage)
        this.settle(entry, 'ok')
        return
      }
      case 'turn.failed': {
        const error = (event.error ?? {}) as Record<string, unknown>
        this.settle(entry, 'error', String(error.message ?? 'the model returned an error'))
        return
      }
      case 'error': {
        this.say(entry, { type: 'problem', text: String(event.message ?? '') })
        return
      }
      default:
        return
    }
  }

  /** What a turn consumed, as its own event stream counts it. */
  private sayTurnUsage(entry: Run, usage: unknown): void {
    if (typeof usage !== 'object' || usage === null) return
    const said = usage as Record<string, unknown>
    const num = (key: string) => (typeof said[key] === 'number' ? (said[key] as number) : 0)
    const cacheRead = num('cached_input_tokens')
    const input = Math.max(0, num('input_tokens') - cacheRead)
    const output = num('output_tokens')
    const cacheWrite = num('cache_write_input_tokens')
    const tokens = input + output + cacheRead + cacheWrite
    if (tokens <= 0) return
    entry.spent = {
      ...entry.spent,
      input: entry.spent.input + input,
      output: entry.spent.output + output,
      cacheRead: entry.spent.cacheRead + cacheRead,
      cacheWrite: entry.spent.cacheWrite + cacheWrite,
      tokens: entry.spent.tokens + tokens,
      messages: entry.spent.messages + 1,
    }
    this.say(entry, {
      type: 'usage',
      model: entry.model,
      input,
      output,
      cacheRead,
      cacheWrite,
      tokens,
      usd: 0,
    })
  }

  private kill(child: ChildProcess): void {
    const pid = child.pid
    if (!pid) return
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }

  // --- what we say to it ----------------------------------------------------------

  private async steerOn(entry: Run, message: string): Promise<void> {
    // A turn is a process when Tade draws the conversation itself, and a
    // process that is running takes nothing more: it is said as the next turn,
    // which is what "after this one" means anyway.
    if (entry.headless) return this.sendHeadless(entry, message)
    // In a lane, before the session has begun, there is nothing to type into.
    if (entry.turn === 'starting') entry.queued.push(message)
    else await this.type(entry, message)
  }

  private async queueOn(entry: Run, message: string): Promise<void> {
    if (entry.headless) return this.sendHeadless(entry, message)
    if (entry.turn === 'idle') await this.type(entry, message)
    else entry.queued.push(message)
  }

  private async sendHeadless(entry: Run, message: string): Promise<void> {
    if (entry.turn === 'running') {
      entry.queued.push(message)
      return
    }
    await this.runTurn(entry, message)
  }

  private async flush(entry: Run): Promise<void> {
    if (entry.turn !== 'idle' || !this.runs.has(entry.handle.run)) return
    // Taken at once, before anything waits: a second flush finds nothing left.
    const naming = entry.naming
    entry.naming = null
    const said = entry.queued.splice(0).join('\n\n')
    if (naming && !entry.headless) await this.type(entry, `/rename ${naming}`).catch(() => {})
    if (!said) return
    if (entry.headless) {
      await this.runTurn(entry, said).catch((err: unknown) =>
        this.say(entry, {
          type: 'problem',
          text: `could not start a turn in Codex: ${(err as Error).message}`,
        }),
      )
      return
    }
    await this.type(entry, said).catch((err: unknown) =>
      this.say(entry, {
        type: 'problem',
        text: `could not say a queued message to Codex: ${(err as Error).message}`,
      }),
    )
  }

  /**
   * Type a message into its terminal and send it. Pasted, so a message of
   * several lines arrives as one rather than as a line and then the rest.
   */
  private type(entry: Run, text: string): Promise<void> {
    return this.inTurn(entry, async () => {
      await this.keys(entry, `\x1b[200~${text}\x1b[201~`)
      // Enter on its own, once the paste has landed.
      await new Promise((resolve) => setTimeout(resolve, 40))
      await this.keys(entry, '\r')
    })
  }

  /** Run something that types, after whatever is being typed already. */
  private inTurn(entry: Run, work: () => Promise<void>): Promise<void> {
    const next = entry.typing.then(work)
    entry.typing = next.catch(() => {})
    return next
  }

  private async keys(entry: Run, bytes: string): Promise<void> {
    if (!this.opts.type) throw new Error('there is no terminal to type into for Codex')
    await this.opts.type(entry.handle.run, bytes)
  }

  // --- bookkeeping ----------------------------------------------------------------

  /** Tell whoever listens, stamped now unless it happened earlier. */
  private say(
    entry: Run,
    signal: DistributiveOmit<WorkerSignal, 'run' | 'at'>,
    at = Date.now(),
  ): void {
    const full = { ...signal, run: entry.handle.run, at } as WorkerSignal
    for (const listener of this.listeners.get(entry.handle.run) ?? []) {
      try {
        listener(full)
      } catch {
        // a broken listener must not stop the others
      }
    }
  }

  private require(run: RunId): Run {
    const entry = this.runs.get(run)
    if (!entry) throw new WorkerNotFoundError(run)
    return entry
  }

  private async forget(entry: Run): Promise<void> {
    this.runs.delete(entry.handle.run)
    // Nothing left to answer them: a held call is refused rather than left
    // hanging, and Codex's hook says so under `policy`.
    for (const waiter of entry.held.values()) {
      waiter.resolve({ allow: false, reason: 'Tade let go of this agent' })
    }
    for (const waiter of entry.calls.values()) {
      waiter.resolve({ ok: false, text: 'Tade let go of this agent before the tool answered' })
    }
    entry.held.clear()
    entry.calls.clear()
    await entry.channel?.close().catch(() => {})
  }

  private accountEnv(): NodeJS.ProcessEnv {
    const env = { ...this.opts.env }
    for (const name of INHERITED_KEYS) delete env[name]
    if (this.ownFolder()) env.CODEX_HOME = this.opts.codexHome
    return env
  }

  private runEnv(spec: WorkerSpec): Record<string, string> {
    const env: Record<string, string> = {
      [WORKER_ENV.socket]: runSocket(this.opts.socketDir, spec.run),
      [WORKER_ENV.approvals]: this.opts.approvals,
      [WORKER_ENV.run]: spec.run,
      [WORKER_ENV.task]: spec.task,
    }
    if (spec.extras?.tools) env[WORKER_ENV.tools] = spec.extras.tools
    if (spec.title) env[WORKER_ENV.title] = spec.title
    if (this.ownFolder()) env.CODEX_HOME = this.opts.codexHome
    return env
  }

  /**
   * What this run is handed, as settings on the command line rather than in
   * anybody's own config: the hooks it reports through, the server that lends
   * it Tade's tools, the folder it is allowed to work in, and the model and
   * effort it was given. Written the same every time, so the line stays the
   * same.
   */
  private overrides(spec: WorkerSpec, opts: { hooks: boolean; gate?: boolean }): string[] {
    const args: string[] = []
    if (opts.hooks) {
      args.push('-c', `hooks=${toml(this.hooks(opts.gate !== false))}`)
    }
    const servers = this.mcpServers(spec)
    if (Object.keys(servers).length > 0) args.push('-c', `mcp_servers=${toml(servers)}`)
    // A folder Codex has never worked in stops it with a question before
    // anything starts; the folders Tade starts agents in are answered here,
    // for this launch alone. Said under the name Codex uses — the real path,
    // since a worktree under /var on macOS is /private/var to it — and under
    // the one Tade was given, because one of them is what it will look up.
    args.push('-c', `projects=${toml(trusted(spec.cwd))}`)
    if (spec.model) args.push('-m', modelName(spec.model))
    if (spec.thinking) args.push('-c', `model_reasoning_effort=${toml(effortOf(spec.thinking))}`)
    return args
  }

  /** The hooks a run reports through, each running Tade's own hook program. */
  private hooks(gate: boolean): Record<string, unknown> {
    // `exec`, so the shell Codex runs a hook in becomes Node rather than
    // waiting beside it: one process a hook, not two.
    const command = `exec ${shellWord(lastingNode())} ${shellWord(HOOK_PATH)}`
    const hook = (timeout: number) => [{ hooks: [{ type: 'command', command, timeout }] }]
    return {
      SessionStart: hook(30),
      ...(gate
        ? {
            UserPromptSubmit: hook(30),
            // Held for as long as a person takes to answer, under `policy`.
            PreToolUse: hook(24 * 60 * 60),
            PostToolUse: hook(30),
            Stop: hook(30),
            // Codex caps these two at three seconds and says so in the lane
            // when asked for more; neither waits on anybody, so three is all
            // they were ever going to need.
            Interrupt: hook(LATE_S),
            SessionEnd: hook(LATE_S),
          }
        : {}),
    }
  }

  /**
   * The MCP servers this run may call: Tade's own, and the ones extensions
   * gave it, read out of the files they were written to and said again in
   * Codex's own words.
   */
  private mcpServers(spec: WorkerSpec): Record<string, unknown> {
    const servers: Record<string, unknown> = {
      tade: {
        command: lastingNode(),
        args: [MCP_PATH],
        env: {
          [WORKER_ENV.socket]: runSocket(this.opts.socketDir, spec.run),
          [WORKER_ENV.run]: spec.run,
          [WORKER_ENV.task]: spec.task,
          ...(spec.extras?.tools ? { [WORKER_ENV.tools]: spec.extras.tools } : {}),
        },
        startup_timeout_sec: 60,
        // A tool Tade runs may take a long time: longer than Codex waits by default.
        tool_timeout_sec: TOOL_WAIT_MS / 1_000,
      },
    }
    for (const file of spec.extras?.mcp ?? []) {
      for (const [name, config] of Object.entries(readServers(file, this.opts.onWarning))) {
        if (name !== 'tade') servers[name] = config
      }
    }
    return servers
  }

  private filesDir(run: string): string {
    return join(this.opts.runDir, 'codex', runFolderName(run))
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * A folder marked as one this account trusts, under every name Codex might
 * look it up by. Codex asks about a folder it has not worked in before, and
 * asks by the real path: on macOS a temporary worktree given as `/var/...` is
 * `/private/var/...` to it, and the answer under the other name is no answer
 * at all.
 */
function trusted(cwd: string): Record<string, { trust_level: 'trusted' }> {
  const names = new Set([cwd])
  try {
    names.add(realpathSync(cwd))
  } catch {
    // A folder that is not there yet is named as it was given.
  }
  return Object.fromEntries([...names].map((name) => [name, { trust_level: 'trusted' as const }]))
}

/** A word the shell reads back as itself. */
function shellWord(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/** Where a run's supervision socket lives: hashed, because a long path fails to bind. */
export function runSocket(dir: string, run: string): string {
  return join(dir, `x-${createHash('sha1').update(run).digest('hex').slice(0, 12)}.sock`)
}

/** A model as Codex takes it: its own slug, never a provider's prefix. */
export function modelName(model: WorkerModel): string {
  return model.id.includes('/') ? (model.id.split('/').at(-1) ?? model.id) : model.id
}

/** A thinking level as Codex's `model_reasoning_effort`: it has no "off", so the least it has. */
export function effortOf(level: ThinkingLevel): string {
  return EFFORTS.includes(level) ? level : 'minimal'
}

/** Tade's own tools by their own names; everything else as Codex calls it. */
export function toolName(name: string): string {
  return name.startsWith(OURS) ? name.slice(OURS.length) : name
}

/** How a Codex login says it is signed in, or null for one that says it is not. */
export function methodIn(said: string): string | null {
  const line = said
    .split('\n')
    .map((one) => one.trim())
    .find((one) => /^(Logged in|Not logged in)/.test(one))
  if (!line || line.startsWith('Not logged in')) return null
  const how = line
    .replace(/^Logged in using\s*/i, '')
    .split(' - ')[0]
    ?.trim()
  return how ? how.toLowerCase() : 'signed in'
}

/**
 * The models Codex offers, out of its own catalog. Anything it prints that is
 * not that catalog reads as no models rather than as an invented one.
 */
export function catalogIn(said: string): HarnessModel[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(said)
  } catch {
    return []
  }
  const models = (parsed as { models?: unknown } | null)?.models
  if (!Array.isArray(models)) return []
  const found: HarnessModel[] = []
  for (const raw of models) {
    if (typeof raw !== 'object' || raw === null) continue
    const one = raw as Record<string, unknown>
    if (typeof one.slug !== 'string' || !one.slug) continue
    // Codex hides the models it is not offering people; they are still real,
    // and choosing one nobody is shown is not something to offer.
    if (one.visibility === 'hide') continue
    const window = one.context_window
    found.push({
      id: `openai/${one.slug}`,
      provider: 'openai',
      name: typeof one.display_name === 'string' ? one.display_name : one.slug,
      ...(typeof window === 'number' && window > 0 ? { contextWindow: window } : {}),
    })
  }
  return found
}

/** Why a turn's process ended, from what it wrote before it did. */
export function exitReason(code: number | null, stderr: string): string {
  const said = stderr.trim().split('\n').filter(Boolean).at(-1) ?? ''
  return said || `Codex exited with code ${code ?? 'unknown'}`
}

/** What a started item is a call of, when it is one: null for everything else. */
/**
 * The files a call of Codex's own tools writes: a patch's files, out of the
 * `changes` its item carries or the patch text its hook is handed, and the
 * file of an edit.
 */
export function writesOf(tool: string, input: unknown): string[] {
  const fields = (input ?? {}) as Record<string, unknown>
  if (tool === 'Write' || tool === 'Edit') {
    return typeof fields.file_path === 'string' && fields.file_path ? [fields.file_path] : []
  }
  if (tool !== 'apply_patch') return []
  const changes = fields.changes
  if (Array.isArray(changes)) {
    return changes.flatMap((one) => {
      const path = (one as Record<string, unknown> | null)?.path
      return typeof path === 'string' && path ? [path] : []
    })
  }
  if (changes && typeof changes === 'object') return Object.keys(changes)
  const patch = [fields.input, fields.patch, fields.command]
    .flat()
    .filter((one): one is string => typeof one === 'string')
    .join('\n')
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) =>
    (m[1] ?? '').trim(),
  )
}

function itemTool(item: Record<string, unknown>): string | null {
  switch (item.type) {
    case 'command_execution':
      return 'shell'
    case 'file_change':
      return 'apply_patch'
    case 'mcp_tool_call':
      return toolName(String(item.tool ?? item.name ?? 'mcp_tool_call'))
    case 'web_search':
      return 'web_search'
    default:
      return null
  }
}

/**
 * The MCP servers a config file names, in Codex's own words. A file that is
 * not one, or a server said in a shape Codex has no place for, is warned about
 * and left out rather than thrown over.
 */
function readServers(
  file: string,
  warn: (message: string) => void,
): Record<string, Record<string, unknown>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    warn(`could not read the MCP servers in ${file} for Codex: ${(err as Error).message}`)
    return {}
  }
  const said = (parsed as { mcpServers?: unknown } | null)?.mcpServers
  if (typeof said !== 'object' || said === null) return {}
  const servers: Record<string, Record<string, unknown>> = {}
  for (const [name, raw] of Object.entries(said as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue
    const one = raw as Record<string, unknown>
    if (typeof one.command === 'string') {
      servers[name] = {
        command: one.command,
        ...(Array.isArray(one.args) ? { args: one.args.map(String) } : {}),
        ...(typeof one.env === 'object' && one.env !== null ? { env: one.env } : {}),
      }
    } else if (typeof one.url === 'string') {
      servers[name] = { url: one.url }
    } else {
      warn(`the MCP server ${name} in ${file} is said in a shape Codex has no place for`)
    }
  }
  return servers
}

/**
 * What Tade's extensions give this agent, in words: their instructions, and
 * the skills they ship, named with where to read them — Codex finds skills in
 * its own folders, and Tade does not write into those.
 */
export function contextFor(spec: WorkerSpec): string {
  const parts: string[] = []
  if (spec.extras?.instructions) parts.push(spec.extras.instructions.trim())
  const skills = spec.extras?.skills ?? []
  if (skills.length > 0) {
    const lines = skills.map((dir) => {
      const { name, description } = skillIn(dir)
      return `- ${name}: ${description} (read ${join(dir, 'SKILL.md')})`
    })
    parts.push(
      ['## Skills Tade gives you', 'Read one before doing what it covers.', ...lines].join('\n'),
    )
  }
  return parts.join('\n\n')
}

/** A skill's name and what it is for, out of its own front matter. */
function skillIn(dir: string): { name: string; description: string } {
  const fallback = { name: dir.split('/').filter(Boolean).at(-1) ?? dir, description: 'a skill' }
  let text: string
  try {
    text = readFileSync(join(dir, 'SKILL.md'), 'utf8').slice(0, 8_000)
  } catch {
    return fallback
  }
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1]
  if (!front) return fallback
  const field = (key: string) =>
    new RegExp(`^${key}:\\s*(.+)$`, 'm')
      .exec(front)?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, '') ?? ''
  return {
    name: field('name') || fallback.name,
    description: field('description') || fallback.description,
  }
}

/** One line, exact enough to read back before approving. */
export function describeToolCall(tool: string, input: unknown): string {
  const fields = (input ?? {}) as Record<string, unknown>
  const first = (...keys: string[]) => {
    for (const key of keys) {
      const value = fields[key]
      if (typeof value === 'string' && value.length > 0) return value
      if (Array.isArray(value) && value.length > 0) return value.map(String).join(' ')
    }
    return ''
  }
  switch (tool) {
    case 'Bash':
    case 'shell':
    case 'unified_exec':
      return `${tool}: ${first('command', 'cmd', 'input')}`
    case 'Write':
    case 'Edit':
    case 'Read':
    case 'apply_patch':
      return `${tool} ${first('file_path', 'path', 'changes')}`
    default:
      return `${tool} ${JSON.stringify(fields).slice(0, 200)}`
  }
}

/** A name from what was asked: its first line, politeness taken off, eight words at most. */
export function firstWords(text: string, words = 8): string {
  const line = text
    .split('\n')
    .map((one) => one.trim())
    .find((one) => one.length > 0)
  if (!line) return ''
  const said = line
    .replace(/^(please|could you|can you|hey|hi|ok|okay)[,\s]+/i, '')
    .replace(/^[/@]\S+\s*/, '')
    .trim()
  const taken = said.split(/\s+/).slice(0, words).join(' ')
  return taken.length > 80 ? `${taken.slice(0, 77)}...` : taken
}
