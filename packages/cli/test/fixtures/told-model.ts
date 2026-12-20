import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// A scripted Anthropic Messages server for a real Pi Durable agent, driven by the words it is
// told: what a stand-in agent once did with the words typed into it, done here by the agent's
// model, so the agent itself — its lane, its tools, its box — is the real one. It keeps nothing
// between requests: what it answers is read off the conversation it is sent.
//
// The newest words the agent was told decide its next step:
//
//   call <tool> <json>  — that tool, with that input
//   skill <name>        — a bash command that reads the skill it was given, and tries to write to it
//   ask                 — `tade_ask`: which colour the button should be, red or blue
//   commit              — a bash command that writes a file and commits it on its branch
//   finish              — `tade_done`
//   anything else       — a bash command that says where it works, on which branch, at which commit
//
// Once a tool has answered, it says it is done. Anything that is not the agent's own turn (no tools
// offered: a title, a summary) is answered in a word.

export interface ToldModel {
  url: string
  /** Every request body it was sent, in order. */
  requests: Array<Record<string, unknown>>
  /** The key each request came with (`x-api-key`), in the same order. */
  keys: Array<string | null>
  /** Every tool's answer in the newest request matching `pick`, by the call's tool name. */
  answers(
    pick: (request: Record<string, unknown>) => boolean,
  ): Array<{ tool: string; text: string; error: boolean }>
  close(): Promise<void>
}

interface Block {
  type?: string
  text?: string
  id?: string
  name?: string
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}
interface Message {
  role?: string
  content?: string | Block[]
}

const blocksOf = (message: Message | undefined): Block[] =>
  typeof message?.content === 'string'
    ? [{ type: 'text', text: message.content }]
    : (message?.content ?? [])

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((one: Block) => (one.type === 'text' ? (one.text ?? '') : '')).join('')
      : ''

/** The system prompt, as one string, however it was sent. */
function systemOf(request: Record<string, unknown>): string {
  return textOf(request.system)
}

/** The step the newest words ask for: a tool and its input, or words. */
function stepFor(
  words: string,
  system: string,
): { tool: string; input: Record<string, unknown> } | { text: string } {
  const called = /\bcall (\w+) (\{.*\})/s.exec(words)
  if (called) return { tool: called[1] as string, input: JSON.parse(called[2] as string) }
  const skill = /\bskill (\S+)/.exec(words)
  if (skill) {
    // Where the skill is, as the agent was told it: `- <name>: <description> (<path>)`.
    const path = new RegExp(`- ${skill[1]}: [^\\n]*\\((/[^)]+)\\)`).exec(system)?.[1] ?? '/nowhere'
    return {
      tool: 'bash',
      input: {
        command: `cat '${path}'; if (echo changed >> '${path}') 2>/dev/null; then echo skill-writable:yes; else echo skill-writable:no; fi`,
        description: 'Read the skill',
      },
    }
  }
  if (/\bask\b/.test(words)) {
    return {
      tool: 'tade_ask',
      input: { question: 'Which colour should the button be?', options: ['red', 'blue'] },
    }
  }
  if (/\bcommit\b/.test(words)) {
    return {
      tool: 'bash',
      input: {
        command:
          "echo 'made in a box' > from-the-box.txt && git add from-the-box.txt && git commit --quiet -m 'From the box' && echo committed:$(git rev-parse HEAD)",
        description: 'Commit a file',
      },
    }
  }
  if (/\bfinish\b/.test(words)) return { tool: 'tade_done', input: { summary: 'bye' } }
  return {
    tool: 'bash',
    input: {
      command:
        'echo cwd:$(pwd); echo branch:$(git rev-parse --abbrev-ref HEAD); echo head:$(git rev-parse HEAD)',
      description: 'Say where it works',
    },
  }
}

export async function startToldModel(): Promise<ToldModel> {
  const requests: Array<Record<string, unknown>> = []
  const keys: Array<string | null> = []
  let n = 0

  const server: Server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      if (!req.url?.includes('/v1/messages') || req.url.includes('/count_tokens')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end('{}')
        return
      }
      let request: Record<string, unknown> = {}
      try {
        request = JSON.parse(body)
      } catch {
        // answered anyway: a test should see the failure, not a hang
      }
      requests.push(request)
      const key = req.headers['x-api-key']
      keys.push(typeof key === 'string' ? key : null)
      const messages = (request.messages as Message[] | undefined) ?? []
      const main = Array.isArray(request.tools) && request.tools.length > 0
      // The newest of what it was sent, past anything after it that is not a person's or a tool's.
      const last = messages.findLast((one) => one.role === 'user')
      const answered = blocksOf(last).some((one) => one.type === 'tool_result')
      const step = !main
        ? { text: 'A title' }
        : answered
          ? { text: 'Done.' }
          : stepFor(
              blocksOf(last)
                .map((one) => (one.type === 'text' ? (one.text ?? '') : ''))
                .join('\n'),
              systemOf(request),
            )
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (type: string, data: Record<string, unknown>) =>
        res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      send('message_start', {
        message: {
          id: `msg_told_${++n}`,
          type: 'message',
          role: 'assistant',
          model: request.model ?? 'claude-told',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        },
      })
      if ('tool' in step) {
        send('content_block_start', {
          index: 0,
          content_block: { type: 'tool_use', id: `toolu_told_${n}`, name: step.tool, input: {} },
        })
        send('content_block_delta', {
          index: 0,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.input) },
        })
        send('content_block_stop', { index: 0 })
        send('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } })
      } else {
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
        send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: step.text } })
        send('content_block_stop', { index: 0 })
        send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } })
      }
      send('message_stop', {})
      res.end()
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    keys,
    answers(pick) {
      const newest = requests.findLast(pick)
      const messages = (newest?.messages as Message[] | undefined) ?? []
      const names = new Map<string, string>()
      for (const one of messages.flatMap(blocksOf)) {
        if (one.type === 'tool_use' && one.id) names.set(one.id, one.name ?? '')
      }
      return messages
        .flatMap(blocksOf)
        .filter((one) => one.type === 'tool_result')
        .map((one) => ({
          tool: names.get(one.tool_use_id ?? '') ?? '',
          text: textOf(one.content),
          error: one.is_error === true,
        }))
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
