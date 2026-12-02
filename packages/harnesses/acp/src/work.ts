import type { TodoItem, WorkItem, WorkReader } from '@tade/harnesses-core'
import { lineOf } from './record.ts'

// An agent's own words and work, out of the record Tade's lane keeps of what it
// heard over ACP (`record.ts`).

export const ACP_WORK: WorkReader = { read: workLine }

/** What one line of the record holds of the work, or null for any other line. */
export function workLine(text: string): WorkItem[] | null {
  const line = lineOf(text)
  if (line === null) return null
  const { at } = line
  switch (line.type) {
    case 'sent':
      return [{ kind: 'sent', at, text: line.text, images: [] }]
    case 'reply':
      return [{ kind: 'reply', at, message: null, text: line.text, part: null }]
    case 'thought':
      return [{ kind: 'thought', at, message: null, text: line.text, part: null }]
    case 'plan':
      return [
        {
          kind: 'todo',
          at,
          whole: true,
          items: line.entries.map((one, index) => ({
            id: String(index + 1),
            text: one.content,
            state: stateOf(one.status),
          })),
        },
      ]
    case 'tool':
      return [{ kind: 'call', at, call: line.id, tool: line.tool, input: line.input }]
    case 'tool_result':
      return [{ kind: 'result', at, call: line.id, ok: line.ok, text: line.result }]
    case 'kept':
      return [
        {
          kind: 'note',
          at,
          about: 'shortened',
          text: 'What came before is no longer kept: this record is only kept to a size.',
        },
      ]
    case 'turn': {
      const state =
        line.stop === 'end_turn' ? 'done' : line.stop === 'cancelled' ? 'stopped' : 'failed'
      return [{ kind: 'turn', at, state, text: line.reason ?? null }]
    }
    default:
      return null
  }
}

function stateOf(status: string): TodoItem['state'] {
  switch (status) {
    case 'pending':
      return 'waiting'
    case 'in_progress':
      return 'doing'
    case 'completed':
      return 'done'
    default:
      return null
  }
}
