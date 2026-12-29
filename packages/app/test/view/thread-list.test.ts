import type { Thread, ThreadLine } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import {
  agentWordOf,
  ageOf,
  factsOf,
  firstUnreadAt,
  lastWords,
  recentThreads,
  sortThreads,
} from '../../src/view/thread-list.ts'
import { NOW, utcDate } from '../screens/scenarios/fixtures.ts'

// What the Threads place says about a thread (design §4.1 and the addendum): the
// order a channel is sorted in, the threads you were last in, when something
// happened in words a person reads, and the facts under a title.

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const said = (at: number, by: ThreadLine['by'], says: string, kind: ThreadLine['kind'] = 'said') =>
  ({ seq: at, at, type: 'said', by, kind, says }) as ThreadLine

function thread(key: string, over: Partial<Thread> = {}): Thread {
  return {
    key,
    kind: 'topic',
    home: 'channel:general',
    linkedInto: [],
    project: null,
    title: key,
    task: null,
    lines: [],
    left: 0,
    first: NOW - DAY,
    last: NOW - DAY,
    unread: 0,
    waiting: 0,
    subjects: [],
    pinned: false,
    followed: false,
    muted: false,
    archived: false,
    older: false,
    channels: ['channel:general'],
    messages: 0,
    automations: 0,
    titled: 'first-words',
    ...over,
  } as Thread
}

describe('a channel’s order', () => {
  const threads = [
    thread('topic:b', { title: 'banana', last: NOW - 1 * MINUTE, first: NOW - 3 * DAY }),
    thread('topic:a', { title: 'Apple', last: NOW - 5 * MINUTE, first: NOW - 1 * DAY, unread: 2 }),
    thread('topic:c', {
      title: 'cherry',
      last: NOW - 9 * MINUTE,
      first: NOW - 2 * DAY,
      unread: 1,
      muted: true,
    }),
  ]
  const keys = (sort: Parameters<typeof sortThreads>[1]) =>
    sortThreads(threads, sort).map((one) => one.key)

  it('is newest activity first by default', () => {
    expect(keys('recent')).toEqual(['topic:b', 'topic:a', 'topic:c'])
  })
  it('puts what has something unread first, never a muted one', () => {
    expect(keys('unread')).toEqual(['topic:a', 'topic:b', 'topic:c'])
  })
  it('is newest begun first, then by name ignoring case', () => {
    expect(keys('created')).toEqual(['topic:a', 'topic:c', 'topic:b'])
    expect(keys('name')).toEqual(['topic:a', 'topic:b', 'topic:c'])
  })
})

describe('RECENT', () => {
  it('is the threads you wrote in or read, newest first, never an archived one, at most five', () => {
    const wrote = thread('topic:w', { lines: [said(NOW - 3 * MINUTE, 'you', 'hello')] })
    const read = thread('topic:r')
    const archived = thread('topic:x', {
      archived: true,
      lines: [said(NOW - MINUTE, 'you', 'gone')],
    })
    const never = thread('topic:n', { lines: [said(NOW - MINUTE, 'agent', 'nobody asked')] })
    const many = Array.from({ length: 6 }, (_, i) =>
      thread(`topic:m${i}`, { lines: [said(NOW - (10 + i) * MINUTE, 'device', 'from the phone')] }),
    )
    const fold = { threads: [wrote, read, archived, never, ...many] } as never
    const seen = new Map([['topic:r', NOW - 2 * MINUTE]])
    const recent = recentThreads({ fold, seen }).map((one) => one.thread.key)
    expect(recent).toEqual(['topic:r', 'topic:w', 'topic:m0', 'topic:m1', 'topic:m2'])
  })
})

describe('when, as a list says it', () => {
  it('is minutes, the time today, Yesterday, a weekday, then the date — never a bare 3d', () => {
    expect(ageOf(NOW - 20_000, NOW, utcDate)).toBe('now')
    expect(ageOf(NOW - 9 * MINUTE, NOW, utcDate)).toBe('9m')
    expect(ageOf(NOW - 2 * 60 * MINUTE, NOW, utcDate)).toBe('12:00')
    expect(ageOf(NOW - DAY, NOW, utcDate)).toBe('Yesterday')
    expect(ageOf(NOW - 3 * DAY, NOW, utcDate)).toBe('Thu')
    expect(ageOf(NOW - 30 * DAY, NOW, utcDate)).toBe('14 Aug')
    expect(ageOf(0, NOW, utcDate)).toBe('')
  })
})

describe('the facts under a title', () => {
  it('says its agent, model, messages, automations and what asks you, and no kind word', () => {
    const one = thread('topic:f', { messages: 14, automations: 2, waiting: 1, muted: true })
    const model = { label: 'Opus 5.5', from: 'default' as const, account: null, pending: false }
    expect(factsOf(one, 'idle', model)).toEqual({
      glyph: '◆',
      agent: 'idle',
      rest: 'Opus 5.5 · 14 msgs · ⏱ 2 · ? 1 · muted',
    })
    expect(
      factsOf(
        thread('topic:g', { messages: 1, autoArchived: true, archived: true }),
        null,
        undefined,
      ),
    ).toEqual({
      glyph: '',
      agent: '',
      rest: '1 msg · archived for going quiet',
    })
  })

  it('reads its agent asking you over working, and working from the lanes', () => {
    const agents = new Map([['topic:a', 'working' as const]])
    expect(agentWordOf({ key: 'topic:a', waiting: 1 }, agents)).toBe('asks you')
    expect(agentWordOf({ key: 'topic:a', waiting: 0 }, agents)).toBe('working')
    expect(agentWordOf({ key: 'topic:b', waiting: 0 }, agents)).toBeNull()
  })

  it('says who spoke last in a line, never a notice, and … for words only in its file', () => {
    const lines = [
      said(1, 'you', 'why is my fan going?\nand loud'),
      said(2, 'tade', 'made a task', 'notice'),
    ]
    expect(lastWords(thread('topic:l', { lines }))).toBe('You: why is my fan going?')
    expect(lastWords(thread('topic:l', { lines: [said(3, 'agent', '')] }))).toBe('agent: …')
    expect(
      lastWords(thread('task:tade/fix', { task: 'tade/fix', lines: [said(4, 'agent', 'done')] })),
    ).toBe('fix: done')
  })
})

describe('the ─ New ─ rule', () => {
  it('goes above the first agent or Tade line said after you last looked, never your own', () => {
    const lines = [
      said(10, 'you', 'q'),
      said(20, 'you', 'again'),
      said(30, 'agent', 'a'),
      said(40, 'orchestrator', 'b'),
    ]
    expect(firstUnreadAt(thread('topic:n', { lines }), 15)).toBe(30)
    expect(firstUnreadAt(thread('topic:n', { lines }), 40)).toBeNull()
  })
})
