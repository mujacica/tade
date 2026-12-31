import { describe, expect, it } from 'vitest'
import { appKey } from '../../src/keys.ts'
import { type AppState, initialState, keyAction, setDictation } from '../../src/model.ts'
import { THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { NewThreads } from '../../src/wire/new-threads.ts'
import type { Threads } from '../../src/wire/threads.ts'
import { INBOX } from '../screens/scenarios/machines.ts'
import { THREAD_LINES, threadsFacts } from '../screens/scenarios/threads.ts'

// The doors to a thread from anywhere in the window: every one leads to the
// Threads place, and none to the pane beside the orchestrator.

const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)

function doors(from: Partial<AppState> = {}) {
  let state: AppState = { ...initialState(), ...from }
  const drafts: string[] = []
  const told: string[] = []
  const ran: string[] = []
  const wire = {
    opts: { config: {}, client: {} },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => 0,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const threads = {
    newDraft: (place: string) => drafts.push(place),
    told: async (type: string) => told.push(type),
    shown: () => facts,
  } as unknown as Threads
  const subject = new NewThreads(wire, {
    threads,
    run: (action) => {
      ran.push(action)
    },
  })
  return {
    press: (name: string) => subject.actions()[name]?.(''),
    drafts,
    told,
    ran,
    state: () => state,
  }
}

describe('a thread asked for from anywhere', () => {
  it('is a line on #general in Threads, with nothing written before the first send', async () => {
    const on = doors()
    await on.press('new-thread')
    expect(on.drafts).toEqual(['channel:general'])
    expect(on.told).toEqual([])
  })

  it('goes to the Threads place on ctrl+j, never to a tab below', async () => {
    const on = doors({ bottom: 'orchestrator' })
    await on.press('threads-tab')
    expect(on.ran).toEqual([THREADS_ACTIONS.side])
    expect(on.state().bottom).toBe('orchestrator')
  })

  it('opens the next thread with something unread in Threads, and says where there is none', async () => {
    const on = doors({ side: 'threads', threads: { place: 'channel:general', thread: null } })
    await on.press('next-unread')
    expect(on.ran).toHaveLength(1)
    expect(on.ran[0]).toContain(THREADS_ACTIONS.thread)
    const last = on.ran[0]?.slice(THREADS_ACTIONS.thread.length) ?? ''
    const first = doors({ side: 'threads', threads: { place: 'channel:general', thread: last } })
    await first.press('previous-unread')
    expect(first.ran).toEqual([])
    expect(first.state().notice).toContain('has anything unread')
  })
})

describe('their keys', () => {
  const press = (data: string) => appKey(data, {})

  it('ctrl+j goes to Threads from an empty line, and is a new line on a typed one', () => {
    expect(press('\x1b[106;5u')).toBe('threads-tab')
    expect(keyAction('threads-tab', initialState())).toEqual({ kind: 'run', action: 'threads-tab' })
    const typing = setDictation(initialState(), 'half a sentence')
    expect(keyAction('threads-tab', typing)).toEqual({ kind: 'none' })
  })

  it('ctrl+shift+t starts a thread, as ctrl+t opens a terminal', () => {
    expect(press('\x1b[116;6u')).toBe('new-thread')
    expect(keyAction('new-thread', initialState())).toEqual({ kind: 'run', action: 'new-thread' })
  })

  it('alt+up and alt+down step through the unread only in Threads', () => {
    expect(press('\x1b[1;3A')).toBe('previous-unread')
    expect(press('\x1b[1;3B')).toBe('next-unread')
    const there: AppState = { ...initialState(), side: 'threads' }
    expect(keyAction('next-unread', there)).toEqual({ kind: 'run', action: 'next-unread' })
    expect(keyAction('previous-unread', initialState())).toEqual({ kind: 'none' })
  })
})
