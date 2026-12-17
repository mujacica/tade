// Whether a program asked to be told when it has the keyboard.
//
// A terminal reports gaining and losing focus — `ESC [ I` and `ESC [ O` — only
// to a program that turned focus reporting on (DECSET 1004), and to no other:
// to one that never asked the three bytes are keys, and a shell prints `[I`.
// The window is a terminal of terminals, so it says which lane has its
// keyboard the same way (`WorkspaceDriver.keyboard`), and only where the
// program asked — read off its output on the way past, as `bracketedAfter`
// reads bracketed paste.

const ESC = String.fromCharCode(27)

/** A private mode being turned on or off, or a hard reset, as a program says it. */
const SAID = new RegExp(`${ESC}\\[\\?([0-9;]+)([hl])|${ESC}c`, 'g')

/** What a program that asked is sent when it gains the keyboard, and when it loses it. */
export const FOCUS_IN = `${ESC}[I`
export const FOCUS_OUT = `${ESC}[O`

/**
 * Whether a program has focus reporting on after this much of its output,
 * given whether it had before: the last word in it about 1004 wins, and a hard
 * reset turns it off.
 */
export function focusAfter(output: string, was: boolean): boolean {
  let now = was
  for (const [all, params, set] of output.matchAll(SAID)) {
    if (all === `${ESC}c`) now = false
    else if ((params ?? '').split(';').includes('1004')) now = set === 'h'
  }
  return now
}

/** The bytes a program that asked is sent: it has the keyboard now, or it has not. */
export function focusBytes(has: boolean): Uint8Array {
  return new TextEncoder().encode(has ? FOCUS_IN : FOCUS_OUT)
}
