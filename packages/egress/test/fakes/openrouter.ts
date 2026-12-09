import type { IncomingMessage, ServerResponse } from 'node:http'
import { blocksOf, countPrompt, errorBody, messages, type PromptCache } from './anthropic.ts'
import { type Fake, hash, json, serve, sse, tokens } from './common.ts'

// A stand-in for OpenRouter, by its documentation:
//
// - **The Anthropic Messages API under `/api`** (`/api/v1/messages`), let in
//   by `Authorization: Bearer`, not `x-api-key`.
// - **Sticky routing by session**: `session_id` in the body, else the
//   `x-session-id` header, at most 256 characters; the body wins. A session
//   stays on one provider, whose prompt cache it then reads. A request with no
//   session goes to whichever provider is free — a cold cache every time, so it
//   writes and never reads.
// - **What it charged, `usage.cost`**, in dollars. Which stream event carries it
//   on `/api/v1/messages` is not documented, so the fake can put it on
//   `message_start` or on `message_delta` (`costOn`), and the proxy must read
//   either.
// - **Response caching**: with `X-OpenRouter-Cache: true` on the request, a
//   repeat of the same request is answered from OpenRouter's own cache with the
//   same content, every token counter zero and `cost` zero, and the response
//   says `X-OpenRouter-Cache: HIT` (the first, `MISS`).
// - **Chat completions** (`/api/v1/chat/completions`), OpenAI's shape, for pi:
//   the provider caches a prefix by itself, `prompt_tokens` includes
//   `prompt_tokens_details.cached_tokens`, and `cost` rides on the usage on the
//   last chunk.

/** Dollars per million tokens the fake charges, by the model's own name. */
const RATES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'anthropic/claude-sonnet-5.5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'anthropic/claude-haiku-5.5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'deepseek/deepseek-v4': { input: 0.3, output: 1.2, cacheRead: 0.03, cacheWrite: 0 },
}

function costOf(
  model: string,
  c: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  const r = RATES[model] ?? { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }
  return (
    (c.input * r.input +
      c.output * r.output +
      c.cacheRead * r.cacheRead +
      c.cacheWrite * r.cacheWrite) /
    1_000_000
  )
}

function sessionOf(
  req: IncomingMessage,
  body: Record<string, unknown>,
): { ok: true; session: string | null } | { ok: false; message: string } {
  const said = typeof body.session_id === 'string' ? body.session_id : req.headers['x-session-id']
  if (typeof said !== 'string' || said === '') return { ok: true, session: null }
  if (said.length > 256) return { ok: false, message: 'session_id is longer than 256 characters' }
  return { ok: true, session: said }
}

export interface OpenRouterFake extends Fake {}

export function fakeOpenRouter(options: {
  key: string
  reply?: string
  costOn?: 'start' | 'delta'
}): Promise<OpenRouterFake> {
  const answered = new Map<string, { status: number; type: string; body: string }>()
  const bearer = `Bearer ${options.key}`
  const admit = (req: IncomingMessage, body: Record<string, unknown>) => {
    if (req.headers.authorization !== bearer) {
      return {
        ok: false as const,
        status: 401,
        type: 'authentication_error',
        message: 'No auth credentials found',
      }
    }
    const s = sessionOf(req, body)
    if (!s.ok)
      return { ok: false as const, status: 400, type: 'invalid_request_error', message: s.message }
    return { ok: true as const, scope: s.session === null ? null : `${options.key}:${s.session}` }
  }
  const wantsResponseCache = (req: IncomingMessage) =>
    String(req.headers['x-openrouter-cache'] ?? '').toLowerCase() === 'true'
  const anthropicApi = messages({
    prefix: '/api',
    reply: options.reply,
    admit,
    extra: (c) => ({
      on: options.costOn ?? 'delta',
      usage: { cost: costOf(c.model, c) },
    }),
    before: (req, raw, res) => {
      if (!wantsResponseCache(req)) return false
      const hit = answered.get(hash([options.key, raw.toString('base64')]))
      if (!hit) return false
      res.writeHead(hit.status, { 'content-type': hit.type, 'x-openrouter-cache': 'HIT' })
      res.end(zeroed(hit.body))
      return true
    },
    after: (req, raw, sent, events) => {
      if (!wantsResponseCache(req)) return
      const body = events
        ? events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
        : JSON.stringify(sent)
      answered.set(hash([options.key, raw.toString('base64')]), {
        status: 200,
        type: events ? 'text/event-stream' : 'application/json',
        body,
      })
    },
  })
  const providerCache: PromptCache = { entries: new Map() }
  return serve((req, raw, res, now) => {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/api/v1/chat/completions') return chat(req, raw, res, now)
    if (wantsResponseCache(req) && path === '/api/v1/messages')
      res.setHeader('x-openrouter-cache', 'MISS')
    anthropicApi(req, raw, res, now)
  }, errorBody)

  function chat(req: IncomingMessage, raw: Buffer, res: ServerResponse, now: number) {
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw.toString('utf8'))
    } catch {
      return json(res, 400, { error: { message: 'the body is not JSON', code: 400 } })
    }
    const admitted = admit(req, body)
    if (!admitted.ok)
      return json(res, admitted.status, {
        error: { message: admitted.message, code: admitted.status },
      })
    const model = String(body.model ?? '')
    // The provider caches every prefix it has seen by itself: each message is a
    // mark, and nothing is charged for writing.
    const blocks = blocksOf({ messages: body.messages }).map((b) => ({ ...b, mark: '5m' as const }))
    const counted = countPrompt(
      admitted.scope === null ? null : providerCache,
      blocks,
      model,
      now,
      admitted.scope ?? '',
    )
    const prompt = counted.input + counted.cacheRead + counted.cacheWrite
    const text = options.reply ?? 'ok'
    const output = tokens(text)
    const usage = {
      prompt_tokens: prompt,
      completion_tokens: output,
      total_tokens: prompt + output,
      prompt_tokens_details: { cached_tokens: counted.cacheRead },
      cost: costOf(model, {
        input: prompt - counted.cacheRead,
        output,
        cacheRead: counted.cacheRead,
        cacheWrite: 0,
      }),
    }
    const id = `gen-fake-${hash([now, raw.toString('base64')]).slice(0, 16)}`
    if (body.stream === true) {
      return sse(res, [
        {
          data: {
            id,
            object: 'chat.completion.chunk',
            model,
            choices: [{ index: 0, delta: { role: 'assistant', content: text } }],
          },
        },
        {
          data: {
            id,
            object: 'chat.completion.chunk',
            model,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          },
        },
        { data: { id, object: 'chat.completion.chunk', model, choices: [], usage } },
      ])
    }
    json(res, 200, {
      id,
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage,
    })
  }
}

/** A cached answer as OpenRouter serves it again: the same content, every counter and the cost zero. */
function zeroed(body: string): string {
  return body.replace(
    /"(input_tokens|output_tokens|cache_creation_input_tokens|cache_read_input_tokens|cost)":[0-9.e-]+/g,
    '"$1":0',
  )
}
