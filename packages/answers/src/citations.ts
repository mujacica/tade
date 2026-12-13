import type { Excerpt } from './gather.ts'

// Citations at a commit (design §5.4, §18 "answers that sound right and are
// wrong"). A draft is told to end every claim with the numbers of the
// excerpts it rests on, `[2]` or `[1, 3]`, and nothing else; this reads what
// it actually did, with no model:
//
//   · a number that names no excerpt it was given is **invented**;
//   · a sentence that says something and cites nothing is **uncited**.
//
// Either is doubt, and doubt only ever sends an answer up the cascade or on to
// research (`answer.ts`): this check may add caution, never take it away.
// What is posted cites each number as where it was read — `owner/repo@sha:
// path#line` — so every claim can be checked at the commit it was read at.
//
// Pure: text in, findings out.

const MARK = /\[(\d+(?:\s*,\s*\d+)*)\]/g

/** Every excerpt number a text cites, in order, each once. */
export function citedIn(text: string): number[] {
  const out: number[] = []
  for (const match of text.matchAll(MARK)) {
    for (const part of (match[1] ?? '').split(',')) {
      const n = Number(part.trim())
      if (Number.isInteger(n) && !out.includes(n)) out.push(n)
    }
  }
  return out
}

/**
 * The claims of a text: its sentences and list items that say something —
 * four words or more, outside a code block, not a heading. A line that only
 * introduces a list (`two ways:`) is not a claim.
 */
export function claimsOf(text: string): string[] {
  const claims: string[] = []
  let fenced = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```')) {
      fenced = !fenced
      continue
    }
    if (fenced || line === '' || line.startsWith('#')) continue
    const item = line.replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    // Sentences end at a stop followed by a space, never inside a citation or a path.
    for (const sentence of item.split(/(?<=[.!?](?:\s*\[[\d,\s]+\])?)\s+(?=[A-Z0-9])/)) {
      const words = sentence.replace(MARK, '').match(/[\p{L}\p{N}_`'/.-]+/gu) ?? []
      if (words.length < 4 || /:\s*$/.test(sentence.replace(MARK, '').trim())) continue
      claims.push(sentence.trim())
    }
  }
  return claims
}

export interface CitationCheck {
  /** Numbers cited that name no excerpt it was given. */
  invented: number[]
  /** Claims that cite nothing. */
  uncited: string[]
  /** How many claims there were. */
  claims: number
  /** The excerpts it did cite. */
  cited: number[]
}

/** What a draft cited, against what it was given. */
export function checkCitations(text: string, excerpts: readonly Excerpt[]): CitationCheck {
  const given = new Set(excerpts.map((e) => e.n))
  const cited = citedIn(text)
  const claims = claimsOf(text)
  return {
    invented: cited.filter((n) => !given.has(n)),
    uncited: claims.filter((claim) => citedIn(claim).length === 0),
    claims: claims.length,
    cited: cited.filter((n) => given.has(n)),
  }
}

/**
 * Why a draft's citations alone make it doubtful, in a clause, or null where
 * they do not. A draft that makes claims and cites nothing it was given is not
 * an answer from knowledge, whatever a judge would say about its prose.
 */
export function citationDoubt(check: CitationCheck): string | null {
  if (check.invented.length > 0)
    return `it cites ${check.invented.map((n) => `[${n}]`).join(', ')}, which it was never given`
  if (check.claims > 0 && check.cited.length === 0) return 'it cites nothing it was given'
  if (check.uncited.length > 0)
    return `${check.uncited.length} of its ${check.claims} claims cite nothing`
  return null
}

/** The sources an answer cites, numbered as it cites them, each where it was read. */
export function sourcesOf(text: string, excerpts: readonly Excerpt[]): string[] {
  const by = new Map(excerpts.map((e) => [e.n, e]))
  const lines: string[] = []
  for (const n of citedIn(text)) {
    const excerpt = by.get(n)
    if (excerpt) lines.push(`[${n}] ${excerpt.cites.join(' · ')}`)
  }
  return lines
}

/** A commit as it is shown beside a repository: its first seven characters. */
export function short(sha: string): string {
  return sha.slice(0, 7)
}
