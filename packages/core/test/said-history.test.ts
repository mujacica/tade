import { describe, expect, it } from 'vitest'
import {
  NOT_WALKING,
  remembered,
  SAID_MOST,
  searchStep,
  startSearch,
  walkStep,
} from '../src/said-history.ts'

// What ↑, ↓ and ctrl+r do on every line you type on: the orchestrator's in the
// window, an agent's in its lane, and both boxes in the away view.

const HISTORY = ['first', 'second', 'third']

describe('walking what was said', () => {
  it('goes back oldest-ward with ↑ and forward with ↓, and past the newest puts back what was typed', () => {
    let walk = NOT_WALKING
    const lines: string[] = []
    let line = 'half'
    for (let i = 0; i < 3; i++) {
      const next = walkStep(HISTORY, walk, -1, line)
      if (next === null) throw new Error('nowhere to go')
      walk = next.walk
      line = next.line
      lines.push(line)
    }
    expect(lines).toEqual(['third', 'second', 'first'])
    // Past the oldest there is nowhere further.
    expect(walkStep(HISTORY, walk, -1, line)).toBeNull()
    for (const want of ['second', 'third', 'half']) {
      const next = walkStep(HISTORY, walk, 1, line)
      if (next === null) throw new Error('nowhere to go')
      walk = next.walk
      line = next.line
      expect(line).toBe(want)
    }
    expect(walk).toEqual(NOT_WALKING)
    // ↓ on what is being typed goes nowhere, and an empty history nowhere at all.
    expect(walkStep(HISTORY, walk, 1, line)).toBeNull()
    expect(walkStep([], NOT_WALKING, -1, 'x')).toBeNull()
  })
})

describe('searching back through what was said', () => {
  it('finds the newest line like it, older ones on ctrl+r, and enter sends it', () => {
    const history = ['park refunds', 'run the tests', 'park billing']
    let { search, line } = startSearch(history, 'draft')
    expect(line).toBe('park billing')
    for (const char of 'PARK') {
      const next = searchStep(search, history, line, undefined, char)
      if (next.search === null) throw new Error('ended')
      search = next.search
      line = next.line
    }
    expect(line).toBe('park billing')
    const older = searchStep(search, history, line, 'ctrl+r', '\x12')
    expect(older.line).toBe('park refunds')
    // Nothing older: it stays where it is.
    if (older.search === null) throw new Error('ended')
    expect(searchStep(older.search, history, older.line, 'ctrl+r', '\x12').line).toBe(
      'park refunds',
    )
    expect(searchStep(older.search, history, older.line, 'enter', '\r')).toEqual({
      search: null,
      line: 'park refunds',
      send: true,
    })
    expect(searchStep(older.search, history, older.line, 'escape', '\x1b')).toEqual({
      search: null,
      line: 'draft',
      send: false,
    })
  })

  it('keeps what was typed where nothing is like it, and never sends it', () => {
    const start = startSearch(['one'], 'draft')
    const missing = searchStep(start.search, ['one'], start.line, undefined, 'z')
    expect(missing.search?.missing).toBe(true)
    if (missing.search === null) throw new Error('ended')
    expect(searchStep(missing.search, ['one'], missing.line, 'enter', '\r')).toEqual({
      search: null,
      line: 'draft',
      send: false,
    })
  })
})

describe('remembering what was said', () => {
  it('keeps a line once in a row, nothing empty, and no more than the most', () => {
    expect(remembered(['a'], 'a')).toEqual(['a'])
    expect(remembered(['a'], '  ')).toEqual(['a'])
    expect(remembered(['a', 'b'], 'a')).toEqual(['a', 'b', 'a'])
    const full = Array.from({ length: SAID_MOST }, (_, i) => `${i}`)
    const after = remembered(full, 'new')
    expect(after).toHaveLength(SAID_MOST)
    expect(after.at(0)).toBe('1')
    expect(after.at(-1)).toBe('new')
  })
})
