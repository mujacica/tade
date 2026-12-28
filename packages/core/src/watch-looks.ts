import type { TadeEvent } from './events.ts'
import type { Bell } from './hooks.ts'

// What a watch has done, folded out of the journal: its looks, what each one
// found, and what kind of trouble one ran into.
//
// **Out of `schedule.ts` because it is a different subject, and that file was
// at the length a file is allowed to be.** A schedule is *when* something
// runs; this is the record of the one kind of schedule that looks before it
// acts — and all of it is a fold over `watch_checked` and `watch_found`.
// Nothing is kept: the journal is the truth, and a second copy of it is a
// thing to get out of step with.
//
// Pure: events in, facts out. No clock reads, no I/O.

/**
 * What kind of trouble a look ran into, where it ran into one.
 *
 * **Four words, because a surface that drew them as one answers the wrong
 * question.** A source nobody can reach, a budget that is spent, a service
 * that was reached and said no, and anything else are four different things to
 * do next — wait, wait until a stated moment, go and look at a credential or a
 * grant, and read the sentence. A page with one word for them says *trouble*
 * and leaves somebody to read a sentence to find out which, which is what
 * `problem` already is.
 *
 * It is **recorded at the look** rather than read back out of `problem`, for
 * the reason nothing in Tade parses its own prose: the thing that knows is the
 * `catch` that holds the error, and a classifier over sentences is a second
 * answer that goes wrong the first time somebody rewords one.
 */
export const LOOK_TROUBLES = ['unreachable', 'rate-limited', 'refused', 'other'] as const
export type LookTrouble = (typeof LOOK_TROUBLES)[number]

/** Whether a word out of the journal is one of them. A line is a line somebody wrote. */
export function lookTroubleOf(value: unknown): LookTrouble | null {
  return typeof value === 'string' && (LOOK_TROUBLES as readonly string[]).includes(value)
    ? (value as LookTrouble)
    : null
}

/** One look a watch took, as the journal has it. */
export interface WatchLook {
  at: number
  found: number
  /** How many of those it had not found before. */
  fresh: number
  /** How many new ones wait for its next look, past the most one look acts on. */
  left: number
  /** Why it could not look; null when it did. */
  problem: string | null
  /**
   * Which kind of trouble that was, as the look itself said.
   *
   * Null where it looked, **and null where an older journal line holds a
   * problem and no kind** — which is `unknown` and is not `other`: a line
   * written before this field existed says nothing about which kind it was,
   * and reading it as *anything else* would be inventing the one answer that
   * tells somebody to stop looking for a cause.
   */
  trouble: LookTrouble | null
  /** When a spent budget is clear again, as the source itself said; null for no answer. */
  until: number | null
  /**
   * Why it found nothing, where the watch had something to say about that, and
   * never a problem: "nothing pushed yet" is a fact about a branch, not a
   * failure to look at one.
   */
  said: string | null
  /** The machine it left the watch to instead of looking: older lines only, none leaves one now. */
  on?: string
  /**
   * How many looks this one stands for, where it is more than one: itself and
   * the quiet looks after it that said the same and were not written down
   * (`quietLook`), `at` being the newest of them. Read through `lookTimes`.
   */
  times?: number
}

/** Something a watch found, and what became of it. */
export interface WatchFinding {
  at: number
  key: string
  title: string
  /** The work started on it; null when it was told instead, or could not start. */
  task: string | null
  /** Who was told about it instead of work starting. */
  told: string | null
  problem: string | null
  /** That the work was made parked and put to the orchestrator to decide (`proposals.ts`). */
  proposed?: boolean
  /** The finding's links, where they were written down: what related work is matched on. */
  links?: readonly string[]
}

/** What a watch has done: where its next look starts, what it has found, and its looks. */
export interface Watched {
  /** Where its next look starts, as its last look that worked said; null before one has. */
  since: string | null
  /**
   * When another machine last had it (a look left to one), as an ISO time, where no look here
   * has worked since: what was there then was that machine's, so a look here starts from it.
   */
  elsewhereAt?: string
  /** Every key it has found, so one finding never starts work twice. */
  seen: ReadonlySet<string>
  /**
   * What an earlier look found new and nothing has been done with yet: past the
   * most one look acts on, or its cap. **Backlog, not news** — the next look
   * that finds it again acts on it, but never counts it as new (`newFindings`).
   * Absent where whatever made this did not fold it, which reads as none.
   */
  waiting?: ReadonlySet<string>
  /** Newest first. */
  looks: WatchLook[]
  /**
   * How many times it has looked, ever: the looks' `times` added up, never
   * their lines. Absent where whatever made this did not count.
   */
  looked?: number
  /** Newest first. */
  findings: WatchFinding[]
  /** Its doorbell, once a delivery has rung for it (`hooks.ts`): folded by the window, not here. */
  bell?: Bell
  /**
   * What deliveries that woke it named and no look has read yet, oldest first
   * (`HookAddress.item`): handed to its next look, which reads each. Folded by
   * the window, not here.
   */
  rang?: readonly string[]
}

/** What a watch schedule has done, from the journal. Pure: events in, facts out. */
export function watchedFrom(events: readonly TadeEvent[], schedule: string): Watched {
  let since: string | null = null
  let elsewhereAt: string | undefined
  const seen = new Set<string>()
  // Every key a look said was new: what of it is not seen by the end is waiting.
  const offered = new Set<string>()
  const looks: WatchLook[] = []
  const findings: WatchFinding[] = []
  let looked = 0
  for (const event of events) {
    if (event.detail.schedule !== schedule) continue
    const at = Date.parse(event.ts)
    const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
    const count = (value: unknown) => (typeof value === 'number' ? value : 0)
    if (event.type === 'watch_checked') {
      // What another machine that looked with it had already found, handed
      // over while it was left there (`handedKeys`): seen, so a watch taken
      // back never offers again what that machine acted on.
      for (const key of handedKeys(event)) seen.add(key)
      const problem = text(event.detail.problem)
      const on = text(event.detail.on)
      if (saysSince(event)) {
        // `sinceSame` is a cursor that did not move: the one before stands.
        if ('since' in event.detail) since = text(event.detail.since)
        elsewhereAt = on ? event.ts : undefined
      }
      // The quiet looks before this one were the look before them again
      // (`quietLook`): folded into it, as many times, the newest when it was.
      const quiet = quietOf(event.detail.quiet)
      if (quiet > 0) {
        looked += quiet
        const run = looks.at(-1)
        if (run) {
          run.times = lookTimes(run) + quiet
          const to = Date.parse(String(event.detail.quietTo ?? ''))
          if (Number.isFinite(to)) run.at = to
        }
      }
      if (Array.isArray(event.detail.fresh)) {
        for (const key of event.detail.fresh) if (typeof key === 'string') offered.add(key)
      }
      const until = count(event.detail.until)
      looked += 1
      looks.push({
        at,
        found: count(event.detail.found),
        fresh: Array.isArray(event.detail.fresh) ? event.detail.fresh.length : 0,
        left: count(event.detail.left),
        problem,
        // Only ever beside a problem: a look that worked and carried a kind
        // would be two answers to one question, and the one a surface reads
        // first is whichever it happened to check.
        trouble: problem ? lookTroubleOf(event.detail.trouble) : null,
        until: until > 0 ? until : null,
        said: text(event.detail.said),
        ...(on ? { on } : {}),
      })
    } else if (event.type === 'watch_found') {
      const key = text(event.detail.key)
      if (!key) continue
      seen.add(key)
      // What it stood for besides (`Finding.covers`): found with it.
      for (const also of coveredKeys(event.detail.covers)) seen.add(also)
      findings.push({
        at,
        key,
        title: text(event.detail.title) ?? key,
        task: event.task,
        told: text(event.detail.told),
        problem: text(event.detail.problem),
        proposed: event.detail.proposed === true,
        links: Array.isArray(event.detail.links) ? event.detail.links.map(String) : [],
      })
    }
  }
  const back = elsewhereAt ? { elsewhereAt } : {}
  const waiting = new Set([...offered].filter((key) => !seen.has(key)))
  return {
    since,
    ...back,
    seen,
    waiting,
    looks: looks.reverse(),
    looked,
    findings: findings.reverse(),
  }
}

/** A line's `covers` (`Finding.covers`): only strings, never a word of anything else. */
function coveredKeys(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string' && key !== '')
    : []
}

/** A line's `quiet`: how many looks before it were not written, nought for anything but a whole number. */
function quietOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0
}

/** How many looks one stands for (`WatchLook.times`). */
export function lookTimes(look: { times?: number }): number {
  const times = look.times
  return typeof times === 'number' && Number.isInteger(times) && times > 1 ? times : 1
}

/**
 * The looks not written since the last line (`quietLook`), carried on the next
 * one that is: how many, and when the newest was. Nothing where there were none.
 */
export interface QuietSaid {
  quiet?: number
  quietTo?: string
}

export function quietSaid(held: { n: number; at: number } | undefined): QuietSaid {
  if (held === undefined || held.n < 1) return {}
  return { quiet: held.n, quietTo: new Date(held.at).toISOString() }
}

/** How many looks a list of them stands for: what a count of looks is, never `looks.length`. */
export function lookCount(looks: readonly { times?: number }[]): number {
  return looks.reduce((sum, look) => sum + lookTimes(look), 0)
}

/** What a look that worked is about to write, as `quietLook` weighs it. */
export type LookSays = {
  found: number
  fresh: readonly string[]
  left: number
  said?: string
  read?: readonly string[]
} & SinceSaid

/**
 * Whether a look is quiet: nothing in it that the look before it did not
 * already say, so it is counted rather than written (`times` on the next line
 * that is). It found nothing, read nothing a delivery named, left its cursor
 * where it was and said what the last look said — and the last look looked,
 * here, and found nothing too, because a look that ends trouble or a run of
 * findings is news about the watch however little it found.
 *
 * **Not written, because writing it was half the journal**: on 27 Dec 7,212 of
 * a Mac's 8,103 looks said exactly what the one before them said, and
 * `watch_checked` was 204 MB of a 411 MB journal that compaction never drops.
 */
export function quietLook(look: LookSays, watched: Pick<Watched, 'looks' | 'since'>): boolean {
  const last = watched.looks[0]
  if (last === undefined || last.problem || last.on || last.found > 0) return false
  if (look.found > 0 || (look.read?.length ?? 0) > 0) return false
  if ((look.said ?? null) !== last.said) return false
  return 'sinceSame' in look || look.since === watched.since
}

/**
 * Where a look's next one starts, as its line says it: the cursor, or
 * `sinceSame` where it is the one the last look that worked left.
 *
 * **Not the cursor again, because the cursor can be the size of a repository.**
 * A watch over every branch has every branch's commit as its cursor, and it
 * barely moves between looks: on 26 Nov a Mac's `since` came to 387 MB of a
 * 765 MB journal, 82% of it the same bytes as the look before, 15–20 MB a day.
 * Compaction never drops a `watch_checked`, so the line that said it is still
 * there for every reader that folds forward to it.
 */
export type SinceSaid = { since: string | null } | { sinceSame: true }

/** What a look writes of where the next starts, given where this one started (`was`). */
export function sinceSaid(next: string | null, was: string | null): SinceSaid {
  return next !== null && next === was ? { sinceSame: true } : { since: next }
}

/**
 * Whether a look is one where the next starts from: one that worked and said,
 * even where what it said was nothing, or that it stayed where it was.
 */
export function saysSince(event: TadeEvent): boolean {
  const problem = event.detail.problem
  if (typeof problem === 'string' && problem !== '') return false
  return 'since' in event.detail || event.detail.sinceSame === true
}

/**
 * Looks written before `sinceSaid`, written again the way a look is written now:
 * `sinceSame` in place of a cursor that is the one the last look of that watch
 * that worked left. Every line goes through `restate` in the order the journal
 * holds it, and the fold over what comes out is the fold over what went in.
 *
 * **For compaction, which keeps every `watch_checked` and so kept the cursors
 * written before 27 Nov too**: 81,010 of them, 323 MB of the Mac's 785 MB
 * journal on 28 Nov, every one the bytes of a line before it. A line naming
 * another machine (`on`) or carrying what it found (`handed`) is left whole, as
 * `sinceSaid`'s writers leave it.
 */
export class Cursors {
  private readonly at = new Map<string, string>()

  /** `event` as a look writes it now, or null where it already is. */
  restate(event: TadeEvent): TadeEvent | null {
    const schedule = event.detail.schedule
    if (event.type !== 'watch_checked' || typeof schedule !== 'string' || !saysSince(event)) {
      return null
    }
    if (!('since' in event.detail)) return null
    const { since, ...rest } = event.detail
    // A cursor of nothing is not one a look writes as staying where it was.
    if (typeof since !== 'string') {
      this.at.delete(schedule)
      return null
    }
    const stayed = this.at.get(schedule) === since && !('on' in rest) && !('handed' in rest)
    this.at.set(schedule, since)
    return stayed ? { ...event, detail: { ...rest, sinceSame: true } } : null
  }
}

/**
 * Looks written before `quietLook`, folded the way a look is written now: a
 * look that said what the one before it said goes, and the next look of that
 * watch that stays carries it in its `quiet`, the newest of them as `quietTo`.
 * Every line goes through `see` in the order the journal holds it, then
 * `finish` says what to do with the runs nothing after them carried.
 *
 * **For compaction, which keeps every `watch_checked` and so kept the quiet
 * looks written before 28 Dec too**: 229,513 of them, 58 MB of the Mac's 397 MB
 * journal, each the look before it again. What `watchedFrom` folds out of it —
 * how many looks, where the next starts, what was seen — reads the same after.
 */
export class QuietLooks {
  /** Whether a watch's last look may have a quiet one after it, and what it said. */
  private readonly last = new Map<string, { plain: boolean; said: string | null }>()
  /** Where a watch's next look starts, as its last look that worked said. */
  private readonly cursor = new Map<string, string | null>()
  /** Each watch's quiet looks since the last that stays. */
  private readonly held = new Map<string, QuietRun>()

  /**
   * What becomes of the line at `at`: `held` where it may go, once a later look
   * of its watch carries it; `carries` where it is that later look, with what it
   * carries and the lines that go into it; null where it stays as it is.
   */
  see(event: TadeEvent, at: number): 'held' | QuietCarried | null {
    const schedule = event.detail.schedule
    if (event.type !== 'watch_checked' || typeof schedule !== 'string') return null
    const d = event.detail
    const said = typeof d.said === 'string' && d.said !== '' ? d.said : null
    const quiet = this.quietAgain(event, schedule, said)
    const problem = typeof d.problem === 'string' && d.problem !== ''
    this.last.set(schedule, { plain: !problem && !('on' in d) && d.found === 0, said })
    if (saysSince(event) && 'since' in d) {
      this.cursor.set(schedule, typeof d.since === 'string' ? d.since : null)
    }
    const run = this.held.get(schedule)
    if (quiet) {
      const looks = 1 + quietOf(d.quiet)
      if (run === undefined) this.held.set(schedule, { at: [at], looks, to: [], newest: event })
      else {
        // Only the newest line is kept whole, because a run can be tens of thousands.
        run.at.push(at)
        run.to.push(newestOf(run.newest))
        run.looks += looks
        run.newest = event
      }
      return 'held'
    }
    if (run === undefined) return null
    this.held.delete(schedule)
    return { at, event, ...carried(run.at, run.looks, newestOf(run.newest), event) }
  }

  /**
   * The runs no later look carried, once every line has been seen: the newest
   * look of each stays and carries the rest, and a run of one stays as it is.
   * Mostly a watch over a project that closed, its looks all the same until it
   * stopped looking.
   */
  finish(): QuietCarried[] {
    const runs: QuietCarried[] = []
    for (const run of this.held.values()) {
      const at = run.at.at(-1)
      const to = run.to.at(-1)
      if (at === undefined || to === undefined) continue
      const looks = run.looks - 1 - quietOf(run.newest.detail.quiet)
      runs.push({ at, event: run.newest, ...carried(run.at.slice(0, -1), looks, to, run.newest) })
    }
    this.held.clear()
    return runs
  }

  /** Whether this look said what the last of its watch said, as `quietLook` weighs one. */
  private quietAgain(event: TadeEvent, schedule: string, said: string | null): boolean {
    const last = this.last.get(schedule)
    if (!last?.plain || last.said !== said) return false
    const d = event.detail
    // A look with anything on it this does not know of is never folded away.
    if (!Object.keys(d).every((key) => QUIET_KEYS.has(key))) return false
    if (d.found !== 0 || (d.left ?? 0) !== 0) return false
    if (d.fresh !== undefined && (!Array.isArray(d.fresh) || d.fresh.length > 0)) return false
    if (d.sinceSame === true) return this.cursor.has(schedule)
    return 'since' in d && this.cursor.has(schedule) && d.since === this.cursor.get(schedule)
  }
}

interface QuietRun {
  /** Where each quiet look stands among the lines. */
  at: number[]
  /** How many looks they are, their own quiet ones counted. */
  looks: number
  /** When each but the newest was, or the newest it carried itself (`newestOf`). */
  to: string[]
  newest: TadeEvent
}

/** When a look was, or the newest quiet look it carries where it carries some. */
function newestOf(event: TadeEvent): string {
  const to = event.detail.quietTo
  return quietOf(event.detail.quiet) > 0 && typeof to === 'string' ? to : event.ts
}

/** A look that stays and carries quiet ones (`QuietLooks`): which, what it says of them, and which lines go. */
export interface QuietCarried {
  at: number
  event: TadeEvent
  carries: Required<QuietSaid>
  lines: number[]
}

/**
 * What `by` carries of the quiet looks at `lines` before it, `newest` the
 * newest of them: their looks and its own quiet ones — whose `quietTo`, after
 * the held, is the newest where it has some.
 */
function carried(
  lines: number[],
  looks: number,
  newest: string,
  by: TadeEvent,
): { carries: Required<QuietSaid>; lines: number[] } {
  const own = quietOf(by.detail.quiet)
  return { carries: { quiet: own + looks, quietTo: own > 0 ? newestOf(by) : newest }, lines }
}

/** What a quiet look may say and still be the look before it again. */
const QUIET_KEYS = new Set([
  'schedule',
  'found',
  'fresh',
  'left',
  'said',
  'since',
  'sinceSame',
  'quiet',
  'quietTo',
])

/** `event` carrying the quiet looks folded into it (`QuietLooks`). */
export function carrying(event: TadeEvent, carries: Required<QuietSaid>): TadeEvent {
  return { ...event, detail: { ...event.detail, ...carries } }
}

/**
 * The keys a `watch_checked` line says another machine had already found
 * (`handed`), written while a watch could be left to it: older lines only.
 * Only strings, and only from a line that names the machine it was left to.
 */
export function handedKeys(event: TadeEvent): string[] {
  const handed = event.detail.handed
  if (!Array.isArray(handed) || typeof event.detail.on !== 'string') return []
  return handed.filter((key): key is string => typeof key === 'string' && key !== '')
}

/** How one look went, in a few words: `found 3, 2 new, 1 waits for the next look`, or why it could not look. */
export function describeLook(look: WatchLook): string {
  // The kind goes in front of the sentence rather than replacing it: the kind
  // is what a person decides on and the sentence is what they chase, and a
  // look written down before the kind existed has only the sentence — which is
  // `unknown`, and reads as the line it always did rather than as `other`.
  if (look.on) return `left to ${look.on}: ${look.said ?? 'it looks there'}`
  if (look.problem) {
    const kind = look.trouble === null ? '' : ` (${look.trouble})`
    return `could not look${kind}: ${look.problem}`
  }
  // A look that found nothing and a look that had nothing to find are not the
  // same answer, and this is where the second one gets to say so.
  if (look.found === 0) {
    const times = lookTimes(look) > 1 ? ` (${lookTimes(look)} looks)` : ''
    return `${look.said ? `found nothing: ${look.said}` : 'found nothing'}${times}`
  }
  const fresh = look.fresh === 0 ? 'nothing new' : `${look.fresh} new`
  const waits =
    look.left > 0 ? `, ${look.left} ${look.left === 1 ? 'waits' : 'wait'} for the next look` : ''
  return `found ${look.found}, ${fresh}${waits}`
}

/**
 * What in a look is new, and what of that is acted on now: the first `most`
 * of what was never found before, in the order the watch gave them. How many
 * more wait is said, so a look that leaves some can start its next look where
 * this one started, and find them again.
 *
 * `arrived` is what of it is **new since the last look**: never found before
 * and not `waiting` — what an earlier look found and left for this one is
 * backlog. Only `arrived` is written as the look's `fresh`, said as new, and
 * counted against the hourly cap (`capArrived`): on 28 Dec a Sentry watch that
 * found 21 issues of one freeze said "19 new" at every look for hours after,
 * and paused itself on its own backlog.
 */
export function newFindings<T extends { key: string; covers?: readonly string[] }>(
  found: readonly T[],
  seen: ReadonlySet<string>,
  most: number,
  waiting: ReadonlySet<string> = new Set(),
): { fresh: T[]; arrived: T[]; acting: T[]; left: number } {
  // A finding that stands for several is those several: new while any of
  // them is unseen, and arrived only where one of them is not backlog either
  // — a group made of issues an earlier look left waiting is backlog too.
  const keysOf = (one: T) => (one.covers && one.covers.length > 0 ? one.covers : [one.key])
  const fresh = found.filter((one) => keysOf(one).some((k) => !seen.has(k)))
  const arrived = fresh.filter(
    (one) => !waiting.has(one.key) && keysOf(one).some((k) => !seen.has(k) && !waiting.has(k)),
  )
  const acting = fresh.slice(0, Math.max(0, most))
  return { fresh, arrived, acting, left: fresh.length - acting.length }
}

/**
 * What kind of trouble the last look ran into, and when it may be over.
 *
 * `null` where the last look worked, **and `null` where there has never been
 * one** — which is `unknown` and is the answer a surface has to be able to
 * draw: a source nobody has looked with yet has found nothing and is not in
 * trouble, and collapsing the two is how a page tells somebody their
 * connector is broken on the day they turned it on.
 */
export function lastTrouble(
  watched: Watched,
): { trouble: LookTrouble | null; because: string; until: number | null } | null {
  const last = watched.looks[0]
  if (last === undefined || !last.problem) return null
  return { trouble: last.trouble, because: last.problem, until: last.until }
}

/** One word for a kind of trouble, in the words a surface says it in. */
export const TROUBLE_SAYS: Readonly<Record<LookTrouble, string>> = {
  unreachable: 'nothing came back from it at all',
  'rate-limited': 'it says a budget is spent',
  refused: 'it was reached and said no',
  other: 'it could not be looked at',
}
