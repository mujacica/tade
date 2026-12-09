import type { NodeTerminal } from '@tade/protocol/client'
import type { SandboxTerminal } from '@tade/sandboxes-core'

// An agent's lane in a box: its harness on a terminal of the box's own, kept by
// the node for as long as the box is, and carried to whoever opens it over
// `tade/1` — to watch, or to take the keyboard. The node is what draws nothing:
// it keeps the bytes, and the screen is drawn at the far end.
//
// **What it showed is kept**, the last `KEPT_BYTES` of it, so a terminal opened
// on a lane that has been working for an hour shows its screen rather than a
// blank one until it next prints. A terminal is a byte stream, so a cut that
// starts mid-sequence may draw one line oddly; the harness's next redraw puts
// it right.

/** How much of what a lane showed is kept for whoever opens it next. */
export const KEPT_BYTES = 256 * 1024

interface Watcher {
  bytes: (data: Uint8Array) => void
  ended: (why: string) => void
}

export class BoxLane {
  readonly name: string
  readonly box: string
  private readonly terminal: SandboxTerminal
  private kept: Uint8Array[] = []
  private keptBytes = 0
  private readonly watchers = new Set<Watcher>()
  private exit: string | null = null

  constructor(name: string, box: string, terminal: SandboxTerminal) {
    this.name = name
    this.box = box
    this.terminal = terminal
    terminal.onData((chunk) => this.shown(new TextEncoder().encode(chunk)))
    terminal.onExit((code) => {
      this.exit = code === null ? 'its program was stopped' : `its program exited with ${code}`
      for (const one of [...this.watchers]) one.ended(this.exit)
      this.watchers.clear()
    })
  }

  get alive(): boolean {
    return this.exit === null
  }

  private shown(data: Uint8Array): void {
    this.kept.push(data)
    this.keptBytes += data.length
    while (this.keptBytes > KEPT_BYTES && this.kept.length > 1) {
      this.keptBytes -= (this.kept.shift() as Uint8Array).length
    }
    for (const one of this.watchers) one.bytes(data)
  }

  /**
   * Its terminal, for somebody at the far end: what it has shown so far first,
   * then what it shows. Keys reach it only for `take`. A lane that has ended
   * shows what it last showed and says so.
   */
  open(mode: 'watch' | 'take', bytes: Watcher['bytes'], ended: Watcher['ended']): NodeTerminal {
    for (const chunk of this.kept) bytes(chunk)
    const watcher: Watcher = { bytes, ended }
    if (this.exit !== null) {
      const why = this.exit
      queueMicrotask(() => ended(why))
    } else this.watchers.add(watcher)
    return {
      write: (data) => {
        if (mode === 'take' && this.exit === null) this.terminal.write(data)
      },
      resize: (cols, rows) => {
        if (mode === 'take' && this.exit === null) this.terminal.resize(cols, rows)
      },
      close: () => {
        this.watchers.delete(watcher)
      },
    }
  }

  /** Its program hung up and everyone watching told: the box is going. */
  close(why: string): void {
    for (const one of [...this.watchers]) one.ended(why)
    this.watchers.clear()
    this.terminal.close()
  }
}
