import type { LaneId } from '@tade/core'
import { LaneClosedError, type WorkspaceDriver } from '@tade/drivers-core'
import type { NodeTerminal } from '@tade/protocol/client'

// An agent's lane in a box: a terminal of the node's own (`@tade/drivers-pty`)
// viewing its agent, carried to whoever opens it over `tade/1` — to watch, or
// to take the keyboard. The node draws nothing: it hands over the bytes, and
// the screen is drawn at the far end.
//
// **The lane is the node's; the agent is its agent host's.** A node that stops
// — restarted, upgraded, crashed — ends its lanes and leaves the agents
// working, and the node started again opens a lane onto each again
// (`NodeAgent`'s `viewAgain`), which its host answers with where it is.
//
// **What it showed is the driver's to replay**: the last 256 KiB a lane
// printed, so a terminal opened on a lane that has been working for an hour
// shows its screen rather than a blank one until it next prints.

interface Watcher {
  bytes: (data: Uint8Array) => void
  ended: (why: string) => void
}

export class BoxLane {
  readonly name: string
  readonly box: string
  private readonly driver: WorkspaceDriver
  private readonly id: LaneId
  /** Where what went wrong between the far end and the lane is said. */
  private readonly trouble: (message: string) => void
  private readonly watchers = new Set<Watcher>()
  private exit: string | null = null
  /** Why its box is being stopped, once it is: what its program's end is then said as (`stopping`). */
  private stopped: string | null = null

  constructor(
    name: string,
    box: string,
    driver: WorkspaceDriver,
    opts: { alive: boolean; trouble: (message: string) => void },
  ) {
    this.name = name
    this.box = box
    this.driver = driver
    this.id = name as LaneId
    this.trouble = opts.trouble
    if (!opts.alive) this.exit = 'its program had ended'
    else
      driver.onExit(this.id, ({ code, signal }) =>
        this.ended(
          this.stopped ??
            (code === null
              ? signal === null
                ? 'its program was stopped'
                : `its program was killed by signal ${signal}`
              : `its program exited with ${code}`),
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
    const watcher: Watcher = { bytes, ended }
    let stop = () => {}
    try {
      stop = this.driver.onOutput(this.id, bytes, { replay: true })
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

  /**
   * Its box is about to be stopped. Stopping its agent ends its program —
   * cleanly, with 0 — before the box's stop reaches `close`, so the exit that
   * stop causes is said as the stop, never as how the program ended.
   */
  stopping(why: string): void {
    this.stopped ??= why
  }

  /** Its box is going: everyone watching told. The lane itself goes with the box's driver. */
  close(why: string): void {
    this.ended(why)
  }
}
