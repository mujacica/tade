import type { Answered } from './answer.ts'
import { short } from './citations.ts'

// What is posted where the question was asked (design §5.4 step 6): the
// answer with its citations at a commit, the confidence, what it cost and the
// three things somebody can do next — *Go deeper* (research), *Save to Notion*
// (only where a Notion connection is set up, and only when they press it —
// §5.5) and *Correct this* (their words become a note). Pure: an answer in,
// Markdown out.
//
// **A cost is never drawn as nought when it is unknown**: a total some step
// could not price is a floor, `≥`; one nobody priced at all is `cost unknown`.

/** Dollars as a person reads a small amount: `0.6¢` under ten cents, `$0.54` over. */
export function money(usd: number, whole: boolean): string {
  const floor = whole ? '' : '≥ '
  if (!whole && usd === 0) return 'cost unknown'
  if (usd < 0.1) return `${floor}${(usd * 100).toFixed(1)}¢`
  return `${floor}$${usd.toFixed(2)}`
}

/** The commits it was read at: `owner/a@3f2a91c, owner/b@88be10d`. */
export function readAt(heads: Readonly<Record<string, string>>): string {
  return Object.entries(heads)
    .map(([repo, sha]) => `${repo}@${short(sha)}`)
    .join(', ')
}

/** The actions an answer offers, by the tool each is. */
export const ANSWER_ACTIONS = {
  deeper: { title: 'Go deeper', tool: 'tade_task_create' },
  save: { title: 'Save to Notion', tool: 'notion_save' },
  correct: { title: 'Correct this', tool: 'knowledge_correct' },
} as const

/** What an answer says of what its asker may not read: how much, never what. */
function withheldWords(n: number): string {
  return `${n === 1 ? 'One thing' : `${n} things`} you may not read on this server ${n === 1 ? 'was' : 'were'} left out.`
}

/** What else an answer may offer, as the server has it set up now. */
export interface ReplyOffers {
  /** Whether a Notion connection is there to save to; *Save to Notion* is offered only then. */
  notion?: boolean
}

/** An answer as it is posted, under its id so *Correct this* can name it. */
export function replyOf(answered: Answered, id: string, offers: ReplyOffers = {}): string {
  const cost = money(answered.usd, answered.whole)
  if (answered.kind === 'ask') {
    return `${answered.why}. Say if it should go on (an answer may spend $0.10 without asking; research up to $1.50). · ${cost} so far`
  }
  if (answered.kind === 'research') {
    const never = answered.unindexed.length
      ? `\nNever indexed: ${answered.unindexed.join(', ')}.`
      : ''
    const kept = answered.withheld ? `\n${withheldWords(answered.withheld)}` : ''
    return `Not answered from what Tade knows: ${answered.why}.${never}${kept}\nThis wants research — a read-only agent that reads the repositories and writes what it finds (up to $1.50). · ${cost}`
  }
  const lines = [answered.body.trim(), '']
  if (answered.sources.length > 0) {
    lines.push(
      `Sources${Object.keys(answered.heads).length ? ` (at ${readAt(answered.heads)})` : ''}:`,
    )
    for (const source of answered.sources) lines.push(source)
    lines.push('')
  }
  if (answered.told > 0)
    lines.push(
      `${answered.told === 1 ? 'A note' : `${answered.told} notes`} somebody told Tade ${answered.told === 1 ? 'is' : 'are'} among the sources: where a note and a page disagree, the note is taken.`,
    )
  if (answered.contradict !== null && answered.contradict >= 0.5)
    lines.push(
      'Some of the sources disagree with each other: read the cited lines before relying on this.',
    )
  if (answered.unindexed.length > 0)
    lines.push(`Not read, never indexed: ${answered.unindexed.join(', ')}.`)
  if (answered.withheld) lines.push(withheldWords(answered.withheld))
  const confidence =
    answered.confidence === 'unchecked'
      ? `not checked${answered.why ? ` — ${answered.why}` : ''}`
      : `confidence: ${answered.confidence}`
  lines.push(
    `${confidence} · ${cost} · ${answered.model}${answered.escalated && answered.confidence !== 'unchecked' ? ' (re-drafted)' : ''} · answer ${id}`,
  )
  const actions = [
    ANSWER_ACTIONS.deeper,
    ...(offers.notion ? [ANSWER_ACTIONS.save] : []),
    ANSWER_ACTIONS.correct,
  ]
  lines.push(actions.map((one) => `[${one.title}]`).join(' '))
  return lines.join('\n').replace(/\n{3,}/g, '\n\n')
}
