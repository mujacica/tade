import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import {
  CEILING,
  examplesFor,
  learnedBar,
  learnedOf,
  learnedSaid,
  MUTE_AFTER,
  NOTHING_LEARNED,
  RUN,
  surfaces,
  WINDOW_MS,
} from '../src/learned.ts'
import { findingsOf, type OpenFinding } from '../src/loop.ts'
import { barOf } from '../src/questions.ts'
import { heldIn, raisedIn } from '../src/review.ts'
import { type Review, readReviews, recordReview, recordVerdict } from '../src/reviews.ts'
import { host, NOW, typesafe } from './harness.ts'

// The reviewer learning from its verdicts: a bar per question per project that
// false positives may only raise and a confirmation lowers, a question muted
// once its record says it is nearly always wrong, and the verdicts' own
// sentences handed back to the judge.

let made = 0

/** One judged finding, `ago` before NOW. */
function judged(
  question: string,
  was: 'confirmed' | 'false positive',
  probability: number,
  options: { project?: string; ago?: number; said?: string } = {},
): OpenFinding {
  made += 1
  const project = options.project ?? 'shop'
  const at = new Date(NOW - (options.ago ?? 60_000) + made).toISOString()
  return {
    key: `${project}/t:${question}@${made}`,
    unit: `${project}/t`,
    question,
    change: String(made),
    project,
    tasks: [`${project}/t`],
    at: NOW - 3_600_000,
    probability,
    file: 'src/a.ts',
    rubric: 'q',
    version: 'v',
    stillThere: true,
    account: null,
    earlier: null,
    verdict: {
      was,
      by: 'orchestrator',
      said: options.said ?? `\`src/a.ts\` is fine (${made})`,
      at,
      cited: 'src/a.ts',
      rubric: 'q',
    },
    within: [],
  }
}

function wrongs(question: string, probabilities: readonly number[], project = 'shop') {
  return probabilities.map((p) => judged(question, 'false positive', p, { project }))
}

describe('a bar of its own, out of its own verdicts', () => {
  it('is raised by a run of false positives to just above the lowest of them', () => {
    const learned = learnedOf(wrongs('error_swallowed', [0.9, 0.7, 0.8]), 'shop', NOW)
    expect(learned.bars.error_swallowed).toBeCloseTo(0.71)
    expect(learnedBar('error_swallowed', 0.6, learned)).toBeCloseTo(0.71)
  })

  it('is not raised by fewer than a run', () => {
    const learned = learnedOf(wrongs('error_swallowed', [0.9, 0.7].slice(0, RUN - 1)), 'shop', NOW)
    expect(learned.bars).toEqual({})
  })

  it('comes back down one raise for each confirmation, never below the pack’s', () => {
    const findings = [
      ...wrongs('error_swallowed', [0.7, 0.7, 0.7]),
      ...wrongs('error_swallowed', [0.8, 0.8, 0.8]),
      judged('error_swallowed', 'confirmed', 0.75),
    ]
    expect(learnedOf(findings, 'shop', NOW).bars.error_swallowed).toBeCloseTo(0.71)
    const again = [...findings, judged('error_swallowed', 'confirmed', 0.65)]
    const learned = learnedOf(again, 'shop', NOW)
    expect(learned.bars.error_swallowed).toBeUndefined()
    expect(learnedBar('error_swallowed', 0.6, learned)).toBe(0.6)
  })

  it('never goes under the pack’s own bar, and stops at the ceiling', () => {
    const low = learnedOf(wrongs('test_missing', [0.5, 0.5, 0.5]), 'shop', NOW)
    expect(learnedBar('test_missing', 0.6, low)).toBe(barOf('test_missing', 0.6))
    const high = learnedOf(wrongs('error_swallowed', [0.99, 0.99, 0.99]), 'shop', NOW)
    expect(high.bars.error_swallowed).toBe(CEILING)
  })

  it('is one project’s, and reads only the last 30 days', () => {
    const other = learnedOf(wrongs('error_swallowed', [0.9, 0.9, 0.9], 'farm'), 'shop', NOW)
    expect(other).toEqual(NOTHING_LEARNED)
    const old = ['a', 'b', 'c'].map(() =>
      judged('error_swallowed', 'false positive', 0.9, { ago: WINDOW_MS + 60_000 }),
    )
    expect(learnedOf(old, 'shop', NOW).bars).toEqual({})
  })

  it('reads no finding nobody judged, and no account', () => {
    const open = wrongs('error_swallowed', [0.9, 0.9, 0.9]).map((one) => ({
      ...one,
      verdict: null,
      account: {
        did: 'not real' as const,
        by: 'shop/t',
        said: 'not real',
        at: new Date(NOW).toISOString(),
        rubric: 'q',
      },
    }))
    expect(learnedOf(open, 'shop', NOW)).toEqual(NOTHING_LEARNED)
  })
})

describe('a question under 5% with enough verdicts', () => {
  const many = (confirmed: number) => [
    ...wrongs('secret_committed', Array(MUTE_AFTER - confirmed).fill(0.9)),
    ...Array.from({ length: confirmed }, () => judged('secret_committed', 'confirmed', 0.9)),
  ]

  it('surfaces nothing however high it answers, and is said', () => {
    const learned = learnedOf(many(2), 'shop', NOW)
    expect(learned.muted.secret_committed).toEqual({ confirmed: 2, judged: MUTE_AFTER })
    expect(surfaces('secret_committed', 0.99, 0.6, learned)).toBe(false)
    expect(learnedSaid('shop', 0.6, learned)).toMatch(
      /muted — still asked and recorded, reaching nobody — secret_committed \(2 of 50 confirmed\)/,
    )
  })

  it('is not muted at 5% or over, nor under fifty verdicts', () => {
    expect(learnedOf(many(3), 'shop', NOW).muted).toEqual({})
    const few = learnedOf(wrongs('secret_committed', Array(MUTE_AFTER - 1).fill(0.9)), 'shop', NOW)
    expect(few.muted).toEqual({})
  })

  it('is still in the reading and held rather than raised', () => {
    const learned = learnedOf(many(0), 'shop', NOW)
    const reading = {
      version: 'v',
      answers: { secret_committed: 0.97, error_swallowed: 0.9 },
      where: {},
      severity: null,
      files: 1,
      part: null,
    }
    expect(raisedIn(reading, 0.6, learned)).toEqual(['error_swallowed'])
    expect(heldIn(reading, 0.6, learned)).toEqual(['secret_committed'])
  })
})

describe('counter-examples', () => {
  it('are the newest false positives’ own sentences, for the questions asked', () => {
    const learned = learnedOf(
      [
        judged('test_missing', 'false positive', 0.9, { said: 'old one' }),
        judged('test_missing', 'false positive', 0.9, { said: 'the test is test/a.test.ts' }),
        judged('test_missing', 'confirmed', 0.9, { said: 'confirmed one' }),
      ],
      'shop',
      NOW,
    )
    const said = examplesFor(learned, ['test_missing'])
    expect(said[0]).toBe(
      'test_missing was judged a false positive about src/a.ts: the test is test/a.test.ts',
    )
    expect(said.join(' ')).not.toMatch(/confirmed one/)
    expect(examplesFor(learned, ['error_swallowed'])).toEqual([])
  })
})

/** A reading of an earlier change of shop/add-refunds that raised `question`, judged false. */
function priorWrong(home: string, question: string, index: number, said: string): void {
  const at = new Date(NOW - 86_400_000 + index * 1000).toISOString()
  const review: Review = {
    at,
    project: 'shop',
    unit: 'shop/add-refunds',
    tasks: ['shop/add-refunds'],
    base: 'b',
    head: `h${index}`,
    version: 'jev-1.14.0',
    rubric: 'q',
    files: 1,
    part: null,
    requests: 1,
    cost_usd: 0,
    answers: { [question]: 0.95 },
    where: { [question]: 'src/refund.ts' },
    raised: [question],
    account: {},
    verdict: {},
  }
  recordReview(home, review)
  const change = findingsOf(readReviews(home)).find((one) => one.question === question)?.change
  recordVerdict(home, {
    project: 'shop',
    unit: 'shop/add-refunds',
    question,
    verdict: {
      was: 'false positive',
      by: 'orchestrator',
      said,
      at,
      cited: 'src/refund.ts',
      rubric: 'q',
      ...(change ? { change } : {}),
    },
  })
}

/** The state the judge was last handed, which goes over the wire as JSON text. */
function stateOf(seen: readonly { state: unknown }[]): Record<string, unknown> {
  const state = seen.at(-1)?.state
  return (typeof state === 'string' ? JSON.parse(state) : (state ?? {})) as Record<string, unknown>
}

describe('jev_review in a project with verdicts', () => {
  it('hands the judge what was judged not a finding, and a muted question reaches nobody', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    repo.commit('refund', { 'src/refund.ts': 'export const refund = () => {}\n' }, worktree)
    for (let index = 0; index < MUTE_AFTER; index++) {
      priorWrong(repo.home, 'error_swallowed', index, `\`src/refund.ts\` logs it (${index})`)
    }
    const seen: { state: unknown }[] = []
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ error_swallowed: 0.99 }, seen),
    })
    const out = await loaded.call(
      'jev_review',
      { project: 'shop', task: 'shop/add-refunds' },
      { caller: { kind: 'orchestrator' } },
    )
    const examples = stateOf(seen).judged_not_a_finding_before_in_this_repository
    expect(examples).toEqual(
      expect.arrayContaining([
        'error_swallowed was judged a false positive about src/refund.ts: `src/refund.ts` logs it (49)',
      ]),
    )
    expect(out.text).toMatch(/\| error_swallowed \| 0\.99 \| .* \| muted in this project \|/)
    expect(out.text).toMatch(/Nothing cleared the threshold/)
    const newest = readReviews(repo.home).at(-1)
    expect(newest?.raised).toEqual([])
    expect(newest?.held).toEqual(['error_swallowed'])
    const findings = await loaded.call(
      'jev_findings',
      { project: 'shop' },
      {
        caller: { kind: 'orchestrator' },
      },
    )
    expect(findings.text).toMatch(
      /muted — still asked and recorded, reaching nobody — error_swallowed/,
    )
  })

  it('asks exactly as before where nobody has judged anything', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    repo.commit('refund', { 'src/refund.ts': 'export const refund = () => {}\n' }, worktree)
    const seen: { state: unknown }[] = []
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ error_swallowed: 0.88 }, seen),
    })
    await loaded.call(
      'jev_review',
      { project: 'shop', task: 'shop/add-refunds' },
      { caller: { kind: 'orchestrator' } },
    )
    expect(Object.keys(stateOf(seen))).toEqual(['branch', 'tasks', 'files_changed', 'diff'])
    expect(readReviews(repo.home).at(-1)?.raised).toEqual(['error_swallowed'])
  })
})
