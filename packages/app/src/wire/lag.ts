import { AWAY_AFTER_MS } from '@tade/core'
import { FRAME_MS } from '../pace.ts'
import { timing } from '../timing.ts'
import type { AppOptions } from './context.ts'

// The window's event loop held up, said: the cheap guard against the next
// freeze nobody measured.
//
// `SLOW_LOOK_MS` times a look, and only a look. The freezes a profile of the
// running window found were somewhere else — whole-journal folds redone on the
// main thread, 150–600 ms inside a frame and 2–3 s on a ten-second timer — and
// none of them was a slow look, so nothing said a word while keys waited. What
// every one of them did do was make the beat late. So the beat the window
// already has (`FRAME_MS`) is timed against itself: how much later it came
// than it was due is how long the loop was held, whatever held it, at the cost
// of one clock read a beat.
//
// **A rate with a ceiling.** A loaded machine is late all the time, and one
// report per late beat would be a flood; so it is said at most once a
// `LAG_EVERY_MS`, carrying how many more there were since the last.
//
// **A machine asleep is not a stall.** A gap past `AWAY_AFTER_MS` is the
// laptop's lid (`core/src/sleep.ts`), and is not said.

/** How late a beat must be to be worth saying: long enough to feel under a key. */
export const LAG_MS = 500

/** At most one stall said this often; the rest are counted onto the next. */
export const LAG_EVERY_MS = 60_000

/** A stall, as it is said: when the loop stopped, how long, and how many went unsaid before it. */
export interface Stall {
  startedAt: number
  late: number
  unsaid: number
}

export class Lag {
  private readonly say: (stall: Stall) => void
  private readonly every: number
  private last: number | null = null
  private saidAt = Number.NEGATIVE_INFINITY
  private unsaid = 0

  constructor(say: (stall: Stall) => void, every = FRAME_MS) {
    this.say = say
    this.every = every
  }

  /** The beat came, at `now`. */
  beat(now: number): void {
    const was = this.last
    this.last = now
    if (was === null) return
    const gap = now - was
    // A clock that went backwards, or a machine that slept: neither is a stall.
    if (gap < 0 || gap >= AWAY_AFTER_MS) return
    const late = gap - this.every
    if (late <= 0) return
    timing().sample('lag', late)
    if (late < LAG_MS) return
    if (now - this.saidAt < LAG_EVERY_MS) {
      this.unsaid++
      return
    }
    this.saidAt = now
    this.say({ startedAt: was + this.every, late, unsaid: this.unsaid })
    this.unsaid = 0
  }
}

/** What a stall is reported as (`add-reporter`): a span as long as the loop was held. */
export function stalled(opts: Pick<AppOptions, 'report'>, stall: Stall): void {
  opts.report
    ?.doing({
      name: 'the window held up',
      op: 'tade.stall',
      startedAt: stall.startedAt,
      attributes: { 'tade.unsaid': stall.unsaid },
    })
    .end(stall.startedAt + stall.late)
}
