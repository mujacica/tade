import { emitKeypressEvents } from 'node:readline'
import {
  animating,
  CLEARED,
  frame,
  type Paint,
  Painter,
  paintFor,
  type Screen,
  TICK_MS,
  toggled,
} from './draw.ts'

// The terminal a lane with no agent terminal of its own draws in: an ACP agent's, or a Pi
// Durable one's. One place for what both did twice — painting a frame, redrawing while something
// moves, and the line you type on — so the two lanes look and behave alike.
//
// **Only what changed is written** (`Painter`): a frame that changed nothing writes nothing, and
// a spinner turning rewrites its row and no other, inside one synchronized update. The redraw
// timer runs only while something moves, at the window's own four frames a second.

export interface Keys {
  /** Enter, with what was typed. */
  send(text: string): void
  /** Escape: stop the turn. */
  stop(): void
}

export class LaneTerminal {
  screen: Screen
  readonly paint: Paint
  private readonly out: NodeJS.WriteStream
  private readonly tty: boolean
  private readonly painter = new Painter()
  private timer: NodeJS.Timeout | null = null
  private width = 0
  private paused = false

  constructor(screen: Screen, out: NodeJS.WriteStream = process.stdout) {
    this.out = out
    this.tty = out.isTTY === true
    this.paint = paintFor(this.tty && !process.env.NO_COLOR)
    this.screen = screen
  }

  /** Change what is on screen and draw it. */
  set(next: Screen): void {
    this.screen = next
    this.redraw()
  }

  draw(): void {
    if (this.paused) return
    const width = Math.max(20, (this.out.columns || 80) - 1)
    const rows = this.tty ? this.out.rows || 24 : Number.MAX_SAFE_INTEGER
    const next = frame(this.screen, width, rows, this.paint, Date.now())
    this.screen = { ...this.screen, printed: next.printed }
    if (!this.tty) {
      // Not a terminal: what is finished, as lines, and nothing drawn again.
      for (const line of next.print) this.out.write(`${line}\n`)
      return
    }
    if (width !== this.width && this.width !== 0) {
      // Every row it drew is wrapped differently now: everything is printed again, from the top.
      this.width = width
      this.reprint()
      return
    }
    this.width = width
    const text = this.painter.paint(next)
    if (text) this.out.write(text)
  }

  redraw(): void {
    this.draw()
    if (animating(this.screen) && !this.timer) {
      this.timer = setInterval(() => {
        this.draw()
        if (!animating(this.screen) && this.timer) {
          clearInterval(this.timer)
          this.timer = null
        }
      }, TICK_MS)
    }
  }

  /** The screen and its scrollback cleared, and the conversation printed again from the top. */
  reprint(): void {
    this.screen = { ...this.screen, printed: 0 }
    this.painter.reset()
    this.out.write(CLEARED)
    this.draw()
  }

  /** Hand the terminal to something else (a sign-in), and take it back after. */
  pause(): void {
    this.paused = true
    this.out.write('\r\n')
    this.painter.reset()
  }

  resume(): void {
    this.paused = false
    this.redraw()
  }

  /** The line you type on: Enter sends, Escape stops, ctrl+c throws away, ctrl+e unfolds. */
  listen(keys: Keys): void {
    if (!process.stdin.isTTY) return
    emitKeypressEvents(process.stdin)
    process.stdin.setRawMode(true)
    let pasting = false
    process.stdin.on(
      'keypress',
      (
        chunk: string | undefined,
        key: { name?: string; ctrl?: boolean; meta?: boolean } | undefined,
      ) => {
        const name = key?.name
        const s = this.screen
        if (name === 'paste-start') pasting = true
        else if (name === 'paste-end') pasting = false
        else if ((name === 'return' || name === 'enter') && !pasting) {
          this.screen = { ...s, draft: '' }
          if (s.draft.trim()) keys.send(s.draft)
        } else if ((name === 'return' || name === 'enter') && pasting) {
          this.screen = { ...s, draft: `${s.draft}\n` }
        } else if (name === 'escape') keys.stop()
        else if (key?.ctrl && name === 'c') this.screen = { ...s, draft: '' }
        // ctrl+e in the window, where ctrl+o is Tade's own; ctrl+o too, where nothing takes it.
        else if (key?.ctrl && (name === 'e' || name === 'o')) {
          this.screen = toggled(s)
          this.reprint()
          return
        } else if (key?.ctrl && name === 'l') {
          this.reprint()
          return
        } else if (name === 'backspace') {
          this.screen = { ...s, draft: [...s.draft].slice(0, -1).join('') }
        } else if (chunk && !key?.ctrl && !key?.meta && chunk >= ' ') {
          this.screen = { ...s, draft: s.draft + chunk }
        }
        this.redraw()
      },
    )
    this.out.on('resize', () => this.redraw())
  }

  /** Leave the terminal as it was found. */
  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    if (this.tty) this.out.write('\r\n')
  }
}
