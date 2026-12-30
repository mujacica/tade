import { THREAD_LINE_WORDS, THREAD_WORDS, ThreadSaid, ThreadViewSaid } from '@tade/protocol/threads'
import { THREADS_OUT_MOST } from '@tade/web/threads-out'
import { describe, expect, it } from 'vitest'
import { sayable } from '../../src/wire/thread-reads.ts'
import { WORD_MOST } from '../../src/wire/work-words.ts'

// TADE-21: one thread whose `rev` ran past the protocol's 64 characters made
// the whole `threads` read throw, and a phone's #general said "something went
// wrong here" for all 36 of its threads. One that does not fit costs itself.

const thread = (key: string, rev: string) => ({
  key,
  kind: 'topic',
  home: 'channel:general',
  linkedInto: [],
  project: null,
  title: key,
  task: null,
  subjects: [],
  last: null,
  unread: 0,
  waiting: 0,
  state: 'open',
  pinned: false,
  followed: false,
  muted: false,
  rev,
})

describe('a list said to a device', () => {
  it('keeps every thread the schema takes, and says how many it could not', () => {
    const rows = [
      thread('topic:a1', 'r1'),
      thread('topic:b2', 'x'.repeat(65)),
      thread('topic:c3', 'r3'),
    ]
    const said = sayable(rows as ThreadSaid[], ThreadSaid, 'thread')
    expect(said.kept.map((one) => one.key)).toEqual(['topic:a1', 'topic:c3'])
    expect(said.dropped).toBe(1)
    expect(said.why).toBe('1 thread could not be said here')
  })

  it('says nothing where every one fits', () => {
    expect(sayable([thread('topic:a1', 'r1')] as ThreadSaid[], ThreadSaid, 'thread').why).toBeNull()
  })
})

describe('a thread’s view said to a device (Kenan, 30 Dec)', () => {
  it('takes a message past a row’s preview whole: its view is its words, never cut to 2,000', () => {
    const says = `${'x'.repeat(THREAD_WORDS * 3)} His main account is 611159.`
    const view = {
      thread: null,
      lines: [{ seq: 0, at: '2026-12-30T15:47:00.000Z', by: 'agent', kind: 'said', says }],
      left: 0,
      agentWords: 'read',
      why: null,
    }
    expect(ThreadViewSaid.parse(view).lines[0]?.says).toBe(says)
    // The projection, the agent's record and the protocol agree on the bound of one message.
    expect(THREADS_OUT_MOST.line).toBe(THREAD_LINE_WORDS)
    expect(WORD_MOST).toBe(THREAD_LINE_WORDS)
  })
})
