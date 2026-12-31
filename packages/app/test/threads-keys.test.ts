import { readFileSync } from 'node:fs'
import {
  placesFrom,
  type TadeEvent,
  type ThreadLine,
  threadArea,
  threadsFrom,
  type Waiting,
  waitingThreads,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../src/frame.ts'
import { THREADS_KEYS, threadsKeyOf } from '../src/keys.ts'
import { type AppState, initialState, withProjects } from '../src/model.ts'
import {
  channelStep,
  channelsInOrder,
  foldedLines,
  placeThreads,
  sideOrder,
  THREADS_ACTIONS,
  threadsStep,
} from '../src/view/threads.ts'

// The Threads place's keys (THREADS.md §8 row 1.5): which key is which, and
// what `j`, `k` and enter open, over the fixture journal's fold — the rows the
// place draws down the side, in the order it draws them. Where each key goes
// in the window is `wire/keyboard.ts`'s, through the same actions a click runs.

const JOURNAL = new URL('../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const NOW = Date.parse('2026-12-27T09:45:00.000Z')
const PROJECTS = ['tade', 'tade-mobile', 'unsampled']

function facts(): ThreadsFacts {
  const lines = readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)
  const places = placesFrom(lines)
  const fold = threadsFrom(lines, { places, projects: PROJECTS, waiting: [], now: NOW })
  return { area: threadArea(fold, places), fold, links: waitingThreads([], fold) }
}

const at = (threads: AppState['threads']): AppState => ({
  ...withProjects(initialState(), PROJECTS),
  side: 'threads',
  threads,
})

describe('the Threads place’s keys', () => {
  it('reads the place’s keys, and nothing else', () => {
    expect(threadsKeyOf('j')).toBe('next')
    expect(threadsKeyOf('k')).toBe('previous')
    expect(threadsKeyOf('enter')).toBe('open')
    expect(threadsKeyOf('n')).toBe('new')
    expect(threadsKeyOf('T')).toBe('talk')
    // As a terminal speaking the kitty protocol spells it.
    expect(threadsKeyOf('shift+t')).toBe('talk')
    expect(threadsKeyOf('p')).toBe('pin')
    expect(threadsKeyOf('m')).toBe('mute')
    // The open place's or thread's Automations (row 2.1).
    expect(threadsKeyOf('a')).toBe('automations')
    // Design §10 and its addendum: unread, a draft in a channel named, follow, rename,
    // archive, the model chip, the order and search — a capital as kitty spells it too.
    expect(threadsKeyOf('J')).toBe('nextUnread')
    expect(threadsKeyOf('shift+k')).toBe('previousUnread')
    expect(threadsKeyOf('N')).toBe('newIn')
    expect(threadsKeyOf('f')).toBe('follow')
    expect(threadsKeyOf('r')).toBe('rename')
    expect(threadsKeyOf('backspace')).toBe('archive')
    expect(threadsKeyOf('shift+m')).toBe('model')
    expect(threadsKeyOf('s')).toBe('sort')
    expect(threadsKeyOf('/')).toBe('search')
    // A thread across the whole pane, and a long one opened out.
    expect(threadsKeyOf('w')).toBe('wide')
    expect(threadsKeyOf('o')).toBe('unfold')
    // Its newest message, once scrolled off it.
    expect(threadsKeyOf('shift+g')).toBe('newest')
    // Slack's shape: a channel at a time with [ and ], and back from a thread to its list.
    expect(threadsKeyOf('[')).toBe('previousChannel')
    expect(threadsKeyOf(']')).toBe('nextChannel')
    expect(threadsKeyOf('b')).toBe('back')
    // `t` is a word starting, and up is what you said.
    for (const other of ['t', 'x', 'up', 'down']) expect(threadsKeyOf(other)).toBeNull()
    expect(new Set(Object.values(THREADS_KEYS)).size).toBe(Object.values(THREADS_KEYS).length)
  })

  it('steps through the open channel’s list in the order it is drawn, as a click opens each', () => {
    const shown = facts()
    // The channel with the most threads in the fixture: its list is what j and k walk.
    const busiest = [...shown.area.channels].sort((a, b) => b.threads.length - a.threads.length)[0]
    const place = busiest?.key ?? 'channel:general'
    const open = (thread: string | null) => at({ place, thread })
    const keys = placeThreads(busiest as never).map((one) => one.key)
    expect(keys.length).toBeGreaterThan(2)
    // Its messages, read from the newest at the foot: j and k go down and up the screen.
    const [first, second] = keys as [string, string]
    const last = keys.at(-1) as string
    for (const by of [0, 1, -1] as const)
      expect(threadsStep(open(null), shown, by)).toBe(`${THREADS_ACTIONS.thread}${last}`)
    expect(threadsStep(open(first), shown, 1)).toBe(`${THREADS_ACTIONS.thread}${second}`)
    expect(threadsStep(open(second), shown, -1)).toBe(`${THREADS_ACTIONS.thread}${first}`)
    // Past either end, and enter on what the line is in already, open nothing.
    expect(threadsStep(open(first), shown, -1)).toBeNull()
    expect(threadsStep(open(first), shown, 0)).toBeNull()
    // Lit beside the channel's own line, enter goes into it.
    const beside = at({ place, thread: first, line: 'channel' })
    expect(threadsStep(beside, shown, 0)).toBe(`${THREADS_ACTIONS.thread}${first}`)
    // As a list, by latest reply, it starts at the top.
    const listed = at({ place, thread: null, sorts: { [place]: 'recent' } })
    const top = placeThreads(busiest as never, 'recent')[0]?.key
    expect(threadsStep(listed, shown, 1)).toBe(`${THREADS_ACTIONS.thread}${top}`)
  })

  it('steps a channel at a time down the side on [ and ]', () => {
    const shown = facts()
    const all = channelsInOrder(shown).map((one) => one.key)
    expect(all.length).toBeGreaterThan(1)
    const on = (place: string) => at({ place, thread: null })
    expect(channelStep(on(all[0] as string), shown, 1)).toBe(`${THREADS_ACTIONS.place}${all[1]}`)
    expect(channelStep(on(all[1] as string), shown, -1)).toBe(`${THREADS_ACTIONS.place}${all[0]}`)
    expect(channelStep(on(all[0] as string), shown, -1)).toBeNull()
    expect(channelStep(on(all.at(-1) as string), shown, 1)).toBeNull()
  })

  it('crosses every channel’s group, a thread linked into two counted once', () => {
    const shown = facts()
    const keys = sideOrder(at({ place: null, thread: null }), shown).map((one) => one.key)
    expect(new Set(keys).size).toBe(keys.length)
    const homes = new Set(keys.map((key) => shown.fold.byKey.get(key)?.channels[0]))
    expect(homes.size).toBeGreaterThan(1)
  })

  it('follows each channel’s own order: by name, a–z', () => {
    const shown = facts()
    const state = at({ place: null, thread: null })
    // The channel with the most threads in the fixture, sorted by name on this face alone.
    const busiest = [...shown.area.channels].sort((a, b) => b.threads.length - a.threads.length)[0]
    const key = busiest?.key ?? 'channel:general'
    const named = { ...state, threads: { ...state.threads, sorts: { [key]: 'name' as const } } }
    const mine = sideOrder(named, shown).filter((one) => one.channels[0] === key)
    // The pinned first, as Slack keeps them at the top; then the rest a–z.
    const pinned = mine.findIndex((one) => !one.pinned)
    expect(mine.slice(pinned).every((one) => !one.pinned)).toBe(true)
    const titles = mine.slice(pinned).map((one) => one.title)
    expect(titles.length).toBeGreaterThan(1)
    expect(titles).toEqual(
      [...titles].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
    )
    // Every other channel stays as it was: by its newest activity.
    expect(sideOrder(named, shown).filter((one) => one.channels[0] !== key)).toEqual(
      sideOrder(state, shown).filter((one) => one.channels[0] !== key),
    )
  })

  it('steps only between threads with something unread on J and K', () => {
    const shown = facts()
    const state = at({ place: null, thread: null })
    const loud = sideOrder(state, shown).filter((one) => one.unread > 0 && !one.muted)
    const first = threadsStep(state, shown, 1, true)
    expect(first).toBe(loud[0] ? `${THREADS_ACTIONS.thread}${loud[0].key}` : null)
    if (loud[0]) {
      const open = at({ place: null, thread: loud[0].key })
      expect(threadsStep(open, shown, 1, true)).toBe(
        loud[1] ? `${THREADS_ACTIONS.thread}${loud[1].key}` : null,
      )
    }
  })

  it('opens nothing while the threads are still being read', () => {
    const state = at({ place: null, thread: null })
    expect(threadsStep(state, undefined, 1)).toBeNull()
    expect(threadsStep(state, { loading: 'reading the threads…' }, 0)).toBeNull()
  })
})

describe('a long thread', () => {
  const said = (n: number, over: Partial<ThreadLine> = {}) =>
    ({
      seq: n,
      at: n * 1_000,
      by: 'you',
      kind: 'said',
      type: 'said',
      says: `${n}`,
      ...over,
    }) as ThreadLine
  const lines = Array.from({ length: 20 }, (_, n) => said(n))
  const none = new Map<string, Waiting>()

  it('folds what is between its first line and its newest five, and nothing of a short one', () => {
    expect(foldedLines(lines, {}, none)).toBe(14)
    expect(foldedLines(lines.slice(0, 12), {}, none)).toBe(0)
  })

  it('never folds what is not seen yet, a question still open, or what was said since it opened', () => {
    expect(foldedLines(lines, { since: 9_000 }, none)).toBe(8)
    const asks = lines.map((one, n) => (n === 6 ? said(6, { kind: 'card', asked: 'q1' }) : one))
    expect(foldedLines(asks, {}, new Map([['asked:q1', {} as Waiting]]))).toBe(5)
    expect(foldedLines(asks, {}, none)).toBe(14)
    const later = [...lines, ...[20, 21, 22].map((n) => said(n))]
    expect(foldedLines(later, { opened: 19_000 }, none)).toBe(14)
  })
})
