import {
  LIVE_STEPS_MOST,
  placesFrom,
  type TadeEvent,
  THREAD_LIVE_STATES,
  THREAD_MILESTONES,
  threadArea,
  threadsFrom,
} from '@tade/core'
import { REACTION_STATES } from '@tade/core/slack-reactions'
import {
  ChannelSaid,
  THREAD_LIVES,
  THREAD_MARKS,
  THREAD_STEPS_MOST,
  ThreadViewSaid,
  THREAD_MILESTONES as WIRE_MILESTONES,
} from '@tade/protocol/threads'
import { channelOut } from '@tade/web/channel-out'
import { type ThreadsIn, threadViewOut } from '@tade/web/threads-out'
import { describe, expect, it } from 'vitest'
import { type LiveSources, liveInOf } from '../../src/wire/thread-updates.ts'

// The same work said to a device: the words of the rules, in shapes the protocol takes.

const T0 = Date.parse('2027-01-01T09:00:00Z')
const TASK = 'tade/ci'
const line = (seq: number, type: string, detail: object, task: string | null = null) =>
  ({
    seq,
    ts: new Date(T0 + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  }) as unknown as TadeEvent
const EVENTS = [
  line(1, 'thread_started', {
    thread: 'topic:a',
    home: 'channel:general',
    title: 'CI',
    said: 'why is CI slow?',
    by: 'you',
    to: ['@tade'],
  }),
  line(2, 'conversation_attached', { integration: 'tade', thread: 'topic:a', answers: 1 }, TASK),
]

const sources = (over: Partial<LiveSources> = {}): LiveSources => ({
  client: {
    lanes: () => [{ id: `${TASK}/agent`, alive: true }] as never,
    turnOf: () => 'running',
    workers: {
      doingByTask: () => [
        { task: TASK, did: [{ at: 5, tool: 'Edit', about: 'ci.yml', ok: null }], ends: [] },
      ],
    },
  },
  tasks: [{ task: TASK, state: 'working' }],
  queued: [],
  worked: new Map([[TASK, { ms: 60_000, unknown: false, since: T0 }]]),
  ...over,
})

const input = (from: LiveSources, clean = (text: string) => text): ThreadsIn => {
  const places = placesFrom(EVENTS)
  const fold = threadsFrom(EVENTS, { places, now: T0 + 60_000 })
  const more = {
    modelOf: () => null,
    channelModel: () => null,
    notifyOf: () => 'all',
    channelNotify: () => 'all',
    wordsAt: () => null,
    calledState: () => 'working',
    jobOf: () => ({ title: 'Faster CI', doing: null, model: null }),
    ahead: () => 0,
    answering: () => true,
    liveIn: (task: string) => liveInOf(from, task),
  }
  return {
    fold,
    area: threadArea(fold, places),
    places,
    clean,
    agents: new Map(),
    now: T0 + 60_000,
    more,
  } as unknown as ThreadsIn
}

describe('the same, said to a device', () => {
  it('uses the words the rules use', () => {
    expect(THREAD_MARKS).toEqual(REACTION_STATES)
    expect(WIRE_MILESTONES).toEqual(THREAD_MILESTONES)
    expect(THREAD_LIVES).toEqual(THREAD_LIVE_STATES)
    expect(THREAD_STEPS_MOST).toBe(LIVE_STEPS_MOST)
  })

  it('is one live message on the job, one mark under the message, and who is thinking', () => {
    const view = ThreadViewSaid.parse(threadViewOut(input(sources()), 'topic:a', [], []))
    expect(view.jobs).toHaveLength(1)
    expect(view.jobs?.[0]?.live).toMatchObject({
      is: 'working',
      says: expect.stringContaining('ci.yml'),
      worked: { ms: 60_000, since: new Date(T0).toISOString(), atLeast: false },
      ended: null,
    })
    expect(view.lines.find((one) => one.to?.length)?.mark).toBe('working')
    expect(view.asks?.[0]?.says).toBe('Tade is thinking…')
  })

  it('is on a channel’s message too', () => {
    const { roots } = ChannelSaid.parse(channelOut(input(sources()), 'channel:general', null))
    expect(roots[0]).toMatchObject({ mark: 'working', state: { says: 'Tade is thinking…' } })
  })

  it('has its words cleaned', () => {
    const cleaned = input(sources(), (text) => text.replaceAll('ci.yml', '[hidden]'))
    const view = threadViewOut(cleaned, 'topic:a', [], [])
    expect(view.jobs?.[0]?.live?.says).toContain('[hidden]')
  })
})
