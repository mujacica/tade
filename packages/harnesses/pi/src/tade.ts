import { readFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { ASK_TOOL } from './ask-tool.ts'
import { LEFTOVER_ITEMS, LEFTOVERS_TOOL } from './leftovers.ts'
import { addSpent, nothingSpent, type Spent, spentBy } from './usage.ts'

// The Tade supervision extension for pi.
//
// pi loads this file directly, so it is deliberately SELF-CONTAINED: no
// imports from the Tade workspace, because the extension runs inside pi's
// module resolution, not ours. Its imports are files beside it that import
// nothing: `usage.ts`, because what a session spent has to be counted the same
// way here and from pi's files afterwards, and `leftovers.ts`, its copy of what
// an agent may report it left unfixed. It speaks the same JSONL shapes as
// `WorkerSignal` / `WorkerCommand` in @tade/core; the Tade side validates.
//
// Without TADE_RUN_SOCKET in the environment this is inert, so a human
// running plain `pi` is never affected.

// Minimal structural types for the slice of pi's API we use.
interface ToolCallEvent {
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
}
interface ToolResultEvent {
  toolCallId: string
  toolName: string
  isError: boolean
}
interface ToolCallResult {
  block?: boolean
  reason?: string
}
interface PiContext {
  mode: string
  cwd: string
  abort(): void
  shutdown(): void
  isIdle(): boolean
  getContextUsage?(): { tokens: number | null; percent: number | null } | undefined
  /** The harness prices each message against its own model catalog. */
  sessionManager?: { getEntries?(): unknown[] }
  model?: { id?: string; provider?: string } | string
  /** The harness's model catalog: finding a model to switch to, and asking one for a name. */
  modelRegistry?: {
    find?(provider: string, id: string): unknown
    getAvailable?(): Array<{ id: string; provider: string }>
    complete?(
      model: unknown,
      context: {
        systemPrompt?: string
        messages: Array<{ role: 'user'; content: string; timestamp: number }>
      },
      options?: { signal?: AbortSignal },
    ): Promise<{ content?: Array<{ type?: string; text?: string }> }>
  }
}

/**
 * Whether words pi took in were typed by a person in its own editor: said by
 * pi to come from there (`interactive`), not a command or a shell line, and
 * not the opening Tade put on its command line, which pi hands over as typed.
 * The window checks again against what it said itself (`saidByTade`).
 */
export function typedHere(
  source: string | undefined,
  text: string,
  argv: readonly string[] = process.argv,
): boolean {
  if (source !== 'interactive' || text === '') return false
  if (text.startsWith('/') || text.startsWith('!')) return false
  return !argv.some((arg) => arg.trim() === text)
}

/** A tool as Tade lists it for an agent: what pi needs to register it. */
interface ToolSpec {
  name: string
  label: string
  description: string
  parameters: Record<string, unknown>
}
interface PiApi {
  on(event: string, handler: (event: never, ctx: PiContext) => unknown): void
  registerTool?(tool: {
    name: string
    label: string
    description: string
    parameters: Record<string, unknown>
    execute(
      toolCallId: string,
      params: Record<string, unknown>,
      signal?: AbortSignal,
    ): Promise<{ content: Array<{ type: 'text'; text: string }>; details: unknown }>
  }): void
  /** The name given to the session with `/name`, if one was. */
  getSessionName?(): string | undefined
  setSessionName?(name: string): void
  /** Switch this session's model, leaving the default for new sessions alone. */
  setModel?(model: unknown): Promise<boolean>
  /** How hard this session thinks: set, clamped to what its model can do, for this session only. */
  getThinkingLevel?(): string
  setThinkingLevel?(level: string): void
  sendUserMessage?(
    content: string,
    options?: { deliverAs?: 'steer' | 'followUp' },
  ): Promise<void> | void
}

type Json = Record<string, unknown>

const SOCKET = process.env.TADE_RUN_SOCKET
/**
 * Whether tool calls are gated at all.
 *
 * This decides what happens when Tade is not there, which under a driver
 * whose lanes outlive the window is the ordinary case rather than a fault.
 * Under `bypass` nothing was ever going to be held, so losing the connection
 * costs telemetry and nothing else and the agent works on. Under `policy` a
 * gate that cannot be asked has to refuse: quietly downgrading to ungated
 * would be the one outcome nobody asked for.
 */
const GATED = process.env.TADE_APPROVALS === 'policy'

/**
 * How long to wait before looking for Tade again. Long enough that a closed
 * window costs nothing, short enough that reopening feels immediate.
 */
const RETRY_MS = 2_000
/** How long words held from before pi loaded wait for a first turn before they start one. */
const HELD_IDLE_MS = 3_000

/** Session totals as last reported, so each turn sends only the difference. */
let spent: Spent = nothingSpent()
/**
 * Whether `spent` has been set from the session this process opened. A resumed
 * session arrives with its whole history, which was reported by the process
 * that spent it; counting from zero would report all of it again on the first
 * turn, and opening a task is now a click.
 */
let seeded = false
const RUN = process.env.TADE_RUN_ID ?? 'unknown'
/** Where Tade listed the extension tools this agent may call. */
const TOOLS = process.env.TADE_EXTENSION_TOOLS

/** How long a call waits for Tade's answer: `TOOL_CALL_MS`, whose reasons are there. */
export const EXTENSION_CALL_MS = 125 * 60_000

export default function tadeExtension(pi: PiApi): void {
  if (!SOCKET) return

  const pending = new Map<string, (result: ToolCallResult) => void>()
  /** Extension tools waiting on Tade's answer, by call id. */
  const calls = new Map<string, (answer: { ok: boolean; text: string }) => void>()
  let socket: Socket | null = null
  let connected = false
  /** Set when pi is going away, so we stop trying to find Tade. */
  let stopped = false
  let buffer = ''
  let latest: PiContext | null = null
  let counter = 0
  /**
   * The last turn that ended while Tade was away, said when it is back. Under
   * a driver whose agents outlive the window that is an ordinary afternoon,
   * and a turn nobody heard end is one a hand-over or a done rule waits on for
   * ever. One, however many ended: it says a turn ended since, not how many.
   */
  let missed: Json | null = null

  /** A line to Tade, stamped now unless it says when it happened. */
  const send = (message: Json): void => {
    if (!socket || !connected) return
    const at = typeof message.at === 'number' ? message.at : Date.now()
    socket.write(`${JSON.stringify({ ...message, run: RUN, at })}\n`)
  }

  /**
   * How hard the session thinks, once pi can say. Asked while extensions are
   * still loading — which is when the socket first connects — pi throws, and a
   * throw there takes the whole agent down with it. So: only after an event has
   * handed us a session, and never with an exception.
   */
  const thinkingNow = (): string | null => {
    if (!latest) return null
    try {
      return pi.getThinkingLevel?.() ?? null
    } catch {
      return null
    }
  }

  const failPending = (reason: string): void => {
    for (const [, resolve] of pending) resolve({ block: true, reason })
    pending.clear()
  }

  /** Words Tade sent before pi could be asked anything, in order (`session_start`). */
  const held: Json[] = []
  const release = (): void => {
    for (const command of held.splice(0)) tell(command)
  }
  const tell = (command: Json): void => {
    try {
      void pi.sendUserMessage?.(String(command.message), {
        deliverAs: command.type === 'steer' ? 'steer' : 'followUp',
      })
    } catch (err) {
      send({
        type: 'unsent',
        words: String(command.message),
        why: err instanceof Error ? err.message : String(err),
        stands: 'lost',
      })
    }
  }

  const handle = (line: string): void => {
    let command: Json
    try {
      command = JSON.parse(line) as Json
    } catch {
      return
    }
    switch (command.type) {
      case 'decision': {
        const resolve = pending.get(String(command.requestId))
        if (!resolve) return
        pending.delete(String(command.requestId))
        resolve(
          command.allow === true
            ? {}
            : { block: true, reason: String(command.reason || 'denied by Tade') },
        )
        return
      }
      case 'steer':
      case 'queue': {
        // The socket dials while pi is still loading its extensions, and pi
        // throws at anything asked of it then, which took the agent down or
        // lost the words: held until a session has started, then said.
        if (!latest) held.push(command)
        else tell(command)
        return
      }
      case 'extension_result': {
        const resolve = calls.get(String(command.callId))
        calls.delete(String(command.callId))
        resolve?.({ ok: command.ok === true, text: String(command.text ?? '') })
        return
      }
      case 'name': {
        // Named in Tade: pi shows it too, and it is yours, so nothing renames it after.
        const title = String(command.title ?? '').trim()
        if (!title) return
        chosen = title
        titled = title
        pi.setSessionName?.(title)
        send({ type: 'titled', title, named: true })
        return
      }
      case 'model': {
        void switchModel(String(command.provider ?? ''), String(command.id ?? ''))
        return
      }
      case 'thinking':
        // pi says the level it settled on, through `thinking_level_select`.
        try {
          pi.setThinkingLevel?.(String(command.level ?? ''))
        } catch {
          // Not a session yet: the level it starts with is on its command line.
        }
        return
      case 'abort':
        latest?.abort()
        return
      case 'shutdown':
        stopped = true
        latest?.shutdown()
        return
    }
  }

  /**
   * Connect, and keep trying.
   *
   * An agent outlives the window under a driver whose lanes do, so Tade going
   * away and coming back is the ordinary course of a long task, not a fault.
   * Without this the agent would run on for days reporting to nobody: no
   * journal, no spend, and — worse — no gate, because a gate with nothing at
   * the other end refuses everything. The socket path is derived from the run
   * id, so the window that reopens puts it back exactly where this is looking.
   */
  const dial = (): void => {
    if (stopped) return
    socket = connect(SOCKET)
    socket.on('connect', () => {
      connected = true
      buffer = ''
      send({
        type: 'started',
        sessionId: null,
        model: latest ? modelOf(latest) : null,
        thinking: thinkingNow(),
      })
      // What ended while nobody listened, before where it is now: a turn after
      // it may already have begun.
      if (missed) send(missed)
      missed = null
      // Whether it is in the middle of something: a window that opened while
      // it worked would otherwise take it for idle, or idle for working.
      if (latest) send({ type: latest.isIdle() ? 'idle' : 'turn_started' })
    })
    // Decoded by the stream, so a character cut between two pieces of a long
    // command stays one character rather than two U+FFFDs.
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      // Strict LF framing: JSON strings may contain other separators.
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        handle(buffer.slice(0, index).replace(/\r$/, ''))
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
      }
    })
    socket.on('close', drop)
    socket.on('error', drop)
    socket.unref()
  }

  const drop = () => {
    // Once per socket, whatever it emits on the way out.
    //
    // A socket that cannot connect emits `error` and then `close`, and both
    // are wired here — so every failed redial used to schedule *two* more, and
    // the retry doubled every two seconds: four dials, then eight, then a
    // thousand, until the agent ran out of file descriptors and could not open
    // a file to do its work. It fires exactly where the retry was written to
    // help, because a window that closed is the one case that redials at all,
    // and under a driver whose lanes outlive the window that is an ordinary
    // afternoon rather than a fault.
    if (!socket) return
    socket = null
    const wasConnected = connected
    connected = false
    // Tade gone mid-flight. Only a gate has anything to say about that: with
    // approvals off, nothing was waiting on it, and failing a call that was
    // never going to be held would break work for no reason.
    if (GATED && wasConnected) failPending('Tade is not reachable, and approvals are on')
    // A tool that runs inside Tade has nowhere to run once it is gone.
    for (const [, resolve] of calls) resolve({ ok: false, text: 'Tade closed before it answered' })
    calls.clear()
    if (stopped) return
    // Unref'd, so waiting to be picked up again never keeps pi alive by itself.
    const timer = setTimeout(dial, RETRY_MS)
    timer.unref?.()
  }

  dial()

  /**
   * A tool Tade runs, asked over the socket, and its answer — a refusal, if it
   * never came. One pi gives up on (Escape) is given up in Tade too, so what it
   * started stops rather than running on in the window for nobody.
   */
  const askTade = (
    callId: string,
    tool: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ) =>
    new Promise<{ ok: boolean; text: string }>((resolve) => {
      if (signal?.aborted) return resolve({ ok: false, text: `${tool} was given up` })
      const timer = setTimeout(() => {
        calls.delete(callId)
        resolve({ ok: false, text: `${tool} did not answer in time` })
      }, EXTENSION_CALL_MS)
      timer.unref?.()
      const givenUp = () => {
        if (!calls.delete(callId)) return
        clearTimeout(timer)
        send({ type: 'extension_cancelled', callId })
        resolve({ ok: false, text: `${tool} was given up` })
      }
      calls.set(callId, (answer) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', givenUp)
        resolve(answer)
      })
      signal?.addEventListener('abort', givenUp, { once: true })
      send({ type: 'extension_call', callId, tool, input })
    })

  // Tade's extension tools: listed at launch, run in Tade, answered here — and
  // its own `tade_document_ready`, `tade_leftovers` and `tade_ask`, which run there the same way.
  for (const spec of [...readTools(TOOLS), DOCUMENT_READY, LEFTOVERS, ASK_TOOL as ToolSpec]) {
    pi.registerTool?.({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: spec.parameters,
      async execute(toolCallId, params, signal) {
        if (!connected) {
          throw new Error(`Tade is not open, so ${spec.name} cannot run right now`)
        }
        const answer = await askTade(toolCallId, spec.name, params ?? {}, signal)
        // Thrown, so pi marks the call failed and the model reads why.
        if (!answer.ok) throw new Error(answer.text)
        return { content: [{ type: 'text', text: answer.text }], details: {} }
      },
    })
  }

  // How an agent says its task is finished, which is what starts the work that
  // waits on it. A tool rather than words in a reply: "done" in a sentence is
  // also how people write "not done yet".
  pi.registerTool?.({
    name: 'tade_done',
    label: 'Done',
    description:
      'Say that your task is finished: the work is done, and committed if you commit. Tade then starts whatever was waiting on it. Call it once, at the end, with leftovers for anything you found wrong and did not fix. If you need the person — a question, a decision, something you could not do — ask them instead, and do not call this.',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: 'One line saying what you did, for whoever looks at the task next.',
        },
        leftovers: LEFTOVER_ITEMS,
      },
      required: ['summary'],
      additionalProperties: false,
    },
    async execute(toolCallId, params, signal) {
      if (!connected) throw new Error('Tade is not open, so it cannot be told yet: say so instead')
      const given = (params ?? {}) as { summary?: unknown; leftovers?: unknown }
      // What it left goes first, to the door `tade_leftovers` goes to: a report
      // that is refused is said while nothing is finished yet.
      let left = ''
      if (Array.isArray(given.leftovers) && given.leftovers.length > 0) {
        const items = { items: given.leftovers, finishing: true }
        const answer = await askTade(`${toolCallId}-leftovers`, LEFTOVERS.name, items, signal)
        if (!answer.ok) {
          throw new Error(`Nothing is finished yet: what you left was not taken. ${answer.text}`)
        }
        left = ` ${answer.text}`
      }
      send({ type: 'done', summary: String(given.summary ?? '').trim() })
      return {
        content: [{ type: 'text', text: `Tade has it: this task is finished.${left}` }],
        details: {},
      }
    },
  })

  const remember = (_event: unknown, ctx: PiContext) => {
    latest = ctx
  }
  for (const event of ['agent_start', 'turn_start', 'message_end', 'tool_execution_start']) {
    pi.on(event, remember as never)
  }

  pi.on('turn_start', ((_event: unknown, ctx: PiContext) => {
    latest = ctx
    release()
    // Before this turn has spent anything, the session holds only what came
    // before this process: that is the baseline, not news.
    if (!seeded) {
      spent = sessionTotals(ctx)
      seeded = true
    }
    send({ type: 'turn_started' })
  }) as never)

  /**
   * Which model this session runs on, and how full its context is — said as
   * soon as the session opens and again whenever the model changes, so the
   * window shows what the agent actually has rather than what the config hoped
   * for. A resumed session is also the moment to take the spend baseline.
   */
  const sayVitals = (ctx: PiContext) => {
    latest = ctx
    send({
      type: 'started',
      sessionId: null,
      model: modelOf(ctx),
      thinking: thinkingNow(),
    })
    const usage = ctx.getContextUsage?.()
    if (usage) send({ type: 'context', tokens: usage.tokens, percent: usage.percent })
  }
  pi.on('session_start', ((_event: unknown, ctx: PiContext) => {
    latest = ctx
    // Said into its first turn (`turn_start`), so its opening is not
    // overtaken; with no opening to start one, once it is plainly idle.
    if (held.length > 0) {
      const idle = setTimeout(() => {
        if (latest?.isIdle()) release()
      }, HELD_IDLE_MS)
      idle.unref?.()
    }
    // Every session this process opens — the first, a new one, one resumed or
    // forked — arrives with a history someone else already counted. Counting
    // on from the last one's totals would report nothing until the new session
    // outgrew them.
    spent = sessionTotals(ctx)
    seeded = true
    sayVitals(ctx)
  }) as never)
  pi.on('model_select', ((_event: unknown, ctx: PiContext) => sayVitals(ctx)) as never)
  // A new model can think less than the last; either way the level it has now is said.
  pi.on('thinking_level_select', ((_event: unknown, ctx: PiContext) => sayVitals(ctx)) as never)

  /**
   * What the work is called, so Tade can name the agent's branch and you can
   * tell agents apart.
   *
   * A name you gave — `/name` here, or renaming it in Tade — always wins and
   * is never replaced. Otherwise nothing is named until the agent does some
   * work: "who are you?" is a question, not a description of a task. When it
   * first changes something, the request that led there names it at once, and
   * the model it runs on is asked for a better name in a few words, which pi
   * shows as the session's name too.
   */
  let titled: string | null = null
  /** A name a person chose. */
  let chosen: string | null = null
  /** A name this extension gave the session, which is not a person's choice. */
  let generated: string | null = null
  const prompts: string[] = []
  let naming = false

  const sayName = () => {
    const name = pi.getSessionName?.()?.trim()
    if (name && name !== titled && name !== generated) {
      chosen = name
      titled = name
      send({ type: 'titled', title: name, named: true })
    }
  }
  pi.on('session_start', (() => {
    // Renamed in Tade while this agent was not running: its session takes the name now.
    const given = process.env.TADE_TITLE?.trim()
    if (given && !pi.getSessionName?.()) {
      pi.setSessionName?.(given)
      chosen = given
      titled = given
    }
    // Named for its work where nobody named it: the session is called that,
    // whatever an earlier run named it from what it was told first — a name a
    // person chose would have come back as TADE_TITLE — and nothing it is
    // asked renames it.
    const called = process.env.TADE_CALLED?.trim()
    if (!given && called) {
      generated = called
      titled = called
      if (pi.getSessionName?.() !== called) pi.setSessionName?.(called)
    }
    sayName()
  }) as never)
  pi.on('turn_start', (() => sayName()) as never)
  pi.on('input', ((event: { text?: string; source?: string }) => {
    sayName()
    const text = (event.text ?? '').trim()
    if (text !== '' && !text.startsWith('/') && !text.startsWith('!') && prompts.length < 6) {
      prompts.push(text)
    }
    // Typed in its own editor — Tade's words come as `extension` or `rpc` —
    // and not its opening, which its command line hands it the same way: the
    // person answering it there, which the orchestrator otherwise never hears.
    if (typedHere(event.source, text)) send({ type: 'typed_in_lane', words: text })
    return { action: 'continue' }
  }) as never)

  const nameFromWork = (ctx: PiContext) => {
    if (chosen || naming || generated) return
    naming = true
    const plain = titleFrom(prompts)
    if (plain && titled === null) {
      titled = plain
      send({ type: 'titled', title: plain, named: false })
    }
    void askForName(ctx, prompts)
      .then((name) => {
        if (!name || chosen) return
        generated = name
        titled = name
        pi.setSessionName?.(name)
        send({ type: 'titled', title: name, named: false })
      })
      .catch(() => {})
  }
  pi.on('tool_call', ((event: ToolCallEvent, ctx: PiContext) => {
    if (CHANGES.has(event.toolName)) nameFromWork(ctx)
    return undefined
  }) as never)

  /** Switch to a model by provider and id, as Tade asked. */
  const switchModel = async (provider: string, id: string) => {
    const registry = latest?.modelRegistry
    const found =
      (provider ? registry?.find?.(provider, id) : undefined) ??
      registry
        ?.getAvailable?.()
        .find((model) => model.id === id && (!provider || model.provider === provider))
    if (!found || !pi.setModel) return
    await pi.setModel(found).catch(() => false)
  }

  pi.on('turn_end', ((
    event: { message?: { stopReason?: string; errorMessage?: string } },
    ctx: PiContext,
  ) => {
    latest = ctx
    const stop = event?.message?.stopReason
    const ended: Json = {
      type: 'turn_done',
      status: stop === 'error' ? 'error' : stop === 'aborted' ? 'aborted' : 'ok',
      ...(stop === 'error' && event.message?.errorMessage
        ? { reason: event.message.errorMessage }
        : {}),
    }
    if (connected) send(ended)
    else missed = { ...ended, at: Date.now() }
    const usage = ctx.getContextUsage?.()
    if (usage) send({ type: 'context', tokens: usage.tokens, percent: usage.percent })
    reportSpend(ctx)
  }) as never)

  function modelOf(ctx: PiContext): string | null {
    if (typeof ctx.model === 'string') return ctx.model
    const id = ctx.model?.id
    if (!id) return null
    // With its provider, so the window can say which account is paying for it.
    return ctx.model?.provider ? `${ctx.model.provider}/${id}` : id
  }

  /** Everything the session has spent, counted the way pi counts it. */
  function sessionTotals(ctx: PiContext): Spent {
    let total = nothingSpent()
    for (const entry of ctx.sessionManager?.getEntries?.() ?? []) {
      const cost = spentBy(entry)
      if (cost) total = addSpent(total, cost)
    }
    return total
  }

  /**
   * What this turn cost, in tokens and dollars.
   *
   * The session carries running totals, so each turn reports the difference
   * since the last one and Tade can simply add them up. Prices come from
   * the harness's own model catalog: it is the only thing that knows what was
   * actually charged, and a table we kept ourselves would be wrong the first
   * time a provider changed anything.
   */
  function reportSpend(ctx: PiContext): void {
    const total = sessionTotals(ctx)
    seeded = true
    const since = {
      input: total.input - spent.input,
      output: total.output - spent.output,
      cacheRead: total.cacheRead - spent.cacheRead,
      cacheWrite: total.cacheWrite - spent.cacheWrite,
      tokens: total.tokens - spent.tokens,
      usd: total.usd - spent.usd,
    }
    // Nothing new to say — a subscription-billed provider reports no cost at
    // all, and a turn that used no tokens is not worth an event.
    if (since.tokens <= 0 && since.usd <= 0) return
    spent = total
    send({ type: 'usage', model: modelOf(ctx), ...since })
  }

  pi.on('agent_settled', ((_event: unknown, ctx: PiContext) => {
    latest = ctx
    send({ type: 'idle' })
  }) as never)

  pi.on('tool_execution_end', ((event: ToolResultEvent) => {
    send({
      type: 'tool_result',
      callId: event.toolCallId,
      ok: !event.isError,
      summary: event.toolName,
    })
  }) as never)

  // The gate. When approvals are on, every tool call is held here until Tade
  // answers, so policy lives in one place instead of being re-implemented per
  // agent. When they are off — the default — nothing is ever held.
  pi.on('tool_call', (async (event: ToolCallEvent, ctx: PiContext): Promise<ToolCallResult> => {
    latest = ctx
    // Recorded either way, so the journal is honest even when nothing is
    // gated. `send` is a no-op while disconnected: what happened is still in
    // pi's own session, which is where it gets recovered from.
    send({
      type: 'tool_call',
      callId: event.toolCallId,
      tool: event.toolName,
      input: event.input,
      writes: writesOf(event),
    })
    if (!GATED) return {}
    if (!connected) {
      return { block: true, reason: 'Tade is not reachable, and approvals are on' }
    }
    const requestId = `${RUN}-${++counter}`
    const decision = new Promise<ToolCallResult>((resolve) => {
      pending.set(requestId, resolve)
      send({
        type: 'permission_request',
        requestId,
        tool: event.toolName,
        input: event.input,
        summary: describeToolCall(event),
      })
    })
    return decision
  }) as never)
}

/** The files a call of pi's own tools writes: its editing tools, by their path. */
export function writesOf(event: ToolCallEvent): string[] {
  if (!['edit', 'write', 'multi_edit'].includes(event.toolName)) return []
  const input = event.input ?? {}
  const path = input.path ?? input.file_path ?? input.filePath
  return typeof path === 'string' && path.length > 0 ? [path] : []
}

/** One line, exact enough to read back before approving. */
export function describeToolCall(event: ToolCallEvent): string {
  const input = event.input ?? {}
  const first = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = input[key]
      if (typeof value === 'string' && value.length > 0) return value
    }
    return null
  }
  switch (event.toolName) {
    case 'bash':
    case 'powershell':
      return `${event.toolName}: ${truncate(first('command', 'script') ?? '')}`
    case 'edit':
    case 'write':
      return `${event.toolName} ${truncate(first('path', 'file_path', 'filePath') ?? '', 60)}`
    case 'read':
    case 'ls':
    case 'find':
    case 'grep':
      return `${event.toolName} ${truncate(first('path', 'pattern', 'query') ?? '', 60)}`
    default:
      return `${event.toolName} ${truncate(JSON.stringify(input), 60)}`
  }
}

function truncate(text: string, limit = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/** The start of a request, short enough to be a name: its first line, eight words at most. */
export function firstWords(text: string, words = 8): string {
  const line = text.split('\n').find((part) => part.trim() !== '') ?? ''
  return line.trim().split(/\s+/).slice(0, words).join(' ').slice(0, 60)
}

/** The tools listed for this agent, or none when the list is missing or unreadable. */
export function readTools(path: string | undefined): ToolSpec[] {
  if (!path) return []
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (one): one is ToolSpec =>
        typeof one?.name === 'string' &&
        typeof one?.description === 'string' &&
        typeof one?.parameters === 'object',
    )
  } catch {
    return []
  }
}

/**
 * How an agent hands the person its document before it has finished: the one
 * moment a plan or an analysis most often goes back to somebody is a question.
 * Run in Tade like an extension's tool, so a refusal comes back as a failed call.
 */
export const DOCUMENT_READY: ToolSpec = {
  name: 'tade_document_ready',
  label: 'Document ready',
  description:
    'Hand the person the document your task produces, when it is written or updated and something needs their decision before the work goes on — which option, whether the plan is right, what to do next. Tade tells the orchestrator at once: it reads your document, sums up where things stand for the person and puts your question to them. Then stop and wait: their answer comes to you as a message. Pass wait: false only to say a draft is there to read while you carry on. When the work is finished and nothing needs deciding, call tade_done instead — that hands the document over too.',
  parameters: {
    type: 'object',
    properties: {
      ask: {
        type: 'string',
        description:
          'The one thing the person needs to decide, in a line: the question, with the options if there are some.',
      },
      wait: {
        type: 'boolean',
        description:
          'Whether you have stopped until they answer: leave it out when you need their decision, false only when you carry on regardless.',
      },
    },
    required: ['ask'],
    additionalProperties: false,
  },
}

/** How an agent reports what it found and did not fix, before it finishes (`leftovers.ts`). */
export const LEFTOVERS: ToolSpec = LEFTOVERS_TOOL

/** Tools that change something: the first of these is when there is work to name. */
const CHANGES = new Set(['edit', 'write', 'multi_edit', 'bash'])

/** What people say that is not a description of any work. */
const CHATTER =
  /^(hi|hello|hey|yo|thanks|thank you|ok|okay|who are you|what are you|what can you do|how are you|help)\b[\s!?.,]*$/i

/** What people say before the part that describes the work. */
const PREAMBLE =
  /^(please\s+|can you\s+|could you\s+|would you\s+|will you\s+|i want you to\s+|i'd like you to\s+|i need you to\s+|let's\s+|lets\s+|help me\s+|go ahead and\s+)+/i

/**
 * A name from what was asked, without asking anyone: the first request that
 * describes work, its politeness taken off, in a few words.
 */
export function titleFrom(requests: readonly string[]): string | null {
  for (const request of requests) {
    // A greeting in front of a request is not part of what it asks.
    const line = firstWords(request, 14).replace(/^(hi|hello|hey|yo)\b[\s,!.]*/i, '')
    if (line === '' || CHATTER.test(line) || line.split(/\s+/).length < 2) continue
    const words = line
      .replace(PREAMBLE, '')
      .replace(/[\s,]*(please|thanks|thank you)?[?.!]*$/i, '')
      .split(/\s+/)
      .slice(0, 6)
    if (words.length === 0 || words.join('') === '') continue
    const name = words.join(' ')
    return name.charAt(0).toUpperCase() + name.slice(1)
  }
  return null
}

/**
 * A name for the work in a few words, from the model the agent runs on. One
 * short request, made once, and nothing is lost if it fails: the plain name
 * stands.
 */
async function askForName(ctx: PiContext, requests: readonly string[]): Promise<string | null> {
  const registry = ctx.modelRegistry
  if (!registry?.complete || !ctx.model || typeof ctx.model === 'string' || requests.length === 0) {
    return null
  }
  const answer = await registry.complete(
    ctx.model,
    {
      systemPrompt:
        'You name pieces of software work. Reply with a name of three to six words, in sentence case, saying what is being done — like "Fix double refund on webhook retry". No quotes, no punctuation at the end, nothing else.',
      messages: [
        {
          role: 'user',
          content: `What was asked, in order:\n${requests.map((request) => `- ${request.slice(0, 400)}`).join('\n')}`,
          timestamp: Date.now(),
        },
      ],
    },
    { signal: AbortSignal.timeout(20_000) },
  )
  const text = (answer.content ?? [])
    .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
    .join(' ')
  return cleanName(text)
}

/** A model's answer as a name: its first line, unquoted, a few words. */
export function cleanName(text: string): string | null {
  const line =
    text
      .split('\n')
      .map((part) => part.trim())
      .find((part) => part !== '') ?? ''
  const name = line
    .replace(/^["'`*_\s]+|["'`*_.\s]+$/g, '')
    .split(/\s+/)
    .slice(0, 8)
    .join(' ')
  return name.length >= 3 ? name.slice(0, 60) : null
}
