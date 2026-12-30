// The face the window's pictures are set in, carried inside each picture.
//
// A picture of a terminal names a font, and every viewer has its own: GitHub
// in a browser on Linux has no SF Mono and no Menlo, so it falls back to
// whatever `monospace` is there — DejaVu, Liberation, a CJK face — whose
// letters are a different width and height from the cell they were placed in.
// The rows came out ragged, and the README looked like a picture of a broken
// terminal. So each picture carries the glyphs it draws, in JetBrains Mono —
// the face Ghostty ships and draws by default, which the window is built and
// tested in — and looks the same in every browser that shows it.
//
// Only the glyphs a picture uses go in, cut out of the fonts in `fonts/` here,
// in plain TrueType: no compression, because zlib and brotli are free to
// write different bytes in a later Node, and `pictures.test.ts` holds every
// picture to its bytes. Plain, a face costs a few kilobytes a picture.
//
// `fonts/` holds the fonts already cut down to the scripts and symbols a
// terminal shows, with no hinting and no layout tables (fontTools'
// `pyftsubset`; their licences in `scripts/licences`, listed in the
// third-party notices). JetBrains Mono has no arrows
// like `⇄` and few geometric shapes, which Ghostty finds in a fallback font
// of the system's; DejaVu Sans Mono stands in for that fallback here, and
// carries only what JetBrains Mono lacks. Braille, blocks and box drawing
// are in neither on purpose: Ghostty draws those itself, and so does
// `ansi-svg.ts`.

import { readFileSync } from 'node:fs'

/** One face as `@font-face` can name it. */
export interface Face {
  family: string
  weight: 400 | 700
  style: 'normal' | 'italic'
  file: string
}

/** The terminal's face, as each picture names it. */
export const MONO = 'Tade Mono'
/** What the terminal's face has no glyph for, as Ghostty's fallback would draw it. */
export const SYMBOLS = 'Tade Symbols'

export const FACES = {
  regular: { family: MONO, weight: 400, style: 'normal', file: 'JetBrainsMono-Regular.ttf' },
  bold: { family: MONO, weight: 700, style: 'normal', file: 'JetBrainsMono-Bold.ttf' },
  italic: { family: MONO, weight: 400, style: 'italic', file: 'JetBrainsMono-Italic.ttf' },
  symbols: { family: SYMBOLS, weight: 400, style: 'normal', file: 'DejaVuSansMono-Symbols.ttf' },
} as const satisfies Record<string, Face>

export type FaceName = keyof typeof FACES

/** A font, read once: its tables, and which glyph each character is. */
interface Font {
  tables: Map<string, Uint8Array>
  glyphOf: Map<number, number>
  /** Each glyph's bytes in `glyf`. */
  glyphs: Uint8Array[]
  /** Each glyph's advance and left side bearing. */
  metrics: [number, number][]
}

const read = new Map<string, Font>()

function fontOf(file: string): Font {
  const known = read.get(file)
  if (known) return known
  const bytes = new Uint8Array(readFileSync(new URL(`./fonts/${file}`, import.meta.url)))
  const font = parse(bytes)
  read.set(file, font)
  return font
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function parse(bytes: Uint8Array): Font {
  const at = view(bytes)
  const tables = new Map<string, Uint8Array>()
  const count = at.getUint16(4)
  for (let i = 0; i < count; i++) {
    const entry = 12 + i * 16
    const tag = String.fromCharCode(...bytes.subarray(entry, entry + 4))
    const offset = at.getUint32(entry + 8)
    const length = at.getUint32(entry + 12)
    tables.set(tag, bytes.subarray(offset, offset + length))
  }
  const table = (tag: string) => {
    const found = tables.get(tag)
    if (!found) throw new Error(`the font has no ${tag} table`)
    return found
  }
  const head = view(table('head'))
  const maxp = view(table('maxp'))
  const hhea = view(table('hhea'))
  const loca = view(table('loca'))
  const glyf = table('glyf')
  const hmtx = view(table('hmtx'))
  const total = maxp.getUint16(4)
  const long = head.getInt16(50) === 1
  const offsetOf = (gid: number) => (long ? loca.getUint32(gid * 4) : loca.getUint16(gid * 2) * 2)
  const glyphs: Uint8Array[] = []
  for (let gid = 0; gid < total; gid++) glyphs.push(glyf.subarray(offsetOf(gid), offsetOf(gid + 1)))
  const advances = hhea.getUint16(34)
  const metrics: [number, number][] = []
  let advance = 0
  for (let gid = 0; gid < total; gid++) {
    if (gid < advances) advance = hmtx.getUint16(gid * 4)
    const lsb =
      gid < advances
        ? hmtx.getInt16(gid * 4 + 2)
        : hmtx.getInt16(advances * 4 + (gid - advances) * 2)
    metrics.push([advance, lsb])
  }
  return { tables, glyphOf: cmapOf(table('cmap')), glyphs, metrics }
}

/** The Unicode subtable, format 4: every character the font draws, and its glyph. */
function cmapOf(cmap: Uint8Array): Map<number, number> {
  const at = view(cmap)
  const out = new Map<number, number>()
  const count = at.getUint16(2)
  for (let i = 0; i < count; i++) {
    const platform = at.getUint16(4 + i * 8)
    const encoding = at.getUint16(6 + i * 8)
    const offset = at.getUint32(8 + i * 8)
    if (at.getUint16(offset) !== 4) continue
    if (!(platform === 3 && encoding === 1) && platform !== 0) continue
    const segments = at.getUint16(offset + 6) / 2
    const ends = offset + 14
    const starts = ends + segments * 2 + 2
    const deltas = starts + segments * 2
    const ranges = deltas + segments * 2
    for (let s = 0; s < segments; s++) {
      const end = at.getUint16(ends + s * 2)
      const start = at.getUint16(starts + s * 2)
      const delta = at.getUint16(deltas + s * 2)
      const range = at.getUint16(ranges + s * 2)
      for (let code = start; code <= end && code !== 0xffff; code++) {
        let gid: number
        if (range === 0) gid = (code + delta) & 0xffff
        else {
          const where = ranges + s * 2 + range + (code - start) * 2
          gid = at.getUint16(where)
          if (gid !== 0) gid = (gid + delta) & 0xffff
        }
        if (gid !== 0) out.set(code, gid)
      }
    }
    return out
  }
  throw new Error('the font has no Unicode cmap')
}

/**
 * What a font file says about itself: every character it draws, and how many
 * glyphs it has. For a test to read a cut back with: a subset that wrote a
 * table wrong is a picture whose letters a browser silently will not draw.
 */
export function readBack(bytes: Uint8Array): { chars: Set<string>; glyphs: number } {
  const font = parse(bytes)
  return {
    chars: new Set([...font.glyphOf.keys()].map((code) => String.fromCodePoint(code))),
    glyphs: font.glyphs.length,
  }
}

/** Whether `face` has a glyph for `char`. */
export function draws(face: FaceName, char: string): boolean {
  const code = char.codePointAt(0)
  return code !== undefined && fontOf(FACES[face].file).glyphOf.has(code)
}

// A composite glyph's flags: what follows each component, so the next one can be found.
const WORDS = 0x1
const SCALE = 0x8
const MORE = 0x20
const XY_SCALE = 0x40
const TWO_BY_TWO = 0x80

/** The glyphs a composite is made of, and where each one's index is in its bytes. */
function components(glyph: Uint8Array): { gid: number; at: number }[] {
  if (glyph.length < 10 || view(glyph).getInt16(0) >= 0) return []
  const at = view(glyph)
  const out: { gid: number; at: number }[] = []
  let p = 10
  for (;;) {
    const flags = at.getUint16(p)
    out.push({ gid: at.getUint16(p + 2), at: p + 2 })
    p += 4 + (flags & WORDS ? 4 : 2)
    if (flags & SCALE) p += 2
    else if (flags & XY_SCALE) p += 4
    else if (flags & TWO_BY_TWO) p += 8
    if (!(flags & MORE)) return out
  }
}

/**
 * `face` cut to the characters in `chars`, as a TrueType file.
 *
 * Glyph 0 first, which a font must have, then each character's glyph in the
 * order of its character, then what composites are made of. Every table is
 * written again from those glyphs alone except `OS/2`, `name` and `post`,
 * which are copied: what they say about the whole font is still true of a part
 * of it. The same characters always make the same bytes.
 */
export function subset(face: FaceName, chars: Iterable<string>): Uint8Array {
  const font = fontOf(FACES[face].file)
  const codes = [...new Set([...chars].map((one) => one.codePointAt(0) ?? 0))]
    .filter((code) => font.glyphOf.has(code))
    .sort((a, b) => a - b)
  const order: number[] = [0]
  const index = new Map<number, number>([[0, 0]])
  const take = (gid: number) => {
    if (index.has(gid)) return
    index.set(gid, order.length)
    order.push(gid)
  }
  for (const code of codes) take(font.glyphOf.get(code) ?? 0)
  for (let i = 0; i < order.length; i++)
    for (const part of components(font.glyphs[order[i] ?? 0] ?? new Uint8Array())) take(part.gid)

  const glyphs = order.map((gid) => {
    const bytes = (font.glyphs[gid] ?? new Uint8Array()).slice()
    for (const part of components(bytes)) view(bytes).setUint16(part.at, index.get(part.gid) ?? 0)
    // Each glyph on a four-byte boundary, which `loca` in its long form allows any of.
    const padded = new Uint8Array((bytes.length + 3) & ~3)
    padded.set(bytes)
    return padded
  })
  const glyf = concat(glyphs)
  const loca = new Uint8Array((glyphs.length + 1) * 4)
  let offset = 0
  glyphs.forEach((one, i) => {
    view(loca).setUint32(i * 4, offset)
    offset += one.length
  })
  view(loca).setUint32(glyphs.length * 4, offset)

  const hmtx = new Uint8Array(order.length * 4)
  order.forEach((gid, i) => {
    const [advance, lsb] = font.metrics[gid] ?? [0, 0]
    view(hmtx).setUint16(i * 4, advance)
    view(hmtx).setInt16(i * 4 + 2, lsb)
  })

  const copy = (tag: string) => (font.tables.get(tag) ?? new Uint8Array()).slice()
  const head = copy('head')
  view(head).setUint32(8, 0) // checkSumAdjustment, worked out once the file is whole
  view(head).setInt16(50, 1) // long offsets in `loca`
  const hhea = copy('hhea')
  view(hhea).setUint16(34, order.length)
  const maxp = copy('maxp')
  view(maxp).setUint16(4, order.length)

  const file = sfnt([
    ['OS/2', copy('OS/2')],
    ['cmap', cmapFor(codes.map((code) => [code, index.get(font.glyphOf.get(code) ?? 0) ?? 0]))],
    ['glyf', glyf],
    ['head', head],
    ['hhea', hhea],
    ['hmtx', hmtx],
    ['loca', loca],
    ['maxp', maxp],
    ['name', copy('name')],
    ['post', postOf(copy('post'))],
  ])
  const headAt = view(file).getUint32(12 + 3 * 16 + 8)
  view(file).setUint32(headAt + 8, (0xb1b0afba - checksum(file)) >>> 0)
  return file
}

/** `post` as version 3, which names no glyphs: nobody reads a picture's glyph names. */
function postOf(post: Uint8Array): Uint8Array {
  const out = post.slice(0, 32)
  view(out).setUint32(0, 0x00030000)
  return out
}

/** A format 4 cmap: a segment per run of characters whose glyphs follow on, and the last. */
function cmapFor(pairs: readonly [number, number][]): Uint8Array {
  const segments: [start: number, end: number, delta: number][] = []
  for (const [code, gid] of pairs) {
    const last = segments[segments.length - 1]
    const delta = (gid - code) & 0xffff
    if (last && last[1] === code - 1 && last[2] === delta) last[1] = code
    else segments.push([code, code, delta])
  }
  segments.push([0xffff, 0xffff, 1])
  const n = segments.length
  const length = 16 + n * 8
  const sub = new Uint8Array(length)
  const at = view(sub)
  const power = 2 ** Math.floor(Math.log2(n))
  at.setUint16(0, 4)
  at.setUint16(2, length)
  at.setUint16(6, n * 2)
  at.setUint16(8, power * 2)
  at.setUint16(10, Math.log2(power))
  at.setUint16(12, n * 2 - power * 2)
  segments.forEach(([start, end, delta], s) => {
    at.setUint16(14 + s * 2, end)
    at.setUint16(16 + n * 2 + s * 2, start)
    at.setUint16(16 + n * 4 + s * 2, delta)
    at.setUint16(16 + n * 6 + s * 2, 0)
  })
  const out = new Uint8Array(4 + 8 + length)
  const head = view(out)
  head.setUint16(2, 1)
  head.setUint16(4, 3)
  head.setUint16(6, 1)
  head.setUint32(8, 12)
  out.set(sub, 12)
  return out
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0))
  let at = 0
  for (const one of parts) {
    out.set(one, at)
    at += one.length
  }
  return out
}

/** The sum of a run of bytes as big-endian 32-bit words, as TrueType checks a table. */
function checksum(bytes: Uint8Array): number {
  const padded = new Uint8Array((bytes.length + 3) & ~3)
  padded.set(bytes)
  const at = view(padded)
  let sum = 0
  for (let i = 0; i < padded.length; i += 4) sum = (sum + at.getUint32(i)) >>> 0
  return sum
}

/** Tables, in their tags' order, as one font file. */
function sfnt(tables: readonly [string, Uint8Array][]): Uint8Array {
  const n = tables.length
  const power = 2 ** Math.floor(Math.log2(n))
  const header = new Uint8Array(12 + n * 16)
  const at = view(header)
  at.setUint32(0, 0x00010000)
  at.setUint16(4, n)
  at.setUint16(6, power * 16)
  at.setUint16(8, Math.log2(power))
  at.setUint16(10, n * 16 - power * 16)
  const bodies: Uint8Array[] = []
  let offset = header.length
  tables.forEach(([tag, bytes], i) => {
    const entry = 12 + i * 16
    for (let c = 0; c < 4; c++) at.setUint8(entry + c, tag.charCodeAt(c))
    at.setUint32(entry + 4, checksum(bytes))
    at.setUint32(entry + 8, offset)
    at.setUint32(entry + 12, bytes.length)
    const padded = new Uint8Array((bytes.length + 3) & ~3)
    padded.set(bytes)
    bodies.push(padded)
    offset += padded.length
  })
  return concat([header, ...bodies])
}

/**
 * The characters a picture draws, by the face each is drawn in: what
 * `fontFaces` cuts the fonts to. A character the terminal's face has no glyph
 * for goes to the symbols, and one neither has is left to the viewer's own.
 */
export class Usage {
  readonly chars: Record<FaceName, Set<string>> = {
    regular: new Set(),
    bold: new Set(),
    italic: new Set(),
    symbols: new Set(),
  }

  add(text: string, face: Exclude<FaceName, 'symbols'> = 'regular'): void {
    for (const char of text) {
      if (char === ' ') continue
      if (draws(face, char)) this.chars[face].add(char)
      else if (draws('symbols', char)) this.chars.symbols.add(char)
    }
  }

  merge(other: Usage): this {
    for (const face of Object.keys(this.chars) as FaceName[])
      for (const char of other.chars[face]) this.chars[face].add(char)
    return this
  }
}

/** The `@font-face` rules for everything a picture draws: a face only where it draws something. */
export function fontFaces(usage: Usage): string {
  const out: string[] = []
  for (const name of Object.keys(FACES) as FaceName[]) {
    const chars = usage.chars[name]
    if (chars.size === 0) continue
    const face = FACES[name]
    const data = Buffer.from(subset(name, chars)).toString('base64')
    out.push(
      `@font-face{font-family:'${face.family}';font-weight:${face.weight};font-style:${face.style};` +
        `src:url(data:font/ttf;base64,${data}) format('truetype')}`,
    )
  }
  return out.join('')
}
