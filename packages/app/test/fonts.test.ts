import { describe, expect, it } from 'vitest'
import { draws, fontFaces, readBack, subset, Usage } from '../scripts/fonts.ts'

// The face each README picture carries (`scripts/fonts.ts`), cut by hand-written
// TrueType code. `pictures.test.ts` holds the pictures to their bytes, which says
// they did not move — not that a browser can read the font in them. A cut that
// wrote a table wrong is a picture whose letters are silently drawn in the
// viewer's own font again, which is the raggedness this exists to end.

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** The sum of a run of bytes as big-endian 32-bit words, as TrueType checks a file. */
function checksum(bytes: Uint8Array): number {
  const padded = new Uint8Array((bytes.length + 3) & ~3)
  padded.set(bytes)
  let sum = 0
  for (let i = 0; i < padded.length; i += 4) sum = (sum + view(padded).getUint32(i)) >>> 0
  return sum
}

describe('the font a picture carries', () => {
  it('draws back exactly the characters it was cut to', () => {
    const font = subset('regular', ['a', 'b', 'T', '✓', '›'])
    expect([...readBack(font).chars].sort()).toEqual(['T', 'a', 'b', '›', '✓'].sort())
  })

  it('is a whole TrueType file: its version, and a checksum a reader accepts', () => {
    const font = subset('bold', 'AGENTS 7')
    expect(view(font).getUint32(0)).toBe(0x00010000)
    // `head`'s adjustment makes the whole file sum to this, by the spec's arithmetic.
    expect(checksum(font)).toBe(0xb1b0afba)
  })

  it('keeps the glyphs a composite is made of', () => {
    // An accented letter is the letter and the accent, placed: cut without
    // them it draws nothing.
    const plain = readBack(subset('regular', 'e')).glyphs
    const accented = readBack(subset('regular', 'é')).glyphs
    expect(accented).toBeGreaterThan(plain)
  })

  it('is the same bytes every time, whatever order the characters came in', () => {
    expect(subset('italic', 'tade')).toEqual(subset('italic', 'edat'))
  })

  it('sends what the terminal face lacks to the symbols, and leaves out what neither has', () => {
    expect(draws('regular', '⇄')).toBe(false)
    const usage = new Usage()
    usage.add('a ⇄ 漢')
    expect([...usage.chars.regular]).toEqual(['a'])
    expect([...usage.chars.symbols]).toEqual(['⇄'])
  })

  it('declares a face only where the picture sets something in it', () => {
    const usage = new Usage()
    usage.add('ok', 'bold')
    const rules = fontFaces(usage)
    expect(rules.match(/@font-face/g)).toHaveLength(1)
    expect(rules).toContain('font-weight:700')
    expect(fontFaces(new Usage())).toBe('')
  })
})
