import { ThreadSaid } from '@tade/protocol/threads'
import { describe, expect, it } from 'vitest'
import { sayable } from '../../src/wire/thread-reads.ts'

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
