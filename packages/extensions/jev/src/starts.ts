import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { narrowSync } from '@tade/core/private'

// The record of every start Jev read before the orchestrator started an agent:
// what it read, what every question answered, and whether that held the start.
//
// A held start is thrown back to the orchestrator as "not started: …" and is
// then nowhere — no agent, no run, no line in the journal — and the request it
// read dies with the orchestrator's turn and the context file with its task.
// Counting what those holds were worth (11–14 Dec 2026) took reading the
// orchestrator's own transcripts back. So, like `reviews.jsonl`, it is kept
// here: the words as they were read, every answer including the ones that did
// not hold, and the version and questions that gave them — the starts let
// through too, or nobody can ask what a lower bar would have held.
//
// Evidence, never state: nothing reads this to decide anything, and deleting
// it changes no hold.

const DIR = 'jev'
const FILE = 'starts.jsonl'

/** One start, read once before its agent would have been started. */
export interface StartReading {
  at: string
  project: string
  task: string
  /** What its agent would be told, the task's own words where they differ, and its context file as read. */
  read: { said: string; asked?: string; context?: string; context_cut?: string }
  /** The version that answered. */
  version: string
  /** The questions it answered, as worded then (`rubricOf`). */
  rubric: string
  /** Every question's answer, not only the ones that held. */
  answers: Record<string, number>
  /** The questions that held it, empty for a start let through. */
  held: string[]
  /** What whoever asked for it was told, or null where it started. */
  wait: string | null
  requests: number
  cost_usd: number
}

function pathOf(home: string): string {
  return join(home, DIR, FILE)
}

/** Write one start down. Never throws over a record: evidence is not the work. */
export function recordStart(home: string, start: StartReading): void {
  try {
    mkdirSync(join(home, DIR), { recursive: true, mode: 0o700 })
    const path = pathOf(home)
    appendFileSync(path, `${JSON.stringify(start)}\n`, { mode: 0o600 })
    narrowSync(path)
  } catch {
    // A record that cannot be written is not a reason to hold, or not hold, a start.
  }
}

/** Every start read, oldest first. A line that will not read is skipped, never thrown over. */
export function readStarts(home: string): StartReading[] {
  let raw: string
  try {
    raw = readFileSync(pathOf(home), 'utf8')
  } catch (err) {
    // Nothing read yet is the normal case; a file that is there and will not read is not.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const starts: StartReading[] = []
  for (const text of raw.split('\n')) {
    if (text.trim() === '') continue
    let line: Partial<StartReading>
    try {
      line = JSON.parse(text) as Partial<StartReading>
    } catch {
      continue
    }
    if (!line || typeof line !== 'object' || typeof line.task !== 'string') continue
    starts.push({
      at: String(line.at ?? ''),
      project: String(line.project ?? ''),
      task: line.task,
      read: { said: '', ...(line.read ?? {}) },
      version: String(line.version ?? ''),
      rubric: String(line.rubric ?? ''),
      answers: { ...(line.answers ?? {}) },
      held: Array.isArray(line.held) ? line.held.map(String) : [],
      wait: typeof line.wait === 'string' ? line.wait : null,
      requests: Number(line.requests ?? 0),
      cost_usd: Number(line.cost_usd ?? 0),
    })
  }
  return starts
}
