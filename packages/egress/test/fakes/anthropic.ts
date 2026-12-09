import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Fake, hash, json, serve, sse, tokens } from './common.ts'

// A stand-in for the Anthropic Messages API, applying its documented rules:
//
// - **Prompt caching**: the prompt is tools, then system, then messages, and a
//   `cache_control` on a block marks the prefix up to and including it. A
//   request reads the longest marked prefix already cached and writes the
//   prefix up to its last mark; what follows the last mark is input. Below the
//   model's minimum (1,024 tokens, 2,048 for Haiku) nothing is cached. A
//   prefix lives five minutes, or an hour with `ttl: "1h"`, from its last use.
// - **Usage**: `input_tokens` (after the last mark), `cache_creation_input_tokens`,
//   `cache_read_input_tokens` and `output_tokens`, on `message_start` and the
//   final `output_tokens` on `message_delta` when streamed, on the body when not.
// - **Errors**: `{type: "error", error: {type, message}}`; a missing or wrong
//   `x-api-key` is a 401 `authentication_error`.
// - `count_tokens` answers `{input_tokens}`.
//
// `openrouter.ts` uses the same machinery with OpenRouter's differences.

export interface Block {
  text: string
  mark: null | '5m' | '1h'
}

/** The prompt as the cache sees it: every block in order, each with its mark. */
export function blocksOf(body: Record<string, unknown>): Block[] {
  const out: Block[] = []
  const take = (block: unknown) => {
    const b = (block ?? {}) as Record<string, unknown>
    const { cache_control, ...rest } = b
    const cc = cache_control as { ttl?: string } | undefined
    out.push({ text: JSON.stringify(rest), mark: cc ? (cc.ttl === '1h' ? '1h' : '5m') : null })
  }
  for (const tool of (body.tools as unknown[]) ?? []) take(tool)
  const system = body.system
  if (typeof system === 'string') take({ type: 'text', text: system })
  else for (const b of (system as unknown[]) ?? []) take(b)
  for (const message of (body.messages as { role: string; content: unknown }[]) ?? []) {
    if (typeof message.content === 'string')
      take({ role: message.role, type: 'text', text: message.content })
    else
      for (const b of (message.content as unknown[]) ?? [])
        take({ role: message.role, ...(b as object) })
  }
  return out
}

export interface PromptCache {
  /** Prefix hash → when it stops being there. */
  entries: Map<string, number>
}

export interface Counted {
  input: number
  cacheRead: number
  cacheWrite: number
}

/** What one request reads and writes, by the rules above; the cache is updated. */
export function countPrompt(
  cache: PromptCache | null,
  blocks: Block[],
  model: string,
  now: number,
  scope: string,
): Counted {
  const sizes = blocks.map((b) => tokens(b.text))
  const upTo = (i: number) => sizes.slice(0, i + 1).reduce((n, s) => n + s, 0)
  const total = upTo(blocks.length - 1)
  const marks = blocks.flatMap((b, i) => (b.mark ? [i] : []))
  const least = /haiku/.test(model) ? 2048 : 1024
  const lastMark = marks.at(-1)
  if (cache === null || lastMark === undefined || upTo(lastMark) < least) {
    return { input: total, cacheRead: 0, cacheWrite: 0 }
  }
  const key = (i: number) => hash([scope, model, blocks.slice(0, i + 1).map((b) => b.text)])
  let read = -1
  for (const i of [...marks].reverse()) {
    const until = cache.entries.get(key(i))
    if (until !== undefined && until > now && upTo(i) >= least) {
      read = i
      break
    }
  }
  const life = (i: number) => (blocks[i]?.mark === '1h' ? 3_600_000 : 300_000)
  // A hit refreshes the prefix it read; the write is the prefix to the last mark.
  if (read >= 0) cache.entries.set(key(read), now + life(read))
  const cacheRead = read >= 0 ? upTo(read) : 0
  let cacheWrite = 0
  if (read !== lastMark) {
    cache.entries.set(key(lastMark), now + life(lastMark))
    cacheWrite = upTo(lastMark) - cacheRead
  }
  return { input: total - upTo(lastMark), cacheRead, cacheWrite }
}

export interface MessagesOptions {
  /** What every answer says. */
  reply?: string
  /** How the request is let in, and the cache's scope: an Anthropic key, OpenRouter's bearer and session. */
  admit: (
    req: IncomingMessage,
    body: Record<string, unknown>,
  ) =>
    | { ok: true; scope: string | null }
    | { ok: false; status: number; type: string; message: string }
  /** Anything a provider adds to a usage object, and where: OpenRouter's `cost`. */
  extra?: (
    counted: Counted & { output: number; model: string },
  ) => { on: 'start' | 'delta' | 'body'; usage: Record<string, unknown> } | null
  /** Before anything else: a whole answer of its own, for OpenRouter's response cache. */
  before?: (req: IncomingMessage, raw: Buffer, res: ServerResponse) => boolean
  after?: (req: IncomingMessage, raw: Buffer, sent: unknown, events: unknown[] | null) => void
  prefix?: string
}

export function errorBody(type: string, message: string) {
  return { type: 'error', error: { type, message } }
}

/** The Messages API's answering, for a server at `prefix`. */
export function messages(opts: MessagesOptions) {
  const cache: PromptCache = { entries: new Map() }
  const prefix = opts.prefix ?? ''
  return (req: IncomingMessage, raw: Buffer, res: ServerResponse, now: number) => {
    const path = (req.url ?? '').split('?')[0]
    if (req.method !== 'POST' || !path?.startsWith(`${prefix}/v1/messages`)) {
      return json(res, 404, errorBody('not_found_error', `no ${req.method} ${path} here`))
    }
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw.toString('utf8'))
    } catch {
      return json(res, 400, errorBody('invalid_request_error', 'the body is not JSON'))
    }
    const admitted = opts.admit(req, body)
    if (!admitted.ok) return json(res, admitted.status, errorBody(admitted.type, admitted.message))
    if (opts.before?.(req, raw, res)) return
    const model = String(body.model ?? '')
    const blocks = blocksOf(body)
    if (path === `${prefix}/v1/messages/count_tokens`) {
      return json(res, 200, { input_tokens: blocks.reduce((n, b) => n + tokens(b.text), 0) })
    }
    const counted = countPrompt(
      admitted.scope === null ? null : cache,
      blocks,
      model,
      now,
      admitted.scope ?? '',
    )
    const text = opts.reply ?? 'ok'
    const output = tokens(text)
    const extra = opts.extra?.({ ...counted, output, model }) ?? null
    const startUsage = {
      input_tokens: counted.input,
      cache_creation_input_tokens: counted.cacheWrite,
      cache_read_input_tokens: counted.cacheRead,
      output_tokens: 1,
      ...(extra?.on === 'start' ? extra.usage : {}),
    }
    const id = `msg_fake_${hash([now, raw.toString('base64')]).slice(0, 20)}`
    if (body.stream === true) {
      const events = [
        {
          event: 'message_start',
          data: {
            type: 'message_start',
            message: {
              id,
              type: 'message',
              role: 'assistant',
              model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: startUsage,
            },
          },
        },
        {
          event: 'content_block_start',
          data: {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          },
        },
        {
          event: 'content_block_delta',
          data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        },
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
        {
          event: 'message_delta',
          data: {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { output_tokens: output, ...(extra?.on === 'delta' ? extra.usage : {}) },
          },
        },
        { event: 'message_stop', data: { type: 'message_stop' } },
      ]
      sse(res, events)
      opts.after?.(
        req,
        raw,
        null,
        events.map((e) => e.data),
      )
      return
    }
    const sent = {
      id,
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: {
        ...startUsage,
        output_tokens: output,
        ...(extra && extra.on !== 'start' ? extra.usage : {}),
      },
    }
    json(res, 200, sent)
    opts.after?.(req, raw, sent, null)
  }
}

export interface AnthropicFake extends Fake {}

/**
 * The Anthropic API at `/v1`, letting in `key` alone — and, given `oauth`, a
 * subscription's token too, which Claude Code sends as a bearer
 * (`Authorization: Bearer <token>`) rather than as `x-api-key`.
 */
export function fakeAnthropic(options: {
  key: string
  oauth?: string
  reply?: string
}): Promise<AnthropicFake> {
  return serve(
    messages({
      reply: options.reply,
      admit: (req) =>
        req.headers['x-api-key'] === options.key
          ? { ok: true, scope: options.key }
          : options.oauth && req.headers.authorization === `Bearer ${options.oauth}`
            ? { ok: true, scope: options.oauth }
            : {
                ok: false,
                status: 401,
                type: 'authentication_error',
                message: 'invalid x-api-key',
              },
    }),
    errorBody,
  )
}
