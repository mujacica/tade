import { describe, expect, it } from 'vitest'
import { transcript } from '../../../../test/fixtures/worked.ts'
import { PI_WORK, workLine } from '../src/work.ts'

// What each line of a pi session holds of an agent's work.

const lines = transcript('pi/1.7/work.jsonl')

describe('an agent’s work in a pi session', () => {
  it('holds what was said, thought and called, in the order it was', () => {
    expect(lines.flatMap((line) => workLine(line) ?? [])).toMatchObject([
      { kind: 'sent', text: 'make refunds work', images: ['picture'] },
      { kind: 'thought', text: 'Look first.', message: 'e2/0', part: null },
      { kind: 'reply', text: 'Looking.', message: 'e2/2', part: null },
      { kind: 'call', call: 'call_1|fc_1', tool: 'bash', input: { command: 'pnpm test' } },
      { kind: 'result', call: 'call_1|fc_1', ok: false, text: '1 failed' },
      { kind: 'note', about: 'trouble', text: 'overloaded' },
      { kind: 'note', about: 'shortened' },
      { kind: 'reply', text: 'Refunds work.' },
      { kind: 'turn', state: 'done' },
      { kind: 'sent', text: 'and partial ones', images: [] },
      { kind: 'reply', text: 'Star' },
      { kind: 'turn', state: 'stopped' },
    ])
  })

  it('passes over a line that can hold nothing by how it starts, and no other', () => {
    const skip = (line: string) => PI_WORK.skip?.(line.slice(0, 256)) === true
    for (const line of lines) if (skip(line)) expect(workLine(line), line).toBeNull()
    expect(lines.filter(skip)).toHaveLength(2)
  })

  it('answers nothing for a line it does not know', () => {
    const said = (message: unknown) => JSON.stringify({ type: 'message', message })
    for (const line of [
      'not json',
      '{"type":"message"}',
      said({ role: 'user', content: ' ' }),
      said({ role: 'user', content: 3 }),
      said({ role: 'assistant', content: [1, { type: 'new' }, { type: 'toolCall' }] }),
      said({ role: 'toolResult', content: [] }),
      said({ role: 'custom', content: 'x' }),
    ]) {
      expect(workLine(line), line).toBeNull()
    }
  })
})
