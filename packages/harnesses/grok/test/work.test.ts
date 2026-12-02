import { describe, expect, it } from 'vitest'
import { transcript } from '../../../../test/fixtures/worked.ts'
import { GROK_WORK, workLine } from '../src/work.ts'

// What each line of Grok's record of a session holds of an agent's work.

const lines = transcript('grok/1.0/work/updates.jsonl')

describe('an agent’s work in a Grok record', () => {
  it('holds each line’s piece of a message, and everything else whole', () => {
    const part = { from: null, end: false }
    expect(lines.flatMap((line) => workLine(line) ?? [])).toMatchObject([
      { kind: 'sent', text: 'make refunds work' },
      { kind: 'thought', text: 'Look ', message: 'p1/100', part },
      { kind: 'thought', text: 'first.', message: 'p1/100', part },
      {
        kind: 'todo',
        whole: true,
        items: [
          { text: 'Read', state: 'done' },
          { text: 'Write', state: 'doing' },
          { text: 'Test', state: 'waiting' },
        ],
      },
      { kind: 'call', call: 'call_8', tool: 'run_terminal_command' },
      { kind: 'result', call: 'call_8', ok: false, text: '1 failed' },
      { kind: 'note', about: 'trouble', text: 'overloaded' },
      { kind: 'reply', text: 'Refunds ', message: 'p1/200', part },
      { kind: 'reply', text: 'work.', message: 'p1/200', part },
      { kind: 'turn', state: 'done' },
      { kind: 'sent', text: 'and partial ones' },
      { kind: 'turn', state: 'stopped' },
    ])
  })

  it('passes over a line that can hold nothing by how it starts, and no other', () => {
    const skip = (line: string) => GROK_WORK.skip?.(line.slice(0, 256)) === true
    for (const line of lines) if (skip(line)) expect(workLine(line), line).toBeNull()
    expect(lines.filter(skip)).toHaveLength(1)
    expect(skip('{"no":"update"}')).toBe(false)
  })

  it('answers nothing for a line it does not know, and what a half-known one does say', () => {
    const line = (update: object, meta = {}) =>
      workLine(JSON.stringify({ method: 'session/update', params: { update, _meta: meta } }))
    for (const update of [
      { sessionUpdate: 'new' },
      { sessionUpdate: 'agent_message_chunk', content: {} },
      { sessionUpdate: 'retry_state' },
      { sessionUpdate: 'hook_execution', event_name: 'stop' },
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: ' ' } },
    ]) {
      expect(line(update), JSON.stringify(update)).toBeNull()
    }
    expect(workLine('not json')).toBeNull()
    expect(line({ sessionUpdate: 'hook_execution', event_name: 'stop_failure' })).toMatchObject([
      { state: 'failed' },
    ])
    expect(line({ sessionUpdate: 'turn_completed', stop_reason: 'cancelled' })).toMatchObject([
      { state: 'stopped' },
    ])
    expect(line({ sessionUpdate: 'turn_completed', stop_reason: 'error' })).toMatchObject([
      { state: 'failed' },
    ])
    expect(
      line({ sessionUpdate: 'plan', entries: [1, { content: 'a', status: 'new' }] }),
    ).toMatchObject([{ items: [{ text: 'a', state: null }] }])
    // A piece that does not say which message it is of follows the one before it.
    const piece = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } }
    expect(line(piece, { promptId: 'p' })).toMatchObject([{ message: null }])
  })
})
