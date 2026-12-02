import {
  jsonOf,
  listOf,
  objectIn,
  objectOf,
  type TodoItem,
  textOf,
  type WorkAsked,
  type WorkItem,
  type WorkReader,
  workMoment,
} from '@tade/harnesses-core'
import { outputOf } from './sessions.ts'

// An agent's own words and work, out of Codex's rollout.
//
// A rollout says many things twice: as an event for whoever is watching and as
// the item sent back to the model. What was said to it is the event, which has
// the words alone; everything else is the item. What a line is comes first in
// it, so counts of tokens and the instructions are passed over unparsed.

const TYPES = /"type":"([^"]*)"(?:,"payload":\{"type":"([^"]*)")?/
const EVENTS = new Set([
  'user_message',
  'task_started',
  'turn_started',
  'task_complete',
  'turn_complete',
  'turn_aborted',
  'error',
  'stream_error',
  'context_compacted',
])

export const CODEX_WORK: WorkReader = {
  skip(start) {
    const found = TYPES.exec(start)
    if (found === null) return false
    if (found[1] === 'response_item') return false
    if (found[1] !== 'event_msg') return true
    return found[2] !== undefined && !EVENTS.has(found[2])
  },
  read: workLine,
}

type Json = Record<string, unknown>

/** What one rollout line holds of the work, or null for any other line. */
export function workLine(line: string): WorkItem[] | null {
  const entry = objectIn(line)
  const payload = objectOf(entry?.payload)
  if (entry === null || payload === null) return null
  const at = workMoment(entry.timestamp)
  if (entry.type === 'event_msg') return eventItems(payload, at)
  if (entry.type === 'response_item') return itemItems(payload, at)
  return null
}

function eventItems(payload: Json, at: number): WorkItem[] | null {
  switch (payload.type) {
    case 'user_message': {
      const text = textOf(payload.message)
      if (text === null) return null
      return [{ kind: 'sent', at, text, images: listOf(payload.images).map(() => 'picture') }]
    }
    case 'task_started':
    case 'turn_started':
      return [{ kind: 'turn', at, state: 'started', text: null }]
    case 'task_complete':
    case 'turn_complete':
      return [{ kind: 'turn', at, state: 'done', text: null }]
    case 'turn_aborted':
      return [{ kind: 'turn', at, state: 'stopped', text: textOf(payload.reason) }]
    case 'error':
    case 'stream_error':
      return [{ kind: 'note', at, about: 'trouble', text: textOf(payload.message) ?? '' }]
    case 'context_compacted':
      return [{ kind: 'note', at, about: 'shortened', text: '' }]
    default:
      return null
  }
}

function itemItems(payload: Json, at: number): WorkItem[] | null {
  switch (payload.type) {
    case 'message': {
      if (payload.role !== 'assistant') return null
      const text = wordsIn(payload.content, 'output_text')
      if (text.trim() === '') return null
      return [{ kind: 'reply', at, message: textOf(payload.id), text, part: null }]
    }
    case 'reasoning': {
      // Its thinking itself is sealed; what it lets be read is a summary of it.
      const text =
        wordsIn(payload.summary, 'summary_text') || wordsIn(payload.content, 'reasoning_text')
      if (text.trim() === '') return null
      return [{ kind: 'thought', at, message: textOf(payload.id), text, part: null }]
    }
    case 'function_call':
    case 'custom_tool_call':
    case 'local_shell_call':
      return callItems(payload, at)
    case 'function_call_output':
    case 'custom_tool_call_output':
      return resultItems(payload, at)
    default:
      return null
  }
}

function wordsIn(content: unknown, type: string): string {
  return listOf(content)
    .flatMap((part) => {
      const one = objectOf(part)
      const text = one?.type === type ? textOf(one.text) : null
      return text === null ? [] : [text]
    })
    .join('\n')
}

function callItems(payload: Json, at: number): WorkItem[] | null {
  const call = textOf(payload.call_id)
  if (call === null) return null
  const tool = textOf(payload.name) ?? (payload.type === 'local_shell_call' ? 'shell' : '')
  const input = inputOf(payload)
  const items: WorkItem[] = [{ kind: 'call', at, call, tool, input }]
  const given = objectOf(input)
  if (tool === 'update_plan' && Array.isArray(given?.plan)) {
    items.push({ kind: 'todo', at, whole: true, items: given.plan.flatMap(todoOf) })
  } else if (tool === 'request_user_input' && Array.isArray(given?.questions)) {
    items.push({ kind: 'question', at, call, asks: given.questions.flatMap(askOf), plan: null })
  }
  return items
}

function inputOf(payload: Json): unknown {
  const said = payload.arguments ?? payload.input ?? payload.action ?? {}
  if (typeof said !== 'string') return said
  if (payload.arguments === undefined) return { input: said }
  return objectIn(said) ?? { arguments: said }
}

function todoOf(value: unknown, index: number): TodoItem[] {
  const one = objectOf(value)
  const text = textOf(one?.step)
  if (one === null || text === null) return []
  const state: TodoItem['state'] =
    one.status === 'completed'
      ? 'done'
      : one.status === 'in_progress'
        ? 'doing'
        : one.status === 'pending'
          ? 'waiting'
          : null
  return [{ id: String(index + 1), text, state }]
}

function askOf(value: unknown): WorkAsked[] {
  const one = objectOf(value)
  const ask = textOf(one?.question)
  if (one === null || ask === null) return []
  return [
    {
      ask,
      short: textOf(one.header),
      many: false,
      options: listOf(one.options).flatMap((option) => {
        const label = textOf(objectOf(option)?.label)
        return label === null ? [] : [{ label, about: textOf(objectOf(option)?.description) }]
      }),
    },
  ]
}

function resultItems(payload: Json, at: number): WorkItem[] | null {
  const call = textOf(payload.call_id)
  if (call === null) return null
  const { text, code } = outputOf(payload.output)
  const ok = code === null ? null : code === 0
  const items: WorkItem[] = [{ kind: 'result', at, call, ok, text }]
  const answers = answersIn(text)
  if (answers !== null) items.push({ kind: 'answered', at, call, ok, answers, text })
  return items
}

/**
 * The answers a person gave, out of what a question came back with:
 * `{"answers":{"<question>":{"answers":["…"]}}}`. Null for any other answer.
 */
function answersIn(text: string): { ask: string; answer: string }[] | null {
  if (!text.startsWith('{"answers":')) return null
  const answers = objectOf(objectOf(jsonOf(text))?.answers)
  if (answers === null) return null
  const found: { ask: string; answer: string }[] = []
  for (const [ask, given] of Object.entries(answers)) {
    const said = objectOf(given)?.answers
    if (!Array.isArray(said)) return null
    found.push({ ask, answer: said.filter((one) => typeof one === 'string').join(', ') })
  }
  return found
}
