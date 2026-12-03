import { open, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  isThread,
  listOf,
  objectIn,
  objectOf,
  THREADS_LISTED,
  type TodoItem,
  textOf,
  type WorkAsked,
  type WorkItem,
  type WorkReader,
  type WorkThread,
  workMoment,
} from '@tade/harnesses-core'
import { isCopy, PICTURE, resultText } from './transcript.ts'

// An agent's own words and work, out of Claude Code's transcript.
//
// A line per block of a message, and many lines that are nothing of the work:
// each request to the API is written down again beside its messages, which is
// most of what a transcript weighs. Those are told by how they start, so a
// record of hundreds of megabytes is not parsed to be passed over.
//
// A subagent's own work is a file of its own beside the transcript
// (`<session>/subagents/agent-<id>.jsonl`), with what it was started for in
// `agent-<id>.meta.json`.

/** Lines that can hold something, by what they say they are: the only ones parsed. */
const HELD = new Set(['user', 'assistant', 'system', 'attachment'])
const STARTS = /^\{"type":"([^"]*)"/
const ATTACHED = /"attachment":\{"type":"([^"]*)"/

function skip(start: string): boolean {
  const type = STARTS.exec(start)?.[1]
  if (type !== undefined && !HELD.has(type)) return true
  const attached = ATTACHED.exec(start)?.[1]
  return attached !== undefined && attached !== 'queued_command'
}

/** `side` is a subagent's own file, whose every line says it is beside the conversation. */
export function workReader(named: (tool: string) => string, side: boolean): WorkReader {
  return { skip, read: (line) => workLine(line, named, side) }
}

type Json = Record<string, unknown>

/** What one transcript line holds of the work, or null for any other line. */
export function workLine(
  text: string,
  named: (tool: string) => string = (tool) => tool,
  side = false,
): WorkItem[] | null {
  const entry = objectIn(text)
  if (entry === null) return null
  if (entry.isSidechain === true && !side) return null
  // A line copied onto the other machine's branch is drawn where it was said.
  if (isCopy(entry)) return null
  const at = workMoment(entry.timestamp)
  switch (entry.type) {
    case 'user':
      return userItems(entry, at)
    case 'assistant':
      return assistantItems(entry, at, named)
    case 'system':
      return systemItems(entry, at)
    case 'attachment':
      return queuedItems(entry, at)
    default:
      return null
  }
}

function partsOf(content: unknown): Json[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return listOf(content).flatMap((part) => {
    const one = objectOf(part)
    return one === null ? [] : [one]
  })
}

function userItems(entry: Json, at: number): WorkItem[] | null {
  // Its own bookkeeping, and the summary it wrote of itself: nobody said those.
  if (entry.isMeta === true || entry.isCompactSummary === true) return null
  const parts = partsOf(objectOf(entry.message)?.content)
  const items: WorkItem[] = []
  for (const part of parts) {
    if (part.type === 'tool_result') items.push(...resultItems(part, entry.toolUseResult, at))
  }
  const words = parts.flatMap((part) =>
    part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
  )
  const pictures = parts.filter((part) => part.type === 'image').map(() => 'picture')
  items.push(...saidTo(words.join('\n'), pictures, objectOf(entry.origin)?.kind, at))
  return items.length === 0 ? null : items
}

/** Words that reached it, as what they were: somebody's, a helper that finished, a turn cut short. */
function saidTo(text: string, pictures: string[], from: unknown, at: number): WorkItem[] {
  if (from === 'task-notification' || /^\s*<task-notification>/.test(text)) {
    return notified(text, at)
  }
  if (/^\s*\[Request interrupted/.test(text)) {
    return [{ kind: 'turn', at, state: 'stopped', text: null }]
  }
  // What it says about its own commands is nothing anybody told it.
  if (/^\s*<[a-z-]+>/.test(text)) return []
  if (text.trim() === '' && pictures.length === 0) return []
  const kept = text.split('\n')
  const images = [...pictures]
  while (kept.length > 0) {
    const picture = PICTURE.exec(kept.at(-1) ?? '')
    if (!picture?.[1]) break
    images.unshift(picture[1])
    kept.pop()
  }
  return [{ kind: 'sent', at, text: kept.join('\n').trimEnd(), images }]
}

/** Something it started beside itself came out: a subagent, or a command left running. */
function notified(text: string, at: number): WorkItem[] {
  const said = (tag: string): string | null =>
    new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim() ?? null
  const id = said('task-id')
  if (id === null) return []
  const result = said('result')
  const helper = result !== null || said('usage') !== null
  const state = said('status')
  return [
    {
      kind: 'helper',
      at,
      thread: helper && isThread(id) ? id : null,
      call: said('tool-use-id'),
      name: null,
      about: null,
      state:
        state === 'failed'
          ? 'failed'
          : state === 'killed' || state === 'stopped'
            ? 'stopped'
            : 'done',
      text: result ?? said('summary'),
    },
  ]
}

function resultItems(part: Json, structured: unknown, at: number): WorkItem[] {
  const call = textOf(part.tool_use_id)
  if (call === null) return []
  const ok = part.is_error !== true
  const text = resultText(part.content)
  const items: WorkItem[] = [{ kind: 'result', at, call, ok, text }]
  const said = objectOf(structured)
  if (said === null) return items
  const thread = textOf(said.agentId)
  if (thread !== null) {
    items.push({
      kind: 'helper',
      at,
      thread: isThread(thread) ? thread : null,
      call,
      name: textOf(said.agentType),
      about: textOf(said.description),
      state: said.status === 'async_launched' ? 'working' : ok ? 'done' : 'failed',
      text: said.status === 'async_launched' ? null : text,
    })
  }
  const task = objectOf(said.task)
  if (task !== null && typeof task.id === 'string' && typeof task.subject === 'string') {
    items.push({
      kind: 'todo',
      at,
      whole: false,
      items: [{ id: task.id, text: task.subject, state: 'waiting' }],
    })
  }
  const answers = objectOf(said.answers)
  if (answers !== null) {
    items.push({
      kind: 'answered',
      at,
      call,
      ok,
      answers: Object.entries(answers).flatMap(([ask, answer]) =>
        typeof answer === 'string' ? [{ ask, answer }] : [],
      ),
      text,
    })
  } else if (typeof said.plan === 'string') {
    items.push({ kind: 'answered', at, call, ok, answers: [], text })
  }
  return items
}

function assistantItems(
  entry: Json,
  at: number,
  named: (tool: string) => string,
): WorkItem[] | null {
  const message = objectOf(entry.message)
  if (message === null) return null
  const parts = partsOf(message.content)
  if (entry.isApiErrorMessage === true) {
    const text = parts.map((part) => textOf(part.text) ?? '').join('\n')
    return text.trim() === '' ? null : [{ kind: 'note', at, about: 'trouble', text }]
  }
  const id = textOf(message.id)
  // One block a line, and a message may say several things: each is its own,
  // by its place in the message or, in an older transcript, the line's own id.
  const block = typeof entry.apiBlockIndex === 'number' ? entry.apiBlockIndex : entry.uuid
  const items: WorkItem[] = []
  for (const [index, part] of parts.entries()) {
    const own = id === null ? null : `${id}/${block ?? 0}${index === 0 ? '' : `.${index}`}`
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '') {
      items.push({ kind: 'reply', at, message: own, text: part.text, part: null })
    } else if (
      part.type === 'thinking' &&
      typeof part.thinking === 'string' &&
      part.thinking.trim() !== ''
    ) {
      // One it was told to keep to itself is recorded with no words in it.
      items.push({ kind: 'thought', at, message: own, text: part.thinking, part: null })
    } else if (part.type === 'tool_use' && typeof part.id === 'string') {
      items.push(...callItems(part.id, String(part.name ?? ''), part.input ?? {}, at, named))
    }
  }
  return items.length === 0 ? null : items
}

function callItems(
  call: string,
  tool: string,
  input: unknown,
  at: number,
  named: (tool: string) => string,
): WorkItem[] {
  const items: WorkItem[] = [{ kind: 'call', at, call, tool: named(tool), input }]
  const given = objectOf(input) ?? {}
  switch (tool) {
    case 'Agent':
    case 'Task':
      items.push({
        kind: 'helper',
        at,
        thread: null,
        call,
        name: textOf(given.subagent_type),
        about: textOf(given.description),
        state: 'working',
        text: null,
      })
      break
    case 'TodoWrite':
      if (Array.isArray(given.todos)) {
        items.push({ kind: 'todo', at, whole: true, items: given.todos.flatMap(todoOf) })
      }
      break
    case 'TaskUpdate':
      if (typeof given.taskId === 'string') {
        items.push({
          kind: 'todo',
          at,
          whole: false,
          items: [{ id: given.taskId, text: textOf(given.subject), state: stateOf(given.status) }],
        })
      }
      break
    case 'AskUserQuestion':
      items.push({
        kind: 'question',
        at,
        call,
        asks: listOf(given.questions).flatMap(askOf),
        plan: null,
      })
      break
    case 'ExitPlanMode':
      items.push({ kind: 'question', at, call, asks: [], plan: textOf(given.plan) })
      break
    default:
      break
  }
  return items
}

function todoOf(value: unknown, index: number): TodoItem[] {
  const one = objectOf(value)
  const text = textOf(one?.content)
  return text === null ? [] : [{ id: String(index + 1), text, state: stateOf(one?.status) }]
}

function stateOf(value: unknown): TodoItem['state'] {
  switch (value) {
    case 'pending':
      return 'waiting'
    case 'in_progress':
      return 'doing'
    case 'completed':
      return 'done'
    case 'deleted':
    case 'cancelled':
      return 'dropped'
    default:
      return null
  }
}

function askOf(value: unknown): WorkAsked[] {
  const one = objectOf(value)
  const ask = textOf(one?.question)
  if (one === null || ask === null) return []
  return [
    {
      ask,
      short: textOf(one.header),
      many: one.multiSelect === true,
      options: listOf(one.options).flatMap((option) => {
        const label = textOf(objectOf(option)?.label)
        return label === null ? [] : [{ label, about: textOf(objectOf(option)?.description) }]
      }),
    },
  ]
}

function systemItems(entry: Json, at: number): WorkItem[] | null {
  switch (entry.subtype) {
    case 'turn_duration':
      return [{ kind: 'turn', at, state: 'done', text: null }]
    case 'compact_boundary':
      return [{ kind: 'note', at, about: 'shortened', text: textOf(entry.content) ?? '' }]
    case 'api_error':
      return [{ kind: 'note', at, about: 'trouble', text: textOf(entry.content) ?? '' }]
    default:
      return null
  }
}

/** Words that reached it in the middle of a turn, which is how they are written down. */
function queuedItems(entry: Json, at: number): WorkItem[] | null {
  const given = objectOf(entry.attachment)
  if (given?.type !== 'queued_command') return null
  const parts = partsOf(given.prompt)
  const text = parts.map((part) => textOf(part.text) ?? '').join('\n')
  const pictures = parts.filter((part) => part.type === 'image').map(() => 'picture')
  const from = given.commandMode === 'task-notification' ? 'task-notification' : null
  const items = saidTo(text, pictures, from, at)
  return items.length === 0 ? null : items
}

/** Where a transcript's subagents are. */
const helpersOf = (transcript: string): string =>
  join(dirname(transcript), basename(transcript, '.jsonl'), 'subagents')

/** A subagent's own record; null for anything that is not one's name. */
export function threadFile(transcript: string, thread: string): string | null {
  return isThread(thread) ? join(helpersOf(transcript), `agent-${thread}.jsonl`) : null
}

/** The subagents a transcript's agent started, newest first. */
export async function threadsOf(transcript: string): Promise<WorkThread[]> {
  const dir = helpersOf(transcript)
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [] as string[]
    throw new Error(`could not read ${dir}: ${err.message}`)
  })
  const found: { id: string; at: number }[] = []
  for (const name of names) {
    const id = /^agent-([A-Za-z0-9_-]{1,80})\.jsonl$/.exec(name)?.[1]
    if (id === undefined) continue
    const said = await stat(join(dir, name)).catch(notThere)
    if (said?.isFile()) found.push({ id, at: said.mtimeMs })
  }
  found.sort((a, b) => b.at - a.at)
  return Promise.all(
    found.slice(0, THREADS_LISTED).map(async ({ id, at }) => {
      const meta = objectIn(await startOf(join(dir, `agent-${id}.meta.json`)))
      return {
        id,
        call: textOf(meta?.toolUseId),
        name: textOf(meta?.agentType),
        about: textOf(meta?.description),
        done: typeof meta?.finished === 'boolean' ? meta.finished : null,
        at: Math.round(at),
      }
    }),
  )
}

/** How much of what a subagent was started for is read: it is a few hundred bytes. */
const META_MOST = 64 * 1024

/** Null for a file that is not there; one that could not be read throws. */
function notThere(err: NodeJS.ErrnoException): null {
  if (err.code === 'ENOENT') return null
  throw err
}

/** The start of a file; '' where it is not there, and nothing is known of it then. */
async function startOf(file: string): Promise<string> {
  const handle = await open(file, 'r').catch(notThere)
  if (handle === null) return ''
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(META_MOST), 0, META_MOST, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}
