import { printable } from './printable.ts'

// The short brief on a document's Inbox card. It is deliberately a reader,
// not a judge: the words come from the document (or, until that read has
// finished, the agent's own completion summary), and the only choices named
// are the ones the agent's question supplied. Accept and Reject are Tade's
// two ordinary document responses, not a recommendation invented here.
//
// Pure and bounded. The caller reads a piece of the file, never the whole
// document, and the drawing wraps these two lines to the card's width.

export interface DecisionBriefSource {
  /** A bounded piece of the document itself, when the local read has answered. */
  text?: string | null
  /** What its agent said when it finished, as a fallback rather than as the file. */
  summary?: string
}

const EXCERPT_MOST = 220
const RECOMMENDATION =
  /\b(?:recommend(?:ation|ed)?|propose[sd]?|suggest(?:ed|ion)?|prefer(?:red)?)\b/i
const HEADING =
  /^\s{0,3}#{1,6}\s+(?:recommendation|recommended|decision|next steps?|proposal|summary)\b/i
const RECOMMENDATION_HEADING = /^\s{0,3}#{1,6}\s+recommend(?:ation|ed)\b/i

/** The brief Tade writes for one document, in two lines. */
export function decisionBrief(
  source: DecisionBriefSource,
  options: readonly string[] = [],
): string {
  const fromDocument = excerpt(source.text)
  const read = fromDocument ?? excerpt(source.summary)
  const lead =
    read === null
      ? 'Document: read it for what it recommends.'
      : `${read.recommendation ? 'Recommendation' : fromDocument ? 'Document' : 'Agent’s summary'}: ${read.words}`
  const choices =
    options.length > 0
      ? 'Each option below is recorded as your answer and carried out by Tade.'
      : 'Accept approves and starts work waiting for approval; Reject records nothing follows.'
  return `${lead}\n${choices}`
}

/** A short, verbatim-ish excerpt, and whether the document explicitly recommends it. */
function excerpt(
  text: string | null | undefined,
): { words: string; recommendation: boolean } | null {
  if (!text) return null
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => cleanBlock(block))
    .filter((block) => block !== '')
  if (blocks.length === 0) return null
  const headed = blocks.find((block) => HEADING.test(block))
  const recommended = blocks.find((block) => RECOMMENDATION.test(block))
  const block = headed ?? recommended ?? blocks[0]
  if (block === undefined) return null
  const withoutHeading = block.replace(/^\s{0,3}#{1,6}\s+[^\n]+\n?/, '')
  const words = cut(withoutHeading || block)
  return {
    words,
    recommendation:
      (headed !== undefined && RECOMMENDATION_HEADING.test(headed)) || RECOMMENDATION.test(block),
  }
}

/** Markdown's presentation off a block, without following anything in it. */
function cleanBlock(block: string): string {
  let fenced = false
  const lines: string[] = []
  for (const line of block.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced || /^\s*<!--/.test(line)) continue
    const clean = printable(line)
      .replace(/^\s*[-+*]\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (clean !== '' && !/^\[!/.test(clean)) lines.push(clean)
  }
  return lines.join('\n')
}

/** Cut at a word, and say that the full document has the rest. */
function cut(words: string): string {
  const clean = words.replace(/\s+/g, ' ').trim()
  if (clean.length <= EXCERPT_MOST) return clean
  const room = clean.slice(0, EXCERPT_MOST - 1)
  const space = room.lastIndexOf(' ')
  return `${room.slice(0, space > EXCERPT_MOST / 2 ? space : room.length).trimEnd()}…`
}
