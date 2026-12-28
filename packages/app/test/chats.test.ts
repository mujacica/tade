import { CHATS, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  initialState,
  showThreadTab,
  THREAD_TAB,
  terminalsOf,
  withTerminals,
} from '../src/model.ts'
import { bottomNewItems, threadTabMenuItems } from '../src/panels/menu/state.ts'
import { type SpendBy, spendView } from '../src/spend.ts'

// Chats in the window, which are threads now (THREADS-FLOW.md §6): no tab of
// their own, the `+` that opens a thread with an agent, the Threads tab's
// menu — and what one costs, which has to read as neither a project's nor a
// task's.

const NOW = Date.parse('2026-09-13T12:00:00.000Z')

let seq = 0
const usage = (task: string | null, detail: Record<string, unknown>): TadeEvent =>
  ({
    seq: ++seq,
    ts: '2026-09-13T11:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task,
    lane: null,
    run: `r${seq}`,
    detail,
  }) as TadeEvent

describe('the lower pane, where chats were', () => {
  const tabs = [
    { id: 'app/terminals/1', project: 'app', name: 'terminal 1' },
    { id: 'shop/terminals/1', project: 'shop', name: 'terminal 1' },
    { id: `${CHATS}/1/agent`, project: '', name: 'pi 1' },
  ]

  it('draws no tab for a chat: a chat is a thread, in the one Threads tab', () => {
    const inApp = withTerminals({ ...initialState(), project: 'app' }, tabs)
    expect(terminalsOf(inApp).map((tab) => tab.id)).toEqual(['app/terminals/1'])
    const nowhere = withTerminals({ ...initialState(), project: null }, tabs)
    expect(terminalsOf(nowhere).map((tab) => tab.id)).not.toContain(`${CHATS}/1/agent`)
  })

  it('keeps the Threads tab in front when the terminals change under it', () => {
    const state = showThreadTab({ ...initialState(), project: 'app' }, 'topic:k7f2')
    expect(withTerminals(state, tabs).bottom).toBe(THREAD_TAB)
  })
})

describe('the `+` at the end of the tabs', () => {
  it('offers a terminal first, then the thread items — and no chat, nor a picker', () => {
    const items = bottomNewItems()
    expect(items.map((item) => item.id)).toEqual(['terminal', 'thread', 'thread-agent'])
    expect(items.map((item) => item.label)).toEqual([
      'Terminal',
      'New thread',
      'New thread with an agent',
    ])
    expect(items.map((item) => item.divider)).toEqual([undefined, true, undefined])
    expect(items[0]?.note).toBe('ctrl+t')
    expect(items[1]?.note).toBe('ctrl+shift+t')
  })

  it('says the keys as they are bound, and none where none is', () => {
    const items = bottomNewItems({ thread: 'f6' })
    expect(items[1]?.note).toBe('f6')
    expect(items[0]?.note).toBeUndefined()
  })
})

describe('what the Threads tab’s menu offers', () => {
  const ids = (items: ReturnType<typeof threadTabMenuItems>) => items.map((item) => item.id)

  it('stops a running agent, and says the thread and its conversation stay', () => {
    const items = threadTabMenuItems('running')
    expect(ids(items)).toEqual([
      'open',
      'pin',
      'mute',
      'move',
      'stop-agent',
      'split-beside',
      'archive',
    ])
    expect(items.find((item) => item.id === 'stop-agent')?.note).toBe(
      'the thread and its conversation stay',
    )
  })

  it('starts a stopped agent on its conversation, or one never started', () => {
    expect(threadTabMenuItems('stopped').find((item) => item.id === 'start-agent')?.note).toBe(
      'on its conversation',
    )
    expect(ids(threadTabMenuItems('none'))).toContain('start-agent')
  })

  it('offers no agent for a thread that cannot have one of its own, and never closing the tab', () => {
    const items = ids(threadTabMenuItems(null, true, true))
    expect(items).not.toContain('start-agent')
    expect(items).not.toContain('stop-agent')
    expect(items).not.toContain('close')
    expect(threadTabMenuItems(null, true, true).map((item) => item.label)).toEqual(
      expect.arrayContaining(['Unpin', 'Unmute']),
    )
  })
})

describe('a terminal beside the thread, from its menu', () => {
  const ids = (items: ReturnType<typeof threadTabMenuItems>) => items.map((item) => item.id)

  it('offers a terminal beside, and unsplitting while one is there', () => {
    const split = threadTabMenuItems(null, false, false, false).find(
      (item) => item.id === 'split-beside',
    )
    expect(split?.label).toBe('Split: a terminal beside')
    const unsplit = ids(threadTabMenuItems(null, false, false, true))
    expect(unsplit).toContain('unsplit')
    expect(unsplit).not.toContain('split-beside')
  })
})

describe('what a chat costs', () => {
  // Three agents on one morning: one on a task, one chat, and the
  // orchestrator's own turns, which carry no task at all.
  const events = [
    usage('app/refunds', { model: 'claude-opus-5', harness: 'claude-code', tokens: 400, usd: 2 }),
    usage(`${CHATS}/1`, {
      model: 'claude-opus-5',
      harness: 'claude-code',
      account: 'work',
      provider: 'anthropic',
      tokens: 100,
      usd: 0.5,
      priced: 'exact',
    }),
    usage(null, { by: 'orchestrator', model: 'claude-opus-5', tokens: 10, usd: 0.1 }),
  ]
  const view = (by: SpendBy) =>
    spendView(events, {
      window: 'all',
      by,
      now: NOW,
      openedAt: NOW,
      projects: ['app'],
      budgets: {},
    })

  it('is a row of its own, and not a project’s', () => {
    const rows = view('project').rows
    const chats = rows.find((row) => row.label === CHATS)
    expect(chats).toMatchObject({ kind: 'chat', usd: 0.5, tokens: 100 })
    // Not drawn as a repository, and not folded into the orchestrator's row
    // either, which is what `elsewhere` — a figure with no task — is.
    expect(rows.find((row) => row.kind === 'project')?.label).toBe('app')
    expect(rows.find((row) => row.kind === 'orchestrator')?.label).toBe('orchestrator')
  })

  it('is listed by its id, which is what steers and stops it', () => {
    const row = view('agent').rows.find((one) => one.label === `${CHATS}/1`)
    expect(row).toMatchObject({ kind: 'chat', usd: 0.5 })
  })

  it('files a thread agent under `here`, a chat row of its own', () => {
    const rows = spendView(
      [...events, usage('here/k7f2', { model: 'claude-opus-5', tokens: 30, usd: 0.25 })],
      { window: 'all', by: 'project', now: NOW, openedAt: NOW, projects: ['app'], budgets: {} },
    ).rows
    expect(rows.find((row) => row.label === 'here')).toMatchObject({ kind: 'chat', usd: 0.25 })
    expect(rows.filter((row) => row.kind === 'project').map((row) => row.label)).toEqual(['app'])
  })

  it('counts towards the sign-in and the provider it ran through, like any agent', () => {
    expect(view('account').rows.map((row) => row.label)).toContain('@work')
    expect(view('provider').rows.map((row) => row.label)).toContain('anthropic')
  })

  it('leaves what nothing priced unknown rather than nought', () => {
    // A harness that declared it prices nothing, on a model no rate knows:
    // the one shape where nobody can say what a turn cost.
    const said = usage(`${CHATS}/2`, {
      tokens: 900,
      harness: 'pi',
      priced: 'none',
      model: 'kimi-k9',
    })
    const page = spendView([said], {
      window: 'all',
      by: 'project',
      now: NOW,
      openedAt: NOW,
      projects: [],
      budgets: {},
    })
    const unknown = page.rows.find((row) => row.label === CHATS)
    // Nothing vouched for a dollar, so the row says so rather than drawing
    // $0.00 over an agent that plainly ran — and the tokens no money covers
    // are counted as exactly that.
    expect(unknown).toMatchObject({ tokens: 900, usd: 0, priced: 'none' })
    expect(page.tokensUnpriced).toBe(900)
  })
})
