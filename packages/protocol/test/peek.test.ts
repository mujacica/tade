import { describe, expect, it } from 'vitest'
import { fitPeek, NOTE_TOLD_MOST, PeekNow } from '../src/peek.ts'

// What a project's checkout and notes hold, as `peek` answers it: one too big
// for a frame is cut — a note's words first, then the last rows of the
// longest list — and counts every row it left out, the marks going with the
// rows they colour, and is still a peek a client can read.

const size = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length

const peek = (files: number, changes: number, notes: number): PeekNow => ({
  project: 'shop',
  task: 'shop/refund',
  where: {
    repo: '~/src/shop',
    branch: 'tade/refund',
    base: 'main',
    worktree: null,
    path: '~/src/shop',
    links: [],
  },
  base: 'main',
  changes: Array.from({ length: changes }, (_, i) => ({
    path: `src/changed-${i}.ts`,
    mark: 'M',
    added: i,
    removed: 0,
  })),
  changesMore: 0,
  files: Array.from({ length: files }, (_, i) => ({
    path: `src/file-${i}.ts`,
    name: `file-${i}.ts`,
    depth: 1,
    folder: false,
    open: false,
  })),
  filesMore: 0,
  marks: Object.fromEntries(
    Array.from({ length: files }, (_, i) => [`src/file-${i}.ts`, 'M'] as const),
  ),
  notes: Array.from({ length: notes }, (_, i) => ({
    text: `${i} `.repeat(NOTE_TOLD_MOST / 2).slice(0, NOTE_TOLD_MOST),
    cut: 0,
    at: '2026-12-13T09:00:00.000Z',
  })),
  notesMore: 0,
  retired: [],
  retiredMore: 0,
  unread: null,
})

describe('a peek cut to a frame', () => {
  it('is left alone where it fits', () => {
    const small = peek(3, 2, 1)
    expect(fitPeek(small, 64 * 1024)).toEqual(small)
  })

  it('cuts a note’s words before any row, and says how much of each it cut', () => {
    const one = peek(0, 0, 40)
    const fitted = fitPeek(one, size(one) / 4)
    expect(fitted.notes).toHaveLength(40)
    expect(fitted.notes[0]?.text).toHaveLength(NOTE_TOLD_MOST / 10)
    expect(fitted.notes[0]?.cut).toBe(NOTE_TOLD_MOST - NOTE_TOLD_MOST / 10)
  })

  it('drops the last rows of the longest list, counts them, and keeps only the marks of rows still drawn', () => {
    const one = peek(1_500, 10, 0)
    const most = 20 * 1024
    const fitted = fitPeek(one, most)
    expect(size(fitted)).toBeLessThanOrEqual(most)
    const files = fitted.files ?? []
    expect(files.length + fitted.filesMore).toBe(1_500)
    expect(fitted.filesMore).toBeGreaterThan(0)
    expect(fitted.changes).toHaveLength(10)
    expect(Object.keys(fitted.marks).sort()).toEqual(files.map((file) => file.path).sort())
    expect(PeekNow.safeParse(fitted).success).toBe(true)
  })

  it('never makes a list that was not read into one that is empty', () => {
    const one = { ...peek(0, 0, 0), changes: null, files: null }
    expect(fitPeek(one, 64 * 1024)).toMatchObject({ changes: null, files: null })
  })
})
