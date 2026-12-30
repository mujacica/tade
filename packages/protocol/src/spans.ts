import { z } from 'zod'

// Code coloured as the TUI colours it, as `tade/1` carries it (capability `spans`): the machine
// that holds the file runs **the TUI's own highlighter** (`@tade/app`'s `highlight.ts`, highlight.js
// with the languages it names) and says, for each line it sends, where each kind of token starts
// and ends — so the away view, a phone and the Mac draw the very colours the window does, and no
// device carries a highlighter of its own (none on away's first visit, none in the app).
//
// **A line's spans are a flat list of whole numbers**, three a span: `[from, to, kind, …]` —
// `from` and `to` in UTF-16 code units of that line's own words (as JavaScript and `NSString`
// count them), `to` past the last; `kind` an index into `SPAN_KINDS`. In order, never
// overlapping; a stretch no span covers is plain. A kind a device does not know (a later Tade
// added it) is drawn plain: colour is decoration, never a reason to fail.
//
// **Only to a device whose hello says `spans`**: the answers are strict, so `spans` and
// `language` are taken off for any other one in one place (`spansToldTo`), and an older device
// reads the very answer it always did.

/**
 * The kinds of token a span may be, by index: append only, since a device keeps the index. The
 * TUI's own (`highlight.ts`'s `TOKENS`), in its order; held equal by `app/test/spans.test.ts`.
 */
export const SPAN_KINDS = [
  'keyword',
  'built_in',
  'type',
  'literal',
  'number',
  'string',
  'regexp',
  'subst',
  'symbol',
  'class',
  'function',
  'title',
  'params',
  'comment',
  'doctag',
  'meta',
  'section',
  'tag',
  'name',
  'attr',
  'attribute',
  'variable',
  'template-variable',
  'template-tag',
  'bullet',
  'code',
  'emphasis',
  'strong',
  'link',
  'quote',
  'selector',
  'selector-tag',
  'selector-id',
  'selector-class',
  'selector-attr',
  'selector-pseudo',
  'property',
  'addition',
  'deletion',
] as const
export type SpanKind = (typeof SPAN_KINDS)[number]

/** How a kind looks: its ink on a dark ground and on a light one (null keeps the text's), and its style. */
export interface SpanLook {
  dark: string | null
  light: string | null
  italic?: true
  bold?: true
  underline?: true
}

/**
 * What each kind looks like, in a device's two themes: **the TUI's palette as its skin derives it**
 * for the away view's own grounds (`--bg`, `#16171a` dark and `#fafafb` light, its text `#ececef`
 * and `#17181c`) — on a dark ground the designed xterm colour itself, on a light one the same hue
 * darkened until it reads (`skin.ts`'s `derived`). Held equal to the skin by `app/test/spans.test.ts`,
 * so a device's colours move when the window's do.
 */
export const SPAN_LOOKS: Record<SpanKind, SpanLook> = {
  keyword: { dark: '#d787d7', light: '#985f98' },
  built_in: { dark: '#d7875f', light: '#a16547' },
  type: { dark: '#ffaf87', light: '#976850' },
  literal: { dark: '#d7875f', light: '#a16547' },
  number: { dark: '#d7af5f', light: '#8a703d' },
  string: { dark: '#87d787', light: '#4f7e4f' },
  regexp: { dark: '#d7af87', light: '#896f56' },
  subst: { dark: '#cbcbce', light: '#38393c' },
  symbol: { dark: '#d7af5f', light: '#8a703d' },
  class: { dark: '#ffaf87', light: '#976850' },
  function: { dark: '#cbcbce', light: '#38393c' },
  title: { dark: '#5fd7d7', light: '#387e7e' },
  params: { dark: '#cbcbce', light: '#38393c' },
  comment: { dark: '#909093', light: '#636467', italic: true },
  doctag: { dark: '#909093', light: '#636467', bold: true },
  meta: { dark: '#87afd7', light: '#5b7691' },
  section: { dark: '#5fd7d7', light: '#387e7e', bold: true },
  tag: { dark: '#5fd7ff', light: '#377c93' },
  name: { dark: '#5fd7ff', light: '#377c93' },
  attr: { dark: '#87afd7', light: '#5b7691' },
  attribute: { dark: '#87afd7', light: '#5b7691' },
  variable: { dark: '#cbcbce', light: '#38393c' },
  'template-variable': { dark: '#ffaf87', light: '#976850' },
  'template-tag': { dark: '#d787d7', light: '#985f98' },
  bullet: { dark: '#d7af5f', light: '#8a703d' },
  code: { dark: '#87d787', light: '#4f7e4f' },
  emphasis: { dark: null, light: null, italic: true },
  strong: { dark: null, light: null, bold: true },
  link: { dark: '#5fafff', light: '#4177ad', underline: true },
  quote: { dark: '#909093', light: '#636467', italic: true },
  selector: { dark: '#5fd7ff', light: '#377c93' },
  'selector-tag': { dark: '#d787d7', light: '#985f98' },
  'selector-id': { dark: '#ffaf87', light: '#976850' },
  'selector-class': { dark: '#ffaf87', light: '#976850' },
  'selector-attr': { dark: '#87afd7', light: '#5b7691' },
  'selector-pseudo': { dark: '#87afd7', light: '#5b7691' },
  property: { dark: '#87afd7', light: '#5b7691' },
  addition: { dark: '#87d787', light: '#4f7e4f' },
  deletion: { dark: '#ff5f5f', light: '#c54949' },
}

/** The most spans one line carries; past them the line is plain from there. */
export const LINE_SPANS_MOST = 2_000

/** One line's spans: `[from, to, kind, …]` (see above). */
export const LineSpans = z
  .array(z.int().nonnegative())
  .max(LINE_SPANS_MOST * 3)
  .refine((flat) => flat.length % 3 === 0)
export type LineSpans = z.infer<typeof LineSpans>

/** The language a file was coloured as (highlight.js's name), or null where it was left plain. */
export const SpanLanguage = z.string().max(40).nullable()

/** The fields `spans` adds to an answer, wherever they are on it. */
const SPAN_FIELDS = ['spans', 'language'] as const

/** The reads whose answers may carry spans: `file`, `hunks`, and a `tree` read of `kind=source`. */
const SPANNED_READS = new Set(['file', 'hunks', 'tree'])

/**
 * A read's answer as a device is told it: whole to one whose hello said `spans`, and with every
 * `spans` and `language` taken off — on the answer and on each hunk's lines — for any other, which
 * reads the answer it always did. A body that is not JSON is handed on as it is.
 */
export function spansToldTo(name: string, body: string | null, reads: boolean): string | null {
  if (body === null || reads || !SPANNED_READS.has(name)) return body
  if (!body.includes('"spans"') && !body.includes('"language"')) return body
  let said: unknown
  try {
    said = JSON.parse(body)
  } catch (cause) {
    if (cause instanceof SyntaxError) return body
    throw cause
  }
  if (said === null || typeof said !== 'object') return body
  const out = without(said as Record<string, unknown>)
  if (Array.isArray(out.hunks))
    out.hunks = out.hunks.map((hunk) =>
      hunk !== null &&
      typeof hunk === 'object' &&
      Array.isArray((hunk as { lines?: unknown }).lines)
        ? {
            ...(hunk as Record<string, unknown>),
            lines: ((hunk as { lines: unknown[] }).lines ?? []).map((line) =>
              line !== null && typeof line === 'object'
                ? without(line as Record<string, unknown>)
                : line,
            ),
          }
        : hunk,
    )
  return JSON.stringify(out)
}

function without(one: Record<string, unknown>): Record<string, unknown> {
  const out = { ...one }
  for (const field of SPAN_FIELDS) delete out[field]
  return out
}
