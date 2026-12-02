import {
  listOf,
  objectIn,
  objectOf,
  textOf,
  type WorkItem,
  type WorkReader,
  workMoment,
} from '@tade/harnesses-core'

// An agent's own words and work, out of pi's session: a line per message, with
// what it thought, said and called in the order it did, and a line for each
// answer. pi keeps no list of what there is to do, starts no helpers and asks
// nobody anything.

const TYPE = /^\{"type":"([^"]*)"/

export const PI_WORK: WorkReader = {
  skip(start) {
    const type = TYPE.exec(start)?.[1]
    return type !== undefined && type !== 'message' && type !== 'compaction'
  },
  read: workLine,
}

/** What one session line holds of the work, or null for any other line. */
export function workLine(line: string): WorkItem[] | null {
  const entry = objectIn(line)
  if (entry === null) return null
  const at = workMoment(entry.timestamp)
  if (entry.type === 'compaction') return [{ kind: 'note', at, about: 'shortened', text: '' }]
  const message = objectOf(entry.message)
  if (entry.type !== 'message' || message === null) return null
  const parts =
    typeof message.content === 'string'
      ? [{ type: 'text', text: message.content } as Record<string, unknown>]
      : listOf(message.content).flatMap((part) => {
          const one = objectOf(part)
          return one === null ? [] : [one]
        })
  const words = parts
    .flatMap((part) => (part.type === 'text' ? [textOf(part.text) ?? ''] : []))
    .join('\n')
  switch (message.role) {
    case 'user': {
      const images = parts.filter((part) => part.type === 'image').map(() => 'picture')
      if (words.trim() === '' && images.length === 0) return null
      return [{ kind: 'sent', at, text: words, images }]
    }
    case 'assistant': {
      const id = textOf(entry.id)
      const items = parts.flatMap((part, index) =>
        partItem(part, id === null ? null : `${id}/${index}`, at),
      )
      const stopped = message.stopReason
      if (stopped === 'error') {
        items.push({
          kind: 'note',
          at,
          about: 'trouble',
          text: textOf(message.errorMessage) ?? '',
        })
      } else if (stopped === 'aborted') {
        items.push({ kind: 'turn', at, state: 'stopped', text: null })
      } else if (stopped === 'stop') {
        items.push({ kind: 'turn', at, state: 'done', text: null })
      }
      return items.length === 0 ? null : items
    }
    case 'toolResult': {
      const call = textOf(message.toolCallId)
      if (call === null) return null
      return [{ kind: 'result', at, call, ok: message.isError !== true, text: words }]
    }
    default:
      return null
  }
}

function partItem(part: Record<string, unknown>, message: string | null, at: number): WorkItem[] {
  if (part.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '') {
    return [{ kind: 'reply', at, message, text: part.text, part: null }]
  }
  if (
    part.type === 'thinking' &&
    typeof part.thinking === 'string' &&
    part.thinking.trim() !== ''
  ) {
    return [{ kind: 'thought', at, message, text: part.thinking, part: null }]
  }
  if (part.type === 'toolCall' && typeof part.id === 'string') {
    const tool = String(part.name ?? '')
    return [{ kind: 'call', at, call: part.id, tool, input: part.arguments ?? {} }]
  }
  return []
}
