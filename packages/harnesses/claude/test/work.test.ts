import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript } from '../../../../test/fixtures/worked.ts'
import { threadFile, threadsOf, workLine, workReader } from '../src/work.ts'

// What each line of a Claude Code transcript holds of an agent's work. The
// fixture is the shape 2.1.334 writes, every word of it made up.

const lines = transcript('claude-code/2.1/work.jsonl')
const items = () => lines.flatMap((line) => workLine(line) ?? [])
const of = (kind: string) => items().filter((one) => one.kind === kind)

describe('an agent’s work in a Claude Code transcript', () => {
  it('holds what was said to it, in the middle of a turn too, and nothing nobody said', () => {
    expect(of('sent')).toMatchObject([
      { text: 'Make refunds work', images: [] },
      { text: 'also partial refunds', images: [] },
      { text: 'And this?', images: ['/work/shop/a.png'] },
    ])
  })

  it('holds its words and its thoughts, each a message of its own, and no empty thought', () => {
    expect(of('thought')).toMatchObject([
      { text: 'Look at the list first.', message: 'msg_1/1', part: null },
    ])
    expect(of('reply')).toMatchObject([
      { text: 'I will start with a list.', message: 'msg_1/2', part: null },
      { text: 'Refunds work.', message: 'msg_8/0' },
      { text: 'Looking.', message: 'msg_9/0' },
    ])
  })

  it('holds each call and what it answered, worked or not', () => {
    expect(of('call')[1]).toMatchObject({
      call: 't2',
      tool: 'Bash',
      input: { command: 'pnpm test refunds' },
    })
    expect(of('result')[1]).toMatchObject({ call: 't2', ok: false, text: '1 failed' })
    expect(workLine(lines[6] ?? '', (tool) => `my ${tool}`)?.[0]).toMatchObject({
      tool: 'my TodoWrite',
    })
  })

  it('holds a helper from its start to its end, by the name its work is read by', () => {
    expect(of('helper')).toMatchObject([
      {
        state: 'working',
        call: 't3',
        thread: null,
        name: 'Explore',
        about: 'Find the refund code',
      },
      { state: 'working', call: 't3', thread: 'a0b1c2', text: null },
      { state: 'done', call: 't3', thread: 'a0b1c2', text: 'It is in refund.ts' },
    ])
  })

  it('holds its list, whole or as it changed', () => {
    expect(of('todo')).toMatchObject([
      {
        whole: true,
        items: [
          { id: '1', text: 'Read the code', state: 'done' },
          { id: '2', text: 'Write the test', state: 'doing' },
        ],
      },
      { whole: false, items: [{ id: '1', text: 'Round to cents', state: 'waiting' }] },
      { whole: false, items: [{ id: '1', text: null, state: 'done' }] },
    ])
  })

  it('holds what it asked, with the answers it offered, and what was answered', () => {
    expect(of('question')).toMatchObject([
      {
        call: 't6',
        plan: null,
        asks: [
          {
            ask: 'Which currency?',
            short: 'Currency',
            many: false,
            options: [
              { label: 'Euro', about: 'as today' },
              { label: 'Both', about: null },
            ],
          },
        ],
      },
      { call: 't7', asks: [], plan: '1. Write it\n2. Test it' },
    ])
    expect(of('answered')).toMatchObject([
      { call: 't6', answers: [{ ask: 'Which currency?', answer: 'Euro' }] },
      { call: 't7', answers: [], text: 'Approved' },
    ])
  })

  it('holds how a turn ended, what went wrong, and that the conversation was shortened', () => {
    expect(of('turn')).toMatchObject([{ state: 'done' }, { state: 'stopped' }])
    expect(of('note')).toMatchObject([
      { about: 'shortened', text: 'Conversation compacted' },
      { about: 'trouble', text: 'Overloaded' },
    ])
  })

  it('passes over a line that can hold nothing by how it starts, and no other', () => {
    const { skip, read } = workReader((tool) => tool, false)
    for (const line of lines) {
      if (skip?.(line.slice(0, 256))) expect(read(line), line).toBeNull()
    }
    expect(lines.filter((line) => skip?.(line.slice(0, 256)))).toHaveLength(4)
  })

  it('answers nothing for a line it does not know', () => {
    const user = (over: object) => JSON.stringify({ type: 'user', ...over })
    for (const line of [
      'not json',
      '[]',
      '{}',
      '{"type":"else"}',
      '{"type":"assistant"}',
      '{"type":"assistant","message":{"content":[1,null,{"type":"new"}]}}',
      '{"type":"system","subtype":"new"}',
      '{"type":"attachment"}',
      '{"type":"attachment","attachment":{"type":"queued_command"}}',
      user({}),
      user({ message: { content: [{ type: 'tool_result' }] } }),
      user({ message: { content: '<task-notification>no id</task-notification>' } }),
      user({ isSidechain: true, message: { content: 'a helper’s' } }),
    ]) {
      expect(workLine(line), line).toBeNull()
    }
    // A helper's own file is all beside the conversation, and read as one.
    const beside = user({ isSidechain: true, message: { content: 'find it' } })
    expect(workLine(beside, (tool) => tool, true)).toMatchObject([
      { kind: 'sent', text: 'find it' },
    ])
  })

  it('says how something left running came out, and which of it was no helper', () => {
    const came = (status: string, rest = '') =>
      workLine(
        JSON.stringify({
          type: 'user',
          origin: { kind: 'task-notification' },
          message: {
            content: `<task-notification><task-id>b1</task-id><status>${status}</status><summary>it came out</summary>${rest}</task-notification>`,
          },
        }),
      )?.[0]
    expect(came('completed')).toMatchObject({ thread: null, state: 'done', text: 'it came out' })
    expect(came('failed')).toMatchObject({ state: 'failed' })
    expect(came('killed', '<usage>1</usage>')).toMatchObject({ thread: 'b1', state: 'stopped' })
  })

  it('reads half-known questions, lists and helpers for what they do say', () => {
    const call = (name: string, input: unknown) =>
      workLine(
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', id: 't', name, input }] },
        }),
      )?.[1]
    expect(call('TodoWrite', { todos: [1, { content: 'a', status: 'new' }] })).toMatchObject({
      items: [{ text: 'a', state: null }],
    })
    expect(call('TodoWrite', {})).toBeUndefined()
    expect(call('TaskUpdate', {})).toBeUndefined()
    expect(call('TaskUpdate', { taskId: '2', status: 'deleted' })).toMatchObject({
      items: [{ state: 'dropped' }],
    })
    expect(
      call('AskUserQuestion', { questions: [1, {}, { question: 'x', options: [2] }] }),
    ).toMatchObject({
      asks: [{ ask: 'x', options: [] }],
    })
    expect(call('Task', 'words')).toMatchObject({ kind: 'helper', name: null, about: null })
  })

  it('says a helper that answered at once is done, and one that failed is', () => {
    const answer = (is_error: boolean) =>
      workLine(
        JSON.stringify({
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'x', is_error }] },
          toolUseResult: { status: 'completed', agentId: '../x', agentType: 'Explore' },
        }),
      )?.[1]
    expect(answer(false)).toMatchObject({ state: 'done', thread: null, name: 'Explore', text: 'x' })
    expect(answer(true)).toMatchObject({ state: 'failed' })
  })
})

describe('the helpers of a transcript', () => {
  it('are the newest first, each with what it was started for where that is said', async () => {
    const root = tmp('tade-cc-helpers-')
    const main = join(root, 's.jsonl')
    expect(await threadsOf(main)).toEqual([])
    const dir = join(root, 's', 'subagents')
    mkdirSync(join(dir, 'agent-folder.jsonl'), { recursive: true })
    writeFileSync(join(dir, 'agent-a1.jsonl'), '{}\n')
    writeFileSync(join(dir, 'agent-a1.meta.json'), '{"agentType":"Explore","finished":false}')
    writeFileSync(join(dir, 'agent-b2.jsonl'), '{}\n')
    writeFileSync(join(dir, 'notes.txt'), '')
    const threads = await threadsOf(main)
    expect(threads.map((one) => one.id).sort()).toEqual(['a1', 'b2'])
    expect(threads.find((one) => one.id === 'a1')).toMatchObject({ name: 'Explore', done: false })
    expect(threads.find((one) => one.id === 'b2')).toMatchObject({ name: null, done: null })
    expect(threadFile(main, 'a1')).toBe(join(dir, 'agent-a1.jsonl'))
    expect(threadFile(main, '../a1')).toBeNull()
  })
})
