import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type Conversation,
  createRegistry,
  defineExtension,
  Harness,
  type Report,
  section,
  type WatchCall,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { createCodingTools } from '@earendil-works/pi-durable/tools'
import { LinkCheck, MUST_CARRY, TADE, withMainPush } from '@tade/core'
import { WORKER_ENV, type WorkerCommand } from '@tade/harnesses-core'
import { ownProcessor, pictureProcessor } from '@tade/harnesses-core/fit'
import { closeClaudeProcesses } from '../vendor/pi-claude-code/claude-cli.ts'
import { AccountGate, gated, homeOfStore } from './account-gate.ts'
import { AccountList } from './account-list.ts'
import { BoxEnvServer } from './box-env.ts'
import { boxedFallback, boxedModel, boxedOf, boxedTools, lentModels } from './boxed.ts'
import { reread } from './catalog.ts'
import { claudeProvider } from './claude-models.ts'
import { endpointModels } from './endpoint-models.ts'
import { healingExtension, statusFaults, toolNames } from './heal.ts'
import { readLaunch } from './launch.ts'
import { CLAUDE_CODE, type ModelRef, refName, refusalMove, wanted } from './models.ts'
import { loadModules, modulesExtension } from './modules.ts'
import { PlainRequests, plainModels } from './plain.ts'
import { projectBash } from './project-bash.ts'
import { folderTold, ownGuideText, skillsIn, skillsText, withSkills } from './prompt.ts'
import { openLaunchRoot } from './resume.ts'
import type { Said } from './said.ts'
import { Watcher } from './signals.ts'
import { listed } from './tools.ts'
import { HeadlessIn, type HeadlessOut, lineOf } from './wire.ts'

// A durable agent run headless, as Tade's own child: the thing you talk to.
//
//   node headless.ts <launch.json>
//
// The lane's agent without the lane: the same Pi Durable Harness on the task's own SQLite store,
// the same fold of its committed view into Tade's signals (`Watcher`), the same store for Tade's
// readers to read — but nothing is drawn, and it talks over its own standard streams (`wire.ts`) rather
// than a supervision socket, because its interface is the window's strip.
//
// **What Pi Durable gives the orchestrator that Tade did by hand elsewhere:**
//
// - **Coming back is opening the store.** A conversation is the store; started again — a new
//   model, a new account, Tade reopened, or this process killed mid-turn — it opens the same file
//   and `resume()` carries on from the last step committed: a model request it died in is asked
//   again, a tool that was running ends `interrupted` and the model is told. Never introduced
//   again, never a session id to remember.
// - **Compaction is Pi Durable's** (`compact` below, and its own at its threshold), and it keeps
//   the session: the same conversation, its older entries still in storage. So this harness keeps
//   no record a start reads whole, declares none (`conversation`), and never goes on fresh.
// - **Retries are Pi Durable's** (`settings.retry`): a request a provider refused for a moment is
//   tried again with its backoff, and only one that keeps failing ends the turn.
//
// Tade's own tools come as the modules every orchestrator loads (`modules.ts`), so the same gate on
// a turn from away (`tools-gate.ts`) holds every tool here, Pi Durable's own included.

const [launchPath] = process.argv.slice(2)
if (!launchPath) {
  process.stderr.write('usage: headless.ts <launch.json>\n')
  process.exit(2)
}

const RUN = process.env[WORKER_ENV.run] ?? ''
const context = BACKGROUND_CONTEXT

// Not a Claude Code session's child: the same list the lane and the Claude adapter drop.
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

/** One line up to the adapter. Standard output is ours: nothing else may write to it. */
function up(message: HeadlessOut): void {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}
// Anything a library prints goes where a person can read it, never into the protocol.
console.log = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(' ')}\n`)
console.info = console.log

function say(said: Said): void {
  up({ type: 'signal', signal: { ...said, run: RUN, at: Date.now() } as never })
}

function trouble(what: string, err: unknown): void {
  say({ type: 'problem', text: `${what}: ${err instanceof Error ? err.message : String(err)}` })
}

let launch: ReturnType<typeof readLaunch>
try {
  launch = readLaunch(launchPath)
} catch (err) {
  process.stderr.write(`Tade could not start the orchestrator: ${(err as Error).message}\n`)
  process.exit(1)
}

let harness: Harness | null = null
let root: Conversation | null = null
let modelName: string | null = null
let thinkingName: string | null = null
const watcher = new Watcher({
  now: Date.now,
  windowOf: (provider, model) => models.getModel(provider, model)?.contextWindow ?? null,
})

/** Its box, where it works in a Tade Server's (`boxed.ts`): its tools there, its model through its way out. */
const boxed = boxedOf(process.env)
const box = boxed ? new BoxEnvServer(boxed.line) : null
// Its own `bash` runs under this process's environment: what it pushes is held to local main.
if (!boxed) Object.assign(process.env, withMainPush(process.env))
/**
 * Asked before every request (`account-gate.ts`): a conversation run this way is an
 * orchestrator's, which may have heard of any project it may hear of.
 */
const gate = boxed
  ? null
  : new AccountGate({
      launch,
      sender: { projects: [] },
      orchestrator: launch.orchestrator ?? TADE,
      env: process.env,
    })
/** Where its account is a custom endpoint, the one thing it reaches. */
const endpoint = boxed ? null : endpointModels(launch, homeOfStore(launch.store))
let models: Models = boxed ? lentModels(boxed) : (endpoint?.models ?? claudeOnly())
let everything: Promise<Models> | null = null

/** Claude through the Claude Code sign-in, and nothing else: all an orchestrator on Claude needs. */
function claudeOnly(): Models {
  const only = createModels()
  only.setProvider(claudeProvider(undefined, new AccountList(launch.models, null)) as never)
  return only
}

/** Every provider pi knows, signed in pi's own way, and those its `models.json` adds (`PI_CODING_AGENT_DIR`). */
function allModels(): Promise<Models> {
  everything ??= (async () => {
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
    const runtime = await ModelRuntime.create({
      ...(launch.auth ? { authPath: launch.auth } : {}),
      allowModelNetwork: false,
    })
    runtime.registerNativeProvider(
      claudeProvider(undefined, new AccountList(launch.models, null)) as never,
    )
    return runtime
  })()
  return everything
}

async function reach(model: ModelRef): Promise<void> {
  if (endpoint) return endpoint.reach(model)
  if (boxed || model.provider === CLAUDE_CODE) return
  models = await allModels()
  // A model pi's catalog gained since this process read it (`catalog.ts`), read off disk again.
  await reread(models, model)
}

function sayStarted(): void {
  say({
    type: 'started',
    sessionId: root ? `durable-${root.id}` : null,
    model: modelName,
    thinking: thinkingName,
  })
}

function keepLimits(limits: unknown): void {
  try {
    mkdirSync(dirname(launch.limits), { recursive: true, mode: 0o700 })
    writeFileSync(launch.limits, `${JSON.stringify(limits)}\n`, { mode: 0o600 })
  } catch (err) {
    // Said, since a plan nobody can read is the bar showing nothing; the next answer tries again.
    trouble('could not keep the plan reading', err)
  }
}

function heard(call: WatchCall<unknown>): void {
  if (call.kind !== 'value') return
  const step = watcher.step(call.value as never)
  // Keep the plan before `usage` is said: the adapter reads it on that signal.
  if (step.limits) keepLimits(step.limits)
  for (const said of step.said) say(said)
  // A content-policy refusal answers the route's fallback model, from the
  // next turn (`refused`); anything else said above and nothing moves.
  if (step.refusal) void refused()
}

/**
 * Move to the route's fallback model after a content-policy refusal, from the
 * next turn: pi-durable fixes a request's model when it is prepared, and a
 * refusal ends the turn instead of retrying it, so the refused request is
 * never re-sent (`capabilities.refusalFallback: 'idle'`). The same rule as a
 * lane's agent (`Agent.refused`, `agent.ts`), which cites Junior's
 * `requestWithFallback`. A refusal on the fallback itself moves nothing.
 */
async function refused(): Promise<void> {
  let fallback: ModelRef | null
  try {
    // A boxed agent's fallback is on its route's one provider, as its starting model is.
    fallback = boxedFallback(launch.fallback, boxed?.route ?? null, models)
  } catch (err) {
    trouble(
      `could not move to the fallback model ${launch.fallback ? refName(launch.fallback) : ''}`,
      err,
    )
    return
  }
  const move = refusalMove(modelName, fallback)
  if (!move || !root) return
  const to = refName(move.to)
  try {
    await mayMove(move.to)
    await reach(move.to)
    await root.configure({ model: move.to }, context)
  } catch (err) {
    trouble(`could not move to the fallback model ${to}`, err as Error)
    return
  }
  modelName = to
  sayStarted()
  say({ type: 'refusal_fallback', from: move.from, to })
}

function reported(report: Report): void {
  const error = report.error instanceof Error ? report.error.message : String(report.error ?? '')
  say({ type: 'problem', text: `${report.kind}${error ? `: ${error}` : ''}` })
}

/** What a compaction is asked to keep, whatever else it folds: what exists nowhere but here. */
export const KEEP = `Keep, each under its own heading even when it is "None": ${MUST_CARRY.join('; ')}.`

async function compact(): Promise<void> {
  if (!root || !harness) throw new Error('it has not opened its conversation yet')
  const id = await root.compact(KEEP, context)
  const { outcome } = (await harness.waitForTask(id, context)).state
  if (outcome.status === 'completed') {
    const placed = outcome.result.submissionId
    if (placed !== undefined) await (await harness.submission(placed, context))?.wait(context)
    return
  }
  const why =
    outcome.status === 'failed' || outcome.status === 'faulted'
      ? outcome.error.message
      : (outcome.reason ?? outcome.status)
  throw new Error(why)
}

/** Throws why a model's provider may not carry this conversation, before it is moved there. */
async function mayMove(model: ModelRef): Promise<void> {
  const why = await gate?.refused(model.provider, model.modelId)
  if (why) throw new Error(why)
}

async function configure(model: ModelRef, thinking: string | null): Promise<void> {
  try {
    await mayMove(model)
    await reach(model)
    await root?.configure(
      { model, ...(thinking ? { thinkingLevel: thinking as never } : {}) },
      context,
    )
    modelName = refName(model)
    if (thinking) thinkingName = thinking
    sayStarted()
  } catch (err) {
    trouble(`could not move to ${refName(model)}`, err)
  }
}

function obey(command: WorkerCommand): void {
  switch (command.type) {
    case 'steer':
    case 'queue': {
      const one = root
      if (!one) return
      const input = {
        type: 'input',
        content: command.message,
        whenBusy: command.type === 'steer' ? 'steer' : 'followUp',
      } as const
      // Read now: the turn stopped first, as `Inbox.now` does in a lane.
      const first = command.type === 'steer' && command.now ? one.abort(context) : Promise.resolve()
      void first
        .then(() => one.submit(input, context))
        .catch((err) => trouble('could not say that to it', err))
      return
    }
    case 'abort':
      // A turn stopped, never the conversation: the process and its store stay as they are.
      void root?.abort(context).catch((err) => trouble('could not stop the turn', err))
      return
    case 'shutdown':
      void end(0)
      return
    case 'model': {
      const chosen = wanted({ provider: command.provider || undefined, id: command.id }, undefined)
      if (chosen.model) void configure(chosen.model, chosen.thinking)
      return
    }
    case 'thinking':
      void root
        ?.configure({ thinkingLevel: command.level as never }, context)
        .then(() => {
          thinkingName = command.level
          sayStarted()
        })
        .catch((err) => trouble('could not change how hard it thinks', err))
      return
    default:
      // A decision, a name or an extension's answer: nothing here asks for one. Its tools run
      // in this process and answer the window themselves.
      return
  }
}

async function handle(message: HeadlessIn): Promise<void> {
  if (message.type === 'command') return obey(message.command)
  const reply = (error?: unknown) =>
    up({
      type: 'reply',
      id: message.id,
      ok: error === undefined,
      ...(error === undefined
        ? {}
        : { error: error instanceof Error ? error.message : String(error) }),
    })
  try {
    if (message.type === 'say') {
      if (!root) throw new Error('it has not opened its conversation yet')
      await root.submit(
        { type: 'input', content: message.message, whenBusy: message.whenBusy },
        context,
      )
    } else {
      await compact()
    }
    reply()
  } catch (err) {
    reply(err)
  }
}

let ended = false
async function end(code: number): Promise<void> {
  if (ended) return
  ended = true
  // Closed, not killed: a step half done is stored as half done, and the next start carries on.
  // Said where the adapter keeps it (`stderr`), since nobody is listening for signals any more.
  const said = (what: string) => (err: unknown) =>
    process.stderr.write(`${what}: ${err instanceof Error ? err.message : String(err)}\n`)
  await harness?.close(context).catch(said('its conversation did not close cleanly'))
  await box?.close().catch(said("its box's environment did not close"))
  await closeClaudeProcesses().catch(said('Claude Code did not stop cleanly'))
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, () => void end(0))

// What arrives before the conversation is open waits for it.
const waiting: HeadlessIn[] = []
let opened = false
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = lineOf(HeadlessIn, line)
  if (!message) return
  if (opened) void handle(message)
  else waiting.push(message)
})
process.stdin.on('end', () => void end(0))

async function open(): Promise<void> {
  const cwd = boxed?.cwd ?? process.cwd()
  const registry = createRegistry()
  // `ownTools: false` (a server's orchestrator) is none of them: it reads code only by starting an agent.
  if (!launch.withoutOwnTools && box) {
    // In a box: Pi Durable's own tools through the box's environment, and nothing on this machine.
    registry.install(boxedTools(await pictureProcessor()))
  } else if (!launch.withoutOwnTools) {
    registry.install(createCodingTools({ images: await pictureProcessor() }))
    const links = new LinkCheck({ home: dirname(dirname(dirname(launch.store))) })
    registry.install(
      defineExtension({
        name: 'tade-project-bash',
        tools: [
          projectBash({
            config: () => links.config(),
            orchestrator: launch.orchestrator ?? TADE,
            env: process.env,
          }),
        ],
      }),
    )
    registry.install(
      healingExtension({ cwd, processor: ownProcessor, tools: () => toolNames(registry) }),
    )
  }
  statusFaults(say)
  const loaded = await loadModules(launch.modules, {
    cwd,
    setModel: async (found) => {
      const chosen = wanted({ provider: found.provider, id: found.id }, undefined)
      if (!chosen.model) throw new Error(`${found.provider}/${found.id} is not a model`)
      await configure(chosen.model, chosen.thinking)
    },
    warn: (text) => say({ type: 'problem', text }),
  })
  registry.install(
    modulesExtension(loaded, { cwd, warn: (text) => say({ type: 'problem', text }) }),
  )
  // The skills it was handed (`extras.skills`), said as a lane's are; read once, so every request
  // says the same. Only those: the folder it runs in is not a project whose recipes are its.
  const told = launch.folder
    ? folderTold(launch.folder.dir, (text) => say({ type: 'problem', text }))
    : null
  const skills = withSkills(skillsIn([], launch.skills), told)
  registry.install(
    defineExtension({
      name: 'tade-where',
      sections: [
        section('cwd', () => cwd),
        section('user_guide', () => ownGuideText(told)),
        section('skills', () => skillsText(skills)),
      ],
    }),
  )
  const asked = launch.plain
    ? plainModels(
        new PlainRequests(listed(process.env[WORKER_ENV.tools]), { skills: launch.skills, cwd }),
      )
    : (one: Models) => one
  mkdirSync(dirname(launch.store), { recursive: true, mode: 0o700 })
  const storage = await openNodeSqliteStorage(launch.store)
  harness = await Harness.open(
    storage,
    {
      // The gate is the outer one: what it refuses is not reworded, and never sent.
      models: () => gated(asked(models), gate),
      registry,
      env: ({ cwd: at }) => (box ? box.env(at ?? cwd) : new NodeExecutionEnv({ cwd: at ?? cwd })),
      onReport: reported,
    },
    context,
  )
  const first = wanted(
    launch.model ? { provider: launch.model.provider, id: launch.model.modelId } : undefined,
    launch.thinking ?? undefined,
  )
  if (first.model && boxed) {
    // One provider, its route's: the model asked for there, or it is said.
    const there = boxedModel(first.model, boxed.route, models)
    if (!there)
      throw new Error(
        `${refName(first.model)} is not reached on the ${boxed.route} route this box was lent`,
      )
    first.model = there
  }
  if (first.model) await reach(first.model)
  const conversation = await openLaunchRoot(harness, launch, cwd, context, first, gate?.holding())
  gate?.watch(harness, conversation, context)
  root = conversation
  const agent = await root.agent(context)
  if (agent.model) await reach(agent.model)
  modelName = agent.model ? refName(agent.model) : null
  thinkingName = agent.thinkingLevel ?? null
  const watch = await root.watch(context)
  heard({ kind: 'value', value: watch.value } as never)
  watch.start(async (call) => heard(call as never))
  // Whatever the process before this one left unfinished goes on.
  harness.resume()
  sayStarted()
  say({ type: watcher.working ? 'turn_started' : 'idle' })
  opened = true
  up({ type: 'ready' })
  for (const message of waiting.splice(0)) void handle(message)
}

open().catch((err: Error) => {
  say({ type: 'failed', error: `the durable harness could not start: ${err.message}` })
  void end(1)
})
