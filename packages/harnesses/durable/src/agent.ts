import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type Conversation,
  ConversationBusy,
  createRegistry,
  defineExtension,
  Harness,
  LiveDoc,
  type Report,
  type TaskId,
  type WatchCall,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { createEditTool, createReadTool, createWriteTool } from '@earendil-works/pi-durable/tools'
import {
  PROJECT_ENV_FILE,
  type ProjectEnv,
  projectEnvTold,
  runProgram,
  senderOfTask,
  withMainPush,
} from '@tade/core'
import {
  type SessionUsage,
  WORKER_ENV,
  type WorkerCommand,
  withoutSkill,
} from '@tade/harnesses-core'
import { ownProcessor, pictureProcessor } from '@tade/harnesses-core/fit'
import { claudeAccount, codexAccount, signInOf } from './account.ts'
import { AccountGate, gated, homeOfStore, stayedSays } from './account-gate.ts'
import { AccountList } from './account-list.ts'
import { answerWaiting, askTool } from './ask.ts'
import { BoxEnvServer } from './box-env.ts'
import {
  type Boxed,
  boxedFallback,
  boxedModel,
  boxedOf,
  boxedPromptParts,
  boxedTools,
  lentModels,
} from './boxed.ts'
import { keptBash } from './calls.ts'
import { reread } from './catalog.ts'
import { claudeProvider } from './claude-models.ts'
import { CommitsMade } from './commits-made.ts'
import { compactionFor } from './compaction.ts'
import { endpointModels } from './endpoint-models.ts'
import { blockFor, type FolderBlock } from './folder-block.ts'
import { Decision, gateExtension } from './gate.ts'
import { healingExtension, statusFaults, toolNames } from './heal.ts'
import type { HostToLane } from './host-wire.ts'
import { openingId } from './host-wire.ts'
import { Inbox, requestOf } from './inbox.ts'
import type { DurableLaunch } from './launch.ts'
import { Link } from './link.ts'
import {
  CLAUDE_CODE,
  type Fallback,
  fallbackFor,
  fallbackWords,
  type ModelRef,
  refName,
  refusalMove,
  wanted,
} from './models.ts'
import { pauseExtension } from './pause.ts'
import { PlainRequests, plainModels } from './plain.ts'
import { folderTold, promptExtension, promptParts, withFolder } from './prompt.ts'
import { openLaunchRoot } from './resume.ts'
import { lastRetune, retuneRoot } from './retune-root.ts'
import type { Drawn, Said } from './said.ts'
import { sessionOf, sessionUsageOf, Watcher } from './signals.ts'
import { replayInStore } from './store-history.ts'
import {
  type Answer,
  CALL_MS,
  DONE_MS,
  listed,
  type TadeDoor,
  tadeExtension,
  tadeSpecs,
} from './tools.ts'

// One durable agent, as the agent host (`host.ts`) holds it: what stage 1's lane was, without the
// terminal. Its Harness on the task's own store; its run's supervision socket to Tade, dialled by
// the agent itself and dialled again whenever Tade comes back; its store, which Tade's readers read;
// Tade's gate and Tade's tools. What a lane would have drawn is sent to whichever lanes view it
// (`view`), as messages the lane draws (`draw.ts`).
//
// Everything that was the lane process's own is this agent's own here, because one host holds
// many: the environment its commands run under and the Claude Code account it borrows (the lane's,
// told in `open`), its providers, its folder. Nothing reads `process.env` or `process.cwd()` for
// an agent.

const context = BACKGROUND_CONTEXT
/** How long a sign-in is looked for before the agent keeps the model it has. */
const LOGIN_CHECK_MS = 15_000
/** How many of its newest entries a lane opened again is shown, out of its store. */
const REPLAYED = 400

/** What a Claude Code tells the programs it runs about itself: never handed on (`lane.ts`). */
const CLAUDE_SESSION_ENV = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'AI_AGENT',
]

/** The environment a lane hands its agent, with a Claude Code session's own words taken out. */
export function agentEnv(env: Readonly<Record<string, string>>): Record<string, string> {
  const out = { ...env }
  for (const name of CLAUDE_SESSION_ENV) delete out[name]
  return out
}

/** What an agent is shown through, while some lane views it. */
export interface AgentView {
  send(message: HostToLane): void
}

export interface AgentOptions {
  /** What Tade wrote for it (`launch.ts`). */
  launch: DurableLaunch
  /** The folder it works in. */
  cwd: string
  /** The lane's environment: Tade's run keys, the account's folder, and the window's own. */
  env: Record<string, string>
  /** Where the commands it runs are held (`calls.ts`). */
  calls: string
  /** Whether the host is going away, leaving its agents' commands running (`calls.ts`). */
  lettingGo: () => boolean
  log: (text: string) => void
  /** Gone: Tade stopped it (0), or it could not start (1). */
  onEnded: (code: number, why: string | null) => void
}

export class Agent {
  view: AgentView | null = null
  private readonly opts: AgentOptions
  private env: Record<string, string>
  private readonly launch: DurableLaunch
  private readonly run: string
  private readonly gated: boolean
  private harness: Harness | null = null
  private root: Conversation | null = null
  private modelName: string | null = null
  private routeEpoch = 0
  private retuning = false
  private routeChanges = 0
  private retuneStopped = false
  private retuneOperation = ''
  private thinkingName: string | null = null
  private fellBack: string | null = null
  private account: string | null = null
  private plan: readonly { minutes: number; used: number }[] | null = null
  private session: { input: number; output: number } | null = null
  private sessionUsage: SessionUsage | null = null
  private settled = false
  private readonly watcher: Watcher
  private readonly link: Link | null
  /** Calls put to Tade's gate, by request id: the tool task parked on each. */
  private readonly parked = new Map<string, TaskId>()
  /** Tool calls waiting on the window's answer, by call id. */
  private readonly answering = new Map<string, (answer: Answer) => void>()
  /** Calls made while the window could not be reached, waiting for the link to come back. */
  private readonly reconnecting = new Set<(back: boolean) => void>()
  private models: Models
  /** Where its account is a custom endpoint, the one thing it reaches. */
  private readonly endpoint: ReturnType<typeof endpointModels>
  private everything: Promise<Models> | null = null
  private calls = 0
  private starting: Promise<void> | null = null
  private ending: Promise<void> | null = null
  private stopStatus: (() => void) | null = null
  /** Tade's words, and a person's, held until the conversation is open and told back as they land. */
  private readonly inbox: Inbox
  /**
   * Its box, where it is a Tade Server's agent (`boxed.ts`): every tool it runs runs there, and its
   * model is reached through the box's way out. Null for an agent on this machine.
   */
  private readonly boxed: Boxed | null
  private boxEnv: BoxEnvServer | null = null
  /** What has been said of its project's own variables (`ownSaid`). */
  private readonly ownTold = new Set<string>()
  /** What its commands commit, written down as its task's; null where a trailer says it. */
  private commits: CommitsMade | null = null
  /** What Claude Code is told for it: fixed, so the gate reads the folder requests leave from. */
  private readonly claude: Record<string, string>
  /** Asked before every request (`account-gate.ts`). None in a box, whose way out is its server's. */
  private readonly gate: AccountGate | null
  /** What holds it to its project's folders, or sees it reach outside them. None in a box. */
  private readonly folders: { block: FolderBlock; whose: string } | null

  constructor(opts: AgentOptions) {
    this.opts = opts
    this.env = agentEnv(opts.env)
    this.launch = opts.launch
    this.run = this.env[WORKER_ENV.run] ?? ''
    // Decided at launch and never when Tade goes: see `TADE_APPROVALS`.
    this.gated = this.env[WORKER_ENV.approvals] === 'policy'
    this.boxed = boxedOf(this.env)
    this.claude = this.claudeEnv()
    this.gate = this.boxed
      ? null
      : new AccountGate({
          launch: this.launch,
          sender: senderOfTask(this.env[WORKER_ENV.task] ?? '', this.env[WORKER_ENV.company]),
          env: { ...process.env, ...this.claude },
        })
    this.folders = this.gate
      ? blockFor({
          gate: this.gate,
          launch: this.launch,
          cwd: opts.cwd,
          task: this.env[WORKER_ENV.task] ?? '',
          run: this.run,
          calls: opts.calls,
          env: () => this.commandEnv(),
          // Tade's alone, for the person: it may name another project.
          say: (said) => {
            if (!this.link?.connected) return false
            this.up(said)
            return true
          },
        })
      : null
    this.endpoint = this.boxed ? null : endpointModels(this.launch, homeOfStore(this.launch.store))
    this.models = this.boxed ? lentModels(this.boxed) : (this.endpoint?.models ?? this.claudeOnly())
    this.watcher = new Watcher({
      now: Date.now,
      windowOf: (provider, model) => this.models.getModel(provider, model)?.contextWindow ?? null,
    })
    this.inbox = new Inbox(
      {
        received: (id, words) => {
          this.up({ type: 'received', id })
          this.show({ kind: 'sending', text: words })
        },
        delivered: (id, words) => this.up({ type: 'delivered', id, words }),
        lost: (id, words, why) => {
          this.trouble('could not say that to the agent', new Error(why))
          this.show({ kind: 'unsent', text: words })
          this.up({ type: 'unsent', words, why, stands: 'lost', ...(id ? { id } : {}) })
        },
      },
      context,
      // What a stop withdrew that this host never held is known again by its request id (`orphans`).
      (submission) => requestOf(this.harness, submission),
    )
    const socket = this.env[WORKER_ENV.socket]
    this.link = socket
      ? new Link({
          path: socket,
          onCommand: (command) => this.obey(command),
          onConnect: () => {
            // First, before anything else: this agent says when it has Tade's words (`inbox.ts`).
            this.up({ type: 'received', id: null })
            this.folders?.block.flush()
            this.view?.send({ type: 'framed', framed: true })
            for (const waiter of this.reconnecting) waiter(true)
            this.reconnecting.clear()
            if (!this.root) return
            this.sayStarted()
            this.saySession()
            this.up({ type: this.watcher.working ? 'turn_started' : 'idle' })
          },
          onDisconnect: () => {
            this.view?.send({ type: 'framed', framed: false })
            for (const [, answer] of this.answering)
              answer({ ok: false, text: 'Tade closed before it answered', unreachable: true })
            this.answering.clear()
          },
        })
      : null
  }

  /**
   * A lane opened again on it says its environment again: what its commands run under from now,
   * so a window that opened since — new keys, a new PATH — is what a new command sees.
   */
  retold(env: Record<string, string>): void {
    this.env = agentEnv(env)
  }

  /** What its commands run under: the lane's environment, or what a linked project's agents get of it. */
  private commandEnv(): Record<string, string> {
    const given = this.gate?.given(this.env, this.opts.cwd)
    if (given?.own) this.ownSaid(given.own)
    return given?.env ?? this.env
  }

  /** What was wrong with the project's own variables, said once however many commands read them. */
  private ownSaid({ ignored, problems }: ProjectEnv): void {
    const not =
      ignored.length > 0
        ? [`${PROJECT_ENV_FILE} sets ${ignored.join(', ')}, which Tade does not give its agents`]
        : []
    for (const text of [...problems, ...not]) {
      if (this.ownTold.has(text)) continue
      this.ownTold.add(text)
      this.show({ kind: 'note', text })
    }
  }

  /**
   * The same for Pi Durable's own way to run one, which lays it over the
   * host's: where not all of it is given, the rest is taken out.
   */
  private shellEnv(): NodeJS.ProcessEnv {
    const given = this.gate?.given(this.env, this.opts.cwd)
    if (!given) return this.env
    if (given.whole) return given.env
    const without = Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined]))
    return { ...without, ...given.env }
  }

  /** Whether a turn is under way: the host starts again on new code only between turns. */
  get working(): boolean {
    return this.watcher.working
  }

  /** What a lane that starts viewing now is shown: its newest entries, then where it is now. */
  replay(): HostToLane[] {
    let lines: Record<string, unknown>[] = []
    try {
      lines = replayInStore(this.launch.store, REPLAYED) as unknown as Record<string, unknown>[]
    } catch (err) {
      this.opts.log(`could not read its conversation back: ${(err as Error).message}`)
    }
    const out: HostToLane[] = [{ type: 'replay', lines }]
    out.push({ type: 'framed', framed: this.link?.connected === true })
    out.push({ type: 'status', status: this.status() })
    if (this.settled) out.push({ type: 'settled' })
    if (this.watcher.working) out.push({ type: 'said', said: { type: 'turn_started' } })
    // Tade's words the agent has not read yet are not in its record: drawn as they were.
    // One placed and not looked at yet is in the record already, so it is not drawn twice.
    const placed = new Set(lines.flatMap((line) => (line.type === 'sent' ? [line.text] : [])))
    for (const text of this.inbox.waiting())
      if (!placed.has(text)) out.push({ type: 'drawn', kind: 'sending', text })
    return out
  }

  private status(): Record<string, unknown> {
    return {
      model: this.modelName,
      thinking: this.thinkingName,
      fallback: this.fellBack,
      ...(this.account ? { account: this.account } : {}),
      ...(this.plan ? { plan: this.plan } : {}),
      ...(this.session ? { session: this.session } : {}),
    }
  }

  /** Words typed on a lane's own line: Tade is told they were typed there (`capabilities.typed`). */
  typed(text: string, now = false): void {
    this.view?.send({ type: 'drawn', kind: 'typed', text })
    this.link?.send({ type: 'typed_in_lane', run: this.run, at: Date.now(), words: text })
    void this.said(text, now ? 'now' : 'steer')
  }

  /**
   * Words for the agent: the answer to the question it waits on, where one waits (`ask.ts`) —
   * words said to a conversation parked on a question would otherwise wait behind it for ever —
   * else said to its conversation. Tade is told the words landed either way. `aside` is news and
   * no answer: it does wait behind the question, and is read once that is answered.
   */
  private async said(
    words: string,
    how: 'steer' | 'followUp' | 'now',
    id?: string,
    aside = false,
  ): Promise<void> {
    this.routeEpoch++
    if (words.trim()) this.retuneStopped = false
    if (this.harness && this.root && words.trim() && !aside) {
      try {
        if (await answerWaiting(this.harness, this.root.id, words, context)) {
          if (id) {
            this.up({ type: 'received', id })
            this.up({ type: 'delivered', id, words: withoutSkill(words) })
          }
          return
        }
      } catch (err) {
        // Not handed to the question: said as words instead, and why.
        this.trouble('could not hand the question its answer', err as Error)
      }
    }
    if (how === 'now') this.inbox.now(words, id)
    else this.inbox.say(words, how, id)
  }

  /** Told to end its turn once the calls it is in have ended (`pause.ts`). */
  private pausing = false

  /** ctrl+enter on a lane's empty line: what it was sent and has not read yet, read now. */
  hurry(): void {
    if (this.inbox.hurry()) this.routeEpoch++
  }

  /** Escape on a lane. */
  stop(): void {
    this.routeEpoch++
    this.retuneStopped = true
    void this.root
      ?.abort(context)
      .catch((err: Error) => this.trouble('could not stop the turn', err))
  }

  /**
   * An opening instruction from a lane that opens it again: said once, whatever opens it. Never
   * before it has opened: a closing window says the same `open` its lane just did, and words
   * submitted before their model's provider had loaded ended `no_model` and, being said once,
   * were never asked again. One that could not open says so itself (`open`).
   */
  async opening(words: string): Promise<boolean> {
    await Promise.allSettled([this.starting])
    return this.ending ? false : this.sayOpening(words)
  }

  private async sayOpening(words: string): Promise<boolean> {
    if (!this.root || !words.trim()) return false
    this.routeEpoch++
    await this.root.submit({ type: 'input', content: words, requestId: openingId(words) }, context)
    return true
  }

  private up(said: Said): void {
    this.link?.send({ ...said, run: this.run, at: Date.now() })
  }

  private say(said: Said): void {
    this.up(said)
    this.view?.send({ type: 'said', said: said as Record<string, unknown> })
  }

  private show(event: Drawn): void {
    this.view?.send({ type: 'drawn', kind: event.kind, text: event.text })
  }

  private sayStatus(): void {
    this.view?.send({ type: 'status', status: this.status() })
  }

  /** The same whole-session total the footer draws, for the window's agent rows. */
  private saySession(): void {
    if (this.sessionUsage) this.up({ type: 'session_usage', usage: this.sessionUsage })
  }

  private sayStarted(): void {
    this.sayStatus()
    this.up({
      type: 'started',
      sessionId: this.root ? `durable-${this.root.id}` : null,
      model: this.modelName,
      thinking: this.thinkingName,
      ...(this.retuneOperation ? { retuneOperation: this.retuneOperation } : {}),
    })
  }

  private trouble(what: string, err: Error): void {
    this.say({ type: 'problem', text: `${what}: ${err.message}` })
  }

  private door(): TadeDoor {
    return {
      connected: () => this.link?.connected === true,
      reconnected: (ms) => {
        if (!this.link) return Promise.resolve(false)
        return new Promise((resolve) => {
          const back = (yes: boolean) => {
            clearTimeout(timer)
            this.reconnecting.delete(back)
            resolve(yes)
          }
          const timer = setTimeout(() => back(false), ms)
          timer.unref?.()
          this.reconnecting.add(back)
        })
      },
      call: (name, input, cancel) => {
        const callId = `${process.pid}-${++this.calls}-${name}`
        return new Promise((resolve) => {
          const settle = (answer: Answer) => {
            clearTimeout(timer)
            cancel?.removeEventListener('abort', gaveUp)
            this.answering.delete(callId)
            resolve(answer)
          }
          const timer = setTimeout(
            () => settle({ ok: false, text: `${name} did not answer in time` }),
            CALL_MS,
          )
          timer.unref?.()
          // Stopped by the person: the window is told, so what it started for the call stops too.
          const gaveUp = () => {
            this.link?.send({ type: 'extension_cancelled', run: this.run, at: Date.now(), callId })
            settle({ ok: false, text: `${name} was stopped` })
          }
          cancel?.addEventListener('abort', gaveUp, { once: true })
          this.answering.set(callId, settle)
          this.link?.send({
            type: 'extension_call',
            run: this.run,
            at: Date.now(),
            callId,
            tool: name,
            input,
          })
        })
      },
      done: (summary) => {
        const callId = `${process.pid}-${++this.calls}-done`
        return new Promise((resolve) => {
          const settle = (said: string | null) => {
            clearTimeout(timer)
            this.answering.delete(callId)
            resolve(said)
          }
          const timer = setTimeout(() => settle(null), DONE_MS)
          timer.unref?.()
          this.answering.set(callId, (answer) => settle(answer.ok ? answer.text : null))
          this.link?.send({ type: 'done', run: this.run, at: Date.now(), summary, callId })
        })
      },
      owed: () => this.inbox.count(),
    }
  }

  private obey(command: WorkerCommand): void {
    switch (command.type) {
      case 'steer':
        this.pausing = false
        void this.said(command.message, command.now ? 'now' : 'steer', command.id, command.aside)
        return
      case 'queue':
        this.pausing = false
        void this.said(command.message, 'followUp', command.id)
        return
      case 'hurry':
        this.hurry()
        return
      case 'pause':
        this.pausing = this.watcher.working
        return
      case 'abort':
        this.stop()
        return
      case 'shutdown':
        // Tade stopped it: the one thing that ends an agent the host holds.
        void this.end(0, null)
        return
      case 'decision': {
        const taskId = this.parked.get(command.requestId)
        if (!taskId || !this.harness) {
          const why = !taskId ? 'the call is not held by this agent' : 'the harness is not open'
          this.opts.log(`dropped decision for call ${command.requestId}: ${why}`)
          return
        }
        this.parked.delete(command.requestId)
        const value = { allow: command.allow, reason: command.reason }
        void this.harness
          .signal(taskId, Decision, command.requestId, value, context)
          .then(() =>
            this.say({
              type: 'permission_resolved',
              requestId: command.requestId,
              allowed: command.allow,
              reason: command.reason,
            }),
          )
          .catch((err: Error) => this.trouble('could not hand the call its answer', err))
        return
      }
      case 'retune':
        void this.retune(command)
        return
      case 'model': {
        this.routeEpoch++
        const chosen = wanted(
          { provider: command.provider || undefined, id: command.id },
          undefined,
        )
        if (chosen.model) void this.configure(chosen.model, chosen.thinking)
        return
      }
      case 'thinking': {
        this.routeEpoch++
        if (!this.root) return
        this.routeChanges++
        void this.root
          .configure({ thinkingLevel: command.level as never }, context)
          .then(() => {
            this.thinkingName = command.level
            this.sayStarted()
          })
          .catch((err: Error) => this.trouble('could not change how hard it thinks', err))
          .finally(() => this.routeChanges--)
        return
      }
      case 'extension_result':
        this.answering.get(command.callId)?.({ ok: command.ok, text: command.text })
        return
      default:
        // A name: a durable conversation is named by its task.
        return
    }
  }

  /**
   * Move to the route's fallback model after a content-policy refusal — the
   * only failure that moves it. Pi Durable fixes a request's model when the
   * request is prepared, so the move applies from the next request: a refusal
   * ends the turn rather than retrying it, and the refused request is never
   * re-sent on the fallback (`capabilities.refusalFallback: 'idle'` and its
   * `why`). Junior re-sends inside the turn at getsentry/junior@f6836eb
   * `packages/junior/src/core/turn/step.ts` (`requestWithFallback`); its
   * runtime holds the request, and pi-durable's does not, so Tade's applies
   * from the next turn and says so.
   *
   * The move is said as a `refusal_fallback` signal naming both models, which
   * Tade writes down as a warning, and as a `started` with the new model, so
   * the turns after it are filed under the fallback's own provider and model.
   * A refusal on the fallback itself moves nothing: no loop between two models.
   */
  private async refused(): Promise<void> {
    this.routeEpoch++
    let fallback: ModelRef | null
    try {
      // A boxed agent's fallback is on its route's one provider, as its starting model is.
      fallback = boxedFallback(this.launch.fallback, this.boxed?.route ?? null, this.models)
    } catch (err) {
      const named = this.launch.fallback ? refName(this.launch.fallback) : ''
      this.trouble(`could not move to the fallback model ${named}`, err as Error)
      return
    }
    const move = refusalMove(this.modelName, fallback)
    if (!move || !this.root) return
    const to = refName(move.to)
    try {
      await this.mayMove(move.to)
      await this.reach(move.to)
      await this.root.configure({ model: move.to }, context)
    } catch (err) {
      this.trouble(`could not move to the fallback model ${to}`, err as Error)
      return
    }
    this.modelName = to
    this.sayStarted()
    this.up({ type: 'refusal_fallback', from: move.from, to })
    this.show({ kind: 'note', text: `refused on content policy; on ${to} from the next turn` })
    void this.sayAccount(move.to.provider)
  }

  /** This command never starts a turn. The note is part of the same durable
   * configuration as the model, so the next actual request reads it. */
  private async retune(command: Extract<WorkerCommand, { type: 'retune' }>): Promise<void> {
    const root = this.root
    const sessionId = root ? `durable-${root.id}` : ''
    const answer = (problem?: string) =>
      this.up({
        type: 'retuned',
        operation: command.operation,
        sessionId,
        model: this.modelName ?? '',
        thinking: this.thinkingName,
        ...(problem ? { problem } : {}),
      })
    const epoch = this.routeEpoch
    const ready = () =>
      epoch === this.routeEpoch &&
      !this.retuneStopped &&
      this.routeChanges === 0 &&
      !this.ending &&
      !this.watcher.working &&
      this.parked.size === 0 &&
      this.answering.size === 0 &&
      !this.inbox.waiting().length &&
      sessionId === command.sessionId &&
      this.modelName === command.from &&
      this.thinkingName === command.fromThinking
    if (!root || this.boxed || this.retuning || !ready()) {
      answer('the conversation is not at the same idle boundary')
      return
    }
    this.retuning = true
    const model = { provider: command.provider, modelId: command.id }
    let submitted = false
    try {
      const why = await this.gate?.refused(model.provider, model.modelId)
      if (why) {
        answer(why)
        return
      }
      await this.reach(model)
      const auth = await this.models.checkAuth(model.provider, {
        signal: AbortSignal.timeout(LOGIN_CHECK_MS),
      })
      if (!auth) {
        answer('the destination provider is not signed in')
        return
      }
      if ((await this.inbox.count()) || !ready()) {
        answer('the conversation moved before the size change')
        return
      }
      submitted = true
      if (!(await retuneRoot(root, command, ready, context))) {
        answer('the conversation moved before the size change')
        return
      }
      const actual = await root.agent(context)
      if (!actual.model || refName(actual.model) !== refName(model))
        throw new Error('model acknowledgement did not match')
      this.modelName = refName(actual.model)
      this.thinkingName = actual.thinkingLevel ?? null
      this.retuneOperation = command.operation
      this.fellBack = null
      this.sayStarted()
      this.show({ kind: 'note', text: command.note })
      answer()
      void this.sayAccount(model.provider)
    } catch (err) {
      // Only a refusal before configure was submitted proves nothing changed.
      if (!submitted) answer('the destination provider or model could not be verified')
      else this.trouble('could not confirm the size change', err as Error)
    } finally {
      this.retuning = false
    }
  }

  private async configure(model: ModelRef, thinking: string | null): Promise<void> {
    this.routeChanges++
    try {
      await this.mayMove(model)
      await this.reach(model)
      await this.root?.configure(
        { model, ...(thinking ? { thinkingLevel: thinking as never } : {}) },
        context,
      )
      this.modelName = refName(model)
      if (thinking) this.thinkingName = thinking
      this.fellBack = null
      this.sayStarted()
      void this.sayAccount(model.provider)
      this.show({ kind: 'note', text: `now on ${this.modelName}` })
    } catch (err) {
      this.trouble(`could not move to ${refName(model)}`, err as Error)
    } finally {
      this.routeChanges--
    }
  }

  /**
   * The last plan reading it heard, left where the adapter looks for it first: one file an
   * account, the newest any of its agents heard. The store keeps every reading on the answer that
   * carried it, which is what is read where this file is not there (`limitsInStore`).
   */
  private keepLimits(limits: unknown): void {
    try {
      mkdirSync(dirname(this.launch.limits), { recursive: true, mode: 0o700 })
      writeFileSync(this.launch.limits, `${JSON.stringify(limits)}\n`, { mode: 0o600 })
    } catch (err) {
      // Said, since a plan nobody can read is the bar showing nothing; the next answer tries again.
      this.opts.log(`could not keep the plan reading: ${(err as Error).message}`)
    }
  }

  private heard(call: WatchCall<unknown>): void {
    if (call.kind !== 'value') return
    const view = call.value as { docs: Readonly<Record<string, unknown>> }
    const step = this.watcher.step(call.value as never)
    for (const text of step.sent) this.show({ kind: 'you', text })
    // Keep the plan before `usage` is said: the adapter reads it on that signal.
    if (step.limits) {
      this.keepLimits(step.limits)
      this.plan = step.limits.windows
    }
    for (const said of step.said) this.say(said)
    // A turn that ended by itself leaves nothing to pause: the next one is somebody's.
    if (!this.watcher.working) this.pausing = false
    // A content-policy refusal answers the route's fallback model, from the
    // next turn; anything else said above and nothing moves.
    if (step.refusal) void this.refused()
    // Whether what Tade said is in the conversation now: told as it lands.
    void this.inbox.look()
    // The whole session's tokens, as the store keeps them.
    const session = sessionOf(view.docs)
    if (session) this.session = session
    const usage = sessionUsageOf(view.docs)
    if (usage) {
      this.sessionUsage = usage
      this.saySession()
    }
    if (step.limits || session) this.sayStatus()
    this.view?.send({ type: 'doing', doing: (step.doing as Record<string, unknown>) ?? null })
  }

  /** Which account and plan the status line says, asked of the sign-in that model runs on. */
  private async sayAccount(provider: string): Promise<void> {
    const which = signInOf(provider)
    try {
      this.account =
        which === 'claude' ? await this.claudeSaid() : which === 'codex' ? this.codexSaid() : null
    } catch (err) {
      this.account = 'could not tell which account'
      this.show({
        kind: 'note',
        text: `could not tell which account it runs on: ${(err as Error).message}`,
      })
    }
    this.settled = true
    this.sayStatus()
    this.view?.send({ type: 'settled' })
  }

  /** Claude Code's own answer, under this agent's `CLAUDE_CONFIG_DIR`: never the host's sign-in. */
  private async claudeSaid(): Promise<string> {
    const dir = this.env.CLAUDE_CONFIG_DIR
    const ran = await runProgram(
      this.env.PI_CLAUDE_CODE_COMMAND || 'claude',
      ['auth', 'status', '--json'],
      { timeoutMs: LOGIN_CHECK_MS, env: this.env, cwd: this.opts.cwd },
    )
    // Signed out, it says so and exits 1: the answer is on standard output either way.
    return claudeAccount(ran.stdout, this.launch.folder?.name ?? (dir ? basename(dir) : null))
  }

  /** pi's ChatGPT sign-in, out of `auth.json`: its plan and address, and nothing else of it. */
  private codexSaid(): string {
    const path = this.launch.auth ?? join(homedir(), '.pi', 'agent', 'auth.json')
    if (!existsSync(path)) return 'ChatGPT · not signed in'
    return codexAccount(readFileSync(path, 'utf8'))
  }

  private reported(report: Report): void {
    // What Pi Durable could not do is said, never swallowed.
    const error = report.error instanceof Error ? report.error.message : String(report.error ?? '')
    this.say({ type: 'problem', text: `${report.kind}${error ? `: ${error}` : ''}` })
  }

  /**
   * What Claude Code is told about this agent and nothing else: its account's folder and its
   * own folder — the host holds agents on several accounts, in several folders.
   */
  private claudeEnv(): Record<string, string> {
    return {
      ...(this.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: this.env.CLAUDE_CONFIG_DIR } : {}),
      ...(this.env.PI_CLAUDE_CODE_COMMAND
        ? { PI_CLAUDE_CODE_COMMAND: this.env.PI_CLAUDE_CODE_COMMAND }
        : {}),
      PI_CLAUDE_CODE_CWD: this.opts.cwd,
    }
  }

  /** Claude through this agent's Claude Code sign-in, and nothing else. */
  private claudeOnly(): Models {
    const only = createModels()
    only.setProvider(
      claudeProvider(this.claude, new AccountList(this.launch.models, null)) as never,
    )
    return only
  }

  /** Every provider pi knows, signed in pi's own way (`auth.json`), Claude Code's beside them. */
  private allModels(): Promise<Models> {
    if (this.endpoint) return Promise.resolve(this.endpoint.models)
    this.everything ??= (async () => {
      const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
      const runtime = await ModelRuntime.create({
        ...(this.launch.auth ? { authPath: this.launch.auth } : {}),
        allowModelNetwork: false,
      })
      runtime.registerNativeProvider(
        claudeProvider(this.claude, new AccountList(this.launch.models, null)) as never,
      )
      return runtime
    })()
    return this.everything
  }

  /** Throws why a model's provider may not carry this conversation, before it is moved there. */
  private async mayMove(model: ModelRef): Promise<void> {
    const why = await this.gate?.refused(model.provider, model.modelId)
    if (why) throw new Error(why)
  }

  /** Have the providers a model needs before the Harness asks for it. A boxed agent has its one. */
  private async reach(model: ModelRef): Promise<void> {
    if (this.endpoint) return this.endpoint.reach(model)
    if (this.boxed || model.provider === CLAUDE_CODE) return
    this.models = await this.allModels()
    // A model pi's catalog gained since this host read it (`catalog.ts`), read off disk again.
    await reread(this.models, model)
  }

  /**
   * Close its Harness, ending nothing on this machine: the next host opens it again from its store.
   * A boxed agent's commands are the box's server's, and stop with it.
   */
  async close(): Promise<void> {
    this.link?.close()
    this.stopStatus?.()
    await this.harness
      ?.close(context)
      .catch((err: Error) => this.opts.log(`its store did not close cleanly: ${err.message}`))
    await this.folders?.block
      .close()
      .catch((err: Error) => this.opts.log(`its files' process did not close: ${err.message}`))
    await this.commits
      ?.close(this.opts.lettingGo())
      .catch((err: Error) => this.opts.log(`its commits were not read to the end: ${err.message}`))
    await this.boxEnv
      ?.close()
      .catch((err: Error) => this.opts.log(`its box's environment did not close: ${err.message}`))
  }

  get store(): string {
    return this.launch.store
  }

  /** While ending, the same wait for whoever needs the store next. */
  get finishing(): Promise<void> | null {
    return this.ending
  }

  /** End it: Tade stopped it, or it could not start. */
  end(code: number, why: string | null): Promise<void> {
    this.ending ??= this.ended(code, why)
    return this.ending
  }

  private async ended(code: number, why: string | null): Promise<void> {
    // If it is still opening the store, wait to close that store too. `open` reports failures.
    if (this.starting) await Promise.allSettled([this.starting])
    // Its running commands are stopped with its turn, as a lane's were with its process.
    await this.root
      ?.abort(context)
      .catch((err: Error) => this.opts.log(`its turn did not stop cleanly: ${err.message}`))
    await this.close()
    // Its warm `claude`, if it kept one, expires by itself; the host closes them all as it ends.
    this.opts.onEnded(code, why)
  }

  async open(opening: string): Promise<void> {
    this.starting = this.opened(opening)
    try {
      await this.starting
    } catch (err) {
      const why = `the durable harness could not start: ${(err as Error).message}`
      if (this.ending) {
        this.opts.log(why)
        return
      }
      this.settled = true
      this.view?.send({ type: 'settled' })
      this.show({ kind: 'problem', text: why })
      this.up({ type: 'failed', error: why })
      await this.end(1, why)
    }
  }

  private async opened(opening: string): Promise<void> {
    // A boxed agent works where its box says, which may be a folder only the box has.
    const cwd = this.boxed?.cwd ?? this.opts.cwd
    const registry = createRegistry()
    const images = await pictureProcessor()
    const box = this.boxed ? new BoxEnvServer(this.boxed.line) : null
    const block = this.folders?.block
    this.boxEnv = box
    if (box) {
      // In a box: Pi Durable's own tools through the box's environment, `bash` included, and
      // nothing read on this machine for it (`boxed.ts`).
      registry.install(boxedTools(images))
      registry.install(
        promptExtension(await boxedPromptParts(box.env(cwd), cwd, this.launch.skills, context)),
      )
    } else {
      const record = this.launch.recordCommits
      this.commits = record
        ? new CommitsMade({
            ...record,
            cwd,
            dir: this.opts.calls,
            onTrailer: (commits) => this.up({ type: 'trailer_seen', commits: [...commits] }),
            onTrouble: (err) =>
              this.trouble('whose its commits are could not be written down', err),
          })
        : null
      // Pi Durable's coding tools, `bash` held by a keeper so its commands outlive the host.
      registry.install(
        defineExtension({
          name: 'coding-tools',
          tools: [
            createReadTool({ images }),
            createWriteTool(),
            createEditTool(),
            keptBash({
              dir: this.opts.calls,
              envOf: () => this.commandEnv(),
              lettingGo: this.opts.lettingGo,
              commits: this.commits,
              ...(block && this.folders
                ? { whose: this.folders.whose, held: (shell, args) => block.command(shell, args) }
                : {}),
            }),
          ],
        }),
      )
      registry.install(
        healingExtension({
          cwd,
          processor: ownProcessor,
          tools: () => toolNames(registry),
          files: async () => (await block?.env(cwd)) ?? null,
        }),
      )
      const told = this.launch.folder
        ? folderTold(this.launch.folder.dir, (said) => this.show({ kind: 'note', text: said }), cwd)
        : null
      // Read as it would read them where it is blocked: its guide may be a link to somewhere else.
      const files = block?.blocks() ? await block.env(cwd) : null
      const parts = files
        ? await boxedPromptParts(files, cwd, this.launch.skills, context)
        : promptParts(cwd, this.launch.skills, told)
      // By name alone, as they are at its start: a command reads the file again.
      const own = this.gate?.given({}, cwd).own
      if (own) this.ownSaid(own)
      const variables = own && projectEnvTold(own)
      registry.install(
        promptExtension({
          ...(files ? withFolder(parts, told) : parts),
          ...(variables ? { variables } : {}),
        }),
      )
    }
    this.stopStatus = statusFaults((said) => this.say(said))
    const specs = tadeSpecs(listed(this.env[WORKER_ENV.tools]), this.env[WORKER_ENV.task] ?? '')
    registry.install(tadeExtension(specs, this.door(), askTool))
    const asked = this.launch.plain
      ? plainModels(new PlainRequests(specs, { skills: this.launch.skills, cwd }))
      : (models: Models) => models
    registry.install(
      pauseExtension((conversation) => {
        // Its own turn, never a helper's: that one's end is a call this is in.
        if (!this.pausing || conversation !== this.root?.id) return false
        this.pausing = false
        return true
      }),
    )
    registry.install(
      gateExtension({
        gated: this.gated,
        reachable: () => this.link?.connected === true,
        ask: (asked) => {
          this.parked.set(asked.requestId, asked.taskId)
          this.say({
            type: 'permission_request',
            requestId: asked.requestId,
            tool: asked.tool,
            input: asked.input,
            summary: asked.summary,
          })
        },
      }),
    )
    mkdirSync(dirname(this.launch.store), { recursive: true, mode: 0o700 })
    const storage = await openNodeSqliteStorage(this.launch.store)
    const harness = await Harness.open(
      storage,
      {
        // The gate is the outer one: what it refuses is not reworded, and never sent.
        models: () => gated(asked(this.models), this.gate),
        registry,
        // Its own environment, never the host's: its box's, or the lane's, which its commands ran
        // under before.
        env: async ({ cwd: at }) =>
          box
            ? box.env(at ?? cwd)
            : ((await block?.env(at ?? cwd)) ??
              new NodeExecutionEnv({ cwd: at ?? cwd, shellEnv: withMainPush(this.shellEnv()) })),
        settings: () =>
          compactionFor(
            this.launch.compactAt,
            this.modelName,
            (provider, id) => this.models.getModel(provider, id)?.contextWindow,
          ),
        onReport: (report) => this.reported(report),
      },
      context,
    )
    this.harness = harness
    // A storage failure ends the Harness: the agent ends with it, and a lane opened again on it
    // opens it again — commits are atomic, so the store is whole.
    void harness.closed.then((end) => {
      if (end.kind === 'failed' && !this.ending) void this.end(1, 'its store failed')
    })
    const root = await openLaunchRoot(
      harness,
      this.launch,
      cwd,
      context,
      undefined,
      this.gate?.sender,
    )
    this.gate?.watch(harness, root, context)
    this.root = root
    if (!this.boxed) this.retuneOperation = await lastRetune(root, context)
    const agent = await root.agent(context)
    let model = agent.model ?? null
    if (model && this.boxed) {
      // A boxed agent has one provider, its route's: the model it asked for there, or it is said.
      const there = boxedModel(model, this.boxed.route, this.models)
      if (!there) {
        throw new Error(
          `${refName(model)} is not reached on the ${this.boxed.route} route this box was lent`,
        )
      }
      if (there.provider !== model.provider || there.modelId !== model.modelId) {
        await root.configure({ model: there }, context)
        model = there
      }
    }
    if (model) await this.reach(model)
    // Only a sign-in that is known to be missing moves an agent.
    const provider = model?.provider ?? ''
    const missing = model
      ? await this.models
          .checkAuth(provider, { signal: AbortSignal.timeout(LOGIN_CHECK_MS) })
          .then((found) => found === undefined)
          .catch((err: Error) => {
            if (this.launch.strictRoute)
              throw new Error(`could not verify the credential for ${provider}`)
            // A check that could not answer keeps the model, as Ultimate does: said, not acted on.
            this.opts.log(`could not check the sign-in for ${provider}: ${err.message}`)
            return false
          })
      : false
    if (model && missing && this.launch.strictRoute)
      throw new Error(`${provider} has no credential for the selected route`)
    if (model && missing && this.gate?.inUse()) {
      const said = stayedSays(refName(model))
      this.show({ kind: 'problem', text: said })
      this.up({ type: 'problem', text: said })
    } else if (model && missing) {
      this.models = await this.allModels()
      const available = (await this.models.getAvailable()).map((one) => ({
        provider: one.provider,
        modelId: one.id,
      }))
      const fell: Fallback | null = fallbackFor(model, { models: available })
      if (fell) {
        if (fell.to) this.fellBack = `fell back from ${refName(fell.from)}`
        this.show({ kind: 'problem', text: fallbackWords(fell) })
        this.up({ type: 'problem', text: fallbackWords(fell) })
        if (fell.to) {
          await root.configure({ model: fell.to }, context)
          model = fell.to
        }
      }
    }
    this.modelName = model ? refName(model) : null
    this.thinkingName = agent.thinkingLevel ?? null
    if (model) void this.sayAccount(model.provider)
    else {
      this.settled = true
      this.view?.send({ type: 'settled' })
    }
    const watch = await root.watch(context)
    this.heard({ kind: 'value', value: watch.value } as never)
    watch.start(async (call) => this.heard(call as never))
    if (this.ending) return
    // Whatever the host before this one left unfinished goes on.
    harness.resume()
    const busy = await this.sayOpening(opening)
    if (this.ending) return
    // What Tade or a person said while it opened goes now, after its opening, in order.
    this.inbox.open(root)
    this.sayStarted()
    // Never `idle` with its first instruction about to start a turn.
    if (!busy) this.up({ type: this.watcher.working ? 'turn_started' : 'idle' })
    if (!busy) void this.carryOn(harness, root, model)
  }

  /**
   * Carry on the run the host before this one left cut off, whatever its route. A run resumed
   * where its provider had not loaded yet ends `no_model`, and one cut off past its retries ends
   * `interrupted`: neither is anything the work or a person said, and on 22 December four agents on
   * OpenRouter sat idle after a host handover until somebody typed "Continue" — Claude Code's
   * provider is there from the first instant, so the Claude ones never met it. Once, at the first
   * idle after opening, with the model reached again; a run that ended any other way — stopped by
   * a person, refused by its provider, a crash loop — is left as it ended.
   */
  private async carryOn(harness: Harness, root: Conversation, model: ModelRef | null) {
    try {
      await root.waitForIdle(context)
      if (this.ending) return
      const failure = (await harness.snapshot(LiveDoc, root.id, context))?.runFailure
      if (!model || !failure || !CARRIED_ON.has(failure.reason)) return
      await this.reach(model)
      if (!this.models.getModel(model.provider, model.modelId)) {
        this.show({
          kind: 'problem',
          text: `its run was cut off and ${refName(model)} is not available here, so it waits`,
        })
        return
      }
      if (this.ending) return
      this.show({ kind: 'note', text: 'carrying on where its run was cut off' })
      await root.submit({ type: 'continue' }, context)
    } catch (err) {
      // Busy again — somebody said something first — is carrying on already.
      if (err instanceof ConversationBusy || this.ending) return
      this.trouble('could not carry on where its run was cut off', err as Error)
    }
  }
}

/** How a cut-off run may have ended that says nothing about its work: what `carryOn` goes on from. */
const CARRIED_ON: ReadonlySet<string> = new Set(['no_model', 'interrupted'])
