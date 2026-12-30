import { readFileSync } from 'node:fs'
import { SPAN_KINDS, SPAN_LOOKS } from '@tade/protocol/spans'
import { describe, expect, it } from 'vitest'
import { colourWith, tokenCodes, tokenKinds } from '../src/highlight.ts'
import { type Rgb, skinFor } from '../src/skin.ts'
import { diffSpans, linesSpans, spansThatFit } from '../src/spans.ts'
import { requireHighlighter } from '../src/wire/highlighter.ts'
import { sourceSaid } from '../src/wire/tree-reads.ts'
import { colouredAnswer, colouredDiff } from '../src/wire/web-coloured.ts'

// Code coloured as the window colours it, said as places for `tade/1` and the away view: the same
// tokens, the same kinds, the same colours on the page's own grounds.

colourWith(requireHighlighter)

/** xterm's 256 as red, green and blue. */
function rgbOf(n: number): Rgb {
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return [v, v, v]
  }
  const cube = [0, 95, 135, 175, 215, 255]
  const i = n - 16
  return [cube[Math.floor(i / 36)] ?? 0, cube[Math.floor(i / 6) % 6] ?? 0, cube[i % 6] ?? 0]
}
const hex = (rgb: Rgb) => `#${rgb.map((one) => one.toString(16).padStart(2, '0')).join('')}`
/** A token's ink in a skin's SGR parameters, as hex, or null where it keeps the text's. */
function inkOf(code: string): string | null {
  const rgb = /38;2;(\d+);(\d+);(\d+)/.exec(code)
  if (rgb) return hex([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])])
  const one = /38;5;(\d+)/.exec(code)
  return one ? hex(rgbOf(Number(one[1]))) : null
}
const channels = (value: string) => ({
  r: Number.parseInt(value.slice(1, 3), 16),
  g: Number.parseInt(value.slice(3, 5), 16),
  b: Number.parseInt(value.slice(5, 7), 16),
})
const env = { TERM: 'xterm-256color', COLORTERM: 'truecolor' }

describe('the kinds and looks a device is told', () => {
  it('are the TUI’s tokens, in its order', () => {
    expect([...SPAN_KINDS]).toEqual(tokenKinds())
  })

  it('are the TUI’s colours as its skin derives them on the away view’s grounds, dark and light', () => {
    // `desk.css`'s `--bg` and `--ink`, each theme.
    const dark = tokenCodes(
      skinFor(env, true, { ground: channels('#16171a'), text: channels('#ececef') }),
    )
    const light = tokenCodes(
      skinFor(env, true, { ground: channels('#fafafb'), text: channels('#17181c') }),
    )
    for (const kind of SPAN_KINDS) {
      const look = SPAN_LOOKS[kind]
      expect([look.dark, look.light], kind).toEqual([
        inkOf(dark[kind] ?? ''),
        inkOf(light[kind] ?? ''),
      ])
      const styles = (dark[kind] ?? '').split(';')
      expect(look.italic === true, kind).toBe(styles.at(-1) === '3')
      expect(look.bold === true, kind).toBe(styles.at(-1) === '1')
      expect(look.underline === true, kind).toBe(styles.at(-1) === '4')
    }
  })
})

describe('what the away view paints them with', () => {
  const asset = (name: string) =>
    readFileSync(new URL(`../../web/src/assets/next/${name}`, import.meta.url), 'utf8')

  it('names the kinds in the protocol’s order', () => {
    const page = /export const SPAN_KINDS = \[([^\]]*)\]/.exec(asset('code-colour.js'))?.[1] ?? ''
    expect([...page.matchAll(/'([^']+)'/g)].map((one) => one[1])).toEqual([...SPAN_KINDS])
  })

  it('paints each kind in its look, dark and light', () => {
    const sheet = asset('code-colour.css')
    // Every colour a sheet draws is one of `desk.css`'s tokens (`desk-design.test.ts`).
    const tokens = asset('desk.css')
    for (const kind of SPAN_KINDS) {
      const rule = new RegExp(`\\.tk-${kind}[,\\s][^}]*?\\{([^}]*)\\}`, 's').exec(sheet)?.[1] ?? ''
      const look = SPAN_LOOKS[kind]
      if (look.dark !== null) {
        const token = /color:\s*var\((--tk-[\w-]+)\)/.exec(rule)?.[1] ?? ''
        const shade = new RegExp(`${token}:\\s*([^;]*);`).exec(tokens)?.[1]
        expect(shade, kind).toBe(`light-dark(${look.light}, ${look.dark})`)
      }
      expect(rule.includes('italic'), kind).toBe(look.italic === true)
      expect(rule.includes('font-weight'), kind).toBe(look.bold === true)
      expect(rule.includes('underline'), kind).toBe(look.underline === true)
    }
  })
})

describe('a line’s spans', () => {
  const kind = (name: string) => SPAN_KINDS.indexOf(name as (typeof SPAN_KINDS)[number])

  it('say where each token is, a comment across lines on both', () => {
    const lines = ['const a = "x<y" // hi', '/* one', 'two */ return 1']
    const spans = linesSpans(lines, 'typescript')
    expect(spans?.[0]?.slice(0, 3)).toEqual([0, 5, kind('keyword')])
    // The entity `&lt;` counts as the one character it is.
    expect(spans?.[0]?.slice(3, 6)).toEqual([10, 15, kind('string')])
    expect(spans?.[1]).toEqual([0, 6, kind('comment')])
    expect(spans?.[2]?.slice(0, 3)).toEqual([0, 6, kind('comment')])
  })

  it('are nothing for a language nobody here colours', () => {
    expect(linesSpans(['hello'], null)).toBeNull()
    expect(linesSpans(['hello'], 'not-a-language')).toBeNull()
  })

  it('colour a diff’s gone lines as the old file and the rest as the new', () => {
    const spans = diffSpans(
      [
        { kind: 'del', text: '/* gone' },
        { kind: 'add', text: 'const y = 2' },
        { kind: 'same', text: 'x */ return 1' },
        { kind: 'same', text: null },
      ],
      'typescript',
    )
    expect(spans?.[0]).toEqual([0, 7, kind('comment')])
    expect(spans?.[1]?.slice(0, 3)).toEqual([0, 5, kind('keyword')])
    // A line still there is coloured as the new file, where the comment that was taken out is gone.
    expect(spans?.[2]?.slice(0, 3)).not.toEqual([0, 4, kind('comment')])
    expect(spans?.[3]).toEqual([])
  })

  it('leave a line too long to colour quickly plain, and the lines around it coloured', () => {
    const spans = linesSpans(['const a = 1', 'x'.repeat(70_000), 'const b = 2'], 'typescript')
    expect(spans?.[1]).toEqual([])
    expect(spans?.[2]?.slice(0, 3)).toEqual([0, 5, kind('keyword')])
  })

  it('are kept from the top while they fit, and the rest drawn plain', () => {
    const spans = [
      [0, 5, 0],
      [0, 5, 0],
      [0, 5, 0],
    ]
    expect(spansThatFit(spans, 0, 1_000)).toEqual(spans)
    expect(spansThatFit(spans, 0, 16 + 9 + 6)).toEqual([[0, 5, 0], [], []])
    expect(spansThatFit(spans, 0, 10)).toBeNull()
  })
})

describe('a file opened to edit over tade/1', () => {
  const page = (text: string) => ({
    path: 'src/a.ts',
    text,
    blob: 'a'.repeat(40),
    crlf: false,
    bytes: text.length,
    why: null,
  })

  it('comes a run of whole lines at a time, each saying the writing it is of', () => {
    const text = Array.from({ length: 5_000 }, (_, n) => `export const n${n} = ${n}`).join('\n')
    const first = sourceSaid(page(text), { from: 0, was: '' }, 56 * 1024)
    expect(first.was).toBe('a'.repeat(40))
    expect(first.next).toBe(first.lines.length)
    expect(first.spans?.length).toBe(first.lines.length)
    let all = [...first.lines]
    let next = first.next
    while (next !== null) {
      const one = sourceSaid(page(text), { from: next, was: 'a'.repeat(40) }, 56 * 1024)
      all = [...all, ...one.lines]
      next = one.next
    }
    expect(all.join('\n')).toBe(text)
  })

  it('is moved where it was asked of another writing, and why where there is nothing', () => {
    expect(sourceSaid(page('x'), { from: 0, was: 'b'.repeat(40) }, 56 * 1024)).toMatchObject({
      lines: [],
      was: '',
      why: 'it changed while it was being read',
    })
    expect(
      sourceSaid({ ...page(''), blob: '', why: 'kept here' }, { from: 0, was: '' }, 56 * 1024).why,
    ).toMatch(/key/)
  })

  it('never sends a line cut: one longer than a frame is why', () => {
    const said = sourceSaid(page('x'.repeat(70_000)), { from: 0, was: '' }, 56 * 1024)
    expect([said.lines, said.why]).toEqual([[], 'one line of it is too long to read here'])
  })
})

describe('what the away view is sent', () => {
  const kind = (name: string) => SPAN_KINDS.indexOf(name as (typeof SPAN_KINDS)[number])
  const piece = (words: string, from = 0) => ({
    words,
    from,
    next: null,
    before: null,
    bytes: null,
    mark: '',
    going: false,
    why: null,
  })

  it('colours a diff’s lines from after git’s mark, and leaves its headers plain', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,2 @@',
      ' // kept',
      '-let a = 1',
      '+const a = 1',
      '',
    ].join('\n')
    const said = colouredDiff(piece(diff), 'src/a.ts')
    expect(said.language).toBe('typescript')
    expect(said.spans?.slice(0, 4)).toEqual([[], [], [], []])
    expect(said.spans?.[4]).toEqual([0, 7, kind('comment')])
    expect(said.spans?.[5]?.slice(0, 3)).toEqual([0, 3, kind('keyword')])
    expect(said.spans?.[6]?.slice(0, 3)).toEqual([0, 5, kind('keyword')])
  })

  it('colours a file’s piece and a file to edit, and nothing else of a tree', () => {
    const file = colouredAnswer('file', 'a.py', piece('def f():\n  return 1\n'))
    expect(file.spans?.[0]?.slice(0, 3)).toEqual([0, 3, kind('keyword')])
    const page = {
      path: 'a.py',
      text: 'x = 1\n',
      blob: 'b'.repeat(40),
      crlf: false,
      bytes: 6,
      why: null,
    }
    expect(colouredAnswer('source', 'a.py', page).spans).toHaveLength(2)
    const checks = { checks: [], why: null } as never
    expect(colouredAnswer('checks', '', checks)).toBe(checks)
    // A language nobody colours sends none.
    expect(colouredAnswer('file', 'notes.txt', piece('hello\n')).spans).toBeUndefined()
  })
})
