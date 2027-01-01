import type { CheckState } from '@tade/checks-core'

// What a gate's run came to, and how that is said: a check row, a finding for
// the Inbox, a note for the agent. Pure.
//
// **It only ever adds caution.** There is no answer here that is `passed`: a
// run where every point was graded done is `skipped` with a summary saying it
// found nothing — a look, never an approval, so nothing anybody reads as green
// came from the gate's own say (design §2.6). A run with anything not done or
// looking wrong is `failed`, and one that could not look is `cancelled` with
// why — `unknown` to everything that reads checks, which is what it is.
//
// **Only what was seen holds a task** (`seenIn`). A point is not done or looks
// wrong where a picture of this run shows it, or the page the checker opened
// itself; a grade read out of file names, or off a screen nobody photographed,
// is one it can't tell. 58 of the first 65 reds named their picture, and the
// rest were guesses ("only a CSS file changed") or a probability of Jev's.

/** The four answers a point can have, and never "approved". */
export const GRADES = ['done', 'not done', 'looks wrong', "can't tell"] as const
export type Grade = (typeof GRADES)[number]

/** One point of the ask, as the checker graded it, with what it saw. */
export interface Point {
  id: string
  /** The point, in the ask's own words where it could. */
  point: string
  grade: Grade
  /** What it saw: a screen, a measurement, a line. Never empty — a grade with nothing behind it is not written. */
  evidence: string
  /** The screenshot it is about, by file name in the run's folder, where it named one. */
  shot?: string
}

/** What the checker answered, read; null where it is not that shape. */
export function pointsOf(said: unknown): Point[] | null {
  const list = (said as { points?: unknown } | null)?.points
  if (!Array.isArray(list)) return null
  const out: Point[] = []
  for (const [at, one] of list.entries()) {
    if (typeof one !== 'object' || one === null) continue
    const it = one as Record<string, unknown>
    const grade = gradeOf(it.grade)
    const evidence = typeof it.evidence === 'string' ? it.evidence.trim() : ''
    // A grade with nothing behind it is not a grade (design §2.5): it is said
    // as one that could not be told, with why.
    out.push({
      id: typeof it.id === 'string' && it.id.trim() !== '' ? it.id.trim() : `p${at + 1}`,
      point: typeof it.point === 'string' ? it.point.trim() : '',
      grade: evidence === '' ? "can't tell" : (grade ?? "can't tell"),
      evidence: evidence === '' ? 'the checker gave no evidence for this grade' : evidence,
      ...(typeof it.shot === 'string' && it.shot.trim() !== '' ? { shot: it.shot.trim() } : {}),
    })
  }
  return out
}

/**
 * The points, held to what this run could see: one graded not done or looking
 * wrong that names none of its pictures, nor a page under the address the
 * checker had open, can't be told. Asked once, as the run is judged: a verdict
 * read back is as it was written.
 */
export function seenIn(
  points: readonly Point[],
  shots: readonly string[],
  preview: string | null,
): Point[] {
  return points.map((one) => {
    if (one.grade !== 'not done' && one.grade !== 'looks wrong') return one
    const said = one.shot ?? ''
    // The longest first: `a-phone.png` is also the end of `aa-phone.png`.
    const files = [...shots].sort((a, b) => b.length - a.length)
    const shot =
      files.find((file) => said.includes(stem(file))) ??
      // Named in what it saw rather than in its place: by the whole file name, or one no word is.
      files.find((file) => one.evidence.includes(stem(file).includes('-') ? stem(file) : file))
    if (shot) return { ...one, shot }
    if (preview && [said, ...one.evidence.split(/[\s,;()]+/)].some((at) => opened(at, preview)))
      return one
    const { shot: _none, ...kept } = one
    return {
      ...kept,
      grade: "can't tell",
      evidence: `no picture of this run was named for it, so it is not held against the work (the checker said ${one.grade}): ${one.evidence}`,
    }
  })
}

const stem = (file: string): string => file.replace(/\.\w+$/, '')

/** Whether what was named is a page of the preview's own origin. */
function opened(said: string, preview: string): boolean {
  return URL.canParse(said) && URL.canParse(preview)
    ? new URL(said).origin === new URL(preview).origin
    : false
}

function gradeOf(value: unknown): Grade | null {
  const said = typeof value === 'string' ? value.trim().toLowerCase().replace(/’/g, "'") : ''
  if (said === 'cannot tell' || said === 'can not tell') return "can't tell"
  return (GRADES as readonly string[]).includes(said) ? (said as Grade) : null
}

/** The JSON object in what a model printed, or null: it may say something around it. */
export function jsonIn(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/** The points that want somebody: not done, or done and looking wrong. */
export function wanting(points: readonly Point[]): Point[] {
  return points.filter((one) => one.grade === 'not done' || one.grade === 'looks wrong')
}

/** A count of each grade, in the order they are said. */
export function tally(points: readonly Point[]): string {
  const parts = GRADES.map((grade) => {
    const n = points.filter((one) => one.grade === grade).length
    return n > 0 ? `${n} ${grade}` : ''
  }).filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : 'no points graded'
}

/** What one run's check row says: never `passed`. */
export function checkOf(
  points: readonly Point[] | null,
  why: string | null,
): {
  state: CheckState
  summary: string
} {
  if (points === null) return { state: 'cancelled', summary: why ?? 'it could not look' }
  const want = wanting(points)
  if (want.length > 0) return { state: 'failed', summary: tally(points) }
  // Nothing found is a look, never an approval: `skipped`, said as such.
  return { state: 'skipped', summary: `${tally(points)}: nothing found, which is not an approval` }
}

/** Every failing point overruled, with the sentences: a second row at the same commit, red kept in the record. */
export function overruledCheck(
  points: readonly Point[],
  overrules: readonly { point: string; said: string; decided?: 'orchestrator' | 'person' }[],
): { state: CheckState; summary: string } | null {
  const want = wanting(points)
  if (want.length === 0) return null
  const left = want.filter((one) => !overrules.some((said) => said.point === one.id))
  if (left.length > 0) return null
  const who = [...new Set(overrules.flatMap((one) => (one.decided ? [one.decided] : [])))].sort()
  const by = who.length > 0 ? ` by the ${who.join(' and the ')}` : ''
  return {
    state: 'skipped',
    summary: `${want.length} overruled${by}: ${overrules.map((one) => `${one.point} — ${one.said}`).join('; ')}`,
  }
}

/** The lines read about a run: each wanting point, with what was seen. */
export function wantingLines(points: readonly Point[]): string[] {
  return wanting(points).map(
    (one) =>
      `- **${one.grade}** — ${one.point || one.id}: ${one.evidence}${one.shot ? ` (${one.shot})` : ''}`,
  )
}

/** What a run's agent is told, if it is still there: short, and material rather than an order. */
export function noteFor(task: string, points: readonly Point[], folder: string): string {
  const want = wanting(points)
  return [
    `Tade's done-gate looked at ${task} against what was asked and found ${tally(points)}.`,
    ...want.map((one) => `- ${one.grade}: ${one.point || one.id} — ${one.evidence}`),
    `The screenshots and the whole verdict are in ${folder}. This is a second look, not an instruction: weigh it, and say what you make of it.`,
  ].join('\n')
}
