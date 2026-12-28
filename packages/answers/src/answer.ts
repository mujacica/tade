import type { Holds } from '@tade/core'
import { cascade, type Told } from '@tade/extension-jev/cascade'
import type { Judge } from '@tade/judges-core'
import { checkCitations, citationDoubt, sourcesOf } from './citations.ts'
import type { Draft, Drafter, DraftTier } from './drafter.ts'
import { excerptsText, type Gathered } from './gather.ts'
import { type Grounded, groundingDoubt } from './grounding.ts'

// `@tade how does repo A integrate with repo B` (design §5.4), end to end
// after the gathering: draft cheap, have Jev read it, re-draft dear on doubt,
// and hand it to **research** when even that is doubtful or there is nothing
// to answer from. Its cost path is the point:
//
//   cheap, confident    Haiku + Jev                        ≈ $0.005
//   escalated           + Sonnet over the same excerpts    ≈ $0.075
//   research            a read-only agent, the orchestrator starts it   ≈ $0.54
//
// **Only ever more careful.** Every check here — the citations, the judge,
// the budget — can send an answer up or stop it; none can let a draft stand
// that one of them doubted. With no judge the dearer step runs and the answer
// says it was not checked (`cascade`'s rule: a missing judge costs money,
// never correctness). An answer's cost is the sum of what each step said it
// cost, and where one could not say, the total is a floor (`≥`), never a
// number pretending to be whole.

/** At or above this doubt a draft does not stand (Jev's own `act` threshold unless said). */
export const ANSWER_BAR = 0.5

/** What an answer may spend without asking (design §12.4). */
export const ANSWER_BUDGET_USD = 0.1

/** Below this doubt an answer is said to be of high confidence. */
const HIGH = 0.2

/** The most a draft may write: an answer, not an essay. */
const DRAFT_TOKENS = 1_200

/** What a draft is told: the rules an answer from knowledge keeps. */
export const ANSWER_RULES = [
  'You answer a question about software from numbered excerpts of what is known about it, and nothing else.',
  'End every claim with the numbers of the excerpts it rests on, like [2] or [1, 3]. Cite only numbers you were given. A claim you cannot cite, do not make.',
  'An excerpt marked "told by a person" is a note: where it and any other excerpt disagree, the note is right — say so, and cite both.',
  'Name files and lines as the excerpts give them. Where the excerpts do not answer part of the question, say plainly what is not known rather than guessing.',
  'Be brief: a short answer, a numbered list where there are several ways, no preamble, no closing offer.',
].join('\n')

export interface Step {
  step: 'draft' | 'judge'
  tier?: DraftTier
  model?: string
  /** What it cost; null where it could not say. */
  usd: number | null
  /** The judge's doubt, on a judge step. */
  p?: number
}

interface Spent {
  steps: Step[]
  /** The sum of what the steps said. */
  usd: number
  /** Every step said what it cost. */
  whole: boolean
}

export type Answered = Spent &
  (
    | {
        kind: 'answered'
        question: string
        /** The answer as drafted, citing `[n]`. */
        body: string
        /** Each cited number, where it was read. */
        sources: string[]
        heads: Record<string, string>
        confidence: 'high' | 'medium' | 'unchecked'
        /** The doubt it stood at, where a judge answered. */
        p: number | null
        escalated: boolean
        /** Why the dearer step ran, or why it was not checked. */
        why: string | null
        /** That two of its sources contradict each other, where the judge answered. */
        contradict: number | null
        /** Notes it rests on: what a person told Tade, which beats a page. */
        told: number
        model: string
        unindexed: string[]
        /** What was left out because the asker may not read it: a count, never a name. */
        withheld?: number
      }
    | {
        /** Not answered here: an agent should read for it (design §5.4 step 5). */
        kind: 'research'
        question: string
        why: string
        /** The last draft, where there was one, for the research to start from. */
        draft: string | null
        unindexed: string[]
        withheld?: number
      }
    | {
        /** Going further would spend past what an answer may without asking. */
        kind: 'ask'
        question: string
        why: string
      }
  )

export interface AnswerOptions {
  gathered: Gathered
  /** The drafter, or why there is none. */
  drafter: Drafter | string
  /** Jev, or null where there is no key. */
  judge: Judge | null
  /** The projects the question and the excerpts are from: who may be sent them (`outside-door.ts`). */
  about?: Holds
  bar?: number
  budgetUsd?: number
  signal: AbortSignal
  span?: Told
}

class OverBudget extends Error {}

/** The answer to a gathered question, or where it has to go instead. */
export async function answer(opts: AnswerOptions): Promise<Answered> {
  const { gathered, signal } = opts
  const question = gathered.question
  const bar = opts.bar ?? ANSWER_BAR
  const budget = opts.budgetUsd ?? ANSWER_BUDGET_USD
  const spent: Spent = { steps: [], usd: 0, whole: true }
  const spend = (step: Step) => {
    spent.steps.push(step)
    if (step.usd === null) spent.whole = false
    else spent.usd += step.usd
  }
  const research = (why: string, draft: string | null = null): Answered => ({
    ...spent,
    kind: 'research',
    question,
    why,
    draft,
    unindexed: gathered.unindexed,
    ...(gathered.withheld ? { withheld: gathered.withheld } : {}),
  })

  if (gathered.excerpts.length === 0) {
    const never = gathered.unindexed.length
      ? ` (${gathered.unindexed.join(', ')} ${gathered.unindexed.length === 1 ? 'has' : 'have'} never been indexed)`
      : ''
    return research(`nothing the knowledge layer holds is about this${never}`)
  }
  const scope = Object.keys(gathered.heads)
  if (gathered.integration && gathered.edges === 0 && gathered.unindexed.length === 0) {
    return research(`the graph has no edges between ${scope.join(' and ')}`)
  }
  if (typeof opts.drafter === 'string')
    return research(`there is no model to draft with: ${opts.drafter}`)
  const drafter = opts.drafter
  const about = opts.about ? { about: opts.about } : {}

  const prompt = `${excerptsText(gathered.excerpts)}\n\nQuestion: ${question}`
  const draftOn = async (tier: DraftTier, s: AbortSignal): Promise<Draft> => {
    const draft = await drafter.draft({
      tier,
      system: ANSWER_RULES,
      prompt,
      maxTokens: DRAFT_TOKENS,
      ...about,
      signal: s,
    })
    spend({ step: 'draft', tier, model: draft.model, usd: draft.usd })
    return draft
  }
  let lastGrounding: Grounded | null = null
  const ground = async (draft: Draft, s: AbortSignal): Promise<Grounded> => {
    const grounded = await groundingDoubt(
      opts.judge as Judge,
      question,
      draft.text,
      gathered.excerpts,
      s,
      opts.about,
    )
    lastGrounding = grounded
    spend({ step: 'judge', usd: grounded.usd, p: grounded.p })
    return grounded
  }

  let result: Awaited<ReturnType<typeof cascade<Draft>>>
  try {
    result = await cascade<Draft>({
      cheap: (s) => draftOn('cheap', s),
      dear: (s) => {
        if (spent.usd >= budget)
          throw new OverBudget(
            `the cheaper draft was doubted, and a dearer one would spend past the $${budget.toFixed(2)} an answer may without asking`,
          )
        return draftOn('dear', s)
      },
      judge: opts.judge ? ground : null,
      bar,
      signal,
      ...(opts.span ? { span: opts.span } : {}),
    })
  } catch (err) {
    if (err instanceof OverBudget) return { ...spent, kind: 'ask', question, why: err.message }
    throw err
  }

  const final = result.value
  let p: number | null = result.p
  let why = result.why
  let contradict: number | null = (lastGrounding as Grounded | null)?.contradict ?? null
  let confidence: 'high' | 'medium' | 'unchecked' = 'unchecked'
  if (result.escalated) {
    // The dearer draft is read as the cheap one was: by its citations always,
    // and by the judge where there is one.
    const mechanical = citationDoubt(checkCitations(final.text, gathered.excerpts))
    if (mechanical)
      return research(`even the dearer draft could not be grounded: ${mechanical}`, final.text)
    if (opts.judge) {
      try {
        const again = await ground(final, signal)
        p = again.p
        contradict = again.contradict ?? contradict
        if (again.p >= bar)
          return research(
            `even the dearer draft was doubted: ${again.why ?? 'by the judge'}`,
            final.text,
          )
        confidence = again.p < HIGH ? 'high' : 'medium'
      } catch (err) {
        if (signal.aborted) throw err
        why = `the judge could not read the dearer draft (${(err as Error).message}), so it was not checked`
        p = null
      }
    }
  } else if (p !== null) {
    confidence = p < HIGH ? 'high' : 'medium'
  }
  const cited = checkCitations(final.text, gathered.excerpts).cited
  return {
    ...spent,
    kind: 'answered',
    question,
    body: final.text,
    sources: sourcesOf(final.text, gathered.excerpts),
    heads: gathered.heads,
    confidence,
    p,
    escalated: result.escalated,
    why,
    contradict,
    told: gathered.excerpts.filter((e) => e.kind === 'note' && cited.includes(e.n)).length,
    model: final.model,
    unindexed: gathered.unindexed,
    ...(gathered.withheld ? { withheld: gathered.withheld } : {}),
  }
}
