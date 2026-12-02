import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { workIn } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript } from '../../../../test/fixtures/worked.ts'
import { append, forgetRecord, lineOf, recordedIn, spendOf } from '../src/record.ts'
import { ACP_WORK, workLine } from '../src/work.ts'

// What the record a lane keeps of an ACP agent holds of its work, and the limit
// on that record: the one conversation Tade itself writes down.

describe('an agent’s work in the record of an ACP lane', () => {
  it('holds what was said, thought, listed and called', () => {
    expect(transcript('acp/1/work.jsonl').flatMap((line) => workLine(line) ?? [])).toMatchObject([
      { kind: 'sent', text: 'make refunds work' },
      { kind: 'thought', text: 'Look first.' },
      {
        kind: 'todo',
        whole: true,
        items: [
          { id: '1', text: 'Read', state: 'done' },
          { id: '2', text: 'Write', state: 'doing' },
          { id: '3', text: 'Test', state: 'waiting' },
          { id: '4', text: '?', state: null },
        ],
      },
      { kind: 'call', call: 'call-1', tool: 'execute' },
      { kind: 'result', call: 'call-1', ok: false, text: '1 failed' },
      { kind: 'reply', text: 'Refunds work.' },
      { kind: 'turn', state: 'done' },
      { kind: 'sent' },
      { kind: 'turn', state: 'stopped' },
      { kind: 'sent' },
      { kind: 'turn', state: 'failed', text: 'the agent refused to go on' },
    ])
    expect(workLine('not json')).toBeNull()
    for (const raw of [{ type: 'thought' }, { type: 'plan' }, { type: 'kept' }]) {
      expect(lineOf(JSON.stringify({ v: 1, at: 1, ...raw }))).toBeNull()
    }
    const odd = JSON.stringify({ v: 1, at: 1, type: 'plan', entries: [3, { content: 'a' }] })
    expect(lineOf(odd)).toMatchObject({ entries: [{ content: 'a', status: 'pending' }] })
  })
})

describe('the size of the record of an ACP lane', () => {
  const MOST = 20_000

  it('stays under its limit, keeping its newest lines and what a later start needs', async () => {
    const path = join(tmp('tade-acp-record-'), 'acp', 'one.jsonl')
    const write = (line: Parameters<typeof append>[1]) => append(path, line, MOST)
    write({ type: 'session', at: 1, agent: 'gemini', sessionId: 's1', resumed: false })
    write({ type: 'model', at: 2, model: 'pro' })
    const cost = { amount: 0.5, currency: 'USD' }
    write({ type: 'usage', at: 3, sessionId: 's0', used: 1, size: 2, cost })
    write({ type: 'usage', at: 3, sessionId: 's1', used: 1, size: 2, cost })
    const was = await workIn(path, { limit: 5 }, ACP_WORK)
    for (let n = 0; n < 500; n++) write({ type: 'sent', at: 10 + n, text: `words ${n}` })
    expect(statSync(path).size).toBeLessThanOrEqual(MOST)
    expect(readFileSync(path, 'utf8').split('\n').length).toBeGreaterThan(50)
    // Everything in it is still a line, and what it came to is what it was.
    for (const line of readFileSync(path, 'utf8').trimEnd().split('\n')) {
      expect(lineOf(line), line).not.toBeNull()
    }
    expect(await recordedIn(path)).toMatchObject({ agent: 'gemini', sessionId: 's1', model: 'pro' })
    expect(spendOf(await recordedIn(path)).usd).toBe(1)
    // A reader is told it is another record, and what is gone from it.
    const now = await workIn(path, { limit: 1000, after: was.next, record: was.record }, ACP_WORK)
    expect(now.reset).toBe(true)
    const { events } = await workIn(path, { limit: 1000 }, ACP_WORK)
    expect(events[0]).toMatchObject({ kind: 'note', about: 'shortened' })
    expect(events.at(-1)).toMatchObject({ kind: 'sent', text: 'words 499' })
  })

  it('is taken away with its task, and only where there is one', async () => {
    const path = join(tmp('tade-acp-record-'), 'one.jsonl')
    expect(await forgetRecord(path)).toBe(false)
    writeFileSync(path, '')
    expect(await forgetRecord(path)).toBe(true)
    expect(existsSync(path)).toBe(false)
    await expect(forgetRecord(tmp('tade-acp-folder-'))).rejects.toThrow()
  })

  it('leaves the record as it was where a shorter one could not be put in its place', () => {
    const path = join(tmp('tade-acp-record-'), 'one.jsonl')
    append(path, { type: 'sent', at: 1, text: 'first' }, 1_000_000)
    // Something in the way of the file it is written to first.
    mkdirSync(`${path}.next`)
    writeFileSync(join(`${path}.next`, 'held'), '')
    expect(() => append(path, { type: 'sent', at: 2, text: 'second' }, 10)).toThrow()
    expect(readFileSync(path, 'utf8').trimEnd().split('\n')).toHaveLength(2)
  })
})
