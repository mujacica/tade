import type { TadeEvent } from '@tade/core'
import { type WakeCause, wokenBy } from '@tade/extensions-core'
import type { Wiring } from './context.ts'

// What on this machine wakes a watch now, rather than at its next turn
// (`ExtensionWatch.wokenBy`): one of its extension's tools answering, one of
// its extension's watches finding something, a line in the journal.
//
// It went in for jev.verdicts. Its findings become ready to judge at a moment
// — an agent accounts for one, an agent finishes — and an hourly look that
// told eight at a time left fifty waiting for hours on 2026-12-16. A wake only
// asks the schedule to look, through the same `wake` a doorbell rings, so the
// look, its keys and everything it may do are the ordinary ones, and the clock
// stays as the net for anything a wake misses.

/**
 * How long wakes are gathered into one look. An agent accounting for three
 * findings in a row, or three agents finishing at once, is one message to the
 * orchestrator with all of them in it rather than three a second apart.
 */
export const WAKE_GATHER_MS = 2_000

/** Wakes watches by what they say wakes them, a moment after the first cause. */
export class Wakes {
  private readonly wire: Wiring
  private readonly wake: (id: string) => void
  private readonly gatherMs: number
  /** Schedules a wake is gathering for, by id: at most one look each per gather. */
  private readonly armed = new Map<string, ReturnType<typeof setTimeout>>()
  private stops: (() => void)[] | null = null

  constructor(wire: Wiring, wake: (id: string) => void, gatherMs = WAKE_GATHER_MS) {
    this.wire = wire
    this.wake = wake
    this.gatherMs = gatherMs
  }

  /**
   * Start hearing the journal and the extensions' tools, once. Asked on the
   * schedules' pass rather than at construction, by when both are there.
   * Which lines matter is read off the watches now: an extension turned on
   * loads the next time Tade starts, so the set cannot grow under it.
   */
  listen(): void {
    if (this.stops !== null) return
    this.stops = []
    const host = this.wire.opts.extensions
    if (!host) return
    const offers = host.watches()
    const types = new Set(offers.flatMap((offer) => offer.wokenBy?.events ?? []))
    if (types.size > 0) {
      this.stops.push(
        this.wire.opts.client.subscribe((event: TadeEvent) => {
          if (types.has(event.type)) this.cause({ event: event.type })
        }),
      )
    }
    if (offers.some((offer) => (offer.wokenBy?.tools ?? []).length > 0)) {
      this.stops.push(
        host.onRun((run) => {
          if (run.state === 'ok') this.cause({ tool: run.tool, extension: run.extension })
        }),
      )
    }
  }

  /** Something happened: each schedule of a watch it wakes looks, a moment from now. */
  cause(cause: WakeCause): void {
    const host = this.wire.opts.extensions
    if (!host) return
    const woken = new Set(wokenBy(host.watches(), cause))
    if (woken.size === 0) return
    for (const one of this.wire.opts.client.schedules()) {
      if (one.paused || one.does.kind !== 'watch' || !woken.has(one.does.watch)) continue
      this.gather(one.id)
    }
  }

  /** Every gather dropped and nothing heard any more: the window is closing. */
  stop(): void {
    for (const timer of this.armed.values()) clearTimeout(timer)
    this.armed.clear()
    for (const stop of this.stops ?? []) stop()
    this.stops = []
  }

  private gather(id: string): void {
    if (this.armed.has(id)) return
    const timer = setTimeout(() => {
      this.armed.delete(id)
      // Read again at the wake by `wake` itself: paused or removed since, it is
      // left alone. On a timer, so a throw here would end Tade: it is noted.
      try {
        this.wake(id)
      } catch (err) {
        this.wire.note(err)
      }
    }, this.gatherMs)
    timer.unref?.()
    this.armed.set(id, timer)
  }
}
