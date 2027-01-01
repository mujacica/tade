import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { TadeEvent } from '@tade/core'

// The few journal lines the gate reads, without parsing the rest.
//
// The journal is hundreds of megabytes on a machine that has worked for a
// month (392 MB here on 24 Dec 2026), and a look on a clock that parsed all of
// it would be the window's heaviest thing — Jev's record says what that cost.
// So the lines are picked by a piece of their text before anything is parsed,
// and read once: the first look reads the file through (about three seconds
// here), and every look after reads only what was appended since. A line that
// will not parse is skipped, never thrown over.

/** The kinds of line kept, by the text every one of them has. */
export const KEPT = [
  'task_done',
  'task_created',
  'person_answered',
  'plan_said',
  // The person's own words and presses, and what they handed over: whose a decision was (`decide.ts`).
  'said',
  'question_answered',
  'document_triaged',
  // Read by the look at documents (`@tade/extension-design`), which shares this reader.
  'document_ready',
  'inbox_handed',
] as const
const PIECES = KEPT.map((type) => `"type":"${type}"`)

/** Where a home's journal is. */
export const journalPath = (home: string): string => join(home, 'events.jsonl')

/** What has been read of one home's journal, and how far. */
export interface Read {
  home: string
  to: number
  lines: TadeEvent[]
}

const reads = new Map<string, Read>()

/** The kept lines of a home's journal, caught up to its end now. */
export async function journalLines(home: string): Promise<readonly TadeEvent[]> {
  const was = reads.get(home) ?? { home, to: 0, lines: [] }
  let size: number
  try {
    size = (await stat(journalPath(home))).size
  } catch (err) {
    // No journal yet is a journal with nothing in it; anything else is said.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  // Shorter than where the last read got to: it is not the file that was read.
  const fresh = size < was.to
  const from = fresh ? 0 : was.to
  const lines = fresh ? [] : was.lines
  if (from < size) {
    const { events, to } = await matching(journalPath(home), from, size)
    lines.push(...events)
    reads.set(home, { home, to, lines })
  } else reads.set(home, { home, to: from, lines })
  return reads.get(home)?.lines ?? []
}

/** Forget what was read: for a test that writes a journal again under the same home. */
export function forgetJournals(): void {
  reads.clear()
}

/** The kept lines between two offsets, and where the last whole line ended. */
async function matching(
  path: string,
  start: number,
  end: number,
): Promise<{ events: TadeEvent[]; to: number }> {
  const out: TadeEvent[] = []
  let to = start
  // Up to the last newline only: a line still being written is read again,
  // whole, by the next look.
  const whole = await lastNewline(path, start, end)
  if (whole <= start) return { events: out, to: start }
  const stream = createReadStream(path, { encoding: 'utf8', start, end: whole - 1 })
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      to += Buffer.byteLength(line, 'utf8') + 1
      if (!PIECES.some((piece) => line.includes(piece))) continue
      try {
        out.push(JSON.parse(line) as TadeEvent)
      } catch (err) {
        // A torn line after a crash is not a line anybody wrote whole.
        if (!(err instanceof SyntaxError)) throw err
      }
    }
  } finally {
    stream.destroy()
  }
  return { events: out, to: Math.min(to, whole) }
}

/** Just past the last newline between two offsets, or `start` where there is none. */
async function lastNewline(path: string, start: number, end: number): Promise<number> {
  const handle = await open(path, 'r')
  try {
    const step = 64 * 1024
    for (let at = end; at > start; at -= step) {
      const from = Math.max(start, at - step)
      const buf = Buffer.alloc(at - from)
      await handle.read(buf, 0, buf.length, from)
      const nl = buf.lastIndexOf(0x0a)
      if (nl >= 0) return from + nl + 1
    }
    return start
  } finally {
    await handle.close()
  }
}
