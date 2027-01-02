import { printableLines } from './printable.ts'

// The Inbox reads, it does not write a verdict. A fresh handoff carries the
// agent's opening summary; old documents can still be read from a bounded
// piece of the file. An excerpt is never passed off as an executive summary.

export const EXECUTIVE_SUMMARY_MOST = 1200
const EXCERPT_MOST = 220
const TITLE = /^#[ \t]+\S[^\n]*\n\s*/
const SUMMARY = /^##[ \t]+Summary[ \t]*\n/i
const HEADING = /^ {0,3}#{1,6}[ \t]+/m
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/m

export type OpeningSummaryCheck =
  | {
      ok: true
      summary: string
      /** Its `# title` line's words, where it opens with one; else null. */
      title: string | null
    }
  | { ok: false; problems: string[] }

/** Whether a document is a page somebody opens and looks at, rather than words the Inbox can quote. */
export const isPage = (path: string): boolean => /\.html?$/i.test(path)

/** What an HTML page calls itself: its `<title>`, else its first `<h1>`; null where it says neither. */
export function pageTitle(text: string): string | null {
  const shown = text
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<(script|style|svg|template)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
  for (const tag of [/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i, /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i]) {
    const words = printableLines(htmlWords(tag.exec(shown)?.[1] ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (words) return words.slice(0, DOCUMENT_TITLE_MOST)
  }
  return null
}

/** The most of a document's `# title` that is kept. */
export const DOCUMENT_TITLE_MOST = 300

/** Check an opening Summary, directly after an optional title, and say every rule it breaks. */
export function checkOpeningSummary(text: string, complete = true): OpeningSummaryCheck {
  const opening = text.replace(/\r\n?/g, '\n').trimStart()
  const named = TITLE.exec(opening)
  const start = named ? opening.slice(named[0].length) : opening
  const heading = SUMMARY.exec(start)
  if (!heading) {
    return {
      ok: false,
      problems: [
        'the document does not open with ## Summary directly after an optional # title; add that heading before any other content',
      ],
    }
  }
  const body = start.slice(heading[0].length)
  const end = sectionEnd(body)
  if (end < 0 && !complete) {
    return {
      ok: false,
      problems: [
        'the opening ## Summary has no following heading or horizontal rule (---) in the bytes read, so Tade cannot tell where it ends; add one after the summary',
      ],
    }
  }
  const lines = body
    .slice(0, end < 0 ? undefined : end)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const problems: string[] = []
  if (lines.length < 3) {
    const missing = 3 - lines.length
    problems.push(
      `the opening ## Summary has ${lines.length} non-empty ${plural(lines.length, 'line')}; it needs at least 3, so add ${missing} more ${plural(missing, 'line')}`,
    )
  }
  if (lines.length > 6) {
    const extra = lines.length - 6
    problems.push(
      `the opening ## Summary has ${lines.length} non-empty lines; it allows at most 6, so move ${extra} ${plural(extra, 'line')} below a following heading or ---`,
    )
  }
  lines.forEach((line, index) => {
    if (/^(?:```|~~~|<!--)/.test(line)) {
      problems.push(
        `line ${index + 1} of the opening ## Summary starts a fenced code block or HTML comment; use plain text or bullet lines instead`,
      )
    }
  })
  const words = lines.join('\n')
  if (words.length > EXECUTIVE_SUMMARY_MOST) {
    const extra = words.length - EXECUTIVE_SUMMARY_MOST
    problems.push(
      `the opening ## Summary is ${words.length} characters; the limit is ${EXECUTIVE_SUMMARY_MOST}, so shorten it by ${extra} characters`,
    )
  }
  if (problems.length > 0) return { ok: false, problems }
  const title = named ? named[0].replace(/^#[ \t]+/, '').trim() : ''
  return { ok: true, summary: words, title: title ? title.slice(0, DOCUMENT_TITLE_MOST) : null }
}

/** An opening Summary, directly after an optional title. Never accept a cut section. */
export function openingSummary(text: string, complete = true): string | null {
  const checked = checkOpeningSummary(text, complete)
  return checked.ok ? checked.summary : null
}

function htmlWords(html: string): string {
  return htmlEntities(html.replace(/<[^>]*(>|$)/g, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

function htmlEntities(text: string): string {
  return text
    .replace(/&#(\d{1,6}|x[\da-f]{1,5});/gi, (said, code: string) => entityLetter(code) ?? said)
    .replace(/&([a-z]+);/gi, (said, name: string) => HTML_ENTITIES[name.toLowerCase()] ?? said)
}

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  hellip: '…',
  ldquo: '“',
  larr: '←',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  rarr: '→',
  rdquo: '”',
  rsquo: '’',
  times: '×',
}

function entityLetter(code: string): string | null {
  const at = /^x/i.test(code) ? Number.parseInt(code.slice(1), 16) : Number(code)
  return at >= 32 && at <= 0x10ffff && !(at >= 0xd800 && at <= 0xdfff)
    ? String.fromCodePoint(at)
    : null
}

function sectionEnd(body: string): number {
  const heading = body.search(HEADING)
  const rule = body.search(THEMATIC_BREAK)
  if (heading < 0) return rule
  if (rule < 0) return heading
  return Math.min(heading, rule)
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`
}

export interface DecisionBriefSource {
  /** The orchestrator's read for this question, if it has put one to the person. */
  executive?: string | null
  /** The agent's summary, checked before the document was handed over. */
  documentSummary?: string | null
  /** A bounded piece of a document that did not carry its summary. */
  text?: string | null
  /** What its agent said when it finished, as a last resort rather than as the file. */
  summary?: string
}

export function decisionBrief(
  source: DecisionBriefSource,
  options: readonly string[] = [],
): string {
  const summary = source.executive ?? source.documentSummary ?? openingSummary(source.text ?? '')
  const lead = summary ? `Executive summary\n${summary}` : missingSummary(source)
  const choices =
    options.length > 0
      ? 'Each option below is recorded as your answer and carried out by Tade.'
      : 'Accept approves and starts work waiting for approval; Reject records nothing follows.'
  return `${lead}\n${choices}`
}

function missingSummary(source: DecisionBriefSource): string {
  const excerpt = firstParagraph(source.text)
  if (excerpt) return `Executive summary missing — document excerpt: ${excerpt}`
  const completion = firstParagraph(source.summary)
  return completion
    ? `Executive summary missing — agent’s completion note: ${completion}`
    : 'Executive summary missing — read the document before deciding.'
}

/** A paragraph's words with their markup gone: an excerpt is read as a sentence, never as source. */
function plainWords(text: string): string {
  return htmlEntities(
    text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
      .replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, '$2')
      .replace(/(^|[\s(])([*_])(?=\S)(.+?)\2(?=[\s).,;:!?]|$)/g, '$1$3')
      .replace(/`+([^`]*)`+/g, '$1'),
  )
}

/** HTML in a document's words, gone: its tags, and what a page never shows as words. */
function withoutTags(text: string): string {
  return text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|head|svg|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<(https?:\/\/[^\s<>]+)>/gi, '$1')
    .replace(/<[!/]?[a-z][^<>]*(?:>|$)/gi, ' ')
}

/** The first paragraph, without markup, Markdown headings, comments or fenced examples. */
function firstParagraph(text: string | null | undefined): string {
  let fence = ''
  const prose: string[] = []
  for (const line of withoutTags(text ?? '').split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    if (mark) {
      if (prose.length > 0) break
      if (fence === '' || fence === mark) fence = fence ? '' : mark
    } else if (!fence) {
      if (line.trim() === '' || HEADING.test(line)) {
        if (prose.length > 0) break
      } else {
        prose.push(line.replace(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/, '').trim())
      }
    }
  }
  const clean = printableLines(plainWords(prose.join(' ')))
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length <= EXCERPT_MOST) return clean
  const room = clean.slice(0, EXCERPT_MOST - 1)
  const space = room.lastIndexOf(' ')
  return `${room.slice(0, space > 0 ? space : room.length).trimEnd()}…`
}
