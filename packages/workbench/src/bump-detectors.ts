import type { Config, TadeEvent, TaskSize } from '@tade/core'
import type { TurnEnd } from './doing.ts'

export type BumpDetector =
  | 'repeated_failure'
  | 'failed_correction'
  | 'same_check'
  | 'jev_circles'
  | 'jev_confirmed'
  | 'no_progress'
  | 'over_time'
  | 'manual'
export interface BumpEvidence {
  detector: BumpDetector
  why: string
  /** Journal sequence numbers or live turn timestamps, never tool arguments or output. */
  refs: number[]
  counts?: Readonly<Record<string, number>>
}

type Settings = Config['workers']['bump']

// These are vetoes, not positive evidence. In particular a repeated timeout
// is no more indicative of task difficulty the fifteenth time than the first.
export function checksQueueWait(tool: string, problem: string): boolean {
  return (
    /(?:^|_)checks_run$/.test(tool) &&
    /already running in its own tree|queued? (?:behind|for it)|ahead of (?:this|your) run|waiting for the machine|checks .* already running/i.test(
      problem,
    )
  )
}

export function externalProblem(problem: string): boolean {
  return /\b(?:429|503|not sent|quota|rate limit|usage limit|content.policy|safety policy|busy|lock(?:ed)?|queu(?:e|ed)|timed?\s*out|timeout|deadline|permission|denied|refus(?:al|ed)|sign(?:ed)?[ -]?(?:in|out)|unauthori[sz]ed|connection|unavailable|overload(?:ed)?|abort(?:ed)?|cancel(?:led|ed)?|stop(?:ped)?|unrelated|another agent|shared (?:files|tree|checkout))\b/i.test(
    problem,
  )
}

export function stoppedInstruction(words: string): boolean {
  return /\b(?:stop|abort|pause|stand down|do not continue|don't continue|wait for (?:me|approval))\b/i.test(
    words,
  )
}

function at(line: TadeEvent): number {
  return typeof line.detail.at === 'number' ? line.detail.at : Date.parse(line.ts)
}

function toolKey(line: TadeEvent): string | null {
  const { tool, problem } = line.detail
  // A clipped fingerprint cannot prove two longer messages are the same.
  return typeof tool === 'string' &&
    !/(?:^|_)checks_run$/.test(tool) && // failed broker invocations are not test results
    typeof problem === 'string' &&
    problem.length > 0 &&
    problem.length < 300 &&
    line.detail.infrastructure !== true &&
    !externalProblem(problem)
    ? `${tool}\0${problem}`
    : null
}

export function repeatedFailure(
  lines: readonly TadeEvent[],
  now: number,
  config: Settings,
): BumpEvidence | null {
  const counts = new Map<string, number[]>()
  for (const line of lines) {
    if (line.type !== 'tool_call' || at(line) < now - config.window_minutes * 60_000) continue
    const key = toolKey(line)
    if (!key) {
      // A success on the same tool makes a repeat ambiguous.
      for (const seen of counts.keys())
        if (seen.startsWith(`${line.detail.tool}\0`)) counts.delete(seen)
      continue
    }
    const fresh = [...(counts.get(key) ?? []), line.seq].slice(-config.repeats)
    counts.set(key, fresh)
  }
  const refs = [...counts.values()].find((ones) => ones.length >= config.repeats)
  return refs
    ? {
        detector: 'repeated_failure',
        why: `the same tool failed the same way ${refs.length} times`,
        refs,
      }
    : null
}

export function failedCorrection(
  lines: readonly TadeEvent[],
  now: number,
  config: Settings,
): BumpEvidence | null {
  const fresh = lines.filter((line) => at(line) >= now - config.window_minutes * 60_000)
  const delivery = fresh.findLast((line) => line.type === 'message_delivered')
  if (!delivery || typeof delivery.detail.said !== 'string') return null
  const words = delivery.detail.said
  const tagged = fresh.some(
    (line) =>
      line.type === 'message_sent' && line.detail.how === 'steer' && line.detail.said === words,
  )
  if (
    !tagged ||
    stoppedInstruction(words) ||
    !/\b(?:fix|change|correct|replace|instead|use|try)\b/i.test(words)
  )
    return null
  // An attempt must start after the steer landed. A tool result delivered
  // later in the old turn is not a corrected attempt.
  const turn = fresh.find((line) => line.type === 'turn_started' && line.seq > delivery.seq)
  if (!turn) return null
  for (const prior of fresh
    .filter((line) => line.type === 'tool_call' && line.seq < delivery.seq)
    .reverse()) {
    const key = toolKey(prior)
    const tool = String(prior.detail.tool).toLowerCase()
    if (
      !key ||
      !words
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .includes(tool)
    )
      continue
    const calls = fresh.filter(
      (line) =>
        line.type === 'tool_call' && line.detail.tool === prior.detail.tool && line.seq > prior.seq,
    )
    const attempt = calls.find((line) => line.seq > turn.seq && toolKey(line) === key)
    if (attempt && !calls.some((line) => line.seq < attempt.seq && toolKey(line) !== key)) {
      return {
        detector: 'failed_correction',
        why: 'a new attempt failed the same way after a delivered correction',
        refs: [prior.seq, delivery.seq, turn.seq, attempt.seq],
      }
    }
  }
  return null
}

export function sameCheck(
  lines: readonly TadeEvent[],
  since: number,
  task: string,
  config: Settings,
): BumpEvidence | null {
  const counts = new Map<string, number[]>()
  // Records may be picked up later and in another order than the runs ended.
  for (const line of [...lines].sort((a, b) => at(a) - at(b) || a.seq - b.seq)) {
    const { check, required, by, where, state, startedAt, infrastructure } = line.detail
    // A shared checkout has a task only where the run recorded whose tree it
    // checked; by alone says who invoked the suite, not whose tree it checked.
    if (
      line.type !== 'check_ran' ||
      line.task !== task ||
      by !== task ||
      where !== 'here' ||
      required !== true ||
      typeof check !== 'string' ||
      typeof startedAt !== 'number' ||
      startedAt < since
    )
      continue
    if (state === 'passed' || infrastructure === true) counts.delete(check)
    if (state !== 'failed' || infrastructure !== false) continue
    const refs = [...(counts.get(check) ?? []), line.seq].slice(-config.check_failures)
    counts.set(check, refs)
  }
  const refs = [...counts.values()].find((ones) => ones.length >= config.check_failures)
  return refs
    ? {
        detector: 'same_check',
        why: `one required check failed ${refs.length} times without passing`,
        refs,
      }
    : null
}

export function jevCircles(lines: readonly TadeEvent[], task: string): BumpEvidence | null {
  const line = lines.findLast(
    (one) =>
      one.type === 'watch_found' &&
      one.detail.watch === 'jev.circles' &&
      typeof one.detail.key === 'string' &&
      one.detail.key.split(':', 1)[0] === task,
  )
  if (!line) return null
  // Old/in-flight watch answers may have read the waiting call before it was
  // classified. They cannot turn queue contention into a size recommendation.
  if (
    lines.some(
      (one) =>
        one.type === 'tool_call' &&
        one.seq < line.seq &&
        at(one) >= at(line) - 15 * 60_000 &&
        typeof one.detail.tool === 'string' &&
        typeof one.detail.problem === 'string' &&
        checksQueueWait(one.detail.tool, one.detail.problem),
    )
  )
    return null
  return {
    detector: 'jev_circles',
    why: 'Jev noticed a possible loop; a judge alone cannot move an agent',
    refs: [line.seq],
  }
}

export function jevConfirmed(lines: readonly TadeEvent[]): BumpEvidence | null {
  const latest = new Map<string, TadeEvent>()
  for (const one of lines) {
    if (one.type === 'jev_confirmed' && typeof one.detail.finding === 'string')
      latest.set(one.detail.finding, one)
  }
  const line = [...latest.values()].find((one) => one.detail.confirmed === true)
  return line
    ? {
        detector: 'jev_confirmed',
        why: 'a cited finding on this task’s change was confirmed',
        refs: [line.seq],
      }
    : null
}

export function noProgress(
  ends: readonly TurnEnd[],
  since: number,
  config: Settings,
): BumpEvidence | null {
  const tail = ends.slice(-config.still_turns)
  return tail.length >= config.still_turns &&
    tail.every(
      (end) => end.at > since && !end.external && end.status === 'ok' && end.moved === false,
    )
    ? {
        detector: 'no_progress',
        why: `${tail.length} observed turns made no progress`,
        refs: tail.map((one) => one.at),
      }
    : null
}

export function overTime(
  worked: number,
  samples: readonly number[],
  config: Settings,
): BumpEvidence | null {
  if (samples.length < config.median_samples) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = (sorted[middle]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2
  return median > 0 && worked >= median * config.median_multiple
    ? {
        detector: 'over_time',
        why: `active work reached ${config.median_multiple}× the median for its size`,
        refs: [],
        counts: { workedMs: worked, medianMs: median, samples: samples.length },
      }
    : null
}

/** Complete visible turns only. No closed-window time, evicted start, or unfinished tail is a duration. */
export function activeTime(lines: readonly TadeEvent[]): number {
  let start: number | null = null
  let worked = 0
  for (const line of lines) {
    if (line.type === 'turn_started') start = at(line)
    else if (line.type === 'turn_done') {
      if (start !== null && line.detail.status === 'ok' && line.detail.infrastructure !== true)
        worked += Math.max(0, at(line) - start)
      start = null
    } else if (line.type === 'run_started' || line.type === 'run_exited') start = null
  }
  return worked
}

export function completedTimes(lines: readonly TadeEvent[], size: TaskSize): number[] {
  const tasks = new Map<string, TadeEvent[]>()
  for (const line of lines) {
    if (!line.task) continue
    const kept = tasks.get(line.task) ?? []
    if (kept.at(-1)?.type !== 'task_done') kept.push(line)
    tasks.set(line.task, kept)
  }
  return [...tasks.values()]
    .flatMap((ones) => {
      if (ones.at(-1)?.type !== 'task_done' || ones.some((one) => one.type === 'task_bumped'))
        return []
      const starts = ones.filter((one) => one.type === 'run_started')
      if (!starts.length || !starts.every((one) => one.detail.size === size)) return []
      const worked = activeTime(ones)
      return worked > 0 ? [worked] : []
    })
    .slice(-100)
}

export function nextSize(size: TaskSize): TaskSize | null {
  return size === 'small' ? 'medium' : size === 'medium' ? 'large' : null
}
