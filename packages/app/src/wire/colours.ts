import type { TerminalColors } from '@earendil-works/pi-tui'

// The terminal's own colours: its ground (OSC 11) and its text (OSC 10), asked
// once when the window takes the screen, so the greys can be drawn as steps
// from the ground somebody actually has rather than from the near-black they
// were designed on. This file only asks and holds the answer; what the skin
// makes of it is `skin.ts`'s.
//
// The asking is pi-tui's (`queryTerminalColors`), and that is the point of
// using it rather than writing the query here: it sends OSC 10, 11 and 4 with
// a DA request behind them, and every terminal answers DA in order, so the DA
// reply says the colour replies are over — including from a terminal that
// ignores the colour queries, which then answers in one round trip rather than
// at the deadline. Its replies are consumed before any input listener sees
// them, early or late, so an answer can never reach a lane or the line you type
// on as keys. The terminal's own DA, which `ProcessTerminal` sends with its
// keyboard query, is counted and consumed there, so the two never take each
// other's reply.

/** A colour the terminal reported, eight bits a channel. */
export interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** What the terminal said its ground and text are. Both, or it is no answer. */
export interface TerminalColours {
  /** The default background, OSC 11. */
  readonly ground: Rgb
  /** The default foreground, OSC 10. */
  readonly text: Rgb
}

/**
 * How long an answer is waited for before the window says the terminal gave
 * none. Nothing waits on it — the window draws at once, in today's palette —
 * so this only decides when "no answer" is said. A terminal on this machine
 * answers in a millisecond or two; the rest is for one over ssh. An answer
 * after it is still taken (`Colours.ask`): it is the terminal's truth, late.
 */
export const COLOURS_MS = 500

/** The part of pi-tui's screen that asks. */
export interface AsksColours {
  queryTerminalColors(options: {
    timeoutMs: number
    onLateReply?: (colors: TerminalColors) => void
  }): Promise<TerminalColors>
}

/**
 * The two colours a reply carries, or null. A ground without its text is not
 * enough to step from one to the other, so half an answer is no answer.
 */
export function coloursFrom(reply: TerminalColors): TerminalColours | null {
  const { background, foreground } = reply
  if (background === undefined || foreground === undefined) return null
  return { ground: { ...background }, text: { ...foreground } }
}

/**
 * The terminal's colours, as a fact: null until it answers, and null for good
 * where it never does — which is today's palette, exactly.
 */
export class Colours {
  private known: TerminalColours | null = null

  /**
   * Ask, once the screen is the window's: the replies come back as input, and
   * only a started screen is reading it. `told` hears the answer when it comes,
   * in time or late, and never hears no answer.
   */
  ask(screen: AsksColours, told: (colours: TerminalColours) => void = () => {}): void {
    const take = (reply: TerminalColors) => {
      const colours = coloursFrom(reply)
      // The deadline can hand over both colours and the DA behind them then
      // the same two again: one answer, told once.
      if (colours === null || same(colours, this.known)) return
      this.known = colours
      told(colours)
    }
    // pi-tui's promise never rejects: the deadline resolves it with whatever
    // had arrived, and anything later goes to `onLateReply`.
    void screen.queryTerminalColors({ timeoutMs: COLOURS_MS, onLateReply: take }).then(take)
  }

  /** What the terminal said, or null where it has said nothing yet. */
  now(): TerminalColours | null {
    return this.known
  }
}

function same(a: TerminalColours, b: TerminalColours | null): boolean {
  if (b === null) return false
  const eq = (x: Rgb, y: Rgb) => x.r === y.r && x.g === y.g && x.b === y.b
  return eq(a.ground, b.ground) && eq(a.text, b.text)
}
