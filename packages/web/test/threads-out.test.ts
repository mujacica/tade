import type { PlaceView, Thread } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { placeRev, threadOut, threadRev } from '../src/threads-out.ts'

// `tade/1`'s `ThreadSaid.rev` and `PlaceSaid.rev` take at most 64 characters.
// A rev that carried a thread's title whole broke every `threads` read with a
// long title in it: the phone's #general said "something went wrong here".
const MOST = 64

const thread = (title: string): Thread =>
  ({
    key: 'task:tade/x',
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
    fresh: [],
    read: { line: 0, upTo: 0 },
    theirs: false,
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
    titled: 'tade',
    agents: [],
    with: 'orchestrator',
    root: null,
    replies: 0,
    replied: null,
    answered: [],
    asks: [],
    jobs: [],
    wrote: false,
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
      threadRev(one, {
        id: 'x',
        running: true,
        turning: false,
        harness: 'h',
        cwd: '~',
        since: null,
      }),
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

describe('a thread as a channel’s stream draws it', () => {
  const line = (seq: number, says: string) => ({
    seq,
    at: seq * 60_000,
    type: 'said',
    by: 'you' as const,
    kind: 'said' as const,
    says,
  })
  const input = { clean: (text: string) => text, agents: new Map() }

  it('says its first line and how many came after it', () => {
    const one = { ...thread('t'), lines: [line(1, 'Why?'), line(2, 'Because'), line(3, 'Ok')] }
    const out = threadOut(one, input)
    expect(out.opening).toMatchObject({ by: 'you', says: 'Why?' })
    expect(out.replies).toBe(2)
    expect(threadOut(thread('t'), input)).toMatchObject({ replies: 0 })
  })

  // 30 Dec: an agent's lane stays alive between turns, and its thread said `thinking…` for hours.
  it('is working only while its agent is in a turn, never because its lane is alive', () => {
    const agent = { id: 'here/k', harness: 'durable', cwd: '~', since: null }
    const state = (running: boolean, turning: boolean, gone = false) =>
      threadOut(thread('t'), {
        ...input,
        agents: new Map([[thread('t').key, { ...agent, running, turning, gone }]]),
      })
    expect(state(true, true).state).toBe('working')
    // Its turn ended, or the window came back to an agent that waits.
    expect(state(true, false)).toMatchObject({ state: 'open', agent: { state: 'running' } })
    // Stopped or gone mid-turn: what it last said of its turn stands for nothing.
    expect(state(false, true)).toMatchObject({ state: 'open', agent: { state: 'stopped' } })
    expect(state(false, true, true)).toMatchObject({ state: 'open', agent: { state: 'gone' } })
    // Never the orchestrator's: a thread with no agent of its own is in no turn.
    expect(threadOut(thread('t'), input).state).toBe('open')
  })

  it('says no first line once it is no longer kept, and counts the lines that went', () => {
    const out = threadOut({ ...thread('t'), left: 5, lines: [line(9, 'later')] }, input)
    expect(out.opening).toBeUndefined()
    expect(out.replies).toBe(5)
  })
})
