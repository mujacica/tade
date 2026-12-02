import { describe, expect, it } from 'vitest'
import type { Skin } from '../../src/skin.ts'
import type { Wiring } from '../../src/wire/context.ts'
import type { Fitting } from '../../src/wire/fitting.ts'
import { Held } from '../../src/wire/held.ts'

// A look reads a lane's lines and cuts a screen out of them. The wheel can move
// while that read is under way, and what the look answers is drawn over
// whatever the notch drew meanwhile — so it has to be cut where the wheel is
// when the read comes back, not where it was when the look began.

const ROWS = 10

/** A lane `depth` lines deep, `line 1` … `line <depth>`, whose reads wait for `letGo`. */
function laneOf(depth: number) {
  let letGo = () => {}
  const answered = new Promise<void>((resolve) => (letGo = resolve))
  const wire = {
    state: { paneScroll: 0, terminalScroll: 0 },
    put(state: Wiring['state']) {
      wire.state = state as typeof wire.state
    },
    live: {
      async capture(_lane: string, lines: number) {
        await answered
        const first = Math.max(1, depth - lines + 1)
        return Array.from({ length: depth - first + 1 }, (_, i) => `line ${first + i}`).join('\n')
      },
    },
  }
  const fitting = { rows: () => ROWS, laneRows: () => ROWS } as unknown as Fitting
  const held = new Held(wire as unknown as Wiring, fitting, { colour: false } as Skin)
  return { wire, held, letGo }
}

/** The screen `back` lines above the newest of a lane `depth` deep. */
function screenAt(depth: number, back: number): string {
  const last = depth - back
  return Array.from({ length: ROWS }, (_, i) => `line ${last - ROWS + 1 + i}`).join('\n')
}

describe('a look the wheel moved under', () => {
  it('is cut where the wheel is when it comes back, not where it was when it began', async () => {
    const lane = laneOf(400)
    lane.wire.state.terminalScroll = 3
    const look = lane.held.read('terminal', 't1', ROWS, {
      lines: 400,
      cursor: { back: 0, column: 0 },
    })
    // A notch lands while the read is under way.
    lane.wire.state = { ...lane.wire.state, terminalScroll: 5 }
    lane.letGo()
    expect(await look).toBe(screenAt(400, 5))
  })

  it('is cut where it was asked for when the read does not reach where the wheel went', async () => {
    const lane = laneOf(2000)
    lane.wire.state.terminalScroll = 3
    const look = lane.held.read('terminal', 't1', ROWS, {
      lines: 2000,
      cursor: { back: 0, column: 0 },
    })
    // Further than the read went: the next look reads that far.
    lane.wire.state = { ...lane.wire.state, terminalScroll: 1500 }
    lane.letGo()
    expect(await look).toBe(screenAt(2000, 3))
  })
})

// An agent's height is set by the screen a person last used, which may be a
// taller terminal on another machine. Its program rewrites all of its own rows,
// so how far up they go is the agent's height, never the one asked for here.
describe('a lane taller than this window made it', () => {
  const TALL = 30

  /** A lane `TALL` rows tall, in a window that asked for `ROWS`, whose program repaints in place. */
  function repainting() {
    const depth = 400
    let painted = 0
    let reads = 0
    const wire = {
      state: { paneScroll: 0, terminalScroll: 0 },
      put(state: Wiring['state']) {
        wire.state = state as typeof wire.state
      },
      live: {
        async capture(_lane: string, lines: number) {
          reads++
          const first = Math.max(1, depth - lines + 1)
          return Array.from({ length: depth - first + 1 }, (_, i) => {
            const at = first + i
            return at > depth - TALL ? `live ${at} painted ${painted}` : `line ${at}`
          }).join('\n')
        },
      },
    }
    const fitting = { rows: () => ROWS, laneRows: () => ROWS } as unknown as Fitting
    const held = new Held(wire as unknown as Wiring, fitting, { colour: false } as Skin)
    const look = () =>
      held.read('pane', 'app/a/agent', ROWS, {
        lines: depth,
        cursor: { back: 0, column: 0 },
        rows: TALL,
      })
    return { wire, held, look, paint: () => painted++, reads: () => reads }
  }

  it('is read again where its program can still rewrite, scrolled back past what was asked for', async () => {
    const lane = repainting()
    lane.wire.state.paneScroll = 15
    expect(await lane.look()).toContain('painted 0')
    lane.paint()
    const again = await lane.look()
    expect(again).toContain('painted 1')
    expect(again).not.toContain('painted 0')
  })

  it('is cut out of the lines held above its own height, which nothing can rewrite', async () => {
    const lane = repainting()
    lane.wire.state.paneScroll = TALL
    await lane.look()
    const reads = lane.reads()
    lane.paint()
    expect(await lane.look()).toContain(`line ${400 - TALL}`)
    expect(lane.reads()).toBe(reads)
  })

  it('asks for a look after a notch over rows its program can still rewrite', async () => {
    const lane = repainting()
    lane.wire.state.paneScroll = 12
    await lane.look()
    lane.wire.state.paneScroll = 15
    const shown = {
      lane: 'app/a/agent',
      view: { lines: 400, cursor: { back: 0, column: 0 }, rows: TALL },
    }
    expect(lane.held.cut('pane', shown)?.whole).toBe(false)
  })
})
