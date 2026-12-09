import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Fake, hash, json, serve, sse, tokens } from './common.ts'

// A stand-in for the OpenAI Responses API (`/v1/responses`), which Codex
// speaks, by its documentation:
//
// - **Automatic prompt caching**: a prompt of 1,024 tokens or more has its
//   longest previously seen prefix read from the cache, in steps of 128
//   tokens; nothing is marked and nothing is charged for writing.
// - **Usage** on `response.completed` (streamed) or the body: `input_tokens`
//   *including* `input_tokens_details.cached_tokens`, and `output_tokens`.
// - Let in by `Authorization: Bearer`; an error is `{error: {message, type, param, code}}`.

export interface OpenAiFake extends Fake {}

function errorBody(type: string, message: string) {
  return { error: { message, type, param: null, code: null } }
}

/** Every input item as text, in order: what a prefix is made of. */
function itemsOf(body: Record<string, unknown>): string[] {
  const out: string[] = []
  if (typeof body.instructions === 'string') out.push(`instructions:${body.instructions}`)
  for (const tool of (body.tools as unknown[]) ?? []) out.push(JSON.stringify(tool))
  const input = body.input
  if (typeof input === 'string') out.push(input)
  else for (const item of (input as unknown[]) ?? []) out.push(JSON.stringify(item))
  return out
}

export function fakeOpenAi(options: { key: string; reply?: string }): Promise<OpenAiFake> {
  const seen = new Set<string>()
  return serve((req: IncomingMessage, raw: Buffer, res: ServerResponse, now: number) => {
    const path = (req.url ?? '').split('?')[0]
    if (req.method !== 'POST' || path !== '/v1/responses')
      return json(res, 404, errorBody('invalid_request_error', `no ${path} here`))
    if (req.headers.authorization !== `Bearer ${options.key}`) {
      return json(res, 401, errorBody('invalid_request_error', 'Incorrect API key provided'))
    }
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw.toString('utf8'))
    } catch {
      return json(res, 400, errorBody('invalid_request_error', 'the body is not JSON'))
    }
    const model = String(body.model ?? '')
    const items = itemsOf(body)
    const sizes = items.map(tokens)
    const total = sizes.reduce((n, s) => n + s, 0)
    let cached = 0
    let upTo = 0
    for (let i = 0; i < items.length; i++) {
      upTo += sizes[i] as number
      const key = hash([options.key, model, items.slice(0, i + 1)])
      if (seen.has(key) && upTo >= 1024) cached = upTo
      seen.add(key)
    }
    cached = total >= 1024 ? Math.floor(cached / 128) * 128 : 0
    const text = options.reply ?? 'ok'
    const output = tokens(text)
    const id = `resp_fake_${hash([now, raw.toString('base64')]).slice(0, 16)}`
    const response = {
      id,
      object: 'response',
      created_at: Math.floor(now / 1000),
      status: 'completed',
      model,
      output: [
        {
          type: 'message',
          id: `msg_${id}`,
          status: 'completed',
          role: 'assistant',
          content: [{ type: 'output_text', text, annotations: [] }],
        },
      ],
      usage: {
        input_tokens: total,
        input_tokens_details: { cached_tokens: cached },
        output_tokens: output,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: total + output,
      },
    }
    if (body.stream === true) {
      return sse(res, [
        {
          event: 'response.created',
          data: {
            type: 'response.created',
            response: { ...response, status: 'in_progress', output: [], usage: null },
          },
        },
        {
          event: 'response.output_text.delta',
          data: {
            type: 'response.output_text.delta',
            item_id: `msg_${id}`,
            output_index: 0,
            content_index: 0,
            delta: text,
          },
        },
        { event: 'response.completed', data: { type: 'response.completed', response } },
      ])
    }
    json(res, 200, response)
  }, errorBody)
}
