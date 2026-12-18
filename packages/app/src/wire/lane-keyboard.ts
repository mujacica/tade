import type { LaneId } from '@tade/core'
import { LaneClosedError, LaneNotFoundError } from '@tade/drivers-core'

// Which lane has the window's keyboard, told to the lanes.
//
// The window is a terminal of terminals, and a terminal tells a program when it
// gains and loses focus. So the lane that has the keyboard (`laneWithKeyboard`)
// is told it has it, and the one that had it is told it has not — through the
// driver (`WorkspaceDriver.keyboard`), which sends the report only to a program
// that asked for one (DECSET 1004). A lane Tade draws itself (`LaneTerminal`)
// asks, and lights the rule over its input box amber while it has the keyboard,
// as the orchestrator's line does.
//
// Told when it changes and never on a beat: a frame is drawn four times a
// second and a report is a write. Nothing is awaited. A lane that went away
// between two frames has nobody left to tell, so that is not news; anything
// else that failed is said (`trouble`).

export interface KeyboardDoor {
  keyboard(lane: LaneId, has: boolean): Promise<void>
}

export class LaneKeyboard {
  private readonly door: KeyboardDoor
  private readonly trouble: (err: unknown) => void
  /** The lane last told it has the keyboard; null where the window has it. */
  private told: string | null = null

  constructor(door: KeyboardDoor, trouble: (err: unknown) => void) {
    this.door = door
    this.trouble = trouble
  }

  /** The lane with the keyboard now, as a frame found it: the lanes are told only of a change. */
  now(lane: string | null): void {
    if (lane === this.told) return
    const was = this.told
    this.told = lane
    if (was !== null) this.tell(was, false)
    if (lane !== null) this.tell(lane, true)
  }

  private tell(lane: string, has: boolean): void {
    void this.door.keyboard(lane as LaneId, has).catch((err: unknown) => {
      if (err instanceof LaneNotFoundError || err instanceof LaneClosedError) return
      this.trouble(err)
    })
  }
}
