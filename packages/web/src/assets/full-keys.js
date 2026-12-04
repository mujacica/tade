// What a key pressed on a desk's keyboard or tapped in a terminal's key bar is
// as the bytes a terminal sends, for the Desk's terminals (`next/shells.js`).

/** The bytes a terminal sends for the keys a phone's keyboard has none of. */
export const BYTES = {
  Escape: '\x1b',
  Tab: '\t',
  ShiftTab: '\x1b[Z',
  Enter: '\r',
  Backspace: '\x7f',
  Delete: '\x1b[3~',
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  ArrowRight: '\x1b[C',
  ArrowLeft: '\x1b[D',
  Home: '\x1b[H',
  End: '\x1b[F',
  PageUp: '\x1b[5~',
  PageDown: '\x1b[6~',
  F1: '\x1bOP',
}

/** ctrl and a key that is not a letter, as the kitty keyboard protocol spells it (`CSI u`). */
const CTRL_CSI = { '/': '\x1b[47;5u', ',': '\x1b[44;5u', '.': '\x1b[46;5u' }

/**
 * A key as a terminal sends it, or null for one the field types itself (a
 * letter with no modifier) or none of ours (cmd, which is the browser's).
 */
export function bytesOf(key, { ctrl = false, shift = false, alt = false, meta = false } = {}) {
  if (meta) return null
  if (key === 'Tab' && shift) return BYTES.ShiftTab
  if (ctrl) {
    if (/^[a-z]$/i.test(key)) return String.fromCharCode(key.toLowerCase().charCodeAt(0) - 96)
    if (key === ']') return '\x1d'
    if (key === '[') return '\x1b'
    if (key === '\\') return '\x1c'
    if (key === ' ') return '\x00'
    const csi = CTRL_CSI[key]
    if (csi !== undefined) return csi
  }
  if (Object.hasOwn(BYTES, key)) return BYTES[key]
  if (alt && key.length === 1) return `\x1b${key}`
  return null
}
