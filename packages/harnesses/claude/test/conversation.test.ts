import { mkdirSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { historyIn } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { recordFor } from '../src/conversation.ts'
import { historyLine, sessionIdFor, spentIn } from '../src/transcript.ts'
import { workLine } from '../src/work.ts'

// Where Claude Code keeps a task's conversation, named so it can be measured,
// and a record an older Tade joined across machines still read as it was said.

const TASK = 'tade/orchestrator-test'
const SESSION = sessionIdFor(TASK)

function user(id: string, parent: string | null, text: string): string {
  return JSON.stringify({
    parentUuid: parent,
    type: 'user',
    message: { role: 'user', content: text },
    uuid: id,
    timestamp: '2026-11-23T10:00:00.000Z',
    sessionId: SESSION,
  })
}

function reply(id: string, parent: string, text: string, message: string): string {
  return JSON.stringify({
    parentUuid: parent,
    message: {
      id: message,
      type: 'message',
      role: 'assistant',
      model: 'claude-fake',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 3, output_tokens: 5 },
    },
    type: 'assistant',
    uuid: id,
    timestamp: '2026-11-23T10:00:01.000Z',
    sessionId: SESSION,
  })
}

describe("where a task's record is", () => {
  it('is where Claude Code filed it, and before it has one, where it files the folder’s', async () => {
    const account = tmp('tade-claude-record-')
    const cwd = await realpath(tmp('tade-claude-record-work-'))
    const fresh = await recordFor(TASK, cwd, account)
    expect(fresh).toBe(
      join(account, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`),
    )
    mkdirSync(join(account, 'projects', 'elsewhere'), { recursive: true })
    const filed = join(account, 'projects', 'elsewhere', `${SESSION}.jsonl`)
    writeFileSync(filed, `${user('u', null, 'hi')}\n`)
    expect(await recordFor(TASK, cwd, account)).toBe(filed)
  })
})

describe('a record an older Tade joined across machines', () => {
  // Its copies carry ids Claude Code never makes (version 5): what is drawn and
  // counted is the original's, once.
  const original = [
    user('00000000-0000-4000-8000-000000000001', null, 'remember the word heron'),
    reply(
      '00000000-0000-4000-8000-000000000002',
      '00000000-0000-4000-8000-000000000001',
      'Noted: heron.',
      'msg_1',
    ),
  ]
  const copies = [
    user(
      '00000000-0000-5000-8000-000000000011',
      '00000000-0000-4000-8000-000000000002',
      'remember the word heron',
    ),
    reply(
      '00000000-0000-5000-8000-000000000012',
      '00000000-0000-5000-8000-000000000011',
      'Noted: heron.',
      'msg_1',
    ),
  ]
  const lines = [...original, ...copies]

  it('draws each line once, and counts each answer once', async () => {
    const record = join(tmp('tade-claude-joined-'), 'record.jsonl')
    writeFileSync(record, `${lines.join('\n')}\n`)
    const page = await historyIn(record, { limit: 100 }, (line) => historyLine(line))
    const said = page.items.flatMap((one) => ('text' in one ? [one.text] : []))
    expect(said.filter((text) => text.includes('heron'))).toHaveLength(2)
    const replies = lines.flatMap((line) => workLine(line) ?? [])
    expect(replies.filter((one) => one.kind === 'reply')).toHaveLength(1)
    expect(spentIn(lines.join('\n'))).toEqual(spentIn(original.join('\n')))
  })
})
