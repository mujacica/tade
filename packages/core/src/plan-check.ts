import type { TadeEvent } from './events.ts'

// Whether a judge's reading of a plan came true: a fold over the journal, and
// never a verdict anybody owes (`plan_checked`, written by the window when a
// plan is read by itself — `@tade/extensions-core`'s `advise.ts`).
//
// For every pair of tasks a reading looked at, what happened to them later:
//
// - **collided** — a `conflict_forecast` named both, or one was held because
//   the code moved under it while the other was at work (`queue_held` with
//   `by`). Nobody's choice made these happen, so they are the honest test of a
//   flag.
// - **waited** — somebody added a wait between the two (`queue_changed`
//   `after`). Counted apart, and never as the flag being right: the advice is
//   read by whoever adds the wait, so a flag can make its own wait come true.
//
// A pair read and not flagged that collided anyway is a **miss**, which is why
// the line carries every pair it read and not only the flagged ones.
//
// Counting, not grading: what a question's flags turned into is arithmetic,
// and whether that is good enough to act on is a person's — until it is, a
// reading only ever advises (CLAUDE.md, Judges).
//
// Pure: lines in, counts out.

/** What became of the pairs one question flagged, and of the pairs nobody flagged. */
export interface PlanCheckCount {
  /** Pairs it flagged. */
  flagged: number
  /** Of those, the ones that later collided with nobody choosing it. */
  collided: number
  /** Of those, the ones somebody later made wait on each other. */
  waited: number
}

export interface PlanCheckScore {
  /** Plans (and held work) read. */
  readings: number
  /** Pairs read in all. */
  pairs: number
  /** By question id. */
  questions: Record<string, PlanCheckCount>
  /** Pairs read, flagged by no question, that collided anyway. */
  missed: number
}

const key = (one: string, other: string): string =>
  one < other ? `${one} ${other}` : `${other} ${one}`

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
}

/** The task each `after` entry names: `{task}` objects or bare ids, as written. */
function waitsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((one) => {
    if (typeof one === 'string') return [one]
    if (one && typeof one === 'object' && typeof (one as { task?: unknown }).task === 'string') {
      return [(one as { task: string }).task]
    }
    return []
  })
}

interface Read {
  /** Question ids that flagged it, empty where none did. */
  flags: string[]
  collided: boolean
  waited: boolean
}

/** What the plans read by themselves turned into, from the whole journal. */
export function planCheckScore(events: readonly TadeEvent[]): PlanCheckScore {
  const read = new Map<string, Read>()
  let readings = 0
  const outcome = (one: string, other: string, kind: 'collided' | 'waited') => {
    const pair = read.get(key(one, other))
    if (pair) pair[kind] = true
  }
  for (const event of events) {
    const detail = (event.detail ?? {}) as Record<string, unknown>
    if (event.type === 'plan_checked') {
      readings++
      const flagged = new Map<string, string[]>()
      for (const raw of Array.isArray(detail.pairs) ? detail.pairs : []) {
        const pair = (raw ?? {}) as Record<string, unknown>
        if (typeof pair.first !== 'string' || typeof pair.second !== 'string') continue
        const concerns = (pair.concerns ?? {}) as Record<string, unknown>
        flagged.set(key(pair.first, pair.second), Object.keys(concerns))
      }
      for (const raw of Array.isArray(detail.read) ? detail.read : []) {
        const [one, other] = strings(raw)
        if (!one || !other) continue
        const at = key(one, other)
        // Read again (held work, or the same plan asked about twice): what it
        // flagged is added to, and what already happened is kept.
        const was = read.get(at)
        const flags = flagged.get(at) ?? []
        read.set(at, {
          flags: [...new Set([...(was?.flags ?? []), ...flags])],
          collided: was?.collided ?? false,
          waited: was?.waited ?? false,
        })
      }
      continue
    }
    if (event.type === 'conflict_forecast' && detail.gone !== true) {
      const tasks = strings(detail.tasks)
      for (let at = 0; at < tasks.length; at++) {
        for (const other of tasks.slice(at + 1)) outcome(tasks[at] as string, other, 'collided')
      }
      continue
    }
    if (event.type === 'queue_held' && event.task) {
      for (const other of strings(detail.by)) outcome(event.task, other, 'collided')
      continue
    }
    if (event.type === 'queue_changed' && event.task && detail.change === 'after') {
      for (const other of waitsOf(detail.after)) outcome(event.task, other, 'waited')
    }
  }
  const questions: Record<string, PlanCheckCount> = {}
  let missed = 0
  for (const pair of read.values()) {
    if (pair.flags.length === 0 && pair.collided) missed++
    for (const id of pair.flags) {
      const count = questions[id] ?? { flagged: 0, collided: 0, waited: 0 }
      questions[id] = count
      count.flagged++
      if (pair.collided) count.collided++
      if (pair.waited) count.waited++
    }
  }
  return { readings, pairs: read.size, questions, missed }
}

/**
 * The score in a line for whoever reads the next plan's advice, or null when
 * there is nothing yet to say. Counts and never a rate: a rate over a handful
 * is a number that looks like knowledge.
 */
export function planCheckSaid(score: PlanCheckScore): string | null {
  const asked = Object.entries(score.questions).filter(([, count]) => count.flagged > 0)
  if (score.readings === 0 || (asked.length === 0 && score.missed === 0)) return null
  const each = asked
    .sort(([, a], [, b]) => b.flagged - a.flagged)
    .map(
      ([id, count]) =>
        `${id} flagged ${count.flagged}, ${count.collided} later collided${count.waited > 0 ? `, ${count.waited} were made to wait` : ''}`,
    )
  const missed = score.missed > 0 ? `; ${score.missed} unflagged pair(s) collided anyway` : ''
  return `Its record over ${score.pairs} pair(s) read: ${each.join('; ') || 'nothing flagged'}${missed}.`
}
