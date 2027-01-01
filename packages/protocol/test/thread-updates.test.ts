import { describe, expect, it } from 'vitest'
import { ChannelSaid, ThreadViewSaid, threadsToldTo } from '../src/threads.ts'

// How the work asked for in a thread goes, on the wire: said whole to
// a device that reads them and not at all to an older one, which refuses a field it does not know.

const AT = '2027-01-01T09:00:00.000Z'
const view = {
  thread: null,
  lines: [
    { seq: 1, at: AT, by: 'you', kind: 'said', says: 'why?', to: ['@tade'], mark: 'working' },
    {
      seq: 3,
      at: AT,
      by: 'agent',
      kind: 'notice',
      says: 'opened #42',
      milestone: 'review',
      url: 'https://forge.test/42',
    },
  ],
  left: 0,
  agentWords: 'none',
  why: null,
  asks: [{ line: 1, to: '@tade', name: 'Tade', at: AT, says: 'Tade is thinking…' }],
  jobs: [
    {
      task: 'tade/ci',
      title: 'CI',
      state: 'working',
      at: AT,
      live: {
        is: 'working',
        says: 'Editing ci.yml',
        worked: { ms: 1, since: AT, atLeast: false },
        steps: null,
        ended: null,
      },
    },
  ],
}
const channel = {
  channel: 'channel:general',
  roots: [
    {
      thread: 'topic:a',
      title: 'CI',
      by: 'you',
      who: 'You',
      at: AT,
      says: 'why?',
      with: { who: 'nobody', name: 'Nobody' },
      faces: [],
      replies: 0,
      replied: null,
      state: { is: 'thinking', who: 'Tade', says: 'Tade is thinking…' },
      mark: 'seen',
      unread: false,
      followed: false,
      muted: false,
      pinned: false,
      rev: 'r',
    },
  ],
  left: 0,
  before: null,
  why: null,
}
const told = (name: string, body: unknown, threadUpdates: boolean) =>
  JSON.parse(
    threadsToldTo(name, JSON.stringify(body), {
      threadModels: true,
      threadOwners: true,
      attachments: true,
      channelStream: true,
      threadUpdates,
      catchUp: true,
    }),
  )

describe('how a thread’s work goes, told', () => {
  it('is whole for a device that reads it', () => {
    expect(ThreadViewSaid.parse(told('thread', view, true))).toEqual(view)
    expect(ChannelSaid.parse(told('channel', channel, true))).toEqual(channel)
  })

  it('is nowhere for one that does not, whose job and state stay as they were', () => {
    const older = told('thread', view, false)
    expect(JSON.stringify(older)).not.toMatch(/"(live|mark|milestone|url)"|thinking…/)
    expect(older.jobs[0]).toMatchObject({ task: 'tade/ci', state: 'working' })
    const { roots } = told('channel', channel, false)
    expect(roots[0]).not.toHaveProperty('mark')
    expect(roots[0].state).toEqual({ is: 'thinking', who: 'Tade' })
  })

  it('takes no address that is not a web one', () => {
    const lines = [{ ...view.lines[1], url: 'javascript:alert(1)' }]
    expect(ThreadViewSaid.safeParse({ ...view, lines }).success).toBe(false)
  })
})
