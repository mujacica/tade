import { placesFrom, type TadeEvent, threadArea, threadsFrom } from '@tade/core'
import {
  CATCH_UP_CARD_LINES,
  CATCH_UP_ORDER_MOST,
  CatchUpSaid,
  PlacesSaid,
  ThreadViewSaid,
  UNREAD_THREADS_PAGE,
  UnreadThreadsSaid,
} from '@tade/protocol/threads'
import {
  CARD_LINES_MOST,
  CATCH_UP_ORDER,
  catchUpOut,
  UNREAD_ROWS_MOST,
  unreadThreadsOut,
} from '@tade/web/catch-up-out'
import { placesOut, type ThreadsIn, threadViewOut } from '@tade/web/threads-out'
import { describe, expect, it } from 'vitest'

// What is new, said to a device: core's rules, in shapes the protocol takes, cut and counted.

const T0 = Date.parse('2027-01-01T09:00:00Z')
let seq = 0
const line = (type: string, detail: object): TadeEvent => {
  seq++
  return {
    seq,
    ts: new Date(T0 + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
  } as unknown as TadeEvent
}
const begun = (thread: string, more: object = {}) =>
  line('thread_started', {
    thread,
    home: 'channel:general',
    title: thread,
    said: 'why?',
    by: 'you',
    ...more,
  })
const reply = (thread: string, text: string) =>
  line('said_back', { thread, text, orchestrator: 'tade' })

const input = (events: TadeEvent[], more: object = {}): ThreadsIn => {
  const places = placesFrom(events)
  const now = T0 + 86_400_000
  const fold = threadsFrom(events, { places, now })
  const area = threadArea(fold, places)
  const clean = (text: string) => text.replaceAll('/Users/me', '~')
  return { fold, area, places, clean, agents: new Map(), now, ...more }
}

describe('what is new, said to a device', () => {
  it('uses the protocol’s own most', () => {
    expect([UNREAD_ROWS_MOST, CATCH_UP_ORDER, CARD_LINES_MOST]).toEqual([
      UNREAD_THREADS_PAGE,
      CATCH_UP_ORDER_MOST,
      CATCH_UP_CARD_LINES,
    ])
  })

  it('goes on from the last row shown, and counts what is left', () => {
    const keys = Array.from({ length: 130 }, (_, i) => `topic:t${i}`)
    const all = input(keys.flatMap((key) => [begun(key), reply(key, 'because')]))
    const first = UnreadThreadsSaid.parse(unreadThreadsOut(all, null))
    expect(first).toMatchObject({ left: 70, followed: 130, unread: 130 })
    expect(first.catchUp).toHaveLength(CATCH_UP_ORDER_MOST)
    const second = unreadThreadsOut(all, first.threads.at(-1)?.thread.key ?? null)
    const third = unreadThreadsOut(all, second.threads.at(-1)?.thread.key ?? null)
    expect(third.left).toBe(0)
    const seen = [first, second, third].flatMap((one) => one.threads.map((row) => row.thread.key))
    expect(new Set(seen).size).toBe(130)
  })

  it('shows a card up to its last line and no further, cleaned', () => {
    const events = [begun('topic:a')]
    for (let i = 0; i < 5; i++) events.push(reply('topic:a', `/Users/me/${i}`))
    const card = CatchUpSaid.parse(catchUpOut(input(events), 'topic:a', [], 2))
    expect(card.lines.map((one) => one.says)).toEqual(['~/0', '~/1'])
    expect(card).toMatchObject({
      left: 3,
      from: card.lines[0]?.seq,
      upTo: card.lines[1]?.seq,
      channel: { key: 'channel:general' },
    })
  })

  it('says why there is no card', () => {
    expect(catchUpOut(input([begun('topic:a')]), 'topic:a', []).why).toBe('Nothing in it is new.')
    expect(catchUpOut(input([]), 'topic:gone', []).why).toBe('there is no such thread')
  })

  it('names the automation that made a thread, and only its id once that is removed', () => {
    const events = [
      begun('topic:a', { by: 'schedule:nightly' }),
      line('thread_followed', { thread: 'topic:a', by: 'you' }),
      reply('topic:a', 'done'),
    ]
    const named = (known: object | null) => {
      const more = {
        modelOf: () => null,
        channelModel: () => null,
        notifyOf: () => 'all',
        channelNotify: () => 'all',
        wordsAt: () => null,
        automationOf: () => known,
      }
      const view = threadViewOut(input(events, { more }), 'topic:a', [], [])
      return view.thread?.automation
    }
    expect(named({ name: 'Nightly /Users/me', project: 'shop' })).toEqual({
      id: 'nightly',
      name: 'Nightly ~',
      project: 'shop',
    })
    expect(named(null)).toEqual({ id: 'nightly' })
  })

  it('never says nought', () => {
    const said = PlacesSaid.parse(placesOut(input([begun('topic:a')])))
    expect(said).not.toHaveProperty('unreadThreads')
    const view = ThreadViewSaid.parse(threadViewOut(input([begun('topic:a')]), 'topic:a', [], []))
    expect(view.thread).not.toHaveProperty('newReplies')
    expect(view).not.toHaveProperty('unseen')
  })

  it('puts NEW over an agent’s own words where its reply is drawn from its record', () => {
    const events = [
      begun('topic:a'),
      line('said_back', { thread: 'topic:a', n: 2, agent: 'here/a' }),
    ]
    const at = Date.parse(events[1]?.ts ?? '') - 500
    const view = threadViewOut(input(events), 'topic:a', [], [{ at, says: 'the fans' }])
    expect(view.lines.filter((one) => one.firstNew)).toHaveLength(1)
  })
})
