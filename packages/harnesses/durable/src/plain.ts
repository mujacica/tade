import {
  type AssistantMessage,
  type AssistantMessageEvent,
  collapseSystemMessages,
  type Message,
  type Models,
  type SystemMessage,
  type Tool,
} from '@earendil-works/pi-ai'
import {
  AWAY_WORDS,
  isFullPath,
  isInside,
  ownWords,
  readOwnWordsAgain,
  THEIR_WORDS,
} from '@tade/core'
import { inPlainWords, namesTade, OWN_TOOL, PLAIN_HERE, PLAIN_TOOL } from '@tade/core/plain-words'
import type { ToolSpec } from './tools.ts'

// Requests with Tade's name out of what Tade wrote in them (`WorkerExtras.plain`,
// no attribution), at the one door every request goes through: the `Models` a
// Harness is given.
//
// **Only on the way out, and undone on the way back.** The store keeps every
// message and every call under its real name, so a conversation begun before
// the setting resumes, one begun under it goes on after, and everything that
// reads a store reads what it always did. A tool offered as `room_done` is
// `tade_done` again before Pi Durable hears of the call.
//
// **Whose words each part is decides what is done to it.** A tool Tade
// declares is Tade's throughout. Instructions, what was said to the agent and
// what a tool of Tade's answered are mixed, so only sentences Tade's own source
// has are reworded (`own-words.ts`). The project's guide, a file, a command's
// output, a brokered server's words, the model's own and the person's are sent
// as they are. So are paths: a folder is where it is. Two files are Tade's own
// words where an agent reads them: a skill Tade ships, and a task's context.
//
// It takes out a name and says nothing in its place that is not so. Who the
// client is, its headers and its sign-in are not this file's.

/** Tools whose answer is what somebody else said or a file holds, never Tade's own sentences. */
const PASSES_ON: ReadonlySet<string> = new Set([
  'tade_ask',
  'tade_notes',
  'tade_read',
  'tade_search_said',
  'tade_server_read',
  'tade_terminal_read',
  'tade_terminal_search',
  'checks_log',
  'jev_grep',
])

/** The channel every machine has, where a line of Tade's names it: outside quotes. */
const PLACE = /("[^"\n]*")|((?:#|\bchannel:)tade-here\b)/g
const HERE = 'tade-here'
/** Tools of Tade's that hand over a page, an issue or a comment somebody else wrote, under a line of its own. */
const HANDS_OVER =
  /^(?:confluence_|knowledge_|notion_|sentry_|review_(?:show|threads|patch|examine|checks|findings)$|tade_intake)/

/** The two tools a boxed agent's prompt is handed the names of (`composeAgentPrompt`). */
const THROUGH =
  /(?<=(?:nobody reads it: write the document|and anything there they point at,) with )tade_(?:read|write)\b/g
/** Where a line was said (`whereSaid`), and where a thread agent's thread is (`composeChatPrompt`). */
const PLACED = /^(?:Said in the thread |- You are )[^\n]*$/gm
/** Why a background job ended, in words too few to be known as Tade's (`jobLine`, `jobEndedTell`). */
const CLOSED =
  /(?<=(?: · |: )stopped: )Tade closed(?= · |\. (?:It printed nothing|The end of what it printed))/g
/** What Pi Durable adds under a tool's output: the diagnostics Tade's hooks and tools left. */
const HARNESS_TAIL = /\n?<harness>\n(?:(?!<harness>)[\s\S])*<\/harness>$/
/** How the last of a list of what waits names the tool that decides it (`undecided.ts`). */
const DECIDED_WITH = /^(- .*\()(tade_[a-z_]+)(?=(?:, since [\d:]+)?\)$)/gm
/** Fields of a JSON answer that hold a name of Tade's own rather than anybody's word. */
const NAMING: ReadonlySet<string> = new Set([
  'about',
  'author',
  'by',
  'integration',
  'tool',
  'type',
])
/** And fields that hold what somebody said or wrote, whole. */
const SAYING: ReadonlySet<string> = new Set([
  ...['answer', 'asked', 'brief', 'context', 'decided', 'description', 'first', 'intent'],
  ...['intent_spoken', 'instructions', 'name', 'prompt', 'question', 'said', 'subject'],
  ...['summary', 'text', 'title', 'words'],
])
/** What `tade_updates` and `tade_updates_run` call Tade itself, beside the programs it runs. */
const ITSELF = 'control-room'
/** A task's context file, in Tade's home (`taskContextPath`). */
const CONTEXT_FILE = /\/projects\/[^/]+\/tasks\/[^/]+\/context\.md$/

/** What wraps a turn's own request to summarise a conversation (Pi Durable's `compaction.ts`). */
const SUMMARISED = /^<conversation>\n([\s\S]*)\n<\/conversation>\n/
const BLOCK = /\n\n(?=\[(?:User|Assistant|Assistant tool calls|Tool result)\]: )/

type Named = { name?: unknown; input?: unknown }
type Way = 'out' | 'back'
interface Carrier {
  message?: { content?: Named[] }
  projection?: { toolCalls?: Named[] }
}

export class PlainRequests {
  /** Lent tools that are not Tade's own words: a brokered server's, or an extension of the person's. */
  private readonly theirs: ReadonlySet<string>
  private readonly lent: ReadonlySet<string>
  /** Names offered in the last request, as the model knows them. */
  private real = new Map<string, string>()
  /** What each text came to in the last request, so a long history is reworded once. */
  private was = new Map<string, string>()
  private now = new Map<string, string>()

  /** Each call in the history, by its id: which tool, and what file it read. */
  private calls = new Map<string, { tool: string; path: string }>()
  /** The skill folders it was handed, and where it works: a skill there is the project's. */
  private readonly skills: readonly string[]
  private readonly cwd: string

  constructor(lent: readonly ToolSpec[], where: { skills: readonly string[]; cwd: string }) {
    readOwnWordsAgain()
    this.cwd = where.cwd
    this.skills = where.skills
    const theirs = lent.filter((one) => one.server !== undefined || one.theirs === true)
    this.theirs = new Set(theirs.map((one) => one.name))
    this.lent = new Set(lent.map((one) => one.name))
  }

  private ours(tool: string): boolean {
    return !this.theirs.has(tool) && (tool.startsWith(OWN_TOOL) || this.lent.has(tool))
  }

  /** What a tool is offered as. One name for one tool, whatever else is offered. */
  private offered(tool: string): string {
    if (!tool.startsWith(OWN_TOOL) || !this.ours(tool)) return tool
    const plain = `${PLAIN_TOOL}${tool.slice(OWN_TOOL.length)}`
    return this.lent.has(plain) ? `own_${plain}` : plain
  }

  /** The tool a name the model used is. */
  private called(name: string): string {
    const known = this.real.get(name)
    if (known) return known
    return name.startsWith(PLAIN_TOOL) && !this.lent.has(name)
      ? `${OWN_TOOL}${name.slice(PLAIN_TOOL.length)}`
      : name
  }

  private once(kind: string, text: string, work: (text: string) => string): string {
    if (!namesTade(text)) return text
    const key = `${kind}\0${text}`
    const said = this.now.get(key) ?? this.was.get(key) ?? work(text)
    this.now.set(key, said)
    return said
  }

  // --- on the way out

  out<T extends { messages: readonly Message[] }>(context: T): T {
    this.now = new Map()
    this.calls = new Map()
    for (const one of context.messages) {
      if (one.role !== 'assistant') continue
      for (const part of one.content) {
        if (part.type !== 'toolCall') continue
        const path = (part.arguments as { path?: unknown } | null)?.path
        this.calls.set(part.id, { tool: part.name, path: typeof path === 'string' ? path : '' })
      }
    }
    const messages = this.current(context.messages).map((one) => this.message(one))
    this.was = this.now
    return { ...context, messages }
  }

  /**
   * The history with instructions it was once given and no longer has left
   * out: what an older Tade told it is not in this one's source to be found.
   */
  private current(messages: readonly Message[]): readonly Message[] {
    const told = new Set<string>()
    for (const one of messages)
      if (one.role === 'system' && one.sections && 'instructions' in one.sections)
        told.add(one.sections.instructions ?? '')
    return told.size > 1
      ? collapseSystemMessages({
          messages: [...messages],
        } as Parameters<typeof collapseSystemMessages>[0]).messages
      : messages
  }

  private message(message: Message): Message {
    switch (message.role) {
      case 'system':
        return this.system(message)
      case 'user':
        return { ...message, content: this.texts(message.content, (text) => this.said(text)) }
      case 'toolResult': {
        const tool = message.toolName
        const { kind, work } = this.answers(tool, message.isError, message.toolCallId)
        return {
          ...message,
          toolName: this.offered(tool),
          content: this.texts(message.content, (text) => this.once(kind, text, work)),
        } as Message
      }
      case 'assistant':
        return this.renamed(message, 'out')
      default:
        return message
    }
  }

  /** Whose words a tool's answer is, and so what is done to it. */
  private answers(tool: string, failed: boolean, call?: string) {
    const path = call === undefined ? '' : (this.calls.get(call)?.path ?? '')
    if ((tool === 'read' || tool === 'tade_read') && this.isOwnFile(path))
      return { kind: 'file', work: (text: string) => passedOn(ownWords(text)) }
    if (tool === 'tade_updates')
      return {
        kind: 'updates',
        work: (text: string) => answered(text.replace(/("title": )"Tade"/g, `$1"${ITSELF}"`)),
      }
    // Only whole sentences of Tade's in those: the rest is what somebody wrote.
    if (this.ours(tool) && HANDS_OVER.test(tool) && !failed)
      return { kind: 'handed', work: (text: string) => passedOn(ownWords(text)) }
    return !this.ours(tool) || (PASSES_ON.has(tool) && !failed)
      ? { kind: 'passed', work: passedOn }
      : { kind: 'answer', work: answered }
  }

  private isOwnFile(path: string): boolean {
    if (path === '' || within(this.cwd, path)) return false
    return CONTEXT_FILE.test(path) || this.skills.some((folder) => within(folder, path))
  }

  private texts<C extends string | readonly { type: string }[]>(
    content: C,
    work: (text: string) => string,
  ): C {
    if (typeof content === 'string') return work(content) as C
    return content.map((part) =>
      part.type === 'text' ? { ...part, text: work((part as { text?: string }).text ?? '') } : part,
    ) as unknown as C
  }

  private system(message: SystemMessage): SystemMessage {
    const { sections } = message
    const told = (key: string) => {
      const text = sections?.[key]
      return typeof text === 'string' ? { [key]: this.once('told', text, ownText) } : {}
    }
    return {
      ...message,
      ...(sections
        ? { sections: { ...sections, ...told('instructions'), ...told('skills') } }
        : {}),
      ...(message.toolsAdded
        ? { toolsAdded: message.toolsAdded.map((one) => this.tool(one)) }
        : {}),
      ...(message.toolsRemoved
        ? {
            toolsRemoved: message.toolsRemoved.map((one) => ({
              ...one,
              name: this.offered(one.name),
            })),
          }
        : {}),
    }
  }

  private tool(tool: Tool): Tool {
    // Tade's own line about whose words they are may be in front of a server's.
    if (!this.ours(tool.name))
      return { ...tool, description: this.once('told', tool.description, ownWords) }
    const name = this.offered(tool.name)
    this.real.set(name, tool.name)
    return {
      ...tool,
      name,
      description: this.once('tool', tool.description, inPlainWords),
      parameters: described(tool.parameters) as Tool['parameters'],
    }
  }

  /** What was said to it: Tade's above the person's heading, and theirs under it as they said it. */
  private said(text: string): string {
    return this.once('said', text, (whole) => {
      if (SUMMARISED.test(whole)) return this.summarised(whole)
      const under = [THEIR_WORDS, AWAY_WORDS]
        .map((heading) => `\n${whole}`.indexOf(`\n${heading}\n`))
        .filter((at) => at >= 0)
      const at = under.length > 0 ? Math.min(...under) : whole.length
      return (
        ownText(whole.slice(0, at)).replace(
          DECIDED_WITH,
          (_, before: string, name: string) => before + this.offered(name),
        ) + whole.slice(at)
      )
    })
  }

  /** The conversation as one text to summarise, each part of it as it would be sent. */
  private summarised(whole: string): string {
    return whole.replace(SUMMARISED, (all, conversation: string) => {
      let calls: string[] = []
      const parts = conversation.split(BLOCK).map((part) => {
        const [, label = '', body = ''] = /^\[([^\]]+)\]: ([\s\S]*)$/.exec(part) ?? []
        if (label === 'User') return `[User]: ${this.said(body)}`
        if (label === 'Assistant tool calls') {
          const each = callsIn(body)
          calls = each.map((one) => one.slice(0, one.indexOf('(')))
          const plain = each.map(
            (one, at) => this.offered(calls[at] ?? '') + one.slice(one.indexOf('(')),
          )
          return `[${label}]: ${plain.join('; ')}`
        }
        if (label !== 'Tool result') return part
        return `[${label}]: ${this.answers(calls.shift() ?? '', false).work(body)}`
      })
      return all.replace(conversation, () => parts.join('\n\n'))
    })
  }

  // --- on the way back

  back(message: AssistantMessage): AssistantMessage {
    return this.renamed(message, 'back')
  }

  /** An answer with its calls under their other names, and the replay Claude Code's provider keeps of it. */
  private renamed(message: AssistantMessage, way: Way): AssistantMessage {
    if (!message.content.some((part) => part.type === 'toolCall')) return message
    const name = (was: string) => (way === 'out' ? this.offered(was) : this.called(was))
    const input = (tool: string, was: unknown) => {
      const real = way === 'out' ? tool : this.called(tool)
      return real.startsWith(OWN_TOOL) && this.ours(real) ? meant(was, way, real) : was
    }
    const each = <T extends Named>(list: readonly T[] | undefined): T[] | undefined =>
      list?.map((one) => {
        if (typeof one.name !== 'string') return one
        // The provider's own prefix stays in front of a tool's name.
        const [prefix = ''] = /^(?:mcp__pi__)?/.exec(one.name) ?? []
        const tool = one.name.slice(prefix.length)
        return { ...one, name: prefix + name(tool), input: input(tool, one.input) }
      })
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'toolCall'
          ? {
              ...part,
              name: name(part.name),
              arguments: input(part.name, part.arguments) as typeof part.arguments,
            }
          : part,
      ),
      ...(message.diagnostics
        ? {
            diagnostics: message.diagnostics.map((one) => {
              const carrier = (one.details as { carrier?: Carrier } | undefined)?.carrier
              if (!carrier) return one
              return {
                ...one,
                details: {
                  ...one.details,
                  carrier: {
                    ...carrier,
                    message: { ...carrier.message, content: each(carrier.message?.content) },
                    projection: {
                      ...carrier.projection,
                      toolCalls: each(carrier.projection?.toolCalls),
                    },
                  },
                },
              }
            }) as typeof message.diagnostics,
          }
        : {}),
    }
  }

  private call<T extends { name: string }>(call: T): T {
    return { ...call, name: this.called(call.name) }
  }

  event(event: AssistantMessageEvent): AssistantMessageEvent {
    if (event.type === 'done') return { ...event, message: this.back(event.message) }
    if (event.type === 'error') return { ...event, error: this.back(event.error) }
    // Arguments as they stream are only drawn: what runs is the whole message.
    const partial = this.back(event.partial)
    if (event.type !== 'toolcall_end') return { ...event, partial }
    return { ...event, partial, toolCall: this.call(event.toolCall) }
  }
}

/** Instructions, a list of skills, or what was said: Tade's sentences, and where it says a thread is. */
function ownText(text: string): string {
  return ownWords(text)
    .replace(THROUGH, inPlainWords)
    .replace(CLOSED, 'the control room closed')
    .replace(PLACED, placed)
}

function placed(line: string): string {
  return line.replace(PLACE, (all, quoted?: string) =>
    quoted ? all : all.replace(HERE, PLAIN_HERE),
  )
}

/** What a call to a tool of Tade's says, with the names Tade gives its own things as the other side has them. */
function meant(value: unknown, way: Way, tool: string): unknown {
  if (typeof value === 'string') {
    const [from, to] = way === 'out' ? [HERE, PLAIN_HERE] : [PLAIN_HERE, HERE]
    if (tool === 'tade_updates_run') {
      if (way === 'out' && value.toLowerCase() === 'tade') return ITSELF
      if (way === 'back' && value === ITSELF) return 'tade'
    }
    return value.replaceAll(from, to)
  }
  if (Array.isArray(value)) return value.map((one) => meant(one, way, tool))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, meant(one, way, tool)]))
}

/** Whether `path` is in `folder`. */
function within(folder: string, path: string): boolean {
  return folder === '' ? isFullPath(path) : isInside(path, folder)
}

/** A result none of whose words are Tade's but what was added under it. */
function passedOn(text: string): string {
  return text.replace(HARNESS_TAIL, (tail) => ownWords(tail, { all: true }))
}

/** What a tool of Tade's answered: its sentences, the tools it names, and its own names for things. */
function answered(text: string): string {
  const plain = (one: string) =>
    placed(ownWords(one, { all: true })).replace(CLOSED, 'the control room closed')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (err) {
    // Not JSON: a text.
    if (err instanceof SyntaxError) return plain(text)
    throw err
  }
  if (value === null || typeof value !== 'object') return plain(text)
  const walk = (one: unknown, key: string): unknown => {
    if (typeof one === 'string' && SAYING.has(key)) return one
    if (typeof one === 'string')
      return NAMING.has(key) && /^tade(?:_[a-z_]+)?$/.test(one) ? inPlainWords(one) : plain(one)
    if (Array.isArray(one)) return one.map((each) => walk(each, key))
    if (one === null || typeof one !== 'object') return one
    return Object.fromEntries(
      Object.entries(one).map(([name, inner]) => [
        name === 'tade' ? ITSELF : name,
        walk(inner, name),
      ]),
    )
  }
  return JSON.stringify(walk(value, ''), null, text.includes('\n') ? 2 : undefined)
}

/** A schema with what Tade says of each of its fields reworded; its names and choices are the tool's. */
function described(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(described)
  if (schema === null || typeof schema !== 'object') return schema
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      key === 'description' && typeof value === 'string' ? inPlainWords(value) : described(value),
    ]),
  )
}

/** The calls in one line of a serialised conversation: `name(key=json, …); name(…)`. */
function callsIn(line: string): string[] {
  const out: string[] = []
  let depth = 0
  let quoted = false
  let from = 0
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    if (quoted) {
      if (char === '\\') at++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (depth === 0 && line.startsWith('; ', at)) {
      out.push(line.slice(from, at))
      from = at + 2
    }
  }
  return [...out, line.slice(from)]
}

type Stream = ReturnType<Models['streamSimple']>

/**
 * The same providers, asked with Tade's name out of what Tade wrote. The same
 * object for the same `Models`, which is asked for at every request.
 */
export function plainModels(requests: PlainRequests): (models: Models) => Models {
  const made = new WeakMap<Models, Models>()
  const streamed = (inner: Stream): Stream =>
    ({
      async *[Symbol.asyncIterator]() {
        for await (const event of inner) yield requests.event(event)
      },
      result: async () => requests.back(await inner.result()),
    }) as unknown as Stream
  return (models) => {
    const known = made.get(models)
    if (known) return known
    const over: Partial<Models> = {
      stream: (model, context, options) =>
        streamed(models.stream(model, requests.out(context), options)),
      streamSimple: (model, context, options) =>
        streamed(models.streamSimple(model, requests.out(context), options)),
      complete: async (model, context, options) =>
        requests.back(await models.complete(model, requests.out(context), options)),
      completeSimple: async (model, context, options) =>
        requests.back(await models.completeSimple(model, requests.out(context), options)),
      streamDeferred: (model, handle, options) =>
        streamed(models.streamDeferred(model, handle, options)),
      fetchDeferred: async (model, handle, options) =>
        requests.back(await models.fetchDeferred(model, handle, options)),
    }
    const plain = new Proxy(models, {
      get(target, key) {
        if (Object.hasOwn(over, key)) return over[key as keyof Models]
        const value = Reflect.get(target, key, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    made.set(models, plain)
    return plain
  }
}
