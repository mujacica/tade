import type { Terminal } from '@earendil-works/pi-tui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLOURS_MS, Colours, coloursFrom, type TerminalColours } from '../../src/wire/colours.ts'
import { type Screen, screenFor } from '../../src/wire/paint.ts'

// The terminal's colours are asked through the window's own screen — pi-tui's,
// timed and paced as the window has it — over a terminal that only records
// what is written and hands back what a real one would answer, so the replies
// take the same path a real terminal's do: through pi-tui's input handling,
// ahead of every listener the window adds.

class AnsweringTerminal implements Terminal {
  columns = 80
  rows = 24
  kittyProtocolActive = false
  written = ''
  private onInput: ((data: string) => void) | null = null

  start(onInput: (data: string) => void): void {
    this.onInput = onInput
  }
  /** One sequence from the terminal, as the stdin buffer splits them. */
  answer(...sequences: string[]): void {
    for (const sequence of sequences) this.onInput?.(sequence)
  }
  write(data: string): void {
    this.written += data
  }
  stop(): void {}
  async drainInput(): Promise<void> {}
  moveBy(): void {}
  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(): void {}
  setProgress(): void {}
  setProgramStatus(): void {}
}

const ESC = '\x1b'
const BEL = '\x07'
// Ghostty's defaults with an empty config, the way it says them: four hex
// digits a channel, OSC 10 closed by ST and OSC 11 by BEL.
const TEXT = `${ESC}]10;rgb:ffff/ffff/ffff${ESC}\\`
const GROUND = `${ESC}]11;rgb:2828/2c2c/3434${BEL}`
const DA = `${ESC}[?62;22c`
const GHOSTTY: TerminalColours = {
  ground: { r: 0x28, g: 0x2c, b: 0x34 },
  text: { r: 255, g: 255, b: 255 },
}

describe("asking the terminal's colours", () => {
  let terminal: AnsweringTerminal
  let screen: Screen
  /** What reached the window's own input listener — never a reply. */
  let typed: string[]

  beforeEach(() => {
    vi.useFakeTimers()
    terminal = new AnsweringTerminal()
    screen = screenFor(terminal)
    typed = []
    screen.addInputListener((data) => {
      typed.push(data)
      return { consume: true }
    })
    screen.start()
  })

  afterEach(() => {
    screen.stop()
    vi.useRealTimers()
  })

  /** Ask, and keep every answer `told` hears. */
  function ask(): { colours: Colours; told: TerminalColours[] } {
    const colours = new Colours()
    const told: TerminalColours[] = []
    terminal.written = ''
    colours.ask(screen, (heard) => told.push(heard))
    return { colours, told }
  }

  it('asks for the text and the ground, with a DA request behind them to say the replies are over', () => {
    ask()
    const text = terminal.written.indexOf(`${ESC}]10;?${BEL}`)
    const ground = terminal.written.indexOf(`${ESC}]11;?${BEL}`)
    const da = terminal.written.lastIndexOf(`${ESC}[c`)
    expect(text).toBeGreaterThanOrEqual(0)
    expect(ground).toBeGreaterThan(text)
    expect(da).toBeGreaterThan(ground)
  })

  it('holds the answer as a fact, told once, and none of it is read as keys', async () => {
    const { colours, told } = ask()
    expect(colours.now()).toBeNull()

    terminal.answer(TEXT, GROUND, DA)
    await vi.advanceTimersByTimeAsync(0)

    expect(colours.now()).toEqual(GHOSTTY)
    expect(told).toEqual([GHOSTTY])
    expect(typed).toEqual([])
    // Whatever comes after the answer is input again.
    terminal.answer('x')
    expect(typed).toEqual(['x'])
  })

  it('says nothing where the terminal answers only DA, and at once rather than at the deadline', async () => {
    const { colours, told } = ask()
    terminal.answer(DA)
    await vi.advanceTimersByTimeAsync(0)
    expect(colours.now()).toBeNull()
    expect(told).toEqual([])
    expect(typed).toEqual([])
  })

  it('takes no answer within the deadline as none, and an answer after it as the answer', async () => {
    const { colours, told } = ask()
    await vi.advanceTimersByTimeAsync(COLOURS_MS)
    expect(colours.now()).toBeNull()
    expect(told).toEqual([])

    // Over ssh the answer can be slow; it is still the terminal's, and still
    // never reaches anything as keys.
    terminal.answer(TEXT, GROUND, DA)
    await vi.advanceTimersByTimeAsync(0)
    expect(colours.now()).toEqual(GHOSTTY)
    expect(told).toEqual([GHOSTTY])
    expect(typed).toEqual([])
  })

  it('tells an answer that was whole at the deadline once, though pi-tui hands it over twice', async () => {
    const { colours, told } = ask()
    terminal.answer(TEXT, GROUND)
    await vi.advanceTimersByTimeAsync(COLOURS_MS)
    expect(colours.now()).toEqual(GHOSTTY)
    terminal.answer(DA)
    await vi.advanceTimersByTimeAsync(0)
    expect(told).toEqual([GHOSTTY])
  })
})

describe('what a reply comes to', () => {
  it('is nothing with a ground and no text, or text and no ground: neither steps to the other', () => {
    const rgb = { r: 1, g: 2, b: 3 }
    expect(coloursFrom({ background: rgb })).toBeNull()
    expect(coloursFrom({ foreground: rgb })).toBeNull()
    expect(coloursFrom({})).toBeNull()
    expect(coloursFrom({ background: rgb, foreground: rgb })).toEqual({ ground: rgb, text: rgb })
  })
})
