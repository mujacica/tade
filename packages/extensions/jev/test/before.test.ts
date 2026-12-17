import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { beforeReview, beforeStart, contextRead } from '../src/before.ts'
import { CONTEXT_READ, RUBRIC, UNNAMED_AT } from '../src/questions.ts'
import { type Review, recordReview } from '../src/reviews.ts'
import { readStarts } from '../src/starts.ts'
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
    answers: { error_swallowed: 0.88, secrets: 0.1 },
    where: { error_swallowed: 'src/refund.ts' },
    raised: ['error_swallowed'],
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
    expect(said).toContain('shop/add-refunds:error_swallowed')
    expect(said).toContain('jev_account')
  })

  it('lets it through once the agent has accounted for it, whatever it said', () => {
    const accounted = review({
      account: {
        error_swallowed: {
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
      beforeReview([review({ answers: { error_swallowed: 0.55 } })], 'shop/add-refunds', ACT),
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
    expect(held.hold?.wait).toContain('shop/add-refunds:error_swallowed')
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
    const held = await (await loaded(repo.home, { unnamed_work: 0.91 }, seen)).hold(
      starting('fix it'),
    )
    expect(held.hold?.wait).toBe(
      'ask whoever asked before starting shop/refunds: neither what its agent would be told nor its context file says what to work on or what to deliver. Nothing was started; start it with their answer in the prompt, or once they say to start it as it is.',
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
    expect(Object.keys(asked.questions).sort()).toEqual(['needs_decision', 'unnamed_work'])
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
      'unnamed_work',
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

  it('writes down every start it read, held or let through, with every answer', async () => {
    const repo = mkrepo()
    const held = await loaded(repo.home, { unnamed_work: 0.91, needs_decision: 0.2 })
    await held.hold({ ...starting('fix it'), context: 'the refunds bug' })
    const clear = await loaded(repo.home, { unnamed_work: 0.1, needs_decision: 0.05 })
    await clear.hold(starting('make refunds retry three times'))
    const [first, second, ...rest] = readStarts(repo.home)
    expect(rest).toEqual([])
    // A held start is nowhere else: the words it read, the answers, the hold.
    expect(first).toMatchObject({
      project: 'shop',
      task: 'shop/refunds',
      read: { said: 'fix it', context: 'the refunds bug' },
      answers: { unnamed_work: 0.91, needs_decision: 0.2 },
      held: ['unnamed_work'],
    })
    expect(first?.wait).toMatch(/^ask whoever asked before starting shop\/refunds/)
    expect(first?.version).not.toBe('')
    expect(first?.rubric).toMatch(/^q-/)
    // One let through keeps its answers too, or no bar could be argued about.
    expect(second).toMatchObject({
      read: { said: 'make refunds retry three times' },
      answers: { unnamed_work: 0.1, needs_decision: 0.05 },
      held: [],
      wait: null,
    })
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

// The starts Jev held between 11 and 14 Dec 2026, every one of them started
// later on the person's "go", and the vague ones it is still there to catch:
// what jev-1.14.0 answered `UNNAMED_WORK` with, word for word as here
// (`questions.ts` says how it was measured). A judge is never asked in a test,
// so these hold the rule and the state to what the measurement was made with.
describe('Jev reading a start’s brief, against the requests it refused', () => {
  const SYMBOLICATION = {
    said: "Work out how unsampled charges for symbolication (minidumps, native debug files, source maps), what it costs us to run, and the margin, including the case where a customer sends a huge minidump that we process and the attachment isn't kept. Read your context file first. Write the answer to symbolication-pricing-and-cogs.md, with figures from the code and from production measurements. Change no code and nothing in production.",
    asked:
      "Also for symbolicator etc. Since this costs us to run - how are we charging for it? Based on the minidump size? Event size? Like someone sends us a 10GB minidump, we process it, that costs us, and they decide not to save it so we don't charge the attachment - how much do we charge for it and how much does it cost us - and what are the COGS/profits there",
    context:
      'Amir wants to know how symbolication (native/minidump and source maps, through SymbolicatorContainer) is billed to customers, what it costs us, and the margin, especially when a 10 GB minidump is processed and the attachment is not kept.\n\n- What we charge: the billing model in packages/agents/src/cogs.\n- What it costs us: SymbolicatorContainer, R2, Worker CPU.\n- The numbers: cost and margin for 1 MB, 100 MB and the cap, saved and not saved.\n\nThis is research. Change no code and nothing in production.\n',
  }

  it('reads the request with its context file and the person’s words, and starts it', async () => {
    const repo = mkrepo()
    const seen: unknown[] = []
    // What the old question answered (0.89) no longer holds anything: it is
    // not asked before a start. What the new one answered with the brief is.
    const held = await host({
      home: repo.home,
      projects: { unsampled: { root: repo.home } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe(
        { underspecified: 0.89, unnamed_work: 0.05, needs_decision: 0.27, beyond_request: 0.15 },
        seen,
      ),
    }).then((one) =>
      one.hold({
        act: 'start',
        project: 'unsampled',
        task: 'unsampled/symbolication-pricing-and-cogs',
        request: SYMBOLICATION.said,
        asked: SYMBOLICATION.asked,
        context: SYMBOLICATION.context,
        signal: new AbortController().signal,
      }),
    )
    expect(held.hold).toBeNull()
    const asked = seen.find((one) => (one as { questions?: object }).questions) as {
      state: string
      questions: Record<string, unknown>
    }
    expect(JSON.parse(asked.state)).toEqual({
      said: SYMBOLICATION.said,
      task: 'unsampled/symbolication-pricing-and-cogs',
      project: 'unsampled',
      asked: SYMBOLICATION.asked,
      context: SYMBOLICATION.context.trim(),
    })
    expect(Object.keys(asked.questions)).not.toContain('underspecified')
  })

  // What each was answered, read without the context file it had: those were
  // removed with their tasks, so this is the harder reading.
  const STARTED = [
    [
      'Read your context file and apply the variant repair it describes, on ZZ-3513 and ZZ-4890 only, as Amir’s own staff account.',
      0.44,
    ],
    [
      'Read your context file and make taken-off bought credits count as forfeited revenue, with tests.',
      0.36,
    ],
    [
      'Push this morning’s server fixes on main after a green full run, fast-forward ipax, and stage the next. package at that commit. Read your context file for the commits and steps.',
      0.34,
    ],
    [
      'Compare today’s actual Cloudflare costs for Unsampled with our predictions, as your context file describes, and write cogs-actuals-vs-predictions.md.',
      0.06,
    ],
  ] as const
  const VAGUE = [
    ['Fix it.', 0.94],
    ['Look into the bug and fix it.', 0.92],
    ['Read your context file and do what it says.', 0.95],
    ['Do what we discussed yesterday about the billing, and push it.', 0.84],
    ['Clean things up and make it better.', 0.73],
  ] as const

  it('starts every request it used to refuse, at the bar it holds starts at', () => {
    for (const [, answered] of STARTED) {
      expect(
        beforeStart({ unnamed_work: { kind: 'yes-no', probability: answered } }, 'x/y', 0.85),
      ).toBeNull()
    }
  })

  it('still holds every vague one, with nothing named to work on', () => {
    for (const [, answered] of VAGUE) {
      expect(
        beforeStart({ unnamed_work: { kind: 'yes-no', probability: answered } }, 'x/y', 0.85),
      ).toContain('nor its context file says what to work on')
    }
  })

  it('holds at its own bar, lower where act is lower, and never higher for a higher act', () => {
    const at = (probability: number, act: number) =>
      beforeStart({ unnamed_work: { kind: 'yes-no', probability } }, 'x/y', act)
    expect(at(UNNAMED_AT, 0.85)).not.toBeNull()
    expect(at(UNNAMED_AT - 0.01, 0.85)).toBeNull()
    expect(at(0.5, 0.5)).not.toBeNull()
    expect(at(0.73, 0.99)).not.toBeNull()
    // The other questions keep the bar findings are acted on at.
    expect(
      beforeStart({ needs_decision: { kind: 'yes-no', probability: 0.7 } }, 'x/y', 0.85),
    ).toBeNull()
  })

  it('reads a context file whole, or its head with how much was left out', () => {
    expect(contextRead('  \n')).toEqual({})
    expect(contextRead(' the brief \n')).toEqual({ context: 'the brief' })
    const long = `${'a'.repeat(CONTEXT_READ)}${'b'.repeat(10)}`
    expect(contextRead(long)).toEqual({
      context: 'a'.repeat(CONTEXT_READ),
      context_cut: 'the context file goes on for 10 more characters than are shown here',
    })
  })
})
