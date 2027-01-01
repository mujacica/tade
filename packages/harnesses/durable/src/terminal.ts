import { join } from 'node:path'
import { matchesKey } from '@earendil-works/pi-tui/dist/keys.js'
import { StdinBuffer } from '@earendil-works/pi-tui/dist/stdin-buffer.js'
import type { GateLook } from '@tade/core'
import { copyText } from '@tade/input/clipboard'
import {
  animating,
  CLEARED,
  drawn,
  frame,
  type Paint,
  Painter,
  paintFor,
  type Screen,
  TICK_MS,
  toggled,
  waiting,
} from './draw.ts'
import { LaneInput } from './input.ts'
import {
  attachRefused,
  clipboardPicture,
  clipboardWords,
  picturesPasted,
  withAttached,
} from './lane-pictures.ts'
import { withLooks } from './look-lines.ts'

// The terminal a durable agent's lane draws in, whether it holds the agent or views it on the
// agent host (`lane.ts`, `view.ts`): one place for painting a frame, redrawing while something
// moves, and the line you type on — so every view of an agent looks and behaves alike.
//
// **Only what changed is written** (`Painter`): a frame that changed nothing writes nothing, and
// a spinner turning rewrites its row and no other, inside one synchronized update. The redraw
// timer runs only while something moves, at the window's own four frames a second.
//
// **The line you type on is pi's editor** (`input.ts`), the orchestrator's own: it wraps and
// grows, shift+enter starts a new line, a paste arrives whole. The lane asks its terminal to say
// when it gains and loses focus (DECSET 1004) and to bracket pastes (2004); Tade's window says
// which lane has its keyboard the same way (`WorkspaceDriver.keyboard`), so the rule over the box
// is amber exactly while what you type goes here.

/**
 * The key that sends what is typed now: ctrl+enter where the terminal tells it from Enter — the
 * kitty protocol's `ESC [ 13 ; 5 u`, which Tade's window hands a lane, or xterm's modifyOtherKeys —
 * and ctrl+s in every terminal, where ctrl+enter is only Enter. Raw mode turns flow control off,
 * so ctrl+s arrives as itself.
 */
export function sendsNow(data: string): boolean {
  return matchesKey(data, 'ctrl+enter') || matchesKey(data, 'ctrl+s')
}

/** Focus reports, and bracketed paste, asked of the terminal; and both handed back on the way out. */
const ASK = '\x1b[?1004h\x1b[?2004h'
const UNASK = '\x1b[?2004l\x1b[?1004l'
const FOCUS_IN = '\x1b[I'
const FOCUS_OUT = '\x1b[O'

export interface Keys {
  /**
   * Enter, with what was typed: idle, it starts a turn; mid-turn it is a steer, which Pi Durable
   * places at the turn's next boundary — the end of a model request or a tool call.
   */
  send(text: string): void
  /**
   * ctrl+enter (or ctrl+s), with what was typed: read now. The turn is stopped as Escape stops it
   * and the words start the next one (`Inbox.now`); idle, it is the same as Enter.
   */
  now(text: string): void
  /**
   * ctrl+enter (or ctrl+s) with nothing typed, while words already sent are not read yet: those
   * are read now, as if they had been sent with ctrl+enter (`Inbox.hurry`).
   */
  hurry(): void
  /** Escape with nothing typed: stop the turn. */
  stop(): void
  /**
   * Where pictures attached at this box are kept for the agent to open (`lane-pictures.ts`): its
   * run's own `attachments` folder. Absent, a dropped path is words, as it always was.
   */
  pictures?: string
}

export class LaneTerminal {
  screen: Screen
  readonly paint: Paint
  private readonly out: NodeJS.WriteStream
  private readonly tty: boolean
  private readonly painter = new Painter()
  private timer: NodeJS.Timeout | null = null
  private width = 0
  private rows = 0
  private paused = false
  /** The looks a gate took at this agent's work, and the folder they are in (`look-lines.ts`). */
  private looks: readonly GateLook[] = []
  private looksIn = ''
  /** What is typed: pi's editor, once `listen` has been called. */
  private input: LaneInput | null = null
  /** What this agent was sent, told before there was a line to put it on. */
  private said: string[] = []
  /** Where keys come from: the process's own stdin, or a test's stand-in for one. */
  private stdin: NodeJS.ReadStream = process.stdin

  constructor(screen: Screen, out: NodeJS.WriteStream = process.stdout) {
    this.out = out
    this.tty = out.isTTY === true
    this.paint = paintFor(this.tty && !process.env.NO_COLOR)
    this.screen = screen
    // Made now, while the terminal is there. Node makes `process.stderr` the first time anything
    // touches it, and making it on a terminal that has hung up blocks for ever: closing the
    // socket to Tade on the way out touched it, so a lane whose window closed never ended.
    void process.stderr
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
    // Laid out at the width the box gives it, past the `❯ ` before each row.
    if (this.input) this.screen = { ...this.screen, typed: this.input.typed(width - 2) }
    const placed = withLooks(this.screen, this.looks, this.looksIn)
    this.screen = placed.screen
    if (placed.again && this.tty) {
      this.reprint()
      return
    }
    const next = frame(this.screen, width, rows, this.paint, Date.now())
    this.screen = { ...this.screen, printed: next.printed, part: next.part }
    if (!this.tty) {
      // Not a terminal: what is finished, as lines, and nothing drawn again.
      for (const line of next.print) this.out.write(`${line}\n`)
      return
    }
    if ((width !== this.width || rows !== this.rows) && this.width !== 0) {
      // A resize moves what is on the terminal under the lane: wider or narrower, every row it
      // drew is wrapped again; shorter, the terminal drops the rows under the cursor — the box's
      // lower rule and the status line — and taller, it pulls rows back down from the scrollback.
      // Either way the rows the Painter counts from are not where it left them, and patching them
      // drew the status line onto the line you type on and left an old live area behind. So any
      // change of size prints everything again from the model, cleared, in one update.
      this.width = width
      this.rows = rows
      this.reprint()
      return
    }
    this.width = width
    this.rows = rows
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
    this.screen = { ...this.screen, printed: 0, part: 0 }
    this.painter.reset()
    // Cleared inside the same synchronized update the frame is drawn in, so a terminal that
    // knows DEC 2026 never shows the empty screen between.
    this.out.write(`\x1b[?2026h${CLEARED}`)
    this.draw()
    this.out.write('\x1b[?2026l')
  }

  /** Hand the terminal to something else (a sign-in), and take it back after. */
  pause(): void {
    this.paused = true
    // What it hands the terminal to did not ask for focus reports or bracketed pastes.
    this.out.write(`${this.input ? UNASK : ''}\r\n`)
    this.painter.reset()
  }

  resume(): void {
    this.paused = false
    if (this.input) this.out.write(ASK)
    this.redraw()
  }

  /**
   * The line you type on: pi's editor, with the keys that are the lane's taken first — Escape
   * clears what is typed (what is selected first) and, with the box empty, stops the turn; ctrl+c
   * throws away what was typed, ctrl+e (or ctrl+o) unfolds, ctrl+l prints
   * everything again. Enter sends; ctrl+enter or ctrl+s sends now (`sendsNow`), and with the box
   * empty hurries what was sent and is not read yet (`Keys.hurry`); ↑ and ↓ walk what
   * was said and ctrl+r searches it (`input.ts`); everything else is the editor's.
   */
  listen(keys: Keys, stdin: NodeJS.ReadStream = process.stdin): void {
    if (!stdin.isTTY) return
    this.stdin = stdin
    // What is sent carries the pictures attached at the box, each named under the words.
    const words = (text: string) =>
      keys.pictures ? withAttached(text, input.attached, keys.pictures) : text
    const input = new LaneInput(
      () => (this.tty ? this.out.rows || 24 : 24),
      (text) => keys.send(words(text)),
      // What is selected and copied goes where the window's own selection goes: the system's
      // clipboard tool, or OSC 52 to whichever terminal draws this lane.
      (text) => void copyText(text, (data) => this.out.write(data)),
    )
    this.input = input
    input.remember(this.said)
    this.said = []
    stdin.setRawMode(true)
    this.out.write(ASK)
    const buffer = new StdinBuffer()
    buffer.on('paste', (text) => {
      // A picture dropped on the lane arrives as its path: attached, not typed as words.
      const pictures = keys.pictures ? picturesPasted(text) : null
      if (pictures) this.attach(input, pictures)
      else input.paste(text)
      this.redraw()
    })
    buffer.on('data', (data) => {
      if (data === FOCUS_IN || data === FOCUS_OUT) {
        this.screen = { ...this.screen, focused: data === FOCUS_IN }
      } else if (input.searching && (matchesKey(data, 'escape') || matchesKey(data, 'ctrl+c')))
        // A search back through what was said ends on escape, putting back what was typed, as
        // on the orchestrator's line: the turn is not what escape is about while one is open.
        input.key(data)
      // Escape is what people press to get rid of what they typed: it clears the box, and only
      // an empty box hands it on to stop the turn, so a half-written steer is never sent by it.
      else if (matchesKey(data, 'escape')) {
        if (!input.escape()) keys.stop()
      } else if (sendsNow(data)) {
        const pictures = input.attached
        const text = input.take()
        if (text) {
          keys.now(keys.pictures ? withAttached(text, pictures, keys.pictures) : text)
          input.unattach()
        } else if (waiting(this.screen)) keys.hurry()
      } else if (matchesKey(data, 'ctrl+c')) input.clear()
      // ctrl+v: a picture on the clipboard is attached, as pi's own prompt took one; else its text.
      else if (keys.pictures && matchesKey(data, 'ctrl+v')) {
        void this.fromClipboard(input, keys.pictures)
        return
      }
      // ctrl+e in the window, where ctrl+o is Tade's own; ctrl+o too, where nothing takes it.
      else if (matchesKey(data, 'ctrl+e') || matchesKey(data, 'ctrl+o')) {
        this.screen = toggled(this.screen)
        this.reprint()
        return
      } else if (matchesKey(data, 'ctrl+l')) {
        this.reprint()
        return
      } else {
        // Typing is the lane having the keyboard, whatever was last reported.
        if (this.screen.focused === false) this.screen = { ...this.screen, focused: true }
        input.key(data)
      }
      this.redraw()
    })
    stdin.on('data', (chunk) => buffer.process(chunk))
    this.out.on('resize', () => this.redraw())
  }

  /** Pictures attached at the box, or why one was not: said on the line under it. */
  private attach(input: LaneInput, paths: readonly string[]): void {
    for (const path of paths) {
      const refused = attachRefused(path)
      if (refused) this.note(`not attached: ${refused}`)
      else input.attach(path)
    }
  }

  /** The clipboard's picture attached, or its text pasted; nothing on it is said. */
  private async fromClipboard(input: LaneInput, folder: string): Promise<void> {
    const picture = await clipboardPicture(join(folder, 'clipboard'))
    if (picture) this.attach(input, [picture])
    else {
      const text = await clipboardWords()
      if (text) input.paste(text)
      else this.note('nothing on the clipboard to paste')
    }
    this.redraw()
  }

  /** A word about the box, drawn as a problem line would be: what was refused is never silent. */
  private note(text: string): void {
    this.set(drawn(this.screen, { kind: 'note', text }, Date.now()))
  }

  /**
   * What this agent was sent, oldest first — out of its record, and as it arrives — for ↑, ↓ and
   * ctrl+r on the line you type on: each agent's own, as the orchestrator's line has its own.
   */
  remember(lines: readonly string[]): void {
    if (this.input) this.input.remember(lines)
    else this.said.push(...lines)
  }

  /** Tade's window is round the lane, or is not: the line under the box says less while it is. */
  framed(framed: boolean): void {
    // Asked again on every connection: a window opened since — a Tade started again while this
    // lane ran — read its output from now on, and never saw it ask the first time.
    if (framed && this.input && !this.paused) this.out.write(ASK)
    if (this.screen.framed === framed) return
    this.set({ ...this.screen, framed })
  }

  /** What a gate's looks at this agent's work are now: each drawn where it stands. */
  looked(looks: readonly GateLook[], folder: string): void {
    this.looks = looks
    this.looksIn = folder
    this.redraw()
  }

  /** Leave the terminal as it was found. */
  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.stdin.isTTY) this.stdin.setRawMode(false)
    if (this.input) this.out.write(UNASK)
    if (this.tty) this.out.write('\r\n')
  }
}
