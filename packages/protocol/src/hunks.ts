import { z } from 'zod'
import { LineSpans, SpanLanguage } from './spans.ts'

// One file's diff as hunks, as `tade/1` reads them (`place.ts`'s `hunks`
// read): what a phone's Changes tab draws under a file it opened — each hunk's
// header and its lines, added, removed or the same, with the numbers each
// side counts them at — made by the machine that holds the work, out of the
// very diff its own side reads (the window's `diffAt`, `git diff` from where
// the task branched, a file git never heard of all new), with git's own
// options only (no external diff, no textconv: nothing a checkout names runs).
//
// **Bounded, never paged**: at most `HUNK_LINES_MOST` lines and
// `HUNK_BYTES_MOST` bytes of JSON, from the top of the file's diff, and `more`
// says there was more. A line longer than `HUNK_LINE_MOST` characters is cut,
// and says how much of it was not sent.
//
// **A line that looks like it holds a key is never sent**: anything the
// machine's own cleaning would change (`cleanPiece`, a key it knows, a shape a
// key has, a private key's block) is withheld whole — its kind and its place
// are kept, so the numbers stay right, and its words are null.

/** The most lines of one file's diff one `hunks` read answers. */
export const HUNK_LINES_MOST = 400

/** The most bytes of JSON one `hunks` read answers: well inside a frame and a glance's budget. */
export const HUNK_BYTES_MOST = 32 * 1024

/** The most characters of one line one answer carries; the rest is counted (`HunkLine.cut`). */
export const HUNK_LINE_MOST = 400

/** The most of a hunk's header (`@@ -88,9 +88,16 @@ export async function sendAll(`). */
export const HUNK_HEADER_MOST = 300

/** How much of git's answer is read before it is cut: a generated file's diff is as long as the file. */
export const HUNK_READ_MOST = 256 * 1024

/** One line of a hunk: added, removed or the same, and its words, or null where they are withheld. */
export const HunkLine = z.strictObject({
  kind: z.enum(['add', 'del', 'same']),
  /** Its words, without git's mark; null where they looked like they hold a key, and were not sent. */
  text: z.string().max(HUNK_LINE_MOST).nullable(),
  /** How many of its characters were not sent, where it was longer than `HUNK_LINE_MOST`. */
  cut: z.int().positive().optional(),
  /** Its colours, as the TUI colours the file it is in, to a device whose hello says `spans`. */
  spans: LineSpans.optional(),
})
export type HunkLine = z.infer<typeof HunkLine>

/** One hunk: where it starts on each side, its header as git wrote it, and its lines. */
export const Hunk = z.strictObject({
  header: z.string().max(HUNK_HEADER_MOST),
  /** The first line it counts on the side before, and on the side after. */
  oldStart: z.int().nonnegative(),
  newStart: z.int().nonnegative(),
  lines: z.array(HunkLine).max(HUNK_LINES_MOST),
})
export type Hunk = z.infer<typeof Hunk>

/** A `hunks` read's answer: the file, its hunks from the top, or why there are none to say. */
export const HunksSaid = z.strictObject({
  path: z.string().max(1_000),
  /** What it was called before, where it was renamed and the read named it. */
  was: z.string().max(1_000).nullable(),
  hunks: z.array(Hunk).max(HUNK_LINES_MOST),
  /** Git said it is not text: there are no lines to draw. */
  binary: z.boolean(),
  /** There was more of its diff than these, which is read at the machine. */
  more: z.boolean(),
  /** How many lines were withheld because they looked like they hold a key. */
  withheld: z.int().nonnegative(),
  /** Why nothing could be said, in words; null where the hunks are the answer, empty or not. */
  why: z.string().max(300).nullable(),
  /** The language its lines were coloured as, to a device whose hello says `spans`. */
  language: SpanLanguage.optional(),
})
export type HunksSaid = z.infer<typeof HunksSaid>

/** An answer that says there is nothing, and why. */
export function noHunks(path: string, was: string | null, why: string): HunksSaid {
  return { path, was, hunks: [], binary: false, more: false, withheld: 0, why: why.slice(0, 300) }
}

const HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

const bytes = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length

/**
 * A unified diff of one file as hunks, bounded. `clean` is the machine's own
 * cleaning of a text (`cleanPiece`'s): it must keep every line, and a line it
 * changes is withheld. `shown` is what else a kept line's words go through
 * (where the machine keeps things, shortened). `cut` says the diff was read
 * only so far, so its last line may be cut short and there is more.
 */
export function hunksFrom(
  diff: string,
  of: { path: string; was: string | null; cut: boolean },
  clean: (text: string) => string,
  shown: (words: string) => string = (words) => words,
): HunksSaid {
  // Every carriage return out and a tab as two spaces, as the cleaning reads a row (it asks
  // git for no colour; anything else not text is the cleaning's to take out, and withholds the line).
  let text = diff.replace(/\r\n?/g, '\n').replace(/\t/g, '  ')
  if (of.cut) {
    // A diff read only so far ends in a line cut short: not a line.
    const end = text.lastIndexOf('\n')
    text = end < 0 ? '' : text.slice(0, end + 1)
  }
  const rows = text.split('\n')
  if (rows.at(-1) === '') rows.pop()
  const cleaned = clean(rows.join('\n')).split('\n')
  const kept = cleaned.length === rows.length
  const out: HunksSaid = { ...noHunks(of.path, of.was, ''), why: null, more: of.cut }
  if (rows.some((row) => /^Binary files .* differ$/.test(row) || row === 'GIT binary patch'))
    return { ...out, binary: true, more: false }
  let lines = 0
  let current: Hunk | null = null
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at] ?? ''
    const header = HEADER.exec(row)
    if (header) {
      if (lines >= HUNK_LINES_MOST) {
        out.more = true
        break
      }
      current = {
        header: row.slice(0, HUNK_HEADER_MOST),
        oldStart: Number(header[1]),
        newStart: Number(header[2]),
        lines: [],
      }
      out.hunks.push(current)
      continue
    }
    if (current === null) continue
    const mark = row[0]
    const kind = mark === '+' ? 'add' : mark === '-' ? 'del' : mark === ' ' ? 'same' : null
    // `\ No newline at end of file` and anything else git says between lines.
    if (kind === null) continue
    if (lines >= HUNK_LINES_MOST) {
      out.more = true
      break
    }
    const words = shown(row.slice(1))
    // Withheld whole where the cleaning would change anything of it, or could not keep the lines.
    const secret = !kept || cleaned[at] !== row
    const line: HunkLine = secret
      ? { kind, text: null }
      : words.length > HUNK_LINE_MOST
        ? { kind, text: words.slice(0, HUNK_LINE_MOST), cut: words.length - HUNK_LINE_MOST }
        : { kind, text: words }
    current.lines.push(line)
    if (secret) out.withheld += 1
    lines += 1
    // Past the bytes a read carries: this line goes again, and the answer says there is more.
    if (bytes(out) > HUNK_BYTES_MOST) {
      current.lines.pop()
      if (secret) out.withheld -= 1
      if (current.lines.length === 0) out.hunks.pop()
      out.more = true
      break
    }
  }
  return out
}
