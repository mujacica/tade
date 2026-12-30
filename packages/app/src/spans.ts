import { LINE_SPANS_MOST, SPAN_KINDS } from '@tade/protocol/spans'
import { spanRuns } from './highlight.ts'

// Code coloured as the window colours it, said as places rather than escapes: what `tade/1`'s
// `spans` and the away view's own reads carry (`@tade/protocol`'s `spans.ts`), made with the very
// highlighter the file viewer paints with (`highlight.ts`), so a phone, the Mac and the page draw
// the tokens the TUI draws. Pure.

const KIND_AT = new Map<string, number>(SPAN_KINDS.map((kind, at) => [kind, at]))

/** One line's runs as the wire says them: `[from, to, kind, …]`, a kind it has no index for left plain. */
function flat(runs: readonly (readonly [number, number, string])[]): number[] {
  const out: number[] = []
  for (const [from, to, kind] of runs) {
    const at = KIND_AT.get(kind)
    if (at === undefined) continue
    if (out.length >= LINE_SPANS_MOST * 3) break
    out.push(from, to, at)
  }
  return out
}

/**
 * The longest line that is coloured; a longer one is plain. highlight.js is slow past it out of
 * all proportion — one line of 16,000 letters took 1.8 s and 70,000 over a minute on an M-series
 * Mac — and a device asks for whatever file it likes, so a minified bundle must not hold a read.
 */
export const COLOURED_LINE_MOST = 2_000

/**
 * Each of these lines' colours, one for one, coloured as one text in `language` — null where the
 * language is one nobody here colours, so nothing is sent rather than a list of empty lines. A
 * line past `COLOURED_LINE_MOST` stands in the text as an empty one, and is plain.
 */
export function linesSpans(lines: readonly string[], language: string | null): number[][] | null {
  if (language === null || lines.length === 0) return null
  const long = (line: string) => line.length > COLOURED_LINE_MOST
  const runs = spanRuns(lines.map((line) => (long(line) ? '' : line)).join('\n'), language)
  if (runs === null) return null
  return lines.map((line, at) => (long(line) ? [] : flat(runs[at] ?? [])))
}

/** A line of a diff as it is coloured: which side it is on, and its words, or null where they were withheld. */
export interface DiffLineWords {
  kind: 'add' | 'del' | 'same'
  text: string | null
}

/**
 * Each line of a diff's colours, one for one: what is there now (the lines the same and the lines
 * put in) coloured as one text, and what was there (the same and the lines taken out) as another —
 * as the TUI's inline Changes view colours the file and its gone lines. A withheld line is plain,
 * and stands in the text as an empty line so the lines either side of it keep their places.
 */
export function diffSpans(
  lines: readonly DiffLineWords[],
  language: string | null,
): number[][] | null {
  if (language === null || lines.length === 0) return null
  const side = (kinds: ReadonlySet<string>) => {
    const at: number[] = []
    const words: string[] = []
    lines.forEach((line, n) => {
      if (!kinds.has(line.kind)) return
      at.push(n)
      words.push(line.text ?? '')
    })
    return { at, spans: words.length === 0 ? [] : linesSpans(words, language) }
  }
  const now = side(new Set(['same', 'add']))
  const old = side(new Set(['same', 'del']))
  if (now.spans === null || old.spans === null) return null
  const out: number[][] = lines.map(() => [])
  // What is there now is coloured as the new file; what was taken out as the old one's.
  for (const [{ at, spans }, kind] of [
    [now, 'add'],
    [old, 'del'],
  ] as const)
    at.forEach((n, i) => {
      const line = lines[n]
      if (line === undefined || line.text === null) return
      if (line.kind === kind || (kind === 'add' && line.kind === 'same')) out[n] = spans?.[i] ?? []
    })
  return out
}

/** How many bytes a value is once it rides in a frame: as `readHere` measures a body. */
export const framed = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(JSON.stringify(value))).length

/**
 * As many lines' colours as fit: `spans` one for one with an answer's lines, kept from the top
 * while the answer with them still fits `most` bytes in a frame (`base` is its size with none),
 * and the lines past that drawn plain. A list of numbers is never escaped, so a line costs its
 * own numbers and `each` around them: 3 for a list's brackets and comma, more where every line
 * names the field again. Null where not even the first line's fit, so nothing is sent.
 */
export function spansThatFit(
  spans: readonly number[][],
  base: number,
  most: number,
  each = 3,
): number[][] | null {
  // Every line's empty list, and the field's own name and brackets.
  let used = base + spans.length * each + 16
  const out: number[][] = []
  for (const one of spans) {
    const cost = JSON.stringify(one).length - 2
    if (used + cost > most) break
    used += cost
    out.push(one)
  }
  if (out.length === 0 && spans.some((one) => one.length > 0)) return null
  while (out.length < spans.length) out.push([])
  return out
}
