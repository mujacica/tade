import type { HookSource, TadeEvent, Watched } from '@tade/core'
import { firedTimes } from '@tade/core/journal'
import {
  handedKeys,
  type LookSays,
  lookTimes,
  rungFrom,
  saysSince,
  watchedFrom,
} from '@tade/core/pure'

// What each schedule has done, folded as the journal says it rather than kept
// a line apiece.
//
// A watch looks every few minutes and writes two lines each time — that it
// came due, and what it saw — so a real journal held 15,448 `schedule_fired`
// and 15,434 `watch_checked` across 29 schedules, 24 MB of a window's heap and
// four thousand more lines a day. What reads them wants three things: how many
// times a schedule has run (a schedule that runs three times stops at three),
// when it last came due, and the newest few runs and looks to draw. So that is
// what is kept, and every finding besides: one finding never starts work
// twice, so a found key is never forgotten.

/** A schedule's run as the journal has it. */
export interface ScheduleRun {
  due: number
  ran: boolean
  missed: number
  task: string | null
  /** That its task was made parked, for the orchestrator to decide (`proposals.ts`). */
  proposed?: boolean
  /** How many times it came due on this line's day, where compaction folded them into one (`firedTimes`). */
  times?: number
}

/** What a schedule has done: how many times it ran in all, and its newest runs, oldest first. */
export interface ScheduleRuns {
  ran: number
  runs: readonly ScheduleRun[]
}

/** What a schedule that has never come due has done. */
export const NEVER_RAN: ScheduleRuns = { ran: 0, runs: [] }

/** The lines this keeps in place of the journal's. */
export const SCHEDULE_LINES: readonly string[] = [
  'schedule_fired',
  'watch_checked',
  'watch_found',
  'hook_rung',
]

/** How many runs, and looks, of each schedule are kept: all a schedule's page draws of them. */
export const KEPT = 20

export class ScheduleFold {
  private readonly fired = new Map<string, { ran: number; runs: ScheduleRun[] }>()
  /** Each watch's newest looks, and the newest that worked and said where the next one starts. */
  private readonly looked = new Map<string, { lines: TadeEvent[]; since: TadeEvent | null }>()
  private readonly found = new Map<string, TadeEvent[]>()
  /**
   * What other machines had already found with each watch while it was left
   * to them (`handedKeys`): held whole, because a look's own line scrolls out
   * of the newest and a key handed over must not scroll out with it.
   */
  private readonly handed = new Map<string, Set<string>>()
  /**
   * Each schedule's doorbell (`Bell`, `hooks.ts`): when a delivery that
   * verified last woke it and from where, and whether a look is owed to it —
   * the next look after a wake is the one the doorbell made, so a look that
   * finds something new without one owed is the poll finding what no delivery
   * said. Three moments a schedule, and one a source for what did not verify.
   */
  private readonly bells = new Map<string, { woke: number; source: HookSource; owed: boolean }>()
  private readonly missed = new Map<string, number>()
  private readonly refused = new Map<HookSource, number>()
  /**
   * What deliveries that woke each schedule named (`HookRung.item`) and no
   * look has said it read, oldest first: what its next look is handed, so a
   * Slack mention inside a thread a window closed on is read when it opens.
   */
  private readonly owed = new Map<string, string[]>()
  /**
   * Looks this window took and did not write, each said what the newest look
   * before it said (`quietLook`): how many, when the newest was, and what it
   * was. Carried on the watch's next line (`quietSaid`), or written when the
   * window closes (`unwritten`) — a window that dies without closing loses
   * them from the count, and nothing else.
   */
  private readonly quiet = new Map<string, { n: number; at: number; look: LookSays }>()
  /**
   * How many looks each watch's lines say it took, ever: one a line and its
   * `quiet`. Kept apart from the newest lines, which are only `KEPT` of them.
   */
  private readonly looks = new Map<string, number>()

  add(event: TadeEvent): void {
    if (event.type === 'hook_rung') {
      this.rang(event)
      return
    }
    const schedule = event.detail.schedule
    if (typeof schedule !== 'string') return
    if (event.type === 'schedule_fired') {
      const kept = this.fired.get(schedule) ?? { ran: 0, runs: [] }
      this.fired.set(schedule, kept)
      const ran = event.detail.ran !== false
      const times = firedTimes(event)
      if (ran) kept.ran += times
      keep(kept.runs, {
        due: Date.parse(String(event.detail.due ?? event.ts)),
        ran,
        missed: typeof event.detail.missed === 'number' ? event.detail.missed : 0,
        task: event.task,
        ...(event.detail.proposed === true ? { proposed: true } : {}),
        ...(times > 1 ? { times } : {}),
      })
    } else if (event.type === 'watch_checked') {
      const quiet = event.detail.quiet
      const unwritten =
        typeof quiet === 'number' && Number.isInteger(quiet) && quiet > 0 ? quiet : 0
      this.looks.set(schedule, (this.looks.get(schedule) ?? 0) + 1 + unwritten)
      // What the line carried is no longer held: it is the journal's now.
      const held = this.quiet.get(schedule)
      if (held && unwritten > 0) {
        if (held.n > unwritten) this.quiet.set(schedule, { ...held, n: held.n - unwritten })
        else this.quiet.delete(schedule)
      }
      const kept = this.looked.get(schedule) ?? { lines: [], since: null }
      this.looked.set(schedule, kept)
      keep(kept.lines, event)
      // Held apart, because a look that has scrolled out of the newest is
      // still where the next one starts until another that worked says so —
      // and one that said its cursor stayed (`sinceSame`) is held with the
      // cursor it stayed at, which only the line that wrote it carries.
      if (saysSince(event)) kept.since = carried(event, kept.since)
      const handed = handedKeys(event)
      if (handed.length > 0) {
        const held = this.handed.get(schedule) ?? new Set<string>()
        this.handed.set(schedule, held)
        for (const key of handed) held.add(key)
      }
      this.counted(schedule, event)
      this.readOff(schedule, event)
    } else if (event.type === 'watch_found') {
      const kept = this.found.get(schedule) ?? []
      this.found.set(schedule, kept)
      kept.push(event)
    }
  }

  /** A delivery's line: what it woke, or that its source sent one that did not verify. */
  private rang(event: TadeEvent): void {
    const rung = rungFrom(event)
    if (rung === null) return
    const at = Date.parse(event.ts)
    if (!rung.verified) {
      this.refused.set(rung.source, at)
      return
    }
    for (const id of rung.woke ?? []) {
      this.bells.set(id, { woke: at, source: rung.source, owed: true })
      if (rung.item === undefined) continue
      const owed = this.owed.get(id) ?? []
      this.owed.set(id, owed)
      if (!owed.includes(rung.item)) keep(owed, rung.item, OWED)
    }
  }

  /** A look that worked, letting go of what it read of what deliveries named. */
  private readOff(schedule: string, event: TadeEvent): void {
    const read = event.detail.read
    const owed = this.owed.get(schedule)
    if (owed === undefined || !saysSince(event) || !Array.isArray(read)) return
    const left = owed.filter((item) => !read.includes(item))
    if (left.length > 0) this.owed.set(schedule, left)
    else this.owed.delete(schedule)
  }

  /** A look: the one a doorbell made, where one was owed, or the poll's. */
  private counted(schedule: string, event: TadeEvent): void {
    const bell = this.bells.get(schedule)
    const rung = bell?.owed === true
    if (bell) bell.owed = false
    const fresh = event.detail.fresh
    if (!rung && saysSince(event) && Array.isArray(fresh) && fresh.length > 0) {
      this.missed.set(schedule, Date.parse(event.ts))
    }
  }

  /** A look this window took and did not write (`quietLook`), counted onto the newest look. */
  quietLook(schedule: string, at: number, look: LookSays): void {
    const held = this.quiet.get(schedule)
    this.quiet.set(schedule, { n: (held?.n ?? 0) + 1, at, look })
  }

  /** The looks not written since the watch's last line, for its next line to carry (`quietSaid`). */
  quietOf(schedule: string): { n: number; at: number } | undefined {
    const held = this.quiet.get(schedule)
    return held ? { n: held.n, at: held.at } : undefined
  }

  /**
   * Every watch's looks not written yet, as the line that writes them: the
   * newest of them as itself, carrying the rest. What a closing window writes.
   */
  unwritten(): { schedule: string; look: LookSays & { quiet?: number } }[] {
    return [...this.quiet].map(([schedule, held]) => ({
      schedule,
      look: { ...held.look, ...(held.n > 1 ? { quiet: held.n - 1 } : {}) },
    }))
  }

  /** How many times it has run, and its newest runs, oldest first. */
  runsOf(schedule: string): ScheduleRuns {
    return this.fired.get(schedule) ?? NEVER_RAN
  }

  /** What a watch has done — every finding, and its newest looks. */
  watchedOf(schedule: string): Watched {
    const looked = this.looked.get(schedule)
    const lines = looked?.lines ?? []
    const watched = this.belled(
      watchedFrom([...lines, ...(this.found.get(schedule) ?? [])], schedule),
      schedule,
    )
    const handed = this.handed.get(schedule)
    const seen = handed === undefined ? watched.seen : new Set([...watched.seen, ...handed])
    const counted = this.counting(watched, schedule)
    if (!looked?.since || lines.includes(looked.since)) return { ...counted, seen }
    const { since, elsewhereAt } = watchedFrom([looked.since], schedule)
    return { ...counted, seen, since, ...(elsewhereAt ? { elsewhereAt } : {}) }
  }

  /** A watch with how many times it looked ever, the unwritten looks on its newest (`quietLook`). */
  private counting(watched: Watched, schedule: string): Watched {
    const held = this.quiet.get(schedule)
    const looked = (this.looks.get(schedule) ?? 0) + (held?.n ?? 0)
    const newest = watched.looks[0]
    if (held === undefined || newest === undefined) return { ...watched, looked }
    const run = { ...newest, at: held.at, times: lookTimes(newest) + held.n }
    return { ...watched, looked, looks: [run, ...watched.looks.slice(1)] }
  }

  /** A watch with its doorbell, where one has ever rung for it. */
  private belled(watched: Watched, schedule: string): Watched {
    const bell = this.bells.get(schedule)
    if (bell === undefined) return watched
    const owed = this.owed.get(schedule)
    return {
      ...watched,
      bell: {
        source: bell.source,
        woke: bell.woke,
        refused: this.refused.get(bell.source) ?? null,
        missed: this.missed.get(schedule) ?? null,
      },
      ...(owed === undefined ? {} : { rang: [...owed] }),
    }
  }
}

/** A look that worked, as where the next starts: one that said its cursor stayed, with the one it stayed at. */
function carried(event: TadeEvent, before: TadeEvent | null): TadeEvent {
  if ('since' in event.detail || before === null) return event
  return { ...event, detail: { ...event.detail, since: before.detail.since } }
}

/**
 * How many things deliveries named are held for one schedule's next look:
 * more than one look reads (`SLACK_MOST_RUNG`), and past it the oldest is let
 * go of, because a delivery storm must not become a look that never ends.
 */
export const OWED = 16

/** One more at the end, and the oldest let go of past `most`. */
function keep<T>(list: T[], one: T, most = KEPT): void {
  list.push(one)
  if (list.length > most) list.splice(0, list.length - most)
}
