import type { PlaceView, Thread } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { placeRev, threadRev } from '../src/threads-out.ts'

// `tade/1`'s `ThreadSaid.rev` and `PlaceSaid.rev` take at most 64 characters.
// A rev that carried a thread's title whole broke every `threads` read with a
// long title in it: the phone's #general said "something went wrong here".
const MOST = 64

const thread = (title: string): Thread =>
  ({
    key: 'thread:tade/x',
    kind: 'task',
    home: 'channel:general',
    linkedInto: [],
    project: 'tade',
    title,
    task: 'tade/x',
    lines: [],
    left: 0,
    first: 0,
    last: 0,
    unread: 0,
    waiting: 0,
    subjects: [],
    pinned: false,
    followed: false,
    muted: false,
    archived: false,
    older: false,
    channels: ['channel:general'],
  }) as Thread

describe('a rev', () => {
  it('fits the protocol whatever the title, and moves when the title does', () => {
    const long = threadRev(thread('a'.repeat(300)), undefined)
    expect(long.length).toBeLessThanOrEqual(MOST)
    expect(long).not.toBe(threadRev(thread(`${'a'.repeat(299)}b`), undefined))
    expect(threadRev(thread('t'), undefined)).toBe(threadRev(thread('t'), undefined))
  })

  it('moves with what a press toggles', () => {
    const one = thread('t')
    expect(threadRev({ ...one, pinned: true }, undefined)).not.toBe(threadRev(one, undefined))
    expect(
      threadRev(one, { id: 'x', running: true, harness: 'h', cwd: '~', since: null }),
    ).not.toBe(threadRev(one, undefined))
  })

  it('of a channel fits too', () => {
    const place = {
      key: 'channel:general',
      name: 'g'.repeat(120),
      pinned: false,
      muted: false,
      archived: false,
      follows: Array.from({ length: 16 }, () => ({
        kind: 'task',
        projects: ['p'.repeat(100)],
        match: 'm'.repeat(200),
      })),
    } as unknown as PlaceView
    expect(placeRev(place).length).toBeLessThanOrEqual(MOST)
  })
})
