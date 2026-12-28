import type { OpenFinding } from './loop.ts'
import { shorten } from './loop.ts'
import { barOf } from './questions.ts'

// What one project's verdicts have taught the reviewer, as arithmetic.
//
// A static bar (`RAISED`) is one guess for every repository, and the record
// said it was the wrong guess in most of them: 2,745 false positives against
// 492 confirmed in the thirty days to 27 Dec 2026, 15% precision, and 3,415
// orchestrator verdicts spent saying so. Three things are read out of those
// verdicts, per project, and nothing else:
//
//   · A bar of its own. A run of `RUN` false positives raises the question's
//     bar to just above the lowest probability in the run, and a confirmation
//     takes the newest raise back. Only ever above
//     `barOf`: what is learned can ask for more before saying something, never
//     less than the pack asks.
//   · Muted. A question under `MUTE_UNDER` precision over at least `MUTE_AFTER`
//     verdicts surfaces nothing in that project: it is still asked and its
//     answers recorded (`Review.held`), and it reaches nobody. On 27 Dec that
//     was did_what_was_asked, sniffed_capability (a Biome lint already),
//     sql_injection, secret_committed, unsafe_exec and shell_injection — about
//     1,300 of the month's false positives. It surfaces again once its
//     verdicts age out of `WINDOW_MS`, or once it is reworded under a new id.
//   · Counter-examples. A verdict's own sentence, written by the orchestrator
//     or a person citing what in the change decided it, goes back to the judge
//     with the next ask in that repository, so "in this repo, X was not a
//     missing test because Y" is something it reads rather than relearns.
//     Never an agent's account: that is the party being measured.
//
// No gate reads what a question surfaces beyond what `RAISED` already moves,
// and none of this is a reading: a judge never sets its own bar.

/** How far back a verdict is read: the thirty days the precision was measured over. */
export const WINDOW_MS = 30 * 86_400_000
/** False positives in a row, with no confirmation between, before a bar moves up. */
export const RUN = 3
/** Above the lowest probability of the run, by this much. */
export const STEP = 0.01
/** The highest a learned bar goes: muting is the other rule, and it is said. */
export const CEILING = 0.95
/** Precision under which a question stops surfacing... */
export const MUTE_UNDER = 0.05
/** ...once it has at least this many verdicts in the window. */
export const MUTE_AFTER = 50
/** The newest false positives per question handed back to the judge. */
export const EXAMPLES_PER_QUESTION = 3
/** One verdict's sentence, at most, as the judge is handed it. */
export const EXAMPLE_CHARS = 300

export interface Learned {
  /** A learned bar per question, before `barOf` is put beside it. */
  bars: Readonly<Record<string, number>>
  /** The questions that surface nothing here, with the counts that muted them. */
  muted: Readonly<Record<string, { confirmed: number; judged: number }>>
  /** False positives somebody judged here, newest first per question. */
  examples: readonly { question: string; text: string }[]
}

export const NOTHING_LEARNED: Learned = { bars: {}, muted: {}, examples: [] }

/** What a project's verdicts in the window say about each question. Pure: findings in, bars out. */
export function learnedOf(findings: readonly OpenFinding[], project: string, now: number): Learned {
  const judged = new Map<string, { at: number; finding: OpenFinding }[]>()
  for (const finding of findings) {
    if (finding.project !== project || !finding.verdict) continue
    const at = Date.parse(finding.verdict.at)
    if (!Number.isFinite(at) || now - at > WINDOW_MS || at > now) continue
    const ones = judged.get(finding.question) ?? []
    ones.push({ at, finding })
    judged.set(finding.question, ones)
  }
  const bars: Record<string, number> = {}
  const muted: Record<string, { confirmed: number; judged: number }> = {}
  const examples: { question: string; text: string }[] = []
  for (const [question, ones] of judged) {
    ones.sort((a, b) => a.at - b.at)
    // Each run of false positives is one raise, and a confirmation takes the
    // newest back: the bar comes down one step at a time, never below the pack's.
    const raises: number[] = []
    let run: number[] = []
    let confirmed = 0
    for (const { finding } of ones) {
      if (finding.verdict?.was === 'confirmed') {
        confirmed += 1
        run = []
        raises.pop()
        continue
      }
      run.push(finding.probability)
      if (run.length >= RUN) {
        const at = Math.min(CEILING, Math.min(...run) + STEP)
        if (at > (raises.at(-1) ?? 0)) raises.push(at)
        run = []
      }
    }
    const bar = raises.at(-1) ?? 0
    if (bar > 0) bars[question] = bar
    if (ones.length >= MUTE_AFTER && confirmed / ones.length < MUTE_UNDER) {
      muted[question] = { confirmed, judged: ones.length }
    }
    for (const { finding } of ones
      .filter((one) => one.finding.verdict?.was === 'false positive')
      .slice(-EXAMPLES_PER_QUESTION)
      .reverse()) {
      const said = shorten(finding.verdict?.said ?? '', EXAMPLE_CHARS)
      if (!said) continue
      const about = finding.file ? ` about ${finding.file}` : ''
      examples.push({ question, text: `${question} was judged a false positive${about}: ${said}` })
    }
  }
  return { bars, muted, examples }
}

/** The bar a question has to reach here: the pack's, or what was learned if that is higher. */
export function learnedBar(question: string, report: number, learned: Learned): number {
  return Math.max(barOf(question, report), learned.bars[question] ?? 0)
}

/** Whether an answer reaches anybody here. A muted question never does, whatever it answered. */
export function surfaces(
  question: string,
  probability: number,
  report: number,
  learned: Learned,
): boolean {
  if (learned.muted[question]) return false
  return probability >= learnedBar(question, report, learned)
}

/** The counter-examples for the questions being asked, as the judge's state carries them. */
export function examplesFor(learned: Learned, asked: readonly string[]): string[] {
  return learned.examples.filter((one) => asked.includes(one.question)).map((one) => one.text)
}

/**
 * What was learned, in words, or null where nothing was: a question that went
 * quiet is said rather than left to look like one that found nothing.
 */
export function learnedSaid(project: string, report: number, learned: Learned): string | null {
  const muted = Object.entries(learned.muted).map(
    ([question, { confirmed, judged }]) => `${question} (${confirmed} of ${judged} confirmed)`,
  )
  const raised = Object.keys(learned.bars)
    .filter((question) => !learned.muted[question])
    .filter((question) => learnedBar(question, report, learned) > barOf(question, report))
    .sort()
    .map((question) => `${question} ${learnedBar(question, report, learned).toFixed(2)}`)
  if (muted.length === 0 && raised.length === 0) return null
  return [
    `In ${project}, from its verdicts of the last 30 days:`,
    muted.length > 0
      ? ` muted — still asked and recorded, reaching nobody — ${muted.join(', ')};`
      : '',
    raised.length > 0
      ? ` a bar of their own, raised by false positives, ${raised.join(', ')}.`
      : '',
  ]
    .join('')
    .replace(/;$/, '.')
}
