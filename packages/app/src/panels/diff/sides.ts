import type { DiffLine } from '../../diff.ts'

// The patch reader side by side, on a wide terminal: what was there on the
// left and what is on the right, a line taken out beside the line put in its
// place — the Desk's own rule on a wide screen (`splitRows` in the page's
// `trees.js`), so a change reads the same on both.
//
// What the keyboard is on, what a comment is written on and what `n` and `p`
// go through stay git's lines (`DiffPanel.at`); this only says which row of the
// drawing each is on. Pure.

/** How wide a terminal is before its diffs are drawn side by side. */
export const SIDES_FROM = 200

/** How wide the patch reader is, each way. Side by side it needs room for two files. */
export const ONE_SIDE = { max: 96 }
export const TWO_SIDES = { max: 192 }

/** Whether a terminal this wide draws a diff side by side. */
export const twoSides = (columns: number): boolean => columns >= SIDES_FROM

/** One row of the drawing: a line of git's on each side, by its index, or a hunk's heading across. */
export type SideRow = { old: number | null; new: number | null } | { whole: number }

export interface Sides {
  rows: SideRow[]
  /** The row each of git's lines is drawn on. */
  rowOf: number[]
}

const KEPT = new WeakMap<readonly DiffLine[], Sides>()

/**
 * git's lines as rows: one a line where they are drawn one under the other,
 * and paired up where they are side by side. A line nobody changed is on both
 * sides; lines taken out stand beside the lines put in after them, one for
 * one, in the order git wrote them.
 */
export function sidesOf(lines: readonly DiffLine[], two: boolean): Sides {
  if (!two)
    return { rows: lines.map((_, at) => ({ old: at, new: at })), rowOf: lines.map((_, at) => at) }
  const kept = KEPT.get(lines)
  if (kept) return kept
  const rows: SideRow[] = []
  const rowOf: number[] = []
  let gone: number[] = []
  let come: number[] = []
  const flush = () => {
    for (let n = 0; n < Math.max(gone.length, come.length); n++) {
      const old = gone[n] ?? null
      const now = come[n] ?? null
      if (old !== null) rowOf[old] = rows.length
      if (now !== null) rowOf[now] = rows.length
      rows.push({ old, new: now })
    }
    gone = []
    come = []
  }
  lines.forEach((line, at) => {
    if (line.kind === 'remove') {
      // Taken out after something was put in: a change of its own.
      if (come.length > 0) flush()
      gone.push(at)
      return
    }
    if (line.kind === 'add') {
      come.push(at)
      return
    }
    flush()
    rowOf[at] = rows.length
    rows.push(line.kind === 'hunk' ? { whole: at } : { old: at, new: at })
  })
  flush()
  const sides = { rows, rowOf }
  KEPT.set(lines, sides)
  return sides
}

/** The first of git's lines drawn on a row, or on the nearest row after it that has one. */
export function lineAtRow(sides: Sides, row: number): number {
  for (let at = Math.max(0, row); at < sides.rows.length; at++) {
    const one = sides.rows[at]
    if (one === undefined) continue
    if ('whole' in one) return one.whole
    const first = one.old ?? one.new
    if (first !== null) return first
  }
  return sides.rowOf.length
}
