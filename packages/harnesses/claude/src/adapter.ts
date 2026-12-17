import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { copyFile, cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type BackgroundWork,
  type InLane,
  type InLanePicks,
  lastingNode,
  picksProblem,
  type RequiredProgram,
  runProgram,
  type TaskId,
  type ThinkingLevel,
  type ToolEffect,
  type Unsubscribe,
} from '@tade/core'
import {
  type AccountStatus,
  type ConversationRecord,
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
  noHarnessSpend,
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
  WorkerRefusedError,
  type WorkerSignal,
  type WorkerSignalListener,
  type WorkerSpec,
  type WorkPage,
  type WorkThread,
  workIn,
} from '@tade/harnesses-core'
import { UNHEARD } from './ask.ts'
import { BACKGROUNDED } from './background.ts'
import {
  askedBare,
  BARE_NOT_SIGNED_IN,
  bareSays,
  isBare,
  lastThatAnswered,
  notBare,
} from './bare.ts'
import { claudeCapabilities, EFFORTS } from './capabilities.ts'
import { type ChannelRequest, ClaudeChannel } from './channel.ts'
import {
  aboutCompacting,
  COMPACT_LINE,
  compactionIn,
  percentOf,
  tokensIn,
  windowIn,
} from './compact.ts'
import { recordFor } from './conversation.ts'
import { type Asking, formAsks, formOn, isForm, isWhole } from './form.ts'
import {
  headlessArgs,
  headlessEnv,
  MCP_WAITS,
  NO_CLAUDE_AI_CONNECTORS,
  SNAPSHOT_OPTION,
  serverDown,
  serversIn,
  TOOLS_OPTION,
} from './headless.ts'
import { formInLane, permissionInLane, pressesFor, refuses } from './in-lane.ts'
import { optionsOf } from './installed.ts'
import { conversationFilesOf, scratchesIn } from './leftovers.ts'
import { signedInUntil } from './login.ts'
import { type AnsweredAway, type Missed, takeAnswered, takeMissed } from './missed.ts'
import { BackgroundRead } from './outstanding.ts'
import { answerFor, effectOfTool, isPrompt, promptOutput, WORKSPACE_ENV } from './prompt.ts'
import { scratchFor } from './scratch.ts'
import { carryInto, sessionsIn } from './sessions.ts'
import {
  answerOn,
  defaultConfigDir,
  filedName,
  historyOn,
  homeApart,
  interruptedIn,
  SpendRead,
  sessionIdFor,
  spentOn,
  transcriptFor,
  turnIn,
} from './transcript.ts'
import { trustFolder } from './trust.ts'
import { threadFile, threadsOf, workReader } from './work.ts'

// Drives Claude Code as a Tade worker: the official `claude`, unmodified, in a
// lane you can watch, signed in however its owner signed it in.
//
// Nothing of ours runs inside it the way the supervision extension runs inside
// pi. What it tells us arrives through hooks, its status line and an MCP
// server, all handed to it for this run alone (`--settings`, `--mcp-config`),
// so none of that is written into anybody's own configuration. One thing is:
// `trustFolder` answers the trust prompt in Claude Code's own `.claude.json`,
// because that prompt holds the agent before any hook of ours can run —
// `trust.ts` says what it writes and why. What we tell it is typed into its
// terminal, as a person would — which is also why some things are only
// possible between turns, or by starting it again.

/**
 * Plain JavaScript, so a hook — three a tool call — costs what Node does and
 * not Node's type stripper and Tade's modules too (`hook.mjs` says why).
 */
export const HOOK_PATH = fileURLToPath(new URL('./hook.mjs', import.meta.url))
/** Plain JavaScript too, for the same reason: it runs on every redraw (`statusline.mjs`). */
export const STATUSLINE_PATH = fileURLToPath(new URL('./statusline.mjs', import.meta.url))
export const MCP_PATH = fileURLToPath(new URL('./mcp.ts', import.meta.url))

/** The harness's name, as tasks, routes and the journal say it. */
export const CLAUDE_CODE = 'claude-code'

/** What of your own Claude Code a second account is given, when shared: never its sign-in. */
const SHARED = [
  'settings.json',
  'CLAUDE.md',
  'skills',
  'agents',
  'commands',
  'plugins',
  'output-styles',
  'keybindings.json',
]

/** The names Claude Code keeps for the newest of each line of models. */
const ALIASES = [
  { alias: 'opus', name: 'Opus, the newest' },
  { alias: 'sonnet', name: 'Sonnet, the newest' },
  { alias: 'fable', name: 'Fable, the newest' },
  { alias: 'haiku', name: 'Haiku, the newest' },
]

/** Why a headless run ended, from what it wrote before it did. */
export function exitReason(code: number | null, stderr: string): string {
  const said = stderr.trim().split('\n').filter(Boolean).at(-1) ?? ''
  return said || `Claude Code exited with code ${code ?? 'unknown'}`
}

/** How long after its status line settles the transcript is counted. */
const COUNT_AFTER_MS = 1_000

/** Tade's own tools, as Claude Code names them: `mcp__<server>__<tool>`. */
const OURS = 'mcp__tade__'

/**
 * What a Claude Code tells the programs it runs about itself. Started from
 * inside one — Tade opened from its terminal, or from an editor that hosts it
 * — an agent would take itself for that session's child, and a child keeps no
 * transcript of its own: nothing to come back to, nothing to count. Settings a
 * person exported on purpose (`CLAUDE_CODE_USE_BEDROCK`, …) are left alone.
 */
const INHERITED_SESSION = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'AI_AGENT',
]

/**
 * How an agent is started or brought back: one line either way.
 *
 * Claude Code refuses to start a session under an id it already has, and
 * refuses to resume one it does not, so the line looks before it leaps — for
 * the transcript with this session's name — and says whichever is true. That
 * keeps the line Tade writes down the one that reattaches, wherever it is run
 * from. An inherited Anthropic key is dropped: in a terminal Claude Code
 * stops to ask whether to use it, and the account the agent was given is the
 * one that should pay.
 */
const LAUNCHER = [
  'id="$1"; look="$2"; name="$3"; bin="$4"; shift 4',
  `unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ${INHERITED_SESSION.join(' ')}`,
  'if [ -n "$(find "$look/projects" -maxdepth 2 -name "$id.jsonl" -print 2>/dev/null | head -n 1)" ]; then',
  '  exec "$bin" --resume "$id" "$@"',
  'fi',
  'if [ -n "$name" ]; then exec "$bin" --session-id "$id" --name "$name" "$@"; fi',
  'exec "$bin" --session-id "$id" "$@"',
].join('\n')

export interface ClaudeAdapterOptions {
  /** Directory for per-run files: the settings, the tool server's config, the instructions. */
  runDir: string
  /** Where supervision sockets go; a short path, because a long one fails to bind. */
  socketDir?: string
  approvals?: 'bypass' | 'policy'
  /** The `claude` to run. Found on the PATH by default. */
  bin?: string
  /**
   * The account: the folder Claude Code keeps its sign-in, settings and
   * transcripts in. Its own default, `~/.claude`, unless another was chosen.
   */
  configDir?: string
  env?: NodeJS.ProcessEnv
  /** Extra arguments appended to every launch, for tests that need it told something. */
  args?: string[]
  /** Type into an agent's terminal: how anything is said to it, since it listens nowhere else. */
  type?: (run: RunId, text: string) => Promise<void>
  onWarning?: (message: string) => void
  /**
   * The account it runs as, when not the default: its folder becomes the
   * config folder, and an API-key account is paid for by the key its command
   * prints.
   */
  account?: HarnessAccount
  /** For tests: whose home the default account is in. */
  home?: string
  /** For tests: how long what could not be said to an agent waits before it is tried again. */
  retryMs?: number
  /** For tests: how long queued words, once sent, wait to hear that a turn began (`TURN_BEGINS_MS`). */
  turnBeginsMs?: number
  /** For tests: the longest an answer from elsewhere waits to hear what is up was drawn (`DRAWN_MOST_MS`). */
  drawnMs?: number
}

interface Waiter<T> {
  resolve: (value: T) => void
}

interface Run {
  handle: WorkerHandle
  /** The socket its hooks report over, for an agent in a lane. */
  channel: ClaudeChannel | null
  /** The process, for a headless run: the one Tade draws itself. */
  child?: ChildProcess | null
  /** The last it wrote to standard error, which is where it says why it would not start. */
  stderr?: string
  /** The tool servers already said to be down, so each is said once until it is up again. */
  serversDown?: Set<string>
  /**
   * Whether Claude Code runs this one bare (`bare.ts`): null where somebody
   * asked for that themselves, `no` until it begins one that way. `tried` is
   * whether the line turned it off; `unsigned`, that it found no sign-in.
   */
  bare?: { seen: boolean; tried: boolean; unsigned: boolean } | null
  /** Tade asked for the turn to stop, so the end of it is not a failure. */
  aborting?: boolean
  /** Something was said to it, headless, whose turn has not ended. */
  owed?: boolean
  /**
   * A `/compact` Tade sent, until its `result`: why it failed, once it says,
   * and whether it has begun — the `result` of a turn that ended just before
   * it is that turn's, not the compaction's.
   */
  compacting?: {
    done: (failed: string | null) => void
    failed: string | null
    begun: boolean
  } | null
  /** What its context holds, as the protocol last said: for a headless run. */
  tokens?: number | null
  /** The context window it runs in, as a `result` last said: one that does not say keeps it. */
  window?: number | null
  cwd: string
  /** Whether a turn is running, as its hooks said. `starting` until the session has begun. */
  turn: 'starting' | 'running' | 'idle'
  /** Said while a turn ran, to be said once it ends. */
  queued: string[]
  /**
   * What Tade itself typed into its lane lately, and its opening, as
   * `plainPrompt`: a prompt its hook says was submitted that is none of these
   * is the person's (`typed_in_lane`).
   */
  ours?: string[]
  /** What of it is being said now: `typed` once a key of it was sent, `dropped` where it must not be. */
  saying: { words: string; typed: boolean; dropped: boolean } | null
  /** Why what is queued waits, as it was last told, so each is told once. */
  told: string
  /** When what is queued is tried again. */
  again: NodeJS.Timeout | null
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
  transcript: string | null
  /** What the transcript had spent when we last said, so each turn sends only the difference. */
  spent: HarnessSpend
  /** The transcript as it was last counted, so a turn's end reads only what the turn added. */
  spending: SpendRead | null
  /** What it left running past its turn, read out of the transcript as it grows (`outstanding.ts`). */
  background?: BackgroundRead | null
  /** The `background` it was last said to have, so the same is not said twice. */
  backgroundSaid?: string
  /** Why its transcript could not say what it left running, said once until it can. */
  backgroundTrouble?: string | null
  /** What the session said it had cost when we last said. Its process's own running total. */
  cost: number
  model: string | null
  context: number | null
  /** A count of the transcript waiting to be taken, once what was said has been written. */
  counting: NodeJS.Timeout | null
  /** Its own yes/no is up in its lane for a person, until the next hook says how it went. */
  prompting?: boolean
  /**
   * What it has up in its lane for a person, whole — its yes/no or a form —
   * until it is answered there, by keys from elsewhere (`answerInLane`), or
   * its turn ends. Only for an agent in a lane.
   */
  up?: InLane | null
  /** When `up` was said: the hook says it before Claude Code has drawn it. */
  upAt?: number
  /** Claude Code has said `up` is drawn and waiting: its Notification for it. */
  drawn?: boolean
  /** How many yes/nos it has put up, so each is an id of its own. */
  prompts?: number
  /**
   * A question it has up in its lane, until it is answered. `unheard` is one
   * taken back, until a hook says: its transcript is asked instead (`form.ts`).
   */
  asking: Asking | null | 'unheard'
  /** How many turns it was said to begin (`turn_started`), so a wait can tell one began since. */
  begun?: number
  /** Whatever waits to hear that a turn began, woken when one is said to. */
  beginning?: (() => void) | null
  /**
   * The turn words steered into it while it was idle should begin: `before` of
   * them had, and what is typed next waits for it until `by` (`steerBegan`).
   */
  expects?: { before: number; by: number } | null
}

/**
 * How long after its transcript says a form was asked Claude Code has surely
 * drawn it: a form found older than this, as a window takes a run back, is
 * pressed at once rather than after its Notification (`answerInLane`).
 */
const FORM_DRAWN_MS = 5_000

/** How long Claude Code is given to put a form away and draw its box again. */
const FORM_CLOSES_MS = 400

/** What a form put away so a steer can be typed came to, as the call's own end says it. */
const PUT_AWAY = 'put away so a message could be typed'

/** How long between two keys answering what is up, so each is drawn before the next lands. */
const PRESS_MS = 400

/**
 * The longest an answer from elsewhere waits to hear that what is up was drawn.
 * Its hook runs before Claude Code draws the form or the yes/no, and a key
 * typed first goes nowhere — or into "Type something" (2.1.332, in a lane).
 * What says it is drawn is its `permission_prompt` Notification, which came 8
 * to 14 s after the hook in every run; a person from away has rarely read it
 * by then, so this only holds a press that is quicker, and past it the keys
 * are typed anyway rather than never.
 */
const DRAWN_MOST_MS = 20_000

/** How long what could not be said to an idle agent waits before it is tried again. */
const RETRY_MS = 5_000

/**
 * How long queued words, once their Enter is pressed, wait for the hook that
 * says they began a turn. Until it is heard the agent still reads as idle, so
 * what was queued behind them would be typed straight into the turn they began
 * and taken as a steer. The hook is a process Claude Code starts and has
 * answered in well under a second; a few seconds allows for a loaded machine.
 * Words that begin no turn — a slash command, a local one — run no such hook,
 * so it is never waited on for ever: past this, what waits goes on as it did
 * before, and the agent's log says so.
 */
const TURN_BEGINS_MS = 3_000

/** Why words that are no answer to it are not typed. */
const HAS_A_FORM = 'the agent has a question up in its lane, so answer that first'

/** Words for the end of a turn, refused untyped because another began first. They wait. */
class TurnBeganError extends WorkerRefusedError {
  constructor() {
    super('nothing was typed: the agent began a turn first')
  }
}

function cannotTell(why: string): string {
  return `Tade cannot tell whether the agent has a question up, because ${why}. Answer it in its own lane`
}

/** How many of the things Tade typed into a lane are kept to tell its words from the person's. */
const OURS_KEPT = 20

/** A prompt as compared, never as kept: whitespace run together, backticks off (`asWords`). */
function plainPrompt(text: string): string {
  return text.replace(/`/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * Whether a prompt its hook heard submitted was typed by a person in its lane:
 * not headless, where nobody can type; not a turn it began itself; not one of
 * its commands, which answer nothing; and none of what Tade typed there or
 * opened it with — taken off the list once heard, since each is submitted once.
 * Tade's words carry the paths of images after them, so one that begins a
 * prompt is Tade's too.
 */
export function typedByPerson(entry: Pick<Run, 'child' | 'ours'>, prompt: string): boolean {
  if (entry.child) return false
  // Read as it was submitted: kept words begin with a backtick, not a command.
  const raw = prompt.trim()
  if (!raw || raw.startsWith('<task-notification>') || raw.startsWith('/')) return false
  const said = plainPrompt(prompt)
  const ours = entry.ours ?? []
  const at = ours.findIndex((one) => one === said || (one.length > 0 && said.startsWith(one)))
  if (at < 0) return true
  entry.ours = ours.filter((_, i) => i !== at)
  return false
}

/** A question it puts to a person, kept from when it is asked until it is over. */
function settleAsking(entry: Run, event: Record<string, unknown>): void {
  const call = typeof event.tool_use_id === 'string' ? event.tool_use_id : ''
  switch (event.hook_event_name) {
    case 'PreToolUse':
      if (isForm(event.tool_name)) {
        entry.asking = { call, whole: isWhole(event.tool_name, event.tool_input) }
      }
      return
    case 'PostToolUse':
    case 'PostToolUseFailure':
      // Another call's: a helper of its own goes on working while it waits.
      if (entry.asking === 'unheard' && isForm(event.tool_name)) {
        // Over, and a turn taken to be over is under way: what it was asked in.
        entry.asking = null
        if (entry.turn === 'idle') entry.turn = 'running'
      }
      if (entry.asking !== 'unheard' && entry.asking?.call === call) entry.asking = null
      if (entry.up?.id === call) entry.up = null
      return
    case 'SessionStart':
    case 'UserPromptSubmit':
    case 'Stop':
    case 'StopFailure':
      entry.asking = null
      entry.up = null
  }
}

/** Whether a hook has told of a form other than `known`, the one there was. */
function newForm(entry: Run, known: Asking | null): boolean {
  const { asking } = entry
  return asking !== null && asking !== 'unheard' && asking.call !== known?.call
}

export class ClaudeAdapter implements WorkerAdapter {
  readonly id = CLAUDE_CODE
  /**
   * Anthropic, through Claude Code's own sign-in. It reaches no router and
   * takes no provider in front of a model name, so a route that asks for one
   * is asking for something this harness cannot do — and every Claude Code run
   * in this machine's journal was nonetheless filed under `openrouter`,
   * because the route said so and nobody asked the harness.
   */
  readonly provider = 'anthropic'
  /**
   * Built here rather than declared flat, because what its money is worth
   * depends on how this account pays, and whether it pins its prompt on what
   * the binary here takes: see `claudeCapabilities`.
   */
  get capabilities(): WorkerCapabilities {
    return claudeCapabilities(this.opts.account, !this.offered?.has(SNAPSHOT_OPTION))
  }

  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'claude',
      title: 'Claude Code',
      why: 'being the agent, for every task set to run in it',
      versionArgs: ['--version'],
      // npm and nothing else: it is the install Anthropic publishes, and the
      // Homebrew casks called `claude` and `claude-code` are not the same
      // thing as each other, let alone reliably this.
      install: { npm: '@anthropic-ai/claude-code' },
      // Why it would stop it: `bare.ts`.
      breaks: {
        log: 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md',
        words: [['--bare', 'bare mode'], ['default']],
        what: 'running `claude -p` in bare mode by default, which does not use your plan sign-in, so the orchestrator may stop working',
      },
    },
  ]

  private readonly runs = new Map<string, Run>()
  /**
   * Runs being taken in, until whoever asked has them: what reaches one
   * meanwhile waits, rather than being answered by nobody — which its hook
   * took for heard, and dropped.
   */
  private readonly arriving = new Map<string, Promise<void>>()
  private readonly listeners = new Map<string, Set<WorkerSignalListener>>()
  private readonly transcripts = new Found()
  private readonly opts: Required<Omit<ClaudeAdapterOptions, 'type' | 'home' | 'account'>> & {
    type: ClaudeAdapterOptions['type']
    home: string
    account: HarnessAccount | undefined
  }
  /** The Tade home its orchestrator's conversation is kept apart for (`homeApart`), or null. */
  private readonly apart: string | null
  private planLimits: PlanLimits | null = null
  private offered: Map<string, string> | null = null

  /** Where a task's record is kept, so it can be measured (`conversation.ts`). */
  readonly conversation: ConversationRecord = {
    recordFor: (task, cwd) => recordFor(this.filed(task), cwd, this.opts.configDir),
  }

  /** What it leaves on the disk, for the sweep to find (`leftovers.ts`). */
  readonly leftovers: HarnessLeftovers = {
    scratches: () => scratchesIn(this.opts.env, this.opts.configDir),
    conversationFiles: (task) => conversationFilesOf(this.filed(task), this.opts.configDir),
  }

  constructor(opts: ClaudeAdapterOptions) {
    const home = opts.home ?? homedir()
    const env = opts.env ?? process.env
    this.opts = {
      runDir: opts.runDir,
      socketDir: opts.socketDir ?? opts.runDir,
      approvals: opts.approvals ?? 'bypass',
      bin: opts.bin ?? 'claude',
      args: opts.args ?? [],
      // Where the `claude` it starts will look: an environment that names a
      // folder is one the child inherits, so the transcripts it is asked to
      // resume are read from there too — never from a home it is not using.
      configDir:
        opts.account?.dir ?? opts.configDir ?? env.CLAUDE_CONFIG_DIR ?? defaultConfigDir(home),
      env,
      type: opts.type,
      onWarning: opts.onWarning ?? (() => {}),
      retryMs: opts.retryMs ?? RETRY_MS,
      turnBeginsMs: opts.turnBeginsMs ?? TURN_BEGINS_MS,
      drawnMs: opts.drawnMs ?? DRAWN_MOST_MS,
      home,
      account: opts.account,
    }
    this.apart = homeApart(env, home)
  }

  /** What a task's conversation is filed under in Claude Code's folder (`filedName`). */
  private filed(task: string): string {
    return filedName(task, this.apart)
  }

  async probe(): Promise<HarnessProbe> {
    const env = this.accountEnv()
    const said = await runProgram(this.opts.bin, ['--version'], { timeoutMs: 10_000, env })
    if (said.code !== 0) {
      return {
        ok: false,
        version: null,
        problems: [
          // What is wrong, never how to install it: setup says this machine's
          // line beside it, out of the `install` in `programs` above.
          said.missing
            ? `Claude Code is not installed (no ${this.opts.bin} on the PATH)`
            : `Claude Code would not say its version: ${said.stderr.trim() || `it exited ${said.code}`}`,
        ],
      }
    }
    const version = /\d+\.\d+\.\d+/.exec(said.stdout)?.[0] ?? null
    const problems: string[] = []
    const status = await runProgram(this.opts.bin, ['auth', 'status', '--json'], {
      timeoutMs: 10_000,
      env,
    })
    if (status.code === 0) {
      try {
        const signedIn = JSON.parse(status.stdout) as { loggedIn?: unknown }
        if (signedIn.loggedIn !== true) {
          problems.push(
            'Claude Code is not signed in: sign in to it from Settings, or run claude auth login',
          )
        }
      } catch {
        // An answer we cannot read is not a reason to refuse to run.
      }
    }
    return { ok: problems.length === 0, version, problems }
  }

  /** Claude Code's tools by what they do. Anything unknown is judged as unknown. */
  effectOf(tool: string): ToolEffect {
    return effectOfTool(tool)
  }

  conversationKey(task: string): string {
    return sessionIdFor(this.filed(task))
  }

  async hasConversation(task: string, _cwd: string): Promise<boolean> {
    return (await transcriptFor(this.filed(task), this.opts.configDir)) !== null
  }

  async spent(task: string, _cwd: string): Promise<HarnessSpend> {
    return spentOn(this.filed(task), this.opts.configDir)
  }

  history(task: string, _cwd: string, ask: HistoryAsk): Promise<HistoryPage> {
    return historyOn(this.filed(task), this.opts.configDir, ask, toolName)
  }

  callAnswer(task: string, _cwd: string, call: string): Promise<ToolAnswer | null> {
    return answerOn(this.filed(task), this.opts.configDir, call)
  }

  async work(task: string, _cwd: string, ask: WorkAsk): Promise<WorkPage> {
    const transcript = await this.transcriptOf(task)
    const thread = ask.thread ?? null
    const file =
      transcript === null || thread === null ? transcript : threadFile(transcript, thread)
    return workIn(file, ask, workReader(toolName, thread !== null))
  }

  async workThreads(task: string, _cwd: string): Promise<WorkThread[]> {
    const transcript = await this.transcriptOf(task)
    return transcript === null ? [] : threadsOf(transcript)
  }

  private transcriptOf(task: string): Promise<string | null> {
    return this.transcripts.at(task, () => transcriptFor(this.filed(task), this.opts.configDir))
  }

  sessions(cwd: string, tasks: readonly TaskId[]): Promise<HarnessSession[]> {
    return sessionsIn(cwd, this.opts.configDir, tasks)
  }

  carrySession(session: string, task: string, cwd: string): Promise<boolean> {
    return carryInto(session, this.filed(task), cwd, this.opts.configDir)
  }

  /**
   * What it can be started on: the names Claude Code keeps pointing at the
   * newest of each line, which it resolves itself. A list of versions kept
   * here would be out of date the first time a model came out.
   */
  async models(): Promise<HarnessModel[]> {
    return ALIASES.map(({ alias, name }) => ({
      id: `anthropic/${alias}`,
      provider: 'anthropic',
      name,
    }))
  }

  /**
   * "opus 5", "the sonnet model", "claude-sonnet-5": a line it keeps an alias
   * for is that alias — Claude Code runs the newest of it — and a full model
   * name is taken as it was said, for Claude Code to accept or refuse.
   */
  async resolveModel(said: string): Promise<ModelFound> {
    const words = said
      .toLowerCase()
      .replace(/^(the\s+)?/, '')
      .replace(/\s+model$/, '')
      .trim()
    if (!words) return { ok: false, reason: 'which model?' }
    const full = /^(anthropic\/)?(claude-[a-z0-9.[\]-]+)$/.exec(words)
    if (full?.[2]) return { ok: true, provider: 'anthropic', id: full[2] }
    const named = ALIASES.filter(({ alias }) => new RegExp(`\\b${alias}\\b`).test(words))
    if (named.length === 1 && named[0]) {
      return { ok: true, provider: 'anthropic', id: named[0].alias }
    }
    return {
      ok: false,
      reason: `Claude Code runs ${ALIASES.map(({ alias }) => alias).join(', ')}, or a model's full name: which is "${said}"?`,
    }
  }

  /** How much of its plan the account has used, as the last agent to report it said. */
  limits(): PlanLimits | null {
    return this.planLimits
  }

  /** Nothing: Claude Code says its plan only as its agents reply, and cannot be asked. */
  async askLimits(): Promise<PlanLimits | null> {
    return null
  }

  /** Who it is signed in as, as `claude auth status` says: it reads, and asks nothing of anybody. */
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
    // Signed out, it says so and exits 1: the answer is on standard output either way.
    const ran = await runProgram(this.opts.bin, ['auth', 'status', '--json'], {
      timeoutMs: 10_000,
      env: this.accountEnv(),
    })
    if (ran.missing) {
      return { ...none, problem: 'Claude Code is not installed' }
    }
    try {
      if (!ran.stdout.trim()) throw new Error(ran.stderr.trim() || `it exited ${ran.code}`)
      const said = JSON.parse(ran.stdout) as Record<string, unknown>
      const text = (key: string) => (typeof said[key] === 'string' ? (said[key] as string) : null)
      const signedIn = said.loggedIn === true
      return {
        signedIn,
        who: text('email') ?? text('orgName'),
        plan: text('subscriptionType'),
        method: text('authMethod'),
        problem: signedIn ? null : 'not signed in yet',
        until: signedIn ? await this.signedInUntil() : null,
      }
    } catch (err) {
      return {
        ...none,
        problem: `Claude Code would not say who it is signed in as: ${(err as Error).message}`,
      }
    }
  }

  /**
   * Its own sign-in, in a terminal you can see: it opens your browser, and
   * whatever it is given goes where Claude Code keeps it — Tade never sees it.
   * With no browser here it prints the link instead and asks for the code
   * back, the same command either way. An API-key account has nothing to sign
   * in to: its key is kept by Tade.
   */
  signIn(here: SignInHere = signInHere(this.opts.env)): SignIn | null {
    if (this.opts.account?.kind === 'api-key') return null
    return {
      launch: {
        command: this.opts.bin,
        args: ['auth', 'login', '--claudeai'],
        env: this.ownFolder() ? { CLAUDE_CONFIG_DIR: this.opts.configDir } : {},
      },
      how: here.browser
        ? 'Claude Code opens your browser to sign in to your Claude account. If it asks, paste the code it shows you here.'
        : 'Claude Code prints a link: open it on any device, sign in to your Claude account, and paste the code it gives you back here.',
    }
  }

  /**
   * Its transcripts, a folder per working directory under `projects` — never
   * the whole config folder, whose sign-in a backup has no business holding
   * and a restore on another machine is signed in to again.
   */
  records(): readonly string[] {
    return [join(this.opts.configDir, 'projects')]
  }

  async signOut(): Promise<void> {
    const ran = await runProgram(this.opts.bin, ['auth', 'logout'], {
      timeoutMs: 30_000,
      env: this.accountEnv(),
    })
    if (ran.code !== 0)
      throw new Error(ran.stderr.trim() || `claude auth logout exited ${ran.code}`)
  }

  /**
   * A folder of its own, private to you, that Claude Code has already been
   * through its first run in — so the first agent on it starts working rather
   * than choosing a colour scheme — with your own settings, skills and plugins
   * linked in when shared. Its sign-in is its own: that is the point of it.
   */
  async prepareAccount(share: boolean): Promise<void> {
    if (!this.ownFolder()) return
    const dir = this.opts.configDir
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (share) {
      // Yours: the default account's folder, whose settings this one takes.
      const mine = defaultConfigDir(this.opts.home)
      for (const entry of SHARED) {
        const from = join(mine, entry)
        const to = join(dir, entry)
        if (!existsSync(from) || existsSync(to)) continue
        await symlink(from, to)
      }
    }
    const state = join(dir, '.claude.json')
    if (!existsSync(state)) {
      await writeFile(state, `${JSON.stringify({ hasCompletedOnboarding: true }, null, 2)}\n`, {
        mode: 0o600,
      })
    }
  }

  /**
   * Copy a task's transcript into another account's folder, where that
   * account's Claude Code will find it and carry on: the conversation is a
   * file, and it does not belong to the account that wrote it.
   */
  async carryConversation(task: string, _cwd: string, to: WorkerAdapter): Promise<boolean> {
    if (!(to instanceof ClaudeAdapter) || to.opts.configDir === this.opts.configDir) return false
    const from = await transcriptFor(this.filed(task), this.opts.configDir)
    if (!from) return false
    const where = relative(this.opts.configDir, from)
    const target = join(to.opts.configDir, where)
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await copyFile(from, target)
    // What the conversation keeps beside it — large tool results, what its
    // subagents said — goes with it.
    const beside = from.replace(/\.jsonl$/, '')
    if (existsSync(beside)) {
      await cp(beside, target.replace(/\.jsonl$/, ''), { recursive: true, force: true })
    }
    return true
  }

  /** Each run's folder of what launches it (`filesFor`): never its transcript, which is the task's. */
  forgetRuns(runs: readonly RunId[]): Promise<RunId[]> {
    return forgetRunFiles(join(this.opts.runDir, 'claude'), runs, (run) => [runFolderName(run)])
  }

  /** Its transcript is Claude Code's own: nothing of Tade's to take away. */
  async forgetRecord(_task: string): Promise<boolean> {
    return false
  }

  scratch(task: string, cwd: string): Promise<string | null> {
    return scratchFor(task, cwd, this.opts.env)
  }

  /** When the sign-in runs out, or null — said, where its record is there and unreadable. */
  private signedInUntil(): Promise<number | null> {
    return signedInUntil(this.opts.configDir).catch((err: unknown) => {
      this.opts.onWarning(`could not read when Claude Code's sign-in runs out: ${String(err)}`)
      return null
    })
  }

  /** Whether this account has a folder of its own, rather than Claude Code's default. */
  private ownFolder(): boolean {
    // Judged against where Claude Code looks when left alone — the real home —
    // whatever `home` this adapter was made with: anywhere else has to be said.
    return this.opts.configDir !== defaultConfigDir(homedir())
  }

  launchSpec(spec: WorkerSpec): LaunchSpec {
    const files = this.filesFor(spec)
    const launch = {
      command: '/bin/sh',
      args: [
        '-c',
        LAUNCHER,
        'tade-claude',
        sessionIdFor(this.filed(spec.task)),
        this.opts.configDir,
        // Its session's name: a person's, or else the work's — never the
        // first words of what it is told.
        spec.title ?? spec.called ?? '',
        this.opts.bin,
        // First: it takes several values, and would take the next word too.
        '--mcp-config',
        ...[files.mcp, ...(spec.extras?.mcp ?? [])],
        '--settings',
        files.settings,
        // Tade's own gate decides what is held; Claude Code asking as well
        // would ask twice, in a lane nobody may be looking at.
        '--permission-mode',
        'bypassPermissions',
        ...(spec.model ? ['--model', modelName(spec.model)] : []),
        ...(spec.thinking ? ['--effort', effortOf(spec.thinking)] : []),
        ...(files.instructions ? ['--append-system-prompt-file', files.instructions] : []),
        ...(files.plugin ? ['--plugin-dir', files.plugin] : []),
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
                files.dir,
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
      // A folder Claude Code has never run in stops it with a question before
      // anything starts; Tade answers it for the folders it starts agents in.
      // In an account folder of Tade's own, its first run is marked done here
      // too, however the folder came to be: `prepareAccount` writes that only
      // into a folder with no state yet, and an account carried from another
      // machine and signed in there first (`claude auth login` writes the state
      // without it) put every agent on the colour-scheme question instead.
      await trustFolder(spec.cwd, this.opts.configDir, { firstRun: this.ownFolder() }).catch(
        (err) =>
          this.opts.onWarning(
            `could not mark ${spec.cwd} as trusted for Claude Code, so it will ask in its lane: ${(err as Error).message}`,
          ),
      )
      const socket = runSocket(this.opts.socketDir, spec.run)
      const channel = await ClaudeChannel.listen({
        path: socket,
        onRequest: (request) => this.onRequest(spec.run, request),
        onWarning: this.opts.onWarning,
      })
      // What its hooks could not tell while Tade was away (`missed.ts`), once it
      // can be told: taken either way, since a launch is a new process and what
      // an old one left is not about it.
      const missed = await takeMissed(socket).catch((err: unknown) => {
        this.opts.onWarning(
          `could not read the turn a Claude Code agent ended while Tade was away, so it is not said: ${(err as Error).message}`,
        )
        return null
      })
      // And the prompts its hooks answered by rule meanwhile, said to a launch
      // too: each is an answer that was given, whichever process it was for.
      const away = await takeAnswered(socket).catch((err: unknown) => {
        this.opts.onWarning(
          `could not read the permission prompts a Claude Code agent's hooks answered while Tade was away, so they are not said: ${(err as Error).message}`,
        )
        return { answered: [], unread: 0 }
      })
      if (away.unread > 0) {
        this.opts.onWarning(
          `${away.unread} of the permission prompts a Claude Code agent's hooks answered while Tade was away could not be read, so they are not said`,
        )
      }
      const transcript = await transcriptFor(this.filed(spec.task), this.opts.configDir)
      const spending = transcript ? new SpendRead(transcript) : null
      let spent = noHarnessSpend()
      let text = ''
      try {
        if (spending) spent = await spending.look()
        // Whole only for one taken back, which is asked whether it is in a turn.
        if (transcript && spec.alreadyRunning) text = await readFile(transcript, 'utf8')
      } catch (err) {
        this.opts.onWarning(
          `could not read ${transcript}, so a Claude Code agent's spend is counted from nothing and, taken back, it is taken to be between turns: ${(err as Error).message}`,
        )
      }
      const run: Run = {
        handle: {
          run: spec.run,
          task: spec.task,
          sessionId: sessionIdFor(this.filed(spec.task)),
          startedAt: Date.now(),
          lane: spec.lane ?? null,
        },
        channel,
        child: null,
        stderr: '',
        cwd: spec.cwd,
        turn: 'starting',
        queued: [],
        // Its opening is said on its command line, and its hook hears it submitted.
        ours: spec.prompt ? [plainPrompt(spec.prompt)] : [],
        saying: null,
        told: '',
        again: null,
        naming: null,
        typing: Promise.resolve(),
        held: new Map(),
        calls: new Map(),
        named: Boolean(spec.title),
        // Titled by its work already (`WorkerSpec.called`), so not by its opening prompt.
        titled: Boolean(spec.called),
        transcript,
        // A conversation it comes back to arrives with its history, which was
        // reported by whoever was watching then: counted from here, not from zero.
        spent,
        spending,
        cost: 0,
        model: spec.model ? modelName(spec.model) : null,
        context: null,
        counting: null,
        asking: spec.alreadyRunning ? 'unheard' : null,
      }
      this.runs.set(spec.run, run)
      const under = spec.alreadyRunning ? turnIn(text) : null
      taken = () => {
        this.answeredAway(run, away.answered)
        if (spec.alreadyRunning) {
          this.takenBack(run, missed, under)
          this.formTakenBack(run).catch((err: unknown) =>
            this.opts.onWarning(
              `could not tell whether a Claude Code agent taken back has a question up, so it may read as working: ${(err as Error).message}`,
            ),
          )
        }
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
   * Run Claude Code as a child of ours, talking over its own machine protocol
   * rather than drawing a terminal: what the thing you talk to needs, since
   * Tade draws that conversation itself.
   *
   * Nothing is gated here — it is Tade's own interface, and asking permission
   * to answer "where are we" is not a question anybody wants — so no hooks are
   * given to it; what it does arrives as the protocol's own events.
   */
  async start(spec: WorkerSpec): Promise<WorkerHandle> {
    if (this.runs.has(spec.run)) throw new Error(`run already started: ${spec.run}`)
    await trustFolder(spec.cwd, this.opts.configDir).catch(() => {})
    const files = this.filesFor(spec, { hooks: false })
    const going = await transcriptFor(this.filed(spec.task), this.opts.configDir)
    const session = sessionIdFor(this.filed(spec.task))
    const offered = await this.options()
    const env = headlessEnv(this.accountEnv(), spec)
    const asked = askedBare(this.opts.args, env)
    const off = asked ? [] : notBare(offered)
    // Asked to run with none of its own tools, a Claude Code that does not list
    // the option is refused rather than started with a shell nobody wanted it
    // to have. Not knowing what it offers (`offered` null) is the same answer.
    if (spec.ownTools === false && !offered?.has(TOOLS_OPTION))
      throw new Error(
        `this Claude Code does not offer ${TOOLS_OPTION}, so it cannot run without its own shell and files: update it, or run the server's orchestrator on pi`,
      )
    const launch = {
      command: this.opts.bin,
      args: headlessArgs({
        // Not this adapter's own server (`files.mcp`): it answers over a run's
        // channel, and a headless run has none, so every call on it could only
        // say Tade is not open. The orchestrator's tools come as its own
        // server, extension tools and its `tade_done` included — and both
        // were called `tade`, which left whose `tade_done` it was to Claude Code.
        mcp: spec.extras?.mcp ?? [],
        session,
        going: going !== null,
        model: spec.model ? modelName(spec.model) : null,
        effort: spec.thinking ? effortOf(spec.thinking) : null,
        instructions: files.instructions,
        plugin: files.plugin,
        snapshot: offered?.has(SNAPSHOT_OPTION) ?? false,
        notBare: off,
        ...(spec.ownTools === false ? { ownTools: false as const } : {}),
        extra: this.opts.args,
      }),
    }
    // It has no lane to carry on in and nobody could find it again, so it
    // does not outlive Tade — however Tade ends.
    const watched = reaped(launch)
    const child = spawn(watched.command, watched.args, {
      cwd: spec.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, like everything Tade starts: a long-lived model
      // process in the terminal's foreground group is what the terminal names
      // its window after.
      detached: true,
    })
    const run: Run = {
      handle: {
        run: spec.run,
        task: spec.task,
        sessionId: session,
        startedAt: Date.now(),
        lane: spec.lane ?? null,
      },
      channel: null,
      child,
      cwd: spec.cwd,
      turn: 'starting',
      queued: [],
      saying: null,
      told: '',
      again: null,
      naming: null,
      held: new Map(),
      calls: new Map(),
      named: Boolean(spec.title),
      titled: Boolean(spec.called),
      transcript: going,
      // What it spent is its `result` line's to say (`sayResultUsage`): the
      // record is not counted for it. Counted at every start, one of 750 MB
      // held every change of machines up 4 s and more, for nothing read.
      spent: noHarnessSpend(),
      spending: null,
      cost: 0,
      model: spec.model ? modelName(spec.model) : null,
      context: null,
      counting: null,
      asking: null,
      typing: Promise.resolve(),
      stderr: '',
      bare: asked ? null : { seen: false, tried: off.length > 0, unsigned: false },
    }
    this.runs.set(spec.run, run)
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
        if (line) this.onProtocol(run, line)
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      run.stderr = (run.stderr + chunk).slice(-4_000)
    })
    child.on('exit', (code) => {
      // Ended by us (`stop`, `detach`): let go of already, and its exit is the
      // TERM we sent — 143 from Claude Code — not a failure. Said, it reached
      // whoever now listens under its id, the run started again there, and
      // took that run out of `runs` with it.
      if (this.runs.get(spec.run) !== run) return
      // A process that ends before it says anything says why from what it
      // wrote, rather than leaving a caller waiting on a turn that never comes.
      if (code !== 0 && code !== null) {
        this.say(run, { type: 'failed', error: exitReason(code, run.stderr ?? '') })
      }
      this.say(run, { type: 'exited', code })
      run.compacting?.done('Claude Code stopped before it had compacted')
      this.runs.delete(spec.run)
    })
    if (spec.prompt.trim())
      await this.prompt(spec.run, openingWords(spec.prompt, this.capabilities), spec.images ?? [])
    return { ...run.handle }
  }

  /** What the protocol says, line by line, as Tade's own signals. */
  private onProtocol(run: Run, line: string): void {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      // Not ours to read: anything Claude Code prints that is not the protocol.
      return
    }
    const message = event.message as
      | { content?: unknown; model?: unknown; usage?: unknown }
      | undefined
    switch (event.type) {
      case 'system': {
        const compacted = compactionIn(event)
        if (compacted && 'after' in compacted) run.tokens = compacted.after
        else if (compacted && run.compacting) run.compacting.failed = compacted.failed
        if (run.compacting && aboutCompacting(event)) run.compacting.begun = true
        // Its own (`trigger: auto`) as well as one asked for: only this line
        // says one happened, and nothing else of Tade's sees it.
        if (event.subtype === 'compact_boundary') this.say(run, { type: 'compacted' })
        if (event.subtype !== 'init') return
        if (typeof event.model === 'string') run.model = event.model
        this.sayServers(run, event)
        this.sayBare(run, event)
        // A compaction begins with an init line too, and is not a turn: said
        // as one, it ended as a turn that said nothing — the very next thing
        // anybody asked was answered by its silence.
        if (run.compacting?.begun) return
        // Said once: a turn of its own begins with an init line every time.
        if (run.turn === 'starting') {
          this.say(run, {
            type: 'started',
            sessionId: typeof event.session_id === 'string' ? event.session_id : null,
            model: run.model,
            thinking: null,
          })
        }
        run.turn = 'running'
        this.say(run, { type: 'turn_started' })
        return
      }
      case 'stream_event': {
        const delta = (event.event as { delta?: { type?: unknown; text?: unknown } } | undefined)
          ?.delta
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          this.say(run, { type: 'message_delta', text: delta.text })
        }
        return
      }
      case 'assistant': {
        // Its sign-in error, worded as something to fix by signing in: said by
        // the end of the turn instead, as what it is.
        if (run.bare?.seen && event.error === 'authentication_failed') {
          run.bare.unsigned = true
          return
        }
        if (typeof message?.model === 'string') run.model = message.model
        run.tokens = tokensIn(message) ?? run.tokens ?? null
        for (const block of Array.isArray(message?.content) ? message.content : []) {
          const part = block as Record<string, unknown>
          if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
            this.say(run, { type: 'message', text: part.text })
          } else if (part.type === 'tool_use') {
            const tool = toolName(String(part.name ?? ''))
            const input = part.input ?? {}
            const callId = String(part.id ?? '')
            this.say(run, { type: 'tool_call', callId, tool, input, writes: writesOf(tool, input) })
          }
        }
        return
      }
      case 'user': {
        for (const block of Array.isArray(message?.content) ? message.content : []) {
          const part = block as Record<string, unknown>
          if (part.type !== 'tool_result') continue
          this.say(run, {
            type: 'tool_result',
            callId: String(part.tool_use_id ?? ''),
            ok: part.is_error !== true,
            summary: part.is_error === true ? String(part.content ?? '').slice(0, 300) : '',
          })
        }
        return
      }
      case 'result': {
        // Told of a background command of the process before it, it ends a turn
        // in which it asked its model nothing. Taken for the end of what was
        // said meanwhile, that answered a person with "finished without saying
        // anything" and let go of the turn lease while their answer ran.
        if (toldOnly(event)) {
          run.turn = run.owed ? 'running' : 'idle'
          return
        }
        // Taken before anything is said: whoever hears this turn end may ask
        // for a compaction there and then, and that one is settled by its own
        // `result`, never by the turn's it was asked at the end of. Settled by
        // this one, it was done before it began, the context still read full,
        // and a second `/compact` followed half a second later.
        const compacting = run.compacting?.begun ? run.compacting : null
        if (compacting) run.compacting = null
        this.sayResultUsage(run, event)
        // How full it is, after every turn and every compaction: the window is
        // the protocol's to say, and one it does not say again has not moved.
        run.window = windowIn(event, run.model) ?? run.window ?? null
        if (run.window && run.tokens) {
          this.say(run, {
            type: 'context',
            tokens: run.tokens,
            percent: percentOf(run.tokens, run.window),
          })
        }
        if (compacting) {
          const failed = event.is_error === true || event.subtype !== 'success'
          compacting.done(
            compacting.failed ?? (failed ? String(event.result ?? 'it failed') : null),
          )
          return
        }
        const aborted = run.aborting === true
        run.aborting = false
        const failed = event.is_error === true || event.subtype !== 'success'
        const unsigned = run.bare?.unsigned === true
        if (run.bare) run.bare.unsigned = false
        this.say(run, {
          type: 'turn_done',
          status: aborted ? 'aborted' : failed ? 'error' : 'ok',
          ...(failed && !aborted
            ? {
                reason: unsigned
                  ? BARE_NOT_SIGNED_IN
                  : String(event.result ?? event.subtype ?? 'the model returned an error'),
              }
            : {}),
        })
        run.turn = 'idle'
        run.owed = false
        this.say(run, { type: 'idle' })
        return
      }
      default:
        return
    }
  }

  /**
   * Money, or nothing at all.
   *
   * Claude Code's figure is its own estimate of what an API would have
   * charged, and on a plan that is not what anybody pays: reported as money it
   * makes a total that means nothing out of a flat fee. So it is reported only
   * where this account is billed per token, which is what the harness already
   * declares (`capabilities.spend.usd`) and what every reader of the journal
   * reads it as.
   */
  private priceable(usd: number): number {
    return this.capabilities.spend.usd === 'none' ? 0 : usd
  }

  /**
   * A tool server Claude Code gave up on, said once — until it is seen up
   * again — rather than left for the model to find out by reaching for a tool
   * that is not there. A headless run's alone: an agent in a lane draws its own
   * `/mcp`, and its hooks are not told.
   */
  private sayServers(run: Run, event: Record<string, unknown>): void {
    for (const server of serversIn(event)) {
      run.serversDown ??= new Set()
      if (!serverDown(server)) {
        run.serversDown.delete(server.name)
      } else if (!run.serversDown.has(server.name)) {
        run.serversDown.add(server.name)
        this.say(run, { type: 'server_down', server: server.name, why: server.status })
      }
    }
  }

  /**
   * A run Claude Code began bare though nobody asked for that, said once. Said
   * when the record has been read for the version that worked last, so a
   * moment after the turn begins.
   */
  private sayBare(run: Run, event: Record<string, unknown>): void {
    const bare = run.bare
    if (!bare || bare.seen || !isBare(event)) return
    bare.seen = true
    const version = typeof event.claude_code_version === 'string' ? event.claude_code_version : null
    const last =
      run.transcript && version
        ? lastThatAnswered(run.transcript, version).catch((err: unknown) => {
            this.opts.onWarning(`could not read which Claude Code answered last: ${String(err)}`)
            return null
          })
        : Promise.resolve(null)
    void last.then((found) => {
      // Stopped meanwhile: whoever listens under its id now listens to another.
      if (this.runs.get(run.handle.run) !== run) return
      this.say(run, { type: 'problem', text: bareSays(version, found, bare.tried) })
    })
  }

  /** What a turn cost, as the protocol reports it when the turn ends. */
  private sayResultUsage(run: Run, event: Record<string, unknown>): void {
    const usage = (event.usage ?? {}) as Record<string, unknown>
    const count = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0)
    const input = count('input_tokens')
    const output = count('output_tokens')
    const cacheRead = count('cache_read_input_tokens')
    const cacheWrite = count('cache_creation_input_tokens')
    const total = typeof event.total_cost_usd === 'number' ? event.total_cost_usd : 0
    // Its own running total for this process where it grows, and what this
    // turn cost where it does not: never a charge made up out of the two.
    const usd = this.priceable(total > run.cost ? total - run.cost : total)
    if (total > run.cost) run.cost = total
    const tokens = input + output + cacheRead + cacheWrite
    if (tokens <= 0 && usd <= 0) return
    this.say(run, {
      type: 'usage',
      model: run.model,
      input,
      output,
      cacheRead,
      cacheWrite,
      tokens,
      usd,
    })
  }

  /**
   * What `claude --help` lists, asked at every headless start because Claude
   * Code updates itself under an open window; the last answer where a look failed.
   */
  private async options(): Promise<Map<string, string> | null> {
    this.offered = (await optionsOf(this.opts.bin, this.accountEnv())) ?? this.offered
    return this.offered
  }

  async prompt(
    run: RunId,
    message: string,
    images: readonly WorkerImage[] = [],
    opts: { whenBusy?: 'steer' | 'queue' } = {},
  ): Promise<void> {
    const entry = this.require(run)
    const text = promptWithImages(
      steeredWords(message, this.capabilities),
      images,
      this.filesDir(run),
    )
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

  /** What it is thinking with, as it said when this turn began. */
  async modelOf(run: RunId): Promise<WorkerModel | null> {
    const entry = this.require(run)
    return entry.model ? { provider: 'anthropic', id: entry.model } : null
  }

  async setModel(_run: RunId, _model: WorkerModel): Promise<void> {
    // Never typed as `/model`: Claude Code saves that as the default for every
    // new session, which is one agent's model leaking into everyone's.
    throw new Error(`Claude Code ${this.capabilities.why.model}`)
  }

  async setThinking(_run: RunId, _level: ThinkingLevel): Promise<void> {
    throw new Error(`Claude Code ${this.capabilities.why.thinking}`)
  }

  async name(run: RunId, title: string): Promise<void> {
    const entry = this.require(run)
    const flat = title.replace(/\s+/g, ' ').trim()
    if (!flat) return
    entry.named = true
    if (entry.turn !== 'idle') {
      entry.naming = flat
      return
    }
    await this.type(entry, `/rename ${flat}`).catch((err: unknown) => {
      if (!(err instanceof TurnBeganError)) throw err
      entry.naming ??= flat
    })
  }

  async abort(run: RunId): Promise<void> {
    const entry = this.require(run)
    if (entry.turn !== 'running') return
    if (entry.child) {
      // The protocol's own way to stop a turn: it answers, keeps what was
      // said so far, and ends the turn as one that was stopped.
      entry.aborting = true
      entry.child.stdin?.write(
        `${JSON.stringify({ type: 'control_request', request_id: `abort-${Date.now()}`, request: { subtype: 'interrupt' } })}\n`,
      )
      return
    }
    // Escape, as a key and not as text. Claude Code runs no hook when a turn
    // is cut short, so the end of it is said here.
    await this.inTurn(entry, () => this.keys(entry, '\x1b'))
    // It closes a form too, which its transcript has not said yet.
    entry.asking = null
    entry.up = null
    this.settle(entry, 'aborted')
  }

  /**
   * Answer what it has up in its lane with the options picked, by the keys a
   * person presses there (`pressesFor`), after anything already being typed.
   * Refused where that is not what is up any more, or cannot be answered so.
   * A yes/no refused ends the turn and runs no hook, so that is said here.
   */
  async answerInLane(run: RunId, id: string, picks: InLanePicks): Promise<void> {
    const entry = this.require(run)
    if (entry.child)
      throw new WorkerRefusedError('an agent Tade drives itself has no lane to answer in')
    const asked = () => {
      const up = entry.up ?? null
      if (up === null) throw new WorkerRefusedError('nothing is up in its lane any more')
      if (up.id !== id)
        throw new WorkerRefusedError('it has put something else up in its lane since')
      return up
    }
    const up = asked()
    const problem = picksProblem(up, picks)
    if (problem !== null) throw new WorkerRefusedError(problem)
    await this.inTurn(entry, async () => {
      // Its hook is heard before it is drawn, and a key that lands first is
      // lost: so not before Claude Code says it is waiting on a person, or —
      // where that is never said — long after anybody could have read it.
      while (!entry.drawn && Date.now() - (entry.upAt ?? 0) < this.opts.drawnMs) {
        asked()
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      // Whatever was typed before it may have answered it already.
      asked()
      entry.up = null
      for (const [n, key] of pressesFor(up, picks).entries()) {
        if (n > 0) await new Promise((resolve) => setTimeout(resolve, PRESS_MS))
        await this.keys(entry, key)
      }
    })
    if (!refuses(up, picks)) return
    entry.prompting = false
    this.say(entry, {
      type: 'permission_prompt',
      tool: up.tool,
      input: null,
      summary: up.says,
      answered: {
        allowed: false,
        rule: 'in-lane',
        reason: 'not allowed in its lane',
        by: 'lane',
      },
    })
    if (entry.turn === 'running') this.settle(entry, 'aborted')
  }

  /** Its own yes/no is up in its lane: kept whole, and said. */
  private putUp(
    entry: Run,
    tool: string | null,
    input: unknown,
    says: string,
    drawn: boolean,
  ): void {
    entry.prompting = true
    entry.prompts = (entry.prompts ?? 0) + 1
    const at = Date.now()
    const up = permissionInLane(`prompt-${entry.prompts}`, says, tool, at)
    entry.up = up
    entry.upAt = at
    entry.drawn = drawn
    this.say(entry, { type: 'permission_prompt', tool, input, summary: says, up })
  }

  /** `/compact` over the protocol, between turns: settled by the `result` it ends with. */
  async compact(run: RunId): Promise<void> {
    const entry = this.require(run)
    const child = entry.child
    if (!child) throw new Error(`Claude Code ${this.capabilities.why.compact}`)
    if (entry.turn === 'running' || entry.compacting) {
      throw new Error('Claude Code is in the middle of a turn, and compacts only between them')
    }
    const failed = await new Promise<string | null>((done) => {
      entry.compacting = { done, failed: null, begun: false }
      child.stdin?.write(COMPACT_LINE)
    })
    if (failed) throw new Error(`Claude Code could not compact: ${failed}`)
  }

  async stop(run: RunId): Promise<void> {
    const entry = this.require(run)
    // A headless run is ours to end: its group, since it runs in its own.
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
   * A headless run has no lane to carry on in and nobody could find it again
   * (`reaped`), so letting go of it is ending it. Left running, its pipes held
   * this process open after the window closed, and its reaper ends it only
   * once this process has gone: each waited on the other, and closing Tade
   * took a second ctrl+c.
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
    // so, for a hook to keep what it had to say for a window that does.
    if (!entry) return UNHEARD
    switch (request.kind) {
      case 'hook':
        return { output: await this.onHook(entry, request.event) }
      case 'status':
        this.onStatus(entry, request.status)
        return {}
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
    this.settlePrompt(entry, event.hook_event_name)
    const was = entry.turn
    settleAsking(entry, event)
    if (was === 'idle' && entry.turn === 'running') this.say(entry, { type: 'turn_started' })
    switch (event.hook_event_name) {
      case 'SessionStart': {
        entry.turn = 'idle'
        entry.transcript = str('transcript_path') ?? entry.transcript
        // A new process: its running cost starts again from nothing.
        entry.cost = 0
        // And nothing the one before it left running survives it.
        const path = entry.transcript
        entry.background = path
          ? await BackgroundRead.from(path).catch((err: Error) => {
              this.backgroundTrouble(entry, err)
              return BackgroundRead.whole(path)
            })
          : null
        this.sayBackground(entry, [])
        entry.model = str('model') ?? entry.model
        this.say(entry, {
          type: 'started',
          sessionId: str('session_id'),
          model: entry.model,
          thinking: null,
        })
        // Anything said before it could listen, said now it can.
        setTimeout(() => void this.flush(entry), 500).unref?.()
        return null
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
        // Words somebody typed in its lane rather than Tade: the person
        // answering it there, which the orchestrator otherwise never hears.
        if (typedByPerson(entry, prompt)) this.say(entry, { type: 'typed_in_lane', words: prompt })
        return null
      }
      case 'PreToolUse': {
        const callId = str('tool_use_id') ?? `${Date.now()}`
        const tool = toolName(str('tool_name') ?? '')
        const input = event.tool_input ?? {}
        // A form in its lane waits on a person there; headless, nothing draws one.
        const asks = entry.child ? null : formAsks(str('tool_name'), input)
        const form = asks === null ? null : formInLane(callId, str('tool_name'), input, asks)
        if (form !== null) {
          entry.up = form
          entry.upAt = Date.now()
          entry.drawn = false
        }
        this.say(entry, {
          type: 'tool_call',
          callId,
          tool,
          input,
          writes: writesOf(tool, input),
          ...(asks === null ? {} : { asks }),
          ...(form === null ? {} : { form }),
        })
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
        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: decision.allow ? 'allow' : 'deny',
            permissionDecisionReason:
              decision.reason || (decision.allow ? 'approved in Tade' : 'refused in Tade'),
          },
        }
      }
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        const ok = event.hook_event_name === 'PostToolUse'
        this.say(entry, {
          type: 'tool_result',
          callId: str('tool_use_id') ?? '',
          ok,
          summary: ok ? '' : String(event.error ?? '').slice(0, 300),
        })
        return null
      }
      case 'Stop': {
        const said = str('last_assistant_message')
        if (said) this.say(entry, { type: 'message', text: said })
        await this.sayUsage(entry)
        // Before its turn is said to end, so it never reads as waiting on you in between.
        await this.lookForBackground(entry)
        this.settle(entry, 'ok')
        return null
      }
      case 'StopFailure': {
        this.settle(entry, 'error', failureIn(event), signedOutIn(event))
        return null
      }
      case 'PermissionRequest': {
        // Its own yes/no, which bypass mode still asks for a few things.
        // Under `policy` it is the person's, as it always was: nothing here
        // may widen what that mode holds, so it stays up in the lane — said
        // now, whole, so it can be answered from elsewhere by its keys.
        if (this.opts.approvals === 'policy') {
          if (!entry.child && isPrompt(event)) {
            const tool = toolName(str('tool_name') ?? '')
            const input = event.tool_input ?? {}
            this.putUp(entry, tool, input, describeToolCall(tool, input), false)
          }
          return null
        }
        // Claude Code's earlier look, which a prompt may never follow, is left
        // as it always was: refusing it refused work that had always run.
        if (!isPrompt(event)) return null
        const tool = toolName(str('tool_name') ?? '')
        const input = event.tool_input ?? {}
        const answer = await answerFor(
          str('tool_name') ?? '',
          input,
          entry.cwd,
          str('cwd'),
          entry.handle.task,
        )
        this.say(entry, {
          type: 'permission_prompt',
          tool,
          input,
          summary: describeToolCall(tool, input),
          answered: { allowed: answer.allow, rule: answer.rule, reason: answer.reason, by: 'rule' },
        })
        return promptOutput(answer)
      }
      case 'Notification': {
        // A prompt nothing answered — under `policy`, or one the hook did not
        // see — is somebody's to answer in the lane, and is said rather than
        // left looking like an agent thinking.
        if (event.notification_type === 'permission_prompt') {
          // The one its PermissionRequest already put up is said already, and
          // a form says this of itself too, a few seconds after it is drawn
          // (2.1.332): neither is a yes/no of its own.
          // Either way it is on the screen now, which a key needs (`answerInLane`).
          if (entry.up && (entry.up.kind !== 'permission' || entry.prompting)) {
            entry.drawn = true
            return null
          }
          this.putUp(entry, null, null, str('message') ?? 'a yes/no in its lane', true)
          return null
        }
        // Claude Code runs no hook when a person cuts a turn short in its
        // lane; the next thing it says is that it is waiting for input.
        if (event.notification_type === 'idle_prompt' && entry.turn === 'running') {
          const tail = entry.transcript
            ? await readFile(entry.transcript, 'utf8').then(
                (text) => text.slice(-20_000),
                () => '',
              )
            : ''
          await this.lookForBackground(entry)
          this.settle(entry, interruptedIn(tail) ? 'aborted' : 'ok')
        }
        return null
      }
      default:
        return null
    }
  }

  /**
   * A yes/no left up in its lane, answered there: the tool's own result says
   * it was allowed, anything else after it — the next tool, the turn's end —
   * that it was not. Said, so the agent is not drawn waiting for ever.
   */
  private settlePrompt(entry: Run, hook: unknown): void {
    if (!entry.prompting || hook === 'Notification' || hook === 'PermissionRequest') return
    entry.prompting = false
    if (entry.up?.kind === 'permission') entry.up = null
    const allowed = hook === 'PostToolUse' || hook === 'PostToolUseFailure'
    this.say(entry, {
      type: 'permission_prompt',
      tool: null,
      input: null,
      summary: 'a yes/no in its lane',
      answered: {
        allowed,
        rule: 'in-lane',
        reason: allowed ? 'allowed in its lane' : 'not allowed in its lane',
        by: 'lane',
      },
    })
  }

  private onStatus(entry: Run, status: Record<string, unknown>): void {
    // Its status line is drawn after each reply, which is after the reply has
    // been written to the transcript — later than its Stop hook, which runs
    // before the last of it is. So the turn's tokens are counted from here,
    // a moment after the status line stops changing.
    if (entry.counting) clearTimeout(entry.counting)
    entry.counting = setTimeout(() => {
      entry.counting = null
      void this.sayUsage(entry)
    }, COUNT_AFTER_MS)
    entry.counting.unref?.()
    const model = (status.model as { id?: unknown } | undefined)?.id
    if (typeof model === 'string') entry.model = model
    const window = status.context_window as
      | {
          used_percentage?: unknown
          current_usage?: Record<string, unknown> | null
        }
      | undefined
    const percent = typeof window?.used_percentage === 'number' ? window.used_percentage : null
    if (percent !== null && percent !== entry.context) {
      entry.context = percent
      const usage = window?.current_usage ?? {}
      const tokens = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']
        .map((key) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0))
        .reduce((a, b) => a + b, 0)
      this.say(entry, { type: 'context', tokens: tokens || null, percent })
    }
    // Its own estimate of what the session has cost, as a running total for
    // this process: what grew since it last said is what this reply cost —
    // and nothing at all where a plan pays, because a usage signal of zeros is
    // a line in the journal that says nothing. The tokens still arrive, from
    // the transcript, as the turn ends.
    const cost = (status.cost as { total_cost_usd?: unknown } | undefined)?.total_cost_usd
    if (typeof cost === 'number' && cost > entry.cost) {
      const usd = this.priceable(cost - entry.cost)
      entry.cost = cost
      if (usd > 0) {
        this.say(entry, {
          type: 'usage',
          model: entry.model,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          tokens: 0,
          usd,
        })
      }
    }
    const limits = status.rate_limits as Record<string, unknown> | undefined
    if (limits) {
      // Claude Code names its two windows rather than saying how long they are,
      // so the name is where their length comes from.
      const window = (key: string, minutes: number) => {
        const one = limits[key] as { used_percentage?: unknown; resets_at?: unknown } | undefined
        return typeof one?.used_percentage === 'number'
          ? { minutes, used: one.used_percentage, resetsAt: Number(one.resets_at ?? 0) * 1000 }
          : null
      }
      this.planLimits = {
        at: Date.now(),
        windows: [window('five_hour', 5 * 60), window('seven_day', 7 * 24 * 60)].filter(
          (one) => one !== null,
        ),
      }
    }
  }

  /**
   * What it has left running past its turn, read out of its transcript as the
   * turn ends: a turn that ended with any of it is not one waiting on a person.
   * A transcript that cannot be read is said (`backgroundTrouble`) and changes nothing.
   */
  private async lookForBackground(entry: Run): Promise<void> {
    if (!entry.transcript) return
    if (entry.background?.path !== entry.transcript) {
      entry.background = BackgroundRead.whole(entry.transcript)
    }
    const work = await entry.background.look().catch((err: Error) => {
      this.backgroundTrouble(entry, err)
      return null
    })
    if (!work) return
    entry.backgroundTrouble = null
    this.sayBackground(entry, work)
  }

  /**
   * Its transcript could not be read for what it left running: said, once
   * until a look works again, since between turns it is then drawn waiting
   * on you whatever it left — the next turn's end looks again.
   */
  private backgroundTrouble(entry: Run, err: Error): void {
    const text = `could not read what it left running past its turn: ${err.message}`
    if (entry.backgroundTrouble === text) return
    entry.backgroundTrouble = text
    this.say(entry, { type: 'problem', text })
  }

  private sayBackground(entry: Run, work: BackgroundWork[]): void {
    const said = JSON.stringify(work)
    if (said === (entry.backgroundSaid ?? '[]')) return
    entry.backgroundSaid = said
    this.say(entry, { type: 'background', work })
  }

  /** What the turn spent, in tokens, from the transcript: the ledger, read as the turn ends. */
  private async sayUsage(entry: Run): Promise<void> {
    if (!entry.transcript) return
    if (entry.spending?.path !== entry.transcript) entry.spending = new SpendRead(entry.transcript)
    const now = await entry.spending.look().catch(() => noHarnessSpend())
    const was = entry.spent
    const tokens = now.tokens - was.tokens
    if (tokens <= 0) return
    entry.spent = now
    this.say(entry, {
      type: 'usage',
      model: now.model,
      input: now.input - was.input,
      output: now.output - was.output,
      cacheRead: now.cacheRead - was.cacheRead,
      cacheWrite: now.cacheWrite - was.cacheWrite,
      tokens,
      // Priced by what it says while it runs (`onStatus`), never here.
      usd: 0,
    })
  }

  /**
   * A run taken back, once whoever took it has it: the turn that ended while
   * Tade was away, said when it ended (`missed.ts`), then where it is now — in
   * a turn, since it began, where what was left or its transcript (`turnIn`)
   * says one is under way, and idle where neither does — unless a hook has
   * said since. No hook says either until a turn ends, so one taken back idle
   * stayed `starting`: drawn as working, and everything said to it held.
   */
  private takenBack(
    entry: Run,
    missed: Missed | null,
    under: { since: number | null } | null,
  ): void {
    if (this.runs.get(entry.handle.run) !== entry) return
    if (missed) {
      const failed = missed.event.hook_event_name === 'StopFailure'
      const reason = failed ? failureIn(missed.event) : undefined
      this.say(
        entry,
        {
          type: 'turn_done',
          status: failed ? 'error' : 'ok',
          ...(reason ? { reason } : {}),
          ...(failed && signedOutIn(missed.event) ? { signedOut: true } : {}),
        },
        missed.at,
      )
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

  /**
   * A form it put up while nobody heard, said once the run is taken back, as
   * its hook would have said it (`PreToolUse`): otherwise a window that opens
   * on an agent waiting on a question draws it as working, and nothing can be
   * pressed to answer it, until somebody looks at its lane. Read off its
   * transcript (`formOn`); where that cannot tell, or a hook has said since,
   * nothing is said, and what is typed to it asks the transcript again.
   */
  private async formTakenBack(entry: Run): Promise<void> {
    if (entry.child || entry.asking !== 'unheard') return
    const form = await formOn(this.filed(entry.handle.task), this.opts.configDir, entry.transcript)
    if (this.runs.get(entry.handle.run) !== entry || entry.asking !== 'unheard') return
    if ('why' in form || form.asking === null) return
    const { call, whole, tool: named, input, at } = form.asking
    const asks = formAsks(named, input)
    if (asks === null) return
    entry.asking = { call, whole }
    // Up since it was written, and drawn by now unless that was a moment ago.
    entry.up = formInLane(call, named, input, asks)
    entry.upAt = Date.now()
    entry.drawn = at !== null && entry.upAt - at >= FORM_DRAWN_MS
    if (entry.turn !== 'running') {
      entry.turn = 'running'
      this.say(entry, { type: 'turn_started' }, at ?? undefined)
    }
    const tool = toolName(named)
    this.say(
      entry,
      {
        type: 'tool_call',
        callId: call,
        tool,
        input,
        writes: writesOf(tool, input),
        asks,
        ...(entry.up === null ? {} : { form: entry.up }),
      },
      at ?? undefined,
    )
  }

  /** The prompts its hooks answered by rule while Tade was away, each when it was. */
  private answeredAway(entry: Run, answered: readonly AnsweredAway[]): void {
    if (this.runs.get(entry.handle.run) !== entry) return
    for (const one of answered) {
      const tool = toolName(one.tool)
      this.say(
        entry,
        {
          type: 'permission_prompt',
          tool,
          input: one.input,
          summary: describeToolCall(tool, one.input),
          answered: { ...one.answered, by: 'rule' },
        },
        one.at,
      )
    }
  }

  /** A turn is over: say how, then say whatever was waiting for it to be. */
  private settle(
    entry: Run,
    status: 'ok' | 'error' | 'aborted',
    reason?: string,
    signedOut = false,
  ): void {
    entry.turn = 'idle'
    this.say(entry, {
      type: 'turn_done',
      status,
      ...(reason ? { reason } : {}),
      ...(signedOut ? { signedOut: true } : {}),
    })
    this.say(entry, { type: 'idle' })
    // After Claude Code has drawn its prompt again: typed into a turn that is
    // still closing, it would be taken as a steer into it.
    setTimeout(() => void this.flush(entry), 300).unref?.()
  }

  // --- what we say to it ----------------------------------------------------------

  private async steerOn(entry: Run, message: string): Promise<void> {
    // Headless, it reads what it is told: a message sent mid-turn is taken up
    // as the next turn, which is what "after this one" means anyway.
    if (entry.child) return this.send(entry, message)
    // In a lane, before the session has begun, there is nothing to type into.
    if (entry.turn === 'starting') return void entry.queued.push(message)
    await this.type(entry, message, { answers: true })
  }

  /** The form it has up, as its hooks said, else as its transcript says now. Throws where neither can. */
  private async formUp(entry: Run, answers: boolean): Promise<Asking | null> {
    if (entry.asking !== 'unheard') return entry.asking
    const form = await formOn(this.filed(entry.handle.task), this.opts.configDir, entry.transcript)
    // A hook may have said meanwhile, and it knows.
    if (entry.asking !== 'unheard') return entry.asking
    if ('why' in form) throw new WorkerRefusedError(`nothing was typed: ${cannotTell(form.why)}`)
    // A turn no hook has told of, such as one a form answered in its lane goes
    // on in: what waits for a turn to end is not said in it.
    if (form.asking === null && form.turn && !answers && entry.turn === 'idle') {
      entry.turn = 'running'
      this.say(entry, { type: 'turn_started' })
    }
    // Kept once it is answered, so the end of it is heard. Otherwise asked again:
    // one put up as this window opened may not have been written yet, and one a
    // person puts away runs no hook.
    if (form.asking !== null && answers) entry.asking = form.asking
    return form.asking
  }

  async whyNotTyped(task: string): Promise<string | null> {
    const form = await formOn(this.filed(task), this.opts.configDir)
    if ('why' in form) return cannotTell(form.why)
    return form.asking === null ? null : HAS_A_FORM
  }

  private async queueOn(entry: Run, message: string): Promise<void> {
    if (entry.child) return this.send(entry, message)
    // Said at once only where nothing waits before it.
    const first = entry.queued.length === 0 && entry.saying === null
    if (entry.turn !== 'idle' || !first) {
      entry.queued.push(message)
      if (entry.turn === 'idle') void this.flush(entry)
      return
    }
    // Being said, so what is queued meanwhile waits behind it. Not given up by
    // `takeUnsent`: whoever asked is told here how it went.
    entry.saying = { words: '', typed: false, dropped: false }
    try {
      await this.type(entry, message, { begins: true })
    } catch (err) {
      if (!(err instanceof TurnBeganError) || this.runs.get(entry.handle.run) !== entry) throw err
      entry.queued.unshift(message)
    } finally {
      entry.saying = null
      if (entry.queued.length > 0 || entry.naming !== null) void this.flush(entry)
    }
  }

  takeUnsent(run: RunId): { words: string; typed: boolean }[] {
    const entry = this.runs.get(run)
    if (!entry || entry.child) return []
    const { saying } = entry
    if (saying && !saying.typed) saying.dropped = true
    const unsent = saying?.words ? [{ words: saying.words, typed: saying.typed }] : []
    for (const words of entry.queued.splice(0)) unsent.push({ words, typed: false })
    return unsent
  }

  /** Say something to a headless run, in the protocol's own words. */
  private async send(entry: Run, message: string): Promise<void> {
    const said = {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: message }] },
    }
    const wrote = entry.child?.stdin?.write(`${JSON.stringify(said)}\n`)
    if (wrote === undefined) throw new WorkerNotFoundError(entry.handle.run)
    entry.owed = true
  }

  /**
   * Say what waited for the turn to end. What was refused before a key of it was
   * sent waits on, first in line; once one was sent it is never said again.
   */
  private async flush(entry: Run): Promise<void> {
    if (entry.turn !== 'idle' || !this.runs.has(entry.handle.run) || entry.saying) return
    if (entry.again) clearTimeout(entry.again)
    entry.again = null
    // Taken at once, before anything waits: a second flush finds nothing left.
    const { naming } = entry
    entry.naming = null
    const taken = entry.queued.splice(0)
    const saying = { words: taken.join('\n\n'), typed: false, dropped: false }
    entry.saying = saying
    if (naming) {
      let typed = false
      const typing = () => {
        typed = true
      }
      await this.type(entry, `/rename ${naming}`, { typing }).catch(() => {
        if (!typed) entry.naming ??= naming
      })
    }
    if (saying.words) await this.sayQueued(entry, saying, taken)
    entry.saying = null
    // Kept: tried again at the end of the next turn (`settle`), or before, once it can be.
    const waits = entry.queued.length > 0 || entry.naming !== null
    if (!waits || entry.turn !== 'idle' || !this.runs.has(entry.handle.run)) return
    entry.again = setTimeout(() => void this.flush(entry), this.opts.retryMs)
    entry.again.unref?.()
  }

  private async sayQueued(
    entry: Run,
    saying: NonNullable<Run['saying']>,
    taken: readonly string[],
  ): Promise<void> {
    const typing = () => {
      // Let go of, or said to be given up, while it waited to be typed.
      if (saying.dropped) throw new WorkerRefusedError('the agent was let go of first')
      saying.typed = true
    }
    try {
      await this.type(entry, saying.words, { typing, begins: true })
      entry.told = ''
    } catch (err) {
      if (saying.dropped || this.runs.get(entry.handle.run) !== entry) return
      const why = (err as Error).message
      if (saying.typed) {
        entry.told = ''
        this.say(entry, { type: 'unsent', words: saying.words, why, stands: 'unsure' })
        return
      }
      entry.queued.unshift(...taken)
      // Nothing is wrong: it waits for the end of that turn, as it would have.
      if (err instanceof TurnBeganError) return
      // Once for each reason and for what waits: it is tried again and again.
      const told = `${why}\n${saying.words}`
      if (entry.told === told) return
      entry.told = told
      this.say(entry, { type: 'unsent', words: saying.words, why, stands: 'waiting' })
    }
  }

  /**
   * Type a message into its terminal and send it. Pasted, so a message of
   * several lines arrives as one rather than as a line and then the rest.
   * Words that `begins` a turn are not done with until it is heard to have
   * begun (`turnBegan`), so nothing typed after them can land in it.
   */
  private type(
    entry: Run,
    text: string,
    as: { answers?: boolean; typing?: () => void; begins?: boolean } = {},
  ): Promise<void> {
    return this.inTurn(entry, async () => {
      // What is no answer waits for the turn a steer just began to be heard of.
      if (as.answers !== true && entry.expects) await this.steerBegan(entry, entry.expects)
      // One message answers one question with one answer. Typed into a form of
      // several, or one that takes several answers, it is written in its box and
      // never sent (2.1.334, tried in a lane): so the form is put away first, and
      // the agent reads the words as the next message. What is no answer is never
      // typed into a form.
      const form = await this.formUp(entry, as.answers === true)
      if (form !== null && as.answers !== true) {
        throw new WorkerRefusedError(`nothing was typed: ${HAS_A_FORM}`)
      }
      if (as.answers !== true && entry.turn !== 'idle') throw new TurnBeganError()
      if (form?.whole === false) {
        entry.asking = null
        await this.keys(entry, '\x1b')
        // Put away, it runs no hook, and the turn the steer begins is heard as
        // the same one: so its end is said here, as its PostToolUse would have,
        // or it stays up in Tade until that turn ends.
        if (entry.up?.id === form.call) entry.up = null
        this.say(entry, { type: 'tool_result', callId: form.call, ok: false, summary: PUT_AWAY })
        await new Promise((resolve) => setTimeout(resolve, FORM_CLOSES_MS))
        if (newForm(entry, null)) {
          throw new WorkerRefusedError(
            `nothing was typed: its question was put away, and ${HAS_A_FORM}`,
          )
        }
      }
      // From here a key of it may have reached its lane, whatever comes of it.
      if (this.opts.type) as.typing?.()
      // Tade's words, which its hook will hear submitted: never the person's.
      entry.ours = [...(entry.ours ?? []), plainPrompt(text)].slice(-OURS_KEPT)
      await this.keys(entry, `\x1b[200~${text}\x1b[201~`)
      // Enter on its own, once the paste has landed.
      await new Promise((resolve) => setTimeout(resolve, 40))
      // A form put up since would take the Enter as its first answer.
      if (newForm(entry, form)) {
        throw new WorkerRefusedError(
          'the words were typed and not sent, because the agent put a question up in its lane as they were: look there',
        )
      }
      // Counted before Enter: its hook may be heard before the key is done.
      const before = entry.begun ?? 0
      const idle = form === null && entry.turn === 'idle'
      await this.keys(entry, '\r')
      if (as.begins) await this.turnBegan(entry, before, this.opts.turnBeginsMs, 'queued to it')
      // A steer is not kept waiting for it: it may be one of the commands a
      // steer may run (`capabilities.commands`), which begins none — anything
      // else beginning with "/" was made words (`steeredWords`) — so only what
      // is typed after it waits (`steerBegan`).
      else if (as.answers && idle) {
        entry.expects = { before, by: Date.now() + this.opts.turnBeginsMs }
      }
    })
  }

  /**
   * Words steered into an idle agent begin a turn it still reads as idle until
   * a hook says so, so what is typed after them would land in it: it waits for
   * that hook until `TURN_BEGINS_MS` after their Enter, and no longer.
   */
  private async steerBegan(entry: Run, expects: { before: number; by: number }): Promise<void> {
    entry.expects = null
    const left = expects.by - Date.now()
    if (left > 0) await this.turnBegan(entry, expects.before, left, 'steered into it')
  }

  /**
   * Wait for a turn to be said to begin after `before` of them had, for at most
   * `ms`. Past that it goes on, and says it did, in the agent's log.
   */
  private async turnBegan(entry: Run, before: number, ms: number, how: string): Promise<void> {
    if ((entry.begun ?? 0) > before) return
    const heard = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        entry.beginning = null
        resolve(false)
      }, ms)
      timer.unref?.()
      entry.beginning = () => {
        clearTimeout(timer)
        entry.beginning = null
        resolve(true)
      }
    })
    if (heard || this.runs.get(entry.handle.run) !== entry) return
    this.say(entry, {
      type: 'problem',
      text: `words ${how} were sent, and no hook said they began a turn within ${this.opts.turnBeginsMs / 1000} s, so what waits behind them goes on without it: if a turn did begin, it is typed into that turn`,
    })
  }

  /** Run something that types, after whatever is being typed already. */
  private inTurn(entry: Run, work: () => Promise<void>): Promise<void> {
    const next = entry.typing.then(work)
    entry.typing = next.catch(() => {})
    return next
  }

  private async keys(entry: Run, bytes: string): Promise<void> {
    if (!this.opts.type) throw new Error('there is no terminal to type into for Claude Code')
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
    if (signal.type === 'turn_started') {
      entry.begun = (entry.begun ?? 0) + 1
      entry.beginning?.()
    }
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
    if (entry.counting) clearTimeout(entry.counting)
    if (entry.again) clearTimeout(entry.again)
    // Nothing left to answer them: a held call is refused rather than left
    // hanging, and Claude Code's hook says so under `policy`.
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
    delete env.ANTHROPIC_API_KEY
    delete env.ANTHROPIC_AUTH_TOKEN
    for (const name of INHERITED_SESSION) delete env[name]
    if (this.ownFolder()) {
      env.CLAUDE_CONFIG_DIR = this.opts.configDir
    }
    return env
  }

  private runEnv(spec: WorkerSpec): Record<string, string> {
    const env: Record<string, string> = {
      [WORKER_ENV.socket]: runSocket(this.opts.socketDir, spec.run),
      [WORKER_ENV.approvals]: this.opts.approvals,
      [WORKER_ENV.run]: spec.run,
      [WORKER_ENV.task]: spec.task,
      // Where it works, for a hook answering its permission prompt by rule
      // with Tade away (`prompt.ts`).
      [WORKSPACE_ENV]: spec.cwd,
      // Its tool server given time to come up on a loaded machine, and a tool
      // Tade runs time to answer (`MCP_WAITS`).
      ...MCP_WAITS,
      // Tade's own tool server and nothing of claude.ai's (`NO_CLAUDE_AI_CONNECTORS`).
      ...NO_CLAUDE_AI_CONNECTORS,
    }
    if (spec.extras?.tools) env[WORKER_ENV.tools] = spec.extras.tools
    if (spec.title) env[WORKER_ENV.title] = spec.title
    // Its own folder, unless it is the default: Claude Code names its keychain
    // entry after the folder it was told, so saying the default out loud
    // would sign it out.
    if (this.ownFolder()) {
      env.CLAUDE_CONFIG_DIR = this.opts.configDir
    }
    const theirs = this.ownStatusLine()
    if (theirs) env.TADE_CLAUDE_STATUSLINE = theirs
    return env
  }

  /** The status line its owner set up, which Tade's runs in front of rather than replaces. */
  private ownStatusLine(): string | null {
    try {
      const settings = JSON.parse(
        readFileSync(join(this.opts.configDir, 'settings.json'), 'utf8'),
      ) as { statusLine?: { command?: unknown } }
      const command = settings.statusLine?.command
      return typeof command === 'string' && command.trim() ? command : null
    } catch {
      return null
    }
  }

  private filesDir(run: string): string {
    return join(this.opts.runDir, 'claude', runFolderName(run))
  }

  /**
   * What this run is handed, written where the line that launches it can find
   * it again: the hooks and status line, the server that lends it Tade's
   * tools, the instructions appended to its own, and the skills extensions
   * ship. Written the same every time, so the line stays the same.
   */
  private filesFor(
    spec: WorkerSpec,
    opts: { hooks?: boolean } = {},
  ): {
    dir: string
    settings: string
    mcp: string
    instructions: string | null
    plugin: string | null
  } {
    const dir = this.filesDir(spec.run)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const node = shellWord(lastingNode())
    // `exec`, so the shell Claude Code runs a hook in becomes Node rather than
    // waiting beside it: one process a hook, not two (dash forks otherwise).
    const hook = (timeout: number) => [
      {
        hooks: [{ type: 'command', command: `exec ${node} ${shellWord(HOOK_PATH)}`, timeout }],
      },
    ]
    const settings = join(dir, 'settings.json')
    write(settings, {
      // A headless run is Tade's own interface: nothing of it is gated, so it
      // is given no hooks at all and says what it does over the protocol.
      hooks:
        opts.hooks === false
          ? {}
          : {
              SessionStart: hook(30),
              UserPromptSubmit: hook(30),
              // Held for as long as a person takes to answer, under `policy`.
              PreToolUse: hook(24 * 60 * 60),
              // Its own yes/no, answered by rule at once (`prompt.ts`).
              PermissionRequest: hook(30),
              PostToolUse: hook(30),
              PostToolUseFailure: hook(30),
              Stop: hook(30),
              StopFailure: hook(30),
              Notification: hook(30),
            },
      statusLine: { type: 'command', command: `exec ${node} ${shellWord(STATUSLINE_PATH)}` },
      // Bypass mode asks once whether you accept it; Tade's gate is what holds a call.
      skipDangerousModePermissionPrompt: true,
      // An API-key account: its key read when Claude Code needs it, from where
      // Tade keeps it, and never written here.
      ...(this.opts.account?.kind === 'api-key' && this.opts.account.key
        ? { apiKeyHelper: this.opts.account.key }
        : {}),
    })
    const mcp = join(dir, 'mcp.json')
    write(mcp, {
      mcpServers: {
        tade: {
          type: 'stdio',
          command: lastingNode(),
          args: [MCP_PATH],
          env: {
            [WORKER_ENV.socket]: runSocket(this.opts.socketDir, spec.run),
            [WORKER_ENV.run]: spec.run,
            [WORKER_ENV.task]: spec.task,
            ...(spec.extras?.tools ? { [WORKER_ENV.tools]: spec.extras.tools } : {}),
          },
        },
      },
    })
    // A lane is told how a long call of Tade's comes back (`background.ts`); a
    // headless run waits for its answers, so it is not.
    const told = [spec.extras?.instructions ?? '', opts.hooks === false ? '' : BACKGROUNDED]
      .filter((part) => part.trim() !== '')
      .join('\n\n')
    let instructions: string | null = null
    if (told) {
      instructions = join(dir, 'instructions.md')
      writeFileSync(instructions, told, { mode: 0o600 })
    }
    let plugin: string | null = null
    const skills = spec.extras?.skills ?? []
    if (skills.length > 0) {
      plugin = join(dir, 'plugin')
      rmSync(plugin, { recursive: true, force: true })
      mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
      mkdirSync(join(plugin, 'skills'), { recursive: true })
      write(join(plugin, '.claude-plugin', 'plugin.json'), {
        name: 'tade',
        version: '1.0.0',
        description: "What Tade's extensions give this agent",
      })
      for (const skill of skills) symlinkSync(skill, join(plugin, 'skills', basename(skill)))
    }
    return { dir, settings, mcp, instructions, plugin }
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

function write(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

/** A word the shell reads back as itself. */
function shellWord(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/** Where a run's supervision socket lives: hashed, because a long path fails to bind. */
export function runSocket(dir: string, run: string): string {
  return join(dir, `c-${createHash('sha1').update(run).digest('hex').slice(0, 12)}.sock`)
}

/**
 * Whether a turn failed because its account was refused: Claude Code's
 * StopFailure says `authentication_failed` for a 401 — a token expired or
 * revoked, or nobody signed in — which no retry of its own mends.
 */
function signedOutIn(event: Record<string, unknown>): boolean {
  return event.error === 'authentication_failed'
}

/** Why a turn failed, as its StopFailure hook said. */
function failureIn(event: Record<string, unknown>): string | undefined {
  const said = [event.error, event.last_assistant_message].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  )
  return said.join(': ') || undefined
}

/** A model as Claude Code takes it: an alias or a full name, never a provider's prefix. */
export function modelName(model: WorkerModel): string {
  return model.id.includes('/') ? (model.id.split('/').at(-1) ?? model.id) : model.id
}

/** A thinking level as Claude Code's `--effort`: it has no "off", so the least it has. */
export function effortOf(level: ThinkingLevel): string {
  return EFFORTS.includes(level) ? level : 'low'
}

/** Tade's own tools by their own names; everything else as Claude Code calls it. */
export function toolName(name: string): string {
  return name.startsWith(OURS) ? name.slice(OURS.length) : name
}

/** The files a call of Claude Code's own tools writes: its editing tools, by their own field. */
export function writesOf(tool: string, input: unknown): string[] {
  if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return []
  const fields = (input ?? {}) as Record<string, unknown>
  const path = fields.file_path ?? fields.notebook_path
  return typeof path === 'string' && path.length > 0 ? [path] : []
}

/** One line, exact enough to read back before approving. */
export function describeToolCall(tool: string, input: unknown): string {
  const fields = (input ?? {}) as Record<string, unknown>
  const first = (...keys: string[]) => {
    for (const key of keys) {
      const value = fields[key]
      if (typeof value === 'string' && value.length > 0) return value
    }
    return ''
  }
  switch (tool) {
    case 'Bash':
      return `Bash: ${first('command')}`
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Read':
      return `${tool} ${first('file_path', 'notebook_path')}`
    default:
      return `${tool} ${JSON.stringify(fields).slice(0, 200)}`
  }
}

/** A turn's end that is only a task notification read, its model asked nothing (2.1.326 to 2.1.335). */
function toldOnly(event: Record<string, unknown>): boolean {
  const origin = event.origin as { kind?: unknown } | null | undefined
  return origin?.kind === 'task-notification' && event.num_turns === 0
}

/** A name from what was asked: its first line, politeness taken off, eight words at most. */
export function firstWords(text: string, words = 8): string {
  const line = text.split('\n').find((one) => one.trim()) ?? ''
  const plain = line
    .replace(/^(please\s+|can you\s+|could you\s+|would you\s+|let's\s+|help me\s+)+/i, '')
    .trim()
  return plain.split(/\s+/).filter(Boolean).slice(0, words).join(' ')
}
