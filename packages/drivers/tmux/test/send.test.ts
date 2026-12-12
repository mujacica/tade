import { describe, expect, it } from 'vitest'
import { partsOf, SEND_BYTES } from '../src/send.ts'

// tmux takes at most 1,000 arguments to a command, and `send-keys -H` is one
// per byte: a write past 996 bytes was `command too long` and never arrived.
describe('the parts a write is sent in', () => {
  const joined = (parts: Uint8Array[]) => Buffer.concat(parts)

  it('are every byte, in order, none past what one tmux command takes', () => {
    const bytes = Buffer.from('steer ✓ — '.repeat(450))
    const parts = partsOf(bytes)
    expect(parts.length).toBeGreaterThan(1)
    expect(joined(parts).equals(bytes)).toBe(true)
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(SEND_BYTES)
    expect(SEND_BYTES).toBeLessThan(996)
  })

  it('is one part for a write that fits, and none for an empty one', () => {
    expect(partsOf(Buffer.from('hello\r')).map((p) => Buffer.from(p).toString())).toEqual([
      'hello\r',
    ])
    expect(partsOf(new Uint8Array(0))).toEqual([])
  })

  // Each part is its own call, so a character cut in two is a pause between
  // its bytes, and an escape cut in two is a lone ESC — the Escape key.
  it('never ends a part inside a character or a short escape sequence', () => {
    const tail = '\x1b[201~'
    for (let lead = 0; lead < 16; lead++) {
      const text = `${'a'.repeat(500 + lead)}✓✓✓${tail}${'b'.repeat(600)}`
      const parts = partsOf(Buffer.from(text)).map((p) => Buffer.from(p).toString('latin1'))
      expect(parts.join('')).toBe(Buffer.from(text).toString('latin1'))
      for (const part of parts.slice(1)) {
        const first = part.charCodeAt(0)
        expect(first & 0xc0).not.toBe(0x80)
      }
      expect(parts.some((p) => p.includes(tail))).toBe(true)
    }
  })

  it('still moves on through a run of escapes or of one long character’s bytes', () => {
    const escapes = Buffer.alloc(2000, 0x1b)
    expect(joined(partsOf(escapes)).equals(escapes)).toBe(true)
    const broken = Buffer.alloc(2000, 0x80)
    expect(joined(partsOf(broken)).equals(broken)).toBe(true)
  })
})
