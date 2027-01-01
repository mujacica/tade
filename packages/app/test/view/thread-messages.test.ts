import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { Thread, ThreadLine } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { messageRows, wordsOfLine } from '../../src/view/threads.ts'
import { widthOf } from '../../src/width.ts'

// Kenan's three, as the window draws a thread (30 Dec): an agent's long reply "cut with …", and
// messages with "no separation" — every line one row after the last, its markdown flattened into
// one paragraph. A thread draws every word of a message, an agent's as markdown with its
// paragraphs and lists, each message under its own head and a row of room before the next.

const AT = Date.parse('2026-12-30T15:47:00Z')
const thread = {
  key: 'topic:c10dd852',
  kind: 'topic',
  task: null,
} as unknown as Thread
const line = (over: Partial<ThreadLine>): ThreadLine => ({
  seq: 1,
  at: AT,
  type: 'said',
  by: 'you',
  kind: 'said',
  says: '',
  ...over,
})
const ANSWER = [
  'This thread runs inside your **control room**.',
  '',
  '- **Me:** the agent of this thread, `here/c10dd852`.',
  '- **The orchestrator:** the control room’s own coordinating agent.',
  '',
  'Everything on the database side I ran myself. His main account is 611159.',
].join('\n')

const drawn = (lines: ThreadLine[], replies?: ReadonlyMap<number, string> | null) => {
  const rows = messageRows(
    lines,
    thread,
    90,
    PLAIN,
    NO_POINTER,
    () => '15:47',
    new Map(),
    [],
    replies,
  )
  for (const row of rows) expect(widthOf(row.text)).toBe(90)
  return rows.map((row) => stripTerminalSequences(row.text).trimEnd())
}

describe('a thread’s messages', () => {
  it('draws a reply the journal keeps by number with its file’s words, never a bare “…”', () => {
    const filed = line({ seq: 2, type: 'said_back', by: 'agent', n: 2, says: '' })
    const rows = drawn([filed], new Map([[2, ANSWER]]))
    expect(rows.join('\n')).toContain('His main account is 611159.')
    expect(rows.some((row) => row.trim() === '…')).toBe(false)
    // Before its file is read it says so; read and not there, it says it could not be read.
    expect(drawn([filed], null).join('\n')).toContain('reading what was said…')
    expect(drawn([filed], new Map()).join('\n')).toContain('could not be read')
    expect(wordsOfLine(filed, undefined)).toBe('')
  })

  it('keeps every word of a long reply, with nothing cut from its end', () => {
    const long = `${'word '.repeat(2_400)}the end.`
    const rows = drawn([line({ by: 'agent', says: long })])
    expect(rows.join(' ')).toContain('the end.')
    expect(rows.join(' ')).not.toContain('…')
  })

  it('draws an agent’s markdown with its paragraphs and list, not as one run of words', () => {
    const rows = drawn([line({ by: 'agent', says: ANSWER })])
    const bullets = rows.filter((row) => /^\s+- /.test(row))
    expect(bullets).toHaveLength(2)
    expect(rows.join('\n')).not.toContain('**')
    // A blank row between the paragraph and the list, and between the list and the last paragraph.
    const first = rows.findIndex((row) => row.includes('control room'))
    expect(rows[first + 1]?.trim()).toBe('')
  })

  it('puts each message under its own head, with a row of room before the next', () => {
    const rows = drawn([
      line({ seq: 1, by: 'you', says: 'who runs this thread, what orchestrator?' }),
      line({ seq: 2, at: AT + 1_000, by: 'agent', says: ANSWER }),
    ])
    expect(rows[0]).toBe(' [Y] You  15:47')
    expect(rows[1]).toBe('     who runs this thread, what orchestrator?')
    expect(rows[2]?.trim()).toBe('')
    // Said by its agent's name, never a bare `agent` (who answered, PR #108).
    expect(rows[3]).toBe(' [A] c10dd852 (AGENT)  15:47')
    expect(rows[4]).toContain('This thread runs inside your control room.')
  })

  it('runs one author’s messages within five minutes under one head', () => {
    const rows = drawn([
      line({ seq: 1, by: 'you', says: 'first' }),
      line({ seq: 2, at: AT + 60_000, by: 'you', says: 'second' }),
      line({ seq: 3, at: AT + 10 * 60_000, by: 'you', says: 'much later' }),
    ])
    expect(rows.filter((row) => row.includes('[Y] You'))).toHaveLength(2)
    expect(rows.slice(0, 3)).toEqual([' [Y] You  15:47', '     first', '     second'])
  })

  it('keeps the person’s own line breaks, and their asterisks as they typed them', () => {
    const rows = drawn([line({ says: 'two things:\n1. *this*\n2. that' })])
    expect(rows.slice(1)).toEqual(['     two things:', '     1. *this*', '     2. that'])
  })
})

describe('what was said with words in a thread', () => {
  const files = [
    { id: 'a'.repeat(24), name: 'shot.png', picture: true },
    { id: 'b'.repeat(24), name: 'build.log', picture: false },
  ]
  it('is drawn by name under its words, each opened by a press', () => {
    const rows = messageRows(
      [line({ says: 'why did this fail?', files })],
      thread,
      90,
      PLAIN,
      NO_POINTER,
      () => '15:47',
      new Map(),
      [],
      undefined,
    )
    const words = rows.map((row) => stripTerminalSequences(row.text).trim())
    expect(words).toContain('▣ shot.png')
    expect(words).toContain('▣ build.log')
    const targets = JSON.stringify(rows)
    for (const { id } of files) expect(targets).toContain(`threads-file:${id}`)
  })
})
