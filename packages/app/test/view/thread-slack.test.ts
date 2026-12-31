import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { Thread, ThreadLine } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { lineRows } from '../../src/view/threads.ts'

// A thread's line in the window reads as Slack draws it: a table laid out
// as one rather than its pipes, Slack's `*bold*` and the rest as emphasis,
// and Tade's own notices still plain words.

const thread = { key: 'topic:t', kind: 'topic', task: null } as unknown as Thread

const drawn = (says: string, kind: ThreadLine['kind'] = 'said', width = 80): string[] =>
  lineRows(
    { seq: 1, at: 0, type: 'said_back', by: 'agent', kind, says } as ThreadLine,
    thread,
    width,
    PLAIN,
    NO_POINTER,
    () => '15:42',
    new Map(),
  ).map((row) => stripTerminalSequences(row.text))

describe('a thread’s line in the window', () => {
  it('lays a table out as a table, never as its pipes', () => {
    const rows = drawn(
      'Here they are:\n| ID | Name | Email |\n|---|---|---|\n| 776486 | Joseph | j@x.example |\n| 154255 | Emma | e@x.example |',
    )
    expect(rows[1]).toContain('Here they are:')
    expect(rows.some((row) => row.includes('┌'))).toBe(true)
    expect(rows.some((row) => /│ 776486 +│ Joseph +│ j@x\.example +│/.test(row))).toBe(true)
    expect(rows.some((row) => row.includes('|---'))).toBe(false)
  })

  it('reads Slack’s marks as emphasis, its links by their words and its bullets as a list', () => {
    const rows = drawn('*bold* _it_ ~gone~ `code`\n• one\n• two\n<https://x.example/a|the page>')
    expect(rows[1]).toContain('bold it gone code')
    expect(rows[1]).not.toContain('*')
    expect(rows.some((row) => row.includes('- one'))).toBe(true)
    expect(rows.some((row) => row.includes('the page'))).toBe(true)
    expect(rows.join('\n')).not.toContain('<https')
  })

  it('keeps who said it and when on its head row, and its words under them', () => {
    const rows = drawn('one\ntwo')
    // A topic's own agent, by its id off the key.
    expect(rows[0]).toMatch(/^ \[A\] t \(AGENT\) {2}15:42 *$/)
    expect(rows.slice(1).map((row) => row.trim())).toEqual(['one', 'two'])
  })

  it('leaves Tade’s own notices as the words they are', () => {
    expect(drawn('*not* bold', 'notice')[1]).toContain('*not* bold')
  })
})
