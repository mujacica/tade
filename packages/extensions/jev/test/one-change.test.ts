import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { findingsOf, sweepFindings, sweepOf } from '../src/loop.ts'
import { mistakesIn } from '../src/mistakes.ts'
import { precisionOf } from '../src/precision.ts'
import { RUBRIC } from '../src/questions.ts'
import { changeOf, type Review, readReviews, recordReview, recordVerdict } from '../src/reviews.ts'
import { oneAgents } from '../src/stuck.ts'
import { host, NOW, named, offline, typesafe } from './harness.ts'

// A verdict is about one change.
//
// On 3 Dec 2026 the watch raised `zahlenzauber:main:did_what_was_asked` about
// that day's commits, and two seconds later it was drawn as a false positive:
// the verdict of 29 Sep, on a commit of 29 Sep, because a branch has one name
// for every change there will ever be on it. 753 findings in that record were
// closed by a verdict older than the reading that raised them, 723 of them
// about a task that had gone on working.

const asked = { caller: { kind: 'orchestrator' } as const }
const agent = (cwd: string) => ({
  caller: { kind: 'agent' as const, task: 'shop/add-refunds', project: 'shop', cwd },
})

/** One reading, as the record keeps it. */
function reading(at: string, over: Partial<Review>): Review {
  return {
    at,
    project: 'shop',
    unit: 'shop:main',
    tasks: [],
    base: 'aaaa',
    head: 'bbbb',
    version: 'jev-1.14.0',
    rubric: RUBRIC,
    files: 1,
    part: null,
    requests: 1,
    cost_usd: 0.001,
    answers: { did_what_was_asked: 0.78 },
    where: { did_what_was_asked: 'src/a.ts' },
    raised: ['did_what_was_asked'],
    account: {},
    verdict: {},
    ...over,
  }
}

const verdict = (was: 'confirmed' | 'false positive', at: string) => ({
  was,
  by: 'orchestrator',
  said: 'src/a.ts is what decided it',
  at,
  cited: 'src/a.ts',
  rubric: RUBRIC,
})

/** Lines put in the record as they are, the way a Tade from before the mark wrote them. */
function written(home: string, lines: readonly object[]): string {
  mkdirSync(join(home, 'jev'), { recursive: true })
  const path = join(home, 'jev', 'reviews.jsonl')
  appendFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  return path
}

const tally = (reviews: readonly Review[]) =>
  precisionOf(findingsOf(reviews), reviews, { now: NOW, dayAt: (at) => at }).total

describe('the finding of 3 Dec, and the verdict of 29 Sep', () => {
  const unit = 'zahlenzauber:main'
  const said = (at: string, question: string, what: object) => ({
    at,
    project: 'zahlenzauber',
    unit,
    ...what,
    question,
  })
  const SEPTEMBER = [
    reading('2026-09-29T13:05:27.642Z', {
      project: 'zahlenzauber',
      unit,
      base: '63078b80',
      head: '642b704e',
    }),
    said('2026-09-29T13:08:37.306Z', 'did_what_was_asked', {
      account: {
        did_what_was_asked: {
          did: 'not real',
          by: 'zahlenzauber/fix-zahlenzauber-s',
          said: 'it is not in my commit',
          at: '2026-09-29T13:08:37.306Z',
          rubric: RUBRIC,
        },
      },
    }),
    said('2026-09-29T14:06:01.582Z', 'did_what_was_asked', {
      verdict: { did_what_was_asked: verdict('false positive', '2026-09-29T14:06:01.582Z') },
    }),
  ]
  const DECEMBER = reading('2026-12-03T21:15:23.854Z', {
    project: 'zahlenzauber',
    unit,
    base: 'ff6693d8',
    head: 'af387f65',
    // Read by a Tade that writes down which change it read.
    change: 'written',
  })
  const LATER = Date.parse('2026-12-04T09:00:00Z')

  it('are about two changes: the old one stays closed and the new one is open', () => {
    const home = mkrepo().home
    written(home, [...SEPTEMBER, DECEMBER])
    const [december, september] = findingsOf(readReviews(home))
    expect(december).toMatchObject({ verdict: null, account: null, stillThere: true })
    expect(september?.verdict).toMatchObject({ was: 'false positive' })
    expect(september?.account).toMatchObject({ by: 'zahlenzauber/fix-zahlenzauber-s' })
    expect(named(december?.key ?? '')).toBe(named(september?.key ?? ''))
    expect(december?.key).not.toBe(september?.key)
    // Each reading counted once: one judged, one not.
    expect(tally(readReviews(home))).toMatchObject({ fired: 2, judged: 1, wrong: 1, open: 1 })
    // And the sweep asks about the one nobody has read, under its own key.
    const swept = sweepOf(findingsOf(readReviews(home)), {
      now: LATER,
      after: 3_600_000,
      gone: () => true,
      owned: oneAgents,
    })
    expect(sweepFindings(swept, LATER).map((one) => one.key)).toEqual([`${december?.key}#unowned`])
  })

  it('takes a verdict on the name as one on the newest, and writes over nothing', async () => {
    const home = mkrepo().home
    const path = written(home, [...SEPTEMBER, DECEMBER])
    const before = readFileSync(path, 'utf8')
    const loaded = await host({ home, env: { TYPESAFE_API_KEY: 'k' }, fetch: offline, now: LATER })
    await loaded.call(
      'jev_verdict',
      {
        finding: `${unit}:did_what_was_asked`,
        was: 'confirmed',
        said: 'src/lib/hours.ts does something nobody asked for',
      },
      asked,
    )
    const [december, september] = findingsOf(readReviews(home))
    expect(december?.verdict?.was).toBe('confirmed')
    expect(september?.verdict?.was).toBe('false positive')
    expect(readFileSync(path, 'utf8').startsWith(before)).toBe(true)
  })

  it('closes with an unmarked verdict what was raised before it, counted once, and nothing since', () => {
    const home = mkrepo().home
    written(home, [
      reading('2026-09-01T09:00:00Z', { base: 'a1', head: 'a2' }),
      reading('2026-09-02T09:00:00Z', { base: 'b1', head: 'b2' }),
      {
        at: '2026-09-03T09:00:00Z',
        project: 'shop',
        unit: 'shop:main',
        verdict: { did_what_was_asked: verdict('confirmed', '2026-09-03T09:00:00Z') },
      },
      // The first one read again after it: not a new change, so not open again.
      reading('2026-09-04T09:00:00Z', { base: 'a1', head: 'a2', change: 'written' }),
      reading('2026-09-05T09:00:00Z', { base: 'c1', head: 'c2', change: 'written' }),
    ])
    expect(tally(readReviews(home))).toMatchObject({ fired: 2, judged: 1, confirmed: 1, open: 1 })
  })

  it('opens nothing that counted as closed before a reading said which change it read', () => {
    const home = mkrepo().home
    const { change: _, ...old } = DECEMBER
    written(home, [...SEPTEMBER, old])
    // Raised after the verdict, but by a reading as old as it: closed then, and
    // closed now, with nothing for the sweep to ask about.
    expect(tally(readReviews(home))).toMatchObject({ fired: 1, judged: 1, open: 0 })
    const swept = sweepOf(findingsOf(readReviews(home)), {
      now: LATER,
      after: 3_600_000,
      gone: () => true,
    })
    expect(sweepFindings(swept, LATER)).toEqual([])
    // The same commits read again now are still the closed finding...
    written(home, [{ ...DECEMBER, at: '2026-12-04T08:00:00Z' }])
    expect(tally(readReviews(home))).toMatchObject({ fired: 1, open: 0 })
    // ...and the next change of that name is open.
    written(home, [{ ...DECEMBER, at: '2026-12-04T08:30:00Z', base: 'af387f65', head: 'c0ffee00' }])
    expect(tally(readReviews(home))).toMatchObject({ fired: 2, judged: 1, open: 1 })
  })

  it('leaves open an old finding nobody ever judged', () => {
    const home = mkrepo().home
    const { change: _, ...old } = DECEMBER
    written(home, [old])
    expect(tally(readReviews(home))).toMatchObject({ fired: 1, judged: 0, open: 1 })
  })
})

describe('a task that goes on working after a verdict', () => {
  const key = 'shop/add-refunds:error_swallowed'

  async function judged(was: 'confirmed' | 'false positive' = 'false positive') {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    repo.commit('refund', { 'src/refund.ts': 'export const refund = () => {}\n' }, worktree)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ error_swallowed: 0.88 }),
      // The watch leaves alone what has only just been committed, by the fixture's own clock.
      now: Date.now,
    })
    const read = () =>
      loaded.call('jev_review', { project: 'shop', task: 'shop/add-refunds' }, asked)
    const judge = (finding: string) =>
      loaded.call(
        'jev_verdict',
        { finding, was, said: 'src/refund.ts has no test beside it' },
        asked,
      )
    const account = (finding: string) =>
      loaded.call(
        'jev_account',
        { finding, did: 'not real', said: 'it is covered already' },
        agent(worktree),
      )
    const look = () =>
      loaded.look('jev.review', {
        project: 'shop',
        input: { settle: '0m' },
        since: null,
        turnedOn: new Date(NOW).toISOString(),
      })
    const commit = (file: string) =>
      repo.commit(file, { [`src/${file}.ts`]: `export const ${file} = 1\n` }, worktree)
    const found = () => findingsOf(readReviews(repo.home))
    return { home: repo.home, read, judge, account, look, commit, found }
  }

  it('is asked about its second change, and the name is now that one’s', async () => {
    const { home, read, judge, account, look, commit, found } = await judged()
    await read()
    await judge(key)
    const [first] = found()
    expect(first?.verdict?.was).toBe('false positive')

    commit('payout')
    const looked = await look()
    const [second, ...rest] = found()
    expect(rest.map((one) => one.key)).toEqual([first?.key])
    expect(second).toMatchObject({ verdict: null, account: null })
    // Offered, because it is not the key that was offered before it.
    expect(looked.found.map((one) => one.key)).toEqual([second?.key])
    expect(tally(readReviews(home))).toMatchObject({ fired: 2, judged: 1, open: 1 })

    // The ids both tools take are the newest one's, and leave the old one be.
    await account(key)
    expect(found()[0]?.account?.did).toBe('not real')
    await judge(key)
    expect(found().map((one) => [one.key, one.verdict?.was])).toEqual([
      [second?.key, 'false positive'],
      [first?.key, 'false positive'],
    ])
    expect(tally(readReviews(home))).toMatchObject({ fired: 2, judged: 2, wrong: 2, open: 0 })
  })

  it('is asked once about a change nobody judged that has grown, with what was said kept as earlier', async () => {
    const { read, account, commit, found, judge } = await judged()
    await read()
    const [first] = found()
    await account(key)
    commit('payout')
    await read()
    const [grown, ...rest] = found()
    expect(rest).toEqual([])
    expect(grown).toMatchObject({ account: null, verdict: null })
    expect(grown?.earlier?.said).toBe('it is covered already')

    // What somebody was handed is still theirs to answer by its own id, and an
    // answer to it is no answer to what it grew into.
    await judge(first?.key ?? '')
    expect(found().map((one) => [one.key, one.verdict?.was ?? null])).toEqual([
      [grown?.key, null],
      [first?.key, 'false positive'],
    ])
  })

  it('refuses a mark that is no change of that name', async () => {
    const { read, judge, account } = await judged()
    await read()
    await expect(judge(`${key}@00000000`)).rejects.toThrow(/never raised about that change/)
    await expect(account(`${key}@00000000`)).rejects.toThrow(/never raised about that change/)
  })
})

describe('a change read again that nobody touched', () => {
  it('stays closed, is counted once, and is neither offered nor swept again', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    repo.commit('refund', { 'src/refund.ts': 'export const refund = () => {}\n' }, worktree)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ error_swallowed: 0.88 }),
      now: Date.now,
    })
    const look = (watch: string) =>
      loaded.look(watch, {
        project: 'shop',
        input: watch === 'jev.review' ? { settle: '0m' } : { after: '0m' },
        since: null,
        turnedOn: new Date(NOW).toISOString(),
      })
    const first = await look('jev.review')
    expect(first.found).toHaveLength(1)
    // The watch tells what it raises as it raises it, and says so in the record.
    expect(readReviews(repo.home)[0]?.told).toBe(true)
    // Offered again by a look that lost its place, it is the same key, which is
    // what the window's "seen" is kept by.
    expect((await look('jev.review')).found.map((one) => one.key)).toEqual(
      first.found.map((one) => one.key),
    )
    await loaded.call(
      'jev_verdict',
      {
        finding: first.found[0]?.key ?? '',
        was: 'confirmed',
        said: 'src/refund.ts has no test beside it',
      },
      asked,
    )
    expect((await look('jev.review')).found).toEqual([])
    expect(readReviews(repo.home)).toHaveLength(3)
    for (const review of readReviews(repo.home)) expect(review.change).toBe(changeOf(review))
    const [one, ...rest] = findingsOf(readReviews(repo.home))
    expect(rest).toEqual([])
    expect(one?.verdict?.was).toBe('confirmed')
    expect(tally(readReviews(repo.home))).toMatchObject({ fired: 1, judged: 1, confirmed: 1 })
    expect((await look('jev.verdicts')).found).toEqual([])
  })
})

describe('a mistake made twice', () => {
  function confirmedAt(changes: readonly string[][]) {
    const home = mkrepo().home
    for (const [at, commits] of changes.entries()) {
      const one = reading(new Date(NOW + at * 3_600_000).toISOString(), {
        unit: 'shop/one',
        tasks: ['shop/one'],
        head: commits.at(-1) ?? '',
        commits,
        answers: { error_swallowed: 0.9 },
        raised: ['error_swallowed'],
      })
      recordReview(home, one)
      recordVerdict(home, {
        project: 'shop',
        unit: 'shop/one',
        question: 'error_swallowed',
        verdict: verdict('confirmed', new Date(NOW + at * 3_600_000 + 60_000).toISOString()),
      })
    }
    const reviews = readReviews(home)
    expect(tally(reviews).confirmed).toBe(changes.length)
    return mistakesIn(
      { reviews, looks: [], findings: [], finished: new Set<string>(), now: NOW },
      'shop',
    )
  }

  it('is not one mistake confirmed again about the same change grown', () => {
    expect(confirmedAt([['c1'], ['c1', 'c2']])).toEqual([])
  })

  it('is one in two changes of one name', () => {
    expect(confirmedAt([['c1'], ['c2']]).map((one) => one.seen.length)).toEqual([2])
  })
})
