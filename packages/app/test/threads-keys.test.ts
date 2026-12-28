import { readFileSync } from 'node:fs'
import { placesFrom, type TadeEvent, threadArea, threadsFrom, waitingThreads } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../src/frame.ts'
import { THREADS_KEYS, threadsKeyOf } from '../src/keys.ts'
import { type AppState, initialState, withProjects } from '../src/model.ts'
import { THREADS_ACTIONS, threadsStep } from '../src/view/threads.ts'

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
  it('reads j, k, enter, n, T, p, m and a as the place’s, and nothing else', () => {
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
    // `t` is a word starting, and up is what you said.
    for (const other of ['t', 'x', 'up', 'down']) expect(threadsKeyOf(other)).toBeNull()
    expect(new Set(Object.values(THREADS_KEYS)).size).toBe(Object.values(THREADS_KEYS).length)
  })

  it('steps through a place’s threads, opening each as its row’s click does', () => {
    const shown = facts()
    const releases = shown.area.channels.find((one) => one.key === 'channel:releases')
    const keys = (releases?.threads ?? []).filter((one) => !one.older).map((one) => one.key)
    expect(keys.length).toBeGreaterThan(1)
    const [first, second] = keys as [string, string]
    const open = (thread: string | null) => at({ place: 'channel:releases', thread })
    expect(threadsStep(open(null), shown, 0)).toBe(`${THREADS_ACTIONS.thread}${first}`)
    expect(threadsStep(open(null), shown, 1)).toBe(`${THREADS_ACTIONS.thread}${first}`)
    expect(threadsStep(open(first), shown, 1)).toBe(`${THREADS_ACTIONS.thread}${second}`)
    expect(threadsStep(open(second), shown, -1)).toBe(`${THREADS_ACTIONS.thread}${first}`)
    // Past either end, and enter on what is already open, open nothing.
    expect(threadsStep(open(first), shown, -1)).toBeNull()
    expect(threadsStep(open(first), shown, 0)).toBeNull()
  })

  it('with no channel chosen, steps through #general’s threads: the list is never of nothing', () => {
    const shown = facts()
    const general = shown.area.channels.find((one) => one.key === 'channel:general')
    const first = general?.threads.find((one) => !one.older)?.key
    expect(first).toBeDefined()
    expect(threadsStep(at({ place: null, thread: null }), shown, 1)).toBe(
      `${THREADS_ACTIONS.thread}${first}`,
    )
  })

  it('opens nothing while the threads are still being read', () => {
    const state = at({ place: null, thread: null })
    expect(threadsStep(state, undefined, 1)).toBeNull()
    expect(threadsStep(state, { loading: 'reading the threads…' }, 0)).toBeNull()
  })
})
