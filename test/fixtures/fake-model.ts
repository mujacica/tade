import { writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

// A scripted OpenAI-compatible model server, so tests can drive a REAL agent
// deterministically with no network and no credentials. It answers once with a
// tool call, then with a final message.

export interface FakeModelOptions {
  /** The tool the model asks for on its first reply. Omit for a plain answer. */
  tool?: { name: string; arguments: Record<string, unknown> }
  /**
   * Instead of `tool`, one call after another: which comes next is read off how many answers to
   * calls the request carries, so a turn taken up again goes on where it was.
   */
  tools?: readonly { name: string; arguments: Record<string, unknown> }[]
  /**
   * What it says before that call, in the same message, streamed; the call follows once
   * `written` has settled, so a test can see the words drawn before the call is made.
   */
  before?: { text: string; written: () => Promise<void> }
  /** What it says once the tool result comes back. */
  finalText?: string
  /** Refuse every request with this status and body, as a provider does a request it will not route. */
  refuse?: { status: number; body: unknown }
  /**
   * Awaited before answering, so a test can have a turn that is still in
   * flight: what an agent being interrupted needs, and the one thing a
   * scripted model that answers instantly can never be.
   */
  hold?: () => Promise<void>
  /**
   * Which requests are the agent's own turn, for an agent that also asks the
   * model things on the side — a title, a summary — and lists its models
   * first: Grok does both. The tool call answers the first request this says
   * yes to, and every request still counts in `requests`. Absent: the first
   * request of all.
   */
  main?: (request: Record<string, unknown>) => boolean
  /**
   * What each streamed reply says it used, as a last chunk with no choices —
   * the shape an endpoint sends when asked for `stream_options.include_usage`.
   * Absent: streamed replies say nothing of it.
   */
  usage?: { prompt: number; completion: number; cached?: number }
}

export interface FakeModel {
  url: string
  /** Every request body the model received, so tests can see what it was told. */
  requests: Array<Record<string, unknown>>
  close(): Promise<void>
}

export async function startFakeModel(opts: FakeModelOptions = {}): Promise<FakeModel> {
  const requests: Array<Record<string, unknown>> = []
  const finalText = opts.finalText ?? 'All done.'
  /** How many of the agent's own turns have been asked for so far (`main`). */
  let mains = 0

  const server: Server = createServer((req, res) => {
    let body = ''
    // A request whose caller gave up mid-answer is not this server's problem:
    // writing to it fails, and an unhandled error would take the test down.
    res.on('error', () => {})
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      void answer()
    })

    async function answer(): Promise<void> {
      let request: Record<string, unknown>
      try {
        request = JSON.parse(body) as Record<string, unknown>
      } catch {
        request = { unparseable: body }
      }
      requests.push(request)
      const own = opts.main ? opts.main(request) : true
      if (own) mains += 1
      if (opts.hold) {
        await opts.hold()
        // Whoever was waiting has gone: there is nobody to answer.
        if (res.writableEnded || res.destroyed) return
      }
      if (opts.refuse) {
        res.writeHead(opts.refuse.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(opts.refuse.body))
        return
      }
      const said = Array.isArray(request.messages) ? (request.messages as { role?: string }[]) : []
      const answers = said.filter((one) => one.role === 'tool').length
      // A request that offers no tools is a question on the side, never the turn.
      const offered = Array.isArray(request.tools) && request.tools.length > 0
      const tool = opts.tools ? (offered ? opts.tools[answers] : undefined) : opts.tool
      const first =
        tool !== undefined &&
        (opts.tools !== undefined || (opts.main ? own && mains === 1 : requests.length === 1))
      const toolCall = tool
        ? [
            {
              index: 0,
              id: `call_${opts.tools ? answers + 1 : 1}`,
              type: 'function',
              function: {
                name: tool.name,
                arguments: JSON.stringify(tool.arguments),
              },
            },
          ]
        : []

      if (!/"stream"\s*:\s*true/.test(body)) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id: 'chatcmpl-1',
            object: 'chat.completion',
            model: 'fake',
            choices: [
              {
                index: 0,
                message: first
                  ? { role: 'assistant', content: null, tool_calls: toolCall }
                  : { role: 'assistant', content: finalText },
                finish_reason: first ? 'tool_calls' : 'stop',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        )
        return
      }

      const chunks: Record<string, unknown>[] = first
        ? [
            { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: toolCall } }] },
            { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
          ]
        : [
            { choices: [{ index: 0, delta: { role: 'assistant', content: finalText } }] },
            { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          ]
      if (opts.usage) {
        const { prompt, completion, cached = 0 } = opts.usage
        chunks.push({
          choices: [],
          usage: {
            prompt_tokens: prompt,
            completion_tokens: completion,
            total_tokens: prompt + completion,
            prompt_tokens_details: { cached_tokens: cached },
          },
        })
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const write = (chunk: Record<string, unknown>) =>
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-1',
            object: 'chat.completion.chunk',
            model: 'fake',
            ...chunk,
          })}\n\n`,
        )
      if (first && opts.before) {
        write({
          choices: [{ index: 0, delta: { role: 'assistant', content: opts.before.text } }],
        })
        await opts.before.written()
      }
      for (const chunk of chunks) write(chunk)
      res.write('data: [DONE]\n\n')
      res.end()
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** Write a pi extension that points a provider at the fake model. */
export function writeProviderExtension(dir: string): string {
  const path = join(dir, 'fake-provider.ts')
  writeFileSync(
    path,
    `export default function (pi: any) {
  pi.registerProvider('tade-test', {
    name: 'Tade Test',
    baseUrl: process.env.TADE_TEST_BASE_URL,
    apiKey: 'test-key',
    api: 'openai-completions',
    models: [
      {
        id: 'fake',
        name: 'Fake',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 4096,
      },
    ],
  })
}
`,
  )
  return path
}
