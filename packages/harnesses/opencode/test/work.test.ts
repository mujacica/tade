import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { exportedIn } from '../src/record.ts'
import { workOf } from '../src/work.ts'

// An agent's work in the document OpenCode exports of a session.

const FIXTURES = join(import.meta.dirname, '../../../../test/fixtures/transcripts/opencode/2.4.1')
const fixture = (name: string) => exportedIn(readFileSync(join(FIXTURES, name), 'utf8'))
const all = (doc = fixture('work.json')) => workOf(doc, { limit: 1000, after: -1 })
const step = (content: unknown[], over: object = {}) => ({
  id: 'm2',
  type: 'assistant',
  time: { created: 2 },
  content,
  ...over,
})
const doc = (...messages: Record<string, unknown>[]) => ({
  info: { id: 'ses_1' },
  messages: [{ id: 'm1', type: 'user', text: 'go', time: { created: 1 } }, ...messages],
})
const kinds = (...messages: Record<string, unknown>[]) =>
  all(doc(...messages)).events.map((one) => one.kind)

describe('an agent’s work in an OpenCode export', () => {
  it('holds what was said, thought, called and answered, as far as it is settled', () => {
    expect(all().events).toMatchObject([
      { kind: 'sent', text: 'make refunds work', images: ['picture', 'a.png'] },
      { kind: 'thought', text: 'Look first.', message: 'msg_2/0' },
      { kind: 'reply', text: 'Looking.', message: 'msg_2/1' },
      { kind: 'call', call: 'call_1', tool: 'tasks' },
      { kind: 'result', call: 'call_1', ok: false, text: 'not today' },
      { kind: 'call', call: 'call_2', tool: 'shell', input: { command: 'pnpm test' } },
      { kind: 'result', call: 'call_2', ok: true, text: '1 failed' },
      { kind: 'note', about: 'shortened' },
      { kind: 'note', about: 'trouble', text: 'overloaded' },
      { kind: 'reply', text: 'Refunds work.' },
      { kind: 'turn', state: 'done' },
      { kind: 'sent', text: 'and partial ones' },
      { kind: 'reply', text: 'Star' },
      { kind: 'call', call: 'call_3' },
      // The call is still running, so nothing after it has a number yet.
    ])
  })

  it('reads the real exports', () => {
    expect(all(fixture('stopped.json')).events.map((one) => one.kind)).toEqual([
      ...['sent', 'call', 'result', 'reply', 'turn'],
      ...['sent', 'turn', 'sent', 'reply', 'turn'],
    ])
    expect(all(fixture('refused.json')).events).toMatchObject([
      { kind: 'sent' },
      { kind: 'call' },
      { kind: 'result', ok: false, text: 'not today' },
      { kind: 'reply' },
      { kind: 'turn', state: 'done' },
    ])
  })

  it('numbers nothing that something earlier may still come in front of', () => {
    const text = { type: 'text', text: 'wor' }
    const call = (status: string) => ({ type: 'tool', id: 'c', name: 'shell', state: { status } })
    // Words being written; a call being written; a call being run; all of it done.
    expect(kinds(step([text]))).toEqual(['sent'])
    expect(kinds(step([text, call('pending')]))).toEqual(['sent', 'reply'])
    expect(kinds(step([text, call('running'), text]))).toEqual(['sent', 'reply', 'call'])
    expect(kinds(step([text, call('completed')]))).toEqual(['sent', 'reply', 'call', 'result'])
    // A step that ended with a call nothing answered goes on without one.
    const over = { time: { created: 2, completed: 3 } }
    expect(kinds(step([call('running'), text], over))).toEqual(['sent', 'call', 'reply'])
    // So does one something else came after, and not one whose next words only waited.
    const idle = { id: 'm3', type: 'idle', outcome: 'failed' }
    expect(kinds(step([text]), idle)).toEqual(['sent', 'reply', 'turn'])
    expect(kinds(step([text]), { id: 'm3', type: 'user', text: 'and' })).toEqual(['sent'])
    // Each is the same number whenever it is asked for.
    const was = all(doc(step([text, call('running')]))).events
    const now = all(doc(step([text, call('completed')]))).events
    expect(now.slice(0, was.length)).toEqual(was)
  })

  it('skips what it does not know, and waits for a compaction that has not ended', () => {
    expect(
      kinds({ id: 'm2', type: 'new' }, { id: 'm3', type: 'idle', outcome: 'interrupted' }),
    ).toEqual(['sent', 'turn'])
    expect(kinds({ id: 'm2', type: 'compaction', status: 'running' })).toEqual(['sent'])
    expect(kinds({ id: 'm2', type: 'compaction', status: 'failed' })).toEqual(['sent'])
    expect(
      kinds(step([1, { type: 'new' }, { type: 'tool' }], { time: { created: 2, completed: 3 } })),
    ).toEqual(['sent', 'call'])
    expect(kinds({ id: 'm2', type: 'user', files: [3, { mime: 'text/plain' }] })).toEqual([
      'sent',
      'sent',
    ])
  })

  it('is nothing for a session with nothing in it, and another for one put in its place', () => {
    expect(workOf(null, { limit: 5 })).toMatchObject({ record: '', events: [], reset: false })
    expect(workOf({ info: { id: 'x' }, messages: [] }, { limit: 5, record: 'was' }).reset).toBe(
      true,
    )
    const was = all(doc())
    const other = { ...doc(), info: { id: 'ses_2' } }
    expect(workOf(other, { limit: 5, after: 0, record: was.record })).toMatchObject({
      reset: true,
      next: 0,
    })
  })
})
