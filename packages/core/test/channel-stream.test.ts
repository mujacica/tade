import { describe, expect, it } from 'vitest'
import { channelStream, isStreamCursor, streamState } from '../src/channel-stream.ts'
import { ConfigSchema } from '../src/config.ts'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { settingsOf } from '../src/settings.ts'
import { channelAnswersOf } from '../src/thread-models.ts'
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

  it('shows what Tade first said in a thread it began, never only the title it gave it', () => {
    const events = [
      line('thread_started', {
        thread: 'topic:o',
        home: 'channel:general',
        title: 'Weekly notes',
        said: 'Weekly notes',
        by: 'orchestrator',
      }),
      back('topic:o', { n: 1 }),
      back('topic:o', { n: 2 }),
    ]
    const thread = one(events, 'topic:o')
    expect([thread.root?.type, thread.root?.n, thread.replies]).toEqual(['said_back', 1, 1])
  })
})

describe('who answers in a thread, and what it waits for', () => {
  it('keeps who answered before anybody said: its own agent, a task’s, else the orchestrator', () => {
    expect(one([started('topic:a', 'hi')], 'topic:a').with).toBe('orchestrator')
    const own = [started('topic:a', 'hi'), back('topic:a', { author: 'agent' })]
    expect(one(own, 'topic:a').with).toBe('agent')
    expect(one([line('task_done', {}, 'tade/fix')], 'task:tade/fix').with).toBe('tade/fix')
  })

  it('is as it was begun, and as last changed; a mention in it changes nothing', () => {
    const events = [started('topic:a', 'hi', { answerer: 'agent' })]
    events.push(line('said', { thread: 'topic:a', text: '@ci how far?', to: ['tade/ci'] }))
    expect(one(events, 'topic:a').with).toBe('agent')
    events.push(line('thread_with', { thread: 'topic:a', answerer: 'nobody' }))
    expect(one(events, 'topic:a').with).toBe('nobody')
    events.push(line('thread_with', { thread: 'topic:a', answerer: 'nonsense here' }))
    expect(one(events, 'topic:a').with).toBe('nobody')
  })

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

describe('who answers a new thread', () => {
  it('is its channel’s answer, else every thread’s, else the orchestrator', () => {
    expect(channelAnswersOf(ConfigSchema.parse({}), 'channel:general')).toEqual({
      answers: 'orchestrator',
      from: 'default',
    })
    const config = ConfigSchema.parse({
      threads: { answers: 'agent' },
      channels: { ideas: { answers: 'nobody' } },
    })
    expect(channelAnswersOf(config, 'channel:ideas')).toEqual({
      answers: 'nobody',
      from: 'channel',
    })
    expect(channelAnswersOf(config, 'channel:releases').answers).toBe('agent')
    const rows = settingsOf(config).flatMap((group) => group.settings)
    expect(rows.find((row) => row.path === 'channels.ideas.answers')?.value).toBe('nobody')
    expect(rows.find((row) => row.path === 'threads.answers')?.value).toBe('agent')
  })
})
