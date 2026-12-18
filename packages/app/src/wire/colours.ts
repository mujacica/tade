import type { TerminalColorScheme, TerminalColors } from '@earendil-works/pi-tui'
import type { Channels, TerminalColours } from '../skin.ts'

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
//
// And again whenever the terminal says its theme changed (mode 2031: Ghostty,
// kitty, Contour and others send `CSI ? 997 ; 1|2 n` when the system goes dark
// or light and the theme follows it). The report says only dark or light, never
// which colours, so it is a reason to ask rather than an answer: the greys are
// re-derived from what the terminal then says, and a terminal that reports and
// will not answer leaves them as they were. pi-tui turns the mode on and off
// with the screen and consumes the reports ahead of every listener, the same
// as the colour replies, so neither reaches a lane as keys.

/** What the terminal said its ground and text are. Both, or it is no answer. */
export type { TerminalColours }

/**
 * How long an answer is waited for before the window says the terminal gave
 * none. Nothing waits on it — the window draws at once, in today's palette —
 * so this only decides when "no answer" is said. A terminal on this machine
 * answers in a millisecond or two; the rest is for one over ssh. An answer
 * after it is still taken (`Colours.ask`): it is the terminal's truth, late.
 */
export const COLOURS_MS = 500

/** The part of pi-tui's screen that asks, and hears the theme change. */
export interface AsksColours {
  queryTerminalColors(options: {
    timeoutMs: number
    onLateReply?: (colors: TerminalColors) => void
  }): Promise<TerminalColors>
  /** Mode 2031: written now on a started screen, and on every start after. */
  setTerminalColorSchemeNotifications(enabled: boolean): void
  onTerminalColorSchemeChange(listener: (scheme: TerminalColorScheme) => void): () => void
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
   * only a started screen is reading it — then ask again every time the
   * terminal reports its theme changed. `told` hears each answer that differs
   * from the one before, in time or late, and never hears no answer.
   *
   * Every report is asked about, a burst included: pi-tui answers its queries
   * in the order they went out, so the last answer told is the newest, and
   * what did not change is not told. A terminal that reports the scheme the
   * moment the mode goes on costs one more round trip and no redraw.
   */
  ask(screen: AsksColours, told: (colours: TerminalColours) => void = () => {}): void {
    this.once(screen, told)
    screen.onTerminalColorSchemeChange(() => this.once(screen, told))
    screen.setTerminalColorSchemeNotifications(true)
  }

  private once(screen: AsksColours, told: (colours: TerminalColours) => void): void {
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
  const eq = (x: Channels, y: Channels) => x.r === y.r && x.g === y.g && x.b === y.b
  return eq(a.ground, b.ground) && eq(a.text, b.text)
}
