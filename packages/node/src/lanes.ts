import type { LaneId } from '@tade/core'
import { LaneClosedError, type WorkspaceDriver } from '@tade/drivers-core'
import type { NodeTerminal } from '@tade/protocol/client'

// An agent's lane in a box: its harness in a window of the tmux inside the box
// (`@tade/drivers-sandbox`), carried to whoever opens it over `tade/1` — to
// watch, or to take the keyboard. The node draws nothing: it hands over the
// bytes, and the screen is drawn at the far end.
//
// **The lane is the box's, not the node's.** tmux in the box holds it, so a
// node that stops — restarted, upgraded, crashed — leaves it working, and the
// node started again finds it (`NodeAgent.open`, the driver's `adopt`).
//
// **What it showed is the driver's to replay**: the last 256 KiB a lane
// printed while this node watched it, so a terminal opened on a lane that has
// been working for an hour shows its screen rather than a blank one until it
// next prints. A lane found again after a restart has printed nothing this
// node saw, so it is opened on a picture of its screen instead (`styled`
// capture), which the harness's next redraw replaces.

interface Watcher {
  bytes: (data: Uint8Array) => void
  ended: (why: string) => void
}

/** The lines of a screen a lane found again is opened on: the whole screen, not more. */
const SCREEN_LINES = 200

export class BoxLane {
  readonly name: string
  readonly box: string
  private readonly driver: WorkspaceDriver
  private readonly id: LaneId
  /** Found again after the node restarted, rather than started by this node. */
  private readonly found: boolean
  /** Where what went wrong between the far end and the lane is said. */
  private readonly trouble: (message: string) => void
  private readonly watchers = new Set<Watcher>()
  private exit: string | null = null

  constructor(
    name: string,
    box: string,
    driver: WorkspaceDriver,
    opts: { alive: boolean; found: boolean; trouble: (message: string) => void },
  ) {
    this.name = name
    this.box = box
    this.driver = driver
    this.id = name as LaneId
    this.found = opts.found
    this.trouble = opts.trouble
    if (!opts.alive) this.exit = 'its program had ended'
    else
      driver.onExit(this.id, ({ code, signal }) =>
        this.ended(
          code === null
            ? signal === null
              ? 'its program was stopped'
              : `its program was killed by signal ${signal}`
            : `its program exited with ${code}`,
        ),
      )
  }

  get alive(): boolean {
    return this.exit === null
  }

  /** Whether somebody at the far end has its terminal open now: a box with one is never paused for idleness. */
  get watched(): boolean {
    return this.watchers.size > 0
  }

  private ended(why: string): void {
    if (this.exit !== null) return
    this.exit = why
    for (const one of [...this.watchers]) one.ended(why)
    this.watchers.clear()
  }

  /**
   * Its terminal, for somebody at the far end: what it has shown so far first,
   * then what it shows. Keys reach it only for `take`. A lane that has ended
   * shows what it last showed and says so.
   */
  async open(
    mode: 'watch' | 'take',
    bytes: Watcher['bytes'],
    ended: Watcher['ended'],
  ): Promise<NodeTerminal> {
    if (this.found) {
      // The screen as it is, drawn from the top: what a terminal opened on it would show.
      const screen = await this.driver
        .capture(this.id, { lines: SCREEN_LINES, styled: true })
        .catch((cause: Error) => {
          this.trouble(
            `${this.name}: its screen could not be read, so it opens blank: ${cause.message}`,
          )
          return null
        })
      if (screen) bytes(new TextEncoder().encode(`\x1b[H\x1b[2J${screen.replace(/\n/g, '\r\n')}`))
    }
    const watcher: Watcher = { bytes, ended }
    let stop = () => {}
    try {
      stop = this.driver.onOutput(this.id, bytes, { replay: !this.found })
    } catch (cause) {
      // Closed already: it has ended, and is said so below.
      if (!(cause instanceof LaneClosedError)) throw cause
      this.ended('its lane was closed')
    }
    if (this.exit !== null) {
      const why = this.exit
      stop()
      queueMicrotask(() => ended(why))
    } else this.watchers.add(watcher)
    const live = () => mode === 'take' && this.exit === null
    const failed = (what: string) => (cause: Error) =>
      this.trouble(`${this.name}: ${what}: ${cause.message}`)
    return {
      write: (data) => {
        if (live()) this.driver.write(this.id, data).catch(failed('keys did not reach it'))
      },
      resize: (cols, rows) => {
        if (live())
          this.driver
            .resize(this.id, cols, rows, { used: true })
            .catch(failed('it could not be made the size of the screen it is on'))
      },
      close: () => {
        this.watchers.delete(watcher)
        stop()
      },
    }
  }

  /** What a program in it is told: the words typed into its terminal (`Supervision.placedOn`). */
  write(text: string | Uint8Array): Promise<void> {
    return this.driver.write(
      this.id,
      typeof text === 'string' ? new TextEncoder().encode(text) : text,
    )
  }

  /** Its box is going: everyone watching told. The lane itself goes with the box's driver. */
  close(why: string): void {
    this.ended(why)
  }
}
