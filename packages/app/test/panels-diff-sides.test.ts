import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { parseDiff } from '../src/diff.ts'
import type { PanelContext } from '../src/panels/context.ts'
import { lineAtRow, SIDES_FROM, sidesOf, twoSides } from '../src/panels/diff/sides.ts'
import { type DiffPanel, diffClick, diffKey, diffPanel } from '../src/panels/diff/state.ts'
import { diff, diffBody } from '../src/panels/diff/view.ts'
import { PLAIN } from '../src/skin.ts'

// The patch reader on a wide terminal: what was there beside what is, as the
// Desk draws a change on a wide screen — and one column on anything narrower,
// as it always was. What a comment is written on stays one of git's lines.

const PATCH = parseDiff(
  ['@@ -1,6 +1,6 @@ top', ' one', '-two', '-three', '+2', ' four', '+five', '-six', '+6'].join(
    '\n',
  ),
)

const reader = (over: Partial<DiffPanel> = {}): DiffPanel => ({
  ...diffPanel('shop/pay', ['a.ts']),
  ...over,
})

function drawn(panel: DiffPanel, width: number, height = 30) {
  const ctx = {
    width,
    height,
    skin: PLAIN,
    pointer: { hover: null, pressed: null },
    homeDir: '/home/me',
    diff: PATCH,
  } as unknown as PanelContext
  return diff(panel, ctx)
}

const text = (rows: readonly string[]) => rows.map((row) => stripTerminalSequences(row))

describe('a diff side by side', () => {
  it('pairs what was taken out with what took its place, and a line nobody changed with itself', () => {
    const sides = sidesOf(PATCH.lines, true)
    const kinds = sides.rows.map((one) =>
      'whole' in one
        ? 'hunk'
        : `${one.old === null ? '' : PATCH.lines[one.old]?.text}|${one.new === null ? '' : PATCH.lines[one.new]?.text}`,
    )
    expect(kinds).toEqual(['hunk', 'one|one', 'two|2', 'three|', 'four|four', '|five', 'six|6'])
    // Every one of git's lines is on a row, and the row at the top reads back as its first.
    expect(sides.rowOf).toEqual([0, 1, 2, 3, 2, 4, 5, 6, 6])
    expect(lineAtRow(sides, 5)).toBe(6)
    // One under the other, a line is a row.
    expect(sidesOf(PATCH.lines, false).rowOf).toEqual(PATCH.lines.map((_, at) => at))
  })

  it('is drawn only on a terminal wide enough, twice as wide, each line pressed where it stands', () => {
    expect(twoSides(SIDES_FROM - 1)).toBe(false)
    const narrow = text(drawn(reader(), SIDES_FROM - 1).rows)
    expect(narrow.some((row) => row.includes('- two'))).toBe(true)
    expect(narrow[0]?.length).toBeLessThanOrEqual(96)
    const wide = drawn(reader(), SIDES_FROM + 20)
    const rows = text(wide.rows)
    expect(rows[0]?.length).toBeGreaterThan(96)
    const pair = rows.find((row) => row.includes('- two'))
    expect(pair).toContain('│')
    expect(pair).toContain('+ 2')
    expect((pair ?? '').indexOf('- two')).toBeLessThan((pair ?? '').indexOf('+ 2'))
    // A press on the right half of that row is a press on the line put in.
    const at = rows.indexOf(pair ?? '')
    const mid = (pair ?? '').indexOf('│', (pair ?? '').indexOf('- two'))
    const right = wide.hits.find(
      (hit) =>
        hit.row === at &&
        hit.target.kind === 'control' &&
        hit.target.id === 'line:4' &&
        hit.from > mid,
    )
    expect(right).toBeDefined()
    const left = wide.hits.find(
      (hit) => hit.row === at && hit.target.kind === 'control' && hit.target.id === 'line:2',
    )
    expect(left?.to).toBeLessThan(mid)
    const opened = diffClick(reader(), 'line:4', { patch: PATCH })
    expect(opened.panel).toMatchObject({ at: 4, composing: { side: 'new', line: 2 } })
  })

  it('takes n to the next change with the view counted in rows of pairs', () => {
    const body = diffBody(SIDES_FROM + 20, 30)
    const inputs = { patch: PATCH, body, sides: true }
    const first = diffKey(reader(), 'n', 'n', inputs).panel as DiffPanel
    expect(first.at).toBe(2)
    const second = diffKey(first, 'n', 'n', inputs).panel as DiffPanel
    expect(second.at).toBe(6)
    expect(second.scroll).toBe(0)
  })
})
