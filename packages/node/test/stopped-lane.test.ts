import type { LaneExitListener, WorkspaceDriver } from '@tade/drivers-core'
import { describe, expect, it } from 'vitest'
import { BoxLane } from '../src/lanes.ts'

// A box's lane whose box is stopped: stopping its agent ends the lane's
// program, cleanly, and that exit can reach the lane before the box's stop
// does (`NodeAgent.stop`). Whoever watched is told it was stopped either way.
// The driver here is the lane's own terminal reduced to what the lane asks of
// it, so the exit is fired by the test where the race put it under load.

function driverWithExit(): { driver: WorkspaceDriver; exit: LaneExitListener } {
  let heard: LaneExitListener = () => {}
  const driver = {
    onExit: (_lane: string, listener: LaneExitListener) => {
      heard = listener
      return () => {}
    },
    onOutput: () => () => {},
  } as unknown as WorkspaceDriver
  return { driver, exit: (one) => heard(one) }
}

describe('a box’s lane, its box stopped', () => {
  it('says it was stopped when its program’s exit comes before the stop reaches it', async () => {
    const { driver, exit } = driverWithExit()
    const lane = new BoxLane('tade/e2e/agent', 'e2e-1', driver, { alive: true, trouble: () => {} })
    let ended: string | null = null
    await lane.open(
      'watch',
      () => {},
      (why) => (ended = why),
    )

    lane.stopping('its box e2e-1 was stopped')
    exit({ code: 0, signal: null })
    lane.close('its box e2e-1 was stopped')

    expect(ended).toBe('its box e2e-1 was stopped')
    expect(lane.alive).toBe(false)
  })

  it('says how its program ended when nothing stopped it', async () => {
    const { driver, exit } = driverWithExit()
    const lane = new BoxLane('tade/e2e/agent', 'e2e-1', driver, { alive: true, trouble: () => {} })
    let ended: string | null = null
    await lane.open(
      'watch',
      () => {},
      (why) => (ended = why),
    )

    exit({ code: 0, signal: null })

    expect(ended).toBe('its program exited with 0')
  })
})
