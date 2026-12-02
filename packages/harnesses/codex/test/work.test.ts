import { describe, expect, it } from 'vitest'
import { transcript } from '../../../../test/fixtures/worked.ts'
import { CODEX_WORK, workLine } from '../src/work.ts'

// What each line of a Codex rollout holds of an agent's work.

const lines = transcript('codex/0.154/work.jsonl')
const items = lines.flatMap((line) => workLine(line) ?? [])

describe('an agent’s work in a Codex rollout', () => {
  it('holds each thing once, though a rollout says many of them twice', () => {
    expect(items).toMatchObject([
      { kind: 'turn', state: 'started' },
      { kind: 'sent', text: 'make refunds work', images: ['picture'] },
      { kind: 'thought', text: '**Looking first**', message: 'rs_1' },
      { kind: 'call', call: 'c1', tool: 'update_plan' },
      {
        kind: 'todo',
        whole: true,
        items: [
          { id: '1', text: 'Read', state: 'done' },
          { id: '2', text: 'Write', state: 'doing' },
          { id: '3', text: 'Test', state: 'waiting' },
        ],
      },
      { kind: 'result', call: 'c1', ok: null, text: 'Plan updated' },
      { kind: 'call', call: 'c2', tool: 'shell', input: { input: 'pnpm test' } },
      { kind: 'result', call: 'c2', ok: false },
      { kind: 'call', call: 'c3', tool: 'request_user_input' },
      {
        kind: 'question',
        call: 'c3',
        asks: [{ ask: 'Which currency?', short: 'Currency', options: [{ label: 'Euro' }] }],
      },
      { kind: 'result', call: 'c3' },
      { kind: 'answered', call: 'c3', answers: [{ ask: 'currency', answer: 'Euro' }] },
      { kind: 'note', about: 'trouble', text: 'stream disconnected' },
      { kind: 'reply', text: 'Refunds work.', message: 'm_1', part: null },
      { kind: 'turn', state: 'done' },
      { kind: 'note', about: 'shortened' },
      { kind: 'turn', state: 'started' },
      { kind: 'sent', text: 'and partial ones' },
      { kind: 'turn', state: 'stopped', text: 'interrupted' },
    ])
    expect(items.every((one) => one.at > 0)).toBe(true)
  })

  it('passes over a line that can hold nothing by how it starts, and no other', () => {
    const skip = (line: string) => CODEX_WORK.skip?.(line.slice(0, 256)) === true
    for (const line of lines) if (skip(line)) expect(workLine(line), line).toBeNull()
    expect(lines.filter(skip)).toHaveLength(5)
    expect(skip('{"no":"type"}')).toBe(false)
  })

  it('answers nothing for a line it does not know, and what a half-known one does say', () => {
    const item = (payload: object) => JSON.stringify({ type: 'response_item', payload })
    for (const line of [
      'not json',
      '{"type":"event_msg"}',
      '{"type":"event_msg","payload":{"type":"user_message"}}',
      '{"type":"event_msg","payload":{"type":"new"}}',
      '{"type":"new","payload":{}}',
      item({ type: 'new' }),
      item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: ' ' }] }),
      item({ type: 'reasoning', summary: [] }),
      item({ type: 'function_call', name: 'shell' }),
      item({ type: 'function_call_output' }),
    ]) {
      expect(workLine(line), line).toBeNull()
    }
    const call = (payload: object) =>
      workLine(item({ type: 'function_call', call_id: 'c', ...payload }))
    expect(call({ name: 'shell', arguments: 'not json' })).toMatchObject([
      { input: { arguments: 'not json' } },
    ])
    expect(
      call({ name: 'update_plan', arguments: '{"plan":[1,{"step":"a","status":"new"}]}' })?.[1],
    ).toMatchObject({
      items: [{ text: 'a', state: null }],
    })
    expect(
      call({
        name: 'request_user_input',
        arguments: '{"questions":[1,{"question":"x","options":[1]}]}',
      })?.[1],
    ).toMatchObject({ asks: [{ ask: 'x', options: [] }] })
    expect(
      workLine(item({ type: 'local_shell_call', call_id: 'c', action: { command: ['ls'] } })),
    ).toMatchObject([{ tool: 'shell', input: { command: ['ls'] } }])
    const output = (text: string) =>
      workLine(item({ type: 'function_call_output', call_id: 'c', output: text }))
    expect(output('{"answers":3}')).toHaveLength(1)
    expect(output('{"answers":{"a":1}}')).toHaveLength(1)
    const thought = item({ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'raw' }] })
    expect(workLine(thought)).toMatchObject([{ kind: 'thought', text: 'raw', message: null }])
  })
})
