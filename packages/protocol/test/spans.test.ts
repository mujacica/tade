import { describe, expect, it } from 'vitest'
import { spansToldTo } from '../src/spans.ts'

// What a device whose hello did not say `spans` is told: the answer it always read.

describe('a read’s colours, as a device is told them', () => {
  const file = JSON.stringify({
    path: 'a.ts',
    lines: ['x'],
    language: 'typescript',
    spans: [[0, 1, 0]],
  })
  const hunks = JSON.stringify({
    path: 'a.ts',
    language: 'typescript',
    hunks: [{ header: '@@', lines: [{ kind: 'add', text: 'x', spans: [0, 1, 0] }] }],
  })

  it('is whole to a device that reads them', () => {
    expect(spansToldTo('file', file, true)).toBe(file)
  })

  it('takes them off an answer and every hunk’s line for one that does not', () => {
    expect(JSON.parse(spansToldTo('file', file, false) ?? '')).toEqual({
      path: 'a.ts',
      lines: ['x'],
    })
    expect(JSON.parse(spansToldTo('hunks', hunks, false) ?? '')).toEqual({
      path: 'a.ts',
      hunks: [{ header: '@@', lines: [{ kind: 'add', text: 'x' }] }],
    })
  })

  it('leaves alone another read, nothing, and what is not JSON', () => {
    expect(spansToldTo('threads', file, false)).toBe(file)
    expect(spansToldTo('file', null, false)).toBeNull()
    expect(spansToldTo('tree', '{"spans": not json', false)).toBe('{"spans": not json')
  })
})
