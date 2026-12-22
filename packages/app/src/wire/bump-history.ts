import { inTime } from '@tade/web'
import { BUMP_GROUP, BUMP_HISTORY_EVENTS, type BumpHistory, bumpHistory } from '../bump-history.ts'
import { onSection } from '../panels/settings/page.ts'
import type { Wiring } from './context.ts'

const AGAIN_MS = 30_000
const DEADLINE_MS = 2_000

type Answer = BumpHistory | 'unavailable'
interface Held {
  view: Answer | null
  readAt: number
  reading: Promise<Answer> | null
}

const cache = new WeakMap<Wiring, Held>()

function held(wire: Wiring): Held {
  const found = cache.get(wire)
  if (found) return found
  const made = { view: null, readAt: Number.NEGATIVE_INFINITY, reading: null }
  cache.set(wire, made)
  return made
}

/** The two surfaces share one filtered journal read, never the live tail of all events. */
export function readBumps(wire: Wiring): Promise<Answer> {
  const one = held(wire)
  if (one.reading) return one.reading
  if (one.view !== null && wire.now() - one.readAt < AGAIN_MS) return Promise.resolve(one.view)
  one.readAt = wire.now()
  // Leave the frame before starting a read. Nothing on the regular beat reads
  // it until Settings asks, and an idle open page keeps its counts current.
  one.reading = Promise.resolve().then(async () => {
    try {
      const lines = await inTime(
        wire.opts.client.events({ types: BUMP_HISTORY_EVENTS }),
        DEADLINE_MS,
        null,
      )
      if (lines === null) throw new Error('Bump history did not answer in time.')
      const view = bumpHistory(lines, wire.now())
      if (JSON.stringify(view) !== JSON.stringify(one.view)) {
        one.view = view
        wire.draw()
      }
      return view
    } catch (err) {
      wire.note(err)
      if (one.view === null) {
        one.view = 'unavailable'
        wire.draw()
      }
      return one.view
    } finally {
      one.reading = null
    }
  })
  return one.reading
}

export function shownBumps(wire: Wiring): Answer | null {
  const look = () => {
    const panel = wire.state.panel
    if (panel?.kind === 'settings' && onSection(panel, BUMP_GROUP) && panel.advanced) {
      void readBumps(wire)
    }
  }
  wire.live?.keepAsking('task-bumps', look)
  look()
  return held(wire).view
}
