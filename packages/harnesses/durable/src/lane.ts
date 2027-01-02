import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type Conversation,
  createRegistry,
  Harness,
  type Report,
  type TaskId,
  type WatchCall,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { createCodingTools } from '@earendil-works/pi-durable/tools'
import { runProgram, senderOfTask } from '@tade/core'
import { type SessionUsage, WORKER_ENV, type WorkerCommand } from '@tade/harnesses-core'
import { ownProcessor, pictureProcessor } from '@tade/harnesses-core/fit'
import { closeClaudeProcesses } from '../vendor/pi-claude-code/claude-cli.ts'
import { claudeAccount, codexAccount, signInOf } from './account.ts'
import { AccountGate, gated, homeOfStore, stayedSays } from './account-gate.ts'
import { AccountList } from './account-list.ts'
import { boxedPromptParts } from './boxed.ts'
import { reread } from './catalog.ts'
import { claudeProvider } from './claude-models.ts'
import { compactionFor } from './compaction.ts'
import {
  BANNER_SAYS,
  bannerSettled,
  doing,
  drawn,
  emptyScreen,
  replayed,
  signalled,
  withBanner,
  withStatus,
} from './draw.ts'
import { endpointModels } from './endpoint-models.ts'
import { blockFor } from './folder-block.ts'
import { Decision, gateExtension } from './gate.ts'
import { healingExtension, statusFaults, toolNames } from './heal.ts'
import { Inbox, requestOf } from './inbox.ts'
import { picturesFolder } from './lane-pictures.ts'
import { readLaunch } from './launch.ts'
import { Link } from './link.ts'
import {
  CLAUDE_CODE,
  type Fallback,
  fallbackFor,
  fallbackWords,
  type ModelRef,
  refName,
  wanted,
} from './models.ts'
import { pauseExtension } from './pause.ts'
import { folderTold, promptExtension, promptParts, withFolder } from './prompt.ts'
import { openLaunchRoot } from './resume.ts'
import type { Drawn, Said } from './said.ts'
import { sessionOf, sessionUsageOf, Watcher } from './signals.ts'
import { replayInStore } from './store-history.ts'
import { LaneTerminal } from './terminal.ts'
import {
  type Answer,
  CALL_MS,
  DONE_MS,
  listed,
  namedTools,
  type TadeDoor,
  tadeExtension,
  tadeSpecs,
} from './tools.ts'

// What runs in a durable agent's lane: Tade's own program, holding a Pi Durable Harness on the
// task's own store, standing where an agent's terminal would be.
//
//   node lane.ts <launch.json> [opening instruction]
//
// It reports over the run's
// supervision socket when Tade is there and carries on when it is not, draws the conversation
// here with the same drawing (`draw.ts`), and has a line to type on — Enter
// sends, Escape stops the turn, ctrl+c throws away what was typed. The agent is this process, so
// it lives and dies with the lane; what it was doing is in the store, and a lane started again on
// the same store carries on from the last step Pi Durable committed.

const [launchPath, opening = ''] = process.argv.slice(2)
if (!launchPath) {
  process.stderr.write('usage: lane.ts <launch.json> [opening instruction]\n')
  process.exit(2)
}

const RUN = process.env[WORKER_ENV.run] ?? ''
const SOCKET = process.env[WORKER_ENV.socket]
/** Decided at launch and never when Tade goes: see `TADE_APPROVALS`. */
const GATED = process.env[WORKER_ENV.approvals] === 'policy'
const context = BACKGROUND_CONTEXT
/** How long a sign-in is looked for before the agent keeps the model it has. */
const LOGIN_CHECK_MS = 15_000

// What a Claude Code tells the programs it runs about itself: Tade opened from inside one would
// make every `claude` pi-claude-code starts take itself for that session's child, and every
// command the agent runs think it is inside Claude Code. The same list the Claude adapter drops.
for (const name of [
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
]) {
  delete process.env[name]
}

/** What each tool its lender names is called, for the calls drawn here (`namedTools`). */
const NAMED = namedTools(listed(process.env[WORKER_ENV.tools]))
const term = new LaneTerminal(emptyScreen(process.cwd(), NAMED))

const show = (event: Drawn) => term.set(drawn(term.screen, event, Date.now()))

let launch: ReturnType<typeof readLaunch>
try {
  launch = readLaunch(launchPath)
} catch (err) {
  process.stderr.write(`Tade could not start this agent: ${(err as Error).message}\n`)
  process.exit(1)
}

/** Read out of its store, or nothing where it cannot be: said, never a lane that will not open. */
function fromStore<T>(what: string, read: () => T, none: T): T {
  try {
    return read()
  } catch (err) {
    process.stderr.write(`could not read ${what}: ${(err as Error).message}\n`)
    return none
  }
}

// What was said before, out of its store, so a lane opened again reads as it did, under the banner.
const history = fromStore('its conversation back', () => replayInStore(launch.store, 400), [])
term.remember(history.flatMap((line) => (line.type === 'sent' ? [line.text] : [])))
term.screen = withBanner(replayed(term.screen, history), {
  harness: BANNER_SAYS,
  task: process.env[WORKER_ENV.task] || null,
  where: process.cwd().replace(homedir(), '~'),
})

let harness: Harness | null = null
let root: Conversation | null = null
let modelName: string | null = null
let thinkingName: string | null = null
/** What the status line says of a model it moved off: the one asked for had no sign-in. */
let fellBack: string | null = null
let sessionUsage: SessionUsage | null = null
const watcher = new Watcher({
  now: Date.now,
  windowOf: (provider, model) => models.getModel(provider, model)?.contextWindow ?? null,
})

/** Calls put to Tade's gate, by request id: the tool task parked on each. */
const parked = new Map<string, TaskId>()
/** Tool calls waiting on the window's answer, by call id. */
const answering = new Map<string, (answer: Answer) => void>()
/** Calls made while the window could not be reached, waiting for the link to come back. */
const reconnecting = new Set<(back: boolean) => void>()

const link = SOCKET
  ? new Link({
      path: SOCKET,
      onCommand: (command) => obey(command),
      onConnect: () => {
        term.framed(true)
        // First, before anything else: this lane says when it has Tade's words (`inbox.ts`).
        link?.send({ type: 'received', run: RUN, at: Date.now(), id: null })
        block.flush()
        for (const waiter of reconnecting) waiter(true)
        reconnecting.clear()
        if (!root) return
        sayStarted()
        saySession()
        link?.send({ type: watcher.working ? 'turn_started' : 'idle', run: RUN, at: Date.now() })
      },
      onDisconnect: () => {
        term.framed(false)
        for (const [, answer] of answering)
          answer({ ok: false, text: 'Tade closed before it answered', unreachable: true })
        answering.clear()
      },
    })
  : null

function say(said: Said): void {
  link?.send({ ...said, run: RUN, at: Date.now() })
  term.set(signalled(term.screen, said, Date.now()))
}

/** The same whole-session total the footer draws, for the window's agent rows. */
function saySession(): void {
  if (sessionUsage)
    link?.send({ type: 'session_usage', run: RUN, at: Date.now(), usage: sessionUsage })
}

function sayStarted(): void {
  term.set(
    withStatus(term.screen, {
      model: modelName,
      thinking: thinkingName,
      fallback: fellBack,
    }),
  )
  link?.send({
    type: 'started',
    run: RUN,
    at: Date.now(),
    sessionId: root ? `durable-${root.id}` : null,
    model: modelName,
    thinking: thinkingName,
  })
}

let calls = 0
const door: TadeDoor = {
  connected: () => link?.connected === true,
  reconnected(ms) {
    if (!link) return Promise.resolve(false)
    return new Promise((resolve) => {
      const back = (yes: boolean) => {
        clearTimeout(timer)
        reconnecting.delete(back)
        resolve(yes)
      }
      const timer = setTimeout(() => back(false), ms)
      timer.unref?.()
      reconnecting.add(back)
    })
  },
  call(name, input, cancel) {
    const callId = `${process.pid}-${++calls}-${name}`
    return new Promise((resolve) => {
      const settle = (answer: Answer) => {
        clearTimeout(timer)
        cancel?.removeEventListener('abort', gaveUp)
        answering.delete(callId)
        resolve(answer)
      }
      const timer = setTimeout(
        () => settle({ ok: false, text: `${name} did not answer in time` }),
        CALL_MS,
      )
      timer.unref?.()
      // Stopped by the person: the window is told, so what it started for the call stops too.
      const gaveUp = () => {
        link?.send({ type: 'extension_cancelled', run: RUN, at: Date.now(), callId })
        settle({ ok: false, text: `${name} was stopped` })
      }
      cancel?.addEventListener('abort', gaveUp, { once: true })
      answering.set(callId, settle)
      link?.send({ type: 'extension_call', run: RUN, at: Date.now(), callId, tool: name, input })
    })
  },
  done(summary) {
    const callId = `${process.pid}-${++calls}-done`
    return new Promise((resolve) => {
      const settle = (said: string | null) => {
        clearTimeout(timer)
        answering.delete(callId)
        resolve(said)
      }
      const timer = setTimeout(() => settle(null), DONE_MS)
      timer.unref?.()
      answering.set(callId, (answer) => settle(answer.ok ? answer.text : null))
      link?.send({ type: 'done', run: RUN, at: Date.now(), summary, callId })
    })
  },
  owed: () => inbox.count(),
}

/** Tade's words, held until the conversation is open and told back as they land. */
const inbox = new Inbox(
  {
    received(id, words) {
      link?.send({ type: 'received', run: RUN, at: Date.now(), id })
      show({ kind: 'sending', text: words })
    },
    delivered: (id, words) =>
      link?.send({ type: 'delivered', run: RUN, at: Date.now(), id, words }),
    lost(id, words, why) {
      trouble('could not say that to the agent', new Error(why))
      show({ kind: 'unsent', text: words })
      link?.send({
        type: 'unsent',
        run: RUN,
        at: Date.now(),
        words,
        why,
        stands: 'lost',
        ...(id ? { id } : {}),
      })
    },
    unsure: (why) => trouble('could not tell whether the agent has a message yet', new Error(why)),
  },
  context,
  // What a stop withdrew that this lane never held is known again by its request id (`orphans`).
  (submission) => requestOf(harness, submission),
)

/** Told to end its turn once the calls it is in have ended (`pause.ts`). */
let pausing = false

function obey(command: WorkerCommand): void {
  switch (command.type) {
    case 'steer':
      pausing = false
      if (command.now) inbox.now(command.message, command.id)
      else inbox.say(command.message, 'steer', command.id)
      return
    case 'queue':
      pausing = false
      inbox.say(command.message, 'followUp', command.id)
      return
    case 'hurry':
      inbox.hurry()
      return
    case 'pause':
      pausing = watcher.working
      return
    case 'abort':
      void root?.abort(context).catch((err: Error) => trouble('could not stop the turn', err))
      return
    case 'shutdown':
      void end(0)
      return
    case 'decision': {
      const taskId = parked.get(command.requestId)
      if (!taskId || !harness) return
      parked.delete(command.requestId)
      const value = { allow: command.allow, reason: command.reason }
      void harness
        .signal(taskId, Decision, command.requestId, value, context)
        .then(() =>
          say({
            type: 'permission_resolved',
            requestId: command.requestId,
            allowed: command.allow,
            reason: command.reason,
          }),
        )
        .catch((err: Error) => trouble('could not hand the call its answer', err))
      return
    }
    case 'model': {
      const chosen = wanted({ provider: command.provider || undefined, id: command.id }, undefined)
      if (!chosen.model) return
      void configure(chosen.model, chosen.thinking)
      return
    }
    case 'thinking':
      void root
        ?.configure({ thinkingLevel: command.level as never }, context)
        .then(() => {
          thinkingName = command.level
          sayStarted()
        })
        .catch((err: Error) => trouble('could not change how hard it thinks', err))
      return
    case 'extension_result':
      answering.get(command.callId)?.({ ok: command.ok, text: command.text })
      return
    default:
      // A name: a durable conversation is named by its task.
      return
  }
}

async function configure(model: ModelRef, thinking: string | null): Promise<void> {
  try {
    const why = await gate.refused(model.provider, model.modelId)
    if (why) throw new Error(why)
    await reach(model)
    await root?.configure(
      { model, ...(thinking ? { thinkingLevel: thinking as never } : {}) },
      context,
    )
    modelName = refName(model)
    if (thinking) thinkingName = thinking
    fellBack = null
    sayStarted()
    void sayAccount(model.provider)
    show({ kind: 'note', text: `now on ${modelName}` })
  } catch (err) {
    trouble(`could not move to ${refName(model)}`, err as Error)
  }
}

function trouble(what: string, err: Error): void {
  say({ type: 'problem', text: `${what}: ${err.message}` })
}

/** The last plan reading this lane heard, left where the adapter looks for it. */
function keepLimits(limits: unknown): void {
  try {
    mkdirSync(dirname(launch.limits), { recursive: true, mode: 0o700 })
    writeFileSync(launch.limits, `${JSON.stringify(limits)}\n`, { mode: 0o600 })
  } catch {
    // A reading not kept is a reading the next answer brings again.
  }
}

function heard(call: WatchCall<unknown>): void {
  if (call.kind !== 'value') return
  const view = call.value as { docs: Readonly<Record<string, unknown>> }
  const step = watcher.step(call.value as never)
  for (const text of step.sent) show({ kind: 'you', text })
  term.remember(step.sent)
  for (const said of step.said) say(said)
  // Whether what Tade said is in the conversation now: told as it lands.
  void inbox.look()
  if (step.limits) {
    keepLimits(step.limits)
    term.screen = withStatus(term.screen, { plan: step.limits.windows })
  }
  // The whole session's tokens, as the store keeps them: past this lane's own start too.
  const session = sessionOf(view.docs)
  if (session) term.screen = withStatus(term.screen, { session })
  const usage = sessionUsageOf(view.docs)
  if (usage) {
    sessionUsage = usage
    saySession()
  }
  term.set(doing(term.screen, step.doing))
}

/** Which account and plan the status line says, asked of the sign-in that model runs on. */
async function sayAccount(provider: string): Promise<void> {
  const which = signInOf(provider)
  try {
    const account = which === 'claude' ? await claudeSaid() : which === 'codex' ? codexSaid() : null
    term.set(bannerSettled(withStatus(term.screen, { account })))
  } catch (err) {
    term.set(bannerSettled(withStatus(term.screen, { account: 'could not tell which account' })))
    show({
      kind: 'note',
      text: `could not tell which account it runs on: ${(err as Error).message}`,
    })
  }
}

/** Claude Code's own answer, under this lane's `CLAUDE_CONFIG_DIR`: never the window's sign-in. */
async function claudeSaid(): Promise<string> {
  // Tade keeps an account in `<home>/accounts/<name>`: the folder's name is the account's.
  const dir = process.env.CLAUDE_CONFIG_DIR
  const ran = await runProgram(
    process.env.PI_CLAUDE_CODE_COMMAND || 'claude',
    ['auth', 'status', '--json'],
    { timeoutMs: LOGIN_CHECK_MS },
  )
  // Signed out, it says so and exits 1: the answer is on standard output either way.
  return claudeAccount(ran.stdout, launch.folder?.name ?? (dir ? basename(dir) : null))
}

/** pi's ChatGPT sign-in, out of `auth.json`: its plan and address, and nothing else of it. */
function codexSaid(): string {
  const path = launch.auth ?? join(homedir(), '.pi', 'agent', 'auth.json')
  if (!existsSync(path)) return 'ChatGPT · not signed in'
  return codexAccount(readFileSync(path, 'utf8'))
}

function reported(report: Report): void {
  // What Pi Durable could not do is said, never swallowed: an extension that threw, a task a
  // crash loop ended, storage that failed.
  const error = report.error instanceof Error ? report.error.message : String(report.error ?? '')
  say({ type: 'problem', text: `${report.kind}${error ? `: ${error}` : ''}` })
}

/** Asked before every request (`account-gate.ts`). */
const gate = new AccountGate({
  launch,
  sender: senderOfTask(process.env[WORKER_ENV.task] ?? '', process.env[WORKER_ENV.company]),
  env: process.env,
})

// What its commands inherit, taken out of this process's own: a linked project's agent gets the
// fixed list and what the person allowed (`core/src/given.ts`).
{
  const inherited: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined) inherited[key] = value
  const { env } = gate.given(inherited)
  for (const name of Object.keys(inherited)) if (!(name in env)) delete process.env[name]
  if (env.PATH !== undefined) process.env.PATH = env.PATH
}

/** What holds it to its project's folders (`folder-block.ts`), its commands included: they run in the same process. */
const { block } = blockFor({
  gate,
  launch,
  cwd: process.cwd(),
  task: process.env[WORKER_ENV.task] ?? '',
  run: RUN,
  calls: join(dirname(launch.store), 'calls'),
  env: () => ({ ...process.env }) as Record<string, string>,
  say: (said) => {
    if (!link?.connected) return false
    link.send({ ...said, run: RUN, at: Date.now() })
    return true
  },
})

/** The providers the Harness reaches, read at every request: swapped when an agent leaves Claude Code. */
const endpoint = endpointModels(launch, homeOfStore(launch.store))
let models: Models = endpoint?.models ?? claudeOnly()
let everything: Promise<Models> | null = null

/** Claude through the Claude Code sign-in, and nothing else: all a Claude agent needs. */
function claudeOnly(): Models {
  const only = createModels()
  only.setProvider(claudeProvider(undefined, new AccountList(launch.models, null)) as never)
  return only
}

/**
 * Every provider pi knows, signed in pi's own way (`auth.json`), Claude Code's beside them. Loaded
 * only when an agent needs one: pi-coding-agent is what carries it, and importing it took 50 s
 * on a loaded machine, which a Claude agent should not wait for.
 */
function allModels(): Promise<Models> {
  if (endpoint) return Promise.resolve(endpoint.models)
  if (!everything) {
    everything = (async () => {
      const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
      const runtime = await ModelRuntime.create({
        ...(launch.auth ? { authPath: launch.auth } : {}),
        // The catalogs pi ships are enough to run on: refreshing every provider's over the
        // network held the first word back by a minute and a half on a busy machine.
        allowModelNetwork: false,
      })
      // As whichever account this lane's `CLAUDE_CONFIG_DIR` names: the lane's, never the window's.
      runtime.registerNativeProvider(
        claudeProvider(undefined, new AccountList(launch.models, null)) as never,
      )
      return runtime
    })()
  }
  return everything
}

/** Have the providers a model needs before the Harness asks for it. */
async function reach(model: ModelRef): Promise<void> {
  if (endpoint) return endpoint.reach(model)
  if (model.provider === CLAUDE_CODE) return
  models = await allModels()
  // A model pi's catalog gained since this lane read it (`catalog.ts`), read off disk again.
  await reread(models, model)
}
let ended = false

async function end(code: number): Promise<void> {
  if (ended) return
  ended = true
  link?.close()
  term.close()
  // Closed rather than killed: a step half-done is stored as half-done, and the next lane on
  // this store carries on from it.
  await harness?.close(context).catch(() => {})
  await block.close()
  await closeClaudeProcesses().catch(() => {})
  process.exit(code)
}

for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, () => void end(0))

// The line you type on. Typed here mid-turn, it joins the turn: what a person types is what they
// mean now. It is drawn at once, marked not read yet until the agent has it — drawn only when
// Pi Durable committed it, it landed late and under whatever the agent printed meanwhile. And
// Tade is told it was typed here (`capabilities.typed`): Tade's own words never come through this
// line, only over the socket (`obey`) or as the opening on the command line.
term.listen({
  pictures: picturesFolder(launchPath),
  send(text) {
    show({ kind: 'typed', text })
    link?.send({ type: 'typed_in_lane', run: RUN, at: Date.now(), words: text })
    inbox.say(text, 'steer')
  },
  now(text) {
    show({ kind: 'typed', text })
    link?.send({ type: 'typed_in_lane', run: RUN, at: Date.now(), words: text })
    inbox.now(text)
  },
  hurry() {
    inbox.hurry()
  },
  stop() {
    void root?.abort(context).catch((err: Error) => trouble('could not stop the turn', err))
  },
})

async function open(): Promise<void> {
  const cwd = process.cwd()
  const registry = createRegistry()
  registry.install(createCodingTools({ images: await pictureProcessor() }))
  registry.install(
    healingExtension({
      cwd,
      processor: ownProcessor,
      tools: () => toolNames(registry),
      files: () => block.env(cwd),
    }),
  )
  statusFaults(say)
  const told = launch.folder
    ? folderTold(launch.folder.dir, (text) => show({ kind: 'note', text }), cwd)
    : null
  const files = block.blocks() ? await block.env(cwd) : null
  const parts = files
    ? await boxedPromptParts(files, cwd, launch.skills, context)
    : promptParts(cwd, launch.skills, told)
  registry.install(promptExtension(files ? withFolder(parts, told) : parts))
  registry.install(
    tadeExtension(
      tadeSpecs(listed(process.env[WORKER_ENV.tools]), process.env[WORKER_ENV.task] ?? ''),
      door,
    ),
  )
  registry.install(
    pauseExtension((conversation) => {
      if (!pausing || conversation !== root?.id) return false
      pausing = false
      return true
    }),
  )
  registry.install(
    gateExtension({
      gated: GATED,
      reachable: () => link?.connected === true,
      ask: (asked) => {
        parked.set(asked.requestId, asked.taskId)
        say({
          type: 'permission_request',
          requestId: asked.requestId,
          tool: asked.tool,
          input: asked.input,
          summary: asked.summary,
        })
      },
    }),
  )
  mkdirSync(dirname(launch.store), { recursive: true, mode: 0o700 })
  const storage = await openNodeSqliteStorage(launch.store)
  harness = await Harness.open(
    storage,
    {
      models: () => gated(models, gate),
      registry,
      env: async ({ cwd: at }) =>
        (await block.env(at ?? cwd)) ?? new NodeExecutionEnv({ cwd: at ?? cwd }),
      settings: () =>
        compactionFor(
          launch.compactAt,
          modelName,
          (provider, id) => models.getModel(provider, id)?.contextWindow,
        ),
      onReport: reported,
    },
    context,
  )
  const conversation = await openLaunchRoot(harness, launch, cwd, context, undefined, gate.sender)
  gate.watch(harness, conversation, context)
  root = conversation
  const agent = await root.agent(context)
  let model = agent.model ?? null
  if (model) await reach(model)
  // Only a sign-in that is known to be missing moves an agent: a check that could not answer
  // (Claude Code slow to say, a refresh that timed out) keeps the model, as Ultimate does.
  const missing = model
    ? await models
        .checkAuth(model.provider, { signal: AbortSignal.timeout(LOGIN_CHECK_MS) })
        .then((found) => found === undefined)
        .catch(() => false)
    : false
  if (model && missing && gate.inUse()) {
    const said = stayedSays(refName(model))
    show({ kind: 'problem', text: said })
    link?.send({ type: 'problem', run: RUN, at: Date.now(), text: said })
  } else if (model && missing) {
    models = await allModels()
    const available = (await models.getAvailable()).map((one) => ({
      provider: one.provider,
      modelId: one.id,
    }))
    const fell: Fallback | null = fallbackFor(model, { models: available })
    if (fell) {
      if (fell.to) fellBack = `fell back from ${refName(fell.from)}`
      show({ kind: 'problem', text: fallbackWords(fell) })
      link?.send({ type: 'problem', run: RUN, at: Date.now(), text: fallbackWords(fell) })
      if (fell.to) {
        await root.configure({ model: fell.to }, context)
        model = fell.to
      }
    }
  }
  modelName = model ? refName(model) : null
  thinkingName = agent.thinkingLevel ?? null
  // The banner says what it runs on; with no model there is no account to wait for.
  if (!model) term.set(bannerSettled(term.screen))
  if (model) void sayAccount(model.provider)
  const watch = await root.watch(context)
  heard({ kind: 'value', value: watch.value } as never)
  watch.start(async (call) => heard(call as never))
  // Whatever a lane before this one left unfinished goes on: a tool that was running, a model
  // request it died in, a call parked on Tade's gate.
  harness.resume()
  const busy = opening.trim() !== ''
  if (busy) {
    // Said once, whatever starts this line again: the same request id finds the same input.
    await root.submit({ type: 'input', content: opening, requestId: 'tade-opening' }, context)
  }
  // What Tade or a person said while it opened goes now, after its opening, in order.
  inbox.open(root)
  sayStarted()
  // Never `idle` with its first instruction about to start a turn: that reads as waiting on you.
  // A turn this lane started, the watcher says itself.
  if (!busy) {
    link?.send({ type: watcher.working ? 'turn_started' : 'idle', run: RUN, at: Date.now() })
  }
}

open().catch((err: Error) => {
  const why = `the durable harness could not start: ${err.message}`
  term.screen = bannerSettled(term.screen)
  show({ kind: 'problem', text: why })
  link?.send({ type: 'failed', run: RUN, at: Date.now(), error: why })
  // Kept on screen for whoever looks, and the lane ends so Tade sees it end.
  setTimeout(() => void end(1), 2_000)
})
