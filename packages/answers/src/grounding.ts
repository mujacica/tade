import type { Holds } from '@tade/core'
import type { Doubt } from '@tade/extension-jev/cascade'
import { type Judge, JudgeError, type Question, stateTokens } from '@tade/judges-core'
import { checkCitations, citationDoubt } from './citations.ts'
import type { Excerpt } from './gather.ts'

// Jev's grounding check (design §5.4 step 4, §12.3): three bounded questions
// about a draft and the excerpts it was written from, probabilities only.
//
//   · `supported` — is every claim supported by the excerpts it cites?
//   · `answers` — does it answer the question that was asked?
//   · `contradict` — do two of the excerpts contradict each other?
//
// The first two are the draft's doubt: the larger of the two *no*s. The third
// is about the sources rather than the draft — a dearer model given the same
// excerpts cannot make them agree — so it does not send the draft up; it is
// said in the answer ("the sources disagree"), which is caution of its own.
//
// Before a judge is asked anything, the citations are read with no model
// (`citations.ts`): a draft citing what it was never given, or citing nothing,
// is doubted outright at 1 and the judge is not paid to agree. **A judge only
// adds caution**: nothing here can make a draft that failed the mechanical
// check stand.

export const GROUNDING: readonly Question[] = [
  {
    id: 'supported',
    kind: 'yes-no',
    ask: 'Every claim in the answer is supported by the numbered excerpts that the claim cites.',
  },
  {
    id: 'answers',
    kind: 'yes-no',
    ask: 'The answer answers the question that was asked.',
  },
  {
    id: 'contradict',
    kind: 'yes-no',
    ask: 'Two of the numbered excerpts contradict each other.',
  },
]

export interface Grounded extends Doubt {
  /** That two excerpts contradict each other, where the judge answered. */
  contradict: number | null
  /** What the judge cost, where it said. */
  usd: number | null
  /** Why it is doubted, in a clause, where it is. */
  why: string | null
}

/**
 * The state a judge reads: the question, the excerpts the draft cites (all of
 * them where they fit, else only the cited ones) and the draft. A state too
 * big for the judge even then is refused by the judge, which the cascade
 * reads as "could not look" and goes up — never as a pass.
 */
export function groundingState(
  question: string,
  draft: string,
  excerpts: readonly Excerpt[],
  cited: readonly number[],
  tokens: number,
): unknown {
  const as = (list: readonly Excerpt[]) => ({
    question,
    excerpts: list.map((e) => ({ n: e.n, from: e.cites.join(' ; '), text: e.text })),
    answer: draft,
  })
  const whole = as(excerpts)
  if (stateTokens(whole) <= tokens) return whole
  return as(excerpts.filter((e) => cited.includes(e.n)))
}

/** How much the draft should not stand, and why. Throws where the judge could not answer. */
export async function groundingDoubt(
  judge: Judge,
  question: string,
  draft: string,
  excerpts: readonly Excerpt[],
  signal: AbortSignal,
  about?: Holds,
): Promise<Grounded> {
  const check = checkCitations(draft, excerpts)
  const mechanical = citationDoubt(check)
  if (mechanical) return { p: 1, version: 'citations', contradict: null, usd: 0, why: mechanical }
  const judged = await judge.ask({
    state: groundingState(question, draft, excerpts, check.cited, judge.capabilities.stateTokens),
    questions: GROUNDING,
    ...(about ? { about } : {}),
    signal,
  })
  const yes = (id: string): number => {
    const answer = judged.answers[id]
    if (answer?.kind !== 'yes-no') throw new JudgeError(`the judge gave no probability for ${id}`)
    return answer.probability
  }
  const unsupported = 1 - yes('supported')
  const off = 1 - yes('answers')
  const p = Math.max(unsupported, off)
  return {
    p,
    version: judged.version,
    contradict: yes('contradict'),
    usd: judged.cost.usd,
    why:
      unsupported >= off
        ? `the judge doubts its claims are supported (${unsupported.toFixed(2)})`
        : `the judge doubts it answers the question (${off.toFixed(2)})`,
  }
}
