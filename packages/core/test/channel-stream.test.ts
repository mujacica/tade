import { describe, expect, it } from 'vitest'
import { channelStream, isStreamCursor, streamState } from '../src/channel-stream.ts'
import { ConfigSchema } from '../src/config.ts'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { settingsOf } from '../src/settings.ts'
import { threadArea, threadsFrom } from '../src/threads.ts'

// A channel is the message each of its threads hangs from, and a thread says who answers in it,
// what it is waiting for and whether the person follows it: all of it a fold over the lines.

const T0 = Date.parse('2026-12-30T09:00:00.000Z')
let seq = 0
const line = (type: string, detail: Record<string, unknown>, task: string | null = null) =>
  ({
    seq: ++seq,
    ts: new Date(T0 + seq * 60_000).toISOString(),
    type,
    task,
    lane: null,
    run: null,
    urgency: 'routine',
    detail,
  }) as unknown as TadeEvent

const started = (thread: string, said: string, more: Record<string, unknown> = {}) =>
  line('thread_started', {
    thread,
    home: 'channel:general',
    title: said.slice(0, 20),
    said,
    by: 'you',
    ...more,
  })
const back = (thread: string, more: Record<string, unknown> = {}) =>
  line('said_back', { thread, n: 1, author: 'tade', surface: 'tade', ...more })

const fold = (events: TadeEvent[]) => {
  const places = placesFrom(events)
  const threads = threadsFrom(events, { places, now: T0 + 3_600_000 })
  return { places, threads, area: threadArea(threads, places) }
}
const one = (events: TadeEvent[], key: string) => {
  const found = fold(events).threads.byKey.get(key)
  if (!found) throw new Error(`no thread ${key}`)
  return found
}

describe('a channel’s stream', () => {
  it('is each thread’s own words in the order said, and a reply moves none of them', () => {
    const events = [
      started('topic:a', 'what is eating my disk?'),
      started('topic:b', 'note: ask Regal about the price', { answerer: 'nobody' }),
      back('topic:a', { from: '@tade' }),
    ]
    const { roots, left, before } = channelStream(fold(events).threads.threads, 'channel:general')
    expect(roots.map((each) => [each.line.says, each.replies, each.faces])).toEqual([
      ['what is eating my disk?', 1, ['@tade']],
      ['note: ask Regal about the price', 0, []],
    ])
    expect([left, before]).toEqual([0, null])
    expect(channelStream(fold(events).threads.threads, 'channel:releases').roots).toEqual([])
  })

  it('pages back without repeating or skipping, whatever is said between two looks', () => {
    const events = Array.from({ length: 7 }, (_, i) => started(`topic:p${i}`, `message ${i}`))
    const threads = () => fold(events).threads.threads
    const newest = channelStream(threads(), 'channel:general', { most: 3 })
    expect(newest.left).toBe(4)
    expect(isStreamCursor(newest.before ?? '')).toBe(true)
    events.push(started('topic:new', 'said meanwhile'), back('topic:p0'))
    const older = channelStream(threads(), 'channel:general', { most: 3, before: newest.before })
    const oldest = channelStream(threads(), 'channel:general', { most: 3, before: older.before })
    const said = [oldest, older, newest].flatMap((page) => page.roots.map((r) => r.line.says))
    expect(said).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `message ${i}`))
    expect(oldest.before).toBeNull()
  })

  it('takes an archived thread’s message out, and brings it back with a new line', () => {
    const events = [
      started('topic:a', 'old'),
      line('thread_archived', { thread: 'topic:a', auto: true }),
    ]
    const roots = () => channelStream(fold(events).threads.threads, 'channel:general').roots
    expect(roots()).toEqual([])
    events.push(line('said', { thread: 'topic:a', text: 'and now?' }))
    expect(roots().map((each) => each.line.says)).toEqual(['old'])
  })

  const opened = (by: string, title: string, said = title) =>
    line('thread_started', { thread: 'topic:o', home: 'channel:general', title, said, by })
  const agents = { author: 'agent' }

  it.each([
    ['you', 'what is eating my disk?', agents],
    ['device c2512d3d', 'what is eating my disk?', {}],
    ['orchestrator', 'Weekly notes', {}],
    ['orchestrator', 'Find what filled the disk', agents],
    ['schedule:disk', 'check my disk every morning', agents],
  ])(
    'hangs a thread %s opened from what it was opened with, and counts its answers',
    (by, said, more) => {
      const thread = one(
        [opened(by, said), back('topic:o', more), back('topic:o', more)],
        'topic:o',
      )
      expect([thread.root?.type, thread.root?.says, thread.replies]).toEqual([
        'thread_started',
        said,
        2,
      ])
    },
  )

  it('shows the question of a helper’s thread from before, without `Background:`', () => {
    // `topic:e15a116a`, as its journal has it: one question, answered once.
    const said = 'Background: Find what filled the disk'
    const thread = one([opened('orchestrator', said), back('topic:o', agents)], 'topic:o')
    expect([thread.root?.says, thread.title, thread.replies, thread.answered]).toEqual([
      'Find what filled the disk',
      'Find what filled the disk',
      1,
      ['here/o'],
    ])
  })

  it('leaves a person’s own `Background:` as they wrote it', () => {
    const said = 'Background: we moved last week'
    expect(one([opened('you', said)], 'topic:o').root?.says).toBe(said)
  })

  it.each([
    ['nothing said', ''],
    ['its placeholder as its words', 'New thread'],
  ])('hangs a thread opened empty, with %s, from the first words said in it', (_, said) => {
    const events = [opened('orchestrator', 'New thread', said)]
    // Work made there, or its agent speaking first, is no opening.
    events.push(line('conversation_attached', { integration: 'tade', thread: 'topic:o' }, 'tade/x'))
    expect(one(events, 'topic:o').root?.type).toBe('thread_started')
    events.push(line('said', { thread: 'topic:o', text: 'why is the fan on?' }))
    events.push(back('topic:o', agents))
    const thread = one(events, 'topic:o')
    expect([thread.root?.says, thread.replies]).toEqual(['why is the fan on?', 1])
  })

  it('never hangs a thread from its agent’s answer, though nobody had said anything', () => {
    const thread = one([opened('you', 'New thread', ''), back('topic:o', agents)], 'topic:o')
    expect([thread.root?.says, thread.replies]).toEqual(['New thread', 1])
  })

  it('hangs a schedule’s run from the run, and the work it made answers under it', () => {
    const run = { schedule: 'nightly', ran: true, thread: 'run:nightly', home: 'channel:general' }
    const events = [
      line('task_created', { intent_spoken: 'look at the night' }, 'tade/night'),
      line('schedule_fired', { ...run, title: 'Nightly look' }, 'tade/night'),
      back('run:nightly', { author: 'agent', from: 'tade/night' }),
    ]
    const thread = one(events, 'run:nightly')
    expect([thread.root?.says, thread.replies]).toEqual(['Nightly look', 1])
  })

  it('hangs a watch’s finding from what it found', () => {
    const at = { thread: 'finding:ci:red', home: 'channel:general' }
    const events = [
      line('watch_found', { schedule: 'ci', key: 'red', title: 'CI is red', ...at }),
      back('finding:ci:red'),
    ]
    const thread = one(events, 'finding:ci:red')
    expect([thread.root?.says, thread.replies]).toEqual(['CI is red', 1])
  })
})

describe('what a thread waits for', () => {
  it('is asked until each it asked has answered that line', () => {
    const events = [started('topic:a', 'hi', { to: ['@tade'] })]
    const first = seq
    events.push(line('said', { thread: 'topic:a', text: 'and you?', to: ['@tade', 'tade/ci'] }))
    const second = seq
    const asks = () => one(events, 'topic:a').asks.map((ask) => [ask.seq, ask.to])
    expect(asks()).toEqual([
      [first, '@tade'],
      [second, '@tade'],
      [second, 'tade/ci'],
    ])
    events.push(back('topic:a', { from: '@tade', answers: first }))
    expect(asks()).toEqual([
      [second, '@tade'],
      [second, 'tade/ci'],
    ])
    events.push(back('topic:a', { author: 'agent', from: 'tade/ci', answers: second }))
    expect(asks()).toEqual([[second, '@tade']])
    expect(one(events, 'topic:a').answered).toEqual(['@tade', 'tade/ci'])
  })

  it('says why nobody answered, until it is asked again', () => {
    const events = [started('topic:a', 'hi', { to: ['@tade'] })]
    const at = seq
    events.push(
      line('thread_trouble', {
        thread: 'topic:a',
        says: 'Tade could not',
        from: '@tade',
        answers: at,
      }),
    )
    expect(streamState(one(events, 'topic:a'))).toEqual({ state: 'failed', who: '@tade' })
    events.push(line('thread_retried', { thread: 'topic:a', answers: at }))
    expect(streamState(one(events, 'topic:a'))).toEqual({ state: 'thinking', who: '@tade' })
    events.push(back('topic:a', { from: '@tade', answers: at }))
    expect(streamState(one(events, 'topic:a'))).toBeNull()
  })

  it('says the orchestrator on it from its main conversation, and a question or a failure before it', () => {
    const events = [started('topic:a', 'an idea', { to: [] })]
    expect(streamState(one(events, 'topic:a'))).toBeNull()
    expect(streamState(one(events, 'topic:a'), () => false, '@tade')).toEqual({
      state: 'working',
      who: '@tade',
    })
    const asked = [started('topic:b', 'is it in?', { to: ['@tade'] })]
    expect(streamState(one(asked, 'topic:b'), () => false, '@tade')?.state).toBe('thinking')
  })

  it('leaves a message kept as a note before every message asked unasked', () => {
    const old = [started('topic:old', 'ask Regal about the price', { to: [] })]
    expect(one(old, 'topic:old').asks).toEqual([])
  })
})

describe('following a thread', () => {
  it('follows one begun from a phone at once, so its first reply tells (F6)', () => {
    const events = [started('topic:a', 'hi', { by: 'device d_1' })]
    expect(one(events, 'topic:a').followed).toBe(true)
    const his = [started('topic:b', 'weekly', { by: 'orchestrator' })]
    expect(one(his, 'topic:b').followed).toBe(false)
  })

  it('stays unfollowed after more is written in it, until it is followed again (F7)', () => {
    const events = [started('topic:a', 'hi'), line('thread_unfollowed', { thread: 'topic:a' })]
    events.push(line('said', { thread: 'topic:a', text: 'more' }))
    expect(one(events, 'topic:a').followed).toBe(false)
    events.push(line('thread_followed', { thread: 'topic:a' }))
    expect(one(events, 'topic:a').followed).toBe(true)
  })

  it('numbers a channel by the followed threads with something new, and is bold for the rest', () => {
    const events = [
      started('topic:a', 'mine'),
      started('topic:b', 'weekly', { by: 'orchestrator' }),
      back('topic:a', { n: 3 }),
      back('topic:b', { n: 4 }),
      back('topic:b', { n: 5 }),
    ]
    const general = fold(events).area.channels[0]
    expect([general?.unread, general?.unreadFollowed]).toEqual([2, 1])
  })
})
