import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { beforeReview } from '../src/before.ts'
import { RUBRIC } from '../src/questions.ts'
import { type Review, recordReview } from '../src/reviews.ts'
import { host, offline, typesafe } from './harness.ts'

// Jev before a review opens: a hold while the change was never read, or while
// something it raised has no account — and never anything else.

const ACT = 0.7

function review(over: Partial<Review> = {}): Review {
  return {
    at: '2026-12-09T10:00:00.000Z',
    project: 'shop',
    unit: 'shop/add-refunds',
    tasks: ['shop/add-refunds'],
    base: 'a'.repeat(40),
    head: 'b'.repeat(40),
    commits: ['c'.repeat(40)],
    version: 'jev-1',
    rubric: RUBRIC,
    files: 2,
    part: null,
    requests: 1,
    cost_usd: 0.001,
    answers: { test_missing: 0.88, secrets: 0.1 },
    where: { test_missing: 'src/refund.ts' },
    raised: ['test_missing'],
    account: {},
    verdict: {},
    ...over,
  }
}

describe('Jev before a review opens', () => {
  it('holds a change it never read, and says what to do', () => {
    expect(beforeReview([], 'shop/add-refunds', ACT)).toContain('call jev_review')
    expect(
      beforeReview(
        [review({ unit: 'shop/other', tasks: ['shop/other'] })],
        'shop/add-refunds',
        ACT,
      ),
    ).toContain('has not read shop/add-refunds')
  })

  it('holds while a finding worth acting on has no account, naming it', () => {
    const said = beforeReview([review()], 'shop/add-refunds', ACT)
    expect(said).toContain('shop/add-refunds:test_missing')
    expect(said).toContain('jev_account')
  })

  it('lets it through once the agent has accounted for it, whatever it said', () => {
    const accounted = review({
      account: {
        test_missing: {
          did: 'not real',
          by: 'shop/add-refunds',
          said: 'the refund path is covered by refund.test.ts',
          at: '2026-12-09T10:05:00.000Z',
          rubric: RUBRIC,
        },
      },
    })
    expect(beforeReview([accounted], 'shop/add-refunds', ACT)).toBeNull()
  })

  it('never holds for what was only reported, below the line worth acting on', () => {
    expect(
      beforeReview([review({ answers: { test_missing: 0.55 } })], 'shop/add-refunds', ACT),
    ).toBeNull()
  })
})

describe('Jev asked before a review opens', () => {
  const asking = (task: string | null) => ({
    act: 'review' as const,
    project: 'shop',
    task,
    signal: new AbortController().signal,
  })
  const loaded = (home: string, env: Record<string, string> = { TYPESAFE_API_KEY: 'k' }) =>
    host({ home, projects: { shop: { root: home } }, env, fetch: offline })

  it('holds a task whose finding has no account, from what is written down', async () => {
    const repo = mkrepo()
    recordReview(repo.home, review())
    const held = await (await loaded(repo.home)).hold(asking('shop/add-refunds'))
    expect(held.problems).toEqual([])
    expect(held.hold?.by).toBe('jev')
    expect(held.hold?.wait).toContain('shop/add-refunds:test_missing')
  })

  it('holds nothing where Jev has no key, since nothing runs without one', async () => {
    const repo = mkrepo()
    expect((await (await loaded(repo.home, {})).hold(asking('shop/add-refunds'))).hold).toBeNull()
  })

  it('holds nothing that is not a task’s, nor outside the projects it was said to read', async () => {
    const repo = mkrepo()
    expect((await (await loaded(repo.home)).hold(asking(null))).hold).toBeNull()
    const elsewhere = await host({
      home: repo.home,
      projects: { shop: { root: repo.home } },
      settings: { projects: ['till'] },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: offline,
    })
    expect((await elsewhere.hold(asking('shop/add-refunds'))).hold).toBeNull()
  })
})

describe('Jev asked before the orchestrator starts an agent', () => {
  const starting = (request: string) => ({
    act: 'start' as const,
    project: 'shop',
    task: 'shop/refunds',
    request,
    signal: new AbortController().signal,
  })
  const loaded = (home: string, answers: Record<string, number>, seen?: unknown[]) =>
    host({
      home,
      projects: { shop: { root: home } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe(answers, seen),
    })

  it('holds an unclear request for its requester, in its own words and never a number', async () => {
    const repo = mkrepo()
    const seen: unknown[] = []
    const held = await (await loaded(repo.home, { underspecified: 0.91 }, seen)).hold(
      starting('fix it'),
    )
    expect(held.hold?.wait).toBe(
      'ask whoever asked before starting shop/refunds: something needed to start it may be missing from what was asked. Nothing was started; start it with their answer in the prompt, or once they say to start it as it is.',
    )
    expect(held.hold?.wait).not.toMatch(/0\.9|Jev/)
    // What was asked is the request, and only the questions a start asks.
    const asked = seen.find((one) => (one as { questions?: object }).questions) as {
      state: string
      questions: Record<string, unknown>
    }
    expect(JSON.parse(asked.state)).toEqual({
      said: 'fix it',
      task: 'shop/refunds',
      project: 'shop',
    })
    expect(Object.keys(asked.questions).sort()).toEqual(['needs_decision', 'underspecified'])
  })

  it('holds a plan that asks for more than the request, and reads it only beside one', async () => {
    const repo = mkrepo()
    const seen: unknown[] = []
    const planned = {
      ...starting('make refunds retry three times, and rename the payments module while there'),
      asked: 'make refunds retry three times',
    }
    const held = await (await loaded(repo.home, { beyond_request: 0.9 }, seen)).hold(planned)
    expect(held.hold?.wait).toBe(
      'ask whoever asked before starting shop/refunds: what its agent would be told may change something the request did not mention. Nothing was started; start it with their answer in the prompt, or once they say to start it as it is.',
    )
    const asked = seen.find((one) => (one as { questions?: object }).questions) as {
      state: string
      questions: Record<string, unknown>
    }
    expect(JSON.parse(asked.state)).toMatchObject({ asked: 'make refunds retry three times' })
    expect(Object.keys(asked.questions).sort()).toEqual([
      'beyond_request',
      'needs_decision',
      'underspecified',
    ])
    // The same words are no plan: nothing to read the request against.
    const same: unknown[] = []
    const sameWords = { ...starting('make refunds retry'), asked: 'make refunds retry' }
    expect(
      (await (await loaded(repo.home, { beyond_request: 0.9 }, same)).hold(sameWords)).hold,
    ).toBeNull()
    const once = same.find((one) => (one as { questions?: object }).questions) as {
      questions: Record<string, unknown>
    }
    expect(Object.keys(once.questions)).not.toContain('beyond_request')
  })

  it('lets a clear request start, and holds nothing with no key', async () => {
    const repo = mkrepo()
    expect(
      (await (await loaded(repo.home, {})).hold(starting('make refunds retry three times'))).hold,
    ).toBeNull()
    const keyless = await host({
      home: repo.home,
      projects: { shop: { root: repo.home } },
      env: {},
      fetch: offline,
    })
    expect((await keyless.hold(starting('fix it'))).hold).toBeNull()
  })
})
