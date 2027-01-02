import { ENDPOINT, type HarnessFault, NOT_SENT } from '@tade/core'
import { type PlanLimits, type SessionUsage, withoutSkill } from '@tade/harnesses-core'
import { ASK_TOOL } from '@tade/harnesses-core/agent-tools'
import { limitsOf } from './limits.ts'
import { SUBSCRIPTIONS } from './models.ts'
import type { Said } from './said.ts'

// What a durable agent is doing, read off its conversation as Pi Durable commits it.
//
// Pi Durable shows nothing before it is stored: every message, tool call and result is an entry,
// and what is running now is the `pi.live` document beside them. So Tade's signals are a fold
// over the same view a UI watches (`conversation.watch()`): a new assistant entry is a `message`
// and its `usage`, a call in it is a `tool_call`, a tool-result entry is a `tool_result`, the
// run appearing in `pi.live` is `turn_started` and leaving it is `turn_done` then `idle`, and the
// partial answer growing is `message_delta`. Nothing is read off a screen, and nothing is said
// twice: an entry is said once, by id.
//
// Pure, so it is tested without a model: the lane feeds it each view and sends what it returns.

/** One entry as a view holds it, as far as this reads it. */
export interface ViewEntry {
  id: string
  kind: string
  model?: readonly unknown[]
  /** What Pi Durable keeps beside the message: a tool result's structured `diagnostics`. */
  data?: unknown
}

/** The view, as far as this reads it. */
export interface View {
  entries: readonly ViewEntry[]
  docs: Readonly<Record<string, unknown>>
}

/** What one view said: signals for Tade, and words a person sent. */
export interface Step {
  said: Said[]
  /** Somebody's words placed in the conversation — typed here or sent by Tade — to draw. */
  sent: string[]
  /** The plan, where an answer carried a reading. */
  limits: PlanLimits | null
  /** What it is doing now, for its lane to draw: read off `pi.live` every view. */
  doing: Doing | null
  /**
   * The words of a content-policy refusal in this view's new entries, where
   * one arrived — the signal a route's fallback model answers
   * (`WorkerSpec.fallback`). Null for every other failure: a rate limit or an
   * outage is not a refusal, and never moves an agent.
   */
  refusal: string | null
}

/** What a durable agent is doing right now, past what its entries say. */
export interface Doing {
  /** The newest of what it is thinking, in the answer being written. */
  thought?: string
  /** The tool of the call it is writing now, past its words: its name, never its arguments. */
  next?: string
  /** A request that failed and is tried again at `at`. */
  retry?: { at: number; error: string }
  /** It is summarising its conversation to make room. */
  compacting?: boolean
  /** The newest line of output of each running call, by call id. */
  output?: Record<string, string>
}

/**
 * The conversation's tokens so far, in and out, as the pane footer draws them: cache reads and
 * writes are input. Null where the document is not there.
 */
export function sessionOf(
  docs: Readonly<Record<string, unknown>>,
): { input: number; output: number } | null {
  const usage = sessionUsageOf(docs)
  return usage === null
    ? null
    : { input: usage.input + usage.cacheRead + usage.cacheWrite, output: usage.output }
}

/**
 * The conversation's usage so far, as Pi Durable keeps it (`pi.usage`, one total per model) — so
 * a lane opened again says the whole session, not what it heard since it started. Provider-reported
 * and catalog-estimated dollars stay apart, and a plan's tokens never become money.
 * Null where the document is not there.
 */
export function sessionUsageOf(docs: Readonly<Record<string, unknown>>): SessionUsage | null {
  const usage = docs['pi.usage']
  if (!isObject(usage) || !isObject(usage.models)) return null
  const out: SessionUsage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
  }
  let plan: NonNullable<SessionUsage['plan']> | null = null
  for (const [name, one] of Object.entries(usage.models)) {
    if (!isObject(one)) continue
    const input = num(one.input)
    const output = num(one.output)
    const cacheRead = num(one.cacheRead)
    const cacheWrite = num(one.cacheWrite)
    const tokens = num(one.totalTokens) || input + output + cacheRead + cacheWrite
    out.input += input
    out.output += output
    out.cacheRead += cacheRead
    out.cacheWrite += cacheWrite
    out.tokens += tokens
    const provider = name.split('/')[0] ?? ''
    if (SUBSCRIPTIONS.has(provider)) {
      plan ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0 }
      plan.input += input
      plan.output += output
      plan.cacheRead += cacheRead
      plan.cacheWrite += cacheWrite
      plan.tokens += tokens
      continue
    }
    const cost = isObject(one.cost) ? one.cost : null
    const usd = num(cost?.total)
    out.usd += usd
    if (cost?.totalFromProvider === true) out.usdExact += usd
    else out.usdEstimated += usd
  }
  if (plan !== null) out.plan = plan
  return out
}

/**
 * The call an answer under way is writing, where a call is the last thing in it: its tool, and
 * which call of the answer it is. Null while the words themselves are being written.
 */
function callIn(content: readonly unknown[]): { tool: string; key: string } | null {
  const last = content.at(-1)
  if (!isObject(last) || last.type !== 'toolCall' || typeof last.name !== 'string' || !last.name)
    return null
  return { tool: last.name, key: `${content.length}:${last.name}` }
}

/** What `pi.live` says is going on now, or null when nothing is. */
export function doingOf(live: Record<string, unknown>): Doing | null {
  if (live.run === undefined) return null
  const out: Doing = {}
  const generation = isObject(live.generation) ? live.generation : null
  const message = generation && isObject(generation.message) ? generation.message : null
  const content = message && Array.isArray(message.content) ? message.content : []
  const thought = content
    .filter(
      (part): part is { type: 'thinking'; thinking: string } =>
        isObject(part) && part.type === 'thinking' && typeof part.thinking === 'string',
    )
    .map((part) => part.thinking)
    .join('')
  if (thought.trim()) out.thought = thought
  const next = callIn(content)
  if (next) out.next = next.tool
  const retry = generation && isObject(generation.retry) ? generation.retry : null
  if (retry && typeof retry.at === 'number') {
    out.retry = { at: retry.at, error: typeof retry.error === 'string' ? retry.error : '' }
  }
  if (Array.isArray(live.compactions) && live.compactions.length > 0) out.compacting = true
  const output: Record<string, string> = {}
  for (const slot of Array.isArray(live.tools) ? live.tools : []) {
    if (!isObject(slot) || typeof slot.callId !== 'string' || typeof slot.output !== 'string')
      continue
    const last = slot.output
      .split('\n')
      .filter((line) => line.trim())
      .at(-1)
    if (last) output[slot.callId] = last
  }
  if (Object.keys(output).length > 0) out.output = output
  return out
}

export interface WatcherOptions {
  now: () => number
  /** How many tokens a model holds, where it is known: `context`'s percent. */
  windowOf?: (provider: string, model: string) => number | null
}

/**
 * The provider stop reasons that mean a content-policy refusal, as pi-ai
 * keeps them (`rawStopReason`): Anthropic's `refusal` and `sensitive`,
 * OpenAI's `content_filter` (and the Responses API's `incomplete.content_filter`),
 * Google's `SAFETY`. Junior classifies the same two Anthropic reasons as
 * `content_policy` at getsentry/junior@f6836eb
 * `packages/junior/src/core/model/failure.ts` (`REFUSAL_STOP_REASONS`).
 */
const REFUSAL_STOP_REASONS: ReadonlySet<string> = new Set([
  'refusal',
  'sensitive',
  'content_filter',
  'SAFETY',
])

/**
 * Whether an assistant message that ended in `error` is a content-policy
 * refusal — the only failure a route's fallback model answers. Read off the
 * provider's own stop reason where pi-ai kept it, and off the error's words
 * where the refusal came back as an error response instead (`content_policy`,
 * `content_filter`), which is all that survives there. Anything else — a rate
 * limit, an outage, a quota — is not a refusal and returns false.
 */
export function contentPolicyRefusal(message: Record<string, unknown>): boolean {
  if (message.stopReason !== 'error') return false
  const raw = typeof message.rawStopReason === 'string' ? message.rawStopReason : ''
  if (REFUSAL_STOP_REASONS.has(raw) || raw.endsWith('.content_filter')) return true
  const error = typeof message.errorMessage === 'string' ? message.errorMessage : ''
  // Tade's own refusal, whatever the names in it look like: nothing reached a provider.
  if (error.startsWith(NOT_SENT)) return false
  return /content[_-]?policy|content_filter/i.test(error)
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

/** The text of a message's content, a string or a list of parts. */
export function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(
      (part): part is { type: 'text'; text: string } => isObject(part) && part.type === 'text',
    )
    .map((part) => part.text)
    .join('')
}

/**
 * What a tool said, as a person reads it: Pi Durable hands the model a result's diagnostics
 * wrapped in `<harness>` and `</harness>` lines (`renderDiagnostics`), so drawn as it is a
 * result's first line was always `<harness>` — a failed read said that and not why. The wrapper
 * is for the model; the `[error] …` lines inside are what happened.
 */
export function resultText(content: unknown): string {
  return textOf(content)
    .replace(/^<harness>\n([\s\S]*?)\n<\/harness>$/gm, '$1')
    .trim()
}

/** A stored tool result's words. A question's answer is the person's, which may call a skill. */
export function resultSaid(message: Record<string, unknown>): string {
  const text = resultText(message.content)
  return message.toolName === ASK_TOOL.name ? withoutSkill(text) : text
}

/**
 * Which of Pi Durable's diagnostic codes mean the harness or Tade failed the call rather than the
 * agent's own command (`HARNESS_FAULTS`). Read off the structured list Pi Durable stores beside a
 * result (`ToolResultEntry`'s `data.diagnostics`), never off its words. Left out on purpose:
 * `tool_error` (a tool threw — a file that is not there is the agent's), `exit_code` (its own
 * command), `blocked` (Tade's gate, deciding), and `aborted`, `interrupted`, `abandoned` and
 * `restart_limit`, which are somebody stopping it or a restart, said as their own signals.
 */
const FAULT_CODES: Readonly<Record<string, HarnessFault>> = {
  unsupported_image: 'image_unprepared',
  tool_unavailable: 'tool_unavailable',
  invalid_park: 'harness_error',
  invalid_structured_output: 'harness_error',
  // Tade's own tools say this themselves (`tools.ts`): the window could not be reached.
  tade_unreachable: 'tade_unreachable',
}

/**
 * The code of an `info` diagnostic Tade's own hooks add where they healed a fault in place:
 * `tade_healed:<kind>`, so the kind is in the code and nothing is read off the message.
 */
export const healedCode = (kind: HarnessFault): string => `tade_healed:${kind}`

/**
 * The fault a tool result declares, from its stored diagnostics: an `error` whose code is one of
 * `FAULT_CODES`, or Tade's `info` saying which kind it healed. Null for the agent's own result.
 */
export function faultOf(data: unknown): { kind: HarnessFault; healed: boolean } | null {
  const list = isObject(data) && Array.isArray(data.diagnostics) ? data.diagnostics : []
  for (const one of list) {
    if (!isObject(one) || typeof one.code !== 'string') continue
    const kind = FAULT_CODES[one.code]
    if (one.severity === 'error' && kind) return { kind, healed: false }
    if (one.severity === 'info' && one.code.startsWith('tade_healed:')) {
      const said = one.code.slice('tade_healed:'.length)
      const healed = Object.values(FAULT_CODES).find((known) => known === said)
      if (healed) return { kind: healed, healed: true }
    }
  }
  return null
}

/** Files a call of one of pi's own tools writes, as the tool names them. */
export function writesOf(tool: string, input: unknown): string[] | undefined {
  if ((tool === 'write' || tool === 'edit') && isObject(input) && typeof input.path === 'string') {
    return [input.path]
  }
  return undefined
}

/**
 * What a call asks a person, in one line, where it waits for their answer (`ask.ts`): a
 * `tade_ask` waits until it is answered, so its task is waiting on somebody, not working.
 */
export function asksOf(tool: string, input: unknown): string | undefined {
  if (tool !== 'tade_ask' || !isObject(input) || typeof input.question !== 'string')
    return undefined
  const line = input.question.replace(/\s+/g, ' ').trim()
  if (!line) return undefined
  return line.length > 160 ? `${line.slice(0, 159)}…` : line
}

/** One line read back to a person before they approve a call: the exact command, or the path. */
export function summaryOf(tool: string, input: unknown): string {
  if (isObject(input)) {
    if (typeof input.command === 'string') return input.command
    if (typeof input.path === 'string') return `${tool} ${input.path}`
  }
  const said = JSON.stringify(input ?? {})
  return `${tool} ${said.length > 200 ? `${said.slice(0, 199)}…` : said}`
}

/** Why a run ended without an answer, from `pi.live.runFailure`, as `turn_done` says it. */
function endOf(failure: unknown): { status: 'ok' | 'error' | 'aborted'; reason?: string } {
  if (!isObject(failure)) return { status: 'ok' }
  const reason = typeof failure.reason === 'string' ? failure.reason : 'failed'
  if (reason === 'aborted') return { status: 'aborted' }
  const detail = typeof failure.detail === 'string' ? failure.detail : ''
  return { status: 'error', reason: detail ? `${reason}: ${detail}` : reason }
}

/**
 * The words of a model error that mean the sign-in went, so Tade says `signedOut` and a person
 * is asked to sign in rather than the agent being nudged into the same refusal again. Read off
 * pi-claude-code's own words (`LOGIN_HINT`) and the providers' 401s.
 */
const SIGNED_OUT =
  /not logged in|claude auth login|401|unauthori[sz]ed|invalid.*(token|api key)|oauth token/i

/** The one session a durable conversation is, as the record names it. */
export const SESSION = 'durable'

export class Watcher {
  private readonly seen = new Set<string>()
  private started = false
  private running = false
  private partial = ''
  /** The call last said to be being written (`callIn`), so each is said once. */
  private calling = ''
  private readonly opts: WatcherOptions

  constructor(opts: WatcherOptions) {
    this.opts = opts
  }

  /** Whether a run is going, as the last view said. */
  get working(): boolean {
    return this.running
  }

  /**
   * Fold one view. The first is what was there before this lane looked: it is taken as said,
   * so a lane opened again on a conversation never says its history over.
   */
  step(view: View): Step {
    const at = this.opts.now()
    const live = isObject(view.docs['pi.live']) ? view.docs['pi.live'] : {}
    const out: Step = { said: [], sent: [], limits: null, doing: doingOf(live), refusal: null }
    if (!this.started) {
      this.started = true
      for (const entry of view.entries) this.seen.add(entry.id)
      this.running = live.run !== undefined
      // A lane opened on a turn under way says so, to Tade and to its own screen: a lane that
      // came back mid-turn drew nothing moving until the turn ended, which read as stuck.
      if (this.running) out.said.push({ type: 'turn_started' })
      // A question still waiting — parked across a host restart — is said again, or the lane and
      // status would draw it as working (or idle) until it is answered. Only an open one: the rest
      // of the history stays said.
      this.openAsks(view.entries, out)
      return out
    }
    const nowRunning = live.run !== undefined
    if (nowRunning && !this.running) {
      this.running = true
      this.partial = ''
      this.calling = ''
      out.said.push({ type: 'turn_started' })
    }
    for (const entry of view.entries) {
      if (this.seen.has(entry.id)) continue
      this.seen.add(entry.id)
      this.entry(entry, at, out)
    }
    if (nowRunning) this.delta(live, out)
    if (!nowRunning && this.running) {
      this.running = false
      this.partial = ''
      this.calling = ''
      const end = endOf(live.runFailure)
      const reason = end.reason ?? ''
      const signedOut =
        end.status === 'error' && !reason.includes(NOT_SENT) && SIGNED_OUT.test(reason)
      out.said.push({ type: 'turn_done', ...end, ...(signedOut ? { signedOut: true } : {}) })
      out.said.push({ type: 'idle' })
    }
    return out
  }

  /** The `tool_call` of each question in `entries` whose result has not come. */
  private openAsks(entries: readonly ViewEntry[], out: Step): void {
    const answered = new Set<string>()
    for (const entry of entries) {
      const message = entry.model?.[0]
      if (
        isObject(message) &&
        message.role === 'toolResult' &&
        typeof message.toolCallId === 'string'
      )
        answered.add(message.toolCallId)
    }
    for (const entry of entries) {
      const message = entry.model?.[0]
      if (!isObject(message) || message.role !== 'assistant' || !Array.isArray(message.content))
        continue
      for (const part of message.content) {
        if (!isObject(part) || part.type !== 'toolCall' || typeof part.name !== 'string') continue
        if (typeof part.id !== 'string' || answered.has(part.id)) continue
        const input = isObject(part.arguments) ? part.arguments : {}
        const asks = asksOf(part.name, input)
        if (asks)
          out.said.push({ type: 'tool_call', callId: part.id, tool: part.name, input, asks })
      }
    }
  }

  /** The partial answer, as it grows: only what was added since the last look. */
  private delta(live: Record<string, unknown>, out: Step): void {
    const generation = isObject(live.generation) ? live.generation : null
    const message = generation && isObject(generation.message) ? generation.message : null
    const text = message ? textOf(message.content) : ''
    if (text.length > this.partial.length && text.startsWith(this.partial)) {
      out.said.push({ type: 'message_delta', text: text.slice(this.partial.length) })
    }
    this.partial = text
    // After the words it follows: they are whole now, and whoever draws them may say so.
    const content = message && Array.isArray(message.content) ? message.content : []
    const call = callIn(content)
    if (call && call.key !== this.calling) {
      out.said.push({ type: 'writing', tool: call.tool })
      this.calling = call.key
    } else if (
      this.calling !== '' &&
      !content.some((part) => isObject(part) && part.type === 'toolCall')
    ) {
      // Begun again, its calls gone with what was written of them.
      out.said.push({ type: 'writing', tool: null })
      this.calling = ''
    }
  }

  private entry(entry: ViewEntry, at: number, out: Step): void {
    const message = entry.model?.[0]
    if (!isObject(message)) {
      if (entry.kind === 'pi.compaction') out.said.push({ type: 'compacted' })
      return
    }
    if (entry.kind === 'pi.compaction') {
      out.said.push({ type: 'compacted' })
      return
    }
    if (message.role === 'user') {
      const text = withoutSkill(textOf(message.content))
      if (text) {
        out.sent.push(text)
      }
      return
    }
    if (message.role === 'assistant') {
      this.answer(message, at, out)
      return
    }
    if (message.role === 'toolResult') {
      const callId = typeof message.toolCallId === 'string' ? message.toolCallId : entry.id
      const result = resultSaid(message)
      const ok = message.isError !== true
      const summary = result.length > 500 ? `${result.slice(0, 499)}…` : result
      const fault = faultOf(entry.data)
      const tool = typeof message.toolName === 'string' ? message.toolName : undefined
      out.said.push({
        type: 'tool_result',
        callId,
        ok,
        summary,
        ...(fault ? { fault: { ...fault, ...(tool ? { tool } : {}) } } : {}),
      })
    }
  }

  private answer(message: Record<string, unknown>, at: number, out: Step): void {
    const content = Array.isArray(message.content) ? message.content : []
    const calls: Step['said'] = []
    let text = ''
    for (const part of content) {
      if (!isObject(part)) continue
      if (part.type === 'text' && typeof part.text === 'string') text += part.text
      else if (part.type === 'toolCall' && typeof part.name === 'string') {
        const callId = typeof part.id === 'string' ? part.id : `${at}`
        const input = isObject(part.arguments) ? part.arguments : {}
        const writes = writesOf(part.name, input)
        const asks = asksOf(part.name, input)
        calls.push({
          type: 'tool_call',
          callId,
          tool: part.name,
          input,
          ...(writes ? { writes } : {}),
          // A question waits on a person until its result comes: not working meanwhile.
          ...(asks ? { asks } : {}),
        })
      }
    }
    // A message the partial already said in pieces is said whole too: `message` is what Tade keeps.
    // Before its calls: a call ends the words above it wherever they are drawn as they come, so the
    // whole said after one was drawn, and sent to a phone, a second time under it.
    if (text.trim()) {
      out.said.push({ type: 'message', text })
    }
    out.said.push(...calls)
    this.partial = ''
    this.calling = ''
    const provider = typeof message.provider === 'string' ? message.provider : ''
    const model = typeof message.model === 'string' ? message.model : ''
    const usage = isObject(message.usage) ? message.usage : null
    if (usage) {
      const input = num(usage.input)
      const output = num(usage.output)
      const cacheRead = num(usage.cacheRead)
      const cacheWrite = num(usage.cacheWrite)
      const tokens = num(usage.totalTokens) || input + output + cacheRead + cacheWrite
      const plan = SUBSCRIPTIONS.has(provider)
      // A plan has no price per turn: what pi-ai prices it at list is not money anybody paid.
      const cost = isObject(usage.cost) ? usage.cost : null
      const usd = plan ? 0 : num(cost?.total)
      out.said.push({
        type: 'usage',
        model: provider ? `${provider}/${model}` : model || null,
        ...(provider ? { provider } : {}),
        input,
        output,
        cacheRead,
        cacheWrite,
        tokens,
        usd,
        // Say both sides, not only the plan's: the fold must not mistake an
        // old key turn on a subscription account for part of that plan.
        plan,
        ...(plan
          ? {}
          : {
              // What a custom endpoint charges is known only where it says so itself.
              priced:
                cost?.totalFromProvider === true
                  ? ('exact' as const)
                  : provider === ENDPOINT
                    ? ('none' as const)
                    : ('estimate' as const),
            }),
      })
      const held = input + cacheRead + cacheWrite + output
      const size = this.opts.windowOf?.(provider, model) ?? null
      out.said.push({
        type: 'context',
        tokens: held || null,
        percent: size ? Math.min(100, Math.round((held / size) * 100)) : null,
      })
    }
    if (message.stopReason === 'error' && typeof message.errorMessage === 'string') {
      out.said.push({ type: 'problem', text: message.errorMessage })
      if (contentPolicyRefusal(message)) out.refusal = message.errorMessage
    }
    out.limits = limitsOf(message, at) ?? out.limits
  }
}
