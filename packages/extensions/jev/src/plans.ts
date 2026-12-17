import { appendFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AdvisedPair } from '@tade/extensions-core'
import type { Judgement, Question } from '@tade/judges-core'
import type { Asking } from './ask.ts'
import { BEFORE_START, startBar } from './before.ts'
import { shorten } from './loop.ts'
import {
  agentQuestions,
  BEYOND_THE_REQUEST,
  pairQuestions,
  REQUEST_QUESTIONS,
  rubricOf,
  UNNAMED_WORK,
} from './questions.ts'
import { describe } from './report.ts'

// Reading a plan: the one implementation behind `jev_plan_check`, which the
// orchestrator may ask for, and behind the advice Tade asks for by itself
// every time `tade_plan` keeps a plan of two or more agents (`advise.ts`).
//
// Why by itself: in the thirty days to 16 Dec 2026 the orchestrator never
// called `jev_plan_check` once, while a third of the waits it wrote (667 of
// 2,084) were added after planning, to correct it, and 54 queued tasks were
// held because the code moved under them. A tool nobody reaches for is not
// caution; advice that arrives with the answer is.
//
// It advises and nothing else. No answer here refuses a plan, adds a wait or
// changes an order; the lines go back to whoever planned, as material, and a
// wait they add is theirs to explain. Every reading is written down
// (`plans.jsonl`), and the flagged pairs go into the journal as
// `plan_checked`, so whether a flag came true later is a fold anybody can do
// (`planCheckScore` in `@tade/core`) rather than a verdict somebody owes.

/** How much of what an agent in a plan would be told is read, and how many paths beside it. */
export const PROMPT = 2_000
export const PATHS = 200

/**
 * The most pairs a plan is read for. Past it, pairs are narrowed by counting
 * (`pairsToRead`), and what was left is named — never refused, as the tool
 * once refused 171 pairs outright, and never read in silence.
 */
export const MOST_PAIRS = 15

/** One agent of a plan, as the reading takes it. */
export interface PlanAgent {
  name: string
  prompt: string
  touches: readonly string[]
  after: readonly string[]
  /** What was asked, where the prompt says something else: `beyond_request` reads one against the other. */
  asked?: string
  /** The brief it reads before it starts: `unnamed_work` reads the prompt with it. */
  context?: string
}

/** Two paths that would collide: the same file, or one inside the other. */
function overlaps(one: string, other: string): boolean {
  const a = one.replace(/\/+$/, '')
  const b = other.replace(/\/+$/, '')
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

/**
 * Which pairs could run at the same time, and which of those are read.
 * Counted, never asked: whether two lists of paths share one is arithmetic.
 *
 * Every pair that could run together is read while there are few enough. Past
 * `MOST_PAIRS`, only pairs whose `touches` overlap — the pairs where a
 * collision is already visible — and of those the first `MOST_PAIRS`; the rest
 * are counted as unread so the answer can say so.
 */
export function pairsToRead<T extends PlanAgent>(
  agents: readonly T[],
): { read: (readonly [T, T])[]; together: number } {
  const together = agents.flatMap((one, index) =>
    agents
      .slice(index + 1)
      .flatMap((other) =>
        one.after.includes(other.name) || other.after.includes(one.name)
          ? []
          : [[one, other] as const],
      ),
  )
  if (together.length <= MOST_PAIRS) return { read: together, together: together.length }
  const touching = together.filter(([one, other]) =>
    one.touches.some((path) => other.touches.some((theirs) => overlaps(path, theirs))),
  )
  return { read: touching.slice(0, MOST_PAIRS), together: together.length }
}

/** What a reading of a plan found. */
export interface PlanReading {
  pairs: { first: string; second: string; concerns: Record<string, number> }[]
  agents: { name: string; concerns: Record<string, number> }[]
  /** Before-start questions asked at plan time, by agent: what would hold its start. */
  starts: { name: string; concerns: Record<string, number> }[]
  /** Pairs that could run together and were not read, counted. */
  unread: number
  together: number
  version: string
}

function flagged(judged: Judgement, bar: (id: string) => number): Record<string, number> {
  return Object.fromEntries(
    Object.entries(judged.answers).flatMap(([id, answer]) =>
      answer.kind === 'yes-no' && answer.probability >= bar(id) ? [[id, answer.probability]] : [],
    ),
  )
}

/**
 * Read a plan: one request per pair that could run together (or as many as
 * the judge takes), one per agent, and — where `starts` is asked for — the
 * questions a start would be held on, asked now, while the plan can still be
 * changed for nothing. All asked at once: they are independent, and a plan's
 * answer is waited on.
 */
export async function readPlan(
  asking: Asking,
  input: {
    project: string
    agents: readonly PlanAgent[]
    changed?: readonly string[]
    report: number
    act: number
    starts?: boolean
    signal?: AbortSignal
    progress?: (text: string) => void
  },
): Promise<PlanReading> {
  const { agents, report } = input
  const state = {
    project: input.project,
    agents: agents.map((one) => ({
      name: one.name,
      will: shorten(one.prompt, PROMPT),
      touches: one.touches.slice(0, PATHS),
    })),
    changed: (input.changed ?? []).slice(0, PATHS),
  }
  const says = (one: PlanAgent) => shorten(one.prompt || one.name, PROMPT)
  const { read, together } = pairsToRead(agents)
  const atReport = () => report
  const pairs = read.map(async ([one, other]) => {
    input.progress?.(`${one.name} beside ${other.name}`)
    const judged = await asking.askAll(state, pairQuestions(says(one), says(other)), input.signal)
    return { first: one.name, second: other.name, concerns: flagged(judged, atReport) }
  })
  const each = agents.map(async (one) => {
    const judged = await asking.askAll(state, agentQuestions(says(one)), input.signal)
    return { name: one.name, concerns: flagged(judged, atReport) }
  })
  const starts = input.starts
    ? agents.map(async (one) => {
        const asked = one.asked?.trim() ?? ''
        const plan = asked !== '' && asked !== one.prompt.trim()
        const questions: Question[] = [
          UNNAMED_WORK,
          ...REQUEST_QUESTIONS.filter((question) => question.id in BEFORE_START),
          ...(plan ? [BEYOND_THE_REQUEST] : []),
        ]
        const judged = await asking.askAll(
          {
            said: one.prompt,
            task: one.name,
            project: input.project,
            ...(plan ? { asked } : {}),
            ...(one.context ? { context: shorten(one.context, 16_000) } : {}),
          },
          questions,
          input.signal,
        )
        // The bar a start is held at, not the bar a finding is reported at:
        // the same question, asked earlier, means the same thing.
        return { name: one.name, concerns: flagged(judged, (id) => startBar(id, input.act)) }
      })
    : []
  const [pairsRead, agentsRead, startsRead] = await Promise.all([
    Promise.all(pairs),
    Promise.all(each),
    Promise.all(starts),
  ])
  return {
    pairs: pairsRead,
    agents: agentsRead,
    starts: startsRead,
    unread: together - read.length,
    together,
    version: asking.version,
  }
}

const STARTS_SAY: Readonly<Record<string, string>> = BEFORE_START

/** A concern in a few words: its id and how sure. */
function concernsSaid(concerns: Record<string, number>): string {
  return Object.entries(concerns)
    .map(([id, probability]) => `${id} ${describe({ kind: 'yes-no', probability })}`)
    .join(', ')
}

/**
 * What a reading says, as lines a model reads beside the plan it kept. Quiet
 * when nothing stood out — one line — because advice on every plan that says
 * the same nothing is noise the next plan's advice is lost in.
 */
export function planLines(reading: PlanReading): string[] {
  const trouble = reading.pairs.filter((pair) => Object.keys(pair.concerns).length > 0)
  const risky = reading.agents.filter((one) => Object.keys(one.concerns).length > 0)
  const vague = reading.starts.filter((one) => Object.keys(one.concerns).length > 0)
  const unread =
    reading.unread > 0
      ? `${reading.unread} of ${reading.together} pairs that could run together were not read: only pairs whose touches overlap are, past ${MOST_PAIRS}.`
      : ''
  if (trouble.length === 0 && risky.length === 0 && vague.length === 0) {
    return [`Jev read the plan: nothing stood out.${unread ? ` ${unread}` : ''}`]
  }
  return [
    'Jev read the plan (advice only: nothing was refused, held or reordered):',
    ...trouble.map((pair) => `- ${pair.first} + ${pair.second}: ${concernsSaid(pair.concerns)}`),
    ...risky.map((one) => `- ${one.name}: ${concernsSaid(one.concerns)}`),
    ...vague.map(
      (one) =>
        `- ${one.name}'s brief: ${Object.keys(one.concerns)
          .map((id) => STARTS_SAY[id] ?? id)
          .join('; ')}`,
    ),
    ...(unread ? [unread] : []),
    'If one of these is real, add the wait or retell it with tade_queue_change, with why in your own words.',
  ]
}

/** The pairs a reading flagged, by task, for the journal (`plan_checked`). */
export function pairsOf(reading: PlanReading, taskOf: (name: string) => string): AdvisedPair[] {
  return reading.pairs
    .filter((pair) => Object.keys(pair.concerns).length > 0)
    .map((pair) => ({
      first: taskOf(pair.first),
      second: taskOf(pair.second),
      concerns: pair.concerns,
    }))
}

// ── The record ──────────────────────────────────────────────────────────────

const DIR = 'jev'
const FILE = 'plans.jsonl'

/** One plan, read once after it was kept. Evidence, never state: nothing reads it to decide. */
export interface PlanRecord {
  at: string
  project: string
  /** `plan` for a plan kept, `held` for queued work read again after the tree moved. */
  act: string
  agents: { task: string; prompt: string; touches: readonly string[]; after: readonly string[] }[]
  changed?: readonly string[]
  reading: PlanReading
  rubric: string
  requests: number
  cost_usd: number
}

/** The rubric a plan reading asks, as worded now, so a record says which exam it sat. */
export function planRubric(): string {
  return rubricOf([
    ...pairQuestions('a', 'b'),
    ...agentQuestions('a'),
    UNNAMED_WORK,
    ...REQUEST_QUESTIONS.filter((question) => question.id in BEFORE_START),
    BEYOND_THE_REQUEST,
  ])
}

/** Write one reading down. Never throws over a record: evidence is not the work. */
export function recordPlan(home: string, record: PlanRecord): void {
  try {
    mkdirSync(join(home, DIR), { recursive: true, mode: 0o700 })
    const path = join(home, DIR, FILE)
    appendFileSync(path, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    chmodSync(path, 0o600)
  } catch {
    // A record that cannot be written changes no plan.
  }
}

/** Every plan read, oldest first. A line that will not read is skipped. */
export function readPlans(home: string): PlanRecord[] {
  let raw: string
  try {
    raw = readFileSync(join(home, DIR, FILE), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return raw.split('\n').flatMap((text) => {
    if (text.trim() === '') return []
    try {
      const line = JSON.parse(text) as PlanRecord
      return line && typeof line === 'object' && typeof line.project === 'string' ? [line] : []
    } catch {
      return []
    }
  })
}
