import {
  listOf,
  objectIn,
  objectOf,
  type TodoItem,
  textOf,
  type WorkItem,
  type WorkReader,
} from '@tade/harnesses-core'
import { historyLine, updateIn } from './record.ts'

// An agent's own words and work, out of Grok's record of the session, which is
// the ACP session updates it sent as it went: a reply and a thought are a line
// for each piece of them as it streamed, so each event is **part** of a message.
// The call to the model a piece came out of (`streamStartMs`) is what says which
// message it belongs to.

const UPDATE = /"sessionUpdate":"([^"]*)"/
const READ = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan',
  'turn_completed',
  'hook_execution',
  'retry_state',
])

export const GROK_WORK: WorkReader = {
  skip(start) {
    const update = UPDATE.exec(start)?.[1]
    return update !== undefined && !READ.has(update)
  },
  read: workLine,
}

/** What one line of the record holds of the work, or null for any other line. */
export function workLine(line: string): WorkItem[] | null {
  const one = updateIn(line)
  if (one === null) return null
  const { update, at } = one
  switch (update.sessionUpdate) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk': {
      const text = textOf(objectOf(update.content)?.text)
      if (!text) return null
      const kind = update.sessionUpdate === 'agent_message_chunk' ? 'reply' : 'thought'
      const message = messageOf(line)
      return [{ kind, at, message, text, part: { from: null, end: false } }]
    }
    case 'plan':
      return [{ kind: 'todo', at, whole: true, items: listOf(update.entries).flatMap(todoOf) }]
    case 'turn_completed': {
      const why = update.stop_reason
      const state = why === 'cancelled' ? 'stopped' : why === 'error' ? 'failed' : 'done'
      return [{ kind: 'turn', at, state, text: null }]
    }
    case 'hook_execution':
      if (update.event_name === 'stop_cancelled') {
        return [{ kind: 'turn', at, state: 'stopped', text: null }]
      }
      return update.event_name === 'stop_failure'
        ? [{ kind: 'turn', at, state: 'failed', text: null }]
        : null
    case 'retry_state': {
      const text = textOf(update.message) ?? textOf(update.error)
      return text === null ? null : [{ kind: 'note', at, about: 'trouble', text }]
    }
    default:
      return said(line)
  }
}

/** What was sent, called and answered: read by the one rule its history is read by. */
function said(line: string): WorkItem[] | null {
  const read = historyLine(line)
  if (read === null) return null
  const items: WorkItem[] = read.items.flatMap((item): WorkItem[] => {
    switch (item.kind) {
      case 'sent':
        return [{ kind: 'sent', at: item.at, text: item.text, images: item.images }]
      case 'tool':
        return [{ kind: 'call', at: item.at, call: item.id, tool: item.tool, input: item.input }]
      default:
        return []
    }
  })
  const at = updateIn(line)?.at ?? 0
  for (const one of read.results) {
    items.push({ kind: 'result', at, call: one.id, ok: one.ok, text: one.result })
  }
  return items.length === 0 ? null : items
}

function messageOf(line: string): string | null {
  const meta = objectOf(objectOf(objectIn(line)?.params)?._meta)
  const prompt = textOf(meta?.promptId)
  const stream = meta?.streamStartMs
  return prompt === null || typeof stream !== 'number' ? null : `${prompt}/${stream}`
}

function todoOf(value: unknown, index: number): TodoItem[] {
  const one = objectOf(value)
  const text = textOf(one?.content)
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
