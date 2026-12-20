// What a model call used, read out of the response as it streams past the
// proxy. It never changes a byte: it keeps a copy of what it needs (up to a
// bound) and reads it when the response has ended.
//
// Three shapes, one answer. **Anthropic Messages** (and OpenRouter's, which is
// the same API): `usage` on `message_start` and again on `message_delta`, or
// on a JSON body; `input_tokens` counts only what was neither read from nor
// written to the cache. **OpenAI chat completions** (OpenRouter's, for pi):
// `usage` on the last chunk, `prompt_tokens` *including*
// `prompt_tokens_details.cached_tokens`. **OpenAI Responses** (Codex):
// `response.usage` on `response.completed`, `input_tokens` *including*
// `input_tokens_details.cached_tokens`. Each becomes Tade's four counts, where
// input is what was billed at the input rate.
//
// OpenRouter adds what it charged, `usage.cost`, and does not document which
// stream event carries it on `/api/v1/messages`, so it is read from whichever
// usage object has it (egress spike). It is the provider's bill, so the proxy
// records it as the call's exact price in place of a list price, never beside
// one added to it (`providerUsd`).

export type UsageShape = 'anthropic' | 'openai-chat' | 'openai-responses'

export interface CallUsage {
  /** The model the response says answered, where it says one. */
  model: string | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** What the provider says it charged, where it says: never added to Tade's own figure. */
  providerUsd: number | null
}

/** How much of a response is kept for reading: more than any usage needs, less than a runaway stream. */
export const KEPT_MOST = 8 * 1024 * 1024

export interface UsageReader {
  push(chunk: Uint8Array): void
  /**
   * What the response said it used, or null where it said nothing a reader
   * could find. `decode` undoes the response's content encoding on the copy;
   * a copy that will not decode throws, because that is a look that failed.
   */
  done(decode?: (bytes: Buffer) => Buffer): CallUsage | null
}

export function usageReader(shape: UsageShape, contentType: string): UsageReader {
  const chunks: Uint8Array[] = []
  let kept = 0
  return {
    push(chunk) {
      if (kept >= KEPT_MOST) return
      chunks.push(chunk)
      kept += chunk.length
    },
    done(decode = (bytes) => bytes) {
      const text = new TextDecoder().decode(decode(Buffer.concat(chunks)))
      const events = contentType.includes('text/event-stream') ? sseData(text) : jsonBody(text)
      return readUsage(shape, events)
    },
  }
}

/** Each `data:` payload of a server-sent event stream that is JSON, in order. */
export function sseData(text: string): unknown[] {
  const out: unknown[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (data === '' || data === '[DONE]') continue
    try {
      out.push(JSON.parse(data))
    } catch (cause) {
      // A data line cut off by the bound on what is kept: the rest still reads.
      if (!(cause instanceof SyntaxError)) throw cause
    }
  }
  return out
}

function jsonBody(text: string): unknown[] {
  try {
    return [JSON.parse(text)]
  } catch (cause) {
    // A body that is not JSON says no usage, which is what the caller is told.
    if (!(cause instanceof SyntaxError)) throw cause
    return []
  }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function readUsage(shape: UsageShape, events: readonly unknown[]): CallUsage | null {
  if (shape === 'anthropic') return anthropic(events)
  if (shape === 'openai-chat') return openaiChat(events)
  return openaiResponses(events)
}

function blank(): CallUsage {
  return { model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, providerUsd: null }
}

function cost(u: CallUsage, usage: Obj): void {
  const said = num(usage.cost)
  if (said !== null) u.providerUsd = said
}

function anthropic(events: readonly unknown[]): CallUsage | null {
  const u = blank()
  let seen = false
  const take = (usage: Obj | null) => {
    if (!usage) return
    seen = true
    // Each later object restates what it carries: message_delta's counts are
    // the totals so far, not increments.
    u.input = num(usage.input_tokens) ?? u.input
    u.output = num(usage.output_tokens) ?? u.output
    u.cacheRead = num(usage.cache_read_input_tokens) ?? u.cacheRead
    u.cacheWrite = num(usage.cache_creation_input_tokens) ?? u.cacheWrite
    cost(u, usage)
  }
  for (const e of events) {
    const event = obj(e)
    if (!event) continue
    if (event.type === 'message_start') {
      const message = obj(event.message)
      if (typeof message?.model === 'string') u.model = message.model
      take(obj(message?.usage))
    } else if (event.type === 'message_delta') {
      take(obj(event.usage))
    } else if (event.type === 'message' || 'usage' in event) {
      if (typeof event.model === 'string') u.model = event.model
      take(obj(event.usage))
    }
  }
  return seen ? u : null
}

function openaiChat(events: readonly unknown[]): CallUsage | null {
  const u = blank()
  let seen = false
  for (const e of events) {
    const event = obj(e)
    if (!event) continue
    if (typeof event.model === 'string') u.model = event.model
    const usage = obj(event.usage)
    if (!usage) continue
    seen = true
    const prompt = num(usage.prompt_tokens) ?? 0
    const details = obj(usage.prompt_tokens_details)
    const cached = num(details?.cached_tokens) ?? 0
    const written = num(details?.cache_write_tokens) ?? 0
    u.cacheRead = cached
    u.cacheWrite = written
    u.input = Math.max(0, prompt - cached - written)
    u.output = num(usage.completion_tokens) ?? 0
    cost(u, usage)
  }
  return seen ? u : null
}

function openaiResponses(events: readonly unknown[]): CallUsage | null {
  for (const e of [...events].reverse()) {
    const event = obj(e)
    if (!event) continue
    // Streamed: `response.completed` (or `.incomplete`, `.failed`) carries the
    // whole response; a JSON body is the response itself.
    const response =
      event.type && String(event.type).startsWith('response.') ? obj(event.response) : event
    const usage = obj(response?.usage)
    if (!usage) continue
    const u = blank()
    if (typeof response?.model === 'string') u.model = response.model
    const input = num(usage.input_tokens) ?? 0
    const cached = num(obj(usage.input_tokens_details)?.cached_tokens) ?? 0
    // OpenAI charges nothing to write its cache, so there is no write count.
    u.cacheRead = cached
    u.input = Math.max(0, input - cached)
    u.output = num(usage.output_tokens) ?? 0
    cost(u, usage)
    return u
  }
  return null
}

/** Whether a call used nothing at all — a response-cache hit, whose counters are zero. */
export function usedNothing(u: CallUsage): boolean {
  return u.input === 0 && u.output === 0 && u.cacheRead === 0 && u.cacheWrite === 0
}
