import { describe, expect, it } from 'vitest'
import {
  HUNK_BYTES_MOST,
  HUNK_LINE_MOST,
  HUNK_LINES_MOST,
  HunksSaid,
  hunksFrom,
} from '../src/hunks.ts'

// One file's diff as hunks, inside a frame and the glance's budget: each line
// with the numbers it starts at, a line that looks like a key withheld whole
// and counted, and what does not fit cut from the end and said.

const KEY = 'ghp_0123456789abcdefABCDEF0123456789abcd'
/** The machine's cleaning, as far as a key on a line: its line changed, every line kept. */
const clean = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/ghp_[A-Za-z0-9]{16,}/g, '…'))
    .join('\n')

const diff = (hunks: readonly string[]) =>
  ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', ...hunks, ''].join(
    '\n',
  )

const of = { path: 'a.ts', was: null, cut: false }

describe('a file’s diff as hunks', () => {
  it('says each hunk where it starts and each line added, removed or the same', () => {
    const said = hunksFrom(
      diff([
        '@@ -88,3 +88,4 @@ export async function sendAll(',
        '   for (const to of devices) {',
        '-    await send(to, notice)',
        '+    const via = to.kind',
        '+    await via.send(to, notice)',
        '\\ No newline at end of file',
        '@@ -120 +121 @@',
        '-a',
        '+b',
      ]),
      of,
      clean,
    )
    expect(HunksSaid.parse(said)).toEqual(said)
    expect(said.hunks.map(({ oldStart, newStart }) => [oldStart, newStart])).toEqual([
      [88, 88],
      [120, 121],
    ])
    expect(said.hunks[0]?.header).toBe('@@ -88,3 +88,4 @@ export async function sendAll(')
    expect(said.hunks[0]?.lines).toEqual([
      { kind: 'same', text: '  for (const to of devices) {' },
      { kind: 'del', text: '    await send(to, notice)' },
      { kind: 'add', text: '    const via = to.kind' },
      { kind: 'add', text: '    await via.send(to, notice)' },
    ])
    expect(said).toMatchObject({ more: false, withheld: 0, binary: false, why: null })
  })

  it('withholds a line the cleaning would change, whole, and keeps its place', () => {
    const said = hunksFrom(
      diff(['@@ -0,0 +1,2 @@', `+const token = '${KEY}'`, '+const days = 5']),
      of,
      clean,
    )
    expect(JSON.stringify(said)).not.toContain(KEY.slice(0, 12))
    expect(said.hunks[0]?.lines).toEqual([
      { kind: 'add', text: null },
      { kind: 'add', text: 'const days = 5' },
    ])
    expect(said.withheld).toBe(1)
  })

  it('withholds every line where the cleaning did not keep the lines one for one', () => {
    const said = hunksFrom(diff(['@@ -0,0 +1,2 @@', '+a', '+b']), of, (text) =>
      text.replace('\n', ''),
    )
    expect(said.hunks[0]?.lines.every((one) => one.text === null)).toBe(true)
  })

  it('cuts a long line and counts what it left out', () => {
    const long = 'x'.repeat(HUNK_LINE_MOST + 50)
    const said = hunksFrom(diff(['@@ -0,0 +1 @@', `+${long}`]), of, clean)
    expect(said.hunks[0]?.lines[0]).toEqual({
      kind: 'add',
      text: long.slice(0, HUNK_LINE_MOST),
      cut: 50,
    })
  })

  it('stops at its lines and its bytes, and says there is more', () => {
    const many = Array.from({ length: HUNK_LINES_MOST + 100 }, (_, n) => `+line ${n}`)
    const lines = hunksFrom(diff([`@@ -0,0 +1,${many.length} @@`, ...many]), of, clean)
    expect(lines.hunks[0]?.lines).toHaveLength(HUNK_LINES_MOST)
    expect(lines.more).toBe(true)
    const wide = Array.from({ length: 300 }, (_, n) => `+${String(n).padEnd(HUNK_LINE_MOST, '.')}`)
    const bytes = hunksFrom(diff([`@@ -0,0 +1,${wide.length} @@`, ...wide]), of, clean)
    expect(new TextEncoder().encode(JSON.stringify(bytes)).length).toBeLessThanOrEqual(
      HUNK_BYTES_MOST,
    )
    expect(bytes.more).toBe(true)
  })

  it('drops the line a read cut short, and says there is more', () => {
    const said = hunksFrom(
      diff(['@@ -0,0 +1,2 @@', '+whole', '+cut sh']).slice(0, -1),
      {
        ...of,
        cut: true,
      },
      clean,
    )
    expect(said.hunks[0]?.lines).toEqual([{ kind: 'add', text: 'whole' }])
    expect(said.more).toBe(true)
  })

  it('says a binary file is one, with no lines', () => {
    const said = hunksFrom(
      'diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n',
      { path: 'i.png', was: null, cut: false },
      clean,
    )
    expect(said).toMatchObject({ binary: true, hunks: [], more: false })
  })
})
