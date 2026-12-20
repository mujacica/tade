import { printableLines } from './printable.ts'

// The Inbox reads, it does not write a verdict. A fresh handoff carries the
// agent's opening summary; old documents can still be read from a bounded
// piece of the file. An excerpt is never passed off as an executive summary.

export const EXECUTIVE_SUMMARY_MOST = 1200
const EXCERPT_MOST = 220
const TITLE = /^#[ \t]+\S[^\n]*\n\s*/
const SUMMARY = /^##[ \t]+Summary[ \t]*\n/i
const HEADING = /^ {0,3}#{1,6}[ \t]+/m

/** An opening `## Summary`, directly after an optional title. Never accept a cut section. */
export function openingSummary(text: string, complete = true): string | null {
  const start = text.replace(/\r\n?/g, '\n').trimStart().replace(TITLE, '')
  const heading = SUMMARY.exec(start)
  if (!heading) return null
  const body = start.slice(heading[0].length)
  const end = body.search(HEADING)
  if (end < 0 && !complete) return null
  const lines = body
    .slice(0, end < 0 ? undefined : end)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 3 || lines.length > 6) return null
  if (lines.some((line) => /^(?:```|~~~|<!--)/.test(line))) return null
  const words = lines.join('\n')
  return words.length <= EXECUTIVE_SUMMARY_MOST ? words : null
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

/** The first paragraph, without Markdown headings, comments or fenced examples. */
function firstParagraph(text: string | null | undefined): string {
  let fence = ''
  const prose: string[] = []
  for (const line of (text ?? '').replace(/<!--.*?(?:-->|$)/gs, '').split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    if (mark) {
      if (prose.length > 0) break
      if (fence === '' || fence === mark) fence = fence ? '' : mark
    } else if (!fence) {
      if (line.trim() === '' || HEADING.test(line)) {
        if (prose.length > 0) break
      } else {
        prose.push(line.trim())
      }
    }
  }
  const clean = printableLines(prose.join(' ')).replace(/\s+/g, ' ').trim()
  if (clean.length <= EXCERPT_MOST) return clean
  const room = clean.slice(0, EXCERPT_MOST - 1)
  const space = room.lastIndexOf(' ')
  return `${room.slice(0, space > 0 ? space : room.length).trimEnd()}…`
}
