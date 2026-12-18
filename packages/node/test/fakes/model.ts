import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Fake, json, serve, sse } from '../../../egress/test/fakes/common.ts'

// A stand-in for the Anthropic Messages API that a boxed durable agent reaches through its box's
// way out: it lets in the node's key alone — so a test reads that the proxy attached it — or a
// subscription's token as a vendor's binary sends one (`Authorization: Bearer`), and
// answers by the conversation it is sent, as the old stand-in binaries answered by their prompt:
//
// - a line `run: <command>` in the newest thing the person said asks for one `bash` call of it;
// - a tool's result coming back is answered `done after <its first line>`;
// - anything else is answered `reply`; a request with no tools (a title, a summary) gets `A title`.
//
// Every request is kept as it arrived (`heard`), with its body read as JSON (`bodies`).

export interface ModelFake extends Fake {
  /** Every request's body, in order. */
  bodies(): Array<Record<string, unknown>>
}

type Block = { type?: string; text?: string; content?: unknown }
type Message = { role?: string; content?: unknown }

const blocksOf = (message: Message | undefined): Block[] =>
  typeof message?.content === 'string'
    ? [{ type: 'text', text: message.content }]
    : Array.isArray(message?.content)
      ? (message.content as Block[])
      : []

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? (content as Block[]).map((one) => one.text ?? '').join('\n')
      : ''

export function fakeModel(options: {
  key: string
  oauth?: string
  reply: string
}): Promise<ModelFake> {
  let n = 0
  const answer = (req: IncomingMessage, raw: Buffer, res: ServerResponse) => {
    const admitted =
      req.headers['x-api-key'] === options.key ||
      (options.oauth !== undefined && req.headers.authorization === `Bearer ${options.oauth}`)
    if (!admitted)
      return json(res, 401, {
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      })
    const body = JSON.parse(raw.toString('utf8')) as {
      model?: string
      stream?: boolean
      tools?: unknown[]
      messages?: Message[]
    }
    const main = Array.isArray(body.tools) && body.tools.length > 0
    // The newest message that says something: Pi Durable ends a request with an empty system one.
    const last = body.messages?.findLast((one) => one.role !== 'system')
    const result = blocksOf(last).find((one) => one.type === 'tool_result')
    const said = blocksOf(last)
      .filter((one) => one.type === 'text')
      .map((one) => one.text ?? '')
      .join('\n')
      .trim()
    const id = `msg_fake_${++n}`
    const tool = main && !result ? (/^run: (.+)$/m.exec(said)?.[1] ?? null) : null
    const text = !main
      ? 'A title'
      : result
        ? `done after ${textOf(result.content).split('\n')[0]}`
        : options.reply
    // Asked for no stream, the whole message as one body: what a vendor's binary reads in the tests.
    if (body.stream !== true && !tool)
      return json(res, 200, {
        id,
        type: 'message',
        role: 'assistant',
        model: body.model ?? 'claude-fake',
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 12, output_tokens: 7 },
      })
    const start = {
      event: 'message_start',
      data: {
        type: 'message_start',
        message: {
          id,
          type: 'message',
          role: 'assistant',
          model: body.model ?? 'claude-fake',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        },
      },
    }
    const block = tool
      ? [
          {
            event: 'content_block_start',
            data: {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'bash', input: {} },
            },
          },
          {
            event: 'content_block_delta',
            data: {
              type: 'content_block_delta',
              index: 0,
              delta: {
                type: 'input_json_delta',
                partial_json: JSON.stringify({ command: tool, description: 'As asked' }),
              },
            },
          },
        ]
      : [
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
        ]
    sse(res, [
      start,
      ...block,
      { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
      {
        event: 'message_delta',
        data: {
          type: 'message_delta',
          delta: { stop_reason: tool ? 'tool_use' : 'end_turn' },
          usage: { output_tokens: 7 },
        },
      },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ])
  }
  return serve(answer, (type, message) => ({ type: 'error', error: { type, message } })).then(
    (fake) => ({
      ...fake,
      bodies: () => fake.heard.map((one) => JSON.parse(one.body.toString('utf8') || '{}')),
    }),
  )
}

/** What the person said in a request's newest message, or its tool result's first line. */
export function lastSaid(body: Record<string, unknown>): string {
  const last = (body.messages as Message[] | undefined)?.findLast((one) => one.role !== 'system')
  return blocksOf(last)
    .map((one) => (one.type === 'tool_result' ? textOf(one.content) : (one.text ?? '')))
    .join('\n')
}
