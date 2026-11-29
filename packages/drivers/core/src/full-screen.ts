// Whether a program has taken the whole screen.
//
// A full-screen program — nano, vim, less, htop — switches to the alternate
// screen while it runs and back when it ends, and that is the one thing a
// terminal is told that says "this program draws its own interface and reads
// its own keys": a shell at its prompt, or anything that only prints, never
// does it. The window asks so that ctrl+k can be Search at a prompt and still
// cut a line in nano (`WorkspaceDriver.fullScreen`).
//
// Three private modes switch it, by vintage: 1049 (xterm's, with the cursor
// saved — what every program today asks for), 1047 and 47. A hard reset
// (`ESC c`) puts the normal screen back as well, whatever was asked before.

const ESC = String.fromCharCode(27)

/** A private mode being turned on or off, or a hard reset, as a program says it. */
const SAID = new RegExp(`${ESC}\\[\\?([0-9;]+)([hl])|${ESC}c`, 'g')

/** The modes that switch to the alternate screen and back. */
const ALTERNATE = ['1049', '1047', '47']

/**
 * Whether a program is on the alternate screen after this much of its
 * output, given whether it was before: the last word in it about 1049, 1047
 * or 47 wins, and a hard reset is the normal screen. For a driver that reads
 * its lanes' output on the way past, as `bracketedAfter` does.
 */
export function fullScreenAfter(output: string, was: boolean): boolean {
  let now = was
  for (const [all, params, set] of output.matchAll(SAID)) {
    if (all === `${ESC}c`) now = false
    else if ((params ?? '').split(';').some((mode) => ALTERNATE.includes(mode))) now = set === 'h'
  }
  return now
}
