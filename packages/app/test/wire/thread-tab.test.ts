import { describe, expect, it } from 'vitest'
import { type AppState, initialState, showThreadTab, THREAD_TAB } from '../../src/model.ts'
import { THREAD_TAB_ACTIONS } from '../../src/view/thread-below.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { ThreadTab } from '../../src/wire/thread-tab.ts'
import type { Threads } from '../../src/wire/threads.ts'

// The lower pane's Threads tab on a chat from before threads (THREADS-FLOW.md
// §4.8): how its agent stands is read off its lane, never the journal in a
// frame; Start agent brings it back under its old id through the one door a
// typed line goes through, and Stop stops it by that id.

const NOW = Date.parse('2026-12-27T09:45:00.000Z')

function tab(
  opts: {
    alive?: boolean
    back?: { said: string; resumed: boolean } | null
    refuses?: string
  } = {},
) {
  let state: AppState = showThreadTab(initialState(), 'task:chats/30')
  const stopped: string[] = []
  const brought: string[] = []
  const lane = {
    id: 'chats/30/agent',
    alive: opts.alive === true,
    startedAt: NOW - 60_000,
    spec: { cwd: '/tmp/somewhere' },
  }
  const wire = {
    opts: {
      config: { surfaces: { window: { keys: {} } } },
      client: {
        lane: (id: string) => (id === lane.id ? lane : null),
        stopAgent: async (task: string) => {
          stopped.push(task)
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
    now: () => NOW,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const subject = new ThreadTab(wire, {
    threads: {} as Threads,
    run: () => {},
    ...(opts.back !== undefined
      ? {
          bringBackChat: async (thread: string) => {
            brought.push(thread)
            // The real door refuses in words: one that never was, a harness that cannot be asked.
            if (opts.refuses) throw new Error(opts.refuses)
            return opts.back ?? null
          },
        }
      : {}),
  })
  return { subject, stopped, brought, state: () => state }
}

describe('a new thread in the lower pane', () => {
  it('opens New thread as a draft, with no journal line before the first send', async () => {
    let state = initialState()
    const drafts: { place: string; below: boolean | undefined }[] = []
    const appended: { type: string; detail: Record<string, unknown> }[] = []
    const wire = {
      opts: { config: { surfaces: { window: { keys: {} } } }, client: {} },
      get state() {
        return state
      },
      put: (next: AppState) => {
        state = next
      },
      live: null,
      now: () => NOW,
      draw: () => {},
      note: () => {},
    } as unknown as Wiring
    const threads = {
      newDraft: (place: string, below?: boolean) => {
        drafts.push({ place, below })
        state = {
          ...state,
          side: 'threads',
          bottom: THREAD_TAB,
          bottomThread: null,
          threads: { place, thread: null, draft: { place } },
        }
      },
      told: async (type: string, detail: Record<string, unknown>) => {
        appended.push({ type, detail })
      },
    } as unknown as Threads
    const subject = new ThreadTab(wire, { threads, run: () => {} })

    await subject.actions()['new-thread']?.('')

    expect(drafts).toEqual([{ place: 'channel:general', below: true }])
    expect(appended).toEqual([])
    expect(state.bottom).toBe(THREAD_TAB)
    expect(state.bottomThread).toBeNull()
  })
})

describe('the Threads tab on a chat from before threads', () => {
  it('says it stopped, read off its lane, and offers to bring it back', () => {
    expect(tab().subject.facts()).toEqual({
      threadTab: { thread: 'task:chats/30', agent: { agent: 'chats/30', state: 'stopped' } },
    })
  })

  it('says it is running, since when and where, while its lane is', () => {
    expect(tab({ alive: true }).subject.facts()).toEqual({
      threadTab: {
        thread: 'task:chats/30',
        agent: {
          agent: 'chats/30',
          state: 'running',
          since: NOW - 60_000,
          cwd: '/tmp/somewhere',
        },
      },
    })
  })

  it('brings it back through the door a typed line goes through, and says what that was', async () => {
    const on = tab({ back: { said: 'chats/30 is back as a new conversation…', resumed: false } })
    await on.subject.actions()[THREAD_TAB_ACTIONS.start]?.('')
    expect(on.brought).toEqual(['task:chats/30'])
    expect(JSON.stringify(on.state())).toContain('chats/30 is back as a new conversation')
  })

  it('says it is running already rather than starting it twice', async () => {
    const on = tab({ alive: true, back: null })
    await on.subject.actions()[THREAD_TAB_ACTIONS.start]?.('')
    expect(JSON.stringify(on.state())).toContain('chats/30 is running already')
  })

  it('says in words what bringing it back refused, rather than throwing at the press', async () => {
    const on = tab({ back: null, refuses: 'no chat called chats/30 was ever opened here' })
    await on.subject.actions()[THREAD_TAB_ACTIONS.start]?.('')
    expect(on.brought).toEqual(['task:chats/30'])
    expect(JSON.stringify(on.state())).toContain('no chat called chats/30 was ever opened here')
  })

  it('stops it by its own id', async () => {
    const on = tab({ alive: true })
    await on.subject.actions()[THREAD_TAB_ACTIONS.stop]?.('')
    expect(on.stopped).toEqual(['chats/30'])
  })
})
