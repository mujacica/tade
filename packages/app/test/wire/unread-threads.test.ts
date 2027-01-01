import type { EventInput, TadeEvent } from '@tade/core'
import { CATCH_UP_SAYS } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { tally } from '../../src/catch-up.ts'
import {
  type AppState,
  channelTypedInto,
  initialState,
  threadTypedInto,
  withProjects,
} from '../../src/model.ts'
import { THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Threads } from '../../src/wire/threads.ts'

// The list of every channel's threads and catching up, over the real subject and core's own fold:
// what each press writes, and that looking writes nothing.

const T0 = Date.parse('2027-01-01T09:00:00Z')

function windowWith(...threads: string[]) {
  let seq = 0
  let state: AppState = { ...withProjects(initialState(), ['tade']), side: 'threads' }
  const written: { type: string; detail: Record<string, unknown> }[] = []
  const made = (type: string, detail: object): TadeEvent =>
    ({
      seq: ++seq,
      ts: new Date(T0 + seq * 1000).toISOString(),
      type,
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail,
    }) as unknown as TadeEvent
  const said = (thread: string, text: string) =>
    made('said_back', { thread, text, orchestrator: 'tade' })
  const events = threads.flatMap((thread) => [
    made('thread_started', {
      thread,
      home: 'channel:general',
      title: thread,
      said: `${thread}?`,
      by: 'you',
    }),
    said(thread, 'because'),
  ])
  const wire = {
    opts: {
      home: '/nowhere',
      config: { orchestrator: { per_company: false }, projects: {} },
      client: {
        scope: null,
        async *eventPages(filter: { types?: readonly string[] }) {
          const want = new Set(filter.types ?? [])
          yield events.filter((one) => want.has(one.type))
        },
        schedules: () => [],
        log: {
          append: async (one: EventInput) => {
            written.push({ type: one.type, detail: one.detail ?? {} })
            return made(one.type, one.detail ?? {})
          },
        },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => T0 + 3_600_000,
    openedAt: 0,
    draw: () => {},
    note: (err: unknown) => {
      throw err
    },
  } as unknown as Wiring
  const subject = new Threads(wire, { waiting: () => [], archiveWaiting: () => [] })
  const settle = async () => {
    for (let turn = 0; turn < 20; turn++) await new Promise((done) => setImmediate(done))
  }
  return {
    written,
    settle,
    subject,
    said,
    made,
    press: async (name: string, key = '') => {
      await subject.actions()[name]?.(key)
      await settle()
    },
    get state() {
      return state
    },
    get card() {
      return state.threads.all?.catching?.card?.thread ?? null
    },
    unread: (thread: string) =>
      subject.shown()?.fold.byKey.get(thread as never)?.unread ?? Number.NaN,
  }
}

describe('catching up', () => {
  it('reads nothing by looking, and only the card answered', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.catchUp)
    const first = window.card as string
    expect(first).not.toBeNull()
    expect(window.written).toEqual([])
    await window.press(THREADS_ACTIONS.read)
    expect(window.written.map((one) => one.type)).toEqual(['thread_seen'])
    expect(window.unread(first)).toBe(0)
    expect(window.card).not.toBe(first)
    await window.press(THREADS_ACTIONS.keep)
    expect(window.card).toBeNull()
    expect(tally(window.state.threads.all?.catching?.done ?? [])).toEqual({ read: 1, kept: 1 })
  })

  it('takes back the last answer, and that card is in front again', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.catchUp)
    const first = window.card as string
    await window.press(THREADS_ACTIONS.read)
    await window.press(THREADS_ACTIONS.undo)
    expect(window.card).toBe(first)
    expect(window.unread(first)).toBe(1)
    expect(window.state.threads.all?.catching?.said).toBe(CATCH_UP_SAYS.undone)
  })

  it('never marks read a line that came while the card was up', async () => {
    const window = windowWith('topic:a')
    await window.press(THREADS_ACTIONS.catchUp)
    window.subject.heard(window.said('topic:a', 'and another thing'))
    await window.settle()
    expect(window.written).toEqual([])
    await window.press(THREADS_ACTIONS.read)
    expect(window.unread('topic:a')).toBe(1)
    expect(window.card).toBe('topic:a')
  })

  it('answers once for a press made twice, and never for a card no longer in front', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.catchUp)
    const card = window.state.threads.all?.catching?.card
    const pressed = `${card?.upTo} ${card?.thread}`
    await Promise.all([
      window.press(THREADS_ACTIONS.read, pressed),
      window.press(THREADS_ACTIONS.read, pressed),
    ])
    await window.press(THREADS_ACTIONS.read, pressed)
    expect(window.written).toHaveLength(1)
  })

  it('goes on to the next card where this one was read on another device', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.catchUp)
    const { thread, upTo } = window.state.threads.all?.catching?.card ?? {}
    window.subject.heard(window.made('thread_seen', { thread, line: upTo, by: 'you' }))
    expect(window.card).not.toBe(thread)
    expect(window.card).not.toBeNull()
    expect(window.written).toEqual([])
  })

  it('comes back from a card’s thread to the next card, that one read', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.catchUp)
    const first = window.card as string
    await window.press(THREADS_ACTIONS.thread, first)
    expect(window.unread(first)).toBe(0)
    await window.press(THREADS_ACTIONS.back)
    expect(window.card).not.toBe(first)
    expect(window.card).not.toBeNull()
    expect(tally(window.state.threads.all?.catching?.done ?? [])).toEqual({ read: 1, kept: 0 })
  })

  it('puts what is typed in the card’s thread, and in no channel over the list', async () => {
    const window = windowWith('topic:a')
    await window.press(THREADS_ACTIONS.all)
    expect(channelTypedInto(window.state)).toBeNull()
    await window.press(THREADS_ACTIONS.catchUp)
    expect(threadTypedInto(window.state)).toBe('topic:a')
  })
})

describe('the list of every channel’s threads', () => {
  it('goes back from a thread to the same rows in the same order', async () => {
    const window = windowWith('topic:a', 'topic:b', 'topic:c')
    // Read as the place is drawn.
    window.subject.shown()
    await window.settle()
    await window.press(THREADS_ACTIONS.all)
    expect(window.written).toEqual([])
    await window.press(THREADS_ACTIONS.thread, 'topic:b')
    expect(window.state.threads).toMatchObject({ thread: 'topic:b', first: true })
    expect(window.unread('topic:b')).toBe(0)
    await window.press(THREADS_ACTIONS.back)
    expect(window.state.threads.thread).toBeNull()
    expect(window.state.threads.all).toMatchObject({
      pick: 'topic:b',
      held: ['topic:c', 'topic:b', 'topic:a'],
    })
    await window.press(THREADS_ACTIONS.back)
    expect(window.state.threads.all).toBeUndefined()
  })

  it('marks all as read, and takes that back', async () => {
    const window = windowWith('topic:a', 'topic:b')
    await window.press(THREADS_ACTIONS.all)
    await window.press(THREADS_ACTIONS.readAll)
    expect([window.unread('topic:a'), window.unread('topic:b')]).toEqual([0, 0])
    await window.press(THREADS_ACTIONS.undo)
    expect([window.unread('topic:a'), window.unread('topic:b')]).toEqual([1, 1])
    expect(window.written.map((one) => one.type)).toEqual(['threads_seen', 'threads_unseen'])
  })

  it('leaves the list for a channel chosen', async () => {
    const window = windowWith('topic:a')
    await window.press(THREADS_ACTIONS.all)
    await window.press(THREADS_ACTIONS.place, 'channel:general')
    expect(window.state.threads.all).toBeUndefined()
  })
})
