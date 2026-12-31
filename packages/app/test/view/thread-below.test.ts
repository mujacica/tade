import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../../src/frame.ts'
import { appKey } from '../../src/keys.ts'
import {
  type AppState,
  initialState,
  keyAction,
  laneWithKeyboard,
  openedThread,
  setDictation,
  showThreadTab,
  THREAD_TAB,
  threadTypedInto,
} from '../../src/model.ts'
import { PLAIN } from '../../src/skin.ts'
import { splitThread, terminalSplitActed, terminalSplitShown } from '../../src/split.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { renderStrip } from '../../src/view/strip.ts'
import {
  type ThreadAgentShown,
  threadTabLabel,
  unreadThreadStep,
} from '../../src/view/thread-below.ts'
import { widthOf } from '../../src/width.ts'
import { INBOX } from '../screens/scenarios/machines.ts'
import { THREAD_LINES, threadsFacts } from '../screens/scenarios/threads.ts'

// The lower pane's Threads tab (THREADS-FLOW.md §6): one tab, a view of the
// thread opened last, beside the orchestrator and the terminals, with its head
// saying how its agent stands and the line under it sending into it.

const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)
const NOW = Date.parse('2026-09-13T14:00:04Z')

const strip = (state: AppState, over: Partial<Frame> = {}, width = 140, height = 14): string[] => {
  const drawn = renderStrip(
    state,
    { width, height: 40, screen: '', now: NOW, threads: facts, ...over },
    width,
    height,
    PLAIN,
    NO_POINTER,
  )
  for (const row of drawn.rows) expect(widthOf(row)).toBe(width)
  expect(drawn.rows).toHaveLength(height)
  return drawn.rows.map((row) => stripTerminalSequences(row))
}

const onTopic = (): AppState => showThreadTab({ ...initialState(), project: 'tade' }, 'topic:r060')
const onDraft = (): AppState => ({
  ...initialState(),
  side: 'threads',
  bottom: THREAD_TAB,
  bottomThread: null,
  dictation: '',
  threads: { place: 'channel:general', thread: null, draft: { place: 'channel:general' } },
})

describe('the Threads tab', () => {
  it('sits after the orchestrator, named by the thread and its home, and draws the thread', () => {
    // Tall enough for the thread's first messages: each is a head row, its words, and a gap.
    const rows = strip(onTopic(), {}, 140, 30)
    const tabs = rows[0] ?? ''
    expect(tabs.indexOf('orchestrator')).toBeLessThan(tabs.indexOf('# Release 0.6.0 · # releases'))
    const body = rows.join('\n')
    expect(body).toContain('release-0-6-0 in tade; linked it here.')
    expect(body).toContain('Yes: build 14 is in TestFlight.')
    // Coming to it opens the line in it; closed, the line says who a bare line goes to.
    expect(body).toContain('↳ # releases › Release 0.6.0 ─ To Tade ▾')
    expect(strip(setDictation(onTopic(), null)).join('\n')).toContain(
      'Ask Tade · @<task> · / commands',
    )
  })

  it('is not there before any thread was opened', () => {
    expect(strip(initialState())[0]).not.toContain('#')
  })

  it('draws an unsent New thread as a draft, with no thread key yet', () => {
    const rows = strip(onDraft())
    const body = rows.join('\n')
    expect(rows[0]).toContain('✎ New thread')
    expect(body).toContain('Nothing written yet')
    expect(body).toContain('# general')
    expect(body).not.toContain('No thread open')
    expect(threadTypedInto(onDraft())).toBeNull()
  })

  it('says a stopped agent is brought back by typing, and offers to start it', () => {
    const agent: ThreadAgentShown = { agent: 'here/r060', state: 'stopped' }
    const closed = setDictation(onTopic(), null)
    const body = strip(closed, { threadTab: { thread: 'topic:r060', agent } }, 200).join('\n')
    expect(body).toContain('agent here/r060 stopped · type to bring it back')
    expect(body).toContain('Start agent')
    expect(body).toContain('Reply · @ asks somebody else · / commands')
  })

  it('says a running agent has no task, how long and where, with Stop', () => {
    const agent: ThreadAgentShown = {
      agent: 'here/r060',
      state: 'running',
      since: NOW - 3 * 60_000,
      cwd: '~',
    }
    const body = strip(onTopic(), { threadTab: { thread: 'topic:r060', agent } }).join('\n')
    expect(body).toContain('agent here/r060 · running 3m · in ~')
    expect(body).toContain('Stop')
  })

  it('holds its shape however narrow and short the pane', () => {
    for (const [width, height] of [
      [40, 3],
      [60, 6],
      [200, 30],
    ] as const) {
      strip(onTopic(), {}, width, height)
      strip(onDraft(), {}, width, height)
    }
  })

  it('says a thread gone from the journal, rather than drawing nothing', () => {
    const body = strip(showThreadTab(initialState(), 'topic:gone')).join('\n')
    expect(body).toContain('topic:gone is not a thread here any more.')
  })

  it('cuts its label to the room, keeping the title', () => {
    const thread = facts.fold.byKey.get('topic:r060') ?? null
    expect(threadTabLabel(thread, 'topic:r060', facts.area, 80)).toBe(
      '# Release 0.6.0 · # releases',
    )
    expect(threadTabLabel(thread, 'topic:r060', facts.area, 12)).toMatch(/^# Release/)
  })
})

describe('which thread the tab shows', () => {
  it('follows the thread opened last, without coming in front', () => {
    const state = openedThread(initialState(), 'topic:r060')
    expect(state.bottomThread).toBe('topic:r060')
    expect(state.bottom).not.toBe(THREAD_TAB)
  })

  it('is where a line typed with it in front goes, before the Threads place', () => {
    const state = {
      ...showThreadTab(initialState(), 'topic:r060'),
      side: 'threads' as const,
      threads: { place: null, thread: 'task:tade/intake-webhooks' },
    }
    expect(threadTypedInto(state)).toBe('topic:r060')
    expect(threadTypedInto({ ...state, bottom: 'orchestrator' })).toBe('task:tade/intake-webhooks')
  })

  it('comes in front on nothing where no thread was ever opened', () => {
    const state = initialState()
    expect(showThreadTab(state)).toBe(state)
  })

  it('comes back to an unsent lower-pane draft', () => {
    const state = { ...onDraft(), bottom: 'orchestrator' }
    expect(showThreadTab(state).bottom).toBe(THREAD_TAB)
    expect(showThreadTab(state).bottomThread).toBeNull()
  })

  it('drops the draft when a real thread takes its tab', () => {
    const state = showThreadTab(onDraft(), 'topic:r060')
    expect(state.threads.draft).toBeUndefined()
    expect(threadTypedInto(state)).toBe('topic:r060')
  })
})

describe('its keys', () => {
  const press = (data: string) => appKey(data, {})

  it('ctrl+j comes to the Threads tab from an empty line, and is a new line on a typed one', () => {
    expect(press('\x1b[106;5u')).toBe('threads-tab')
    expect(keyAction('threads-tab', initialState())).toEqual({ kind: 'run', action: 'threads-tab' })
    const typing = setDictation(initialState(), 'half a sentence')
    expect(keyAction('threads-tab', typing)).toEqual({ kind: 'none' })
  })

  it('ctrl+shift+t starts a thread, as ctrl+t opens a terminal', () => {
    expect(press('\x1b[116;6u')).toBe('new-thread')
    expect(keyAction('new-thread', initialState())).toEqual({ kind: 'run', action: 'new-thread' })
  })
})

describe('a terminal beside the thread', () => {
  const dev = { id: 'term-dev', project: 'tade', name: 'dev' }
  const withTerminal = (): AppState => ({ ...onTopic(), terminals: [dev] })

  it('puts the thread in front with the terminal beside it, the line still the thread’s', () => {
    const state = splitThread({ ...withTerminal(), bottom: 'term-dev' }, 'term-dev')
    expect(state.bottom).toBe(THREAD_TAB)
    expect(terminalSplitShown(state)?.lane).toBe('term-dev')
    expect(state.dictation).not.toBeNull()
    expect(laneWithKeyboard(state)).toBeNull()
    // Clicked into, the terminal's half has the keys.
    expect(
      laneWithKeyboard({ ...state, dictation: null, keyboard: 'terminal', splitFocus: true }),
    ).toBe('term-dev')
  })

  it('is refused for a terminal that is not open, or with no thread to show', () => {
    expect(splitThread(withTerminal(), 'term-gone')).toEqual(withTerminal())
    const none = { ...initialState(), terminals: [dev] }
    expect(splitThread(none, 'term-dev')).toBe(none)
  })

  it('draws the thread on the left and the terminal on the right, with no swap', () => {
    const state = splitThread(withTerminal(), 'term-dev')
    const rows = strip(state, { splitTerminal: { screen: '$ pnpm dev', find: null } }, 140, 30)
    const body = rows.join('\n')
    expect(body).toContain('release-0-6-0 in tade; linked it here.')
    expect(body).toContain('$ pnpm dev')
    expect(body).toContain('dev')
    expect(body).not.toContain('⇄')
    const line = rows.find((row) => row.includes('$ pnpm dev')) ?? ''
    expect(line.indexOf('│')).toBeGreaterThan(0)
    expect(line.indexOf('│')).toBeLessThan(line.indexOf('$ pnpm dev'))
  })

  it('stays with the Threads tab: another tab in front does not show it, swapping does nothing', () => {
    const state = splitThread(withTerminal(), 'term-dev')
    expect(terminalSplitShown({ ...state, bottom: 'term-dev' })).toBeNull()
    expect(terminalSplitActed(state, 'swap')).toBe(state)
    expect(terminalSplitActed(state, 'close').terminalSplit).toBeNull()
  })
})

describe('the next and previous thread with something unread', () => {
  const threads = [
    { key: 'topic:a' as const, unread: 2, muted: false, archived: false },
    { key: 'topic:b' as const, unread: 0, muted: false, archived: false },
    { key: 'topic:c' as const, unread: 1, muted: true, archived: false },
    { key: 'topic:d' as const, unread: 0, muted: false, archived: false },
    { key: 'topic:e' as const, unread: 3, muted: false, archived: false },
  ]

  it('steps over the read, the muted and the archived, either way', () => {
    expect(unreadThreadStep(threads, 'topic:b', 1)).toBe('topic:e')
    expect(unreadThreadStep(threads, 'topic:d', -1)).toBe('topic:a')
    expect(unreadThreadStep(threads, 'topic:e', 1)).toBeNull()
    expect(unreadThreadStep(threads, 'topic:a', -1)).toBeNull()
  })

  it('starts from the end it is moving away from for a thread not in the list', () => {
    expect(unreadThreadStep(threads, 'topic:gone', 1)).toBe('topic:a')
    expect(unreadThreadStep(threads, 'topic:gone', -1)).toBe('topic:e')
  })

  it('is alt+up and alt+down, only while the Threads tab is in front', () => {
    const press = (data: string) => appKey(data, {})
    expect(press('\x1b[1;3A')).toBe('previous-unread')
    expect(press('\x1b[1;3B')).toBe('next-unread')
    expect(keyAction('next-unread', onTopic())).toEqual({ kind: 'run', action: 'next-unread' })
    expect(keyAction('previous-unread', initialState())).toEqual({ kind: 'none' })
  })
})
