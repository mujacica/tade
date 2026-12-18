import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import {
  ansiLines,
  colourWith,
  highlight,
  languageOf,
  tintsOf,
  tokenCodes,
} from '../src/highlight.ts'
import {
  COLOUR,
  contrast,
  PLAIN,
  QUIET,
  READABLE,
  type Rgb,
  type Skin,
  skinFor,
  type TerminalColours,
} from '../src/skin.ts'
import type { ViewedFile } from '../src/viewer.ts'
import { requireHighlighter } from '../src/wire/highlighter.ts'
import { Viewed } from '../src/wire/viewed.ts'

// Code is coloured with the machine's highlight.js, as the heart registers it.
colourWith(requireHighlighter)

// Colouring code for the viewer. The colours are decoration; what matters is
// that the text is untouched and that no colour leaks from one line to the next.

describe('the language of a file', () => {
  it('comes from its extension, or its whole name', () => {
    expect(languageOf('src/app.ts')).toBe('typescript')
    expect(languageOf('README.md')).toBe('markdown')
    expect(languageOf('infra/Dockerfile')).toBe('dockerfile')
    expect(languageOf('notes.txt')).toBeNull()
    expect(languageOf('LICENSE')).toBeNull()
  })
})

describe('highlighting', () => {
  const code = 'const a = "x" // hi\n/* one\ntwo */ function f() { return 1 }\n'

  it('keeps every character, one line per line', () => {
    const lines = highlight(code, 'typescript')
    expect(lines.map((line) => stripTerminalSequences(line))).toEqual(code.split('\n'))
  })

  it('closes a colour at the end of a line and opens it again on the next', () => {
    const lines = highlight(code, 'typescript')
    // The comment runs across the break: painted on both lines, reset on the first.
    expect(lines[1]?.endsWith('\x1b[0m')).toBe(true)
    expect(lines[2]?.startsWith('\x1b[')).toBe(true)
  })

  it('leaves text plain when asked, or when the language is unknown', () => {
    expect(highlight('a < b', 'typescript', PLAIN)).toEqual(['a < b'])
    expect(highlight('a < b', 'not-a-language')).toEqual(['a < b'])
  })

  it('turns what highlight.js escapes back into characters', () => {
    const [line] = ansiLines('<span class="hljs-string">&quot;a&amp;b&lt;c&gt;&#x27;</span>')
    expect(stripTerminalSequences(line ?? '')).toBe('"a&b<c>\'')
  })

  it('keeps the colour of the span around one it has no look for', () => {
    const [line] = ansiLines(
      '<span class="hljs-string">a<span class="hljs-unknown">b</span>c</span>',
    )
    // No reset code in the middle of the string's own colour.
    expect(line).not.toContain('\x1b[38;5;114;m')
    expect(line).not.toContain('\x1b[38;5;114;0m')
  })
})

describe("code in the terminal's own colours", () => {
  const TRUECOLOUR = { TERM: 'xterm-ghostty', COLORTERM: 'truecolor' }
  const on = (ground: Rgb, text: Rgb): Skin =>
    skinFor(TRUECOLOUR, true, {
      ground: { r: ground[0], g: ground[1], b: ground[2] },
      text: { r: text[0], g: text[1], b: text[2] },
    } satisfies TerminalColours)
  const LIGHT = on([255, 255, 255], [0x38, 0x3a, 0x42])
  const GHOSTTY = on([0x28, 0x2c, 0x34], [255, 255, 255])

  /** The foreground a token's SGR parameters set, as red, green and blue or one of the 256. */
  function foreground(codes: string): Rgb | number | null {
    const rgb = /38;2;(\d+);(\d+);(\d+)/.exec(codes)
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
    const tone = /38;5;(\d+)/.exec(codes)
    return tone ? Number(tone[1]) : null
  }

  it('is the designed 256 where the terminal has not said its colours', () => {
    const codes = tokenCodes(COLOUR)
    expect(codes.keyword).toBe('38;5;176')
    expect(codes.comment).toBe(`38;5;${QUIET};3`)
    expect(codes.emphasis).toBe('3')
    expect(highlight('// why', 'typescript').join('')).toContain(`\x1b[38;5;${QUIET};3m`)
  })

  it('reads on a white ground: every token that is words is at least 4.5:1 on it', () => {
    for (const [kind, codes] of Object.entries(tokenCodes(LIGHT))) {
      const shade = foreground(codes)
      if (shade === null) continue
      expect(contrast(shade, [255, 255, 255]), kind).toBeGreaterThanOrEqual(READABLE)
    }
    // And what was italic or bold still is.
    expect(tokenCodes(LIGHT).comment?.endsWith(';3')).toBe(true)
  })

  it('keeps an accent the same 256 number on a dark ground where it already reads', () => {
    expect(tokenCodes(GHOSTTY).keyword).toBe('38;5;176')
    expect(tokenCodes(GHOSTTY).string).toBe('38;5;114')
    // A grey is a step off this ground instead, as the window's own greys are.
    expect(tokenCodes(GHOSTTY).comment).toMatch(/^38;2;\d+;\d+;\d+;3$/)
  })

  it('colours a file in the skin it is handed', () => {
    const light = highlight('// why', 'typescript', LIGHT).join('')
    expect(light).not.toContain(`38;5;${QUIET}`)
    expect(light).toContain(`\x1b[${tokenCodes(LIGHT).comment}m`)
  })

  it('colours the open file again when the skin it is drawn in changes, and only then', () => {
    let skin: Skin = GHOSTTY
    const now = {
      get colour() {
        return skin.colour
      },
      tint: (tone: number) => skin.tint(tone),
    }
    const file: ViewedFile = {
      path: '/x/a.ts',
      size: 12,
      binary: false,
      truncated: false,
      language: 'typescript',
      text: '// why\nconst a = 1\n',
      mtimeMs: 0,
      error: null,
    }
    const viewed = new Viewed()
    viewed.hold(file, now)
    const dark = viewed.showing(120, 40, now, null)?.source
    expect(dark?.join('')).toContain(tokenCodes(GHOSTTY).comment)
    // Drawn again in the same skin, it is the very same lines: nothing redone.
    expect(viewed.showing(120, 40, now, null)?.source).toBe(dark)

    skin = LIGHT
    const light = viewed.showing(120, 40, now, null)?.source
    expect(light?.join('')).toContain(tokenCodes(LIGHT).comment)
    expect(light?.join('')).not.toContain(tokenCodes(GHOSTTY).comment)

    skin = PLAIN
    expect(viewed.showing(120, 40, now, null)?.source).toEqual(['// why', 'const a = 1'])
    expect(tintsOf(PLAIN)).toBe('')
  })
})
