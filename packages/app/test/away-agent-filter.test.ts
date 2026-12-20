import { describe, expect, it } from 'vitest'
import {
  hidesFinished,
  historyOnly,
  keepFinishedFilter,
  showsAgent,
} from '../../web/src/assets/next/agent-lifecycle.js'
import {
  focusTask,
  initialState,
  markOf,
  type TaskSnapshot,
  tasksOf,
  toggleDone,
  withTasks,
} from '../src/model.ts'

const tasks: TaskSnapshot[] = [
  { task: 'app/working', state: 'working', lane: 'app/working/agent' },
  { task: 'app/finished', state: 'review', finished: { by: 'you', summary: '' } },
  { task: 'app/merged', state: 'merged' },
  { task: 'app/failed', state: 'failed' },
  { task: 'app/stopped', state: 'review' },
  { task: 'app/parked', state: 'parked' },
]

const state = withTasks(initialState(), tasks)
const rows = state.panes.map((pane) => ({ id: pane.task, task: { mark: markOf(pane) } }))
const visible = (hide: boolean, focus: string | null) =>
  rows
    .filter((row) => showsAgent(row, focus, hide))
    .map((row) => row.id)
    .sort()
const tui = (on: typeof state) =>
  tasksOf(on)
    .map((pane) => pane.task)
    .sort()

describe('Away’s Agents filter matches the terminal', () => {
  it('defaults to showing every agent and can hide only finished and merged agents', () => {
    expect(
      rows
        .filter((row) => showsAgent(row, null))
        .map((row) => row.id)
        .sort(),
    ).toEqual(tui(state))
    expect(visible(true, 'app/working')).toEqual(tui(toggleDone(focusTask(state, 'app/working'))))
    expect(visible(true, 'app/finished')).toEqual(tui(toggleDone(focusTask(state, 'app/finished'))))
    expect(visible(false, null)).toEqual(tui(toggleDone(toggleDone(state))))
  })

  it('remembers this one preference immediately and returns to the default when cleared', () => {
    const kept = new Map<string, string>()
    const storage = () => ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => {
        kept.set(key, value)
      },
      removeItem: (key: string) => {
        kept.delete(key)
      },
    })
    expect(hidesFinished(storage())).toBe(initialState().hidingDone)
    keepFinishedFilter(true, storage())
    expect(hidesFinished(storage())).toBe(toggleDone(initialState()).hidingDone)
    keepFinishedFilter(false, storage())
    expect(hidesFinished(storage())).toBe(false)
    expect(kept.size).toBe(0)
  })

  it('falls back only for expected browser storage refusals', () => {
    const denied = () => {
      throw new DOMException('disabled', 'SecurityError')
    }
    const full = () => {
      throw new DOMException('no space', 'QuotaExceededError')
    }
    expect(hidesFinished({ getItem: denied })).toBe(false)
    expect(() => keepFinishedFilter(true, { setItem: full, removeItem: denied })).not.toThrow()
    expect(() =>
      hidesFinished({
        getItem: () => {
          throw new Error('unexpected')
        },
      }),
    ).toThrow('unexpected')
  })

  it('keeps a stopped conversation read-only until its lane is reopened', () => {
    for (const mark of ['done', 'stopped', 'failed', 'parked']) {
      expect(historyOnly({ task: { mark, lane: 'stopped' } })).toBe(true)
      expect(historyOnly({ task: { mark, lane: 'running' } })).toBe(false)
    }
  })
})
