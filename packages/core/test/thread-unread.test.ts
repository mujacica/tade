import { describe, expect, it } from 'vitest'
import {
  type CatchUpAct,
  catchUpCard,
  catchUpWrites,
  caughtUpSays,
  newestLine,
  newReplies,
  placesFrom,
  readTo,
  type TadeEvent,
  threadArea,
  threadsFrom,
  unreadThreads,
  type Waiting,
} from '../src/index.ts'

// What is new across the channels: one list, one order, one number, and answers that mark up to
// the line that was on the screen and never past it.

const T0 = Date.parse('2027-01-01T09:00:00.000Z')
const DAY = 86_400_000

const line = (
  seq: number,
  type: string,
  detail: Record<string, unknown>,
  task: string | null = null,
  at = T0 + seq * 1_000,
): TadeEvent =>
  ({
    seq,
    ts: new Date(at).toISOString(),
    type,
    urgency: 'routine',
    task,
    run: null,
    detail,
  }) as TadeEvent

const started = (seq: number, id: string, more: Record<string, unknown> = {}) =>
  line(seq, 'thread_started', {
    thread: `topic:${id}`,
    home: 'channel:general',
    title: id,
    by: 'orchestrator',
    ...more,
  })
const reply = (seq: number, id: string, at?: number) =>
  line(seq, 'said_back', { thread: `topic:${id}`, text: `answer ${seq}` }, null, at)
const mine = (seq: number, id: string) =>
  line(seq, 'said', { thread: `topic:${id}`, text: 'and now?', by: 'you' })

function of(events: TadeEvent[], waiting: Waiting[] = [], now = T0 + DAY) {
  const places = placesFrom(events)
  const fold = threadsFrom(events, { places, waiting, now })
  return { places, fold, all: unreadThreads(threadArea(fold, places)) }
}

/** Press an answer as a surface does, and fold what it wrote. */
function press(events: TadeEvent[], act: CatchUpAct) {
  const { places, fold } = of(events)
  const writes = catchUpWrites(act, fold, places.seenAll)
  const seq = (events.at(-1)?.seq ?? 0) + 1
  const after =
    writes.does === 'writes'
      ? [...events, line(seq, writes.type, { ...writes.detail, by: 'you' })]
      : events
  return { writes, events: after, ...of(after) }
}
const unread = (events: TadeEvent[], id: string) => of(events).fold.byKey.get(`topic:${id}`)?.unread

describe('how far a thread was read', () => {
  const base = [started(1, 'a', { by: 'you' }), reply(2, 'a'), reply(3, 'a')]

  it('marks up to the line that was on the screen, so one that arrives meanwhile stays new', () => {
    const later = [...base, reply(4, 'a')]
    const got = press(later, { act: 'read', thread: 'topic:a', upTo: 3 })
    expect(got.writes).toMatchObject({
      does: 'writes',
      detail: { line: 3 },
      said: 'Marked as read',
    })
    expect(got.fold.byKey.get('topic:a')?.fresh.map((one) => one.seq)).toEqual([4])
  })

  it('never reads a line that arrived after the answer under an older time', () => {
    const got = press(base, { act: 'read', thread: 'topic:a', upTo: 3 })
    expect(unread([...got.events, reply(9, 'a', T0 + 1_500)], 'a')).toBe(1)
  })

  it('still honours a look from before looks named a line', () => {
    const old = line(4, 'thread_seen', { thread: 'topic:a', upTo: T0 + 2_000, by: 'you' })
    expect(unread([...base, old], 'a')).toBe(1)
  })

  it('takes an answer back to where its card began', () => {
    const card = catchUpCard(of(base).fold.byKey.get('topic:a') as never)
    const read = press(base, { act: 'read', thread: 'topic:a', upTo: card?.upTo ?? 0 })
    expect(unread(read.events, 'a')).toBe(0)
    const back = press(read.events, { act: 'keep', thread: 'topic:a', from: card?.from ?? 0 })
    expect(unread(back.events, 'a')).toBe(2)
  })

  it('writes nothing for what is so already, and refuses a thread there is not', () => {
    expect(press(base, { act: 'keep', thread: 'topic:a', from: 2 }).writes.does).toBe('nothing')
    const read = press(base, { act: 'read', thread: 'topic:a', upTo: 3 })
    expect(press(read.events, { act: 'read', thread: 'topic:a', upTo: 3 }).writes.does).toBe(
      'nothing',
    )
    expect(press(base, { act: 'read', thread: 'topic:no', upTo: 3 }).writes.does).toBe('refuses')
  })

  it('reads a whole thread up to its newest line and no further', () => {
    expect(readTo(of(base).fold.byKey.get('topic:a') as never)).toMatchObject({
      thread: 'topic:a',
      line: 3,
    })
  })
})

describe('Mark all as read', () => {
  const two = [started(1, 'a', { by: 'you' }), started(2, 'b'), reply(3, 'a'), reply(4, 'b')]
  const all = (events: TadeEvent[], id = 'm1', upTo = newestLine(of(events).fold)) =>
    press(events, { act: 'all', id, upTo })

  it('is one line up to what was there, and its Undo brings every thread back', () => {
    const got = all(two)
    expect(got.events).toHaveLength(two.length + 1)
    expect(got.all.unread).toBe(0)
    expect(of([...got.events, reply(20, 'b')]).all.unread).toBe(1)
    const back = press(got.events, { act: 'undo', id: 'm1' })
    expect(back.writes).toMatchObject({ said: 'Undone' })
    expect(back.all.unread).toBe(of(two).all.unread)
  })

  it('is one press however often it is sent, and refuses an Undo of none', () => {
    const got = all(two)
    expect(all(got.events).writes.does).toBe('nothing')
    expect(all(got.events, 'm2').writes.does).toBe('nothing')
    expect(press(two, { act: 'undo', id: 'm9' }).writes.does).toBe('refuses')
  })

  it('reaches no thread put back to unread after it', () => {
    const got = all(two)
    const kept = press(got.events, { act: 'keep', thread: 'topic:a', from: 3 })
    expect(
      kept.all.list.filter((one) => one.thread.unread > 0).map((one) => one.thread.key),
    ).toEqual(['topic:a'])
  })

  it('goes no further than the newest line there is', () => {
    expect(all(two, 'm1', 9_999).writes).toMatchObject({ detail: { line: 4 } })
  })
})

describe('what is followed by itself', () => {
  const followed = (events: TadeEvent[], key: string, waiting: Waiting[] = []) =>
    of(events, waiting).fold.byKey.get(key)?.followed

  it('is what the person wrote in and what Tade began for work they asked for', () => {
    expect(followed([started(1, 'a'), mine(2, 'a')], 'topic:a')).toBe(true)
    expect(followed([started(1, 'a', { their_words: true })], 'topic:a')).toBe(true)
    // As the lines of 1 Jan 2027 say it.
    expect(followed([started(1, 'a', { theirs: true })], 'topic:a')).toBe(true)
    expect(followed([started(1, 'a')], 'topic:a')).toBe(false)
  })

  it('gives way to what was said by hand', () => {
    const off = line(3, 'thread_unfollowed', { thread: 'topic:a', by: 'you' })
    expect(followed([started(1, 'a', { their_words: true }), mine(2, 'a'), off], 'topic:a')).toBe(
      false,
    )
  })

  it('leaves an automation’s alone until the person writes in it, and names which made it', () => {
    const made = started(1, 'a', { by: 'schedule:nightly' })
    const thread = of([made, reply(2, 'a')]).fold.byKey.get('topic:a')
    expect(thread).toMatchObject({ automation: 'nightly', followed: false, unread: 1 })
    expect(followed([made, mine(2, 'a')], 'topic:a')).toBe(true)
    expect(of([started(1, 'b')]).fold.byKey.get('topic:b')?.automation).toBeUndefined()
  })
})

describe('the list and the order of catching up', () => {
  const events = [
    line(1, 'place_made', { place: 'channel:design', name: 'design', by: 'you' }),
    started(2, 'read', { by: 'you' }),
    started(3, 'mine', { by: 'you' }),
    started(4, 'rest'),
    started(5, 'far', { home: 'channel:design' }),
    started(6, 'quiet'),
    reply(7, 'mine'),
    reply(8, 'rest'),
    reply(9, 'far'),
    line(10, 'thread_seen', { thread: 'topic:quiet', upTo: T0 + 6_000, line: 6, by: 'you' }),
  ]

  it('has unread first, newest at the top, then the followed ones that were read', () => {
    const { list, followed, unread: count } = of(events).all
    expect(list.map((one) => one.thread.key)).toEqual([
      'topic:far',
      'topic:rest',
      'topic:mine',
      'topic:read',
    ])
    expect([followed, count]).toEqual([1, 3])
    expect(list[0]?.channel.key).toBe('channel:design')
  })

  it('catches up on followed ones before the rest, and the rest by channel', () => {
    expect(of(events).all.catchUp.map((one) => [one.thread.key, one.group])).toEqual([
      ['topic:mine', 'followed'],
      ['topic:rest', 'rest'],
      ['topic:far', 'rest'],
    ])
  })

  it('puts what asks the person first', () => {
    const asked = { ...of(events).all.catchUp[2]?.thread, waiting: 1 } as never
    const { fold, places } = of(events)
    const area = threadArea(fold, places)
    const channels = area.channels.map((one) => ({
      ...one,
      threads: one.threads.map((each) => (each.key === 'topic:far' ? asked : each)),
    }))
    expect(unreadThreads({ channels }).catchUp[0]).toMatchObject({
      thread: { key: 'topic:far' },
      group: 'asks',
    })
  })

  it('counts nothing that is muted, thread or channel', () => {
    const muted = (type: string, detail: Record<string, unknown>) =>
      of([...events, line(11, type, { ...detail, by: 'you' })]).all
    expect(muted('thread_muted', { thread: 'topic:mine' }).followed).toBe(0)
    expect(muted('place_muted', { place: 'channel:design' }).unread).toBe(2)
  })
})

describe('a card', () => {
  const many = [started(1, 'a'), ...Array.from({ length: 10 }, (_, i) => reply(i + 2, 'a'))]

  it('is cut at the newest end, and its answer reads no line it did not show', () => {
    const card = catchUpCard(of(many).fold.byKey.get('topic:a') as never, 4)
    expect(card).toMatchObject({ from: 1, upTo: 4, left: 7 })
    const got = press(many, { act: 'read', thread: 'topic:a', upTo: card?.upTo ?? 0 })
    const next = catchUpCard(got.fold.byKey.get('topic:a') as never, 4)
    expect(next).toMatchObject({ from: 5, upTo: 8 })
  })

  it('is none where nothing is new', () => {
    expect(catchUpCard({ fresh: [], lines: [] })).toBeNull()
  })

  it('counts replies as new, and not the message they are under', () => {
    const thread = of([started(1, 'a'), reply(2, 'a'), reply(3, 'a')]).fold.byKey.get('topic:a')
    expect(thread?.unread).toBe(3)
    expect(newReplies(thread as never)).toBe(2)
  })
})

describe('what the end says', () => {
  it('names what was read and kept, and never a nought', () => {
    expect(caughtUpSays(3, 2)).toBe('3 threads read, 2 kept unread')
    expect(caughtUpSays(1, 0)).not.toContain('0')
    expect(caughtUpSays(0, 1)).not.toContain('0 ')
  })
})

describe('what it costs', () => {
  it('reads each thread’s lines once a pass, however many threads and marks there are', () => {
    const size = 5_000
    const events: TadeEvent[] = []
    for (let i = 0; i < size; i++)
      events.push(started(i * 2 + 1, `t${i}`), reply(i * 2 + 2, `t${i}`))
    const { fold, places } = of(events)
    let reads = 0
    const channels = threadArea(fold, places).channels.map((one) => ({
      ...one,
      threads: one.threads.map(
        (each) =>
          new Proxy(each, {
            get: (on, name) => {
              if (name === 'lines') reads++
              return Reflect.get(on, name)
            },
          }),
      ),
    }))
    expect(unreadThreads({ channels }).unread).toBe(size)
    expect(reads).toBe(0)
  })
})
