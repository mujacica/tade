import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Answered } from './answer.ts'
import { jsonLines } from './lines.ts'

// What was answered, kept so *Correct this* can name the answer it corrects
// and the evals and the desk can read what answers cost. One line per answer,
// append-only, in the asker's own folder (`users/<id>/answers.jsonl` on a
// server), because a question is a person's own words and must go with them
// on export and erasure — never in the journal, which holds no text.
//
// A bad line is skipped, as a note's is: one torn write never hides the rest.

export interface AnswerRecord {
  id: string
  /** When, ms. */
  at: number
  question: string
  scope: string[]
  kind: Answered['kind']
  heads?: Record<string, string>
  /** What it cited, where it was read. */
  sources?: string[]
  p?: number | null
  escalated?: boolean
  model?: string
  usd: number
  whole: boolean
  /** The project it was asked about, where one was named. */
  project?: string
}

/** A new answer's id: `a_` and eight characters, short enough to say. */
export function answerId(): string {
  return `a_${randomBytes(6)
    .toString('base64url')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8)
    .padEnd(8, '0')}`
}

/** An answer as it is kept. */
export function recordOf(
  answered: Answered,
  id: string,
  at: number,
  scope: readonly string[],
  project?: string,
): AnswerRecord {
  return {
    id,
    at,
    question: answered.question,
    scope: [...scope],
    kind: answered.kind,
    ...(answered.kind === 'answered'
      ? {
          heads: answered.heads,
          sources: answered.sources,
          p: answered.p,
          escalated: answered.escalated,
          model: answered.model,
        }
      : {}),
    usd: answered.usd,
    whole: answered.whole,
    ...(project ? { project } : {}),
  }
}

export async function keepAnswer(file: string, record: AnswerRecord): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
}

/** Every answer kept in a file, oldest first; none where there is no file. */
export async function readAnswers(file: string): Promise<AnswerRecord[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: AnswerRecord[] = []
  for (const value of jsonLines(text).values) {
    const one = value as AnswerRecord
    if (typeof one?.id === 'string' && typeof one.question === 'string') out.push(one)
  }
  return out
}

/** One answer by its id. */
export async function findAnswer(file: string, id: string): Promise<AnswerRecord | null> {
  return (await readAnswers(file)).find((one) => one.id === id) ?? null
}
